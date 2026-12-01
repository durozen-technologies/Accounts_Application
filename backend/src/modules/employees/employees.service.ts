import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  QueryFailedError,
  QueryRunner,
  Repository,
} from 'typeorm';
import { Employee } from './entities/employee.entity';
import { EmployeeDataEncryptionService } from './employee-data-encryption.service';
import { EmployeeStatus } from '../../shared/enums/employee-status.enum';
import { EmployeeListResponse } from './dto/employee-list-response.dto';
import { EmployeeDetailsResponse } from './dto/employee-details-response.dto';

const EMPLOYEE_CODE_SEQUENCE = 'public.employees_employee_code_seq';
const EMPLOYEE_CODE_LOCK_KEYS = [1162696780, 1162696784] as const;
const MAX_POSTGRES_BIGINT = 9223372036854775807n;

const SENSITIVE_EMPLOYEE_FIELDS = [
  'pan',
  'uan',
  'esi_number',
  'bank_name',
  'bank_account_number',
  'bank_ifsc',
] as const;

// Bank name and IFSC prefix mapping
const BANK_IFSC_PREFIXES: Record<string, string> = {
  IOB: 'IOBA',
  'INDIAN OVERSEAS BANK': 'IOBA',
  SBI: 'SBIN',
  'STATE BANK OF INDIA': 'SBIN',
  HDFC: 'HDFC',
  'HDFC BANK': 'HDFC',
  ICICI: 'ICIC',
  'ICICI BANK': 'ICIC',
  'CANARA BANK': 'CNRB',
  BOB: 'BARB',
  'BANK OF BARODA': 'BARB',
  'UNION BANK': 'UBIN',
  'UNION BANK OF INDIA': 'UBIN',
  PNB: 'PUNB',
  'PUNJAB NATIONAL BANK': 'PUNB',
  'AXIS BANK': 'UTIB',
  KOTAK: 'KKBK',
  'KOTAK MAHINDRA BANK': 'KKBK',
  'INDIAN BANK': 'IDIB',
  'FEDERAL BANK': 'FDRL',
  'YES BANK': 'YESB',
  'IDBI BANK': 'IBKL',
  'CENTRAL BANK OF INDIA': 'CBIN',
};

type EmployeeSalaryStructureFields = Pick<
  Employee,
  'incentives' | 'deductions'
>;

function preserveEmployeeOperationError(
  operationError: unknown,
  cleanupError: unknown,
): unknown {
  if (operationError instanceof Error && Object.isExtensible(operationError)) {
    const cleanupErrorsDescriptor = Object.getOwnPropertyDescriptor(
      operationError,
      'cleanupErrors',
    );
    const cleanupErrors =
      cleanupErrorsDescriptor &&
      'value' in cleanupErrorsDescriptor &&
      Array.isArray(cleanupErrorsDescriptor.value)
        ? cleanupErrorsDescriptor.value
        : [];
    Object.defineProperty(operationError, 'cleanupErrors', {
      value: [...cleanupErrors, cleanupError],
      configurable: true,
    });
    return operationError;
  }

  return new AggregateError(
    [operationError, cleanupError],
    'Employee operation and cleanup failed',
    { cause: operationError },
  );
}

@Injectable()
export class EmployeesService {
  constructor(
    @InjectRepository(Employee)
    private readonly employeeRepository: Repository<Employee>,
    private readonly dataSource: DataSource,
    private readonly employeeDataEncryptionService: EmployeeDataEncryptionService,
  ) {}

  async findAll(): Promise<
    (EmployeeListResponse & EmployeeSalaryStructureFields)[]
  > {
    const employees = await this.employeeRepository.find({
      order: { name: 'ASC' },
    });

    return employees.map((employee) => ({
      id: employee.id,
      employee_code: employee.employee_code,
      name: employee.name,
      department: employee.department,
      designation: employee.designation,
      joining_date: employee.joining_date,
      status: employee.status,
      basic_salary: employee.basic_salary,
      hra: employee.hra,
      allowances: employee.allowances,
      incentives: employee.incentives,
      deductions: employee.deductions,
    }));
  }

  async findActive(): Promise<Employee[]> {
    return this.employeeRepository.find({
      where: { status: EmployeeStatus.ACTIVE },
      order: { name: 'ASC' },
    });
  }

  async findById(id: string): Promise<Employee> {
    const employee = await this.employeeRepository.findOne({ where: { id } });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    return employee;
  }

  async findDetailsById(
    id: string,
  ): Promise<EmployeeDetailsResponse & EmployeeSalaryStructureFields> {
    const employee = await this.findById(id);

    return {
      id: employee.id,
      employee_code: employee.employee_code,
      name: employee.name,
      department: employee.department,
      designation: employee.designation,
      joining_date: employee.joining_date,
      status: employee.status,
      basic_salary: employee.basic_salary,
      hra: employee.hra,
      allowances: employee.allowances,
      incentives: employee.incentives,
      deductions: employee.deductions,
    };
  }

  private encryptSensitiveFields(data: Partial<Employee>): Partial<Employee> {
    const encryptedData = { ...data };

    for (const field of SENSITIVE_EMPLOYEE_FIELDS) {
      const value = encryptedData[field];

      if (value === undefined || value === null) {
        continue;
      }

      if (typeof value !== 'string') {
        throw new BadRequestException(
          'Sensitive employee fields must be strings or null',
        );
      }

      if (value.trim().length === 0) {
        encryptedData[field] = null;
        continue;
      }

      if (value.startsWith('enc:')) {
        try {
          this.employeeDataEncryptionService.decrypt(value);
        } catch {
          throw new BadRequestException(
            'Invalid encrypted value for sensitive employee field',
          );
        }

        encryptedData[field] = value;
        continue;
      }

      encryptedData[field] =
        this.employeeDataEncryptionService.encrypt(value);
    }

    return encryptedData;
  }

  // Validate whether the IFSC prefix matches the selected bank.
  private validateBankIfsc(
    bankName?: string | null,
    bankIfsc?: string | null,
  ): void {
    if (!bankName || !bankIfsc) {
      return;
    }

    const normalizedBankName = bankName.trim().toUpperCase();
    const normalizedIfsc = bankIfsc.trim().toUpperCase();

    const expectedPrefix = BANK_IFSC_PREFIXES[normalizedBankName];

    // Unknown bank names are not rejected.
    if (!expectedPrefix) {
      return;
    }

    if (!normalizedIfsc.startsWith(expectedPrefix)) {
      throw new BadRequestException(
        `IFSC code does not match the selected bank (${normalizedBankName})`,
      );
    }
  }

  private async acquireEmployeeCodeLock(
    queryRunner: QueryRunner,
  ): Promise<void> {
    await queryRunner.query(
      'SELECT pg_advisory_xact_lock($1, $2)',
      [...EMPLOYEE_CODE_LOCK_KEYS],
    );
  }

  private async ensureEmployeeCodeSequence(): Promise<void> {
    const queryRunner = this.dataSource.createQueryRunner();
    let operationFailed = false;
    let operationError: unknown;

    try {
      await queryRunner.connect();
      await queryRunner.startTransaction();
      await this.acquireEmployeeCodeLock(queryRunner);

      await queryRunner.query(
        `CREATE SEQUENCE IF NOT EXISTS ${EMPLOYEE_CODE_SEQUENCE}
          START WITH 1 INCREMENT BY 1 MINVALUE 1 NO CYCLE`,
      );

      await queryRunner.commitTransaction();
    } catch (error) {
      operationFailed = true;
      operationError = error;

      if (queryRunner.isTransactionActive) {
        try {
          await queryRunner.rollbackTransaction();
        } catch (rollbackError) {
          operationError = preserveEmployeeOperationError(
            operationError,
            rollbackError,
          );
        }
      }

      throw operationError;
    } finally {
      try {
        await queryRunner.release();
      } catch (releaseError) {
        if (operationFailed) {
          operationError = preserveEmployeeOperationError(
            operationError,
            releaseError,
          );
          throw operationError;
        }

        throw releaseError;
      }
    }
  }

  private async allocateEmployeeCode(
    queryRunner: QueryRunner,
  ): Promise<string> {
    const [maxSuffixResult] = await queryRunner.query(
      `SELECT COALESCE(
          MAX(SUBSTRING(employee_code FROM '^EMP-([0-9]+)$')::numeric),
          0
        )::text AS max_suffix
       FROM employees
       WHERE employee_code ~ '^EMP-[0-9]+$'`,
    );

    const maxSuffix = BigInt(maxSuffixResult.max_suffix);

    if (maxSuffix > MAX_POSTGRES_BIGINT) {
      throw new InternalServerErrorException(
        'Existing employee code exceeds the PostgreSQL sequence range',
      );
    }

    const [sequenceState] = await queryRunner.query(
      `SELECT last_value::text AS last_value, is_called
       FROM ${EMPLOYEE_CODE_SEQUENCE}`,
    );

    const lastValue = BigInt(sequenceState.last_value);

    if (
      maxSuffix > lastValue ||
      (maxSuffix === lastValue && !sequenceState.is_called)
    ) {
      await queryRunner.query(
        `SELECT setval(
           '${EMPLOYEE_CODE_SEQUENCE}'::regclass,
           $1::bigint,
           true
         )`,
        [maxSuffix.toString()],
      );
    }

    const [nextValueResult] = await queryRunner.query(
      `SELECT nextval('${EMPLOYEE_CODE_SEQUENCE}'::regclass)::text AS value`,
    );

    return `EMP-${BigInt(nextValueResult.value).toString().padStart(4, '0')}`;
  }

  async create(
    data: Omit<Partial<Employee>, 'employee_code' | 'status'> &
      Pick<Employee, 'status'>,
  ): Promise<Employee> {
    // Validate bank and IFSC before encrypting sensitive fields.
    this.validateBankIfsc(data.bank_name, data.bank_ifsc);

    const encryptedData = this.encryptSensitiveFields(data);

    await this.ensureEmployeeCodeSequence();

    const queryRunner = this.dataSource.createQueryRunner();
    let operationFailed = false;
    let operationError: unknown;

    try {
      await queryRunner.connect();
      await queryRunner.startTransaction();
      await this.acquireEmployeeCodeLock(queryRunner);

      const employeeCode = await this.allocateEmployeeCode(queryRunner);

      const employee = queryRunner.manager.create(Employee, {
        ...encryptedData,
        employee_code: employeeCode,
      });

      const savedEmployee = await queryRunner.manager.save(Employee, employee);

      await queryRunner.commitTransaction();

      return savedEmployee;
    } catch (error) {
      operationFailed = true;

      operationError =
        error instanceof QueryFailedError &&
        'code' in error.driverError &&
        error.driverError.code === '23505'
          ? new ConflictException('Employee code already exists')
          : error;

      if (queryRunner.isTransactionActive) {
        try {
          await queryRunner.rollbackTransaction();
        } catch (rollbackError) {
          operationError = preserveEmployeeOperationError(
            operationError,
            rollbackError,
          );
        }
      }

      throw operationError;
    } finally {
      try {
        await queryRunner.release();
      } catch (releaseError) {
        if (operationFailed) {
          operationError = preserveEmployeeOperationError(
            operationError,
            releaseError,
          );
          throw operationError;
        }

        throw releaseError;
      }
    }
  }

  async update(id: string, data: Partial<Employee>): Promise<Employee> {
    const existingEmployee = await this.findById(id);

    const updatePatch: Partial<Employee> = Object.fromEntries(
      Object.entries(data).filter(
        ([key, value]) => key !== 'employee_code' && value !== undefined,
      ),
    );

    if (Object.keys(updatePatch).length === 0) {
      throw new BadRequestException(
        'At least one employee field must be provided',
      );
    }

    // Use updated values when supplied; otherwise use existing stored values.
    const bankNameValue =
      updatePatch.bank_name !== undefined
        ? updatePatch.bank_name
        : existingEmployee.bank_name;

    const bankIfscValue =
      updatePatch.bank_ifsc !== undefined
        ? updatePatch.bank_ifsc
        : existingEmployee.bank_ifsc;

    // Decrypt existing values only for comparison.
    const bankName =
      typeof bankNameValue === 'string' && bankNameValue.startsWith('enc:')
        ? this.employeeDataEncryptionService.decrypt(bankNameValue)
        : bankNameValue;

    const bankIfsc =
      typeof bankIfscValue === 'string' && bankIfscValue.startsWith('enc:')
        ? this.employeeDataEncryptionService.decrypt(bankIfscValue)
        : bankIfscValue;

    // Validate before encrypting and saving the update.
    this.validateBankIfsc(bankName, bankIfsc);

    const encryptedPatch = this.encryptSensitiveFields(updatePatch);

    try {
      const result = await this.employeeRepository.update(id, encryptedPatch);

      if (result.affected === 0) {
        throw new NotFoundException('Employee not found');
      }

      return await this.findById(id);
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        'code' in error.driverError &&
        error.driverError.code === '23505'
      ) {
        throw new ConflictException('Employee code already exists');
      }

      throw error;
    }
  }
}
