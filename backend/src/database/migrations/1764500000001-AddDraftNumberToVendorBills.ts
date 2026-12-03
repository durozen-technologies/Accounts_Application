
import { MigrationInterface, QueryRunner, TableColumn } from 'typeorm';
 
export class AddDraftNumberToVendorBills1764500000001
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    const tableExists = await queryRunner.hasTable('vendor_bills');
 
    if (!tableExists) {
      throw new Error('vendor_bills table does not exist');
    }
 
    const hasColumn = await queryRunner.hasColumn(
      'vendor_bills',
      'draft_number',
    );
 
    if (!hasColumn) {
      await queryRunner.addColumn(
        'vendor_bills',
        new TableColumn({
          name: 'draft_number',
          type: 'varchar',
          length: '100',
          isNullable: true,
        }),
      );
    }
  }
 
  public async down(queryRunner: QueryRunner): Promise<void> {
    const hasColumn = await queryRunner.hasColumn(
      'vendor_bills',
      'draft_number',
    );
 
    if (hasColumn) {
      await queryRunner.dropColumn('vendor_bills', 'draft_number');
    }
  }
}

 
 