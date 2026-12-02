

import { MigrationInterface, QueryRunner } from 'typeorm';
 
export class CreateEmployeeSalaryAdvances1796190753062

  implements MigrationInterface

{

  public async up(queryRunner: QueryRunner): Promise<void> {

    await queryRunner.query(`

      CREATE TYPE "public"."employee_salary_advances_status_enum"

      AS ENUM (

        'PENDING_APPROVAL',

        'APPROVED',

        'REJECTED',

        'CANCELLED',

        'ACTIVE',

        'COMPLETED'

      )

    `);
 
    await queryRunner.query(`

      CREATE TABLE "employee_salary_advances" (

        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),

        "created_at" TIMESTAMP NOT NULL DEFAULT now(),

        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),

        "employee_id" uuid NOT NULL,

        "advance_amount" numeric(18,2) NOT NULL,

        "reason" text NOT NULL,

        "request_date" date NOT NULL,

        "recovery_start_month" varchar(7) NOT NULL,

        "monthly_recovery_amount" numeric(18,2) NOT NULL,

        "number_of_instalments" integer NOT NULL,

        "expected_final_recovery_month" varchar(7) NOT NULL,

        "recovered_amount" numeric(18,2) NOT NULL DEFAULT 0,

        "outstanding_balance" numeric(18,2) NOT NULL,

        "status" "public"."employee_salary_advances_status_enum"

          NOT NULL DEFAULT 'PENDING_APPROVAL',

        "approved_by_id" uuid,

        "approved_at" TIMESTAMP,

        "rejected_by_id" uuid,

        "rejected_at" TIMESTAMP,

        CONSTRAINT "PK_employee_salary_advances" PRIMARY KEY ("id"),

        CONSTRAINT "FK_salary_advance_employee"

          FOREIGN KEY ("employee_id") REFERENCES "employees"("id")

          ON DELETE RESTRICT,

        CONSTRAINT "FK_salary_advance_approved_by"

          FOREIGN KEY ("approved_by_id") REFERENCES "users"("id")

          ON DELETE RESTRICT,

        CONSTRAINT "FK_salary_advance_rejected_by"

          FOREIGN KEY ("rejected_by_id") REFERENCES "users"("id")

          ON DELETE RESTRICT

      )

    `);

  }
 
  public async down(queryRunner: QueryRunner): Promise<void> {

    await queryRunner.query(`

      DROP TABLE "employee_salary_advances"

    `);
 
    await queryRunner.query(`

      DROP TYPE "public"."employee_salary_advances_status_enum"

    `);

  }

}

 