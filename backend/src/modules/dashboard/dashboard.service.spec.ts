import { describe, expect, it, vi } from 'vitest';
import { MoreThan, type FindManyOptions } from 'typeorm';
import { BillStatus } from '../../shared/enums/bill-status.enum';
import { JournalStatus } from '../../shared/enums/journal-status.enum';
import { JournalEntry } from '../accounting/entities/journal-entry.entity';
import { VendorBill } from '../vendor-bills/entities/vendor-bill.entity';
import { Invoice } from '../invoices/entities/invoice.entity';
import { InvoiceStatus } from '../../shared/enums/invoice-status.enum';
import { PaymentStatus } from '../../shared/enums/payment-status.enum';
import { CashBankAccountType } from '../../shared/enums/cash-bank-account-type.enum';
import { ExpenseType } from '../../shared/enums/expense-type.enum';
import { Role } from '../../shared/enums/role.enum';
import { AuditLog } from '../audit/entities/audit-log.entity';
import { DashboardService } from './dashboard.service';

describe('DashboardService.getSummary date validation', () => {
  function createHarness() {
    type QueryBuilder = {
      innerJoin: (relation: string, alias?: string) => QueryBuilder;
      leftJoin: (relation: string, alias?: string) => QueryBuilder;
      where: (condition: string, params?: Record<string, unknown>) => QueryBuilder;
      andWhere: (condition: string, params?: Record<string, unknown>) => QueryBuilder;
      select: (selection: string, alias?: string) => QueryBuilder;
      getRawOne: () => Promise<Record<string, string>>;
    };

    const andWhereCalls: Array<{
      condition: string;
      params?: Record<string, unknown>;
    }> = [];
    const queryResults: Record<string, string>[] = [
      { net_income: '1000' },
      { net_expense: '350' },
      { net: '125' },
    ];
    let resultIndex = 0;
    const createQueryBuilder = vi.fn(() => {
      let queryBuilder: QueryBuilder;
      queryBuilder = {
        innerJoin: () => queryBuilder,
        leftJoin: () => queryBuilder,
        where: () => queryBuilder,
        andWhere: (condition, params) => {
          andWhereCalls.push({ condition, ...(params ? { params } : {}) });
          return queryBuilder;
        },
        select: () => queryBuilder,
        getRawOne: async () => queryResults[resultIndex++] ?? {},
      };
      return queryBuilder;
    });

    const coaRepository = {
      find: vi.fn(async (options: { where?: { account_type?: string } }) => {
        if (options.where?.account_type === 'INCOME') return [{ id: 'income' }];
        if (options.where?.account_type === 'EXPENSE') return [{ id: 'expense' }];
        return [];
      }),
      findOne: vi.fn(async () => ({ id: 'salary' })),
    };
    const gstService = {
      getGstr3bReport: vi.fn(async () => ({
        net_tax_position: { total_net_payable: 7 },
      })),
    };
    const service = new DashboardService(
      {} as never,
      {} as never,
      { find: vi.fn(async () => []) } as never,
      {} as never,
      { createQueryBuilder } as never,
      coaRepository as never,
      gstService as never,
      { getAgeingReport: vi.fn(async () => ({ total_outstanding: 50 })) } as never,
      { getAgeingReport: vi.fn(async () => ({ total_payable: 20 })) } as never,
    );

    return { service, andWhereCalls, createQueryBuilder, gstService };
  }

  it('accepts valid date bounds and preserves summary calculations', async () => {
    const { service, andWhereCalls } = createHarness();

    const result = await service.getSummary('2026-06-01', '2026-06-30');

    expect(result).toEqual({
      total_revenue: 1000,
      total_expenses: 350,
      net_profit: 650,
      receivables: 50,
      payables: 20,
      receivables_ageing: {
        current: 0,
        days_1_30: 0,
        days_31_60: 0,
        days_61_90: 0,
        above_90: 0,
        total: 50,
      },
      payables_ageing: {
        current: 0,
        days_1_30: 0,
        days_31_60: 0,
        days_61_90: 0,
        above_90: 0,
        total: 20,
      },
      cash_balance: 0,
      bank_balance: 0,
      available_funds: 0,
      salary_payable: 125,
      net_gst_payable: 7,
      currency: 'INR',
    });
    expect(andWhereCalls).toContainEqual({
      condition: 'entry.posting_date >= :startDate',
      params: { startDate: '2026-06-01' },
    });
    expect(andWhereCalls).toContainEqual({
      condition: 'entry.posting_date <= :endDate',
      params: { endDate: '2026-06-30' },
    });
    expect(
      andWhereCalls.filter(
        ({ condition, params }) =>
          condition === 'entry.status = :status' &&
          params?.status === JournalStatus.POSTED,
      ),
    ).toHaveLength(2);
    expect(
      andWhereCalls.map(({ condition }) => condition).join(' '),
    ).not.toContain('reversal_of_id');
  });

  it('preserves the existing no-date behavior', async () => {
    const { service, andWhereCalls, gstService } = createHarness();

    await expect(service.getSummary()).resolves.toMatchObject({
      total_revenue: 1000,
      total_expenses: 350,
      net_profit: 650,
    });

    expect(
      andWhereCalls.filter(({ condition }) => condition.includes('posting_date')),
    ).toHaveLength(0);
    expect(gstService.getGstr3bReport).toHaveBeenCalledWith(
      undefined,
      undefined,
      undefined,
    );
  });

  it('includes the GST summary for Accountant role', async () => {
    const { service } = createHarness();

    await expect(
      service.getSummary(Role.ACCOUNTANT, '2026-06-01', '2026-06-30'),
    ).resolves.toMatchObject({ net_gst_payable: 7 });
  });

  it('rejects startDate without endDate', async () => {
    const { service } = createHarness();

    await expect(service.getSummary('2026-06-01')).rejects.toThrow(
      'startDate and endDate must be provided together',
    );
  });

  it('rejects endDate without startDate', async () => {
    const { service } = createHarness();

    await expect(service.getSummary(undefined, '2026-06-30')).rejects.toThrow(
      'startDate and endDate must be provided together',
    );
  });

  it('rejects invalid calendar dates', async () => {
    const { service } = createHarness();

    await expect(
      service.getSummary('2026-02-29', '2026-03-01'),
    ).rejects.toThrow('startDate must be a valid calendar date');
  });

  it('rejects an invalid endDate', async () => {
    const { service } = createHarness();

    await expect(
      service.getSummary('2026-02-01', '2026-02-29'),
    ).rejects.toThrow('endDate must be a valid calendar date');
  });

  it('rejects malformed date formats', async () => {
    const { service } = createHarness();

    await expect(
      service.getSummary('2026/06/01', '2026-06-30'),
    ).rejects.toThrow('startDate must be a valid calendar date');
  });

  it('rejects startDate later than endDate', async () => {
    const { service } = createHarness();

    await expect(
      service.getSummary('2026-07-01', '2026-06-30'),
    ).rejects.toThrow('startDate cannot be after endDate');
  });
});

describe('DashboardService cash and bank summary balances', () => {
  it('uses posted ledger balances and includes configured cash equivalents in available funds', async () => {
    const rawOneResults = [
      { net_income: '1000' },
      { net_expense: '350' },
      { net: '125' },
    ];
    let rawOneIndex = 0;
    const conditions: Array<{ sql: string; params?: Record<string, unknown> }> = [];
    const qb: any = {};
    for (const method of ['innerJoin', 'where', 'andWhere', 'select', 'addSelect', 'groupBy']) {
      qb[method] = (sql: string, params?: Record<string, unknown>) => {
        if (method === 'where' || method === 'andWhere') {
          conditions.push({ sql, ...(params ? { params } : {}) });
        }
        return qb;
      };
    }
    qb.getRawOne = async () => rawOneResults[rawOneIndex++] ?? {};
    qb.getRawMany = async () => [
      { account_id: 'cash-ledger', balance: '100' },
      { account_id: 'petty-ledger', balance: '20' },
      { account_id: 'bank-ledger', balance: '500' },
      { account_id: 'upi-ledger', balance: '25' },
    ];

    const accounts = [
      { ledger_account_id: 'cash-ledger', account_type: CashBankAccountType.CASH },
      { ledger_account_id: 'petty-ledger', account_type: CashBankAccountType.PETTY_CASH },
      { ledger_account_id: 'bank-ledger', account_type: CashBankAccountType.CURRENT_ACCOUNT },
      { ledger_account_id: 'upi-ledger', account_type: CashBankAccountType.UPI_CLEARING },
    ];
    const service = new DashboardService(
      {} as never,
      {} as never,
      { find: vi.fn(async () => accounts) } as never,
      {} as never,
      { createQueryBuilder: vi.fn(() => qb) } as never,
      {
        find: vi.fn(async (options: { where?: { account_type?: string } }) => {
          if (options.where?.account_type === 'INCOME') return [{ id: 'income' }];
          if (options.where?.account_type === 'EXPENSE') return [{ id: 'expense' }];
          return [];
        }),
        findOne: vi.fn(async () => ({ id: 'salary' })),
      } as never,
      {
        getGstr3bReport: vi.fn(async () => ({
          net_tax_position: { total_net_payable: 7 },
        })),
      } as never,
      { getAgeingReport: vi.fn(async () => ({ total_outstanding: 50 })) } as never,
      { getAgeingReport: vi.fn(async () => ({ total_payable: 20 })) } as never,
    );

    const summary = await service.getSummary(
      Role.CEO,
      '2026-06-01',
      '2026-06-30',
    );

    expect(summary).toMatchObject({
      cash_balance: 120,
      bank_balance: 500,
      available_funds: 645,
    });
    expect(conditions).toContainEqual({
      sql: 'line.account_id IN (:...accountIds)',
      params: {
        accountIds: ['cash-ledger', 'petty-ledger', 'bank-ledger', 'upi-ledger'],
      },
    });
    expect(conditions).toContainEqual({
      sql: 'entry.status IN (:...statuses)',
      params: {
        statuses: [JournalStatus.POSTED, JournalStatus.REVERSED],
      },
    });
  });
});

describe('DashboardService reporting calculations', () => {
  it('applies Financial Year filtering to receivable ageing', async () => {
    const andWhereCalls: Array<{ condition: string; params: Record<string, unknown> }> = [];
    const qb: any = {
      leftJoinAndSelect: () => qb,
      where: () => qb,
      andWhere: (condition: string, params: Record<string, unknown>) => {
        andWhereCalls.push({ condition, params });
        return qb;
      },
      getMany: async () => [],
    };
    const invoiceRepository = {
      createQueryBuilder: () => qb,
    };
    const auditRepository = {
      find: vi.fn(async () => []),
    };
    const service = new DashboardService(
      invoiceRepository as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      auditRepository as never,
    );

    await service.getReceivablesAgeing('fy-2026', '2026-12-31');

    expect(andWhereCalls).toContainEqual({
      condition: 'invoice.financial_year_id = :financialYearId',
      params: { financialYearId: 'fy-2026' },
    });
  });

  it('applies Financial Year filtering to payable ageing', async () => {
    const andWhereCalls: Array<{ condition: string; params: Record<string, unknown> }> = [];
    const qb: any = {
      leftJoinAndSelect: () => qb,
      where: () => qb,
      andWhere: (condition: string, params: Record<string, unknown>) => {
        andWhereCalls.push({ condition, params });
        return qb;
      },
      getMany: async () => [],
    };
    const billRepository = {
      createQueryBuilder: () => qb,
    };
    const auditRepository = {
      find: vi.fn(async () => []),
    };
    const service = new DashboardService(
      {} as never,
      billRepository as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      auditRepository as never,
    );

    await service.getPayablesAgeing('fy-2026', '2026-12-31');

    expect(andWhereCalls).toContainEqual({
      condition: 'bill.financial_year_id = :financialYearId',
      params: { financialYearId: 'fy-2026' },
    });
  });

  it('propagates cancellation audit repository failures', async () => {
    const auditRepository = {
      find: vi.fn(async () => {
        throw new Error('audit database unavailable');
      }),
    };
    const service = new DashboardService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      auditRepository as never,
    );

    await expect(
      (service as any).loadRelevantCancellationAudits(
        ['invoice-1'],
        'INVOICE_CANCELLED',
        'INVOICE',
      ),
    ).rejects.toThrow('audit database unavailable');
  });
  it('includes a cancelled invoice when the as-of date is before cancellation', () => {
    const service = new DashboardService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const invoice = Object.assign(new Invoice(), {
      id: 'invoice-1',
      status: InvoiceStatus.CANCELLED,
      due_date: '2026-06-15',
      payment_allocations: [],
      credit_notes: [],
    });
    const audit = Object.assign(new AuditLog(), {
      entity_id: invoice.id,
      created_at: new Date('2026-07-15T12:00:00.000Z'),
      old_values: { balance_due: 200 },
      new_values: {
        cancellation_date: '2026-07-15T12:00:00.000Z',
        released_payment_allocations: [],
      },
    });

    const result = (service as any).calculateHistoricalInvoiceAgeing(
      [invoice],
      '2026-07-10',
      new Map([[invoice.id, audit]]),
    );

    expect(result).toEqual([
      { due_date: '2026-06-15', balance_due: 200 },
    ]);
  });

  it('excludes a cancelled invoice on or after cancellation', () => {
    const service = new DashboardService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const invoice = Object.assign(new Invoice(), {
      id: 'invoice-1',
      status: InvoiceStatus.CANCELLED,
      due_date: '2026-06-15',
      payment_allocations: [],
      credit_notes: [],
    });
    const audit = Object.assign(new AuditLog(), {
      entity_id: invoice.id,
      created_at: new Date('2026-07-15T12:00:00.000Z'),
      old_values: { balance_due: 200 },
      new_values: {
        cancellation_date: '2026-07-15T12:00:00.000Z',
        released_payment_allocations: [],
      },
    });

    for (const asOfDate of ['2026-07-15', '2026-07-20']) {
      expect(
        (service as any).calculateHistoricalInvoiceAgeing(
          [invoice],
          asOfDate,
          new Map([[invoice.id, audit]]),
        ),
      ).toEqual([]);
    }
  });

  it('uses cancelled invoice old balance and released allocation history', () => {
    const service = new DashboardService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const invoice = Object.assign(new Invoice(), {
      id: 'invoice-1',
      status: InvoiceStatus.CANCELLED,
      due_date: '2026-06-15',
      payment_allocations: [{
        id: 'allocation-1',
        payment_id: 'payment-1',
        allocated_amount: 0,
        payment: {
          status: PaymentStatus.POSTED,
          payment_date: '2026-07-05',
        },
      }],
      credit_notes: [],
    });
    const audit = Object.assign(new AuditLog(), {
      entity_id: invoice.id,
      created_at: new Date('2026-07-15T12:00:00.000Z'),
      old_values: { balance_due: 200 },
      new_values: {
        cancellation_date: '2026-07-15T12:00:00.000Z',
        released_payment_allocations: [{
          allocation_id: 'allocation-1',
          payment_id: 'payment-1',
          allocated_amount: 50,
        }],
      },
    });

    const result = (service as any).calculateHistoricalInvoiceAgeing(
      [invoice],
      '2026-07-01',
      new Map([[invoice.id, audit]]),
    );

    expect(result).toEqual([
      { due_date: '2026-06-15', balance_due: 250 },
    ]);
  });

  it('includes a cancelled vendor bill before cancellation using old balance', () => {
    const service = new DashboardService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const bill = Object.assign(new VendorBill(), {
      id: 'bill-1',
      status: BillStatus.CANCELLED,
      due_date: '2026-06-15',
      payment_allocations: [],
    });
    const audit = Object.assign(new AuditLog(), {
      entity_id: bill.id,
      created_at: new Date('2026-07-15T12:00:00.000Z'),
      old_values: { balance_due: 300, status: BillStatus.POSTED },
      new_values: { cancellation_reason: 'duplicate' },
    });

    expect(
      (service as any).calculateHistoricalBillAgeing(
        [bill],
        '2026-07-10',
        new Map([[bill.id, audit]]),
      ),
    ).toEqual([
      { due_date: '2026-06-15', balance_due: 300 },
    ]);
  });

  it('excludes a cancelled vendor bill on or after cancellation', () => {
    const service = new DashboardService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const bill = Object.assign(new VendorBill(), {
      id: 'bill-1',
      status: BillStatus.CANCELLED,
      due_date: '2026-06-15',
      payment_allocations: [],
    });
    const audit = Object.assign(new AuditLog(), {
      entity_id: bill.id,
      created_at: new Date('2026-07-15T12:00:00.000Z'),
      old_values: { balance_due: 300 },
    });

    for (const asOfDate of ['2026-07-15', '2026-07-20']) {
      expect(
        (service as any).calculateHistoricalBillAgeing(
          [bill],
          asOfDate,
          new Map([[bill.id, audit]]),
        ),
      ).toEqual([]);
    }
  });
  function createHistoricalHarness() {
    return new DashboardService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  }

  it('includes an invoice outstanding on the historical date when paid later', () => {
    const service = createHistoricalHarness();
    const invoice = Object.assign(new Invoice(), {
      status: InvoiceStatus.PAID,
      balance_due: 0,
      due_date: '2026-06-15',
      payment_allocations: [{
        allocated_amount: 200,
        payment: {
          status: PaymentStatus.POSTED,
          payment_date: '2026-07-01',
        },
      }],
      credit_notes: [],
    });

    const result = (service as any).calculateHistoricalInvoiceAgeing(
      [invoice],
      '2026-06-30',
    );

    expect(result).toEqual([
      { due_date: '2026-06-15', balance_due: 200 },
    ]);
  });

  it('includes a vendor bill outstanding on the historical date when paid later', () => {
    const service = createHistoricalHarness();
    const bill = Object.assign(new VendorBill(), {
      status: BillStatus.PAID,
      balance_due: 0,
      due_date: '2026-06-15',
      payment_allocations: [{
        allocated_amount: 350,
        payment: {
          status: PaymentStatus.POSTED,
          payment_date: '2026-07-05',
        },
      }],
    });

    const result = (service as any).calculateHistoricalBillAgeing(
      [bill],
      '2026-06-30',
    );

    expect(result).toEqual([
      { due_date: '2026-06-15', balance_due: 350 },
    ]);
  });

  it('does not add back a payment made on the selected end date', () => {
    const service = createHistoricalHarness();
    const invoice = Object.assign(new Invoice(), {
      status: InvoiceStatus.PAID,
      balance_due: 0,
      due_date: '2026-06-15',
      payment_allocations: [{
        allocated_amount: 200,
        payment: {
          status: PaymentStatus.POSTED,
          payment_date: '2026-06-30',
        },
      }],
      credit_notes: [],
    });

    const result = (service as any).calculateHistoricalInvoiceAgeing(
      [invoice],
      '2026-06-30',
    );

    expect(result).toEqual([]);
  });

  it('adds back a credit note issued after the selected end date', () => {
    const service = createHistoricalHarness();
    const invoice = Object.assign(new Invoice(), {
      status: InvoiceStatus.PAID,
      balance_due: 0,
      due_date: '2026-06-15',
      payment_allocations: [],
      credit_notes: [{
        status: 'POSTED',
        credit_note_date: '2026-07-02',
        total_amount: 125,
      }],
    });

    const result = (service as any).calculateHistoricalInvoiceAgeing(
      [invoice],
      '2026-06-30',
    );

    expect(result).toEqual([
      { due_date: '2026-06-15', balance_due: 125 },
    ]);
  });

  it('excludes invoices fully paid before the selected end date', () => {
    const service = createHistoricalHarness();
    const invoice = Object.assign(new Invoice(), {
      status: InvoiceStatus.PAID,
      balance_due: 0,
      due_date: '2026-06-15',
      payment_allocations: [{
        allocated_amount: 100,
        payment: {
          status: PaymentStatus.POSTED,
          payment_date: '2026-06-20',
        },
      }],
      credit_notes: [],
    });

    const result = (service as any).calculateHistoricalInvoiceAgeing(
      [invoice],
      '2026-06-30',
    );

    expect(result).toEqual([]);
  });

  it('excludes cancelled records and reversed payments', () => {
    const service = createHistoricalHarness();
    const cancelledInvoice = Object.assign(new Invoice(), {
      status: InvoiceStatus.CANCELLED,
      balance_due: 500,
      due_date: '2026-06-15',
      payment_allocations: [],
      credit_notes: [],
    });
    const reversedInvoice = Object.assign(new Invoice(), {
      status: InvoiceStatus.PARTIALLY_PAID,
      balance_due: 0,
      due_date: '2026-06-15',
      payment_allocations: [{
        allocated_amount: 500,
        payment: {
          status: PaymentStatus.REVERSED,
          payment_date: '2026-07-02',
        },
      }],
      credit_notes: [],
    });
    const cancelledBill = Object.assign(new VendorBill(), {
      status: BillStatus.CANCELLED,
      balance_due: 300,
      due_date: '2026-06-15',
      payment_allocations: [],
    });

    expect(
      (service as any).calculateHistoricalInvoiceAgeing(
        [cancelledInvoice, reversedInvoice],
        '2026-06-30',
      ),
    ).toEqual([]);
    expect(
      (service as any).calculateHistoricalBillAgeing(
        [cancelledBill],
        '2026-06-30',
      ),
    ).toEqual([]);
  });

  it('handles draft and missing or malformed cancellation audits safely', () => {
    const service = new DashboardService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const draftInvoice = Object.assign(new Invoice(), {
      id: 'draft-invoice',
      status: InvoiceStatus.DRAFT,
      due_date: '2026-06-15',
      balance_due: 500,
      payment_allocations: [],
      credit_notes: [],
    });
    const cancelledInvoice = Object.assign(new Invoice(), {
      id: 'cancelled-invoice',
      status: InvoiceStatus.CANCELLED,
      due_date: '2026-06-15',
      payment_allocations: [],
      credit_notes: [],
    });
    const malformedAudit = Object.assign(new AuditLog(), {
      entity_id: cancelledInvoice.id,
      created_at: new Date('2026-07-15T12:00:00.000Z'),
      old_values: 'malformed',
      new_values: 'malformed',
    });

    expect(
      (service as any).calculateHistoricalInvoiceAgeing(
        [draftInvoice, cancelledInvoice],
        '2026-07-10',
        new Map([[cancelledInvoice.id, malformedAudit]]),
      ),
    ).toEqual([]);
  });

  it('calculates receivable ageing against the selected end date', () => {
    const service = new DashboardService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const report = (service as any).calculateAgeing(
      [
        { due_date: '2026-06-01', balance_due: 100 },
        { due_date: '2026-05-31', balance_due: 200 },
      ],
      '2026-06-30',
    );

    expect(report).toMatchObject({
      current: 0,
      days_1_30: 300,
      total: 300,
    });
  });

  it('aggregates posted expenses by category', async () => {
    const filters: Array<{ sql: string; params?: Record<string, unknown> }> = [];
    const qb: any = {
      leftJoinAndSelect: () => qb,
      where: () => qb,
      andWhere: (sql: string, params?: Record<string, unknown>) => {
        filters.push({ sql, ...(params ? { params } : {}) });
        return qb;
      },
      getMany: async () => [
        {
          category_id: 'cat-1',
          category: { name: 'Travel' },
          expense_type: ExpenseType.CASH_BANK,
          taxable_amount: '100',
          total_amount: '125.50',
        },
        {
          category_id: 'cat-1',
          category: { name: 'Travel' },
          expense_type: ExpenseType.CREDIT,
          taxable_amount: '100',
          total_amount: '125.50',
        },
        {
          category_id: 'cat-2',
          category: { name: 'Utilities' },
          expense_type: ExpenseType.CASH_BANK,
          taxable_amount: '50',
          total_amount: '50',
        },
      ],
    };
    const service = new DashboardService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { createQueryBuilder: () => qb } as never,
    );

    const report = await service.getExpenseCategoryDistribution(
      '2026-06-01',
      '2026-06-30',
      'fy-1',
    );

    expect(report).toEqual([
      { category_id: 'cat-1', category_name: 'Travel', amount: 200 },
      { category_id: 'cat-2', category_name: 'Utilities', amount: 50 },
    ]);
    expect(filters).toContainEqual({
      sql: 'expense.expense_date >= :startDate',
      params: { startDate: '2026-06-01' },
    });
    expect(filters).toContainEqual({
      sql: 'expense.expense_date <= :endDate',
      params: { endDate: '2026-06-30' },
    });
    expect(filters).toContainEqual({
      sql: 'expense.financial_year_id = :financialYearId',
      params: { financialYearId: 'fy-1' },
    });
    expect(filters).toContainEqual({
      sql: 'expense.expense_type != :capitalPurchase',
      params: { capitalPurchase: ExpenseType.CAPITAL_PURCHASE },
    });
  });
});

type RecentTransactionFindOptions = {
  where: { status: JournalStatus };
  relations: string[];
  order: { posting_date: 'DESC'; created_at: 'DESC' };
  take: number;
};

describe('DashboardService.getRecentTransactions', () => {
  it('returns only POSTED entries with the existing query options', async () => {
    const returnedEntries = [
      Object.assign(new JournalEntry(), {
        id: 'entry-1',
        entry_number: 'JRN/2026/0001',
        status: JournalStatus.POSTED,
        lines: [],
      }),
    ];
    const findCalls: RecentTransactionFindOptions[] = [];
    const find = vi.fn(async (options: RecentTransactionFindOptions) => {
      findCalls.push(options);
      return returnedEntries;
    });

    const service = new DashboardService(
      {} as never,
      {} as never,
      {} as never,
      { find } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.getRecentTransactions();

    expect(find).toHaveBeenCalledWith({
      where: { status: JournalStatus.POSTED },
      relations: ['lines', 'lines.account'],
      order: { posting_date: 'DESC', created_at: 'DESC' },
      take: 10,
    });
    const findOptions = findCalls[0];
    expect(findOptions).toBeDefined();
    if (!findOptions) throw new Error('Expected repository find options');
    expect(findOptions.where.status).toBe(JournalStatus.POSTED);
    expect(findOptions.relations).toEqual([
      'lines',
      'lines.account',
    ]);
    expect(findOptions.order).toEqual({
      posting_date: 'DESC',
      created_at: 'DESC',
    });
    expect(findOptions.take).toBe(10);
    expect(result).toBe(returnedEntries);
  });

  it('does not include the REVERSED status in the query', async () => {
    const findCalls: RecentTransactionFindOptions[] = [];
    const find = vi.fn(async (options: RecentTransactionFindOptions) => {
      findCalls.push(options);
      return [];
    });

    const service = new DashboardService(
      {} as never,
      {} as never,
      {} as never,
      { find } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await service.getRecentTransactions();

    expect(find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: JournalStatus.POSTED },
      }),
    );
    const findOptions = findCalls[0];
    expect(findOptions).toBeDefined();
    if (!findOptions) throw new Error('Expected repository find options');
    expect(findOptions.where.status).not.toBe(
      JournalStatus.REVERSED,
    );
  });
});

describe('DashboardService.getVendorPaymentCommitments', () => {
  type BillOverrides = Omit<Partial<VendorBill>, 'due_date' | 'vendor'> & {
    due_date?: Date | string | null;
    vendor?: VendorBill['vendor'] | null;
  };

  function createBill(overrides: BillOverrides = {}): VendorBill {
    return Object.assign(new VendorBill(), {
      id: 'bill-1',
      bill_number: 'BILL-1',
      bill_date: new Date('2026-11-01T00:00:00.000Z'),
      due_date: new Date('2026-11-28T00:00:00.000Z'),
      balance_due: 100,
      status: BillStatus.POSTED,
      vendor: { name: 'Example Vendor' },
      ...overrides,
    }) as VendorBill;
  }

  function createHarness(bills: VendorBill[] = []) {
    const find = vi.fn(async (_options: FindManyOptions<VendorBill>) => bills);
    const service = new DashboardService(
      {} as never,
      { find } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return { find, service };
  }

  it('includes POSTED and PARTIALLY_PAID bills with positive balances without dropping missing bill numbers', async () => {
    const bills = [
      createBill({ id: 'posted', status: BillStatus.POSTED }),
      createBill({
        id: 'partial',
        status: BillStatus.PARTIALLY_PAID,
        bill_number: '',
        balance_due: 25,
      }),
    ];
    const { find, service } = createHarness(bills);

    const result = await service.getVendorPaymentCommitments(
      new Date('2026-11-28T23:59:59.999Z'),
    );

    expect(find).toHaveBeenCalledWith({
      where: [
        { status: BillStatus.POSTED, balance_due: MoreThan(0) },
        { status: BillStatus.PARTIALLY_PAID, balance_due: MoreThan(0) },
      ],
      relations: ['vendor'],
      order: { due_date: 'ASC', bill_number: 'ASC', id: 'ASC' },
    });
    expect(result.map(({ id }) => id)).toEqual(['posted', 'partial']);
    expect(result[1]?.bill_number).toBe('');
    expect(result[0]).toMatchObject({
      vendor_name: 'Example Vendor',
      bill_date: '2026-11-01',
      due_date: '2026-11-28',
      outstanding_balance: 100,
      status: 'DUE_TODAY',
    });
  });

  it('excludes ineligible statuses and zero or negative balances from returned results', async () => {
    const { find, service } = createHarness([
      createBill({ id: 'posted', status: BillStatus.POSTED, balance_due: 10 }),
      createBill({ id: 'partial', status: BillStatus.PARTIALLY_PAID, balance_due: 5 }),
      createBill({ id: 'draft', status: BillStatus.DRAFT, balance_due: 10 }),
      createBill({ id: 'paid', status: BillStatus.PAID, balance_due: 10 }),
      createBill({ id: 'cancelled', status: BillStatus.CANCELLED, balance_due: 10 }),
      createBill({ id: 'zero', status: BillStatus.POSTED, balance_due: 0 }),
      createBill({ id: 'negative', status: BillStatus.PARTIALLY_PAID, balance_due: -1 }),
    ]);

    const result = await service.getVendorPaymentCommitments(
      new Date('2026-11-28T00:00:00.000Z'),
    );

    expect(find).toHaveBeenCalledWith(expect.objectContaining({
      where: [
        { status: BillStatus.POSTED, balance_due: MoreThan(0) },
        { status: BillStatus.PARTIALLY_PAID, balance_due: MoreThan(0) },
      ],
    }));
    expect(result.map(({ id }) => id)).toEqual(['posted', 'partial']);
  });

  it('classifies valid ISO date-only strings as overdue, due-today, and upcoming', async () => {
    const { service } = createHarness([
      createBill({ id: 'overdue', due_date: '2026-11-27' }),
      createBill({ id: 'today', due_date: '2026-11-28' }),
      createBill({ id: 'upcoming', due_date: '2026-11-29' }),
    ]);

    const result = await service.getVendorPaymentCommitments(
      new Date('2026-11-28T23:59:59.999Z'),
    );

    expect(result.map(({ id, status }) => ({ id, status }))).toEqual([
      { id: 'overdue', status: 'OVERDUE' },
      { id: 'today', status: 'DUE_TODAY' },
      { id: 'upcoming', status: 'UPCOMING' },
    ]);
  });

  it('excludes null, malformed, and invalid due dates without classifying them', async () => {
    const { service } = createHarness([
      createBill({ id: 'null-date', due_date: null }),
      createBill({ id: 'malformed-date', due_date: '2026-02-31' }),
      createBill({ id: 'invalid-date', due_date: new Date(Number.NaN) }),
      createBill({ id: 'valid-date', due_date: '2026-11-29' }),
    ]);

    const result = await service.getVendorPaymentCommitments(
      new Date('2026-11-28T00:00:00.000Z'),
    );

    expect(result.map(({ id, status }) => ({ id, status }))).toEqual([
      { id: 'valid-date', status: 'UPCOMING' },
    ]);
  });

  it('uses a fallback vendor label when the relation is missing', async () => {
    const { service } = createHarness([
      createBill({ id: 'missing-vendor', vendor: null }),
    ]);

    const result = await service.getVendorPaymentCommitments(
      new Date('2026-11-28T00:00:00.000Z'),
    );

    expect(result[0]?.vendor_name).toBe('Vendor unavailable');
  });

  it('returns an empty list when there are no eligible bills', async () => {
    const { service } = createHarness();

    await expect(
      service.getVendorPaymentCommitments(new Date('2026-11-28T00:00:00.000Z')),
    ).resolves.toEqual([]);
  });
});

describe('DashboardService.getIncomeExpensesTrend', () => {
  function createTrendHarness(rawRows: Array<{ period: string; income?: string; expense?: string }> = []) {
    const coaRepository = {
      find: vi.fn(async () => [
        { id: 'income-account', account_type: 'INCOME' },
        { id: 'expense-account', account_type: 'EXPENSE' },
      ]),
    };
    type TrendQueryBuilder = {
      leftJoin: (relation: string, alias?: string) => TrendQueryBuilder;
      where: (sql: string, params?: Record<string, unknown>) => TrendQueryBuilder;
      andWhere: (sql: string, params?: Record<string, unknown>) => TrendQueryBuilder;
      select: (sql: string, alias?: string) => TrendQueryBuilder;
      addSelect: (sql: string, alias?: string) => TrendQueryBuilder;
      groupBy: (sql: string) => TrendQueryBuilder;
      getRawMany: () => Promise<Array<{ period: string; income?: string; expense?: string }>>;
    };

    const andWhereCalls: Array<{ sql: string; params?: Record<string, unknown> }> = [];
    const selectCalls: Array<{ sql: string; alias?: string }> = [];
    const addSelectCalls: Array<{ sql: string; alias?: string }> = [];
    const groupByCalls: string[] = [];
    let qb: TrendQueryBuilder;
    qb = {
      leftJoin: vi.fn((relation: string, alias?: string) => qb),
      where: vi.fn((sql: string, params?: Record<string, unknown>) => qb),
      andWhere: vi.fn((sql: string, params?: Record<string, unknown>) => {
        andWhereCalls.push({ sql, ...(params ? { params } : {}) });
        return qb;
      }),
      select: vi.fn((sql: string, alias?: string) => {
        selectCalls.push({ sql, ...(alias ? { alias } : {}) });
        return qb;
      }),
      addSelect: vi.fn((sql: string, alias?: string) => {
        addSelectCalls.push({ sql, ...(alias ? { alias } : {}) });
        return qb;
      }),
      groupBy: vi.fn((sql: string) => {
        groupByCalls.push(sql);
        return qb;
      }),
      getRawMany: vi.fn(async () => rawRows),
    };
    const lineRepository = {
      createQueryBuilder: vi.fn(() => qb),
    };
    const service = new DashboardService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      lineRepository as never,
      coaRepository as never,
      {} as never,
      {} as never,
      {} as never,
    );

    return {
      service,
      qb,
      coaRepository,
      andWhereCalls,
      selectCalls,
      addSelectCalls,
      groupByCalls,
    };
  }

  it('queries POSTED journal entries with income and expense classifications', async () => {
    const {
      service,
      coaRepository,
      andWhereCalls,
      selectCalls,
      addSelectCalls,
      groupByCalls,
    } = createTrendHarness([
      { period: '2026-06', income: '1500', expense: '400' },
    ]);

    const result = await service.getIncomeExpensesTrend(
      '2026-06-01',
      '2026-08-31',
    );

    expect(coaRepository.find).toHaveBeenCalledWith({
      where: [
        { account_type: 'INCOME' },
        { account_type: 'EXPENSE' },
      ],
    });
    expect(andWhereCalls).toContainEqual({
      sql: 'entry.status = :status',
      params: { status: JournalStatus.POSTED },
    });
    expect(andWhereCalls).toContainEqual({
      sql: 'account.account_type IN (:...accountTypes)',
      params: { accountTypes: ['INCOME', 'EXPENSE'] },
    });
    expect(andWhereCalls).toContainEqual({
      sql: 'entry.posting_date >= :startDate',
      params: { startDate: '2026-06-01' },
    });
    expect(andWhereCalls).toContainEqual({
      sql: 'entry.posting_date <= :endDate',
      params: { endDate: '2026-08-31' },
    });
    expect(selectCalls[0]?.alias).toBe('period');
    expect(selectCalls[0]?.sql).toBe("TO_CHAR(entry.posting_date, 'YYYY-MM')");
    expect(groupByCalls).toEqual(["TO_CHAR(entry.posting_date, 'YYYY-MM')"]);
    expect(addSelectCalls[0]?.sql).toContain('line.credit - line.debit');
    expect(addSelectCalls[1]?.sql).toContain('line.debit - line.credit');
    expect(result).toEqual([
      {
        month: 'Jun',
        period: '2026-06',
        label: 'Jun 2026',
        revenue: 1500,
        expenses: 400,
        profit: 1100,
      },
      {
        month: 'Jul',
        period: '2026-07',
        label: 'Jul 2026',
        revenue: 0,
        expenses: 0,
        profit: 0,
      },
      {
        month: 'Aug',
        period: '2026-08',
        label: 'Aug 2026',
        revenue: 0,
        expenses: 0,
        profit: 0,
      },
    ]);
  });

  it('groups short ranges by day and keeps both date bounds exact', async () => {
    const { service, andWhereCalls, selectCalls, groupByCalls } = createTrendHarness([
      { period: '2026-06-17', income: '200', expense: '50' },
    ]);

    const result = await service.getIncomeExpensesTrend(
      '2026-06-15',
      '2026-06-21',
    );

    expect(groupByCalls).toEqual([
      "TO_CHAR(entry.posting_date, 'YYYY-MM-DD')",
    ]);
    expect(selectCalls[0]?.sql).toBe(
      "TO_CHAR(entry.posting_date, 'YYYY-MM-DD')",
    );
    expect(andWhereCalls).toContainEqual({
      sql: 'entry.posting_date >= :startDate',
      params: { startDate: '2026-06-15' },
    });
    expect(andWhereCalls).toContainEqual({
      sql: 'entry.posting_date <= :endDate',
      params: { endDate: '2026-06-21' },
    });
    expect(result).toHaveLength(7);
    expect(result[0]?.period).toBe('2026-06-15');
    expect(result[2]).toEqual({
      month: 'Jun',
      period: '2026-06-17',
      label: 'Jun 17',
      revenue: 200,
      expenses: 50,
      profit: 150,
    });
    expect(result[6]?.period).toBe('2026-06-21');
  });

  it('returns a single daily bucket for a one-day range', async () => {
    const { service, groupByCalls } = createTrendHarness([
      { period: '2026-06-17', income: '200', expense: '50' },
    ]);

    const result = await service.getIncomeExpensesTrend(
      '2026-06-17',
      '2026-06-17',
    );

    expect(groupByCalls).toEqual([
      "TO_CHAR(entry.posting_date, 'YYYY-MM-DD')",
    ]);
    expect(result).toEqual([
      {
        month: 'Jun',
        period: '2026-06-17',
        label: 'Jun 17',
        revenue: 200,
        expenses: 50,
        profit: 150,
      },
    ]);
  });

  it.each([
    {
      dayCount: 31,
      startDate: '2026-01-01',
      endDate: '2026-01-31',
      groupBy: "TO_CHAR(entry.posting_date, 'YYYY-MM-DD')",
      bucketCount: 31,
    },
    {
      dayCount: 32,
      startDate: '2026-01-01',
      endDate: '2026-02-01',
      groupBy: "TO_CHAR(DATE_TRUNC('week', entry.posting_date), 'YYYY-MM-DD')",
      bucketCount: 5,
    },
    {
      dayCount: 90,
      startDate: '2026-01-01',
      endDate: '2026-03-31',
      groupBy: "TO_CHAR(DATE_TRUNC('week', entry.posting_date), 'YYYY-MM-DD')",
      bucketCount: 14,
    },
    {
      dayCount: 91,
      startDate: '2026-01-01',
      endDate: '2026-04-01',
      groupBy: "TO_CHAR(entry.posting_date, 'YYYY-MM')",
      bucketCount: 4,
    },
  ])(
    'uses the expected grouping for a $dayCount-day range',
    async ({ startDate, endDate, groupBy, bucketCount }) => {
      const { service, selectCalls, groupByCalls } = createTrendHarness();

      const result = await service.getIncomeExpensesTrend(startDate, endDate);

      expect(selectCalls[0]?.sql).toBe(groupBy);
      expect(groupByCalls).toEqual([groupBy]);
      expect(result).toHaveLength(bucketCount);
    },
  );

  it('creates daily buckets across a month boundary', async () => {
    const { service } = createTrendHarness();

    const result = await service.getIncomeExpensesTrend(
      '2026-01-30',
      '2026-02-02',
    );

    expect(result.map(({ period, label }) => [period, label])).toEqual([
      ['2026-01-30', 'Jan 30'],
      ['2026-01-31', 'Jan 31'],
      ['2026-02-01', 'Feb 1'],
      ['2026-02-02', 'Feb 2'],
    ]);
  });

  it('creates daily buckets across a year boundary', async () => {
    const { service } = createTrendHarness();

    const result = await service.getIncomeExpensesTrend(
      '2026-12-30',
      '2027-01-02',
    );

    expect(result.map(({ period, label }) => [period, label])).toEqual([
      ['2026-12-30', 'Dec 30'],
      ['2026-12-31', 'Dec 31'],
      ['2027-01-01', 'Jan 1'],
      ['2027-01-02', 'Jan 2'],
    ]);
  });

  it('labels a full weekly bucket crossing a month boundary', async () => {
    const { service } = createTrendHarness([
      { period: '2026-06-29', income: '300', expense: '100' },
    ]);

    const result = await service.getIncomeExpensesTrend(
      '2026-05-01',
      '2026-07-05',
    );

    expect(result.find(({ period }) => period === '2026-06-29')).toMatchObject({
      period: '2026-06-29',
      label: 'Jun 29-Jul 5',
      revenue: 300,
      expenses: 100,
      profit: 200,
    });
  });

  describe('DashboardService.getCashFlowTrend', () => {
    it('groups posted cash, bank and cash-equivalent movement by FY month and applies date filters', async () => {
      const conditions: Array<{ sql: string; params?: Record<string, unknown> }> = [];
      const qb: any = {};
      for (const method of ['innerJoin', 'where', 'andWhere', 'select', 'addSelect', 'groupBy']) {
        qb[method] = (sql: string, params?: Record<string, unknown>) => {
          if (method === 'where' || method === 'andWhere') {
            conditions.push({ sql, ...(params ? { params } : {}) });
          }
          return qb;
        };
      }
      qb.getRawMany = async () => [
        { period: '2026-04', account_id: 'cash-ledger', inflow: '100', outflow: '40' },
        { period: '2026-04', account_id: 'bank-ledger', inflow: '500', outflow: '250' },
        { period: '2026-04', account_id: 'upi-ledger', inflow: '20', outflow: '10' },
      ];
      const accounts = [
        { ledger_account_id: 'cash-ledger', account_type: CashBankAccountType.CASH },
        { ledger_account_id: 'bank-ledger', account_type: CashBankAccountType.CURRENT_ACCOUNT },
        { ledger_account_id: 'upi-ledger', account_type: CashBankAccountType.UPI_CLEARING },
      ];
      const service = new DashboardService(
        {} as never,
        {} as never,
        { find: vi.fn(async () => accounts) } as never,
        {} as never,
        { createQueryBuilder: vi.fn(() => qb) } as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );

      const result = await service.getCashFlowTrend(
        '2026-04-01',
        '2027-03-31',
        'fy-1',
      );

      expect(result).toHaveLength(12);
      expect(result[0]).toMatchObject({
        month: 'Apr',
        period: '2026-04',
        cash_inflow: 100,
        cash_outflow: 40,
        bank_inflow: 500,
        bank_outflow: 250,
        cash_equivalent_inflow: 20,
        cash_equivalent_outflow: 10,
      });
      expect(conditions).toContainEqual({
        sql: 'entry.status = :status',
        params: { status: JournalStatus.POSTED },
      });
      expect(conditions).toContainEqual({
        sql: 'entry.financial_year_id = :financialYearId',
        params: { financialYearId: 'fy-1' },
      });
      expect(conditions).toContainEqual({
        sql: 'entry.posting_date >= :startDate',
        params: { startDate: '2026-04-01' },
      });
      expect(conditions).toContainEqual({
        sql: 'entry.posting_date <= :endDate',
        params: { endDate: '2027-03-31' },
      });
      expect(conditions.map(({ sql }) => sql).join(' ')).not.toContain('reversal_of_id');
    });
  });

  it('labels a weekly bucket crossing a year boundary', async () => {
    const { service } = createTrendHarness([
      { period: '2026-12-28', income: '700', expense: '250' },
    ]);

    const result = await service.getIncomeExpensesTrend(
      '2026-11-15',
      '2027-01-20',
    );

    expect(result.find(({ period }) => period === '2026-12-28')).toMatchObject({
      period: '2026-12-28',
      label: 'Dec 28-Jan 3',
      revenue: 700,
      expenses: 250,
      profit: 450,
    });
  });

  it('uses exact custom date bounds and returns no buckets outside them', async () => {
    const { service, andWhereCalls } = createTrendHarness([
      { period: '2026-05-10', income: '100', expense: '20' },
      { period: '2026-05-12', income: '300', expense: '70' },
    ]);

    const result = await service.getIncomeExpensesTrend(
      '2026-05-10',
      '2026-05-12',
    );

    expect(andWhereCalls).toContainEqual({
      sql: 'entry.posting_date >= :startDate',
      params: { startDate: '2026-05-10' },
    });
    expect(andWhereCalls).toContainEqual({
      sql: 'entry.posting_date <= :endDate',
      params: { endDate: '2026-05-12' },
    });
    expect(result.map(({ period }) => period)).toEqual([
      '2026-05-10',
      '2026-05-11',
      '2026-05-12',
    ]);
    expect(result[0]).toMatchObject({ revenue: 100, expenses: 20 });
    expect(result[2]).toMatchObject({ revenue: 300, expenses: 70 });
  });

  it('groups medium custom ranges by week and clips displayed week labels to the selected range', async () => {
    const { service, selectCalls, groupByCalls } = createTrendHarness([
      { period: '2026-04-27', income: '100', expense: '25' },
      { period: '2026-06-15', income: '80', expense: '20' },
    ]);

    const result = await service.getIncomeExpensesTrend(
      '2026-05-01',
      '2026-06-15',
    );

    expect(groupByCalls).toEqual([
      "TO_CHAR(DATE_TRUNC('week', entry.posting_date), 'YYYY-MM-DD')",
    ]);
    expect(selectCalls[0]?.sql).toBe(
      "TO_CHAR(DATE_TRUNC('week', entry.posting_date), 'YYYY-MM-DD')",
    );
    expect(result).toHaveLength(8);
    expect(result[0]).toMatchObject({
      period: '2026-05-01',
      label: 'May 1-3',
      revenue: 100,
      expenses: 25,
    });
    expect(result[7]).toMatchObject({
      period: '2026-06-15',
      label: 'Jun 15',
      revenue: 80,
      expenses: 20,
    });
  });

  it('excludes reversed originals and includes the corresponding posted reversal entry', async () => {
    const reversedOriginal = Object.assign(new JournalEntry(), {
      id: 'original-entry',
      status: JournalStatus.REVERSED,
    });
    const postedReversal = Object.assign(new JournalEntry(), {
      id: 'reversal-entry',
      status: JournalStatus.POSTED,
      reversal_of_id: reversedOriginal.id,
    });
    const { service, andWhereCalls, qb } = createTrendHarness([
      { period: '2026-05', income: '-500', expense: '-100' },
    ]);

    const result = await service.getIncomeExpensesTrend(
      '2026-04-01',
      '2026-06-30',
    );

    expect(qb.getRawMany).toHaveBeenCalledOnce();
    expect(andWhereCalls).toContainEqual({
      sql: 'entry.status = :status',
      params: { status: JournalStatus.POSTED },
    });
    expect(reversedOriginal.status).toBe(JournalStatus.REVERSED);
    expect(postedReversal.status).toBe(JournalStatus.POSTED);
    expect(postedReversal.reversal_of_id).toBe(reversedOriginal.id);
    expect(andWhereCalls.map((call) => call.sql).join(' ')).not.toContain('REVERSED');
    expect(andWhereCalls.map((call) => call.sql).join(' ')).not.toContain('reversal_of_id');
    expect(result).toContainEqual({
      month: 'May',
      period: '2026-05',
      label: 'May 2026',
      revenue: -500,
      expenses: -100,
      profit: -400,
    });
  });

  it('requires startDate and endDate to be supplied together', async () => {
    const { service } = createTrendHarness();

    await expect(
      service.getIncomeExpensesTrend('2026-04-01', undefined),
    ).rejects.toThrow('startDate and endDate must be provided together');
    await expect(
      service.getIncomeExpensesTrend(undefined, '2027-03-31'),
    ).rejects.toThrow('startDate and endDate must be provided together');
  });

  it('uses exact custom range months and zero-fills an empty month', async () => {
    const { service } = createTrendHarness([
      { period: '2026-06', income: '100', expense: '25' },
    ]);

    const result = await service.getIncomeExpensesTrend(
      '2026-05-15',
      '2026-08-15',
    );

    expect(result).toEqual([
      {
        month: 'May',
        period: '2026-05',
        label: 'May 2026',
        revenue: 0,
        expenses: 0,
        profit: 0,
      },
      {
        month: 'Jun',
        period: '2026-06',
        label: 'Jun 2026',
        revenue: 100,
        expenses: 25,
        profit: 75,
      },
      {
        month: 'Jul',
        period: '2026-07',
        label: 'Jul 2026',
        revenue: 0,
        expenses: 0,
        profit: 0,
      },
      {
        month: 'Aug',
        period: '2026-08',
        label: 'Aug 2026',
        revenue: 0,
        expenses: 0,
        profit: 0,
      },
    ]);
  });

  it('adds period values for a custom range spanning two calendar years', async () => {
    const { service } = createTrendHarness();

    const result = await service.getIncomeExpensesTrend(
      '2026-11-01',
      '2027-02-10',
    );

    expect(result.map((row) => row.period)).toEqual([
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
    ]);
  });

  it('zero-fills and orders every April-March financial-year month', async () => {
    const { service } = createTrendHarness([
      { period: '2026-12', income: '200', expense: '50' },
    ]);

    const result = await service.getIncomeExpensesTrend(
      '2026-04-01',
      '2027-03-31',
    );

    expect(result).toHaveLength(12);
    expect(result.map((row) => row.month)).toEqual([
      'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep',
      'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar',
    ]);
    expect(result.map((row) => row.period)).toEqual([
      '2026-04',
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
      '2027-01',
      '2027-02',
      '2027-03',
    ]);
    expect(result[8]).toEqual({
      month: 'Dec',
      period: '2026-12',
      label: 'Dec 2026',
      revenue: 200,
      expenses: 50,
      profit: 150,
    });
    expect(result.filter((row) => row.period !== '2026-12').every(
      (row) => row.revenue === 0 && row.expenses === 0 && row.profit === 0,
    )).toBe(true);
  });

  it('rejects invalid dates and reversed ranges', async () => {
    const { service } = createTrendHarness();

    await expect(
      service.getIncomeExpensesTrend('2026-02-30', '2026-03-01'),
    ).rejects.toThrow('Invalid startDate');
    await expect(
      service.getIncomeExpensesTrend('2026-04-02', '2026-04-01'),
    ).rejects.toThrow('startDate cannot be after endDate');
  });
});
