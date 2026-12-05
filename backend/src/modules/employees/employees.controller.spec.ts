import { describe, expect, it, vi } from 'vitest';
import { Employee } from './entities/employee.entity';
import { EmployeesService } from './employees.service';
import { EmployeesController } from './employees.controller';
import { EmployeeStatus } from '../../shared/enums/employee-status.enum';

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
        department: 'Engineering',
        designation: 'Engineer',
        joining_date: '2026-01-15',
        status: EmployeeStatus.ACTIVE,
      },
    );

    expectSafeSalaryResponse(response);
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
});
