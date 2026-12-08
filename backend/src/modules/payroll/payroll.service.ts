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
  QueryFailedError,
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
import { AccountTransaction } from '../cash-bank/entities/account-transaction.entity';
import { JournalEntry } from '../accounting/entities/journal-entry.entity';
import { JournalEntryLine } from '../accounting/entities/journal-entry-line.entity';

import { AccountingService } from '../accounting/accounting.service';
import { CompanyService } from '../company/company.service';
import {
  AuditActorContext,
  AuditService,
} from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';

import { PayrollStatus } from '../../shared/enums/payroll-status.enum';
import { SalaryPaymentStatus } from '../../shared/enums/salary-payment-status.enum';
import { EmployeeStatus } from '../../shared/enums/employee-status.enum';
import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';
import { PaymentMode } from '../../shared/enums/payment-mode.enum';
import { JournalStatus } from '../../shared/enums/journal-status.enum';
import { AccountTransactionType } from '../../shared/enums/account-transaction-type.enum';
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
    if (
      joiningDate > monthEnd ||
      (terminationDate && terminationDate < monthStart)
    ) {
      continue;
    }

    const employeePeriods = (periodsByEmployee.get(employee.id) ?? []).sort(
      (left, right) =>
        dateOnly(left.inactive_from).localeCompare(
          dateOnly(right.inactive_from),
        ),
    );
    if (!employee.employment_history_complete) {
      blocked.push({
        employee,
        reason: 'Legacy employment history has not been resolved',
      });
      continue;
    }
    if (employee.status === EmployeeStatus.TERMINATED && !terminationDate) {
      blocked.push({
        employee,
        reason: 'Termination effective date is missing',
      });
      continue;
    }
    if (employee.status !== EmployeeStatus.TERMINATED && terminationDate) {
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
        (reactivation && daysBetweenInclusive(end, reactivation) !== 2) ||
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

    const employmentStart = joiningDate > monthStart ? joiningDate : monthStart;
    const employmentEnd =
      terminationDate && terminationDate < monthEnd
        ? terminationDate
        : monthEnd;
    if (employmentEnd < employmentStart) continue;

    const employmentDays = daysBetweenInclusive(employmentStart, employmentEnd);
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
  return (
    (monthlyCents * BigInt(payableDays) * 2n + BigInt(days)) /
    (2n * BigInt(days))
  );
}

@Injectable()
export class PayrollService {
  constructor(
    @InjectRepository(PayrollRun)
    private readonly runRepository: Repository<PayrollRun>,

    @InjectRepository(SalaryPayment)
    private readonly paymentRepository: Repository<SalaryPayment>,

    @InjectRepository(Employee)
    private readonly employeeRepository: Repository<Employee>,
    @InjectRepository(EmployeeInactivePeriod)
    private readonly inactivePeriodRepository: Repository<EmployeeInactivePeriod>,
    @InjectRepository(EmployeeSalaryAdvance)
    private readonly advanceRepository: Repository<EmployeeSalaryAdvance>,

    private readonly accountingService: AccountingService,
    private readonly companyService: CompanyService,
    private readonly dataSource: DataSource,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  private createPayrollAuditSnapshot(run: PayrollRun) {
    return {
      status: run.status,
      journal_entry_id: run.journal_entry_id,
      reversal_journal_entry_id: run.reversal_journal_entry_id,
      item_count: run.items?.length,
    };
  }

  private payrollAuditMetadata(
    run: PayrollRun,
    actor?: AuditActorContext,
  ) {
    const payrollPeriodMonths = [
      'January',
      'February',
      'March',
      'April',
      'May',
      'June',
      'July',
      'August',
      'September',
      'October',
      'November',
      'December',
    ];
    const payrollPeriod = payrollPeriodMonths[run.payroll_month - 1];

    return {
      payroll_run_id: run.id,
      payroll_period: `${payrollPeriod} ${run.payroll_year}`,
      payroll_month: run.payroll_month,
      payroll_year: run.payroll_year,
      payroll_reference_number: run.id,
      ...(actor?.name ? { user_name: actor.name } : {}),
      ...(actor?.role ? { user_role: actor.role } : {}),
      operation_result: 'SUCCESS',
    };
  }

  private async logPayrollAudit(
    manager: EntityManager,
    userId: string,
    run: PayrollRun,
    action: string,
    oldValues: Record<string, unknown> | null,
    newValues: Record<string, unknown>,
    actor?: AuditActorContext,
  ) {
    return this.auditService.log(
      {
        user_id: userId,
        action,
        entity_type: 'EMPLOYEE_PAYROLL',
        entity_id: run.id,
        old_values: oldValues,
        new_values: {
          ...this.payrollAuditMetadata(run, actor),
          ...newValues,
        },
      },
      manager,
    );
  }

  private diffPayrollAuditSnapshots(
    previous: Record<string, unknown>,
    current: Record<string, unknown>,
  ) {
    const oldValues: Record<string, unknown> = {};
    const newValues: Record<string, unknown> = {};

    for (const key of new Set([
      ...Object.keys(previous),
      ...Object.keys(current),
    ])) {
      if (!Object.is(previous[key], current[key])) {
        oldValues[key] = previous[key] ?? null;
        newValues[key] = current[key] ?? null;
      }
    }

    return { oldValues, newValues };
  }

  private createPayrollItemAuditSnapshot(items: PayrollItem[]) {
    const snapshot = new Map<string, Record<string, unknown>>();
    for (const item of items) {
      snapshot.set(item.employee_id, {
        active_days: item.active_days,
        paid_inactive_days: item.paid_inactive_days,
        unpaid_inactive_days: item.unpaid_inactive_days,
        advance_recovery_applied:
          amountToCents(item.advance_recovery ?? 0, true) > 0n,
      });
    }
    return snapshot;
  }

  private diffPayrollItemAuditSnapshots(
    previous: Map<string, Record<string, unknown>>,
    current: Map<string, Record<string, unknown>>,
  ) {
    const oldValues: Record<string, Record<string, unknown> | null> = {};
    const newValues: Record<string, Record<string, unknown> | null> = {};

    for (const employeeId of new Set([
      ...previous.keys(),
      ...current.keys(),
    ])) {
      const before = previous.get(employeeId);
      const after = current.get(employeeId);
      if (JSON.stringify(before) !== JSON.stringify(after)) {
        oldValues[employeeId] = before ?? null;
        newValues[employeeId] = after ?? null;
      }
    }

    return {
      oldValues:
        Object.keys(oldValues).length > 0
          ? { payroll_items: oldValues }
          : {},
      newValues:
        Object.keys(newValues).length > 0
          ? { payroll_items: newValues }
          : {},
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
        (total, payment) => total + amountToCents(payment.amount, true),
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
    actor?: AuditActorContext,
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

        await this.logPayrollAudit(
          manager,
          userId,
          savedRun,
          'SAVE_PAYROLL_DRAFT',
          null,
          {
            description: 'Payroll draft created without calculation.',
            ...this.createPayrollAuditSnapshot(savedRun),
          },
          actor,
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
    actor?: AuditActorContext,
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

        const auditLog = await this.logPayrollAudit(
          manager,
          userId,
          run,
          'PAYROLL_APPROVED',
          { status: oldStatus },
          {
            description: 'Payroll approved.',
            status: run.status,
            approved_at: approvedAt.toISOString(),
          },
          actor,
        );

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
    actor?: AuditActorContext,
  ): Promise<PayrollRunResponse> {
    this.validatePayrollPeriod(month, year);

    const activeFy = await this.companyService.getActiveFinancialYear();
    if (!activeFy)
      throw new BadRequestException('No active financial year found');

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
    if (existing && !recalculableStatuses.includes(existing.status)) {
      throw new ConflictException(
        `Payroll for ${month}/${year} is ${existing.status} and cannot be recalculated.`,
      );
    }

    const initialEligibility = await this.loadEmployeeEligibility(month, year);
    this.assertPayrollEligibility(initialEligibility, month, year);
    let employees = initialEligibility.eligible.map((entry) => entry.employee);
    let eligibilityByEmployee = new Map(
      initialEligibility.eligible.map((entry) => [entry.employee.id, entry]),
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
          if (!recalculableStatuses.includes(lockedRun.status)) {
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
          });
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
                  employee_id: In(
                    lockedEmployees.map((employee) => employee.id),
                  ),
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
          lockedEligibility.eligible.map((entry) => [entry.employee.id, entry]),
        );
        employeeIds = new Set(employees.map((employee) => employee.id));

        const oldSnapshot = this.createPayrollAuditSnapshot(run);
        const oldPayrollItemSnapshot =
          this.createPayrollItemAuditSnapshot(existingItems);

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
            .where(
              'allocation.employee_salary_advance_id IN (:...advanceIds)',
              {
                advanceIds,
              },
            )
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
          await manager.delete(EmployeeSalaryAdvanceRecoveryAllocation, {
            payroll_run_id: run.id,
          });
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
          const monthlyBasicCents = amountToCents(emp.basic_salary ?? 0, true);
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
          const employeeDeductionsCents = amountToCents(
            emp.deductions ?? 0,
            true,
          );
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
            const reservedCents = reservedCentsByAdvance.get(advance.id) ?? 0n;
            if (reservedCents > outstandingCents) {
              throw new ConflictException(
                'Existing salary advance allocations exceed its outstanding balance',
              );
            }
            const recoveryCents = [
              scheduledCents,
              outstandingCents - reservedCents,
              remainingNetCents,
            ].reduce((minimum, amount) =>
              amount < minimum ? amount : minimum,
            );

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
            unpaid_salary_deduction: centsToNumber(unpaidSalaryDeductionCents),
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
        const newPayrollItemSnapshot =
          this.createPayrollItemAuditSnapshot(savedItems);
        const runChanges = this.diffPayrollAuditSnapshots(
          oldSnapshot,
          newSnapshot,
        );
        const payrollItemChanges = this.diffPayrollItemAuditSnapshots(
          oldPayrollItemSnapshot,
          newPayrollItemSnapshot,
        );
        if (!existing) {
          await this.logPayrollAudit(
            manager,
            userId,
            run,
            'CREATE_PAYROLL',
            null,
            {
              description: 'Payroll run created.',
              ...newSnapshot,
            },
            actor,
          );
        }

        const isRecalculation =
          existing !== null &&
          existing !== undefined &&
          [
            PayrollStatus.CALCULATED,
            PayrollStatus.APPROVED,
          ].includes(existing.status);
        const auditLog = await this.logPayrollAudit(
          manager,
          userId,
          run,
          isRecalculation ? 'RECALCULATE_PAYROLL' : 'CALCULATE_PAYROLL',
          existing
            ? {
                ...runChanges.oldValues,
                ...payrollItemChanges.oldValues,
              }
            : null,
          {
            description: isRecalculation
              ? 'Monthly payroll recalculated.'
              : 'Monthly payroll calculated.',
            ...runChanges.newValues,
            ...payrollItemChanges.newValues,
          },
          actor,
        );

        return {
          runId: run.id,
          auditLogId: auditLog.id,
        };
      },
    );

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
    actor?: AuditActorContext,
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

        if (run.status !== PayrollStatus.APPROVED) {
          throw new ConflictException(
            `Only approved payroll can be posted. Current status: ${run.status}`,
          );
        }

        const items = await manager.find(PayrollItem, {
          where: { payroll_run_id: run.id },
          order: { id: 'ASC' },
        });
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
          const nonAdvanceDeductionCents = totalDeductionCents - recoveryCents;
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
            .where(
              'allocation.employee_salary_advance_id IN (:...advanceIds)',
              {
                advanceIds,
              },
            )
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
            recoveryCents > amountToCents(advance.monthly_recovery_amount, true)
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

        const journalEntry = await this.accountingService.postJournalEntry(
          {
            narration: `Payroll for ${run.payroll_month}/${run.payroll_year}`,
            posting_date: new Date(),
            source_type: JournalSourceType.PAYROLL,
            source_id: run.id,
            financial_year_id: run.financial_year_id,
            created_by_id: userId,
            idempotency_key: `payroll-run:${run.id}:post`,
            lines,
          },
          manager,
        );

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

        const statusChanges = this.diffPayrollAuditSnapshots(
          oldSnapshot,
          this.createPayrollAuditSnapshot(run),
        );
        const auditLog = await this.logPayrollAudit(
          manager,
          userId,
          run,
          'POST_PAYROLL',
          statusChanges.oldValues,
          {
            description: 'Payroll posted.',
            ...statusChanges.newValues,
          },
          actor,
        );

        return {
          runId: run.id,
          auditLogId: auditLog.id,
          payrollMonth: run.payroll_month,
          payrollYear: run.payroll_year,
        };
      },
    );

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

  async reversePayroll(
    id: string,
    reason: string,
    userId: string,
    actor?: AuditActorContext,
  ): Promise<PayrollRunResponse> {
    const trimmedReason = reason?.trim();
    if (!trimmedReason) {
      throw new BadRequestException('Payroll reversal reason is required');
    }

    const reversalResult = await this.runPayrollTransaction(
      userId,
      'reversal',
      id,
      async (manager) => {
        const run = await manager.findOne(PayrollRun, {
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!run) {
          throw new NotFoundException('Payroll run not found');
        }
        if (
          run.status === PayrollStatus.REVERSED ||
          run.reversal_journal_entry_id
        ) {
          throw new ConflictException('Payroll run is already reversed');
        }
        if (
          ![
            PayrollStatus.POSTED,
            PayrollStatus.PARTIALLY_PAID,
            PayrollStatus.PAID,
          ].includes(run.status)
        ) {
          throw new ConflictException(
            `Only posted or paid payroll can be reversed. Current status: ${run.status}`,
          );
        }
        const originalJournalId = run.journal_entry_id;
        if (!originalJournalId) {
          throw new ConflictException(
            'Payroll run has no original posting journal to reverse',
          );
        }

        const items = await manager.find(PayrollItem, {
          where: { payroll_run_id: run.id },
          order: { id: 'ASC' },
        });
        run.items = items;
        const allocations = await manager.find(
          EmployeeSalaryAdvanceRecoveryAllocation,
          { where: { payroll_run_id: run.id } },
        );
        if (
          items.some(
            (item) => amountToCents(item.advance_recovery, true) > 0n,
          ) ||
          allocations.some(
            (allocation) => amountToCents(allocation.amount, true) > 0n,
          )
        ) {
          throw new ConflictException(
            'Payroll reversal is blocked because salary advance recovery has no approved reversal rule',
          );
        }

        const payments =
          items.length > 0
            ? await manager.find(SalaryPayment, {
                where: { payroll_item_id: In(items.map((item) => item.id)) },
                order: { id: 'ASC' },
                lock: { mode: 'pessimistic_write' },
              })
            : [];
        if (
          run.status === PayrollStatus.POSTED &&
          (payments.length > 0 ||
            items.some(
              (item) => item.payment_status === SalaryPaymentStatus.PAID,
            ))
        ) {
          throw new ConflictException(
            'Posted payroll with salary payment history cannot be reversed as unpaid',
          );
        }
        if (
          run.status !== PayrollStatus.POSTED &&
          payments.length === 0
        ) {
          throw new ConflictException(
            'Paid payroll status has no salary payment records to verify',
          );
        }

        if (payments.length > 0) {
          const paymentJournalIds = payments.map(
            (payment) => payment.journal_entry_id,
          );
          if (paymentJournalIds.some((journalId) => !journalId)) {
            throw new ConflictException(
              'A salary payment is missing its accounting journal',
            );
          }
          const paymentJournals = await manager.find(JournalEntry, {
            where: { id: In(paymentJournalIds as string[]) },
            lock: { mode: 'pessimistic_write' },
          });
          const paymentJournalsById = new Map(
            paymentJournals.map((journal) => [journal.id, journal]),
          );
          for (const payment of payments) {
            const journal = paymentJournalsById.get(
              payment.journal_entry_id!,
            );
            if (
              !journal ||
              journal.status !== JournalStatus.POSTED ||
              journal.reversed_by_id ||
              journal.source_type !== JournalSourceType.PAYROLL ||
              journal.source_id !== payment.id
            ) {
              throw new ConflictException(
                'A salary payment journal is not in a refundable posted state',
              );
            }
          }

          const paymentIds = payments.map((payment) => payment.id);
          const refunds = await manager.find(AccountTransaction, {
            where: {
              salary_payment_id: In(paymentIds),
              transaction_type: AccountTransactionType.RECEIPT,
            },
            order: { id: 'ASC' },
          });
          if (
            refunds.some(
              (refund) =>
                refund.reference_type !== 'JOURNAL' || !refund.reference_id,
            )
          ) {
            throw new ConflictException(
              'A salary refund receipt is missing its posted journal reference',
            );
          }

          const refundJournalIds = [
            ...new Set(
              refunds
                .map((refund) => refund.reference_id)
                .filter((journalId): journalId is string => Boolean(journalId)),
            ),
          ];
          const refundJournals =
            refundJournalIds.length > 0
              ? await manager.find(JournalEntry, {
                  where: { id: In(refundJournalIds) },
                  lock: { mode: 'pessimistic_write' },
                })
              : [];
          const refundJournalsById = new Map(
            refundJournals.map((journal) => [journal.id, journal]),
          );
          const liveRefunds = refunds.filter((refund) => {
            const journal = refundJournalsById.get(refund.reference_id!);
            return journal?.status === JournalStatus.POSTED;
          });
          const liveJournalIds = [
            ...new Set(
              liveRefunds
                .map((refund) => refund.reference_id)
                .filter((journalId): journalId is string => Boolean(journalId)),
            ),
          ];
          const refundLines =
            liveJournalIds.length > 0
              ? await manager.find(JournalEntryLine, {
                  where: { journal_entry_id: In(liveJournalIds) },
                })
              : [];
          const refundLinesByJournal = new Map<string, JournalEntryLine[]>();
          for (const line of refundLines) {
            const lines =
              refundLinesByJournal.get(line.journal_entry_id) ?? [];
            lines.push(line);
            refundLinesByJournal.set(line.journal_entry_id, lines);
          }
          const cashBankAccountIds = [
            ...new Set(liveRefunds.map((refund) => refund.account_id)),
          ];
          const cashBankAccounts =
            cashBankAccountIds.length > 0
              ? await manager.find(CashBankAccount, {
                  where: { id: In(cashBankAccountIds) },
                })
              : [];
          const cashBankAccountsById = new Map(
            cashBankAccounts.map((account) => [account.id, account]),
          );
          const salaryPayableAccount =
            await this.accountingService.getAccountByCode('2200');
          if (!salaryPayableAccount) {
            throw new BadRequestException(
              'Net Salary Payable (2200) not found',
            );
          }

          const refundedByPayment = new Map<string, bigint>();
          for (const refund of liveRefunds) {
            const journal = refundJournalsById.get(refund.reference_id!);
            if (
              !journal ||
              journal.source_type !== JournalSourceType.MANUAL ||
              journal.reversed_by_id
            ) {
              continue;
            }
            const account = cashBankAccountsById.get(refund.account_id);
            const lines = refundLinesByJournal.get(journal.id) ?? [];
            const amountCents = amountToCents(refund.amount, true);
            const isExactReceipt =
              account?.ledger_account_id &&
              lines.length === 2 &&
              lines.some(
                (line) =>
                  line.account_id === account.ledger_account_id &&
                  amountToCents(line.debit, true) === amountCents &&
                  amountToCents(line.credit, true) === 0n,
              ) &&
              lines.some(
                (line) =>
                  line.account_id === salaryPayableAccount.id &&
                  amountToCents(line.credit, true) === amountCents &&
                  amountToCents(line.debit, true) === 0n,
              );
            if (!isExactReceipt) {
              throw new ConflictException(
                'A linked salary refund does not match its Cash/Bank receipt journal',
              );
            }

            const paymentId = refund.salary_payment_id!;
            refundedByPayment.set(
              paymentId,
              (refundedByPayment.get(paymentId) ?? 0n) + amountCents,
            );
          }

          for (const payment of payments) {
            const paymentCents = amountToCents(payment.amount, true);
            const refundedCents = refundedByPayment.get(payment.id) ?? 0n;
            if (refundedCents !== paymentCents) {
              throw new ConflictException(
                `Salary payment ${payment.id} must be fully refunded before payroll reversal`,
              );
            }
          }
        }

        const oldSnapshot = this.createPayrollAuditSnapshot(run);
        const reversal = await this.accountingService.reverseJournalEntry(
          originalJournalId,
          userId,
          trimmedReason,
          undefined,
          manager,
          undefined,
          true,
        );
        run.status = PayrollStatus.REVERSED;
        run.reversal_journal_entry_id = reversal.id;
        await manager.save(run);

        const statusChanges = this.diffPayrollAuditSnapshots(
          oldSnapshot,
          this.createPayrollAuditSnapshot(run),
        );
        const auditLog = await this.logPayrollAudit(
          manager,
          userId,
          run,
          'REVERSE_EMPLOYEE_PAYROLL',
          statusChanges.oldValues,
          {
            description: 'Payroll posting journal reversed.',
            ...statusChanges.newValues,
            reversal_reason: trimmedReason,
            reversed_at: new Date().toISOString(),
            salary_payment_count: payments.length,
          },
          actor,
        );

        return {
          runId: run.id,
          auditLogId: auditLog.id,
          payrollMonth: run.payroll_month,
          payrollYear: run.payroll_year,
        };
      },
    );

    const result = await this.findByIdEntity(reversalResult.runId);
    await this.notificationsService.notifyOtherRoleSafely(userId, {
      title: 'Payroll reversed',
      message: `Payroll for ${reversalResult.payrollMonth}/${reversalResult.payrollYear} was reversed successfully.`,
      type: 'PAYROLL_REVERSED',
      module: 'payroll',
      related_record_id: result.id,
      event_key: `audit:${reversalResult.auditLogId}:notification`,
    });
    return toPayrollRunResponse(result);
  }

  // ============================================
  // RECORD SALARY PAYMENT TO AN EMPLOYEE
  // ============================================

  async recordSalaryPayment(
    payrollRunId: string,
    itemId: string,
    bankAccountId: string,
    paymentMode: PaymentMode,
    userId: string,
    requestedAmount?: number | string,
    idempotencyKey?: string,
    actor?: AuditActorContext,
  ): Promise<SalaryPayment> {
    if (!idempotencyKey) {
      throw new BadRequestException(
        'Salary payment idempotency key is required',
      );
    }

    const result = await this.runPayrollTransaction(
      userId,
      'salary payment',
      payrollRunId,
      async (manager) => {
        const lockedRun = await manager.findOne(PayrollRun, {
          where: { id: payrollRunId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!lockedRun) {
          throw new NotFoundException('Payroll run not found');
        }
        const oldRunStatus = lockedRun.status;

        const lockedItem = await manager.findOne(PayrollItem, {
          where: { id: itemId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!lockedItem || lockedItem.payroll_run_id !== lockedRun.id) {
          throw new NotFoundException(
            'Payroll item not found in this payroll run',
          );
        }

        const existingPayment = await manager.findOne(SalaryPayment, {
          where: { idempotency_key: idempotencyKey },
        });
        if (existingPayment) {
          if (
            existingPayment.payroll_item_id !== lockedItem.id ||
            existingPayment.account_id !== bankAccountId ||
            existingPayment.payment_mode !== paymentMode ||
            (requestedAmount !== undefined &&
              amountToCents(existingPayment.amount, true) !==
                amountToCents(requestedAmount, true))
          ) {
            throw new ConflictException(
              'Idempotency key was already used for a different salary payment',
            );
          }

          const payments = await manager.find(SalaryPayment, {
            where: { payroll_item_id: lockedItem.id },
          });
          const paidCents = payments.reduce(
            (total, payment) => total + amountToCents(payment.amount, true),
            0n,
          );
          const netCents = amountToCents(lockedItem.net_pay, true);
          const paidInFull = paidCents >= netCents;
          return {
            payment: existingPayment,
            created: false,
            auditLogId: null,
            paymentStatus: paidInFull
              ? SalaryPaymentStatus.PAID
              : SalaryPaymentStatus.PENDING,
            alreadyPaidAmount: centsToNumber(paidCents),
            remainingAmount: centsToNumber(
              paidInFull ? 0n : netCents - paidCents,
            ),
            payrollMonth: lockedRun.payroll_month,
            payrollYear: lockedRun.payroll_year,
          };
        }

        if (
          lockedRun.status !== PayrollStatus.POSTED &&
          lockedRun.status !== PayrollStatus.PARTIALLY_PAID
        ) {
          throw new BadRequestException(
            'Salary payments can only be recorded for posted payroll',
          );
        }
        if (lockedItem.payment_status === SalaryPaymentStatus.PAID) {
          throw new BadRequestException(
            'Salary is already paid for this employee',
          );
        }

        const employee = await manager.findOne(Employee, {
          where: { id: lockedItem.employee_id },
        });
        if (!employee) {
          throw new NotFoundException('Employee not found');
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

        const netSalaryPayableAcc =
          await this.accountingService.getAccountByCode('2200');
        if (!netSalaryPayableAcc) {
          throw new BadRequestException('Net Salary Payable (2200) not found');
        }

        const netCents = amountToCents(lockedItem.net_pay, true);
        const existingPayments = await manager.find(SalaryPayment, {
          where: { payroll_item_id: lockedItem.id },
        });
        const alreadyPaidCents = existingPayments.reduce(
          (total, payment) => total + amountToCents(payment.amount, true),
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
        const payment = manager.create(SalaryPayment, {
          payroll_item_id: lockedItem.id,
          amount: netAmount,
          payment_date: new Date(),
          payment_mode: paymentMode,
          account_id: lockedBankAccount.id,
          idempotency_key: idempotencyKey,
        });
        const saved = await manager.save(payment);

        const journalEntry = await this.accountingService.postJournalEntry(
          {
            narration: `Salary payment to ${employee.name} for ${lockedRun.payroll_month}/${lockedRun.payroll_year}`,
            posting_date: new Date(),
            source_type: JournalSourceType.PAYROLL,
            source_id: saved.id,
            idempotency_key: `payroll-payment:${idempotencyKey}`,
            financial_year_id: lockedRun.financial_year_id,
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
          },
          manager,
        );
        saved.journal_entry_id = journalEntry.id;
        await manager.save(saved);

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
          where: { payroll_run_id: lockedRun.id },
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
        } else if (anyPaid || paidCents > 0n) {
          lockedRun.status = PayrollStatus.PARTIALLY_PAID;
        }
        await manager.save(lockedRun);

        lockedBankAccount.current_balance = Number(
          (Number(lockedBankAccount.current_balance) - netAmount).toFixed(2),
        );
        await manager.save(lockedBankAccount);

        const oldValues: Record<string, unknown> = {};
        const newValues: Record<string, unknown> = {
          description: 'Salary payment recorded.',
          payment_id: saved.id,
          payroll_item_id: lockedItem.id,
          payment_amount: netAmount,
          payment_date: saved.payment_date,
          payment_mode: saved.payment_mode,
          journal_entry_id: saved.journal_entry_id,
        };
        if (oldPaymentStatus !== lockedItem.payment_status) {
          oldValues.payment_status = oldPaymentStatus;
          newValues.payment_status = lockedItem.payment_status;
        }
        if (oldRunStatus !== lockedRun.status) {
          oldValues.status = oldRunStatus;
          newValues.status = lockedRun.status;
        }
        const auditLog = await this.logPayrollAudit(
          manager,
          userId,
          lockedRun,
          lockedRun.status === PayrollStatus.PAID
            ? 'MARK_PAYROLL_AS_PAID'
            : paymentCents < remainingCents
              ? 'RECORD_PARTIAL_PAYROLL_PAYMENT'
              : 'RECORD_PAYROLL_PAYMENT',
          Object.keys(oldValues).length > 0 ? oldValues : null,
          newValues,
          actor,
        );

        return {
          payment: saved,
          created: true,
          auditLogId: auditLog.id,
          paymentStatus: lockedItem.payment_status,
          alreadyPaidAmount: centsToNumber(paidCents),
          remainingAmount: centsToNumber(netCents - paidCents),
          payrollMonth: lockedRun.payroll_month,
          payrollYear: lockedRun.payroll_year,
        };
      },
    ).catch((error: unknown) => {
      if (
        error instanceof QueryFailedError &&
        'code' in error.driverError &&
        error.driverError.code === '23505'
      ) {
        throw new ConflictException(
          'Salary payment idempotency key has already been used',
        );
      }
      throw error;
    });

    if (result.created) {
      await this.notificationsService.notifyOtherRoleSafely(userId, {
        title: 'Salary payment recorded',
        message: `A salary payment was recorded for payroll ${result.payrollMonth}/${result.payrollYear}.`,
        type: 'SALARY_PAYMENT_COMPLETED',
        module: 'payroll',
        related_record_id: result.payment.id,
        event_key: `audit:${result.auditLogId}:notification`,
      });
    }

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
        toPayrollPayslipItemResponse(item, run.payroll_month, run.payroll_year),
      ),
    };
  }
}
