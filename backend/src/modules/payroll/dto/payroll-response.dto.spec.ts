
import { describe, expect, it } from 'vitest';
import { Employee } from '../../employees/entities/employee.entity';
import { PayrollItem } from '../entities/payroll-item.entity';
import { PayrollRun } from '../entities/payroll-run.entity';
import { SalaryPaymentStatus } from '../../../shared/enums/salary-payment-status.enum';
import {
  toPayrollPayslipItemResponse,
  toPayrollRunResponse,
} from './payroll-response.dto';

const employeeFields = {
  id: 'employee-id',
  employee_code: 'EMP-0001',
  employee_id: 'STAFF-001',
  name: 'Test Employee',
  department: 'Engineering',
  designation: 'Developer',
};

function createSensitiveEmployee(): Employee {
  return Object.assign(new Employee(), {
    ...employeeFields,
    joining_date: new Date('2026-01-15T00:00:00.000Z'),
    pan: 'PAN-SENSITIVE',
    uan: 'UAN-SENSITIVE',
    esi_number: 'ESI-SENSITIVE',
    bank_name: 'Sensitive Bank',
    bank_account_number: 'ACCOUNT-SENSITIVE',
    bank_ifsc: 'IFSC-SENSITIVE',
  });
}

function createPayrollItem(): PayrollItem {
  return Object.assign(new PayrollItem(), {
    id: 'item-id',
    payroll_run_id: 'run-id',
    employee_id: employeeFields.id,
    employee: createSensitiveEmployee(),
    basic: 1000,
    hra: 200,
    allowances: 100,
    incentives: 50,
    gross_earnings: 1350,
    active_days: 19,
    paid_inactive_days: 0,
    unpaid_inactive_days: 11,
    unpaid_salary_deduction: 495,
    other_deductions: 40,
    pf_deduction: 0,
    tds_deduction: 0,
    esi_deduction: 15,
    total_deductions: 40,
    advance_recovery: 25,
    net_pay: 1310,
    payment_status: SalaryPaymentStatus.PENDING,
    payment_date: new Date('2026-12-15T00:00:00.000Z'),
  });
}

describe('Payroll response Employee projections', () => {
  it('maps run Employee relations to only the required safe fields', () => {
    const item = createPayrollItem();
    const run = Object.assign(new PayrollRun(), {
      id: 'run-id',
      payroll_month: 11,
      payroll_year: 2026,
      items: [item],
    });

    const response = toPayrollRunResponse(run);

    expect(response.items[0].employee).toEqual(employeeFields);
    expect(response.items[0].id).toBe(item.id);
    expect(response.items[0].incentives).toBe(50);
    expect(response.items[0].other_deductions).toBe(40);
    expect(response.items[0]).toMatchObject({
      active_days: 19,
      paid_inactive_days: 0,
      unpaid_inactive_days: 11,
      unpaid_salary_deduction: 495,
    });

    // Sensitive employee information must never be exposed.
    expect(response.items[0].employee).not.toHaveProperty('pan');
    expect(response.items[0].employee).not.toHaveProperty('uan');
    expect(response.items[0].employee).not.toHaveProperty('esi_number');
    expect(response.items[0].employee).not.toHaveProperty('bank_name');
    expect(response.items[0].employee).not.toHaveProperty('bank_account_number');
    expect(response.items[0].employee).not.toHaveProperty('bank_ifsc');
  });

  it('maps payslip Employee relations and deduction fields correctly', () => {
    const item = createPayrollItem();

    const response = toPayrollPayslipItemResponse(item, 11, 2026);

    expect(response.employee).toEqual({
      ...employeeFields,
      joining_date: new Date('2026-01-15T00:00:00.000Z'),
    });
    expect(response.month).toBe(11);
    expect(response.year).toBe(2026);
    expect(response.payment_date).toEqual(
      new Date('2026-12-15T00:00:00.000Z'),
    );
    expect(response.incentives).toBe(50);
    expect(response.deductions).toBe(55);
    expect(response.lop_deduction).toBe(495);
    expect(response.active_days).toBe(19);
    expect(response.paid_inactive_days).toBe(0);
    expect(response.unpaid_inactive_days).toBe(11);
    expect(response.employee_deductions).toBe(40);
    expect(response.gross).toBe(1350);
    expect(response.pf).toBe(0);
    expect(response.esi).toBe(15);
    expect(response.tds).toBe(0);
    expect(response.advance_recovery).toBe(25);
    expect(response.total_deductions).toBe(40);
    expect(response.net_pay).toBe(1310);

    // Sensitive employee information must never be exposed.
    expect(response.employee).not.toHaveProperty('pan');
    expect(response.employee).not.toHaveProperty('uan');
    expect(response.employee).not.toHaveProperty('esi_number');
    expect(response.employee).not.toHaveProperty('bank_name');
    expect(response.employee).not.toHaveProperty('bank_account_number');
    expect(response.employee).not.toHaveProperty('bank_ifsc');
  });

  it('marks an individually reversed payslip item as reversed', () => {
    const item = Object.assign(createPayrollItem(), {
      reversed_at: new Date('2026-12-15T00:00:00.000Z'),
    });

    expect(toPayrollPayslipItemResponse(item, 12, 2026).status).toBe(
      'REVERSED',
    );
  });
});
