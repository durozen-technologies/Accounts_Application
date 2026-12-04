
import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ConflictException,
  Optional,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource, EntityManager } from 'typeorm';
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

    @Optional()
    private readonly auditService?: AuditService,
  ) {}

  private normalizeAmount(value: unknown): number {
    return Number(Number(value).toFixed(2));
  }

  private normalizeDate(value: Date | string | undefined): string {
    return new Date(value || new Date()).toISOString();
  }

  private dateOnly(value: Date | string): string {
    if (value instanceof Date && Number.isNaN(value.getTime())) return '';
    return value instanceof Date
      ? value.toISOString().slice(0, 10)
      : String(value).slice(0, 10);
  }

  private indiaToday(): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }

  private validatePostingDate(
    postingDate: Date,
    financialYear: FinancialYear,
  ): void {
    if (Number.isNaN(postingDate.getTime())) {
      throw new BadRequestException('Invalid journal posting date');
    }

    const date = this.dateOnly(postingDate);
    const startDate = this.dateOnly(financialYear.start_date);
    const endDate = this.dateOnly(financialYear.end_date);

    if (date < startDate || date > endDate) {
      throw new BadRequestException(
        `Journal posting date must fall within financial year ${financialYear.name}`,
      );
    }
  }

  // ==========================================
  // CHART OF ACCOUNTS
  // ==========================================

  async getAccounts(): Promise<ChartOfAccounts[]> {
    return this.coaRepository.find({
      order: { code: 'ASC' },
      relations: ['parent', 'children'],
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
    userId?: string,
    ipAddress?: string,
  ): Promise<ChartOfAccounts> {
    const existing = await this.coaRepository.findOne({
      where: { code: data.code },
    });

    if (existing) {
      throw new ConflictException(
        `Account with code ${data.code} already exists`,
      );
    }

    return this.dataSource.transaction(async (manager) => {
      const account = manager.create(ChartOfAccounts, data);

      const savedAccount = await manager.save(
        ChartOfAccounts,
        account,
      );

      await this.auditService.log(
        {
          user_id: userId || null,
          action: 'CREATE',
          entity_type: 'CHART_OF_ACCOUNT',
          entity_id: savedAccount.id,
          new_values: savedAccount,
          ip_address: ipAddress || null,
        },
        manager,
      );

      return savedAccount;
    });
  }

  async postOpeningBalance(
    dto: Omit<PostJournalDto, 'source_type'>,
    auditContext?: { ip_address?: string | null },
  ) {
    return this.dataSource.transaction(async (manager) => {
      await manager.query(
        "SELECT pg_advisory_xact_lock(hashtext('durozen-opening-balance'))",
      );
      const existing = await manager.getRepository(JournalEntry).findOne({
        where: {
          source_type: JournalSourceType.OPENING,
          financial_year_id: dto.financial_year_id,
        },
      });
      if (existing) {
        throw new ConflictException(
          'An opening balance already exists for this financial year',
        );
      }
      return this.postJournalEntry(
        { ...dto, source_type: JournalSourceType.OPENING },
        manager,
        auditContext,
      );
    });
  }

  // ==========================================
  // JOURNAL ENTRY POSTING
  // ==========================================

  async postJournalEntry(
    dto: PostJournalDto,
    transactionManager?: EntityManager,
    auditContext?: { ip_address?: string | null },
  ): Promise<JournalEntry> {
    if (!dto.lines || dto.lines.length < 2) {
      throw new BadRequestException(
        'A journal entry must contain at least two lines',
      );
    }

    let totalDebitCents = 0;
    let totalCreditCents = 0;

    for (const line of dto.lines) {
      const debit = Number(line.debit);
      const credit = Number(line.credit);

      if (
        !Number.isFinite(debit) ||
        !Number.isFinite(credit) ||
        debit < 0 ||
        credit < 0
      ) {
        throw new BadRequestException(
          'Debits and credits must be finite and non-negative',
        );
      }

      if (debit > 0 && credit > 0) {
        throw new BadRequestException(
          'A journal line cannot contain both debit and credit',
        );
      }

      if (debit === 0 && credit === 0) {
        throw new BadRequestException(
          'Line must have either debit or credit greater than zero',
        );
      }

      totalDebitCents += Math.round(debit * 100);
      totalCreditCents += Math.round(credit * 100);
    }

    const diff = Math.abs(totalDebitCents - totalCreditCents);
    if (diff !== 0) {
      throw new BadRequestException(
        `Journal entry is unbalanced: Total Debit = ₹${(totalDebitCents / 100).toFixed(2)}, Total Credit = ₹${(totalCreditCents / 100).toFixed(2)}`,
      );
    }

    const lookupRepository =
      transactionManager?.getRepository(JournalEntry) ?? this.journalRepository;
    if (dto.idempotency_key) {
      const existing = await lookupRepository.findOne({
        where: { idempotency_key: dto.idempotency_key },
        relations: ['lines', 'lines.account'],
      });

      if (existing) {
        this.assertJournalPayloadMatches(existing, dto);
        return existing;
      }
    }

    const execute = async (manager: EntityManager): Promise<JournalEntry> => {
      const financialYear = await manager
        .getRepository(FinancialYear)
        .findOne({
          where: dto.financial_year_id
            ? { id: dto.financial_year_id }
            : { status: FinancialYearStatus.ACTIVE },
        });

      if (!financialYear) {
        if (dto.financial_year_id) {
          throw new NotFoundException('Financial year not found');
        }
        throw new BadRequestException('No active financial year found');
      }

      if (financialYear.status !== FinancialYearStatus.ACTIVE) {
        throw new BadRequestException(
          `Financial year ${financialYear.name} is closed and cannot accept postings`,
        );
      }

      const postingDate = dto.posting_date
        ? new Date(dto.posting_date)
        : new Date();
      this.validatePostingDate(postingDate, financialYear);

      const ids = new Set<string>();
      for (const line of dto.lines) {
        if (!line.account_id || ids.has(line.account_id)) {
          throw new BadRequestException(
            'Journal lines must use distinct accounts',
          );
        }
        ids.add(line.account_id);
        const account = await manager
          .getRepository(ChartOfAccounts)
          .findOne({ where: { id: line.account_id } });
        if (!account) {
          throw new BadRequestException('Journal account not found');
        }
        if (!account.is_active) {
          throw new BadRequestException(`Account ${account.code} is inactive`);
        }
      }

      await manager.query(
        "SELECT pg_advisory_xact_lock(hashtext('durozen-journal-number'))",
      );
      const count = await manager.count(JournalEntry);
      const entryNumber = `JRN/${postingDate.getFullYear()}/${String(count + 1).padStart(5, '0')}`;

      const entry = manager.create(JournalEntry, {
        entry_number: entryNumber,
        source_type: dto.source_type || JournalSourceType.MANUAL,
        source_id: dto.source_id || null,
        narration: dto.narration,
        posting_date: postingDate,
        status: JournalStatus.POSTED,
        financial_year_id: financialYear.id,
        created_by_id: dto.created_by_id,
        idempotency_key: dto.idempotency_key,
      });

      const savedEntry = await manager.save(JournalEntry, entry);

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

      if (this.auditService) {
        await this.auditService.log(
          {
            user_id: dto.created_by_id || null,
            action: 'POST',
            entity_type: 'JOURNAL_ENTRY',
            entity_id: result.id,
            new_values: result,
            ip_address: auditContext?.ip_address || null,
          },
          manager,
        );
      }

      return result;
    };

    if (transactionManager) {
      return execute(transactionManager);
    }

    try {
      return await this.dataSource.transaction(execute);
    } catch (error: any) {
      if (error?.code !== '23505' || !dto.idempotency_key) {
        throw error;
      }

      const racedEntry = await this.journalRepository.findOne({
        where: { idempotency_key: dto.idempotency_key },
        relations: ['lines', 'lines.account'],
      });

      if (racedEntry) {
        this.assertJournalPayloadMatches(racedEntry, dto);
        return racedEntry;
      }

      throw new ConflictException(
        'Journal idempotency key is already being processed',
      );
    }
  }

  private assertJournalPayloadMatches(
    existing: JournalEntry,
    dto: PostJournalDto,
  ): void {
    const existingLines = [...(existing.lines || [])]
      .map((line) => ({
        account_id: line.account_id,
        debit: this.normalizeAmount(line.debit),
        credit: this.normalizeAmount(line.credit),
      }))
      .sort((a, b) => a.account_id.localeCompare(b.account_id));
    const requestedLines = dto.lines
      .map((line) => ({
        account_id: line.account_id,
        debit: this.normalizeAmount(line.debit),
        credit: this.normalizeAmount(line.credit),
      }))
      .sort((a, b) => a.account_id.localeCompare(b.account_id));
    const sameLines =
      JSON.stringify(existingLines) === JSON.stringify(requestedLines);
    const samePayload =
      existing.source_type === (dto.source_type || JournalSourceType.MANUAL) &&
      (existing.source_id || null) === (dto.source_id || null) &&
      this.normalizeDate(existing.posting_date) ===
        this.normalizeDate(dto.posting_date) &&
      (existing.narration || '') === (dto.narration || '') &&
      sameLines;
    if (!samePayload) {
      throw new ConflictException(
        'Idempotency key is already used for a different journal payload',
      );
    }
  }

  // ==========================================
  // REVERSE JOURNAL ENTRY
  // ==========================================

  async reverseJournalEntry(
    id: string,
    userId: string,
    reason: string,
    postingDateOrManager?: Date | string | EntityManager,
    transactionManager?: EntityManager,
    ipAddress?: string,
  ): Promise<JournalEntry> {
    if (!reason?.trim()) {
      throw new BadRequestException('Reversal reason is required');
    }

    const suppliedManager =
      postingDateOrManager &&
      typeof postingDateOrManager === 'object' &&
      !(postingDateOrManager instanceof Date)
        ? (postingDateOrManager as EntityManager)
        : transactionManager;
    const requestedPostingDate =
      postingDateOrManager instanceof Date ||
      typeof postingDateOrManager === 'string'
        ? postingDateOrManager
        : undefined;

    const reverse = async (manager: EntityManager): Promise<JournalEntry> => {
      const journalRepository = manager.getRepository(JournalEntry);
      const lineRepository = manager.getRepository(JournalEntryLine);
      const entry = await journalRepository
        .createQueryBuilder('entry')
        .where('entry.id = :id', { id })
        .setLock('pessimistic_write')
        .getOne();
      if (!entry) throw new NotFoundException('Journal entry not found');
      if (entry.status !== JournalStatus.POSTED) {
        throw new BadRequestException(
          'Only posted journal entries can be reversed',
        );
      }
      if (entry.reversal_of_id) {
        throw new BadRequestException('A reversal journal cannot be reversed');
      }
      if (entry.reversed_by_id) {
        throw new BadRequestException('Journal entry is already reversed');
      }
      const existingReversal = await journalRepository.findOne({
        where: { reversal_of_id: entry.id },
      });
      if (existingReversal) {
        throw new BadRequestException('Journal entry is already reversed');
      }
      entry.lines = await lineRepository.find({
        where: { journal_entry_id: entry.id },
      });
      const fy = await manager
        .getRepository(FinancialYear)
        .findOne({ where: { id: entry.financial_year_id } });
      if (!fy || fy.status !== FinancialYearStatus.ACTIVE) {
        throw new BadRequestException(
          'Journal reversal is not allowed in a closed financial year',
        );
      }
      const originalDate = this.dateOnly(entry.posting_date);
      if (
        originalDate < this.dateOnly(fy.start_date) ||
        originalDate > this.dateOnly(fy.end_date)
      ) {
        throw new BadRequestException(
          'Original journal posting date is outside its financial year',
        );
      }
      const reversalDate = requestedPostingDate
        ? this.dateOnly(requestedPostingDate)
        : this.indiaToday();
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(reversalDate) ||
        reversalDate < this.dateOnly(fy.start_date) ||
        reversalDate > this.dateOnly(fy.end_date)
      ) {
        throw new BadRequestException(
          'Reversal posting date is outside the original financial year',
        );
      }
      if (!entry.lines.length) {
        throw new BadRequestException('Journal entry has no lines to reverse');
      }
      await manager.query(
        "SELECT pg_advisory_xact_lock(hashtext('durozen-journal-number'))",
      );
      const count = await manager.count(JournalEntry);
      const reversalNumber = `REV/${reversalDate.slice(0, 4)}/${String(count + 1).padStart(5, '0')}`;

      const reversalEntry = manager.create(JournalEntry, {
        entry_number: reversalNumber,
        source_type: entry.source_type,
        source_id: entry.source_id,
        narration: `Reversal of ${entry.entry_number}: ${reason.trim()}`,
        posting_date: reversalDate as any,
        status: JournalStatus.POSTED,
        reversal_of_id: entry.id,
        financial_year_id: entry.financial_year_id,
        created_by_id: userId,
      });

      const savedReversal = await journalRepository.save(reversalEntry);

      const reversedLines = entry.lines.map((line) =>
        lineRepository.create({
          journal_entry_id: savedReversal.id,
          account_id: line.account_id,
          debit: line.credit,
          credit: line.debit,
        }),
      );
      await lineRepository.save(reversedLines);

      entry.status = JournalStatus.REVERSED;
      entry.reversed_by_id = savedReversal.id;
      await journalRepository.save(entry);

      if (this.auditService) {
        await this.auditService.log(
          {
            user_id: userId,
            action: 'REVERSE',
            entity_type: 'JOURNAL_ENTRY',
            entity_id: entry.id,
            old_values: {
              status: JournalStatus.POSTED,
            },
            new_values: {
              status: JournalStatus.REVERSED,
              reversal_entry_id: savedReversal.id,
              reason: reason.trim(),
            },
            ip_address: ipAddress || null,
          },
          manager,
        );

        await this.auditService.log(
          {
            user_id: userId,
            action: 'CREATE_REVERSAL',
            entity_type: 'JOURNAL_ENTRY',
            entity_id: savedReversal.id,
            new_values: savedReversal,
            ip_address: ipAddress || null,
          },
          manager,
        );
      }

      return savedReversal;
    };

    return suppliedManager
      ? reverse(suppliedManager)
      : this.dataSource.transaction(reverse);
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
    auditContext?: {
      user_id: string;
      ip_address?: string | null;
    },
  ) {
    const account = await this.getAccountById(accountId);

    const query = this.lineRepository
      .createQueryBuilder('line')
      .leftJoinAndSelect('line.journal_entry', 'entry')
      .where('line.account_id = :accountId', { accountId })
      .andWhere('entry.status = :status', { status: JournalStatus.POSTED })
      .orderBy('entry.posting_date', 'ASC')
      .addOrderBy('entry.created_at', 'ASC')
      .addOrderBy('entry.id', 'ASC');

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
    let broughtForward = 0;
    if (startDate) {
      const beforeQuery = this.lineRepository
        .createQueryBuilder('line')
        .leftJoin('line.journal_entry', 'entry')
        .where('line.account_id = :accountId', { accountId })
        .andWhere('entry.status = :status', { status: JournalStatus.POSTED })
        .andWhere('entry.posting_date < :startDate', { startDate });

      if (financialYearId) {
        beforeQuery.andWhere('entry.financial_year_id = :financialYearId', {
          financialYearId,
        });
      }

      const before = await beforeQuery
        .select('COALESCE(SUM(line.debit), 0)', 'debit')
        .addSelect('COALESCE(SUM(line.credit), 0)', 'credit')
        .getRawOne();
      const debit = Number(before?.debit) || 0;
      const credit = Number(before?.credit) || 0;
      broughtForward = ['ASSET', 'EXPENSE'].includes(account.account_type)
        ? debit - credit
        : credit - debit;
      runningBalance = broughtForward;
    }

    const items = lines.map((line) => {
      const debit = Number(line.debit);
      const credit = Number(line.credit);

      if (['ASSET', 'EXPENSE'].includes(account.account_type)) {
        runningBalance += debit - credit;
      } else {
        runningBalance += credit - debit;
      }

      return {
        id: line.id,
        journal_entry_id: line.journal_entry.id,
        posting_date: line.journal_entry.posting_date,
        entry_number: line.journal_entry.entry_number,
        narration: line.journal_entry.narration,
        source_type: line.journal_entry.source_type,
        debit,
        credit,
        running_balance: runningBalance,
      };
    });

    const ledgerResult = {
      account,
      closing_balance: runningBalance,
      brought_forward_balance: broughtForward,
      transactions: items,
    };

    if (auditContext && this.auditService) {
      await this.auditService.log({
        user_id: auditContext.user_id,
        action: 'VIEW',
        entity_type: 'GENERAL_LEDGER',
        entity_id: account.id,
        new_values: {
          account_code: account.code,
          account_name: account.name,
          start_date: startDate || null,
          end_date: endDate || null,
          financial_year_id: financialYearId || null,
        },
        ip_address: auditContext.ip_address || null,
      });
    }

    return ledgerResult;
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
