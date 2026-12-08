
import {
  Controller,
  Get,
  Query,
  UseGuards,
} from '@nestjs/common';

import { DashboardService } from './dashboard.service';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';

import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../../shared/enums/role.enum';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CEO, Role.ACCOUNTANT)
@Controller('dashboard')
export class DashboardController {
  constructor(
    private readonly dashboardService: DashboardService,
  ) {}

  @Get('summary')
  getSummary(
    @CurrentUser() user: { role: Role },
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('financialYearId') financialYearId?: string,
  ) {
    return this.dashboardService.getSummary(
      user.role,
      startDate,
      endDate,
      financialYearId,
    );
  }

  @Get('income-expenses')
  getIncomeExpenses(
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('financialYearId') financialYearId?: string,
  ) {
    return this.dashboardService.getIncomeExpensesTrend(
      startDate,
      endDate,
      financialYearId,
    );
  }

  @Get('cash-flow')
  getCashFlow(
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('financialYearId') financialYearId?: string,
  ) {
    return this.dashboardService.getCashFlowTrend(
      startDate,
      endDate,
      financialYearId,
    );
  }

  @Get('receivables-ageing')
  getReceivablesAgeing(
    @Query('financialYearId') financialYearId?: string,
    @Query('endDate') endDate?: string,
  ) {
    return this.dashboardService.getReceivablesAgeing(
      financialYearId,
      endDate,
    );
  }

  @Get('payables-ageing')
  getPayablesAgeing(
    @Query('financialYearId') financialYearId?: string,
    @Query('endDate') endDate?: string,
  ) {
    return this.dashboardService.getPayablesAgeing(
      financialYearId,
      endDate,
    );
  }

  @Get('expense-categories')
  getExpenseCategories(
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('financialYearId') financialYearId?: string,
  ) {
    return this.dashboardService.getExpenseCategoryDistribution(
      startDate,
      endDate,
      financialYearId,
    );
  }

  @Get('recent-transactions')
  getRecentTransactions(
    @Query('financialYearId') financialYearId?: string,
  ) {
    return this.dashboardService.getRecentTransactions(
      financialYearId,
    );
  }

  @Get('vendor-payment-commitments')
  getVendorPaymentCommitments() {
    return this.dashboardService.getVendorPaymentCommitments();
  }
}
