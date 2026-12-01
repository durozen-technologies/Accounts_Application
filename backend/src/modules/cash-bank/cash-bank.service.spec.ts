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

describe('CashBankService journal reversal reporting', () => {
  it('excludes the reversed original and includes the posted reversal in cash balance', async () => {
    const statuses: JournalStatus[] = [];
    const lines = [
      { debit: 100, credit: 0, journal_entry: { status: JournalStatus.REVERSED } },
      { debit: 0, credit: 100, journal_entry: { status: JournalStatus.POSTED } },
    ];
    const queryBuilder: any = {
      leftJoin: () => queryBuilder,
      where: () => queryBuilder,
      andWhere: (_query: string, params: any) => {
        if (params?.status) statuses.push(params.status);
        return queryBuilder;
      },
      select: () => queryBuilder,
      addSelect: () => queryBuilder,
      getRawOne: async () => {
        const posted = lines.filter((line) => line.journal_entry.status === JournalStatus.POSTED);
        return {
          debit: posted.reduce((sum, line) => sum + line.debit, 0),
          credit: posted.reduce((sum, line) => sum + line.credit, 0),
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

    expect(statuses).toEqual([JournalStatus.POSTED]);
    expect(balance).toBe(-100);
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

    expect(statuses).toEqual([JournalStatus.POSTED]);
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
  it('returns only transactions linked to POSTED journals', async () => {
    const account = { id: 'cash-account', ledger_account_id: 'cash-ledger' };
    const statuses: any[] = [];
    const rows = [
      { id: 'posted-transaction', journal_status: JournalStatus.POSTED },
      { id: 'reversed-transaction', journal_status: JournalStatus.REVERSED },
    ];
    let postedOnly = false;
    const queryBuilder: any = {
      innerJoinAndMapOne: () => queryBuilder,
      innerJoin: () => queryBuilder,
      where: () => queryBuilder,
      andWhere: (_query: string, params: any) => {
        if (params?.status) {
          statuses.push(params.status);
          postedOnly = params.status === JournalStatus.POSTED;
        }
        return queryBuilder;
      },
      orderBy: () => queryBuilder,
      addOrderBy: () => queryBuilder,
      getMany: async () => postedOnly
        ? rows.filter((row) => row.journal_status === JournalStatus.POSTED)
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

    expect(statuses).toEqual([JournalStatus.POSTED]);
    expect(result.transactions.map((transaction: any) => transaction.id)).toEqual(['posted-transaction']);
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

function createTransactionHarness(options: { account?: any; existingJournal?: any; postJournal?: any } = {}) {
  const account = options.account || {
    id: 'cash-account',
    account_name: 'Cash',
    ledger_account_id: 'cash-ledger',
    current_balance: 100,
    is_active: true,
    ledger_account: { id: 'cash-ledger', is_active: true, account_type: 'ASSET' },
  };
  const contra = { id: 'revenue-ledger', is_active: true, account_type: 'INCOME' };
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
  const journalRepository = { findOne: vi.fn(async () => options.existingJournal || null) };
  const manager: any = {
    getRepository: (entity: any) => entity === CashBankAccount
      ? { createQueryBuilder: () => accountQueryBuilder }
      : entity === ChartOfAccounts
        ? { findOne: vi.fn(async ({ where }: any) => where.id === contra.id ? contra : account.ledger_account) }
        : entity === JournalEntry
          ? journalRepository
          : entity === JournalEntryLine
            ? { createQueryBuilder: () => ledgerQueryBuilder }
            : {},
    create: vi.fn((_entity, data) => data),
    save: vi.fn(async (value) => value),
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
  const accountingService = { postJournalEntry: vi.fn(async () => journalEntry) };
  const dataSource = { transaction: vi.fn(async (callback: any) => callback(manager)) };
  const companyService = { getActiveFinancialYear: vi.fn(async () => ({ id: 'fy-1' })) };
  return {
    service: new CashBankService({} as any, {} as any, accountingService as any, companyService as any, dataSource as any),
    account,
    manager,
    journalRepository,
    accountingService,
    dataSource,
  };
}

describe('CashBankService transaction safety', () => {
  const date = new Date('2026-04-01');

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
});
