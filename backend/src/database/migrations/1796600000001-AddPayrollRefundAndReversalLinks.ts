import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPayrollRefundAndReversalLinks1796600000001
  implements MigrationInterface
{
  name = 'AddPayrollRefundAndReversalLinks1796600000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "account_transactions" ADD COLUMN "salary_payment_id" uuid',
    );
    await queryRunner.query(
      'ALTER TABLE "payroll_runs" ADD COLUMN "reversal_journal_entry_id" uuid',
    );
    await queryRunner.query(
      'ALTER TABLE "account_transactions" ADD CONSTRAINT "FK_account_transactions_salary_payment" FOREIGN KEY ("salary_payment_id") REFERENCES "salary_payments"("id") ON DELETE NO ACTION ON UPDATE NO ACTION',
    );
    await queryRunner.query(
      'ALTER TABLE "payroll_runs" ADD CONSTRAINT "FK_payroll_runs_reversal_journal_entry" FOREIGN KEY ("reversal_journal_entry_id") REFERENCES "journal_entries"("id") ON DELETE NO ACTION ON UPDATE NO ACTION',
    );
    await queryRunner.query(
      'CREATE INDEX "IDX_account_transactions_salary_payment_id" ON "account_transactions" ("salary_payment_id")',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'DROP INDEX "IDX_account_transactions_salary_payment_id"',
    );
    await queryRunner.query(
      'ALTER TABLE "payroll_runs" DROP CONSTRAINT "FK_payroll_runs_reversal_journal_entry"',
    );
    await queryRunner.query(
      'ALTER TABLE "account_transactions" DROP CONSTRAINT "FK_account_transactions_salary_payment"',
    );
    await queryRunner.query(
      'ALTER TABLE "payroll_runs" DROP COLUMN "reversal_journal_entry_id"',
    );
    await queryRunner.query(
      'ALTER TABLE "account_transactions" DROP COLUMN "salary_payment_id"',
    );
  }
}
