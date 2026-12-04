
import {
  Controller,
  Get,
  Patch,
  Post,
  Param,
  ParseUUIDPipe,
  Body,
  Query,
  UseGuards,
  Req,
} from '@nestjs/common';

import { Request } from 'express';

import { AccountingService } from './accounting.service';
import {
  CreateChartOfAccountDto,
  PostJournalRequestDto,
  PostOpeningBalanceRequestDto,
  ReverseJournalDto,
  UpdateChartOfAccountDto,
} from './dto/accounting.dto';
import { NotificationsService } from '../notifications/notifications.service';
import { JournalSourceType } from '../../shared/enums/journal-source-type.enum';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Role } from '../../shared/enums/role.enum';
import { ReversalPermissionGuard } from '../auth/guards/reversal-permission.guard';
import { RequireReversalPage } from '../auth/decorators/reversal-page.decorator';
import { ReversalPage } from '../../shared/enums/reversal-page.enum';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller()
export class AccountingController {
  constructor(
    private readonly accountingService: AccountingService,
    private readonly notificationsService: NotificationsService,
  ) {}

  // Chart of Accounts
  @Get('accounts')
  getAccounts() {
    return this.accountingService.getAccounts();
  }

  @Post('accounts')
  @Roles(Role.CEO)
  async createAccount(
    @Body() data: CreateChartOfAccountDto,
    @CurrentUser() user: any,
    @Req() request: Request,
  ) {
    const account = await this.accountingService.createAccount(
      data,
      user.id,
      request.ip,
    );
    await this.notificationsService.notifyOtherRoleSafely(user.id, {
      type: 'CHART_OF_ACCOUNTS_CREATED',
      deduplicate: true,
      message: `A chart of accounts entry ${account.id} has been created.`,
    });
    return account;
  }

  @Patch('accounts/:id')
  @Roles(Role.CEO)
  async updateAccount(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() data: UpdateChartOfAccountDto,
    @CurrentUser() user: any,
    @Req() request: Request,
  ) {
    return this.accountingService.updateAccount(
      id,
      data,
      user.id,
      request.ip,
    );
  }

  @Post('accounts/:id/deactivate')
  @Roles(Role.CEO)
  async deactivateAccount(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: any,
    @Req() request: Request,
  ) {
    return this.accountingService.deactivateAccount(
      id,
      user.id,
      request.ip,
    );
  }

  @Post('accounts/:id/reactivate')
  @Roles(Role.CEO)
  async reactivateAccount(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: any,
    @Req() request: Request,
  ) {
    return this.accountingService.reactivateAccount(
      id,
      user.id,
      request.ip,
    );
  }

  // Opening Balances
  @Post('opening-balances')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  async postOpeningBalance(
    @Body() dto: PostOpeningBalanceRequestDto,
    @CurrentUser() user: any,
    @Req() request: Request,
  ) {
    const entry = await this.accountingService.postOpeningBalance(
      {
        ...dto,
        created_by_id: user.id,
      },
      {
        ip_address: request.ip,
      },
    );
    await this.notificationsService.notifyOtherRoleSafely(user.id, {
      type: 'JOURNAL_ENTRY_POSTED',
      deduplicate: true,
      message: `Opening balance journal ${entry.entry_number || entry.id} has been posted successfully.`,
    });
    return entry;
  }

  // Journal Register
  @Get('journals')
  getJournals(
    @Query('page') page = '1',
    @Query('limit') limit = '20',
    @Query('financialYearId') financialYearId?: string,
  ) {
    return this.accountingService.getJournals(
      Number(page),
      Number(limit),
      financialYearId,
    );
  }

  // Post Journal Entry
  @Post('journals')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  async postJournal(
    @Body() dto: PostJournalRequestDto,
    @CurrentUser() user: any,
    @Req() request: Request,
  ) {
    const entry = await this.accountingService.postJournalEntry(
      {
        ...dto,
        source_type: dto.source_type || JournalSourceType.MANUAL,
        created_by_id: user.id,
      },
      undefined,
      {
        ip_address: request.ip,
      },
    );
    await this.notificationsService.notifyOtherRoleSafely(user.id, {
      type: 'JOURNAL_ENTRY_POSTED',
      deduplicate: true,
      message: `Journal Entry ${entry.entry_number || entry.id} has been posted successfully.`,
    });
    return entry;
  }

  // Reverse Journal Entry
  @Post('journals/:id/reverse')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  @RequireReversalPage(ReversalPage.JOURNAL_ENTRIES)
  @UseGuards(ReversalPermissionGuard)
  async reverseJournal(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ReverseJournalDto,
    @CurrentUser() user: any,
    @Req() request: Request,
  ) {
    const reason = body?.reason || 'Manual reversal';
    const reversal = await this.accountingService.reverseJournalEntry(
      id,
      user.id,
      reason,
      body?.posting_date,
      undefined,
      request.ip,
    );
    await this.notificationsService.notifyOtherRoleSafely(user.id, {
      type: 'JOURNAL_ENTRY_REVERSED',
      deduplicate: true,
      message: `Journal Entry ${id} has been reversed and a reversal entry ${reversal.entry_number || reversal.id} was created successfully.`,
    });
    return reversal;
  }

  // General Ledger
  @Get('ledger/:accountId')
  getLedger(
    @Param('accountId', ParseUUIDPipe) accountId: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('financialYearId') financialYearId?: string,
    @CurrentUser() user?: any,
    @Req() request?: Request,
  ) {
    return this.accountingService.getLedger(
      accountId,
      startDate,
      endDate,
      financialYearId,
      user
        ? {
            user_id: user.id,
            ip_address: request?.ip,
          }
        : undefined,
    );
  }

  // Trial Balance
  @Get('reports/trial-balance')
  getTrialBalance(
    @Query('asOfDate') asOfDate?: string,
    @Query('financialYearId') financialYearId?: string,
  ) {
    return this.accountingService.getTrialBalance(
      asOfDate,
      financialYearId,
    );
  }
}
