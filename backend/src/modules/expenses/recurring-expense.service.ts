import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DataSource, LessThanOrEqual } from 'typeorm';

import { Expense, RecurringFrequency } from './entities/expense.entity';
import { ExpenseStatus } from '../../shared/enums/expense-status.enum';
import { ExpenseType } from '../../shared/enums/expense-type.enum';
import { generateDraftNumber } from '../../shared/utils/draft-number.util';
import { FinancialYear } from '../company/entities/financial-year.entity';
import { FinancialYearStatus } from '../../shared/enums/financial-year-status.enum';

@Injectable()
export class RecurringExpenseService {
  private readonly logger = new Logger(RecurringExpenseService.name);

  constructor(private readonly dataSource: DataSource) {}

  private dateOnly(value: Date | string): Date {
    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
      throw new Error('Invalid recurring expense date');
    }

    return new Date(
      Date.UTC(
        date.getUTCFullYear(),
        date.getUTCMonth(),
        date.getUTCDate(),
      ),
    );
  }

  private dateKey(value: Date): string {
    return value.toISOString().slice(0, 10).replace(/-/g, '');
  }

  private getNextDate(
    current: Date,
    frequency: RecurringFrequency,
  ): Date {
    const year = current.getUTCFullYear();
    const month = current.getUTCMonth();
    const day = current.getUTCDate();

    switch (frequency) {
      case RecurringFrequency.DAILY:
        return new Date(Date.UTC(year, month, day + 1));

      case RecurringFrequency.WEEKLY:
        return new Date(Date.UTC(year, month, day + 7));

      case RecurringFrequency.MONTHLY:
        return this.addMonthsClamped(current, 1);

      case RecurringFrequency.QUARTERLY:
        return this.addMonthsClamped(current, 3);

      case RecurringFrequency.YEARLY:
        return this.addMonthsClamped(current, 12);

      default:
        throw new Error('Unsupported recurring frequency');
    }
  }

  private addMonthsClamped(current: Date, months: number): Date {
    const year = current.getUTCFullYear();
    const month = current.getUTCMonth();
    const day = current.getUTCDate();

    const firstDay = new Date(Date.UTC(year, month + months, 1));
    const lastDay = new Date(
      Date.UTC(
        firstDay.getUTCFullYear(),
        firstDay.getUTCMonth() + 1,
        0,
      ),
    ).getUTCDate();

    return new Date(
      Date.UTC(
        firstDay.getUTCFullYear(),
        firstDay.getUTCMonth(),
        Math.min(day, lastDay),
      ),
    );
  }

  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async generateRecurringDrafts(): Promise<void> {
    const now = new Date();
    const today = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate(),
      ),
    );

    await this.dataSource.transaction(async (manager) => {
      const templates = await manager.find(Expense, {
        where: {
          expense_type: ExpenseType.RECURRING,
          status: ExpenseStatus.DRAFT,
          next_recurring_date: LessThanOrEqual(today),
        },
        lock: { mode: 'pessimistic_write' },
      });

      for (const template of templates) {
        if (!template.recurring_frequency || !template.next_recurring_date) {
          this.logger.warn(
            `Skipping recurring expense ${template.id}: frequency or next date is missing`,
          );
          continue;
        }

        const dueDate = this.dateOnly(template.next_recurring_date);
        const endDate = template.recurring_end_date
          ? this.dateOnly(template.recurring_end_date)
          : null;

        const financialYear = await manager.findOne(FinancialYear, {
          where: { id: template.financial_year_id },
        });

        // Do not create a draft dated in a closed or unrelated financial year.
        // Leave the template due so an accountant can correct/configure the
        // financial year without losing an occurrence.
        if (
          !financialYear ||
          financialYear.status !== FinancialYearStatus.ACTIVE ||
          dueDate < this.dateOnly(financialYear.start_date) ||
          dueDate > this.dateOnly(financialYear.end_date)
        ) {
          this.logger.warn(
            `Skipping recurring expense ${template.expense_number}: due date is outside its active financial year`,
          );
          continue;
        }

        if (endDate && dueDate.getTime() > endDate.getTime()) {
          template.next_recurring_date = null;
          await manager.save(template);
          continue;
        }

        const nextDate = this.getNextDate(
          dueDate,
          template.recurring_frequency,
        );

        const generatedType = template.employee_id
          ? ExpenseType.REIMBURSEMENT
          : template.payment_account_id
            ? ExpenseType.CASH_BANK
            : ExpenseType.CREDIT;

        // Deterministic per template + occurrence date: retries cannot create
        // a second draft for the same scheduled occurrence.
        const templateKey = template.id.replace(/-/g, '').slice(0, 12);
        const generatedNumber =
          `EXP-REC-${templateKey}-${this.dateKey(dueDate)}`;

        const existingOccurrence = await manager.findOne(Expense, {
          where: { expense_number: generatedNumber },
        });

        if (!existingOccurrence) {
          const generated = manager.create(Expense, {
            expense_number: generatedNumber,
            draft_number: await generateDraftNumber(manager),
            category_id: template.category_id,
            vendor_id: template.vendor_id,
            employee_id: template.employee_id,
            description: template.description,
            expense_date: dueDate,
            taxable_amount: template.taxable_amount,
            cgst_amount: template.cgst_amount,
            sgst_amount: template.sgst_amount,
            igst_amount: template.igst_amount,
            total_amount: template.total_amount,
            payment_account_id: template.payment_account_id,
            payment_mode: template.payment_mode,
            bill_number: null,
            attachment_path: template.attachment_path,
            remarks:
              `Automatically generated from recurring expense ${template.expense_number}`,
            expense_type: generatedType,
            status: ExpenseStatus.DRAFT,
            recurring_frequency: null,
            next_recurring_date: null,
            recurring_end_date: null,
            is_fixed_asset: false,
            fixed_asset_account_id: null,
            journal_entry_id: null,
            financial_year_id: template.financial_year_id,
            created_by_id: template.created_by_id,
          });

          await manager.save(generated);

          this.logger.log(
            `Generated recurring expense ${generated.expense_number} from ${template.expense_number}`,
          );
        } else {
          this.logger.warn(
            `Recurring occurrence ${generatedNumber} already exists; advancing template without duplicating it`,
          );
        }

        template.next_recurring_date =
          endDate && nextDate.getTime() > endDate.getTime()
            ? null
            : nextDate;

        await manager.save(template);
      }
    });
  }
}
