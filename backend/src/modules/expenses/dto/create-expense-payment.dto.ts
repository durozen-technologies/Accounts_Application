
import {
  IsDateString,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
} from 'class-validator';

import { PaymentMode } from '../../../shared/enums/payment-mode.enum';

export class CreateExpensePaymentDto {
  @IsDateString()
  payment_date: string;

  @IsNumber()
  @IsPositive()
  amount: number;

  @IsUUID()
  payment_account_id: string;

  @IsOptional()
  payment_mode?: PaymentMode;

  @IsOptional()
  @IsString()
  remarks?: string;
}
