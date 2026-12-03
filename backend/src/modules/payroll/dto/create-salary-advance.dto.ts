import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsInt,
  IsNumber,
  IsString,
  IsUUID,
  MaxLength,
  Max,
  Matches,
  MinLength,
  Min,
} from 'class-validator';

export const MAX_SUPPORTED_AMOUNT = 2 ** 45;

export class CreateSalaryAdvanceDto {
  @IsUUID()
  employee_id: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(MAX_SUPPORTED_AMOUNT)
  advance_amount: number;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(5, { message: 'reason must be at least 5 characters long' })
  @MaxLength(500, { message: 'reason must be at most 500 characters long' })
  @Matches(/\S/, { message: 'reason must contain a non-whitespace character' })
  reason: string;

  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'request_date must use YYYY-MM-DD format',
  })
  request_date: string;

  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, {
    message: 'recovery_start_month must use YYYY-MM format',
  })
  recovery_start_month: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(MAX_SUPPORTED_AMOUNT)
  monthly_recovery_amount: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  number_of_instalments: number;
}
