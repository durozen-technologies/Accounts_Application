import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPayrollEmploymentDayBreakdown1796500000001
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "payroll_items"
      ADD COLUMN "active_days" integer,
      ADD COLUMN "paid_inactive_days" integer,
      ADD COLUMN "unpaid_inactive_days" integer,
      ADD COLUMN "unpaid_salary_deduction" numeric(18, 2)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "payroll_items"
      DROP COLUMN "unpaid_salary_deduction",
      DROP COLUMN "unpaid_inactive_days",
      DROP COLUMN "paid_inactive_days",
      DROP COLUMN "active_days"
    `);
  }
}
