import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, Repository, SelectQueryBuilder } from 'typeorm';
import { Invoice } from '../invoices/entities/invoice.entity';
import { VendorBill } from '../vendor-bills/entities/vendor-bill.entity';
import { CashBankAccount } from '../cash-bank/entities/cash-bank-account.entity';
import { JournalEntry } from '../accounting/entities/journal-entry.entity';
import { JournalEntryLine } from '../accounting/entities/journal-entry-line.entity';
import { ChartOfAccounts } from '../accounting/entities/chart-of-accounts.entity';
import { FinancialYear } from '../company/entities/financial-year.entity';

import { GstService } from '../gst/gst.service';

import { InvoiceStatus } from '../../shared/enums/invoice-status.enum';
import { BillStatus } from '../../shared/enums/bill-status.enum';
import { JournalStatus } from '../../shared/enums/journal-status.enum';
import { CashBankAccountType } from '../../shared/enums/cash-bank-account-type.enum';
import { Role } from '../../shared/enums/role.enum';
interface AgeingDocument {
  due_date: Date | string;
  balance_due: number;
}
import { AccountType } from '../../shared/enums/account-type.enum';
import { ReceivablesService } from '../receivables/receivables.service';
import { PayablesService } from '../payables/payables.service';

type TrendGranularity = 'day' | 'week' | 'month';

type TrendPeriod = {
  key: string;
  period: string;
  label: string;
  month: string;
};

export type VendorPaymentCommitmentStatus =
  | 'OVERDUE'
  | 'DUE_TODAY'
  | 'UPCOMING';

export type VendorPaymentCommitment = {
  id: string;
  vendor_name: string;
  bill_number: string | null;
  bill_date: string;
  due_date: string;
  outstanding_balance: number;
  status: VendorPaymentCommitmentStatus;
};

const TREND_MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

@Injectable()
export class DashboardService {
  constructor(
    @InjectRepository(Invoice)
    private readonly invoiceRepository: Repository<Invoice>,

    @InjectRepository(VendorBill)
    private readonly billRepository: Repository<VendorBill>,

    @InjectRepository(CashBankAccount)
    private readonly bankAccountRepository: Repository<CashBankAccount>,

    @InjectRepository(JournalEntry)
    private readonly journalRepository: Repository<JournalEntry>,

    @InjectRepository(JournalEntryLine)
    private readonly lineRepository: Repository<JournalEntryLine>,

    @InjectRepository(ChartOfAccounts)
    private readonly coaRepository: Repository<ChartOfAccounts>,

    private readonly gstService: GstService,
    private readonly receivablesService: ReceivablesService,
    private readonly payablesService: PayablesService,
    @Optional()
    @InjectRepository(FinancialYear)
    private readonly financialYearRepository?: Repository<FinancialYear>,
  ) {}

  private validateSummaryDateRange(startDate?: string, endDate?: string): void {
    if (startDate === undefined && endDate === undefined) return;

    if (startDate === undefined || endDate === undefined) {
      throw new BadRequestException(
        'startDate and endDate must be provided together',
      );
    }

    const isValidCalendarDate = (value: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const date = new Date(`${value}T00:00:00.000Z`);
      return !Number.isNaN(date.getTime())
        && date.toISOString().slice(0, 10) === value;
    };

    if (!isValidCalendarDate(startDate)) {
      throw new BadRequestException(
        'startDate must be a valid calendar date in YYYY-MM-DD format',
      );
    }
    if (!isValidCalendarDate(endDate)) {
      throw new BadRequestException(
        'endDate must be a valid calendar date in YYYY-MM-DD format',
      );
    }
    if (startDate > endDate) {
      throw new BadRequestException('startDate cannot be after endDate');
    }
  }

  async getSummary(startDate?: string, endDate?: string): Promise<Record<string, unknown>>;
  async getSummary(
    role: Role,
    startDate?: string,
    endDate?: string,
    financialYearId?: string,
  ): Promise<Record<string, unknown>>;
  async getSummary(
    roleOrStartDate?: Role | string,
    startDateOrEndDate?: string,
    requestedEndDate?: string,
    requestedFinancialYearId?: string,
  ): Promise<Record<string, unknown>> {
    const hasRole = Object.values(Role).some(
      (value) => value === roleOrStartDate,
    );
    const role = hasRole ? (roleOrStartDate as Role) : Role.CEO;
    const startDate = hasRole ? startDateOrEndDate : roleOrStartDate;
    const endDate = hasRole ? requestedEndDate : startDateOrEndDate;
    const financialYearId = hasRole ? requestedFinancialYearId : undefined;

    this.validateSummaryDateRange(startDate, endDate);

    let selectedFinancialYear: FinancialYear | null = null;

    if (financialYearId) {
      if (!this.financialYearRepository) {
        throw new Error('FinancialYear repository is required for FY filtering');
      }

      selectedFinancialYear = await this.financialYearRepository.findOne({
          where: { id: financialYearId },
        });

      if (!selectedFinancialYear) {
        throw new NotFoundException('Financial year not found');
      }
    }

    const financialYearStart = selectedFinancialYear
      ? this.dateOnly(selectedFinancialYear.start_date)
      : undefined;
    const financialYearEnd = selectedFinancialYear
      ? this.dateOnly(selectedFinancialYear.end_date)
      : undefined;
    const effectiveStartDate = financialYearStart
      ? startDate && startDate > financialYearStart
        ? startDate
        : financialYearStart
      : startDate;
    const effectiveEndDate = financialYearEnd
      ? endDate && endDate < financialYearEnd
        ? endDate
        : financialYearEnd
      : endDate;

    // 1. Receivables Ageing

    const receivablesReport = financialYearId
      ? await this.getReceivablesAgeing(financialYearId)
      : await this.receivablesService.getAgeingReport().then((report) => ({
          current: report.current ?? 0,
          days_1_30: report.days1_30 ?? 0,
          days_31_60: report.days31_60 ?? 0,
          days_61_90: report.days61_90 ?? 0,
          above_90: report.above90 ?? 0,
          total: report.total_outstanding,
        }));

    const receivables = receivablesReport.total;

    // 2. Payables Ageing

    const payablesReport = financialYearId
      ? await this.getPayablesAgeing(financialYearId)
      : await this.payablesService.getAgeingReport().then((report) => ({
          current: report.current ?? 0,
          days_1_30: report.days_1_30 ?? 0,
          days_31_60: report.days_31_60 ?? 0,
          days_61_90: report.days_61_90 ?? 0,
          above_90: report.above_90 ?? 0,
          total: report.total_payable,
        }));

    const payables = payablesReport.total;

    // 3. Cash and Bank Balances
    // These represent current overall balances.

    const bankAccounts =
      await this.bankAccountRepository.find();

    let cashBalance = 0;
    let bankBalance = 0;

    for (const account of bankAccounts) {
      const balance =
        Number(account.current_balance) || 0;

      if (
        account.account_type === CashBankAccountType.CASH ||
        account.account_type === CashBankAccountType.PETTY_CASH
      ) {
        cashBalance += balance;
      } else {
        bankBalance += balance;
      }
    }

    const availableFunds =
      cashBalance + bankBalance;

    // 4. Revenue and Expense Accounts

    const incomeAccounts =
      await this.coaRepository.find({
        where: {
          account_type: 'INCOME' as any,
        },
      });

    const expenseAccounts =
      await this.coaRepository.find({
        where: {
          account_type: 'EXPENSE' as any,
        },
      });

    const incomeIds =
      incomeAccounts.map((account) => account.id);

    const expenseIds =
      expenseAccounts.map((account) => account.id);

    let totalRevenue = 0;
    let totalExpenses = 0;

    // Revenue

    if (incomeIds.length > 0) {
      const query = this.lineRepository
        .createQueryBuilder('line')
        .innerJoin('line.journal_entry', 'entry')
        .where('line.account_id IN (:...incomeIds)', {
          incomeIds,
        })
        .andWhere('entry.status IN (:...statuses)', {
          statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
        });

      this.applyJournalFilters(
        query,
        effectiveStartDate,
        effectiveEndDate,
        financialYearId,
      );

      const result = await query
        .select(
          'SUM(line.credit - line.debit)',
          'net_income',
        )
        .getRawOne();

      totalRevenue =
        Number(result?.net_income) || 0;
    }

    // Expenses

    if (expenseIds.length > 0) {
      const query = this.lineRepository
        .createQueryBuilder('line')
        .innerJoin('line.journal_entry', 'entry')
        .where('line.account_id IN (:...expenseIds)', {
          expenseIds,
        })
        .andWhere('entry.status IN (:...statuses)', {
          statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
        });

      this.applyJournalFilters(
        query,
        effectiveStartDate,
        effectiveEndDate,
        financialYearId,
      );

      const result = await query
        .select(
          'SUM(line.debit - line.credit)',
          'net_expense',
        )
        .getRawOne();

      totalExpenses =
        Number(result?.net_expense) || 0;
    }

    const netProfit =
      totalRevenue - totalExpenses;

    // 5. GST Position

    let netGstPayable: number | undefined;

    if (role === Role.CEO) {
      const gstReport =
        await this.gstService.getGstr3bReport(
          effectiveStartDate,
          effectiveEndDate,
        );

      netGstPayable =
        Number(
          gstReport?.net_tax_position?.total_net_payable,
        ) || 0;
    }

    // 6. Salary Payable Account (2200)

    const salaryAccount =
      await this.coaRepository.findOne({
        where: {
          code: '2200',
        },
      });

    let salaryPayable = 0;

    if (salaryAccount) {
      const query = this.lineRepository
        .createQueryBuilder('line')
        .innerJoin('line.journal_entry', 'entry')
        .where('line.account_id = :accountId', {
          accountId: salaryAccount.id,
        })
        .andWhere('entry.status IN (:...statuses)', {
          statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
        });

      if (financialYearId) {
        query.andWhere(
          'entry.financial_year_id = :financialYearId',
          { financialYearId },
        );
      }

      // Salary payable is a balance, so the selected
      // period's start date is not used here.
      if (effectiveEndDate) {
        query.andWhere(
          'entry.posting_date <= :endDate',
          { endDate: effectiveEndDate },
        );
      }

      const result = await query
        .select(
          'SUM(line.credit - line.debit)',
          'net',
        )
        .getRawOne();

      salaryPayable =
        Number(result?.net) || 0;
    }

    // 7. Return Dashboard Summary

    return {
      total_revenue: Number(totalRevenue.toFixed(2)),
      total_expenses: Number(totalExpenses.toFixed(2)),
      net_profit: Number(netProfit.toFixed(2)),

      receivables: Number(receivables.toFixed(2)),
      payables: Number(payables.toFixed(2)),

      receivables_ageing: receivablesReport,
      payables_ageing: payablesReport,

      cash_balance: Number(cashBalance.toFixed(2)),
      bank_balance: Number(bankBalance.toFixed(2)),
      available_funds: Number(availableFunds.toFixed(2)),

      salary_payable: Number(salaryPayable.toFixed(2)),

      ...(netGstPayable !== undefined && {
        net_gst_payable: netGstPayable,
      }),

      currency: 'INR',
    };
  }

  // ==========================================
  // APPLY JOURNAL FILTERS
  // ==========================================

  private applyJournalFilters(
    query: SelectQueryBuilder<JournalEntryLine>,
    startDate?: string,
    endDate?: string,
    financialYearId?: string,
  ) {
    if (financialYearId) {
      query.andWhere(
        'entry.financial_year_id = :financialYearId',
        { financialYearId },
      );
      query.andWhere(
        '(entry.idempotency_key IS NULL OR entry.idempotency_key != :closingKey)',
        { closingKey: `FY_CLOSE_${financialYearId}` },
      );
    }

    query.andWhere('entry.reversal_of_id IS NULL');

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
  }

  private dateOnly(value: Date | string): string {
    return value instanceof Date
      ? value.toISOString().slice(0, 10)
      : String(value).slice(0, 10);
  }

  // ==========================================
  // RECEIVABLES AGEING
  // ==========================================

  async getReceivablesAgeing(
    financialYearId?: string,
  ) {
    const query = this.invoiceRepository
      .createQueryBuilder('invoice')
      .where('invoice.status IN (:...statuses)', {
        statuses: [
          InvoiceStatus.POSTED,
          InvoiceStatus.PARTIALLY_PAID,
        ],
      });

    if (financialYearId) {
      query.andWhere(
        'invoice.financial_year_id = :financialYearId',
        { financialYearId },
      );
    }

    const invoices = await query.getMany();

    return this.calculateAgeing(invoices);
  }

  // ==========================================
  // PAYABLES AGEING
  // ==========================================

  async getPayablesAgeing(
    financialYearId?: string,
  ) {
    const query = this.billRepository
      .createQueryBuilder('bill')
      .where('bill.status IN (:...statuses)', {
        statuses: [
          BillStatus.POSTED,
          BillStatus.PARTIALLY_PAID,
        ],
      });

    if (financialYearId) {
      query.andWhere(
        'bill.financial_year_id = :financialYearId',
        { financialYearId },
      );
    }

    const bills = await query.getMany();

    return this.calculateAgeing(bills);
  }

  // ==========================================
  // COMMON AGEING CALCULATION
  // ==========================================

  private calculateAgeing(
    documents: AgeingDocument[],
  ) {
    const today = new Date();

    const todayUtc = Date.UTC(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
    );

    let current = 0;
    let days1To30 = 0;
    let days31To60 = 0;
    let days61To90 = 0;
    let above90 = 0;

    for (const document of documents) {
      const dueDateString =
        String(document.due_date).slice(0, 10);

      const [year, month, day] =
        dueDateString.split('-').map(Number);

      const dueUtc = Date.UTC(
        year,
        month - 1,
        day,
      );

      const daysPastDue = Math.floor(
        (todayUtc - dueUtc) /
          (1000 * 60 * 60 * 24),
      );

      const balance =
        Number(document.balance_due) || 0;

      if (daysPastDue <= 0) {
        current += balance;
      } else if (daysPastDue <= 30) {
        days1To30 += balance;
      } else if (daysPastDue <= 60) {
        days31To60 += balance;
      } else if (daysPastDue <= 90) {
        days61To90 += balance;
      } else {
        above90 += balance;
      }
    }

    const total =
      current +
      days1To30 +
      days31To60 +
      days61To90 +
      above90;

    return {
      current: Number(current.toFixed(2)),
      days_1_30: Number(days1To30.toFixed(2)),
      days_31_60: Number(days31To60.toFixed(2)),
      days_61_90: Number(days61To90.toFixed(2)),
      above_90: Number(above90.toFixed(2)),
      total: Number(total.toFixed(2)),
    };
  }

  private validateTrendDateRange(
    startDate?: string,
    endDate?: string,
  ): { startDate: string; endDate: string; isFinancialYear: boolean } {
    const isValidIsoDate = (value: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const [year, month, day] = value.split('-').map(Number);
      const date = new Date(Date.UTC(year, month - 1, day));
      return date.getUTCFullYear() === year
        && date.getUTCMonth() === month - 1
        && date.getUTCDate() === day;
    };

    if (startDate && !isValidIsoDate(startDate)) {
      throw new BadRequestException('Invalid startDate');
    }
    if (endDate && !isValidIsoDate(endDate)) {
      throw new BadRequestException('Invalid endDate');
    }

    if (startDate && endDate && startDate > endDate) {
      throw new BadRequestException('startDate cannot be after endDate');
    }

    if ((startDate && !endDate) || (!startDate && endDate)) {
      throw new BadRequestException('startDate and endDate must be provided together');
    }

    if (!startDate && !endDate) {
      const now = new Date();
      const year = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
      return {
        startDate: `${year}-04-01`,
        endDate: `${year + 1}-03-31`,
        isFinancialYear: true,
      };
    }

    const effectiveStart = startDate ?? endDate as string;
    const effectiveEnd = endDate ?? startDate as string;
    const isFinancialYear = effectiveStart.slice(5) === '04-01'
      && effectiveEnd.slice(5) === '03-31'
      && Number(effectiveEnd.slice(0, 4)) === Number(effectiveStart.slice(0, 4)) + 1;

    return {
      startDate: effectiveStart,
      endDate: effectiveEnd,
      isFinancialYear,
    };
  }

  private getFinancialYearPeriods(startDate: string): string[] {
    const startYear = Number(startDate.slice(0, 4));
    const periods: string[] = [];

    for (let month = 4; month <= 12; month += 1) {
      periods.push(`${startYear}-${String(month).padStart(2, '0')}`);
    }
    for (let month = 1; month <= 3; month += 1) {
      periods.push(`${startYear + 1}-${String(month).padStart(2, '0')}`);
    }

    return periods;
  }

  private getCustomPeriods(startDate: string, endDate: string): string[] {
    const first = new Date(`${startDate.slice(0, 7)}-01T00:00:00Z`);
    const last = new Date(`${endDate.slice(0, 7)}-01T00:00:00Z`);
    const periods: string[] = [];

    for (
      let cursor = new Date(first);
      cursor <= last;
      cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1))
    ) {
      periods.push(
        `${cursor.getUTCFullYear()}-${String(cursor.getUTCMonth() + 1).padStart(2, '0')}`,
      );
    }

    return periods;
  }

  private getTrendGranularity(
    startDate: string,
    endDate: string,
    isFinancialYear: boolean,
  ): TrendGranularity {
    if (isFinancialYear) return 'month';

    const start = new Date(`${startDate}T00:00:00Z`);
    const end = new Date(`${endDate}T00:00:00Z`);
    const rangeDays =
      Math.floor((end.getTime() - start.getTime()) / 86400000) + 1;

    if (rangeDays <= 31) return 'day';
    if (rangeDays <= 90) return 'week';
    return 'month';
  }

  private getTrendPeriods(
    startDate: string,
    endDate: string,
    granularity: TrendGranularity,
    isFinancialYear: boolean,
  ): TrendPeriod[] {
    const toIsoDate = (date: Date) => date.toISOString().slice(0, 10);
    const getMonth = (date: string) =>
      TREND_MONTH_NAMES[Number(date.slice(5, 7)) - 1];
    const getShortDate = (date: string) =>
      `${getMonth(date)} ${Number(date.slice(8, 10))}`;

    if (granularity === 'day') {
      const start = new Date(`${startDate}T00:00:00Z`);
      const end = new Date(`${endDate}T00:00:00Z`);
      const periods: TrendPeriod[] = [];

      for (
        let cursor = new Date(start);
        cursor <= end;
        cursor.setUTCDate(cursor.getUTCDate() + 1)
      ) {
        const period = toIsoDate(cursor);
        periods.push({
          key: period,
          period,
          label: getShortDate(period),
          month: getMonth(period),
        });
      }

      return periods;
    }

    if (granularity === 'week') {
      const start = new Date(`${startDate}T00:00:00Z`);
      const end = new Date(`${endDate}T00:00:00Z`);
      const firstWeek = new Date(start);
      firstWeek.setUTCDate(
        firstWeek.getUTCDate() - ((firstWeek.getUTCDay() + 6) % 7),
      );
      const periods: TrendPeriod[] = [];

      for (
        let cursor = firstWeek;
        cursor <= end;
        cursor = new Date(Date.UTC(
          cursor.getUTCFullYear(),
          cursor.getUTCMonth(),
          cursor.getUTCDate() + 7,
        ))
      ) {
        const period = toIsoDate(cursor);
        const clippedStart = cursor < start ? start : cursor;
        const weekEnd = new Date(Date.UTC(
          cursor.getUTCFullYear(),
          cursor.getUTCMonth(),
          cursor.getUTCDate() + 6,
        ));
        const clippedEnd = weekEnd > end ? end : weekEnd;
        const startLabel = getShortDate(toIsoDate(clippedStart));
        const endLabel = getShortDate(toIsoDate(clippedEnd));
        const sameMonth = clippedStart.getUTCMonth() === clippedEnd.getUTCMonth();
        const label = clippedStart.getTime() === clippedEnd.getTime()
          ? startLabel
          : sameMonth
            ? `${TREND_MONTH_NAMES[clippedStart.getUTCMonth()]} ${clippedStart.getUTCDate()}-${clippedEnd.getUTCDate()}`
            : `${startLabel}-${endLabel}`;

        periods.push({
          key: period,
          period: toIsoDate(clippedStart),
          label,
          month: getMonth(toIsoDate(clippedStart)),
        });
      }

      return periods;
    }

    const monthPeriods = isFinancialYear
      ? this.getFinancialYearPeriods(startDate)
      : this.getCustomPeriods(startDate, endDate);

    return monthPeriods.map((period) => {
      const month = TREND_MONTH_NAMES[Number(period.slice(5, 7)) - 1];
      return {
        key: period,
        period,
        label: `${month} ${period.slice(0, 4)}`,
        month,
      };
    });
  }

  // Income vs expense trend with a period appropriate to the selected range.
  async getIncomeExpensesTrend(startDate?: string, endDate?: string) {
    const validated = this.validateTrendDateRange(startDate, endDate);
    const granularity = this.getTrendGranularity(
      validated.startDate,
      validated.endDate,
      validated.isFinancialYear,
    );
    const accounts = await this.coaRepository.find({
      where: [
        { account_type: AccountType.INCOME },
        { account_type: AccountType.EXPENSE },
      ],
    });

    const accountIds = accounts.map((account) => account.id);
    const totalsByPeriod = new Map<string, { revenue: number; expenses: number }>();
    const periodExpression = granularity === 'day'
      ? "TO_CHAR(entry.posting_date, 'YYYY-MM-DD')"
      : granularity === 'week'
        ? "TO_CHAR(DATE_TRUNC('week', entry.posting_date), 'YYYY-MM-DD')"
        : "TO_CHAR(entry.posting_date, 'YYYY-MM')";

    if (accountIds.length > 0) {
      const query = this.lineRepository
        .createQueryBuilder('line')
        .leftJoin('line.journal_entry', 'entry')
        .leftJoin('line.account', 'account')
        .where('line.account_id IN (:...accountIds)', { accountIds })
        .andWhere('entry.status = :status', { status: JournalStatus.POSTED })
        .andWhere('account.account_type IN (:...accountTypes)', {
          accountTypes: [AccountType.INCOME, AccountType.EXPENSE],
        })
        .andWhere('entry.posting_date >= :startDate', {
          startDate: validated.startDate,
        })
        .andWhere('entry.posting_date <= :endDate', {
          endDate: validated.endDate,
        })
        .select(periodExpression, 'period')
        .addSelect(
          `SUM(CASE WHEN account.account_type = '${AccountType.INCOME}' THEN line.credit - line.debit ELSE 0 END)`,
          'income',
        )
        .addSelect(
          `SUM(CASE WHEN account.account_type = '${AccountType.EXPENSE}' THEN line.debit - line.credit ELSE 0 END)`,
          'expense',
        )
        .groupBy(periodExpression);

      const rows = await query.getRawMany<{
        period: string;
        income: string | number | null;
        expense: string | number | null;
      }>();

      for (const row of rows) {
        totalsByPeriod.set(row.period, {
          revenue: Number(row.income) || 0,
          expenses: Number(row.expense) || 0,
        });
      }
    }

    const periods = this.getTrendPeriods(
      validated.startDate,
      validated.endDate,
      granularity,
      validated.isFinancialYear,
    );

    return periods.map(({ key, period, label, month }) => {
      const totals = totalsByPeriod.get(key) ?? { revenue: 0, expenses: 0 };
      const revenue = Number(totals.revenue.toFixed(2));
      const expenses = Number(totals.expenses.toFixed(2));
      return {
        month,
        period,
        label,
        revenue,
        expenses,
        profit: Number((revenue - expenses).toFixed(2)),
      };
    });
  }

  // Recent 10 transactions
  async getRecentTransactions(financialYearId?: string) {
    return this.journalRepository.find({
      where: {
        status: JournalStatus.POSTED,
        ...(financialYearId ? { financial_year_id: financialYearId } : {}),
      },
      relations: ['lines', 'lines.account'],
      order: { posting_date: 'DESC', created_at: 'DESC' },
      take: 10,
    });
  }

  private toCalendarDate(value: Date | string): string {
    return value instanceof Date
      ? value.toISOString().slice(0, 10)
      : value.slice(0, 10);
  }

  private parseCalendarDate(value: unknown): string | null {
    let calendarDate: string;

    if (value instanceof Date) {
      if (Number.isNaN(value.getTime())) return null;
      calendarDate = value.toISOString().slice(0, 10);
    } else if (typeof value === 'string') {
      calendarDate = value;
    } else {
      return null;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(calendarDate)) return null;

    const parsedDate = new Date(`${calendarDate}T00:00:00.000Z`);
    if (
      Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== calendarDate
    ) {
      return null;
    }

    return calendarDate;
  }

  async getVendorPaymentCommitments(asOfDate = new Date()): Promise<VendorPaymentCommitment[]> {
    const today = this.parseCalendarDate(asOfDate);
    if (!today) throw new BadRequestException('Invalid commitments date');

    const bills = await this.billRepository.find({
      where: [
        { status: BillStatus.POSTED, balance_due: MoreThan(0) },
        { status: BillStatus.PARTIALLY_PAID, balance_due: MoreThan(0) },
      ],
      relations: ['vendor'],
      order: {
        due_date: 'ASC',
        bill_number: 'ASC',
        id: 'ASC',
      },
    });

    const eligibleBills = bills.filter((bill) =>
      (bill.status === BillStatus.POSTED ||
        bill.status === BillStatus.PARTIALLY_PAID) &&
      Number(bill.balance_due) > 0,
    );

    return eligibleBills.flatMap((bill) => {
      const dueDate = this.parseCalendarDate(bill.due_date);
      // Invalid or missing due dates are excluded because they cannot be classified reliably.
      if (!dueDate) return [];

      const status: VendorPaymentCommitmentStatus = dueDate < today
        ? 'OVERDUE'
        : dueDate === today
          ? 'DUE_TODAY'
          : 'UPCOMING';

      return [{
        id: bill.id,
        vendor_name: bill.vendor?.name?.trim() || 'Vendor unavailable',
        bill_number: bill.bill_number ?? null,
        bill_date: this.toCalendarDate(bill.bill_date),
        due_date: dueDate,
        outstanding_balance: Number(bill.balance_due),
        status,
      }];
    });
  }
}
