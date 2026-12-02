import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { JournalStatus } from '../../shared/enums/journal-status.enum';
import { ReportsService } from './reports.service';

describe('ReportsService.getProfitLoss', () => {
  type QueryCondition = {
    expression: string;
    parameters?: Record<string, unknown>;
  };
  type Query = {
    conditions: QueryCondition[];
    selections: string[];
  };
  type QueryBuilder = {
    leftJoin: (relation: string, alias?: string) => QueryBuilder;
    where: (expression: string, parameters?: Record<string, unknown>) => QueryBuilder;
    andWhere: (expression: string, parameters?: Record<string, unknown>) => QueryBuilder;
    select: (expression: string, alias?: string) => QueryBuilder;
    getRawOne: () => Promise<Record<string, string>>;
  };

  function createHarness() {
    const queries: Query[] = [];
    const results: Record<string, string>[] = [
      { net: '1250' },
      { net: '400' },
    ];
    let resultIndex = 0;

    const createQueryBuilder = vi.fn(() => {
      const query: Query = { conditions: [], selections: [] };
      queries.push(query);

      let queryBuilder: QueryBuilder;
      queryBuilder = {
        leftJoin: () => queryBuilder,
        where: (expression, parameters) => {
          query.conditions.push({
            expression,
            ...(parameters ? { parameters } : {}),
          });
          return queryBuilder;
        },
        andWhere: (expression, parameters) => {
          query.conditions.push({
            expression,
            ...(parameters ? { parameters } : {}),
          });
          return queryBuilder;
        },
        select: (expression) => {
          query.selections.push(expression);
          return queryBuilder;
        },
        getRawOne: async () => results[resultIndex++] ?? {},
      };
      return queryBuilder;
    });

    const coaRepository = {
      find: vi.fn(async (options: { where?: { account_type?: string } }) => {
        if (options.where?.account_type === 'INCOME') {
          return [{ id: 'income-account', code: '4000', name: 'Sales' }];
        }
        if (options.where?.account_type === 'EXPENSE') {
          return [{ id: 'expense-account', code: '5000', name: 'Rent' }];
        }
        return [];
      }),
    };
    const service = new ReportsService(
      coaRepository as never,
      { createQueryBuilder } as never,
    );

    return { service, coaRepository, queries };
  }

  it('accepts valid date bounds and preserves inclusive filters and calculations', async () => {
    const { service, queries } = createHarness();

    const result = await service.getProfitLoss('2026-04-01', '2027-03-31');

    expect(queries).toHaveLength(2);
    for (const query of queries) {
      expect(query.conditions).toContainEqual({
        expression: 'entry.status = :status',
        parameters: { status: JournalStatus.POSTED },
      });
      expect(query.conditions).toContainEqual({
        expression: 'entry.posting_date >= :startDate',
        parameters: { startDate: '2026-04-01' },
      });
      expect(query.conditions).toContainEqual({
        expression: 'entry.posting_date <= :endDate',
        parameters: { endDate: '2027-03-31' },
      });
    }
    expect(queries[0]?.selections).toEqual([
      'SUM(line.credit - line.debit)',
    ]);
    expect(queries[1]?.selections).toEqual([
      'SUM(line.debit - line.credit)',
    ]);
    expect(result).toEqual({
      period: { startDate: '2026-04-01', endDate: '2027-03-31' },
      income: {
        accounts: [{ code: '4000', name: 'Sales', amount: 1250 }],
        total_income: 1250,
      },
      expenses: {
        accounts: [{ code: '5000', name: 'Rent', amount: 400 }],
        total_expense: 400,
      },
      net_profit: 850,
    });
  });

  it('accepts both dates omitted and preserves the existing unbounded behavior', async () => {
    const { service, queries } = createHarness();

    const result = await service.getProfitLoss();

    expect(queries).toHaveLength(2);
    for (const query of queries) {
      expect(query.conditions).toContainEqual({
        expression: 'entry.status = :status',
        parameters: { status: JournalStatus.POSTED },
      });
      expect(query.conditions.some(({ expression }) =>
        expression.includes('posting_date'),
      )).toBe(false);
    }
    expect(result.period.startDate).toBe('Start of FY');
    expect(result.period.endDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(result.income.total_income).toBe(1250);
    expect(result.expenses.total_expense).toBe(400);
    expect(result.net_profit).toBe(850);
  });

  it('rejects startDate without endDate', async () => {
    const { service, coaRepository } = createHarness();

    await expect(service.getProfitLoss('2026-04-01')).rejects.toThrow(
      BadRequestException,
    );
    expect(coaRepository.find).not.toHaveBeenCalled();
  });

  it('rejects endDate without startDate', async () => {
    const { service, coaRepository } = createHarness();

    await expect(
      service.getProfitLoss(undefined, '2027-03-31'),
    ).rejects.toThrow(BadRequestException);
    expect(coaRepository.find).not.toHaveBeenCalled();
  });

  it('rejects malformed date formats', async () => {
    const { service } = createHarness();

    await expect(
      service.getProfitLoss('2026/04/01', '2027-03-31'),
    ).rejects.toThrow(
      'startDate must be a valid calendar date in YYYY-MM-DD format',
    );
  });

  it('rejects impossible calendar dates', async () => {
    const { service } = createHarness();

    await expect(
      service.getProfitLoss('2026-02-30', '2026-03-31'),
    ).rejects.toThrow(
      'startDate must be a valid calendar date in YYYY-MM-DD format',
    );
  });

  it('rejects startDate later than endDate', async () => {
    const { service } = createHarness();

    await expect(
      service.getProfitLoss('2027-04-01', '2027-03-31'),
    ).rejects.toThrow('startDate cannot be after endDate');
  });
});
