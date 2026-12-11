import { Entity, Column, Index, JoinColumn, OneToOne } from 'typeorm';
import { BaseEntity } from '../../../shared/entities/base.entity';
import { CustomerStatus } from '../../../shared/enums/customer-status.enum';
import { Party } from '../../parties/entities/party.entity';

@Entity('vendors')
export class Vendor extends BaseEntity {
  @Column({ type: 'uuid' })
  party_id: string;

  @OneToOne(() => Party, (party) => party.vendor)
  @JoinColumn({ name: 'party_id' })
  party?: Party;

  @Column({ unique: true })
  vendor_code: string;

  @Column()
  name: string;

  @Column({ nullable: true })
  contact_person: string;

  @Column()
  mobile: string;

  @Column({ nullable: true })
  email: string;

  @Column({ nullable: true })
  gstin: string;

  @Column()
  address: string;

  @Column()
  city: string;

  @Column()
  state: string;

  @Column()
  state_code: string;

  @Column({ nullable: true })
  pincode: string;

  @Column({ nullable: true })
  bank_name: string;

  @Column({ nullable: true })
  bank_account_number: string;

  @Column({ nullable: true })
  bank_ifsc: string;

  // Bank verification fields — nullable so existing rows remain compatible before/after migration
  @Column({ type: 'varchar', length: 20, default: 'NOT_SUBMITTED', nullable: true })
  bank_verification_status: 'NOT_SUBMITTED' | 'PENDING' | 'VERIFIED' | 'REJECTED';

  @Column({ type: 'uuid', nullable: true })
  bank_verified_by_id: string | null;

  @Column({ type: 'timestamp', nullable: true })
  bank_verified_at: Date | null;

  @Column({ type: 'text', nullable: true })
  bank_verification_notes: string | null;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  opening_balance: number;

  @Column({ type: 'enum', enum: CustomerStatus, default: CustomerStatus.ACTIVE })
  status: CustomerStatus;
}
