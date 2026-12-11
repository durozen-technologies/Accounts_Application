import { MigrationInterface, QueryRunner } from 'typeorm';

export class PostedInvoiceNumberUniqueness1797500000000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "invoices"
      DROP CONSTRAINT IF EXISTS "UQ_d8f8d3788694e1b3f96c42c36fb"
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS "UQ_d8f8d3788694e1b3f96c42c36fb"
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS "UQ_invoices_invoice_number_normalized"
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS "UQ_invoices_po_reference_number_normalized"
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1
          FROM "invoices"
          WHERE "status" <> 'DRAFT'
            AND NULLIF(BTRIM("invoice_number"), '') IS NOT NULL
          GROUP BY LOWER(BTRIM("invoice_number"))
          HAVING COUNT(*) > 1
        ) THEN
          RAISE EXCEPTION
            'Cannot enforce posted invoice-number uniqueness: existing duplicates need review.';
        END IF;

        IF EXISTS (
          SELECT 1
          FROM "invoices"
          WHERE "status" <> 'DRAFT'
            AND NULLIF(BTRIM("po_reference_number"), '') IS NOT NULL
          GROUP BY LOWER(BTRIM("po_reference_number"))
          HAVING COUNT(*) > 1
        ) THEN
          RAISE EXCEPTION
            'Cannot enforce posted PO / Reference Number uniqueness: existing duplicates need review.';
        END IF;
      END;
      $$
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_invoices_invoice_number_normalized"
      ON "invoices" (LOWER(BTRIM("invoice_number")))
      WHERE "status" <> 'DRAFT'
        AND NULLIF(BTRIM("invoice_number"), '') IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_invoices_po_reference_number_normalized"
      ON "invoices" (LOWER(BTRIM("po_reference_number")))
      WHERE "status" <> 'DRAFT'
        AND NULLIF(BTRIM("po_reference_number"), '') IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "UQ_invoices_po_reference_number_normalized"
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS "UQ_invoices_invoice_number_normalized"
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_invoices_invoice_number_normalized"
      ON "invoices" (LOWER(BTRIM("invoice_number")))
      WHERE NULLIF(BTRIM("invoice_number"), '') IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_invoices_po_reference_number_normalized"
      ON "invoices" (LOWER(BTRIM("po_reference_number")))
      WHERE "po_reference_number" IS NOT NULL
        AND BTRIM("po_reference_number") <> ''
    `);
    await queryRunner.query(`
      ALTER TABLE "invoices"
      ADD CONSTRAINT "UQ_d8f8d3788694e1b3f96c42c36fb"
      UNIQUE ("invoice_number")
    `);
  }
}
