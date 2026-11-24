
import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

import { Request } from 'express';
import { timingSafeEqual } from 'crypto';

@Injectable()
export class CsrfGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();

    // Allow safe HTTP methods
    const safeMethods = ['GET', 'HEAD', 'OPTIONS'];

    if (safeMethods.includes(request.method)) {
      return true;
    }

    // Validate request origin
    const frontendUrl = process.env.FRONTEND_URL;

    const origin = request.headers.origin;

    if (!frontendUrl || !origin) {
      throw new ForbiddenException('Invalid request origin');
    }

    let expectedOrigin: string;

    try {
      expectedOrigin = new URL(frontendUrl).origin;
    } catch {
      throw new ForbiddenException('Invalid frontend configuration');
    }

    if (origin !== expectedOrigin) {
      throw new ForbiddenException('Invalid request origin');
    }

    // Read CSRF cookie and request header
    const csrfCookie = request.cookies?.csrf_token;

    const csrfHeader = request.headers['x-csrf-token'];

    if (
      typeof csrfCookie !== 'string' ||
      typeof csrfHeader !== 'string'
    ) {
      throw new ForbiddenException('Invalid CSRF token');
    }

    // Compare tokens safely
    const cookieBuffer = Buffer.from(csrfCookie);
    const headerBuffer = Buffer.from(csrfHeader);

    if (
      cookieBuffer.length !== headerBuffer.length ||
      !timingSafeEqual(cookieBuffer, headerBuffer)
    ) {
      throw new ForbiddenException('Invalid CSRF token');
    }

    return true;
  }
}
