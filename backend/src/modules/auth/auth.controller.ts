
import {
  Controller,
  Post,
  Get,
  Body,
  UseGuards,
  Req,
  Res,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';

import { Request, Response } from 'express';
import { randomBytes } from 'crypto';
import { ConfigService } from '@nestjs/config';

import { AuthService } from './auth.service';
import { AuthLoginLockService } from './auth-login-lock.service';
import { LocalAuthGuard } from './guards/local-auth.guard';
import { LoginLockGuard } from './guards/login-lock.guard';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { getClientIpAddress } from './client-ip';
import { CurrentUser } from '../../shared/decorators/current-user.decorator';
//import { CurrentUser } from '../../shared/decorators/current-user.decorator';

import { LoginDto } from './dto/login.dto';
import { ChangePasswordDto } from './dto/change-password.dto';

import { AuditService } from '../audit/audit.service';

type AuthenticatedSessionUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  sid: string;
  reversal_page_permissions?: Record<string, boolean> | null;
};

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly loginLockService: AuthLoginLockService,
    private readonly configService: ConfigService,
    private readonly auditService: AuditService,
  ) {}

  // Maximum session lifetime in seconds
  private getSessionExpirySeconds(): number {
    const configuredExpiry = Number(
      this.configService.getOrThrow<string>('SESSION_MAX_AGE_SECONDS'),
    );

    if (
      !Number.isSafeInteger(configuredExpiry) ||
      configuredExpiry <= 0
    ) {
      throw new Error('SESSION_MAX_AGE_SECONDS must be a positive integer.');
    }

    return configuredExpiry;
  }

  // Access token cookie options
  private getCookieOptions(expiresAt?: Date) {
    return {
      httpOnly: true,
      secure: this.configService.get<string>('NODE_ENV') === 'production',
      sameSite: 'lax' as const,
      maxAge: expiresAt
        ? Math.max(0, expiresAt.getTime() - Date.now())
        : this.getSessionExpirySeconds() * 1000,
      path: '/',
    };
  }

  // CSRF cookie options
  private getCsrfCookieOptions() {
    return {
      httpOnly: false,
      secure: this.configService.get<string>('NODE_ENV') === 'production',
      sameSite: 'lax' as const,
      maxAge: this.getSessionExpirySeconds() * 1000,
      path: '/',
    };
  }

  // Get client IP address
  private getIpAddress(req: Request): string {
    return getClientIpAddress(req);
  }

  // Generate CSRF token
  @Get('csrf')
  getCsrfToken(@Res({ passthrough: true }) res: Response) {
    const csrfToken = randomBytes(32).toString('hex');

    res.cookie(
      'csrf_token',
      csrfToken,
      this.getCsrfCookieOptions(),
    );

    return {
      success: true,
      csrfToken,
    };
  }

  @Get('login-lock')
  async getLoginLockStatus(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store');
    return this.loginLockService.getStatus(
      getClientIpAddress(req),
    );
  }

  // Login
  @Post('login')
  @UseGuards(LoginLockGuard, LocalAuthGuard)
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() loginDto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(
      req.user as any,
      this.getIpAddress(req),
    );

    res.cookie(
      'access_token',
      result.access_token,
      this.getCookieOptions(result.session_expires_at),
    );

    return {
      success: true,
      user: result.user,
    };
  }

  // Logout and revoke current database session
  @Post('logout')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async logout(
    @CurrentUser() user: AuthenticatedSessionUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.authService.revokeSession(
      user.id,
      user.sid,
    );

    await this.auditService.log({
      user_id: user.id,
      action: 'LOGOUT',
      entity_type: 'AUTH',
      entity_id: user.id,
      ip_address: this.getIpAddress(req),
      new_values: {
        message: 'User logged out successfully',
      },
    });

    const cookieOptions = this.getCookieOptions();
    const csrfCookieOptions = this.getCsrfCookieOptions();

    res.clearCookie('access_token', {
      httpOnly: cookieOptions.httpOnly,
      secure: cookieOptions.secure,
      sameSite: cookieOptions.sameSite,
      path: cookieOptions.path,
    });

    res.clearCookie('csrf_token', {
      httpOnly: csrfCookieOptions.httpOnly,
      secure: csrfCookieOptions.secure,
      sameSite: csrfCookieOptions.sameSite,
      path: csrfCookieOptions.path,
    });

    return {
      success: true,
      message: 'Logged out successfully',
    };
  }

  // Get current authenticated user
  @Get('me')
  @UseGuards(JwtAuthGuard)
  async getCurrentUser(
    @CurrentUser() user: AuthenticatedSessionUser,
  ) {
    return {
      success: true,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        reversal_page_permissions: user.reversal_page_permissions,
      },
    };
  }

  // Refresh current session token
  @Post('refresh')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async refresh(
    @CurrentUser() user: AuthenticatedSessionUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.refresh(
      {
        id: user.id,
        sid: user.sid,
      },
      this.getIpAddress(req),
    );

    res.cookie(
      'access_token',
      result.access_token,
      this.getCookieOptions(result.session_expires_at),
    );

    return {
      success: true,
      user: result.user,
    };
  }

  // Record authenticated user activity
  @Post('activity')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  recordActivity() {
    return {
      success: true,
      message: 'Session activity recorded',
    };
  }

  // Change password and invalidate previous sessions
  @Post('change-password')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @CurrentUser() user: AuthenticatedSessionUser,
    @Body() changePasswordDto: ChangePasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.authService.changePassword(
      user.id,
      changePasswordDto.currentPassword,
      changePasswordDto.newPassword,
      this.getIpAddress(req),
    );

    const cookieOptions = this.getCookieOptions();

    res.clearCookie('access_token', {
      httpOnly: cookieOptions.httpOnly,
      secure: cookieOptions.secure,
      sameSite: cookieOptions.sameSite,
      path: cookieOptions.path,
    });

    return {
      success: true,
      message: 'Password changed successfully. Please log in again.',
    };
  }
}
