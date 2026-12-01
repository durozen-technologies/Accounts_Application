
import {
  Entity,
  Column,
  ManyToOne,
  JoinColumn,
} from 'typeorm';

import { BaseEntity } from '../../../shared/entities/base.entity';
import { Expense } from './expense.entity';
import { CashBankAccount } from '../../cash-bank/entities/cash-bank-account.entity';
import { JournalEntry } from '../../accounting/entities/journal-entry.entity';
import { User } from '../../users/entities/user.entity';
import { PaymentMode } from '../../../shared/enums/payment-mode.enum';
import { PaymentStatus } from '../../../shared/enums/payment-status.enum';

@Entity('expense_payments')
export class ExpensePayment extends BaseEntity {
  @Column({ unique: true })
  payment_number: string;

  @Column({ type: 'uuid' })
  expense_id: string;

  @Column({ type: 'date' })
  payment_date: Date;

  @Column('numeric', { precision: 18, scale: 2 })
  amount: number;

  @Column({ type: 'uuid' })
  payment_account_id: string;

  @Column({
    type: 'enum',
    enum: PaymentMode,
    enumName: 'expenses_payment_mode_enum',
    nullable: true,
  })
  payment_mode: PaymentMode | null;

  @Column({ type: 'uuid', nullable: true })
  journal_entry_id: string | null;

  @Column({
    type: 'enum',
    enum: PaymentStatus,
    enumName: 'expense_payments_payment_status_enum',
    default: PaymentStatus.POSTED,
  })
  payment_status: PaymentStatus;

  @Column({ type: 'varchar', nullable: true, unique: true })
  idempotency_key: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  request_hash: string | null;

  @Column({ type: 'jsonb', nullable: true })
  response_snapshot: Record<string, unknown> | null;

  @Column({ type: 'text', nullable: true })
  reversal_reason: string | null;

  @Column({ type: 'timestamp', nullable: true })
  reversed_at: Date | null;

  @Column({ type: 'uuid', nullable: true })
  reversed_by_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  reversal_journal_entry_id: string | null;

  @Column({ type: 'uuid' })
  created_by_id: string;

  @ManyToOne(() => Expense)
  @JoinColumn({ name: 'expense_id' })
  expense: Expense;

  @ManyToOne(() => CashBankAccount)
  @JoinColumn({ name: 'payment_account_id' })
  payment_account: CashBankAccount;

  @ManyToOne(() => JournalEntry, { nullable: true })
  @JoinColumn({ name: 'journal_entry_id' })
  journal_entry: JournalEntry | null;

  @ManyToOne(() => JournalEntry, { nullable: true })
  @JoinColumn({ name: 'reversal_journal_entry_id' })
  reversal_journal_entry: JournalEntry | null;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'created_by_id' })
  created_by: User;

  @ManyToOne(() => User, { nullable: true })
  @JoinColumn({ name: 'reversed_by_id' })
  reversed_by: User | null;
}
