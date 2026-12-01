import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddVendorBillItcClassification1795404000000 implements MigrationInterface {
  name = 'AddVendorBillItcClassification1795404000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS vendor_bill_itc_classifications (id uuid PRIMARY KEY, created_at TIMESTAMP NOT NULL DEFAULT now(), updated_at TIMESTAMP NOT NULL DEFAULT now(), vendor_bill_id uuid NOT NULL UNIQUE REFERENCES vendor_bills(id) ON DELETE CASCADE, status varchar(20) NOT NULL DEFAULT 'UNREVIEWED', reviewed_by_id uuid REFERENCES users(id), reviewed_at TIMESTAMP, notes text)`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_vendor_bill_itc_status ON vendor_bill_itc_classifications(status)`);
    await queryRunner.query(`INSERT INTO vendor_bill_itc_classifications (id, created_at, updated_at, vendor_bill_id, status) SELECT bill.id, now(), now(), bill.id, 'UNREVIEWED' FROM vendor_bills bill ON CONFLICT (vendor_bill_id) DO NOTHING`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS vendor_bill_itc_classifications');
  }
}
