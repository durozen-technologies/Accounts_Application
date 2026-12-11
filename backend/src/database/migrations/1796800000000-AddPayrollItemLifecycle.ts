import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPayrollItemLifecycle1796800000000
  implements MigrationInterface
{
  name = 'AddPayrollItemLifecycle1796800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const duplicates = await queryRunner.query(`
      SELECT "payroll_run_id", "employee_id"
      FROM "payroll_items"
      GROUP BY "payroll_run_id", "employee_id"
      HAVING count(*) > 1
      LIMIT 1
    `);
    if (duplicates.length > 0) {
      throw new Error(
        'Cannot add payroll item uniqueness while duplicate run/employee rows exist.',
      );
    }

    await queryRunner.query(`
      ALTER TABLE "payroll_items"
        ADD COLUMN "posting_journal_entry_id" uuid,
        ADD COLUMN "reversal_journal_entry_id" uuid,
        ADD COLUMN "reversed_at" TIMESTAMPTZ
    `);
    await queryRunner.query(`
      ALTER TABLE "payroll_items"
        ADD CONSTRAINT "FK_payroll_items_posting_journal_entry"
          FOREIGN KEY ("posting_journal_entry_id")
          REFERENCES "journal_entries"("id")
          ON DELETE NO ACTION ON UPDATE NO ACTION,
        ADD CONSTRAINT "FK_payroll_items_reversal_journal_entry"
          FOREIGN KEY ("reversal_journal_entry_id")
          REFERENCES "journal_entries"("id")
          ON DELETE NO ACTION ON UPDATE NO ACTION,
        ADD CONSTRAINT "UQ_payroll_items_run_employee"
          UNIQUE ("payroll_run_id", "employee_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "payroll_items"
        DROP CONSTRAINT "UQ_payroll_items_run_employee",
        DROP CONSTRAINT "FK_payroll_items_reversal_journal_entry",
        DROP CONSTRAINT "FK_payroll_items_posting_journal_entry",
        DROP COLUMN "reversed_at",
        DROP COLUMN "reversal_journal_entry_id",
        DROP COLUMN "posting_journal_entry_id"
    `);
  }
}
