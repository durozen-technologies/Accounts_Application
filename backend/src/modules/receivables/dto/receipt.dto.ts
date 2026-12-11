import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaymentMode } from '../../../shared/enums/payment-mode.enum';

export const MAX_RECEIPT_AMOUNT = 5_000_000;

export class ReceiptAllocationDto {
  @IsUUID()
  invoice_id: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(MAX_RECEIPT_AMOUNT, {
    message: 'Maximum allocation amount allowed is ₹50,00,000.',
  })
  allocated_amount: number;
}

export class CreateReceiptDto {
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsOptional()
  @IsString()
  @Length(1, 100)
  receipt_number?: string;

  @IsUUID()
  customer_id: string;

  @IsDateString()
  payment_date: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(MAX_RECEIPT_AMOUNT, {
    message: 'Maximum receipt amount allowed is ₹50,00,000.',
  })
  amount: number;

  @IsEnum(PaymentMode)
  payment_mode: PaymentMode;

  @IsUUID()
  receiving_account_id: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || undefined : value))
  @IsString()
  @Length(1, 100)
  reference_number?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remarks?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReceiptAllocationDto)
  allocations?: ReceiptAllocationDto[];

  @IsOptional()
  @IsString()
  @Length(8, 128)
  idempotency_key?: string;
}

export class AllocateAdvanceDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ReceiptAllocationDto)
  allocations: ReceiptAllocationDto[];
}

export class ReverseReceiptDto {
  @IsString()
  @Length(3, 500)
  reason: string;
}
