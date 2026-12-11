import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateSharedParties1797100000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1
          FROM customers
          WHERE NULLIF(BTRIM(gstin), '') IS NOT NULL
          GROUP BY UPPER(BTRIM(gstin))
          HAVING COUNT(*) > 1
        ) OR EXISTS (
          SELECT 1
          FROM vendors
          WHERE NULLIF(BTRIM(gstin), '') IS NOT NULL
          GROUP BY UPPER(BTRIM(gstin))
          HAVING COUNT(*) > 1
        ) THEN
          RAISE EXCEPTION
            'Cannot create shared parties: duplicate GSTIN values exist within the same role.';
        END IF;
      END;
      $$
    `);

    await queryRunner.query(`
      CREATE TABLE "parties" (
        "id" uuid NOT NULL,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        "name" character varying NOT NULL,
        "business_name" character varying,
        "contact_person" character varying,
        "mobile" character varying NOT NULL,
        "email" character varying,
        "gstin" character varying,
        "address" character varying NOT NULL,
        "city" character varying NOT NULL,
        "state" character varying NOT NULL,
        "state_code" character varying NOT NULL,
        "pincode" character varying,
        CONSTRAINT "PK_parties" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_parties_gstin_normalized"
          CHECK (
            "gstin" IS NULL OR (
              "gstin" = UPPER(BTRIM("gstin")) AND "gstin" <> ''
            )
          )
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_parties_gstin"
      ON "parties" ("gstin")
      WHERE "gstin" IS NOT NULL
    `);

    await queryRunner.query('ALTER TABLE "customers" ADD "party_id" uuid');
    await queryRunner.query('ALTER TABLE "vendors" ADD "party_id" uuid');

    await queryRunner.query(`
      CREATE TEMPORARY TABLE "_party_customer_map" (
        "customer_id" uuid PRIMARY KEY,
        "party_id" uuid NOT NULL,
        "normalized_gstin" character varying
      ) ON COMMIT DROP
    `);
    await queryRunner.query(`
      INSERT INTO "_party_customer_map" (
        "customer_id", "party_id", "normalized_gstin"
      )
      SELECT
        "id",
        gen_random_uuid(),
        NULLIF(UPPER(BTRIM("gstin")), '')
      FROM "customers"
    `);

    await queryRunner.query(`
      INSERT INTO "parties" (
        "id", "created_at", "updated_at", "name", "business_name",
        "contact_person", "mobile", "email", "gstin", "address",
        "city", "state", "state_code", "pincode"
      )
      SELECT
        mapping."party_id", customer."created_at", customer."updated_at",
        customer."name", customer."business_name",
        customer."contact_person", customer."mobile", customer."email",
        mapping."normalized_gstin", customer."billing_address",
        customer."city", customer."state", customer."state_code",
        customer."pincode"
      FROM "customers" customer
      INNER JOIN "_party_customer_map" mapping
        ON mapping."customer_id" = customer."id"
    `);

    await queryRunner.query(`
      CREATE TEMPORARY TABLE "_party_vendor_map" (
        "vendor_id" uuid PRIMARY KEY,
        "party_id" uuid NOT NULL
      ) ON COMMIT DROP
    `);
    await queryRunner.query(`
      INSERT INTO "_party_vendor_map" ("vendor_id", "party_id")
      SELECT
        vendor."id",
        COALESCE(
          (
            SELECT customer_mapping."party_id"
            FROM "_party_customer_map" customer_mapping
            WHERE customer_mapping."normalized_gstin" =
              NULLIF(UPPER(BTRIM(vendor."gstin")), '')
          ),
          gen_random_uuid()
        )
      FROM "vendors" vendor
    `);

    await queryRunner.query(`
      INSERT INTO "parties" (
        "id", "created_at", "updated_at", "name", "business_name",
        "contact_person", "mobile", "email", "gstin", "address",
        "city", "state", "state_code", "pincode"
      )
      SELECT
        mapping."party_id", vendor."created_at", vendor."updated_at",
        vendor."name", NULL, vendor."contact_person", vendor."mobile",
        vendor."email", NULLIF(UPPER(BTRIM(vendor."gstin")), ''),
        vendor."address", vendor."city", vendor."state",
        vendor."state_code", vendor."pincode"
      FROM "vendors" vendor
      INNER JOIN "_party_vendor_map" mapping
        ON mapping."vendor_id" = vendor."id"
      WHERE NOT EXISTS (
        SELECT 1
        FROM "_party_customer_map" customer_mapping
        WHERE customer_mapping."normalized_gstin" =
          NULLIF(UPPER(BTRIM(vendor."gstin")), '')
      )
    `);

    await queryRunner.query(`
      UPDATE "customers" customer
      SET "party_id" = mapping."party_id"
      FROM "_party_customer_map" mapping
      WHERE mapping."customer_id" = customer."id"
    `);
    await queryRunner.query(`
      UPDATE "vendors" vendor
      SET "party_id" = mapping."party_id"
      FROM "_party_vendor_map" mapping
      WHERE mapping."vendor_id" = vendor."id"
    `);

    await queryRunner.query(`
      ALTER TABLE "customers"
      ALTER COLUMN "party_id" SET NOT NULL
    `);
    await queryRunner.query(`
      ALTER TABLE "vendors"
      ALTER COLUMN "party_id" SET NOT NULL
    `);
    await queryRunner.query(`
      ALTER TABLE "customers"
      ADD CONSTRAINT "UQ_customers_party_id" UNIQUE ("party_id")
    `);
    await queryRunner.query(`
      ALTER TABLE "vendors"
      ADD CONSTRAINT "UQ_vendors_party_id" UNIQUE ("party_id")
    `);
    await queryRunner.query(`
      ALTER TABLE "customers"
      ADD CONSTRAINT "FK_customers_party"
      FOREIGN KEY ("party_id") REFERENCES "parties"("id")
      ON DELETE NO ACTION ON UPDATE NO ACTION
    `);
    await queryRunner.query(`
      ALTER TABLE "vendors"
      ADD CONSTRAINT "FK_vendors_party"
      FOREIGN KEY ("party_id") REFERENCES "parties"("id")
      ON DELETE NO ACTION ON UPDATE NO ACTION
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "vendors" DROP CONSTRAINT "FK_vendors_party"',
    );
    await queryRunner.query(
      'ALTER TABLE "customers" DROP CONSTRAINT "FK_customers_party"',
    );
    await queryRunner.query(
      'ALTER TABLE "vendors" DROP CONSTRAINT "UQ_vendors_party_id"',
    );
    await queryRunner.query(
      'ALTER TABLE "customers" DROP CONSTRAINT "UQ_customers_party_id"',
    );
    await queryRunner.query('ALTER TABLE "vendors" DROP COLUMN "party_id"');
    await queryRunner.query('ALTER TABLE "customers" DROP COLUMN "party_id"');
    await queryRunner.query('DROP TABLE "parties"');
  }
}
