
import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { Employee } from '../employees/entities/employee.entity';
import { EmployeeStatus } from '../../shared/enums/employee-status.enum';
import { PayrollStatus } from '../../shared/enums/payroll-status.enum';
import { SalaryAdvanceStatus } from './salary-advance-status.enum';
import { EmployeeSalaryAdvance } from './entities/employee-salary-advance.entity';
import { EmployeeSalaryAdvanceRecoveryAllocation } from './entities/employee-salary-advance-recovery-allocation.entity';
import { PayrollItem } from './entities/payroll-item.entity';
import { PayrollRun } from './entities/payroll-run.entity';
import { PayrollService } from './payroll.service';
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
  return Object.assign(
    new EmployeeSalaryAdvanceRecoveryAllocation(),
    {
      id: 'allocation-id',
      payroll_item_id: 'old-item',
      payroll_run_id: 'run-id',
      employee_salary_advance_id: 'old-advance',
      amount: 100,
      ...overrides,
    },
  );
}

function createHarness(
  existingRun?: Partial<PayrollRun>,
  advances: EmployeeSalaryAdvance[] = [],
  options: {
    existingAllocations?: EmployeeSalaryAdvanceRecoveryAllocation[];
    failAfterAllocationSave?: boolean;
    failPayrollRunSave?: boolean;
    otherRunStatuses?: Record<string, PayrollStatus>;
  } = {},
) {
  const employee = Object.assign(new Employee(), {
    id: 'employee-id',
    employee_code: 'EMP-0001',
    name: 'Test Employee',
    department: 'Engineering',
    designation: 'Developer',
    status: EmployeeStatus.ACTIVE,
    basic_salary: 1000,
    hra: 200,
    allowances: 100,
    incentives: 50,
    deductions: 40,
  });

  let savedRun: PayrollRun | null = existingRun
    ? Object.assign(new PayrollRun(), existingRun)
    : null;

  const savedItems: PayrollItem[] = existingRun?.items
    ? [...existingRun.items]
    : [];

  const savedAllocations = [...(options.existingAllocations ?? [])];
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
    find: vi.fn(async () => [employee]),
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
          const requestedAdvanceIds =
            state.parameters.advanceIds as string[];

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
        options?: { where?: Record<string, unknown> },
      ) => {
        if (entity === PayrollItem) return savedItems;
        if (entity === EmployeeSalaryAdvance) return advances;

        if (entity === EmployeeSalaryAdvanceRecoveryAllocation) {
          const payrollRunId = options?.where?.payroll_run_id;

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
              savedRun.journal_entry_id =
                previousRunState.journal_entry_id;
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

  // FIX 3: Pass AuditService as the 10th constructor argument.
  const service = new PayrollService(
    runRepository as never,
    {} as never,
    {} as never,
    employeeRepository as never,
    advanceRepository as never,
    {} as never,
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
    advanceRepository,
    dataSource,
    savedItems,
    savedAllocations,
    getSavedRun: () => savedRun,
    manager,
    accountingService,
    auditService,
    notificationsService,
    journalEntriesByKey,
  };
}

describe('PayrollService.calculatePayroll salary components', () => {
  it('audits a calculation within its transaction and notifies after success', async () => {
    const {
      service,
      auditService,
      notificationsService,
      manager,
    } = createHarness();

    const payroll = await service.calculatePayroll(11, 2026, 'user-id');

    expect(auditService.log).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        user_id: 'user-id',
        action: 'CREATE_PAYROLL_RUN',
        entity_type: 'PAYROLL_RUN',
      }),
      manager,
    );
    expect(auditService.log).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        user_id: 'user-id',
        action: 'CALCULATE_PAYROLL',
        entity_type: 'PAYROLL_RUN',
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

  it('preserves the legacy PF policy and does not apply configured deductions by default', async () => {
    const { service, savedItems } = createHarness();

    const response = await service.calculatePayroll(11, 2026, 'user-id');
    const item = savedItems[0];

    expect(item.incentives).toBe(0);
    expect(item.gross_earnings).toBe(1300);
    expect(item.other_deductions).toBe(0);
    expect(item.total_deductions).toBe(120);
    expect(item.advance_recovery).toBe(0);
    expect(item.pf_deduction).toBe(120);
    expect(item.tds_deduction).toBe(0);
    expect(item.esi_deduction).toBe(0);
    expect(item.net_pay).toBe(1180);
    expect(response.total_gross).toBe(1300);
    expect(response.total_deductions).toBe(120);
    expect(response.total_net_pay).toBe(1180);
  });

  it('recovers the scheduled amount for an ACTIVE advance in its recovery period', async () => {
    const advance = createAdvance({ monthly_recovery_amount: 125.35 });

    const { service, savedItems, savedAllocations } = createHarness(
      undefined,
      [advance],
    );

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

    expect(savedItems[0].other_deductions).toBe(0);
    expect(savedItems[0].total_deductions).toBe(245.35);
    expect(savedItems[0].net_pay).toBe(1054.65);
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

  it('caps recovery after legacy statutory deductions without applying configured deductions', async () => {
    const advance = createAdvance({
      advance_amount: 120,
      monthly_recovery_amount: 120,
      outstanding_balance: 120,
      number_of_instalments: 1,
    });

    const { service, employee, savedItems } = createHarness(
      undefined,
      [advance],
    );

    employee.basic_salary = 100;
    employee.hra = 0;
    employee.allowances = 0;
    employee.incentives = 0;
    employee.deductions = 40;

    await service.calculatePayroll(11, 2026, 'user-id');

    expect(savedItems[0].advance_recovery).toBe(88);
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

    const { service, savedItems, savedAllocations } = createHarness(
      undefined,
      [newer, oldest],
    );

    await service.calculatePayroll(11, 2026, 'user-id');

    expect(savedItems[0].advance_recovery).toBe(1180);
    expect(savedAllocations).toHaveLength(2);

    expect(
      savedAllocations.map((allocation) => [
        allocation.employee_salary_advance_id,
        allocation.amount,
      ]),
    ).toEqual([
      ['oldest', 800],
      ['newer', 380],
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

    const { service, employee, savedItems } = createHarness(
      undefined,
      [advance],
    );

    employee.basic_salary = 0.1;
    employee.hra = 0.2;
    employee.allowances = 0;
    employee.incentives = 0;
    employee.deductions = 0.1;

    await service.calculatePayroll(11, 2026, 'user-id');

    expect(savedItems[0].gross_earnings).toBe(0.3);
    expect(savedItems[0].advance_recovery).toBe(0.29);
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
    function createPostingHarness(options: {
      allocationAmount?: number;
      advanceAmount?: number;
      outstandingBalance?: number;
      monthlyRecoveryAmount?: number;
      failPayrollRunSave?: boolean;
    } = {}) {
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
      );

      expect(journalEntriesByKey.size).toBe(1);
      expect(auditService.log).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 'user-id',
          action: 'POST_PAYROLL',
          entity_type: 'PAYROLL_RUN',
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
      const { service, advance, run, accountingService } =
        createPostingHarness({
          allocationAmount: 125.35,
          monthlyRecoveryAmount: 125.34,
        });

      await expect(service.postPayroll(run.id, 'user-id')).rejects.toThrow(
        'Salary advance allocations exceed its monthly recovery amount',
      );

      expect(accountingService.postJournalEntry).not.toHaveBeenCalled();
      expect(advance.recovered_amount).toBe(0);
      expect(advance.outstanding_balance).toBe(1000);
    });

    it('rejects recovery above combined available net pay before posting', async () => {
      const {
        service,
        advance,
        run,
        item,
        savedItems,
        accountingService,
      } = createPostingHarness();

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
      const {
        service,
        advance,
        run,
        item,
        savedItems,
        accountingService,
      } = createPostingHarness({ allocationAmount: 125.35 });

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
      const {
        service,
        advance,
        run,
        accountingService,
      } = createPostingHarness();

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

      expect(rejection?.reason).toBeInstanceOf(BadRequestException);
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

    await expect(
      service.calculatePayroll(11, 2026, 'user-id'),
    ).rejects.toThrow('simulated payroll run save failure');

    expect(savedItems).toHaveLength(0);
    expect(savedAllocations).toHaveLength(0);
    expect(advance.recovered_amount).toBe(0);
    expect(advance.outstanding_balance).toBe(1000);
  });

  it('rejects recalculation when the existing run is not DRAFT', async () => {
    const { service, dataSource, employeeRepository } = createHarness({
      id: 'run-id',
      status: PayrollStatus.POSTED,
    });

    await expect(
      service.calculatePayroll(11, 2026, 'user-id'),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(employeeRepository.find).not.toHaveBeenCalled();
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
        entity_type: 'PAYROLL_RUN',
        entity_id: 'run-id',
        old_values: {
          status: PayrollStatus.CALCULATED,
        },
        new_values: expect.objectContaining({
          status: PayrollStatus.APPROVED,
          approved_by: 'user-id',
          approved_at: expect.any(String),
        }),
      }),
      manager,
    );
  });
});

});
