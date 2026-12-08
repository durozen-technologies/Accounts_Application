import { describe, expect, it } from 'vitest';
import { filterCustomerLedger } from './report-utils';

describe('filterCustomerLedger', () => {
  it('recalculates the opening balance, period totals, and running balances', () => {
    const report = filterCustomerLedger(
      {
        summary: { opening_balance: 100 },
        ledger: [
          { date: '2026-03-31', type: 'INVOICE', debit: 200, credit: 0 },
          { date: '2026-03-31', type: 'RECEIPT', debit: 0, credit: 50 },
          { date: '2026-04-02', type: 'INVOICE', debit: 300, credit: 0 },
          { date: '2026-04-03', type: 'RECEIPT', debit: 0, credit: 100 },
          { date: '2026-04-04', type: 'CUSTOMER_ADVANCE', debit: 0, credit: 40 },
          { date: '2026-04-05', type: 'CREDIT_NOTE', debit: 0, credit: 20 },
          { date: '2026-04-10', type: 'INVOICE', debit: 500, credit: 0 },
        ],
      },
      '2026-04-01',
      '2026-04-05',
    );

    expect(report.summary).toMatchObject({
      opening_balance: 250,
      total_invoiced: 300,
      total_paid: 140,
      unallocated_advances: 40,
      outstanding_balance: 390,
    });
    expect(report.ledger?.map((entry) => entry.running_balance)).toEqual([
      550, 450, 410, 390,
    ]);
  });

  it('keeps the original opening balance when the period starts at the beginning', () => {
    const report = filterCustomerLedger({
      summary: { opening_balance: 20, total_invoiced: 100, total_paid: 30 },
      ledger: [
        { date: '2026-04-01', type: 'INVOICE', debit: 100, credit: 0 },
        { date: '2026-04-02', type: 'RECEIPT', debit: 0, credit: 30 },
      ],
    });

    expect(report.summary).toMatchObject({
      opening_balance: 20,
      total_invoiced: 100,
      total_paid: 30,
      outstanding_balance: 90,
    });
  });
});
