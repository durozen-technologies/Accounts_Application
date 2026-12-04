import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { BankReconciliationService } from './bank-reconciliation.service';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../../shared/enums/role.enum';
import {
  BankStatementImportDto,
  BankStatementPreviewDto,
  MatchStatementLineDto,
} from './dto/bank-statement-import.dto';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('cash-bank/statements')
export class BankReconciliationController {
  constructor(private readonly service: BankReconciliationService) {}

  @Post('import/preview') preview(@Body() body: BankStatementPreviewDto) { return this.service.previewCsv(body.csv, body.mapping); }
  @Post('import') @Roles(Role.CEO, Role.ACCOUNTANT) import(@Body() body: BankStatementImportDto, @CurrentUser() user: any) { return this.service.importCsv(body.bank_account_id, body.csv, user.id, Number(body.opening_balance), Number(body.closing_balance), body.mapping); }
  @Get('account/:accountId') list(@Param('accountId', ParseUUIDPipe) accountId: string) { return this.service.listStatements(accountId); }
  @Get(':id') get(@Param('id', ParseUUIDPipe) id: string) { return this.service.getStatement(id); }
  @Get(':id/candidates')
  candidates(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('toleranceDays') toleranceDays?: string,
  ) {
    const days = toleranceDays !== undefined && toleranceDays !== '' ? Number(toleranceDays) : 0;
    return this.service.candidates(id, days);
  }
  @Post(':id/match')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  match(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: MatchStatementLineDto,
  ) {
    return this.service.match(id, body.journal_line_id, Boolean(body.allow_date_tolerance));
  }
  @Post(':id/unmatch') @Roles(Role.CEO, Role.ACCOUNTANT) unmatch(@Param('id', ParseUUIDPipe) id: string) { return this.service.unmatch(id); }
  @Post(':id/reconcile') @Roles(Role.CEO, Role.ACCOUNTANT) reconcile(@Param('id', ParseUUIDPipe) id: string) { return this.service.reconcile(id); }
}
