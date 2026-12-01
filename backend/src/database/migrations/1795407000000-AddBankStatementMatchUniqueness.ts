import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddBankStatementMatchUniqueness1795407000000 implements MigrationInterface {
  name = 'AddBankStatementMatchUniqueness1795407000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'CREATE UNIQUE INDEX IF NOT EXISTS uq_bank_statement_lines_matched_journal_line ON bank_statement_lines (matched_journal_line_id) WHERE matched_journal_line_id IS NOT NULL',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS uq_bank_statement_lines_matched_journal_line');
  }
}
