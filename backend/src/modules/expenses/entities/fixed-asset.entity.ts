
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  JoinColumn,
  ManyToOne,
} from 'typeorm';

import { Expense } from './expense.entity';
import { ChartOfAccounts } from '../../accounting/entities/chart-of-accounts.entity';

@Entity('fixed_assets')
@Index('UQ_fixed_assets_source_expense', ['source_expense_id'], {
  unique: true,
})
export class FixedAsset {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 60, unique: true })
  asset_code: string;

  @Column({ type: 'varchar', length: 255 })
  asset_name: string;

  @Column({ type: 'uuid' })
  source_expense_id: string;

  @ManyToOne(() => Expense)
  @JoinColumn({ name: 'source_expense_id' })
  source_expense: Expense;

  @Column({ type: 'date' })
  acquisition_date: Date;

  @Column({ type: 'decimal', precision: 14, scale: 2 })
  cost: number;

  @Column({ type: 'uuid' })
  asset_account_id: string;

  @ManyToOne(() => ChartOfAccounts)
  @JoinColumn({ name: 'asset_account_id' })
  asset_account: ChartOfAccounts;

  @Column({ type: 'varchar', length: 20, default: 'ACTIVE' })
  status: string;

  @CreateDateColumn()
  created_at: Date;

  @UpdateDateColumn()
  updated_at: Date;
}
