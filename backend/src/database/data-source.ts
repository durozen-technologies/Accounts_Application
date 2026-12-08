import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { loadRootEnv } from '../config/root-env';

loadRootEnv();

if (process.env.NODE_ENV !== 'test') {
  throw new Error('Migration commands are test-only. Set NODE_ENV=test and use an isolated TEST_DB_* database.');
}

const database = process.env.TEST_DB_NAME;
if (!database || !/(^test[_-]|[_-]test$)/i.test(database)) {
  throw new Error('Refusing migration access: TEST_DB_NAME must clearly identify an isolated test database.');
}
const host = process.env.TEST_DB_HOST;
const port = Number(process.env.TEST_DB_PORT);
const username = process.env.TEST_DB_USER;
const password = process.env.TEST_DB_PASSWORD;
if (!host || !Number.isInteger(port) || port <= 0 || !username || !password) {
  throw new Error(
    'Test migration connection requires TEST_DB_HOST, TEST_DB_PORT, TEST_DB_USER and TEST_DB_PASSWORD.',
  );
}

export default new DataSource({
  type: 'postgres',
  host,
  port,
  username,
  password,
  database,
  entities: [__dirname + '/../modules/**/*.entity{.ts,.js}'],
  migrations: [__dirname + '/migrations/[0-9]*{.ts,.js}'],
  migrationsTableName: 'typeorm_migrations',
  synchronize: false,
});
