import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddIdempotencyKeyToCustomerPayments1796040000000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "customer_payments"
      ADD COLUMN IF NOT EXISTS "idempotency_key" character varying(255)
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_customer_payments_idempotency_key"
      ON "customer_payments" ("idempotency_key")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_customer_payments_idempotency_key"
    `);

    await queryRunner.query(`
      ALTER TABLE "customer_payments"
      DROP COLUMN IF EXISTS "idempotency_key"
    `);
  }
}
