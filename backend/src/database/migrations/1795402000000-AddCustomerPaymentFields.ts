import {
  MigrationInterface,
  QueryRunner,
  TableColumn,
} from 'typeorm';

export class AddCustomerPaymentFields1795402000000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    if (
      !(await queryRunner.hasColumn(
        'customer_payments',
        'unallocated_amount',
      ))
    ) {
      await queryRunner.addColumn(
        'customer_payments',
        new TableColumn({
          name: 'unallocated_amount',
          type: 'numeric',
          precision: 18,
          scale: 2,
          default: 0,
          isNullable: false,
        }),
      );
    }

    if (
      !(await queryRunner.hasColumn(
        'customer_payments',
        'idempotency_key',
      ))
    ) {
      await queryRunner.addColumn(
        'customer_payments',
        new TableColumn({
          name: 'idempotency_key',
          type: 'varchar',
          isUnique: true,
          isNullable: true,
        }),
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (
      await queryRunner.hasColumn(
        'customer_payments',
        'idempotency_key',
      )
    ) {
      await queryRunner.dropColumn(
        'customer_payments',
        'idempotency_key',
      );
    }

    if (
      await queryRunner.hasColumn(
        'customer_payments',
        'unallocated_amount',
      )
    ) {
      await queryRunner.dropColumn(
        'customer_payments',
        'unallocated_amount',
      );
    }
  }
}
