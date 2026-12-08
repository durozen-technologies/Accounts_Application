import {
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export class ReversePayrollDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/\S/, { message: 'reason must contain a non-whitespace character' })
  @MaxLength(500)
  reason: string;
}
