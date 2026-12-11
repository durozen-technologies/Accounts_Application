import { Column, Entity, Index, OneToOne } from 'typeorm';
import { BaseEntity } from '../../../shared/entities/base.entity';
import { Customer } from '../../customers/entities/customer.entity';
import { Vendor } from '../../vendors/entities/vendor.entity';

@Entity('parties')
@Index('UQ_parties_gstin', ['gstin'], {
  unique: true,
  where: '"gstin" IS NOT NULL',
})
export class Party extends BaseEntity {
  @Column()
  name: string;

  @Column({ nullable: true })
  business_name: string | null;

  @Column({ nullable: true })
  contact_person: string | null;

  @Column()
  mobile: string;

  @Column({ nullable: true })
  email: string | null;

  @Column({ nullable: true })
  gstin: string | null;

  @Column()
  address: string;

  @Column()
  city: string;

  @Column()
  state: string;

  @Column()
  state_code: string;

  @Column({ nullable: true })
  pincode: string | null;

  @OneToOne(() => Customer, (customer) => customer.party)
  customer?: Customer;

  @OneToOne(() => Vendor, (vendor) => vendor.party)
  vendor?: Vendor;
}
