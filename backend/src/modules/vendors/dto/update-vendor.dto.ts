
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsEnum,
  Matches,
  ValidateIf,
  Length,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { CustomerStatus } from '../../../shared/enums/customer-status.enum';

export class UpdateVendorDto {
  @IsOptional()
  @IsEnum(CustomerStatus)
  status?: CustomerStatus;

  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'Vendor name cannot be empty.' })
  name?: string;

  @IsOptional()
  @IsString()
  contact_person?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[6-9]\d{9}$/, {
    message: 'Enter a valid 10-digit Indian mobile number.',
  })
  mobile?: string;

  @IsOptional()
  @IsEmail({}, {
    message: 'Enter a valid email address.',
  })
  email?: string;

  @IsOptional()
  @Transform(({ value }) => (value === '' ? undefined : value))
  @Length(15, 15, { message: 'GSTIN must be exactly 15 characters.' })
  @Matches(/^[A-Z0-9]*$/i, {
    message: 'GSTIN may contain only letters and numbers.',
  })
  gstin?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'Address cannot be empty.' })
  address?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'City cannot be empty.' })
  city?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'State cannot be empty.' })
  state?: string;

  @IsOptional()
  @Matches(/^\d{2}$/, {
    message: 'State code must contain exactly 2 digits.',
  })
  state_code?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[1-9]\d{5}$/, {
    message: 'Enter a valid 6-digit Indian pincode.',
  })
  pincode?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty({ message: 'Bank name cannot be empty.' })
  bank_name?: string;

  @ValidateIf((o) =>
    Boolean(o.bank_name || o.bank_ifsc || o.bank_account_number),
  )
  @IsString()
  @Matches(/^\d{9,18}$/, {
    message: 'Bank account number must contain 9 to 18 digits.',
  })
  bank_account_number?: string;

  @ValidateIf((o) =>
    Boolean(o.bank_name || o.bank_ifsc || o.bank_account_number),
  )
  @IsString()
  @Matches(/^[A-Z]{4}0[A-Z0-9]{6}$/, {
    message: 'Enter a valid 11-character IFSC code.',
  })
  bank_ifsc?: string;
}
