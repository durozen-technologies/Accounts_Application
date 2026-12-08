import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { loadRootEnv } from '../config/root-env';

loadRootEnv();

const database = process.env.DEPLOYMENT_DB_NAME;
if (database !== 'S_Account_db') {
  throw new Error('Refusing deployment migration access: DEPLOYMENT_DB_NAME must be exactly S_Account_db.');
}

const host = process.env.DEPLOYMENT_DB_HOST;
const port = Number(process.env.DEPLOYMENT_DB_PORT);
const username = process.env.DEPLOYMENT_DB_USER;
const password = process.env.DEPLOYMENT_DB_PASSWORD;

if (!host || !Number.isInteger(port) || port <= 0 || !username || !password) {
  throw new Error('Deployment migration connection requires DEPLOYMENT_DB_HOST, DEPLOYMENT_DB_PORT, DEPLOYMENT_DB_USER and DEPLOYMENT_DB_PASSWORD.');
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
  synchronize: false,
  migrationsTransactionMode: 'all',
  extra: { max: 2 },
});
