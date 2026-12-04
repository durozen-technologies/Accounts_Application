import { MigrationInterface, QueryRunner } from 'typeorm';

export class ReplaceGlobalReversalPermissionWithPagePermissions1795871400000
  implements MigrationInterface
{
  name =
    'ReplaceGlobalReversalPermissionWithPagePermissions1795871400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "users"
      ADD COLUMN IF NOT EXISTS "reversal_page_permissions"
      jsonb NOT NULL DEFAULT '{
        "JOURNAL_ENTRIES": true,
        "INVOICES": false,
        "EXPENSES": true,
        "RECEIVABLES": false,
        "PAYABLES": true,
        "VENDOR_BILLS": false
      }'::jsonb
    `);

    await queryRunner.query(`
      UPDATE "users"
      SET "reversal_page_permissions" = '{
        "JOURNAL_ENTRIES": true,
        "INVOICES": false,
        "EXPENSES": true,
        "RECEIVABLES": false,
        "PAYABLES": true,
        "VENDOR_BILLS": false
      }'::jsonb
    `);

    await queryRunner.query(`
      ALTER TABLE "users"
      DROP COLUMN IF EXISTS "can_reverse_transactions"
    `);

    await queryRunner.query(`
      ALTER TABLE "journal_entries"
      DROP COLUMN IF EXISTS "is_reversal_allowed"
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "users"
      ADD COLUMN IF NOT EXISTS "can_reverse_transactions"
      boolean NOT NULL DEFAULT false
    `);

    await queryRunner.query(`
      ALTER TABLE "journal_entries"
      ADD COLUMN IF NOT EXISTS "is_reversal_allowed"
      boolean NOT NULL DEFAULT true
    `);

    await queryRunner.query(`
      ALTER TABLE "users"
      DROP COLUMN IF EXISTS "reversal_page_permissions"
    `);
  }
}