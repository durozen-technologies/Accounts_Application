
import {
  IsArray,
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class VendorPaymentAllocationDto {
  @IsUUID()
  bill_id: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  allocated_amount: number;
}

export class CreateVendorPaymentDto {
  @IsUUID()
  vendor_id: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount: number;

  @IsOptional()
  @IsDateString()
  payment_date?: string;

  @IsOptional()
  @IsIn(['BANK_TRANSFER', 'UPI', 'CHEQUE', 'CASH'])
  payment_mode?: 'BANK_TRANSFER' | 'UPI' | 'CHEQUE' | 'CASH';

  @IsUUID()
  paying_account_id: string;

  @IsOptional()
  @IsString()
  reference_number?: string;

  @IsOptional()
  @IsString()
  remarks?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => VendorPaymentAllocationDto)
  allocations?: VendorPaymentAllocationDto[];

  @IsOptional()
  @IsString()
  idempotency_key?: string;

  @IsOptional()
  @IsString()
  payment_number?: string;
}
