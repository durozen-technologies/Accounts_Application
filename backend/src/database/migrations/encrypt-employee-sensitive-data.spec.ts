import { DataSource, QueryRunner } from 'typeorm';
import { vi } from 'vitest';
import {
  destroyDataSourcePreservingError,
  EmployeeSensitiveDataMigrationCleanupError,
  EmployeeSensitiveDataMigrationError,
  getMigrationPort,
  migrateEmployeeSensitiveData,
  reportCliFailure,
  runMigrationCli,
} from './encrypt-employee-sensitive-data';
import { EmployeeDataEncryptionService } from '../../modules/employees/employee-data-encryption.service';

type TestEmployee = {
  id: string;
  pan: string | null;
  uan: string | null;
  esi_number: string | null;
  bank_name: string | null;
  bank_account_number: string | null;
  bank_ifsc: string | null;
};

function createEncryptionServiceMock() {
  const encryptedValues = new Map<string, string>();
  let nextCiphertext = 0;
  return {
    encrypt: vi.fn((plaintext: string) => {
      const encrypted = `enc:v1:test-${++nextCiphertext}`;
      encryptedValues.set(encrypted, plaintext);
      return encrypted;
    }),
    decrypt: vi.fn((encrypted: string) => {
      if (encrypted === 'enc:v1:existing-valid') return 'existing plaintext';
      const plaintext = encryptedValues.get(encrypted);
      if (plaintext === undefined) throw new Error('Invalid encrypted value');
      return plaintext;
    }),
  };
}

function employee(overrides: Partial<TestEmployee> = {}): TestEmployee {
  return {
    id: 'employee-id',
    pan: null,
    uan: null,
    esi_number: null,
    bank_name: null,
    bank_account_number: null,
    bank_ifsc: null,
    ...overrides,
  };
}

function createQueryRunnerMock(
  rows: TestEmployee[],
  options: {
    identity?: {
      database_name: string;
      server_address: string | null;
      server_port: number | string | null;
    };
    missingColumns?: string[];
    connectError?: Error;
    commitError?: Error;
    rollbackError?: Error;
    releaseError?: Error;
    updateReturnedRows?: number;
    updateAffected?: number;
  } = {},
) {
  const identity = options.identity ?? {
    database_name: 'S_Account_db',
    server_address: '::1',
    server_port: 5432,
  };
  let cursorIndex = 0;
  let transactionActive = false;
  const updates: {
    sql: string;
    parameters: unknown[];
    useStructuredResult: boolean;
  }[] = [];
  const queryRunner = {
    connect: vi.fn(async () => {
      if (options.connectError) throw options.connectError;
    }),
    startTransaction: vi.fn(async () => {
      transactionActive = true;
    }),
    commitTransaction: vi.fn(async () => {
      if (options.commitError) throw options.commitError;
      transactionActive = false;
    }),
    rollbackTransaction: vi.fn(async () => {
      if (options.rollbackError) throw options.rollbackError;
      transactionActive = false;
    }),
    release: vi.fn(async () => {
      if (options.releaseError) throw options.releaseError;
    }),
    get isTransactionActive() {
      return transactionActive;
    },
    query: vi.fn(
      async (
        sql: string,
        parameters: unknown[] = [],
        useStructuredResult = false,
      ) => {
        if (sql.startsWith('SELECT current_database()')) return [identity];
        if (sql.includes('"information_schema"."columns"')) {
          return [
            'pan',
            'uan',
            'esi_number',
            'bank_name',
            'bank_account_number',
            'bank_ifsc',
            'updated_at',
          ]
            .map((column_name) => ({
              column_name,
              character_maximum_length: 255,
            }))
            .filter(
              (column) => !options.missingColumns?.includes(column.column_name),
            );
        }
        if (sql.startsWith('FETCH FORWARD')) {
          const batch = rows.slice(cursorIndex, cursorIndex + 100);
          cursorIndex += batch.length;
          return batch;
        }
        if (sql.startsWith('UPDATE "employees"')) {
          updates.push({ sql, parameters, useStructuredResult });
          const records = Array.from(
            { length: options.updateReturnedRows ?? 1 },
            (_, index) => ({ id: `updated-employee-${index + 1}` }),
          );
          const affected = options.updateAffected ?? records.length;
          return useStructuredResult
            ? { records, affected }
            : [records, affected];
        }
        return [];
      },
    ),
  };

  return {
    queryRunner: queryRunner as unknown as QueryRunner,
    updates,
    startTransaction: queryRunner.startTransaction,
    commitTransaction: queryRunner.commitTransaction,
    rollbackTransaction: queryRunner.rollbackTransaction,
    release: queryRunner.release,
  };
}

async function captureError(action: () => Promise<unknown>): Promise<unknown> {
  try {
    await action();
  } catch (error) {
    return error;
  }
  throw new Error('Expected action to fail');
}

async function withCliState(
  envOverrides: Record<string, string>,
  args: string[],
  action: () => Promise<void>,
): Promise<void> {
  const originalArgv = process.argv;
  const originalEnv = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(envOverrides)) {
    originalEnv.set(key, process.env[key]);
    process.env[key] = value;
  }
  process.argv = [...originalArgv.slice(0, 2), ...args];

  try {
    await action();
  } finally {
    process.argv = originalArgv;
    for (const [key, value] of originalEnv) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

describe('migrateEmployeeSensitiveData', () => {
  it('encrypts plaintext and verifies each newly encrypted value before updating', async () => {
    const row = employee({
      pan: 'test-pan-value',
      bank_ifsc: 'test-ifsc-value',
    });
    const runner = createQueryRunnerMock([row]);
    const encryptionService = createEncryptionServiceMock();

    const report = await migrateEmployeeSensitiveData(
      runner.queryRunner,
      encryptionService as unknown as EmployeeDataEncryptionService,
      'apply',
    );

    expect(runner.updates).toHaveLength(1);
    expect(runner.updates[0].useStructuredResult).toBe(true);
    expect(runner.updates[0].parameters).toEqual([
      'enc:v1:test-1',
      'enc:v1:test-2',
      'employee-id',
    ]);
    expect(runner.updates[0].parameters).not.toContain('test-pan-value');
    expect(runner.updates[0].parameters).not.toContain('test-ifsc-value');
    expect(encryptionService.decrypt).toHaveBeenCalledWith('enc:v1:test-1');
    expect(encryptionService.decrypt).toHaveBeenCalledWith('enc:v1:test-2');
    expect(report.fields.pan.wouldEncrypt).toBe(1);
    expect(report.fields.pan.encrypted).toBe(1);
    expect(report.fields.bank_ifsc.encrypted).toBe(1);
    expect(runner.commitTransaction).toHaveBeenCalledOnce();
    expect(runner.rollbackTransaction).not.toHaveBeenCalled();
  });

  it.each([
    ['zero returned rows', 0, 0],
    ['multiple returned rows', 2, 2],
  ] as const)(
    'rejects an update with %s and rolls back',
    async (_description, returnedRows, affected) => {
      const runner = createQueryRunnerMock(
        [employee({ pan: 'test-pan-value' })],
        {
          updateReturnedRows: returnedRows,
          updateAffected: affected,
        },
      );

      await expect(
        migrateEmployeeSensitiveData(
          runner.queryRunner,
          createEncryptionServiceMock() as unknown as EmployeeDataEncryptionService,
          'apply',
        ),
      ).rejects.toThrow('was not updated exactly once');

      expect(runner.updates).toHaveLength(1);
      expect(runner.updates[0].useStructuredResult).toBe(true);
      expect(runner.rollbackTransaction).toHaveBeenCalledOnce();
      expect(runner.commitTransaction).not.toHaveBeenCalled();
    },
  );

  it('rejects encrypted output that does not decrypt to the original plaintext', async () => {
    const runner = createQueryRunnerMock([employee({ pan: 'test-pan-value' })]);
    const encryptionService = createEncryptionServiceMock();
    encryptionService.decrypt.mockReturnValue('different plaintext');

    await expect(
      migrateEmployeeSensitiveData(
        runner.queryRunner,
        encryptionService as unknown as EmployeeDataEncryptionService,
        'apply',
      ),
    ).rejects.toThrow('Could not encrypt and verify pan');

    expect(runner.updates).toHaveLength(0);
    expect(runner.rollbackTransaction).toHaveBeenCalledOnce();
    expect(runner.commitTransaction).not.toHaveBeenCalled();
  });

  it('preserves NULL and empty or whitespace-only values', async () => {
    const runner = createQueryRunnerMock([
      employee({
        pan: null,
        uan: '',
        esi_number: ' \t\n ',
      }),
    ]);
    const encryptionService = createEncryptionServiceMock();

    const report = await migrateEmployeeSensitiveData(
      runner.queryRunner,
      encryptionService as unknown as EmployeeDataEncryptionService,
      'apply',
    );

    expect(runner.updates).toHaveLength(0);
    expect(report.fields.pan.nullValues).toBe(1);
    expect(report.fields.pan.nonNull).toBe(0);
    expect(report.fields.uan.emptyOrWhitespace).toBe(1);
    expect(report.fields.esi_number.emptyOrWhitespace).toBe(1);
    expect(encryptionService.encrypt).not.toHaveBeenCalled();
    expect(runner.commitTransaction).toHaveBeenCalledOnce();
  });

  it('skips an already encrypted value only after successful decryption', async () => {
    const runner = createQueryRunnerMock([
      employee({ pan: 'enc:v1:existing-valid' }),
    ]);
    const encryptionService = createEncryptionServiceMock();

    const report = await migrateEmployeeSensitiveData(
      runner.queryRunner,
      encryptionService as unknown as EmployeeDataEncryptionService,
      'apply',
    );

    expect(encryptionService.decrypt).toHaveBeenCalledWith(
      'enc:v1:existing-valid',
    );
    expect(encryptionService.encrypt).not.toHaveBeenCalled();
    expect(runner.updates).toHaveLength(0);
    expect(report.fields.pan.alreadyEncrypted).toBe(1);
  });

  it.each([
    ['malformed v1 ciphertext', 'enc:v1:malformed'],
    ['unsupported ciphertext version', 'enc:v2:unsupported'],
  ])('rejects %s and rolls back', async (_description, value) => {
    const runner = createQueryRunnerMock([employee({ pan: value })]);
    const encryptionService = createEncryptionServiceMock();

    await expect(
      migrateEmployeeSensitiveData(
        runner.queryRunner,
        encryptionService as unknown as EmployeeDataEncryptionService,
        'apply',
      ),
    ).rejects.toBeInstanceOf(EmployeeSensitiveDataMigrationError);

    expect(runner.rollbackTransaction).toHaveBeenCalledOnce();
    expect(runner.commitTransaction).not.toHaveBeenCalled();
  });

  it('rolls back earlier row updates when a later row fails validation', async () => {
    const runner = createQueryRunnerMock([
      employee({ pan: 'first-row-plaintext' }),
      employee({ id: 'second-employee', uan: 'enc:v1:tampered' }),
    ]);
    const encryptionService = createEncryptionServiceMock();

    await expect(
      migrateEmployeeSensitiveData(
        runner.queryRunner,
        encryptionService as unknown as EmployeeDataEncryptionService,
        'apply',
      ),
    ).rejects.toThrow('Invalid or unauthenticated encrypted envelope');

    expect(runner.updates).toHaveLength(1);
    expect(runner.rollbackTransaction).toHaveBeenCalledOnce();
    expect(runner.commitTransaction).not.toHaveBeenCalled();
  });

  it('rolls back when commit fails', async () => {
    const commitError = new Error('commit failed');
    const runner = createQueryRunnerMock(
      [employee({ pan: 'test-pan-value' })],
      { commitError },
    );

    await expect(
      migrateEmployeeSensitiveData(
        runner.queryRunner,
        createEncryptionServiceMock() as unknown as EmployeeDataEncryptionService,
        'apply',
      ),
    ).rejects.toBe(commitError);

    expect(runner.commitTransaction).toHaveBeenCalledOnce();
    expect(runner.rollbackTransaction).toHaveBeenCalledOnce();
    expect(runner.release).toHaveBeenCalledOnce();
  });

  it('rolls back when encryption output would exceed the existing column length', async () => {
    const runner = createQueryRunnerMock([
      employee({ bank_name: 'long bank name value' }),
    ]);
    const encryptionService = createEncryptionServiceMock();
    encryptionService.encrypt.mockReturnValue(`enc:v1:${'x'.repeat(260)}`);
    encryptionService.decrypt.mockReturnValue('long bank name value');

    await expect(
      migrateEmployeeSensitiveData(
        runner.queryRunner,
        encryptionService as unknown as EmployeeDataEncryptionService,
        'apply',
      ),
    ).rejects.toThrow('Encrypted value exceeds column capacity for bank_name');

    expect(runner.updates).toHaveLength(0);
    expect(runner.rollbackTransaction).toHaveBeenCalledOnce();
    expect(runner.commitTransaction).not.toHaveBeenCalled();
  });

  it('reports dry-run counts without issuing updates and rolls back the read-only transaction', async () => {
    const runner = createQueryRunnerMock([
      employee({ bank_name: 'test-bank-name' }),
    ]);
    const encryptionService = createEncryptionServiceMock();

    const report = await migrateEmployeeSensitiveData(
      runner.queryRunner,
      encryptionService as unknown as EmployeeDataEncryptionService,
      'dry-run',
    );

    expect(report.rowsWouldUpdate).toBe(1);
    expect(report.rowsUpdated).toBe(0);
    expect(report.fields.bank_name.wouldEncrypt).toBe(1);
    expect(runner.updates).toHaveLength(0);
    expect(runner.queryRunner.query).toHaveBeenCalledWith(
      'SET TRANSACTION READ ONLY',
    );
    expect(runner.queryRunner.query).toHaveBeenCalledWith(
      "SET LOCAL statement_timeout = '30000ms'",
    );
    expect(runner.rollbackTransaction).toHaveBeenCalledOnce();
    expect(runner.commitTransaction).not.toHaveBeenCalled();
  });

  it('allows the exact lowercase account_db target in dry-run mode', async () => {
    const runner = createQueryRunnerMock([employee({ pan: 'test-pan-value' })], {
      identity: {
        database_name: 'account_db',
        server_address: '::1',
        server_port: 5432,
      },
    });

    const report = await migrateEmployeeSensitiveData(
      runner.queryRunner,
      createEncryptionServiceMock() as unknown as EmployeeDataEncryptionService,
      'dry-run',
    );

    expect(report.rowsWouldUpdate).toBe(1);
    expect(report.rowsUpdated).toBe(0);
    expect(runner.updates).toHaveLength(0);
    expect(runner.rollbackTransaction).toHaveBeenCalledOnce();
    expect(runner.commitTransaction).not.toHaveBeenCalled();
  });

  it('refuses an unverified database target before scanning employees', async () => {
    const runner = createQueryRunnerMock([employee({ pan: 'test-value' })], {
      identity: {
        database_name: 'unexpected_database',
        server_address: '::1',
        server_port: 5432,
      },
    });

    await expect(
      migrateEmployeeSensitiveData(
        runner.queryRunner,
        createEncryptionServiceMock() as unknown as EmployeeDataEncryptionService,
        'dry-run',
      ),
    ).rejects.toThrow('not the confirmed local target');

    expect(runner.queryRunner.query).not.toHaveBeenCalledWith(
      expect.stringContaining('DECLARE'),
    );
    expect(runner.rollbackTransaction).toHaveBeenCalledOnce();
    expect(runner.commitTransaction).not.toHaveBeenCalled();
  });

  it('refuses a server port mismatch before scanning employees', async () => {
    const runner = createQueryRunnerMock([employee({ pan: 'test-value' })], {
      identity: {
        database_name: 'S_Account_db',
        server_address: '::1',
        server_port: 5433,
      },
    });

    await expect(
      migrateEmployeeSensitiveData(
        runner.queryRunner,
        createEncryptionServiceMock() as unknown as EmployeeDataEncryptionService,
        'dry-run',
      ),
    ).rejects.toThrow('expected port');

    expect(runner.queryRunner.query).not.toHaveBeenCalledWith(
      expect.stringContaining('information_schema'),
      expect.anything(),
    );
    expect(runner.rollbackTransaction).toHaveBeenCalledOnce();
  });

  it('refuses to proceed when updated_at is absent from the schema', async () => {
    const runner = createQueryRunnerMock([employee()], {
      missingColumns: ['updated_at'],
    });

    await expect(
      migrateEmployeeSensitiveData(
        runner.queryRunner,
        createEncryptionServiceMock() as unknown as EmployeeDataEncryptionService,
        'dry-run',
      ),
    ).rejects.toThrow('update-date columns could not be verified');

    expect(runner.queryRunner.query).not.toHaveBeenCalledWith(
      expect.stringContaining('DECLARE'),
    );
    expect(runner.rollbackTransaction).toHaveBeenCalledOnce();
  });
});

describe('migration cleanup failures', () => {
  it('preserves the migration error and distinguishes a rollback failure', async () => {
    const rollbackError = new Error('rollback failed');
    const runner = createQueryRunnerMock(
      [employee({ pan: 'enc:v1:tampered' })],
      { rollbackError },
    );

    const error = await captureError(() =>
      migrateEmployeeSensitiveData(
        runner.queryRunner,
        createEncryptionServiceMock() as unknown as EmployeeDataEncryptionService,
        'apply',
      ),
    );

    expect(error).toBeInstanceOf(EmployeeSensitiveDataMigrationCleanupError);
    const cleanupError = error as EmployeeSensitiveDataMigrationCleanupError;
    expect(cleanupError.originalError).toBeInstanceOf(
      EmployeeSensitiveDataMigrationError,
    );
    expect(cleanupError.rollbackError).toBe(rollbackError);
    expect(cleanupError.queryRunnerReleaseError).toBeUndefined();
    expect(runner.release).toHaveBeenCalledOnce();
  });

  it('does not let release failure mask a connection failure', async () => {
    const connectError = new Error('connection failed');
    const releaseError = new Error('release failed');
    const runner = createQueryRunnerMock([], { connectError, releaseError });

    const error = await captureError(() =>
      migrateEmployeeSensitiveData(
        runner.queryRunner,
        createEncryptionServiceMock() as unknown as EmployeeDataEncryptionService,
        'apply',
      ),
    );

    expect(error).toBeInstanceOf(EmployeeSensitiveDataMigrationCleanupError);
    const cleanupError = error as EmployeeSensitiveDataMigrationCleanupError;
    expect(cleanupError.originalError).toBe(connectError);
    expect(cleanupError.queryRunnerReleaseError).toBe(releaseError);
  });

  it('does not let dataSource.destroy failure mask the migration error', async () => {
    const migrationError = new Error('migration failed');
    const destroyError = new Error('destroy failed');
    const dataSource = {
      destroy: vi.fn(async () => {
        throw destroyError;
      }),
    };

    const error = await captureError(() =>
      destroyDataSourcePreservingError(dataSource, migrationError),
    );

    expect(error).toBeInstanceOf(EmployeeSensitiveDataMigrationCleanupError);
    const cleanupError = error as EmployeeSensitiveDataMigrationCleanupError;
    expect(cleanupError.originalError).toBe(migrationError);
    expect(cleanupError.dataSourceDestroyError).toBe(destroyError);
  });
});

describe('getMigrationPort', () => {
  it('uses the confirmed PostgreSQL port when unset or explicitly configured', () => {
    expect(getMigrationPort()).toBe(5432);
    expect(getMigrationPort('5432')).toBe(5432);
  });

  it('rejects a configured port other than the confirmed PostgreSQL port', () => {
    expect(() => getMigrationPort('5433')).toThrow(
      'Migration requires PostgreSQL port 5432',
    );
    expect(() => getMigrationPort('invalid')).toThrow(
      'Migration requires PostgreSQL port 5432',
    );
  });
});

describe('migration CLI preflight', () => {
  it('accepts the exact lowercase account_db target with the existing local protections', async () => {
    const initialize = vi
      .spyOn(DataSource.prototype, 'initialize')
      .mockRejectedValue(new Error('database connection blocked in test'));

    try {
      await withCliState(
        {
          DB_NAME: 'account_db',
          DB_PORT: '5432',
          DB_HOST: '::1',
          DB_PASSWORD: 'test-password',
        },
        ['--dry-run'],
        async () => {
          await expect(runMigrationCli()).rejects.toThrow(
            'database connection blocked in test',
          );
        },
      );
      expect(initialize).toHaveBeenCalledOnce();
    } finally {
      initialize.mockRestore();
    }
  });

  it.each([
    [
      'database name mismatch',
      { DB_NAME: 'not-the-target', DB_PORT: '5432', DB_HOST: '::1' },
      [],
      'explicitly configured database does not match',
    ],
    [
      'configured port mismatch',
      { DB_NAME: 'S_Account_db', DB_PORT: '5433', DB_HOST: '::1' },
      [],
      'Migration requires PostgreSQL port 5432',
    ],
    [
      'non-loopback host',
      { DB_NAME: 'S_Account_db', DB_PORT: '5432', DB_HOST: 'db.example.test' },
      [],
      'Migration requires a loopback database host',
    ],
    [
      'missing database password',
      {
        DB_NAME: 'S_Account_db',
        DB_PORT: '5432',
        DB_HOST: '::1',
        DB_PASSWORD: '',
      },
      [],
      'DB_PASSWORD is required for the migration',
    ],
    [
      'apply without backup confirmation',
      { DB_NAME: 'S_Account_db', DB_PORT: '5432', DB_HOST: '::1' },
      ['--apply'],
      '--apply requires --confirm-backup',
    ],
  ])(
    'rejects %s without initializing a datasource',
    async (_case, env, args, expected) => {
      const initialize = vi
        .spyOn(DataSource.prototype, 'initialize')
        .mockRejectedValue(new Error('database connection blocked in test'));

      try {
        await withCliState(env, args, async () => {
          await expect(runMigrationCli()).rejects.toThrow(expected);
        });
        expect(initialize).not.toHaveBeenCalled();
      } finally {
        initialize.mockRestore();
      }
    },
  );
});

describe('migration CLI error reporting', () => {
  it('reports cleanup stages separately without printing unsafe error details', () => {
    const sensitiveDetails = [
      'database-password-sentinel',
      'encryption-key-sentinel',
      'employee-value-sentinel',
      'sql-parameter-sentinel',
    ];
    const output: string[] = [];
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation((...args) => {
        output.push(args.map(String).join(' '));
      });

    try {
      reportCliFailure(
        new EmployeeSensitiveDataMigrationCleanupError(
          'unsafe wrapper details',
          {
            originalError: new Error(sensitiveDetails[0]),
            hasOriginalError: true,
            rollbackError: new Error(sensitiveDetails[1]),
            queryRunnerReleaseError: new Error(sensitiveDetails[2]),
            dataSourceDestroyError: new Error(sensitiveDetails[3]),
          },
        ),
      );

      expect(output).toEqual([
        'Employee sensitive-data migration failed.',
        'Original migration failure: details suppressed for safety',
        'Rollback failure: details suppressed for safety',
        'queryRunner.release() failure: details suppressed for safety',
        'dataSource.destroy() failure: details suppressed for safety',
      ]);
      for (const sensitiveDetail of sensitiveDetails) {
        expect(output.join('\n')).not.toContain(sensitiveDetail);
      }
    } finally {
      errorSpy.mockRestore();
    }
  });
});
