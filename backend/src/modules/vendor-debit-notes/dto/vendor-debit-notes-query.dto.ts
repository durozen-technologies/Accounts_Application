import { IsOptional, IsString, Matches } from 'class-validator';

export class VendorDebitNotesQueryDto {
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]+$/)
  page?: string;

  @IsOptional()
  @IsString()
  @Matches(/^(10|20|30)$/)
  limit?: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsString()
  vendor_id?: string;

  @IsOptional()
  @IsString()
  bill_id?: string;
}
