import { Column, Entity, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../../shared/entities/base.entity';
import { Employee } from './employee.entity';
import { InactivePeriodType } from '../inactive-period-type.enum';

@Entity('employee_inactive_periods')
export class EmployeeInactivePeriod extends BaseEntity {
  @Column({ type: 'uuid' })
  employee_id: string;

  @Column({ type: 'date' })
  inactive_from: Date;

  @Column({ type: 'date', nullable: true })
  inactive_to: Date | null;

  @Column({ type: 'date', nullable: true })
  reactivation_date: Date | null;

  @Column({ type: 'enum', enum: InactivePeriodType })
  inactive_type: InactivePeriodType;

  @Column({ type: 'text' })
  reason: string;

  @Column({ type: 'uuid', nullable: true })
  created_by_id: string | null;

  @ManyToOne(() => Employee, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'employee_id' })
  employee: Employee;
}
