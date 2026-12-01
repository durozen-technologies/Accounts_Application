import { Type } from 'class-transformer';
import { IsEnum, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { CashBankAccountType } from '../../../shared/enums/cash-bank-account-type.enum';

export class CreateCashBankAccountDto {
  @IsString()
  @MaxLength(150)
  account_name: string;

  @IsEnum(CashBankAccountType)
  account_type: CashBankAccountType;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  bank_name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  account_number?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  ifsc_code?: string;

  @IsUUID()
  ledger_account_id: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(9999999999999999.99)
  opening_balance?: number;
}
