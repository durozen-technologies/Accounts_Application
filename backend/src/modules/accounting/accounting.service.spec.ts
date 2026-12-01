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
  let postedOnly = false;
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
        expect(params.status).toBe(JournalStatus.POSTED);
        postedOnly = true;
      }
      if (query.includes('posting_date < :startDate')) beforeDate = params.startDate;
      if (query.includes('posting_date <= :asOfDate')) asOfDate = params.asOfDate;
      return builder;
    },
    orderBy: () => builder,
    addOrderBy: () => builder,
    select: () => {
      selectedSums = true;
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
      (!postedOnly || line.journal_entry.status === JournalStatus.POSTED) &&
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

  it('excludes the reversed original and includes the posted reversal in the ledger', async () => {
    const service = createService(account, [queryBuilder([reversedOriginal, postedReversal], account.id)]);

    const result = await service.getLedger(account.id);

    expect(result.transactions.map((line) => line.journal_entry_id)).toEqual(['reversal-journal']);
    expect(result.closing_balance).toBe(-100);
  });

  it('excludes the reversed original from brought-forward balance', async () => {
    const service = createService(account, [
      queryBuilder([reversedOriginal, postedReversal], account.id),
      queryBuilder([reversedOriginal, postedReversal], account.id),
    ]);

    const result = await service.getLedger(account.id, '2026-04-01');

    expect(result.brought_forward_balance).toBe(0);
    expect(result.closing_balance).toBe(-100);
    expect(result.transactions.map((line) => line.journal_entry_id)).toEqual(['reversal-journal']);
  });

  it('uses only the posted reversal in Trial Balance', async () => {
    const revenue = { id: 'revenue-ledger', code: '4000', name: 'Revenue', account_type: 'INCOME' };
    const revenueOriginal: TestLine = {
      ...postedOriginal,
      id: 'revenue-original-line',
      account_id: revenue.id,
      debit: 0,
      credit: 100,
      journal_entry: {
        ...postedOriginal.journal_entry,
        status: JournalStatus.REVERSED,
      },
    };
    const revenueReversal: TestLine = {
      ...postedReversal,
      id: 'revenue-reversal-line',
      account_id: revenue.id,
      debit: 100,
      credit: 0,
    };
    const lines = [reversedOriginal, postedReversal, revenueOriginal, revenueReversal];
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
      { code: '1000', name: 'Cash', account_type: 'ASSET', debit: 0, credit: 100 },
      { code: '4000', name: 'Revenue', account_type: 'INCOME', debit: 100, credit: 0 },
    ]);
    expect(result.total_debit).toBe(100);
    expect(result.total_credit).toBe(100);
    expect(result.is_balanced).toBe(true);
  });

  it('keeps cash and bank balances based only on the posted reversal', async () => {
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

    expect(cashResult.closing_balance).toBe(-100);
    expect(cashResult.transactions.map((line) => line.journal_entry_id)).toEqual(['reversal-journal']);
    expect(bankResult.closing_balance).toBe(100);
    expect(bankResult.transactions.map((line) => line.journal_entry_id)).toEqual(['reversal-journal']);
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
    const service = new AccountingService({} as any, {} as any, {} as any, {
      transaction: vi.fn(async (callback: any) => callback(manager)),
    } as any);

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

  it('rejects a second reversal attempt', async () => {
    const original = originalJournal({ status: JournalStatus.REVERSED, reversed_by_id: 'existing-reversal' });
    const { manager } = reversalManager(original, fy);
    const service = new AccountingService({} as any, {} as any, {} as any, {
      transaction: vi.fn(async (callback: any) => callback(manager)),
    } as any);

    await expect(service.reverseJournalEntry('original-id', 'user-1', 'Duplicate', '2026-03-31'))
      .rejects.toThrow('Only posted journal entries can be reversed');
  });

  it('rejects a reversal date outside the original financial year', async () => {
    const original = originalJournal();
    const { manager } = reversalManager(original, fy);
    const service = new AccountingService({} as any, {} as any, {} as any, {
      transaction: vi.fn(async (callback: any) => callback(manager)),
    } as any);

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
});
