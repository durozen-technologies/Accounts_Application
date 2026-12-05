import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAutomaticDraftNumbers1796102400000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "vendor_bills"
      ADD COLUMN IF NOT EXISTS "draft_number" character varying(12)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_vendor_bills_draft_number"
      ON "vendor_bills" ("draft_number")
    `);
    await queryRunner.query(`
      ALTER TABLE "expenses"
      ADD COLUMN IF NOT EXISTS "draft_number" character varying(12)
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_expenses_draft_number"
      ON "expenses" ("draft_number")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_expenses_draft_number"
    `);
    await queryRunner.query(`
      ALTER TABLE "expenses"
      DROP COLUMN IF EXISTS "draft_number"
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_vendor_bills_draft_number"
    `);
    await queryRunner.query(`
      ALTER TABLE "vendor_bills"
      DROP COLUMN IF EXISTS "draft_number"
    `);
  }
}
