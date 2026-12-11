import {
  IsString,
  IsNotEmpty,
  IsOptional,
  Matches,
  IsNumber,
  Min,
  IsEnum,
  MaxLength,
  Length,
  IsArray,
  ArrayNotEmpty,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { CustomerStatus } from '../../../shared/enums/customer-status.enum';
import { BusinessRole } from '../../../shared/enums/business-role.enum';

export class CreateCustomerDto {
  @IsString()
  @IsNotEmpty({ message: 'Customer Name is mandatory.' })
  @MaxLength(255)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  business_name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  contact_person?: string;

  @IsString()
  @IsNotEmpty({ message: 'Mobile Number is mandatory.' })
  @MaxLength(10, { message: 'Mobile Number cannot exceed 10 digits.' })
  @Matches(/^[6-9][0-9]{9}$/, {
    message: 'Mobile Number must be exactly 10 digits starting with 6-9.',
  })
  mobile: string;

  @IsOptional()
  @Matches(/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/, {
    message:
      'Invalid Email format. Please provide a valid email (e.g. sowmi@gmail.com) with exactly one @ symbol.',
  })
  email?: string;

  @IsOptional()
  @IsString()
  @Transform(({ value }) => (value === '' ? undefined : value))
  @Length(15, 15, { message: 'GSTIN must be exactly 15 characters.' })
  @Matches(/^[A-Z0-9]*$/i, {
    message: 'GSTIN may contain only letters and numbers.',
  })
  gstin?: string;

  @IsString()
  @IsNotEmpty({ message: 'Billing Address is mandatory.' })
  billing_address: string;

  @IsOptional()
  @IsString()
  city?: string;

  @IsString()
  @IsNotEmpty({ message: 'State is mandatory for GST treatment.' })
  state: string;

  @IsString()
  @IsNotEmpty({ message: 'State Code is mandatory for GST treatment.' })
  @Matches(/^[0-9]{2}$/, { message: 'State Code must be a 2-digit number.' })
  state_code: string;

  @IsOptional()
  @Matches(/^[0-9]{6}$/, { message: 'Pincode must be 6 digits.' })
  pincode?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({}, { message: 'Opening balance must be a valid number.' })
  @Min(0, { message: 'Opening balance cannot be negative.' })
  opening_balance?: number;

  @IsOptional()
  @IsEnum(CustomerStatus)
  status?: CustomerStatus;

  @IsOptional()
  @IsString()
  customer_code?: string;

  @IsOptional()
  @IsArray()
  @ArrayNotEmpty({ message: 'Select at least one business role.' })
  @IsEnum(BusinessRole, { each: true })
  business_roles?: BusinessRole[];
}
