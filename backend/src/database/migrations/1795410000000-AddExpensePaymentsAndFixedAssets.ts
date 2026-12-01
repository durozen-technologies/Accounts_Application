import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddExpensePaymentsAndFixedAssets1795410000000
  implements MigrationInterface
{
  name = 'AddExpensePaymentsAndFixedAssets1795410000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('expense_payments')) {
      throw new Error(
        'expense_payments already exists; refusing to apply an unverified schema migration',
      );
    }

    if (await queryRunner.hasTable('fixed_assets')) {
      throw new Error(
        'fixed_assets already exists; refusing to apply an unverified schema migration',
      );
    }

    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    await queryRunner.query(
      `CREATE TYPE "public"."expense_payments_payment_status_enum" AS ENUM('DRAFT', 'POSTED', 'REVERSED')`,
    );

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
        "payment_mode" "public"."expenses_payment_mode_enum",
        "journal_entry_id" uuid,
        "payment_status" "public"."expense_payments_payment_status_enum" NOT NULL DEFAULT 'POSTED',
        "idempotency_key" character varying,
        "request_hash" character varying(64),
        "response_snapshot" jsonb,
        "reversal_reason" text,
        "reversed_at" TIMESTAMP,
        "reversed_by_id" uuid,
        "reversal_journal_entry_id" uuid,
        "created_by_id" uuid NOT NULL,
        CONSTRAINT "UQ_expense_payments_payment_number" UNIQUE ("payment_number"),
        CONSTRAINT "UQ_expense_payments_idempotency_key" UNIQUE ("idempotency_key"),
        CONSTRAINT "PK_expense_payments_id" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      ALTER TABLE "expense_payments"
        ADD CONSTRAINT "FK_expense_payments_expense"
          FOREIGN KEY ("expense_id") REFERENCES "expenses"("id")
          ON DELETE NO ACTION ON UPDATE NO ACTION,
        ADD CONSTRAINT "FK_expense_payments_payment_account"
          FOREIGN KEY ("payment_account_id") REFERENCES "cash_bank_accounts"("id")
          ON DELETE NO ACTION ON UPDATE NO ACTION,
        ADD CONSTRAINT "FK_expense_payments_journal"
          FOREIGN KEY ("journal_entry_id") REFERENCES "journal_entries"("id")
          ON DELETE NO ACTION ON UPDATE NO ACTION,
        ADD CONSTRAINT "FK_expense_payments_reversal_journal"
          FOREIGN KEY ("reversal_journal_entry_id") REFERENCES "journal_entries"("id")
          ON DELETE NO ACTION ON UPDATE NO ACTION,
        ADD CONSTRAINT "FK_expense_payments_created_by"
          FOREIGN KEY ("created_by_id") REFERENCES "users"("id")
          ON DELETE NO ACTION ON UPDATE NO ACTION,
        ADD CONSTRAINT "FK_expense_payments_reversed_by"
          FOREIGN KEY ("reversed_by_id") REFERENCES "users"("id")
          ON DELETE NO ACTION ON UPDATE NO ACTION
    `);

    await queryRunner.query(`CREATE INDEX "IDX_expense_payments_expense_status" ON "expense_payments" ("expense_id", "payment_status")`);
    await queryRunner.query(`CREATE INDEX "IDX_expense_payments_payment_account" ON "expense_payments" ("payment_account_id")`);
    await queryRunner.query(`CREATE INDEX "IDX_expense_payments_journal" ON "expense_payments" ("journal_entry_id")`);
    await queryRunner.query(`CREATE INDEX "IDX_expense_payments_reversal_journal" ON "expense_payments" ("reversal_journal_entry_id")`);

    await queryRunner.query(`
      CREATE TABLE "fixed_assets" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "asset_code" character varying(60) NOT NULL,
        "asset_name" character varying(255) NOT NULL,
        "source_expense_id" uuid NOT NULL,
        "acquisition_date" date NOT NULL,
        "cost" numeric(14,2) NOT NULL,
        "asset_account_id" uuid NOT NULL,
        "status" character varying(20) NOT NULL DEFAULT 'ACTIVE',
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_fixed_assets_asset_code" UNIQUE ("asset_code"),
        CONSTRAINT "PK_fixed_assets_id" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      ALTER TABLE "fixed_assets"
        ADD CONSTRAINT "FK_fixed_assets_source_expense"
          FOREIGN KEY ("source_expense_id") REFERENCES "expenses"("id")
          ON DELETE NO ACTION ON UPDATE NO ACTION,
        ADD CONSTRAINT "FK_fixed_assets_asset_account"
          FOREIGN KEY ("asset_account_id") REFERENCES "chart_of_accounts"("id")
          ON DELETE NO ACTION ON UPDATE NO ACTION
    `);

    await queryRunner.query(`CREATE UNIQUE INDEX "UQ_fixed_assets_source_expense" ON "fixed_assets" ("source_expense_id")`);
    await queryRunner.query(`CREATE INDEX "IDX_fixed_assets_asset_account" ON "fixed_assets" ("asset_account_id")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('fixed_assets')) {
      await queryRunner.query(`ALTER TABLE "fixed_assets" DROP CONSTRAINT IF EXISTS "FK_fixed_assets_asset_account"`);
      await queryRunner.query(`ALTER TABLE "fixed_assets" DROP CONSTRAINT IF EXISTS "FK_fixed_assets_source_expense"`);
      await queryRunner.query(`DROP INDEX IF EXISTS "IDX_fixed_assets_asset_account"`);
      await queryRunner.query(`DROP INDEX IF EXISTS "UQ_fixed_assets_source_expense"`);
      await queryRunner.dropTable('fixed_assets', true);
    }

    if (await queryRunner.hasTable('expense_payments')) {
      await queryRunner.query(`ALTER TABLE "expense_payments" DROP CONSTRAINT IF EXISTS "FK_expense_payments_reversed_by"`);
      await queryRunner.query(`ALTER TABLE "expense_payments" DROP CONSTRAINT IF EXISTS "FK_expense_payments_created_by"`);
      await queryRunner.query(`ALTER TABLE "expense_payments" DROP CONSTRAINT IF EXISTS "FK_expense_payments_reversal_journal"`);
      await queryRunner.query(`ALTER TABLE "expense_payments" DROP CONSTRAINT IF EXISTS "FK_expense_payments_journal"`);
      await queryRunner.query(`ALTER TABLE "expense_payments" DROP CONSTRAINT IF EXISTS "FK_expense_payments_payment_account"`);
      await queryRunner.query(`ALTER TABLE "expense_payments" DROP CONSTRAINT IF EXISTS "FK_expense_payments_expense"`);
      await queryRunner.query(`DROP INDEX IF EXISTS "IDX_expense_payments_reversal_journal"`);
      await queryRunner.query(`DROP INDEX IF EXISTS "IDX_expense_payments_journal"`);
      await queryRunner.query(`DROP INDEX IF EXISTS "IDX_expense_payments_payment_account"`);
      await queryRunner.query(`DROP INDEX IF EXISTS "IDX_expense_payments_expense_status"`);
      await queryRunner.dropTable('expense_payments', true);
    }

    await queryRunner.query(`DROP TYPE IF EXISTS "public"."expense_payments_payment_status_enum"`);
  }
}
