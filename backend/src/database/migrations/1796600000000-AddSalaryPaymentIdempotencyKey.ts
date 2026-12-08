import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSalaryPaymentIdempotencyKey1796600000000 implements MigrationInterface {
  name = 'AddSalaryPaymentIdempotencyKey1796600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "salary_payments" ADD COLUMN "idempotency_key" character varying(128) UNIQUE',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "salary_payments" DROP COLUMN "idempotency_key"',
    );
  }
}
