
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  HttpException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import {
  Repository,
  DataSource,
  EntityManager,
  FindOptionsWhere,
  In,
} from 'typeorm';
import { randomUUID } from 'crypto';
import { PayrollRun } from './entities/payroll-run.entity';
import { PayrollItem } from './entities/payroll-item.entity';
import { SalaryPayment } from './entities/salary-payment.entity';
import { EmployeeSalaryAdvance } from './entities/employee-salary-advance.entity';
import { EmployeeSalaryAdvanceRecoveryAllocation } from './entities/employee-salary-advance-recovery-allocation.entity';
import { Employee } from '../employees/entities/employee.entity';
import { EmployeeInactivePeriod } from '../employees/entities/employee-inactive-period.entity';
import { InactivePeriodType } from '../employees/inactive-period-type.enum';
import { CashBankAccount } from '../cash-bank/entities/cash-bank-account.entity';

import { AccountingService } from '../accounting/accounting.service';
import { CompanyService } from '../company/company.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';

import { PayrollStatus } from '../../shared/enums/payroll-status.enum';
import { SalaryPaymentStatus } from '../../shared/enums/salary-payment-status.enum';
import { EmployeeStatus } from '../../shared/enums/employee-status.enum';
import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';
import { SalaryAdvanceStatus } from './salary-advance-status.enum';
import {
  amountToCents,
  centsToNumber,
} from './dto/salary-advance-response.dto';
import {
  PayrollRunResponse,
  toPayrollPayslipItemResponse,
  toPayrollRunResponse,
} from './dto/payroll-response.dto';

type EmployeeEligibility = {
  employee: Employee;
  activeDays: number;
  paidInactiveDays: number;
  unpaidInactiveDays: number;
  payableDays: number;
  employmentDays: number;
  calendarDays: number;
};

type BlockedEmployeeEligibility = {
  employee: Employee;
  reason: string;
};

function dateOnly(value: Date | string): string {
  if (typeof value === 'string') return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
}

function daysBetweenInclusive(start: string, end: string): number {
  const startTime = Date.parse(`${start}T00:00:00.000Z`);
  const endTime = Date.parse(`${end}T00:00:00.000Z`);
  return Math.floor((endTime - startTime) / 86_400_000) + 1;
}

function buildEmployeeEligibility(
  employees: Employee[],
  periods: EmployeeInactivePeriod[],
  month: number,
  year: number,
): {
  eligible: EmployeeEligibility[];
  blocked: BlockedEmployeeEligibility[];
} {
  const monthStart = `${year}-${String(month).padStart(2, '0')}-01`;
  const monthEnd = new Date(Date.UTC(year, month, 0))
    .toISOString()
    .slice(0, 10);
  const calendarDays = daysBetweenInclusive(monthStart, monthEnd);
  const periodsByEmployee = new Map<string, EmployeeInactivePeriod[]>();
  for (const period of periods) {
    const employeePeriods = periodsByEmployee.get(period.employee_id) ?? [];
    employeePeriods.push(period);
    periodsByEmployee.set(period.employee_id, employeePeriods);
  }

  const eligible: EmployeeEligibility[] = [];
  const blocked: BlockedEmployeeEligibility[] = [];
  for (const employee of employees) {
    const joiningDate = dateOnly(employee.joining_date);
    const terminationDate = employee.termination_effective_date
      ? dateOnly(employee.termination_effective_date)
      : null;
    if (joiningDate > monthEnd || (terminationDate && terminationDate < monthStart)) {
      continue;
    }

    const employeePeriods = (periodsByEmployee.get(employee.id) ?? []).sort(
      (left, right) =>
        dateOnly(left.inactive_from).localeCompare(dateOnly(right.inactive_from)),
    );
    if (!employee.employment_history_complete) {
      blocked.push({
        employee,
        reason: 'Legacy employment history has not been resolved',
      });
      continue;
    }
    if (
      employee.status === EmployeeStatus.TERMINATED &&
      !terminationDate
    ) {
      blocked.push({
        employee,
        reason: 'Termination effective date is missing',
      });
      continue;
    }
    if (
      employee.status !== EmployeeStatus.TERMINATED &&
      terminationDate
    ) {
      blocked.push({
        employee,
        reason: 'Termination date conflicts with the current employee status',
      });
      continue;
    }

    let invalidHistory = false;
    let previousEnd: string | null = null;
    for (let index = 0; index < employeePeriods.length; index += 1) {
      const period = employeePeriods[index];
      const start = dateOnly(period.inactive_from);
      const end = period.inactive_to ? dateOnly(period.inactive_to) : null;
      const reactivation = period.reactivation_date
        ? dateOnly(period.reactivation_date)
        : null;
      if (
        start < joiningDate ||
        (end && end < start) ||
        (reactivation && (!end || reactivation <= start)) ||
        (reactivation &&
          daysBetweenInclusive(end, reactivation) !== 2) ||
        (previousEnd && start <= previousEnd) ||
        (terminationDate && start > terminationDate) ||
        (terminationDate && end && end > terminationDate) ||
        (!reactivation && !end && index !== employeePeriods.length - 1) ||
        (!reactivation && end && employee.status !== EmployeeStatus.TERMINATED)
      ) {
        invalidHistory = true;
        break;
      }
      previousEnd = reactivation ?? end;
    }
    const openPeriods = employeePeriods.filter(
      (period) => !period.inactive_to && !period.reactivation_date,
    );
    if (
      (employee.status === EmployeeStatus.INACTIVE &&
        (openPeriods.length !== 1 ||
          employeePeriods[employeePeriods.length - 1] !== openPeriods[0])) ||
      (employee.status !== EmployeeStatus.INACTIVE && openPeriods.length > 0) ||
      invalidHistory
    ) {
      blocked.push({
        employee,
        reason: 'Employment status history is inconsistent',
      });
      continue;
    }

    const employmentStart =
      joiningDate > monthStart ? joiningDate : monthStart;
    const employmentEnd =
      terminationDate && terminationDate < monthEnd
        ? terminationDate
        : monthEnd;
    if (employmentEnd < employmentStart) continue;

    const employmentDays = daysBetweenInclusive(
      employmentStart,
      employmentEnd,
    );
    let paidInactiveDays = 0;
    let unpaidInactiveDays = 0;
    for (const period of employeePeriods) {
      const periodStart = dateOnly(period.inactive_from);
      const periodEnd = period.inactive_to
        ? dateOnly(period.inactive_to)
        : monthEnd;
      const overlapStart =
        periodStart > employmentStart ? periodStart : employmentStart;
      const overlapEnd = periodEnd < employmentEnd ? periodEnd : employmentEnd;
      if (overlapEnd >= overlapStart) {
        const inactiveDays = daysBetweenInclusive(overlapStart, overlapEnd);
        if (period.inactive_type === InactivePeriodType.PAID) {
          paidInactiveDays += inactiveDays;
        } else {
          unpaidInactiveDays += inactiveDays;
        }
      }
    }

    const activeDays = employmentDays - paidInactiveDays - unpaidInactiveDays;
    const payableDays = activeDays + paidInactiveDays;
    if (payableDays === 0) continue;

    eligible.push({
      employee,
      activeDays,
      paidInactiveDays,
      unpaidInactiveDays,
      payableDays,
      employmentDays,
      calendarDays,
    });
  }

  return { eligible, blocked };
}

function prorateCents(monthlyCents: bigint, payableDays: number, days: number) {
  return (monthlyCents * BigInt(payableDays) * 2n + BigInt(days)) /
    (2n * BigInt(days));
}

@Injectable()
export class PayrollService {
  constructor(
    @InjectRepository(PayrollRun)
    private readonly runRepository: Repository<PayrollRun>,

    @InjectRepository(PayrollItem)
    private readonly itemRepository: Repository<PayrollItem>,

    @InjectRepository(SalaryPayment)
    private readonly paymentRepository: Repository<SalaryPayment>,

    @InjectRepository(Employee)
    private readonly employeeRepository: Repository<Employee>,
    @InjectRepository(EmployeeInactivePeriod)
    private readonly inactivePeriodRepository: Repository<EmployeeInactivePeriod>,
    @InjectRepository(EmployeeSalaryAdvance)
    private readonly advanceRepository: Repository<EmployeeSalaryAdvance>,
    @InjectRepository(CashBankAccount)
    private readonly bankAccountRepository: Repository<CashBankAccount>,

    private readonly accountingService: AccountingService,
    private readonly companyService: CompanyService,
    private readonly dataSource: DataSource,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  private createPayrollAuditSnapshot(run: PayrollRun) {
    return {
      id: run.id,
      payroll_month: run.payroll_month,
      payroll_year: run.payroll_year,
      status: run.status,
      financial_year_id: run.financial_year_id,
      journal_entry_id: run.journal_entry_id,
      created_by_id: run.created_by_id,
      item_count: run.items?.length,
    };
  }

  private createSalaryPaymentAuditSnapshot(
    payment: SalaryPayment,
    item: PayrollItem,
  ) {
    return {
      id: payment.id,
      payroll_item_id: payment.payroll_item_id,
      payroll_run_id: item.payroll_run_id,
      employee_id: item.employee_id,
      payroll_month: item.payroll_run?.payroll_month,
      payroll_year: item.payroll_run?.payroll_year,
      payment_date: payment.payment_date,
      payment_mode: payment.payment_mode,
      journal_entry_id: payment.journal_entry_id,
    };
  }

  private validatePayrollPeriod(month: number, year: number): void {
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      throw new BadRequestException(
        'Payroll month must be an integer between 1 and 12',
      );
    }
    if (!Number.isInteger(year) || year < 1 || year > 9999) {
      throw new BadRequestException(
        'Payroll year must be a valid four-digit year',
      );
    }
  }

  private async loadEmployeeEligibility(month: number, year: number) {
    const employees = await this.employeeRepository.find({
      order: { name: 'ASC' },
    });
    const employeeIds = employees.map((employee) => employee.id);
    const periods =
      employeeIds.length > 0
        ? await this.inactivePeriodRepository.find({
            where: { employee_id: In(employeeIds) },
            order: { inactive_from: 'ASC' },
          })
        : [];
    return buildEmployeeEligibility(employees, periods, month, year);
  }

  private assertPayrollEligibility(
    eligibility: ReturnType<typeof buildEmployeeEligibility>,
    month: number,
    year: number,
  ): void {
    if (eligibility.blocked.length > 0) {
      const blockedEmployees = eligibility.blocked
        .map(({ employee }) => employee.employee_code)
        .join(', ');
      throw new ConflictException(
        `Payroll for ${month}/${year} is blocked until employment history is resolved for: ${blockedEmployees}.`,
      );
    }
    if (eligibility.eligible.length === 0) {
      throw new BadRequestException(
        `No employees are eligible for payroll in ${month}/${year}`,
      );
    }
  }

  private async runPayrollTransaction<T>(
    userId: string,
    operation: string,
    relatedRecordId: string | null,
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.dataSource.transaction(work);
    } catch (error) {
      if (!(error instanceof HttpException) || error.getStatus() >= 500) {
        await this.notificationsService.notifyOtherRoleSafely(userId, {
          title: 'Payroll operation failed',
          message: `The ${operation} operation could not be completed. Review payroll status before retrying.`,
          type: 'PAYROLL_OPERATION_FAILED',
          module: 'payroll',
          related_record_id: relatedRecordId,
          event_key: `payroll-failure:${randomUUID()}`,
        });
      }

      throw error;
    }
  }

  private async attachPaymentBalances(
    run: PayrollRun,
  ): Promise<PayrollRunResponse> {
    const response = toPayrollRunResponse(run);
    for (const item of response.items) {
      const payments = await this.paymentRepository.find({
        where: { payroll_item_id: item.id },
      });
      const alreadyPaidCents = payments.reduce(
        (total, payment) =>
          total + amountToCents(payment.amount, true),
        0n,
      );
      const netCents = amountToCents(item.net_pay, true);
      const remainingCents =
        netCents > alreadyPaidCents ? netCents - alreadyPaidCents : 0n;
      Object.assign(item, {
        already_paid_amount: centsToNumber(alreadyPaidCents),
        remaining_payable: centsToNumber(remainingCents),
      });
    }
    return response;
  }

  async findAll(): Promise<PayrollRunResponse[]> {
    const runs = await this.runRepository.find({
      relations: ['items', 'items.employee'],
      order: {
        payroll_year: 'DESC',
        payroll_month: 'DESC',
      },
    });
    return Promise.all(runs.map((run) => this.attachPaymentBalances(run)));
  }

  async getPayrollEligibility(month: number, year: number) {
    this.validatePayrollPeriod(month, year);
    const result = await this.loadEmployeeEligibility(month, year);

    return {
      month,
      year,
      eligible_employees: result.eligible.map(
        ({
          employee,
          activeDays,
          paidInactiveDays,
          unpaidInactiveDays,
          payableDays,
          employmentDays,
          calendarDays,
        }) => ({
          id: employee.id,
          employee_code: employee.employee_code,
          name: employee.name,
          department: employee.department,
          designation: employee.designation,
          status: employee.status,
          joining_date: dateOnly(employee.joining_date),
          basic_salary: employee.basic_salary,
          hra: employee.hra,
          allowances: employee.allowances,
          incentives: employee.incentives,
          deductions: employee.deductions,
          employment_days: employmentDays,
          active_days: activeDays,
          paid_inactive_days: paidInactiveDays,
          unpaid_inactive_days: unpaidInactiveDays,
          payable_days: payableDays,
          calendar_days: calendarDays,
        }),
      ),
      blocked_employees: result.blocked.map(({ employee, reason }) => ({
        id: employee.id,
        employee_code: employee.employee_code,
        name: employee.name,
        reason,
      })),
    };
  }

  private async findByIdEntity(id: string): Promise<PayrollRun> {
    const run = await this.runRepository.findOne({
      where: { id },
      relations: ['items', 'items.employee', 'journal_entry'],
    });

    if (!run) {
      throw new NotFoundException('Payroll run not found');
    }

    return run;
  }

  async findById(id: string): Promise<PayrollRunResponse> {
    return this.attachPaymentBalances(await this.findByIdEntity(id));
  }

  async saveDraft(
    month: number,
    year: number,
    userId: string,
  ): Promise<PayrollRunResponse> {
    this.validatePayrollPeriod(month, year);

    const existing = await this.runRepository.findOne({
      where: {
        payroll_month: month,
        payroll_year: year,
      },
    });

    if (existing) {
      if (existing.status === PayrollStatus.DRAFT) {
        return this.findById(existing.id);
      }

      throw new ConflictException(
        `A payroll run for ${month}/${year} already exists with status ${existing.status}; Save Draft cannot replace it.`,
      );
    }

    const activeFy = await this.companyService.getActiveFinancialYear();
    if (!activeFy) {
      throw new BadRequestException('No active financial year found');
    }

    const runId = await this.runPayrollTransaction(
      userId,
      'draft creation',
      null,
      async (manager) => {
        const run = manager.create(PayrollRun, {
          payroll_month: month,
          payroll_year: year,
          total_gross: 0,
          total_deductions: 0,
          total_net_pay: 0,
          status: PayrollStatus.DRAFT,
          financial_year_id: activeFy.id,
          created_by_id: userId,
          items: [],
        });
        const savedRun = await manager.save(run);

        await this.auditService.log(
          {
            user_id: userId,
            action: 'CREATE_PAYROLL_DRAFT',
            entity_type: 'PAYROLL_RUN',
            entity_id: savedRun.id,
            old_values: null,
            new_values: {
              description: 'Payroll draft created without calculation.',
              ...this.createPayrollAuditSnapshot(savedRun),
            },
          },
          manager,
        );

        return savedRun.id;
      },
    );

    const draft = await this.findById(runId);
    await this.notificationsService.notifyOtherRoleSafely(userId, {
      title: 'Payroll draft saved',
      message: `Payroll draft for ${month}/${year} is ready to calculate.`,
      type: 'PAYROLL_DRAFT_SAVED',
      module: 'payroll',
      related_record_id: draft.id,
    });
    return draft;
  }

  // Approve a calculated payroll run
  async approvePayroll(
    id: string,
    userId: string,
  ): Promise<PayrollRunResponse> {
    const approvalResult = await this.runPayrollTransaction(
      userId,
      'approval',
      id,
      async (manager) => {
      const run = await manager
        .createQueryBuilder(PayrollRun, 'run')
        .where('run.id = :id', { id })
        .setLock('pessimistic_write', undefined, ['run'])
        .getOne();

      if (!run) {
        throw new NotFoundException('Payroll run not found');
      }

      if (run.status !== PayrollStatus.CALCULATED) {
        throw new ConflictException(
          `Only calculated payroll can be approved. Current status: ${run.status}`,
        );
      }

      const oldStatus = run.status;
      const approvedAt = new Date();

      run.status = PayrollStatus.APPROVED;
      await manager.save(run);

      const auditLog = await this.auditService.log({
        user_id: userId,
        action: 'PAYROLL_APPROVED',
        entity_type: 'PAYROLL_RUN',
        entity_id: run.id,
        old_values: {
          status: oldStatus,
        },
        new_values: {
          description: 'Payroll approved.',
          status: run.status,
          payroll_month: run.payroll_month,
          payroll_year: run.payroll_year,
          financial_year_id: run.financial_year_id,
          approved_by: userId,
          approved_at: approvedAt.toISOString(),
        },
      }, manager);

      return {
        runId: run.id,
        auditLogId: auditLog.id,
      };
      },
    );

    const payroll = await this.findById(approvalResult.runId);
    await this.notificationsService.notifyOtherRoleSafely(userId, {
      title: 'Payroll approved',
      message: `Payroll for ${payroll.payroll_month}/${payroll.payroll_year} is ready for posting.`,
      type: 'PAYROLL_APPROVED',
      module: 'payroll',
      related_record_id: payroll.id,
      event_key: `audit:${approvalResult.auditLogId}:notification`,
    });
    return payroll;
  }

  // Calculate Payroll for a given month and year
  async calculatePayroll(
    month: number,
    year: number,
    userId: string,
  ): Promise<PayrollRunResponse> {
    this.validatePayrollPeriod(month, year);

    const activeFy = await this.companyService.getActiveFinancialYear();
    if (!activeFy) throw new BadRequestException('No active financial year found');

    const existing = await this.runRepository.findOne({
      where: {
        payroll_month: month,
        payroll_year: year,
      },
    });
    const recalculableStatuses = [
      PayrollStatus.DRAFT,
      PayrollStatus.CALCULATED,
      PayrollStatus.APPROVED,
    ];
    if (
      existing &&
      !recalculableStatuses.includes(existing.status)
    ) {
      throw new ConflictException(
        `Payroll for ${month}/${year} is ${existing.status} and cannot be recalculated.`,
      );
    }

    const initialEligibility = await this.loadEmployeeEligibility(month, year);
    this.assertPayrollEligibility(initialEligibility, month, year);
    let employees = initialEligibility.eligible.map((entry) => entry.employee);
    let eligibilityByEmployee = new Map(
      initialEligibility.eligible.map((entry) => [
        entry.employee.id,
        entry,
      ]),
    );
    let employeeIds = new Set(employees.map((employee) => employee.id));
    const payrollMonth = `${year}-${String(month).padStart(2, '0')}`;
    const calculationResult = await this.runPayrollTransaction(
      userId,
      'calculation',
      existing?.id ?? null,
      async (manager) => {
      let run: PayrollRun;
      let existingItems: PayrollItem[] = [];
      if (existing) {
        const lockedRun = await manager
          .createQueryBuilder(PayrollRun, 'run')
          .where('run.id = :id', { id: existing.id })
          .setLock('pessimistic_write', undefined, ['run'])
          .getOne();
        if (!lockedRun) throw new NotFoundException('Payroll run not found');
        if (
          !recalculableStatuses.includes(lockedRun.status)
        ) {
          throw new ConflictException(
            `Payroll for ${month}/${year} is ${lockedRun.status} and cannot be recalculated.`,
          );
        }
        if (lockedRun.journal_entry_id) {
          throw new ConflictException(
            `Payroll for ${month}/${year} has a posted journal entry and cannot be recalculated.`,
          );
        }

        run = lockedRun;
        existingItems = await manager.find(PayrollItem, {
          where: { payroll_run_id: run.id },
        });
        if (
          existingItems.some(
            (item) => item.payment_status === SalaryPaymentStatus.PAID,
          )
        ) {
          throw new ConflictException(
            `Payroll for ${month}/${year} contains employee items marked PAID and cannot be recalculated.`,
          );
        }
        if (existingItems.length > 0) {
          const salaryPayments = await manager.find(SalaryPayment, {
            where: {
              payroll_item_id: In(existingItems.map((item) => item.id)),
            },
          });
          if (salaryPayments.length > 0) {
            throw new ConflictException(
              `Payroll for ${month}/${year} has recorded salary payments and cannot be recalculated.`,
            );
          }
        }
        run.items = existingItems;
      } else {
        run = manager.create(PayrollRun, {
          payroll_month: month,
          payroll_year: year,
          status: PayrollStatus.CALCULATED,
          financial_year_id: activeFy.id,
          created_by_id: userId,
          total_gross: 0,
          total_deductions: 0,
          total_net_pay: 0,
          },
        );
        run = await manager.save(run);
      }

      const lockedEmployees = await manager.find(Employee, {
        where: { id: In([...employeeIds]) },
        lock: { mode: 'pessimistic_read' },
      });
      const lockedPeriods =
        lockedEmployees.length > 0
          ? await manager.find(EmployeeInactivePeriod, {
              where: {
                employee_id: In(lockedEmployees.map((employee) => employee.id)),
              },
              lock: { mode: 'pessimistic_read' },
            })
          : [];
      const lockedEligibility = buildEmployeeEligibility(
        lockedEmployees,
        lockedPeriods,
        month,
        year,
      );
      this.assertPayrollEligibility(lockedEligibility, month, year);
      employees = lockedEligibility.eligible.map((entry) => entry.employee);
      eligibilityByEmployee = new Map(
        lockedEligibility.eligible.map((entry) => [
          entry.employee.id,
          entry,
        ]),
      );
      employeeIds = new Set(employees.map((employee) => employee.id));

      const oldSnapshot = existing
        ? this.createPayrollAuditSnapshot(run)
        : null;

      const previousAllocations = await manager.find(
        EmployeeSalaryAdvanceRecoveryAllocation,
        { where: { payroll_run_id: run.id } },
      );
      const previousAdvanceIds = [
        ...new Set(
          previousAllocations.map(
            (allocation) => allocation.employee_salary_advance_id,
          ),
        ),
      ];
      const advanceConditions: FindOptionsWhere<EmployeeSalaryAdvance>[] = [
        { employee_id: In([...employeeIds]) },
      ];
      if (previousAdvanceIds.length > 0) {
        advanceConditions.push({ id: In(previousAdvanceIds) });
      }
      const advances = await manager.find(EmployeeSalaryAdvance, {
        where: advanceConditions,
        order: { id: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });
      const advancesByEmployee = new Map<string, EmployeeSalaryAdvance[]>();
      for (const advance of advances) {
        if (!employeeIds.has(advance.employee_id)) continue;
        const employeeAdvances =
          advancesByEmployee.get(advance.employee_id) ?? [];
        employeeAdvances.push(advance);
        advancesByEmployee.set(advance.employee_id, employeeAdvances);
      }
      const dateTimestamp = (value: Date): number =>
        value instanceof Date ? value.getTime() : Date.parse(String(value));
      for (const employeeAdvances of advancesByEmployee.values()) {
        employeeAdvances.sort(
          (left, right) =>
            left.recovery_start_month.localeCompare(
              right.recovery_start_month,
            ) ||
            dateTimestamp(left.request_date) -
              dateTimestamp(right.request_date) ||
            dateTimestamp(left.created_at) -
              dateTimestamp(right.created_at) ||
            left.id.localeCompare(right.id),
        );
      }

      const advanceIds = advances.map((advance) => advance.id);
      const reservedCentsByAdvance = new Map<string, bigint>();
      if (advanceIds.length > 0) {
        const reservationRows = await manager
          .createQueryBuilder(
            EmployeeSalaryAdvanceRecoveryAllocation,
            'allocation',
          )
          .select('allocation.employee_salary_advance_id', 'advance_id')
          .addSelect('SUM(allocation.amount)', 'reserved_amount')
          .innerJoin('allocation.payroll_run', 'run')
          .where('allocation.employee_salary_advance_id IN (:...advanceIds)', {
            advanceIds,
          })
          .andWhere('allocation.payroll_run_id != :runId', { runId: run.id })
          .andWhere('run.status IN (:...statuses)', {
            statuses: [
              PayrollStatus.DRAFT,
              PayrollStatus.CALCULATED,
              PayrollStatus.APPROVED,
            ],
          })
          .groupBy('allocation.employee_salary_advance_id')
          .getRawMany<{ advance_id: string; reserved_amount: string }>();
        for (const row of reservationRows) {
          reservedCentsByAdvance.set(
            row.advance_id,
            amountToCents(row.reserved_amount, true),
          );
        }
      }

      if (existing) {
        await manager.delete(
          EmployeeSalaryAdvanceRecoveryAllocation,
          { payroll_run_id: run.id },
        );
        await manager.delete(PayrollItem, { payroll_run_id: run.id });
      }

      let totalGrossCents = 0n;
      let totalDeductionsCents = 0n;
      let totalNetCents = 0n;

      const items: PayrollItem[] = [];
      const allocationsByEmployee = new Map<
        string,
        { advanceId: string; amountCents: bigint }[]
      >();

      for (const emp of employees) {
        const eligibility = eligibilityByEmployee.get(emp.id);
        if (!eligibility) {
          throw new InternalServerErrorException(
            'Payroll eligibility changed during calculation',
          );
        }
        const monthlyBasicCents = amountToCents(
          emp.basic_salary ?? 0,
          true,
        );
        const monthlyHraCents = amountToCents(emp.hra ?? 0, true);
        const monthlyAllowancesCents = amountToCents(
          emp.allowances ?? 0,
          true,
        );
        const monthlyIncentivesCents = amountToCents(
          emp.incentives ?? 0,
          true,
        );
        const basicCents = prorateCents(
          monthlyBasicCents,
          eligibility.payableDays,
          eligibility.calendarDays,
        );
        const hraCents = prorateCents(
          monthlyHraCents,
          eligibility.payableDays,
          eligibility.calendarDays,
        );
        const allowancesCents = prorateCents(
          monthlyAllowancesCents,
          eligibility.payableDays,
          eligibility.calendarDays,
        );
        const incentivesCents = prorateCents(
          monthlyIncentivesCents,
          eligibility.payableDays,
          eligibility.calendarDays,
        );
        const grossCents =
          basicCents + hraCents + allowancesCents + incentivesCents;
        const monthlyGrossCents =
          monthlyBasicCents +
          monthlyHraCents +
          monthlyAllowancesCents +
          monthlyIncentivesCents;
        // This is a breakdown of the proration already reflected in gross, not an extra deduction.
        const unpaidSalaryDeductionCents = prorateCents(
          monthlyGrossCents,
          eligibility.unpaidInactiveDays,
          eligibility.calendarDays,
        );

        const pfCents = 0n;
        const tdsCents = 0n;
        const esiCents = 0n;
        const employeeDeductionsCents =
          amountToCents(emp.deductions ?? 0, true);
        const existingDeductionsCents =
          employeeDeductionsCents + pfCents + tdsCents + esiCents;
        const availableNetCents =
          grossCents > existingDeductionsCents
            ? grossCents - existingDeductionsCents
            : 0n;
        let remainingNetCents = availableNetCents;
        let advanceRecoveryCents = 0n;
        const employeeAllocations: {
          advanceId: string;
          amountCents: bigint;
        }[] = [];

        for (const advance of advancesByEmployee.get(emp.id) ?? []) {
          if (advance.status !== SalaryAdvanceStatus.ACTIVE) continue;
          if (advance.recovery_start_month > payrollMonth) continue;
          if (remainingNetCents === 0n) break;

          const scheduledCents = amountToCents(
            advance.monthly_recovery_amount,
            true,
          );
          const outstandingCents = amountToCents(
            advance.outstanding_balance,
            true,
          );
          const reservedCents =
            reservedCentsByAdvance.get(advance.id) ?? 0n;
          if (reservedCents > outstandingCents) {
            throw new ConflictException(
              'Existing salary advance allocations exceed its outstanding balance',
            );
          }
          const recoveryCents = [
            scheduledCents,
            outstandingCents - reservedCents,
            remainingNetCents,
          ].reduce((minimum, amount) => (amount < minimum ? amount : minimum));

          advanceRecoveryCents += recoveryCents;
          remainingNetCents -= recoveryCents;
          if (recoveryCents > 0n) {
            employeeAllocations.push({
              advanceId: advance.id,
              amountCents: recoveryCents,
            });
          }
        }

        const allocatedCents = employeeAllocations.reduce(
          (total, allocation) => total + allocation.amountCents,
          0n,
        );
        if (allocatedCents !== advanceRecoveryCents) {
          throw new InternalServerErrorException(
            'Salary advance allocations do not match the payroll recovery total',
          );
        }
        if (employeeAllocations.length > 0) {
          allocationsByEmployee.set(emp.id, employeeAllocations);
        }

        const totalDeductionsForEmployeeCents =
          existingDeductionsCents + advanceRecoveryCents;
        const netCents = grossCents - totalDeductionsForEmployeeCents;

        totalGrossCents += grossCents;
        totalDeductionsCents += totalDeductionsForEmployeeCents;
        totalNetCents += netCents;

        const itm = manager.create(PayrollItem, {
          payroll_run_id: run.id,
          employee_id: emp.id,
          basic: centsToNumber(basicCents),
          hra: centsToNumber(hraCents),
          allowances: centsToNumber(allowancesCents),
          incentives: centsToNumber(incentivesCents),
          gross_earnings: centsToNumber(grossCents),
          active_days: eligibility.activeDays,
          paid_inactive_days: eligibility.paidInactiveDays,
          unpaid_inactive_days: eligibility.unpaidInactiveDays,
          unpaid_salary_deduction: centsToNumber(
            unpaidSalaryDeductionCents,
          ),
          pf_deduction: centsToNumber(pfCents),
          esi_deduction: centsToNumber(esiCents),
          tds_deduction: centsToNumber(tdsCents),
          other_deductions: centsToNumber(employeeDeductionsCents),
          total_deductions: centsToNumber(totalDeductionsForEmployeeCents),
          advance_recovery: centsToNumber(advanceRecoveryCents),
          net_pay: centsToNumber(netCents),
          payment_status: SalaryPaymentStatus.PENDING,
        });
        items.push(itm);
      }

      const savedItems = await manager.save(items);
      run.items = savedItems;
      const allocationRows = savedItems.flatMap((item) =>
        (allocationsByEmployee.get(item.employee_id) ?? []).map(
          (allocation) =>
            manager.create(EmployeeSalaryAdvanceRecoveryAllocation, {
              payroll_item_id: item.id,
              payroll_run_id: run.id,
              employee_salary_advance_id: allocation.advanceId,
              amount: centsToNumber(allocation.amountCents),
            }),
        ),
      );
      if (allocationRows.length > 0) {
        await manager.save(allocationRows);
      }

      run.total_gross = centsToNumber(totalGrossCents);
      run.total_deductions = centsToNumber(totalDeductionsCents);
      run.total_net_pay = centsToNumber(totalNetCents);
      run.status = PayrollStatus.CALCULATED;
      await manager.save(run);

      const newSnapshot = this.createPayrollAuditSnapshot(run);
      if (!existing) {
        await this.auditService.log(
          {
            user_id: userId,
            action: 'CREATE_PAYROLL_RUN',
            entity_type: 'PAYROLL_RUN',
            entity_id: run.id,
            old_values: null,
            new_values: {
              description: 'Payroll run created.',
              ...newSnapshot,
            },
          },
          manager,
        );
      }

      const auditLog = await this.auditService.log(
        {
          user_id: userId,
          action: existing ? 'RECALCULATE_PAYROLL' : 'CALCULATE_PAYROLL',
          entity_type: 'PAYROLL_RUN',
          entity_id: run.id,
          old_values: oldSnapshot,
          new_values: {
            description: existing
              ? 'Monthly payroll recalculated.'
              : 'Monthly payroll calculated.',
            ...newSnapshot,
          },
        },
        manager,
      );

      return {
        runId: run.id,
        auditLogId: auditLog.id,
      };
    });

    const resultEntity = await this.findByIdEntity(calculationResult.runId);
    const result = toPayrollRunResponse(resultEntity);

    await this.notificationsService.notifyOtherRoleSafely(userId, {
      title: existing ? 'Payroll recalculated' : 'Payroll calculated',
      message: `Payroll for ${month}/${year} has been calculated and is ready for review.`,
      type: existing ? 'PAYROLL_RECALCULATED' : 'PAYROLL_CALCULATED',
      module: 'payroll',
      related_record_id: result.id,
      event_key: `audit:${calculationResult.auditLogId}:notification`,
    });

    return result;
  }

  // Post an approved payroll journal
  async postPayroll(
    id: string,
    userId: string,
  ): Promise<PayrollRunResponse> {
    const postingResult = await this.runPayrollTransaction(
      userId,
      'posting',
      id,
      async (manager) => {
      const run = await manager
        .createQueryBuilder(PayrollRun, 'run')
        .where('run.id = :id', { id })
        .setLock('pessimistic_write', undefined, ['run'])
        .getOne();

      if (!run) {
        throw new NotFoundException('Payroll run not found');
      }

      const oldSnapshot = this.createPayrollAuditSnapshot(run);

      if (
        run.status !== PayrollStatus.APPROVED
      ) {
        throw new ConflictException(
          `Only approved payroll can be posted. Current status: ${run.status}`,
        );
      }

      const items = await manager.find(PayrollItem, {
        where: { payroll_run_id: run.id },
        order: { id: 'ASC' },
        },
      );
      const allocations = await manager.find(
        EmployeeSalaryAdvanceRecoveryAllocation,
        {
          where: { payroll_run_id: run.id },
          order: { employee_salary_advance_id: 'ASC' },
        },
      );
      const itemsById = new Map(items.map((item) => [item.id, item]));
      const recoveryByItem = new Map<string, bigint>();
      const recoveryByAdvance = new Map<string, bigint>();
      const recoveryByEmployee = new Map<string, bigint>();
      const availablePayByEmployee = new Map<string, bigint>();

      for (const allocation of allocations) {
        const item = itemsById.get(allocation.payroll_item_id);
        if (!item || item.payroll_run_id !== run.id) {
          throw new ConflictException(
            'Salary advance allocation does not belong to a payroll item in this run',
          );
        }
        const amountCents = amountToCents(allocation.amount, true);
        recoveryByItem.set(
          item.id,
          (recoveryByItem.get(item.id) ?? 0n) + amountCents,
        );
        recoveryByAdvance.set(
          allocation.employee_salary_advance_id,
          (recoveryByAdvance.get(allocation.employee_salary_advance_id) ??
            0n) + amountCents,
        );
      }

      for (const item of items) {
        const recoveryCents = recoveryByItem.get(item.id) ?? 0n;
        if (recoveryCents !== amountToCents(item.advance_recovery, true)) {
          throw new ConflictException(
            'Salary advance allocations do not match the payroll item recovery total',
          );
        }
        const totalDeductionCents = amountToCents(
          item.total_deductions,
          true,
        );
        if (totalDeductionCents < recoveryCents) {
          throw new ConflictException(
            'Salary advance recovery exceeds the payroll item deductions',
          );
        }
        const nonAdvanceDeductionCents =
          totalDeductionCents - recoveryCents;
        recoveryByEmployee.set(
          item.employee_id,
          (recoveryByEmployee.get(item.employee_id) ?? 0n) + recoveryCents,
        );
        availablePayByEmployee.set(
          item.employee_id,
          (availablePayByEmployee.get(item.employee_id) ?? 0n) +
            amountToCents(item.gross_earnings, true) -
            nonAdvanceDeductionCents,
        );
      }

      for (const [employeeId, recoveryCents] of recoveryByEmployee) {
        if (
          recoveryCents > 0n &&
          recoveryCents > (availablePayByEmployee.get(employeeId) ?? 0n)
        ) {
          throw new ConflictException(
            'Salary advance recovery exceeds the employee available net pay',
          );
        }
      }

      const advanceIds = [...recoveryByAdvance.keys()].sort();
      const advances =
        advanceIds.length > 0
          ? await manager.find(EmployeeSalaryAdvance, {
              where: { id: In(advanceIds) },
              order: { id: 'ASC' },
              lock: { mode: 'pessimistic_write' },
            })
          : [];
      const advancesById = new Map(
        advances.map((advance) => [advance.id, advance]),
      );

      if (advancesById.size !== advanceIds.length) {
        throw new ConflictException(
          'A salary advance referenced by this payroll run no longer exists',
        );
      }

      const reservationsByAdvance = new Map<string, bigint>();
      if (advanceIds.length > 0) {
        const reservationRows = await manager
          .createQueryBuilder(
            EmployeeSalaryAdvanceRecoveryAllocation,
            'allocation',
          )
          .select('allocation.employee_salary_advance_id', 'advance_id')
          .addSelect('SUM(allocation.amount)', 'reserved_amount')
          .innerJoin('allocation.payroll_run', 'run')
          .where('allocation.employee_salary_advance_id IN (:...advanceIds)', {
            advanceIds,
          })
          .andWhere('allocation.payroll_run_id != :runId', { runId: run.id })
          .andWhere('run.status IN (:...statuses)', {
            statuses: [
              PayrollStatus.DRAFT,
              PayrollStatus.CALCULATED,
              PayrollStatus.APPROVED,
            ],
          })
          .groupBy('allocation.employee_salary_advance_id')
          .getRawMany<{ advance_id: string; reserved_amount: string }>();

        for (const row of reservationRows) {
          reservationsByAdvance.set(
            row.advance_id,
            amountToCents(row.reserved_amount, true),
          );
        }
      }

      for (const [advanceId, recoveryCents] of recoveryByAdvance) {
        const advance = advancesById.get(advanceId);
        if (!advance || advance.status !== SalaryAdvanceStatus.ACTIVE) {
          throw new ConflictException(
            'A salary advance allocated to this run is no longer active',
          );
        }
        if (
          recoveryCents >
          amountToCents(advance.monthly_recovery_amount, true)
        ) {
          throw new ConflictException(
            'Salary advance allocations exceed its monthly recovery amount',
          );
        }

        const outstandingCents = amountToCents(
          advance.outstanding_balance,
          true,
        );
        const reservedCents = reservationsByAdvance.get(advanceId) ?? 0n;

        if (recoveryCents + reservedCents > outstandingCents) {
          throw new ConflictException(
            'Salary advance allocations exceed its outstanding balance',
          );
        }

        for (const allocation of allocations) {
          if (allocation.employee_salary_advance_id !== advanceId) continue;
          const item = itemsById.get(allocation.payroll_item_id);
          if (!item || item.employee_id !== advance.employee_id) {
            throw new ConflictException(
              'Salary advance allocation employee does not match the payroll item',
            );
          }
        }
      }

      const salaryExpenseAcc =
        await this.accountingService.getAccountByCode('5000');
      const deductionsPayableAcc =
        await this.accountingService.getAccountByCode('2400');
      const netSalaryPayableAcc =
        await this.accountingService.getAccountByCode('2200');

      if (!salaryExpenseAcc || !netSalaryPayableAcc) {
        throw new BadRequestException(
          'Salary accounts (5000, 2200) not found in Chart of Accounts',
        );
      }

      const lines: { account_id: string; debit: number; credit: number }[] = [
        {
          account_id: salaryExpenseAcc.id,
          debit: Number(run.total_gross),
          credit: 0,
        },
      ];

      if (run.total_deductions > 0 && deductionsPayableAcc) {
        lines.push({
          account_id: deductionsPayableAcc.id,
          debit: 0,
          credit: Number(run.total_deductions),
        });
      }

      lines.push({
        account_id: netSalaryPayableAcc.id,
        debit: 0,
        credit: Number(run.total_net_pay),
      });

      const journalEntry = await this.accountingService.postJournalEntry({
        narration: `Payroll for ${run.payroll_month}/${run.payroll_year}`,
        posting_date: new Date(),
        source_type: JournalSourceType.PAYROLL,
        source_id: run.id,
        financial_year_id: run.financial_year_id,
        created_by_id: userId,
        idempotency_key: `payroll-run:${run.id}:post`,
        lines,
      });

      for (const [advanceId, recoveryCents] of recoveryByAdvance) {
        const advance = advancesById.get(advanceId);
        if (!advance) continue;

        const newOutstandingCents =
          amountToCents(advance.outstanding_balance, true) - recoveryCents;
        advance.outstanding_balance = centsToNumber(newOutstandingCents);
        advance.recovered_amount = centsToNumber(
          amountToCents(advance.recovered_amount, true) + recoveryCents,
        );

        if (newOutstandingCents === 0n) {
          advance.status = SalaryAdvanceStatus.COMPLETED;
        }
      }

      if (advances.length > 0) {
        await manager.save(advances);
      }

      run.status = PayrollStatus.POSTED;
      run.journal_entry_id = journalEntry.id;
      await manager.save(run);

      const auditLog = await this.auditService.log(
        {
          user_id: userId,
          action: 'POST_PAYROLL',
          entity_type: 'PAYROLL_RUN',
          entity_id: run.id,
          old_values: oldSnapshot,
          new_values: {
            description: 'Payroll posted.',
            ...this.createPayrollAuditSnapshot(run),
          },
        },
        manager,
      );

      return {
        runId: run.id,
        auditLogId: auditLog.id,
        payrollMonth: run.payroll_month,
        payrollYear: run.payroll_year,
      };
    });

    const result = await this.findByIdEntity(postingResult.runId);
    await this.notificationsService.notifyOtherRoleSafely(userId, {
      title: 'Payroll posted',
      message: `Payroll for ${postingResult.payrollMonth}/${postingResult.payrollYear} was posted successfully.`,
      type: 'PAYROLL_POSTED',
      module: 'payroll',
      related_record_id: result.id,
      event_key: `audit:${postingResult.auditLogId}:notification`,
    });
    return toPayrollRunResponse(result);
  }

  // ============================================
  // RECORD SALARY PAYMENT TO AN EMPLOYEE
  // ============================================

  async recordSalaryPayment(
    itemId: string,
    bankAccountId: string,
    paymentMode: any,
    userId: string,
    requestedAmount?: number | string,
  ): Promise<SalaryPayment> {
    const item = await this.itemRepository.findOne({
      where: {
        id: itemId,
      },
      relations: [
        'payroll_run',
        'employee',
      ],
    });

    if (!item) {
      throw new NotFoundException(
        'Payroll item not found',
      );
    }

    if (
      item.payment_status === SalaryPaymentStatus.PAID
    ) {
      throw new BadRequestException(
        'Salary is already paid for this employee',
      );
    }

    if (
      item.payroll_run.status !== PayrollStatus.POSTED &&
      item.payroll_run.status !== PayrollStatus.PARTIALLY_PAID &&
      item.payroll_run.status !== PayrollStatus.PAID
    ) {
      throw new BadRequestException(
        'Salary payments can only be recorded for posted payroll',
      );
    }

    const bankAccount =
      await this.bankAccountRepository.findOne({
        where: {
          id: bankAccountId,
        },
        relations: ['ledger_account'],
      });

    if (!bankAccount) {
      throw new BadRequestException(
        'Bank account not found',
      );
    }

    const netSalaryPayableAcc =
      await this.accountingService.getAccountByCode('2200');

    if (!netSalaryPayableAcc) {
      throw new BadRequestException(
        'Net Salary Payable (2200) not found',
      );
    }

    const result = await this.runPayrollTransaction(
      userId,
      'salary payment',
      item.payroll_run_id,
      async (manager) => {
        const lockedItem = await manager.findOne(PayrollItem, {
          where: { id: item.id },
          relations: ['payroll_run', 'employee'],
          lock: { mode: 'pessimistic_write' },
        });
        if (!lockedItem) {
          throw new NotFoundException('Payroll item not found');
        }
        if (lockedItem.payment_status === SalaryPaymentStatus.PAID) {
          throw new BadRequestException(
            'Salary is already paid for this employee',
          );
        }

        const lockedRun = await manager.findOne(PayrollRun, {
          where: { id: lockedItem.payroll_run_id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!lockedRun) {
          throw new NotFoundException('Payroll run not found');
        }
        if (
          lockedRun.status !== PayrollStatus.POSTED &&
          lockedRun.status !== PayrollStatus.PARTIALLY_PAID &&
          lockedRun.status !== PayrollStatus.PAID
        ) {
          throw new BadRequestException(
            'Salary payments can only be recorded for posted payroll',
          );
        }

        const lockedBankAccount = await manager.findOne(CashBankAccount, {
          where: { id: bankAccountId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!lockedBankAccount) {
          throw new BadRequestException('Bank account not found');
        }
        if (!lockedBankAccount.ledger_account_id) {
          throw new BadRequestException(
            'Selected account is not linked to a ledger account',
          );
        }

        const netCents = amountToCents(lockedItem.net_pay, true);
        const existingPayments = await manager.find(SalaryPayment, {
          where: { payroll_item_id: lockedItem.id },
        });
        const alreadyPaidCents = existingPayments.reduce(
          (total, payment) =>
            total + amountToCents(payment.amount, true),
          0n,
        );
        const remainingCents = netCents - alreadyPaidCents;
        if (remainingCents <= 0n) {
          throw new ConflictException(
            'Payroll item has no remaining salary payable',
          );
        }

        const paymentCents =
          requestedAmount === undefined
            ? remainingCents
            : amountToCents(requestedAmount, true);
        if (paymentCents <= 0n) {
          throw new BadRequestException(
            'Salary payment amount must be greater than zero',
          );
        }
        if (paymentCents > remainingCents) {
          throw new BadRequestException(
            'Salary payment amount cannot exceed the remaining payable',
          );
        }
        const netAmount = Number(centsToNumber(paymentCents));
        const oldPaymentStatus = lockedItem.payment_status;

        // Create salary payment record

        const payment = manager.create(SalaryPayment, {
          payroll_item_id: item.id,
          amount: netAmount,
          payment_date: new Date(),
          payment_mode: paymentMode,
          account_id: lockedBankAccount.id,
        });

        const saved = await manager.save(payment);

        // Post Double Entry:
        // Debit: Net Salary Payable (2200)
        // Credit: Bank Account

        const journalEntry =
          await this.accountingService.postJournalEntry({
            narration: `Salary payment to ${lockedItem.employee.name} for ${lockedItem.payroll_run.payroll_month}/${lockedItem.payroll_run.payroll_year}`,
            posting_date: new Date(),
            source_type: JournalSourceType.PAYROLL,
            source_id: saved.id,
            financial_year_id:
              lockedItem.payroll_run.financial_year_id,
            created_by_id: userId,
            lines: [
              {
                account_id: netSalaryPayableAcc.id,
                debit: netAmount,
                credit: 0,
              },
              {
                account_id: lockedBankAccount.ledger_account_id,
                debit: 0,
                credit: netAmount,
              },
            ],
          });

        saved.journal_entry_id = journalEntry.id;

        await manager.save(saved);

        // Mark item as PAID

        const paidCents = alreadyPaidCents + paymentCents;
        lockedItem.payment_status =
          paidCents === netCents
            ? SalaryPaymentStatus.PAID
            : SalaryPaymentStatus.PENDING;
        if (paidCents === netCents) {
          lockedItem.payment_date = new Date();
        }

        await manager.save(lockedItem);

        const payrollItems = await manager.find(PayrollItem, {
          where: { payroll_run_id: lockedItem.payroll_run_id },
        });
        const allPaid = payrollItems.every(
          (payrollItem) =>
            payrollItem.payment_status === SalaryPaymentStatus.PAID,
        );
        const anyPaid = payrollItems.some(
          (payrollItem) =>
            payrollItem.payment_status === SalaryPaymentStatus.PAID,
        );
        if (allPaid) {
          lockedRun.status = PayrollStatus.PAID;
        } else if (anyPaid || paidCents < netCents) {
          lockedRun.status = PayrollStatus.PARTIALLY_PAID;
        }
        await manager.save(lockedRun);

        // Update bank account balance

        lockedBankAccount.current_balance = Number(
          (
            Number(lockedBankAccount.current_balance) -
            netAmount
          ).toFixed(2),
        );

        await manager.save(lockedBankAccount);

        const auditLog = await this.auditService.log(
          {
            user_id: userId,
            action: 'RECORD_SALARY_PAYMENT',
            entity_type: 'SALARY_PAYMENT',
            entity_id: saved.id,
            old_values: {
              payroll_item_id: lockedItem.id,
              employee_id: lockedItem.employee_id,
              payroll_run_id: lockedItem.payroll_run_id,
              payment_status: oldPaymentStatus,
            },
            new_values: {
              description: 'Salary payment recorded.',
              ...this.createSalaryPaymentAuditSnapshot(saved, lockedItem),
              payment_status: lockedItem.payment_status,
            },
          },
          manager,
        );

        return {
          payment: saved,
          auditLogId: auditLog.id,
          paymentStatus: lockedItem.payment_status,
          alreadyPaidAmount: centsToNumber(paidCents),
          remainingAmount: centsToNumber(netCents - paidCents),
        };
      },
    );

    await this.notificationsService.notifyOtherRoleSafely(userId, {
      title: 'Salary payment recorded',
      message: `A salary payment was recorded for payroll ${item.payroll_run.payroll_month}/${item.payroll_run.payroll_year}.`,
      type: 'SALARY_PAYMENT_COMPLETED',
      module: 'payroll',
      related_record_id: result.payment.id,
      event_key: `audit:${result.auditLogId}:notification`,
    });

    return Object.assign(result.payment, {
      payment_status: result.paymentStatus,
      already_paid_amount: result.alreadyPaidAmount,
      remaining_amount: result.remainingAmount,
    });
  }

  // ============================================
  // GET PAYSLIPS FOR A PAYROLL RUN
  // ============================================

  async getPayslips(runId: string) {
    const run = await this.findByIdEntity(runId);
    return {
      run: toPayrollRunResponse(run),
      company: await this.companyService.getSettings(),
      payslips: run.items.map((item) =>
        toPayrollPayslipItemResponse(
          item,
          run.payroll_month,
          run.payroll_year,
        ),
      ),
    };
  }
}
