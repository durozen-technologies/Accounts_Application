import { Entity, Column, ManyToOne, JoinColumn, Unique } from 'typeorm';
import { BaseEntity } from '../../../shared/entities/base.entity';
import { VendorBill } from '../../vendor-bills/entities/vendor-bill.entity';
import { User } from '../../users/entities/user.entity';
import { ItcStatus } from './itc-status.enum';

@Entity('vendor_bill_itc_classifications')
@Unique(['vendor_bill_id'])
export class VendorBillItcClassification extends BaseEntity {
  @Column({ type: 'uuid' })
  vendor_bill_id: string;

  @Column({ type: 'enum', enum: ItcStatus, default: ItcStatus.UNREVIEWED })
  status: ItcStatus;

  @Column({ type: 'uuid', nullable: true })
  reviewed_by_id: string | null;

  @Column({ type: 'timestamp', nullable: true })
  reviewed_at: Date | null;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @ManyToOne(() => VendorBill, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'vendor_bill_id' })
  vendor_bill: VendorBill;

  @ManyToOne(() => User, { nullable: true })
  @JoinColumn({ name: 'reviewed_by_id' })
  reviewed_by: User | null;
}
