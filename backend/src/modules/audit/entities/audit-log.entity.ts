
import {
  Entity,
  Column,
  PrimaryColumn,
  CreateDateColumn,
  BeforeInsert,
  ManyToOne,
  JoinColumn,
} from 'typeorm';

import { generateUUID7 } from '../../../shared/utils/uuid.util';
import { User } from '../../users/entities/user.entity';

@Entity('audit_logs')
export class AuditLog {
  @PrimaryColumn('uuid')
  id: string;

  // Nullable because failed login attempts
  // may not belong to an existing user.
  @Column({ type: 'uuid', nullable: true })
  user_id: string | null;

  @Column()
  action: string;

  @Column()
  entity_type: string;

  @Column({ type: 'uuid', nullable: true })
  entity_id: string | null;

  @Column({ type: 'jsonb', nullable: true })
  old_values: any;

  @Column({ type: 'jsonb', nullable: true })
  new_values: any;

  @Column({ type: 'varchar', nullable: true })
  ip_address: string | null;

  @CreateDateColumn({ name: 'created_at' })
  created_at: Date;

  @ManyToOne(() => User, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'user_id' })
  user: User | null;

  @BeforeInsert()
  generateId() {
    if (!this.id) {
      this.id = generateUUID7();
    }
  }
}
