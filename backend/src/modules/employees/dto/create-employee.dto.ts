
import {
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { EmployeeStatus } from '../../../shared/enums/employee-status.enum';

export class CreateEmployeeDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/, {
    message: 'employee_id must contain a non-whitespace character',
  })
  @MaxLength(100)
  employee_id: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/\S/, { message: 'name must contain a non-whitespace character' })
  name: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/\S/, {
    message: 'department must contain a non-whitespace character',
  })
  department: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/\S/, {
    message: 'designation must contain a non-whitespace character',
  })
  designation: string;

  @IsDateString({ strict: true })
  @IsNotEmpty()
  joining_date: string;

  @IsNotEmpty()
  @IsEnum(EmployeeStatus)
  status: EmployeeStatus;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  basic_salary: number;

  @ValidateIf((_object, value) => value !== undefined)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  hra?: number;

  @ValidateIf((_object, value) => value !== undefined)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  allowances?: number;

  @ValidateIf((_object, value) => value !== undefined)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  incentives?: number;

  @ValidateIf((_object, value) => value !== undefined)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  deductions?: number;

  // PAN: 5 letters + 4 digits + 1 letter
  @ValidateIf((_object, value) => value !== undefined && value !== null && value !== '')
  @IsString()
  @Matches(/^[A-Z]{5}[0-9]{4}[A-Z]$/, {
    message: 'PAN must be in valid format (ABCDE1234F)',
  })
  pan?: string | null;

  // UAN: exactly 12 digits
  @ValidateIf((_object, value) => value !== undefined && value !== null && value !== '')
  @IsString()
  @Matches(/^[0-9]{12}$/, {
    message: 'UAN must contain exactly 12 digits',
  })
  uan?: string | null;

  // ESI: exactly 10 digits
  @ValidateIf((_object, value) => value !== undefined && value !== null && value !== '')
  @IsString()
  @Matches(/^[0-9]{10}$/, {
    message: 'ESI number must contain exactly 10 digits',
  })
  esi_number?: string | null;

  // Bank name: maximum 100 characters, cannot be only spaces
  @ValidateIf((_object, value) => value !== undefined && value !== null && value !== '')
  @IsString()
  @MaxLength(100)
  @Matches(/\S/, {
    message: 'Bank name cannot contain only spaces',
  })
  bank_name?: string | null;

  // Bank account number: 9 to 18 digits
  @ValidateIf((_object, value) => value !== undefined && value !== null && value !== '')
  @IsString()
  @Matches(/^[0-9]{9,18}$/, {
    message: 'Bank account number must contain 9 to 18 digits',
  })
  bank_account_number?: string | null;

  // IFSC: 4 letters + 0 + 6 alphanumeric characters
  @ValidateIf((_object, value) => value !== undefined && value !== null && value !== '')
  @IsString()
  @Matches(/^[A-Z]{4}0[A-Z0-9]{6}$/, {
    message: 'IFSC must be in valid 11-character format',
  })
  bank_ifsc?: string | null;
}
