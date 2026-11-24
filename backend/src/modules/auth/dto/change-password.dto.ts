
import {
  IsString,
  IsNotEmpty,
  MinLength,
  MaxLength,
  NotEquals,
} from 'class-validator';

export class ChangePasswordDto {
  @IsString()
  @IsNotEmpty()
  currentPassword: string;

  @IsString()
  @MinLength(8, {
    message: 'New password must be at least 8 characters long',
  })
  @MaxLength(72, {
    message: 'New password must not exceed 72 characters',
  })
  @NotEquals('', {
    message: 'New password is required',
  })
  newPassword: string;
}
