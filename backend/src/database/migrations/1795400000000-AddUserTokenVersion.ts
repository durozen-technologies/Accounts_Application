import {
  MigrationInterface,
  QueryRunner,
  TableColumn,
} from 'typeorm';

export class AddUserTokenVersion1795400000000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasColumn('users', 'token_version')) {
      return;
    }

    await queryRunner.addColumn(
      'users',
      new TableColumn({
        name: 'token_version',
        type: 'integer',
        default: 0,
        isNullable: false,
      }),
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasColumn('users', 'token_version')) {
      await queryRunner.dropColumn('users', 'token_version');
    }
  }
}
