import { Entity, Column, ManyToOne, JoinColumn, Index } from 'typeorm';
import { BaseEntity } from '../../../shared/entities/base.entity';
import { User } from '../../users/entities/user.entity';

@Entity('notifications')
@Index('IDX_notifications_user_event_key', ['user_id', 'event_key'], {
  unique: true,
})
export class Notification extends BaseEntity {
  @Column({ type: 'uuid' })
  user_id: string;

  @Column({ type: 'varchar', length: 120, nullable: true })
  title: string | null;

  @Column({ type: 'text' })
  message: string;

  @Column({ default: 'INFO' })
  type: string;

  @Column({ type: 'varchar', length: 50, nullable: true })
  module: string | null;

  @Column({ type: 'uuid', nullable: true })
  related_record_id: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  event_key: string | null;

  @Column({ type: 'timestamp', nullable: true })
  read_at: Date | null;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'user_id' })
  user: User;
}
