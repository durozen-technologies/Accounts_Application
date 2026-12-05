
import {
  IsDateString,
  IsEnum,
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
import { PaymentMode } from '../../../shared/enums/payment-mode.enum';
import { RecurringFrequency } from '../entities/expense.entity';

export class UpdateExpenseDto {
  @IsOptional()
  @IsUUID()
  category_id?: string;

  @IsOptional()
  @IsUUID()
  vendor_id?: string | null;

  @IsOptional()
  @IsUUID()
  employee_id?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsDateString()
  expense_date?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  taxable_amount?: number;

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
  payment_account_id?: string | null;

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
  @MaxLength(1000)
  remarks?: string;

  @IsOptional()
  @IsEnum(ExpenseType)
  expense_type?: ExpenseType;

  @IsOptional()
  @IsEnum(RecurringFrequency)
  recurring_frequency?: RecurringFrequency | null;

  @IsOptional()
  @IsDateString()
  next_recurring_date?: string | null;

  @IsOptional()
  @IsDateString()
  recurring_end_date?: string | null;

  @IsOptional()
  @IsUUID()
  fixed_asset_account_id?: string;

  @IsOptional()
  @IsBoolean()
  is_fixed_asset?: boolean;
}
