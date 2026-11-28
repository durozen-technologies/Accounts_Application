import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { Role } from '../../../shared/enums/role.enum';
import { ReversalPage } from '../../../shared/enums/reversal-page.enum';
import { REVERSAL_PAGE_KEY } from '../decorators/reversal-page.decorator';

@Injectable()
export class ReversalPermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const user = request.user;

    if (!user || !user.role) {
      throw new ForbiddenException(
        'Access denied: insufficient permissions',
      );
    }

    // CEO can always reverse transactions.
    if (user.role === Role.CEO) {
      return true;
    }

    const requiredPage = this.reflector.getAllAndOverride<ReversalPage>(
      REVERSAL_PAGE_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredPage) {
      throw new ForbiddenException(
        'Reversal page permission is not configured.',
      );
    }

    if (user.role === Role.ACCOUNTANT) {
      const permissions = user.reversal_page_permissions;

      if (permissions?.[requiredPage] === true) {
        return true;
      }
    }

    throw new ForbiddenException(
      'You do not have permission to reverse transactions on this page. Please contact your CEO.',
    );
  }
}