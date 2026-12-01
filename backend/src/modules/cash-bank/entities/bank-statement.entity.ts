import { Entity, Column, ManyToOne, OneToMany, JoinColumn } from 'typeorm';
import { BaseEntity } from '../../../shared/entities/base.entity';
import { CashBankAccount } from './cash-bank-account.entity';
import { BankStatementLine } from './bank-statement-line.entity';

export enum BankStatementStatus {
  IMPORTED = 'IMPORTED',
  RECONCILED = 'RECONCILED',
}

@Entity('bank_statements')
export class BankStatement extends BaseEntity {
  @Column({ type: 'uuid' })
  bank_account_id: string;

  @Column({ type: 'date' })
  period_start: Date;

  @Column({ type: 'date' })
  period_end: Date;

  @Column('numeric', { precision: 18, scale: 2 })
  opening_balance: number;

  @Column('numeric', { precision: 18, scale: 2 })
  closing_balance: number;

  @Column({ type: 'enum', enum: BankStatementStatus, default: BankStatementStatus.IMPORTED })
  status: BankStatementStatus;

  @Column({ type: 'uuid' })
  imported_by_id: string;

  @ManyToOne(() => CashBankAccount)
  @JoinColumn({ name: 'bank_account_id' })
  bank_account: CashBankAccount;

  @OneToMany(() => BankStatementLine, (line) => line.statement, { cascade: true })
  lines: BankStatementLine[];
}
