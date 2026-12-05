
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';

import {
  ConfigModule,
  ConfigService,
} from '@nestjs/config';

import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthService } from './auth.service';
import { AuthLoginLockService } from './auth-login-lock.service';
import { AuthController } from './auth.controller';

import { UsersModule } from '../users/users.module';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';

import { LocalStrategy } from './strategies/local.strategy';
import { JwtStrategy } from './strategies/jwt.strategy';
import { LoginLockGuard } from './guards/login-lock.guard';

import { UserSession } from './entities/user-session.entity';

@Module({
  imports: [
    ConfigModule,
    UsersModule,
    AuditModule,
    NotificationsModule,
    PassportModule,

    TypeOrmModule.forFeature([UserSession]),

    JwtModule.registerAsync({
      imports: [ConfigModule],

      useFactory: (configService: ConfigService) => {
        const jwtSecret =
          configService.get<string>('JWT_SECRET');

        if (!jwtSecret || jwtSecret.length < 32) {
          throw new Error(
            'JWT_SECRET must be configured with at least 32 characters.',
          );
        }

        const expiresIn = Number(
          configService.get<string>(
            'SESSION_MAX_AGE_SECONDS',
          ) ?? 28800,
        );

        if (
          !Number.isSafeInteger(expiresIn) ||
          expiresIn <= 0
        ) {
          throw new Error(
            'SESSION_MAX_AGE_SECONDS must be a positive integer.',
          );
        }

        return {
          secret: jwtSecret,

          signOptions: {
            expiresIn,
          },
        };
      },

      inject: [ConfigService],
    }),
  ],

  controllers: [AuthController],

  providers: [
    AuthService,
    AuthLoginLockService,
    LoginLockGuard,
    LocalStrategy,
    JwtStrategy,
  ],

  exports: [AuthService],
})
export class AuthModule {}
