
import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import {
  Repository,
  DataSource,
  EntityManager,
} from 'typeorm';

import { ChartOfAccounts } from './entities/chart-of-accounts.entity';
import { JournalEntry } from './entities/journal-entry.entity';
import { JournalEntryLine } from './entities/journal-entry-line.entity';

import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';
import { JournalStatus } from '../../shared/enums/journal-status.enum';

import { FinancialYear } from '../company/entities/financial-year.entity';
import { FinancialYearStatus } from '../../shared/enums/financial-year-status.enum';

import { AuditService } from '../audit/audit.service';

export interface PostJournalDto {
  narration?: string;
  posting_date: Date;
  source_type: JournalSourceType;
  source_id?: string;
  financial_year_id: string;
  created_by_id: string;
  idempotency_key?: string;

  lines: {
    account_id: string;
    debit: number;
    credit: number;
  }[];
}

@Injectable()
export class AccountingService {
  constructor(
    @InjectRepository(ChartOfAccounts)
    private readonly coaRepository: Repository<ChartOfAccounts>,

    @InjectRepository(JournalEntry)
    private readonly journalRepository: Repository<JournalEntry>,

    @InjectRepository(JournalEntryLine)
    private readonly lineRepository: Repository<JournalEntryLine>,

    private readonly dataSource: DataSource,

    private readonly auditService: AuditService,
  ) {}

  // ==========================================
  // CHART OF ACCOUNTS
  // ==========================================

  async getAccounts(): Promise<ChartOfAccounts[]> {
    return this.coaRepository.find({
      order: { code: 'ASC' },
      relations: ['children'],
    });
  }

  async getAccountById(id: string): Promise<ChartOfAccounts> {
    const account = await this.coaRepository.findOne({
      where: { id },
    });

    if (!account) {
      throw new NotFoundException('Account not found');
    }

    return account;
  }

  async getAccountByCode(
    code: string,
  ): Promise<ChartOfAccounts | null> {
    return this.coaRepository.findOne({
      where: { code },
    });
  }

  async createAccount(
    data: Partial<ChartOfAccounts>,
    userId: string,
  ): Promise<ChartOfAccounts> {
    const existing = await this.coaRepository.findOne({
      where: { code: data.code },
    });

    if (existing) {
      throw new ConflictException(
        `Account with code ${data.code} already exists`,
      );
    }

    const account = this.coaRepository.create(data);
    const savedAccount = await this.coaRepository.save(account);

    // Audit Log
    await this.auditService.log({
      user_id: userId,
      action: 'ACCOUNT_CREATED',
      entity_type: 'ACCOUNT',
      entity_id: savedAccount.id,
      old_values: null,
      new_values: {
        code: savedAccount.code,
        name: savedAccount.name,
        account_type: savedAccount.account_type,
      },
    });

    return savedAccount;
  }

  // ==========================================
  // JOURNAL ENTRY POSTING
  // ==========================================

  async postJournalEntry(
    dto: PostJournalDto,
    transactionManager?: EntityManager,
  ): Promise<JournalEntry> {
    if (!dto.lines || dto.lines.length < 2) {
      throw new BadRequestException(
        'A journal entry must contain at least two lines',
      );
    }

    let totalDebit = 0;
    let totalCredit = 0;

    for (const line of dto.lines) {
      const debit = Number(line.debit) || 0;
      const credit = Number(line.credit) || 0;

      if (debit < 0 || credit < 0) {
        throw new BadRequestException(
          'Debits and credits cannot be negative',
        );
      }

      if (debit === 0 && credit === 0) {
        throw new BadRequestException(
          'Line must have either debit or credit greater than zero',
        );
      }

      if (debit > 0 && credit > 0) {
        throw new BadRequestException(
          'A journal line cannot contain both debit and credit',
        );
      }

      totalDebit += debit;
      totalCredit += credit;
    }

    const debitPaise = Math.round(totalDebit * 100);
    const creditPaise = Math.round(totalCredit * 100);

    if (debitPaise !== creditPaise) {
      throw new BadRequestException(
        `Journal entry is unbalanced: Total Debit = ${totalDebit.toFixed(2)}, Total Credit = ${totalCredit.toFixed(2)}`,
      );
    }

    let createdNewEntry = false;

    const execute = async (
      manager: EntityManager,
    ): Promise<JournalEntry> => {
      if (dto.idempotency_key) {
        const existing = await manager.findOne(JournalEntry, {
          where: {
            idempotency_key: dto.idempotency_key,
          },
          relations: ['lines', 'lines.account'],
        });

        if (existing) {
          return existing;
        }
      }

      let financialYearId = dto.financial_year_id;

      if (!financialYearId) {
        const activeFinancialYear = await manager.findOne(
          FinancialYear,
          {
            where: {
              status: FinancialYearStatus.ACTIVE,
            },
          },
        );

        financialYearId = activeFinancialYear?.id;

        if (!financialYearId) {
          throw new BadRequestException(
            'No active financial year found',
          );
        }
      }

      const count = await manager.count(JournalEntry);

      const entryNumber =
        `JRN/${new Date().getFullYear()}/${String(count + 1).padStart(5, '0')}`;

      const entry = manager.create(JournalEntry, {
        entry_number: entryNumber,
        source_type:
          dto.source_type || JournalSourceType.MANUAL,
        source_id: dto.source_id || null,
        narration: dto.narration,
        posting_date: dto.posting_date || new Date(),
        status: JournalStatus.POSTED,
        financial_year_id: financialYearId,
        created_by_id: dto.created_by_id,
        idempotency_key: dto.idempotency_key,
      });

      const savedEntry = await manager.save(
        JournalEntry,
        entry,
      );

      const lines = dto.lines.map((line) =>
        manager.create(JournalEntryLine, {
          journal_entry_id: savedEntry.id,
          account_id: line.account_id,
          debit: line.debit || 0,
          credit: line.credit || 0,
        }),
      );

      await manager.save(JournalEntryLine, lines);

      const result = await manager.findOne(JournalEntry, {
        where: {
          id: savedEntry.id,
        },
        relations: ['lines', 'lines.account'],
      });

      if (!result) {
        throw new NotFoundException(
          'Created journal entry could not be retrieved',
        );
      }

      createdNewEntry = true;

      return result;
    };

    let result: JournalEntry;

    if (transactionManager) {
      result = await execute(transactionManager);
    } else {
      result = await this.dataSource.transaction(execute);
    }

    // Audit only when a new journal entry was created.
    // Existing idempotency entries are not logged again.
    if (createdNewEntry) {
      await this.auditService.log({
        user_id: dto.created_by_id,
        action: 'JOURNAL_POSTED',
        entity_type: 'JOURNAL_ENTRY',
        entity_id: result.id,
        old_values: null,
        new_values: {
          entry_number: result.entry_number,
          narration: result.narration,
          source_type: result.source_type,
          status: result.status,
          financial_year_id: result.financial_year_id,
          line_count: dto.lines.length,
        },
      });
    }

    return result;
  }

  // ==========================================
  // REVERSE JOURNAL ENTRY
  // ==========================================

  async reverseJournalEntry(
    id: string,
    userId: string,
    reason: string,
    transactionManager?: EntityManager,
  ): Promise<JournalEntry> {
    if (!reason?.trim()) {
      throw new BadRequestException(
        'Reversal reason is required',
      );
    }

    let originalEntry: JournalEntry | null = null;

    const execute = async (
      manager: EntityManager,
    ): Promise<JournalEntry> => {
      const entry = await manager.findOne(JournalEntry, {
        where: { id },
        relations: ['lines'],
        lock: {
          mode: 'pessimistic_write',
        },
      });

      if (!entry) {
        throw new NotFoundException(
          'Journal entry not found',
        );
      }

      if (entry.status === JournalStatus.REVERSED) {
        throw new BadRequestException(
          'Journal entry is already reversed',
        );
      }

      if (!entry.lines || entry.lines.length < 2) {
        throw new BadRequestException(
          'Journal entry has no valid lines to reverse',
        );
      }

      originalEntry = entry;

      const count = await manager.count(JournalEntry);

      const reversalNumber =
        `REV/${new Date().getFullYear()}/${String(count + 1).padStart(5, '0')}`;

      const reversalEntry = manager.create(JournalEntry, {
        entry_number: reversalNumber,
        source_type: entry.source_type,
        source_id: entry.source_id,
        narration:
          `Reversal of ${entry.entry_number}: ${reason.trim()}`,
        posting_date: new Date(),
        status: JournalStatus.POSTED,
        reversal_of_id: entry.id,
        financial_year_id: entry.financial_year_id,
        created_by_id: userId,
      });

      const savedReversal = await manager.save(
        JournalEntry,
        reversalEntry,
      );

      const reversedLines = entry.lines.map((line) =>
        manager.create(JournalEntryLine, {
          journal_entry_id: savedReversal.id,
          account_id: line.account_id,
          debit: line.credit,
          credit: line.debit,
        }),
      );

      await manager.save(
        JournalEntryLine,
        reversedLines,
      );

      entry.status = JournalStatus.REVERSED;
      entry.reversed_by_id = savedReversal.id;

      await manager.save(JournalEntry, entry);

      const result = await manager.findOne(JournalEntry, {
        where: {
          id: savedReversal.id,
        },
        relations: ['lines', 'lines.account'],
      });

      if (!result) {
        throw new NotFoundException(
          'Reversal journal entry could not be retrieved',
        );
      }

      return result;
    };

    let result: JournalEntry;

    if (transactionManager) {
      result = await execute(transactionManager);
    } else {
      result = await this.dataSource.transaction(execute);
    }

    // Audit Log for journal reversal
    await this.auditService.log({
      user_id: userId,
      action: 'JOURNAL_REVERSED',
      entity_type: 'JOURNAL_ENTRY',
      entity_id: id,
      old_values: {
        status: JournalStatus.POSTED,
      },
      new_values: {
        status: JournalStatus.REVERSED,
        reversal_entry_id: result.id,
        reversal_entry_number: result.entry_number,
        reason: reason.trim(),
      },
    });

    return result;
  }

  // ==========================================
  // JOURNAL REGISTER
  // ==========================================

  async getJournals(
    page = 1,
    limit = 20,
    financialYearId?: string,
  ): Promise<{
    items: JournalEntry[];
    total: number;
  }> {
    const query = this.journalRepository
      .createQueryBuilder('journal')
      .leftJoinAndSelect('journal.lines', 'lines')
      .leftJoinAndSelect('lines.account', 'account')
      .leftJoinAndSelect('journal.created_by', 'created_by');

    if (financialYearId) {
      query.andWhere(
        'journal.financial_year_id = :financialYearId',
        { financialYearId },
      );
    }

    const [items, total] = await query
      .orderBy('journal.posting_date', 'DESC')
      .addOrderBy('journal.created_at', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return { items, total };
  }

  // ==========================================
  // GENERAL LEDGER
  // ==========================================

  async getLedger(
    accountId: string,
    startDate?: string,
    endDate?: string,
    financialYearId?: string,
  ) {
    const account = await this.getAccountById(accountId);

    const query = this.lineRepository
      .createQueryBuilder('line')
      .leftJoinAndSelect(
        'line.journal_entry',
        'entry',
      )
      .where('line.account_id = :accountId', {
        accountId,
      })
      .andWhere('entry.status = :status', {
        status: JournalStatus.POSTED,
      })
      .orderBy('entry.posting_date', 'ASC');

    if (startDate) {
      query.andWhere(
        'entry.posting_date >= :startDate',
        { startDate },
      );
    }

    if (endDate) {
      query.andWhere(
        'entry.posting_date <= :endDate',
        { endDate },
      );
    }

    if (financialYearId) {
      query.andWhere(
        'entry.financial_year_id = :financialYearId',
        { financialYearId },
      );
    }

    const lines = await query.getMany();

    let runningBalance = 0;

    const items = lines.map((line) => {
      const debit = Number(line.debit);
      const credit = Number(line.credit);

      if (
        ['ASSET', 'EXPENSE'].includes(
          account.account_type,
        )
      ) {
        runningBalance += debit - credit;
      } else {
        runningBalance += credit - debit;
      }

      return {
        id: line.id,
        posting_date: line.journal_entry.posting_date,
        entry_number: line.journal_entry.entry_number,
        narration: line.journal_entry.narration,
        source_type: line.journal_entry.source_type,
        debit,
        credit,
        running_balance: runningBalance,
      };
    });

    return {
      account,
      closing_balance: runningBalance,
      transactions: items,
    };
  }

  // ==========================================
  // TRIAL BALANCE
  // ==========================================

  async getTrialBalance(
    asOfDate?: string,
    financialYearId?: string,
  ) {
    const accounts = await this.coaRepository.find({
      order: {
        code: 'ASC',
      },
    });

    const result: {
      code: string;
      name: string;
      account_type: string;
      debit: number;
      credit: number;
    }[] = [];

    let totalDebit = 0;
    let totalCredit = 0;

    for (const account of accounts) {
      const query = this.lineRepository
        .createQueryBuilder('line')
        .leftJoin(
          'line.journal_entry',
          'entry',
        )
        .where('line.account_id = :accountId', {
          accountId: account.id,
        })
        .andWhere('entry.status = :status', {
          status: JournalStatus.POSTED,
        });

      if (asOfDate) {
        query.andWhere(
          'entry.posting_date <= :asOfDate',
          { asOfDate },
        );
      }

      if (financialYearId) {
        query.andWhere(
          'entry.financial_year_id = :financialYearId',
          { financialYearId },
        );
      }

      const sums = await query
        .select('SUM(line.debit)', 'total_debit')
        .addSelect(
          'SUM(line.credit)',
          'total_credit',
        )
        .getRawOne();

      const sumDebit =
        Number(sums?.total_debit) || 0;

      const sumCredit =
        Number(sums?.total_credit) || 0;

      let netDebit = 0;
      let netCredit = 0;

      if (
        ['ASSET', 'EXPENSE'].includes(
          account.account_type,
        )
      ) {
        const net = sumDebit - sumCredit;

        if (net >= 0) {
          netDebit = net;
        } else {
          netCredit = Math.abs(net);
        }
      } else {
        const net = sumCredit - sumDebit;

        if (net >= 0) {
          netCredit = net;
        } else {
          netDebit = Math.abs(net);
        }
      }

      if (sumDebit > 0 || sumCredit > 0) {
        totalDebit += netDebit;
        totalCredit += netCredit;

        result.push({
          code: account.code,
          name: account.name,
          account_type: account.account_type,
          debit: netDebit,
          credit: netCredit,
        });
      }
    }

    return {
      as_of_date:
        asOfDate ||
        new Date().toISOString().split('T')[0],
      total_debit: totalDebit,
      total_credit: totalCredit,
      is_balanced:
        Math.abs(totalDebit - totalCredit) < 0.01,
      accounts: result,
    };
  }
}
