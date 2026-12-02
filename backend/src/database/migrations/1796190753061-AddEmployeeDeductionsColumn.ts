import { MigrationInterface, QueryRunner } from 'typeorm';
 
export class AddEmployeeDeductionsColumn1796190753061
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "employees"
      ADD "deductions" numeric(18,2) NOT NULL DEFAULT 0
    `);
  }
 
  public async down(queryRunner: QueryRunner): Promise<void> {
    const employeesWithDeductions = await queryRunner.query(`
      SELECT 1
      FROM "employees"
      WHERE "deductions" <> 0
      LIMIT 1
    `);
 
    if (employeesWithDeductions.length > 0) {
      throw new Error(
        'Cannot remove employees.deductions while nonzero deduction values exist.',
      );
    }
 
    await queryRunner.query(`
      ALTER TABLE "employees"
      DROP COLUMN "deductions"
    `);
  }
}
