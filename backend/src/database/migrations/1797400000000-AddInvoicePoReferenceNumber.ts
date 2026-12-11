import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddInvoicePoReferenceNumber1797400000000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "invoices"
      ADD COLUMN "po_reference_number" character varying(255)
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1
          FROM "invoices"
          WHERE NULLIF(BTRIM("invoice_number"), '') IS NOT NULL
          GROUP BY LOWER(BTRIM("invoice_number"))
          HAVING COUNT(*) > 1
        ) THEN
          RAISE EXCEPTION
            'Cannot enforce case-insensitive invoice-number uniqueness: existing duplicates need review.';
        END IF;
      END;
      $$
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
      CREATE FUNCTION "enforce_invoice_po_reference_number"()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $function$
      BEGIN
        IF NEW."po_reference_number" IS NULL
          OR BTRIM(NEW."po_reference_number") = '' THEN
          IF TG_OP = 'UPDATE'
            AND OLD."po_reference_number" IS NULL
            AND NEW."po_reference_number" IS NULL THEN
            RETURN NEW;
          END IF;

          RAISE EXCEPTION 'PO / Reference Number is required.'
            USING ERRCODE = '23502',
              CONSTRAINT = 'CHK_invoices_po_reference_number_required';
        END IF;

        NEW."po_reference_number" := BTRIM(NEW."po_reference_number");
        RETURN NEW;
      END;
      $function$
    `);

    await queryRunner.query(`
      CREATE TRIGGER "TR_invoices_po_reference_number_required"
      BEFORE INSERT OR UPDATE OF "po_reference_number" ON "invoices"
      FOR EACH ROW
      EXECUTE FUNCTION "enforce_invoice_po_reference_number"()
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TRIGGER "TR_invoices_po_reference_number_required" ON "invoices"
    `);
    await queryRunner.query(`
      DROP FUNCTION "enforce_invoice_po_reference_number"()
    `);
    await queryRunner.query(`
      DROP INDEX "UQ_invoices_po_reference_number_normalized"
    `);
    await queryRunner.query(`
      DROP INDEX "UQ_invoices_invoice_number_normalized"
    `);
    await queryRunner.query(`
      ALTER TABLE "invoices"
      DROP COLUMN "po_reference_number"
    `);
  }
}
