import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPdfFooterTextToCompanySettings1797200000000
  implements MigrationInterface
{
  name = 'AddPdfFooterTextToCompanySettings1797200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "company_settings"
      ADD COLUMN IF NOT EXISTS "pdf_footer_text" text
      NOT NULL DEFAULT 'This is a system-generated document by Durozen | www.durozen.in'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "company_settings"
      DROP COLUMN IF EXISTS "pdf_footer_text"
    `);
  }
}
