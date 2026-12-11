import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddReceiptNumberNormalizedUniqueness1797600000000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1
          FROM "customer_payments"
          WHERE NULLIF(BTRIM("receipt_number"), '') IS NOT NULL
          GROUP BY LOWER(BTRIM("receipt_number"))
          HAVING COUNT(*) > 1
        ) THEN
          RAISE EXCEPTION
            'Cannot enforce case-insensitive receipt-number uniqueness: existing duplicates need review.';
        END IF;
      END;
      $$
    `);

    await queryRunner.query(`
      ALTER TABLE "customer_payments"
      DROP CONSTRAINT IF EXISTS "UQ_97d7755106d3aad226830593662"
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS "UQ_customer_payments_receipt_number_normalized"
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_customer_payments_receipt_number_normalized"
      ON "customer_payments" (LOWER(BTRIM("receipt_number")))
      WHERE NULLIF(BTRIM("receipt_number"), '') IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "UQ_customer_payments_receipt_number_normalized"
    `);
    await queryRunner.query(`
      ALTER TABLE "customer_payments"
      ADD CONSTRAINT "UQ_97d7755106d3aad226830593662"
      UNIQUE ("receipt_number")
    `);
  }
}
