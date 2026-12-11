import { describe, expect, it, vi } from 'vitest';
import { CashBankService } from './cash-bank.service';
import { CashBankAccount } from './entities/cash-bank-account.entity';
import { AccountTransaction } from './entities/account-transaction.entity';
import { JournalEntry } from '../accounting/entities/journal-entry.entity';
import { JournalEntryLine } from '../accounting/entities/journal-entry-line.entity';
import { ChartOfAccounts } from '../accounting/entities/chart-of-accounts.entity';
import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';
import { JournalStatus } from '../../shared/enums/journal-status.enum';
import { AccountTransactionType } from '../../shared/enums/account-transaction-type.enum';
import { CashBankAccountType } from '../../shared/enums/cash-bank-account-type.enum';
import { PayrollStatus } from '../../shared/enums/payroll-status.enum';
import { SalaryPayment } from '../payroll/entities/salary-payment.entity';
import { PayrollItem } from '../payroll/entities/payroll-item.entity';
import { PayrollRun } from '../payroll/entities/payroll-run.entity';

describe('CashBankService journal reversal reporting', () => {
  it('nets original reversed and posted reversal entries to zero in cash balance', async () => {
    const statuses: JournalStatus[] = [];
    const lines = [
      { debit: 500, credit: 0, journal_entry: { status: JournalStatus.REVERSED } },
      { debit: 0, credit: 500, journal_entry: { status: JournalStatus.POSTED } },
    ];
    const queryBuilder: any = {
      leftJoin: () => queryBuilder,
      where: () => queryBuilder,
      andWhere: (_query: string, params: any) => {
        if (params?.status) statuses.push(params.status);
        if (Array.isArray(params?.statuses)) statuses.push(...params.statuses);
        return queryBuilder;
      },
      select: () => queryBuilder,
      addSelect: () => queryBuilder,
      getRawOne: async () => {
        const active = lines.filter((line) =>
          [JournalStatus.POSTED, JournalStatus.REVERSED].includes(line.journal_entry.status),
        );
        return {
          debit: active.reduce((sum, line) => sum + line.debit, 0),
          credit: active.reduce((sum, line) => sum + line.credit, 0),
        };
      },
    };
    const manager: any = {
      getRepository: (entity: any) => entity === JournalEntryLine
        ? { createQueryBuilder: () => queryBuilder }
        : undefined,
    };
    const service = new CashBankService({} as any, {} as any, {} as any, {} as any, {} as any);

    const balance = await (service as any).getPostedAssetBalance(manager, 'cash-ledger');

    expect(statuses).toEqual([JournalStatus.POSTED, JournalStatus.REVERSED]);
    expect(balance).toBe(0);
  });
});

describe('CashBankService transfer validation', () => {
  const createService = () =>
    new CashBankService({} as any, {} as any, {} as any, {} as any, {} as any);

  const transferArguments = (amount: number): Parameters<CashBankService['transfer']> => [
    'from-account',
    'to-account',
    amount,
    new Date('2026-04-01'),
    'Test transfer',
    undefined,
    'user-1',
  ];

  it('rejects a transfer between the same account', async () => {
    const service = createService();

    await expect(
      service.transfer('same-account', 'same-account', 100, new Date('2026-04-01'), 'Test transfer', undefined, 'user-1'),
    ).rejects.toThrow('Cannot transfer to the same account');
  });

  it.each([
    ['zero', 0],
    ['negative', -100],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
  ])('rejects a %s transfer amount', async (_label, amount) => {
    const service = createService();

    await expect(service.transfer(...transferArguments(amount))).rejects.toThrow(
      'Transfer amount must be greater than zero',
    );
  });
});

describe('CashBankService historical transfer coverage', () => {
  it('calculates asset balances from posted journal lines only', async () => {
    const statuses: any[] = [];
    const queryBuilder: any = {
      leftJoin: () => queryBuilder,
      where: () => queryBuilder,
      andWhere: (_query: string, params: any) => {
        if (params?.status) statuses.push(params.status);
        if (Array.isArray(params?.statuses)) statuses.push(...params.statuses);
        return queryBuilder;
      },
      select: () => queryBuilder,
      addSelect: () => queryBuilder,
      getRawOne: async () => ({ debit: 100, credit: 0 }),
    };
    const manager: any = {
      getRepository: () => ({ createQueryBuilder: () => queryBuilder }),
    };
    const service = new CashBankService({} as any, {} as any, {} as any, {} as any, {} as any);

    const balance = await (service as any).getPostedAssetBalance(manager, 'cash-ledger');

    expect(statuses).toEqual([JournalStatus.POSTED, JournalStatus.REVERSED]);
    expect(balance).toBe(100);
  });

  it('posts a balanced internal transfer without income or expense classification', async () => {
    const fromAccount = {
      id: 'from-account',
      account_name: 'Test Cash',
      ledger_account_id: 'cash-ledger',
      current_balance: 1000,
      is_active: true,
    } as CashBankAccount;
    const toAccount = {
      id: 'to-account',
      account_name: 'Test Bank',
      ledger_account_id: 'bank-ledger',
      current_balance: 250,
      is_active: true,
    } as CashBankAccount;

    let accountLockCall = 0;
    const accountRepository = {
      create: vi.fn((data) => data),
      save: vi.fn(async (value) => value),
    };
    const transactionRepository = {};
    const journalRepository = { findOne: vi.fn(async () => null) };
    const chartRepository = {
      findOne: vi.fn(async ({ where }: any) => ({ id: where.id, is_active: true, account_type: 'ASSET' })),
    };
    const accountManagerRepository = {
      createQueryBuilder: vi.fn(() => {
        const queryBuilder: any = {
          where: () => queryBuilder,
          setLock: () => queryBuilder,
          getOne: async () => (accountLockCall++ === 0 ? fromAccount : toAccount),
        };
        return queryBuilder;
      }),
    };
    const ledgerLineRepository = {
      createQueryBuilder: vi.fn(() => {
        let ledgerAccountId = '';
        const queryBuilder: any = {
          leftJoin: () => queryBuilder,
          where: (_query: string, params: any) => { ledgerAccountId = params.ledgerAccountId; return queryBuilder; },
          andWhere: () => queryBuilder,
          select: () => queryBuilder,
          addSelect: () => queryBuilder,
          getRawOne: async () => ledgerAccountId === 'cash-ledger'
            ? { debit: 1000, credit: 0 }
            : { debit: 250, credit: 0 },
        };
        return queryBuilder;
      }),
    };
    const manager: any = {
      getRepository: (entity: any) => entity === CashBankAccount
        ? accountManagerRepository
        : entity === JournalEntryLine
          ? ledgerLineRepository
        : entity === ChartOfAccounts
          ? chartRepository
        : entity === JournalEntry
          ? journalRepository
          : transactionRepository,
      save: vi.fn(async (value) => value),
      create: vi.fn((_entity, data) => data),
    };
    const dataSource = {
      transaction: vi.fn(async (callback: (manager: any) => Promise<unknown>) => callback(manager)),
    };
    const accountingService = {
      postJournalEntry: vi.fn(async (input) => ({ id: 'journal-1', ...input })),
    };
    const companyService = {
      getActiveFinancialYear: vi.fn(async () => ({ id: 'fy-1' })),
    };

    const service = new CashBankService(
      accountRepository as any,
      transactionRepository as any,
      accountingService as any,
      companyService as any,
      dataSource as any,
    );

    const result: any = await service.transfer(
      fromAccount.id,
      toAccount.id,
      200,
      new Date('2026-04-01'),
      'Test liquidity transfer',
      'transfer-test-1',
      'user-1',
    );

    const journal = accountingService.postJournalEntry.mock.calls[0][0];
    expect(journal.source_type).toBe(JournalSourceType.TRANSFER);
    expect(journal.lines).toEqual([
      { account_id: toAccount.ledger_account_id, debit: 200, credit: 0 },
      { account_id: fromAccount.ledger_account_id, debit: 0, credit: 200 },
    ]);
    expect(journal.lines.reduce((sum: number, line: any) => sum + line.debit, 0)).toBe(200);
    expect(journal.lines.reduce((sum: number, line: any) => sum + line.credit, 0)).toBe(200);
    expect(journal.lines.some((line: any) => line.account_id === 'income' || line.account_id === 'expense')).toBe(false);
    expect(result.journal_entry.id).toBe('journal-1');
    expect(fromAccount.current_balance).toBe(800);
    expect(toAccount.current_balance).toBe(450);
  });
});

describe('CashBankService posted transaction statement', () => {
  it('returns transactions linked to POSTED and paired REVERSED journals', async () => {
    const account = { id: 'cash-account', ledger_account_id: 'cash-ledger' };
    const statuses: any[] = [];
    const rows = [
      { id: 'posted-transaction', journal_status: JournalStatus.POSTED },
      { id: 'reversed-transaction', journal_status: JournalStatus.REVERSED },
    ];
    let allowedStatuses: JournalStatus[] | null = null;
    const queryBuilder: any = {
      innerJoinAndMapOne: () => queryBuilder,
      innerJoin: () => queryBuilder,
      where: () => queryBuilder,
      andWhere: (_query: string, params: any) => {
        if (params?.status) {
          statuses.push(params.status);
          allowedStatuses = [params.status];
        }
        if (Array.isArray(params?.statuses)) {
          statuses.push(...params.statuses);
          allowedStatuses = params.statuses;
        }
        return queryBuilder;
      },
      orderBy: () => queryBuilder,
      addOrderBy: () => queryBuilder,
      getMany: async () => allowedStatuses
        ? rows.filter((row) => allowedStatuses!.includes(row.journal_status))
        : rows,
    };
    const accountRepository = {
      findOne: async () => account,
    };
    const transactionRepository = {
      createQueryBuilder: () => queryBuilder,
    };
    const service = new CashBankService(
      accountRepository as any,
      transactionRepository as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const result = await service.getTransactions(account.id);

    expect(statuses).toEqual([JournalStatus.POSTED, JournalStatus.REVERSED]);
    expect(result.transactions.map((transaction: any) => transaction.id)).toEqual([
      'posted-transaction',
      'reversed-transaction',
    ]);
  });

  it('returns journal number and source details from the persisted posted journal', async () => {
    const account = { id: 'cash-account', ledger_account_id: 'cash-ledger' };
    const queryBuilder: any = {
      innerJoinAndMapOne: () => queryBuilder,
      where: () => queryBuilder,
      andWhere: () => queryBuilder,
      orderBy: () => queryBuilder,
      addOrderBy: () => queryBuilder,
      getMany: async () => [{
        id: 'posted-transaction',
        reference_id: 'journal-1',
        journal_entry: {
          entry_number: 'JRN/2026/00001',
          source_type: JournalSourceType.MANUAL,
          source_id: 'source-1',
        },
      }],
    };
    const service = new CashBankService(
      { findOne: async () => account } as any,
      { createQueryBuilder: () => queryBuilder } as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const result = await service.getTransactions(account.id);

    expect(result.transactions[0]).toMatchObject({
      journal_id: 'journal-1',
      entry_number: 'JRN/2026/00001',
      source_type: JournalSourceType.MANUAL,
      source_id: 'source-1',
    });
  });

  describe('CashBankService eligible salary refunds', () => {
    it('lists only posted payment journals and subtracts posted, unreversed receipts', async () => {
      const payments = [
        {
          id: 'payment-1',
          amount: 100,
          journal_entry_id: 'payment-journal-1',
          payment_date: new Date('2026-12-01T00:00:00.000Z'),
          payroll_item: {
            employee_id: 'employee-1',
            employee: { id: 'employee-1', employee_code: 'EMP-01', name: 'Employee One' },
            payroll_run: { id: 'run-1', payroll_month: 12, payroll_year: 2026, status: PayrollStatus.PARTIALLY_PAID },
          },
        },
        {
          id: 'payment-2',
          amount: 80,
          journal_entry_id: 'payment-journal-2',
          payroll_item: {
            employee_id: 'employee-2',
            employee: { id: 'employee-2', employee_code: 'EMP-02', name: 'Employee Two' },
            payroll_run: { id: 'run-2', payroll_month: 12, payroll_year: 2026, status: PayrollStatus.PAID },
          },
        },
        {
          id: 'payment-3',
          amount: 50,
          journal_entry_id: 'payment-journal-3',
          payroll_item: {
            employee_id: 'employee-3',
            employee: { id: 'employee-3', employee_code: 'EMP-03', name: 'Employee Three' },
            payroll_run: { id: 'run-3', payroll_month: 12, payroll_year: 2026, status: PayrollStatus.PAID },
          },
        },
      ] as SalaryPayment[];
      const journals = [
        {
          id: 'payment-journal-1',
          status: JournalStatus.POSTED,
          source_type: JournalSourceType.PAYROLL,
          source_id: 'payment-1',
          reversed_by_id: null,
        },
        {
          id: 'payment-journal-2',
          status: JournalStatus.POSTED,
          source_type: JournalSourceType.PAYROLL,
          source_id: 'payment-2',
          reversed_by_id: null,
        },
        {
          id: 'payment-journal-3',
          status: JournalStatus.REVERSED,
          source_type: JournalSourceType.PAYROLL,
          source_id: 'payment-3',
          reversed_by_id: 'payment-reversal',
        },
        { id: 'active-refund', status: JournalStatus.POSTED, reversed_by_id: null },
        { id: 'reversed-refund', status: JournalStatus.REVERSED, reversed_by_id: 'refund-reversal' },
      ];
      const refunds = [
        {
          salary_payment_id: 'payment-1',
          transaction_type: AccountTransactionType.RECEIPT,
          amount: 20,
          reference_type: 'JOURNAL',
          reference_id: 'active-refund',
        },
        {
          salary_payment_id: 'payment-1',
          transaction_type: AccountTransactionType.RECEIPT,
          amount: 10,
          reference_type: 'JOURNAL',
          reference_id: 'reversed-refund',
        },
        {
          salary_payment_id: 'payment-2',
          transaction_type: AccountTransactionType.RECEIPT,
          amount: 80,
          reference_type: 'JOURNAL',
          reference_id: 'active-refund',
        },
      ];
      const manager = {
        getRepository: (entity: unknown) =>
          entity === SalaryPayment
            ? { find: vi.fn(async () => payments) }
            : { find: vi.fn(async () => journals) },
      };
      const transactionRepository = {
        find: vi.fn(async () => refunds),
      };
      const service = new CashBankService(
        {} as any,
        transactionRepository as any,
        {} as any,
        {} as any,
        { manager } as any,
      );

      await expect(service.getEligibleSalaryPaymentRefunds()).resolves.toEqual([
        expect.objectContaining({
          salary_payment_id: 'payment-1',
          employee_code: 'EMP-01',
          remaining_refund_amount: '80.00',
        }),
      ]);
    });
  });

  it('returns null source details when the optional journal source reference is absent', async () => {
    const account = { id: 'cash-account', ledger_account_id: 'cash-ledger' };
    const queryBuilder: any = {
      innerJoinAndMapOne: () => queryBuilder,
      where: () => queryBuilder,
      andWhere: () => queryBuilder,
      orderBy: () => queryBuilder,
      addOrderBy: () => queryBuilder,
      getMany: async () => [{ id: 'posted-transaction', reference_id: 'journal-1', journal_entry: { entry_number: 'JRN/2026/00002', source_type: JournalSourceType.MANUAL, source_id: null } }],
    };
    const service = new CashBankService(
      { findOne: async () => account } as any,
      { createQueryBuilder: () => queryBuilder } as any,
      {} as any,
      {} as any,
      {} as any,
    );

    const result = await service.getTransactions(account.id);

    expect(result.transactions[0]).toMatchObject({ entry_number: 'JRN/2026/00002', source_type: JournalSourceType.MANUAL, source_id: null });
  });
});

describe('CashBankService account types', () => {
  it('creates an Other cash equivalent linked to an active asset ledger', async () => {
    const account = { account_name: 'Money Market Fund', account_type: CashBankAccountType.OTHER_CASH_EQUIVALENT, ledger_account_id: 'asset-ledger' };
    const repository = {
      create: vi.fn((value) => value),
      save: vi.fn(async (value) => value),
    };
    const service = new CashBankService(
      repository as any,
      {} as any,
      { getAccountById: vi.fn(async () => ({ id: 'asset-ledger', is_active: true, account_type: 'ASSET' })) } as any,
      {} as any,
      {} as any,
    );

    await expect(service.create(account)).resolves.toMatchObject({ account_type: CashBankAccountType.OTHER_CASH_EQUIVALENT });
  });

  it('rejects an unsupported Cash/Bank account type', async () => {
    const service = new CashBankService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await expect(service.create({ account_name: 'Invalid', account_type: 'NOT_A_CASH_TYPE' as any, ledger_account_id: 'asset-ledger' })).rejects.toThrow('Unsupported Cash/Bank account type');
  });
});

function createTransactionHarness(options: {
  account?: any;
  existingJournal?: any;
  postJournal?: any;
  contra?: any;
  salaryPayment?: any;
  payrollItem?: any;
  payrollRun?: any;
  paymentJournal?: any;
  previousRefunds?: any[];
  refundJournals?: any[];
  auditService?: any;
} = {}) {
  const account = options.account || {
    id: 'cash-account',
    account_name: 'Cash',
    ledger_account_id: 'cash-ledger',
    current_balance: 100,
    is_active: true,
    ledger_account: { id: 'cash-ledger', is_active: true, account_type: 'ASSET' },
  };
  const contra = options.contra || { id: 'revenue-ledger', is_active: true, account_type: 'INCOME' };
  const accountQueryBuilder: any = {
    setLock: () => accountQueryBuilder,
    where: () => accountQueryBuilder,
    leftJoinAndSelect: () => accountQueryBuilder,
    getOne: async () => account,
  };
  const ledgerQueryBuilder: any = {
    leftJoin: () => ledgerQueryBuilder,
    where: () => ledgerQueryBuilder,
    andWhere: () => ledgerQueryBuilder,
    select: () => ledgerQueryBuilder,
    addSelect: () => ledgerQueryBuilder,
    getRawOne: async () => ({ debit: 100, credit: 0 }),
  };
  const journalRepository = {
    findOne: vi.fn(async ({ where }: any) =>
      where.id ? options.paymentJournal || null : options.existingJournal || null,
    ),
    find: vi.fn(async () => options.refundJournals ?? []),
  };
  const journalEntry = options.postJournal || {
    id: 'journal-1',
    status: JournalStatus.POSTED,
    source_type: JournalSourceType.MANUAL,
    posting_date: new Date('2026-04-01'),
    narration: 'Test cash transaction',
    lines: [
      { account_id: 'cash-ledger', debit: 50, credit: 0 },
      { account_id: 'revenue-ledger', debit: 0, credit: 50 },
    ],
  };
  const savedRefundTransactions: any[] = [];
  const manager: any = {
    getRepository: (entity: any) => entity === CashBankAccount
      ? { createQueryBuilder: () => accountQueryBuilder }
      : entity === ChartOfAccounts
        ? { findOne: vi.fn(async ({ where }: any) => where.id === contra.id ? contra : account.ledger_account) }
        : entity === JournalEntry
          ? journalRepository
          : entity === AccountTransaction
            ? {
                find: vi.fn(async () => options.previousRefunds ?? []),
                findOne: vi.fn(async () => null),
              }
            : entity === SalaryPayment
              ? { findOne: vi.fn(async () => options.salaryPayment || null) }
              : entity === PayrollItem
                ? { findOne: vi.fn(async () => options.payrollItem || null) }
                : entity === PayrollRun
                  ? { findOne: vi.fn(async () => options.payrollRun || null) }
          : entity === JournalEntryLine
            ? { createQueryBuilder: () => ledgerQueryBuilder }
            : {},
    find: vi.fn(async (entity: any) => {
      if (entity === PayrollItem) {
        return options.payrollItem ? [options.payrollItem] : [];
      }
      if (entity === SalaryPayment) {
        return options.salaryPayment ? [options.salaryPayment] : [];
      }
      if (entity === AccountTransaction) {
        return [...(options.previousRefunds ?? []), ...savedRefundTransactions];
      }
      if (entity === JournalEntry) {
        return [...(options.refundJournals ?? []), journalEntry];
      }
      return [];
    }),
    create: vi.fn((_entity, data) => data),
    save: vi.fn(async (value) => {
      if (value?.salary_payment_id) savedRefundTransactions.push(value);
      return value;
    }),
  };
  const accountingService = { postJournalEntry: vi.fn(async () => journalEntry) };
  const dataSource = { transaction: vi.fn(async (callback: any) => callback(manager)) };
  const companyService = { getActiveFinancialYear: vi.fn(async () => ({ id: 'fy-1' })) };
  return {
    service: new CashBankService(
      {} as any,
      {} as any,
      accountingService as any,
      companyService as any,
      dataSource as any,
      options.auditService,
    ),
    account,
    manager,
    journalRepository,
    accountingService,
    dataSource,
  };
}

describe('CashBankService transaction safety', () => {
  const date = new Date('2026-04-01');

  it('updates only the refunded employee payment and recalculates the run status', async () => {
    const firstItem = {
      id: 'item-1',
      payroll_run_id: 'run-id',
      net_pay: 100,
      payment_status: 'PAID',
      reversed_at: null,
    };
    const secondItem = {
      id: 'item-2',
      payroll_run_id: 'run-id',
      net_pay: 100,
      payment_status: 'PAID',
      reversed_at: null,
    };
    const run = { id: 'run-id', status: PayrollStatus.PAID };
    const payments = [
      { id: 'payment-1', payroll_item_id: firstItem.id, amount: 60 },
      { id: 'payment-1b', payroll_item_id: firstItem.id, amount: 40 },
      { id: 'payment-2', payroll_item_id: secondItem.id, amount: 100 },
    ];
    const manager: any = {
      find: vi.fn(async (entity: any) => {
        if (entity === PayrollItem) return [firstItem, secondItem];
        if (entity === SalaryPayment) return payments;
        if (entity === AccountTransaction) {
          return [
            {
              salary_payment_id: 'payment-1',
              transaction_type: AccountTransactionType.RECEIPT,
              amount: 60,
              reference_type: 'JOURNAL',
              reference_id: 'refund-journal',
            },
          ];
        }
        if (entity === JournalEntry) {
          return [
            {
              id: 'refund-journal',
              status: JournalStatus.POSTED,
              reversed_by_id: null,
            },
          ];
        }
        return [];
      }),
      save: vi.fn(async (value: any) => value),
    };
    const service = new CashBankService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await (service as any).refreshSalaryPaymentRunStatus(manager, run);

    expect(firstItem.payment_status).toBe('PENDING');
    expect(secondItem.payment_status).toBe('PAID');
    expect(run.status).toBe(PayrollStatus.PARTIALLY_PAID);
  });

  it.each([AccountTransactionType.RECEIPT, AccountTransactionType.PAYMENT])(
    'requires the payroll workflow for unlinked Salary Payable %s entries',
    async (type) => {
      const { service, accountingService } = createTransactionHarness({
        contra: {
          id: 'salary-payable-ledger',
          code: '2200',
          is_active: true,
          account_type: 'LIABILITY',
        },
      });

      await expect(
        service.postTransaction(
          'cash-account',
          type,
          'salary-payable-ledger',
          50,
          date,
          'Unlinked salary transaction',
          'salary-unlinked-key',
          'user-1',
        ),
      ).rejects.toThrow('Salary payable transactions must use payroll payment');
      expect(accountingService.postJournalEntry).not.toHaveBeenCalled();
    },
  );

  it('records an eligible salary refund against its payment and remaining amount', async () => {
    const payrollItem = {
      id: 'payroll-item-1',
      payroll_run_id: 'payroll-run-1',
      net_pay: 100,
      payment_status: 'PAID',
    };
    const payrollRun = {
      id: 'payroll-run-1',
      status: PayrollStatus.PARTIALLY_PAID,
    };
    const auditService = { log: vi.fn(async () => ({ id: 'audit-id' })) };
    const salaryPayment = {
      id: 'salary-payment-1',
      payroll_item_id: payrollItem.id,
      amount: 100,
      journal_entry_id: 'salary-payment-journal',
    };
    const { service, account, manager, accountingService } =
      createTransactionHarness({
        contra: {
          id: 'salary-payable-ledger',
          code: '2200',
          is_active: true,
          account_type: 'LIABILITY',
        },
        salaryPayment,
        payrollItem,
        payrollRun,
        auditService,
        paymentJournal: {
          id: 'salary-payment-journal',
          status: JournalStatus.POSTED,
          source_type: JournalSourceType.PAYROLL,
          source_id: salaryPayment.id,
          reversed_by_id: null,
        },
        previousRefunds: [
          {
            salary_payment_id: salaryPayment.id,
            transaction_type: AccountTransactionType.RECEIPT,
            amount: 20,
            reference_type: 'JOURNAL',
            reference_id: 'previous-refund-journal',
          },
        ],
        refundJournals: [
          {
            id: 'previous-refund-journal',
            status: JournalStatus.POSTED,
            reversed_by_id: null,
          },
        ],
      });

    const result = await service.postTransaction(
      'cash-account',
      AccountTransactionType.RECEIPT,
      'salary-payable-ledger',
      80,
      date,
      'Salary refund',
      'salary-refund-key',
      'user-1',
      salaryPayment.id,
    );

    expect(result.transaction.salary_payment_id).toBe(salaryPayment.id);
    expect(account.current_balance).toBe(180);
    expect(accountingService.postJournalEntry).toHaveBeenCalledTimes(1);
    expect(accountingService.postJournalEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        source_type: JournalSourceType.MANUAL,
        lines: [
          { account_id: 'cash-ledger', debit: 80, credit: 0 },
          {
            account_id: 'salary-payable-ledger',
            debit: 0,
            credit: 80,
          },
        ],
      }),
      manager,
    );
    expect(manager.create).toHaveBeenCalledWith(
      AccountTransaction,
      expect.objectContaining({ salary_payment_id: salaryPayment.id }),
    );
    expect(payrollItem.payment_status).toBe('PENDING');
    expect(payrollRun.status).toBe(PayrollStatus.POSTED);
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'SALARY_PAYMENT_REFUNDED',
        entity_type: 'SALARY_PAYMENT',
        entity_id: salaryPayment.id,
      }),
      manager,
    );
  });

  it('rejects a salary refund that exceeds the unrefunded payment amount', async () => {
    const salaryPayment = {
      id: 'salary-payment-1',
      amount: 100,
      journal_entry_id: 'salary-payment-journal',
    };
    const { service, accountingService, manager } = createTransactionHarness({
      contra: {
        id: 'salary-payable-ledger',
        code: '2200',
        is_active: true,
        account_type: 'LIABILITY',
      },
      salaryPayment,
      payrollItem: { id: 'payroll-item-1', payroll_run_id: 'payroll-run-1' },
      payrollRun: { id: 'payroll-run-1', status: PayrollStatus.PAID },
      paymentJournal: {
        id: 'salary-payment-journal',
        status: JournalStatus.POSTED,
        source_type: JournalSourceType.PAYROLL,
        source_id: salaryPayment.id,
        reversed_by_id: null,
      },
      previousRefunds: [
        {
          salary_payment_id: salaryPayment.id,
          transaction_type: AccountTransactionType.RECEIPT,
          amount: 20,
          reference_type: 'JOURNAL',
          reference_id: 'previous-refund-journal',
        },
      ],
      refundJournals: [
        {
          id: 'previous-refund-journal',
          status: JournalStatus.POSTED,
          reversed_by_id: null,
        },
      ],
    });

    await expect(
      service.postTransaction(
        'cash-account',
        AccountTransactionType.RECEIPT,
        'salary-payable-ledger',
        80.01,
        date,
        'Over-refund',
        'salary-refund-over-key',
        'user-1',
        salaryPayment.id,
      ),
    ).rejects.toThrow('cannot exceed the remaining unrefunded');
    expect(accountingService.postJournalEntry).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
  });

  it.each([
    [AccountTransactionType.RECEIPT, 150, 250],
    [AccountTransactionType.PAYMENT, 50, 50],
    [AccountTransactionType.CHARGE, 50, 50],
    [AccountTransactionType.INTEREST, 150, 250],
    [AccountTransactionType.DEPOSIT, 150, 250],
    [AccountTransactionType.WITHDRAWAL, 50, 50],
  ])('posts a successful %s with a two-decimal running balance', async (type, amount, expectedBalance) => {
    const { service, account, manager } = createTransactionHarness();

    const result: any = await service.postTransaction('cash-account', type, 'revenue-ledger', amount, date, 'Test cash transaction', 'cash-key', 'user-1');

    expect(result.journal_entry.id).toBe('journal-1');
    expect(account.current_balance).toBe(expectedBalance);
    expect(manager.save).toHaveBeenCalledTimes(2);
    const transaction = manager.create.mock.calls[0][1];
    expect(transaction.transaction_type).toBe(type);
    expect(transaction.running_balance).toBe(expectedBalance);
    expect(transaction.reference_id).toBe('journal-1');
  });

  it('does not duplicate a normal Cash/Bank transaction on an identical retry', async () => {
    const existingJournal = {
      id: 'journal-existing',
      status: JournalStatus.POSTED,
      source_type: JournalSourceType.MANUAL,
      posting_date: date,
      narration: 'Test cash transaction',
      lines: [
        { account_id: 'cash-ledger', debit: 50, credit: 0 },
        { account_id: 'revenue-ledger', debit: 0, credit: 50 },
      ],
    };
    const { service, account, manager, accountingService } = createTransactionHarness({ existingJournal });

    const result: any = await service.postTransaction('cash-account', AccountTransactionType.RECEIPT, 'revenue-ledger', 50, date, 'Test cash transaction', 'cash-key', 'user-1');

    expect(result.journal_entry.id).toBe('journal-existing');
    expect(accountingService.postJournalEntry).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('rejects a Cash/Bank idempotency key reused for a different payload', async () => {
    const existingJournal = {
      id: 'journal-existing',
      status: JournalStatus.POSTED,
      source_type: JournalSourceType.MANUAL,
      posting_date: date,
      narration: 'Original transaction',
      lines: [
        { account_id: 'cash-ledger', debit: 50, credit: 0 },
        { account_id: 'revenue-ledger', debit: 0, credit: 50 },
      ],
    };
    const { service } = createTransactionHarness({ existingJournal });

    await expect(service.postTransaction('cash-account', AccountTransactionType.RECEIPT, 'revenue-ledger', 75, date, 'Changed transaction', 'cash-key', 'user-1'))
      .rejects.toThrow('Idempotency key is already used for a different transaction payload');
  });

  it('does not return a reversed journal as a successful retry', async () => {
    const existingJournal = {
      id: 'journal-reversed',
      status: JournalStatus.REVERSED,
      source_type: JournalSourceType.MANUAL,
      posting_date: date,
      narration: 'Test cash transaction',
      lines: [
        { account_id: 'cash-ledger', debit: 50, credit: 0 },
        { account_id: 'revenue-ledger', debit: 0, credit: 50 },
      ],
    };
    const { service } = createTransactionHarness({ existingJournal });

    await expect(service.postTransaction('cash-account', AccountTransactionType.RECEIPT, 'revenue-ledger', 50, date, 'Test cash transaction', 'cash-key', 'user-1'))
      .rejects.toThrow('Idempotency key is already used for a different transaction payload');
  });

  it.each([AccountTransactionType.PAYMENT, AccountTransactionType.CHARGE, AccountTransactionType.WITHDRAWAL])('rejects insufficient funds for %s', async (type) => {
    const { service, accountingService } = createTransactionHarness();

    await expect(service.postTransaction('cash-account', type, 'revenue-ledger', 100.01, date, 'Too much', undefined, 'user-1'))
      .rejects.toThrow('Insufficient funds');
    expect(accountingService.postJournalEntry).not.toHaveBeenCalled();
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])('rejects invalid amount %s', async (amount) => {
    const { service } = createTransactionHarness();

    await expect(service.postTransaction('cash-account', AccountTransactionType.RECEIPT, 'revenue-ledger', amount, date, 'Invalid', undefined, 'user-1'))
      .rejects.toThrow('Transaction amount must be greater than zero');
  });

  it('rolls back without saving balances or history when journal posting fails', async () => {
    const journalError = new Error('journal posting failed');
    const { service, account, manager, accountingService } = createTransactionHarness();
    accountingService.postJournalEntry.mockRejectedValue(journalError);

    await expect(service.postTransaction('cash-account', AccountTransactionType.RECEIPT, 'revenue-ledger', 50, date, 'Failure', undefined, 'user-1'))
      .rejects.toBe(journalError);
    expect(account.current_balance).toBe(100);
    expect(manager.save).not.toHaveBeenCalled();
  });
});

function createTransferHarness(ledgers: Record<string, any>, existingJournal: any = null) {
  const fromAccount = { id: 'from-account', account_name: 'Cash', ledger_account_id: 'from-ledger', current_balance: 500, is_active: true } as CashBankAccount;
  const toAccount = { id: 'to-account', account_name: 'Bank', ledger_account_id: 'to-ledger', current_balance: 100, is_active: true } as CashBankAccount;
  let lockIndex = 0;
  const accountRepository = { save: vi.fn(async (value) => value) };
  const accountManagerRepository = {
    createQueryBuilder: vi.fn(() => {
      const queryBuilder: any = {
        where: () => queryBuilder,
        setLock: () => queryBuilder,
        getOne: async () => (lockIndex++ % 2 === 0 ? fromAccount : toAccount),
      };
      return queryBuilder;
    }),
  };
  const chartRepository = {
    findOne: vi.fn(async ({ where }: any) => ledgers[where.id]),
  };
  const journalRepository = { findOne: vi.fn(async () => existingJournal) };
  const ledgerLineRepository = {
    createQueryBuilder: vi.fn(() => {
      const queryBuilder: any = {
        leftJoin: () => queryBuilder,
        where: () => queryBuilder,
        andWhere: () => queryBuilder,
        select: () => queryBuilder,
        addSelect: () => queryBuilder,
        getRawOne: async () => ({ debit: 500, credit: 0 }),
      };
      return queryBuilder;
    }),
  };
  const transactionRepository = {};
  const manager: any = {
    getRepository: (entity: any) => entity === CashBankAccount
      ? accountManagerRepository
      : entity === ChartOfAccounts
        ? chartRepository
        : entity === JournalEntry
          ? journalRepository
          : entity === JournalEntryLine
            ? ledgerLineRepository
            : transactionRepository,
    save: vi.fn(async (value) => value),
    create: vi.fn((_entity, data) => data),
  };
  const dataSource = { transaction: vi.fn(async (callback: any) => callback(manager)) };
  const accountingService = { postJournalEntry: vi.fn(async (input) => ({ id: 'journal-1', ...input })) };
  const companyService = { getActiveFinancialYear: vi.fn(async () => ({ id: 'fy-1' })) };
  return {
    service: new CashBankService(accountRepository as any, transactionRepository as any, accountingService as any, companyService as any, dataSource as any),
    fromAccount,
    toAccount,
    accountingService,
    journalRepository,
    manager,
    dataSource,
  };
}

describe('CashBankService transfer ledger validation', () => {
  const activeAsset = { is_active: true, account_type: 'ASSET' };

  it.each([
    ['missing source ledger', { 'to-ledger': activeAsset }, 'Source linked ledger account must be an active asset account'],
    ['missing destination ledger', { 'from-ledger': activeAsset }, 'Destination linked ledger account must be an active asset account'],
    ['inactive source ledger', { 'from-ledger': { is_active: false, account_type: 'ASSET' }, 'to-ledger': activeAsset }, 'Source linked ledger account must be an active asset account'],
    ['inactive destination ledger', { 'from-ledger': activeAsset, 'to-ledger': { is_active: false, account_type: 'ASSET' } }, 'Destination linked ledger account must be an active asset account'],
    ['non-ASSET source ledger', { 'from-ledger': { is_active: true, account_type: 'EXPENSE' }, 'to-ledger': activeAsset }, 'Source linked ledger account must be an active asset account'],
    ['non-ASSET destination ledger', { 'from-ledger': activeAsset, 'to-ledger': { is_active: true, account_type: 'LIABILITY' } }, 'Destination linked ledger account must be an active asset account'],
  ])('rejects a %s', async (_label, ledgers, message) => {
    const { service, accountingService } = createTransferHarness(ledgers);

    await expect(service.transfer('from-account', 'to-account', 100, new Date('2026-04-01'), 'Test transfer', undefined, 'user-1'))
      .rejects.toThrow(message);
    expect(accountingService.postJournalEntry).not.toHaveBeenCalled();
  });
});

describe('CashBankService transfer idempotency', () => {
  const date = new Date('2026-04-01');
  const ledgers = {
    'from-ledger': { id: 'from-ledger', is_active: true, account_type: 'ASSET' },
    'to-ledger': { id: 'to-ledger', is_active: true, account_type: 'ASSET' },
  };

  it('does not create another journal or transaction history for an identical retry', async () => {
    const existingJournal = {
      id: 'journal-existing',
      status: JournalStatus.POSTED,
      source_type: JournalSourceType.TRANSFER,
      posting_date: date,
      narration: 'Internal transfer: Cash -> Bank. Test transfer',
      lines: [
        { account_id: 'to-ledger', debit: 100, credit: 0 },
        { account_id: 'from-ledger', debit: 0, credit: 100 },
      ],
    };
    const { service, accountingService, manager } = createTransferHarness(ledgers, existingJournal);

    const result: any = await service.transfer('from-account', 'to-account', 100, date, 'Test transfer', 'transfer-key', 'user-1');

    expect(result.journal_entry.id).toBe('journal-existing');
    expect(accountingService.postJournalEntry).not.toHaveBeenCalled();
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('rejects reuse of an idempotency key for a different transfer payload', async () => {
    const existingJournal = {
      id: 'journal-existing',
      status: JournalStatus.POSTED,
      source_type: JournalSourceType.TRANSFER,
      posting_date: date,
      narration: 'Internal transfer: Cash -> Bank. Original transfer',
      lines: [
        { account_id: 'to-ledger', debit: 100, credit: 0 },
        { account_id: 'from-ledger', debit: 0, credit: 100 },
      ],
    };
    const { service, accountingService } = createTransferHarness(ledgers, existingJournal);

    await expect(service.transfer('from-account', 'to-account', 125, date, 'Changed transfer', 'transfer-key', 'user-1'))
      .rejects.toThrow('Idempotency key is already used for a different transaction payload');
    expect(accountingService.postJournalEntry).not.toHaveBeenCalled();
  });

  it('does not create a duplicate transfer when concurrent requests resolve to the same journal', async () => {
    const harness = createTransferHarness(ledgers);
    let existingJournal: any = null;
    harness.journalRepository.findOne.mockImplementation(async () => existingJournal);
    harness.accountingService.postJournalEntry.mockImplementation(async (input: any) => {
      existingJournal = {
        id: 'journal-concurrent',
        status: JournalStatus.POSTED,
        ...input,
      };
      return existingJournal;
    });

    const first: any = await harness.service.transfer('from-account', 'to-account', 100, date, 'Test transfer', 'transfer-key', 'user-1');
    const second: any = await harness.service.transfer('from-account', 'to-account', 100, date, 'Test transfer', 'transfer-key', 'user-1');

    expect(first.journal_entry.id).toBe('journal-concurrent');
    expect(second.journal_entry.id).toBe('journal-concurrent');
    expect(harness.accountingService.postJournalEntry).toHaveBeenCalledTimes(1);
  });

  it('rolls back both account balances when transfer journal posting fails', async () => {
    const harness = createTransferHarness(ledgers);
    const journalError = new Error('journal posting failed');
    harness.accountingService.postJournalEntry.mockRejectedValue(journalError);
    harness.dataSource.transaction.mockImplementation(async (callback: any) => {
      try {
        return await callback(harness.manager);
      } catch (error) {
        harness.fromAccount.current_balance = 500;
        harness.toAccount.current_balance = 100;
        throw error;
      }
    });

    await expect(harness.service.transfer('from-account', 'to-account', 100, date, 'Failure', undefined, 'user-1'))
      .rejects.toBe(journalError);
    expect(harness.fromAccount.current_balance).toBe(500);
    expect(harness.toAccount.current_balance).toBe(100);
  });

  it('rejects creating a second Cash/Bank account linked to the same ledger account', async () => {
    const accountRepo = {
      findOne: vi.fn(async () => ({ id: 'existing-bank', ledger_account_id: 'ledger-1' })),
    };
    const service = new CashBankService(
      accountRepo as any,
      {} as any,
      {} as any,
      { getAccountById: vi.fn() } as any,
      {} as any,
    );

    await expect(
      service.create({
        account_name: 'Duplicate Bank',
        account_type: 'CURRENT_ACCOUNT' as any,
        ledger_account_id: 'ledger-1',
      }),
    ).rejects.toThrow('This ledger account is already linked to another Cash/Bank account');
  });

  it('allows idempotent retry when existing journal posting_date is date-only string matching timestamp date', async () => {
    const existingJournal = {
      id: 'journal-existing',
      status: JournalStatus.POSTED,
      source_type: JournalSourceType.TRANSFER,
      posting_date: '2026-04-01',
      narration: 'Internal transfer: Cash -> Bank. Retry test',
      lines: [
        { account_id: 'to-ledger', debit: 100, credit: 0 },
        { account_id: 'from-ledger', debit: 0, credit: 100 },
      ],
    };
    const { service } = createTransferHarness(ledgers, existingJournal as any);
    const result: any = await service.transfer(
      'from-account',
      'to-account',
      100,
      new Date('2026-04-01T10:30:00.000Z'),
      'Retry test',
      'transfer-key',
      'user-1',
    );
    expect(result.journal_entry.id).toBe('journal-existing');
  });

  it('rounds getBook totals to 2 decimal places', async () => {
    const service = new CashBankService(
      { findOne: vi.fn(async () => ({ id: 'acc-1', account_type: 'CURRENT_ACCOUNT', ledger_account_id: 'ledger-1' })) } as any,
      {} as any,
      {
        getLedger: vi.fn(async () => ({
          brought_forward_balance: 10.1 + 0.2,
          closing_balance: 30.1 + 0.2,
          transactions: [
            { id: '1', debit: 10.1, credit: 0 },
            { id: '2', debit: 10.2, credit: 0.3 },
          ],
        })),
      } as any,
      {} as any,
      {} as any,
    );

    const book = await service.getBook('acc-1');
    expect(book.opening_balance).toBe(10.3);
    expect(book.total_debit).toBe(20.3);
    expect(book.total_credit).toBe(0.3);
    expect(book.closing_balance).toBe(30.3);
  });
});

describe('CashBankService account management and reversal history', () => {
  it('edits only account metadata and preserves type and ledger linkage', async () => {
    const account = {
      id: 'account-1',
      account_name: 'Old Bank',
      account_type: CashBankAccountType.CURRENT_ACCOUNT,
      ledger_account_id: 'ledger-1',
      bank_name: 'Old Bank Ltd',
      account_number: '1111',
      ifsc_code: 'OLD0001',
      is_active: true,
    } as CashBankAccount;
    const accountRepository = {
      findOne: vi.fn(async () => account),
      save: vi.fn(async (value) => value),
    };
    const service = new CashBankService(accountRepository as any, {} as any, {} as any, {} as any, {} as any);

    const result = await service.updateAccount(account.id, {
      account_name: '  New Bank  ',
      bank_name: ' New Bank Ltd ',
      account_number: '2222',
      ifsc_code: 'NEW0001',
    });

    expect(result).toMatchObject({
      account_name: 'New Bank',
      account_type: CashBankAccountType.CURRENT_ACCOUNT,
      ledger_account_id: 'ledger-1',
      bank_name: 'New Bank Ltd',
      account_number: '2222',
      ifsc_code: 'NEW0001',
    });
    expect(accountRepository.save).toHaveBeenCalledWith(account);
  });

  it('deactivates an account without removing its historical identity', async () => {
    const account = {
      id: 'account-1',
      account_name: 'Petty Cash',
      account_type: CashBankAccountType.PETTY_CASH,
      ledger_account_id: 'ledger-1',
      is_active: true,
    } as CashBankAccount;
    const accountRepository = {
      findOne: vi.fn(async () => account),
      save: vi.fn(async (value) => value),
    };
    const service = new CashBankService(accountRepository as any, {} as any, {} as any, {} as any, {} as any);

    const result = await service.deactivateAccount(account.id);

    expect(result).toMatchObject({ id: account.id, account_name: 'Petty Cash', is_active: false });
    expect(accountRepository.save).toHaveBeenCalledWith(account);
  });

  it('adds one posted reversal journal row without duplicating the original history row', async () => {
    const account = { id: 'cash-account', ledger_account_id: 'cash-ledger' };
    const original = {
      id: 'posted-transaction',
      account_id: account.id,
      transaction_type: AccountTransactionType.PAYMENT,
      amount: 100,
      running_balance: 900,
      reference_id: 'journal-original',
      reference_type: 'JOURNAL',
      transaction_date: new Date('2026-04-01'),
      journal_entry: {
        entry_number: 'JRN/2026/00001',
        source_type: JournalSourceType.MANUAL,
        source_id: 'source-1',
        status: JournalStatus.REVERSED,
      },
    };
    const queryBuilder: any = {
      innerJoinAndMapOne: () => queryBuilder,
      where: () => queryBuilder,
      andWhere: () => queryBuilder,
      orderBy: () => queryBuilder,
      addOrderBy: () => queryBuilder,
      getMany: async () => [original],
    };
    const reversal = {
      id: 'journal-reversal',
      reversal_of_id: 'journal-original',
      entry_number: 'REV/2026/00002',
      posting_date: new Date('2026-04-02'),
      narration: 'Reversal of JRN/2026/00001: correction',
      source_type: JournalSourceType.MANUAL,
      source_id: 'source-1',
      status: JournalStatus.POSTED,
      lines: [{ account_id: 'cash-ledger', debit: 100, credit: 0 }],
    };
    const service = new CashBankService(
      { findOne: async () => account } as any,
      { createQueryBuilder: () => queryBuilder } as any,
      {} as any,
      {} as any,
      { getRepository: () => ({ find: async () => [reversal] }) } as any,
    );

    const result = await service.getTransactions(account.id);

    expect(result.transactions).toHaveLength(2);
    expect(result.transactions.filter((transaction: any) => transaction.id === original.id)).toHaveLength(1);
    expect(result.transactions[0]).toMatchObject({
      id: 'reversal-journal-reversal',
      journal_id: 'journal-reversal',
      entry_number: 'REV/2026/00002',
      status: JournalStatus.POSTED,
      is_reversal: true,
      amount: 100,
    });
  });

  it('recomputes chronological running balances across later transactions and a reversal', async () => {
    const account = { id: 'cash-account', ledger_account_id: 'cash-ledger' };
    const original = {
      id: 'day-1-payment',
      account_id: account.id,
      transaction_type: AccountTransactionType.PAYMENT,
      amount: 100,
      running_balance: 900,
      reference_id: 'journal-day-1',
      reference_type: 'JOURNAL',
      transaction_date: new Date('2026-04-01'),
      created_at: new Date('2026-04-01T09:00:00Z'),
      journal_entry: { entry_number: 'JRN/2026/00001', status: JournalStatus.REVERSED },
    };
    const dayTwo = {
      id: 'day-2-receipt',
      account_id: account.id,
      transaction_type: AccountTransactionType.RECEIPT,
      amount: 50,
      running_balance: 950,
      reference_id: 'journal-day-2',
      reference_type: 'JOURNAL',
      transaction_date: new Date('2026-04-02'),
      created_at: new Date('2026-04-02T09:00:00Z'),
      journal_entry: { entry_number: 'JRN/2026/00002', status: JournalStatus.POSTED },
    };
    const queryBuilder: any = {
      innerJoinAndMapOne: () => queryBuilder,
      where: () => queryBuilder,
      andWhere: () => queryBuilder,
      orderBy: () => queryBuilder,
      addOrderBy: () => queryBuilder,
      getMany: async () => [dayTwo, original],
    };
    const reversal = {
      id: 'journal-day-3-reversal',
      reversal_of_id: 'journal-day-1',
      entry_number: 'REV/2026/00003',
      posting_date: new Date('2026-04-03'),
      narration: 'Reversal of JRN/2026/00001: correction',
      status: JournalStatus.POSTED,
      lines: [{ account_id: 'cash-ledger', debit: 100, credit: 0 }],
    };
    const accountingService = {
      getLedger: vi.fn(async () => ({
        brought_forward_balance: 0,
        closing_balance: 1050,
        transactions: [
          { journal_entry_id: 'journal-opening', source_type: JournalSourceType.OPENING, debit: 1000, credit: 0, running_balance: 1000 },
          { journal_entry_id: 'journal-day-1', source_type: JournalSourceType.MANUAL, debit: 0, credit: 100, running_balance: 900 },
          { journal_entry_id: 'journal-day-2', source_type: JournalSourceType.MANUAL, debit: 50, credit: 0, running_balance: 950 },
          { journal_entry_id: 'journal-day-3-reversal', source_type: JournalSourceType.MANUAL, debit: 100, credit: 0, running_balance: 1050 },
        ],
      })),
    };
    const service = new CashBankService(
      { findOne: async () => account } as any,
      { createQueryBuilder: () => queryBuilder } as any,
      accountingService as any,
      {} as any,
      { getRepository: () => ({ find: async () => [reversal] }) } as any,
    );

    const result = await service.getTransactions(account.id);

    expect(result.transactions.map((transaction: any) => transaction.id)).toEqual([
      'reversal-journal-day-3-reversal',
      'day-2-receipt',
      'day-1-payment',
    ]);
    expect(result.transactions.map((transaction: any) => transaction.running_balance)).toEqual([1050, 950, 900]);
    expect(result.transactions.filter((transaction: any) => transaction.is_reversal)).toHaveLength(1);
    expect(result.opening_balance).toBe(1000);
  });

  it('uses the GL running balance when the returned history starts after earlier activity', async () => {
    const account = { id: 'cash-account', ledger_account_id: 'cash-ledger' };
    const laterTransaction = {
      id: 'day-2-receipt',
      account_id: account.id,
      transaction_type: AccountTransactionType.RECEIPT,
      amount: 50,
      running_balance: 50,
      reference_id: 'journal-day-2',
      reference_type: 'JOURNAL',
      transaction_date: new Date('2026-04-02'),
      journal_entry: { entry_number: 'JRN/2026/00002', status: JournalStatus.POSTED },
    };
    const queryBuilder: any = {
      innerJoinAndMapOne: () => queryBuilder,
      where: () => queryBuilder,
      andWhere: () => queryBuilder,
      orderBy: () => queryBuilder,
      addOrderBy: () => queryBuilder,
      getMany: async () => [laterTransaction],
    };
    const service = new CashBankService(
      { findOne: async () => account } as any,
      { createQueryBuilder: () => queryBuilder } as any,
      { getLedger: async () => ({ transactions: [
        { journal_entry_id: 'journal-opening', source_type: JournalSourceType.OPENING, debit: 1000, credit: 0, running_balance: 1000 },
        { journal_entry_id: 'journal-day-1', source_type: JournalSourceType.MANUAL, debit: 0, credit: 100, running_balance: 900 },
        { journal_entry_id: 'journal-day-2', source_type: JournalSourceType.MANUAL, debit: 50, credit: 0, running_balance: 950 },
      ] }) } as any,
      {} as any,
      {} as any,
    );

    const result = await service.getTransactions(account.id, '2026-04-02', '2026-04-02');

    expect(result.transactions).toHaveLength(1);
    expect(result.transactions[0].running_balance).toBe(950);
    expect(result.opening_balance).toBe(1000);
    expect(result.closing_balance).toBe(950);
  });

  it('returns the controlled opening balance when there are no account transactions', async () => {
    const account = { id: 'cash-account', ledger_account_id: 'cash-ledger' };
    const queryBuilder: any = {
      innerJoinAndMapOne: () => queryBuilder,
      where: () => queryBuilder,
      andWhere: () => queryBuilder,
      orderBy: () => queryBuilder,
      addOrderBy: () => queryBuilder,
      getMany: async () => [],
    };
    const service = new CashBankService(
      { findOne: async () => account } as any,
      { createQueryBuilder: () => queryBuilder } as any,
      { getLedger: async () => ({ transactions: [
        { journal_entry_id: 'journal-opening', source_type: JournalSourceType.OPENING, debit: 1000, credit: 0, running_balance: 1000 },
      ] }) } as any,
      {} as any,
      {} as any,
    );

    const result = await service.getTransactions(account.id);

    expect(result.transactions).toEqual([]);
    expect(result.opening_balance).toBe(1000);
  });

  it('does not apply an orphan reversed journal to the final balance', async () => {
    const account = { id: 'cash-account', ledger_account_id: 'cash-ledger' };
    const reversedTransaction = {
      id: 'orphan-reversed',
      account_id: account.id,
      transaction_type: AccountTransactionType.PAYMENT,
      amount: 100,
      running_balance: 900,
      reference_id: 'journal-orphan',
      reference_type: 'JOURNAL',
      transaction_date: new Date('2026-04-01'),
      journal_entry: { status: JournalStatus.REVERSED },
    };
    const queryBuilder: any = {
      innerJoinAndMapOne: () => queryBuilder,
      where: () => queryBuilder,
      andWhere: () => queryBuilder,
      orderBy: () => queryBuilder,
      addOrderBy: () => queryBuilder,
      getMany: async () => [reversedTransaction],
    };
    const service = new CashBankService(
      { findOne: async () => account } as any,
      { createQueryBuilder: () => queryBuilder } as any,
      { getLedger: async () => ({ transactions: [
        { journal_entry_id: 'journal-opening', source_type: JournalSourceType.OPENING, debit: 1000, credit: 0, running_balance: 1000 },
        { journal_entry_id: 'journal-orphan', source_type: JournalSourceType.MANUAL, debit: 0, credit: 100, running_balance: 900 },
      ] }) } as any,
      {} as any,
      {} as any,
    );

    const result = await service.getTransactions(account.id);

    expect(result.transactions).toHaveLength(1);
    expect(result.transactions[0].status).toBe(JournalStatus.REVERSED);
    expect(result.transactions[0].running_balance).toBe(1000);
  });

  it('orders same-day transactions deterministically by creation time', async () => {
    const account = { id: 'cash-account', ledger_account_id: 'cash-ledger' };
    const earlier = {
      id: 'same-day-earlier',
      account_id: account.id,
      transaction_type: AccountTransactionType.RECEIPT,
      amount: 100,
      reference_id: 'journal-earlier',
      reference_type: 'JOURNAL',
      transaction_date: new Date('2026-04-01'),
      created_at: new Date('2026-04-01T09:00:00Z'),
      journal_entry: { status: JournalStatus.POSTED },
    };
    const later = {
      id: 'same-day-later',
      account_id: account.id,
      transaction_type: AccountTransactionType.PAYMENT,
      amount: 25,
      reference_id: 'journal-later',
      reference_type: 'JOURNAL',
      transaction_date: new Date('2026-04-01'),
      created_at: new Date('2026-04-01T10:00:00Z'),
      journal_entry: { status: JournalStatus.POSTED },
    };
    const queryBuilder: any = {
      innerJoinAndMapOne: () => queryBuilder,
      where: () => queryBuilder,
      andWhere: () => queryBuilder,
      orderBy: () => queryBuilder,
      addOrderBy: () => queryBuilder,
      getMany: async () => [later, earlier],
    };
    const service = new CashBankService(
      { findOne: async () => account } as any,
      { createQueryBuilder: () => queryBuilder } as any,
      { getLedger: async () => ({ transactions: [
        { journal_entry_id: 'journal-earlier', source_type: JournalSourceType.MANUAL, debit: 100, credit: 0, running_balance: 100 },
        { journal_entry_id: 'journal-later', source_type: JournalSourceType.MANUAL, debit: 0, credit: 25, running_balance: 75 },
      ] }) } as any,
      {} as any,
      {} as any,
    );

    const result = await service.getTransactions(account.id);

    expect(result.transactions.map((transaction: any) => transaction.id)).toEqual([
      'same-day-later',
      'same-day-earlier',
    ]);
    expect(result.transactions.map((transaction: any) => transaction.running_balance)).toEqual([75, 100]);
  });

  it('uses GL-only activity for period opening and closing balances', async () => {
    const account = { id: 'cash-account', ledger_account_id: 'cash-ledger' };
    const accountTransaction = {
      id: 'account-day-4',
      account_id: account.id,
      transaction_type: AccountTransactionType.RECEIPT,
      amount: 10,
      reference_id: 'journal-day-4',
      reference_type: 'JOURNAL',
      transaction_date: new Date('2026-04-04'),
      created_at: new Date('2026-04-04T09:00:00Z'),
      journal_entry: { status: JournalStatus.POSTED },
    };
    const queryBuilder: any = {
      innerJoinAndMapOne: () => queryBuilder,
      where: () => queryBuilder,
      andWhere: () => queryBuilder,
      orderBy: () => queryBuilder,
      addOrderBy: () => queryBuilder,
      getMany: async () => [accountTransaction],
    };
    const service = new CashBankService(
      { findOne: async () => account } as any,
      { createQueryBuilder: () => queryBuilder } as any,
      { getLedger: async () => ({ transactions: [
        { journal_entry_id: 'journal-opening', source_type: JournalSourceType.OPENING, posting_date: new Date('2026-04-01'), debit: 1000, credit: 0, running_balance: 1000 },
        { journal_entry_id: 'journal-before-period', source_type: JournalSourceType.MANUAL, posting_date: new Date('2026-04-02'), debit: 50, credit: 0, running_balance: 1050 },
        { journal_entry_id: 'journal-gl-only-in-period', source_type: JournalSourceType.MANUAL, posting_date: new Date('2026-04-03'), debit: 0, credit: 20, running_balance: 1030 },
        { journal_entry_id: 'journal-day-4', source_type: JournalSourceType.MANUAL, posting_date: new Date('2026-04-04'), debit: 10, credit: 0, running_balance: 1040 },
        { journal_entry_id: 'journal-after-period', source_type: JournalSourceType.MANUAL, posting_date: new Date('2026-04-05'), debit: 0, credit: 100, running_balance: 940 },
      ] }) } as any,
      {} as any,
      {} as any,
    );

    const result = await service.getTransactions(account.id, '2026-04-03', '2026-04-04');

    expect(result.opening_balance).toBe(1050);
    expect(result.closing_balance).toBe(1040);
    expect(result.transactions).toHaveLength(1);
    expect(result.transactions[0].running_balance).toBe(1040);
  });

  it('keeps the GL opening balance when the selected period is empty', async () => {
    const account = { id: 'cash-account', ledger_account_id: 'cash-ledger' };
    const queryBuilder: any = {
      innerJoinAndMapOne: () => queryBuilder,
      where: () => queryBuilder,
      andWhere: () => queryBuilder,
      orderBy: () => queryBuilder,
      addOrderBy: () => queryBuilder,
      getMany: async () => [],
    };
    const service = new CashBankService(
      { findOne: async () => account } as any,
      { createQueryBuilder: () => queryBuilder } as any,
      { getLedger: async () => ({ transactions: [
        { journal_entry_id: 'journal-opening', source_type: JournalSourceType.OPENING, posting_date: new Date('2026-04-01'), debit: 1000, credit: 0, running_balance: 1000 },
        { journal_entry_id: 'journal-before-period', source_type: JournalSourceType.MANUAL, posting_date: new Date('2026-04-02'), debit: 50, credit: 0, running_balance: 1050 },
        { journal_entry_id: 'journal-after-period', source_type: JournalSourceType.MANUAL, posting_date: new Date('2026-04-05'), debit: 0, credit: 100, running_balance: 950 },
      ] }) } as any,
      {} as any,
      {} as any,
    );

    const result = await service.getTransactions(account.id, '2026-04-03', '2026-04-04');

    expect(result.transactions).toEqual([]);
    expect(result.opening_balance).toBe(1050);
    expect(result.closing_balance).toBe(1050);
  });

  it('blocks Cash/Bank deactivation with non-zero balance or pending reconciliation and supports reactivation', async () => {
    let account: any = {
      id: 'cb-1',
      account_name: 'HDFC Reserve',
      ledger_account_id: 'ledger-1',
      is_active: true,
    };
    let postedBalance = { debit: 500, credit: 0 };
    let importedCount = 0;
    let unmatchedCount = 0;
    let ledgerActive = false;

    const jlQb: any = {
      leftJoin: () => jlQb,
      where: () => jlQb,
      andWhere: () => jlQb,
      select: () => jlQb,
      addSelect: () => jlQb,
      getRawOne: async () => postedBalance,
    };
    const bslQb: any = {
      innerJoin: () => bslQb,
      where: () => bslQb,
      andWhere: () => bslQb,
      getCount: async () => unmatchedCount,
    };
    const cbRepo = {
      findOne: vi.fn(async () => account),
      save: vi.fn(async (entity: any) => entity),
    };
    const manager: any = {
      getRepository: (entity: any) => {
        if (entity?.name === 'JournalEntryLine') return { createQueryBuilder: () => jlQb };
        if (entity?.name === 'BankStatement') return { count: vi.fn(async () => importedCount) };
        if (entity?.name === 'BankStatementLine') return { createQueryBuilder: () => bslQb };
        return cbRepo;
      },
    };
    const accountingService = {
      getAccountById: vi.fn(async () => ({ id: 'ledger-1', account_type: 'ASSET', is_active: ledgerActive })),
    };
    const service = new CashBankService(
      cbRepo as any,
      {} as any,
      accountingService as any,
      {} as any,
      { transaction: vi.fn(async (cb: any) => cb(manager)) } as any,
    );

    await expect(service.deactivateAccount('cb-1')).rejects.toThrow('non-zero posted balance');
    postedBalance = { debit: 500, credit: 500 };
    importedCount = 1;
    await expect(service.deactivateAccount('cb-1')).rejects.toThrow('pending bank reconciliation statements');
    importedCount = 0;
    unmatchedCount = 1;
    await expect(service.deactivateAccount('cb-1')).rejects.toThrow('unmatched bank statement lines');

    unmatchedCount = 0;
    const deactivated = await service.deactivateAccount('cb-1');
    expect(deactivated.is_active).toBe(false);

    await expect(service.reactivateAccount('cb-1')).rejects.toThrow('Linked asset ledger account must be active');
    ledgerActive = true;
    const reactivated = await service.reactivateAccount('cb-1');
    expect(reactivated.is_active).toBe(true);
  });
});
