import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddEmployeePayrollReversalPermission1796680000000
  implements MigrationInterface
{
  name = 'AddEmployeePayrollReversalPermission1796680000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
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

    await queryRunner.query(`
      UPDATE "users"
      SET "reversal_page_permissions" = jsonb_set(
        COALESCE("reversal_page_permissions", '{}'::jsonb),
        '{EMPLOYEE_PAYROLL}',
        'false'::jsonb,
        true
      )
      WHERE NOT (
        COALESCE("reversal_page_permissions", '{}'::jsonb)
        ? 'EMPLOYEE_PAYROLL'
      )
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
        "VENDOR_BILLS": false
      }'::jsonb
    `);

    await queryRunner.query(`
      UPDATE "users"
      SET "reversal_page_permissions" =
        COALESCE("reversal_page_permissions", '{}'::jsonb)
        - 'EMPLOYEE_PAYROLL'
    `);
  }
}
