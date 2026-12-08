import { Controller, Get, Post, Patch, Param, ParseUUIDPipe, Body, Query, Req, UseGuards } from '@nestjs/common';
import { Request } from 'express';
import { CashBankService } from './cash-bank.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../../shared/enums/role.enum';
import { CashBankTransactionDto } from './dto/cash-bank-transaction.dto';
import { CreateCashBankAccountDto } from './dto/create-cash-bank-account.dto';
import { CashBankTransferDto } from './dto/cash-bank-transfer.dto';
import { UpdateCashBankAccountDto } from './dto/update-cash-bank-account.dto';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('cash-bank')
export class CashBankController {
  constructor(private readonly cashBankService: CashBankService) {}

  @Get('accounts')
  findAll() {
    return this.cashBankService.findAll();
  }

  @Post('accounts')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  createAccount(@Body() data: CreateCashBankAccountDto) {
    return this.cashBankService.create(data);
  }

  @Patch('accounts/:id')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  updateAccount(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() data: UpdateCashBankAccountDto,
    @CurrentUser() user?: any,
    @Req() request?: Request,
  ) {
    return this.cashBankService.updateAccount(id, data, user?.id, request?.ip);
  }

  @Post('accounts/:id/deactivate')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  deactivateAccount(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user?: any,
    @Req() request?: Request,
  ) {
    return this.cashBankService.deactivateAccount(id, user?.id, request?.ip);
  }

  @Post('accounts/:id/reactivate')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  reactivateAccount(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user?: any,
    @Req() request?: Request,
  ) {
    return this.cashBankService.reactivateAccount(id, user?.id, request?.ip);
  }

  @Post('accounts/:id/transactions')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  postTransaction(
    @Param('id') accountId: string,
    @Body() body: CashBankTransactionDto,
    @CurrentUser() user: any,
  ) {
    return this.cashBankService.postTransaction(
      accountId,
      body.type,
      body.contra_account_id,
      Number(body.amount),
      new Date(body.date),
      body.description || '',
      body.idempotency_key,
      user.id,
      body.salary_payment_id,
    );
  }

  @Get('salary-refunds/eligible')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  getEligibleSalaryPaymentRefunds() {
    return this.cashBankService.getEligibleSalaryPaymentRefunds();
  }

  @Post('transfer')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  transfer(
    @Body() body: CashBankTransferDto,
    @CurrentUser() user: any,
  ) {
    return this.cashBankService.transfer(
      body.from_account_id,
      body.to_account_id,
      body.amount,
      new Date(body.date),
      body.description || '',
      body.idempotency_key,
      user.id,
    );
  }

  @Get('accounts/:id/transactions')
  getTransactions(@Param('id') id: string, @Query('startDate') startDate?: string, @Query('endDate') endDate?: string) {
    return this.cashBankService.getTransactions(id, startDate, endDate);
  }

  @Get('accounts/:id/book')
  getBook(@Param('id') id: string, @Query('startDate') startDate?: string, @Query('endDate') endDate?: string) {
    return this.cashBankService.getBook(id, startDate, endDate);
  }
}
