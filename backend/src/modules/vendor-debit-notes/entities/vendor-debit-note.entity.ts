import {
  Entity,
  Column,
  ManyToOne,
  JoinColumn,
} from 'typeorm';

import { BaseEntity } from '../../../shared/entities/base.entity';
import { Vendor } from '../../vendors/entities/vendor.entity';
import { VendorBill } from '../../vendor-bills/entities/vendor-bill.entity';
import { JournalEntry } from '../../accounting/entities/journal-entry.entity';
import { FinancialYear } from '../../company/entities/financial-year.entity';
import { User } from '../../users/entities/user.entity';

@Entity('vendor_debit_notes')
export class VendorDebitNote extends BaseEntity {
  @Column({ unique: true })
  note_number: string;

  @Column({ type: 'uuid' })
  vendor_id: string;

  @Column({ type: 'uuid' })
  bill_id: string;

  @Column({ type: 'date' })
  note_date: Date;

  @Column({ type: 'text' })
  reason: string;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  taxable_amount: number;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  cgst_amount: number;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  sgst_amount: number;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  igst_amount: number;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  total_amount: number;

  @Column({ default: 'DRAFT' })
  status: string;

  @Column({ type: 'uuid', nullable: true })
  journal_entry_id: string | null;

  @Column({ type: 'uuid' })
  financial_year_id: string;

  @Column({ type: 'uuid' })
  created_by_id: string;

  @ManyToOne(() => Vendor)
  @JoinColumn({ name: 'vendor_id' })
  vendor: Vendor;

  @ManyToOne(() => VendorBill)
  @JoinColumn({ name: 'bill_id' })
  bill: VendorBill;

  @ManyToOne(() => JournalEntry, { nullable: true })
  @JoinColumn({ name: 'journal_entry_id' })
  journal_entry: JournalEntry | null;

  @ManyToOne(() => FinancialYear)
  @JoinColumn({ name: 'financial_year_id' })
  financial_year: FinancialYear;

  @ManyToOne(() => User)
  @JoinColumn({ name: 'created_by_id' })
  created_by: User;
}
