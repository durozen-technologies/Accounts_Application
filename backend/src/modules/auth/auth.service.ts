
import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';

import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';

import * as bcrypt from 'bcrypt';

import { UsersService } from '../users/users.service';
import { User } from '../users/entities/user.entity';
import { UserStatus } from '../../shared/enums/user-status.enum';
import { Role } from '../../shared/enums/role.enum';

import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';

import { UserSession } from './entities/user-session.entity';
import {
  AuthLoginLockService,
} from './auth-login-lock.service';

type AuthenticatedUser = Pick<
  User,
  'id' | 'name' | 'email' | 'role'
>;

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly auditService: AuditService,
    private readonly configService: ConfigService,
    private readonly notificationsService: NotificationsService,
    private readonly loginLockService: AuthLoginLockService,

    @InjectRepository(UserSession)
    private readonly sessionRepository: Repository<UserSession>,
  ) {}

  // ==========================================
  // SESSION CONFIGURATION
  // ==========================================

  private getSessionMaxAgeSeconds(): number {
    const value = Number(
      this.configService.getOrThrow<string>('SESSION_MAX_AGE_SECONDS'),
    );

    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error('SESSION_MAX_AGE_SECONDS must be a positive integer.');
    }

    return value;
  }

  getIdleTimeoutSeconds(): number {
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

  // ==========================================
  // JWT TOKEN
  // ==========================================

  private generateAccessToken(
    user: User,
    sessionId: string,
    sessionExpiresAt: Date,
  ): string {
    const payload = {
      sub: user.id,
      sid: sessionId,
      email: user.email,
      name: user.name,
      role: user.role,
      token_version: user.token_version,
    };

    return this.jwtService.sign(payload, {
      expiresIn: Math.max(
        1,
        Math.ceil((sessionExpiresAt.getTime() - Date.now()) / 1000),
      ),
    });
  }

  // ==========================================
  // SAFE USER INFORMATION
  // ==========================================

  private getSafeUser(
    user: User,
    reversalPagePermissions?: Record<string, boolean> | null,
  ) {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      ...(reversalPagePermissions
        ? { reversal_page_permissions: reversalPagePermissions }
        : {}),
    };
  }

  // ==========================================
  // CREATE DATABASE SESSION
  // ==========================================

  private async createSession(
    userId: string,
  ): Promise<UserSession> {
    const now = new Date();

    const expiresAt = new Date(
      now.getTime() +
        this.getSessionMaxAgeSeconds() * 1000,
    );

    const session = this.sessionRepository.create({
      user_id: userId,
      last_activity_at: now,
      expires_at: expiresAt,
      revoked_at: null,
    });

    return this.sessionRepository.save(session);
  }

  // ==========================================
  // CEO NOTIFICATION FOR ACCOUNTANT ACTIVITY
  // ==========================================

  private async notifyCeoAboutAccountantActivity(
    accountant: Pick<User, 'name' | 'email' | 'role'>,
    activity: 'LOGIN' | 'LOGOUT',
  ): Promise<void> {
    if (accountant.role !== Role.ACCOUNTANT) {
      return;
    }

    try {
      const allUsers = await this.usersService.findAll();

      const activeCeos = allUsers.filter(
        (user) =>
          user.role === Role.CEO &&
          user.status === UserStatus.ACTIVE,
      );

      if (activeCeos.length === 0) {
        return;
      }

      const message =
        activity === 'LOGIN'
          ? `Accountant ${accountant.name} (${accountant.email}) has logged in successfully.`
          : `Accountant ${accountant.name} (${accountant.email}) has logged out successfully.`;

      for (const ceo of activeCeos) {
        try {
          await this.notificationsService.createNotification({
            user_id: ceo.id,
            message,
            type: 'INFO',
          });
        } catch (error) {
          console.error(
            `Failed to create ${activity} notification for CEO ${ceo.id}:`,
            error,
          );
        }
      }
    } catch (error) {
      // Notification failure must not interrupt authentication.
      console.error(
        `Failed to process Accountant ${activity} notification:`,
        error,
      );
    }
  }

  // ==========================================
  // FAILED LOGIN AUDIT LOG
  // ==========================================

  // ==========================================
  // VALIDATE USER
  // ==========================================

  async validateUser(
    email: string,
    password: string,
    ipAddress: string,
  ): Promise<AuthenticatedUser | null> {
    const normalizedEmail = email.trim().toLowerCase();

    const user = await this.usersService.findByEmailForAuthentication(
      normalizedEmail,
    );

    if (!user) {
      const status = await this.loginLockService.recordFailedLogin(
        ipAddress,
        normalizedEmail,
        'UNKNOWN_EMAIL',
      );

      if (status.locked) {
        throw this.loginLockService.createLockedException(status);
      }

      throw new UnauthorizedException(
        'Invalid email or password',
      );
    }

    const isPasswordValid = await bcrypt.compare(
      password,
      user.password_hash,
    );

    if (!isPasswordValid) {
      const status = await this.loginLockService.recordFailedLogin(
        ipAddress,
        normalizedEmail,
        'INVALID_PASSWORD',
        user.id,
      );

      if (status.locked) {
        throw this.loginLockService.createLockedException(status);
      }

      throw new UnauthorizedException(
        'Invalid email or password',
      );
    }

    if (user.status === UserStatus.INACTIVE) {
      const status = await this.loginLockService.recordFailedLogin(
        ipAddress,
        normalizedEmail,
        'ACCOUNT_DEACTIVATED',
        user.id,
      );

      if (status.locked) {
        throw this.loginLockService.createLockedException(status);
      }

      throw new UnauthorizedException(
        'Your account is deactivated. Please contact the administrator.',
      );
    }

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
    };
  }

  // ==========================================
  // LOGIN
  // ==========================================

  async login(
    user: AuthenticatedUser,
    ipAddress: string,
  ) {
    const fullUser = await this.usersService.findByIdForAuthentication(
      user.id,
    );

    if (!fullUser) {
      throw new UnauthorizedException(
        'Invalid email or password',
      );
    }

    if (fullUser.status === UserStatus.INACTIVE) {
      throw new UnauthorizedException(
        'Your account is deactivated. Please contact the administrator.',
      );
    }

    const session = await this.createSession(fullUser.id);

    try {
      await this.loginLockService.recordSuccessfulLogin(
        fullUser,
        ipAddress,
        session.id,
      );
    } catch (error) {
      await this.sessionRepository.update(
        {
          id: session.id,
          user_id: fullUser.id,
          revoked_at: IsNull(),
        },
        { revoked_at: new Date() },
      );
      throw error;
    }

    await this.usersService.updateLastLogin(fullUser.id);

    const accessToken = this.generateAccessToken(
      fullUser,
      session.id,
      session.expires_at,
    );
    const reversalPagePermissions =
      await this.usersService.getReversalPagePermissions(fullUser.id);

    // Notify CEO only when an Accountant logs in
    await this.notifyCeoAboutAccountantActivity(
      fullUser,
      'LOGIN',
    );

    return {
      access_token: accessToken,
      user: this.getSafeUser(fullUser, reversalPagePermissions),
      session_expires_at: session.expires_at,
    };
  }

  // ==========================================
  // REFRESH TOKEN
  // ==========================================

  async refresh(
    user: { id: string; sid: string },
    ipAddress?: string,
  ) {
    const fullUser = await this.usersService.findByIdForAuthentication(
      user.id,
    );

    if (!fullUser || fullUser.status !== UserStatus.ACTIVE) {
      throw new UnauthorizedException(
        'User is not authorized',
      );
    }

    const session = await this.sessionRepository.findOne({
      where: {
        id: user.sid,
        user_id: user.id,
        revoked_at: IsNull(),
      },
    });

    if (
      !session ||
      session.expires_at.getTime() <= Date.now() ||
      Date.now() - session.last_activity_at.getTime() >
        this.getIdleTimeoutSeconds() * 1000
    ) {
      throw new UnauthorizedException(
        'Your session has expired. Please log in again.',
      );
    }

    const accessToken = this.generateAccessToken(
      fullUser,
      session.id,
      session.expires_at,
    );
    const reversalPagePermissions =
      await this.usersService.getReversalPagePermissions(fullUser.id);

    await this.auditService.log({
      user_id: fullUser.id,
      action: 'TOKEN_REFRESH',
      entity_type: 'AUTH',
      entity_id: fullUser.id,
      ip_address: ipAddress,
      new_values: {
        message: 'Authentication token refreshed',
      },
    });

    return {
      access_token: accessToken,
      user: this.getSafeUser(fullUser, reversalPagePermissions),
      session_expires_at: session.expires_at,
    };
  }

  // ==========================================
  // LOGOUT - REVOKE CURRENT SESSION
  // ==========================================

  async revokeSession(
    userId: string,
    sessionId: string,
  ): Promise<void> {
    const result = await this.sessionRepository.update(
      {
        id: sessionId,
        user_id: userId,
        revoked_at: IsNull(),
      },
      {
        revoked_at: new Date(),
      },
    );

    // Only notify if an active session was actually revoked.
    if (!result.affected) {
      return;
    }

    const user = await this.usersService.findByIdForAuthentication(userId);

    if (!user || user.role !== Role.ACCOUNTANT) {
      return;
    }

    await this.notifyCeoAboutAccountantActivity(
      user,
      'LOGOUT',
    );
  }

  // ==========================================
  // REVOKE ALL USER SESSIONS
  // ==========================================

  private async revokeAllUserSessions(
    userId: string,
  ): Promise<void> {
    await this.sessionRepository.update(
      {
        user_id: userId,
        revoked_at: IsNull(),
      },
      {
        revoked_at: new Date(),
      },
    );
  }

  // ==========================================
  // CHANGE PASSWORD
  // ==========================================

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    ipAddress?: string,
  ): Promise<void> {
    const user = await this.usersService.findByIdForAuthentication(userId);

    if (!user) {
      throw new UnauthorizedException(
        'User is not authorized',
      );
    }

    if (user.status === UserStatus.INACTIVE) {
      throw new UnauthorizedException(
        'Your account is deactivated. Please contact the administrator.',
      );
    }

    const isPasswordValid = await bcrypt.compare(
      currentPassword,
      user.password_hash,
    );

    if (!isPasswordValid) {
      throw new BadRequestException(
        'Current password is incorrect. Please enter your correct current password.',
      );
    }

    const isSamePassword = await bcrypt.compare(
      newPassword,
      user.password_hash,
    );

    if (isSamePassword) {
      throw new UnauthorizedException(
        'New password must be different from current password',
      );
    }

    const newPasswordHash = await bcrypt.hash(
      newPassword,
      12,
    );

    await this.usersService.updatePasswordAndIncrementTokenVersion(
      userId,
      newPasswordHash,
    );

    await this.revokeAllUserSessions(userId);

    await this.auditService.log({
      user_id: userId,
      action: 'PASSWORD_CHANGE',
      entity_type: 'USER',
      entity_id: userId,
      ip_address: ipAddress,
      new_values: {
        message: 'User password changed successfully',
      },
    });
  }
}
