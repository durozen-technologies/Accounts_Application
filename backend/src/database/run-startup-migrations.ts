import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { getRequiredEnv, loadRootEnv } from '../config/root-env';

loadRootEnv();

async function runStartupMigrations(): Promise<void> {
  const dbPort = Number(process.env.DB_PORT || 5432);
  const dbSsl = (process.env.DB_SSL || 'false').toLowerCase() === 'true';

  const dataSource = new DataSource({
    type: 'postgres',
    host: process.env.DB_HOST || 'localhost',
    port: dbPort,
    username: getRequiredEnv('DB_USER'),
    password: getRequiredEnv('DB_PASSWORD'),
    database: getRequiredEnv('DB_NAME'),
    ssl: dbSsl ? { rejectUnauthorized: true } : false,
    migrations: [__dirname + '/migrations/[0-9]*{.ts,.js}'],
    migrationsTableName: 'typeorm_migrations',
    synchronize: false,
  });

  try {
    await dataSource.initialize();
    const executed = await dataSource.runMigrations({ transaction: 'each' });
    console.log(
      executed.length > 0
        ? `Executed ${executed.length} startup migration(s).`
        : 'Database schema is up to date.',
    );
  } finally {
    if (dataSource.isInitialized) {
      await dataSource.destroy();
    }
  }
}

runStartupMigrations().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error('Startup migration failed:', message);
  process.exit(1);
});
