
import {
  MigrationInterface,
  QueryRunner,
  Table,
  TableColumn,
  TableIndex,
} from 'typeorm';

export class AddAuthenticationSessionSchema1795401000000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    if (!(await queryRunner.hasTable('user_sessions'))) {
      await queryRunner.createTable(
        new Table({
          name: 'user_sessions',
          columns: [
            {
              name: 'id',
              type: 'uuid',
              isPrimary: true,
            },
            {
              name: 'created_at',
              type: 'timestamp',
              default: 'now()',
            },
            {
              name: 'updated_at',
              type: 'timestamp',
              default: 'now()',
            },
            {
              name: 'user_id',
              type: 'uuid',
              isNullable: false,
            },
            {
              name: 'last_activity_at',
              type: 'timestamp',
            },
            {
              name: 'expires_at',
              type: 'timestamp',
            },
            {
              name: 'revoked_at',
              type: 'timestamp',
              isNullable: true,
            },
          ],
          foreignKeys: [
            {
              name: 'FK_user_sessions_user',
              columnNames: ['user_id'],
              referencedTableName: 'users',
              referencedColumnNames: ['id'],
              onDelete: 'CASCADE',
            },
          ],
        }),
        true,
      );
    }

    const sessionTable = await queryRunner.getTable('user_sessions');

    if (
      sessionTable &&
      !sessionTable.indices.some(
        (index) => index.name === 'IDX_user_sessions_user_id',
      )
    ) {
      await queryRunner.createIndex(
        'user_sessions',
        new TableIndex({
          name: 'IDX_user_sessions_user_id',
          columnNames: ['user_id'],
        }),
      );
    }

    if (
      sessionTable &&
      !sessionTable.indices.some(
        (index) => index.name === 'IDX_user_sessions_expires_at',
      )
    ) {
      await queryRunner.createIndex(
        'user_sessions',
        new TableIndex({
          name: 'IDX_user_sessions_expires_at',
          columnNames: ['expires_at'],
        }),
      );
    }

    const auditTable = await queryRunner.getTable('audit_logs');
    const userIdColumn = auditTable?.findColumnByName('user_id');

    if (userIdColumn && !userIdColumn.isNullable) {
      await queryRunner.changeColumn(
        'audit_logs',
        userIdColumn,
        new TableColumn({
          ...userIdColumn,
          isNullable: true,
        }),
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    if (await queryRunner.hasTable('user_sessions')) {
      await queryRunner.dropTable('user_sessions');
    }
  }
}
