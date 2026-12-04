import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddVendorDebitNotesEligibleItcAndPaymentIdempotency1795872000000
  implements MigrationInterface
{
  name = 'AddVendorDebitNotesEligibleItcAndPaymentIdempotency1795872000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "vendor_bill_items"
      ADD COLUMN IF NOT EXISTS "eligible_itc" boolean NOT NULL DEFAULT true
    `);

    await queryRunner.query(`
      ALTER TABLE "vendor_payments"
      ADD COLUMN IF NOT EXISTS "idempotency_key" character varying(150)
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_vendor_payments_idempotency_key"
      ON "vendor_payments" ("idempotency_key")
      WHERE "idempotency_key" IS NOT NULL
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1 FROM pg_type WHERE typname = 'journal_entries_source_type_enum'
        ) THEN
          ALTER TYPE "public"."journal_entries_source_type_enum"
          ADD VALUE IF NOT EXISTS 'VENDOR_DEBIT_NOTE';
        END IF;
      END
      $$
    `);

    if (!(await queryRunner.hasTable('vendor_debit_notes'))) {
      await queryRunner.query(`
        CREATE TABLE "vendor_debit_notes" (
          "id" uuid NOT NULL,
          "created_at" TIMESTAMP NOT NULL DEFAULT now(),
          "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
          "note_number" character varying NOT NULL,
          "vendor_id" uuid NOT NULL,
          "bill_id" uuid NOT NULL,
          "note_date" date NOT NULL,
          "reason" text NOT NULL,
          "taxable_amount" numeric(18,2) NOT NULL DEFAULT 0,
          "cgst_amount" numeric(18,2) NOT NULL DEFAULT 0,
          "sgst_amount" numeric(18,2) NOT NULL DEFAULT 0,
          "igst_amount" numeric(18,2) NOT NULL DEFAULT 0,
          "total_amount" numeric(18,2) NOT NULL DEFAULT 0,
          "status" character varying NOT NULL DEFAULT 'DRAFT',
          "journal_entry_id" uuid,
          "financial_year_id" uuid NOT NULL,
          "created_by_id" uuid NOT NULL,
          CONSTRAINT "UQ_vendor_debit_notes_note_number" UNIQUE ("note_number"),
          CONSTRAINT "PK_vendor_debit_notes_id" PRIMARY KEY ("id")
        )
      `);

      await queryRunner.query(`
        ALTER TABLE "vendor_debit_notes"
          ADD CONSTRAINT "FK_vendor_debit_notes_vendor"
            FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id")
            ON DELETE NO ACTION ON UPDATE NO ACTION,
          ADD CONSTRAINT "FK_vendor_debit_notes_bill"
            FOREIGN KEY ("bill_id") REFERENCES "vendor_bills"("id")
            ON DELETE NO ACTION ON UPDATE NO ACTION,
          ADD CONSTRAINT "FK_vendor_debit_notes_journal_entry"
            FOREIGN KEY ("journal_entry_id") REFERENCES "journal_entries"("id")
            ON DELETE NO ACTION ON UPDATE NO ACTION,
          ADD CONSTRAINT "FK_vendor_debit_notes_financial_year"
            FOREIGN KEY ("financial_year_id") REFERENCES "financial_years"("id")
            ON DELETE NO ACTION ON UPDATE NO ACTION,
          ADD CONSTRAINT "FK_vendor_debit_notes_created_by"
            FOREIGN KEY ("created_by_id") REFERENCES "users"("id")
            ON DELETE NO ACTION ON UPDATE NO ACTION
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('vendor_debit_notes')) {
      await queryRunner.dropTable('vendor_debit_notes', true);
    }
    await queryRunner.query(`
      DROP INDEX IF EXISTS "public"."UQ_vendor_payments_idempotency_key"
    `);
    await queryRunner.query(`
      ALTER TABLE "vendor_payments"
      DROP COLUMN IF EXISTS "idempotency_key"
    `);
    await queryRunner.query(`
      ALTER TABLE "vendor_bill_items"
      DROP COLUMN IF EXISTS "eligible_itc"
    `);
  }
}
