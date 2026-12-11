import { ForbiddenException, RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { Employee } from './entities/employee.entity';
import { EmployeesService } from './employees.service';
import { EmployeesController } from './employees.controller';
import { EmployeeStatus } from '../../shared/enums/employee-status.enum';
import { Role } from '../../shared/enums/role.enum';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';

const salaryFields = {
  basic_salary: 50000,
  hra: 20000,
  allowances: 10000,
  incentives: 2500,
  deductions: 500,
};

function createController() {
  const employee = Object.assign(new Employee(), {
    id: 'employee-id',
    employee_code: 'EMP-0001',
    employee_id: 'STAFF-001',
    name: 'Test Employee',
    department: 'Engineering',
    designation: 'Engineer',
    joining_date: new Date('2026-01-15'),
    status: EmployeeStatus.ACTIVE,
    ...salaryFields,
    pan: 'PAN-SENSITIVE',
    uan: 'UAN-SENSITIVE',
    esi_number: 'ESI-SENSITIVE',
    bank_name: 'Sensitive Bank',
    bank_account_number: 'ACCOUNT-SENSITIVE',
    bank_ifsc: 'IFSC-SENSITIVE',
  });
  const employeesService = {
    create: vi.fn().mockResolvedValue(employee),
    update: vi.fn().mockResolvedValue(employee),
    findEmploymentHistory: vi.fn().mockResolvedValue({
      employee_id: employee.id,
      inactive_periods: [],
    }),
    resolveEmploymentHistory: vi.fn().mockResolvedValue({
      employee_id: employee.id,
      inactive_periods: [],
    }),
    updateEmploymentStatus: vi.fn().mockResolvedValue(employee),
    findSensitiveDetailsById: vi.fn().mockResolvedValue({
      pan: 'PAN-SENSITIVE',
      uan: 'UAN-SENSITIVE',
      esi_number: 'ESI-SENSITIVE',
      bank_name: 'Sensitive Bank',
      bank_account_number: 'ACCOUNT-SENSITIVE',
      bank_ifsc: 'IFSC-SENSITIVE',
    }),
  } as unknown as EmployeesService;

  return {
    controller: new EmployeesController(employeesService),
    employeesService,
  };
}

function expectSafeSalaryResponse(response: object): void {
  expect(response).toMatchObject(salaryFields);
  for (const field of [
    'pan',
    'uan',
    'esi_number',
    'bank_name',
    'bank_account_number',
    'bank_ifsc',
  ]) {
    expect(response).not.toHaveProperty(field);
  }
}

describe('EmployeesController salary response mapping', () => {
  it('includes all salary components and excludes sensitive fields on create', async () => {
    const { controller, employeesService } = createController();

    const response = await controller.create(
      { id: 'actor-user-id' },
      {
        name: 'Test Employee',
        employee_id: 'STAFF-001',
        department: 'Engineering',
        designation: 'Engineer',
        joining_date: '2026-01-15',
        status: EmployeeStatus.ACTIVE,
      },
    );

    expectSafeSalaryResponse(response);
    expect(response).toHaveProperty('employee_id', 'STAFF-001');
    expect(employeesService.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Test Employee' }),
      'actor-user-id',
    );
  });

  it('includes all salary components and excludes sensitive fields on update', async () => {
    const { controller, employeesService } = createController();

    const response = await controller.update(
      { id: 'actor-user-id' },
      'employee-id',
      {
        incentives: 2500,
        deductions: 500,
      },
    );

    expectSafeSalaryResponse(response);
    expect(employeesService.update).toHaveBeenCalledWith(
      'employee-id',
      expect.objectContaining({ incentives: 2500 }),
      'actor-user-id',
    );
  });

  it('returns full sensitive details only from the dedicated endpoint', async () => {
    const { controller, employeesService } = createController();

    const response = await controller.findSensitiveDetails(
      'employee-id',
      { id: 'actor-user-id' },
    );

    expect(response).toEqual({
      pan: 'PAN-SENSITIVE',
      uan: 'UAN-SENSITIVE',
      esi_number: 'ESI-SENSITIVE',
      bank_name: 'Sensitive Bank',
      bank_account_number: 'ACCOUNT-SENSITIVE',
      bank_ifsc: 'IFSC-SENSITIVE',
    });
    expect(employeesService.findSensitiveDetailsById).toHaveBeenCalledWith(
      'employee-id',
      'actor-user-id',
    );
  });
});

describe('EmployeesController sensitive details authorization', () => {
  const handler = EmployeesController.prototype.findSensitiveDetails;
  const reflector = new Reflector();
  const guard = new RolesGuard(reflector);

  function executionContext(role?: string) {
    return {
      getHandler: () => handler,
      getClass: () => EmployeesController,
      switchToHttp: () => ({
        getRequest: () => ({
          user: role ? { role } : undefined,
        }),
      }),
    } as never;
  }

  it('registers the dedicated GET route behind JWT and CEO/ACCOUNTANT guards', () => {
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(
      ':id/sensitive-details',
    );
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata(GUARDS_METADATA, EmployeesController)).toEqual([
      JwtAuthGuard,
      RolesGuard,
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, EmployeesController)).toEqual([
      Role.CEO,
      Role.ACCOUNTANT,
    ]);
  });

  describe('EmployeesController employment history authorization', () => {
    it('uses the guarded employee API for history and status actions', () => {
      const statusHandler = EmployeesController.prototype.updateEmploymentStatus;
      const historyHandler = EmployeesController.prototype.resolveEmploymentHistory;
      const reflector = new Reflector();

      expect(Reflect.getMetadata(PATH_METADATA, statusHandler)).toBe(
        ':id/employment-status',
      );
      expect(Reflect.getMetadata(METHOD_METADATA, statusHandler)).toBe(
        RequestMethod.PUT,
      );
      expect(Reflect.getMetadata(PATH_METADATA, historyHandler)).toBe(
        ':id/employment-history/resolve',
      );
      expect(Reflect.getMetadata(METHOD_METADATA, historyHandler)).toBe(
        RequestMethod.POST,
      );
      expect(reflector.get(ROLES_KEY, EmployeesController)).toEqual([
        Role.CEO,
        Role.ACCOUNTANT,
      ]);
      expect(Reflect.getMetadata(GUARDS_METADATA, EmployeesController)).toEqual([
        JwtAuthGuard,
        RolesGuard,
      ]);
    });

    it('passes the authenticated actor to employment history mutations', async () => {
      const { controller, employeesService } = createController();
      const dto = {
        status: EmployeeStatus.INACTIVE,
        inactive_from_date: '2026-02-01',
        inactive_type: 'UNPAID',
        reason: 'Leave',
      };

      await controller.updateEmploymentStatus(
        { id: 'actor-user-id' },
        'employee-id',
        dto,
      );

      expect(employeesService.updateEmploymentStatus).toHaveBeenCalledWith(
        'employee-id',
        dto,
        'actor-user-id',
      );
    });
  });

  it.each([Role.CEO, Role.ACCOUNTANT])(
    'allows %s to pass the sensitive-details role guard',
    (role) => {
      expect(guard.canActivate(executionContext(role))).toBe(true);
    },
  );

  it('returns HTTP 403 for other or missing roles', () => {
    expect(() => guard.canActivate(executionContext('ADMIN'))).toThrow(
      ForbiddenException,
    );
    expect(() => guard.canActivate(executionContext())).toThrow(
      ForbiddenException,
    );
  });
});
