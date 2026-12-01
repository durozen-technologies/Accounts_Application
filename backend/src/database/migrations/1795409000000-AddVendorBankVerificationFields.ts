import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddVendorBankVerificationFields1795409000000 implements MigrationInterface {
  name = 'AddVendorBankVerificationFields1795409000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "vendors"
      ADD COLUMN IF NOT EXISTS "bank_verification_status"
        varchar(20) DEFAULT 'NOT_SUBMITTED'
    `);

    await queryRunner.query(`
      ALTER TABLE "vendors"
      ADD COLUMN IF NOT EXISTS "bank_verified_by_id" uuid NULL
    `);

    await queryRunner.query(`
      ALTER TABLE "vendors"
      ADD COLUMN IF NOT EXISTS "bank_verified_at" timestamp NULL
    `);

    await queryRunner.query(`
      ALTER TABLE "vendors"
      ADD COLUMN IF NOT EXISTS "bank_verification_notes" text NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "vendors"
      DROP COLUMN IF EXISTS "bank_verification_notes"
    `);

    await queryRunner.query(`
      ALTER TABLE "vendors"
      DROP COLUMN IF EXISTS "bank_verified_at"
    `);

    await queryRunner.query(`
      ALTER TABLE "vendors"
      DROP COLUMN IF EXISTS "bank_verified_by_id"
    `);

    await queryRunner.query(`
      ALTER TABLE "vendors"
      DROP COLUMN IF EXISTS "bank_verification_status"
    `);
  }
}