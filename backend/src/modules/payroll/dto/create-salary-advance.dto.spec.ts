import 'reflect-metadata';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import {
  CreateSalaryAdvanceDto,
  MAX_SUPPORTED_AMOUNT,
} from './create-salary-advance.dto';

function createDto(
  overrides: Partial<CreateSalaryAdvanceDto> = {},
): CreateSalaryAdvanceDto {
  return Object.assign(new CreateSalaryAdvanceDto(), {
    employee_id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
    advance_amount: 1000,
    reason: 'Emergency expense',
    request_date: '2026-11-27',
    recovery_start_month: '2026-12',
    monthly_recovery_amount: 350,
    number_of_instalments: 3,
    ...overrides,
  });
}

describe('CreateSalaryAdvanceDto', () => {
  it('accepts valid positive agreement terms', async () => {
    expect(await validate(createDto())).toHaveLength(0);
  });

  it('rejects invalid amounts, instalments, and month formats', async () => {
    const errors = await validate(
      createDto({
        advance_amount: 0,
        monthly_recovery_amount: -1,
        number_of_instalments: 0,
        recovery_start_month: '2026-13',
      }),
    );
    const properties = errors.map((error) => error.property);

    expect(properties).toContain('advance_amount');
    expect(properties).toContain('monthly_recovery_amount');
    expect(properties).toContain('number_of_instalments');
    expect(properties).toContain('recovery_start_month');
  });

  it('rejects amounts above the safe supported limit and over-precision values', async () => {
    const errors = await validate(
      createDto({
        advance_amount: MAX_SUPPORTED_AMOUNT + 1,
        monthly_recovery_amount: 1.001,
      }),
    );
    const properties = errors.map((error) => error.property);

    expect(properties).toContain('advance_amount');
    expect(properties).toContain('monthly_recovery_amount');
  });

  it('requires a date-only request date and a non-empty reason', async () => {
    const errors = await validate(
      createDto({
        request_date: 'not-a-date',
        reason: '   ',
      }),
    );
    const properties = errors.map((error) => error.property);

    expect(properties).toContain('request_date');
    expect(properties).toContain('reason');
  });
});
