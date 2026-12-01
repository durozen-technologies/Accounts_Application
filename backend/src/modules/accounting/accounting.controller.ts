
import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  Query,
  UseGuards,
} from '@nestjs/common';

import { AccountingService, PostJournalDto } from './accounting.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Role } from '../../shared/enums/role.enum';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller()
export class AccountingController {
  constructor(
    private readonly accountingService: AccountingService,
  ) {}

  // Chart of Accounts
  @Get('accounts')
  getAccounts() {
    return this.accountingService.getAccounts();
  }

  @Post('accounts')
  @Roles(Role.CEO)
  createAccount(
    @Body() data: any,
    @CurrentUser() user: any,
  ) {
    return this.accountingService.createAccount(
      data,
      user.id,
    );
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
  postJournal(
    @Body() dto: PostJournalDto,
    @CurrentUser() user: any,
  ) {
    return this.accountingService.postJournalEntry({
      ...dto,
      created_by_id: user.id,
    });
  }

  // Reverse Journal Entry
  @Post('journals/:id/reverse')
  @Roles(Role.CEO)
  reverseJournal(
    @Param('id') id: string,
    @Body('reason') reason: string,
    @CurrentUser() user: any,
  ) {
    return this.accountingService.reverseJournalEntry(
      id,
      user.id,
      reason || 'Manual reversal',
    );
  }

  // General Ledger
  @Get('ledger/:accountId')
  getLedger(
    @Param('accountId') accountId: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('financialYearId') financialYearId?: string,
  ) {
    return this.accountingService.getLedger(
      accountId,
      startDate,
      endDate,
      financialYearId,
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
