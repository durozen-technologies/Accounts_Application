import { describe, expect, it } from 'vitest';
import { FinancialYearsService } from './financial-years.service';
import { AccountType } from '../../shared/enums/account-type.enum';
import { FinancialYearStatus } from '../../shared/enums/financial-year-status.enum';
import { JournalStatus } from '../../shared/enums/journal-status.enum';

function createService() {
  return new FinancialYearsService({} as any, {} as any, {} as any);
}

const financialYear = {
  id: 'fy-1',
  start_date: new Date('2025-04-01'),
  end_date: new Date('2026-03-31'),
  status: FinancialYearStatus.ACTIVE,
};

function journal(overrides: any = {}) {
  return {
    id: 'journal-1',
    entry_number: 'JRN/2026/00001',
    status: JournalStatus.REVERSED,
    posting_date: new Date('2026-03-30'),
    financial_year_id: financialYear.id,
    reversed_by_id: 'reversal-1',
    reversal_of_id: null,
    lines: [
      { account_id: 'cash', debit: 100, credit: 0 },
      { account_id: 'revenue', debit: 0, credit: 100 },
    ],
    ...overrides,
  };
}

function integrityManager(journals: any[], years: any[] = [financialYear]) {
  return {
    getRepository: (entity: any) => entity.name === 'FinancialYear'
      ? { find: async () => years }
      : { find: async () => journals },
  } as any;
}

describe('FinancialYearsService reversal integrity', () => {
  it('allows a correctly linked posted reversal during closing validation', async () => {
    const original = journal();
    const reversal = {
      id: 'reversal-1',
      entry_number: 'REV/2026/00002',
      status: JournalStatus.POSTED,
      posting_date: new Date('2026-03-31'),
      financial_year_id: financialYear.id,
      reversed_by_id: null,
      reversal_of_id: original.id,
      lines: [
        { account_id: 'cash', debit: 0, credit: 100 },
        { account_id: 'revenue', debit: 100, credit: 0 },
      ],
    };
    const service = createService();

    await expect((service as any).verifyReversalIntegrity(integrityManager([original, reversal])))
      .resolves.toBeUndefined();
  });

  it('rejects a reversed original with no reversal', async () => {
    const service = createService();

    await expect((service as any).verifyReversalIntegrity(integrityManager([journal()])))
      .rejects.toThrow('must have exactly one valid reversal');
  });

  it('rejects orphaned and incorrectly linked reversal journals', async () => {
    const service = createService();
    const orphan = {
      id: 'orphan',
      entry_number: 'REV/2026/00003',
      status: JournalStatus.POSTED,
      posting_date: new Date('2026-03-31'),
      financial_year_id: financialYear.id,
      reversal_of_id: 'missing-original',
      lines: [],
    };

    await expect((service as any).verifyReversalIntegrity(integrityManager([orphan])))
      .rejects.toThrow('invalid original journal link');
  });

  it('rejects reversal lines with incorrect debit and credit amounts', async () => {
    const original = journal();
    const reversal = {
      id: 'reversal-1',
      entry_number: 'REV/2026/00002',
      status: JournalStatus.POSTED,
      posting_date: new Date('2026-03-31'),
      financial_year_id: financialYear.id,
      reversed_by_id: null,
      reversal_of_id: original.id,
      lines: [
        { account_id: 'cash', debit: 0, credit: 99 },
        { account_id: 'revenue', debit: 100, credit: 0 },
      ],
    };
    const service = createService();

    await expect((service as any).verifyReversalIntegrity(integrityManager([original, reversal])))
      .rejects.toThrow('Reversal amounts or accounts do not match');
  });

  it('rejects a posted journal outside its assigned financial year', async () => {
    const service = createService();
    const outside = {
      ...journal(),
      id: 'posted-outside',
      status: JournalStatus.POSTED,
      posting_date: new Date('2026-04-01'),
      reversed_by_id: null,
      reversal_of_id: null,
    };

    await expect((service as any).verifyReversalIntegrity(integrityManager([outside])))
      .rejects.toThrow('posting date outside its assigned financial year');
  });
});

describe('FinancialYearsService closing calculations', () => {
  const accounts: any[] = [
    { id: 'asset', account_type: AccountType.ASSET },
    { id: 'liability', account_type: AccountType.LIABILITY },
    { id: 'equity', account_type: AccountType.EQUITY },
    { id: 'income', account_type: AccountType.INCOME },
    { id: 'expense', account_type: AccountType.EXPENSE },
    { id: 'retained', account_type: AccountType.EQUITY },
  ];
  const retained = accounts[5];

  it('closes income and expense accounts and transfers profit to retained earnings', () => {
    const service = createService();
    const balances = new Map([
      ['income', { debit: 0, credit: 10000 }],
      ['expense', { debit: 4000, credit: 0 }],
    ]);

    const result = (service as any).buildClosingLines(accounts, balances, retained);

    expect(result.netProfit).toBe(6000);
    expect(result.lines).toEqual([
      { account_id: 'income', debit: 100, credit: 0 },
      { account_id: 'expense', debit: 0, credit: 40 },
      { account_id: 'retained', debit: 0, credit: 60 },
    ]);
  });

  it('transfers a loss to retained earnings with the opposite direction', () => {
    const service = createService();
    const balances = new Map([
      ['income', { debit: 0, credit: 4000 }],
      ['expense', { debit: 10000, credit: 0 }],
    ]);

    const result = (service as any).buildClosingLines(accounts, balances, retained);

    expect(result.netProfit).toBe(-6000);
    expect(result.lines[2]).toEqual({ account_id: 'retained', debit: 60, credit: 0 });
  });

  it('carries asset, liability, equity and retained earnings balances into opening lines', () => {
    const service = createService();
    const balances = new Map([
      ['asset', { debit: 5000, credit: 0 }],
      ['liability', { debit: 0, credit: 2000 }],
      ['equity', { debit: 0, credit: 1000 }],
      ['retained', { debit: 0, credit: 500 }],
    ]);

    const lines = (service as any).buildOpeningLines(accounts, balances, retained, 1500);

    expect(lines).toEqual([
      { account_id: 'asset', debit: 50, credit: 0 },
      { account_id: 'liability', debit: 0, credit: 20 },
      { account_id: 'equity', debit: 0, credit: 10 },
      { account_id: 'retained', debit: 0, credit: 20 },
    ]);
    expect(lines.reduce((sum: number, line: any) => sum + line.debit, 0)).toBe(50);
    expect(lines.reduce((sum: number, line: any) => sum + line.credit, 0)).toBe(50);
  });
});
