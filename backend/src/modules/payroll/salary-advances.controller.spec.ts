import {
  ExecutionContext,
  ForbiddenException,
  Type,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Role } from '../../shared/enums/role.enum';
import { SalaryAdvancesController } from './salary-advances.controller';

function createContext(
  controller: Type<unknown>,
  user: unknown,
): ExecutionContext {
  const handler = () => undefined;
  return {
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as ExecutionContext;
}

describe('SalaryAdvancesController authorization', () => {
  const guard = new RolesGuard(new Reflector());

  it('restricts the controller to CEO and Accountant', () => {
    expect(
      Reflect.getMetadata(ROLES_KEY, SalaryAdvancesController),
    ).toEqual([Role.CEO, Role.ACCOUNTANT]);
  });

  it.each([Role.CEO, Role.ACCOUNTANT])('allows %s', (role) => {
    expect(
      guard.canActivate(createContext(SalaryAdvancesController, { role })),
    ).toBe(true);
  });

  it('denies users without an allowed role', () => {
    expect(() =>
      guard.canActivate(
        createContext(SalaryAdvancesController, { role: 'OTHER' }),
      ),
    ).toThrow(ForbiddenException);
  });
});
