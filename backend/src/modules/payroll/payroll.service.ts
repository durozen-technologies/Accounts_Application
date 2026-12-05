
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

  async findAll(): Promise<PayrollRunResponse[]> {
    const runs = await this.runRepository.find({
      relations: ['items', 'items.employee'],
      order: {
        payroll_year: 'DESC',
        payroll_month: 'DESC',
      },
    });
    return runs.map(toPayrollRunResponse);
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
    return toPayrollRunResponse(await this.findByIdEntity(id));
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
    const activeFy = await this.companyService.getActiveFinancialYear();
    if (!activeFy) throw new BadRequestException('No active financial year found');

    const existing = await this.runRepository.findOne({
      where: {
        payroll_month: month,
        payroll_year: year,
      },
    });
    if (
      existing &&
      existing.status !== PayrollStatus.DRAFT &&
      existing.status !== PayrollStatus.CALCULATED
    ) {
      throw new ConflictException(`Payroll for ${month}/${year} is already ${existing.status}`);
    }

    const employees = await this.employeeRepository.find({
      where: {
        status: EmployeeStatus.ACTIVE,
      },
    });

    if (employees.length === 0) {
      throw new BadRequestException(
        'No active employees found to process payroll',
      );
    }

    const employeeIds = new Set(employees.map((employee) => employee.id));
    const payrollMonth = `${year}-${String(month).padStart(2, '0')}`;
    const calculationResult = await this.runPayrollTransaction(
      userId,
      'calculation',
      existing?.id ?? null,
      async (manager) => {
      let run: PayrollRun;
      if (existing) {
        const lockedRun = await manager
          .createQueryBuilder(PayrollRun, 'run')
          .where('run.id = :id', { id: existing.id })
          .setLock('pessimistic_write', undefined, ['run'])
          .getOne();
        if (!lockedRun) throw new NotFoundException('Payroll run not found');
        if (
          lockedRun.status !== PayrollStatus.DRAFT &&
          lockedRun.status !== PayrollStatus.CALCULATED
        ) {
          throw new ConflictException(
            `Payroll for ${month}/${year} is already ${lockedRun.status}`,
          );
        }
        run = lockedRun;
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
        const basicCents = amountToCents(emp.basic_salary ?? 0, true);
        const hraCents = amountToCents(emp.hra ?? 0, true);
        const allowancesCents = amountToCents(emp.allowances ?? 0, true);
        const incentivesCents = 0n;
        const grossCents =
          basicCents + hraCents + allowancesCents + incentivesCents;

        const pfCents = (basicCents * 12n + 50n) / 100n;
        const tdsCents = 0n;
        const esiCents = 0n;
        const employeeDeductionsCents = 0n;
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

      if (run.status === PayrollStatus.POSTED) {
        throw new BadRequestException('Payroll is already posted');
      }

      if (
        run.status !== PayrollStatus.APPROVED &&
        run.status !== PayrollStatus.CALCULATED
      ) {
        throw new ConflictException(
          `Only calculated or approved payroll can be posted. Current status: ${run.status}`,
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
        const netAmount = Number(item.net_pay);
        const oldPaymentStatus = item.payment_status;

        // Create salary payment record

        const payment = manager.create(SalaryPayment, {
          payroll_item_id: item.id,
          amount: netAmount,
          payment_date: new Date(),
          payment_mode: paymentMode,
          account_id: bankAccount.id,
        });

        const saved = await manager.save(payment);

        // Post Double Entry:
        // Debit: Net Salary Payable (2200)
        // Credit: Bank Account

        const journalEntry =
          await this.accountingService.postJournalEntry({
            narration: `Salary payment to ${item.employee.name} for ${item.payroll_run.payroll_month}/${item.payroll_run.payroll_year}`,
            posting_date: new Date(),
            source_type: JournalSourceType.PAYROLL,
            source_id: saved.id,
            financial_year_id:
              item.payroll_run.financial_year_id,
            created_by_id: userId,
            lines: [
              {
                account_id: netSalaryPayableAcc.id,
                debit: netAmount,
                credit: 0,
              },
              {
                account_id: bankAccount.ledger_account_id,
                debit: 0,
                credit: netAmount,
              },
            ],
          });

        saved.journal_entry_id = journalEntry.id;

        await manager.save(saved);

        // Mark item as PAID

        item.payment_status = SalaryPaymentStatus.PAID;
        item.payment_date = new Date();

        await manager.save(item);

        // Update bank account balance

        bankAccount.current_balance = Number(
          (
            Number(bankAccount.current_balance) -
            netAmount
          ).toFixed(2),
        );

        await manager.save(bankAccount);

        const auditLog = await this.auditService.log(
          {
            user_id: userId,
            action: 'RECORD_SALARY_PAYMENT',
            entity_type: 'SALARY_PAYMENT',
            entity_id: saved.id,
            old_values: {
              payroll_item_id: item.id,
              employee_id: item.employee_id,
              payroll_run_id: item.payroll_run_id,
              payment_status: oldPaymentStatus,
            },
            new_values: {
              description: 'Salary payment recorded.',
              ...this.createSalaryPaymentAuditSnapshot(saved, item),
              payment_status: item.payment_status,
            },
          },
          manager,
        );

        return {
          payment: saved,
          auditLogId: auditLog.id,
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

    return result.payment;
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
