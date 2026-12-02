import {
  CanActivate,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { Request } from 'express';

import { AuthLoginLockService } from '../auth-login-lock.service';
import { getClientIpAddress } from '../client-ip';

@Injectable()
export class LoginLockGuard implements CanActivate {
  constructor(
    private readonly loginLockService: AuthLoginLockService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const status = await this.loginLockService.getStatus(
      getClientIpAddress(request),
    );

    if (status.locked) {
      throw this.loginLockService.createLockedException(status);
    }

    return true;
  }
}
