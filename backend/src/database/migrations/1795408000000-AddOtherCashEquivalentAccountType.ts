import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddOtherCashEquivalentAccountType1795408000000 implements MigrationInterface {
  name = 'AddOtherCashEquivalentAccountType1795408000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TYPE "public"."cash_bank_accounts_account_type_enum" ADD VALUE IF NOT EXISTS 'OTHER_CASH_EQUIVALENT'`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // PostgreSQL does not support removing an enum value safely in-place.
    // The value remains harmless if this migration is rolled back.
  }
}
