import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddEmployeeEmploymentHistory1796500000000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "employees"
      ADD COLUMN "employment_history_complete" boolean NOT NULL DEFAULT false,
      ADD COLUMN "termination_effective_date" date
    `);

    await queryRunner.query(`
      CREATE TYPE "public"."employee_inactive_periods_inactive_type_enum"
      AS ENUM ('PAID', 'UNPAID')
    `);

    await queryRunner.query(`
      CREATE TABLE "employee_inactive_periods" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        "employee_id" uuid NOT NULL,
        "inactive_from" date NOT NULL,
        "inactive_to" date,
        "reactivation_date" date,
        "inactive_type" "public"."employee_inactive_periods_inactive_type_enum" NOT NULL,
        "reason" text NOT NULL,
        "created_by_id" uuid,
        CONSTRAINT "PK_employee_inactive_periods" PRIMARY KEY ("id"),
        CONSTRAINT "FK_employee_inactive_periods_employee"
          FOREIGN KEY ("employee_id") REFERENCES "employees"("id")
          ON DELETE RESTRICT,
        CONSTRAINT "FK_employee_inactive_periods_created_by"
          FOREIGN KEY ("created_by_id") REFERENCES "users"("id")
          ON DELETE RESTRICT,
        CONSTRAINT "CHK_employee_inactive_periods_dates"
          CHECK (
            ("inactive_to" IS NULL AND "reactivation_date" IS NULL)
            OR (
              "inactive_to" IS NOT NULL
              AND "inactive_to" >= "inactive_from"
              AND (
                "reactivation_date" IS NULL
                OR "reactivation_date" = "inactive_to" + 1
              )
            )
          )
      )
    `);

    await queryRunner.query(`
      CREATE INDEX "IDX_employee_inactive_periods_employee_from"
      ON "employee_inactive_periods" ("employee_id", "inactive_from")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX "public"."IDX_employee_inactive_periods_employee_from"
    `);
    await queryRunner.query(`DROP TABLE "employee_inactive_periods"`);
    await queryRunner.query(`
      DROP TYPE "public"."employee_inactive_periods_inactive_type_enum"
    `);
    await queryRunner.query(`
      ALTER TABLE "employees"
      DROP COLUMN "employment_history_complete",
      DROP COLUMN "termination_effective_date"
    `);
  }
}
