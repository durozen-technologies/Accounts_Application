
import {
  Controller,
  Get,
  Query,
  UseGuards,
  Req,
  ForbiddenException,
} from '@nestjs/common';

import { Request } from 'express';

import { ReportsService } from './reports.service';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';

import { Role } from '../../shared/enums/role.enum';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('reports')
@Roles(Role.CEO, Role.ACCOUNTANT)
export class ReportsController {
  constructor(
    private readonly reportsService: ReportsService,
  ) {}

  private getAuthenticatedUserId(req: Request): string {
    const userId = req.user?.['id'] as string;

    if (!userId) {
      throw new ForbiddenException(
        'Unable to identify the authenticated user',
      );
    }

    return userId;
  }

  // Profit and Loss Report
  @Get('profit-loss')
  async getProfitLoss(
    @Req() req: Request,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    const userId = this.getAuthenticatedUserId(req);

    const report = await this.reportsService.getProfitLoss(
      startDate,
      endDate,
    );

    await this.reportsService.logReportAction(
      userId,
      'GENERATE_REPORT',
      'PROFIT_AND_LOSS',
      {
        startDate: startDate || null,
        endDate: endDate || null,
      },
    );

    return report;
  }

  // Balance Sheet Report
  @Get('balance-sheet')
  async getBalanceSheet(
    @Req() req: Request,
    @Query('asOfDate') asOfDate?: string,
  ) {
    const userId = this.getAuthenticatedUserId(req);

    const report = await this.reportsService.getBalanceSheet(
      asOfDate,
    );

    await this.reportsService.logReportAction(
      userId,
      'GENERATE_REPORT',
      'BALANCE_SHEET',
      {
        asOfDate: asOfDate || null,
      },
    );

    return report;
  }

  // Cash Flow Statement
  @Get('cash-flow')
  async getCashFlow(
    @Req() req: Request,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    const userId = this.getAuthenticatedUserId(req);

    const report = await this.reportsService.getCashFlow(
      startDate,
      endDate,
    );

    await this.reportsService.logReportAction(
      userId,
      'GENERATE_REPORT',
      'CASH_FLOW',
      {
        startDate: startDate || null,
        endDate: endDate || null,
      },
    );

    return report;
  }

  @Get('receivables-ageing')
  async getReceivablesAgeing(
    @Req() req: Request,
    @Query('asOfDate') asOfDate?: string,
  ) {
    const userId = this.getAuthenticatedUserId(req);
    const report = await this.reportsService.getReceivablesAgeingReport(
      asOfDate,
    );
    await this.reportsService.logReportAction(
      userId,
      'GENERATE_REPORT',
      'RECEIVABLES_AGEING',
      { asOfDate: asOfDate || null },
    );
    return report;
  }

  @Get('payables-ageing')
  async getPayablesAgeing(
    @Req() req: Request,
    @Query('asOfDate') asOfDate?: string,
  ) {
    const userId = this.getAuthenticatedUserId(req);
    const report = await this.reportsService.getPayablesAgeingReport(
      asOfDate,
    );
    await this.reportsService.logReportAction(
      userId,
      'GENERATE_REPORT',
      'PAYABLES_AGEING',
      { asOfDate: asOfDate || null },
    );
    return report;
  }

  @Get('payroll')
  async getPayrollReport(
    @Req() req: Request,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('financialYearId') financialYearId?: string,
    @Query('status') status?: string,
  ) {
    const userId = this.getAuthenticatedUserId(req);
    const filters = {
      startDate,
      endDate,
      financialYearId,
      status,
    };
    const report = await this.reportsService.getPayrollReport(filters);
    await this.reportsService.logReportAction(
      userId,
      'GENERATE_REPORT',
      'PAYROLL',
      filters,
    );
    return report;
  }
}
