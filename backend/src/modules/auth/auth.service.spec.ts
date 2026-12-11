import { describe, expect, it, vi } from 'vitest';
import * as bcrypt from 'bcrypt';
import {
  BadRequestException,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { Role } from '../../shared/enums/role.enum';
import { UserStatus } from '../../shared/enums/user-status.enum';

describe('AuthService credential validation', () => {
  const makeService = (user: any) => {
    const usersService = {
      findByEmailForAuthentication: vi
        .fn()
        .mockResolvedValue(user),
    };
    const auditService = { log: vi.fn() };
    const loginLockService = {
      recordFailedLogin: vi.fn().mockResolvedValue({ locked: false }),
      createLockedException: vi.fn(),
      recordSuccessfulLogin: vi.fn(),
    };
    const service = new AuthService(
      usersService as any,
      {} as any,
      auditService as any,
      {} as any,
      {} as any,
      loginLockService as any,
    );
    return { service, usersService, auditService, loginLockService };
  };

  it('retrieves password_hash and accepts a matching password', async () => {
    const passwordHash = await bcrypt.hash('Admin@123', 4);
    const { service, usersService } = makeService({
      id: 'user-id',
      name: 'CEO Administrator',
      email: 'admin@durozen.com',
      password_hash: passwordHash,
      role: Role.CEO,
      status: UserStatus.ACTIVE,
      token_version: 0,
    });

    await expect(
      service.validateUser(' Admin@DUROZEN.COM ', 'Admin@123'),
    ).resolves.toMatchObject({
      id: 'user-id',
      email: 'admin@durozen.com',
      role: Role.CEO,
    });
    expect(usersService.findByEmailForAuthentication).toHaveBeenCalledWith(
      'admin@durozen.com',
    );
  });

  it('rejects a non-matching password', async () => {
    const passwordHash = await bcrypt.hash('Admin@123', 4);
    const { service, loginLockService } = makeService({
      id: 'user-id',
      name: 'CEO Administrator',
      email: 'admin@durozen.com',
      password_hash: passwordHash,
      role: Role.CEO,
      status: UserStatus.ACTIVE,
      token_version: 0,
    });

    await expect(
      service.validateUser('admin@durozen.com', 'wrong-password', '127.0.0.1'),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(loginLockService.recordFailedLogin).toHaveBeenCalledWith(
      '127.0.0.1',
      'admin@durozen.com',
      'INVALID_PASSWORD',
      'user-id',
    );
  });

  it('rejects inactive user accounts with an explicit deactivation message', async () => {
    const passwordHash = await bcrypt.hash('Accountant@123', 4);
    const { service, loginLockService } = makeService({
      id: 'acc-id',
      name: 'Accountant User',
      email: 'accountant@durozen.com',
      password_hash: passwordHash,
      role: Role.ACCOUNTANT,
      status: UserStatus.INACTIVE,
      token_version: 0,
    });

    await expect(
      service.validateUser('accountant@durozen.com', 'Accountant@123', '127.0.0.1'),
    ).rejects.toThrow('Your account is deactivated');
    expect(loginLockService.recordFailedLogin).toHaveBeenCalledWith(
      '127.0.0.1',
      'accountant@durozen.com',
      'ACCOUNT_DEACTIVATED',
      'acc-id',
    );
  });
});

describe('AuthService current password verification', () => {
  it('returns HTTP 400 without changing the hash for an incorrect current password', async () => {
    let storedPasswordHash = await bcrypt.hash('Admin@123', 4);
    const user = {
      id: 'ceo-id',
      name: 'CEO Administrator',
      email: 'admin@durozen.com',
      role: Role.CEO,
      status: UserStatus.ACTIVE,
      get password_hash() {
        return storedPasswordHash;
      },
    };
    const updatePassword = vi.fn(
      async (_userId: string, passwordHash: string) => {
        storedPasswordHash = passwordHash;
      },
    );
    const usersService = {
      findByIdForAuthentication: vi.fn().mockResolvedValue(user),
      findByEmailForAuthentication: vi.fn().mockResolvedValue(user),
      updatePasswordAndIncrementTokenVersion: updatePassword,
    };
    const auditService = { log: vi.fn() };
    const loginLockService = {
      recordFailedLogin: vi.fn().mockResolvedValue({ locked: false }),
      createLockedException: vi.fn(),
      recordSuccessfulLogin: vi.fn(),
    };
    const sessionRepository = {
      update: vi.fn().mockResolvedValue({ affected: 1 }),
    };
    const service = new AuthService(
      usersService as any,
      {} as any,
      auditService as any,
      {} as any,
      {} as any,
      loginLockService as any,
      sessionRepository as any,
    );

    let error: unknown;
    try {
      await service.changePassword(
        'ceo-id',
        'Incorrect@123',
        'NewAdmin@456',
        '127.0.0.1',
      );
    } catch (caughtError: unknown) {
      error = caughtError;
    }

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getStatus()).toBe(400);
    expect((error as Error).message).toContain(
      'Current password is incorrect. Please enter your correct current password.',
    );
    expect(updatePassword).not.toHaveBeenCalled();
    expect(sessionRepository.update).not.toHaveBeenCalled();
    expect(auditService.log).not.toHaveBeenCalled();
    await expect(
      bcrypt.compare('Admin@123', storedPasswordHash),
    ).resolves.toBe(true);

    await service.changePassword(
      'ceo-id',
      'Admin@123',
      'NewAdmin@456',
      '127.0.0.1',
    );

    expect(updatePassword).toHaveBeenCalledOnce();
    await expect(
      bcrypt.compare('NewAdmin@456', storedPasswordHash),
    ).resolves.toBe(true);
    await expect(
      bcrypt.compare('Admin@123', storedPasswordHash),
    ).resolves.toBe(false);
    await expect(
      service.validateUser('admin@durozen.com', 'Admin@123', '127.0.0.1'),
    ).rejects.toThrow('Invalid email or password');
    await expect(
      service.validateUser('admin@durozen.com', 'NewAdmin@456', '127.0.0.1'),
    ).resolves.toMatchObject({ id: 'ceo-id' });
  });
});

describe('ReversalPermissionGuard', () => {
  it('allows CEO without loading page permissions and enforces ACCOUNTANT permissions safely', async () => {
    const { ReversalPermissionGuard } = await import('./guards/reversal-permission.guard');
    const { ForbiddenException } = await import('@nestjs/common');
    const { ReversalPage } = await import('../../shared/enums/reversal-page.enum');

    const reflector = {
      getAllAndOverride: vi.fn(() => ReversalPage.JOURNAL_ENTRIES),
    };

    const guardNoDb = new ReversalPermissionGuard(reflector as any);
    await expect(
      guardNoDb.canActivate({
        switchToHttp: () => ({ getRequest: () => ({ user: { id: 'ceo', role: Role.CEO } }) }),
        getHandler: () => ({}),
        getClass: () => ({}),
      } as any),
    ).resolves.toBe(true);

    const dataSourceWithPerms = {
      isInitialized: true,
      query: vi.fn(async () => [{ reversal_page_permissions: { JOURNAL_ENTRIES: true } }]),
    };
    const guardWithDb = new ReversalPermissionGuard(reflector as any, dataSourceWithPerms as any);
    await expect(
      guardWithDb.canActivate({
        switchToHttp: () => ({ getRequest: () => ({ user: { id: 'acc-1', role: Role.ACCOUNTANT } }) }),
        getHandler: () => ({}),
        getClass: () => ({}),
      } as any),
    ).resolves.toBe(true);

    const dataSourceUnmigrated = {
      isInitialized: true,
      query: vi.fn(async () => {
        const err: any = new Error('column does not exist');
        err.code = '42703';
        throw err;
      }),
    };
    const guardUnmigrated = new ReversalPermissionGuard(reflector as any, dataSourceUnmigrated as any);
    await expect(
      guardUnmigrated.canActivate({
        switchToHttp: () => ({ getRequest: () => ({ user: { id: 'acc-1', role: Role.ACCOUNTANT } }) }),
        getHandler: () => ({}),
        getClass: () => ({}),
      } as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it.each([
    {
      page: 'PAYABLES',
      permissions: { PAYABLES: false, EXPENSES: false },
      allowed: false,
    },
    {
      page: 'EXPENSES',
      permissions: { PAYABLES: false, EXPENSES: false },
      allowed: false,
    },
    {
      page: 'PAYABLES',
      permissions: { PAYABLES: true, EXPENSES: false },
      allowed: true,
    },
    {
      page: 'EXPENSES',
      permissions: { PAYABLES: false, EXPENSES: true },
      allowed: true,
    },
    {
      page: 'EXPENSES',
      permissions: { PAYABLES: true, EXPENSES: true },
      allowed: true,
    },
  ])(
    'enforces independent $page reversal permissions',
    async ({ page, permissions, allowed }) => {
      const { ReversalPermissionGuard } = await import('./guards/reversal-permission.guard');
      const { ReversalPage } = await import('../../shared/enums/reversal-page.enum');
      const reflector = {
        getAllAndOverride: vi.fn(() =>
          page === 'PAYABLES'
            ? ReversalPage.PAYABLES
            : ReversalPage.EXPENSES,
        ),
      };
      const guard = new ReversalPermissionGuard(reflector as any, {
        isInitialized: true,
        query: vi.fn(async () => [{ reversal_page_permissions: permissions }]),
      } as any);
      const context = {
        switchToHttp: () => ({
          getRequest: () => ({
            user: { id: 'accountant-id', role: Role.ACCOUNTANT },
          }),
        }),
        getHandler: () => ({}),
        getClass: () => ({}),
      } as any;

      if (allowed) {
        await expect(guard.canActivate(context)).resolves.toBe(true);
      } else {
        await expect(guard.canActivate(context)).rejects.toMatchObject({
          status: 403,
        });
      }
    },
  );

  it('allows and denies Employee Payroll reversal from the persisted permission value', async () => {
    const { ReversalPermissionGuard } = await import('./guards/reversal-permission.guard');
    const { ForbiddenException } = await import('@nestjs/common');
    const { ReversalPage } = await import('../../shared/enums/reversal-page.enum');
    const reflector = {
      getAllAndOverride: vi.fn(() => ReversalPage.EMPLOYEE_PAYROLL),
    };
    const makeContext = () => ({
      switchToHttp: () => ({
        getRequest: () => ({
          user: { id: 'accountant-id', role: Role.ACCOUNTANT },
        }),
      }),
      getHandler: () => ({}),
      getClass: () => ({}),
    }) as any;
    const enabledGuard = new ReversalPermissionGuard(
      reflector as any,
      {
        isInitialized: true,
        query: vi.fn(async () => [
          { reversal_page_permissions: { EMPLOYEE_PAYROLL: true } },
        ]),
      } as any,
    );
    await expect(enabledGuard.canActivate(makeContext())).resolves.toBe(true);

    const disabledGuard = new ReversalPermissionGuard(
      reflector as any,
      {
        isInitialized: true,
        query: vi.fn(async () => [
          { reversal_page_permissions: { EMPLOYEE_PAYROLL: false } },
        ]),
      } as any,
    );
    await expect(
      disabledGuard.canActivate(makeContext()),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
