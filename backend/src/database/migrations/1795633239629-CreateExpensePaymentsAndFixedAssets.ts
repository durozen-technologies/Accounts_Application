
import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateExpensePaymentsAndFixedAssets1795633239629
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    if (
      (await queryRunner.hasTable('expense_payments')) &&
      (await queryRunner.hasTable('fixed_assets'))
    ) {
      return;
    }

    // Expense payment enum types
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'expense_payments_payment_mode_enum') THEN
          CREATE TYPE "public"."expense_payments_payment_mode_enum"
          AS ENUM ('CASH', 'BANK_TRANSFER', 'UPI', 'CHEQUE', 'OTHER');
        END IF;
      END
      $$
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'expense_payments_payment_status_enum') THEN
          CREATE TYPE "public"."expense_payments_payment_status_enum"
          AS ENUM ('DRAFT', 'POSTED', 'REVERSED');
        END IF;
      END
      $$
    `);

    // Expense payments table
    await queryRunner.query(`
      CREATE TABLE "expense_payments" (
        "id" uuid NOT NULL,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),

        "payment_number" character varying NOT NULL,
        "expense_id" uuid NOT NULL,
        "payment_date" date NOT NULL,
        "amount" numeric(18,2) NOT NULL,
        "payment_account_id" uuid NOT NULL,

        "payment_mode" "public"."expense_payments_payment_mode_enum",
        "journal_entry_id" uuid,

        "payment_status" "public"."expense_payments_payment_status_enum"
          NOT NULL DEFAULT 'POSTED',

        "reversal_reason" text,
        "reversed_at" TIMESTAMP,
        "reversed_by_id" uuid,
        "reversal_journal_entry_id" uuid,
        "created_by_id" uuid NOT NULL,

        CONSTRAINT "PK_expense_payments"
          PRIMARY KEY ("id"),

        CONSTRAINT "UQ_expense_payments_payment_number"
          UNIQUE ("payment_number")
      )
    `);

    // Expense payment foreign keys
    await queryRunner.query(`
      ALTER TABLE "expense_payments"
      ADD CONSTRAINT "FK_expense_payments_expense"
      FOREIGN KEY ("expense_id")
      REFERENCES "expenses"("id")
      ON DELETE NO ACTION ON UPDATE NO ACTION
    `);

    await queryRunner.query(`
      ALTER TABLE "expense_payments"
      ADD CONSTRAINT "FK_expense_payments_payment_account"
      FOREIGN KEY ("payment_account_id")
      REFERENCES "cash_bank_accounts"("id")
      ON DELETE NO ACTION ON UPDATE NO ACTION
    `);

    await queryRunner.query(`
      ALTER TABLE "expense_payments"
      ADD CONSTRAINT "FK_expense_payments_journal_entry"
      FOREIGN KEY ("journal_entry_id")
      REFERENCES "journal_entries"("id")
      ON DELETE NO ACTION ON UPDATE NO ACTION
    `);

    await queryRunner.query(`
      ALTER TABLE "expense_payments"
      ADD CONSTRAINT "FK_expense_payments_reversal_journal_entry"
      FOREIGN KEY ("reversal_journal_entry_id")
      REFERENCES "journal_entries"("id")
      ON DELETE NO ACTION ON UPDATE NO ACTION
    `);

    await queryRunner.query(`
      ALTER TABLE "expense_payments"
      ADD CONSTRAINT "FK_expense_payments_created_by"
      FOREIGN KEY ("created_by_id")
      REFERENCES "users"("id")
      ON DELETE NO ACTION ON UPDATE NO ACTION
    `);

    await queryRunner.query(`
      ALTER TABLE "expense_payments"
      ADD CONSTRAINT "FK_expense_payments_reversed_by"
      FOREIGN KEY ("reversed_by_id")
      REFERENCES "users"("id")
      ON DELETE NO ACTION ON UPDATE NO ACTION
    `);

    // Fixed assets table
    await queryRunner.query(`
      CREATE TABLE "fixed_assets" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "asset_code" character varying(60) NOT NULL,
        "asset_name" character varying(255) NOT NULL,
        "source_expense_id" uuid NOT NULL,
        "acquisition_date" date NOT NULL,
        "cost" numeric(14,2) NOT NULL,
        "asset_account_id" uuid NOT NULL,
        "status" character varying(20) NOT NULL DEFAULT 'ACTIVE',
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),

        CONSTRAINT "PK_fixed_assets"
          PRIMARY KEY ("id"),

        CONSTRAINT "UQ_fixed_assets_asset_code"
          UNIQUE ("asset_code"),

        CONSTRAINT "UQ_fixed_assets_source_expense"
          UNIQUE ("source_expense_id")
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "fixed_assets"`);
    await queryRunner.query(`DROP TABLE "expense_payments"`);

    await queryRunner.query(`
      DROP TYPE "public"."expense_payments_payment_status_enum"
    `);

    await queryRunner.query(`
      DROP TYPE "public"."expense_payments_payment_mode_enum"
    `);
  }
}
