import {
  BadRequestException,
  ConflictException,
  RequestMethod,
} from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';
import { Employee } from '../employees/entities/employee.entity';
import { EmployeeInactivePeriod } from '../employees/entities/employee-inactive-period.entity';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { EmployeeStatus } from '../../shared/enums/employee-status.enum';
import { InactivePeriodType } from '../employees/inactive-period-type.enum';
import { PayrollStatus } from '../../shared/enums/payroll-status.enum';
import { Role } from '../../shared/enums/role.enum';
import { SalaryAdvanceStatus } from './salary-advance-status.enum';
import { EmployeeSalaryAdvance } from './entities/employee-salary-advance.entity';
import { EmployeeSalaryAdvanceRecoveryAllocation } from './entities/employee-salary-advance-recovery-allocation.entity';
import { PayrollItem } from './entities/payroll-item.entity';
import { PayrollRun } from './entities/payroll-run.entity';
import { SalaryPayment } from './entities/salary-payment.entity';
import { CashBankAccount } from '../cash-bank/entities/cash-bank-account.entity';
import { AccountTransaction } from '../cash-bank/entities/account-transaction.entity';
import { JournalEntry } from '../accounting/entities/journal-entry.entity';
import { JournalEntryLine } from '../accounting/entities/journal-entry-line.entity';
import { AccountTransactionType } from '../../shared/enums/account-transaction-type.enum';
import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';
import { JournalStatus } from '../../shared/enums/journal-status.enum';
import { SalaryPaymentStatus } from '../../shared/enums/salary-payment-status.enum';
import { PaymentMode } from '../../shared/enums/payment-mode.enum';
import { PayrollService } from './payroll.service';
import { PayrollController } from './payroll.controller';
import { ReversalPermissionGuard } from '../auth/guards/reversal-permission.guard';
import { REVERSAL_PAGE_KEY } from '../auth/decorators/reversal-page.decorator';
import { ReversalPage } from '../../shared/enums/reversal-page.enum';
import { amountToCents } from './dto/salary-advance-response.dto';

function createAdvance(
  overrides: Partial<EmployeeSalaryAdvance> = {},
): EmployeeSalaryAdvance {
  return Object.assign(new EmployeeSalaryAdvance(), {
    id: 'advance-id',
    employee_id: 'employee-id',
    advance_amount: 1000,
    reason: 'Emergency',
    request_date: new Date('2026-10-01T00:00:00.000Z'),
    recovery_start_month: '2026-11',
    monthly_recovery_amount: 100,
    number_of_instalments: 10,
    expected_final_recovery_month: '2027-08',
    recovered_amount: 0,
    outstanding_balance: 1000,
    status: SalaryAdvanceStatus.ACTIVE,
    created_at: new Date('2026-10-01T00:00:00.000Z'),
    updated_at: new Date('2026-10-01T00:00:00.000Z'),
    ...overrides,
  });
}

function createAllocation(
  overrides: Partial<EmployeeSalaryAdvanceRecoveryAllocation> = {},
): EmployeeSalaryAdvanceRecoveryAllocation {
  return Object.assign(new EmployeeSalaryAdvanceRecoveryAllocation(), {
    id: 'allocation-id',
    payroll_item_id: 'old-item',
    payroll_run_id: 'run-id',
    employee_salary_advance_id: 'old-advance',
    amount: 100,
    ...overrides,
  });
}

function createEmployee(overrides: Partial<Employee> = {}): Employee {
  return Object.assign(new Employee(), {
    id: 'employee-id',
    employee_code: 'EMP-0001',
    name: 'Test Employee',
    department: 'Engineering',
    designation: 'Developer',
    status: EmployeeStatus.ACTIVE,
    employment_history_complete: true,
    joining_date: new Date('2026-01-01T00:00:00.000Z'),
    basic_salary: 1000,
    hra: 200,
    allowances: 100,
    incentives: 50,
    deductions: 40,
    ...overrides,
  });
}

function createHarness(
  existingRun?: Partial<PayrollRun>,
  advances: EmployeeSalaryAdvance[] = [],
  options: {
    existingAllocations?: EmployeeSalaryAdvanceRecoveryAllocation[];
    salaryPayments?: SalaryPayment[];
    employees?: Employee[];
    inactivePeriods?: EmployeeInactivePeriod[];
    failAfterAllocationSave?: boolean;
    failPayrollRunSave?: boolean;
    otherRunStatuses?: Record<string, PayrollStatus>;
  } = {},
) {
  const employee = createEmployee();

  let savedRun: PayrollRun | null = existingRun
    ? Object.assign(new PayrollRun(), existingRun)
    : null;

  const savedItems: PayrollItem[] = existingRun?.items
    ? [...existingRun.items]
    : [];

  const savedAllocations = [...(options.existingAllocations ?? [])];
  const salaryPayments = options.salaryPayments ?? [];
  let itemSequence = 0;
  let allocationSequence = 0;
  let allocationsSaved = false;

  let payrollRunSaveFailuresRemaining = options.failPayrollRunSave ? 1 : 0;

  const journalEntriesByKey = new Map<string, { id: string }>();

  const runRepository = {
    findOne: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
      if (where.id) return savedRun;
      return existingRun ? savedRun : null;
    }),
  };

  const employeeRepository = {
    find: vi.fn(async (query?: { where?: { status?: EmployeeStatus } }) => {
      const employees = options.employees ?? [employee];
      const status = query?.where?.status;
      return status
        ? employees.filter((candidate) => candidate.status === status)
        : employees;
    }),
  };
  const inactivePeriodRepository = {
    find: vi.fn(async () => options.inactivePeriods ?? []),
  };

  const advanceRepository = {
    find: vi.fn(async () => advances),
  };

  const manager = {
    createQueryBuilder: vi.fn((_entity: unknown, _alias: string) => {
      const state: {
        parameters: Record<string, unknown>;
      } = { parameters: {} };

      const queryBuilder = {
        where: vi.fn(
          (_condition: string, parameters?: Record<string, unknown>) => {
            Object.assign(state.parameters, parameters);
            return queryBuilder;
          },
        ),

        andWhere: vi.fn(
          (_condition: string, parameters?: Record<string, unknown>) => {
            Object.assign(state.parameters, parameters);
            return queryBuilder;
          },
        ),

        select: vi.fn(() => queryBuilder),
        addSelect: vi.fn(() => queryBuilder),
        innerJoin: vi.fn(() => queryBuilder),
        groupBy: vi.fn(() => queryBuilder),
        orderBy: vi.fn(() => queryBuilder),
        setLock: vi.fn(() => queryBuilder),
        getOne: vi.fn(async () => savedRun),

        getRawMany: vi.fn(async () => {
          const currentRunId = state.parameters.runId;
          const requestedAdvanceIds = state.parameters.advanceIds as string[];

          const statuses = state.parameters.statuses as PayrollStatus[];
          const totals = new Map<string, number>();

          for (const allocation of savedAllocations) {
            if (allocation.payroll_run_id === currentRunId) continue;

            if (
              !requestedAdvanceIds.includes(
                allocation.employee_salary_advance_id,
              )
            ) {
              continue;
            }

            const runStatus =
              allocation.payroll_run_id === savedRun?.id
                ? savedRun.status
                : options.otherRunStatuses?.[allocation.payroll_run_id];

            if (!runStatus || !statuses.includes(runStatus)) continue;

            totals.set(
              allocation.employee_salary_advance_id,
              (totals.get(allocation.employee_salary_advance_id) ?? 0) +
                Number(allocation.amount),
            );
          }

          return [...totals].map(([advance_id, reserved_amount]) => ({
            advance_id,
            reserved_amount: reserved_amount.toFixed(2),
          }));
        }),
      };

      return queryBuilder;
    }),

    create: vi.fn((entity: unknown, values: Record<string, unknown>) => {
      if (entity === PayrollRun) {
        return Object.assign(new PayrollRun(), { id: 'run-id' }, values);
      }

      if (entity === PayrollItem) {
        itemSequence += 1;

        return Object.assign(
          new PayrollItem(),
          { id: `item-${itemSequence}` },
          values,
        );
      }

      allocationSequence += 1;

      return Object.assign(
        new EmployeeSalaryAdvanceRecoveryAllocation(),
        { id: `allocation-${allocationSequence}` },
        values,
      );
    }),

    find: vi.fn(
      async (
        entity: unknown,
        findOptions?: { where?: Record<string, unknown> },
      ) => {
        if (entity === Employee) return options.employees ?? [employee];
        if (entity === EmployeeInactivePeriod)
          return options.inactivePeriods ?? [];
        if (entity === PayrollItem) return savedItems;
        if (entity === SalaryPayment) return salaryPayments;
        if (entity === EmployeeSalaryAdvance) return advances;

        if (entity === EmployeeSalaryAdvanceRecoveryAllocation) {
          const payrollRunId = findOptions?.where?.payroll_run_id;

          return savedAllocations.filter(
            (allocation) =>
              payrollRunId === undefined ||
              allocation.payroll_run_id === payrollRunId,
          );
        }

        return [];
      },
    ),

    // FIX 1: Use any so TypeScript accepts all entity and entity-array saves.
    save: vi.fn(async (value: any) => {
      if (Array.isArray(value)) {
        if (value[0] instanceof PayrollItem) {
          savedItems.splice(0, savedItems.length, ...value);

          if (savedRun) savedRun.items = value;
        } else if (
          value[0] instanceof EmployeeSalaryAdvanceRecoveryAllocation
        ) {
          savedAllocations.push(
            ...(value as EmployeeSalaryAdvanceRecoveryAllocation[]),
          );

          allocationsSaved = true;
        }
      } else {
        if (options.failAfterAllocationSave && allocationsSaved) {
          throw new Error('simulated payroll run save failure');
        }

        if (
          payrollRunSaveFailuresRemaining > 0 &&
          value instanceof PayrollRun &&
          value.status === PayrollStatus.POSTED
        ) {
          payrollRunSaveFailuresRemaining -= 1;

          throw new Error('simulated payroll persistence failure');
        }

        savedRun = value;
      }

      return value;
    }),

    delete: vi.fn(
      async (entity: unknown, criteria?: { payroll_run_id?: string }) => {
        if (entity === EmployeeSalaryAdvanceRecoveryAllocation) {
          const remaining = savedAllocations.filter(
            (allocation) =>
              allocation.payroll_run_id !== criteria?.payroll_run_id,
          );

          savedAllocations.splice(0, savedAllocations.length, ...remaining);
        } else if (entity === PayrollItem) {
          savedItems.splice(0, savedItems.length);
        }
      },
    ),
  };

  let transactionTail: Promise<void> = Promise.resolve();

  const dataSource = {
    transaction: vi.fn(
      <T>(callback: (transactionManager: typeof manager) => Promise<T>) => {
        const result = transactionTail.then(async () => {
          const previousRun = savedRun;

          const previousRunState = savedRun
            ? {
                status: savedRun.status,
                journal_entry_id: savedRun.journal_entry_id,
                total_gross: savedRun.total_gross,
                total_deductions: savedRun.total_deductions,
                total_net_pay: savedRun.total_net_pay,
                items: savedRun.items,
              }
            : null;

          const previousItems = [...savedItems];
          const previousAllocations = [...savedAllocations];
          const previousAllocationsSaved = allocationsSaved;

          const previousAdvanceBalances = advances.map((advance) => ({
            advance,
            recovered_amount: advance.recovered_amount,
            outstanding_balance: advance.outstanding_balance,
            status: advance.status,
          }));

          try {
            return await callback(manager);
          } catch (error) {
            savedRun = previousRun;

            if (savedRun && previousRunState) {
              savedRun.status = previousRunState.status;
              savedRun.journal_entry_id = previousRunState.journal_entry_id;
              savedRun.total_gross = previousRunState.total_gross;
              savedRun.total_deductions = previousRunState.total_deductions;
              savedRun.total_net_pay = previousRunState.total_net_pay;
              savedRun.items = previousRunState.items;
            }

            savedItems.splice(0, savedItems.length, ...previousItems);

            savedAllocations.splice(
              0,
              savedAllocations.length,
              ...previousAllocations,
            );

            allocationsSaved = previousAllocationsSaved;

            for (const snapshot of previousAdvanceBalances) {
              snapshot.advance.recovered_amount = snapshot.recovered_amount;
              snapshot.advance.outstanding_balance =
                snapshot.outstanding_balance;
              snapshot.advance.status = snapshot.status;
            }

            throw error;
          }
        });

        transactionTail = result.then(
          () => undefined,
          () => undefined,
        );

        return result;
      },
    ),
  };

  const companyService = {
    getActiveFinancialYear: vi.fn(async () => ({ id: 'financial-year-id' })),
    getSettings: vi.fn(async () => ({})),
  };

  const accountingService = {
    getAccountByCode: vi.fn(async (code: string) => ({
      id: `account-${code}`,
    })),

    postJournalEntry: vi.fn(async (dto: { idempotency_key: string }) => {
      const existing = journalEntriesByKey.get(dto.idempotency_key);

      if (existing) return existing;

      const entry = { id: `journal-${journalEntriesByKey.size + 1}` };

      journalEntriesByKey.set(dto.idempotency_key, entry);

      return entry;
    }),
  };

  // FIX 2: Mock AuditService used by PayrollService.
  const auditService = {
    log: vi.fn(async () => ({ id: 'audit-log-id' })),
  };
  const notificationsService = {
    notifyOtherRoleSafely: vi.fn(async () => undefined),
  };
  const paymentRepository = {
    find: vi.fn(async () => []),
  };

  // FIX 3: Pass AuditService as the 10th constructor argument.
  const service = new PayrollService(
    runRepository as never,
    paymentRepository as never,
    employeeRepository as never,
    inactivePeriodRepository as never,
    advanceRepository as never,
    accountingService as never,
    companyService as never,
    dataSource as never,
    auditService as never,
    notificationsService as never,
  );

  return {
    service,
    employee,
    runRepository,
    employeeRepository,
    inactivePeriodRepository,
    advanceRepository,
    dataSource,
    savedItems,
    savedAllocations,
    getSavedRun: () => savedRun,
    manager,
    accountingService,
    auditService,
    notificationsService,
    paymentRepository,
    journalEntriesByKey,
  };
}

function createSalaryPaymentHarness() {
  const run = Object.assign(new PayrollRun(), {
    id: 'run-id',
    payroll_month: 12,
    payroll_year: 2026,
    status: PayrollStatus.POSTED,
    financial_year_id: 'financial-year-id',
  });
  const item = Object.assign(new PayrollItem(), {
    id: 'item-id',
    payroll_run_id: run.id,
    employee_id: 'employee-id',
    net_pay: 100,
    payment_status: SalaryPaymentStatus.PENDING,
    payment_date: new Date('2026-12-01T00:00:00.000Z'),
  });
  const employee = createEmployee();
  const account = Object.assign(new CashBankAccount(), {
    id: 'bank-account-id',
    ledger_account_id: 'bank-ledger-id',
    current_balance: 1000,
  });
  const payments: SalaryPayment[] = [];
  const journalCalls: { dto: Record<string, unknown>; manager: unknown }[] = [];
  let paymentSequence = 0;

  const manager = {
    findOne: vi.fn(
      async (entity: unknown, options: { where: Record<string, unknown> }) => {
        const where = options.where;
        if (entity === PayrollRun && where.id === run.id) return run;
        if (entity === PayrollItem && where.id === item.id) return item;
        if (entity === Employee && where.id === employee.id) return employee;
        if (entity === CashBankAccount && where.id === account.id)
          return account;
        if (entity === SalaryPayment) {
          return (
            payments.find(
              (payment) => payment.idempotency_key === where.idempotency_key,
            ) ?? null
          );
        }
        return null;
      },
    ),
    find: vi.fn(
      async (
        entity: unknown,
        options?: { where?: Record<string, unknown> },
      ) => {
        if (entity === PayrollItem) return [item];
        if (entity === SalaryPayment) {
          const itemId = options?.where?.payroll_item_id;
          return payments.filter(
            (payment) =>
              itemId === undefined || payment.payroll_item_id === itemId,
          );
        }
        return [];
      },
    ),
    create: vi.fn((entity: unknown, values: Record<string, unknown>) => {
      if (entity === SalaryPayment) {
        return Object.assign(new SalaryPayment(), values);
      }
      return values;
    }),
    save: vi.fn(async (value: object) => {
      if (value instanceof SalaryPayment) {
        if (!value.id) {
          paymentSequence += 1;
          value.id = `payment-${paymentSequence}`;
        }
        if (!payments.includes(value)) payments.push(value);
      }
      return value;
    }),
  };

  let transactionTail: Promise<void> = Promise.resolve();
  const dataSource = {
    transaction: vi.fn(
      <T>(callback: (transactionManager: typeof manager) => Promise<T>) => {
        const result = transactionTail.then(async () => {
          const previousRunStatus = run.status;
          const previousItemStatus = item.payment_status;
          const previousPaymentDate = item.payment_date;
          const previousBalance = account.current_balance;
          const previousPayments = [...payments];
          try {
            return await callback(manager);
          } catch (error) {
            run.status = previousRunStatus;
            item.payment_status = previousItemStatus;
            item.payment_date = previousPaymentDate;
            account.current_balance = previousBalance;
            payments.splice(0, payments.length, ...previousPayments);
            throw error;
          }
        });
        transactionTail = result.then(
          () => undefined,
          () => undefined,
        );
        return result;
      },
    ),
  };
  const accountingService = {
    getAccountByCode: vi.fn(async () => ({ id: 'salary-payable-ledger-id' })),
    postJournalEntry: vi.fn(
      async (dto: Record<string, unknown>, transactionManager: unknown) => {
        journalCalls.push({ dto, manager: transactionManager });
        return { id: `journal-${journalCalls.length}` };
      },
    ),
  };
  const auditService = {
    log: vi.fn(async () => ({ id: 'audit-log-id' })),
  };
  const notificationsService = {
    notifyOtherRoleSafely: vi.fn(async () => undefined),
  };
  const paymentRepository = {
    find: vi.fn(async ({ where }: { where: { payroll_item_id: string } }) =>
      payments.filter(
        (payment) => payment.payroll_item_id === where.payroll_item_id,
      ),
    ),
  };
  const service = new PayrollService(
    { findOne: vi.fn() } as never,
    paymentRepository as never,
    { find: vi.fn() } as never,
    { find: vi.fn() } as never,
    { find: vi.fn() } as never,
    accountingService as never,
    { getSettings: vi.fn() } as never,
    dataSource as never,
    auditService as never,
    notificationsService as never,
  );

  return {
    service,
    run,
    item,
    account,
    payments,
    manager,
    dataSource,
    accountingService,
    journalCalls,
    auditService,
    notificationsService,
  };
}

function createPayrollReversalHarness(options: {
  status?: PayrollStatus;
  advanceRecovery?: number;
  paymentAmounts?: number[];
  refundAmounts?: { paymentIndex: number; amount: number }[];
} = {}) {
  const run = Object.assign(new PayrollRun(), {
    id: 'run-id',
    payroll_month: 12,
    payroll_year: 2026,
    total_gross: 100,
    total_deductions: 0,
    total_net_pay: 100,
    status: options.status ?? PayrollStatus.POSTED,
    journal_entry_id: 'payroll-posting-journal',
    reversal_journal_entry_id: null,
    financial_year_id: 'financial-year-id',
    created_by_id: 'user-id',
  });
  const item = Object.assign(new PayrollItem(), {
    id: 'item-id',
    payroll_run_id: run.id,
    employee_id: 'employee-id',
    net_pay: 100,
    advance_recovery: options.advanceRecovery ?? 0,
    payment_status:
      options.status === PayrollStatus.PAID
        ? SalaryPaymentStatus.PAID
        : SalaryPaymentStatus.PENDING,
  });
  run.items = [item];
  const payments = (options.paymentAmounts ?? []).map((amount, index) =>
    Object.assign(new SalaryPayment(), {
      id: `payment-${index + 1}`,
      payroll_item_id: item.id,
      amount,
      journal_entry_id: `payment-journal-${index + 1}`,
      payment_date: new Date('2026-12-01T00:00:00.000Z'),
    }),
  );
  const refundAmounts = options.refundAmounts ?? [];
  const refunds = refundAmounts.map(({ paymentIndex, amount }, index) =>
    Object.assign(new AccountTransaction(), {
      id: `refund-${index + 1}`,
      account_id: 'cash-account-id',
      transaction_type: AccountTransactionType.RECEIPT,
      amount,
      reference_type: 'JOURNAL',
      reference_id: `refund-journal-${index + 1}`,
      salary_payment_id: payments[paymentIndex]?.id,
    }),
  );
  const journals = [
    ...payments.map((payment, index) =>
      Object.assign(new JournalEntry(), {
        id: payment.journal_entry_id,
        status: JournalStatus.POSTED,
        source_type: JournalSourceType.PAYROLL,
        source_id: payment.id,
        reversed_by_id: null,
      }),
    ),
    ...refunds.map((refund, index) =>
      Object.assign(new JournalEntry(), {
        id: refund.reference_id,
        status: JournalStatus.POSTED,
        source_type: JournalSourceType.MANUAL,
        source_id: null,
        reversed_by_id: null,
      }),
    ),
  ];
  const refundLines = refunds.flatMap((refund) => [
    Object.assign(new JournalEntryLine(), {
      journal_entry_id: refund.reference_id,
      account_id: 'cash-ledger-id',
      debit: refund.amount,
      credit: 0,
    }),
    Object.assign(new JournalEntryLine(), {
      journal_entry_id: refund.reference_id,
      account_id: 'salary-payable-ledger-id',
      debit: 0,
      credit: refund.amount,
    }),
  ]);
  const account = Object.assign(new CashBankAccount(), {
    id: 'cash-account-id',
    ledger_account_id: 'cash-ledger-id',
  });
  const reversalJournal = Object.assign(new JournalEntry(), {
    id: 'payroll-reversal-journal',
  });
  const manager = {
    findOne: vi.fn(async (entity: unknown) =>
      entity === PayrollRun ? run : null,
    ),
    find: vi.fn(async (entity: unknown) => {
      if (entity === PayrollItem) return [item];
      if (entity === EmployeeSalaryAdvanceRecoveryAllocation) return [];
      if (entity === SalaryPayment) return payments;
      if (entity === JournalEntry) return journals;
      if (entity === AccountTransaction) return refunds;
      if (entity === JournalEntryLine) return refundLines;
      if (entity === CashBankAccount) return [account];
      return [];
    }),
    save: vi.fn(async (entity: PayrollRun) => entity),
  };
  const dataSource = {
    transaction: vi.fn(
      async (callback: (transactionManager: typeof manager) => Promise<unknown>) =>
        callback(manager),
    ),
  };
  const accountingService = {
    getAccountByCode: vi.fn(async () => ({
      id: 'salary-payable-ledger-id',
    })),
    reverseJournalEntry: vi.fn(async () => reversalJournal),
  };
  const auditService = {
    log: vi.fn(async () => ({ id: 'audit-id' })),
  };
  const notificationsService = {
    notifyOtherRoleSafely: vi.fn(async () => undefined),
  };
  const runRepository = {
    findOne: vi.fn(async () => run),
  };
  const paymentRepository = {
    find: vi.fn(async () => payments),
  };
  const service = new PayrollService(
    runRepository as never,
    paymentRepository as never,
    {} as never,
    {} as never,
    {} as never,
    accountingService as never,
    {} as never,
    dataSource as never,
    auditService as never,
    notificationsService as never,
  );

  return {
    service,
    run,
    item,
    payments,
    manager,
    accountingService,
    auditService,
  };
}

describe('PayrollService.saveDraft', () => {
  it('creates an empty DRAFT payroll run for the selected period', async () => {
    const {
      service,
      getSavedRun,
      savedItems,
      auditService,
      notificationsService,
      manager,
    } = createHarness();

    const result = await service.saveDraft(12, 2026, 'user-id', {
      name: 'CEO Administrator',
      role: 'CEO',
    });

    expect(result).toMatchObject({
      id: 'run-id',
      payroll_month: 12,
      payroll_year: 2026,
      status: PayrollStatus.DRAFT,
      total_gross: 0,
      total_deductions: 0,
      total_net_pay: 0,
      items: [],
    });
    expect(getSavedRun()?.status).toBe(PayrollStatus.DRAFT);
    expect(savedItems).toHaveLength(0);
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'SAVE_PAYROLL_DRAFT',
        entity_type: 'EMPLOYEE_PAYROLL',
        entity_id: 'run-id',
        new_values: expect.objectContaining({
          payroll_period: 'December 2026',
          payroll_reference_number: 'run-id',
          user_name: 'CEO Administrator',
          user_role: 'CEO',
          operation_result: 'SUCCESS',
        }),
      }),
      manager,
    );
    expect(notificationsService.notifyOtherRoleSafely).toHaveBeenCalledWith(
      'user-id',
      expect.objectContaining({
        type: 'PAYROLL_DRAFT_SAVED',
        related_record_id: 'run-id',
      }),
    );
  });

  it('rolls back draft creation when its audit record cannot be saved', async () => {
    const { service, auditService, getSavedRun, notificationsService } =
      createHarness();
    auditService.log.mockRejectedValueOnce(new Error('audit unavailable'));

    await expect(service.saveDraft(12, 2026, 'user-id')).rejects.toThrow(
      'audit unavailable',
    );

    expect(getSavedRun()).toBeNull();
    expect(notificationsService.notifyOtherRoleSafely).toHaveBeenCalledWith(
      'user-id',
      expect.objectContaining({ type: 'PAYROLL_OPERATION_FAILED' }),
    );
  });

  it('reopens an existing draft without creating or changing another run', async () => {
    const existingDraft = Object.assign(new PayrollRun(), {
      id: 'existing-draft',
      payroll_month: 12,
      payroll_year: 2026,
      status: PayrollStatus.DRAFT,
      items: [],
    });
    const {
      service,
      dataSource,
      getSavedRun,
      auditService,
    } = createHarness(existingDraft);

    const result = await service.saveDraft(12, 2026, 'user-id');

    expect(result.id).toBe(existingDraft.id);
    expect(result.status).toBe(PayrollStatus.DRAFT);
    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(getSavedRun()?.id).toBe(existingDraft.id);
    expect(auditService.log).not.toHaveBeenCalled();
  });

  it.each([
    PayrollStatus.CALCULATED,
    PayrollStatus.APPROVED,
    PayrollStatus.POSTED,
    PayrollStatus.PARTIALLY_PAID,
    PayrollStatus.PAID,
    PayrollStatus.REVERSED,
  ])('does not replace an existing %s payroll run', async (status) => {
    const existingRun = Object.assign(new PayrollRun(), {
      id: 'existing-run',
      payroll_month: 12,
      payroll_year: 2026,
      status,
      items: [],
    });
    const { service, dataSource, getSavedRun } = createHarness(existingRun);

    await expect(service.saveDraft(12, 2026, 'user-id')).rejects.toBeInstanceOf(
      ConflictException,
    );

    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(getSavedRun()?.status).toBe(status);
  });
});

describe('PayrollService.calculatePayroll salary components', () => {
  it('reports already paid and remaining salary balances accurately', async () => {
    const item = Object.assign(new PayrollItem(), {
      id: 'item-1',
      payroll_run_id: 'run-id',
      employee_id: 'employee-id',
      net_pay: 1000,
      payment_status: 'PENDING',
    });
    const run = Object.assign(new PayrollRun(), {
      id: 'run-id',
      payroll_month: 11,
      payroll_year: 2026,
      status: PayrollStatus.PARTIALLY_PAID,
      items: [item],
    });
    const { service, paymentRepository } = createHarness(run);
    paymentRepository.find.mockResolvedValue([
      Object.assign(new SalaryPayment(), { amount: 400 }),
    ]);

    const result = await (service as any).attachPaymentBalances(run);

    expect(result.items[0]).toMatchObject({
      already_paid_amount: 400,
      remaining_payable: 600,
    });
  });

  it('includes employees according to the selected period and recorded inactive dates', async () => {
    const activeEmployee = createEmployee({
      id: 'employee-active',
      employee_code: 'EMP-0005',
    });
    const inactiveEmployee = createEmployee({
      id: 'employee-inactive',
      employee_code: 'EMP-0004',
      status: EmployeeStatus.INACTIVE,
    });
    const inactivePeriod = Object.assign(new EmployeeInactivePeriod(), {
      employee_id: inactiveEmployee.id,
      inactive_from: new Date('2026-12-10T00:00:00.000Z'),
      inactive_to: null,
      reactivation_date: null,
      inactive_type: InactivePeriodType.UNPAID,
      reason: 'Unpaid leave',
    });
    const { service, employeeRepository, getSavedRun, savedItems } =
      createHarness(undefined, [], {
        employees: [activeEmployee, inactiveEmployee],
        inactivePeriods: [inactivePeriod],
      });

    await service.calculatePayroll(12, 2026, 'user-id');

    expect(employeeRepository.find).toHaveBeenCalledWith({
      order: { name: 'ASC' },
    });
    expect(savedItems.map((item) => item.employee_id)).toEqual([
      activeEmployee.id,
      inactiveEmployee.id,
    ]);
    expect(
      savedItems.find((item) => item.employee_id === inactiveEmployee.id),
    ).toMatchObject({
      basic: 290.32,
      active_days: 9,
      paid_inactive_days: 0,
      unpaid_inactive_days: 22,
      unpaid_salary_deduction: 958.06,
    });
    expect(getSavedRun()).toMatchObject({
      payroll_month: 12,
      payroll_year: 2026,
      status: PayrollStatus.CALCULATED,
    });
  });

  it('includes an employee now inactive in a prior month before their inactive period', async () => {
    const employee = createEmployee({ status: EmployeeStatus.INACTIVE });
    const period = Object.assign(new EmployeeInactivePeriod(), {
      employee_id: employee.id,
      inactive_from: new Date('2026-12-10T00:00:00.000Z'),
      inactive_to: null,
      reactivation_date: null,
      inactive_type: InactivePeriodType.UNPAID,
      reason: 'Unpaid leave',
    });
    const { service, savedItems } = createHarness(undefined, [], {
      employees: [employee],
      inactivePeriods: [period],
    });

    await service.calculatePayroll(11, 2026, 'user-id');

    expect(savedItems[0]).toMatchObject({
      active_days: 30,
      paid_inactive_days: 0,
      unpaid_inactive_days: 0,
      unpaid_salary_deduction: 0,
      gross_earnings: 1350,
    });
  });

  it('uses the actual joining date instead of the employee record creation date', async () => {
    const novemberJoiner = createEmployee({
      id: 'november-joiner',
      employee_code: 'EMP-0010',
      joining_date: new Date('2026-11-15T00:00:00.000Z'),
      created_at: new Date('2026-12-05T00:00:00.000Z'),
    });
    const decemberJoiner = createEmployee({
      id: 'december-joiner',
      employee_code: 'EMP-0011',
      joining_date: new Date('2026-12-01T00:00:00.000Z'),
    });
    const { service, savedItems } = createHarness(undefined, [], {
      employees: [novemberJoiner, decemberJoiner],
    });

    await service.calculatePayroll(11, 2026, 'user-id');

    expect(savedItems).toHaveLength(1);
    expect(savedItems[0]).toMatchObject({
      employee_id: novemberJoiner.id,
      basic: 533.33,
      gross_earnings: 720,
    });
  });

  it('pays paid inactive days without reducing monthly earnings', async () => {
    const employee = createEmployee({ status: EmployeeStatus.INACTIVE });
    const period = Object.assign(new EmployeeInactivePeriod(), {
      employee_id: employee.id,
      inactive_from: new Date('2026-11-20T00:00:00.000Z'),
      inactive_to: null,
      reactivation_date: null,
      inactive_type: InactivePeriodType.PAID,
      reason: 'Paid leave',
    });
    const { service, savedItems } = createHarness(undefined, [], {
      employees: [employee],
      inactivePeriods: [period],
    });

    await service.calculatePayroll(11, 2026, 'user-id');

    expect(savedItems[0]).toMatchObject({
      basic: 1000,
      gross_earnings: 1350,
      active_days: 19,
      paid_inactive_days: 11,
      unpaid_inactive_days: 0,
      unpaid_salary_deduction: 0,
      other_deductions: 40,
      net_pay: 1310,
    });
  });

  it('persists November active/unpaid day counts and deduction without double-charging it', async () => {
    const employee = createEmployee({ status: EmployeeStatus.INACTIVE });
    const period = Object.assign(new EmployeeInactivePeriod(), {
      employee_id: employee.id,
      inactive_from: new Date('2026-11-20T00:00:00.000Z'),
      inactive_to: null,
      reactivation_date: null,
      inactive_type: InactivePeriodType.UNPAID,
      reason: 'Unpaid leave',
    });
    const { service, savedItems } = createHarness(undefined, [], {
      employees: [employee],
      inactivePeriods: [period],
    });

    await service.calculatePayroll(11, 2026, 'user-id');

    expect(savedItems[0]).toMatchObject({
      active_days: 19,
      paid_inactive_days: 0,
      unpaid_inactive_days: 11,
      unpaid_salary_deduction: 495,
      gross_earnings: 855,
      other_deductions: 40,
      total_deductions: 40,
      net_pay: 815,
    });
  });

  it.each([
    {
      label: 'leap-year February',
      month: 2,
      year: 2024,
      calendarDays: 29,
      lastDay: '2024-02-29',
      reactivationDate: '2024-03-01',
    },
    {
      label: 'non-leap-year February',
      month: 2,
      year: 2025,
      calendarDays: 28,
      lastDay: '2025-02-28',
      reactivationDate: '2025-03-01',
    },
    {
      label: '31-day month',
      month: 1,
      year: 2026,
      calendarDays: 31,
      lastDay: '2026-01-31',
      reactivationDate: '2026-02-01',
    },
  ])(
    'uses actual calendar days for $label',
    async ({ month, year, calendarDays, lastDay, reactivationDate }) => {
      const employee = createEmployee({
        joining_date: new Date(`${year}-01-01T00:00:00.000Z`),
      });
      const period = Object.assign(new EmployeeInactivePeriod(), {
        employee_id: employee.id,
        inactive_from: new Date(`${lastDay}T00:00:00.000Z`),
        inactive_to: new Date(`${lastDay}T00:00:00.000Z`),
        reactivation_date: new Date(`${reactivationDate}T00:00:00.000Z`),
        inactive_type: InactivePeriodType.UNPAID,
        reason: 'Unpaid leave',
      });
      const { service, savedItems } = createHarness(undefined, [], {
        employees: [employee],
        inactivePeriods: [period],
      });

      await service.calculatePayroll(month, year, 'user-id');

      const expectedUnpaidDeduction =
        Math.round((1350 * 100) / calendarDays) / 100;
      expect(savedItems[0]).toMatchObject({
        active_days: calendarDays - 1,
        paid_inactive_days: 0,
        unpaid_inactive_days: 1,
        unpaid_salary_deduction: expectedUnpaidDeduction,
      });
    },
  );

  it('returns day counts without calculating salary amounts for the preview', async () => {
    const employee = createEmployee({ status: EmployeeStatus.INACTIVE });
    const period = Object.assign(new EmployeeInactivePeriod(), {
      employee_id: employee.id,
      inactive_from: new Date('2026-11-20T00:00:00.000Z'),
      inactive_to: null,
      reactivation_date: null,
      inactive_type: InactivePeriodType.UNPAID,
      reason: 'Unpaid leave',
    });
    const { service } = createHarness(undefined, [], {
      employees: [employee],
      inactivePeriods: [period],
    });

    const preview = await service.getPayrollEligibility(11, 2026);

    expect(preview.eligible_employees[0]).toMatchObject({
      employment_days: 30,
      active_days: 19,
      paid_inactive_days: 0,
      unpaid_inactive_days: 11,
      payable_days: 19,
      calendar_days: 30,
    });
    expect(preview.eligible_employees[0]).not.toHaveProperty('gross_earnings');
    expect(preview.eligible_employees[0]).not.toHaveProperty(
      'unpaid_salary_deduction',
    );
    expect(preview.eligible_employees[0]).not.toHaveProperty('net_pay');
  });

  it('prorates earnings by unpaid days and keeps configured monthly deductions whole', async () => {
    const employee = createEmployee();
    const period = Object.assign(new EmployeeInactivePeriod(), {
      employee_id: employee.id,
      inactive_from: new Date('2026-12-10T00:00:00.000Z'),
      inactive_to: new Date('2026-12-19T00:00:00.000Z'),
      reactivation_date: new Date('2026-12-20T00:00:00.000Z'),
      inactive_type: InactivePeriodType.UNPAID,
      reason: 'Unpaid leave',
    });
    const { service, savedItems } = createHarness(undefined, [], {
      employees: [employee],
      inactivePeriods: [period],
    });

    await service.calculatePayroll(12, 2026, 'user-id');

    expect(savedItems[0]).toMatchObject({
      basic: 677.42,
      gross_earnings: 914.51,
      other_deductions: 40,
      total_deductions: 40,
      net_pay: 874.51,
    });
  });

  it('includes a terminated employee only through the inclusive effective date', async () => {
    const employee = createEmployee({
      status: EmployeeStatus.TERMINATED,
      termination_effective_date: new Date('2026-12-15T00:00:00.000Z'),
    });
    const { service, savedItems } = createHarness(undefined, [], {
      employees: [employee],
    });

    await service.calculatePayroll(12, 2026, 'user-id');

    expect(savedItems).toHaveLength(1);
    expect(savedItems[0]).toMatchObject({
      basic: 483.87,
      gross_earnings: 653.22,
      active_days: 15,
      paid_inactive_days: 0,
      unpaid_inactive_days: 0,
      unpaid_salary_deduction: 0,
    });
  });

  it('includes a currently terminated employee in earlier months before termination', async () => {
    const employee = createEmployee({
      status: EmployeeStatus.TERMINATED,
      termination_effective_date: new Date('2026-12-15T00:00:00.000Z'),
    });
    const { service, savedItems } = createHarness(undefined, [], {
      employees: [employee],
    });

    await service.calculatePayroll(11, 2026, 'user-id');

    expect(savedItems).toHaveLength(1);
    expect(savedItems[0]).toMatchObject({
      active_days: 30,
      paid_inactive_days: 0,
      unpaid_inactive_days: 0,
      unpaid_salary_deduction: 0,
      gross_earnings: 1350,
    });
  });

  it('blocks payroll when legacy employment history is unresolved', async () => {
    const employee = createEmployee({
      employment_history_complete: false,
    });
    const { service, getSavedRun } = createHarness(undefined, [], {
      employees: [employee],
    });

    await expect(service.calculatePayroll(12, 2026, 'user-id')).rejects.toThrow(
      'employment history is resolved',
    );
    expect(getSavedRun()).toBeNull();
  });

  it('transitions an existing DRAFT to CALCULATED when payroll is calculated', async () => {
    const draft = Object.assign(new PayrollRun(), {
      id: 'draft-run',
      payroll_month: 12,
      payroll_year: 2026,
      status: PayrollStatus.DRAFT,
      journal_entry_id: null,
      items: [],
    });
    const { service, getSavedRun, savedItems } = createHarness(draft);

    const result = await service.calculatePayroll(12, 2026, 'user-id');

    expect(result.id).toBe(draft.id);
    expect(result.status).toBe(PayrollStatus.CALCULATED);
    expect(getSavedRun()?.status).toBe(PayrollStatus.CALCULATED);
    expect(savedItems).toHaveLength(1);
  });

  it('recalculates an eligible APPROVED run with current active employees and totals', async () => {
    const arun = createEmployee({
      id: 'arun',
      employee_code: 'EMP-0001',
      basic_salary: 100,
      hra: 10,
      allowances: 5,
      incentives: 2,
      deductions: 3,
    });
    const nithya = createEmployee({
      id: 'nithya',
      employee_code: 'EMP-0005',
      name: 'Nithya',
      basic_salary: 200,
      hra: 20,
      allowances: 10,
      incentives: 5,
      deductions: 10,
    });
    const priya = createEmployee({
      id: 'priya',
      employee_code: 'EMP-0003',
      basic_salary: 300,
      hra: 30,
      allowances: 15,
      incentives: 0,
      deductions: 15,
    });
    const sneha = createEmployee({
      id: 'sneha',
      employee_code: 'EMP-0002',
      basic_salary: 400,
      hra: 40,
      allowances: 20,
      incentives: 10,
      deductions: 20,
    });
    const harini = createEmployee({
      id: 'harini',
      employee_code: 'EMP-0004',
      status: EmployeeStatus.INACTIVE,
    });
    const hariniInactivePeriod = Object.assign(new EmployeeInactivePeriod(), {
      employee_id: harini.id,
      inactive_from: new Date('2026-01-01T00:00:00.000Z'),
      inactive_to: null,
      reactivation_date: null,
      inactive_type: InactivePeriodType.UNPAID,
      reason: 'Unpaid leave',
    });
    const oldItems = [arun, sneha, priya, harini].map((employee, index) =>
      Object.assign(new PayrollItem(), {
        id: `old-item-${index + 1}`,
        payroll_run_id: 'run-id',
        employee_id: employee.id,
        payment_status: SalaryPaymentStatus.PENDING,
      }),
    );
    const approvedRun = Object.assign(new PayrollRun(), {
      id: 'run-id',
      payroll_month: 12,
      payroll_year: 2026,
      total_gross: 0,
      total_deductions: 0,
      total_net_pay: 0,
      status: PayrollStatus.APPROVED,
      journal_entry_id: null,
      items: oldItems,
    });
    const { service, getSavedRun, savedItems } = createHarness(
      approvedRun,
      [],
      {
        employees: [arun, nithya, priya, sneha, harini],
        inactivePeriods: [hariniInactivePeriod],
      },
    );

    const result = await service.calculatePayroll(12, 2026, 'user-id');
    const repeatedResult = await service.calculatePayroll(12, 2026, 'user-id');

    expect(result.id).toBe(approvedRun.id);
    expect(repeatedResult.id).toBe(result.id);
    expect(result.status).toBe(PayrollStatus.CALCULATED);
    expect(repeatedResult.items).toHaveLength(4);
    expect(savedItems.map((item) => item.employee_id).sort()).toEqual([
      'arun',
      'nithya',
      'priya',
      'sneha',
    ]);
    expect(savedItems.some((item) => item.employee_id === harini.id)).toBe(
      false,
    );
    expect(savedItems.some((item) => item.employee_id === nithya.id)).toBe(
      true,
    );
    expect(new Set(savedItems.map((item) => item.employee_id)).size).toBe(4);
    expect(result).toMatchObject({
      total_gross: 1167,
      total_deductions: 48,
      total_net_pay: 1119,
    });
    expect(getSavedRun()).toMatchObject({
      id: approvedRun.id,
      status: PayrollStatus.CALCULATED,
    });
  });

  it('audits a calculation within its transaction and notifies after success', async () => {
    const { service, auditService, notificationsService, manager } =
      createHarness();

    const payroll = await service.calculatePayroll(11, 2026, 'user-id');

    expect(auditService.log).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        user_id: 'user-id',
        action: 'CREATE_PAYROLL',
      entity_type: 'EMPLOYEE_PAYROLL',
      new_values: expect.objectContaining({
        payroll_period: 'November 2026',
        operation_result: 'SUCCESS',
      }),
      }),
      manager,
    );
    expect(auditService.log).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        user_id: 'user-id',
        action: 'CALCULATE_PAYROLL',
        entity_type: 'EMPLOYEE_PAYROLL',
        entity_id: payroll.id,
      }),
      manager,
    );
    expect(notificationsService.notifyOtherRoleSafely).toHaveBeenCalledWith(
      'user-id',
      expect.objectContaining({
        type: 'PAYROLL_CALCULATED',
        module: 'payroll',
        related_record_id: payroll.id,
        event_key: 'audit:audit-log-id:notification',
      }),
    );
  });

  it('uses incentives and configured employee deductions without inventing statutory rates', async () => {
    const { service, savedItems } = createHarness();

    const response = await service.calculatePayroll(11, 2026, 'user-id');
    const item = savedItems[0];

    expect(item.incentives).toBe(50);
    expect(item.gross_earnings).toBe(1350);
    expect(item.other_deductions).toBe(40);
    expect(item.total_deductions).toBe(40);
    expect(item.advance_recovery).toBe(0);
    expect(item.pf_deduction).toBe(0);
    expect(item.tds_deduction).toBe(0);
    expect(item.esi_deduction).toBe(0);
    expect(item.net_pay).toBe(1310);
    expect(response.total_gross).toBe(1350);
    expect(response.total_deductions).toBe(40);
    expect(response.total_net_pay).toBe(1310);
  });

  it('recovers the scheduled amount for an ACTIVE advance in its recovery period', async () => {
    const advance = createAdvance({ monthly_recovery_amount: 125.35 });

    const { service, savedItems, savedAllocations } = createHarness(undefined, [
      advance,
    ]);

    await service.calculatePayroll(11, 2026, 'user-id');

    expect(savedItems[0].advance_recovery).toBe(125.35);
    expect(savedAllocations).toHaveLength(1);

    expect(savedAllocations[0]).toMatchObject({
      payroll_item_id: savedItems[0].id,
      payroll_run_id: 'run-id',
      employee_salary_advance_id: advance.id,
      amount: 125.35,
    });

    expect(amountToCents(savedAllocations[0].amount, true)).toBe(
      amountToCents(savedItems[0].advance_recovery, true),
    );

    expect(savedItems[0].other_deductions).toBe(40);
    expect(savedItems[0].total_deductions).toBe(165.35);
    expect(savedItems[0].net_pay).toBe(1184.65);
    expect(advance.recovered_amount).toBe(0);
    expect(advance.outstanding_balance).toBe(1000);
    expect(advance.status).toBe(SalaryAdvanceStatus.ACTIVE);
  });

  it('does not recover before the agreement recovery start month', async () => {
    const advance = createAdvance({ recovery_start_month: '2026-12' });
    const { service, savedItems } = createHarness(undefined, [advance]);

    await service.calculatePayroll(11, 2026, 'user-id');

    expect(savedItems[0].advance_recovery).toBe(0);
  });

  it('excludes REJECTED and every other non-ACTIVE agreement status', async () => {
    const nonActiveStatuses = [
      SalaryAdvanceStatus.PENDING_APPROVAL,
      SalaryAdvanceStatus.APPROVED,
      SalaryAdvanceStatus.REJECTED,
      SalaryAdvanceStatus.CANCELLED,
      SalaryAdvanceStatus.COMPLETED,
    ];

    const advances = nonActiveStatuses.map((status, index) =>
      createAdvance({ id: `advance-${index}`, status }),
    );

    const { service, savedItems } = createHarness(undefined, advances);

    await service.calculatePayroll(11, 2026, 'user-id');

    expect(savedItems[0].advance_recovery).toBe(0);
  });

  it('caps recovery at the advance outstanding balance', async () => {
    const advance = createAdvance({
      monthly_recovery_amount: 200,
      outstanding_balance: 75,
    });

    const { service, savedItems } = createHarness(undefined, [advance]);

    await service.calculatePayroll(11, 2026, 'user-id');

    expect(savedItems[0].advance_recovery).toBe(75);
    expect(advance.recovered_amount).toBe(0);
    expect(advance.outstanding_balance).toBe(75);
    expect(advance.status).toBe(SalaryAdvanceStatus.ACTIVE);
  });

  it('caps recovery after configured employee deductions', async () => {
    const advance = createAdvance({
      advance_amount: 120,
      monthly_recovery_amount: 120,
      outstanding_balance: 120,
      number_of_instalments: 1,
    });

    const { service, employee, savedItems } = createHarness(undefined, [
      advance,
    ]);

    employee.basic_salary = 100;
    employee.hra = 0;
    employee.allowances = 0;
    employee.incentives = 0;
    employee.deductions = 40;

    await service.calculatePayroll(11, 2026, 'user-id');

    expect(savedItems[0].advance_recovery).toBe(60);
    expect(savedItems[0].total_deductions).toBe(100);
    expect(savedItems[0].net_pay).toBe(0);
    expect(advance.recovered_amount).toBe(0);
    expect(advance.outstanding_balance).toBe(120);
    expect(advance.status).toBe(SalaryAdvanceStatus.ACTIVE);
  });

  it('allocates capped recovery FIFO across multiple ACTIVE advances', async () => {
    const oldest = createAdvance({
      id: 'oldest',
      recovery_start_month: '2026-09',
      monthly_recovery_amount: 800,
      outstanding_balance: 800,
    });

    const newer = createAdvance({
      id: 'newer',
      recovery_start_month: '2026-10',
      request_date: new Date('2026-10-15T00:00:00.000Z'),
      monthly_recovery_amount: 700,
      outstanding_balance: 700,
    });

    const { service, savedItems, savedAllocations } = createHarness(undefined, [
      newer,
      oldest,
    ]);

    await service.calculatePayroll(11, 2026, 'user-id');

    expect(savedItems[0].advance_recovery).toBe(1310);
    expect(savedAllocations).toHaveLength(2);

    expect(
      savedAllocations.map((allocation) => [
        allocation.employee_salary_advance_id,
        allocation.amount,
      ]),
    ).toEqual([
      ['oldest', 800],
      ['newer', 510],
    ]);

    const allocationTotal = savedAllocations.reduce(
      (total, allocation) => total + amountToCents(allocation.amount, true),
      0n,
    );

    expect(allocationTotal).toBe(
      amountToCents(savedItems[0].advance_recovery, true),
    );

    expect(oldest.recovered_amount).toBe(0);
    expect(oldest.outstanding_balance).toBe(800);
    expect(oldest.status).toBe(SalaryAdvanceStatus.ACTIVE);
    expect(newer.recovered_amount).toBe(0);
    expect(newer.outstanding_balance).toBe(700);
    expect(newer.status).toBe(SalaryAdvanceStatus.ACTIVE);
  });

  it('does not use advances belonging to another employee', async () => {
    const advance = createAdvance({ employee_id: 'another-employee-id' });

    const { service, savedItems } = createHarness(undefined, [advance]);

    await service.calculatePayroll(11, 2026, 'user-id');

    expect(savedItems[0].advance_recovery).toBe(0);
  });

  it('returns zero recovery with no eligible or zero-balance advances', async () => {
    const noAdvances = createHarness();

    await noAdvances.service.calculatePayroll(11, 2026, 'user-id');

    expect(noAdvances.savedItems[0].advance_recovery).toBe(0);
    expect(noAdvances.savedAllocations).toHaveLength(0);

    const zeroBalance = createAdvance({ outstanding_balance: 0 });

    const zeroBalanceHarness = createHarness(undefined, [zeroBalance]);

    await zeroBalanceHarness.service.calculatePayroll(11, 2026, 'user-id');

    expect(zeroBalanceHarness.savedItems[0].advance_recovery).toBe(0);
    expect(zeroBalanceHarness.savedAllocations).toHaveLength(0);
  });

  it('uses cents arithmetic for fractional payroll amounts', async () => {
    const advance = createAdvance({
      advance_amount: 0.3,
      monthly_recovery_amount: 0.3,
      outstanding_balance: 0.3,
      number_of_instalments: 1,
    });

    const { service, employee, savedItems } = createHarness(undefined, [
      advance,
    ]);

    employee.basic_salary = 0.1;
    employee.hra = 0.2;
    employee.allowances = 0;
    employee.incentives = 0;
    employee.deductions = 0.1;

    await service.calculatePayroll(11, 2026, 'user-id');

    expect(savedItems[0].gross_earnings).toBe(0.3);
    expect(savedItems[0].advance_recovery).toBe(0.2);
    expect(savedItems[0].total_deductions).toBe(0.3);
    expect(savedItems[0].net_pay).toBe(0);
    expect(advance.recovered_amount).toBe(0);
    expect(advance.outstanding_balance).toBe(0.3);
    expect(advance.status).toBe(SalaryAdvanceStatus.ACTIVE);
  });

  it('does not duplicate recovery when replacing an existing DRAFT allocation', async () => {
    const oldItem = Object.assign(new PayrollItem(), {
      id: 'old-item',
      advance_recovery: 125.35,
    });

    const advance = createAdvance({
      recovered_amount: 0,
      outstanding_balance: 1000,
      monthly_recovery_amount: 125.35,
    });

    const oldAllocation = createAllocation({
      payroll_item_id: oldItem.id,
      employee_salary_advance_id: advance.id,
      amount: 125.35,
    });

    const { service, savedAllocations, savedItems } = createHarness(
      {
        id: 'run-id',
        status: PayrollStatus.DRAFT,
        items: [oldItem],
      },
      [advance],
      { existingAllocations: [oldAllocation] },
    );

    await service.calculatePayroll(11, 2026, 'user-id');

    expect(savedItems[0].advance_recovery).toBe(125.35);
    expect(savedAllocations).toHaveLength(1);
    expect(savedAllocations[0].amount).toBe(125.35);
    expect(advance.recovered_amount).toBe(0);
    expect(advance.outstanding_balance).toBe(1000);
  });

  it('does not complete an advance with zero outstanding balance during calculation', async () => {
    const advance = createAdvance({
      recovered_amount: 1000,
      outstanding_balance: 0,
    });

    const { service, savedItems } = createHarness(undefined, [advance]);

    await service.calculatePayroll(11, 2026, 'user-id');

    expect(savedItems[0].advance_recovery).toBe(0);
    expect(advance.recovered_amount).toBe(1000);
    expect(advance.outstanding_balance).toBe(0);
    expect(advance.status).toBe(SalaryAdvanceStatus.ACTIVE);
  });

  it.each([PayrollStatus.DRAFT, PayrollStatus.CALCULATED])(
    'replaces prior allocations and items when recalculating a %s run',
    async (status) => {
      const oldItem = Object.assign(new PayrollItem(), {
        id: 'old-item',
        advance_recovery: 100,
      });

      const advance = createAdvance({ id: 'current-advance' });

      const oldAllocation = createAllocation({
        employee_salary_advance_id: advance.id,
        amount: 100,
      });

      const { service, savedItems, savedAllocations, manager } = createHarness(
        {
          id: 'run-id',
          status,
          items: [oldItem],
        },
        [advance],
        { existingAllocations: [oldAllocation] },
      );

      await service.calculatePayroll(11, 2026, 'user-id');

      expect(savedItems).toHaveLength(1);
      expect(savedItems[0]).not.toBe(oldItem);
      expect(savedAllocations).toHaveLength(1);
      expect(savedAllocations[0].id).not.toBe(oldAllocation.id);
      expect(savedAllocations[0].employee_salary_advance_id).toBe(
        'current-advance',
      );

      expect(manager.delete.mock.invocationCallOrder[0]).toBeLessThan(
        manager.delete.mock.invocationCallOrder[1],
      );

      expect(advance.recovered_amount).toBe(0);
      expect(advance.outstanding_balance).toBe(1000);
    },
  );

  it('releases old allocations for an employee who is now inactive', async () => {
    const inactiveAdvance = createAdvance({
      id: 'inactive-employee-advance',
      employee_id: 'inactive-employee-id',
      recovered_amount: 0,
      outstanding_balance: 1000,
    });

    const oldItem = Object.assign(new PayrollItem(), {
      id: 'old-inactive-item',
      payroll_run_id: 'run-id',
      employee_id: inactiveAdvance.employee_id,
      advance_recovery: 100,
    });

    const oldAllocation = createAllocation({
      payroll_item_id: oldItem.id,
      employee_salary_advance_id: inactiveAdvance.id,
      amount: 100,
    });

    const { service, savedAllocations, manager } = createHarness(
      {
        id: 'run-id',
        status: PayrollStatus.CALCULATED,
        items: [oldItem],
      },
      [inactiveAdvance],
      { existingAllocations: [oldAllocation] },
    );

    await service.calculatePayroll(11, 2026, 'user-id');

    expect(savedAllocations).toHaveLength(0);
    expect(inactiveAdvance.recovered_amount).toBe(0);
    expect(inactiveAdvance.outstanding_balance).toBe(1000);

    const advanceFindOptions = manager.find.mock.calls.find(
      ([entity]) => entity === EmployeeSalaryAdvance,
    )?.[1];

    expect(advanceFindOptions).toMatchObject({
      order: { id: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });

    // FIX 4: Narrow the where value safely instead of forcing a Record[] cast.
    const advanceWhere = advanceFindOptions?.where;

    expect(
      Array.isArray(advanceWhere) &&
        advanceWhere.some((condition) => 'id' in condition),
    ).toBe(true);
  });

  it('reserves balances already allocated by another unposted run', async () => {
    const advance = createAdvance({
      monthly_recovery_amount: 100,
      outstanding_balance: 100,
    });

    const otherAllocation = createAllocation({
      id: 'other-run-allocation',
      payroll_run_id: 'other-run',
      employee_salary_advance_id: advance.id,
      amount: 75,
    });

    const { service, savedItems, savedAllocations, manager } = createHarness(
      undefined,
      [advance],
      {
        existingAllocations: [otherAllocation],
        otherRunStatuses: { 'other-run': PayrollStatus.CALCULATED },
      },
    );

    await service.calculatePayroll(11, 2026, 'user-id');

    expect(savedItems[0].advance_recovery).toBe(25);
    expect(savedAllocations).toHaveLength(2);

    expect(
      savedAllocations.find(
        (allocation) => allocation.payroll_run_id === 'run-id',
      )?.amount,
    ).toBe(25);

    expect(advance.recovered_amount).toBe(0);
    expect(advance.outstanding_balance).toBe(100);

    const lockFindOptions = manager.find.mock.calls.find(
      ([entity]) => entity === EmployeeSalaryAdvance,
    )?.[1];

    expect(lockFindOptions).toMatchObject({
      order: { id: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });
  });

  describe('PayrollService.postPayroll salary advance recovery', () => {
    function createPostingHarness(
      options: {
        allocationAmount?: number;
        advanceAmount?: number;
        outstandingBalance?: number;
        monthlyRecoveryAmount?: number;
        failPayrollRunSave?: boolean;
      } = {},
    ) {
      const allocationAmount = options.allocationAmount ?? 125.35;
      const advanceAmount = options.advanceAmount ?? 1000;
      const outstandingBalance = options.outstandingBalance ?? 1000;

      const advance = createAdvance({
        advance_amount: advanceAmount,
        monthly_recovery_amount:
          options.monthlyRecoveryAmount ?? allocationAmount,
        outstanding_balance: outstandingBalance,
      });

      const item = Object.assign(new PayrollItem(), {
        id: 'item-1',
        payroll_run_id: 'run-id',
        employee_id: 'employee-id',
        basic: 1000,
        hra: 200,
        allowances: 100,
        incentives: 50,
        gross_earnings: 1350,
        pf_deduction: 0,
        esi_deduction: 0,
        tds_deduction: 0,
        other_deductions: 40,
        total_deductions: 40 + allocationAmount,
        advance_recovery: allocationAmount,
        net_pay: 1310 - allocationAmount,
        payment_status: 'PENDING',
      });

      const run = Object.assign(new PayrollRun(), {
        id: 'run-id',
        payroll_month: 11,
        payroll_year: 2026,
        total_gross: 1350,
        total_deductions: 40 + allocationAmount,
        total_net_pay: 1310 - allocationAmount,
        // Posting tests must start after the separate approval step.
        status: PayrollStatus.APPROVED,
        journal_entry_id: null,
        financial_year_id: 'financial-year-id',
        created_by_id: 'user-id',
        items: [item],
      });

      const allocation = createAllocation({
        id: 'allocation-1',
        payroll_item_id: item.id,
        payroll_run_id: run.id,
        employee_salary_advance_id: advance.id,
        amount: allocationAmount,
      });

      const harness = createHarness(run, [advance], {
        existingAllocations: [allocation],
        failPayrollRunSave: options.failPayrollRunSave,
      });

      return { ...harness, advance, run, item, allocation };
    }

    it.each([
      PayrollStatus.DRAFT,
      PayrollStatus.CALCULATED,
      PayrollStatus.POSTED,
      PayrollStatus.PARTIALLY_PAID,
      PayrollStatus.PAID,
      PayrollStatus.REVERSED,
    ])('rejects posting a %s payroll run', async (status) => {
      const { service, accountingService } = createHarness({
        id: 'run-id',
        status,
        items: [],
      });

      await expect(service.postPayroll('run-id', 'user-id')).rejects.toThrow(
        status === PayrollStatus.POSTED
          ? 'Only approved payroll can be posted'
          : 'Only approved payroll can be posted',
      );
      expect(accountingService.postJournalEntry).not.toHaveBeenCalled();
    });

    it('applies provisional recovery once when payroll is posted', async () => {
      const {
        service,
        advance,
        run,
        accountingService,
        auditService,
        notificationsService,
        manager,
        journalEntriesByKey,
        getSavedRun,
      } = createPostingHarness();

      await service.postPayroll(run.id, 'user-id');

      expect(advance.recovered_amount).toBe(125.35);
      expect(advance.outstanding_balance).toBe(874.65);
      expect(advance.status).toBe(SalaryAdvanceStatus.ACTIVE);
      expect(getSavedRun()?.status).toBe(PayrollStatus.POSTED);
      expect(getSavedRun()?.journal_entry_id).toBe('journal-1');

      expect(accountingService.postJournalEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          idempotency_key: 'payroll-run:run-id:post',
        }),
        manager,
      );

      expect(journalEntriesByKey.size).toBe(1);
      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 'user-id',
          action: 'POST_PAYROLL',
          entity_type: 'EMPLOYEE_PAYROLL',
          entity_id: run.id,
        }),
        manager,
      );
      expect(notificationsService.notifyOtherRoleSafely).toHaveBeenCalledWith(
        'user-id',
        expect.objectContaining({
          type: 'PAYROLL_POSTED',
          module: 'payroll',
          related_record_id: run.id,
        }),
      );
    });

    it('rejects allocations above the advance monthly recovery amount before posting', async () => {
      const { service, advance, run, accountingService } = createPostingHarness(
        {
          allocationAmount: 125.35,
          monthlyRecoveryAmount: 125.34,
        },
      );

      await expect(service.postPayroll(run.id, 'user-id')).rejects.toThrow(
        'Salary advance allocations exceed its monthly recovery amount',
      );

      expect(accountingService.postJournalEntry).not.toHaveBeenCalled();
      expect(advance.recovered_amount).toBe(0);
      expect(advance.outstanding_balance).toBe(1000);
    });

    it('rejects recovery above combined available net pay before posting', async () => {
      const { service, advance, run, item, savedItems, accountingService } =
        createPostingHarness();

      item.gross_earnings = 100;

      savedItems.push(
        Object.assign(new PayrollItem(), {
          id: 'item-2',
          payroll_run_id: run.id,
          employee_id: item.employee_id,
          gross_earnings: 40,
          total_deductions: 20,
          advance_recovery: 0,
          other_deductions: 20,
        }),
      );

      await expect(service.postPayroll(run.id, 'user-id')).rejects.toThrow(
        'Salary advance recovery exceeds the employee available net pay',
      );

      expect(accountingService.postJournalEntry).not.toHaveBeenCalled();
      expect(advance.recovered_amount).toBe(0);
      expect(advance.outstanding_balance).toBe(1000);
    });

    it('allows recovery using combined available pay across multiple employee items', async () => {
      const { service, advance, run, item, savedItems, accountingService } =
        createPostingHarness({ allocationAmount: 125.35 });

      item.gross_earnings = 125.35;
      item.other_deductions = 0;
      item.total_deductions = 125.35;
      item.net_pay = 0;

      savedItems.push(
        Object.assign(new PayrollItem(), {
          id: 'item-2',
          payroll_run_id: run.id,
          employee_id: item.employee_id,
          gross_earnings: 40,
          total_deductions: 40,
          advance_recovery: 0,
          other_deductions: 40,
          net_pay: 0,
        }),
      );

      run.total_gross = 165.35;
      run.total_deductions = 165.35;
      run.total_net_pay = 0;

      await service.postPayroll(run.id, 'user-id');

      expect(accountingService.postJournalEntry).toHaveBeenCalledTimes(1);
      expect(advance.recovered_amount).toBe(125.35);
      expect(advance.outstanding_balance).toBe(874.65);
    });

    it('posts recovery at both the monthly and available net pay limits', async () => {
      const { service, advance, run, item, accountingService } =
        createPostingHarness({ allocationAmount: 125.35 });

      item.gross_earnings = 165.35;
      item.net_pay = 0;
      run.total_gross = 165.35;
      run.total_net_pay = 0;

      await service.postPayroll(run.id, 'user-id');

      expect(accountingService.postJournalEntry).toHaveBeenCalledTimes(1);
      expect(advance.recovered_amount).toBe(125.35);
      expect(advance.outstanding_balance).toBe(874.65);
    });

    it('marks an advance complete only after posting reduces its balance to zero', async () => {
      const { service, advance, run } = createPostingHarness({
        allocationAmount: 100,
        advanceAmount: 100,
        outstandingBalance: 100,
      });

      run.total_gross = 200;
      run.total_deductions = 100;
      run.total_net_pay = 100;
      run.items[0].gross_earnings = 200;
      run.items[0].total_deductions = 100;
      run.items[0].advance_recovery = 100;
      run.items[0].net_pay = 100;

      await service.postPayroll(run.id, 'user-id');

      expect(advance.recovered_amount).toBe(100);
      expect(advance.outstanding_balance).toBe(0);
      expect(advance.status).toBe(SalaryAdvanceStatus.COMPLETED);
    });

    it('retries payroll persistence failure with the same journal and applies recovery once', async () => {
      const {
        service,
        advance,
        run,
        accountingService,
        notificationsService,
        journalEntriesByKey,
        getSavedRun,
      } = createPostingHarness({ failPayrollRunSave: true });

      await expect(service.postPayroll(run.id, 'user-id')).rejects.toThrow(
        'simulated payroll persistence failure',
      );

      expect(advance.recovered_amount).toBe(0);
      expect(advance.outstanding_balance).toBe(1000);
      expect(notificationsService.notifyOtherRoleSafely).toHaveBeenCalledWith(
        'user-id',
        expect.objectContaining({
          type: 'PAYROLL_OPERATION_FAILED',
          module: 'payroll',
          related_record_id: run.id,
        }),
      );
      // Failed posting rolls back to the pre-posting APPROVED state.
      expect(getSavedRun()?.status).toBe(PayrollStatus.APPROVED);
      expect(journalEntriesByKey.size).toBe(1);

      await service.postPayroll(run.id, 'user-id');

      expect(accountingService.postJournalEntry).toHaveBeenCalledTimes(2);
      expect(journalEntriesByKey.size).toBe(1);
      expect(advance.recovered_amount).toBe(125.35);
      expect(advance.outstanding_balance).toBe(874.65);
      expect(getSavedRun()?.status).toBe(PayrollStatus.POSTED);
    });

    it('serializes concurrent posting so recovery is applied only once', async () => {
      const { service, advance, run, accountingService } =
        createPostingHarness();

      const results = await Promise.allSettled([
        service.postPayroll(run.id, 'user-id'),
        service.postPayroll(run.id, 'user-id'),
      ]);

      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);

      const rejection = results.find(
        (result): result is PromiseRejectedResult =>
          result.status === 'rejected',
      );

      expect(rejection?.reason).toBeInstanceOf(ConflictException);
      expect(accountingService.postJournalEntry).toHaveBeenCalledTimes(1);
      expect(advance.recovered_amount).toBe(125.35);
      expect(advance.outstanding_balance).toBe(874.65);
    });
  });

  it('rolls back allocation rows when payroll calculation fails', async () => {
    const advance = createAdvance();

    const { service, savedItems, savedAllocations } = createHarness(
      undefined,
      [advance],
      { failAfterAllocationSave: true },
    );

    await expect(service.calculatePayroll(11, 2026, 'user-id')).rejects.toThrow(
      'simulated payroll run save failure',
    );

    expect(savedItems).toHaveLength(0);
    expect(savedAllocations).toHaveLength(0);
    expect(advance.recovered_amount).toBe(0);
    expect(advance.outstanding_balance).toBe(1000);
  });

  it.each([
    PayrollStatus.POSTED,
    PayrollStatus.PARTIALLY_PAID,
    PayrollStatus.PAID,
    PayrollStatus.REVERSED,
  ])('rejects recalculation when the existing run is %s', async (status) => {
    const { service, dataSource, employeeRepository } = createHarness({
      id: 'run-id',
      status,
    });

    await expect(service.calculatePayroll(12, 2026, 'user-id')).rejects.toThrow(
      `Payroll for 12/2026 is ${status} and cannot be recalculated.`,
    );

    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(employeeRepository.find).not.toHaveBeenCalled();
  });

  it('rejects recalculation when the approved run has a payroll journal entry', async () => {
    const { service, manager, savedItems } = createHarness({
      id: 'run-id',
      status: PayrollStatus.APPROVED,
      journal_entry_id: 'journal-entry-id',
      items: [],
    });

    await expect(service.calculatePayroll(12, 2026, 'user-id')).rejects.toThrow(
      'has a posted journal entry',
    );

    expect(manager.delete).not.toHaveBeenCalled();
    expect(savedItems).toHaveLength(0);
  });

  it('rejects recalculation when any salary payment record exists', async () => {
    const item = Object.assign(new PayrollItem(), {
      id: 'existing-item',
      payroll_run_id: 'run-id',
      employee_id: 'employee-id',
      payment_status: SalaryPaymentStatus.PENDING,
    });
    const payment = Object.assign(new SalaryPayment(), {
      id: 'payment-id',
      payroll_item_id: item.id,
      amount: 1,
    });
    const { service, manager, savedItems } = createHarness(
      {
        id: 'run-id',
        status: PayrollStatus.APPROVED,
        journal_entry_id: null,
        items: [item],
      },
      [],
      { salaryPayments: [payment] },
    );

    await expect(service.calculatePayroll(12, 2026, 'user-id')).rejects.toThrow(
      'has recorded salary payments',
    );

    expect(manager.delete).not.toHaveBeenCalled();
    expect(savedItems).toEqual([item]);
  });

  it('rejects recalculation when an employee item is marked PAID without a payment row', async () => {
    const item = Object.assign(new PayrollItem(), {
      id: 'paid-item',
      payroll_run_id: 'run-id',
      employee_id: 'employee-id',
      payment_status: SalaryPaymentStatus.PAID,
    });
    const { service, manager, savedItems } = createHarness({
      id: 'run-id',
      status: PayrollStatus.APPROVED,
      journal_entry_id: null,
      items: [item],
    });

    await expect(service.calculatePayroll(12, 2026, 'user-id')).rejects.toThrow(
      'contains employee items marked PAID',
    );

    expect(manager.delete).not.toHaveBeenCalled();
    expect(savedItems).toEqual([item]);
  });

  it('rolls back an approved payroll recalculation and restores original items and totals', async () => {
    const advance = createAdvance({ id: 'advance-id' });
    const oldItem = Object.assign(new PayrollItem(), {
      id: 'old-item',
      payroll_run_id: 'run-id',
      employee_id: 'employee-id',
      advance_recovery: 100,
      payment_status: SalaryPaymentStatus.PENDING,
    });
    const oldAllocation = createAllocation({
      id: 'old-allocation',
      payroll_item_id: oldItem.id,
      payroll_run_id: 'run-id',
      employee_salary_advance_id: advance.id,
      amount: 100,
    });
    const approvedRun = Object.assign(new PayrollRun(), {
      id: 'run-id',
      payroll_month: 11,
      payroll_year: 2026,
      total_gross: 1350,
      total_deductions: 140,
      total_net_pay: 1210,
      status: PayrollStatus.APPROVED,
      journal_entry_id: null,
      items: [oldItem],
    });
    const { service, getSavedRun, savedItems, savedAllocations } =
      createHarness(approvedRun, [advance], {
        existingAllocations: [oldAllocation],
        failAfterAllocationSave: true,
      });

    await expect(service.calculatePayroll(11, 2026, 'user-id')).rejects.toThrow(
      'simulated payroll run save failure',
    );

    expect(getSavedRun()).toMatchObject({
      status: PayrollStatus.APPROVED,
      total_gross: 1350,
      total_deductions: 140,
      total_net_pay: 1210,
    });
    expect(savedItems).toEqual([oldItem]);
    expect(savedAllocations).toEqual([oldAllocation]);
  });

  describe('PayrollService.approvePayroll', () => {
    it('approves a CALCULATED payroll run successfully', async () => {
      const { service, getSavedRun, auditService } = createHarness({
        id: 'run-id',
        status: PayrollStatus.CALCULATED,
        items: [],
      });

      await service.approvePayroll('run-id', 'user-id');

      expect(getSavedRun()?.status).toBe(PayrollStatus.APPROVED);
      expect(auditService.log).toHaveBeenCalledTimes(1);
    });

    it('rejects approval when payroll is still in DRAFT status', async () => {
      const { service, getSavedRun, auditService } = createHarness({
        id: 'run-id',
        status: PayrollStatus.DRAFT,
        items: [],
      });

      await expect(
        service.approvePayroll('run-id', 'user-id'),
      ).rejects.toBeInstanceOf(ConflictException);

      expect(getSavedRun()?.status).toBe(PayrollStatus.DRAFT);
      expect(auditService.log).not.toHaveBeenCalled();
    });

    it('records the approval details in the audit log', async () => {
      const { service, auditService, manager } = createHarness({
        id: 'run-id',
        status: PayrollStatus.CALCULATED,
        items: [],
      });

      await service.approvePayroll('run-id', 'user-id');

      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 'user-id',
          action: 'PAYROLL_APPROVED',
          entity_type: 'EMPLOYEE_PAYROLL',
          entity_id: 'run-id',
          old_values: {
            status: PayrollStatus.CALCULATED,
          },
          new_values: expect.objectContaining({
            status: PayrollStatus.APPROVED,
            approved_at: expect.any(String),
          }),
        }),
        manager,
      );
    });
  });

  describe('PayrollService.recordSalaryPayment', () => {
    const recordPayment = (
      service: PayrollService,
      amount: number | string | undefined,
      idempotencyKey: string,
      itemId = 'item-id',
      runId = 'run-id',
    ) =>
      service.recordSalaryPayment(
        runId,
        itemId,
        'bank-account-id',
        PaymentMode.BANK_TRANSFER,
        'user-id',
        amount,
        idempotencyKey,
      );

    it('supports repeated partial payments through final settlement and reconciles accounting', async () => {
      const {
        service,
        run,
        item,
        account,
        payments,
        manager,
        journalCalls,
        accountingService,
        auditService,
      } = createSalaryPaymentHarness();

      const first = await recordPayment(service, 40, 'pay-key-0001');
      expect(first).toMatchObject({
        amount: 40,
        payment_status: SalaryPaymentStatus.PENDING,
        already_paid_amount: 40,
        remaining_amount: 60,
      });
      expect(run.status).toBe(PayrollStatus.PARTIALLY_PAID);
      expect(item.payment_status).toBe(SalaryPaymentStatus.PENDING);
      expect(auditService.log).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          action: 'RECORD_PARTIAL_PAYROLL_PAYMENT',
          entity_type: 'EMPLOYEE_PAYROLL',
          entity_id: run.id,
          new_values: expect.objectContaining({
            payroll_period: 'December 2026',
            payment_amount: 40,
            operation_result: 'SUCCESS',
          }),
        }),
        manager,
      );

      const second = await recordPayment(service, 35, 'pay-key-0002');
      expect(second).toMatchObject({
        amount: 35,
        payment_status: SalaryPaymentStatus.PENDING,
        already_paid_amount: 75,
        remaining_amount: 25,
      });
      expect(run.status).toBe(PayrollStatus.PARTIALLY_PAID);

      const final = await recordPayment(service, 25, 'pay-key-0003');
      expect(final).toMatchObject({
        amount: 25,
        payment_status: SalaryPaymentStatus.PAID,
        already_paid_amount: 100,
        remaining_amount: 0,
      });
      expect(run.status).toBe(PayrollStatus.PAID);
      expect(item.payment_status).toBe(SalaryPaymentStatus.PAID);
      expect(auditService.log).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({
          action: 'MARK_PAYROLL_AS_PAID',
          entity_type: 'EMPLOYEE_PAYROLL',
          entity_id: run.id,
          old_values: expect.objectContaining({
            status: PayrollStatus.PARTIALLY_PAID,
          }),
          new_values: expect.objectContaining({
            status: PayrollStatus.PAID,
            payment_amount: 25,
          }),
        }),
        manager,
      );
      expect(payments.map((payment) => payment.amount)).toEqual([40, 35, 25]);
      expect(account.current_balance).toBe(900);

      expect(journalCalls).toHaveLength(3);
      for (const call of journalCalls) {
        expect(call.manager).toBe(manager);
        expect(call.dto).toMatchObject({
          source_type: 'PAYROLL',
          lines: [
            {
              account_id: 'salary-payable-ledger-id',
              debit: expect.any(Number),
              credit: 0,
            },
            {
              account_id: 'bank-ledger-id',
              debit: 0,
              credit: expect.any(Number),
            },
          ],
        });
      }
      expect(accountingService.postJournalEntry).toHaveBeenCalledTimes(3);
    });

    it('allows a direct full payment, then prevents any additional payment', async () => {
      const { service, run, payments, journalCalls } =
        createSalaryPaymentHarness();

      const payment = await recordPayment(service, 100, 'pay-key-full-1');
      expect(payment.payment_status).toBe(SalaryPaymentStatus.PAID);
      expect(run.status).toBe(PayrollStatus.PAID);

      await expect(recordPayment(service, 1, 'pay-key-full-2')).rejects.toThrow(
        'Salary payments can only be recorded for posted payroll',
      );
      expect(payments).toHaveLength(1);
      expect(journalCalls).toHaveLength(1);
    });

    it.each([0, -1, 100.001, 'invalid'])(
      'rejects invalid or excessive payment amount %s without creating records',
      async (amount) => {
        const {
          service,
          run,
          account,
          payments,
          journalCalls,
          auditService,
        } =
          createSalaryPaymentHarness();

        await expect(
          recordPayment(service, amount, `pay-key-invalid-${String(amount)}`),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(run.status).toBe(PayrollStatus.POSTED);
        expect(account.current_balance).toBe(1000);
        expect(payments).toHaveLength(0);
        expect(journalCalls).toHaveLength(0);
        expect(auditService.log).not.toHaveBeenCalled();
      },
    );

    it('replays the same idempotent request without duplicating payment or journal entries', async () => {
      const {
        service,
        payments,
        journalCalls,
        auditService,
        notificationsService,
      } = createSalaryPaymentHarness();

      const first = await recordPayment(service, 40, 'pay-key-replay-1');
      const replay = await recordPayment(service, 40, 'pay-key-replay-1');

      expect(replay.id).toBe(first.id);
      expect(replay).toMatchObject({
        already_paid_amount: 40,
        remaining_amount: 60,
      });
      expect(payments).toHaveLength(1);
      expect(journalCalls).toHaveLength(1);
      expect(auditService.log).toHaveBeenCalledTimes(1);
      expect(notificationsService.notifyOtherRoleSafely).toHaveBeenCalledTimes(
        1,
      );
    });

    it('serializes competing payments and rejects the one that would exceed the balance', async () => {
      const { service, payments, run, journalCalls } =
        createSalaryPaymentHarness();

      const results = await Promise.allSettled([
        recordPayment(service, 60, 'pay-key-race-01'),
        recordPayment(service, 50, 'pay-key-race-02'),
      ]);

      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      expect(
        results.filter((result) => result.status === 'rejected'),
      ).toHaveLength(1);
      expect(payments).toHaveLength(1);
      expect(payments[0].amount).toBe(60);
      expect(run.status).toBe(PayrollStatus.PARTIALLY_PAID);
      expect(journalCalls).toHaveLength(1);
    });

    it('locks run, item, and bank rows individually without nullable relation joins', async () => {
      const { service, manager } = createSalaryPaymentHarness();

      await recordPayment(service, 10, 'pay-key-lock-01');

      const calls = manager.findOne.mock.calls;
      const itemQuery = calls.find(([entity]) => entity === PayrollItem)?.[1];
      const runQuery = calls.find(([entity]) => entity === PayrollRun)?.[1];
      const bankQuery = calls.find(
        ([entity]) => entity === CashBankAccount,
      )?.[1];
      const employeeQuery = calls.find(([entity]) => entity === Employee)?.[1];

      expect(runQuery).toMatchObject({
        where: { id: 'run-id' },
        lock: { mode: 'pessimistic_write' },
      });
      expect(itemQuery).toMatchObject({
        where: { id: 'item-id' },
        lock: { mode: 'pessimistic_write' },
      });
      expect(itemQuery).not.toHaveProperty('relations');
      expect(bankQuery).toMatchObject({
        where: { id: 'bank-account-id' },
        lock: { mode: 'pessimistic_write' },
      });
      expect(employeeQuery).toEqual({ where: { id: 'employee-id' } });
    });

    it('rejects a payroll item that does not belong to the route payroll run', async () => {
      const { service, item, payments, journalCalls } =
        createSalaryPaymentHarness();
      item.payroll_run_id = 'another-run';

      await expect(
        recordPayment(service, 10, 'pay-key-wrong-run-1'),
      ).rejects.toThrow('Payroll item not found in this payroll run');
      expect(payments).toHaveLength(0);
      expect(journalCalls).toHaveLength(0);
    });
  });

  describe('PayrollService.reversePayroll', () => {
    it('reverses an unpaid posted payroll through the accounting reversal service', async () => {
      const { service, run, manager, accountingService, auditService } =
        createPayrollReversalHarness();

      const result = await service.reversePayroll(
        run.id,
        'Duplicate payroll posting',
        'user-id',
      );

      expect(run.status).toBe(PayrollStatus.REVERSED);
      expect(run.reversal_journal_entry_id).toBe('payroll-reversal-journal');
      expect(accountingService.reverseJournalEntry).toHaveBeenCalledWith(
        'payroll-posting-journal',
        'user-id',
        'Duplicate payroll posting',
        undefined,
        manager,
        undefined,
        true,
      );
      expect(auditService.log).toHaveBeenCalledTimes(1);
      const reversalAudit = vi.mocked(auditService.log).mock.calls[0]?.[0] as any;
      expect(reversalAudit).toMatchObject({
        user_id: 'user-id',
        action: 'REVERSE_EMPLOYEE_PAYROLL',
        entity_type: 'EMPLOYEE_PAYROLL',
        entity_id: run.id,
        new_values: {
          payroll_period: 'December 2026',
          reversal_reason: 'Duplicate payroll posting',
        },
      });
      expect(Number.isNaN(Date.parse(reversalAudit.new_values.reversed_at))).toBe(false);
      expect(result.status).toBe(PayrollStatus.REVERSED);
    });

    it('requires full refunds for each partial salary payment before reversing', async () => {
      const { service, run, payments, accountingService } =
        createPayrollReversalHarness({
          status: PayrollStatus.PARTIALLY_PAID,
          paymentAmounts: [40, 35],
          refundAmounts: [
            { paymentIndex: 0, amount: 20 },
            { paymentIndex: 0, amount: 20 },
            { paymentIndex: 1, amount: 35 },
          ],
        });

      await service.reversePayroll(
        run.id,
        'Payroll correction',
        'user-id',
      );

      expect(run.status).toBe(PayrollStatus.REVERSED);
      expect(payments).toHaveLength(2);
      expect(payments.map((payment) => payment.journal_entry_id)).toEqual([
        'payment-journal-1',
        'payment-journal-2',
      ]);
      expect(accountingService.reverseJournalEntry).toHaveBeenCalledTimes(1);
    });

    it('allows PAID payroll reversal only after all salary payments are fully refunded', async () => {
      const { service, run, accountingService } =
        createPayrollReversalHarness({
          status: PayrollStatus.PAID,
          paymentAmounts: [100],
          refundAmounts: [{ paymentIndex: 0, amount: 100 }],
        });

      await service.reversePayroll(run.id, 'Payroll correction', 'user-id');

      expect(run.status).toBe(PayrollStatus.REVERSED);
      expect(accountingService.reverseJournalEntry).toHaveBeenCalledTimes(1);
    });

    it('rejects reversal when any salary payment is not fully refunded', async () => {
      const { service, run, accountingService } =
        createPayrollReversalHarness({
          status: PayrollStatus.PARTIALLY_PAID,
          paymentAmounts: [40, 35],
          refundAmounts: [
            { paymentIndex: 0, amount: 39 },
            { paymentIndex: 1, amount: 35 },
          ],
        });

      await expect(
        service.reversePayroll(run.id, 'Payroll correction', 'user-id'),
      ).rejects.toThrow('must be fully refunded');
      expect(run.status).toBe(PayrollStatus.PARTIALLY_PAID);
      expect(accountingService.reverseJournalEntry).not.toHaveBeenCalled();
    });

    it('blocks reversal when payroll includes unapproved salary advance recovery', async () => {
      const { service, run, accountingService } =
        createPayrollReversalHarness({ advanceRecovery: 10 });

      await expect(
        service.reversePayroll(run.id, 'Payroll correction', 'user-id'),
      ).rejects.toThrow('salary advance recovery');
      expect(run.status).toBe(PayrollStatus.POSTED);
      expect(accountingService.reverseJournalEntry).not.toHaveBeenCalled();
    });

    it('requires a reason and prevents duplicate reversal', async () => {
      const { service, run, accountingService, auditService } =
        createPayrollReversalHarness();

      await expect(
        service.reversePayroll(run.id, '   ', 'user-id'),
      ).rejects.toThrow('reason is required');
      await service.reversePayroll(run.id, 'Payroll correction', 'user-id');
      await expect(
        service.reversePayroll(run.id, 'Payroll correction', 'user-id'),
      ).rejects.toThrow('already reversed');

      expect(accountingService.reverseJournalEntry).toHaveBeenCalledTimes(1);
      expect(auditService.log).toHaveBeenCalledTimes(1);
    });
  });

  describe('PayrollController calculate authorization', () => {
    it('protects the payroll calculation endpoint for CEO and accountant roles', () => {
      expect(Reflect.getMetadata(PATH_METADATA, PayrollController)).toBe(
        'payroll',
      );
      expect(
        Reflect.getMetadata(
          PATH_METADATA,
          PayrollController.prototype.calculate,
        ),
      ).toBe('calculate');
      expect(
        Reflect.getMetadata(
          METHOD_METADATA,
          PayrollController.prototype.calculate,
        ),
      ).toBe(RequestMethod.POST);
      expect(Reflect.getMetadata(GUARDS_METADATA, PayrollController)).toEqual([
        JwtAuthGuard,
        RolesGuard,
      ]);
      expect(Reflect.getMetadata(ROLES_KEY, PayrollController)).toEqual([
        Role.CEO,
        Role.ACCOUNTANT,
      ]);
    });

    it('protects the draft endpoint for CEO and accountant roles', () => {
      expect(
        Reflect.getMetadata(
          PATH_METADATA,
          PayrollController.prototype.saveDraft,
        ),
      ).toBe('draft');
      expect(
        Reflect.getMetadata(
          METHOD_METADATA,
          PayrollController.prototype.saveDraft,
        ),
      ).toBe(RequestMethod.POST);
      expect(Reflect.getMetadata(GUARDS_METADATA, PayrollController)).toEqual([
        JwtAuthGuard,
        RolesGuard,
      ]);
      expect(Reflect.getMetadata(ROLES_KEY, PayrollController)).toEqual([
        Role.CEO,
        Role.ACCOUNTANT,
      ]);
    });

    it('requires the Employee Payroll reversal permission on the reversal endpoint', () => {
      expect(
        Reflect.getMetadata(
          PATH_METADATA,
          PayrollController.prototype.reversePayroll,
        ),
      ).toBe(':id/reverse');
      expect(
        Reflect.getMetadata(GUARDS_METADATA, PayrollController.prototype.reversePayroll),
      ).toContain(ReversalPermissionGuard);
      expect(
        Reflect.getMetadata(
          REVERSAL_PAGE_KEY,
          PayrollController.prototype.reversePayroll,
        ),
      ).toBe(ReversalPage.EMPLOYEE_PAYROLL);
    });
  });
});
