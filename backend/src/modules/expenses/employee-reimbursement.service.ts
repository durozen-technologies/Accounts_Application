import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';

import { AccountingService } from '../accounting/accounting.service';
import { CashBankAccount } from '../cash-bank/entities/cash-bank-account.entity';
import { Expense } from './entities/expense.entity';
import { ExpensePayment } from './entities/expense-payment.entity';

import { ExpenseStatus } from '../../shared/enums/expense-status.enum';
import { ExpenseType } from '../../shared/enums/expense-type.enum';
import { PaymentStatus } from '../../shared/enums/payment-status.enum';
import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';
import { CreateExpensePaymentDto } from './dto/create-expense-payment.dto';

@Injectable()
export class EmployeeReimbursementService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly accountingService: AccountingService,
  ) {}

  private round(value: number): number {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  private async getOutstanding(
    manager: any,
    expense: Expense,
  ): Promise<{ totalPaid: number; outstanding: number }> {
    const result = await manager
      .createQueryBuilder(ExpensePayment, 'payment')
      .select('COALESCE(SUM(payment.amount), 0)', 'total')
      .where('payment.expense_id = :expenseId', { expenseId: expense.id })
      .andWhere('payment.payment_status = :status', {
        status: PaymentStatus.POSTED,
      })
      .getRawOne();

    const totalPaid = this.round(Number(result?.total || 0));
    return {
      totalPaid,
      outstanding: this.round(Number(expense.total_amount) - totalPaid),
    };
  }

  async recordPayment(
    expenseId: string,
    dto: CreateExpensePaymentDto,
    userId: string,
  ) {
    const amount = this.round(Number(dto.amount));
    const paymentDate = new Date(dto.payment_date);

    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Payment amount must be greater than zero');
    }

    if (Number.isNaN(paymentDate.getTime())) {
      throw new BadRequestException('Invalid payment date');
    }

    if (!dto.payment_account_id) {
      throw new BadRequestException('Payment account is required');
    }

    return this.dataSource.transaction(async (manager) => {
      const expense = await manager.findOne(Expense, {
        where: { id: expenseId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!expense) {
        throw new NotFoundException('Expense not found');
      }

      if (
        expense.status !== ExpenseStatus.POSTED ||
        expense.expense_type !== ExpenseType.REIMBURSEMENT
      ) {
        throw new BadRequestException(
          'Only posted employee reimbursement expenses can be paid',
        );
      }

      if (!expense.employee_id) {
        throw new BadRequestException('Employee is required');
      }

      if (!expense.journal_entry_id) {
        throw new BadRequestException(
          'Reimbursement expense has no liability journal',
        );
      }

      const paymentAccount = await manager.findOne(CashBankAccount, {
        where: { id: dto.payment_account_id, is_active: true },
        lock: { mode: 'pessimistic_write' },
      });

      if (!paymentAccount) {
        throw new NotFoundException('Active payment account not found');
      }

      if (!paymentAccount.ledger_account_id) {
        throw new BadRequestException(
          'Payment account has no linked ledger account',
        );
      }

      const bankLedger = await this.accountingService.getAccountById(
        paymentAccount.ledger_account_id,
      );

      if (!bankLedger || !bankLedger.is_active) {
        throw new BadRequestException('Payment ledger is inactive');
      }

      const liability = await this.accountingService.getAccountByCode('2200');

      if (!liability || !liability.is_active) {
        throw new BadRequestException(
          'Employee reimbursement liability account 2200 is not configured',
        );
      }

      const { totalPaid, outstanding } = await this.getOutstanding(
        manager,
        expense,
      );

      if (outstanding <= 0) {
        throw new BadRequestException('Reimbursement is already fully paid');
      }

      if (amount > outstanding) {
        throw new BadRequestException(
          `Payment exceeds outstanding amount ${outstanding.toFixed(2)}`,
        );
      }

      const paymentNumber = `REIMB-${randomUUID()}`;

      const payment = manager.create(ExpensePayment, {
        payment_number: paymentNumber,
        expense_id: expense.id,
        payment_date: paymentDate,
        amount,
        payment_account_id: paymentAccount.id,
        payment_mode: dto.payment_mode || null,
        journal_entry_id: null,
        payment_status: PaymentStatus.POSTED,
        reversal_reason: null,
        reversed_at: null,
        reversed_by_id: null,
        reversal_journal_entry_id: null,
        created_by_id: userId,
      });

      const savedPayment = await manager.save(payment);

      const journal = await this.accountingService.postJournalEntry(
        {
          narration: `Employee reimbursement payment ${savedPayment.payment_number}`,
          posting_date: paymentDate,
          source_type: JournalSourceType.EXPENSE,
          source_id: savedPayment.id,
          financial_year_id: expense.financial_year_id,
          created_by_id: userId,
          idempotency_key: `reimbursement-payment:${savedPayment.id}`,
          lines: [
            { account_id: liability.id, debit: amount, credit: 0 },
            { account_id: bankLedger.id, debit: 0, credit: amount },
          ],
        },
        manager,
      );

      savedPayment.journal_entry_id = journal.id;
      await manager.save(savedPayment);

      paymentAccount.current_balance = this.round(
        Number(paymentAccount.current_balance) - amount,
      );
      await manager.save(paymentAccount);

      const newTotalPaid = this.round(totalPaid + amount);
      const balance = this.round(Number(expense.total_amount) - newTotalPaid);

      return {
        message: 'Employee reimbursement payment recorded successfully',
        payment: savedPayment,
        journal_entry: journal,
        total_paid: newTotalPaid,
        outstanding_balance: Math.max(0, balance),
        payment_status: balance <= 0 ? 'PAID' : 'PARTIALLY_PAID',
      };
    });
  }

  async reversePayment(
    expenseId: string,
    paymentId: string,
    reason: string,
    userId: string,
  ) {
    if (!reason?.trim()) {
      throw new BadRequestException('Reversal reason is required');
    }

    return this.dataSource.transaction(async (manager) => {
      const expense = await manager.findOne(Expense, {
        where: { id: expenseId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!expense) {
        throw new NotFoundException('Expense not found');
      }

      if (
        expense.expense_type !== ExpenseType.REIMBURSEMENT ||
        expense.status !== ExpenseStatus.POSTED
      ) {
        throw new BadRequestException(
          'Only posted reimbursement payments can be reversed',
        );
      }

      const payment = await manager.findOne(ExpensePayment, {
        where: { id: paymentId, expense_id: expenseId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!payment) {
        throw new NotFoundException('Reimbursement payment not found');
      }

      if (payment.payment_status !== PaymentStatus.POSTED) {
        throw new BadRequestException('Only posted payments can be reversed');
      }

      if (!payment.journal_entry_id) {
        throw new BadRequestException('Payment journal entry not found');
      }

      const paymentAccount = await manager.findOne(CashBankAccount, {
        where: { id: payment.payment_account_id },
        lock: { mode: 'pessimistic_write' },
      });

      if (!paymentAccount) {
        throw new NotFoundException('Payment account not found');
      }

      const reversalJournal =
        await this.accountingService.reverseJournalEntry(
          payment.journal_entry_id,
          userId,
          reason.trim(),
          manager,
        );

      paymentAccount.current_balance = this.round(
        Number(paymentAccount.current_balance) + Number(payment.amount),
      );
      await manager.save(paymentAccount);

      payment.payment_status = PaymentStatus.REVERSED;
      payment.reversal_reason = reason.trim();
      payment.reversed_at = new Date();
      payment.reversed_by_id = userId;
      payment.reversal_journal_entry_id = reversalJournal.id;
      await manager.save(payment);

      const { totalPaid, outstanding } = await this.getOutstanding(
        manager,
        expense,
      );

      return {
        message: 'Employee reimbursement payment reversed successfully',
        payment,
        reversal_journal_entry: reversalJournal,
        total_paid: totalPaid,
        outstanding_balance: Math.max(0, outstanding),
        payment_status:
          outstanding <= 0
            ? 'PAID'
            : totalPaid > 0
              ? 'PARTIALLY_PAID'
              : 'UNPAID',
      };
    });
  }
}
