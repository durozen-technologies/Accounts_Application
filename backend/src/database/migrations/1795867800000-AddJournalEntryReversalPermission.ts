
import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddJournalEntryReversalPermission1795867800000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "journal_entries"
      ADD COLUMN IF NOT EXISTS "is_reversal_allowed"
      boolean NOT NULL DEFAULT true
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "journal_entries"
      DROP COLUMN IF EXISTS "is_reversal_allowed"
    `);
  }
}
