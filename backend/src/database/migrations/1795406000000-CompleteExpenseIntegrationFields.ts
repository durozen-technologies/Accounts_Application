import { MigrationInterface, QueryRunner } from 'typeorm';

export class CompleteExpenseIntegrationFields1795406000000 implements MigrationInterface {
  name = 'CompleteExpenseIntegrationFields1795406000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE expenses ADD COLUMN IF NOT EXISTS employee_id uuid REFERENCES employees(id)`);
    await queryRunner.query(`ALTER TABLE expenses ADD COLUMN IF NOT EXISTS attachment_path text`);
    await queryRunner.query(`ALTER TABLE expenses ADD COLUMN IF NOT EXISTS recurring_frequency varchar(20)`);
    await queryRunner.query(`ALTER TABLE expenses ADD COLUMN IF NOT EXISTS next_recurring_date date`);
    await queryRunner.query(`ALTER TABLE expenses ADD COLUMN IF NOT EXISTS recurring_end_date date`);
    await queryRunner.query(`ALTER TABLE expenses ADD COLUMN IF NOT EXISTS is_fixed_asset boolean NOT NULL DEFAULT false`);
    await queryRunner.query(`ALTER TABLE expenses ADD COLUMN IF NOT EXISTS fixed_asset_account_id uuid REFERENCES chart_of_accounts(id)`);
    await queryRunner.query(`ALTER TABLE vendor_bills ADD COLUMN IF NOT EXISTS notes text`);
    await queryRunner.query(`DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_type WHERE typname = 'expenses_expense_type_enum') THEN ALTER TYPE expenses_expense_type_enum ADD VALUE IF NOT EXISTS 'CAPITAL_PURCHASE'; END IF; END $$`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE vendor_bills DROP COLUMN IF EXISTS notes`);
    await queryRunner.query(`ALTER TABLE expenses DROP COLUMN IF EXISTS fixed_asset_account_id`);
    await queryRunner.query(`ALTER TABLE expenses DROP COLUMN IF EXISTS is_fixed_asset`);
    await queryRunner.query(`ALTER TABLE expenses DROP COLUMN IF EXISTS recurring_end_date`);
    await queryRunner.query(`ALTER TABLE expenses DROP COLUMN IF EXISTS next_recurring_date`);
    await queryRunner.query(`ALTER TABLE expenses DROP COLUMN IF EXISTS recurring_frequency`);
    await queryRunner.query(`ALTER TABLE expenses DROP COLUMN IF EXISTS attachment_path`);
    await queryRunner.query(`ALTER TABLE expenses DROP COLUMN IF EXISTS employee_id`);
  }
}
