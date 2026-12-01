import { describe, expect, it, vi } from 'vitest';
import { PayablesService } from './payables.service';

function createService(overrides: any = {}) {
  const dataSource = {
    transaction: vi.fn(async (callback: any) => callback(overrides.manager)),
  };
  const companyService = {
    getActiveFinancialYear: vi.fn().mockResolvedValue({
      id: 'fy-1',
      name: '2025-26',
    }),
  };
  const bankAccountRepository = {
    findOne: vi.fn().mockResolvedValue({
      id: 'bank-1',
      ledger_account_id: 'ledger-bank',
    }),
  };
  const accountingService = {
    getAccountByCode: vi.fn().mockResolvedValue({ id: 'ap-1' }),
  };

  return new PayablesService(
    {} as any,
    {} as any,
    {} as any,
    bankAccountRepository as any,
    accountingService as any,
    companyService as any,
    dataSource as any,
  );
}

describe('PayablesService payment validation', () => {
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
    ).rejects.toThrow('Amount must be greater than zero');
    expect(transaction).not.toHaveBeenCalled();
  });

  it('rejects allocations for a bill belonging to another vendor', async () => {
    const manager = {
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn((_: unknown, value: unknown) => value),
      save: vi.fn().mockResolvedValue({ id: 'payment-1' }),
      findOne: vi.fn().mockResolvedValue({
        id: 'bill-1',
        vendor_id: 'vendor-2',
        balance_due: 100,
      }),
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
    ).rejects.toThrow(
      'Payment allocation bill does not belong to the selected vendor',
    );
  });
});
