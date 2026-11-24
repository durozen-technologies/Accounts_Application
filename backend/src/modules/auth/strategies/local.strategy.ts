
import {
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-local';
import { Request } from 'express';

import { AuthService } from '../auth.service';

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
    // Debug: inspect the incoming request IP values
    console.log('LOGIN REQUEST IP DEBUG:', {
      ip: request.ip,
      socketAddress: request.socket?.remoteAddress,
      connectionAddress: request.connection?.remoteAddress,
      forwardedFor: request.headers['x-forwarded-for'],
    });

    const ipAddress =
      request.ip ||
      request.socket?.remoteAddress ||
      request.connection?.remoteAddress ||
      undefined;

    const user = await this.authService.validateUser(
      email,
      password,
      ipAddress,
    );

    if (!user) {
      throw new UnauthorizedException(
        'Invalid email or password',
      );
    }

    return user;
  }
}
