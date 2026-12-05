import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  OnModuleInit,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';

import {
  Repository,
  DataSource,
  EntityManager,
} from 'typeorm';

import { FinancialYear } from '../company/entities/financial-year.entity';
import { FinancialYearStatus } from '../../shared/enums/financial-year-status.enum';

import { ChartOfAccounts } from '../accounting/entities/chart-of-accounts.entity';
import { JournalEntry } from '../accounting/entities/journal-entry.entity';
import { JournalEntryLine } from '../accounting/entities/journal-entry-line.entity';

import { AccountType } from '../../shared/enums/account-type.enum';
import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';
import { JournalStatus } from '../../shared/enums/journal-status.enum';

import { CreateFinancialYearDto } from './dto/create-financial-year.dto';
import { UpdateFinancialYearDto } from './dto/update-financial-year.dto';

import { AuditService } from '../audit/audit.service';

interface AccountBalance {
  debit: number;
  credit: number;
}

interface JournalLineInput {
  account_id: string;
  debit: number;
  credit: number;
}

@Injectable()
export class FinancialYearsService implements OnModuleInit {
  constructor(
    @InjectRepository(FinancialYear)
    private readonly fyRepository: Repository<FinancialYear>,

    private readonly dataSource: DataSource,

    private readonly auditService: AuditService,
  ) {}

  // AUTOMATICALLY CREATE THE CURRENT FINANCIAL YEAR WHEN NONE EXISTS
  async onModuleInit(): Promise<void> {
    const createdYear = await this.dataSource.transaction(
      async (manager) => {
        // Prevent multiple backend instances from creating the initial year concurrently.
        await manager.query(
          `SELECT pg_advisory_xact_lock(hashtext($1)::bigint)`,
          ['durozen_financial_year_bootstrap'],
        );

        const repository = manager.getRepository(FinancialYear);

        // Never overwrite or modify existing financial-year records.
        const existingCount = await repository.count();

        if (existingCount > 0) {
          return null;
        }

        // Determine today's date in Indian Standard Time.
        const dateParts = new Intl.DateTimeFormat('en-US', {
          timeZone: 'Asia/Kolkata',
          year: 'numeric',
          month: '2-digit',
        }).formatToParts(new Date());

        const year = Number(
          dateParts.find((part) => part.type === 'year')?.value,
        );
        const month = Number(
          dateParts.find((part) => part.type === 'month')?.value,
        );

        // Indian financial year: 1 April to 31 March.
        const startYear = month >= 4 ? year : year - 1;
        const endYear = startYear + 1;

        const name = `${startYear}-${String(endYear).slice(-2)}`;
        const startDate = `${startYear}-04-01`;
        const endDate = `${endYear}-03-31`;

        const financialYear = repository.create({
          name,
          start_date: startDate as any,
          end_date: endDate as any,
          status: FinancialYearStatus.ACTIVE,
        });

        return repository.save(financialYear);
      },
    );

    if (createdYear) {
      await this.auditService.log({
        user_id: null,
        action: 'FINANCIAL_YEAR_AUTO_CREATED',
        entity_type: 'FINANCIAL_YEAR',
        entity_id: createdYear.id,
        old_values: null,
        new_values: this.safeSnapshot(createdYear),
        ip_address: null,
      });

      console.log(
        `Initial financial year created: ${createdYear.name} (ACTIVE)`,
      );
    }
  }

  // SAFE SNAPSHOT FOR AUDIT
  private safeSnapshot(data: any) {
    if (!data) return null;

    const {
      password,
      password_hash,
      secret,
      token,
      ...safeData
    } = data;

    return JSON.parse(JSON.stringify(safeData));
  }

  // CONVERT AMOUNT TO PAISE TO AVOID FLOATING-POINT ERRORS
  private toCents(value: unknown): number {
    return Math.round(Number(value || 0) * 100);
  }

  private fromCents(value: number): number {
    return Number((value / 100).toFixed(2));
  }

  // NORMALIZE DATABASE DATE
  private dateOnly(value: Date | string): string {
    return value instanceof Date
      ? value.toISOString().slice(0, 10)
      : String(value).slice(0, 10);
  }

  // GET ALL FINANCIAL YEARS
  async getFinancialYears(): Promise<FinancialYear[]> {
    return this.fyRepository.find({
      order: {
        start_date: 'DESC',
      },
    });
  }

  // GET FINANCIAL YEAR BY ID
  async getFinancialYearById(id: string): Promise<FinancialYear> {
    const financialYear = await this.fyRepository.findOne({
      where: { id },
    });

    if (!financialYear) {
      throw new NotFoundException('Financial year not found');
    }

    return financialYear;
  }

  // GET ACTIVE FINANCIAL YEAR
  async getActiveFinancialYear(): Promise<FinancialYear | null> {
    return this.fyRepository.findOne({
      where: {
        status: FinancialYearStatus.ACTIVE,
      },
    });
  }

  // VALIDATE FINANCIAL YEAR DATES
  private validateDates(startDate: string, endDate: string) {
    const start = new Date(`${startDate}T00:00:00.000Z`);
    const end = new Date(`${endDate}T00:00:00.000Z`);

    if (
      Number.isNaN(start.getTime()) ||
      Number.isNaN(end.getTime())
    ) {
      throw new BadRequestException(
        'Invalid financial year dates',
      );
    }

    if (start >= end) {
      throw new BadRequestException(
        'End date must be after start date',
      );
    }

    // Indian financial year: 1 April to 31 March
    if (
      start.getUTCMonth() !== 3 ||
      start.getUTCDate() !== 1
    ) {
      throw new BadRequestException(
        'Financial year must start on 1 April',
      );
    }

    if (
      end.getUTCMonth() !== 2 ||
      end.getUTCDate() !== 31 ||
      end.getUTCFullYear() !== start.getUTCFullYear() + 1
    ) {
      throw new BadRequestException(
        'Financial year must end on 31 March of the following year',
      );
    }
  }

  // CHECK OVERLAPPING FINANCIAL YEARS
  private async checkOverlap(
    startDate: string,
    endDate: string,
    excludeId?: string,
  ) {
    const query = this.fyRepository
      .createQueryBuilder('fy')
      .where('fy.start_date <= :endDate', { endDate })
      .andWhere('fy.end_date >= :startDate', { startDate });

    if (excludeId) {
      query.andWhere('fy.id != :excludeId', { excludeId });
    }

    const overlapping = await query.getOne();

    if (overlapping) {
      throw new ConflictException(
        `Financial year overlaps with ${overlapping.name}`,
      );
    }
  }

  // CHECK LINKED TRANSACTIONS
  private async getLinkedTransactionCount(
    id: string,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<number> {
    const foreignKeys = await manager.query(`
      SELECT
        k.table_schema,
        k.table_name,
        k.column_name
      FROM information_schema.key_column_usage k
      INNER JOIN information_schema.constraint_column_usage c
        ON c.constraint_catalog = k.constraint_catalog
        AND c.constraint_schema = k.constraint_schema
        AND c.constraint_name = k.constraint_name
      WHERE k.table_schema = current_schema()
        AND k.position_in_unique_constraint IS NOT NULL
        AND c.table_schema = current_schema()
        AND c.table_name = 'financial_years'
        AND c.column_name = 'id'
    `);

    let total = 0;

    for (const fk of foreignKeys) {
      const schemaName = String(fk.table_schema).replace(/"/g, '""');
      const tableName = String(fk.table_name).replace(/"/g, '""');
      const columnName = String(fk.column_name).replace(/"/g, '""');

      const result = await manager.query(
        `SELECT COUNT(*)::int AS count
         FROM "${schemaName}"."${tableName}"
         WHERE "${columnName}" = $1`,
        [id],
      );

      total += Number(result[0]?.count ?? 0);
    }

    return total;
  }

  // CREATE A JOURNAL ENTRY INSIDE AN EXISTING TRANSACTION
  private async createSystemJournal(
    manager: EntityManager,
    data: {
      entry_number: string;
      narration: string;
      posting_date: string;
      source_type: JournalSourceType;
      financial_year_id: string;
      created_by_id: string;
      idempotency_key: string;
      lines: JournalLineInput[];
    },
  ): Promise<JournalEntry> {
    const journalRepository = manager.getRepository(JournalEntry);
    const lineRepository = manager.getRepository(JournalEntryLine);

    const entry = journalRepository.create({
      entry_number: data.entry_number,
      narration: data.narration,
      posting_date: data.posting_date as any,
      source_type: data.source_type,
      source_id: null,
      status: JournalStatus.POSTED,
      financial_year_id: data.financial_year_id,
      created_by_id: data.created_by_id,
      idempotency_key: data.idempotency_key,
    });

    const savedEntry = await journalRepository.save(entry);

    const lines = data.lines.map((line) =>
      lineRepository.create({
        journal_entry_id: savedEntry.id,
        account_id: line.account_id,
        debit: line.debit,
        credit: line.credit,
      }),
    );

    await lineRepository.save(lines);

    return savedEntry;
  }

  // GET POSTED JOURNAL BALANCES FOR A FINANCIAL YEAR
  private async getFinancialYearBalances(
    manager: EntityManager,
    financialYear: FinancialYear,
  ): Promise<Map<string, AccountBalance>> {
    const lineRepository = manager.getRepository(JournalEntryLine);

    const startDate = this.dateOnly(financialYear.start_date);
    const endDate = this.dateOnly(financialYear.end_date);

    const rows = await lineRepository
      .createQueryBuilder('line')
      .innerJoin('line.journal_entry', 'entry')
      .select('line.account_id', 'account_id')
      .addSelect('SUM(line.debit)', 'total_debit')
      .addSelect('SUM(line.credit)', 'total_credit')
      .where('entry.financial_year_id = :id', {
        id: financialYear.id,
      })
      .andWhere('entry.status IN (:...statuses)', {
        statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
      })
      .andWhere('entry.posting_date >= :startDate', {
        startDate,
      })
      .andWhere('entry.posting_date <= :endDate', {
        endDate,
      })
      .groupBy('line.account_id')
      .getRawMany();

    const balances = new Map<string, AccountBalance>();

    for (const row of rows) {
      balances.set(row.account_id, {
        debit: this.toCents(row.total_debit),
        credit: this.toCents(row.total_credit),
      });
    }

    return balances;
  }

  private async verifyReversalIntegrity(manager: EntityManager): Promise<void> {
    const financialYears = await manager.getRepository(FinancialYear).find();
    const journals = await manager.getRepository(JournalEntry).find({ relations: ['lines'] });
    const yearsById = new Map(financialYears.map((year) => [year.id, year]));
    const journalsById = new Map(journals.map((journal) => [journal.id, journal]));

    for (const journal of journals) {
      const year = yearsById.get(journal.financial_year_id);
      if (
        journal.status === JournalStatus.POSTED &&
        (!year ||
          this.dateOnly(journal.posting_date) < this.dateOnly(year.start_date) ||
          this.dateOnly(journal.posting_date) > this.dateOnly(year.end_date))
      ) {
        throw new BadRequestException(
          `Posted journal ${journal.entry_number} has a posting date outside its assigned financial year.`,
        );
      }
    }

    const reversalsByOriginal = new Map<string, JournalEntry[]>();
    for (const journal of journals) {
      if (!journal.reversal_of_id) continue;
      const reversals = reversalsByOriginal.get(journal.reversal_of_id) || [];
      reversals.push(journal);
      reversalsByOriginal.set(journal.reversal_of_id, reversals);
    }

    for (const original of journals.filter((journal) => journal.status === JournalStatus.REVERSED)) {
      const year = yearsById.get(original.financial_year_id);
      const reversals = reversalsByOriginal.get(original.id) || [];
      if (!year || reversals.length !== 1) {
        throw new BadRequestException(
          `Reversed journal ${original.entry_number} must have exactly one valid reversal.`,
        );
      }

      const reversal = reversals[0];
      if (
        original.reversed_by_id !== reversal.id ||
        reversal.reversal_of_id !== original.id ||
        reversal.status !== JournalStatus.POSTED ||
        reversal.financial_year_id !== original.financial_year_id ||
        this.dateOnly(original.posting_date) < this.dateOnly(year.start_date) ||
        this.dateOnly(original.posting_date) > this.dateOnly(year.end_date) ||
        this.dateOnly(reversal.posting_date) < this.dateOnly(year.start_date) ||
        this.dateOnly(reversal.posting_date) > this.dateOnly(year.end_date)
      ) {
        throw new BadRequestException(
          `Reversal linkage or posting date is invalid for journal ${original.entry_number}.`,
        );
      }

      const originalLines = original.lines || [];
      const reversalLines = [...(reversal.lines || [])];
      if (originalLines.length !== reversalLines.length) {
        throw new BadRequestException(
          `Reversal lines do not match journal ${original.entry_number}.`,
        );
      }

      for (const originalLine of originalLines) {
        const index = reversalLines.findIndex(
          (line) =>
            line.account_id === originalLine.account_id &&
            this.toCents(line.debit) === this.toCents(originalLine.credit) &&
            this.toCents(line.credit) === this.toCents(originalLine.debit),
        );
        if (index < 0) {
          throw new BadRequestException(
            `Reversal amounts or accounts do not match journal ${original.entry_number}.`,
          );
        }
        reversalLines.splice(index, 1);
      }
    }

    for (const reversal of journals.filter((journal) => journal.reversal_of_id)) {
      const original = journalsById.get(reversal.reversal_of_id as string);
      if (!original || original.status !== JournalStatus.REVERSED || original.reversed_by_id !== reversal.id) {
        throw new BadRequestException(
          `Reversal journal ${reversal.entry_number} has an invalid original journal link.`,
        );
      }
    }
  }
  // VERIFY TRIAL BALANCE
  private verifyTrialBalance(
    accounts: ChartOfAccounts[],
    balances: Map<string, AccountBalance>,
  ) {
    let totalDebit = 0;
    let totalCredit = 0;

    for (const account of accounts) {
      const balance = balances.get(account.id);

      if (!balance) continue;

      const debit = balance.debit;
      const credit = balance.credit;

      let normalBalance: number;

      if (
        account.account_type === AccountType.ASSET ||
        account.account_type === AccountType.EXPENSE
      ) {
        normalBalance = debit - credit;
      } else {
        normalBalance = credit - debit;
      }

      if (normalBalance >= 0) {
        if (
          account.account_type === AccountType.ASSET ||
          account.account_type === AccountType.EXPENSE
        ) {
          totalDebit += normalBalance;
        } else {
          totalCredit += normalBalance;
        }
      } else {
        if (
          account.account_type === AccountType.ASSET ||
          account.account_type === AccountType.EXPENSE
        ) {
          totalCredit += Math.abs(normalBalance);
        } else {
          totalDebit += Math.abs(normalBalance);
        }
      }
    }

    if (totalDebit !== totalCredit) {
      throw new BadRequestException(
        `Financial year trial balance is not balanced. Debit: ₹${this.fromCents(totalDebit).toFixed(2)}, Credit: ₹${this.fromCents(totalCredit).toFixed(2)}. Reconcile the accounts before closing.`,
      );
    }
  }

  // CREATE YEAR-END CLOSING LINES
  private buildClosingLines(
    accounts: ChartOfAccounts[],
    balances: Map<string, AccountBalance>,
    retainedEarnings: ChartOfAccounts,
  ): {
    lines: JournalLineInput[];
    netProfit: number;
  } {
    const lines: JournalLineInput[] = [];

    let totalIncome = 0;
    let totalExpense = 0;

    for (const account of accounts) {
      const balance = balances.get(account.id);

      if (!balance) continue;

      if (account.account_type === AccountType.INCOME) {
        const normalBalance = balance.credit - balance.debit;

        totalIncome += normalBalance;

        if (normalBalance > 0) {
          lines.push({
            account_id: account.id,
            debit: this.fromCents(normalBalance),
            credit: 0,
          });
        } else if (normalBalance < 0) {
          lines.push({
            account_id: account.id,
            debit: 0,
            credit: this.fromCents(Math.abs(normalBalance)),
          });
        }
      }

      if (account.account_type === AccountType.EXPENSE) {
        const normalBalance = balance.debit - balance.credit;

        totalExpense += normalBalance;

        if (normalBalance > 0) {
          lines.push({
            account_id: account.id,
            debit: 0,
            credit: this.fromCents(normalBalance),
          });
        } else if (normalBalance < 0) {
          lines.push({
            account_id: account.id,
            debit: this.fromCents(Math.abs(normalBalance)),
            credit: 0,
          });
        }
      }
    }

    const netProfit = totalIncome - totalExpense;

    if (netProfit > 0) {
      lines.push({
        account_id: retainedEarnings.id,
        debit: 0,
        credit: this.fromCents(netProfit),
      });
    } else if (netProfit < 0) {
      lines.push({
        account_id: retainedEarnings.id,
        debit: this.fromCents(Math.abs(netProfit)),
        credit: 0,
      });
    }

    return {
      lines,
      netProfit,
    };
  }

  // CREATE NEXT YEAR OPENING BALANCES
  private buildOpeningLines(
    accounts: ChartOfAccounts[],
    balances: Map<string, AccountBalance>,
    retainedEarnings: ChartOfAccounts,
    netProfit: number,
  ): JournalLineInput[] {
    const lines: JournalLineInput[] = [];

    for (const account of accounts) {
      if (
        account.account_type !== AccountType.ASSET &&
        account.account_type !== AccountType.LIABILITY &&
        account.account_type !== AccountType.EQUITY
      ) {
        continue;
      }

      const balance = balances.get(account.id);

      let normalBalance = 0;

      if (balance) {
        if (account.account_type === AccountType.ASSET) {
          normalBalance = balance.debit - balance.credit;
        } else {
          normalBalance = balance.credit - balance.debit;
        }
      }

      if (account.id === retainedEarnings.id) {
        normalBalance += netProfit;
      }

      if (normalBalance === 0) continue;

      if (account.account_type === AccountType.ASSET) {
        lines.push({
          account_id: account.id,
          debit: normalBalance > 0
            ? this.fromCents(normalBalance)
            : 0,
          credit: normalBalance < 0
            ? this.fromCents(Math.abs(normalBalance))
            : 0,
        });
      } else {
        lines.push({
          account_id: account.id,
          debit: normalBalance < 0
            ? this.fromCents(Math.abs(normalBalance))
            : 0,
          credit: normalBalance > 0
            ? this.fromCents(normalBalance)
            : 0,
        });
      }
    }

    return lines;
  }

  // CREATE FINANCIAL YEAR
  async createFinancialYear(
    data: CreateFinancialYearDto,
    userId?: string,
    ipAddress?: string,
  ): Promise<FinancialYear> {
    const name = data?.name?.trim();

    if (!name) {
      throw new BadRequestException(
        'Financial year name is required',
      );
    }

    this.validateDates(data.start_date, data.end_date);

    const existingName = await this.fyRepository.findOne({
      where: { name },
    });

    if (existingName) {
      throw new ConflictException(
        'Financial year name already exists',
      );
    }

    await this.checkOverlap(data.start_date, data.end_date);

    // Automatically activate the first financial year.
    const existingYears = await this.fyRepository.count();

    const financialYear = this.fyRepository.create({
      name,
      start_date: data.start_date as any,
      end_date: data.end_date as any,
      status:
        existingYears === 0
          ? FinancialYearStatus.ACTIVE
          : FinancialYearStatus.CLOSED,
    });

    const saved = await this.fyRepository.save(financialYear);

    await this.auditService.log({
      user_id: userId ?? null,
      action: 'FINANCIAL_YEAR_CREATED',
      entity_type: 'FINANCIAL_YEAR',
      entity_id: saved.id,
      old_values: null,
      new_values: this.safeSnapshot(saved),
      ip_address: ipAddress ?? null,
    });

    return saved;
  }

  // AUTOMATICALLY CREATE THE NEXT FINANCIAL YEAR
  async ensureNextFinancialYear(
    currentYearId: string,
    nextYearName: string,
  ): Promise<FinancialYear> {
    const currentYear = await this.getFinancialYearById(
      currentYearId,
    );

    const currentEndDate = this.dateOnly(
      currentYear.end_date,
    );

    const nextStart = new Date(
      `${currentEndDate}T00:00:00.000Z`,
    );

    nextStart.setUTCDate(nextStart.getUTCDate() + 1);

    const nextStartDate = nextStart.toISOString().slice(0, 10);

    const nextEnd = new Date(
      Date.UTC(
        nextStart.getUTCFullYear() + 1,
        2,
        31,
      ),
    );

    const nextEndDate = nextEnd.toISOString().slice(0, 10);

    const existingByDate = await this.fyRepository.findOne({
      where: {
        start_date: nextStartDate as any,
        end_date: nextEndDate as any,
      },
    });

    if (existingByDate) {
      return existingByDate;
    }

    const existingByName = await this.fyRepository.findOne({
      where: {
        name: nextYearName,
      },
    });

    if (existingByName) {
      throw new ConflictException(
        'The next financial year name already exists with different dates.',
      );
    }

    await this.checkOverlap(nextStartDate, nextEndDate);

    const nextYear = this.fyRepository.create({
      name: nextYearName,
      start_date: nextStartDate as any,
      end_date: nextEndDate as any,
      status: FinancialYearStatus.CLOSED,
    });

    const saved = await this.fyRepository.save(nextYear);

    await this.auditService.log({
      user_id: null,
      action: 'FINANCIAL_YEAR_AUTO_CREATED',
      entity_type: 'FINANCIAL_YEAR',
      entity_id: saved.id,
      old_values: null,
      new_values: this.safeSnapshot(saved),
      ip_address: null,
    });

    return saved;
  }

  // UPDATE FINANCIAL YEAR
  async updateFinancialYear(
    id: string,
    data: UpdateFinancialYearDto,
    userId?: string,
    ipAddress?: string,
  ): Promise<FinancialYear> {
    const financialYear = await this.getFinancialYearById(id);

    if (financialYear.status === FinancialYearStatus.CLOSED) {
      throw new BadRequestException(
        'A closed financial year cannot be edited',
      );
    }

    const oldValues = this.safeSnapshot(financialYear);

    const startDate =
      data.start_date ?? this.dateOnly(financialYear.start_date);

    const endDate =
      data.end_date ?? this.dateOnly(financialYear.end_date);

    this.validateDates(startDate, endDate);

    await this.checkOverlap(startDate, endDate, id);

    const name = data.name?.trim();

    if (data.name !== undefined && !name) {
      throw new BadRequestException(
        'Financial year name is required',
      );
    }

    if (name && name !== financialYear.name) {
      const duplicate = await this.fyRepository.findOne({
        where: { name },
      });

      if (duplicate) {
        throw new ConflictException(
          'Financial year name already exists',
        );
      }
    }

    const datesChanged =
      data.start_date !== undefined ||
      data.end_date !== undefined;

    if (datesChanged) {
      const linkedCount = await this.getLinkedTransactionCount(id);

      if (linkedCount > 0) {
        throw new BadRequestException(
          'Financial year dates cannot be changed because transactions are linked to it',
        );
      }
    }

    Object.assign(financialYear, {
      ...data,
      ...(name !== undefined ? { name } : {}),
    });

    const updated = await this.fyRepository.save(financialYear);

    await this.auditService.log({
      user_id: userId ?? null,
      action: 'FINANCIAL_YEAR_UPDATED',
      entity_type: 'FINANCIAL_YEAR',
      entity_id: updated.id,
      old_values: oldValues,
      new_values: this.safeSnapshot(updated),
      ip_address: ipAddress ?? null,
    });

    return updated;
  }

  // ACTIVATE INITIAL FINANCIAL YEAR
  async activateFinancialYear(
    id: string,
    userId?: string,
    ipAddress?: string,
  ): Promise<FinancialYear> {
    const result = await this.dataSource.transaction(
      async (manager) => {
        const repository = manager.getRepository(FinancialYear);
        const journalRepository = manager.getRepository(JournalEntry);

        const financialYear = await repository.findOne({
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });

        if (!financialYear) {
          throw new NotFoundException('Financial year not found');
        }

        if (financialYear.status === FinancialYearStatus.ACTIVE) {
          throw new BadRequestException(
            'Financial year is already active',
          );
        }

        const activeYears = await repository.find({
          where: { status: FinancialYearStatus.ACTIVE },
        });

        if (activeYears.length > 0) {
          throw new ConflictException(
            'Another financial year is already active. Close it properly before activating another year.',
          );
        }

        const previousYears = await repository
          .createQueryBuilder('fy')
          .where('fy.end_date < :startDate', {
            startDate: this.dateOnly(financialYear.start_date),
          })
          .getMany();

        if (previousYears.length > 0) {
          throw new BadRequestException(
            'A subsequent financial year can only be activated through the year-end closing process.',
          );
        }

        const existingClose = await journalRepository.findOne({
          where: {
            idempotency_key: `FY_CLOSE_${id}`,
          },
        });

        if (existingClose) {
          throw new BadRequestException(
            'This financial year has already been closed.',
          );
        }

        const oldValues = null;

        financialYear.status = FinancialYearStatus.ACTIVE;

        const updated = await repository.save(financialYear);

        return {
          oldValues,
          updated,
        };
      },
    );

    await this.auditService.log({
      user_id: userId ?? null,
      action: 'FINANCIAL_YEAR_ACTIVATED',
      entity_type: 'FINANCIAL_YEAR',
      entity_id: result.updated.id,
      old_values: result.oldValues,
      new_values: this.safeSnapshot(result.updated),
      ip_address: ipAddress ?? null,
    });

    return result.updated;
  }

  // CLOSE FINANCIAL YEAR AND OPEN THE NEXT YEAR
  async closeFinancialYear(
    id: string,
    userId?: string,
    ipAddress?: string,
  ): Promise<FinancialYear> {
    if (!userId) {
      throw new BadRequestException(
        'A user ID is required to create financial year closing entries.',
      );
    }

    const result = await this.dataSource.transaction(
      async (manager) => {
        const fyRepository = manager.getRepository(FinancialYear);
        const accountRepository = manager.getRepository(ChartOfAccounts);
        const journalRepository = manager.getRepository(JournalEntry);

        const financialYear = await fyRepository.findOne({
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });

        if (!financialYear) {
          throw new NotFoundException('Financial year not found');
        }

        if (financialYear.status === FinancialYearStatus.CLOSED) {
          throw new BadRequestException(
            'Financial year is already closed',
          );
        }

        const activeYears = await fyRepository.find({
          where: { status: FinancialYearStatus.ACTIVE },
        });

        if (
          activeYears.length !== 1 ||
          activeYears[0].id !== financialYear.id
        ) {
          throw new ConflictException(
            'The selected financial year is not the only active financial year.',
          );
        }

        const startDate = this.dateOnly(financialYear.start_date);
        const endDate = this.dateOnly(financialYear.end_date);

        // Prevent early closing. Closing is eligible only after 31 March.
        const todayInIndia = new Intl.DateTimeFormat(
          'en-CA',
          {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
          },
        ).format(new Date());

        if (todayInIndia <= endDate) {
          throw new BadRequestException(
            `Financial year ${financialYear.name} cannot be closed before ${endDate}.`,
          );
        }

        const nextStart = new Date(
          `${endDate}T00:00:00.000Z`,
        );

        nextStart.setUTCDate(nextStart.getUTCDate() + 1);

        const nextStartDate = nextStart.toISOString().slice(0, 10);

        const allYears = await fyRepository.find();

        const nextFinancialYear = allYears.find(
          (year) =>
            this.dateOnly(year.start_date) === nextStartDate,
        );

        if (!nextFinancialYear) {
          throw new BadRequestException(
            `Create the next financial year starting ${nextStartDate} before closing this year.`,
          );
        }

        const lockedNextYear = await fyRepository.findOne({
          where: { id: nextFinancialYear.id },
          lock: { mode: 'pessimistic_write' },
        });

        if (!lockedNextYear) {
          throw new NotFoundException(
            'Next financial year not found',
          );
        }

        if (lockedNextYear.status !== FinancialYearStatus.CLOSED) {
          throw new ConflictException(
            'The next financial year must be inactive before this year can be closed.',
          );
        }

        const closeKey = `FY_CLOSE_${financialYear.id}`;
        const openingKey = `FY_OPEN_${lockedNextYear.id}`;

        const existingClose = await journalRepository.findOne({
          where: { idempotency_key: closeKey },
        });

        const existingOpening = await journalRepository.findOne({
          where: { idempotency_key: openingKey },
        });

        if (existingClose || existingOpening) {
          throw new ConflictException(
            'Closing or opening journals already exist. Reconcile the existing entries before retrying.',
          );
        }

        const outOfRangeCount = await journalRepository
          .createQueryBuilder('entry')
          .where('entry.financial_year_id = :id', {
            id: financialYear.id,
          })
          .andWhere('entry.status IN (:...statuses)', {
            statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
          })
          .andWhere(
            '(entry.posting_date < :startDate OR entry.posting_date > :endDate)',
            { startDate, endDate },
          )
          .getCount();

        if (outOfRangeCount > 0) {
          throw new BadRequestException(
            `${outOfRangeCount} posted journal(s) have dates outside this financial year. Correct the assignments before closing.`,
          );
        }

        await this.verifyReversalIntegrity(manager);

        const nextYearJournalCount = await journalRepository.count({
          where: {
            financial_year_id: lockedNextYear.id,
          },
        });

        if (nextYearJournalCount > 0) {
          throw new ConflictException(
            'The next financial year already contains journal entries. Reconcile them before generating opening balances.',
          );
        }

        const accounts = await accountRepository.find({
          order: { code: 'ASC' },
        });

        const retainedEarnings = accounts.find(
          (account) =>
            account.code === '3100' &&
            account.account_type === AccountType.EQUITY &&
            account.is_active,
        );

        if (!retainedEarnings) {
          throw new BadRequestException(
            'Active Retained Earnings account (code 3100) was not found.',
          );
        }

        const balances = await this.getFinancialYearBalances(
          manager,
          financialYear,
        );

        this.verifyTrialBalance(accounts, balances);

        const closingResult = this.buildClosingLines(
          accounts,
          balances,
          retainedEarnings,
        );

        const closingLines = closingResult.lines;
        const netProfit = closingResult.netProfit;

        const openingLines = this.buildOpeningLines(
          accounts,
          balances,
          retainedEarnings,
          netProfit,
        );

        const openingDebit = openingLines.reduce(
          (sum, line) => sum + this.toCents(line.debit),
          0,
        );

        const openingCredit = openingLines.reduce(
          (sum, line) => sum + this.toCents(line.credit),
          0,
        );

        if (openingDebit !== openingCredit) {
          throw new BadRequestException(
            'Opening balance journal is not balanced. Closing has been cancelled.',
          );
        }

        const oldCurrentValues = this.safeSnapshot(financialYear);
        const oldNextValues = this.safeSnapshot(lockedNextYear);

        if (closingLines.length > 0) {
          if (closingLines.length < 2) {
            throw new BadRequestException(
              'Closing journal must contain at least two lines.',
            );
          }

          const closingDebit = closingLines.reduce(
            (sum, line) => sum + this.toCents(line.debit),
            0,
          );

          const closingCredit = closingLines.reduce(
            (sum, line) => sum + this.toCents(line.credit),
            0,
          );

          if (closingDebit !== closingCredit) {
            throw new BadRequestException(
              'Year-end closing journal is not balanced.',
            );
          }

          await this.createSystemJournal(manager, {
            entry_number: `FY-CLOSE-${financialYear.id}`,
            narration: `Year-end closing entries for ${financialYear.name}`,
            posting_date: endDate,
            source_type: JournalSourceType.MANUAL,
            financial_year_id: financialYear.id,
            created_by_id: userId,
            idempotency_key: closeKey,
            lines: closingLines,
          });
        }

        if (openingLines.length > 0) {
          if (openingLines.length < 2) {
            throw new BadRequestException(
              'Opening journal must contain at least two lines.',
            );
          }

          await this.createSystemJournal(manager, {
            entry_number: `FY-OPEN-${lockedNextYear.id}`,
            narration: `Opening balances for ${lockedNextYear.name}`,
            posting_date: nextStartDate,
            source_type: JournalSourceType.OPENING,
            financial_year_id: lockedNextYear.id,
            created_by_id: userId,
            idempotency_key: openingKey,
            lines: openingLines,
          });
        }

        financialYear.status = FinancialYearStatus.CLOSED;
        lockedNextYear.status = FinancialYearStatus.ACTIVE;

        const updatedCurrent = await fyRepository.save(financialYear);
        const updatedNext = await fyRepository.save(lockedNextYear);

        return {
          oldCurrentValues,
          oldNextValues,
          updatedCurrent,
          updatedNext,
          netProfit,
        };
      },
    );

    await this.auditService.log({
      user_id: userId,
      action: 'FINANCIAL_YEAR_CLOSED',
      entity_type: 'FINANCIAL_YEAR',
      entity_id: result.updatedCurrent.id,
      old_values: result.oldCurrentValues,
      new_values: this.safeSnapshot(result.updatedCurrent),
      ip_address: ipAddress ?? null,
    });

    await this.auditService.log({
      user_id: userId,
      action: 'FINANCIAL_YEAR_ACTIVATED',
      entity_type: 'FINANCIAL_YEAR',
      entity_id: result.updatedNext.id,
      old_values: result.oldNextValues,
      new_values: this.safeSnapshot(result.updatedNext),
      ip_address: ipAddress ?? null,
    });

    return result.updatedCurrent;
  }

  // DELETE FINANCIAL YEAR
  async deleteFinancialYear(
    id: string,
    userId?: string,
    ipAddress?: string,
  ): Promise<{ message: string }> {
    const oldValues = await this.dataSource.transaction(
      async (manager) => {
        const repository = manager.getRepository(FinancialYear);

        const financialYear = await repository.findOne({
          where: { id },
          lock: {
            mode: 'pessimistic_write',
          },
        });

        if (!financialYear) {
          throw new NotFoundException(
            'Financial year not found',
          );
        }

        if (financialYear.status === FinancialYearStatus.ACTIVE) {
          throw new BadRequestException(
            'Active financial year cannot be deleted. Close it first.',
          );
        }

        const linkedCount = await this.getLinkedTransactionCount(
          id,
          manager,
        );

        if (linkedCount > 0) {
          throw new BadRequestException(
            `Cannot delete this financial year. ${linkedCount} linked transaction record(s) exist.`,
          );
        }

        const snapshot = this.safeSnapshot(financialYear);

        await repository.remove(financialYear);

        return snapshot;
      },
    );

    await this.auditService.log({
      user_id: userId ?? null,
      action: 'FINANCIAL_YEAR_DELETED',
      entity_type: 'FINANCIAL_YEAR',
      entity_id: id,
      old_values: oldValues,
      new_values: null,
      ip_address: ipAddress ?? null,
    });

    return {
      message: 'Financial year deleted successfully',
    };
  }
}


