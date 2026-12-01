
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  ValidateIf,
} from 'class-validator';

export class CreateVendorDto {
  @IsString()
  @IsNotEmpty()
  name: string;

  @IsOptional()
  @IsString()
  contact_person?: string;

  @IsString()
  @Matches(/^[6-9]\d{9}$/)
  mobile: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @Matches(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/)
  gstin?: string;

  @IsString()
  @IsNotEmpty()
  address: string;

  @IsString()
  @IsNotEmpty()
  city: string;

  @IsString()
  @IsNotEmpty()
  state: string;

  @IsString()
  @Matches(/^\d{2}$/)
  state_code: string;

  @IsOptional()
  @Matches(/^[1-9][0-9]{5}$/)
  pincode?: string;

  @ValidateIf((o) => Boolean(o.bank_name || o.bank_account_number || o.bank_ifsc))
  @IsString()
  @IsNotEmpty()
  bank_name?: string;

  @ValidateIf((o) => Boolean(o.bank_name || o.bank_account_number || o.bank_ifsc))
  @IsString()
  @Matches(/^[0-9]{9,18}$/)
  bank_account_number?: string;

  @ValidateIf((o) => Boolean(o.bank_name || o.bank_account_number || o.bank_ifsc))
  @IsString()
  @Matches(/^[A-Z]{4}0[A-Z0-9]{6}$/)
  bank_ifsc?: string;
}
