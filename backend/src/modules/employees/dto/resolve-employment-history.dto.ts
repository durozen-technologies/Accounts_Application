import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { InactivePeriodType } from '../inactive-period-type.enum';

export class InactivePeriodHistoryInputDto {
  @IsDateString({ strict: true })
  inactive_from_date: string;

  @IsOptional()
  @IsDateString({ strict: true })
  inactive_to_date?: string;

  @IsOptional()
  @IsDateString({ strict: true })
  reactivation_date?: string;

  @IsEnum(InactivePeriodType)
  inactive_type: InactivePeriodType;

  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  @MaxLength(1000)
  reason: string;
}

export class ResolveEmploymentHistoryDto {
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => InactivePeriodHistoryInputDto)
  inactive_periods: InactivePeriodHistoryInputDto[];

  @IsOptional()
  @IsDateString({ strict: true })
  termination_effective_date?: string;
}
