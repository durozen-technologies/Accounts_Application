import { ConfigService } from '@nestjs/config';
import { getRequiredEnv } from '../../config/root-env';
import { DataSource, QueryRunner } from 'typeorm';
import { EmployeeDataEncryptionService } from '../../modules/employees/employee-data-encryption.service';
import { loadRootEnv } from '../../config/root-env';

const EMPLOYEE_SENSITIVE_FIELDS = [
  'pan',
  'uan',
  'esi_number',
  'bank_name',
  'bank_account_number',
  'bank_ifsc',
] as const;
const BATCH_SIZE = 100;
const STATEMENT_TIMEOUT_MS = 30_000;
const CURSOR_NAME = 'employee_sensitive_data_migration_cursor';
const TARGET_DATABASES = new Set(['S_Account_db', 'Account_db', 'account_db']);
const TARGET_POSTGRES_PORT = 5432;

type SensitiveEmployeeField = (typeof EMPLOYEE_SENSITIVE_FIELDS)[number];
type MigrationMode = 'dry-run' | 'apply';
type MigrationOptions = {
  mode: MigrationMode;
  hostOverride?: string;
};

type EmployeeRow = {
  id: string;
} & Record<SensitiveEmployeeField, string | null>;

type FieldReport = {
  nullValues: number;
  nonNull: number;
  emptyOrWhitespace: number;
  plaintext: number;
  alreadyEncrypted: number;
  wouldEncrypt: number;
  encrypted: number;
};

export type EmployeeSensitiveDataMigrationReport = {
  mode: MigrationMode;
  employeesScanned: number;
  rowsWouldUpdate: number;
  rowsUpdated: number;
  fields: Record<SensitiveEmployeeField, FieldReport>;
};

export class EmployeeSensitiveDataMigrationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmployeeSensitiveDataMigrationError';
  }
}

type CleanupFailureDetails = {
  originalError: unknown;
  hasOriginalError: boolean;
  rollbackError?: unknown;
  queryRunnerReleaseError?: unknown;
  dataSourceDestroyError?: unknown;
};

export class EmployeeSensitiveDataMigrationCleanupError extends EmployeeSensitiveDataMigrationError {
  readonly originalError!: unknown;
  readonly hasOriginalError!: boolean;
  readonly rollbackError!: unknown;
  readonly queryRunnerReleaseError!: unknown;
  readonly dataSourceDestroyError!: unknown;

  constructor(message: string, details: CleanupFailureDetails) {
    super(message);
    this.name = 'EmployeeSensitiveDataMigrationCleanupError';
    Object.defineProperties(this, {
      originalError: { value: details.originalError },
      hasOriginalError: { value: details.hasOriginalError },
      rollbackError: { value: details.rollbackError },
      queryRunnerReleaseError: { value: details.queryRunnerReleaseError },
      dataSourceDestroyError: { value: details.dataSourceDestroyError },
    });
  }
}

type CleanupStage =
  'rollbackError' | 'queryRunnerReleaseError' | 'dataSourceDestroyError';

function preserveCleanupFailure(
  primaryError: unknown,
  stage: CleanupStage,
  cleanupError: unknown,
): EmployeeSensitiveDataMigrationCleanupError {
  const prior =
    primaryError instanceof EmployeeSensitiveDataMigrationCleanupError
      ? primaryError
      : undefined;
  const details: CleanupFailureDetails = {
    originalError: prior ? prior.originalError : primaryError,
    hasOriginalError: prior
      ? prior.hasOriginalError
      : primaryError !== undefined,
    rollbackError: prior?.rollbackError,
    queryRunnerReleaseError: prior?.queryRunnerReleaseError,
    dataSourceDestroyError: prior?.dataSourceDestroyError,
  };
  details[stage] = cleanupError;

  const failedStages = [
    details.rollbackError ? 'rollback' : undefined,
    details.queryRunnerReleaseError ? 'query runner release' : undefined,
    details.dataSourceDestroyError ? 'data source destroy' : undefined,
  ].filter((value): value is string => value !== undefined);
  const message = details.hasOriginalError
    ? `Migration failed; the original error is preserved; cleanup failed during ${failedStages.join(' and ')}`
    : `Migration cleanup failed during ${failedStages.join(' and ')}`;
  return new EmployeeSensitiveDataMigrationCleanupError(message, details);
}

export function getMigrationPort(configuredPort?: string): number {
  if (configuredPort === undefined) {
    return TARGET_POSTGRES_PORT;
  }
  const port = Number(configuredPort);
  if (!Number.isInteger(port) || port !== TARGET_POSTGRES_PORT) {
    throw new EmployeeSensitiveDataMigrationError(
      `Migration requires PostgreSQL port ${TARGET_POSTGRES_PORT}`,
    );
  }
  return port;
}

export async function destroyDataSourcePreservingError(
  dataSource: Pick<DataSource, 'destroy'>,
  originalError?: unknown,
): Promise<void> {
  try {
    await dataSource.destroy();
  } catch (destroyError) {
    throw preserveCleanupFailure(
      originalError,
      'dataSourceDestroyError',
      destroyError,
    );
  }
}

function createFieldReport(): FieldReport {
  return {
    nullValues: 0,
    nonNull: 0,
    emptyOrWhitespace: 0,
    plaintext: 0,
    alreadyEncrypted: 0,
    wouldEncrypt: 0,
    encrypted: 0,
  };
}

function isBlank(value: string): boolean {
  return value.trim().length === 0;
}

function isLoopbackHost(host: string): boolean {
  const normalizedHost = host.toLowerCase();
  return (
    normalizedHost === 'localhost' ||
    normalizedHost === '::1' ||
    /^127(?:\.\d{1,3}){3}$/.test(normalizedHost)
  );
}

function isLoopbackAddress(address: string | null): boolean {
  return (
    address === '::1' ||
    address === '::1/128' ||
    /^127(?:\.\d{1,3}){3}(?:\/\d+)?$/.test(address ?? '') ||
    /^::ffff:127(?:\.\d{1,3}){3}(?:\/\d+)?$/.test(address ?? '')
  );
}

function isExistingCiphertext(
  value: string,
  encryptionService: EmployeeDataEncryptionService,
  field: SensitiveEmployeeField,
  rowNumber: number,
): boolean {
  if (!value.startsWith('enc:')) return false;
  if (!value.startsWith('enc:v1:')) {
    throw new EmployeeSensitiveDataMigrationError(
      `Unsupported or malformed encrypted envelope in ${field} at employee row ${rowNumber}`,
    );
  }

  try {
    encryptionService.decrypt(value);
  } catch {
    throw new EmployeeSensitiveDataMigrationError(
      `Invalid or unauthenticated encrypted envelope in ${field} at employee row ${rowNumber}`,
    );
  }
  return true;
}

export async function migrateEmployeeSensitiveData(
  queryRunner: QueryRunner,
  encryptionService: EmployeeDataEncryptionService,
  mode: MigrationMode,
): Promise<EmployeeSensitiveDataMigrationReport> {
  const fieldReports = {} as Record<SensitiveEmployeeField, FieldReport>;
  for (const field of EMPLOYEE_SENSITIVE_FIELDS) {
    fieldReports[field] = createFieldReport();
  }

  const report: EmployeeSensitiveDataMigrationReport = {
    mode,
    employeesScanned: 0,
    rowsWouldUpdate: 0,
    rowsUpdated: 0,
    fields: fieldReports,
  };
  let transactionStarted = false;
  let failed = false;
  let failure: unknown;
  let completedReport: EmployeeSensitiveDataMigrationReport | undefined;

  try {
    await queryRunner.connect();
    await queryRunner.startTransaction();
    transactionStarted = true;
    await queryRunner.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    if (mode === 'dry-run') {
      await queryRunner.query('SET TRANSACTION READ ONLY');
    }
    await queryRunner.query(
      `SET LOCAL statement_timeout = '${STATEMENT_TIMEOUT_MS}ms'`,
    );

    const identity = (await queryRunner.query(
      'SELECT current_database() AS database_name, inet_server_addr()::text AS server_address, inet_server_port() AS server_port',
    )) as {
      database_name: string;
      server_address: string | null;
      server_port: number | string | null;
    }[];
    if (
      !TARGET_DATABASES.has(identity[0]?.database_name ?? '') ||
      !isLoopbackAddress(identity[0]?.server_address ?? null) ||
      Number(identity[0]?.server_port) !== TARGET_POSTGRES_PORT
    ) {
      throw new EmployeeSensitiveDataMigrationError(
        'Refusing migration because the connected database is not the confirmed local target on the expected port',
      );
    }

    const columnLimits = (await queryRunner.query(
      `SELECT "column_name", "character_maximum_length"
       FROM "information_schema"."columns"
       WHERE "table_schema" = current_schema()
         AND "table_name" = 'employees'
         AND "column_name" = ANY($1::text[])`,
      [[...EMPLOYEE_SENSITIVE_FIELDS, 'updated_at']],
    )) as {
      column_name: string;
      character_maximum_length: number | null;
    }[];
    const requiredColumns = [...EMPLOYEE_SENSITIVE_FIELDS, 'updated_at'];
    if (
      requiredColumns.some(
        (column) =>
          !columnLimits.some((metadata) => metadata.column_name === column),
      )
    ) {
      throw new EmployeeSensitiveDataMigrationError(
        'The employee sensitive-data or update-date columns could not be verified',
      );
    }
    const maxLengthByField = new Map(
      EMPLOYEE_SENSITIVE_FIELDS.map((field) => {
        const metadata = columnLimits.find(
          (column) => column.column_name === field,
        );
        return [
          field,
          metadata?.character_maximum_length === null
            ? null
            : Number(metadata?.character_maximum_length),
        ];
      }),
    );

    const fieldList = EMPLOYEE_SENSITIVE_FIELDS.map(
      (field) => `"${field}"`,
    ).join(', ');
    const lockClause = mode === 'apply' ? ' FOR UPDATE' : '';
    await queryRunner.query(
      `DECLARE ${CURSOR_NAME} NO SCROLL CURSOR FOR
       SELECT "id", ${fieldList}
       FROM "employees"
       ORDER BY "id"${lockClause}`,
    );

    while (true) {
      const rows = (await queryRunner.query(
        `FETCH FORWARD ${BATCH_SIZE} FROM ${CURSOR_NAME}`,
      )) as EmployeeRow[];
      if (rows.length === 0) break;

      for (const row of rows) {
        report.employeesScanned += 1;
        const rowNumber = report.employeesScanned;
        const encryptedPatch: Partial<Record<SensitiveEmployeeField, string>> =
          {};

        for (const field of EMPLOYEE_SENSITIVE_FIELDS) {
          const value = row[field];
          if (value === null) {
            report.fields[field].nullValues += 1;
            continue;
          }
          if (typeof value !== 'string') {
            throw new EmployeeSensitiveDataMigrationError(
              `Invalid stored value type in ${field} at employee row ${rowNumber}`,
            );
          }

          const fieldReport = report.fields[field];
          fieldReport.nonNull += 1;
          if (isBlank(value)) {
            fieldReport.emptyOrWhitespace += 1;
            continue;
          }

          if (
            isExistingCiphertext(value, encryptionService, field, rowNumber)
          ) {
            fieldReport.alreadyEncrypted += 1;
            continue;
          }

          fieldReport.plaintext += 1;
          let encryptedValue: string;
          try {
            encryptedValue = encryptionService.encrypt(value);
            if (!encryptedValue.startsWith('enc:v1:')) {
              throw new Error('Unexpected encryption envelope');
            }
            if (encryptionService.decrypt(encryptedValue) !== value) {
              throw new Error('Encryption verification mismatch');
            }
          } catch {
            throw new EmployeeSensitiveDataMigrationError(
              `Could not encrypt and verify ${field} at employee row ${rowNumber}`,
            );
          }
          const maxLength = maxLengthByField.get(field);
          if (
            maxLength !== null &&
            maxLength !== undefined &&
            encryptedValue.length > maxLength
          ) {
            throw new EmployeeSensitiveDataMigrationError(
              `Encrypted value exceeds column capacity for ${field} at employee row ${rowNumber}`,
            );
          }

          encryptedPatch[field] = encryptedValue;
          fieldReport.wouldEncrypt += 1;
        }

        const fieldsToUpdate = EMPLOYEE_SENSITIVE_FIELDS.filter(
          (field) => encryptedPatch[field] !== undefined,
        );
        if (fieldsToUpdate.length === 0) continue;

        report.rowsWouldUpdate += 1;
        if (mode === 'dry-run') continue;

        const assignments = fieldsToUpdate.map(
          (field, index) => `"${field}" = $${index + 1}`,
        );
        assignments.push('"updated_at" = CURRENT_TIMESTAMP');
        const parameters = fieldsToUpdate.map((field) => encryptedPatch[field]);
        parameters.push(row.id);

        const updateResult = (await queryRunner.query(
          `UPDATE "employees"
           SET ${assignments.join(', ')}
           WHERE "id" = $${parameters.length}
           RETURNING "id"`,
          parameters,
          true,
        )) as { records: { id: string }[]; affected?: number };
        if (updateResult.records.length !== 1 || updateResult.affected !== 1) {
          throw new EmployeeSensitiveDataMigrationError(
            `Employee row ${rowNumber} was not updated exactly once`,
          );
        }

        report.rowsUpdated += 1;
        for (const field of fieldsToUpdate) {
          report.fields[field].encrypted += 1;
        }
      }
    }

    await queryRunner.query(`CLOSE ${CURSOR_NAME}`);
    if (mode === 'dry-run') {
      await queryRunner.rollbackTransaction();
    } else {
      await queryRunner.commitTransaction();
    }
    transactionStarted = false;
    completedReport = report;
  } catch (error) {
    if (transactionStarted && queryRunner.isTransactionActive) {
      try {
        await queryRunner.rollbackTransaction();
        transactionStarted = false;
      } catch (rollbackError) {
        failure = preserveCleanupFailure(error, 'rollbackError', rollbackError);
        failed = true;
      }
    }
    if (!failed) {
      failure = error;
      failed = true;
    }
  } finally {
    try {
      await queryRunner.release();
    } catch (releaseError) {
      failure = preserveCleanupFailure(
        failed ? failure : undefined,
        'queryRunnerReleaseError',
        releaseError,
      );
      failed = true;
    }
  }
  if (failed) throw failure;
  if (!completedReport) {
    throw new EmployeeSensitiveDataMigrationError(
      'Migration completed without producing a report',
    );
  }
  return completedReport;
}

function getMigrationOptions(args: string[]): MigrationOptions {
  const hostArguments = args.filter((arg) => arg.startsWith('--host='));
  const modeArguments = args.filter((arg) => !arg.startsWith('--host='));
  const allowedArgs = new Set(['--dry-run', '--apply', '--confirm-backup']);
  if (
    hostArguments.length > 1 ||
    modeArguments.some((arg) => !allowedArgs.has(arg))
  ) {
    throw new Error('Unsupported migration argument');
  }

  const apply = modeArguments.includes('--apply');
  const dryRun = modeArguments.includes('--dry-run');
  const confirmBackup = modeArguments.includes('--confirm-backup');
  if (apply && dryRun) {
    throw new Error('Choose either --dry-run or --apply');
  }
  if (apply && !confirmBackup) {
    throw new Error('--apply requires --confirm-backup');
  }
  if (!apply && confirmBackup) {
    throw new Error('--confirm-backup is only valid with --apply');
  }
  const hostOverride = hostArguments[0]?.slice('--host='.length);
  if (hostOverride && !isLoopbackHost(hostOverride)) {
    throw new Error('Migration host override must be a loopback address');
  }
  if (apply && hostOverride !== '::1') {
    throw new Error('Apply mode requires the confirmed --host=::1 target');
  }
  return { mode: apply ? 'apply' : 'dry-run', hostOverride };
}

export async function runMigrationCli(): Promise<void> {
  loadRootEnv();
  const options = getMigrationOptions(process.argv.slice(2));
  const database = getRequiredEnv('DB_NAME');
  if (!database || !TARGET_DATABASES.has(database)) {
    throw new Error(
      'The explicitly configured database does not match the migration target',
    );
  }
  const port = getMigrationPort(getRequiredEnv('DB_PORT'));
  const host = options.hostOverride ?? getRequiredEnv('DB_HOST');
  if (!isLoopbackHost(host)) {
    throw new Error('Migration requires a loopback database host');
  }
  const password = process.env.DB_PASSWORD;
  if (!password) {
    throw new Error('DB_PASSWORD is required for the migration.');
  }
  const username = getRequiredEnv('DB_USER');

  const dataSource = new DataSource({
    type: 'postgres',
    host,
    port,
    username,
    password,
    database,
    entities: [],
    synchronize: false,
    migrationsRun: false,
    logging: false,
    connectTimeoutMS: 5000,
  });

  let initialized = false;
  let failed = false;
  let failure: unknown;
  let report: EmployeeSensitiveDataMigrationReport | undefined;
  try {
    await dataSource.initialize();
    initialized = true;
    const encryptionService = new EmployeeDataEncryptionService(
      new ConfigService({
        EMPLOYEE_DATA_ENCRYPTION_KEY: process.env.EMPLOYEE_DATA_ENCRYPTION_KEY,
      }),
    );
    const queryRunner = dataSource.createQueryRunner();
    report = await migrateEmployeeSensitiveData(
      queryRunner,
      encryptionService,
      options.mode,
    );
  } catch (error) {
    failure = error;
    failed = true;
  } finally {
    if (initialized) {
      try {
        await destroyDataSourcePreservingError(
          dataSource,
          failed ? failure : undefined,
        );
      } catch (destroyError) {
        failure = destroyError;
        failed = true;
      }
    }
  }
  if (failed) throw failure;
  if (!report) {
    throw new EmployeeSensitiveDataMigrationError(
      'Migration completed without producing a report',
    );
  }
  console.log(JSON.stringify(report, null, 2));
}

function safeFailureSummary(error: unknown): string {
  if (
    error instanceof EmployeeSensitiveDataMigrationError &&
    !(error instanceof EmployeeSensitiveDataMigrationCleanupError)
  ) {
    return error.message;
  }
  return 'details suppressed for safety';
}

export function reportCliFailure(error: unknown): void {
  if (error instanceof EmployeeSensitiveDataMigrationCleanupError) {
    console.error('Employee sensitive-data migration failed.');
    if (error.hasOriginalError) {
      console.error(
        `Original migration failure: ${safeFailureSummary(error.originalError)}`,
      );
    } else {
      console.error('Original migration failure: none.');
    }
    if (error.rollbackError !== undefined) {
      console.error(
        `Rollback failure: ${safeFailureSummary(error.rollbackError)}`,
      );
    }
    if (error.queryRunnerReleaseError !== undefined) {
      console.error(
        `queryRunner.release() failure: ${safeFailureSummary(error.queryRunnerReleaseError)}`,
      );
    }
    if (error.dataSourceDestroyError !== undefined) {
      console.error(
        `dataSource.destroy() failure: ${safeFailureSummary(error.dataSourceDestroyError)}`,
      );
    }
    return;
  }

  if (error instanceof EmployeeSensitiveDataMigrationError) {
    console.error(error.message);
  } else {
    console.error(
      'Employee sensitive-data migration failed; details suppressed for safety.',
    );
  }
}

if (require.main === module) {
  runMigrationCli().catch((error: unknown) => {
    reportCliFailure(error);
    process.exitCode = 1;
  });
}
