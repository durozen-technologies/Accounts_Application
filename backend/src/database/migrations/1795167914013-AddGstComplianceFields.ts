import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddGstComplianceFields1795167914013 implements MigrationInterface {
  name = 'AddGstComplianceFields1795167914013';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "vendor_bills" ADD COLUMN IF NOT EXISTS "cess_amount" numeric(18,2) NOT NULL DEFAULT '0'`);
    await queryRunner.query(`ALTER TABLE "vendor_bills" ADD COLUMN IF NOT EXISTS "is_reverse_charge" boolean NOT NULL DEFAULT false`);
    await queryRunner.query(`ALTER TABLE "vendor_bills" ADD COLUMN IF NOT EXISTS "itc_eligible" boolean NOT NULL DEFAULT true`);
    await queryRunner.query(`ALTER TABLE "vendor_bills" ADD COLUMN IF NOT EXISTS "itc_blocked_reason" text`);
    await queryRunner.query(`ALTER TABLE "vendor_bill_items" ADD COLUMN IF NOT EXISTS "cess_rate" numeric(5,2) NOT NULL DEFAULT '0'`);
    await queryRunner.query(`ALTER TABLE "vendor_bill_items" ADD COLUMN IF NOT EXISTS "cess_amount" numeric(18,2) NOT NULL DEFAULT '0'`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "vendor_bill_items" DROP COLUMN IF EXISTS "cess_amount"`);
    await queryRunner.query(`ALTER TABLE "vendor_bill_items" DROP COLUMN IF EXISTS "cess_rate"`);
    await queryRunner.query(`ALTER TABLE "vendor_bills" DROP COLUMN IF EXISTS "itc_blocked_reason"`);
    await queryRunner.query(`ALTER TABLE "vendor_bills" DROP COLUMN IF EXISTS "itc_eligible"`);
    await queryRunner.query(`ALTER TABLE "vendor_bills" DROP COLUMN IF EXISTS "is_reverse_charge"`);
    await queryRunner.query(`ALTER TABLE "vendor_bills" DROP COLUMN IF EXISTS "cess_amount"`);
  }
}
