
import type { Employee } from '../../employees/entities/employee.entity';
import type { PayrollItem } from '../entities/payroll-item.entity';
import type { PayrollRun } from '../entities/payroll-run.entity';

export type PayrollEmployeeResponse = Pick<
  Employee,
  'id' | 'employee_code' | 'name' | 'department' | 'designation'
>;

export type PayrollItemResponse = Pick<
  PayrollItem,
  | 'id'
  | 'created_at'
  | 'updated_at'
  | 'payroll_run_id'
  | 'employee_id'
  | 'basic'
  | 'hra'
  | 'allowances'
  | 'incentives'
  | 'gross_earnings'
  | 'active_days'
  | 'paid_inactive_days'
  | 'unpaid_inactive_days'
  | 'unpaid_salary_deduction'
  | 'pf_deduction'
  | 'esi_deduction'
  | 'tds_deduction'
  | 'other_deductions'
  | 'total_deductions'
  | 'advance_recovery'
  | 'net_pay'
  | 'payment_status'
  | 'payment_date'
> & {
  employee: PayrollEmployeeResponse | null;
};

export type PayrollRunResponse = Omit<
  PayrollRun,
  'items' | 'generateId'
> & {
  items: PayrollItemResponse[];
};

export type PayrollPayslipItemResponse = {
  employee: PayrollEmployeeResponse | null;
  month: number;
  year: number;
  basic: PayrollItem['basic'];
  hra: PayrollItem['hra'];
  allowances: PayrollItem['allowances'];
  incentives: PayrollItem['incentives'];
  gross: PayrollItem['gross_earnings'];
  employee_deductions: PayrollItem['other_deductions'];
  pf: PayrollItem['pf_deduction'];
  esi: PayrollItem['esi_deduction'];
  tds: PayrollItem['tds_deduction'];
  total_deductions: PayrollItem['total_deductions'];
  advance_recovery: PayrollItem['advance_recovery'];
  net_pay: PayrollItem['net_pay'];
  status: PayrollItem['payment_status'];
};

export function toPayrollEmployeeResponse(
  employee: Employee | null | undefined,
): PayrollEmployeeResponse | null {
  if (!employee) return null;

  return {
    id: employee.id,
    employee_code: employee.employee_code,
    name: employee.name,
    department: employee.department,
    designation: employee.designation,
  };
}

export function toPayrollRunResponse(run: PayrollRun): PayrollRunResponse {
  return {
    ...run,
    items: (run.items ?? []).map((item) => ({
      id: item.id,
      created_at: item.created_at,
      updated_at: item.updated_at,
      payroll_run_id: item.payroll_run_id,
      employee_id: item.employee_id,
      basic: item.basic,
      hra: item.hra,
      allowances: item.allowances,
      incentives: item.incentives,
      gross_earnings: item.gross_earnings,
      active_days: item.active_days,
      paid_inactive_days: item.paid_inactive_days,
      unpaid_inactive_days: item.unpaid_inactive_days,
      unpaid_salary_deduction: item.unpaid_salary_deduction,
      pf_deduction: item.pf_deduction,
      esi_deduction: item.esi_deduction,
      tds_deduction: item.tds_deduction,
      other_deductions: item.other_deductions,
      total_deductions: item.total_deductions,
      advance_recovery: item.advance_recovery,
      net_pay: item.net_pay,
      payment_status: item.payment_status,
      payment_date: item.payment_date,
      employee: toPayrollEmployeeResponse(item.employee),
    })),
  };
}

export function toPayrollPayslipItemResponse(
  item: PayrollItem,
  month: number,
  year: number,
): PayrollPayslipItemResponse {
  return {
    employee: toPayrollEmployeeResponse(item.employee),
    month,
    year,
    basic: item.basic,
    hra: item.hra,
    allowances: item.allowances,
    incentives: item.incentives,
    gross: item.gross_earnings,
    employee_deductions: item.other_deductions,
    pf: item.pf_deduction,
    esi: item.esi_deduction,
    tds: item.tds_deduction,
    total_deductions: item.total_deductions,
    advance_recovery: item.advance_recovery,
    net_pay: item.net_pay,
    status: item.payment_status,
  };
}
