import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUnallocatedAmountToCustomerPayments1795775577489
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "customer_payments"
      ADD COLUMN IF NOT EXISTS "unallocated_amount"
      numeric(18,2) NOT NULL DEFAULT 0
    `);

    await queryRunner.query(`
      UPDATE "customer_payments" AS payment
      SET "unallocated_amount" = GREATEST(
        payment."amount" - COALESCE((
          SELECT SUM(allocation."allocated_amount")
          FROM "payment_allocations" AS allocation
          WHERE allocation."payment_id" = payment."id"
        ), 0),
        0
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "customer_payments"
      DROP COLUMN IF EXISTS "unallocated_amount"
    `);
  }
}
