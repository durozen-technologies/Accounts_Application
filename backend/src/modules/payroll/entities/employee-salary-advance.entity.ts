import { Entity, Column, ManyToOne, JoinColumn } from 'typeorm';
import { BaseEntity } from '../../../shared/entities/base.entity';
import { Employee } from '../../employees/entities/employee.entity';
import { User } from '../../users/entities/user.entity';
import { SalaryAdvanceStatus } from '../salary-advance-status.enum';

@Entity('employee_salary_advances')
export class EmployeeSalaryAdvance extends BaseEntity {
  @Column({ type: 'uuid' })
  employee_id: string;

  @Column('numeric', { precision: 18, scale: 2 })
  advance_amount: number;

  @Column('text')
  reason: string;

  @Column({ type: 'date' })
  request_date: Date;

  @Column({ type: 'varchar', length: 7 })
  recovery_start_month: string;

  @Column('numeric', { precision: 18, scale: 2 })
  monthly_recovery_amount: number;

  @Column({ type: 'int' })
  number_of_instalments: number;

  @Column({ type: 'varchar', length: 7 })
  expected_final_recovery_month: string;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  recovered_amount: number;

  @Column('numeric', { precision: 18, scale: 2 })
  outstanding_balance: number;

  @Column({
    type: 'enum',
    enum: SalaryAdvanceStatus,
    default: SalaryAdvanceStatus.PENDING_APPROVAL,
  })
  status: SalaryAdvanceStatus;

  @Column({ type: 'uuid', nullable: true })
  approved_by_id: string | null;

  @Column({ type: 'timestamp', nullable: true })
  approved_at: Date | null;

  @Column({ type: 'uuid', nullable: true })
  rejected_by_id: string | null;

  @Column({ type: 'timestamp', nullable: true })
  rejected_at: Date | null;

  @ManyToOne(() => Employee, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'employee_id' })
  employee: Employee;

  @ManyToOne(() => User, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'approved_by_id' })
  approved_by: User | null;

  @ManyToOne(() => User, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'rejected_by_id' })
  rejected_by: User | null;
}
