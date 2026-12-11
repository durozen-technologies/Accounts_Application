import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddEmployeeId1796700000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "employees"
      ADD COLUMN "employee_id" character varying,
      ADD CONSTRAINT "UQ_employees_employee_id" UNIQUE ("employee_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "employees"
      DROP CONSTRAINT "UQ_employees_employee_id",
      DROP COLUMN "employee_id"
    `);
  }
}
