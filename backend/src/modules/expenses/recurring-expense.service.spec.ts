import { describe, expect, it, vi } from 'vitest';

import { RecurringExpenseService } from './recurring-expense.service';
import { ExpenseType } from '../../shared/enums/expense-type.enum';
import { ExpenseStatus } from '../../shared/enums/expense-status.enum';
import { FinancialYearStatus } from '../../shared/enums/financial-year-status.enum';

function createService() {
  return new RecurringExpenseService({} as any);
}

describe('RecurringExpenseService date rules', () => {
  it('clamps monthly occurrences to the last day of shorter months', () => {
    const service = createService();

    expect((service as any).getNextDate(new Date('2025-01-31'), 'MONTHLY'))
      .toEqual(new Date('2025-02-28'));
    expect((service as any).getNextDate(new Date('2024-01-31'), 'MONTHLY'))
      .toEqual(new Date('2024-02-29'));
  });

  it('handles quarterly and yearly leap-year transitions', () => {
    const service = createService();

    expect((service as any).getNextDate(new Date('2024-02-29'), 'YEARLY'))
      .toEqual(new Date('2025-02-28'));
    expect((service as any).getNextDate(new Date('2024-01-31'), 'QUARTERLY'))
      .toEqual(new Date('2024-04-30'));
  });
});

describe('RecurringExpenseService generation safety', () => {
  const createTemplate = () => ({
    id: 'template-1',
    expense_number: 'EXP/2026/0001',
    category_id: 'category-1',
    vendor_id: null,
    employee_id: null,
    description: 'Monthly hosting',
    expense_date: new Date('2026-04-01'),
    taxable_amount: 100,
    cgst_amount: 0,
    sgst_amount: 0,
    igst_amount: 0,
    total_amount: 100,
    payment_account_id: 'cash-1',
    payment_mode: null,
    attachment_path: null,
    recurring_frequency: 'MONTHLY',
    next_recurring_date: new Date('2026-04-30'),
    recurring_end_date: new Date('2026-06-30'),
    is_fixed_asset: false,
    fixed_asset_account_id: null,
    journal_entry_id: null,
    financial_year_id: 'fy-1',
    created_by_id: 'user-1',
    expense_type: ExpenseType.RECURRING,
    status: ExpenseStatus.DRAFT,
  } as any);

  function manager(overrides: any = {}) {
    const template = createTemplate();
    const saved: any[] = [];
    return {
      saved,
      template,
      query: vi.fn(async () => []),
      count: vi.fn(async () => 0),
      find: vi.fn(async () => [template]),
      findOne: vi.fn(async (_entity: any, options: any) => {
        if (options?.where?.id === 'fy-1') {
          return {
            id: 'fy-1',
            start_date: new Date('2026-04-01'),
            end_date: new Date('2027-03-31'),
            status: FinancialYearStatus.ACTIVE,
          };
        }
        return overrides.existing ?? null;
      }),
      create: vi.fn((_entity: any, value: any) => value),
      save: vi.fn(async (value: any) => {
        saved.push(value);
        return value;
      }),
    } as any;
  }

  it('generates a draft occurrence and advances the template only after save', async () => {
    const txManager = manager();
    const dataSource = {
      transaction: vi.fn(async (callback: any) => callback(txManager)),
    };
    const service = new RecurringExpenseService(dataSource as any);

    await service.generateRecurringDrafts();

    expect(txManager.create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      expense_number: 'EXP-REC-template1-20260430',
      status: ExpenseStatus.DRAFT,
      expense_type: ExpenseType.CASH_BANK,
    }));
    expect(txManager.save).toHaveBeenCalledTimes(2);
    expect(txManager.template.next_recurring_date).toEqual(new Date('2026-05-30'));
  });

  it('does not advance a template whose financial year is closed', async () => {
    const txManager = manager();
    txManager.findOne = vi.fn(async () => ({
      id: 'fy-1',
      start_date: new Date('2026-04-01'),
      end_date: new Date('2027-03-31'),
      status: FinancialYearStatus.CLOSED,
    }));
    const dataSource = {
      transaction: vi.fn(async (callback: any) => callback(txManager)),
    };
    const service = new RecurringExpenseService(dataSource as any);

    await service.generateRecurringDrafts();

    expect(txManager.create).not.toHaveBeenCalled();
    expect(txManager.save).not.toHaveBeenCalled();
  });

  it('does not duplicate an existing occurrence but still advances the template', async () => {
    const txManager = manager({ existing: { id: 'occurrence-1' } });
    const dataSource = {
      transaction: vi.fn(async (callback: any) => callback(txManager)),
    };
    const service = new RecurringExpenseService(dataSource as any);

    await service.generateRecurringDrafts();

    expect(txManager.create).not.toHaveBeenCalled();
    expect(txManager.save).toHaveBeenCalledTimes(1);
    expect(txManager.template.next_recurring_date).toEqual(new Date('2026-05-30'));
  });
});
