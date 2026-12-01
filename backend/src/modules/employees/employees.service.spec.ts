import { ConflictException } from '@nestjs/common';
import { QueryFailedError, QueryRunner } from 'typeorm';
import { vi } from 'vitest';
import { Employee } from './entities/employee.entity';
import { EmployeesService } from './employees.service';
import { EmployeeStatus } from '../../shared/enums/employee-status.enum';

type HarnessOptions = {
  maxSuffix?: bigint;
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

  const service = new EmployeesService(
    {} as never,
    dataSource as never,
    encryptionService as never,
  );
  const employeeData: Omit<Partial<Employee>, 'employee_code' | 'status'> &
    Pick<Employee, 'status'> = {
    name: 'Test Employee',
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
  };
}

function createUpdateHarness(
  employee: Employee,
  options: { affected?: number; updateError?: Error } = {},
) {
  const encryptionService = createEncryptionServiceMock();
  const affected = options.affected ?? 1;
  const employeeRepository = {
    findOne: vi.fn(async () => employee),
    update: vi.fn(async (_id: string, patch: Partial<Employee>) => {
      if (options.updateError) throw options.updateError;
      if (affected > 0) Object.assign(employee, patch);
      return { affected };
    }),
  };
  const service = new EmployeesService(
    employeeRepository as never,
    {} as never,
    encryptionService as never,
  );
  return { service, employeeRepository, encryptionService };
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
    );

    const [response] = await service.findAll();

    expectSensitiveFieldsExcluded(response);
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
    );

    const response = await service.findDetailsById(employee.id);

    expectSensitiveFieldsExcluded(response);
    expect(encryptionService.decrypt).not.toHaveBeenCalled();
  });
});

describe('EmployeesService employee code generation', () => {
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

  it('ignores a caller-supplied employee code at runtime', async () => {
    const { service, employeeData, savedEmployees } = createHarness({
      maxSuffix: 5n,
    });
    const dataWithCallerCode = {
      ...employeeData,
      employee_code: 'EMP-9999',
    };

    await service.create(dataWithCallerCode);

    expect(savedEmployees[0].employee_code).toBe('EMP-0006');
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
    expect(employeeRepository.update).toHaveBeenCalledWith('employee-id', {
      pan: encryptedValue,
    });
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
    expect(employeeRepository.update).not.toHaveBeenCalled();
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
    expect(employeeRepository.update).toHaveBeenCalledWith('employee-id', {
      pan: 'enc:v1:test-ciphertext-1',
      uan: 'enc:v1:test-ciphertext-2',
      esi_number: 'enc:v1:test-ciphertext-3',
      bank_name: 'enc:v1:test-ciphertext-4',
      bank_account_number: 'enc:v1:test-ciphertext-5',
      bank_ifsc: 'enc:v1:test-ciphertext-6',
      name: 'Updated Name',
    });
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
    expect(employeeRepository.update).toHaveBeenCalledWith('employee-id', {
      uan: null,
    });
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
    expect(employeeRepository.update).toHaveBeenCalledWith('employee-id', {
      pan: null,
      bank_name: null,
    });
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
    expect(employeeRepository.update).toHaveBeenCalledWith('employee-id', {
      name: 'Updated Name',
      department: 'Finance',
    });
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
  it('does not change employee_code when called directly with that property', async () => {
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

    expect(updatedEmployee.employee_code).toBe('EMP-0001');
    expect(updatedEmployee.name).toBe('Updated Name');
    expect(employeeRepository.update).toHaveBeenCalledWith('employee-id', {
      name: 'Updated Name',
    });
  });

  it('omits undefined fields from the partial update payload', async () => {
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

    expect(employeeRepository.update).toHaveBeenCalledWith('employee-id', {
      name: 'Updated Name',
    });
  });

  it('rejects an empty effective patch without updating', async () => {
    const employee = Object.assign(new Employee(), {
      id: 'employee-id',
      employee_code: 'EMP-0001',
    });
    const { service, employeeRepository } = createUpdateHarness(employee);

    await expect(
      service.update('employee-id', { employee_code: 'EMP-0002' }),
    ).rejects.toThrow('At least one employee field must be provided');

    expect(employeeRepository.update).not.toHaveBeenCalled();
  });

  it('preserves not-found behavior when the update affects no rows', async () => {
    const employee = Object.assign(new Employee(), {
      id: 'employee-id',
      employee_code: 'EMP-0001',
      name: 'Original Name',
    });
    const { service, employeeRepository } = createUpdateHarness(employee, {
      affected: 0,
    });

    await expect(
      service.update('employee-id', { name: 'Updated Name' }),
    ).rejects.toThrow('Employee not found');

    expect(employeeRepository.update).toHaveBeenCalledWith('employee-id', {
      name: 'Updated Name',
    });
    expect(employeeRepository.findOne).toHaveBeenCalledTimes(1);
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
    const { service, employeeRepository } = createUpdateHarness(employee, {
      updateError: duplicateError,
    });

    await expect(
      service.update('employee-id', { name: 'Updated Name' }),
    ).rejects.toThrow('Employee code already exists');

    expect(employeeRepository.update).toHaveBeenCalledTimes(1);
    expect(employeeRepository.findOne).toHaveBeenCalledTimes(1);
  });

  it('returns the employee reloaded after the partial update', async () => {
    const originalEmployee = Object.assign(new Employee(), {
      id: 'employee-id',
      employee_code: 'EMP-0001',
      name: 'Original Name',
      pan: 'legacy-pan',
    });
    const reloadedEmployee = Object.assign(new Employee(), {
      id: 'employee-id',
      employee_code: 'EMP-0001',
      name: 'Updated Name',
      pan: 'legacy-pan',
    });
    const employeeRepository = {
      findOne: vi
        .fn()
        .mockResolvedValueOnce(originalEmployee)
        .mockResolvedValueOnce(reloadedEmployee),
      update: vi.fn(async () => ({ affected: 1 })),
    };
    const service = new EmployeesService(
      employeeRepository as never,
      {} as never,
      createEncryptionServiceMock() as never,
    );

    const result = await service.update('employee-id', {
      name: 'Updated Name',
    });

    expect(employeeRepository.update).toHaveBeenCalledWith('employee-id', {
      name: 'Updated Name',
    });
    expect(employeeRepository.findOne).toHaveBeenCalledTimes(2);
    expect(result).toBe(reloadedEmployee);
  });
});
