import { describe, expect, it, vi } from 'vitest';

import { ExpensesService } from './expenses.service';
import { AccountType } from '../../shared/enums/account-type.enum';
import { ExpenseType } from '../../shared/enums/expense-type.enum';
import { ExpenseStatus } from '../../shared/enums/expense-status.enum';
import { CashBankAccount } from '../cash-bank/entities/cash-bank-account.entity';
import { ChartOfAccounts } from '../accounting/entities/chart-of-accounts.entity';
import { Expense } from './entities/expense.entity';
import { ExpensePayment } from './entities/expense-payment.entity';
import { FixedAsset } from './entities/fixed-asset.entity';

function createService() {
  return new ExpensesService({} as any, {} as any, {} as any, {} as any, {} as any, {} as any);
}

describe('ExpensesService accounting validation', () => {
  it('rejects zero, negative, NaN and infinite expense amounts', () => {
    const service = createService();

    for (const taxable of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => (service as any).validateAmounts(taxable, 0, 0, 0))
        .toThrow();
    }
  });

  it('rounds expense totals to cents before journal construction', () => {
    const service = createService();

    expect((service as any).validateAmounts(100.005, 18.004, 0, 0))
      .toBe(118.01);
  });

  it('rejects a payment account that is inactive', async () => {
    const service = createService();
    const manager = {
      findOne: vi.fn(async () => ({
        id: 'cash-1',
        is_active: false,
        ledger_account_id: 'ledger-1',
      })),
    };

    await expect((service as any).validatePaymentAccount(manager, 'cash-1'))
      .rejects.toThrow('inactive or missing');
  });

  it('rejects a payment account whose linked ledger is inactive', async () => {
    const service = createService();
    const manager = {
      findOne: vi.fn(async (entity: any) => entity.name === 'CashBankAccount'
        ? { id: 'cash-1', is_active: true, ledger_account_id: 'ledger-1' }
        : { id: 'ledger-1', is_active: false }),
    };

    await expect((service as any).validatePaymentAccount(manager, 'cash-1'))
      .rejects.toThrow('active linked ledger');
  });

  it('adds cash expenses as a credit to the selected active bank ledger', async () => {
    const service = createService();
    const lines: any[] = [];
    const manager = {
      getRepository: () => ({
        findOne: vi.fn(async () => ({
          id: 'ledger-1',
          code: '1100',
          account_type: AccountType.ASSET,
          is_active: true,
        })),
      }),
    };

    await (service as any).addExpenseCreditLine(
      lines,
      'CASH_BANK',
      { ledger_account_id: 'ledger-1' },
      118.5,
      manager,
    );

    expect(lines).toEqual([{ account_id: 'ledger-1', debit: 0, credit: 118.5 }]);
  });

  it('uses Accounts Payable for credit expenses', async () => {
    const service = createService();
    const lines: any[] = [];
    const manager = {
      getRepository: () => ({
        findOne: vi.fn(async () => ({
          id: 'ap-1',
          code: '2000',
          is_active: true,
        })),
      }),
    };

    await (service as any).addExpenseCreditLine(lines, 'CREDIT', null, 100, manager);

    expect(lines).toEqual([{ account_id: 'ap-1', debit: 0, credit: 100 }]);
  });

  it('requests a pessimistic expense-row lock before checking outstanding payment', async () => {
    const service = createService();
    const expense = {
      id: 'expense-1',
      expense_number: 'EXP/2026/0001',
      status: ExpenseStatus.POSTED,
      expense_type: ExpenseType.CREDIT,
      total_amount: 100,
      journal_entry_id: 'journal-1',
      financial_year_id: 'fy-1',
    };
    const lockCalls: any[] = [];
    const manager: any = {
      findOne: vi.fn(async (entity: any, options: any) => {
        lockCalls.push({ entity, options });
        if (entity === Expense) return expense;
        if (entity === CashBankAccount) {
          return { id: 'cash-1', is_active: true, ledger_account_id: 'ledger-1' };
        }
        if (entity === ChartOfAccounts) {
          return { id: options.where.code === '2000' ? 'ap-1' : 'ledger-1', is_active: true };
        }
        return null;
      }),
      createQueryBuilder: () => ({
        select: () => ({
          where: () => ({
            andWhere: () => ({ getRawOne: async () => ({ total: 50 }) }),
          }),
        }),
      }),
      create: vi.fn((_entity: any, value: any) => ({ id: 'payment-1', ...value })),
      save: vi.fn(async (value: any) => value),
      getRepository: () => ({ findOne: vi.fn(async () => ({ id: 'ledger-1', is_active: true })) }),
    };
    const dataSource = { transaction: vi.fn(async (callback: any) => callback(manager)) };
    const accounting = { postJournalEntry: vi.fn(async () => ({ id: 'journal-payment-1' })) };
    const serviceWithDeps = new ExpensesService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      accounting as any,
      {} as any,
      dataSource as any,
    );

    await serviceWithDeps.settleCreditExpense('expense-1', {
      payment_date: '2026-05-01',
      amount: 40,
      payment_account_id: 'cash-1',
    } as any, 'user-1');

    expect(lockCalls.some((call) => call.entity === Expense &&
      call.options.lock?.mode === 'pessimistic_write')).toBe(true);
  });

  it('keeps payment, journal and cash update inside one rollback boundary', async () => {
    const expense = {
      id: 'expense-1',
      expense_number: 'EXP/2026/0001',
      status: ExpenseStatus.POSTED,
      expense_type: ExpenseType.CREDIT,
      total_amount: 100,
      journal_entry_id: 'journal-1',
      financial_year_id: 'fy-1',
    };
    const manager: any = {
      findOne: vi.fn(async (entity: any, options: any) => {
        if (entity === Expense) return expense;
        if (entity === CashBankAccount) return { id: 'cash-1', is_active: true, ledger_account_id: 'ledger-1', current_balance: 1000 };
        if (entity === ChartOfAccounts) return { id: options.where.code === '2000' ? 'ap-1' : 'ledger-1', is_active: true };
        return null;
      }),
      createQueryBuilder: () => ({
        select: () => ({
          where: () => ({
            andWhere: () => ({ getRawOne: async () => ({ total: 0 }) }),
          }),
        }),
      }),
      create: vi.fn((_entity: any, value: any) => ({ id: 'payment-1', ...value })),
      save: vi.fn(async (value: any) => value),
      getRepository: () => ({
        findOne: vi.fn(async () => ({ id: 'ap-1', is_active: true })),
      }),
    };
    let transactionRejected = false;
    const dataSource = {
      transaction: vi.fn(async (callback: any) => {
        try {
          return await callback(manager);
        } catch (error) {
          transactionRejected = true;
          throw error;
        }
      }),
    };
    const accounting = {
      postJournalEntry: vi.fn(async () => {
        throw new Error('journal failure');
      }),
    };
    const service = new ExpensesService({} as any, {} as any, {} as any, {} as any, accounting as any, {} as any, dataSource as any);

    await expect(service.settleCreditExpense('expense-1', {
      payment_date: '2026-05-01',
      amount: 10,
      payment_account_id: 'cash-1',
    } as any, 'user-1')).rejects.toThrow('journal failure');

    expect(transactionRejected).toBe(true);
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(accounting.postJournalEntry).toHaveBeenCalledTimes(1);
  });

  it('does not create a duplicate fixed asset for the same posted expense', async () => {
    const existing = { id: 'asset-1', source_expense_id: 'expense-1', status: 'ACTIVE' };
    const manager: any = {
      findOne: vi.fn(async () => existing),
      create: vi.fn(),
      save: vi.fn(),
    };
    const service = createService();

    const result = await (service as any).createFixedAssetForExpense(manager, {
      id: 'expense-1',
      expense_type: ExpenseType.CAPITAL_PURCHASE,
      status: ExpenseStatus.POSTED,
      fixed_asset_account_id: 'asset-ledger',
    });

    expect(result).toBe(existing);
    expect(manager.create).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('returns the stored response for an identical idempotent retry', async () => {
    const expense = {
      id: 'expense-1',
      status: ExpenseStatus.POSTED,
      expense_type: ExpenseType.CREDIT,
    };
    const snapshot = {
      message: 'Expense payment recorded successfully',
      payment: { id: 'payment-1', amount: 40 },
      expense_id: 'expense-1',
      expense_number: 'EXP/2026/0001',
      total_amount: 100,
      total_paid: 40,
      outstanding_balance: 60,
      payment_status: 'PARTIALLY_PAID',
    };
    const service = createService();
    const request = {
      payment_date: '2026-05-01',
      amount: 40,
      payment_account_id: 'cash-1',
    } as any;
    const requestHash = (service as any).createExpensePaymentRequestHash(
      'expense-1',
      request,
      'user-1',
    );
    const existingPayment = {
      id: 'payment-1',
      expense_id: 'expense-1',
      request_hash: requestHash,
      response_snapshot: snapshot,
    };
    const paymentRepository = { findOne: vi.fn(async () => existingPayment) };
    const manager: any = {
      findOne: vi.fn(async (entity: any) => entity === Expense ? expense : null),
      getRepository: vi.fn((entity: any) => entity === ExpensePayment
        ? paymentRepository
        : { findOne: vi.fn() }),
    };
    const dataSource = { transaction: vi.fn(async (callback: any) => callback(manager)) };
    const accounting = { postJournalEntry: vi.fn() };
    const serviceWithDeps = new ExpensesService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      accounting as any,
      {} as any,
      dataSource as any,
    );

    await expect(serviceWithDeps.settleCreditExpense(
      'expense-1',
      request,
      'user-1',
      'retry-key',
    )).resolves.toEqual(snapshot);

    expect(accounting.postJournalEntry).not.toHaveBeenCalled();
    expect(paymentRepository.findOne).toHaveBeenCalledTimes(1);
  });

  it('rejects an idempotency key reused with a different payload', async () => {
    const expense = { id: 'expense-1' };
    const service = createService();
    const originalRequest = {
      payment_date: '2026-05-01',
      amount: 40,
      payment_account_id: 'cash-1',
    } as any;
    const existingPayment = {
      expense_id: 'expense-1',
      request_hash: (service as any).createExpensePaymentRequestHash(
        'expense-1',
        originalRequest,
        'user-1',
      ),
      response_snapshot: { payment_status: 'PARTIALLY_PAID' },
    };
    const manager: any = {
      findOne: vi.fn(async (entity: any) => entity === Expense ? expense : null),
      getRepository: vi.fn(() => ({ findOne: vi.fn(async () => existingPayment) })),
    };
    const dataSource = { transaction: vi.fn(async (callback: any) => callback(manager)) };
    const serviceWithDeps = new ExpensesService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      dataSource as any,
    );

    await expect(serviceWithDeps.settleCreditExpense(
      'expense-1',
      { ...originalRequest, amount: 41 },
      'user-1',
      'retry-key',
    )).rejects.toThrow('different payment payload');
  });

  it('recovers only the idempotency unique violation in a fresh transaction', async () => {
    const service = createService();
    const request = {
      payment_date: '2026-05-01',
      amount: 40,
      payment_account_id: 'cash-1',
    } as any;
    const requestHash = (service as any).createExpensePaymentRequestHash(
      'expense-1',
      request,
      'user-1',
    );
    const snapshot = { payment_status: 'PARTIALLY_PAID', total_paid: 40 };
    const racedPayment = {
      expense_id: 'expense-1',
      request_hash: requestHash,
      response_snapshot: snapshot,
    };
    const recoveryManager = {
      getRepository: vi.fn(() => ({
        findOne: vi.fn(async () => racedPayment),
      })),
    };
    const uniqueError = Object.assign(new Error('duplicate key'), {
      code: '23505',
      constraint: 'UQ_expense_payments_idempotency_key',
    });
    let transactionCount = 0;
    const dataSource = {
      transaction: vi.fn(async (callback: any) => {
        transactionCount += 1;
        if (transactionCount === 1) throw uniqueError;
        return callback(recoveryManager);
      }),
    };
    const serviceWithDeps = new ExpensesService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      dataSource as any,
    );

    await expect(serviceWithDeps.settleCreditExpense(
      'expense-1',
      request,
      'user-1',
      'retry-key',
    )).resolves.toEqual(snapshot);

    expect(dataSource.transaction).toHaveBeenCalledTimes(2);
  });

  it('rethrows unrelated unique violations instead of treating them as retries', async () => {
    const unrelatedError = Object.assign(new Error('duplicate payment number'), {
      code: '23505',
      constraint: 'UQ_expense_payments_payment_number',
    });
    const dataSource = {
      transaction: vi.fn(async () => { throw unrelatedError; }),
    };
    const service = new ExpensesService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      dataSource as any,
    );

    await expect(service.settleCreditExpense(
      'expense-1',
      {
        payment_date: '2026-05-01',
        amount: 40,
        payment_account_id: 'cash-1',
      } as any,
      'user-1',
      'retry-key',
    )).rejects.toBe(unrelatedError);

    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
  });
});
