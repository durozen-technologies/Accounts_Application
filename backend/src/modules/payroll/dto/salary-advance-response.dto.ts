import { BadRequestException } from '@nestjs/common';
import type { Employee } from '../../employees/entities/employee.entity';
import type { EmployeeSalaryAdvance } from '../entities/employee-salary-advance.entity';
import { MAX_SUPPORTED_AMOUNT } from './create-salary-advance.dto';

const MAX_SUPPORTED_CENTS = BigInt(MAX_SUPPORTED_AMOUNT) * 100n;
const DECIMAL_AMOUNT_PATTERN = /^(0|[1-9]\d*)(?:\.(\d{1,2}))?$/;

export type SalaryAdvanceEmployeeResponse = Pick<
  Employee,
  'id' | 'employee_code' | 'employee_id' | 'name' | 'department' | 'designation'
>;

export type EmployeeSalaryAdvanceResponse = Pick<
  EmployeeSalaryAdvance,
  | 'id'
  | 'employee_id'
  | 'reason'
  | 'request_date'
  | 'recovery_start_month'
  | 'number_of_instalments'
  | 'expected_final_recovery_month'
  | 'status'
  | 'approved_by_id'
  | 'approved_at'
  | 'rejected_by_id'
  | 'rejected_at'
  | 'created_at'
  | 'updated_at'
> & {
  employee: SalaryAdvanceEmployeeResponse | null;
  advance_amount: string;
  monthly_recovery_amount: string;
  recovered_amount: string;
  outstanding_balance: string;
  final_instalment_amount: string;
};

export function amountToCents(
  value: number | string,
  allowZero = false,
): bigint {
  let decimalValue: string;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || Math.abs(value) > MAX_SUPPORTED_AMOUNT) {
      throw new BadRequestException('Amount is outside the supported range');
    }
    decimalValue = value.toFixed(2);
    if (Number(decimalValue) !== value) {
      throw new BadRequestException(
        'Amount must have at most two decimal places without rounding',
      );
    }
  } else {
    decimalValue = value;
  }

  const match = DECIMAL_AMOUNT_PATTERN.exec(decimalValue);
  if (!match) {
    throw new BadRequestException('Amount must be a decimal with at most two places');
  }

  const cents =
    BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0') || '0');
  if (
    (allowZero ? cents < 0n : cents <= 0n) ||
    cents > MAX_SUPPORTED_CENTS
  ) {
    throw new BadRequestException('Amount is outside the supported range');
  }
  return cents;
}

export function centsToDecimal(cents: bigint): string {
  if (cents < 0n || cents > MAX_SUPPORTED_CENTS) {
    throw new BadRequestException('Amount is outside the supported range');
  }
  const whole = cents / 100n;
  const fraction = String(cents % 100n).padStart(2, '0');
  return `${whole}.${fraction}`;
}

export function centsToNumber(cents: bigint): number {
  return Number(centsToDecimal(cents));
}

export function toEmployeeSalaryAdvanceResponse(
  advance: EmployeeSalaryAdvance,
): EmployeeSalaryAdvanceResponse {
  const employee = advance.employee;
  const advanceCents = amountToCents(advance.advance_amount);
  const monthlyCents = amountToCents(advance.monthly_recovery_amount);
  const finalInstalmentCents =
    advanceCents -
    monthlyCents * BigInt(advance.number_of_instalments - 1);
  return {
    id: advance.id,
    employee_id: advance.employee_id,
    advance_amount: centsToDecimal(advanceCents),
    reason: advance.reason,
    request_date: advance.request_date,
    recovery_start_month: advance.recovery_start_month,
    monthly_recovery_amount: centsToDecimal(monthlyCents),
    number_of_instalments: advance.number_of_instalments,
    expected_final_recovery_month: advance.expected_final_recovery_month,
    recovered_amount: centsToDecimal(
      amountToCents(advance.recovered_amount, true),
    ),
    outstanding_balance: centsToDecimal(
      amountToCents(advance.outstanding_balance, true),
    ),
    final_instalment_amount: centsToDecimal(finalInstalmentCents),
    status: advance.status,
    approved_by_id: advance.approved_by_id,
    approved_at: advance.approved_at,
    rejected_by_id: advance.rejected_by_id,
    rejected_at: advance.rejected_at,
    created_at: advance.created_at,
    updated_at: advance.updated_at,
    employee: employee
      ? {
          id: employee.id,
          employee_code: employee.employee_code,
          employee_id: employee.employee_id,
          name: employee.name,
          department: employee.department,
          designation: employee.designation,
        }
      : null,
  };
}
