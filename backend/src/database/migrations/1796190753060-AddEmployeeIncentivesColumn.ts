import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddEmployeeIncentivesColumn1796190753060
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "employees"
      ADD "incentives" numeric(18,2) NOT NULL DEFAULT 0
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const employeesWithIncentives = await queryRunner.query(`
      SELECT 1
      FROM "employees"
      WHERE "incentives" <> 0
      LIMIT 1
    `);

    if (employeesWithIncentives.length > 0) {
      throw new Error(
        'Cannot remove employees.incentives while nonzero incentive values exist.',
      );
    }

    await queryRunner.query(`
      ALTER TABLE "employees"
      DROP COLUMN "incentives"
    `);
  }
}
