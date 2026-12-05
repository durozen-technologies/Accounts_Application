import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddNotificationEventMetadata1796190753064
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "notifications"
        ADD COLUMN "title" character varying(120),
        ADD COLUMN "module" character varying(50),
        ADD COLUMN "related_record_id" uuid,
        ADD COLUMN "event_key" character varying(255)
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX "IDX_notifications_user_event_key"
      ON "notifications" ("user_id", "event_key")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const notificationsWithEventMetadata = await queryRunner.query(`
      SELECT 1
      FROM "notifications"
      WHERE "title" IS NOT NULL
         OR "module" IS NOT NULL
         OR "related_record_id" IS NOT NULL
         OR "event_key" IS NOT NULL
      LIMIT 1
    `);

    if (notificationsWithEventMetadata.length > 0) {
      throw new Error(
        'Cannot remove notification event metadata while it is in use.',
      );
    }

    await queryRunner.query(`
      DROP INDEX "public"."IDX_notifications_user_event_key"
    `);

    await queryRunner.query(`
      ALTER TABLE "notifications"
        DROP COLUMN "title",
        DROP COLUMN "module",
        DROP COLUMN "related_record_id",
        DROP COLUMN "event_key"
    `);
  }
}
