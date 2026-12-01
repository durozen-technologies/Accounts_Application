import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { BankReconciliationService } from './bank-reconciliation.service';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../../shared/enums/role.enum';
import { BankStatementCsvMapping, BankStatementImportRequest } from './dto/bank-statement-import.dto';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('cash-bank/statements')
export class BankReconciliationController {
  constructor(private readonly service: BankReconciliationService) {}

  @Post('import/preview') preview(@Body('csv') csv: string, @Body('mapping') mapping?: BankStatementCsvMapping) { return this.service.previewCsv(csv, mapping); }
  @Post('import') @Roles(Role.CEO, Role.ACCOUNTANT) import(@Body() body: BankStatementImportRequest, @CurrentUser() user: any) { return this.service.importCsv(body.bank_account_id, body.csv, user.id, Number(body.opening_balance), Number(body.closing_balance), body.mapping); }
  @Get('account/:accountId') list(@Param('accountId') accountId: string) { return this.service.listStatements(accountId); }
  @Get(':id') get(@Param('id') id: string) { return this.service.getStatement(id); }
  @Get(':id/candidates') candidates(@Param('id') id: string) { return this.service.candidates(id); }
  @Post(':id/match') @Roles(Role.CEO, Role.ACCOUNTANT) match(@Param('id') id: string, @Body('journal_line_id') journalLineId: string) { return this.service.match(id, journalLineId); }
  @Post(':id/unmatch') @Roles(Role.CEO, Role.ACCOUNTANT) unmatch(@Param('id') id: string) { return this.service.unmatch(id); }
  @Post(':id/reconcile') @Roles(Role.CEO, Role.ACCOUNTANT) reconcile(@Param('id') id: string) { return this.service.reconcile(id); }
}
