import { Entity, Column, Index } from 'typeorm';
import { BaseEntity } from '../../../shared/entities/base.entity';

@Entity('user_sessions')
@Index('IDX_user_sessions_user_id', ['user_id'])
@Index('IDX_user_sessions_expires_at', ['expires_at'])
export class UserSession extends BaseEntity {
  @Column({ type: 'uuid' })
  user_id!: string;

  @Column({ type: 'timestamp' })
  last_activity_at!: Date;

  @Column({ type: 'timestamp' })
  expires_at!: Date;

  @Column({ type: 'timestamp', nullable: true })
  revoked_at!: Date | null;
}