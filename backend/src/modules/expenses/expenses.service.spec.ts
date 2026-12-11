import { describe, expect, it, vi } from 'vitest';

import { ExpensesService } from './expenses.service';
import { AccountType } from '../../shared/enums/account-type.enum';
import { ExpenseType } from '../../shared/enums/expense-type.enum';
import { ExpenseStatus } from '../../shared/enums/expense-status.enum';
import { CashBankAccount } from '../cash-bank/entities/cash-bank-account.entity';
import { ChartOfAccounts } from '../accounting/entities/chart-of-accounts.entity';
import {
  Expense,
  ExpenseVoucherType,
} from './entities/expense.entity';
import { ExpensePayment } from './entities/expense-payment.entity';
import { FixedAsset } from './entities/fixed-asset.entity';
import type { ExpenseProofFile } from './expenses.service';

function createService(overrides: { accounting?: any; dataSource?: any } = {}) {
  const companyService = {
    getActiveFinancialYear: vi.fn().mockResolvedValue({
      id: 'fy-1',
      name: '2026-27',
      start_date: '2026-04-01',
      end_date: '2027-03-31',
    }),
  };
  return new ExpensesService(
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    (overrides.accounting ?? {}) as any,
    companyService as any,
    (overrides.dataSource ?? {}) as any,
  );
}

function setupVoucherClassificationService(
  duplicateVoucherId = false,
) {
  const expense = {
    id: 'expense-1',
    expense_number: 'EXP/2026-27/0001',
    financial_year_id: 'fy-1',
    expense_date: new Date('2026-06-15T00:00:00.000Z'),
    description: 'Office rent',
    status: ExpenseStatus.DRAFT,
    voucher_type: null,
    voucher_no: null,
    voucher_id: null,
    non_voucher_reference: null,
  } as Expense;
  const duplicateQueryBuilder = {
    where: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    getOne: vi
      .fn()
      .mockResolvedValue(
        duplicateVoucherId ? { id: 'another-expense' } : null,
      ),
  };
  const manager = {
    findOne: vi.fn(async (entity: unknown) =>
      entity === Expense
        ? expense
        : { id: 'fy-1', name: '2026-27' },
    ),
    query: vi.fn().mockResolvedValue([{ sequence: '0' }]),
    createQueryBuilder: vi.fn(() => duplicateQueryBuilder),
    save: vi.fn(async (_entity: unknown, value: Expense) => value),
    delete: vi.fn().mockResolvedValue({ affected: 1 }),
  };
  const dataSource = {
    transaction: vi.fn(
      async (operation: (managerValue: typeof manager) => Promise<unknown>) =>
        operation(manager),
    ),
  };
  const accounting = { postJournalEntry: vi.fn() };
  const service = createService({ accounting, dataSource });
  const attachmentService = {
    upload: vi.fn().mockResolvedValue({ id: 'proof-1' }),
    remove: vi.fn().mockResolvedValue(undefined),
    removeVoucherProofsAfterExpenseDeletion: vi.fn().mockResolvedValue(
      undefined,
    ),
  };

  vi.spyOn(service, 'findById').mockResolvedValue(expense);
  Object.defineProperty(service, 'attachmentsService', {
    value: attachmentService,
  });

  return { service, expense, accounting, attachmentService, manager };
}

describe('ExpensesService accounting validation', () => {
  it('classifies a voucher against the existing expense without posting again', async () => {
    const { service, expense, accounting, attachmentService } =
      setupVoucherClassificationService();
    const proof: ExpenseProofFile = {
      buffer: Buffer.from('%PDF-'),
      originalname: 'receipt.pdf',
      mimetype: 'application/pdf',
      size: 5,
    };

    const classified = await service.classifyExpense(
      expense.id,
      {
        voucher_type: ExpenseVoucherType.VOUCHER,
        voucher_id: 'INV-100',
        expense_date: '2026-06-15',
        description: 'Office rent',
      },
      [proof],
      'user-1',
    );

    expect(classified.id).toBe(expense.id);
    expect(classified.voucher_type).toBe(ExpenseVoucherType.VOUCHER);
    expect(classified.voucher_no).toBe('VCH-2026-27-0001');
    expect(classified.voucher_id).toBe('INV-100');
    expect(attachmentService.upload).toHaveBeenCalledOnce();
    expect(accounting.postJournalEntry).not.toHaveBeenCalled();
  });

  it('classifies a non-voucher without proof files or a voucher ID', async () => {
    const { service, expense, attachmentService } =
      setupVoucherClassificationService();

    const classified = await service.classifyExpense(
      expense.id,
      {
        voucher_type: ExpenseVoucherType.NON_VOUCHER,
        expense_date: '2026-06-15',
        description: 'Office rent',
      },
      [],
      'user-1',
    );

    expect(classified.voucher_type).toBe(ExpenseVoucherType.NON_VOUCHER);
    expect(classified.non_voucher_reference).toBe('REF-2026-27-0001');
    expect(classified.voucher_id).toBeNull();
    expect(attachmentService.upload).not.toHaveBeenCalled();
  });

  it('rejects duplicate voucher IDs before uploading proof files', async () => {
    const { service, expense, attachmentService } =
      setupVoucherClassificationService(true);
    const proof: ExpenseProofFile = {
      buffer: Buffer.from('%PDF-'),
      originalname: 'receipt.pdf',
      mimetype: 'application/pdf',
      size: 5,
    };

    await expect(
      service.classifyExpense(
        expense.id,
        {
          voucher_type: ExpenseVoucherType.VOUCHER,
          voucher_id: 'INV-100',
          expense_date: '2026-06-15',
          description: 'Office rent',
        },
        [proof],
        'user-1',
      ),
    ).rejects.toThrow('Voucher ID already exists');
    expect(attachmentService.upload).not.toHaveBeenCalled();
    expect(attachmentService.remove).not.toHaveBeenCalled();
  });

  it('requires at least one valid proof for voucher classification', async () => {
    const { service, expense, attachmentService } =
      setupVoucherClassificationService();

    await expect(
      service.classifyExpense(
        expense.id,
        {
          voucher_type: ExpenseVoucherType.VOUCHER,
          voucher_id: 'INV-100',
        },
        [],
        'user-1',
      ),
    ).rejects.toThrow('At least one voucher proof file is required');

    await expect(
      service.classifyExpense(
        expense.id,
        {
          voucher_type: ExpenseVoucherType.VOUCHER,
          voucher_id: 'INV-100',
        },
        [
          {
            buffer: Buffer.from('not an image'),
            originalname: 'proof.exe',
            mimetype: 'application/octet-stream',
            size: 12,
          },
        ],
        'user-1',
      ),
    ).rejects.toThrow('Voucher proofs must be PDF, JPG, JPEG or PNG files');
    expect(attachmentService.upload).not.toHaveBeenCalled();
  });

  it('removes voucher proofs when a classified draft is deleted', async () => {
    const { service, expense, attachmentService, manager } =
      setupVoucherClassificationService();
    expense.voucher_type = ExpenseVoucherType.VOUCHER;
    expense.voucher_no = 'VCH-2026-27-0001';
    expense.voucher_id = 'INV-100';

    await service.deleteDraft(expense.id, 'user-1');

    expect(manager.delete).toHaveBeenCalledWith(Expense, { id: expense.id });
    expect(
      attachmentService.removeVoucherProofsAfterExpenseDeletion,
    ).toHaveBeenCalledWith(expense.id);
  });

  it('accepts expense dates earlier in the active financial year', () => {
    const service = createService();
    const validator = (
      service as unknown as {
        validateExpenseDate: (
          date: Date,
          financialYear: {
            start_date: string;
            end_date: string;
            name: string;
          },
        ) => void;
      }
    ).validateExpenseDate.bind(service);
    const financialYear = {
      name: '2026-27',
      start_date: '2026-04-01',
      end_date: '2027-03-31',
    };

    expect(() => validator(new Date('2026-04-01'), financialYear)).not.toThrow();
    expect(() => validator(new Date('2026-06-15'), financialYear)).not.toThrow();
  });

  it('rejects future expense dates and dates outside the financial year', () => {
    const service = createService();
    const validator = (
      service as unknown as {
        validateExpenseDate: (
          date: Date,
          financialYear: {
            start_date: string;
            end_date: string;
            name: string;
          },
        ) => void;
      }
    ).validateExpenseDate.bind(service);
    const financialYear = {
      name: '2026-27',
      start_date: '2026-04-01',
      end_date: '9999-12-31',
    };

    expect(() => validator(new Date('9999-12-31'), financialYear)).toThrow(
      'Expense date cannot be in the future',
    );
    expect(() =>
      validator(new Date('2026-03-31'), {
        ...financialYear,
        end_date: '2027-03-31',
      }),
    ).toThrow('must be within active financial year 2026-27');
  });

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
    const serviceWithDeps = createService({ accounting, dataSource });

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
    const service = createService({ accounting, dataSource });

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
    const serviceWithDeps = createService({ accounting, dataSource });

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
    const serviceWithDeps = createService({ dataSource });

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
    const serviceWithDeps = createService({ dataSource });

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
    const service = createService({ dataSource });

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
