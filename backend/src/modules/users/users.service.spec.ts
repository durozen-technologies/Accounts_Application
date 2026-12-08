import { describe, expect, it, vi } from 'vitest';
import { UsersService } from './users.service';
import { Role } from '../../shared/enums/role.enum';
import { ReversalPage } from '../../shared/enums/reversal-page.enum';

describe('UsersService authentication projections', () => {
  it('does not select optional user columns during authentication lookups', async () => {
    const repository = {
      findOne: vi.fn().mockResolvedValue(null),
    };
    const service = new UsersService(
      repository as any,
      {} as any,
      {} as any,
    );

    await service.findByEmailForAuthentication('user@example.com');
    await service.findByIdForAuthentication('user-id');

    expect(repository.findOne).toHaveBeenCalledTimes(2);
    for (const call of repository.findOne.mock.calls) {
      expect(call[0].select).not.toContain(
        'reversal_page_permissions',
      );
      expect(call[0].select).toContain('token_version');
    }
  });
});

describe('UsersService reversal permissions', () => {
  it('persists Accountant payroll reversal permission changes and audits each change', async () => {
    const accountant = {
      id: 'accountant-id',
      role: Role.ACCOUNTANT,
      reversal_page_permissions: Object.fromEntries(
        Object.values(ReversalPage).map((page) => [page, false]),
      ),
    };
    const manager = {
      findOne: vi.fn(async () => accountant),
      save: vi.fn(async (_entity, user) => user),
    };
    const userRepository = {
      manager: {
        transaction: vi.fn(async (callback) => callback(manager)),
      },
      query: vi.fn(),
    };
    const auditService = { log: vi.fn(async () => undefined) };
    const notificationsService = {
      createNotification: vi.fn(async () => undefined),
    };
    const service = new UsersService(
      userRepository as any,
      auditService as any,
      notificationsService as any,
    );

    const permissions = Object.fromEntries(
      Object.values(ReversalPage).map((page) => [page, false]),
    ) as Record<ReversalPage, boolean>;
    permissions[ReversalPage.EMPLOYEE_PAYROLL] = true;
    await service.updateReversalPagePermissions(
      accountant.id,
      permissions,
      'ceo-id',
      undefined,
      { name: 'CEO Administrator', role: 'CEO' },
    );

    expect(manager.save).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        reversal_page_permissions: expect.objectContaining({
          EMPLOYEE_PAYROLL: true,
        }),
      }),
    );
    expect(auditService.log).toHaveBeenLastCalledWith(
      expect.objectContaining({
        user_id: 'ceo-id',
        action: 'ENABLE_EMPLOYEE_PAYROLL_REVERSAL_PERMISSION',
        entity_type: 'EMPLOYEE_PAYROLL',
        entity_id: accountant.id,
        new_values: expect.objectContaining({
          page: ReversalPage.EMPLOYEE_PAYROLL,
          permitted: true,
          user_name: 'CEO Administrator',
          user_role: 'CEO',
          operation_result: 'SUCCESS',
        }),
      }),
      manager,
    );
    expect(notificationsService.createNotification).toHaveBeenLastCalledWith(
      expect.objectContaining({
        user_id: accountant.id,
        message: expect.stringContaining('Employee Payroll'),
      }),
    );

    permissions[ReversalPage.EMPLOYEE_PAYROLL] = false;
    await service.updateReversalPagePermissions(
      accountant.id,
      permissions,
      'ceo-id',
    );
    expect(manager.save).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        reversal_page_permissions: expect.objectContaining({
          EMPLOYEE_PAYROLL: false,
        }),
      }),
    );
    expect(auditService.log).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: 'DISABLE_EMPLOYEE_PAYROLL_REVERSAL_PERMISSION',
        entity_type: 'EMPLOYEE_PAYROLL',
        new_values: expect.objectContaining({
          page: ReversalPage.EMPLOYEE_PAYROLL,
          permitted: false,
        }),
      }),
      manager,
    );
  });

  it('loads current reversal permissions for authenticated users', async () => {
    const permissions = { [ReversalPage.EMPLOYEE_PAYROLL]: true };
    const userRepository = {
      query: vi.fn(async () => [{ reversal_page_permissions: permissions }]),
    };
    const service = new UsersService(
      userRepository as any,
      {} as any,
      {} as any,
    );

    await expect(
      service.getReversalPagePermissions('accountant-id'),
    ).resolves.toEqual(permissions);
    expect(userRepository.query).toHaveBeenCalledWith(
      'SELECT reversal_page_permissions FROM "users" WHERE id = $1',
      ['accountant-id'],
    );
  });
});
