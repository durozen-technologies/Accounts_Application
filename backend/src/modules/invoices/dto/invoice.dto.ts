import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaymentMode } from '../../../shared/enums/payment-mode.enum';

const GST_RATES = [0, 5, 12, 18, 28];

export class InvoiceItemDto {
  @IsString()
  description: string;

  @IsOptional()
  @IsString()
  hsn_sac?: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity: number;

  @IsOptional()
  @IsString()
  unit?: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01, { message: 'Unit rate must be greater than zero.' })
  @Max(500000, { message: 'Unit rate cannot exceed ₹5,00,000.' })
  unit_price: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  discount_percent?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discount_amount?: number;

  @Type(() => Number)
  @IsNumber()
  @IsEnum(GST_RATES, { message: 'Tax rate must be 0%, 5%, 12%, 18%, or 28%.' })
  tax_rate: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  cess_rate?: number;
}

export class CreateInvoiceDto {
  @IsUUID()
  customer_id: string;

  @IsDateString()
  invoice_date: string;

  @IsDateString()
  due_date: string;

  @IsOptional()
  @IsDateString()
  supply_date?: string;

  @IsString()
  place_of_supply: string;

  @IsOptional()
  @IsBoolean()
  is_reverse_charge?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discount_amount?: number;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsString()
  terms?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => InvoiceItemDto)
  items: InvoiceItemDto[];
}

export class UpdateInvoiceDto {
  @IsOptional()
  @IsUUID()
  customer_id?: string;

  @IsOptional()
  @IsDateString()
  invoice_date?: string;

  @IsOptional()
  @IsDateString()
  due_date?: string;

  @IsOptional()
  @IsDateString()
  supply_date?: string;

  @IsOptional()
  @IsString()
  place_of_supply?: string;

  @IsOptional()
  @IsBoolean()
  is_reverse_charge?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discount_amount?: number;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsString()
  terms?: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => InvoiceItemDto)
  items?: InvoiceItemDto[];
}

export class RecordInvoicePaymentDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(500000)
  amount: number;

  @IsDateString()
  payment_date: string;

  @IsEnum(PaymentMode)
  payment_mode: PaymentMode;

  @IsUUID()
  receiving_account_id: string;

  @IsOptional()
  @IsString()
  reference_number?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsString()
  remarks?: string;

  @IsOptional()
  @IsString()
  @Length(8, 128)
  idempotency_key?: string;
}

export class CreateCreditNoteDto {
  @IsDateString()
  credit_note_date: string;

  @IsString()
  @Length(3, 500)
  reason: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  taxable_amount: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  cgst_amount: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  sgst_amount: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  igst_amount: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  cess_amount?: number;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(500000)
  total_amount: number;
}
