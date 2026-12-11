import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { QueryFailedError, QueryRunner } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { Employee } from './entities/employee.entity';
import { EmployeeInactivePeriod } from './entities/employee-inactive-period.entity';
import { EmployeesService } from './employees.service';
import { EmployeeStatus } from '../../shared/enums/employee-status.enum';
import { InactivePeriodType } from './inactive-period-type.enum';

type HarnessOptions = {
  maxSuffix?: bigint;
  existingEmployeeId?: string;
  sequenceLastValue?: bigint;
  sequenceIsCalled?: boolean;
  failFirstSave?: boolean;
  saveFailure?: Error;
  sequenceSetupError?: Error;
  sequenceRollbackError?: Error;
  sequenceReleaseError?: Error;
  createRollbackError?: Error;
  createReleaseError?: Error;
};

function createEncryptionServiceMock() {
  let ciphertextCount = 0;
  return {
    encrypt: vi.fn(
      (_plaintext: string) => `enc:v1:test-ciphertext-${++ciphertextCount}`,
    ),
    decrypt: vi.fn((encryptedValue: string) => {
      if (encryptedValue === 'enc:v1:valid-input') return 'validated';
      throw new Error('Invalid encrypted value');
    }),
  };
}

function createHarness(options: HarnessOptions = {}) {
  let sequenceLastValue = options.sequenceLastValue ?? 1n;
  let sequenceIsCalled = options.sequenceIsCalled ?? false;
  let saveCount = 0;
  const savedEmployees: Partial<Employee>[] = [];
  const queryCalls: { sql: string; parameters?: unknown[] }[] = [];
  const queryRunners: {
    rollbackTransaction: ReturnType<typeof vi.fn>;
    release: ReturnType<typeof vi.fn>;
  }[] = [];
  const encryptionService = createEncryptionServiceMock();
  let queryRunnerCount = 0;

  const dataSource = {
    createQueryRunner: vi.fn(() => {
      const runnerIndex = queryRunnerCount++;
      let transactionActive = false;
      const runner = {
        connect: vi.fn(async () => undefined),
        startTransaction: vi.fn(async () => {
          transactionActive = true;
        }),
        commitTransaction: vi.fn(async () => {
          transactionActive = false;
        }),
        rollbackTransaction: vi.fn(async () => {
          const rollbackError =
            runnerIndex === 0
              ? options.sequenceRollbackError
              : options.createRollbackError;
          if (rollbackError) throw rollbackError;
          transactionActive = false;
        }),
        release: vi.fn(async () => {
          const releaseError =
            runnerIndex === 0
              ? options.sequenceReleaseError
              : options.createReleaseError;
          if (releaseError) throw releaseError;
        }),
        get isTransactionActive() {
          return transactionActive;
        },
        query: vi.fn(async (sql: string, parameters?: unknown[]) => {
          queryCalls.push({ sql, parameters });
          if (sql.includes('pg_advisory_xact_lock')) return [];
          if (sql.includes('CREATE SEQUENCE IF NOT EXISTS')) {
            if (options.sequenceSetupError) {
              throw options.sequenceSetupError;
            }
            return [];
          }
          if (sql.includes('MAX(SUBSTRING(employee_code')) {
            return [{ max_suffix: (options.maxSuffix ?? 0n).toString() }];
          }
          if (sql.includes('last_value::text AS last_value')) {
            return [
              {
                last_value: sequenceLastValue.toString(),
                is_called: sequenceIsCalled,
              },
            ];
          }
          if (sql.includes('SELECT setval(')) {
            sequenceLastValue = BigInt(parameters?.[0] as string);
            sequenceIsCalled = true;
            return [];
          }
          if (sql.includes('SELECT nextval(')) {
            sequenceLastValue = sequenceIsCalled
              ? sequenceLastValue + 1n
              : sequenceLastValue;
            sequenceIsCalled = true;
            return [{ value: sequenceLastValue.toString() }];
          }
          throw new Error(`Unexpected SQL in employee service test: ${sql}`);
        }),
        manager: {
          findOne: vi.fn(
            async (
              _target: typeof Employee,
              findOptions: { where: { employee_id?: string } },
            ) =>
              typeof findOptions.where.employee_id === 'string' &&
              options.existingEmployeeId === findOptions.where.employee_id
                ? Object.assign(new Employee(), {
                    id: 'existing-employee-id',
                    employee_id: options.existingEmployeeId,
                  })
                : null,
          ),
          create: vi.fn(
            (_target: typeof Employee, employee: Partial<Employee>) => employee,
          ),
          save: vi.fn(
            async (_target: typeof Employee, employee: Partial<Employee>) => {
              saveCount += 1;
              if (options.failFirstSave && saveCount === 1) {
                throw (
                  options.saveFailure ??
                  new Error('Simulated employee insert failure')
                );
              }
              employee.id ??= 'employee-id';
              savedEmployees.push(employee);
              return employee;
            },
          ),
        },
      };
      queryRunners.push(runner);
      return runner as unknown as QueryRunner;
    }),
  };
  const auditService = {
    log: vi.fn().mockResolvedValue({ id: 'audit-log-id' }),
  };
  const notificationsService = {
    notifyOtherRoleSafely: vi.fn().mockResolvedValue(undefined),
  };

  const service = new EmployeesService(
    {} as never,
    dataSource as never,
    encryptionService as never,
    auditService as never,
    notificationsService as never,
  );
  const employeeData: Omit<Partial<Employee>, 'employee_code' | 'status'> &
    Pick<Employee, 'status'> = {
    name: 'Test Employee',
    employee_id: 'STAFF-001',
    department: 'Engineering',
    designation: 'Developer',
    joining_date: new Date('2026-01-01'),
    status: EmployeeStatus.ACTIVE,
  };

  return {
    service,
    employeeData,
    savedEmployees,
    queryCalls,
    queryRunners,
    encryptionService,
    auditService,
    notificationsService,
  };
}

function createUpdateHarness(
  employee: Employee,
  options: {
    affected?: number;
    updateError?: Error;
    existingEmployeeId?: string;
    inactivePeriods?: EmployeeInactivePeriod[];
    auditError?: Error;
  } = {},
) {
  const encryptionService = createEncryptionServiceMock();
  const affected = options.affected ?? 1;
  const inactivePeriods = [...(options.inactivePeriods ?? [])];
  const employeeRepository = {
    findOne: vi.fn(async () => employee),
    save: vi.fn(async (savedEmployee: Employee) => {
      if (options.updateError) throw options.updateError;
      if (affected > 0) Object.assign(employee, savedEmployee);
      return employee;
    }),
  };
  const manager = {
    findOne: vi.fn(
      async (
        _entity: unknown,
        findOptions: { where: Record<string, unknown> },
      ) =>
        findOptions.where.id === employee.id
          ? employee
          : typeof findOptions.where.employee_id === 'string' &&
              options.existingEmployeeId === findOptions.where.employee_id
            ? Object.assign(new Employee(), {
                id: 'existing-employee-id',
                employee_id: options.existingEmployeeId,
              })
            : null,
    ),
    find: vi.fn(async () => inactivePeriods),
    create: vi.fn(
      (
        entity: typeof Employee | typeof EmployeeInactivePeriod,
        values: Record<string, unknown>,
      ) => Object.assign(new entity(), values),
    ),
    save: vi.fn(async (entity: unknown, value: any) => {
      if (value instanceof Employee) {
        return employeeRepository.save(value);
      }
      if (Array.isArray(value)) {
        inactivePeriods.push(...value);
        return value;
      }
      if (!inactivePeriods.includes(value)) inactivePeriods.push(value);
      return value;
    }),
  };
  const dataSource = {
    transaction: vi.fn(
      async <T>(callback: (transactionManager: typeof manager) => Promise<T>) =>
        {
          const employeeBefore = { ...employee };
          const periodsBefore = inactivePeriods.map((period) =>
            Object.assign(new EmployeeInactivePeriod(), period),
          );
          try {
            return await callback(manager);
          } catch (error) {
            Object.assign(employee, employeeBefore);
            inactivePeriods.splice(
              0,
              inactivePeriods.length,
              ...periodsBefore,
            );
            throw error;
          }
        },
    ),
  };
  const auditService = {
    log: vi.fn(async () => {
      if (options.auditError) throw options.auditError;
      return { id: 'audit-log-id' };
    }),
  };
  const notificationsService = {
    notifyOtherRoleSafely: vi.fn().mockResolvedValue(undefined),
  };
  const inactivePeriodRepository = {
    find: vi.fn(async () => inactivePeriods),
  };
  const service = new EmployeesService(
    employeeRepository as never,
    dataSource as never,
    encryptionService as never,
    auditService as never,
    notificationsService as never,
    inactivePeriodRepository as never,
  );
  return {
    service,
    employeeRepository,
    encryptionService,
    dataSource,
    manager,
    auditService,
    notificationsService,
    inactivePeriodRepository,
  };
}

describe('EmployeesService read response redaction', () => {
  const sensitiveFields = [
    'pan',
    'uan',
    'esi_number',
    'bank_name',
    'bank_account_number',
    'bank_ifsc',
  ] as const;
  const sensitiveValues = {
    pan: 'test-pan-value',
    uan: 'test-uan-value',
    esi_number: 'test-esi-value',
    bank_name: 'test-bank-name',
    bank_account_number: 'test-account-value',
    bank_ifsc: 'test-ifsc-value',
  };

  function employeeWithSensitiveData(): Employee {
    return Object.assign(new Employee(), {
      id: 'employee-id',
      employee_code: 'EMP-0001',
      employee_id: 'STAFF-001',
      name: 'Test Employee',
      department: 'Engineering',
      designation: 'Developer',
      joining_date: new Date('2026-01-01'),
      status: EmployeeStatus.ACTIVE,
      basic_salary: 1000,
      hra: 100,
      allowances: 50,
      incentives: 0,
      deductions: 0,
      ...sensitiveValues,
    });
  }

  function expectSensitiveFieldsExcluded(response: object): void {
    const serializedResponse = JSON.stringify(response);
    for (const field of sensitiveFields) {
      expect(response).not.toHaveProperty(field);
      expect(serializedResponse).not.toContain(sensitiveValues[field]);
    }
  }

  it('does not expose sensitive fields in findAll responses', async () => {
    const employee = employeeWithSensitiveData();
    const employeeRepository = {
      find: vi.fn().mockResolvedValue([employee]),
    };
    const encryptionService = createEncryptionServiceMock();
    const service = new EmployeesService(
      employeeRepository as never,
      {} as never,
      encryptionService as never,
      { log: vi.fn().mockResolvedValue({ id: 'audit-log-id' }) } as never,
      { notifyOtherRoleSafely: vi.fn().mockResolvedValue(undefined) } as never,
    );

    const [response] = await service.findAll();

    expectSensitiveFieldsExcluded(response);
    expect(response.employee_id).toBe('STAFF-001');
    expect(encryptionService.decrypt).not.toHaveBeenCalled();
  });

  it('does not expose sensitive fields in employee detail responses', async () => {
    const employee = employeeWithSensitiveData();
    const employeeRepository = {
      findOne: vi.fn().mockResolvedValue(employee),
    };
    const encryptionService = createEncryptionServiceMock();
    const service = new EmployeesService(
      employeeRepository as never,
      {} as never,
      encryptionService as never,
      { log: vi.fn().mockResolvedValue({ id: 'audit-log-id' }) } as never,
      { notifyOtherRoleSafely: vi.fn().mockResolvedValue(undefined) } as never,
    );

    const response = await service.findDetailsById(employee.id);

    expectSensitiveFieldsExcluded(response);
    expect(response.employee_id).toBe('STAFF-001');
    expect(encryptionService.decrypt).not.toHaveBeenCalled();
  });

  it('decrypts only the six requested fields and audits the view without values', async () => {
    const encryptedValues = {
      pan: 'enc:pan',
      uan: 'enc:uan',
      esi_number: 'enc:esi',
      bank_name: 'enc:bank-name',
      bank_account_number: 'enc:bank-account',
      bank_ifsc: 'enc:ifsc',
    };
    const plaintextValues = {
      pan: 'TESTPAN123',
      uan: 'TEST-UAN',
      esi_number: 'TEST-ESI',
      bank_name: 'Test Bank',
      bank_account_number: 'TEST-ACCOUNT',
      bank_ifsc: 'TESTIFSC',
    };
    const plaintextByCiphertext: Record<string, string> = {
      'enc:pan': plaintextValues.pan,
      'enc:uan': plaintextValues.uan,
      'enc:esi': plaintextValues.esi_number,
      'enc:bank-name': plaintextValues.bank_name,
      'enc:bank-account': plaintextValues.bank_account_number,
      'enc:ifsc': plaintextValues.bank_ifsc,
    };
    const employee = Object.assign(
      employeeWithSensitiveData(),
      encryptedValues,
    );
    const employeeRepository = {
      findOne: vi.fn().mockResolvedValue(employee),
    };
    const encryptionService = {
      decrypt: vi.fn((value: string) => plaintextByCiphertext[value]),
    };
    const auditService = {
      log: vi.fn(async (_input: Record<string, unknown>) => ({
        id: 'audit-log-id',
      })),
    };
    const service = new EmployeesService(
      employeeRepository as never,
      {} as never,
      encryptionService as never,
      auditService as never,
      { notifyOtherRoleSafely: vi.fn() } as never,
    );

    const result = await service.findSensitiveDetailsById(
      employee.id,
      'actor-user-id',
    );

    expect(result).toEqual(plaintextValues);
    expect(Object.keys(result)).toEqual(sensitiveFields);
    expect(encryptionService.decrypt).toHaveBeenCalledTimes(6);
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'actor-user-id',
        action: 'VIEW_EMPLOYEE_SENSITIVE_DETAILS',
        entity_type: 'EMPLOYEE',
        entity_id: employee.id,
        new_values: {
          employee_code: employee.employee_code,
          employee_id: employee.employee_id,
          fields_viewed: sensitiveFields,
        },
      }),
    );
    const auditPayload = JSON.stringify(auditService.log.mock.calls[0][0]);
    for (const value of Object.values(plaintextValues)) {
      expect(auditPayload).not.toContain(value);
    }
  });

  it('returns legacy plaintext fields and decrypts encrypted fields in the same response', async () => {
    const employee = Object.assign(employeeWithSensitiveData(), {
      pan: 'legacy-pan-value',
      uan: 'enc:v1:encrypted-uan',
      esi_number: null,
      bank_name: 'legacy-bank-name',
      bank_account_number: 'enc:v1:encrypted-account',
      bank_ifsc: '',
    });
    const employeeRepository = {
      findOne: vi.fn().mockResolvedValue(employee),
    };
    const encryptionService = {
      decrypt: vi.fn((value: string) => {
        if (value === 'enc:v1:encrypted-uan') return 'decrypted-uan';
        if (value === 'enc:v1:encrypted-account') return 'decrypted-account';
        throw new Error('unexpected encrypted value');
      }),
    };
    const service = new EmployeesService(
      employeeRepository as never,
      {} as never,
      encryptionService as never,
      { log: vi.fn().mockResolvedValue({ id: 'audit-log-id' }) } as never,
      { notifyOtherRoleSafely: vi.fn().mockResolvedValue(undefined) } as never,
    );

    const result = await service.findSensitiveDetailsById(
      employee.id,
      'actor-user-id',
    );

    expect(result).toEqual({
      pan: 'legacy-pan-value',
      uan: 'decrypted-uan',
      esi_number: null,
      bank_name: 'legacy-bank-name',
      bank_account_number: 'decrypted-account',
      bank_ifsc: null,
    });
    expect(encryptionService.decrypt).toHaveBeenCalledTimes(2);
  });

  it('returns not found without decrypting when the employee does not exist', async () => {
    const employeeRepository = {
      findOne: vi.fn().mockResolvedValue(null),
    };
    const encryptionService = createEncryptionServiceMock();
    const auditService = { log: vi.fn() };
    const service = new EmployeesService(
      employeeRepository as never,
      {} as never,
      encryptionService as never,
      auditService as never,
      { notifyOtherRoleSafely: vi.fn() } as never,
    );

    await expect(
      service.findSensitiveDetailsById('missing-id', 'actor-user-id'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(encryptionService.decrypt).not.toHaveBeenCalled();
    expect(auditService.log).not.toHaveBeenCalled();
  });

  it('hides ciphertext and decryption errors from the response', async () => {
    const employee = Object.assign(employeeWithSensitiveData(), {
      pan: 'enc:unreadable-ciphertext',
    });
    const employeeRepository = {
      findOne: vi.fn().mockResolvedValue(employee),
    };
    const encryptionService = {
      decrypt: vi.fn(() => {
        throw new Error('ciphertext-specific failure');
      }),
    };
    const auditService = { log: vi.fn() };
    const service = new EmployeesService(
      employeeRepository as never,
      {} as never,
      encryptionService as never,
      auditService as never,
      { notifyOtherRoleSafely: vi.fn() } as never,
    );

    const error = await service
      .findSensitiveDetailsById(employee.id, 'actor-user-id')
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(InternalServerErrorException);
    expect((error as Error).message).toContain(
      'Employee sensitive details could not be retrieved',
    );
    expect((error as Error).message).not.toContain('ciphertext');
    expect(auditService.log).not.toHaveBeenCalled();
  });

  it('does not expose malformed encrypted envelopes as plaintext', async () => {
    const employee = Object.assign(employeeWithSensitiveData(), {
      pan: 'enc:v2:unsupported-envelope',
    });
    const employeeRepository = {
      findOne: vi.fn().mockResolvedValue(employee),
    };
    const encryptionService = {
      decrypt: vi.fn(() => {
        throw new Error('unsupported envelope details');
      }),
    };
    const auditService = { log: vi.fn() };
    const service = new EmployeesService(
      employeeRepository as never,
      {} as never,
      encryptionService as never,
      auditService as never,
      { notifyOtherRoleSafely: vi.fn() } as never,
    );

    await expect(
      service.findSensitiveDetailsById(employee.id, 'actor-user-id'),
    ).rejects.toThrow('Employee sensitive details could not be retrieved');
    expect(encryptionService.decrypt).toHaveBeenCalledWith(
      'enc:v2:unsupported-envelope',
    );
    expect(auditService.log).not.toHaveBeenCalled();
  });
});

describe('EmployeesService employee code generation', () => {
  it('audits employee creation with the authenticated actor and notifies the other role', async () => {
    const {
      service,
      employeeData,
      auditService,
      notificationsService,
    } = createHarness();

    await service.create(employeeData, 'actor-user-id');

    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'actor-user-id',
        action: 'CREATE_EMPLOYEE',
        entity_type: 'EMPLOYEE',
        entity_id: 'employee-id',
      }),
      expect.any(Object),
    );
    expect(notificationsService.notifyOtherRoleSafely).toHaveBeenCalledWith(
      'actor-user-id',
      expect.objectContaining({
        type: 'EMPLOYEE_CREATED',
        module: 'employees',
        related_record_id: 'employee-id',
        event_key: 'audit:audit-log-id:notification',
      }),
    );
  });

  it('preserves sequence setup failure when rollback and release also fail', async () => {
    const operationError = new Error('sequence setup failed');
    const rollbackError = new Error('sequence rollback failed');
    const releaseError = new Error('sequence runner release failed');
    const { service, employeeData, queryRunners } = createHarness({
      sequenceSetupError: operationError,
      sequenceRollbackError: rollbackError,
      sequenceReleaseError: releaseError,
    });

    await expect(service.create(employeeData)).rejects.toBe(operationError);

    expect(queryRunners[0].rollbackTransaction).toHaveBeenCalledOnce();
    expect(queryRunners[0].release).toHaveBeenCalledOnce();
    expect(
      (operationError as Error & { cleanupErrors: unknown[] }).cleanupErrors,
    ).toEqual([rollbackError, releaseError]);
  });

  it('preserves create failure when rollback and release also fail', async () => {
    const operationError = new Error('employee insert failed');
    const rollbackError = new Error('create rollback failed');
    const releaseError = new Error('create runner release failed');
    const { service, employeeData, queryRunners } = createHarness({
      failFirstSave: true,
      saveFailure: operationError,
      createRollbackError: rollbackError,
      createReleaseError: releaseError,
    });

    await expect(service.create(employeeData)).rejects.toBe(operationError);

    expect(queryRunners[1].rollbackTransaction).toHaveBeenCalledOnce();
    expect(queryRunners[1].release).toHaveBeenCalledOnce();
    expect(
      (operationError as Error & { cleanupErrors: unknown[] }).cleanupErrors,
    ).toEqual([rollbackError, releaseError]);
  });

  it('preserves cleanupErrors on ConflictException when unique violation and rollback fail', async () => {
    const uniqueViolationError = new QueryFailedError(
      'INSERT INTO employees',
      [],
      Object.assign(new Error('duplicate key value violates unique constraint'), {
        code: '23505',
      }),
    );
    const rollbackError = new Error('create rollback failed');
    const releaseError = new Error('create runner release failed');
    const { service, employeeData, queryRunners } = createHarness({
      failFirstSave: true,
      saveFailure: uniqueViolationError,
      createRollbackError: rollbackError,
      createReleaseError: releaseError,
    });

    const thrownError = await service.create(employeeData).catch((err) => err);

    expect(thrownError).toBeInstanceOf(ConflictException);
    expect((thrownError as ConflictException).message).toBe(
      'Employee code already exists',
    );
    expect(queryRunners[1].rollbackTransaction).toHaveBeenCalledOnce();
    expect(queryRunners[1].release).toHaveBeenCalledOnce();
    expect(
      (thrownError as Error & { cleanupErrors: unknown[] }).cleanupErrors,
    ).toEqual([rollbackError, releaseError]);
  });

  it.each(Object.values(EmployeeStatus))(
    'persists the selected employment status %s',
    async (status) => {
      const { service, employeeData, savedEmployees } = createHarness();

      await service.create({ ...employeeData, status });

      expect(savedEmployees[0].status).toBe(status);
    },
  );

  it('starts at EMP-0001 when there are no existing employee codes', async () => {
    const { service, employeeData, savedEmployees } = createHarness();

    await service.create(employeeData);

    expect(savedEmployees[0].employee_code).toBe('EMP-0001');
  });

  it('stores the manually supplied employee ID without generating it', async () => {
    const { service, employeeData, savedEmployees } = createHarness();

    await service.create(employeeData);

    expect(savedEmployees[0].employee_id).toBe('STAFF-001');
  });

  it('rejects a duplicate employee ID before saving', async () => {
    const { service, employeeData, savedEmployees } = createHarness({
      existingEmployeeId: 'STAFF-001',
    });

    await expect(service.create(employeeData)).rejects.toThrow(
      'Employee ID already exists',
    );
    expect(savedEmployees).toHaveLength(0);
  });

  it('starts after the highest existing numeric employee code', async () => {
    const { service, employeeData, savedEmployees } = createHarness({
      maxSuffix: 27n,
    });

    await service.create(employeeData);

    expect(savedEmployees[0].employee_code).toBe('EMP-0028');
  });

  it('uses the maximum suffix rather than row count when codes have gaps', async () => {
    const { service, employeeData, savedEmployees } = createHarness({
      maxSuffix: 3n,
    });

    await service.create(employeeData);

    expect(savedEmployees[0].employee_code).toBe('EMP-0004');
  });

  it('does not filter inactive employees out of suffix initialization', async () => {
    const { service, employeeData, savedEmployees, queryCalls } = createHarness(
      {
        maxSuffix: 8n,
      },
    );

    await service.create(employeeData);

    expect(savedEmployees[0].employee_code).toBe('EMP-0009');
    const maxQuery = queryCalls.find((call) =>
      call.sql.includes('MAX(SUBSTRING(employee_code'),
    );
    expect(maxQuery?.sql).not.toMatch(/status/i);
  });

  it('considers only exact EMP-numeric-suffix codes when finding the maximum', async () => {
    const { service, employeeData, savedEmployees, queryCalls } =
      createHarness();

    await service.create(employeeData);

    expect(savedEmployees[0].employee_code).toBe('EMP-0001');
    expect(
      queryCalls.some((call) =>
        call.sql.includes("employee_code ~ '^EMP-[0-9]+$'"),
      ),
    ).toBe(true);
  });

  it('does not move a sequence backwards when it is already ahead', async () => {
    const { service, employeeData, savedEmployees, queryCalls } = createHarness(
      {
        maxSuffix: 10n,
        sequenceLastValue: 20n,
        sequenceIsCalled: true,
      },
    );

    await service.create(employeeData);

    expect(savedEmployees[0].employee_code).toBe('EMP-0021');
    expect(queryCalls.some((call) => call.sql.includes('SELECT setval('))).toBe(
      false,
    );
  });

  it('formats sequence values above 9999 without truncation', async () => {
    const { service, employeeData, savedEmployees } = createHarness({
      maxSuffix: 9999n,
    });

    await service.create(employeeData);

    expect(savedEmployees[0].employee_code).toBe('EMP-10000');
  });

  it('uses distinct values returned by nextval for simultaneous create calls', async () => {
    const { service, employeeData, savedEmployees, queryCalls } =
      createHarness();

    await Promise.all([
      service.create(employeeData),
      service.create(employeeData),
    ]);

    expect(
      savedEmployees.map((employee) => employee.employee_code).sort(),
    ).toEqual(['EMP-0001', 'EMP-0002']);
    expect(
      queryCalls.filter((call) => call.sql.includes('pg_advisory_xact_lock')),
    ).toHaveLength(4);
  });

  it('does not reuse a sequence value after an employee insert fails', async () => {
    const { service, employeeData, savedEmployees } = createHarness({
      failFirstSave: true,
    });

    await expect(service.create(employeeData)).rejects.toThrow(
      'Simulated employee insert failure',
    );
    await service.create(employeeData);

    expect(savedEmployees[0].employee_code).toBe('EMP-0002');
  });

  it('preserves a caller-supplied employee code on create', async () => {
    const { service, employeeData, savedEmployees } = createHarness({
      maxSuffix: 5n,
    });
    const dataWithCallerCode = {
      ...employeeData,
      employee_code: 'EMP-9999',
    };

    await service.create(dataWithCallerCode);

    expect(savedEmployees[0].employee_code).toBe('EMP-9999');
  });

  it('maps a PostgreSQL unique violation to the existing conflict response', async () => {
    const duplicateDriverError = Object.assign(new Error('duplicate key'), {
      code: '23505',
    });
    const duplicateError = new QueryFailedError(
      'INSERT',
      [],
      duplicateDriverError,
    );
    const { service, employeeData } = createHarness({
      failFirstSave: true,
      saveFailure: duplicateError,
    });

    await expect(service.create(employeeData)).rejects.toThrow(
      'Employee code already exists',
    );
  });

  it('maps an employee ID unique violation to its conflict response', async () => {
    const duplicateDriverError = Object.assign(new Error('duplicate key'), {
      code: '23505',
      constraint: 'UQ_employees_employee_id',
    });
    const duplicateError = new QueryFailedError(
      'INSERT',
      [],
      duplicateDriverError,
    );
    const { service, employeeData } = createHarness({
      failFirstSave: true,
      saveFailure: duplicateError,
    });

    await expect(service.create(employeeData)).rejects.toThrow(
      'Employee ID already exists',
    );
  });
});

describe('EmployeesService sensitive employee data', () => {
  it('encrypts all six sensitive fields before create persistence', async () => {
    const { service, employeeData, savedEmployees, encryptionService } =
      createHarness();

    await service.create({
      ...employeeData,
      pan: 'pan-value',
      uan: 'uan-value',
      esi_number: 'esi-value',
      bank_name: 'bank-name',
      bank_account_number: 'account-value',
      bank_ifsc: 'ifsc-value',
    });

    expect(
      encryptionService.encrypt.mock.calls.map(([value]) => value),
    ).toEqual([
      'pan-value',
      'uan-value',
      'esi-value',
      'bank-name',
      'account-value',
      'ifsc-value',
    ]);
    expect(savedEmployees[0]).toMatchObject({
      pan: 'enc:v1:test-ciphertext-1',
      uan: 'enc:v1:test-ciphertext-2',
      esi_number: 'enc:v1:test-ciphertext-3',
      bank_name: 'enc:v1:test-ciphertext-4',
      bank_account_number: 'enc:v1:test-ciphertext-5',
      bank_ifsc: 'enc:v1:test-ciphertext-6',
    });
  });

  it('converts empty and whitespace-only create values to null', async () => {
    const { service, employeeData, savedEmployees, encryptionService } =
      createHarness();

    await service.create({
      ...employeeData,
      pan: ' ',
      uan: '\t\n',
      esi_number: '',
      bank_name: '  ',
      bank_account_number: '\n ',
      bank_ifsc: '\t',
    });

    expect(savedEmployees[0]).toMatchObject({
      pan: null,
      uan: null,
      esi_number: null,
      bank_name: null,
      bank_account_number: null,
      bank_ifsc: null,
    });
    expect(encryptionService.encrypt).not.toHaveBeenCalled();
  });

  it('preserves null create values without encrypting them', async () => {
    const { service, employeeData, savedEmployees, encryptionService } =
      createHarness();

    await service.create({
      ...employeeData,
      pan: null,
      uan: null,
      esi_number: null,
      bank_name: null,
      bank_account_number: null,
      bank_ifsc: null,
    });

    expect(savedEmployees[0]).toMatchObject({
      pan: null,
      uan: null,
      esi_number: null,
      bank_name: null,
      bank_account_number: null,
      bank_ifsc: null,
    });
    expect(encryptionService.encrypt).not.toHaveBeenCalled();
  });

  it('preserves valid incoming encrypted values after validating them', async () => {
    const { service, employeeData, savedEmployees, encryptionService } =
      createHarness();
    const encryptedValue = 'enc:v1:valid-input';

    await service.create({ ...employeeData, pan: encryptedValue });

    expect(encryptionService.decrypt).toHaveBeenCalledWith(encryptedValue);
    expect(encryptionService.encrypt).not.toHaveBeenCalled();
    expect(savedEmployees[0].pan).toBe(encryptedValue);
  });

  it('rejects invalid encrypted input before create persistence', async () => {
    const {
      service,
      employeeData,
      savedEmployees,
      queryCalls,
      encryptionService,
    } = createHarness();

    await expect(
      service.create({ ...employeeData, pan: 'enc:v1:invalid-input' }),
    ).rejects.toThrow('Invalid encrypted value for sensitive employee field');

    expect(encryptionService.decrypt).toHaveBeenCalledWith(
      'enc:v1:invalid-input',
    );
    expect(savedEmployees).toHaveLength(0);
    expect(queryCalls).toHaveLength(0);
  });

  it('validates and preserves already-encrypted values in update payloads', async () => {
    const employee = Object.assign(new Employee(), {
      id: 'employee-id',
      employee_code: 'EMP-0001',
    });
    const { service, employeeRepository, encryptionService } =
      createUpdateHarness(employee);
    const encryptedValue = 'enc:v1:valid-input';

    await service.update('employee-id', { pan: encryptedValue });

    expect(encryptionService.decrypt).toHaveBeenCalledWith(encryptedValue);
    expect(encryptionService.encrypt).not.toHaveBeenCalled();
    expect(employeeRepository.save).toHaveBeenCalledOnce();
    expect(employee.pan).toBe(encryptedValue);
  });

  it('rejects invalid encrypted update values before repository update', async () => {
    const employee = Object.assign(new Employee(), {
      id: 'employee-id',
      employee_code: 'EMP-0001',
    });
    const { service, employeeRepository, encryptionService } =
      createUpdateHarness(employee);
    const encryptedValue = 'enc:v1:invalid-input';

    await expect(
      service.update('employee-id', { pan: encryptedValue }),
    ).rejects.toThrow('Invalid encrypted value for sensitive employee field');

    expect(encryptionService.decrypt).toHaveBeenCalledWith(encryptedValue);
    expect(encryptionService.encrypt).not.toHaveBeenCalled();
    expect(employeeRepository.save).not.toHaveBeenCalled();
  });

  it('encrypts supplied sensitive fields in the partial update payload', async () => {
    const employee = Object.assign(new Employee(), {
      id: 'employee-id',
      employee_code: 'EMP-0001',
      name: 'Original Name',
      pan: 'enc:v1:existing-pan',
      uan: 'enc:v1:existing-uan',
      esi_number: 'enc:v1:existing-esi',
      bank_name: 'enc:v1:existing-bank',
      bank_account_number: 'enc:v1:existing-account',
      bank_ifsc: 'enc:v1:existing-ifsc',
      basic_salary: 5000,
    });
    const { service, employeeRepository, encryptionService } =
      createUpdateHarness(employee);

    const updatedEmployee = await service.update('employee-id', {
      pan: 'new-pan',
      uan: 'new-uan',
      esi_number: 'new-esi',
      bank_name: 'new-bank-name',
      bank_account_number: 'new-account-number',
      bank_ifsc: 'new-ifsc',
      name: 'Updated Name',
    });

    expect(
      encryptionService.encrypt.mock.calls.map(([value]) => value),
    ).toEqual([
      'new-pan',
      'new-uan',
      'new-esi',
      'new-bank-name',
      'new-account-number',
      'new-ifsc',
    ]);
    expect(encryptionService.decrypt).not.toHaveBeenCalled();
    expect(employeeRepository.save).toHaveBeenCalledOnce();
    expect(updatedEmployee.pan).toBe('enc:v1:test-ciphertext-1');
    expect(updatedEmployee.uan).toBe('enc:v1:test-ciphertext-2');
    expect(updatedEmployee.esi_number).toBe('enc:v1:test-ciphertext-3');
    expect(updatedEmployee.bank_name).toBe('enc:v1:test-ciphertext-4');
    expect(updatedEmployee.bank_account_number).toBe(
      'enc:v1:test-ciphertext-5',
    );
    expect(updatedEmployee.bank_ifsc).toBe('enc:v1:test-ciphertext-6');
    expect(updatedEmployee.name).toBe('Updated Name');
    expect(updatedEmployee.basic_salary).toBe(5000);
  });

  it('preserves explicit null in sensitive update fields', async () => {
    const employee = Object.assign(new Employee(), {
      id: 'employee-id',
      employee_code: 'EMP-0001',
      uan: 'enc:v1:existing-uan',
    });
    const { service, employeeRepository, encryptionService } =
      createUpdateHarness(employee);

    const updatedEmployee = await service.update('employee-id', { uan: null });

    expect(updatedEmployee.uan).toBeNull();
    expect(encryptionService.encrypt).not.toHaveBeenCalled();
    expect(employeeRepository.save).toHaveBeenCalledOnce();
  });

  it('converts empty and whitespace-only update values to null', async () => {
    const employee = Object.assign(new Employee(), {
      id: 'employee-id',
      employee_code: 'EMP-0001',
      pan: 'enc:v1:existing-pan',
      bank_name: 'enc:v1:existing-bank',
    });
    const { service, employeeRepository, encryptionService } =
      createUpdateHarness(employee);

    const updatedEmployee = await service.update('employee-id', {
      pan: '',
      bank_name: ' \t ',
    });

    expect(updatedEmployee.pan).toBeNull();
    expect(updatedEmployee.bank_name).toBeNull();
    expect(encryptionService.encrypt).not.toHaveBeenCalled();
    expect(employeeRepository.save).toHaveBeenCalledOnce();
  });

  it('excludes untouched legacy plaintext fields from non-sensitive updates', async () => {
    const employee = Object.assign(new Employee(), {
      id: 'employee-id',
      employee_code: 'EMP-0001',
      name: 'Original Name',
      department: 'Engineering',
      pan: 'legacy-pan',
      uan: 'legacy-uan',
      esi_number: 'legacy-esi',
      bank_name: 'legacy-bank-name',
      bank_account_number: 'legacy-account-number',
      bank_ifsc: 'legacy-ifsc',
    });
    const { service, employeeRepository, encryptionService } =
      createUpdateHarness(employee);

    const updatedEmployee = await service.update('employee-id', {
      name: 'Updated Name',
      department: 'Finance',
    });

    expect(updatedEmployee.name).toBe('Updated Name');
    expect(updatedEmployee.department).toBe('Finance');
    expect(employeeRepository.save).toHaveBeenCalledOnce();
    expect(updatedEmployee.pan).toBe('legacy-pan');
    expect(updatedEmployee.uan).toBe('legacy-uan');
    expect(updatedEmployee.esi_number).toBe('legacy-esi');
    expect(updatedEmployee.bank_name).toBe('legacy-bank-name');
    expect(updatedEmployee.bank_account_number).toBe('legacy-account-number');
    expect(updatedEmployee.bank_ifsc).toBe('legacy-ifsc');
    expect(encryptionService.encrypt).not.toHaveBeenCalled();
  });
});

describe('EmployeesService.update', () => {
  it('does not create duplicate events for an unchanged employee status', async () => {
    const employee = Object.assign(new Employee(), {
      id: 'employee-id',
      employee_code: 'EMP-0001',
      status: EmployeeStatus.ACTIVE,
    });
    const { service, auditService, notificationsService } =
      createUpdateHarness(employee);

    await service.update(
      'employee-id',
      { status: EmployeeStatus.ACTIVE },
      'actor-user-id',
    );

    expect(auditService.log).not.toHaveBeenCalled();
    expect(
      notificationsService.notifyOtherRoleSafely,
    ).not.toHaveBeenCalled();
  });

  it('requires employment status changes to use the dated workflow', async () => {
    const employee = Object.assign(new Employee(), {
      id: 'employee-id',
      employee_code: 'EMP-0001',
      name: 'Test Employee',
      status: EmployeeStatus.ACTIVE,
    });
    const { service, auditService, notificationsService } =
      createUpdateHarness(employee);

    await expect(
      service.update(
        'employee-id',
        { status: EmployeeStatus.INACTIVE },
        'actor-user-id',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(auditService.log).not.toHaveBeenCalled();
    expect(notificationsService.notifyOtherRoleSafely).not.toHaveBeenCalled();
  });

  it('preserves a requested employee_code update', async () => {
    const employee = Object.assign(new Employee(), {
      id: 'employee-id',
      employee_code: 'EMP-0001',
      name: 'Original Name',
    });
    const { service, employeeRepository } = createUpdateHarness(employee);

    const updatedEmployee = await service.update('employee-id', {
      employee_code: 'EMP-9999',
      name: 'Updated Name',
    });

    expect(updatedEmployee.employee_code).toBe('EMP-9999');
    expect(updatedEmployee.name).toBe('Updated Name');
    expect(employeeRepository.save).toHaveBeenCalledOnce();
  });

  it('updates the manually entered employee ID', async () => {
    const employee = Object.assign(new Employee(), {
      id: 'employee-id',
      employee_code: 'EMP-0001',
      employee_id: 'STAFF-001',
    });
    const { service, employeeRepository } = createUpdateHarness(employee);

    await service.update('employee-id', { employee_id: 'STAFF-002' });

    expect(employee.employee_id).toBe('STAFF-002');
    expect(employeeRepository.save).toHaveBeenCalledOnce();
  });

  it('rejects updating an employee to another employee ID', async () => {
    const employee = Object.assign(new Employee(), {
      id: 'employee-id',
      employee_code: 'EMP-0001',
      employee_id: 'STAFF-001',
    });
    const { service, employeeRepository } = createUpdateHarness(employee, {
      existingEmployeeId: 'STAFF-002',
    });

    await expect(
      service.update('employee-id', { employee_id: 'STAFF-002' }),
    ).rejects.toThrow('Employee ID already exists');
    expect(employeeRepository.save).not.toHaveBeenCalled();
  });

  it('omits undefined fields from the partial update', async () => {
    const employee = Object.assign(new Employee(), {
      id: 'employee-id',
      employee_code: 'EMP-0001',
      name: 'Original Name',
    });
    const { service, employeeRepository } = createUpdateHarness(employee);

    await service.update('employee-id', {
      name: 'Updated Name',
      pan: undefined,
    });

    expect(employeeRepository.save).toHaveBeenCalledOnce();
    expect(employee.name).toBe('Updated Name');
  });

  it('permits employee_code as the only update field', async () => {
    const employee = Object.assign(new Employee(), {
      id: 'employee-id',
      employee_code: 'EMP-0001',
    });
    const { service, employeeRepository } = createUpdateHarness(employee);

    const updatedEmployee = await service.update('employee-id', {
      employee_code: 'EMP-0002',
    });

    expect(updatedEmployee.employee_code).toBe('EMP-0002');
    expect(employeeRepository.save).toHaveBeenCalledOnce();
  });

  it('preserves not-found behavior when no employee exists', async () => {
    const employeeRepository = {
      findOne: vi.fn().mockResolvedValue(null),
      save: vi.fn(),
    };
    const transactionManager = {
      findOne: vi.fn().mockResolvedValue(null),
    };
    const dataSource = {
      transaction: vi.fn(
        async (
          callback: (manager: typeof transactionManager) => Promise<unknown>,
        ) => callback(transactionManager),
      ),
    };
    const service = new EmployeesService(
      employeeRepository as never,
      dataSource as never,
      createEncryptionServiceMock() as never,
      { log: vi.fn().mockResolvedValue({ id: 'audit-log-id' }) } as never,
      { notifyOtherRoleSafely: vi.fn().mockResolvedValue(undefined) } as never,
    );

    await expect(
      service.update('employee-id', { name: 'Updated Name' }),
    ).rejects.toThrow('Employee not found');

    expect(employeeRepository.save).not.toHaveBeenCalled();
    expect(transactionManager.findOne).toHaveBeenCalledTimes(1);
  });

  it('maps a PostgreSQL unique violation to the existing conflict response', async () => {
    const duplicateDriverError = Object.assign(new Error('duplicate key'), {
      code: '23505',
    });
    const duplicateError = new QueryFailedError(
      'UPDATE',
      [],
      duplicateDriverError,
    );
    const employee = Object.assign(new Employee(), {
      id: 'employee-id',
      employee_code: 'EMP-0001',
      name: 'Original Name',
    });
    const { service, employeeRepository, manager } = createUpdateHarness(
      employee,
      {
        updateError: duplicateError,
      },
    );

    await expect(
      service.update('employee-id', { name: 'Updated Name' }),
    ).rejects.toThrow('Employee code already exists');

    expect(employeeRepository.save).toHaveBeenCalledTimes(1);
    expect(manager.findOne).toHaveBeenCalledTimes(1);
  });

  it('returns the updated employee entity after saving', async () => {
    const originalEmployee = Object.assign(new Employee(), {
      id: 'employee-id',
      employee_code: 'EMP-0001',
      name: 'Original Name',
      pan: 'legacy-pan',
    });
    const { service, employeeRepository } =
      createUpdateHarness(originalEmployee);

    const result = await service.update('employee-id', {
      name: 'Updated Name',
    });

    expect(employeeRepository.save).toHaveBeenCalledOnce();
    expect(result).toBe(originalEmployee);
  });
});

describe('EmployeesService employment history', () => {
  const activeEmployee = (overrides: Partial<Employee> = {}) =>
    Object.assign(new Employee(), {
      id: 'employee-id',
      employee_code: 'EMP-0001',
      name: 'Test Employee',
      joining_date: new Date('2026-01-01T00:00:00.000Z'),
      status: EmployeeStatus.ACTIVE,
      employment_history_complete: true,
      termination_effective_date: null,
      ...overrides,
    });

  it.each([
    [InactivePeriodType.PAID, 'Paid leave'],
    [InactivePeriodType.UNPAID, 'Unpaid leave'],
  ])('records an ACTIVE to INACTIVE %s period with a reason', async (type, reason) => {
    const employee = activeEmployee();
    const { service, auditService, manager } = createUpdateHarness(employee);

    await service.updateEmploymentStatus(
      employee.id,
      {
        status: EmployeeStatus.INACTIVE,
        inactive_from_date: '2026-02-01',
        inactive_type: type,
        reason,
      },
      'actor-user-id',
    );

    expect(employee.status).toBe(EmployeeStatus.INACTIVE);
    expect(manager.save).toHaveBeenCalledWith(
      EmployeeInactivePeriod,
      expect.objectContaining({
        employee_id: employee.id,
        inactive_from: new Date('2026-02-01T00:00:00.000Z'),
        inactive_to: null,
        reactivation_date: null,
        inactive_type: type,
        reason,
      }),
    );
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'actor-user-id',
        action: 'EMPLOYEE_INACTIVE',
        entity_id: employee.id,
      }),
      expect.any(Object),
    );
  });

  it('closes the open inactive period on reactivation and preserves its history', async () => {
    const employee = activeEmployee({ status: EmployeeStatus.INACTIVE });
    const openPeriod = Object.assign(new EmployeeInactivePeriod(), {
      id: 'inactive-period-1',
      employee_id: employee.id,
      inactive_from: new Date('2026-02-01T00:00:00.000Z'),
      inactive_to: null,
      reactivation_date: null,
      inactive_type: InactivePeriodType.UNPAID,
      reason: 'Leave',
    });
    const { service } = createUpdateHarness(employee, {
      inactivePeriods: [openPeriod],
    });

    await service.updateEmploymentStatus(
      employee.id,
      {
        status: EmployeeStatus.ACTIVE,
        reactivation_date: '2026-02-10',
      },
      'actor-user-id',
    );

    expect(employee.status).toBe(EmployeeStatus.ACTIVE);
    expect(openPeriod.inactive_to).toEqual(
      new Date('2026-02-09T00:00:00.000Z'),
    );
    expect(openPeriod.reactivation_date).toEqual(
      new Date('2026-02-10T00:00:00.000Z'),
    );
  });

  it('allows multiple non-overlapping inactive/reactivated periods', async () => {
    const employee = activeEmployee();
    const { service, inactivePeriodRepository } = createUpdateHarness(employee);

    await service.updateEmploymentStatus(
      employee.id,
      {
        status: EmployeeStatus.INACTIVE,
        inactive_from_date: '2026-02-01',
        inactive_type: InactivePeriodType.PAID,
        reason: 'First period',
      },
      'actor-user-id',
    );
    await service.updateEmploymentStatus(
      employee.id,
      {
        status: EmployeeStatus.ACTIVE,
        reactivation_date: '2026-02-10',
      },
      'actor-user-id',
    );
    await service.updateEmploymentStatus(
      employee.id,
      {
        status: EmployeeStatus.INACTIVE,
        inactive_from_date: '2026-02-15',
        inactive_type: InactivePeriodType.UNPAID,
        reason: 'Second period',
      },
      'actor-user-id',
    );

    const history = await service.findEmploymentHistory(employee.id);
    expect(employee.status).toBe(EmployeeStatus.INACTIVE);
    expect(history.inactive_periods).toHaveLength(2);
    expect(history.inactive_periods[0]).toMatchObject({
      inactive_from: '2026-02-01',
      inactive_to: '2026-02-09',
      reactivation_date: '2026-02-10',
    });
    expect(history.inactive_periods[1]).toMatchObject({
      inactive_from: '2026-02-15',
      inactive_to: null,
    });
    expect(inactivePeriodRepository.find).toHaveBeenCalled();
  });

  it('rejects overlapping inactive periods and reactivation before the start date', async () => {
    const previousPeriod = Object.assign(new EmployeeInactivePeriod(), {
      id: 'inactive-period-1',
      employee_id: 'employee-id',
      inactive_from: new Date('2026-01-10T00:00:00.000Z'),
      inactive_to: new Date('2026-01-19T00:00:00.000Z'),
      reactivation_date: new Date('2026-01-20T00:00:00.000Z'),
      inactive_type: InactivePeriodType.PAID,
      reason: 'Previous leave',
    });
    const employee = activeEmployee();
    const { service } = createUpdateHarness(employee, {
      inactivePeriods: [previousPeriod],
    });

    await expect(
      service.updateEmploymentStatus(
        employee.id,
        {
          status: EmployeeStatus.INACTIVE,
          inactive_from_date: '2026-01-20',
          inactive_type: InactivePeriodType.UNPAID,
          reason: 'Overlap',
        },
        'actor-user-id',
      ),
    ).rejects.toThrow('must start after the previous reactivation date');

    const inactiveEmployee = activeEmployee({
      status: EmployeeStatus.INACTIVE,
    });
    const openPeriod = Object.assign(new EmployeeInactivePeriod(), {
      employee_id: inactiveEmployee.id,
      inactive_from: new Date('2026-02-01T00:00:00.000Z'),
      inactive_to: null,
      reactivation_date: null,
      inactive_type: InactivePeriodType.PAID,
      reason: 'Leave',
    });
    const inactiveHarness = createUpdateHarness(inactiveEmployee, {
      inactivePeriods: [openPeriod],
    });
    await expect(
      inactiveHarness.service.updateEmploymentStatus(
        inactiveEmployee.id,
        {
          status: EmployeeStatus.ACTIVE,
          reactivation_date: '2026-01-31',
        },
        'actor-user-id',
      ),
    ).rejects.toThrow('Reactivation date must be after the inactive start date');
  });

  it('rolls back status and history changes when transactional auditing fails', async () => {
    const employee = activeEmployee();
    const { service, notificationsService, auditService } =
      createUpdateHarness(employee, {
        auditError: new Error('audit storage unavailable'),
      });

    await expect(
      service.updateEmploymentStatus(
        employee.id,
        {
          status: EmployeeStatus.INACTIVE,
          inactive_from_date: '2026-02-01',
          inactive_type: InactivePeriodType.UNPAID,
          reason: 'Leave',
        },
        'actor-user-id',
      ),
    ).rejects.toThrow('audit storage unavailable');

    const history = await service.findEmploymentHistory(employee.id);
    expect(employee.status).toBe(EmployeeStatus.ACTIVE);
    expect(history.inactive_periods).toEqual([]);
    expect(notificationsService.notifyOtherRoleSafely).not.toHaveBeenCalled();
    expect(auditService.log).toHaveBeenCalledOnce();
  });

  it('does not allow normal reactivation of a terminated employee', async () => {
    const employee = activeEmployee({
      status: EmployeeStatus.TERMINATED,
      termination_effective_date: new Date('2026-02-01T00:00:00.000Z'),
    });
    const { service } = createUpdateHarness(employee);

    await expect(
      service.updateEmploymentStatus(
        employee.id,
        {
          status: EmployeeStatus.ACTIVE,
          reactivation_date: '2026-03-01',
        },
        'actor-user-id',
      ),
    ).rejects.toThrow('Terminated employees cannot be reactivated');
  });

  it('allows explicit verification of an empty legacy history without fabricating records', async () => {
    const employee = activeEmployee({
      employment_history_complete: false,
    });
    const { service, auditService, manager } = createUpdateHarness(employee);

    const history = await service.resolveEmploymentHistory(
      employee.id,
      { inactive_periods: [] },
      'actor-user-id',
      { name: 'Accountant', role: 'ACCOUNTANT' },
    );

    expect(history.employment_history_complete).toBe(true);
    expect(history.inactive_periods).toEqual([]);
    expect(employee.employment_history_complete).toBe(true);
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'RESOLVE_EMPLOYEE_EMPLOYMENT_HISTORY',
        entity_type: 'EMPLOYEE',
        old_values: expect.objectContaining({
          employment_history_complete: false,
          inactive_periods: [],
        }),
        new_values: expect.objectContaining({
          employment_history_complete: true,
          inactive_periods: [],
          user_name: 'Accountant',
          user_role: 'ACCOUNTANT',
          operation_result: 'SUCCESS',
        }),
      }),
      manager,
    );
  });

  it('audits employment-day source history without logging its reason', async () => {
    const employee = activeEmployee({
      employment_history_complete: false,
    });
    const { service, auditService } = createUpdateHarness(employee);

    await service.resolveEmploymentHistory(
      employee.id,
      {
        inactive_periods: [
          {
            inactive_from_date: '2026-02-01',
            inactive_to_date: '2026-02-05',
            reactivation_date: '2026-02-06',
            inactive_type: InactivePeriodType.PAID,
            reason: 'Private leave detail',
          },
        ],
      },
      'actor-user-id',
    );

    const auditPayload = JSON.stringify(auditService.log.mock.calls[0]?.[0]);
    expect(auditPayload).toContain('2026-02-01');
    expect(auditPayload).toContain(InactivePeriodType.PAID);
    expect(auditPayload).not.toContain('Private leave detail');
  });
});
