import { Entity, Column, ManyToOne, JoinColumn, Index } from 'typeorm';
import { BaseEntity } from '../../../shared/entities/base.entity';
import { BankStatement } from './bank-statement.entity';
import { JournalEntryLine } from '../../accounting/entities/journal-entry-line.entity';

export enum BankStatementLineStatus {
  UNMATCHED = 'UNMATCHED',
  MATCHED = 'MATCHED',
}

@Entity('bank_statement_lines')
@Index(['statement_id', 'transaction_date'])
export class BankStatementLine extends BaseEntity {
  @Column({ type: 'uuid' })
  statement_id: string;

  @Column({ type: 'date' })
  transaction_date: Date;

  @Column({ type: 'text' })
  description: string;

  @Column({ nullable: true })
  reference_number: string | null;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  debit: number;

  @Column('numeric', { precision: 18, scale: 2, default: 0 })
  credit: number;

  @Column('numeric', { precision: 18, scale: 2, nullable: true })
  balance: number | null;

  @Column({ unique: true })
  source_hash: string;

  @Column({ type: 'enum', enum: BankStatementLineStatus, default: BankStatementLineStatus.UNMATCHED })
  status: BankStatementLineStatus;

  @Column({ type: 'uuid', nullable: true })
  matched_journal_line_id: string | null;

  @Column({ type: 'timestamp', nullable: true })
  matched_at: Date | null;

  @ManyToOne(() => BankStatement, (statement) => statement.lines, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'statement_id' })
  statement: BankStatement;

  @ManyToOne(() => JournalEntryLine, { nullable: true })
  @JoinColumn({ name: 'matched_journal_line_id' })
  matched_journal_line: JournalEntryLine | null;
}
