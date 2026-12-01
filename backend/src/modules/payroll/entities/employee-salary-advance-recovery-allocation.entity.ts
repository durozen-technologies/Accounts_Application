import { Entity, Column, ManyToOne, JoinColumn, Unique } from 'typeorm';
import { BaseEntity } from '../../../shared/entities/base.entity';
import { PayrollItem } from './payroll-item.entity';
import { PayrollRun } from './payroll-run.entity';
import { EmployeeSalaryAdvance } from './employee-salary-advance.entity';

@Entity('employee_salary_advance_recovery_allocations')
@Unique('UQ_salary_advance_recovery_run_advance', [
  'payroll_run_id',
  'employee_salary_advance_id',
])
export class EmployeeSalaryAdvanceRecoveryAllocation extends BaseEntity {
  @Column({ type: 'uuid' })
  payroll_item_id: string;

  @Column({ type: 'uuid' })
  payroll_run_id: string;

  @Column({ type: 'uuid' })
  employee_salary_advance_id: string;

  @Column('numeric', { precision: 18, scale: 2 })
  amount: number;

  @ManyToOne(() => PayrollItem, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'payroll_item_id' })
  payroll_item: PayrollItem;

  @ManyToOne(() => PayrollRun, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'payroll_run_id' })
  payroll_run: PayrollRun;

  @ManyToOne(() => EmployeeSalaryAdvance, {
    nullable: false,
    onDelete: 'RESTRICT',
  })
  @JoinColumn({ name: 'employee_salary_advance_id' })
  employee_salary_advance: EmployeeSalaryAdvance;
}
