
import { Entity, Column } from 'typeorm';
import { BaseEntity } from '../../../shared/entities/base.entity';
import { Role } from '../../../shared/enums/role.enum';
import { UserStatus } from '../../../shared/enums/user-status.enum';
import { ReversalPage } from '../../../shared/enums/reversal-page.enum';

@Entity('users')
export class User extends BaseEntity {
  @Column()
  name: string;

  @Column({ unique: true })
  email: string;

  @Column()
  password_hash: string;

  @Column({ type: 'enum', enum: Role, default: Role.ACCOUNTANT })
  role: Role;

  @Column({ type: 'enum', enum: UserStatus, default: UserStatus.ACTIVE })
  status: UserStatus;

  @Column({ type: 'timestamp', nullable: true })
  last_login_at: Date | null;

  // Used to invalidate previously issued JWT tokens
  @Column({ type: 'integer', default: 0 })
  token_version: number;

  @Column({
    type: 'jsonb',
    default: {
      JOURNAL_ENTRIES: true,
      INVOICES: false,
      EXPENSES: false,
      RECEIVABLES: false,
      PAYABLES: false,
      VENDOR_BILLS: false,
      EMPLOYEE_PAYROLL: false,
    },
  })
  reversal_page_permissions: Record<ReversalPage, boolean>;

  // Number of consecutive failed login attempts
  // @Column({ type: 'integer', default: 0 })
  // failed_login_attempts: number;

  // Account login lockout expiration time
  // @Column({ type: 'timestamp', nullable: true })
  // lockout_until: Date | null;
}
