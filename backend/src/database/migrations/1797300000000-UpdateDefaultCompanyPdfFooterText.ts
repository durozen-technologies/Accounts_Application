import { MigrationInterface, QueryRunner } from 'typeorm';

export class UpdateDefaultCompanyPdfFooterText1797300000000
  implements MigrationInterface
{
  name = 'UpdateDefaultCompanyPdfFooterText1797300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "company_settings"
      ALTER COLUMN "pdf_footer_text"
      SET DEFAULT 'This is a system-generated document by Durozen | www.durozen.in'
    `);
    await queryRunner.query(`
      UPDATE "company_settings"
      SET "pdf_footer_text" = 'This is a system-generated document by Durozen | www.durozen.in'
      WHERE "pdf_footer_text" IN (
        'This is a system-generated document by Durozen|www.durozen.in',
        'This is a system-generated document by Durozen|[www.durozen.in](http://www.durozen.in)'
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "company_settings"
      ALTER COLUMN "pdf_footer_text"
      SET DEFAULT 'This is a system-generated document by Durozen|www.durozen.in'
    `);
  }
}
