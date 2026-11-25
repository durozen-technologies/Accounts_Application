
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class VendorBillItemDto {
  @IsUUID()
  account_id: string;

  @IsString()
  @IsNotEmpty()
  description: string;

  @IsOptional()
  @IsString()
  hsn_sac?: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  unit_price: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  taxable_value?: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  tax_rate: number;

  @IsOptional()
  @IsBoolean()
  eligible_itc?: boolean;
}

export class CreateVendorBillDto {
  @IsUUID()
  vendor_id: string;

  @IsString()
  @IsNotEmpty()
  vendor_bill_number: string;

  @IsOptional()
  @IsDateString()
  bill_date?: string;

  @IsOptional()
  @IsDateString()
  due_date?: string;

  @IsOptional()
  @IsIn(['DRAFT', 'POSTED'])
  status?: 'DRAFT' | 'POSTED';

  @IsOptional()
  @IsString()
  notes?: string;

  @IsArray()
  @ArrayMinSize(1, {
    message: 'At least one bill item is required.',
  })
  @ValidateNested({ each: true })
  @Type(() => VendorBillItemDto)
  items: VendorBillItemDto[];

  // Duplicate override - CEO only
  @IsOptional()
  @IsBoolean()
  override_duplicate?: boolean;

  // Mandatory when duplicate override is requested
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  override_reason?: string;
}
