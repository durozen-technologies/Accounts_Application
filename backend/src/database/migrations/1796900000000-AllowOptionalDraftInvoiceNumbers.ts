import { MigrationInterface, QueryRunner } from 'typeorm';

export class AllowOptionalDraftInvoiceNumbers1796900000000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "invoices"
      ALTER COLUMN "invoice_number" DROP NOT NULL
    `);
    await queryRunner.query(`
      UPDATE "invoices"
      SET "invoice_number" = NULL
      WHERE "status" = 'DRAFT'
        AND "invoice_number" ~ '^DRAFT-[0-9]{6}$'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE "invoices"
      SET "invoice_number" = 'DRAFT-' || replace("id"::text, '-', '')
      WHERE "invoice_number" IS NULL
    `);
    await queryRunner.query(`
      ALTER TABLE "invoices"
      ALTER COLUMN "invoice_number" SET NOT NULL
    `);
  }
}
