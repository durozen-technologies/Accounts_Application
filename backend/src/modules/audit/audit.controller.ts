
import {
  Controller,
  Get,
  Param,
  Query,
  UseGuards,
  ParseUUIDPipe,
  BadRequestException,
  ForbiddenException,
  Req,
} from '@nestjs/common';

import { Request } from 'express';

import {
  AuditService,
  AuditModule,
  AccountingAuditTab,
} from './audit.service';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';

import { Role } from '../../shared/enums/role.enum';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('audit')
export class AuditController {
  constructor(
    private readonly auditService: AuditService,
  ) {}

  private parsePositiveInteger(
    value: string | undefined,
    defaultValue: number,
    fieldName: string,
  ): number {
    if (value === undefined) {
      return defaultValue;
    }

    const parsed = Number(value);

    if (!Number.isInteger(parsed) || parsed < 1) {
      throw new BadRequestException(
        `${fieldName} must be a positive integer`,
      );
    }

    return parsed;
  }

  private parseDate(
    value: string | undefined,
    fieldName: string,
  ): Date | undefined {
    if (value === undefined) {
      return undefined;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new BadRequestException(
        `${fieldName} must use YYYY-MM-DD format`,
      );
    }

    const parsed = new Date(`${value}T00:00:00.000Z`);

    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== value
    ) {
      throw new BadRequestException(
        `${fieldName} is not a valid date`,
      );
    }

    return parsed;
  }

  private parseModule(
    value: string | undefined,
  ): AuditModule {
    if (value === undefined || value === '') {
      return 'all';
    }

    const normalized = value.trim().toLowerCase();

    const allowedModules: AuditModule[] = [
      'customers',
      'vendors',
      'expenses',
      'invoices',
      'employees',
      'payroll',
      'reports',
      'accounting',
      'journals',
      'chart_of_accounts',
      'general_ledger',
      'gst',
      'all',
    ];

    if (!allowedModules.includes(normalized as AuditModule)) {
      throw new BadRequestException(
        'Invalid audit module. Allowed values: customers, vendors, expenses, invoices, employees, payroll, reports, accounting, journals, chart_of_accounts, general_ledger, all',
      );
    }

    return normalized as AuditModule;
  }

  private parseAccountingTab(
    value: string | undefined,
    module: AuditModule,
  ): AccountingAuditTab | undefined {
    if (value === undefined || value === '') {
      return undefined;
    }

    if (module !== 'accounting') {
      throw new BadRequestException(
        'The tab filter is only supported for the accounting module',
      );
    }

    const normalized = value.trim().toUpperCase();

    const allowedTabs: AccountingAuditTab[] = [
      'TRIAL_BALANCE',
      'LEDGER',
      'JOURNALS',
      'COA',
      'AUDIT',
    ];

    if (
      !allowedTabs.includes(
        normalized as AccountingAuditTab,
      )
    ) {
      throw new BadRequestException(
        'Invalid accounting tab. Allowed values: TRIAL_BALANCE, LEDGER, JOURNALS, COA, AUDIT',
      );
    }

    return normalized as AccountingAuditTab;
  }

  // GET /api/v1/audit
  //
  // CEO:
  // - Can see all users' activities.
  //
  // Accountant:
  // - Can only see their own activities.
  //
  // Accounting tabs:
  // - TRIAL_BALANCE
  // - LEDGER
  // - JOURNALS
  // - COA
  // - AUDIT

  @Get()
  @Roles(Role.CEO, Role.ACCOUNTANT)
  async findAll(
    @Req() req: Request,
    @Query('action') action?: string,
    @Query('entityType') entityType?: string,
    @Query('userId') userId?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('module') module?: string,
    @Query('tab') tab?: string,
  ) {
    const role = req.user?.['role'] as Role;

    const authenticatedUserId =
      req.user?.['id'] as string;

    if (
      role === Role.ACCOUNTANT &&
      !authenticatedUserId
    ) {
      throw new ForbiddenException(
        'Unable to identify the authenticated user',
      );
    }

    const parsedModule = this.parseModule(module);

    const parsedTab = this.parseAccountingTab(
      tab,
      parsedModule,
    );

    const parsedPage = this.parsePositiveInteger(
      page,
      1,
      'Page',
    );

    const parsedLimit = Math.min(
      this.parsePositiveInteger(limit, 20, 'Limit'),
      100,
    );

    const parsedStartDate = this.parseDate(
      startDate,
      'Start date',
    );

    const parsedEndDate = this.parseDate(
      endDate,
      'End date',
    );

    if (
      parsedStartDate &&
      parsedEndDate &&
      parsedStartDate.getTime() > parsedEndDate.getTime()
    ) {
      throw new BadRequestException(
        'Start date cannot be after end date',
      );
    }

    let endDateExclusive: Date | undefined;

    if (parsedEndDate) {
      endDateExclusive = new Date(
        parsedEndDate.getTime() +
          24 * 60 * 60 * 1000,
      );
    }

    if (action !== undefined && !action.trim()) {
      throw new BadRequestException(
        'Action cannot be empty',
      );
    }

    if (
      entityType !== undefined &&
      !entityType.trim()
    ) {
      throw new BadRequestException(
        'Entity type cannot be empty',
      );
    }

    if (userId !== undefined && !userId.trim()) {
      throw new BadRequestException(
        'User ID cannot be empty',
      );
    }

    // Never trust an Accountant-supplied userId.
    const effectiveUserId =
      role === Role.ACCOUNTANT
        ? authenticatedUserId
        : userId?.trim();

    return this.auditService.findAll({
      action: action?.trim().toUpperCase(),
      entityType: entityType?.trim().toUpperCase(),
      module: parsedModule,
      tab: parsedTab,
      userId: effectiveUserId,
      startDate: parsedStartDate,
      endDateExclusive,
      page: parsedPage,
      limit: parsedLimit,
    });
  }

  // GET /api/v1/audit/entity/:entityType/:entityId

  @Get('entity/:entityType/:entityId')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  async findByEntity(
    @Req() req: Request,
    @Param('entityType') entityType: string,
    @Param('entityId', ParseUUIDPipe)
    entityId: string,
  ) {
    const role = req.user?.['role'] as Role;

    const authenticatedUserId =
      req.user?.['id'] as string;

    if (
      role === Role.ACCOUNTANT &&
      !authenticatedUserId
    ) {
      throw new ForbiddenException(
        'Unable to identify the authenticated user',
      );
    }

    if (!entityType.trim()) {
      throw new BadRequestException(
        'Entity type is required',
      );
    }

    const effectiveUserId =
      role === Role.ACCOUNTANT
        ? authenticatedUserId
        : undefined;

    return this.auditService.findByEntity(
      entityType.trim().toUpperCase(),
      entityId,
      effectiveUserId,
    );
  }
}
