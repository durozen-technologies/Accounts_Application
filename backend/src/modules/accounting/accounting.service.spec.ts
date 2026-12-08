import { describe, expect, it, vi } from 'vitest';
import { AccountingService } from './accounting.service';
import { JournalEntry } from './entities/journal-entry.entity';
import { JournalEntryLine } from './entities/journal-entry-line.entity';
import { ChartOfAccounts } from './entities/chart-of-accounts.entity';
import { FinancialYear } from '../company/entities/financial-year.entity';
import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';
import { JournalStatus } from '../../shared/enums/journal-status.enum';
import { FinancialYearStatus } from '../../shared/enums/financial-year-status.enum';

type TestLine = {
  id: string;
  account_id: string;
  debit: number;
  credit: number;
  journal_entry: {
    id: string;
    status: JournalStatus;
    posting_date: Date;
    entry_number: string;
    narration: string;
    source_type: string;
  };
};

function queryBuilder(lines: TestLine[], accountId: string) {
  let allowedStatuses: JournalStatus[] | null = null;
  let afterDate: string | undefined;
  let beforeDate: string | undefined;
  let asOfDate: string | undefined;
  let selectedSums = false;

  const builder: any = {
    leftJoin: () => builder,
    leftJoinAndSelect: () => builder,
    where: (_query: string, params: any) => {
      if (params?.accountId) expect(params.accountId).toBe(accountId);
      return builder;
    },
    andWhere: (query: string, params: any) => {
      if (params?.status) {
        allowedStatuses = [params.status];
      }
      if (Array.isArray(params?.statuses)) {
        expect(params.statuses).toEqual([JournalStatus.POSTED, JournalStatus.REVERSED]);
        allowedStatuses = params.statuses;
      }
      if (query.includes('posting_date >= :startDate')) afterDate = params.startDate;
      if (query.includes('posting_date < :startDate')) beforeDate = params.startDate;
      if (query.includes('posting_date <= :asOfDate')) asOfDate = params.asOfDate;
      return builder;
    },
    orderBy: () => builder,
    addOrderBy: () => builder,
    select: (_expr: string, alias?: string) => {
      if (alias === 'total_debit') selectedSums = true;
      return builder;
    },
    addSelect: () => builder,
    getMany: vi.fn(async () => filterLines()),
    getRawOne: vi.fn(async () => {
      const matching = filterLines();
      return selectedSums
        ? {
            total_debit: matching.reduce((sum, line) => sum + line.debit, 0),
            total_credit: matching.reduce((sum, line) => sum + line.credit, 0),
          }
        : {
            debit: matching.reduce((sum, line) => sum + line.debit, 0),
            credit: matching.reduce((sum, line) => sum + line.credit, 0),
          };
    }),
  };

  function filterLines() {
    return lines.filter((line) =>
      line.account_id === accountId &&
      (!allowedStatuses || allowedStatuses.includes(line.journal_entry.status)) &&
      (!afterDate || line.journal_entry.posting_date >= new Date(afterDate)) &&
      (!beforeDate || line.journal_entry.posting_date < new Date(beforeDate)) &&
      (!asOfDate || line.journal_entry.posting_date <= new Date(asOfDate)),
    );
  }

  return builder;
}

function createService(account: any, builders: any[], accounts: any[] = [account]) {
  const coaRepository = {
    findOne: vi.fn(async (options: any) =>
      accounts.find((candidate) => candidate.id === options?.where?.id) || account),
    find: vi.fn(async () => accounts),
  };
  const lineRepository = {
    createQueryBuilder: vi.fn(() => builders.shift()),
  };
  return new AccountingService(coaRepository as any, {} as any, lineRepository as any, {} as any);
}

const account = { id: 'cash-ledger', code: '1000', name: 'Cash', account_type: 'ASSET' };
const reversedOriginal: TestLine = {
  id: 'original-line',
  account_id: account.id,
  debit: 100,
  credit: 0,
  journal_entry: {
    id: 'original-journal',
    status: JournalStatus.REVERSED,
    posting_date: new Date('2026-03-31'),
    entry_number: 'JRN-1',
    narration: 'Original receipt',
    source_type: 'MANUAL',
  },
};
const postedReversal: TestLine = {
  id: 'reversal-line',
  account_id: account.id,
  debit: 0,
  credit: 100,
  journal_entry: {
    id: 'reversal-journal',
    status: JournalStatus.POSTED,
    posting_date: new Date('2026-04-02'),
    entry_number: 'REV-1',
    narration: 'Reversal of JRN-1',
    source_type: 'MANUAL',
  },
};

const postedOriginal: TestLine = {
  id: 'original-line',
  account_id: account.id,
  debit: 100,
  credit: 0,
  journal_entry: {
    id: 'original-journal',
    status: JournalStatus.POSTED,
    posting_date: new Date('2026-03-31'),
    entry_number: 'JRN-1',
    narration: 'Original receipt',
    source_type: 'MANUAL',
  },
};

describe('AccountingService journal reversal reporting', () => {
  it('includes the original posted journal in the ledger before reversal', async () => {
    const service = createService(account, [queryBuilder([postedOriginal], account.id)]);

    const result = await service.getLedger(account.id);

    expect(result.transactions.map((line) => line.journal_entry_id)).toEqual(['original-journal']);
    expect(result.transactions[0]).toMatchObject({ debit: 100, credit: 0, running_balance: 100 });
    expect(result.closing_balance).toBe(100);
  });

  it('nets reversed original and posted reversal to zero in the ledger (500 regression)', async () => {
    const rev500Orig: TestLine = {
      ...reversedOriginal,
      debit: 500,
      credit: 0,
    };
    const rev500Rev: TestLine = {
      ...postedReversal,
      debit: 0,
      credit: 500,
    };
    const service = createService(account, [queryBuilder([rev500Orig, rev500Rev], account.id)]);

    const result = await service.getLedger(account.id);

    expect(result.transactions.map((line) => line.journal_entry_id)).toEqual([
      'original-journal',
      'reversal-journal',
    ]);
    expect(result.transactions[0]).toMatchObject({ debit: 500, credit: 0, running_balance: 500 });
    expect(result.transactions[1]).toMatchObject({ debit: 0, credit: 500, running_balance: 0 });
    expect(result.closing_balance).toBe(0);
  });

  it('nets prior-period original and post-period reversal accurately with brought-forward balance', async () => {
    const service = createService(account, [
      queryBuilder([reversedOriginal, postedReversal], account.id),
      queryBuilder([reversedOriginal, postedReversal], account.id),
    ]);

    const result = await service.getLedger(account.id, '2026-04-01');

    expect(result.brought_forward_balance).toBe(100);
    expect(result.closing_balance).toBe(0);
    expect(result.transactions.map((line) => line.journal_entry_id)).toEqual(['reversal-journal']);
  });

  it('nets reversed original and posted reversal to zero in Trial Balance', async () => {
    const revenue = { id: 'revenue-ledger', code: '4000', name: 'Revenue', account_type: 'INCOME' };
    const revenueOriginal: TestLine = {
      ...postedOriginal,
      id: 'revenue-original-line',
      account_id: revenue.id,
      debit: 0,
      credit: 500,
      journal_entry: {
        ...postedOriginal.journal_entry,
        status: JournalStatus.REVERSED,
      },
    };
    const revenueReversal: TestLine = {
      ...postedReversal,
      id: 'revenue-reversal-line',
      account_id: revenue.id,
      debit: 500,
      credit: 0,
    };
    const cash500Orig: TestLine = { ...reversedOriginal, debit: 500, credit: 0 };
    const cash500Rev: TestLine = { ...postedReversal, debit: 0, credit: 500 };
    const lines = [cash500Orig, cash500Rev, revenueOriginal, revenueReversal];
    const service = createService(
      account,
      [
        queryBuilder(lines, account.id),
        queryBuilder(lines, revenue.id),
      ],
      [account, revenue],
    );

    const result = await service.getTrialBalance('2026-04-30');

    expect(result.accounts).toEqual([
      { code: '1000', name: 'Cash', account_type: 'ASSET', debit: 0, credit: 0 },
      { code: '4000', name: 'Revenue', account_type: 'INCOME', debit: 0, credit: 0 },
    ]);
    expect(result.total_debit).toBe(0);
    expect(result.total_credit).toBe(0);
    expect(result.is_balanced).toBe(true);
  });

  it('nets cash and bank balances to zero after reversal', async () => {
    const bank = { id: 'bank-ledger', code: '1100', name: 'Bank', account_type: 'ASSET' };
    const cashOriginal: TestLine = {
      ...postedOriginal,
      account_id: account.id,
    };
    const cashReversal: TestLine = {
      ...postedReversal,
      account_id: account.id,
    };
    const bankOriginal: TestLine = {
      ...postedOriginal,
      id: 'bank-original-line',
      account_id: bank.id,
      debit: 0,
      credit: 100,
    };
    const bankReversal: TestLine = {
      ...postedReversal,
      id: 'bank-reversal-line',
      account_id: bank.id,
      debit: 100,
      credit: 0,
    };
    const lines = [
      { ...cashOriginal, journal_entry: { ...cashOriginal.journal_entry, status: JournalStatus.REVERSED } },
      cashReversal,
      { ...bankOriginal, journal_entry: { ...bankOriginal.journal_entry, status: JournalStatus.REVERSED } },
      bankReversal,
    ];
    const service = createService(
      account,
      [queryBuilder(lines, account.id), queryBuilder(lines, bank.id)],
      [account, bank],
    );

    const cashResult = await service.getLedger(account.id);
    const bankResult = await service.getLedger(bank.id);

    expect(cashResult.closing_balance).toBe(0);
    expect(cashResult.transactions.map((line) => line.journal_entry_id)).toEqual([
      'original-journal',
      'reversal-journal',
    ]);
    expect(bankResult.closing_balance).toBe(0);
    expect(bankResult.transactions.map((line) => line.journal_entry_id)).toEqual([
      'original-journal',
      'reversal-journal',
    ]);
  });
});

function postingDto(overrides: any = {}) {
  return {
    narration: 'Cash receipt',
    posting_date: new Date('2026-04-01'),
    source_type: JournalSourceType.MANUAL,
    financial_year_id: 'fy-1',
    created_by_id: 'user-1',
    idempotency_key: 'journal-key',
    lines: [
      { account_id: 'cash-ledger', debit: 100, credit: 0 },
      { account_id: 'revenue-ledger', debit: 0, credit: 100 },
    ],
    ...overrides,
  };
}

function existingJournalFor(dto: any) {
  return {
    id: 'journal-existing',
    source_type: dto.source_type,
    source_id: null,
    narration: dto.narration,
    posting_date: dto.posting_date,
    lines: dto.lines,
  } as any;
}

describe('AccountingService journal posting idempotency and validation', () => {
  it('returns the existing journal for an identical idempotent payload', async () => {
    const dto = postingDto();
    const existing = existingJournalFor(dto);
    const journalRepository = { findOne: vi.fn(async () => existing) };
    const service = new AccountingService({} as any, journalRepository as any, {} as any, {} as any);

    await expect(service.postJournalEntry(dto)).resolves.toBe(existing);
    expect(journalRepository.findOne).toHaveBeenCalled();
  });

  it('rejects an idempotency key reused for a different journal payload', async () => {
    const dto = postingDto();
    const existing = existingJournalFor(dto);
    const journalRepository = { findOne: vi.fn(async () => existing) };
    const service = new AccountingService({} as any, journalRepository as any, {} as any, {} as any);

    await expect(service.postJournalEntry(postingDto({ lines: [
      { account_id: 'cash-ledger', debit: 125, credit: 0 },
      { account_id: 'revenue-ledger', debit: 0, credit: 125 },
    ] }))).rejects.toThrow('Idempotency key is already used for a different journal payload');
  });

  it('handles a concurrent PostgreSQL unique violation by returning the matching journal', async () => {
    const dto = postingDto();
    const existing = existingJournalFor(dto);
    const journalRepository = {
      findOne: vi.fn()
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(existing),
    };
    const fy = { id: 'fy-1', status: FinancialYearStatus.ACTIVE, start_date: new Date('2026-01-01'), end_date: new Date('2026-12-31') };
    const account = { id: 'cash-ledger', code: '1000', is_active: true };
    const abortedManagerJournalLookup = vi.fn(async () => { throw { code: '25P02' }; });
    const manager: any = {
      getRepository: (entity: any) => entity === FinancialYear
        ? { findOne: vi.fn(async () => fy) }
        : entity === ChartOfAccounts
          ? { findOne: vi.fn(async () => account) }
          : entity === JournalEntry
            ? { findOne: abortedManagerJournalLookup }
            : {},
      query: vi.fn(),
      count: vi.fn(async () => 1),
      create: vi.fn((_entity, data) => data),
      save: vi.fn(async () => { throw { code: '23505' }; }),
    };
    let rolledBack = false;
    const dataSource = {
      transaction: vi.fn(async (callback: any) => {
        try {
          return await callback(manager);
        } catch (error) {
          rolledBack = true;
          throw error;
        }
      }),
    };
    const service = new AccountingService({} as any, journalRepository as any, {} as any, dataSource as any);

    await expect(service.postJournalEntry(dto)).resolves.toBe(existing);
    expect(rolledBack).toBe(true);
    expect(abortedManagerJournalLookup).not.toHaveBeenCalled();
    expect(journalRepository.findOne).toHaveBeenCalled();
  });

  it('propagates unrelated database errors instead of treating them as idempotency races', async () => {
    const databaseError = new Error('database unavailable');
    const journalRepository = { findOne: vi.fn(async () => null) };
    const manager: any = {
      getRepository: (entity: any) => entity === FinancialYear
        ? { findOne: vi.fn(async () => ({ id: 'fy-1', status: FinancialYearStatus.ACTIVE, start_date: new Date('2026-01-01'), end_date: new Date('2026-12-31') })) }
        : entity === ChartOfAccounts
          ? { findOne: vi.fn(async () => ({ id: 'ledger', code: '1000', is_active: true })) }
          : {},
      query: vi.fn(),
      count: vi.fn(async () => 1),
      create: vi.fn((_entity, data) => data),
      save: vi.fn(async () => { throw databaseError; }),
    };
    const dataSource = { transaction: vi.fn(async (callback: any) => callback(manager)) };
    const service = new AccountingService({} as any, journalRepository as any, {} as any, dataSource as any);

    await expect(service.postJournalEntry(postingDto({ idempotency_key: undefined }))).rejects.toBe(databaseError);
    expect(journalRepository.findOne).not.toHaveBeenCalled();
  });

  it('uses the supplied transaction manager for normal journal posting', async () => {
    const dto = postingDto({ idempotency_key: undefined });
    const fy = { id: 'fy-1', status: FinancialYearStatus.ACTIVE, start_date: new Date('2026-01-01'), end_date: new Date('2026-12-31') };
    const manager: any = {
      getRepository: (entity: any) => entity === FinancialYear
        ? { findOne: vi.fn(async () => fy) }
        : entity === ChartOfAccounts
          ? { findOne: vi.fn(async ({ where }: any) => ({ id: where.id, code: where.id, is_active: true })) }
          : entity === JournalEntry
            ? {}
            : {},
      query: vi.fn(),
      count: vi.fn(async () => 1),
      create: vi.fn((_entity, data) => data),
      save: vi.fn(async (value) => Array.isArray(value) ? value : { id: 'journal-created', ...value }),
      findOne: vi.fn(async () => ({ id: 'journal-created', lines: dto.lines })),
    };
    const dataSource = { transaction: vi.fn() };
    const service = new AccountingService({} as any, {} as any, {} as any, dataSource as any);

    const result = await service.postJournalEntry(dto, manager);

    expect(result.id).toBe('journal-created');
    expect(manager.save).toHaveBeenCalled();
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('rejects posting to an inactive ledger account', async () => {
    const dto = postingDto({ idempotency_key: undefined });
    const fy = { id: 'fy-1', status: FinancialYearStatus.ACTIVE, start_date: new Date('2026-01-01'), end_date: new Date('2026-12-31') };
    const manager: any = {
      getRepository: (entity: any) => entity === FinancialYear
        ? { findOne: vi.fn(async () => fy) }
        : entity === ChartOfAccounts
          ? { findOne: vi.fn(async ({ where }: any) => ({ id: where.id, code: '1000', is_active: false })) }
          : {},
      query: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      save: vi.fn(),
    };
    const dataSource = { transaction: vi.fn(async (callback: any) => callback(manager)) };
    const service = new AccountingService({} as any, {} as any, {} as any, dataSource as any);

    await expect(service.postJournalEntry(dto)).rejects.toThrow('Account 1000 is inactive');
    expect(manager.save).not.toHaveBeenCalled();
  });
});

function reversalManager(original: any, fy: any, options: { existingReversal?: any; failLineSave?: boolean } = {}) {
  const reversalLines: any[] = [];
  const savedEntries: any[] = [];
  const queryBuilder: any = {
    where: () => queryBuilder,
    setLock: vi.fn(() => queryBuilder),
    getOne: vi.fn(async () => original),
  };
  const journalRepository: any = {
    createQueryBuilder: vi.fn(() => queryBuilder),
    findOne: vi.fn(async () => options.existingReversal || null),
    save: vi.fn(async (value: any) => {
      savedEntries.push(value);
      return value;
    }),
  };
  const lineRepository: any = {
    find: vi.fn(async () => original.lines),
    create: vi.fn((value: any) => value),
    save: vi.fn(async (value: any) => {
      if (options.failLineSave) throw new Error('line save failed');
      reversalLines.push(...value);
      return value;
    }),
  };
  const manager: any = {
    getRepository: (entity: any) => entity === JournalEntry
      ? journalRepository
      : entity === JournalEntryLine
        ? lineRepository
        : { findOne: vi.fn(async () => fy) },
    query: vi.fn(),
    count: vi.fn(async () => 10),
    create: vi.fn((_entity: any, value: any) => ({ id: 'reversal-id', ...value })),
  };
  return { manager, journalRepository, lineRepository, reversalLines, savedEntries };
}

describe('AccountingService journal reversal', () => {
  const fy = {
    id: 'fy-1',
    status: FinancialYearStatus.ACTIVE,
    start_date: new Date('2025-04-01'),
    end_date: new Date('2026-03-31'),
  };

  function originalJournal(overrides: any = {}) {
    return {
      id: 'original-id',
      entry_number: 'JRN/2026/00001',
      status: JournalStatus.POSTED,
      posting_date: new Date('2026-03-30'),
      source_type: JournalSourceType.MANUAL,
      source_id: null,
      financial_year_id: fy.id,
      reversed_by_id: null,
      reversal_of_id: null,
      lines: [
        { account_id: 'cash', debit: 100, credit: 0 },
        { account_id: 'revenue', debit: 0, credit: 100 },
      ],
      ...overrides,
    };
  }

  it('creates a posted reversal with swapped lines and reciprocal linkage', async () => {
    const original = originalJournal();
    const { manager, reversalLines, savedEntries } = reversalManager(original, fy);
    const service = new AccountingService(
      {} as any,
      {} as any,
      {} as any,
      { transaction: vi.fn(async (callback: any) => callback(manager)) } as any,
      { notifyOtherRoleSafely: vi.fn().mockResolvedValue(undefined) } as any,
    );

    const reversal = await service.reverseJournalEntry('original-id', 'user-1', 'Correction', '2026-03-31');

    expect(reversal.status).toBe(JournalStatus.POSTED);
    expect(reversal.reversal_of_id).toBe(original.id);
    expect(reversal.financial_year_id).toBe(fy.id);
    expect(reversalLines).toEqual([
      { journal_entry_id: 'reversal-id', account_id: 'cash', debit: 0, credit: 100 },
      { journal_entry_id: 'reversal-id', account_id: 'revenue', debit: 100, credit: 0 },
    ]);
    expect(original.status).toBe(JournalStatus.REVERSED);
    expect(original.reversed_by_id).toBe('reversal-id');
    expect(savedEntries).toHaveLength(2);
  });

  it('requires payroll journals to use the payroll reversal workflow', async () => {
    const original = originalJournal({ source_type: JournalSourceType.PAYROLL });
    const { manager } = reversalManager(original, fy);
    const service = new AccountingService(
      {} as any,
      {} as any,
      {} as any,
      { transaction: vi.fn(async (callback: any) => callback(manager)) } as any,
    );

    await expect(
      service.reverseJournalEntry('original-id', 'user-1', 'Correction', '2026-03-31'),
    ).rejects.toThrow(
      'Payroll journals must be reversed through the Payroll reversal workflow',
    );
    expect(original.status).toBe(JournalStatus.POSTED);
  });

  it('allows the payroll workflow to reverse its posting journal', async () => {
    const original = originalJournal({ source_type: JournalSourceType.PAYROLL });
    const { manager, reversalLines, savedEntries } = reversalManager(original, fy);
    const service = new AccountingService({} as any, {} as any, {} as any);

    const reversal = await service.reverseJournalEntry(
      'original-id',
      'user-1',
      'Payroll correction',
      '2026-03-31',
      manager,
      undefined,
      true,
    );

    expect(reversal.status).toBe(JournalStatus.POSTED);
    expect(reversal.reversal_of_id).toBe(original.id);
    expect(original.status).toBe(JournalStatus.REVERSED);
    expect(reversalLines).toHaveLength(2);
    expect(savedEntries).toHaveLength(2);
  });

  it('rejects a second reversal attempt', async () => {
    const original = originalJournal({ status: JournalStatus.REVERSED, reversed_by_id: 'existing-reversal' });
    const { manager } = reversalManager(original, fy);
    const service = new AccountingService(
      {} as any,
      {} as any,
      {} as any,
      { transaction: vi.fn(async (callback: any) => callback(manager)) } as any,
      { notifyOtherRoleSafely: vi.fn().mockResolvedValue(undefined) } as any,
    );

    await expect(service.reverseJournalEntry('original-id', 'user-1', 'Duplicate', '2026-03-31'))
      .rejects.toThrow('Only posted journal entries can be reversed');
  });

  it('rejects a reversal date outside the original financial year', async () => {
    const original = originalJournal();
    const { manager } = reversalManager(original, fy);
    const service = new AccountingService(
      {} as any,
      {} as any,
      {} as any,
      { transaction: vi.fn(async (callback: any) => callback(manager)) } as any,
      { notifyOtherRoleSafely: vi.fn().mockResolvedValue(undefined) } as any,
    );

    await expect(service.reverseJournalEntry('original-id', 'user-1', 'Late', '2026-04-01'))
      .rejects.toThrow('Reversal posting date is outside the original financial year');
  });

  it('rolls back before changing the original when reversal lines fail to save', async () => {
    const original = originalJournal();
    const { manager } = reversalManager(original, fy, { failLineSave: true });
    const transaction = vi.fn(async (callback: any) => callback(manager));
    const service = new AccountingService({} as any, {} as any, {} as any, { transaction } as any);

    await expect(service.reverseJournalEntry('original-id', 'user-1', 'Failure', '2026-03-31'))
      .rejects.toThrow('line save failed');
    expect(original.status).toBe(JournalStatus.POSTED);
    expect(original.reversed_by_id).toBeNull();
  });

  it('rejects sub-cent 0.004 lines and more than 2 decimal places when posting journals', async () => {
    const service = new AccountingService({} as any, {} as any, {} as any, {} as any);

    await expect(
      service.postJournalEntry({
        posting_date: new Date('2026-04-01'),
        source_type: JournalSourceType.MANUAL,
        financial_year_id: 'fy-1',
        created_by_id: 'user-1',
        lines: [
          { account_id: 'a1', debit: 0.004, credit: 0 },
          { account_id: 'a2', debit: 0, credit: 0.004 },
        ],
      }),
    ).rejects.toThrow('Amounts cannot have more than 2 decimal places');

    await expect(
      service.postJournalEntry({
        posting_date: new Date('2026-04-01'),
        source_type: JournalSourceType.MANUAL,
        financial_year_id: 'fy-1',
        created_by_id: 'user-1',
        lines: [
          { account_id: 'a1', debit: 0, credit: 0 },
          { account_id: 'a2', debit: 10, credit: 0 },
        ],
      }),
    ).rejects.toThrow('Line must have either debit or credit greater than zero');
  });

  it('requires financial_year_id for opening balance and only blocks if a POSTED opening journal exists', async () => {
    const findOne = vi.fn(async () => null);
    const manager: any = {
      query: vi.fn(async () => undefined),
      getRepository: () => ({ findOne }),
    };
    const service = new AccountingService(
      {} as any,
      {} as any,
      {} as any,
      { transaction: vi.fn(async (cb: any) => cb(manager)) } as any,
    );

    await expect(
      service.postOpeningBalance({
        posting_date: new Date('2026-04-01'),
        financial_year_id: '',
        created_by_id: 'user-1',
        lines: [
          { account_id: 'a1', debit: 100, credit: 0 },
          { account_id: 'a2', debit: 0, credit: 100 },
        ],
      }),
    ).rejects.toThrow('Financial year is required for opening balance');

    const postSpy = vi.spyOn(service, 'postJournalEntry').mockResolvedValue({ id: 'opening-1' } as any);
    await service.postOpeningBalance({
      posting_date: new Date('2026-04-01'),
      financial_year_id: 'fy-2026',
      created_by_id: 'user-1',
      lines: [
        { account_id: 'a1', debit: 100, credit: 0 },
        { account_id: 'a2', debit: 0, credit: 100 },
      ],
    });
    expect(findOne).toHaveBeenCalledWith({
      where: {
        source_type: JournalSourceType.OPENING,
        financial_year_id: 'fy-2026',
        status: JournalStatus.POSTED,
      },
    });
    expect(postSpy).toHaveBeenCalledTimes(1);
  });

  it('creates an account cleanly when optional auditService is omitted', async () => {
    const saved = { id: 'coa-1', code: '1090', name: 'Petty Bank', account_type: 'ASSET' };
    const manager: any = {
      create: vi.fn((_e: any, d: any) => d),
      save: vi.fn(async () => saved),
    };
    const service = new AccountingService(
      { findOne: vi.fn(async () => null) } as any,
      {} as any,
      {} as any,
      { transaction: vi.fn(async (cb: any) => cb(manager)) } as any,
    );

    await expect(service.createAccount({ code: '1090', name: 'Petty Bank' })).resolves.toEqual(saved);
  });

  it('edits Chart of Accounts name/parent while blocking circular hierarchies and immutable code/type changes', async () => {
    const account: any = { id: 'coa-child', code: '5091', name: 'Old Travel', account_type: 'EXPENSE', parent_id: null, is_active: true };
    const parent: any = { id: 'coa-parent', code: '5090', name: 'Travel', account_type: 'EXPENSE', parent_id: null, is_active: true };
    const repo = {
      findOne: vi.fn(async ({ where }: any) => {
        if (where.id === 'coa-child') return account;
        if (where.id === 'coa-parent') return parent;
        return null;
      }),
      save: vi.fn(async (entity: any) => entity),
    };
    const auditService = { log: vi.fn(async () => undefined) };
    const service = new AccountingService(
      {} as any,
      {} as any,
      {} as any,
      { transaction: vi.fn(async (cb: any) => cb({ getRepository: () => repo })) } as any,
      { notifyOtherRoleSafely: vi.fn().mockResolvedValue(undefined) } as any,
      auditService as any,
    );

    await expect(service.updateAccount('coa-child', { code: '9999' })).rejects.toThrow(
      'Account code and account type are immutable',
    );
    await expect(service.updateAccount('coa-child', { parent_id: 'coa-child' })).rejects.toThrow(
      'An account cannot be its own parent',
    );

    parent.parent_id = 'coa-child';
    await expect(service.updateAccount('coa-child', { parent_id: 'coa-parent' })).rejects.toThrow(
      'Circular parent account hierarchy is not allowed',
    );
    parent.parent_id = null;

    const updated = await service.updateAccount('coa-child', { name: '  Domestic Travel  ', parent_id: 'coa-parent' }, 'user-1');
    expect(updated.name).toBe('Domestic Travel');
    expect(updated.parent_id).toBe('coa-parent');
    expect(auditService.log).toHaveBeenCalledTimes(1);
  });

  it('guards Chart of Accounts deactivation against system accounts, balances, children, and cash/bank links, and supports reactivation', async () => {
    const accountsMap: Record<string, any> = {
      sys: { id: 'sys', code: '1000', is_system_account: true, is_active: true, parent_id: null },
      parent: { id: 'parent', code: '5000', is_system_account: false, is_active: true, parent_id: null },
      balanced: { id: 'balanced', code: '5092', is_system_account: false, is_active: true, parent_id: 'parent' },
    };
    let postedNet = { debit: 100, credit: 0 };
    let activeChildrenCount = 0;
    let activeCashBankCount = 0;
    const qb: any = {
      leftJoin: () => qb,
      where: () => qb,
      andWhere: () => qb,
      select: () => qb,
      addSelect: () => qb,
      getRawOne: async () => postedNet,
    };
    const coaRepo = {
      findOne: vi.fn(async ({ where }: any) => accountsMap[where.id] || null),
      count: vi.fn(async () => activeChildrenCount),
      save: vi.fn(async (entity: any) => entity),
    };
    const manager: any = {
      getRepository: (e: any) => (e?.name === 'JournalEntryLine' ? { createQueryBuilder: () => qb } : coaRepo),
      query: vi.fn(async () => [{ count: activeCashBankCount }]),
    };
    const service = new AccountingService(
      {} as any,
      {} as any,
      {} as any,
      { transaction: vi.fn(async (cb: any) => cb(manager)) } as any,
    );

    await expect(service.deactivateAccount('sys')).rejects.toThrow('System control accounts cannot be deactivated');
    activeChildrenCount = 1;
    await expect(service.deactivateAccount('parent')).rejects.toThrow('Deactivate active sub-accounts');
    activeChildrenCount = 0;
    activeCashBankCount = 1;
    await expect(service.deactivateAccount('balanced')).rejects.toThrow('Deactivate the linked Cash/Bank account');
    activeCashBankCount = 0;
    await expect(service.deactivateAccount('balanced')).rejects.toThrow('non-zero posted balance');

    postedNet = { debit: 100, credit: 100 };
    const deactivated = await service.deactivateAccount('balanced');
    expect(deactivated.is_active).toBe(false);

    accountsMap.parent.is_active = false;
    await expect(service.reactivateAccount('balanced')).rejects.toThrow('Reactivate the parent account');
    accountsMap.parent.is_active = true;
    const reactivated = await service.reactivateAccount('balanced');
    expect(reactivated.is_active).toBe(true);
  });
});
