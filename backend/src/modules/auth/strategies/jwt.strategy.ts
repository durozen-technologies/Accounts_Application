
import {
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';

import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';

import { UsersService } from '../../users/users.service';
import { UserStatus } from '../../../shared/enums/user-status.enum';
import { UserSession } from '../entities/user-session.entity';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly configService: ConfigService,
    private readonly usersService: UsersService,

    @InjectRepository(UserSession)
    private readonly sessionRepository: Repository<UserSession>,
  ) {
    const jwtSecret = configService.get<string>('JWT_SECRET');

    if (!jwtSecret || jwtSecret.length < 32) {
      throw new Error(
        'JWT_SECRET must be configured with at least 32 characters.',
      );
    }

    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        (request: Request) => {
          if (!request) return null;

          if (request.cookies?.access_token) {
            return request.cookies.access_token;
          }

          const authorization = request.headers.authorization;

          if (authorization?.startsWith('Bearer ')) {
            return authorization.substring(7);
          }

          return null;
        },
      ]),

      ignoreExpiration: false,
      secretOrKey: jwtSecret,
    });
  }

  async validate(payload: any) {
    if (!payload?.sub || !payload?.sid) {
      throw new UnauthorizedException(
        'Invalid authentication token',
      );
    }

    const user = await this.usersService.findByIdForAuthentication(payload.sub);

    if (!user || user.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException(
        'User is not authorized or account is inactive',
      );
    }

    // Reject tokens issued with an outdated version
    if (payload.token_version !== user.token_version) {
      throw new UnauthorizedException(
        'Session expired. Please log in again.',
      );
    }

    // Find the exact session belonging to this user
    const session = await this.sessionRepository.findOne({
      where: {
        id: payload.sid,
        user_id: user.id,
        revoked_at: IsNull(),
      },
    });

    if (!session) {
      throw new UnauthorizedException(
        'Your session has expired. Please log in again.',
      );
    }

    const now = Date.now();

    // Check maximum session lifetime
    if (session.expires_at.getTime() <= now) {
      throw new UnauthorizedException(
        'Your session has expired. Please log in again.',
      );
    }

    // Check inactivity BEFORE updating activity
    const idleTimeoutMilliseconds =
      this.getIdleTimeoutSeconds() * 1000;

    const inactiveMilliseconds =
      now - session.last_activity_at.getTime();

    if (inactiveMilliseconds >= idleTimeoutMilliseconds) {
      throw new UnauthorizedException(
        'Your session has expired due to inactivity. Please log in again.',
      );
    }

    // Only valid sessions reach this update
    await this.sessionRepository.update(
      {
        id: session.id,
        user_id: user.id,
        revoked_at: IsNull(),
      },
      {
        last_activity_at: new Date(now),
      },
    );

    const reversalPagePermissions =
      await this.usersService.getReversalPagePermissions(user.id);

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      sid: session.id,
      reversal_page_permissions: reversalPagePermissions,
    };
  }

  private getIdleTimeoutSeconds(): number {
    const value = Number(
      this.configService.getOrThrow<string>(
        'SESSION_IDLE_TIMEOUT_SECONDS',
      ),
    );

    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error('SESSION_IDLE_TIMEOUT_SECONDS must be a positive integer.');
    }

    return value;
  }
}
