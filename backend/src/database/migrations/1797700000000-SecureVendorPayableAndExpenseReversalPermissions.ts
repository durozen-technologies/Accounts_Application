import { MigrationInterface, QueryRunner } from 'typeorm';

export class SecureVendorPayableAndExpenseReversalPermissions1797700000000
  implements MigrationInterface
{
  name =
    'SecureVendorPayableAndExpenseReversalPermissions1797700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "users"
      ALTER COLUMN "reversal_page_permissions"
      SET DEFAULT '{
        "JOURNAL_ENTRIES": true,
        "INVOICES": false,
        "EXPENSES": false,
        "RECEIVABLES": false,
        "PAYABLES": false,
        "VENDOR_BILLS": false,
        "EMPLOYEE_PAYROLL": false
      }'::jsonb
    `);

    await queryRunner.query(`
      UPDATE "users"
      SET "reversal_page_permissions" =
        COALESCE("reversal_page_permissions", '{}'::jsonb)
        || '{"EXPENSES": false, "PAYABLES": false}'::jsonb
      WHERE role = 'ACCOUNTANT'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "users"
      ALTER COLUMN "reversal_page_permissions"
      SET DEFAULT '{
        "JOURNAL_ENTRIES": true,
        "INVOICES": false,
        "EXPENSES": true,
        "RECEIVABLES": false,
        "PAYABLES": true,
        "VENDOR_BILLS": false,
        "EMPLOYEE_PAYROLL": false
      }'::jsonb
    `);
  }
}
