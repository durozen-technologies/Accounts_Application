import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddBankStatementReconciliation1795403000000 implements MigrationInterface {
  name = 'AddBankStatementReconciliation1795403000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS bank_statements (id uuid PRIMARY KEY, created_at TIMESTAMP NOT NULL DEFAULT now(), updated_at TIMESTAMP NOT NULL DEFAULT now(), bank_account_id uuid NOT NULL REFERENCES cash_bank_accounts(id), period_start date NOT NULL, period_end date NOT NULL, opening_balance numeric(18,2) NOT NULL, closing_balance numeric(18,2) NOT NULL, status varchar(20) NOT NULL DEFAULT 'IMPORTED', imported_by_id uuid NOT NULL REFERENCES users(id))`);
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS bank_statement_lines (id uuid PRIMARY KEY, created_at TIMESTAMP NOT NULL DEFAULT now(), updated_at TIMESTAMP NOT NULL DEFAULT now(), statement_id uuid NOT NULL REFERENCES bank_statements(id) ON DELETE CASCADE, transaction_date date NOT NULL, description text NOT NULL, reference_number varchar(255), debit numeric(18,2) NOT NULL DEFAULT 0, credit numeric(18,2) NOT NULL DEFAULT 0, balance numeric(18,2), source_hash varchar(64) NOT NULL UNIQUE, status varchar(20) NOT NULL DEFAULT 'UNMATCHED', matched_journal_line_id uuid REFERENCES journal_entry_lines(id), matched_at TIMESTAMP)`);
    await queryRunner.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bank_statements_period_order') THEN ALTER TABLE bank_statements ADD CONSTRAINT bank_statements_period_order CHECK (period_start <= period_end); END IF; IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bank_statement_lines_amount_direction') THEN ALTER TABLE bank_statement_lines ADD CONSTRAINT bank_statement_lines_amount_direction CHECK (debit >= 0 AND credit >= 0 AND NOT (debit > 0 AND credit > 0)); END IF; IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bank_statement_lines_status_valid') THEN ALTER TABLE bank_statement_lines ADD CONSTRAINT bank_statement_lines_status_valid CHECK (status IN ('UNMATCHED', 'MATCHED')); END IF; END $$`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_bank_statement_lines_statement_date ON bank_statement_lines(statement_id, transaction_date)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS bank_statement_lines');
    await queryRunner.query('DROP TABLE IF EXISTS bank_statements');
  }
}
