import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { ReportsService } from './reports.service';
import { JournalStatus } from '../../shared/enums/journal-status.enum';
import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';
import { PayrollStatus } from '../../shared/enums/payroll-status.enum';

describe('ReportsService journal reversal accounting', () => {
  it('nets reversed 500 revenue/cash and keeps unrelated 1200 posted entries in P&L and Balance Sheet', async () => {
    const accountsByType: Record<string, any[]> = {
      INCOME: [{ id: 'sales', code: '4000', name: 'Sales', account_type: 'INCOME' }],
      EXPENSE: [{ id: 'rent', code: '5000', name: 'Rent', account_type: 'EXPENSE' }],
      ASSET: [{ id: 'cash', code: '1000', name: 'Cash', account_type: 'ASSET' }],
      LIABILITY: [],
      EQUITY: [],
    };

    const lines = [
      // Unrelated posted revenue: +1200
      { account_id: 'cash', debit: 1200, credit: 0, status: JournalStatus.POSTED },
      { account_id: 'sales', debit: 0, credit: 1200, status: JournalStatus.POSTED },
      // Original reversed 500 entry + posted 500 reversal
      { account_id: 'cash', debit: 500, credit: 0, status: JournalStatus.REVERSED },
      { account_id: 'sales', debit: 0, credit: 500, status: JournalStatus.REVERSED },
      { account_id: 'cash', debit: 0, credit: 500, status: JournalStatus.POSTED },
      { account_id: 'sales', debit: 500, credit: 0, status: JournalStatus.POSTED },
    ];

    const queries: Array<{
      conditions: Array<{ expression: string; parameters?: Record<string, unknown> }>;
    }> = [];
    const makeQb = () => {
      const query = {
        conditions: [] as Array<{
          expression: string;
          parameters?: Record<string, unknown>;
        }>,
      };
      queries.push(query);
      let accId = '';
      let statuses: JournalStatus[] = [];
      let mode: 'credit-minus-debit' | 'debit-minus-credit' = 'debit-minus-credit';
      const qb: any = {
        leftJoin: () => qb,
        where: (expression: string, p: any) => {
          accId = p.accId;
          query.conditions.push({ expression, parameters: p });
          return qb;
        },
        andWhere: (expression: string, p: any) => {
          query.conditions.push({ expression, parameters: p });
          if (Array.isArray(p?.statuses)) statuses = p.statuses;
          else if (p?.status) statuses = [p.status];
          return qb;
        },
        select: (expr: string) => {
          mode = expr.includes('credit - line.debit') ? 'credit-minus-debit' : 'debit-minus-credit';
          return qb;
        },
        getRawOne: async () => {
          const matching = lines.filter(
            (l) => l.account_id === accId && statuses.includes(l.status),
          );
          const net = matching.reduce(
            (sum, l) =>
              sum + (mode === 'credit-minus-debit' ? l.credit - l.debit : l.debit - l.credit),
            0,
          );
          return { net };
        },
      };
      return qb;
    };

    const service = new ReportsService(
      { find: vi.fn(async ({ where }: any) => accountsByType[where.account_type] || []) } as any,
      { createQueryBuilder: vi.fn(makeQb) } as any,
      { log: vi.fn() } as any,
      { find: vi.fn(async () => []) } as any,
      {
        find: vi.fn(async () => [
          { start_date: '2026-04-01', end_date: '2027-03-31' },
        ]),
      } as any,
    );

    const pnl = await service.getProfitLoss();
    expect(pnl.income.total_income).toBe(1200);
    expect(pnl.expenses.total_expense).toBe(0);
    expect(pnl.net_profit).toBe(1200);

    const bs = await service.getBalanceSheet('2027-01-15');
    expect(bs.assets.total_assets).toBe(1200);
    expect(bs.equity.current_year_earnings).toBe(1200);
    expect(bs.total_liabilities_and_equity).toBe(1200);
    expect(bs.is_balanced).toBe(true);
    expect(queries.some((query) => query.conditions.some(
      ({ expression, parameters }) =>
        expression === 'entry.posting_date <= :asOfDate' &&
        parameters?.asOfDate === '2027-01-15',
    ))).toBe(true);
    expect(queries.some((query) => query.conditions.some(
      ({ expression, parameters }) =>
        expression === 'entry.posting_date >= :startDate' &&
        parameters?.startDate === '2026-04-01',
    ))).toBe(true);
  });

  it('derives cash flow from actual posted cash/bank lines instead of equating cash to accrual profit', async () => {
    const allAccounts = [
      { id: 'cash', code: '1000', name: 'Cash in Hand', account_type: 'ASSET' },
      { id: 'bank', code: '1010', name: 'Bank Account', account_type: 'ASSET' },
      { id: 'ar', code: '1100', name: 'Accounts Receivable', account_type: 'ASSET' },
      { id: 'equip', code: '1500', name: 'Office Equipment', account_type: 'ASSET' },
      { id: 'equity', code: '3000', name: "Owner's Capital", account_type: 'EQUITY' },
      { id: 'sales', code: '4000', name: 'Sales', account_type: 'INCOME' },
    ];

    const journalLines = [
      // Accrual credit sale: 2000 (not yet collected in cash)
      { journal_entry_id: 'j-sale', account_id: 'ar', debit: 2000, credit: 0, journal_entry: { id: 'j-sale', status: JournalStatus.POSTED } },
      { journal_entry_id: 'j-sale', account_id: 'sales', debit: 0, credit: 2000, journal_entry: { id: 'j-sale', status: JournalStatus.POSTED } },
      // Financing: +10000 capital introduced
      { journal_entry_id: 'j-cap', account_id: 'cash', debit: 10000, credit: 0, journal_entry: { id: 'j-cap', status: JournalStatus.POSTED } },
      { journal_entry_id: 'j-cap', account_id: 'equity', debit: 0, credit: 10000, journal_entry: { id: 'j-cap', status: JournalStatus.POSTED } },
      // Investing: -3000 equipment purchased by cash
      { journal_entry_id: 'j-capex', account_id: 'equip', debit: 3000, credit: 0, journal_entry: { id: 'j-capex', status: JournalStatus.POSTED, source_type: JournalSourceType.EXPENSE, source_id: 'expense-capex' } },
      { journal_entry_id: 'j-capex', account_id: 'cash', debit: 0, credit: 3000, journal_entry: { id: 'j-capex', status: JournalStatus.POSTED, source_type: JournalSourceType.EXPENSE, source_id: 'expense-capex' } },
      // Internal transfer Cash -> Bank: 1500 (net cash change = 0)
      { journal_entry_id: 'j-xfer', account_id: 'bank', debit: 1500, credit: 0, journal_entry: { id: 'j-xfer', status: JournalStatus.POSTED } },
      { journal_entry_id: 'j-xfer', account_id: 'cash', debit: 0, credit: 1500, journal_entry: { id: 'j-xfer', status: JournalStatus.POSTED } },
      // Reversed 500 cash sale + reversal (nets to 0)
      { journal_entry_id: 'j-rev-orig', account_id: 'cash', debit: 500, credit: 0, journal_entry: { id: 'j-rev-orig', status: JournalStatus.REVERSED } },
      { journal_entry_id: 'j-rev-orig', account_id: 'sales', debit: 0, credit: 500, journal_entry: { id: 'j-rev-orig', status: JournalStatus.REVERSED } },
      { journal_entry_id: 'j-rev', account_id: 'cash', debit: 0, credit: 500, journal_entry: { id: 'j-rev', status: JournalStatus.POSTED } },
      { journal_entry_id: 'j-rev', account_id: 'sales', debit: 500, credit: 0, journal_entry: { id: 'j-rev', status: JournalStatus.POSTED } },
    ];

    const makeQb = () => {
      let accId: string | null = null;
      let statuses: JournalStatus[] = [];
      let mode: 'credit-minus-debit' | 'debit-minus-credit' = 'debit-minus-credit';
      const qb: any = {
        leftJoin: () => qb,
        leftJoinAndSelect: () => qb,
        where: (q: string, p: any) => {
          if (p?.accId) accId = p.accId;
          if (Array.isArray(p?.statuses)) statuses = p.statuses;
          return qb;
        },
        andWhere: (_q: string, p: any) => {
          if (Array.isArray(p?.statuses)) statuses = p.statuses;
          return qb;
        },
        select: (expr: string) => {
          mode = expr.includes('credit - line.debit') ? 'credit-minus-debit' : 'debit-minus-credit';
          return qb;
        },
        getRawOne: async () => {
          const matching = journalLines.filter(
            (l) => l.account_id === accId && statuses.includes(l.journal_entry.status),
          );
          const net = matching.reduce(
            (sum, l) =>
              sum + (mode === 'credit-minus-debit' ? l.credit - l.debit : l.debit - l.credit),
            0,
          );
          return { net };
        },
        getMany: async () =>
          journalLines.filter((l) => statuses.includes(l.journal_entry.status)),
      };
      return qb;
    };

    const service = new ReportsService(
      {
        find: vi.fn(async (opts?: any) =>
          opts?.where?.account_type
            ? allAccounts.filter((a) => a.account_type === opts.where.account_type)
            : allAccounts,
        ),
      } as any,
      { createQueryBuilder: vi.fn(makeQb) } as any,
      { log: vi.fn() } as any,
      {
        find: vi.fn(async () => [
          { ledger_account_id: 'cash' },
          { ledger_account_id: 'bank' },
        ]),
      } as any,
      undefined,
      {
        find: vi.fn(async () => [
          { id: 'expense-capex', status: 'REVERSED', is_fixed_asset: true },
        ]),
      } as any,
    );

    const cf = await service.getCashFlow();
    expect(cf.operating_activities.net_cash_from_operations).toBe(0);
    expect(cf.investing_activities.net_cash_from_investing).toBe(-3000);
    expect(cf.financing_activities.net_cash_from_financing).toBe(10000);
    expect(cf.net_change_in_cash).toBe(7000);
    expect(cf.opening_cash_balance).toBe(0);
    expect(cf.closing_cash_balance).toBe(7000);
    expect(cf.is_reconciled).toBe(true);
  });
});

describe('ReportsService.getProfitLoss', () => {
  type QueryCondition = {
    expression: string;
    parameters?: Record<string, unknown>;
  };
  type Query = {
    conditions: QueryCondition[];
    selections: string[];
  };
  type QueryBuilder = {
    leftJoin: (relation: string, alias?: string) => QueryBuilder;
    where: (expression: string, parameters?: Record<string, unknown>) => QueryBuilder;
    andWhere: (expression: string, parameters?: Record<string, unknown>) => QueryBuilder;
    select: (expression: string, alias?: string) => QueryBuilder;
    getRawOne: () => Promise<Record<string, string>>;
  };

  function createHarness() {
    const queries: Query[] = [];
    const results: Record<string, string>[] = [
      { net: '1250' },
      { net: '400' },
    ];
    let resultIndex = 0;

    const createQueryBuilder = vi.fn(() => {
      const query: Query = { conditions: [], selections: [] };
      queries.push(query);

      let queryBuilder: QueryBuilder;
      queryBuilder = {
        leftJoin: () => queryBuilder,
        where: (expression, parameters) => {
          query.conditions.push({
            expression,
            ...(parameters ? { parameters } : {}),
          });
          return queryBuilder;
        },
        andWhere: (expression, parameters) => {
          query.conditions.push({
            expression,
            ...(parameters ? { parameters } : {}),
          });
          return queryBuilder;
        },
        select: (expression) => {
          query.selections.push(expression);
          return queryBuilder;
        },
        getRawOne: async () => results[resultIndex++] ?? {},
      };
      return queryBuilder;
    });

    const coaRepository = {
      find: vi.fn(async (options: { where?: { account_type?: string } }) => {
        if (options.where?.account_type === 'INCOME') {
          return [{ id: 'income-account', code: '4000', name: 'Sales' }];
        }
        if (options.where?.account_type === 'EXPENSE') {
          return [{ id: 'expense-account', code: '5000', name: 'Rent' }];
        }
        return [];
      }),
    };
    const service = new ReportsService(
      coaRepository as never,
      { createQueryBuilder } as never,
    );

    return { service, coaRepository, queries };
  }

  it('accepts valid date bounds and preserves inclusive filters and calculations', async () => {
    const { service, queries } = createHarness();

    const result = await service.getProfitLoss('2026-04-01', '2027-03-31');

    expect(queries).toHaveLength(2);
    for (const query of queries) {
      expect(query.conditions).toContainEqual({
        expression: 'entry.status IN (:...statuses)',
        parameters: { statuses: [JournalStatus.POSTED, JournalStatus.REVERSED] },
      });
      expect(query.conditions).toContainEqual({
        expression: 'entry.posting_date >= :startDate',
        parameters: { startDate: '2026-04-01' },
      });
      expect(query.conditions).toContainEqual({
        expression: 'entry.posting_date <= :endDate',
        parameters: { endDate: '2027-03-31' },
      });
    }
    expect(queries[0]?.selections).toEqual([
      'SUM(line.credit - line.debit)',
    ]);
    expect(queries[1]?.selections).toEqual([
      'SUM(line.debit - line.credit)',
    ]);
    expect(result).toEqual({
      period: { startDate: '2026-04-01', endDate: '2027-03-31' },
      income: {
        accounts: [{ code: '4000', name: 'Sales', amount: 1250 }],
        total_income: 1250,
      },
      expenses: {
        accounts: [{ code: '5000', name: 'Rent', amount: 400 }],
        total_expense: 400,
      },
      net_profit: 850,
    });
  });

  describe('ReportsService dated report calculations', () => {
    it('passes the selected as-of date to historical ageing calculations', async () => {
      const dashboardService = {
        getReceivablesAgeing: vi.fn(async () => ({
          current: 10,
          days_1_30: 20,
          days_31_60: 30,
          days_61_90: 40,
          above_90: 50,
          total: 150,
        })),
        getPayablesAgeing: vi.fn(async () => ({
          current: 5,
          days_1_30: 10,
          days_31_60: 15,
          days_61_90: 20,
          above_90: 25,
          total: 75,
        })),
      };
      const service = new ReportsService(
        {} as any,
        {} as any,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        dashboardService as any,
      );

      const receivables = await service.getReceivablesAgeingReport('2026-03-31');
      const payables = await service.getPayablesAgeingReport('2026-03-31');

      expect(dashboardService.getReceivablesAgeing).toHaveBeenCalledWith(
        undefined,
        '2026-03-31',
      );
      expect(dashboardService.getPayablesAgeing).toHaveBeenCalledWith(
        undefined,
        '2026-03-31',
      );
      expect(receivables).toMatchObject({
        as_of_date: '2026-03-31',
        total_outstanding: 150,
        above90: 50,
      });
      expect(payables).toMatchObject({
        as_of_date: '2026-03-31',
        total_payable: 75,
        above90: 25,
      });
    });

    it('reconciles cash flow for a date range using opening and in-period cash movements', async () => {
      const journalLines = [
        {
          journal_entry_id: 'opening',
          account_id: 'cash',
          debit: 1000,
          credit: 0,
          journal_entry: {
            id: 'opening',
            posting_date: '2026-03-31',
            status: JournalStatus.POSTED,
            source_type: JournalSourceType.MANUAL,
          },
        },
        {
          journal_entry_id: 'opening',
          account_id: 'equity',
          debit: 0,
          credit: 1000,
          journal_entry: {
            id: 'opening',
            posting_date: '2026-03-31',
            status: JournalStatus.POSTED,
            source_type: JournalSourceType.MANUAL,
          },
        },
        {
          journal_entry_id: 'receipt',
          account_id: 'cash',
          debit: 500,
          credit: 0,
          journal_entry: {
            id: 'receipt',
            posting_date: '2026-04-15',
            status: JournalStatus.POSTED,
            source_type: JournalSourceType.RECEIPT,
          },
        },
        {
          journal_entry_id: 'receipt',
          account_id: 'income',
          debit: 0,
          credit: 500,
          journal_entry: {
            id: 'receipt',
            posting_date: '2026-04-15',
            status: JournalStatus.POSTED,
            source_type: JournalSourceType.RECEIPT,
          },
        },
        {
          journal_entry_id: 'outside-period',
          account_id: 'cash',
          debit: 2000,
          credit: 0,
          journal_entry: {
            id: 'outside-period',
            posting_date: '2026-05-01',
            status: JournalStatus.POSTED,
            source_type: JournalSourceType.RECEIPT,
          },
        },
        {
          journal_entry_id: 'outside-period',
          account_id: 'income',
          debit: 0,
          credit: 2000,
          journal_entry: {
            id: 'outside-period',
            posting_date: '2026-05-01',
            status: JournalStatus.POSTED,
            source_type: JournalSourceType.RECEIPT,
          },
        },
      ];
      let endDateFilter: unknown;
      const queryBuilder: any = {
        leftJoinAndSelect: () => queryBuilder,
        where: () => queryBuilder,
        andWhere: (_expression: string, parameters: Record<string, unknown>) => {
          endDateFilter = parameters.endDate;
          return queryBuilder;
        },
        getMany: async () => journalLines,
      };
      const service = new ReportsService(
        { find: vi.fn(async () => [
          { id: 'cash', account_type: 'ASSET' },
          { id: 'equity', account_type: 'EQUITY' },
          { id: 'income', account_type: 'INCOME' },
        ]) } as any,
        { createQueryBuilder: vi.fn(() => queryBuilder) } as any,
        undefined,
        { find: vi.fn(async () => [{ ledger_account_id: 'cash' }]) } as any,
      );

      const report = await service.getCashFlow('2026-04-01', '2026-04-30');

      expect(endDateFilter).toBe('2026-04-30');
      expect(report.opening_cash_balance).toBe(1000);
      expect(report.operating_activities.net_cash_from_operations).toBe(500);
      expect(report.net_change_in_cash).toBe(500);
      expect(report.closing_cash_balance).toBe(1500);
      expect(report.is_reconciled).toBe(true);
    });

    it('filters payroll by period and financial year and reconciles only posted records', async () => {
      const runs = [
        {
          id: 'posted-run',
          payroll_year: 2026,
          payroll_month: 4,
          financial_year_id: 'fy-1',
          status: PayrollStatus.POSTED,
          journal_entry_id: 'payroll-journal',
          total_gross: 100,
          total_deductions: 20,
          total_net_pay: 80,
          items: [{
            id: 'posted-item',
            gross_earnings: 100,
            total_deductions: 20,
            net_pay: 80,
            payment_status: 'PARTIALLY_PAID',
            employee: {
              employee_code: 'EMP-1',
              name: 'Employee One',
              bank_account_number: 'must-not-be-exported',
            },
          }],
        },
        {
          id: 'draft-run',
          payroll_year: 2026,
          payroll_month: 4,
          financial_year_id: 'fy-1',
          status: PayrollStatus.DRAFT,
          total_gross: 200,
          total_deductions: 0,
          total_net_pay: 200,
          items: [{
            id: 'draft-item',
            gross_earnings: 200,
            total_deductions: 0,
            net_pay: 200,
          }],
        },
        {
          id: 'other-year-run',
          payroll_year: 2026,
          payroll_month: 4,
          financial_year_id: 'fy-2',
          status: PayrollStatus.POSTED,
          total_gross: 300,
          total_deductions: 0,
          total_net_pay: 300,
          items: [],
        },
      ];
      const service = new ReportsService(
        {} as any,
        {
          find: vi.fn(async () => [
            { journal_entry_id: 'payroll-journal', debit: 100 },
          ]),
        } as any,
        undefined,
        undefined,
        undefined,
        undefined,
        { find: vi.fn(async () => runs) } as any,
        {
          find: vi.fn(async () => [
            {
              payroll_item_id: 'posted-item',
              amount: 30,
              journal_entry: { status: JournalStatus.POSTED },
            },
            {
              payroll_item_id: 'posted-item',
              amount: 20,
              journal_entry: { status: JournalStatus.REVERSED },
            },
          ]),
        } as any,
      );

      const report = await service.getPayrollReport({
        startDate: '2026-04-01',
        endDate: '2026-04-30',
        financialYearId: 'fy-1',
      });

      expect(report.rows).toHaveLength(2);
      expect(report.summary).toMatchObject({
        posted_gross: 100,
        unposted_gross: 200,
        posted_paid: 30,
        posted_remaining: 50,
      });
      expect(report.accounting_reconciliation).toMatchObject({
        payroll_journal_debits: 100,
        difference: 0,
        is_reconciled: true,
      });
      expect(report.rows[0].employee).toEqual({
        employee_code: 'EMP-1',
        name: 'Employee One',
        department: undefined,
        designation: undefined,
      });
      expect(JSON.stringify(report)).not.toContain('must-not-be-exported');
    });
  });

  it('accepts both dates omitted and preserves the existing unbounded behavior', async () => {
    const { service, queries } = createHarness();

    const result = await service.getProfitLoss();

    expect(queries).toHaveLength(2);
    for (const query of queries) {
      expect(query.conditions).toContainEqual({
        expression: 'entry.status IN (:...statuses)',
        parameters: { statuses: [JournalStatus.POSTED, JournalStatus.REVERSED] },
      });
      expect(query.conditions.some(({ expression }) =>
        expression.includes('posting_date'),
      )).toBe(false);
    }
    expect(result.period.startDate).toBe('Start of FY');
    expect(result.period.endDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(result.income.total_income).toBe(1250);
    expect(result.expenses.total_expense).toBe(400);
    expect(result.net_profit).toBe(850);
  });

  it('rejects startDate without endDate', async () => {
    const { service, coaRepository } = createHarness();

    await expect(service.getProfitLoss('2026-04-01')).rejects.toThrow(
      BadRequestException,
    );
    expect(coaRepository.find).not.toHaveBeenCalled();
  });

  it('rejects endDate without startDate', async () => {
    const { service, coaRepository } = createHarness();

    await expect(
      service.getProfitLoss(undefined, '2027-03-31'),
    ).rejects.toThrow(BadRequestException);
    expect(coaRepository.find).not.toHaveBeenCalled();
  });

  it('rejects malformed date formats', async () => {
    const { service } = createHarness();

    await expect(
      service.getProfitLoss('2026/04/01', '2027-03-31'),
    ).rejects.toThrow(
      'startDate must be a valid calendar date in YYYY-MM-DD format',
    );
  });

  it('rejects impossible calendar dates', async () => {
    const { service } = createHarness();

    await expect(
      service.getProfitLoss('2026-02-30', '2026-03-31'),
    ).rejects.toThrow(
      'startDate must be a valid calendar date in YYYY-MM-DD format',
    );
  });

  it('rejects startDate later than endDate', async () => {
    const { service } = createHarness();

    await expect(
      service.getProfitLoss('2027-04-01', '2027-03-31'),
    ).rejects.toThrow('startDate cannot be after endDate');
  });
});
