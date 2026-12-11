
import 'reflect-metadata';
import AppDataSource from './deployment-data-source';

async function initializeFreshDatabase(): Promise<void> {
  try {
    console.log('Connecting to deployment database...');

    await AppDataSource.initialize();

    // Verify the actual connected database.
    const result = await AppDataSource.query(
      'SELECT current_database() AS database',
    );

    const currentDatabase = result[0]?.database;

    if (currentDatabase !== 'S_Account_db') {
      throw new Error(
        `Unsafe database connection: ${currentDatabase}`,
      );
    }

    console.log('Database verified:', currentDatabase);

    // Verify that all expected migrations are registered.
    if (AppDataSource.migrations.length !== 38) {
      throw new Error(
        `Expected 38 migrations, found ${AppDataSource.migrations.length}`,
      );
    }

    console.log('Registered migrations:', AppDataSource.migrations.length);

    // Refuse to initialize if public schema is not empty.
    const existingObjects = await AppDataSource.query(`
      SELECT c.relname AS name, c.relkind AS type
      FROM pg_class c
      INNER JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      ORDER BY c.relname
    `);

    if (existingObjects.length > 0) {
      console.error('Database is not empty:');
      console.table(existingObjects);

      throw new Error(
        'Initialization stopped. Public schema already contains objects.',
      );
    }

    console.log('Public schema is empty.');
    console.log('Starting database migrations...');

    // Execute all migrations in one transaction.
    const executedMigrations = await AppDataSource.runMigrations({
      transaction: 'all',
    });

    console.log('\nMigration initialization completed.');

    if (executedMigrations.length === 0) {
      console.log('No migrations were executed.');
    } else {
      console.log('Executed migrations:');

      for (const migration of executedMigrations) {
        console.log(`- ${migration.name}`);
      }
    }

    console.log('\nFresh database initialization successful.');
  } catch (error) {
    console.error('\nDatabase initialization failed.');

    if (error instanceof Error) {
      console.error(error.message);
    } else {
      console.error(error);
    }

    process.exitCode = 1;
  } finally {
    if (AppDataSource.isInitialized) {
      await AppDataSource.destroy();
    }
  }
}

void initializeFreshDatabase();
