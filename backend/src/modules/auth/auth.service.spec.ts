import { describe, expect, it, vi } from 'vitest';
import * as bcrypt from 'bcrypt';
import { UnauthorizedException } from '@nestjs/common';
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
