import {
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { EmployeeStatus } from '../../../shared/enums/employee-status.enum';
import { InactivePeriodType } from '../inactive-period-type.enum';

export class EmployeeEmploymentStatusDto {
  @IsEnum(EmployeeStatus)
  status: EmployeeStatus;

  @ValidateIf((value) => value.status === EmployeeStatus.INACTIVE)
  @IsDateString({ strict: true })
  inactive_from_date?: string;

  @ValidateIf((value) => value.status === EmployeeStatus.INACTIVE)
  @IsEnum(InactivePeriodType)
  inactive_type?: InactivePeriodType;

  @ValidateIf((value) => value.status === EmployeeStatus.INACTIVE)
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/)
  @MaxLength(1000)
  reason?: string;

  @ValidateIf((value) => value.status === EmployeeStatus.ACTIVE)
  @IsDateString({ strict: true })
  reactivation_date?: string;

  @ValidateIf((value) => value.status === EmployeeStatus.TERMINATED)
  @IsDateString({ strict: true })
  termination_effective_date?: string;
}
