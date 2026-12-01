import { randomInt } from 'node:crypto';
import { MigrationInterface, QueryRunner } from 'typeorm';

export class BackfillDraftNumbers1796103000000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `SELECT pg_advisory_xact_lock(hashtext($1))`,
      ['accounts_software_draft_number_generation'],
    );

    for (const tableName of ['vendor_bills', 'expenses']) {
      const drafts: Array<{ id: string }> = await queryRunner.query(`
        SELECT "id"
        FROM "${tableName}"
        WHERE "status" = 'DRAFT' AND "draft_number" IS NULL
        ORDER BY "id"
      `);

      for (const draft of drafts) {
        let draftNumber: string | null = null;

        for (let attempt = 0; attempt < 1_000_000; attempt += 1) {
          const digits = String(randomInt(1_000_000)).padStart(6, '0');
          const candidate = `DRAFT-${digits}`;
          const matches: Array<{ exists: boolean }> =
            await queryRunner.query(
              `
                SELECT EXISTS (
                  SELECT 1 FROM "vendor_bills" WHERE "draft_number" = $1
                  UNION ALL
                  SELECT 1 FROM "expenses" WHERE "draft_number" = $1
                ) AS "exists"
              `,
              [candidate],
            );

          if (!matches[0].exists) {
            draftNumber = candidate;
            break;
          }
        }

        if (!draftNumber) {
          throw new Error('No unique draft numbers are available');
        }

        await queryRunner.query(
          `
            UPDATE "${tableName}"
            SET "draft_number" = $1
            WHERE "id" = $2 AND "status" = 'DRAFT'
              AND "draft_number" IS NULL
          `,
          [draftNumber, draft.id],
        );
      }
    }
  }

  public async down(): Promise<void> {}
}
