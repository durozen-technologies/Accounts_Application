import {
  IsUUID,
  IsDateString,
  IsString,
  IsNotEmpty,
  IsNumber,
  Min,
  MaxLength,
} from 'class-validator';

import { Type } from 'class-transformer';

export class CreateVendorDebitNoteDto {
  @IsUUID()
  bill_id: string;

  @IsDateString()
  note_date: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount: number;
}
