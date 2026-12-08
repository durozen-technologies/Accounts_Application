import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { ChartOfAccounts } from '../accounting/entities/chart-of-accounts.entity';
import { JournalEntryLine } from '../accounting/entities/journal-entry-line.entity';
import { CashBankAccount } from '../cash-bank/entities/cash-bank-account.entity';
import { FinancialYear } from '../company/entities/financial-year.entity';
import { Expense } from '../expenses/entities/expense.entity';
import { PayrollRun } from '../payroll/entities/payroll-run.entity';
import { SalaryPayment } from '../payroll/entities/salary-payment.entity';
import { DashboardService } from '../dashboard/dashboard.service';
import { ExpenseType } from '../../shared/enums/expense-type.enum';
import { JournalStatus } from '../../shared/enums/journal-status.enum';
import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';
import { PayrollStatus } from '../../shared/enums/payroll-status.enum';
import { AuditService } from '../audit/audit.service';

@Injectable()
export class ReportsService {
  constructor(
    @InjectRepository(ChartOfAccounts)
    private readonly coaRepository: Repository<ChartOfAccounts>,

    @InjectRepository(JournalEntryLine)
    private readonly lineRepository: Repository<JournalEntryLine>,

    private readonly auditService?: AuditService,

    @InjectRepository(CashBankAccount)
    private readonly cashBankAccountRepository?: Repository<CashBankAccount>,

    @InjectRepository(FinancialYear)
    private readonly financialYearRepository?: Repository<FinancialYear>,

    @InjectRepository(Expense)
    private readonly expenseRepository?: Repository<Expense>,

    @InjectRepository(PayrollRun)
    private readonly payrollRunRepository?: Repository<PayrollRun>,

    @InjectRepository(SalaryPayment)
    private readonly salaryPaymentRepository?: Repository<SalaryPayment>,

    private readonly dashboardService?: DashboardService,
  ) {}

  // Record report generation or export without storing financial figures.
  async logReportAction(
    userId: string,
    action: 'GENERATE_REPORT' | 'EXPORT_REPORT',
    reportType: string,
    filters?: Record<string, any>,
  ) {
    if (!this.auditService) {
      throw new Error('AuditService is required to record report actions');
    }

    return this.auditService.log({
      user_id: userId,
      action,
      entity_type: 'FINANCIAL_REPORT',
      entity_id: null,
      old_values: null,
      new_values: {
        report_type: reportType,
        filters: filters || {},
      },
    });
  }

  private validateProfitLossDateRange(
    startDate?: string,
    endDate?: string,
  ): void {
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

  private validateReportDate(value: string, fieldName: string): void {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new BadRequestException(
        `${fieldName} must be a valid calendar date in YYYY-MM-DD format`,
      );
    }

    const date = new Date(`${value}T00:00:00.000Z`);
    if (
      Number.isNaN(date.getTime()) ||
      date.toISOString().slice(0, 10) !== value
    ) {
      throw new BadRequestException(
        `${fieldName} must be a valid calendar date in YYYY-MM-DD format`,
      );
    }
  }

  private dateOnly(value: Date | string): string {
    return value instanceof Date
      ? value.toISOString().slice(0, 10)
      : String(value).slice(0, 10);
  }

  // Profit and Loss Report
  async getProfitLoss(startDate?: string, endDate?: string) {
    this.validateProfitLossDateRange(startDate, endDate);

    const incomeAccounts = await this.coaRepository.find({
      where: { account_type: 'INCOME' as any },
      order: { code: 'ASC' },
    });

    const expenseAccounts = await this.coaRepository.find({
      where: { account_type: 'EXPENSE' as any },
      order: { code: 'ASC' },
    });

    const incomeDetails = [];
    let totalIncome = 0;

    for (const acc of incomeAccounts) {
      const q = this.lineRepository
        .createQueryBuilder('line')
        .leftJoin('line.journal_entry', 'entry')
        .where('line.account_id = :accId', { accId: acc.id })
        .andWhere('entry.status IN (:...statuses)', {
          statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
        });

      if (startDate) {
        q.andWhere('entry.posting_date >= :startDate', { startDate });
      }

      if (endDate) {
        q.andWhere('entry.posting_date <= :endDate', { endDate });
      }

      const res = await q
        .select('SUM(line.credit - line.debit)', 'net')
        .getRawOne();

      const amount = Number(res.net) || 0;

      if (amount !== 0) {
        totalIncome += amount;
        incomeDetails.push({
          code: acc.code,
          name: acc.name,
          amount,
        });
      }
    }

    const expenseDetails = [];
    let totalExpense = 0;

    for (const acc of expenseAccounts) {
      const q = this.lineRepository
        .createQueryBuilder('line')
        .leftJoin('line.journal_entry', 'entry')
        .where('line.account_id = :accId', { accId: acc.id })
        .andWhere('entry.status IN (:...statuses)', {
          statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
        });

      if (startDate) {
        q.andWhere('entry.posting_date >= :startDate', { startDate });
      }

      if (endDate) {
        q.andWhere('entry.posting_date <= :endDate', { endDate });
      }

      const res = await q
        .select('SUM(line.debit - line.credit)', 'net')
        .getRawOne();

      const amount = Number(res.net) || 0;

      if (amount !== 0) {
        totalExpense += amount;
        expenseDetails.push({
          code: acc.code,
          name: acc.name,
          amount,
        });
      }
    }

    const netProfit = totalIncome - totalExpense;

    return {
      period: {
        startDate: startDate || 'Start of FY',
        endDate: endDate || new Date().toISOString().split('T')[0],
      },
      income: {
        accounts: incomeDetails,
        total_income: Number(totalIncome.toFixed(2)),
      },
      expenses: {
        accounts: expenseDetails,
        total_expense: Number(totalExpense.toFixed(2)),
      },
      net_profit: Number(netProfit.toFixed(2)),
    };
  }

  // Balance Sheet Report
  async getBalanceSheet(asOfDate?: string) {
    const reportDate = asOfDate || new Date().toISOString().slice(0, 10);
    this.validateReportDate(reportDate, 'asOfDate');

    const assetAccounts = await this.coaRepository.find({
      where: { account_type: 'ASSET' as any },
      order: { code: 'ASC' },
    });

    const liabilityAccounts = await this.coaRepository.find({
      where: { account_type: 'LIABILITY' as any },
      order: { code: 'ASC' },
    });

    const equityAccounts = await this.coaRepository.find({
      where: { account_type: 'EQUITY' as any },
      order: { code: 'ASC' },
    });

    const assets = [];
    let totalAssets = 0;

    for (const acc of assetAccounts) {
      const q = this.lineRepository
        .createQueryBuilder('line')
        .leftJoin('line.journal_entry', 'entry')
        .where('line.account_id = :accId', { accId: acc.id })
        .andWhere('entry.status IN (:...statuses)', {
          statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
        });

      q.andWhere('entry.posting_date <= :asOfDate', { asOfDate: reportDate });

      const res = await q
        .select('SUM(line.debit - line.credit)', 'net')
        .getRawOne();

      const val = Number(res.net) || 0;

      if (val !== 0) {
        totalAssets += val;
        assets.push({
          code: acc.code,
          name: acc.name,
          amount: val,
        });
      }
    }

    const liabilities = [];
    let totalLiabilities = 0;

    for (const acc of liabilityAccounts) {
      const q = this.lineRepository
        .createQueryBuilder('line')
        .leftJoin('line.journal_entry', 'entry')
        .where('line.account_id = :accId', { accId: acc.id })
        .andWhere('entry.status IN (:...statuses)', {
          statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
        });

      q.andWhere('entry.posting_date <= :asOfDate', { asOfDate: reportDate });

      const res = await q
        .select('SUM(line.credit - line.debit)', 'net')
        .getRawOne();

      const val = Number(res.net) || 0;

      if (val !== 0) {
        totalLiabilities += val;
        liabilities.push({
          code: acc.code,
          name: acc.name,
          amount: val,
        });
      }
    }

    const equity = [];
    let totalEquity = 0;

    for (const acc of equityAccounts) {
      const q = this.lineRepository
        .createQueryBuilder('line')
        .leftJoin('line.journal_entry', 'entry')
        .where('line.account_id = :accId', { accId: acc.id })
        .andWhere('entry.status IN (:...statuses)', {
          statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
        });

      q.andWhere('entry.posting_date <= :asOfDate', { asOfDate: reportDate });

      const res = await q
        .select('SUM(line.credit - line.debit)', 'net')
        .getRawOne();

      const val = Number(res.net) || 0;

      if (val !== 0) {
        totalEquity += val;
        equity.push({
          code: acc.code,
          name: acc.name,
          amount: val,
        });
      }
    }

    // Calculate current-year earnings for retained earnings.
    // Do not pass a user ID here: the controller logs the Balance Sheet once.
    if (!this.financialYearRepository) {
      throw new Error('FinancialYear repository is required for Balance Sheet reports');
    }
    const financialYears = await this.financialYearRepository.find();
    const financialYear = financialYears.find((year) => {
      const start = this.dateOnly(year.start_date);
      const end = this.dateOnly(year.end_date);
      return start <= reportDate && reportDate <= end;
    });
    if (!financialYear) {
      throw new BadRequestException(
        `No financial year covers Balance Sheet date ${reportDate}`,
      );
    }

    const pnl = await this.getProfitLoss(
      this.dateOnly(financialYear.start_date),
      reportDate,
    );

    const currentYearProfit = pnl.net_profit;
    const finalTotalEquity = totalEquity + currentYearProfit;

    const totalLiabilitiesAndEquity =
      totalLiabilities + finalTotalEquity;

    const isBalanced =
      Math.abs(totalAssets - totalLiabilitiesAndEquity) < 0.05;

    return {
      as_of_date:
        reportDate,

      assets: {
        accounts: assets,
        total_assets: Number(totalAssets.toFixed(2)),
      },

      liabilities: {
        accounts: liabilities,
        total_liabilities: Number(totalLiabilities.toFixed(2)),
      },

      equity: {
        accounts: equity,
        current_year_earnings: currentYearProfit,
        total_equity: Number(finalTotalEquity.toFixed(2)),
      },

      total_liabilities_and_equity: Number(
        totalLiabilitiesAndEquity.toFixed(2),
      ),

      is_balanced: isBalanced,
    };
  }

  // Cash Flow Statement derived from configured cash/bank ledger movements.
  async getCashFlow(startDate?: string, endDate?: string) {
    this.validateProfitLossDateRange(startDate, endDate);
    if (!this.cashBankAccountRepository) {
      throw new Error('CashBankAccount repository is required for Cash Flow reports');
    }

    const allAccounts = await this.coaRepository.find({
      order: { code: 'ASC' },
    });
    const cashBankAccounts = await this.cashBankAccountRepository.find();
    const cashAccountIds = new Set(
      cashBankAccounts.map((account) => account.ledger_account_id),
    );
    const accountsById = new Map(allAccounts.map((account) => [account.id, account]));

    const q = this.lineRepository
      .createQueryBuilder('line')
      .leftJoinAndSelect('line.journal_entry', 'entry')
      .where('entry.status IN (:...statuses)', {
        statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
      });

    if (endDate) {
      q.andWhere('entry.posting_date <= :endDate', { endDate });
    }

    const lines = await q.getMany();

    type CashFlowJournal = {
      cashDelta: number;
      contraLines: Array<{ accountId: string; amount: number }>;
      postingDate: string;
      sourceType?: JournalSourceType;
      sourceId?: string | null;
      reversalOfId?: string | null;
      narration?: string | null;
    };
    const byJournal = new Map<string, CashFlowJournal>();

    for (const line of lines) {
      const entry = line.journal_entry;
      const entryId = entry?.id || line.journal_entry_id;
      if (!entryId) continue;
      if (!byJournal.has(entryId)) {
        byJournal.set(entryId, {
          cashDelta: 0,
          contraLines: [],
          postingDate: entry?.posting_date
            ? this.dateOnly(entry.posting_date)
            : '',
          sourceType: entry?.source_type,
          sourceId: entry?.source_id,
          reversalOfId: entry?.reversal_of_id,
          narration: entry?.narration,
        });
      }
      const group = byJournal.get(entryId)!;
      const netDebit = (Number(line.debit) || 0) - (Number(line.credit) || 0);
      if (cashAccountIds.has(line.account_id)) {
        group.cashDelta += netDebit;
      } else if (Math.abs(netDebit) > 0.0001) {
        group.contraLines.push({ accountId: line.account_id, amount: netDebit });
      }
    }

    const capitalExpenseIds = new Set<string>();
    const capitalSourceIds = [...new Set(
      [...byJournal.values()]
        .filter((group) => group.sourceType === JournalSourceType.EXPENSE && group.sourceId)
        .map((group) => group.sourceId as string),
    )];
    if (capitalSourceIds.length > 0 && this.expenseRepository) {
      const expenses = await this.expenseRepository.find({
        where: { id: In(capitalSourceIds) },
      });
      for (const expense of expenses) {
        if (
          (expense.is_fixed_asset ||
            expense.expense_type === ExpenseType.CAPITAL_PURCHASE)
        ) {
          capitalExpenseIds.add(expense.id);
        }
      }
    }

    type Activity = 'OPERATING' | 'INVESTING' | 'FINANCING' | 'UNCLASSIFIED' | 'INTERNAL';
    const classified = new Map<string, Activity>();
    const classify = (journalId: string, seen = new Set<string>()): Activity => {
      const cached = classified.get(journalId);
      if (cached) return cached;
      if (seen.has(journalId)) return 'UNCLASSIFIED';
      seen.add(journalId);
      const group = byJournal.get(journalId);
      if (!group || Math.abs(group.cashDelta) < 0.005) return 'INTERNAL';

      if (group.reversalOfId && byJournal.has(group.reversalOfId)) {
        const activity = classify(group.reversalOfId, seen);
        classified.set(journalId, activity);
        return activity;
      }

      const contraTypes = group.contraLines
        .map((line) => accountsById.get(line.accountId)?.account_type);
      const allEquity = contraTypes.length > 0 &&
        contraTypes.every((type) => type === 'EQUITY');
      if (allEquity) {
        classified.set(journalId, 'FINANCING');
        return 'FINANCING';
      }
      if (
        group.sourceType === JournalSourceType.EXPENSE &&
        group.sourceId &&
        capitalExpenseIds.has(group.sourceId)
      ) {
        classified.set(journalId, 'INVESTING');
        return 'INVESTING';
      }

      const operatingSources = new Set<JournalSourceType>([
        JournalSourceType.INVOICE,
        JournalSourceType.RECEIPT,
        JournalSourceType.CREDIT_NOTE,
        JournalSourceType.VENDOR_PAYMENT,
        JournalSourceType.VENDOR_DEBIT_NOTE,
        JournalSourceType.PAYROLL,
      ]);
      if (
        operatingSources.has(group.sourceType as JournalSourceType) ||
        group.sourceType === JournalSourceType.EXPENSE
      ) {
        classified.set(journalId, 'OPERATING');
        return 'OPERATING';
      }
      if (
        group.sourceType === JournalSourceType.VENDOR_BILL &&
        contraTypes.length > 0 &&
        contraTypes.every((type) => type === 'LIABILITY' || type === 'EXPENSE')
      ) {
        classified.set(journalId, 'OPERATING');
        return 'OPERATING';
      }
      if (
        group.sourceType === JournalSourceType.MANUAL &&
        contraTypes.length > 0 &&
        contraTypes.every((type) => type === 'INCOME' || type === 'EXPENSE')
      ) {
        classified.set(journalId, 'OPERATING');
        return 'OPERATING';
      }

      classified.set(journalId, 'UNCLASSIFIED');
      return 'UNCLASSIFIED';
    };

    const periodGroups = [...byJournal.entries()].filter(([, group]) =>
      (!startDate || group.postingDate >= startDate) &&
      (!endDate || group.postingDate <= endDate),
    );
    const activityTotals: Record<Activity, number> = {
      OPERATING: 0,
      INVESTING: 0,
      FINANCING: 0,
      UNCLASSIFIED: 0,
      INTERNAL: 0,
    };
    const unclassifiedMovements: Array<{
      journal_entry_id: string;
      date: string;
      source_type?: JournalSourceType;
      description?: string | null;
      amount: number;
    }> = [];

    for (const [journalId, group] of periodGroups) {
      const activity = classify(journalId);
      activityTotals[activity] += group.cashDelta;
      if (activity === 'UNCLASSIFIED') {
        unclassifiedMovements.push({
          journal_entry_id: journalId,
          date: group.postingDate,
          source_type: group.sourceType,
          description: group.narration,
          amount: Number(group.cashDelta.toFixed(2)),
        });
      }
    }

    const openingCashBalance = [...byJournal.values()]
      .filter((group) => startDate && group.postingDate < startDate)
      .reduce((total, group) => total + group.cashDelta, 0);
    const closingCashBalance = [...byJournal.values()]
      .filter((group) => !endDate || group.postingDate <= endDate)
      .reduce((total, group) => total + group.cashDelta, 0);
    const roundedOpeningBalance = Number(openingCashBalance.toFixed(2));
    const roundedClosingBalance = Number(closingCashBalance.toFixed(2));
    const roundedOperating = Number(activityTotals.OPERATING.toFixed(2));
    const roundedInvesting = Number(activityTotals.INVESTING.toFixed(2));
    const roundedFinancing = Number(activityTotals.FINANCING.toFixed(2));
    const roundedUnclassified = Number(activityTotals.UNCLASSIFIED.toFixed(2));
    const netChangeInCash = Number(
      (
        roundedOperating +
        roundedInvesting +
        roundedFinancing +
        roundedUnclassified
      ).toFixed(2),
    );
    const reconciliationDifference = Number(
      (roundedClosingBalance - roundedOpeningBalance - netChangeInCash).toFixed(2),
    );

    return {
      operating_activities: {
        net_cash_from_operations: roundedOperating,
      },

      investing_activities: {
        net_cash_from_investing: roundedInvesting,
      },

      financing_activities: {
        net_cash_from_financing: roundedFinancing,
      },

      unclassified_activities: {
        net_cash_from_unclassified: roundedUnclassified,
        movements: unclassifiedMovements,
      },
      opening_cash_balance: roundedOpeningBalance,
      closing_cash_balance: roundedClosingBalance,
      net_change_in_cash: netChangeInCash,
      reconciliation_difference: reconciliationDifference,
      is_reconciled: Math.abs(reconciliationDifference) < 0.01,
    };
  }

  async getReceivablesAgeingReport(asOfDate?: string) {
    if (!this.dashboardService) {
      throw new Error('DashboardService is required for Receivables Ageing reports');
    }
    if (asOfDate) this.validateReportDate(asOfDate, 'asOfDate');
    const ageing = await this.dashboardService.getReceivablesAgeing(
      undefined,
      asOfDate,
    );
    return {
      as_of_date: asOfDate || new Date().toISOString().slice(0, 10),
      current: ageing.current,
      days1_30: ageing.days_1_30,
      days31_60: ageing.days_31_60,
      days61_90: ageing.days_61_90,
      above90: ageing.above_90,
      total_outstanding: ageing.total,
    };
  }

  async getPayablesAgeingReport(asOfDate?: string) {
    if (!this.dashboardService) {
      throw new Error('DashboardService is required for Payables Ageing reports');
    }
    if (asOfDate) this.validateReportDate(asOfDate, 'asOfDate');
    const ageing = await this.dashboardService.getPayablesAgeing(
      undefined,
      asOfDate,
    );
    return {
      as_of_date: asOfDate || new Date().toISOString().slice(0, 10),
      current: ageing.current,
      days1_30: ageing.days_1_30,
      days31_60: ageing.days_31_60,
      days61_90: ageing.days_61_90,
      above90: ageing.above_90,
      total_payable: ageing.total,
    };
  }

  async getPayrollReport(filters: {
    startDate?: string;
    endDate?: string;
    financialYearId?: string;
    status?: string;
  } = {}) {
    if (
      filters.startDate !== undefined ||
      filters.endDate !== undefined
    ) {
      this.validateProfitLossDateRange(filters.startDate, filters.endDate);
    }
    if (
      filters.status &&
      !Object.values(PayrollStatus).includes(filters.status as PayrollStatus)
    ) {
      throw new BadRequestException('Invalid payroll status filter');
    }
    if (!this.payrollRunRepository || !this.salaryPaymentRepository) {
      throw new Error('Payroll repositories are required for Payroll reports');
    }

    const allRuns = await this.payrollRunRepository.find({
      relations: { items: { employee: true } },
      order: { payroll_year: 'ASC', payroll_month: 'ASC' },
    });
    const startMonth = filters.startDate?.slice(0, 7);
    const endMonth = filters.endDate?.slice(0, 7);
    const runs = allRuns.filter((run) => {
      const month = `${run.payroll_year}-${String(run.payroll_month).padStart(2, '0')}`;
      if (filters.financialYearId && run.financial_year_id !== filters.financialYearId) {
        return false;
      }
      if (filters.status && run.status !== filters.status) return false;
      if (startMonth && month < startMonth) return false;
      if (endMonth && month > endMonth) return false;
      return true;
    });

    const items = runs.flatMap((run) => run.items || []);
    const itemIds = items.map((item) => item.id);
    const payments = itemIds.length > 0
      ? await this.salaryPaymentRepository.find({
          where: { payroll_item_id: In(itemIds) },
          relations: { journal_entry: true },
        })
      : [];
    const validPayments = payments.filter(
      (payment) =>
        payment.journal_entry?.status === JournalStatus.POSTED &&
        !payment.journal_entry.reversed_by_id,
    );
    const paidByItem = new Map<string, number>();
    for (const payment of validPayments) {
      paidByItem.set(
        payment.payroll_item_id,
        (paidByItem.get(payment.payroll_item_id) || 0) +
          Number(payment.amount || 0),
      );
    }

    const postedStatuses = new Set<PayrollStatus>([
      PayrollStatus.POSTED,
      PayrollStatus.PARTIALLY_PAID,
      PayrollStatus.PAID,
    ]);
    const postedRuns = runs.filter((run) => postedStatuses.has(run.status));
    const unpostedRuns = runs.filter((run) =>
      [
        PayrollStatus.DRAFT,
        PayrollStatus.CALCULATED,
        PayrollStatus.APPROVED,
      ].includes(run.status),
    );
    const reversedRuns = runs.filter((run) => run.status === PayrollStatus.REVERSED);

    const postedJournalIds = postedRuns
      .map((run) => run.journal_entry_id)
      .filter((id): id is string => Boolean(id));
    const postingLines = postedJournalIds.length > 0
      ? await this.lineRepository.find({
          where: { journal_entry_id: In(postedJournalIds) },
        })
      : [];
    const debitsByJournal = new Map<string, number>();
    for (const line of postingLines) {
      debitsByJournal.set(
        line.journal_entry_id,
        (debitsByJournal.get(line.journal_entry_id) || 0) +
          Number(line.debit || 0),
      );
    }

    const round = (amount: number) => Number(amount.toFixed(2));
    const postedGross = round(postedRuns.reduce(
      (sum, run) => sum + Number(run.total_gross || 0),
      0,
    ));
    const postedJournalDebits = round(postedRuns.reduce(
      (sum, run) =>
        sum + (run.journal_entry_id
          ? debitsByJournal.get(run.journal_entry_id) || 0
          : 0),
      0,
    ));
    const rows = runs.flatMap((run) =>
      (run.items || []).map((item) => {
        const paidAmount = round(paidByItem.get(item.id) || 0);
        return {
          payroll_run_id: run.id,
          payroll_month: run.payroll_month,
          payroll_year: run.payroll_year,
          financial_year_id: run.financial_year_id,
          run_status: run.status,
          journal_entry_id: run.journal_entry_id,
          employee: item.employee
            ? {
                employee_code: item.employee.employee_code,
                name: item.employee.name,
                department: item.employee.department,
                designation: item.employee.designation,
              }
            : null,
          gross_earnings: Number(item.gross_earnings || 0),
          total_deductions: Number(item.total_deductions || 0),
          net_pay: Number(item.net_pay || 0),
          payment_status: item.payment_status,
          paid_amount: paidAmount,
          remaining_amount: round(
            Math.max(0, Number(item.net_pay || 0) - paidAmount),
          ),
        };
      }),
    );
    const postedPaid = round(
      postedRuns.reduce(
        (sum, run) =>
          sum +
          (run.items || []).reduce(
            (itemSum, item) => itemSum + (paidByItem.get(item.id) || 0),
            0,
          ),
        0,
      ),
    );

    return {
      period: {
        startDate: filters.startDate || null,
        endDate: filters.endDate || null,
        financialYearId: filters.financialYearId || null,
        status: filters.status || null,
      },
      summary: {
        posted_gross: postedGross,
        posted_deductions: round(postedRuns.reduce(
          (sum, run) => sum + Number(run.total_deductions || 0),
          0,
        )),
        posted_net_pay: round(postedRuns.reduce(
          (sum, run) => sum + Number(run.total_net_pay || 0),
          0,
        )),
        posted_paid: postedPaid,
        posted_remaining: round(Math.max(
          0,
          postedRuns.reduce(
            (sum, run) => sum + Number(run.total_net_pay || 0),
            0,
          ) - postedPaid,
        )),
        unposted_gross: round(unpostedRuns.reduce(
          (sum, run) => sum + Number(run.total_gross || 0),
          0,
        )),
        reversed_gross: round(reversedRuns.reduce(
          (sum, run) => sum + Number(run.total_gross || 0),
          0,
        )),
        posted_runs: postedRuns.length,
        unposted_runs: unpostedRuns.length,
        reversed_runs: reversedRuns.length,
      },
      accounting_reconciliation: {
        payroll_journal_debits: postedJournalDebits,
        payroll_gross: postedGross,
        difference: round(postedGross - postedJournalDebits),
        is_reconciled: Math.abs(postedGross - postedJournalDebits) < 0.01,
      },
      rows,
    };
  }
}
