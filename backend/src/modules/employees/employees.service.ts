
import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  InternalServerErrorException,
  Optional,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  QueryFailedError,
  QueryRunner,
  Repository,
} from 'typeorm';
import { Employee } from './entities/employee.entity';
import { EmployeeInactivePeriod } from './entities/employee-inactive-period.entity';
import { EmployeeDataEncryptionService } from './employee-data-encryption.service';
import { EmployeeStatus } from '../../shared/enums/employee-status.enum';
import { EmployeeListResponse } from './dto/employee-list-response.dto';
import { EmployeeDetailsResponse } from './dto/employee-details-response.dto';
import { EmployeeSensitiveDetailsResponse } from './dto/employee-sensitive-details-response.dto';
import { EmployeeEmploymentStatusDto } from './dto/employee-employment-status.dto';
import {
  InactivePeriodHistoryInputDto,
  ResolveEmploymentHistoryDto,
} from './dto/resolve-employment-history.dto';
import {
  AuditActorContext,
  AuditService,
} from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';

const EMPLOYEE_CODE_SEQUENCE = 'public.employees_employee_code_seq';
const EMPLOYEE_CODE_LOCK_KEYS = [1162696780, 1162696784] as const;
const MAX_POSTGRES_BIGINT = 9223372036854775807n;

function dateOnly(value: Date | string): string {
  if (typeof value === 'string') return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
}

function addDateDays(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function isValidDateOnly(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) &&
    new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
}

function validatePeriodDates(
  periods: InactivePeriodHistoryInputDto[],
  joiningDate: string,
  status: EmployeeStatus,
  terminationDate: string | null,
): EmployeeInactivePeriod[] {
  const normalized = [...periods].sort((left, right) =>
    left.inactive_from_date.localeCompare(right.inactive_from_date),
  );
  let previousReactivation: string | null = null;
  const resolved: EmployeeInactivePeriod[] = [];

  for (let index = 0; index < normalized.length; index += 1) {
    const period = normalized[index];
    const from = period.inactive_from_date;
    const last = index === normalized.length - 1;
    let to = period.inactive_to_date ?? null;
    const reactivation = period.reactivation_date ?? null;

    if (!isValidDateOnly(from) || from < joiningDate) {
      throw new BadRequestException(
        'Inactive periods must start on or after the employee joining date',
      );
    }
    if (previousReactivation && from <= previousReactivation) {
      throw new BadRequestException(
        'Inactive periods must not overlap or start before reactivation',
      );
    }
    if (reactivation) {
      if (!isValidDateOnly(reactivation) || reactivation <= from) {
        throw new BadRequestException(
          'Reactivation date must be after the inactive start date',
        );
      }
      const expectedTo = addDateDays(reactivation, -1);
      if (to && to !== expectedTo) {
        throw new BadRequestException(
          'Inactive end date must be the day before the reactivation date',
        );
      }
      to = expectedTo;
      previousReactivation = reactivation;
    } else if (status === EmployeeStatus.INACTIVE && last && !to) {
      previousReactivation = null;
    } else if (status === EmployeeStatus.TERMINATED && last && !to) {
      if (!terminationDate || terminationDate < from) {
        throw new BadRequestException(
          'A terminated employee requires an effective date on or after the inactive start date',
        );
      }
      to = terminationDate;
    } else if (!to) {
      throw new BadRequestException(
        'Closed inactive periods require an end date and reactivation date',
      );
    }

    if (to && (!isValidDateOnly(to) || to < from)) {
      throw new BadRequestException(
        'Inactive end date must be on or after the inactive start date',
      );
    }
    if (
      status === EmployeeStatus.TERMINATED &&
      last &&
      !reactivation &&
      to !== terminationDate
    ) {
      throw new BadRequestException(
        'The final inactive period for a terminated employee must end on the termination effective date',
      );
    }
    if (terminationDate && to && to > terminationDate) {
      throw new BadRequestException(
        'Inactive periods cannot extend beyond the termination effective date',
      );
    }

    resolved.push(
      Object.assign(new EmployeeInactivePeriod(), {
        inactive_from: new Date(`${from}T00:00:00.000Z`),
        inactive_to: to ? new Date(`${to}T00:00:00.000Z`) : null,
        reactivation_date: reactivation
          ? new Date(`${reactivation}T00:00:00.000Z`)
          : null,
        inactive_type: period.inactive_type,
        reason: period.reason.trim(),
      }),
    );
  }

  if (status === EmployeeStatus.ACTIVE && resolved.some((period) => !period.reactivation_date)) {
    throw new BadRequestException(
      'Every inactive period for an active employee must have a reactivation date',
    );
  }
  if (status === EmployeeStatus.INACTIVE) {
    const openPeriods = resolved.filter(
      (period) => !period.inactive_to && !period.reactivation_date,
    );
    if (
      openPeriods.length !== 1 ||
      resolved[resolved.length - 1] !== openPeriods[0]
    ) {
      throw new BadRequestException(
        'An inactive employee requires exactly one open final inactive period',
      );
    }
  }
  if (status === EmployeeStatus.TERMINATED && !terminationDate) {
    throw new BadRequestException(
      'A termination effective date is required for a terminated employee',
    );
  }

  return resolved;
}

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
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
    @Optional()
    @InjectRepository(EmployeeInactivePeriod)
    private readonly inactivePeriodRepository?: Repository<EmployeeInactivePeriod>,
  ) {}

  // Fields permitted in employee audit snapshots.
  // Salary, PAN, UAN, ESI and bank details are excluded.
  private createAuditSnapshot(employee: Employee) {
    return {
      id: employee.id,
      employee_code: employee.employee_code,
      employee_id: employee.employee_id,
      department: employee.department,
      designation: employee.designation,
      joining_date: employee.joining_date,
      status: employee.status,
      basic_salary: employee.basic_salary,
      hra: employee.hra,
      allowances: employee.allowances,
      incentives: employee.incentives,
      deductions: employee.deductions,
      pan: employee.pan,
      uan: employee.uan,
      esi_number: employee.esi_number,
      bank_name: employee.bank_name,
      bank_account_number: employee.bank_account_number,
      bank_ifsc: employee.bank_ifsc,
    };
  }

  async findAll(): Promise<
    (EmployeeListResponse & EmployeeSalaryStructureFields)[]
  > {
    const employees = await this.employeeRepository.find({
      order: { name: 'ASC' },
    });

    return employees.map((employee) => ({
      id: employee.id,
      employee_code: employee.employee_code,
      employee_id: employee.employee_id,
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
    const employee = await this.employeeRepository.findOne({
      where: { id },
    });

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
      employee_id: employee.employee_id,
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

  async findSensitiveDetailsById(
    id: string,
    userId: string,
  ): Promise<EmployeeSensitiveDetailsResponse> {
    const employee = await this.findById(id);
    let sensitiveDetails: EmployeeSensitiveDetailsResponse;

    try {
      sensitiveDetails = {
        pan: this.decryptSensitiveField(employee.pan),
        uan: this.decryptSensitiveField(employee.uan),
        esi_number: this.decryptSensitiveField(employee.esi_number),
        bank_name: this.decryptSensitiveField(employee.bank_name),
        bank_account_number: this.decryptSensitiveField(
          employee.bank_account_number,
        ),
        bank_ifsc: this.decryptSensitiveField(employee.bank_ifsc),
      };
    } catch {
      throw new InternalServerErrorException(
        'Employee sensitive details could not be retrieved',
      );
    }

    await this.auditService.log({
      user_id: userId,
      action: 'VIEW_EMPLOYEE_SENSITIVE_DETAILS',
      entity_type: 'EMPLOYEE',
      entity_id: employee.id,
      new_values: {
        employee_code: employee.employee_code,
        employee_id: employee.employee_id,
        fields_viewed: [...SENSITIVE_EMPLOYEE_FIELDS],
      },
    });

    return sensitiveDetails;
  }

  private decryptSensitiveField(
    value: string | null | undefined,
  ): string | null {
    if (value === null || value === undefined || value.trim() === '') {
      return null;
    }

    // Older cloned databases can contain plaintext values; only this guarded endpoint exposes them.
    if (!value.startsWith('enc:')) {
      return value;
    }

    return this.employeeDataEncryptionService.decrypt(value);
  }

  async findEmploymentHistory(id: string) {
    const employee = await this.findById(id);
    if (!this.inactivePeriodRepository) {
      throw new InternalServerErrorException(
        'Employment history storage is unavailable',
      );
    }
    const periods = await this.inactivePeriodRepository.find({
      where: { employee_id: id },
      order: { inactive_from: 'ASC' },
    });

    return {
      employee_id: employee.id,
      joining_date: dateOnly(employee.joining_date),
      status: employee.status,
      employment_history_complete: employee.employment_history_complete,
      termination_effective_date: employee.termination_effective_date
        ? dateOnly(employee.termination_effective_date)
        : null,
      inactive_periods: periods.map((period) => ({
        id: period.id,
        inactive_from: dateOnly(period.inactive_from),
        inactive_to: period.inactive_to ? dateOnly(period.inactive_to) : null,
        reactivation_date: period.reactivation_date
          ? dateOnly(period.reactivation_date)
          : null,
        inactive_type: period.inactive_type,
        reason: period.reason,
      })),
    };
  }

  async resolveEmploymentHistory(
    id: string,
    data: ResolveEmploymentHistoryDto,
    userId: string,
    actor?: AuditActorContext,
  ) {
    const result = await this.dataSource.transaction(async (manager) => {
      const employee = await manager.findOne(Employee, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!employee) throw new NotFoundException('Employee not found');
      if (employee.employment_history_complete) {
        throw new ConflictException(
          'Employment history has already been resolved and cannot be replaced',
        );
      }

      const existingPeriods = await manager.find(EmployeeInactivePeriod, {
        where: { employee_id: id },
        lock: { mode: 'pessimistic_write' },
      });
      if (existingPeriods.length > 0) {
        throw new ConflictException(
          'Employment history already contains records and cannot be replaced',
        );
      }

      const previousTerminationDate = employee.termination_effective_date
        ? dateOnly(employee.termination_effective_date)
        : null;
      const terminationDate = data.termination_effective_date ?? null;
      if (
        employee.status === EmployeeStatus.TERMINATED &&
        !terminationDate
      ) {
        throw new BadRequestException(
          'A termination effective date is required to resolve this employee history',
        );
      }
      if (
        employee.status !== EmployeeStatus.TERMINATED &&
        terminationDate
      ) {
        throw new BadRequestException(
          'A termination effective date is only allowed for a terminated employee',
        );
      }
      if (
        terminationDate &&
        (!isValidDateOnly(terminationDate) ||
          terminationDate < dateOnly(employee.joining_date))
      ) {
        throw new BadRequestException(
          'Termination effective date must be on or after the joining date',
        );
      }

      const periods = validatePeriodDates(
        data.inactive_periods ?? [],
        dateOnly(employee.joining_date),
        employee.status,
        terminationDate,
      );
      const savedPeriods = periods.map((period) =>
        manager.create(EmployeeInactivePeriod, {
          ...period,
          employee_id: id,
          created_by_id: userId,
        }),
      );
      if (savedPeriods.length > 0) {
        await manager.save(EmployeeInactivePeriod, savedPeriods);
      }

      employee.employment_history_complete = true;
      employee.termination_effective_date = terminationDate
        ? new Date(`${terminationDate}T00:00:00.000Z`)
        : null;
      await manager.save(Employee, employee);
      const auditLog = await this.auditService.log(
        {
          user_id: userId,
          action: 'RESOLVE_EMPLOYEE_EMPLOYMENT_HISTORY',
          entity_type: 'EMPLOYEE',
          entity_id: employee.id,
          old_values: {
            employment_history_complete: false,
            termination_effective_date: previousTerminationDate,
            inactive_periods: [],
          },
          new_values: {
            employment_history_complete: true,
            termination_effective_date: terminationDate,
            inactive_periods: savedPeriods.map((period) => ({
              inactive_from: dateOnly(period.inactive_from),
              inactive_to: period.inactive_to
                ? dateOnly(period.inactive_to)
                : null,
              reactivation_date: period.reactivation_date
                ? dateOnly(period.reactivation_date)
                : null,
              inactive_type: period.inactive_type,
            })),
            ...(actor?.name ? { user_name: actor.name } : {}),
            ...(actor?.role ? { user_role: actor.role } : {}),
            operation_result: 'SUCCESS',
          },
        },
        manager,
      );
      return { employee, auditLogId: auditLog.id };
    });

    await this.notificationsService.notifyOtherRoleSafely(userId, {
      title: 'Employee history resolved',
      message: 'Legacy employment history has been recorded.',
      type: 'EMPLOYEE_HISTORY_RESOLVED',
      module: 'employees',
      related_record_id: result.employee.id,
      event_key: `audit:${result.auditLogId}:notification`,
    });

    return this.findEmploymentHistory(id);
  }

  async updateEmploymentStatus(
    id: string,
    data: EmployeeEmploymentStatusDto,
    userId: string,
  ): Promise<Employee> {
    const result = await this.dataSource.transaction(async (manager) => {
      const employee = await manager.findOne(Employee, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!employee) throw new NotFoundException('Employee not found');
      if (!employee.employment_history_complete) {
        throw new ConflictException(
          'Resolve the employee history before changing employment status',
        );
      }
      if (employee.status === EmployeeStatus.TERMINATED) {
        throw new ConflictException(
          'Terminated employees cannot be reactivated or changed through normal status actions',
        );
      }

      const periods = await manager.find(EmployeeInactivePeriod, {
        where: { employee_id: id },
        order: { inactive_from: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });
      const joiningDate = dateOnly(employee.joining_date);

      if (data.status === EmployeeStatus.INACTIVE) {
        if (employee.status !== EmployeeStatus.ACTIVE) {
          throw new ConflictException(
            'Only an active employee can be marked inactive',
          );
        }
        const inactiveFrom = data.inactive_from_date!;
        if (!isValidDateOnly(inactiveFrom) || inactiveFrom < joiningDate) {
          throw new BadRequestException(
            'Inactive from date must be on or after the joining date',
          );
        }
        const lastPeriod = periods[periods.length - 1];
        if (
          lastPeriod &&
          (!lastPeriod.reactivation_date ||
            inactiveFrom <= dateOnly(lastPeriod.reactivation_date))
        ) {
          throw new BadRequestException(
            'The new inactive period must start after the previous reactivation date',
          );
        }

        const period = manager.create(EmployeeInactivePeriod, {
          employee_id: id,
          inactive_from: new Date(`${inactiveFrom}T00:00:00.000Z`),
          inactive_to: null,
          reactivation_date: null,
          inactive_type: data.inactive_type,
          reason: data.reason!.trim(),
          created_by_id: userId,
        });
        await manager.save(EmployeeInactivePeriod, period);
        employee.status = EmployeeStatus.INACTIVE;
      } else if (data.status === EmployeeStatus.ACTIVE) {
        if (employee.status !== EmployeeStatus.INACTIVE) {
          throw new ConflictException(
            'Only an inactive employee can be reactivated',
          );
        }
        const openPeriods = periods.filter(
          (period) => !period.inactive_to && !period.reactivation_date,
        );
        if (
          openPeriods.length !== 1 ||
          periods[periods.length - 1] !== openPeriods[0]
        ) {
          throw new ConflictException(
            'The employee has no single open inactive period to reactivate',
          );
        }
        const period = openPeriods[0];
        const reactivationDate = data.reactivation_date!;
        const inactiveFrom = dateOnly(period.inactive_from);
        if (
          !isValidDateOnly(reactivationDate) ||
          reactivationDate <= inactiveFrom
        ) {
          throw new BadRequestException(
            'Reactivation date must be after the inactive start date',
          );
        }
        period.inactive_to = new Date(
          `${addDateDays(reactivationDate, -1)}T00:00:00.000Z`,
        );
        period.reactivation_date = new Date(
          `${reactivationDate}T00:00:00.000Z`,
        );
        await manager.save(EmployeeInactivePeriod, period);
        employee.status = EmployeeStatus.ACTIVE;
      } else {
        const terminationDate = data.termination_effective_date!;
        if (
          !isValidDateOnly(terminationDate) ||
          terminationDate < joiningDate
        ) {
          throw new BadRequestException(
            'Termination effective date must be on or after the joining date',
          );
        }
        const lastPeriod = periods[periods.length - 1];
        if (lastPeriod) {
          const lastDate = lastPeriod.reactivation_date
            ? dateOnly(lastPeriod.reactivation_date)
            : lastPeriod.inactive_to
              ? dateOnly(lastPeriod.inactive_to)
              : dateOnly(lastPeriod.inactive_from);
          if (terminationDate < lastDate) {
            throw new BadRequestException(
              'Termination effective date cannot precede the latest employment status change',
            );
          }
          if (!lastPeriod.reactivation_date && !lastPeriod.inactive_to) {
            lastPeriod.inactive_to = new Date(
              `${terminationDate}T00:00:00.000Z`,
            );
            await manager.save(EmployeeInactivePeriod, lastPeriod);
          }
        }
        employee.status = EmployeeStatus.TERMINATED;
        employee.termination_effective_date = new Date(
          `${terminationDate}T00:00:00.000Z`,
        );
      }

      const updatedEmployee = await manager.save(Employee, employee);
      const effectiveDate =
        data.status === EmployeeStatus.INACTIVE
          ? data.inactive_from_date
          : data.status === EmployeeStatus.ACTIVE
            ? data.reactivation_date
            : data.termination_effective_date;
      const auditLog = await this.auditService.log(
        {
          user_id: userId,
          action: `EMPLOYEE_${data.status}`,
          entity_type: 'EMPLOYEE',
          entity_id: id,
          new_values: {
            status: data.status,
            effective_date: effectiveDate,
            ...(data.status === EmployeeStatus.INACTIVE
              ? {
                  inactive_type: data.inactive_type,
                  reason: data.reason!.trim(),
                }
              : {}),
          },
        },
        manager,
      );
      return { employee: updatedEmployee, auditLogId: auditLog.id };
    });

    await this.notificationsService.notifyOtherRoleSafely(userId, {
      title: 'Employee employment status updated',
      message: 'An employee employment status was updated.',
      type: 'EMPLOYEE_STATUS_UPDATED',
      module: 'employees',
      related_record_id: result.employee.id,
      event_key: `audit:${result.auditLogId}:notification`,
    });

    return result.employee;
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
    data: Partial<Employee>,
    userId: string,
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

      const employeeCode =
        data.employee_code ?? (await this.allocateEmployeeCode(queryRunner));
      const employeeId = data.employee_id?.trim();

      if (employeeId) {
        const existing = await queryRunner.manager.findOne(Employee, {
          where: { employee_id: employeeId },
        });
        if (existing) {
          throw new ConflictException('Employee ID already exists');
        }
      }

      const employee = queryRunner.manager.create(Employee, {
        ...encryptedData,
        employee_code: employeeCode,
        employee_id: employeeId,
        employment_history_complete: data.status === EmployeeStatus.ACTIVE,
        termination_effective_date: null,
      });

      const savedEmployee = await queryRunner.manager.save(Employee, employee);

      const auditLog = await this.auditService.log(
        {
          user_id: userId,
          action: 'CREATE_EMPLOYEE',
          entity_type: 'EMPLOYEE',
          entity_id: savedEmployee.id,
          new_values: {
            description: 'Employee created.',
            ...this.createAuditSnapshot(savedEmployee),
          },
        },
        queryRunner.manager,
      );

      await queryRunner.commitTransaction();

      await this.notificationsService.notifyOtherRoleSafely(userId, {
        title: 'New employee created',
        message: 'A new employee record has been created.',
        type: 'EMPLOYEE_CREATED',
        module: 'employees',
        related_record_id: savedEmployee.id,
        event_key: `audit:${auditLog.id}:notification`,
      });

      return savedEmployee;
    } catch (error) {
      operationFailed = true;

      operationError =
        error instanceof QueryFailedError &&
        'code' in error.driverError &&
        error.driverError.code === '23505'
        ? new ConflictException(
            'constraint' in error.driverError &&
              error.driverError.constraint === 'UQ_employees_employee_id'
              ? 'Employee ID already exists'
              : 'Employee code already exists',
          )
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

  async update(
    id: string,
    data: Partial<Employee>,
    userId: string,
  ): Promise<Employee> {
    let updateResult: {
      employee: Employee;
      auditLogId: string | null;
      statusChanged: boolean;
    };
    try {
      updateResult = await this.dataSource.transaction(async (manager) => {
        const employee = await manager.findOne(Employee, {
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });

        if (!employee) {
          throw new NotFoundException('Employee not found');
        }

        const employeeBeforeUpdate = { ...employee };
        const oldValues = this.createAuditSnapshot(employee);
        const updatePatch: Partial<Employee> = Object.fromEntries(
          Object.entries(data).filter(([, value]) => value !== undefined),
        );
        if (updatePatch.employee_id !== undefined) {
          updatePatch.employee_id = updatePatch.employee_id.trim();
        }

        if (Object.keys(updatePatch).length === 0) {
          throw new BadRequestException(
            'At least one employee field must be provided',
          );
        }
        if (
          updatePatch.status !== undefined &&
          updatePatch.status !== employee.status
        ) {
          throw new BadRequestException(
            'Employment status changes require the employment status workflow',
          );
        }

        if (
          updatePatch.employee_code !== undefined &&
          updatePatch.employee_code !== employee.employee_code
        ) {
          const existing = await manager.findOne(Employee, {
            where: { employee_code: updatePatch.employee_code },
          });

          if (existing && existing.id !== employee.id) {
            throw new ConflictException(
              'Employee code already exists',
            );
          }
        }
        if (
          updatePatch.employee_id !== undefined &&
          updatePatch.employee_id !== employee.employee_id
        ) {
          const existing = await manager.findOne(Employee, {
            where: { employee_id: updatePatch.employee_id },
          });

          if (existing && existing.id !== employee.id) {
            throw new ConflictException('Employee ID already exists');
          }
        }

        const oldStatus = employee.status;
        if (updatePatch.joining_date !== undefined) {
          const joiningDate = dateOnly(updatePatch.joining_date);
          if (employee.termination_effective_date &&
              joiningDate > dateOnly(employee.termination_effective_date)) {
            throw new BadRequestException(
              'Joining date cannot be after the termination effective date',
            );
          }
          const history = await manager.find(EmployeeInactivePeriod, {
            where: { employee_id: id },
          });
          if (
            history.some(
              (period) => joiningDate > dateOnly(period.inactive_from),
            )
          ) {
            throw new BadRequestException(
              'Joining date cannot be after an existing inactive period',
            );
          }
        }
        const bankNameValue =
          updatePatch.bank_name !== undefined
            ? updatePatch.bank_name
            : employee.bank_name;
        const bankIfscValue =
          updatePatch.bank_ifsc !== undefined
            ? updatePatch.bank_ifsc
            : employee.bank_ifsc;
        const bankName =
          typeof bankNameValue === 'string' && bankNameValue.startsWith('enc:')
            ? this.employeeDataEncryptionService.decrypt(bankNameValue)
            : bankNameValue;
        const bankIfsc =
          typeof bankIfscValue === 'string' && bankIfscValue.startsWith('enc:')
            ? this.employeeDataEncryptionService.decrypt(bankIfscValue)
            : bankIfscValue;

        this.validateBankIfsc(bankName, bankIfsc);

        const encryptedPatch = this.encryptSensitiveFields(updatePatch);
        Object.assign(employee, encryptedPatch);
        const updatedEmployee = await manager.save(Employee, employee);
        const changedFields = Object.keys(updatePatch).filter((field) => {
          const previousValue =
            employeeBeforeUpdate[field as keyof Employee];
          const currentValue = updatedEmployee[field as keyof Employee];
          if (
            previousValue instanceof Date &&
            currentValue instanceof Date
          ) {
            return previousValue.getTime() !== currentValue.getTime();
          }
          return !Object.is(previousValue, currentValue);
        });
        const statusChanged =
          updatePatch.status !== undefined &&
          updatePatch.status !== oldStatus;
        const compensationFields = changedFields.filter((field) =>
          ['basic_salary', 'hra', 'allowances', 'incentives', 'deductions'].includes(
            field,
          ),
        );
        const sensitiveFields = changedFields.filter((field) =>
          SENSITIVE_EMPLOYEE_FIELDS.includes(
            field as (typeof SENSITIVE_EMPLOYEE_FIELDS)[number],
          ),
        );
        const generalFields = changedFields.filter(
          (field) =>
            field !== 'status' &&
            !compensationFields.includes(field) &&
            !sensitiveFields.includes(field),
        );
        const auditEvents: {
          action: string;
          fields: string[];
          description: string;
        }[] = [];

        if (statusChanged) {
          auditEvents.push({
            action:
              updatedEmployee.status === EmployeeStatus.ACTIVE
                ? 'EMPLOYEE_ACTIVATED'
                : 'EMPLOYEE_DEACTIVATED',
            fields: ['status'],
            description:
              updatedEmployee.status === EmployeeStatus.ACTIVE
                ? 'Employee activated.'
                : 'Employee deactivated.',
          });
        }
        if (compensationFields.length > 0) {
          auditEvents.push({
            action: 'UPDATE_EMPLOYEE_COMPENSATION',
            fields: compensationFields,
            description: 'Employee compensation updated.',
          });
        }
        if (sensitiveFields.length > 0) {
          auditEvents.push({
            action: 'UPDATE_EMPLOYEE_SENSITIVE_INFO',
            fields: sensitiveFields,
            description: 'Employee sensitive information updated.',
          });
        }
        if (generalFields.length > 0) {
          auditEvents.push({
            action: 'UPDATE_EMPLOYEE',
            fields: generalFields,
            description: 'Employee details updated.',
          });
        }

        let latestAuditLogId: string | null = null;
        for (const auditEvent of auditEvents) {
          const auditLog = await this.auditService.log(
            {
              user_id: userId,
              action: auditEvent.action,
              entity_type: 'EMPLOYEE',
              entity_id: updatedEmployee.id,
              old_values: {
                changed_fields: auditEvent.fields,
                ...Object.fromEntries(
                  auditEvent.fields.map((field) => [
                    field,
                    oldValues[field as keyof typeof oldValues],
                  ]),
                ),
              },
              new_values: {
                description: auditEvent.description,
                changed_fields: auditEvent.fields,
                ...Object.fromEntries(
                  auditEvent.fields.map((field) => [
                    field,
                    this.createAuditSnapshot(updatedEmployee)[
                      field as keyof ReturnType<typeof this.createAuditSnapshot>
                    ],
                  ]),
                ),
              },
            },
            manager,
          );
          latestAuditLogId = auditLog.id;
        }

        return {
          employee: updatedEmployee,
          auditLogId: latestAuditLogId,
          statusChanged,
        };
      });

    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        'code' in error.driverError &&
        error.driverError.code === '23505'
      ) {
        throw new ConflictException(
          'constraint' in error.driverError &&
            error.driverError.constraint === 'UQ_employees_employee_id'
            ? 'Employee ID already exists'
            : 'Employee code already exists',
        );
      }

      throw error;
    }

    if (updateResult.auditLogId) {
      const status = updateResult.employee.status;
      await this.notificationsService.notifyOtherRoleSafely(userId, {
        title: updateResult.statusChanged
          ? status === EmployeeStatus.ACTIVE
            ? 'Employee activated'
            : 'Employee deactivated'
          : 'Employee details updated',
        message: updateResult.statusChanged
          ? `An employee record was ${status === EmployeeStatus.ACTIVE ? 'activated' : 'deactivated'}.`
          : 'An employee record has been updated.',
        type: updateResult.statusChanged
          ? status === EmployeeStatus.ACTIVE
            ? 'EMPLOYEE_ACTIVATED'
            : 'EMPLOYEE_DEACTIVATED'
          : 'EMPLOYEE_UPDATED',
        module: 'employees',
        related_record_id: updateResult.employee.id,
        event_key: `audit:${updateResult.auditLogId}:notification`,
      });
    }

    return updateResult.employee;
  }
}
