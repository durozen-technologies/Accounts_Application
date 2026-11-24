
import {
  IsNotEmpty,
  IsString,
  MinLength,
} from 'class-validator';

export class ResetAccountantPasswordDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(6)
  newPassword: string;
}
