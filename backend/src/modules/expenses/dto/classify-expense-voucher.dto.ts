import {
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { ExpenseVoucherType } from '../entities/expense.entity';

export class ClassifyExpenseVoucherDto {
  @IsEnum(ExpenseVoucherType)
  voucher_type: ExpenseVoucherType;

  @ValidateIf((dto: ClassifyExpenseVoucherDto) =>
    dto.voucher_type === ExpenseVoucherType.VOUCHER,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  voucher_id?: string;

  @IsOptional()
  @IsDateString()
  expense_date?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  description?: string;
}
