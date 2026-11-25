
import {
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  MaxLength,
  IsBoolean,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ExpenseType } from '../../../shared/enums/expense-type.enum';
import { ExpenseStatus } from '../../../shared/enums/expense-status.enum';
import { PaymentMode } from '../../../shared/enums/payment-mode.enum';
import { RecurringFrequency } from '../entities/expense.entity';

export class CreateExpenseDto {
  @IsUUID()
  category_id: string;

  @IsOptional()
  @IsUUID()
  vendor_id?: string;

  @IsOptional()
  @IsUUID()
  employee_id?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  description: string;

  @IsOptional()
  @IsDateString()
  expense_date?: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  taxable_amount: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  cgst_amount?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  sgst_amount?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  igst_amount?: number;

  @IsOptional()
  @IsUUID()
  payment_account_id?: string;

  @IsOptional()
  @IsEnum(PaymentMode)
  payment_mode?: PaymentMode;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  bill_number?: string;

  @IsOptional()
  @IsString()
  attachment_path?: string;

  @IsOptional()
  @IsString()
  remarks?: string;

  @IsOptional()
  @IsEnum(ExpenseType)
  expense_type?: ExpenseType;

  @IsOptional()
  @IsEnum(ExpenseStatus)
  status?: ExpenseStatus;

  @IsOptional()
  @IsEnum(RecurringFrequency)
  recurring_frequency?: RecurringFrequency;

  @IsOptional()
  @IsDateString()
  next_recurring_date?: string;

  @IsOptional()
  @IsDateString()
  recurring_end_date?: string;

  @IsOptional()
  @IsUUID()
  fixed_asset_account_id?: string;

  @IsOptional()
  @IsBoolean()
  is_fixed_asset?: boolean;
}
