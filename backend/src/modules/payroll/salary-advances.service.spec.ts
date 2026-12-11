
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { Employee } from '../employees/entities/employee.entity';
import { EmployeeStatus } from '../../shared/enums/employee-status.enum';
import {
  CreateSalaryAdvanceDto,
  MAX_SUPPORTED_AMOUNT,
} from './dto/create-salary-advance.dto';
import { EmployeeSalaryAdvance } from './entities/employee-salary-advance.entity';
import { SalaryAdvanceStatus } from './salary-advance-status.enum';
import { SalaryAdvancesService } from './salary-advances.service';

const employeeId = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11';
const advanceId = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a12';

function validDto(
  overrides: Partial<CreateSalaryAdvanceDto> = {},
): CreateSalaryAdvanceDto {
  return {
    employee_id: employeeId,
    advance_amount: 1000,
    reason: 'Emergency expense',
    request_date: '2026-11-27',
    recovery_start_month: '2026-12',
    monthly_recovery_amount: 350,
    number_of_instalments: 3,
    ...overrides,
  };
}

function createHarness(initialStatus = SalaryAdvanceStatus.PENDING_APPROVAL) {
  const employee = Object.assign(new Employee(), {
    id: employeeId,
    employee_code: 'EMP-0001',
    employee_id: 'STAFF-001',
    name: 'Test Employee',
    department: 'Engineering',
    designation: 'Engineer',
    status: EmployeeStatus.ACTIVE,
    bank_account_number: 'SENSITIVE',
  });

  let saved: EmployeeSalaryAdvance | null = null;

  const transitionQueryBuilder = {
    where: vi.fn().mockReturnThis(),
    setLock: vi.fn().mockReturnThis(),
    getOne: vi.fn(async () => saved),
  };

  const transactionManager = {
    createQueryBuilder: vi.fn(
      (
        _entity: typeof EmployeeSalaryAdvance,
        _alias: string,
      ) => transitionQueryBuilder,
    ),
    create: vi.fn(
      (
        _entity: typeof EmployeeSalaryAdvance,
        values: Partial<EmployeeSalaryAdvance>,
      ) => Object.assign(new EmployeeSalaryAdvance(), values),
    ),
    findOne: vi.fn(
      async (
        entity: typeof Employee | typeof EmployeeSalaryAdvance,
        options: { where: { id?: string; employee_id?: string; status?: SalaryAdvanceStatus }; lock?: { mode: string } },
      ) => {
        if (entity === Employee) {
          return options.where.id === employeeId ? employee : null;
        }
        if (
          entity === EmployeeSalaryAdvance &&
          saved &&
          saved.status === SalaryAdvanceStatus.PENDING_APPROVAL
        ) {
          return saved;
        }
        return null;
      },
    ),
    save: vi.fn(async (advance: EmployeeSalaryAdvance) => {
      if (!advance.id) advance.id = advanceId;
      advance.employee = employee;
      saved = advance;
      return advance;
    }),
  };

  let transactionTail: Promise<void> = Promise.resolve();

  const dataSource = {
    transaction: vi.fn(
      <T>(callback: (manager: typeof transactionManager) => Promise<T>) => {
        const result = transactionTail.then(async () => {
          const previous = saved
            ? Object.assign(new EmployeeSalaryAdvance(), saved)
            : null;
          try {
            return await callback(transactionManager);
          } catch (error) {
            saved = previous;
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

  const advanceRepository = {
    create: vi.fn((values: Partial<EmployeeSalaryAdvance>) =>
      Object.assign(new EmployeeSalaryAdvance(), values),
    ),
    save: vi.fn(async (advance: EmployeeSalaryAdvance) => {
      advance.id = advanceId;
      advance.employee = employee;
      saved = advance;
      return advance;
    }),
    find: vi.fn(async () => (saved ? [saved] : [])),
    findOne: vi.fn(
      async ({ where }: { where: { id: string } }) =>
        saved && saved.id === where.id ? saved : null,
    ),
  };

  const auditService = {
    log: vi.fn(async () => ({ id: 'audit-log-id' })),
  };
  const notificationsService = {
    notifyOtherRoleSafely: vi.fn().mockResolvedValue(undefined),
  };
  const service = new SalaryAdvancesService(
    advanceRepository as never,
    dataSource as never,
    notificationsService as never,
    auditService as never,
  );

  const createSavedAgreement = () => {
    saved = Object.assign(new EmployeeSalaryAdvance(), {
      id: advanceId,
      employee_id: employeeId,
      employee,
      advance_amount: 1000,
      reason: 'Emergency expense',
      request_date: new Date('2026-11-27T00:00:00.000Z'),
      recovery_start_month: '2026-12',
      monthly_recovery_amount: 350,
      number_of_instalments: 3,
      expected_final_recovery_month: '2027-02',
      recovered_amount: 0,
      outstanding_balance: 1000,
      status: initialStatus,
    });
  };

  return {
    service,
    employee,
    advanceRepository,
    dataSource,
    transactionManager,
    auditService,
    notificationsService,
    transitionQueryBuilder,
    getSaved: () => saved,
    createSavedAgreement,
  };
}

async function expectOneConflict(results: PromiseSettledResult<unknown>[]) {
  expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);

  const failure = results.find(
    (result): result is PromiseRejectedResult => result.status === 'rejected',
  );

  expect(failure?.reason).toBeInstanceOf(ConflictException);
}

describe('SalaryAdvancesService', () => {
  it('creates a pending agreement with derived final month and initial balances', async () => {
    const { service, transactionManager, auditService } = createHarness();

    const result = await service.create(
      validDto({ reason: '  Emergency expense  ' }),
      'requester-id',
      { name: 'Accountant', role: 'ACCOUNTANT' },
    );

    expect(result.status).toBe(SalaryAdvanceStatus.PENDING_APPROVAL);
    expect(result.expected_final_recovery_month).toBe('2027-02');
    expect(result.final_instalment_amount).toBe('300.00');
    expect(result.recovered_amount).toBe('0.00');
    expect(result.outstanding_balance).toBe('1000.00');
    expect(result.employee).toMatchObject({
      id: employeeId,
      employee_code: 'EMP-0001',
      employee_id: 'STAFF-001',
    });
    expect(result.employee).not.toHaveProperty('bank_account_number');
    expect(result.reason).toBe('Emergency expense');
    expect(transactionManager.save).toHaveBeenCalledOnce();
    expect(transactionManager.findOne).toHaveBeenCalledWith(Employee, {
      where: { id: employeeId },
      lock: { mode: 'pessimistic_write' },
    });
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'requester-id',
        action: 'CREATE_SALARY_ADVANCE',
        entity_type: 'EMPLOYEE_PAYROLL',
        entity_id: result.id,
        new_values: expect.objectContaining({
          payroll_period: '2026-12',
          user_name: 'Accountant',
          user_role: 'ACCOUNTANT',
          operation_result: 'SUCCESS',
        }),
      }),
      transactionManager,
    );
    const auditPayload = JSON.stringify(auditService.log.mock.calls[0]?.[0]);
    expect(auditPayload).not.toContain('Emergency expense');
    expect(auditPayload).not.toContain('1000');
  });

  it.each([
    EmployeeStatus.INACTIVE,
    EmployeeStatus.TERMINATED,
  ])('rejects salary advance creation for %s employees', async (status) => {
    const { service, employee, transactionManager } = createHarness();

    employee.status = status;

    await expect(service.create(validDto())).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(transactionManager.save).not.toHaveBeenCalled();
  });

  it('rolls back a salary advance when its audit record fails', async () => {
    const { service, auditService, getSaved, notificationsService } =
      createHarness();
    auditService.log.mockRejectedValueOnce(new Error('audit unavailable'));

    await expect(
      service.create(validDto(), 'requester-id'),
    ).rejects.toThrow('audit unavailable');

    expect(getSaved()).toBeNull();
    expect(notificationsService.notifyOtherRoleSafely).not.toHaveBeenCalled();
  });

  it('rejects inconsistent instalments and monthly recovery above the balance', async () => {
    const { service, transactionManager } = createHarness();

    await expect(
      service.create(
        validDto({ monthly_recovery_amount: 400, number_of_instalments: 2 }),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.create(
        validDto({ monthly_recovery_amount: 1100, number_of_instalments: 1 }),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(transactionManager.save).not.toHaveBeenCalled();
  });

  it.each([
    ['invalid calendar date', { request_date: '2026-02-30' }],
    ['future date', { request_date: '9999-12-31' }],
    ['same-month recovery', { recovery_start_month: '2026-11' }],
    ['earlier recovery month', { recovery_start_month: '2026-10' }],
  ])('rejects %s', async (_title, overrides) => {
    const { service, transactionManager } = createHarness();

    await expect(service.create(validDto(overrides))).rejects.toBeInstanceOf(
      BadRequestException,
    );

    expect(transactionManager.save).not.toHaveBeenCalled();
  });

  it.each(['', '    ', 'abcd', 'x'.repeat(501)])(
    'rejects reason text outside 5 to 500 trimmed characters',
    async (reason) => {
      const { service, transactionManager } = createHarness();

      await expect(
        service.create(validDto({ reason })),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(transactionManager.save).not.toHaveBeenCalled();
    },
  );

  it.each([
    {
      title: 'single instalment',
      amount: 500,
      monthly: 500,
      count: 1,
      start: '2026-01',
      requestDate: '2025-12-15',
      finalMonth: '2026-01',
      finalAmount: 500,
    },
    {
      title: 'exact division',
      amount: 1000,
      monthly: 250,
      count: 4,
      start: '2026-02',
      requestDate: '2026-01-15',
      finalMonth: '2026-05',
      finalAmount: 250,
    },
    {
      title: 'partial final instalment at year boundary',
      amount: 1000,
      monthly: 350,
      count: 3,
      start: '2026-12',
      requestDate: '2026-11-15',
      finalMonth: '2027-02',
      finalAmount: 300,
    },
  ])('calculates $title correctly', async (scenario) => {
    const { service } = createHarness();

    const result = await service.create(
      validDto({
        advance_amount: scenario.amount,
        monthly_recovery_amount: scenario.monthly,
        number_of_instalments: scenario.count,
        recovery_start_month: scenario.start,
        request_date: scenario.requestDate,
      }),
    );

    expect(result.expected_final_recovery_month).toBe(scenario.finalMonth);
    expect(result.final_instalment_amount).toBe(
      `${scenario.finalAmount.toFixed(2)}`,
    );

    const scheduledCents =
      BigInt(Math.round(scenario.monthly * 100)) *
        BigInt(scenario.count - 1) +
      BigInt(Math.round(Number(result.final_instalment_amount) * 100));

    expect(scheduledCents).toBe(BigInt(Math.round(scenario.amount * 100)));
  });

  it('rejects amounts outside the safe limit and refuses rounding', async () => {
    const { service } = createHarness();

    await expect(
      service.create(
        validDto({
          advance_amount: MAX_SUPPORTED_AMOUNT + 1,
          monthly_recovery_amount: MAX_SUPPORTED_AMOUNT + 1,
          number_of_instalments: 1,
        }),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.create(
        validDto({
          advance_amount: 100.001,
          monthly_recovery_amount: 100.001,
          number_of_instalments: 1,
        }),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects creation for an unknown employee', async () => {
    const { service, transactionManager } = createHarness();

    await expect(
      service.create(
        validDto({
          employee_id: 'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
        }),
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(transactionManager.save).not.toHaveBeenCalled();
  });

  it('rejects a malformed employee ID before querying the database', async () => {
    const { service, transactionManager } = createHarness();

    await expect(
      service.create(validDto({ employee_id: 'not-a-uuid' })),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(transactionManager.findOne).not.toHaveBeenCalled();
    expect(transactionManager.save).not.toHaveBeenCalled();
  });

  it('records approver identity and time and rejects concurrent duplicate approvals', async () => {
    const {
      service,
      createSavedAgreement,
      getSaved,
      dataSource,
      transactionManager,
      transitionQueryBuilder,
      auditService,
    } = createHarness();

    createSavedAgreement();

    const results = await Promise.allSettled([
      service.approve(advanceId, 'approver-id', {
        name: 'CEO Administrator',
        role: 'CEO',
      }),
      service.approve(advanceId, 'other-approver'),
    ]);

    await expectOneConflict(results);

    expect(getSaved()?.status).toBe(SalaryAdvanceStatus.APPROVED);
    expect(getSaved()?.approved_by_id).toBe('approver-id');
    expect(getSaved()?.approved_at).toBeInstanceOf(Date);
    expect(dataSource.transaction).toHaveBeenCalledTimes(2);

    expect(transactionManager.createQueryBuilder).toHaveBeenCalledWith(
      EmployeeSalaryAdvance,
      'advance',
    );

    expect(transitionQueryBuilder.where).toHaveBeenCalledWith(
      'advance.id = :id',
      { id: advanceId },
    );

    expect(transitionQueryBuilder.setLock).toHaveBeenCalledWith(
      'pessimistic_write',
      undefined,
      ['advance'],
    );

    expect(transactionManager.findOne).toHaveBeenCalledWith(Employee, {
      where: { id: employeeId },
    });

    expect(getSaved()?.advance_amount).toBe(1000);
    expect(auditService.log).toHaveBeenCalledOnce();
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'APPROVE_SALARY_ADVANCE',
        entity_type: 'EMPLOYEE_PAYROLL',
        entity_id: advanceId,
        old_values: { status: SalaryAdvanceStatus.PENDING_APPROVAL },
        new_values: expect.objectContaining({
          status: SalaryAdvanceStatus.APPROVED,
          user_name: 'CEO Administrator',
          user_role: 'CEO',
          operation_result: 'SUCCESS',
        }),
      }),
      transactionManager,
    );
  });

  it('records rejector identity and time and rejects concurrent duplicate rejections', async () => {
    const {
      service,
      createSavedAgreement,
      getSaved,
      auditService,
      transactionManager,
    } = createHarness();

    createSavedAgreement();

    const results = await Promise.allSettled([
      service.reject(advanceId, 'rejector-id'),
      service.reject(advanceId, 'other-rejector'),
    ]);

    await expectOneConflict(results);

    expect(getSaved()?.status).toBe(SalaryAdvanceStatus.REJECTED);
    expect(getSaved()?.rejected_by_id).toBe('rejector-id');
    expect(getSaved()?.rejected_at).toBeInstanceOf(Date);
    expect(auditService.log).toHaveBeenCalledOnce();
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'REJECT_SALARY_ADVANCE',
        old_values: { status: SalaryAdvanceStatus.PENDING_APPROVAL },
        new_values: expect.objectContaining({
          status: SalaryAdvanceStatus.REJECTED,
        }),
      }),
      transactionManager,
    );
  });

  it('rejects concurrent duplicate activation, cancellation, and completion', async () => {
    const approvedHarness = createHarness(SalaryAdvanceStatus.APPROVED);
    approvedHarness.createSavedAgreement();

    await expectOneConflict(
      await Promise.allSettled([
        approvedHarness.service.activate(advanceId),
        approvedHarness.service.activate(advanceId),
      ]),
    );

    expect(approvedHarness.getSaved()?.status).toBe(SalaryAdvanceStatus.ACTIVE);
    expect(approvedHarness.auditService.log).toHaveBeenCalledOnce();
    expect(approvedHarness.auditService.log.mock.calls[0]?.[0]).toMatchObject({
      action: 'ACTIVATE_SALARY_ADVANCE',
    });

    const pendingHarness = createHarness();
    pendingHarness.createSavedAgreement();

    await expectOneConflict(
      await Promise.allSettled([
        pendingHarness.service.cancel(advanceId),
        pendingHarness.service.cancel(advanceId),
      ]),
    );

    expect(pendingHarness.getSaved()?.status).toBe(SalaryAdvanceStatus.CANCELLED);
    expect(pendingHarness.auditService.log).toHaveBeenCalledOnce();
    expect(pendingHarness.auditService.log.mock.calls[0]?.[0]).toMatchObject({
      action: 'CANCEL_SALARY_ADVANCE',
    });

    const activeHarness = createHarness(SalaryAdvanceStatus.ACTIVE);
    activeHarness.createSavedAgreement();

    const activeAgreement = activeHarness.getSaved();
    if (activeAgreement) activeAgreement.outstanding_balance = 0;

    await expectOneConflict(
      await Promise.allSettled([
        activeHarness.service.complete(advanceId),
        activeHarness.service.complete(advanceId),
      ]),
    );

    expect(activeHarness.getSaved()?.status).toBe(SalaryAdvanceStatus.COMPLETED);
    expect(activeHarness.auditService.log).toHaveBeenCalledOnce();
    expect(activeHarness.auditService.log.mock.calls[0]?.[0]).toMatchObject({
      action: 'COMPLETE_SALARY_ADVANCE',
    });
  });
});
