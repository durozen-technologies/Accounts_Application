
import type { Employee } from '../../employees/entities/employee.entity';
import type { PayrollItem } from '../entities/payroll-item.entity';
import type { PayrollRun } from '../entities/payroll-run.entity';

export type PayrollEmployeeResponse = Pick<
  Employee,
  'id' | 'employee_code' | 'employee_id' | 'name' | 'department' | 'designation'
>;

export type PayrollItemResponse = Omit<Pick<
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
  | 'posting_journal_entry_id'
  | 'reversal_journal_entry_id'
  | 'reversed_at'
>, 'payment_status'> & {
  payment_status: PayrollItem['payment_status'] | 'PARTIALLY_PAID' | 'REVERSED';
  deductions: number;
  already_paid_amount?: number;
  remaining_payable?: number;
  employee: PayrollEmployeeResponse | null;
};

export type PayrollRunResponse = Omit<
  PayrollRun,
  'items' | 'generateId'
> & {
  items: PayrollItemResponse[];
};

export type PayrollPayslipEmployeeResponse = PayrollEmployeeResponse &
  Pick<Employee, 'joining_date'>;

export type PayrollPayslipItemResponse = {
  employee: PayrollPayslipEmployeeResponse | null;
  month: number;
  year: number;
  payment_date: PayrollItem['payment_date'];
  basic: PayrollItem['basic'];
  hra: PayrollItem['hra'];
  allowances: PayrollItem['allowances'];
  incentives: PayrollItem['incentives'];
  gross: PayrollItem['gross_earnings'];
  active_days: PayrollItem['active_days'];
  paid_inactive_days: PayrollItem['paid_inactive_days'];
  unpaid_inactive_days: PayrollItem['unpaid_inactive_days'];
  deductions: number;
  lop_deduction: PayrollItem['unpaid_salary_deduction'];
  employee_deductions: PayrollItem['other_deductions'];
  pf: PayrollItem['pf_deduction'];
  esi: PayrollItem['esi_deduction'];
  tds: PayrollItem['tds_deduction'];
  total_deductions: PayrollItem['total_deductions'];
  advance_recovery: PayrollItem['advance_recovery'];
  net_pay: PayrollItem['net_pay'];
  status: PayrollItem['payment_status'] | 'REVERSED';
};

function getCommonDeductions(item: PayrollItem): number {
  const deductionCents = [
    item.other_deductions,
    item.pf_deduction,
    item.esi_deduction,
    item.tds_deduction,
  ].reduce((total, amount) => total + Math.round(Number(amount ?? 0) * 100), 0);
  return deductionCents / 100;
}

export function toPayrollEmployeeResponse(
  employee: Employee | null | undefined,
): PayrollEmployeeResponse | null {
  if (!employee) return null;

  return {
    id: employee.id,
    employee_code: employee.employee_code,
    employee_id: employee.employee_id,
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
      posting_journal_entry_id: item.posting_journal_entry_id,
      reversal_journal_entry_id: item.reversal_journal_entry_id,
      reversed_at: item.reversed_at,
      deductions: getCommonDeductions(item),
      employee: toPayrollEmployeeResponse(item.employee),
    })),
  };
}

export function toPayrollPayslipItemResponse(
  item: PayrollItem,
  month: number,
  year: number,
): PayrollPayslipItemResponse {
  const employeeResponse = toPayrollEmployeeResponse(item.employee);
  return {
    employee:
      employeeResponse && item.employee
        ? {
            ...employeeResponse,
            joining_date: item.employee.joining_date,
          }
        : null,
    month,
    year,
    payment_date: item.payment_date,
    basic: item.basic,
    hra: item.hra,
    allowances: item.allowances,
    incentives: item.incentives,
    gross: item.gross_earnings,
    active_days: item.active_days,
    paid_inactive_days: item.paid_inactive_days,
    unpaid_inactive_days: item.unpaid_inactive_days,
    deductions: getCommonDeductions(item),
    lop_deduction: item.unpaid_salary_deduction,
    employee_deductions: item.other_deductions,
    pf: item.pf_deduction,
    esi: item.esi_deduction,
    tds: item.tds_deduction,
    total_deductions: item.total_deductions,
    advance_recovery: item.advance_recovery,
    net_pay: item.net_pay,
    status: item.reversed_at ? 'REVERSED' : item.payment_status,
  };
}
