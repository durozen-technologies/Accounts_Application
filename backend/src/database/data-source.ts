import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';

dotenv.config();

if (process.env.NODE_ENV !== 'test') {
  throw new Error('Migration commands are test-only. Set NODE_ENV=test and use an isolated TEST_DB_* database.');
}

const database = process.env.TEST_DB_NAME;
if (!database || !/(^test[_-]|[_-]test$)/i.test(database)) {
  throw new Error('Refusing migration access: TEST_DB_NAME must clearly identify an isolated test database.');
}

export default new DataSource({
  type: 'postgres',
  host: process.env.TEST_DB_HOST || 'localhost',
  port: Number(process.env.TEST_DB_PORT || 5432),
  username: process.env.TEST_DB_USER || 'postgres',
  password: process.env.TEST_DB_PASSWORD,
  database,
  entities: [__dirname + '/../modules/**/*.entity{.ts,.js}'],
  migrations: [__dirname + '/migrations/[0-9]*{.ts,.js}'],
  migrationsTableName: 'typeorm_migrations',
  synchronize: false,
});
