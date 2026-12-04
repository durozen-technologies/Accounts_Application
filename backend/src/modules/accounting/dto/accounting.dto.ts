import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDate,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { AccountType } from '../../../shared/enums/account-type.enum';
import { JournalSourceType } from '../../../shared/enums/journal-source-type.enum';

export class CreateChartOfAccountDto {
  @IsString()
  @IsNotEmpty()
  code: string;

  @IsString()
  @IsNotEmpty()
  name: string;

  @IsEnum(AccountType)
  account_type: AccountType;

  @IsOptional()
  @ValidateIf((o) => o.parent_id !== null && o.parent_id !== undefined)
  @IsUUID()
  parent_id?: string | null;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class UpdateChartOfAccountDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @IsOptional()
  @ValidateIf((o) => o.parent_id !== null && o.parent_id !== undefined)
  @IsUUID()
  parent_id?: string | null;
}

export class JournalLineInputDto {
  @IsUUID()
  account_id: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  debit: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  credit: number;
}

export class PostJournalRequestDto {
  @IsOptional()
  @IsString()
  narration?: string;

  @Type(() => Date)
  @IsDate()
  posting_date: Date;

  @IsOptional()
  @IsEnum(JournalSourceType)
  source_type?: JournalSourceType;

  @IsOptional()
  @IsString()
  source_id?: string;

  @IsUUID()
  financial_year_id: string;

  @IsOptional()
  @IsString()
  idempotency_key?: string;

  @IsArray()
  @ArrayMinSize(2)
  @ValidateNested({ each: true })
  @Type(() => JournalLineInputDto)
  lines: JournalLineInputDto[];
}

export class PostOpeningBalanceRequestDto {
  @IsOptional()
  @IsString()
  narration?: string;

  @Type(() => Date)
  @IsDate()
  posting_date: Date;

  @IsUUID()
  financial_year_id: string;

  @IsOptional()
  @IsString()
  idempotency_key?: string;

  @IsArray()
  @ArrayMinSize(2)
  @ValidateNested({ each: true })
  @Type(() => JournalLineInputDto)
  lines: JournalLineInputDto[];
}

export class ReverseJournalDto {
  @IsOptional()
  @IsString()
  reason?: string;

  @IsOptional()
  @IsString()
  posting_date?: string;
}
