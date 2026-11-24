
// import {
//   MigrationInterface,
//   QueryRunner,
//   TableColumn,
// } from 'typeorm';

// export class RemoveLoginLockoutFields1795392600000
//   implements MigrationInterface
// {
//   public async up(queryRunner: QueryRunner): Promise<void> {
//     if (
//       await queryRunner.hasColumn(
//         'users',
//         'lockout_until',
//       )
//     ) {
//       await queryRunner.dropColumn(
//         'users',
//         'lockout_until',
//       );
//     }

//     if (
//       await queryRunner.hasColumn(
//         'users',
//         'failed_login_attempts',
//       )
//     ) {
//       await queryRunner.dropColumn(
//         'users',
//         'failed_login_attempts',
//       );
//     }
//   }

//   public async down(queryRunner: QueryRunner): Promise<void> {
//     if (
//       !(await queryRunner.hasColumn(
//         'users',
//         'failed_login_attempts',
//       ))
//     ) {
//       await queryRunner.addColumn(
//         'users',
//         new TableColumn({
//           name: 'failed_login_attempts',
//           type: 'integer',
//           default: 0,
//           isNullable: false,
//         }),
//       );
//     }

//     if (
//       !(await queryRunner.hasColumn(
//         'users',
//         'lockout_until',
//       ))
//     ) {
//       await queryRunner.addColumn(
//         'users',
//         new TableColumn({
//           name: 'lockout_until',
//           type: 'timestamp',
//           isNullable: true,
//         }),
//       );
//     }
//   }
// }
