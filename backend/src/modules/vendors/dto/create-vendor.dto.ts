
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  ValidateIf,
  IsArray,
  ArrayNotEmpty,
  IsEnum,
  MaxLength,
  Length,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { BusinessRole } from '../../../shared/enums/business-role.enum';
import { CustomerStatus } from '../../../shared/enums/customer-status.enum';

export class CreateVendorDto {
  @IsOptional()
  @IsEnum(CustomerStatus)
  status?: CustomerStatus;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  business_name?: string;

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
  @Transform(({ value }) => (value === '' ? undefined : value))
  @Length(15, 15, { message: 'GSTIN must be exactly 15 characters.' })
  @Matches(/^[A-Z0-9]*$/i, {
    message: 'GSTIN may contain only letters and numbers.',
  })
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

  @IsOptional()
  @IsArray()
  @ArrayNotEmpty({ message: 'Select at least one business role.' })
  @IsEnum(BusinessRole, { each: true })
  business_roles?: BusinessRole[];
}
