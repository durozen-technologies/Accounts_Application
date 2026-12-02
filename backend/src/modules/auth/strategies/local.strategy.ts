
import {
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-local';
import { Request } from 'express';
import { isEmail } from 'class-validator';

import { AuthService } from '../auth.service';
import { getClientIpAddress } from '../client-ip';

@Injectable()
export class LocalStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly authService: AuthService,
  ) {
    super({
      usernameField: 'email',
      passReqToCallback: true,
    });
  }

  async validate(
    request: Request,
    email: string,
    password: string,
  ): Promise<any> {
    if (
      typeof email !== 'string' ||
      !isEmail(email) ||
      typeof password !== 'string' ||
      password.length < 6
    ) {
      throw new UnauthorizedException(
        'Invalid email or password',
      );
    }

    const user = await this.authService.validateUser(
      email,
      password,
      getClientIpAddress(request),
    );

    if (!user) {
      throw new UnauthorizedException(
        'Invalid email or password',
      );
    }

    return user;
  }
}
