import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDate,
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { TaxType } from '../../../shared/enums/tax-type.enum';
import { ItcStatus } from '../entities/itc-status.enum';

export class CreateTaxRateDto {
  @IsString()
  @IsNotEmpty()
  tax_name: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  rate: number;

  @IsEnum(TaxType)
  tax_type: TaxType;

  @IsOptional()
  @IsString()
  hsn_sac?: string | null;

  @Type(() => Date)
  @IsDate()
  effective_from: Date;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  effective_to?: Date | null;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class UpdateTaxRateDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  tax_name?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  rate?: number;

  @IsOptional()
  @IsString()
  hsn_sac?: string | null;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  effective_from?: Date;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  effective_to?: Date | null;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class ClassifyVendorBillItcDto {
  @IsEnum(ItcStatus)
  status: ItcStatus;

  @IsOptional()
  @IsString()
  notes?: string;
}
