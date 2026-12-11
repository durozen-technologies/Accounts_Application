import 'reflect-metadata';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CreateEmployeeDto } from './create-employee.dto';
import { UpdateEmployeeDto } from './update-employee.dto';
import { EmployeeStatus } from '../../../shared/enums/employee-status.enum';

const salaryFields = [
  'basic_salary',
  'hra',
  'allowances',
  'incentives',
  'deductions',
] as const;

type SalaryField = (typeof salaryFields)[number];
type SalaryDtoFactory = (field: SalaryField, value: unknown) => object;

const createDto: SalaryDtoFactory = (field, value) =>
  Object.assign(new CreateEmployeeDto(), {
    name: 'Test Employee',
    employee_id: 'STAFF-001',
    department: 'Engineering',
    designation: 'Engineer',
    joining_date: '2026-11-26',
    status: EmployeeStatus.ACTIVE,
    [field]: value,
  });

const updateDto: SalaryDtoFactory = (field, value) =>
  Object.assign(new UpdateEmployeeDto(), { [field]: value });

const cases: [string, SalaryDtoFactory][] = [
  ['create', createDto],
  ['update', updateDto],
];

const invalidValues: [string, unknown][] = [
  ['negative value', -0.01],
  ['non-numeric value', 'not-a-number'],
  ['null', null],
  ['NaN', Number.NaN],
  ['Infinity', Number.POSITIVE_INFINITY],
  ['more than two decimal places', 12.345],
];

const validValues: [string, number][] = [
  ['zero', 0],
  ['two-decimal value', 123.45],
];

for (const [operation, makeDto] of cases) {
  describe(`Employee salary validation on ${operation}`, () => {
    for (const field of salaryFields) {
      describe(field, () => {
        for (const [label, value] of invalidValues) {
          it(`rejects ${label}`, () => {
            const errors = validateSync(makeDto(field, value));
            expect(errors.some((error) => error.property === field)).toBe(true);
          });
        }

        for (const [label, value] of validValues) {
          it(`accepts ${label}`, () => {
            const errors = validateSync(makeDto(field, value));
            expect(errors.some((error) => error.property === field)).toBe(false);
          });
        }
      });
    }
  });
}

it('allows all salary fields to be omitted on update', () => {
  expect(validateSync(new UpdateEmployeeDto())).toHaveLength(0);
});

describe('CreateEmployeeDto basic_salary requirement', () => {
  const validCreateBase = {
    name: 'Test Employee',
    employee_id: 'STAFF-001',
    department: 'Engineering',
    designation: 'Engineer',
    joining_date: '2026-11-26',
    status: EmployeeStatus.ACTIVE,
  };

  it('rejects missing basic_salary', () => {
    const dto = Object.assign(new CreateEmployeeDto(), validCreateBase);
    const errors = validateSync(dto);

    expect(errors.some((error) => error.property === 'basic_salary')).toBe(true);
  });

  it('accepts zero basic_salary', () => {
    const dto = Object.assign(new CreateEmployeeDto(), {
      ...validCreateBase,
      basic_salary: 0,
    });
    const errors = validateSync(dto);

    expect(errors.some((error) => error.property === 'basic_salary')).toBe(false);
  });

  it('accepts a valid basic_salary', () => {
    const dto = Object.assign(new CreateEmployeeDto(), {
      ...validCreateBase,
      basic_salary: 123.45,
    });
    const errors = validateSync(dto);

    expect(errors.some((error) => error.property === 'basic_salary')).toBe(false);
  });
});

describe('CreateEmployeeDto employee_id requirement', () => {
  const validCreate = {
    employee_id: 'STAFF-001',
    name: 'Test Employee',
    department: 'Engineering',
    designation: 'Engineer',
    joining_date: '2026-11-26',
    status: EmployeeStatus.ACTIVE,
    basic_salary: 123.45,
  };

  it.each([undefined, '', ' \t '])('rejects employee ID %s', (employeeId) => {
    const dto = Object.assign(new CreateEmployeeDto(), {
      ...validCreate,
      employee_id: employeeId,
    });

    expect(
      validateSync(dto).some((error) => error.property === 'employee_id'),
    ).toBe(true);
  });

  it('accepts a manually supplied employee ID', () => {
    const dto = Object.assign(new CreateEmployeeDto(), validCreate);

    expect(
      validateSync(dto).some((error) => error.property === 'employee_id'),
    ).toBe(false);
  });
});

describe('UpdateEmployeeDto employee_id validation', () => {
  it('allows employee_id to be omitted', () => {
    expect(
      validateSync(new UpdateEmployeeDto()).some(
        (error) => error.property === 'employee_id',
      ),
    ).toBe(false);
  });

  it.each(['', ' \t ', 'x'.repeat(101)])(
    'rejects invalid employee ID %s',
    (employeeId) => {
      const dto = Object.assign(new UpdateEmployeeDto(), {
        employee_id: employeeId,
      });

      expect(
        validateSync(dto).some((error) => error.property === 'employee_id'),
      ).toBe(true);
    },
  );
});

describe('CreateEmployeeDto employment status requirement', () => {
  const validCreateWithoutStatus = {
    name: 'Test Employee',
    department: 'Engineering',
    designation: 'Engineer',
    joining_date: '2026-11-26',
    basic_salary: 123.45,
  };

  it('rejects missing status', () => {
    const dto = Object.assign(
      new CreateEmployeeDto(),
      validCreateWithoutStatus,
    );

    expect(
      validateSync(dto).some((error) => error.property === 'status'),
    ).toBe(true);
  });

  it('rejects empty status', () => {
    const dto = Object.assign(new CreateEmployeeDto(), {
      ...validCreateWithoutStatus,
      status: '',
    });

    expect(
      validateSync(dto).some((error) => error.property === 'status'),
    ).toBe(true);
  });

  it('rejects invalid status', () => {
    const dto = Object.assign(new CreateEmployeeDto(), {
      ...validCreateWithoutStatus,
      status: 'ON_LEAVE',
    });

    expect(
      validateSync(dto).some((error) => error.property === 'status'),
    ).toBe(true);
  });

  it.each(Object.values(EmployeeStatus))(
    'accepts supported status %s',
    (status) => {
      const dto = Object.assign(new CreateEmployeeDto(), {
        ...validCreateWithoutStatus,
        status,
      });

      expect(
        validateSync(dto).some((error) => error.property === 'status'),
      ).toBe(false);
    },
  );
});
