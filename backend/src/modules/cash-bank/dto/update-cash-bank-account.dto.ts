import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class UpdateCashBankAccountDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  account_name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  bank_name?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  account_number?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  ifsc_code?: string | null;
}
