import { describe, expect, it, vi } from 'vitest';
import { PayablesService } from './payables.service';
import { CashBankAccount } from '../cash-bank/entities/cash-bank-account.entity';
import { Vendor } from '../vendors/entities/vendor.entity';
import { VendorBill } from '../vendor-bills/entities/vendor-bill.entity';
import { JournalEntryLine } from '../accounting/entities/journal-entry-line.entity';
import { VendorPayment } from './entities/vendor-payment.entity';

function postedBalanceRepository(balance: number) {
  const query = {
    leftJoin: () => query,
    where: () => query,
    andWhere: () => query,
    select: () => query,
    addSelect: () => query,
    getRawOne: vi.fn().mockResolvedValue({ debit: balance, credit: 0 }),
  };
  return { createQueryBuilder: () => query };
}

function createService(overrides: any = {}) {
  const dataSource = {
    transaction: vi.fn(async (callback: any) => callback(overrides.manager)),
  };
  const companyService = {
    getActiveFinancialYear: vi.fn().mockResolvedValue({
      id: 'fy-1',
      name: '2025-26',
      start_date: '2025-04-01',
      end_date: '2027-03-31',
    }),
  };
  const accountingService = {
    getAccountByCode: vi.fn().mockResolvedValue({ id: 'ap-1' }),
    postJournalEntry: vi.fn().mockResolvedValue({ id: 'journal-1' }),
    ...(overrides.accountingService || {}),
  };
  const auditService = {
    log: vi.fn().mockResolvedValue({ id: 'audit-1' }),
  };

  return new PayablesService(
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    dataSource as any,
    companyService as any,
    accountingService as any,
    auditService as any,
    { notifyOtherRoleSafely: vi.fn().mockResolvedValue(undefined) } as any,
  );
}

describe('PayablesService payment validation', () => {
  it('groups outstanding bills by exact calendar-day ageing boundaries in India', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T00:00:00.000Z'));

    const bills = [
      { vendor_id: 'v1', due_date: '2026-12-10', balance_due: 100 },
      { vendor_id: 'v2', due_date: '2026-12-11', balance_due: 50 },
      { vendor_id: 'v3', due_date: '2026-12-09', balance_due: 10 },
      { vendor_id: 'v4', due_date: '2026-11-10', balance_due: 20 },
      { vendor_id: 'v5', due_date: '2026-11-09', balance_due: 30 },
      { vendor_id: 'v6', due_date: '2026-10-11', balance_due: 40 },
      { vendor_id: 'v7', due_date: '2026-10-10', balance_due: 50 },
      { vendor_id: 'v8', due_date: '2026-09-11', balance_due: 60 },
      { vendor_id: 'v9', due_date: '2026-09-10', balance_due: 70 },
      { vendor_id: 'v10', due_date: '2026-12-10', balance_due: 0 },
    ];
    const queryBuilder = {
      leftJoinAndSelect: vi.fn(() => queryBuilder),
      where: vi.fn(() => queryBuilder),
      getMany: vi.fn().mockResolvedValue(bills),
    };
    const service = new PayablesService(
      {} as never,
      {} as never,
      { createQueryBuilder: vi.fn(() => queryBuilder) } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    try {
      await expect(service.getPayablesAgeing()).resolves.toMatchObject({
        current: 150,
        days_1_30: 30,
        days_31_60: 70,
        days_61_90: 110,
        above_90: 70,
        total_outstanding: 430,
        bills_count: 9,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects non-finite payment amounts before opening a transaction', async () => {
    const transaction = vi.fn();
    const service = createService({
      manager: {},
    });
    (service as any).dataSource.transaction = transaction;

    await expect(
      service.createPayment(
        {
          vendor_id: 'vendor-1',
          amount: Number.NaN,
          paying_account_id: 'bank-1',
          payment_mode: 'CASH',
          allocations: [],
        },
        'user-1',
      ),
    ).rejects.toThrow('Payment amount must be greater than zero');
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects allocations for a bill belonging to another vendor', async () => {
    const manager = {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn((_: unknown, value: unknown) => value),
      save: vi.fn().mockResolvedValue({ id: 'payment-1' }),
      findOne: vi.fn().mockImplementation(async (entity: unknown) => {
        if (entity === CashBankAccount) {
          return { id: 'bank-1', ledger_account_id: 'ledger-bank' };
        }
        if (entity === Vendor) {
          return { id: 'vendor-1', bank_verification_status: 'VERIFIED' };
        }
        if (entity === VendorBill) {
          return { id: 'bill-1', vendor_id: 'vendor-2', balance_due: 100 };
        }
        return null;
      }),
      getRepository: vi.fn((entity: unknown) =>
        entity === JournalEntryLine
          ? postedBalanceRepository(100)
          : postedBalanceRepository(0),
      ),
    };
    const service = createService({ manager });

    await expect(
      service.createPayment(
        {
          vendor_id: 'vendor-1',
          amount: 50,
          paying_account_id: 'bank-1',
          payment_mode: 'CASH',
          allocations: [{ bill_id: 'bill-1', allocated_amount: 50 }],
        },
        'user-1',
      ),
    ).rejects.toThrow('Bill belongs to another vendor');
  });

  it('preserves debit-note balance reduction when settling remaining bill balance', async () => {
    const savedEntities: any[] = [];
    const bill = {
      id: 'bill-1',
      vendor_id: 'vendor-1',
      bill_number: 'BILL/2026/00001',
      total_amount: 1180,
      amount_paid: 0,
      balance_due: 1000, // reduced by 180 debit note prior to payment
      status: 'POSTED',
    };
    const paymentRepo = {
      findOne: vi.fn().mockResolvedValue(null),
      save: vi.fn(async (v: any) => v),
    };
    const allocationRepo = {};
    const billRepo = {};
    const vendorRepo = {};
    const accountRepo = {};
    const manager = {
      findOne: vi.fn().mockImplementation(async (entity: unknown, opts?: any) => {
        if (entity === CashBankAccount) {
          return { id: 'bank-1', ledger_account_id: 'ledger-bank', current_balance: 5000 };
        }
        if (entity === Vendor) {
          return { id: 'vendor-1', bank_verification_status: 'VERIFIED' };
        }
        if (entity === VendorBill) {
          return bill;
        }
        return null;
      }),
      query: vi.fn().mockResolvedValue([]),
      getRepository: vi.fn((entity: unknown) => {
        if (entity === JournalEntryLine) return postedBalanceRepository(5000);
        const qb: any = {
          select: () => qb,
          where: () => qb,
          andWhere: () => qb,
          getRawOne: async () => ({ sequence: 0 }),
        };
        return { createQueryBuilder: () => qb };
      }),
      create: vi.fn((_: unknown, v: any) => ({ id: 'pay-1', ...v })),
      save: vi.fn(async (entity: unknown, v: any) => {
        savedEntities.push({ entity, v });
        return v;
      }),
    };
    const dataSource = {
      transaction: vi.fn(async (cb: any) => cb(manager)),
    };
    const service = new PayablesService(
      paymentRepo as any,
      allocationRepo as any,
      billRepo as any,
      vendorRepo as any,
      accountRepo as any,
      dataSource as any,
      { getActiveFinancialYear: vi.fn().mockResolvedValue({ id: 'fy-1', name: '2026-27', start_date: '2026-04-01', end_date: '2027-03-31' }) } as any,
      {
        getAccountByCode: vi.fn().mockResolvedValue({ id: 'ap-1' }),
        postJournalEntry: vi.fn().mockResolvedValue({ id: 'j-1' }),
      } as any,
      { log: vi.fn().mockResolvedValue({ id: 'audit-1' }) } as any,
      { notifyOtherRoleSafely: vi.fn().mockResolvedValue(undefined) } as any,
    );

    await service.createPayment(
      {
        vendor_id: 'vendor-1',
        amount: 1000,
        paying_account_id: 'bank-1',
        payment_mode: 'BANK_TRANSFER',
        allocations: [{ bill_id: 'bill-1', allocated_amount: 1000 }],
      },
      'user-1',
    );

    expect(bill.amount_paid).toBe(1000);
    expect(bill.balance_due).toBe(0);
    expect(bill.status).toBe('PAID');
    expect(savedEntities.at(-1)?.v.current_balance).toBe(4000);
  });

  it.each([
    { balance: 100, amount: 99.99, succeeds: true },
    { balance: 100, amount: 100, succeeds: true },
    { balance: 100, amount: 100.01, succeeds: false },
  ])('validates payment against the posted balance ($amount)', async ({ balance, amount, succeeds }) => {
    const paymentRepo = { findOne: vi.fn().mockResolvedValue(null) };
    const vendor = { id: 'vendor-1', bank_verification_status: 'VERIFIED' };
    const account = { id: 'bank-1', ledger_account_id: 'ledger-bank' };
    const manager: any = {
      findOne: vi.fn().mockImplementation(async (entity: unknown) => {
        if (entity === CashBankAccount) return account;
        if (entity === Vendor) return vendor;
        return null;
      }),
      getRepository: vi.fn((entity: unknown) =>
        entity === JournalEntryLine
          ? postedBalanceRepository(balance)
          : {
              createQueryBuilder: () => ({
                select: () => ({
                  where: () => ({
                    andWhere: () => ({
                      getRawOne: vi.fn().mockResolvedValue({ sequence: 0 }),
                    }),
                  }),
                }),
              }),
            },
      ),
      query: vi.fn().mockResolvedValue([]),
      create: vi.fn((_: unknown, value: unknown) => ({ id: 'payment-1', ...value })),
      save: vi.fn(async (_entity: unknown, value: unknown) => value),
    };
    const service = createService({ manager });

    const operation = service.createPayment(
      {
        vendor_id: 'vendor-1',
        amount,
        paying_account_id: 'bank-1',
        payment_mode: 'CASH',
        allocations: [],
      },
      'user-1',
    );

    if (succeeds) {
      await expect(operation).resolves.toEqual(expect.objectContaining({ id: 'payment-1' }));
    } else {
      await expect(operation).rejects.toThrow('Insufficient funds');
    }
  });

  it('checks funds before mutating payment state and rolls back on journal failure', async () => {
    const account = { id: 'bank-1', ledger_account_id: 'ledger-bank' };
    const saved: unknown[] = [];
    const manager: any = {
      findOne: vi.fn().mockImplementation(async (entity: unknown) => {
        if (entity === CashBankAccount) return account;
        if (entity === Vendor) return { id: 'vendor-1', bank_verification_status: 'VERIFIED' };
        return null;
      }),
      getRepository: vi.fn((entity: unknown) =>
        entity === JournalEntryLine
          ? postedBalanceRepository(100)
          : {
              createQueryBuilder: () => ({
                select: () => ({
                  where: () => ({
                    andWhere: () => ({
                      getRawOne: vi.fn().mockResolvedValue({ sequence: 0 }),
                    }),
                  }),
                }),
              }),
            },
      ),
      create: vi.fn((_: unknown, value: unknown) => value),
      save: vi.fn(async (_entity: unknown, value: unknown) => {
        saved.push(value);
        return value;
      }),
      query: vi.fn(),
    };
    const service = new PayablesService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { transaction: vi.fn(async (callback: any) => callback(manager)) } as any,
      { getActiveFinancialYear: vi.fn().mockResolvedValue({ id: 'fy-1', name: '2026-27', start_date: '2026-04-01', end_date: '2027-03-31' }) } as any,
      {
        getAccountByCode: vi.fn().mockResolvedValue({ id: 'ap-1' }),
        postJournalEntry: vi.fn().mockRejectedValue(new Error('journal failure')),
      } as any,
      { log: vi.fn().mockResolvedValue({ id: 'audit-1' }) } as any,
      { notifyOtherRoleSafely: vi.fn().mockResolvedValue(undefined) } as any,
    );

    await expect(service.createPayment({
      vendor_id: 'vendor-1',
      amount: 100,
      paying_account_id: 'bank-1',
      payment_mode: 'CASH',
      allocations: [],
    }, 'user-1')).rejects.toThrow('journal failure');
    expect(saved).toHaveLength(1);
    expect(account.current_balance).toBeUndefined();
  });

  it('prevents a serialized second payment from overdrawing the posted balance', async () => {
    const account = { id: 'bank-1', ledger_account_id: 'ledger-bank' };
    let balance = 100;
    const manager: any = {
      findOne: vi.fn().mockImplementation(async (entity: unknown) => {
        if (entity === CashBankAccount) return account;
        if (entity === Vendor) return { id: 'vendor-1', bank_verification_status: 'VERIFIED' };
        return null;
      }),
      getRepository: vi.fn((entity: unknown) =>
        entity === JournalEntryLine
          ? postedBalanceRepository(balance)
          : {
              createQueryBuilder: () => ({
                select: () => ({
                  where: () => ({
                    andWhere: () => ({ getRawOne: vi.fn().mockResolvedValue({ sequence: 0 }) }),
                  }),
                }),
              }),
            },
      ),
      query: vi.fn().mockResolvedValue([]),
      create: vi.fn((_: unknown, value: any) => ({ id: `payment-${value.amount}`, ...value })),
      save: vi.fn(async (_entity: unknown, value: any) => {
        if (value?.amount) balance -= Number(value.amount);
        return value;
      }),
    };
    const service = createService({ manager });

    await expect(service.createPayment({
      vendor_id: 'vendor-1',
      amount: 75,
      paying_account_id: 'bank-1',
      payment_mode: 'CASH',
      allocations: [],
    }, 'user-1')).resolves.toBeDefined();

    await expect(service.createPayment({
      vendor_id: 'vendor-1',
      amount: 75,
      paying_account_id: 'bank-1',
      payment_mode: 'CASH',
      allocations: [],
    }, 'user-1')).rejects.toThrow('Insufficient funds');
  });

  it('returns an existing idempotent payment before checking funds again', async () => {
    const existing = { id: 'payment-existing', idempotency_key: 'same-key' };
    const manager: any = {
      findOne: vi.fn().mockImplementation(async (entity: unknown) =>
        entity === VendorPayment ? existing : null,
      ),
      getRepository: vi.fn(),
    };
    const service = createService({ manager });

    await expect(service.createPayment({
      vendor_id: 'vendor-1',
      amount: 50,
      paying_account_id: 'bank-1',
      payment_mode: 'CASH',
      idempotency_key: 'same-key',
      allocations: [],
    }, 'user-1')).resolves.toBe(existing);
    expect(manager.getRepository).not.toHaveBeenCalled();
  });
});
