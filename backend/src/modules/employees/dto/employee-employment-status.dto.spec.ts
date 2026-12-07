import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { EmployeeStatus } from '../../../shared/enums/employee-status.enum';
import { EmployeeEmploymentStatusDto } from './employee-employment-status.dto';
import { ResolveEmploymentHistoryDto } from './resolve-employment-history.dto';

describe('employee employment history DTO validation', () => {
  it('requires inactive date, type, and reason when marking an employee inactive', async () => {
    const dto = plainToInstance(EmployeeEmploymentStatusDto, {
      status: EmployeeStatus.INACTIVE,
      inactive_from_date: '2026-02-31',
      inactive_type: 'PAID',
    });

    const errors = await validate(dto);

    expect(errors.map((error) => error.property)).toEqual(
      expect.arrayContaining(['inactive_from_date', 'reason']),
    );
  });

  it('requires a valid reactivation date when returning an employee to active', async () => {
    const dto = plainToInstance(EmployeeEmploymentStatusDto, {
      status: EmployeeStatus.ACTIVE,
    });

    const errors = await validate(dto);

    expect(errors.map((error) => error.property)).toContain(
      'reactivation_date',
    );
  });

  it('validates each legacy inactive period in a history submission', async () => {
    const dto = plainToInstance(ResolveEmploymentHistoryDto, {
      inactive_periods: [
        {
          inactive_from_date: 'not-a-date',
          inactive_type: 'UNKNOWN',
          reason: ' ',
        },
      ],
    });

    const errors = await validate(dto);

    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].children?.length).toBeGreaterThan(0);
  });
});
