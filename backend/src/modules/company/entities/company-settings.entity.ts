import { Entity, Column } from 'typeorm';
import { BaseEntity } from '../../../shared/entities/base.entity';
import { DEFAULT_PDF_FOOTER_TEXT } from '../company.constants';

@Entity('company_settings')
export class CompanySettings extends BaseEntity {
  @Column()
  legal_name: string;

  @Column({ nullable: true })
  gstin: string;

  @Column({ nullable: true })
  address: string;

  @Column({ nullable: true })
  city: string;

  @Column({ nullable: true })
  state: string;

  @Column({ nullable: true })
  state_code: string;

  @Column({ nullable: true })
  pincode: string;

  @Column({ nullable: true })
  phone: string;

  @Column({ nullable: true })
  email: string;

  @Column({ nullable: true })
  logo_url: string | null;

  @Column({ type: 'text', default: DEFAULT_PDF_FOOTER_TEXT })
  pdf_footer_text: string;
}
