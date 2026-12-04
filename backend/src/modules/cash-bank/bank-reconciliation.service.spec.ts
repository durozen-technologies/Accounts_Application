import { describe, expect, it, vi } from 'vitest';
import { QueryFailedError } from 'typeorm';
import { BankReconciliationService } from './bank-reconciliation.service';
import { BankStatementStatus } from './entities/bank-statement.entity';
import { BankStatementLineStatus } from './entities/bank-statement-line.entity';
import { JournalStatus } from '../../shared/enums/journal-status.enum';
import { CashBankAccountType } from '../../shared/enums/cash-bank-account-type.enum';

const makeHarness = (overrides: { statement?: any; lines?: any[]; ledger?: any; line?: any; journalLine?: any; postedLineIds?: string[]; duplicateMatch?: any; importSaveError?: any } = {}) => {
  const statement = {
    id: 'statement-1', bank_account_id: 'bank-1', period_start: new Date('2026-04-01'),
    period_end: new Date('2026-04-30'), opening_balance: 1000, closing_balance: 1000,
    status: BankStatementStatus.IMPORTED, bank_account: { ledger_account_id: 'ledger-1' }, ...(overrides.statement || {}),
  };
  const lines = overrides.lines || [];
  const statementRepository = {
    createQueryBuilder: () => {
      const queryBuilder: any = { setLock: () => queryBuilder, where: () => queryBuilder, leftJoinAndSelect: () => queryBuilder, innerJoinAndSelect: () => queryBuilder, getOne: async () => statement };
      return queryBuilder;
    },
    findOne: vi.fn(async () => statement),
    save: vi.fn(async (value) => value),
  };
  const line = overrides.line || { id: 'line-1', statement_id: 'statement-1', status: BankStatementLineStatus.MATCHED, matched_journal_line_id: 'journal-line-1', matched_at: new Date() };
  const lineRepository = {
    find: vi.fn(async () => lines),
    createQueryBuilder: () => {
      const queryBuilder: any = { setLock: () => queryBuilder, where: () => queryBuilder, getOne: async () => line };
      return queryBuilder;
    },
    save: vi.fn(async (value) => value),
    findOne: vi.fn(async () => overrides.duplicateMatch || null),
  };
  const accountRepository = { findOne: vi.fn(async () => ({ id: 'bank-1', account_type: 'CURRENT_ACCOUNT', ledger_account_id: 'ledger-1', ledger_account: { account_type: 'ASSET' } })) };
  const postedLineFilterConditions: string[] = [];
  const journalLineRepository = {
    findOne: vi.fn(async () => overrides.journalLine || { id: 'journal-line-1', account_id: 'ledger-1', debit: 50, credit: 0, journal_entry: { status: 'POSTED', posting_date: new Date('2026-04-01') } }),
    createQueryBuilder: () => {
      const queryBuilder: any = { innerJoinAndSelect: () => queryBuilder, leftJoin: () => queryBuilder, where: () => queryBuilder, andWhere: (condition: string) => { postedLineFilterConditions.push(condition); return queryBuilder; }, select: () => queryBuilder, getOne: async () => overrides.journalLine || { id: 'journal-line-1', account_id: 'ledger-1', debit: 50, credit: 0, journal_entry: { status: 'POSTED', posting_date: new Date('2026-04-01') } }, getRawMany: async () => (overrides.postedLineIds || ['journal-line-1']).map((id) => ({ id })) };
      return queryBuilder;
    },
  };
  const manager = { getRepository: (entity: any) => entity.name === 'BankStatement' ? statementRepository : entity.name === 'BankStatementLine' ? lineRepository : entity.name === 'JournalEntryLine' ? journalLineRepository : accountRepository };
  const dataSource = { transaction: vi.fn(async (callback: any) => callback(manager)), getRepository: vi.fn() };
  (manager as any).create = vi.fn((_entity: any, value: any) => value);
  (manager as any).save = vi.fn(async (value: any) => {
    if (Array.isArray(value) && overrides.importSaveError) throw overrides.importSaveError;
    return value;
  });
  dataSource.getRepository.mockImplementation((entity: any) => entity.name === 'JournalEntryLine' ? journalLineRepository : {});
  const accountingService = { getLedger: vi.fn(async () => overrides.ledger || { brought_forward_balance: 1000, closing_balance: 1000, transactions: [] }) };
  const service = new BankReconciliationService(accountRepository as any, {} as any, {} as any, dataSource as any, accountingService as any);
  return { service, statement, statementRepository, lineRepository, journalLineRepository, accountingService, postedLineFilterConditions, manager };
};

const makeCandidateHarness = () => {
  const line = {
    id: 'statement-line-1',
    status: BankStatementLineStatus.UNMATCHED,
    debit: 0,
    credit: 50,
    statement: { bank_account: { ledger_account_id: 'ledger-1' } },
  };
  const candidates = [
    { id: 'original-reversed-line', journal_entry: { status: JournalStatus.REVERSED, reversal_of_id: null } },
    { id: 'posted-reversal-line', journal_entry: { status: JournalStatus.POSTED, reversal_of_id: 'original-journal-1' } },
    { id: 'draft-line', journal_entry: { status: 'DRAFT', reversal_of_id: null } },
  ];
  const conditions: string[] = [];
  const queryBuilder: any = {
    leftJoinAndSelect: () => queryBuilder,
    innerJoin: () => queryBuilder,
    where: (condition: string) => { conditions.push(condition); return queryBuilder; },
    andWhere: (condition: string) => { conditions.push(condition); return queryBuilder; },
    orderBy: () => queryBuilder,
    getMany: vi.fn(async () => candidates.filter((candidate) => candidate.journal_entry.status === JournalStatus.POSTED)),
  };
  const lineRepository = { findOne: vi.fn(async () => line) };
  const journalLineRepository = { createQueryBuilder: vi.fn(() => queryBuilder) };
  const dataSource = { getRepository: vi.fn(() => journalLineRepository) };
  const service = new BankReconciliationService({} as any, {} as any, lineRepository as any, dataSource as any, {} as any);
  return { service, conditions, queryBuilder };
};

describe('BankReconciliationService', () => {
  it('returns posted reversal candidates while excluding reversed and non-posted journals', async () => {
    const { service, conditions } = makeCandidateHarness();

    const result = await service.candidates('statement-line-1');

    expect(result.map((candidate: any) => candidate.id)).toEqual(['posted-reversal-line']);
    expect(conditions).toContain('entry.status = :status');
    expect(conditions).not.toContain('entry.reversal_of_id IS NULL');
    expect(conditions).toContain('line.account_id = bank_account.ledger_account_id');
    expect(conditions).toContain('entry.posting_date = statement_line.transaction_date');
    expect(conditions).toContain('NOT EXISTS (SELECT 1 FROM bank_statement_lines used WHERE used.matched_journal_line_id = line.id)');
    expect(conditions).toContain('line.debit = :amount');
  });

  it('parses quoted CSV fields and normalizes debit/credit values', () => {
    const { service } = makeHarness();
    const parsed = (service as any).parseCsv('Date,Description,Debit,Credit,Balance\n2026-04-01,"NEFT, ACME",1,0,99');
    expect(parsed).toEqual([{ date: new Date('2026-04-01'), description: 'NEFT, ACME', reference: null, debit: 1, credit: 0, balance: 99 }]);
  });

  it('rejects malformed rows and rows containing both debit and credit', () => {
    const { service } = makeHarness();
    expect(() => (service as any).parseCsv('Date,Description,Debit,Credit\nnot-a-date,Payment,10,2')).toThrow('Invalid bank statement row 2');
    expect(() => (service as any).parseCsv('Date,Description,Debit,Credit\n2026-04-01,Payment,10,2')).toThrow('Invalid bank statement row 2');
  });

  it('rejects CSV files without required columns', () => {
    const { service } = makeHarness();
    expect(() => (service as any).parseCsv('Date,Description\n2026-04-01,Payment')).toThrow('must include date, description, debit and credit columns');
  });

  it('previews normalized CSV rows without creating a statement', async () => {
    const { service } = makeHarness();
    await expect(service.previewCsv('Date,Description,Debit,Credit\n2026-04-01,TEST PAYMENT,10,0')).resolves.toEqual({
      headers: ['Date', 'Description', 'Debit', 'Credit'],
      suggested_mapping: { date: 0, description: 1, debit: 2, credit: 3, amount: null, direction: null, balance: null, reference: null },
      mapping: { date: 0, description: 1, debit: 2, credit: 3, amount: null, direction: null, balance: null, reference: null },
      rows: [{ date: '2026-04-01', description: 'TEST PAYMENT', reference: null, debit: 10, credit: 0, balance: null }],
    });
  });

  it('uses a user-selected alternate mapping for separate debit and credit columns', async () => {
    const { service } = makeHarness();
    const csv = ['Narration,Cr,Txn Date,Ref,Dr,Closing', 'Payment,0,2026-04-01,REF-1,10,990'].join('\n');

    const preview = await service.previewCsv(csv, { date: 2, description: 0, debit: 4, credit: 1, balance: 5, reference: 3 });

    expect(preview.mapping).toEqual({ date: 2, description: 0, debit: 4, credit: 1, amount: null, direction: null, balance: 5, reference: 3 });
    expect(preview.rows).toEqual([{ date: '2026-04-01', description: 'Payment', reference: 'REF-1', debit: 10, credit: 0, balance: 990 }]);
  });

  it('normalizes an amount and direction mapping into debit and credit', async () => {
    const { service } = makeHarness();
    const csv = ['Details,Direction,Amount,Date,Balance,ID', 'Receipt,CREDIT,25,2026-04-01,1025,REF-2'].join('\n');

    const preview = await service.previewCsv(csv, { date: 3, description: 0, amount: 2, direction: 1, balance: 4, reference: 5 });

    expect(preview.rows).toEqual([{ date: '2026-04-01', description: 'Receipt', reference: 'REF-2', debit: 0, credit: 25, balance: 1025 }]);
  });

  it.each([
    ['missing required column', { date: 0, description: 1, debit: 2, credit: 99 }, 'out of range'],
    ['duplicate column assignments', { date: 0, description: 1, debit: 2, credit: 2 }, 'must be different'],
    ['incompatible formats', { date: 0, description: 1, debit: 2, credit: 3, amount: 4, direction: 5 }, 'either debit/credit or amount/direction'],
  ])('rejects %s', async (_label, mapping, message) => {
    const { service } = makeHarness();
    const csv = ['Date,Description,Debit,Credit,Amount,Direction', '2026-04-01,Payment,10,0,10,DEBIT'].join('\n');

    await expect(service.previewCsv(csv, mapping as any)).rejects.toThrow(message);
  });

  it('rejects an invalid amount direction indicator', async () => {
    const { service } = makeHarness();
    const csv = ['Date,Description,Amount,Direction', '2026-04-01,Payment,10,UNKNOWN'].join('\n');

    await expect(service.previewCsv(csv, { date: 0, description: 1, amount: 2, direction: 3 }))
      .rejects.toThrow('direction must be Debit, Credit, Dr, or Cr');
  });

  it('uses the validated preview mapping during import without creating journals', async () => {
    const { service, manager, accountingService } = makeHarness();
    const csv = ['Narration,Cr,Txn Date,Ref,Dr,Closing', 'Payment,0,2026-04-01,REF-3,10,990'].join('\n');
    const mapping = { date: 2, description: 0, debit: 4, credit: 1, balance: 5, reference: 3 };
    const preview = await service.previewCsv(csv, mapping);

    await service.importCsv('bank-1', csv, 'user-1', 1000, 990, preview.mapping);

    const importedLine = manager.create.mock.calls.map((call: any[]) => call[1]).find((value: any) => value?.source_hash);
    expect(importedLine).toMatchObject({ debit: 10, credit: 0, reference_number: 'REF-3', balance: 990 });
    expect(accountingService.getLedger).not.toHaveBeenCalled();
  });

  it('rejects empty descriptions and zero-value statement rows', () => {
    const { service } = makeHarness();
    expect(() => (service as any).parseCsv('Date,Description,Debit,Credit\n2026-04-01,,10,0')).toThrow('Invalid bank statement row 2');
    expect(() => (service as any).parseCsv('Date,Description,Debit,Credit\n2026-04-01,TEST,0,0')).toThrow('Invalid bank statement row 2');
  });

  it('rejects an import whose closing balance does not match its rows', async () => {
    const { service } = makeHarness();
    await expect(service.importCsv('bank-1', 'Date,Description,Debit,Credit\n2026-04-01,TEST RECEIPT,0,50', 'user-1', 1000, 1001)).rejects.toThrow('expected closing balance is 1050.00');
  });

  it('converts a PostgreSQL unique import error into a duplicate-import conflict', async () => {
    const uniqueError = new QueryFailedError('INSERT', [], { code: '23505' } as any);
    const { service } = makeHarness({ importSaveError: uniqueError });

    const csv = ['Date,Description,Debit,Credit', '2026-04-01,TEST RECEIPT,0,50'].join('\n');
    await expect(service.importCsv('bank-1', csv, 'user-1', 1000, 1050))
      .rejects.toThrow('A statement line from this import already exists');
  });

  it('propagates unrelated import persistence errors unchanged', async () => {
    const persistenceError = new Error('database connection failed');
    const { service } = makeHarness({ importSaveError: persistenceError });

    const csv = ['Date,Description,Debit,Credit', '2026-04-01,TEST RECEIPT,0,50'].join('\n');
    await expect(service.importCsv('bank-1', csv, 'user-1', 1000, 1050))
      .rejects.toBe(persistenceError);
  });

  it('reconciles a statement with the posted book balance', async () => {
    const line = { id: 'line-1', statement_id: 'statement-1', transaction_date: new Date('2026-04-01'), debit: 0, credit: 50, status: BankStatementLineStatus.MATCHED, matched_journal_line_id: 'journal-line-1' };
    const { service, statement, accountingService } = makeHarness({
      statement: { closing_balance: 1050 }, lines: [line],
      ledger: { brought_forward_balance: 1000, closing_balance: 1050, transactions: [{ id: 'journal-line-1', debit: 50, credit: 0 }] },
    });
    const result = await service.reconcile(statement.id);
    expect(result.status).toBe(BankStatementStatus.RECONCILED);
    expect(result.difference).toBe(0);
    expect(result.unmatched_statement.count).toBe(0);
    expect(accountingService.getLedger).toHaveBeenCalledWith('ledger-1', '2026-04-01', '2026-04-30');
  });

  it('accepts an outstanding deposit when adjusted statement and book balances agree', async () => {
  const { service } = makeHarness({ lines: [], postedLineIds: ['book-deposit'], ledger: { brought_forward_balance: 1000, closing_balance: 1050, transactions: [{ id: 'book-deposit', debit: 50, credit: 0 }] } });
    const result = await service.reconcile('statement-1');
    expect(result.status).toBe(BankStatementStatus.RECONCILED);
    expect(result.outstanding_book).toEqual({ count: 1, net: 50 });
  });

  it('accepts an outstanding payment when adjusted statement and book balances agree', async () => {
  const { service } = makeHarness({ lines: [], postedLineIds: ['book-payment'], ledger: { brought_forward_balance: 1000, closing_balance: 950, transactions: [{ id: 'book-payment', debit: 0, credit: 50 }] } });
    const result = await service.reconcile('statement-1');
    expect(result.status).toBe(BankStatementStatus.RECONCILED);
    expect(result.outstanding_book).toEqual({ count: 1, net: -50 });
  });

  it('rejects incorrect statement arithmetic without saving reconciliation', async () => {
    const { service, statementRepository } = makeHarness({ statement: { closing_balance: 1001 } });
    await expect(service.reconcile('statement-1')).rejects.toThrow('arithmetic difference');
    expect(statementRepository.save).not.toHaveBeenCalled();
  });

  it('rejects a second reconciliation attempt', async () => {
    const { service } = makeHarness({ statement: { status: BankStatementStatus.RECONCILED } });
    await expect(service.reconcile('statement-1')).rejects.toThrow('already reconciled');
  });

  it('rejects reconciliation when unmatched statement lines remain', async () => {
    const unmatchedLine = {
      id: 'line-unmatched',
      statement_id: 'statement-1',
      transaction_date: new Date('2026-04-05'),
      debit: 25,
      credit: 0,
      status: BankStatementLineStatus.UNMATCHED,
      matched_journal_line_id: null,
    };
    const { service, statementRepository } = makeHarness({
      statement: { opening_balance: 1000, closing_balance: 975 },
      lines: [unmatchedLine],
      ledger: { brought_forward_balance: 1000, closing_balance: 975, transactions: [] },
    });

    await expect(service.reconcile('statement-1')).rejects.toThrow('bank statement row(s) remain unmatched');
    expect(statementRepository.save).not.toHaveBeenCalled();
  });

  it('rejects reconciliation when statement opening balance disagrees with book opening balance', async () => {
    const matchedLine = {
      id: 'line-1',
      statement_id: 'statement-1',
      transaction_date: new Date('2026-04-01'),
      debit: 0,
      credit: 50,
      status: BankStatementLineStatus.MATCHED,
      matched_journal_line_id: 'journal-line-1',
    };
    const { service, statementRepository } = makeHarness({
      statement: { opening_balance: 500, closing_balance: 550 },
      lines: [matchedLine],
      ledger: {
        brought_forward_balance: 1000,
        closing_balance: 1050,
        transactions: [{ id: 'journal-line-1', debit: 50, credit: 0 }],
      },
    });

    await expect(service.reconcile('statement-1')).rejects.toThrow('does not match book opening balance');
    expect(statementRepository.save).not.toHaveBeenCalled();
  });

  it('includes posted reversal lines and excludes non-posted lines from outstanding book transactions', async () => {
    const { service, postedLineFilterConditions } = makeHarness({
      ledger: { brought_forward_balance: 1000, closing_balance: 1100, transactions: [
        { id: 'posted-line', debit: 50, credit: 0 },
        { id: 'posted-reversal-line', debit: 50, credit: 0 },
        { id: 'reversed-line', debit: 50, credit: 0 },
      ] },
      postedLineIds: ['posted-line', 'posted-reversal-line'],
    });
    const result = await service.reconcile('statement-1');
    expect(result.outstanding_book).toEqual({ count: 2, net: 100 });
    expect(postedLineFilterConditions).toContain('entry.status IN (:...statuses)');
    expect(postedLineFilterConditions).not.toContain('entry.reversal_of_id IS NULL');
  });

  it('unmatches inside a transaction with pessimistic locks', async () => {
    const { service, lineRepository } = makeHarness();
    const result = await service.unmatch('line-1');
    expect(result.status).toBe(BankStatementLineStatus.UNMATCHED);
    expect(lineRepository.save).toHaveBeenCalled();
  });

  it('rejects unmatching a reconciled statement', async () => {
    const { service } = makeHarness({ statement: { status: BankStatementStatus.RECONCILED } });
    await expect(service.unmatch('line-1')).rejects.toThrow('Reconciled bank statements cannot be modified');
  });

  it('rejects matching a reconciled statement', async () => {
    const { service } = makeHarness({
      statement: { status: BankStatementStatus.RECONCILED },
      line: { id: 'line-1', statement_id: 'statement-1', transaction_date: new Date('2026-04-01'), debit: 0, credit: 50, status: BankStatementLineStatus.UNMATCHED, matched_journal_line_id: null, matched_at: null },
    });
    await expect(service.match('line-1', 'journal-line-1')).rejects.toThrow('Reconciled bank statements cannot be modified');
  });

  it('rejects a journal line already matched to another statement line', async () => {
    const { service } = makeHarness({
      line: { id: 'line-1', statement_id: 'statement-1', transaction_date: new Date('2026-04-01'), debit: 0, credit: 50, status: BankStatementLineStatus.UNMATCHED, matched_journal_line_id: null, matched_at: null },
      duplicateMatch: { id: 'other-line' },
    });
    await expect(service.match('line-1', 'journal-line-1')).rejects.toThrow('Journal line is already matched to another statement line');
  });

  it('matches a POSTED reversal journal line without excluding it by reversal linkage', async () => {
    const { service, postedLineFilterConditions } = makeHarness({
      line: {
        id: 'line-1', statement_id: 'statement-1', transaction_date: new Date('2026-04-01'),
        debit: 0, credit: 50, status: BankStatementLineStatus.UNMATCHED,
        matched_journal_line_id: null, matched_at: null,
      },
      journalLine: {
        id: 'posted-reversal-line', account_id: 'ledger-1', debit: 50, credit: 0,
        journal_entry: { status: JournalStatus.POSTED, reversal_of_id: 'original-journal-1', posting_date: new Date('2026-04-01') },
      },
    });

    const result = await service.match('line-1', 'posted-reversal-line');

    expect(result.id).toBe('statement-1');
    expect(postedLineFilterConditions).not.toContain('entry.reversal_of_id IS NULL');
  });

  it('uses exact posting date by default and supports explicit ±3 day tolerance candidate search', async () => {
    const exactParams: any[] = [];
    const toleranceConditions: string[] = [];
    const toleranceParams: any[] = [];
    const statementLine = {
      id: 'line-1',
      status: BankStatementLineStatus.UNMATCHED,
      transaction_date: '2026-04-10',
      debit: 0,
      credit: 500,
      statement: { status: BankStatementStatus.IMPORTED, bank_account: { ledger_account_id: 'ledger-1', is_active: true } },
    };
    const candidatesResult = [
      { id: 'c-lag', debit: 500, credit: 0, journal_entry: { id: 'j1', entry_number: 'JRN/2026/00001', posting_date: '2026-04-12', status: JournalStatus.POSTED } },
      { id: 'c-exact', debit: 500, credit: 0, journal_entry: { id: 'j2', entry_number: 'JRN/2026/00002', posting_date: '2026-04-10', status: JournalStatus.POSTED } },
    ];
    let currentConditions: string[] = [];
    let currentParams: any[] = [];
    const qb: any = {
      leftJoinAndSelect: () => qb,
      innerJoin: () => qb,
      where: (c: string) => { currentConditions.push(c); return qb; },
      andWhere: (c: string, p?: any) => { currentConditions.push(c); if (p) currentParams.push(p); return qb; },
      orderBy: () => qb,
      getMany: vi.fn(async () => currentConditions.some((c) => c.includes('minDate')) ? candidatesResult : [candidatesResult[1]]),
    };
    const service = new BankReconciliationService(
      {} as any,
      {} as any,
      { findOne: vi.fn(async () => statementLine) } as any,
      { getRepository: vi.fn(() => ({ createQueryBuilder: () => qb })) } as any,
      {} as any,
    );

    const exact = await service.candidates('line-1');
    exactParams.push(...currentParams);
    expect(exact.map((c: any) => ({ id: c.id, match_type: c.match_type, date_diff_days: c.date_diff_days }))).toEqual([
      { id: 'c-exact', match_type: 'EXACT', date_diff_days: 0 },
    ]);
    expect(currentConditions).toContain('entry.posting_date = statement_line.transaction_date');

    currentConditions = [];
    currentParams = [];
    const tolerated = await service.candidates('line-1', 3);
    toleranceConditions.push(...currentConditions);
    toleranceParams.push(...currentParams);
    expect(tolerated.map((c: any) => ({ id: c.id, match_type: c.match_type, date_diff_days: c.date_diff_days }))).toEqual([
      { id: 'c-exact', match_type: 'EXACT', date_diff_days: 0 },
      { id: 'c-lag', match_type: 'TOLERANCE', date_diff_days: 2 },
    ]);
    expect(toleranceConditions).toContain('entry.posting_date >= :minDate');
    expect(toleranceParams).toContainEqual({ minDate: '2026-04-07' });
    expect(toleranceParams).toContainEqual({ maxDate: '2026-04-13' });
  });

  it('rejects candidates search for reconciled statements or invalid toleranceDays', async () => {
    const reconciledService = new BankReconciliationService(
      {} as any,
      {} as any,
      { findOne: vi.fn(async () => ({ id: 'l1', status: BankStatementLineStatus.UNMATCHED, statement: { status: BankStatementStatus.RECONCILED, bank_account: { is_active: true } } })) } as any,
      {} as any,
      {} as any,
    );
    await expect(reconciledService.candidates('l1', 4)).rejects.toThrow('Tolerance days must be an integer between 0 and 3');
    await expect(reconciledService.candidates('l1', 0)).rejects.toThrow('Reconciled bank statements cannot be modified');
  });

  it('rejects off-date match unless allowDateTolerance=true within ±3 days, and still rejects >3 days', async () => {
    const offByTwoDays = {
      line: { id: 'line-1', statement_id: 'statement-1', transaction_date: '2026-04-10', debit: 0, credit: 50, status: BankStatementLineStatus.UNMATCHED, matched_journal_line_id: null, matched_at: null },
      journalLine: { id: 'jl-1', account_id: 'ledger-1', debit: 50, credit: 0, journal_entry: { status: JournalStatus.POSTED, posting_date: '2026-04-12' } },
    };
    await expect(makeHarness(offByTwoDays).service.match('line-1', 'jl-1', false)).rejects.toThrow('Transaction date does not match statement line date');
    await expect(makeHarness(offByTwoDays).service.match('line-1', 'jl-1', true)).resolves.toMatchObject({ id: 'statement-1' });

    const offByFourDays = {
      line: { id: 'line-1', statement_id: 'statement-1', transaction_date: '2026-04-10', debit: 0, credit: 50, status: BankStatementLineStatus.UNMATCHED, matched_journal_line_id: null, matched_at: null },
      journalLine: { id: 'jl-1', account_id: 'ledger-1', debit: 50, credit: 0, journal_entry: { status: JournalStatus.POSTED, posting_date: '2026-04-14' } },
    };
    await expect(makeHarness(offByFourDays).service.match('line-1', 'jl-1', true)).rejects.toThrow('Posting date must be within ±3 days of the statement date');
  });

  it('normalizes DD/MM/YYYY and DD-MM-YYYY dates and computes min/max period dates for descending CSVs', async () => {
    let savedStatement: any = null;
    const savedLines: any[] = [];
    const manager: any = {
      create: (_entity: any, payload: any) => ({ id: 'stmt-1', ...payload }),
      save: vi.fn(async (target: any) => {
        if (Array.isArray(target)) savedLines.push(...target);
        else savedStatement = target;
        return target;
      }),
      getRepository: () => ({
        findOne: vi.fn(async () => ({ id: 'stmt-1', ...savedStatement, lines: savedLines })),
      }),
    };
    const service = new BankReconciliationService(
      { findOne: vi.fn(async () => ({ id: 'bank-1', account_type: CashBankAccountType.CURRENT_ACCOUNT, is_active: true })) } as any,
      { findOne: vi.fn(async () => ({ id: 'stmt-1', ...savedStatement, lines: savedLines })) } as any,
      {} as any,
      { transaction: vi.fn(async (cb: any) => cb(manager)) } as any,
      {} as any,
    );

    const preview = await service.previewCsv(
      'Date,Description,Debit,Credit\n05/04/2026,UPI PAYMENT,100,0\n01-04-2026,NEFT RECEIPT,0,500',
    );
    expect(preview.rows.map((r: any) => r.date)).toEqual(['2026-04-05', '2026-04-01']);

    await service.importCsv(
      'bank-1',
      'Date,Description,Debit,Credit\n05/04/2026,UPI PAYMENT,100,0\n01-04-2026,NEFT RECEIPT,0,500',
      'user-1',
      10000,
      10400,
    );
    expect(savedStatement.period_start.toISOString().slice(0, 10)).toBe('2026-04-01');
    expect(savedStatement.period_end.toISOString().slice(0, 10)).toBe('2026-04-05');
  });

  it('rejects invalid calendar dates, >2 decimal places, intra-CSV duplicates, and CASH account CSV imports', async () => {
    const accountsRepo = {
      findOne: vi.fn(async () => ({ id: 'cash-1', account_type: CashBankAccountType.CASH, is_active: true })),
    };
    const service = new BankReconciliationService(
      accountsRepo as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await expect(service.previewCsv('Date,Description,Debit,Credit\n2026-02-30,BAD DATE,100,0')).rejects.toThrow(
      'date is not a valid calendar date',
    );
    await expect(service.previewCsv('Date,Description,Debit,Credit\n2026-04-01,BAD MONEY,100.123,0')).rejects.toThrow(
      'cannot have more than 2 decimal places',
    );
    await expect(service.importCsv('cash-1', 'Date,Description,Debit,Credit\n2026-04-01,X,100,0', 'user-1', 0, -100)).rejects.toThrow(
      'Bank statements can only be imported for bank accounts',
    );

    accountsRepo.findOne.mockResolvedValue({ id: 'bank-1', account_type: CashBankAccountType.CURRENT_ACCOUNT, is_active: true });
    await expect(
      service.importCsv(
        'bank-1',
        'Date,Description,Debit,Credit\n2026-04-01,DUPLICATE LINE,100,0\n2026-04-01,DUPLICATE LINE,100,0',
        'user-1',
        1000,
        800,
      ),
    ).rejects.toThrow('Duplicate statement line detected within CSV import');
  });
});
