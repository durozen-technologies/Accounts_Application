

import { MigrationInterface, QueryRunner } from 'typeorm';
 
export class CreateEmployeeSalaryAdvanceRecoveryAllocations1796190753063

  implements MigrationInterface

{

  public async up(queryRunner: QueryRunner): Promise<void> {

    await queryRunner.query(`

      CREATE TABLE "employee_salary_advance_recovery_allocations" (

        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),

        "created_at" TIMESTAMP NOT NULL DEFAULT now(),

        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),

        "payroll_item_id" uuid NOT NULL,

        "payroll_run_id" uuid NOT NULL,

        "employee_salary_advance_id" uuid NOT NULL,

        "amount" numeric(18,2) NOT NULL,

        CONSTRAINT "PK_employee_salary_advance_recovery_allocations"

          PRIMARY KEY ("id"),

        CONSTRAINT "UQ_salary_advance_recovery_run_advance"

          UNIQUE ("payroll_run_id", "employee_salary_advance_id"),

        CONSTRAINT "FK_salary_advance_recovery_payroll_item"

          FOREIGN KEY ("payroll_item_id")

          REFERENCES "payroll_items"("id") ON DELETE CASCADE,

        CONSTRAINT "FK_salary_advance_recovery_payroll_run"

          FOREIGN KEY ("payroll_run_id")

          REFERENCES "payroll_runs"("id") ON DELETE CASCADE,

        CONSTRAINT "FK_salary_advance_recovery_advance"

          FOREIGN KEY ("employee_salary_advance_id")

          REFERENCES "employee_salary_advances"("id") ON DELETE RESTRICT

      )

    `);

  }
 
  public async down(queryRunner: QueryRunner): Promise<void> {

    await queryRunner.query(`

      DROP TABLE "employee_salary_advance_recovery_allocations"

    `);

  }

}

 