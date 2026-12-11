import { Entity, Column, ManyToOne, JoinColumn, Unique } from 'typeorm';
import { BaseEntity } from '../../../shared/entities/base.entity';
import { SalaryPaymentStatus } from '../../../shared/enums/salary-payment-status.enum';
import { PayrollRun } from './payroll-run.entity';
import { Employee } from '../../employees/entities/employee.entity';
import { JournalEntry } from '../../accounting/entities/journal-entry.entity';

@Entity('payroll_items')
@Unique('UQ_payroll_items_run_employee', ['payroll_run_id', 'employee_id'])
export class PayrollItem extends BaseEntity {
  @Column({ type: 'uuid' })
  payroll_run_id: string;

  @Column({ type: 'uuid' })
  employee_id: string;

  @Column({ type: 'uuid', nullable: true })
  posting_journal_entry_id: string | null;

  @Column({ type: 'uuid', nullable: true })
  reversal_journal_entry_id: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  reversed_at: Date | null;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  basic: number;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  hra: number;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  allowances: number;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  incentives: number;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  gross_earnings: number;

  @Column({ type: 'int', nullable: true })
  active_days: number | null;

  @Column({ type: 'int', nullable: true })
  paid_inactive_days: number | null;

  @Column({ type: 'int', nullable: true })
  unpaid_inactive_days: number | null;

  @Column('numeric', { precision: 18, scale: 2, nullable: true })
  unpaid_salary_deduction: number | null;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  pf_deduction: number;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  esi_deduction: number;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  tds_deduction: number;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  other_deductions: number;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  total_deductions: number;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  advance_recovery: number;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  net_pay: number;

  @Column({ type: 'enum', enum: SalaryPaymentStatus, default: SalaryPaymentStatus.PENDING })
  payment_status: SalaryPaymentStatus;

  @Column({ type: 'date', nullable: true })
  payment_date: Date;

  @ManyToOne(() => PayrollRun, (run) => run.items, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'payroll_run_id' })
  payroll_run: PayrollRun;

  @ManyToOne(() => Employee)
  @JoinColumn({ name: 'employee_id' })
  employee: Employee;

  @ManyToOne(() => JournalEntry, { nullable: true })
  @JoinColumn({ name: 'posting_journal_entry_id' })
  posting_journal_entry: JournalEntry | null;

  @ManyToOne(() => JournalEntry, { nullable: true })
  @JoinColumn({ name: 'reversal_journal_entry_id' })
  reversal_journal_entry: JournalEntry | null;
}
