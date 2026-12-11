import { describe, expect, it, vi } from 'vitest';
import { CustomersService } from './customers.service';

function createService(customer: Record<string, unknown>) {
  return new CustomersService(
    { findOne: vi.fn().mockResolvedValue(customer) } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );
}

function createCustomer(
  invoices: Array<Record<string, unknown>>,
  payments: Array<Record<string, unknown>>,
) {
  return {
    id: 'customer-1',
    opening_balance: 0,
    invoices,
    customer_payments: payments,
    credit_notes: [],
  };
}

function createInvoice(total: number, invoiceDate = '2026-12-01') {
  return {
    id: 'invoice-1',
    invoice_number: 'INV-1',
    invoice_date: invoiceDate,
    due_date: '2027-01-01',
    total_amount: total,
    balance_due: 0,
    status: 'POSTED',
    financial_year_id: 'fy-2026-27',
  };
}

function createPayment(
  receiptNumber: string,
  amount: number,
  allocated: number,
  paymentDate = '2026-12-06',
) {
  return {
    receipt_number: receiptNumber,
    payment_date: paymentDate,
    amount,
    payment_mode: 'BANK_TRANSFER',
    status: 'POSTED',
    financial_year_id: 'fy-2026-27',
    allocations:
      allocated > 0
        ? [{ invoice_id: 'invoice-1', allocated_amount: allocated }]
        : [],
  };
}

describe('CustomersService customer ledger receipts', () => {
  it('returns role totals and active-status counts from the distinct party summary query', async () => {
    const dataSource = {
      query: vi.fn().mockResolvedValue([
        {
          total_customers: '12',
          active_customers: '9',
          inactive_customers: '3',
          total_vendors: '8',
          both_roles: '3',
        },
      ]),
    };
    const service = new CustomersService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      dataSource as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(service.getRoleSummary()).resolves.toEqual({
      total_customers: 12,
      active_customers: 9,
      inactive_customers: 3,
      total_vendors: 8,
      both_roles: 3,
    });
    expect(dataSource.query.mock.calls[0][0]).toContain(
      'COUNT(DISTINCT c.party_id)',
    );
  });

  it('represents fully allocated receipts once and calculates their running balance', async () => {
    const service = createService(
      createCustomer(
        [createInvoice(1000)],
        [
          createPayment('REC-1', 600, 600),
          createPayment('REC-2', 400, 400),
        ],
      ),
    );

    const result = await service.getLedger('customer-1');
    const receiptRows = result.ledger.filter((row) => row.type === 'RECEIPT');

    expect(receiptRows).toHaveLength(2);
    expect(result.ledger.some((row) => row.type === 'CUSTOMER_ADVANCE')).toBe(false);
    expect(result.summary.total_paid).toBe(1000);
    expect(receiptRows.reduce((sum, row) => sum + row.credit, 0)).toBe(1000);
    expect(result.ledger[result.ledger.length - 1].running_balance).toBe(0);
  });

  it('separates the allocated and unallocated portions of a partially allocated receipt', async () => {
    const service = createService(
      createCustomer([createInvoice(1000)], [createPayment('REC-1', 1000, 700)]),
    );

    const result = await service.getLedger('customer-1');
    const receiptRows = result.ledger.filter((row) => row.type === 'RECEIPT');
    const advanceRows = result.ledger.filter((row) => row.type === 'CUSTOMER_ADVANCE');

    expect(receiptRows.map((row) => row.credit)).toEqual([700]);
    expect(advanceRows.map((row) => row.credit)).toEqual([300]);
    expect(result.summary.total_allocated_payments).toBe(700);
    expect(result.summary.unallocated_advances).toBe(300);
    expect(result.summary.outstanding_balance).toBe(300);
    expect(result.ledger[result.ledger.length - 1].running_balance).toBe(0);
  });

  it('records a wholly unallocated receipt as an advance and a customer credit balance', async () => {
    const service = createService(
      createCustomer([], [createPayment('REC-1', 75, 0)]),
    );

    const result = await service.getLedger('customer-1');

    expect(result.ledger).toHaveLength(1);
    expect(result.ledger[0]).toMatchObject({
      type: 'CUSTOMER_ADVANCE',
      debit: 0,
      credit: 75,
      ref_number: 'REC-1',
    });
    expect(result.ledger[0].running_balance).toBe(-75);
    expect(result.summary.unallocated_advances).toBe(75);
  });

  it('reconciles multiple receipts against one invoice, including an advance with zero outstanding', async () => {
    const service = createService(
      createCustomer(
        [createInvoice(23600)],
        [
          createPayment('REC-1', 24000, 23400),
          createPayment('REC-2', 200, 189),
          createPayment('REC-3', 20, 11),
        ],
      ),
    );

    const result = await service.getLedger('customer-1');
    const receiptCredits = result.ledger
      .filter((row) => row.type === 'RECEIPT')
      .reduce((sum, row) => sum + row.credit, 0);
    const advanceCredits = result.ledger
      .filter((row) => row.type === 'CUSTOMER_ADVANCE')
      .reduce((sum, row) => sum + row.credit, 0);
    const statementCredits = result.ledger.reduce((sum, row) => sum + row.credit, 0);

    expect(result.summary.total_invoiced).toBe(23600);
    expect(result.summary.total_paid).toBe(24220);
    expect(result.summary.total_allocated_payments).toBe(23600);
    expect(result.summary.outstanding_balance).toBe(0);
    expect(result.summary.unallocated_advances).toBe(620);
    expect(receiptCredits).toBe(23600);
    expect(advanceCredits).toBe(620);
    expect(statementCredits).toBe(result.summary.total_paid);
    expect(result.ledger[result.ledger.length - 1].running_balance).toBe(-620);

    const advanceRows = result.ledger.filter((row) => row.type === 'CUSTOMER_ADVANCE');
    expect(advanceRows.map((row) => row.credit)).toEqual([600, 11, 9]);
    expect(advanceRows.every((row) => row.date === '2026-12-06')).toBe(true);
  });

  it('keeps receipt advances attached to their payment date and financial year', async () => {
    const service = createService(
      createCustomer(
        [createInvoice(50, '2026-03-31')],
        [createPayment('REC-1', 60, 50, '2026-04-01')],
      ),
    );

    const result = await service.getLedger('customer-1');
    const advance = result.ledger.find((row) => row.type === 'CUSTOMER_ADVANCE');

    expect(advance?.date).toBe('2026-04-01');
    expect(result.ledger.map((row) => row.date)).toEqual(['2026-03-31', '2026-04-01', '2026-04-01']);
  });
});
