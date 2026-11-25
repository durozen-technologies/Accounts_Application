import {
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateIf,
} from 'class-validator';
import { EmployeeStatus } from '../../../shared/enums/employee-status.enum';

export class UpdateEmployeeDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  employee_code?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  name?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  department?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  designation?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsDateString()
  joining_date?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsEnum(EmployeeStatus)
  status?: EmployeeStatus;

  @ValidateIf((_object, value) => value !== undefined)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  basic_salary?: number;

  @ValidateIf((_object, value) => value !== undefined)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  hra?: number;

  @ValidateIf((_object, value) => value !== undefined)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  allowances?: number;

  @IsOptional()
  @IsString()
  pan?: string | null;

  @IsOptional()
  @IsString()
  uan?: string | null;

  @IsOptional()
  @IsString()
  esi_number?: string | null;

  @IsOptional()
  @IsString()
  bank_name?: string | null;

  @IsOptional()
  @IsString()
  bank_account_number?: string | null;

  @IsOptional()
  @IsString()
  bank_ifsc?: string | null;
}
