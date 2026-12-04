import { MigrationInterface, QueryRunner } from 'typeorm';
 
export class CreateUserSessions1795671000000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('user_sessions')) {
      return;
    }

    await queryRunner.query(`
      CREATE TABLE "user_sessions" (
        "id" uuid NOT NULL,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        "user_id" uuid NOT NULL,
        "last_activity_at" TIMESTAMP NOT NULL,
        "expires_at" TIMESTAMP NOT NULL,
        "revoked_at" TIMESTAMP,
        CONSTRAINT "PK_user_sessions" PRIMARY KEY ("id")
      )
    `);
 
    await queryRunner.query(`
      CREATE INDEX "IDX_user_sessions_user_id"
      ON "user_sessions" ("user_id")
    `);
 
    await queryRunner.query(`
      CREATE INDEX "IDX_user_sessions_expires_at"
      ON "user_sessions" ("expires_at")
    `);
  }
 
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX "public"."IDX_user_sessions_expires_at"
    `);
 
    await queryRunner.query(`
      DROP INDEX "public"."IDX_user_sessions_user_id"
    `);
 
    await queryRunner.query(`
      DROP TABLE "user_sessions"
    `);
  }
}