import { Type } from 'class-transformer';
import {
  Allow,
  IsBoolean,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator';

export type CsvColumnSelector = number | string;

export class BankStatementCsvMappingDto {
  @Allow()
  date: CsvColumnSelector;

  @Allow()
  description: CsvColumnSelector;

  @IsOptional()
  @Allow()
  debit?: CsvColumnSelector | null;

  @IsOptional()
  @Allow()
  credit?: CsvColumnSelector | null;

  @IsOptional()
  @Allow()
  amount?: CsvColumnSelector | null;

  @IsOptional()
  @Allow()
  direction?: CsvColumnSelector | null;

  @IsOptional()
  @Allow()
  balance?: CsvColumnSelector | null;

  @IsOptional()
  @Allow()
  reference?: CsvColumnSelector | null;
}

export type BankStatementCsvMapping = BankStatementCsvMappingDto;

export class BankStatementPreviewDto {
  @IsString()
  @IsNotEmpty()
  csv: string;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => BankStatementCsvMappingDto)
  mapping?: BankStatementCsvMappingDto;
}

export class BankStatementImportDto {
  @IsUUID()
  bank_account_id: string;

  @IsString()
  @IsNotEmpty()
  csv: string;

  @Type(() => Number)
  @IsNumber()
  opening_balance: number;

  @Type(() => Number)
  @IsNumber()
  closing_balance: number;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => BankStatementCsvMappingDto)
  mapping?: BankStatementCsvMappingDto;
}

export type BankStatementImportRequest = BankStatementImportDto;

export class MatchStatementLineDto {
  @IsUUID()
  journal_line_id: string;

  @IsOptional()
  @IsBoolean()
  allow_date_tolerance?: boolean;
}
