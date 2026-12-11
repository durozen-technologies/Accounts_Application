import { Entity, Column, OneToMany, Index, JoinColumn, OneToOne } from 'typeorm';
import { BaseEntity } from '../../../shared/entities/base.entity';
import { CustomerStatus } from '../../../shared/enums/customer-status.enum';
import { Invoice } from '../../invoices/entities/invoice.entity';
import { CustomerPayment } from '../../receivables/entities/customer-payment.entity';
import { CreditNote } from '../../invoices/entities/credit-note.entity';
import { Party } from '../../parties/entities/party.entity';

@Entity('customers')
export class Customer extends BaseEntity {
  @Column({ type: 'uuid' })
  party_id: string;

  @OneToOne(() => Party, (party) => party.customer)
  @JoinColumn({ name: 'party_id' })
  party?: Party;

  @Index({ unique: true })
  @Column({ unique: true })
  customer_code: string;

  @Column()
  name: string;

  @Column({ nullable: true })
  business_name: string;

  @Column({ nullable: true })
  contact_person: string;

  @Index()
  @Column()
  mobile: string;

  @Column({ nullable: true })
  email: string;

  @Index()
  @Column({ nullable: true })
  gstin: string;

  @Column()
  billing_address: string;

  @Column()
  city: string;

  @Column()
  state: string;

  @Column()
  state_code: string;

  @Column({ nullable: true })
  pincode: string;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  opening_balance: number;

  @Column({ type: 'enum', enum: CustomerStatus, default: CustomerStatus.ACTIVE })
  status: CustomerStatus;

  @OneToMany(() => Invoice, (invoice) => invoice.customer)
  invoices: Invoice[];

  @OneToMany(() => CustomerPayment, (payment) => payment.customer)
  customer_payments: CustomerPayment[];

  @OneToMany(() => CreditNote, (creditNote) => creditNote.customer)
  credit_notes: CreditNote[];

  // Derived / virtual financial calculations populated by CustomersService
  total_invoiced?: number;
  total_received?: number;
  total_credit_notes?: number;
  outstanding_balance?: number;
}
