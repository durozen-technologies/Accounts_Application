import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddExpenseVoucherClassification1797000000000
  implements MigrationInterface
{
  name = 'AddExpenseVoucherClassification1797000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE expenses ADD COLUMN IF NOT EXISTS voucher_type varchar(20)`,
    );
    await queryRunner.query(
      `ALTER TABLE expenses ADD COLUMN IF NOT EXISTS voucher_no varchar(64)`,
    );
    await queryRunner.query(
      `ALTER TABLE expenses ADD COLUMN IF NOT EXISTS voucher_id varchar(100)`,
    );
    await queryRunner.query(
      `ALTER TABLE expenses ADD COLUMN IF NOT EXISTS non_voucher_reference varchar(64)`,
    );
    await queryRunner.query(
      `ALTER TABLE expenses ADD CONSTRAINT CHK_expenses_voucher_type CHECK (voucher_type IS NULL OR voucher_type IN ('VOUCHER', 'NON_VOUCHER'))`,
    );
    await queryRunner.query(
      `ALTER TABLE expenses ADD CONSTRAINT CHK_expenses_voucher_classification CHECK (
        (voucher_type IS NULL AND voucher_no IS NULL AND voucher_id IS NULL AND non_voucher_reference IS NULL)
        OR (voucher_type = 'VOUCHER' AND voucher_no IS NOT NULL AND voucher_id IS NOT NULL AND non_voucher_reference IS NULL)
        OR (voucher_type = 'NON_VOUCHER' AND voucher_no IS NULL AND voucher_id IS NULL AND non_voucher_reference IS NOT NULL)
      )`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS UQ_expenses_voucher_no ON expenses(voucher_no) WHERE voucher_no IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS UQ_expenses_voucher_id_normalized ON expenses(LOWER(voucher_id)) WHERE voucher_id IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS UQ_expenses_non_voucher_reference ON expenses(non_voucher_reference) WHERE non_voucher_reference IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS UQ_expenses_non_voucher_reference`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS UQ_expenses_voucher_id_normalized`,
    );
    await queryRunner.query(`DROP INDEX IF EXISTS UQ_expenses_voucher_no`);
    await queryRunner.query(
      `ALTER TABLE expenses DROP CONSTRAINT IF EXISTS CHK_expenses_voucher_classification`,
    );
    await queryRunner.query(
      `ALTER TABLE expenses DROP CONSTRAINT IF EXISTS CHK_expenses_voucher_type`,
    );
    await queryRunner.query(
      `ALTER TABLE expenses DROP COLUMN IF EXISTS non_voucher_reference`,
    );
    await queryRunner.query(
      `ALTER TABLE expenses DROP COLUMN IF EXISTS voucher_id`,
    );
    await queryRunner.query(
      `ALTER TABLE expenses DROP COLUMN IF EXISTS voucher_no`,
    );
    await queryRunner.query(
      `ALTER TABLE expenses DROP COLUMN IF EXISTS voucher_type`,
    );
  }
}
