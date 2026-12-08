import { Type } from 'class-transformer';
import { IsDateString, IsEnum, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { AccountTransactionType } from '../../../shared/enums/account-transaction-type.enum';

export class CashBankTransactionDto {
  @IsEnum(AccountTransactionType)
  type: AccountTransactionType;

  @IsUUID()
  contra_account_id: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(9999999999999999.99)
  amount: number;

  @IsDateString()
  date: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  idempotency_key?: string;

  @IsOptional()
  @IsUUID()
  salary_payment_id?: string;
}
