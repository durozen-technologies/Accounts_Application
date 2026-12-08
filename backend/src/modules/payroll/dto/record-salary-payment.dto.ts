import { Type } from 'class-transformer';
import {
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Min,
  ValidateIf,
} from 'class-validator';
import { PaymentMode } from '../../../shared/enums/payment-mode.enum';

export class RecordSalaryPaymentDto {
  @IsUUID()
  item_id: string;

  @IsUUID()
  bank_account_id: string;

  @IsEnum(PaymentMode)
  payment_mode: PaymentMode;

  @ValidateIf((_object, value) => value !== undefined)
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount?: number;

  @IsOptional()
  @IsString()
  @Length(8, 96)
  idempotency_key?: string;
}
