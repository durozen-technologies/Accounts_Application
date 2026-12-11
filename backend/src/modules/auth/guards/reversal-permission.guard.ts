import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DataSource } from 'typeorm';

import { Role } from '../../../shared/enums/role.enum';
import { ReversalPage } from '../../../shared/enums/reversal-page.enum';
import { REVERSAL_PAGE_KEY } from '../decorators/reversal-page.decorator';

@Injectable()
export class ReversalPermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Optional()
    private readonly dataSource?: DataSource,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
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
      let permissions = user.reversal_page_permissions;

      if (this.dataSource?.isInitialized) {
        try {
          const rows = await this.dataSource.query(
            'SELECT reversal_page_permissions FROM "users" WHERE id = $1',
            [user.id],
          );
          permissions = rows?.[0]?.reversal_page_permissions ?? permissions;
        } catch (err: any) {
          if (err?.code !== '42703') {
            throw err;
          }
        }
      }

      if (permissions?.[requiredPage] === true) {
        return true;
      }
    }

    const messages: Partial<Record<ReversalPage, string>> = {
      [ReversalPage.PAYABLES]:
        'You do not have permission to reverse Vendor Payable transactions. Please contact your administrator.',
      [ReversalPage.EXPENSES]:
        'You do not have permission to reverse Expense transactions. Please contact your administrator.',
    };
    throw new ForbiddenException(
      messages[requiredPage] ??
        'You do not have permission to reverse transactions on this page. Please contact your administrator.',
    );
  }
}