import { Entity, Column, Unique } from 'typeorm';
import { BaseEntity } from '../../../shared/entities/base.entity';
import { EmployeeStatus } from '../../../shared/enums/employee-status.enum';

@Entity('employees')
@Unique('UQ_employees_employee_id', ['employee_id'])
export class Employee extends BaseEntity {
  @Column({ unique: true })
  employee_code: string;

  @Column({ nullable: true })
  employee_id: string | null;

  @Column()
  name: string;

  @Column()
  department: string;

  @Column()
  designation: string;

  @Column({ type: 'date' })
  joining_date: Date;

  @Column({ type: 'enum', enum: EmployeeStatus })
  status: EmployeeStatus;

  @Column({ type: 'boolean', default: false })
  employment_history_complete: boolean;

  @Column({ type: 'date', nullable: true })
  termination_effective_date: Date | null;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  basic_salary: number;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  hra: number;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  allowances: number;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  incentives: number;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  deductions: number;

  @Column({ nullable: true })
  pan: string;

  @Column({ nullable: true })
  uan: string;

  @Column({ nullable: true })
  esi_number: string;

  @Column({ nullable: true })
  bank_name: string;

  @Column({ nullable: true })
  bank_account_number: string;

  @Column({ nullable: true })
  bank_ifsc: string;
}
