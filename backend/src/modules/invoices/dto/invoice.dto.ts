import { Transform, Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidateIf,
  ValidateNested,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import { PaymentMode } from '../../../shared/enums/payment-mode.enum';

@ValidatorConstraint({ name: 'dueDateAfterInvoiceDate', async: false })
class DueDateAfterInvoiceDateConstraint implements ValidatorConstraintInterface {
  validate(dueDateValue: string, args: ValidationArguments) {
    const invoiceDateValue = (args.object as { invoice_date?: string }).invoice_date;
    if (!invoiceDateValue || !dueDateValue) return true;

    const invoiceDate = new Date(invoiceDateValue).getTime();
    const dueDate = new Date(dueDateValue).getTime();
    if (Number.isNaN(invoiceDate) || Number.isNaN(dueDate)) return true;
    return (
      new Date(dueDate).toISOString().slice(0, 10) >
      new Date(invoiceDate).toISOString().slice(0, 10)
    );
  }

  defaultMessage() {
    return 'Due Date must be later than Invoice Date.';
  }
}

export class InvoiceItemDto {
  @IsString()
  description: string;

  @ValidateIf((_item, value) => value !== undefined && value !== null && value !== '')
  @IsString()
  @Matches(/^\d{6}$/, {
    message: 'HSN/SAC must contain exactly 6 digits.',
  })
  hsn_sac?: string;

  @Type(() => Number)
  @IsInt({ message: 'Quantity must be between 1 and 100.' })
  @Min(1, { message: 'Quantity must be between 1 and 100.' })
  @Max(100, { message: 'Quantity must be between 1 and 100.' })
  quantity: number;

  @IsOptional()
  @IsString()
  unit?: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1, { message: 'Rate must be between ₹1 and ₹50,00,000.' })
  @Max(5000000, { message: 'Rate must be between ₹1 and ₹50,00,000.' })
  unit_price: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1, { message: 'Discount must be between 1% and 100%.' })
  @Max(100, { message: 'Discount must be between 1% and 100%.' })
  discount_percent?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discount_amount?: number;

  @Transform(({ value }) =>
    value === 'OTHER' || value === '' || value === undefined
      ? value
      : Number(value),
  )
  @ValidateIf((_item, value) => value !== 'OTHER')
  @IsNumber({ maxDecimalPlaces: 2 }, {
    message: 'GST rate must be a number from 0% to 100%.',
  })
  @Min(0, { message: 'GST rate must be between 0% and 100%.' })
  @Max(100, { message: 'GST rate must be between 0% and 100%.' })
  tax_rate: number | 'OTHER';

  @Transform(({ value }) =>
    value === '' || value === undefined
      ? undefined
      : value === null
        ? null
        : Number(value),
  )
  @ValidateIf((item: InvoiceItemDto) => item.tax_rate === 'OTHER')
  @IsNumber({ maxDecimalPlaces: 2 }, {
    message: 'Custom GST must be a valid percentage from 0% to 100%.',
  })
  @Min(0, { message: 'Custom GST must be between 0% and 100%.' })
  @Max(100, { message: 'Custom GST must be between 0% and 100%.' })
  custom_tax_rate?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0, { message: 'Cess must be between 0% and 20%.' })
  @Max(20, { message: 'Cess must be between 0% and 20%.' })
  cess_rate?: number;
}

export class CreateInvoiceDto {
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty({ message: 'PO / Reference Number is required.' })
  @MaxLength(255)
  po_reference_number: string;

  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsOptional()
  @IsString()
  invoice_number?: string | null;

  @IsUUID()
  customer_id: string;

  @IsDateString()
  invoice_date: string;

  @IsDateString()
  @Validate(DueDateAfterInvoiceDateConstraint)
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
  @Min(0, {
    message: 'Invoice-level additional discount must be between ₹0 and ₹20.',
  })
  @Max(20, {
    message: 'Invoice-level additional discount must be between ₹0 and ₹20.',
  })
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
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'PO / Reference Number is required.' })
  @MaxLength(255)
  po_reference_number?: string;

  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || null : value,
  )
  @IsOptional()
  @IsString()
  invoice_number?: string | null;

  @IsOptional()
  @IsUUID()
  customer_id?: string;

  @IsOptional()
  @IsDateString()
  invoice_date?: string;

  @IsOptional()
  @IsDateString()
  @Validate(DueDateAfterInvoiceDateConstraint)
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
  @Min(0, {
    message: 'Invoice-level additional discount must be between ₹0 and ₹20.',
  })
  @Max(20, {
    message: 'Invoice-level additional discount must be between ₹0 and ₹20.',
  })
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
