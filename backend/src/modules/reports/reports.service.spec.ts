import { describe, expect, it, vi } from 'vitest';
import { ReportsService } from './reports.service';
import { JournalStatus } from '../../shared/enums/journal-status.enum';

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

    const makeQb = () => {
      let accId = '';
      let statuses: JournalStatus[] = [];
      let mode: 'credit-minus-debit' | 'debit-minus-credit' = 'debit-minus-credit';
      const qb: any = {
        leftJoin: () => qb,
        where: (_q: string, p: any) => {
          accId = p.accId;
          return qb;
        },
        andWhere: (_q: string, p: any) => {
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
    );

    const pnl = await service.getProfitLoss();
    expect(pnl.income.total_income).toBe(1200);
    expect(pnl.expenses.total_expense).toBe(0);
    expect(pnl.net_profit).toBe(1200);

    const bs = await service.getBalanceSheet();
    expect(bs.assets.total_assets).toBe(1200);
    expect(bs.equity.current_year_earnings).toBe(1200);
    expect(bs.total_liabilities_and_equity).toBe(1200);
    expect(bs.is_balanced).toBe(true);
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
      { journal_entry_id: 'j-capex', account_id: 'equip', debit: 3000, credit: 0, journal_entry: { id: 'j-capex', status: JournalStatus.POSTED } },
      { journal_entry_id: 'j-capex', account_id: 'cash', debit: 0, credit: 3000, journal_entry: { id: 'j-capex', status: JournalStatus.POSTED } },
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
    );

    const cf = await service.getCashFlow();
    expect(cf.operating_activities.net_profit).toBe(2000);
    expect(cf.operating_activities.net_cash_from_operations).toBe(0);
    expect(cf.operating_activities.adjustments).toBe(-2000);
    expect(cf.investing_activities.capital_expenditure).toBe(3000);
    expect(cf.investing_activities.net_cash_from_investing).toBe(-3000);
    expect(cf.financing_activities.equity_introduced).toBe(10000);
    expect(cf.financing_activities.net_cash_from_financing).toBe(10000);
    expect(cf.net_change_in_cash).toBe(7000);
  });
});
