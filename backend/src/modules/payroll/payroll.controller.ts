import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  UseGuards,
  Query,
} from '@nestjs/common';
import { PayrollService } from './payroll.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../../shared/enums/role.enum';

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CEO, Role.ACCOUNTANT)
@Controller('payroll')
export class PayrollController {
  constructor(
    private readonly payrollService: PayrollService,
  ) {}

  @Get()
  findAll() {
    return this.payrollService.findAll();
  }

  @Get('eligibility')
  getPayrollEligibility(
    @Query('month') month: string,
    @Query('year') year: string,
  ) {
    return this.payrollService.getPayrollEligibility(
      Number(month),
      Number(year),
    );
  }

  @Post('draft')
  async saveDraft(
    @Body('month') month: number,
    @Body('year') year: number,
    @CurrentUser() user: { id: string },
  ) {
    return this.payrollService.saveDraft(Number(month), Number(year), user.id);
  }

  @Post('calculate')
  async calculate(
    @Body('month') month: number,
    @Body('year') year: number,
    @CurrentUser() user: { id: string },
  ) {
    return this.payrollService.calculatePayroll(
      Number(month),
      Number(year),
      user.id,
    );
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.payrollService.findById(id);
  }

  @Post(':id/approve')
  approvePayroll(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.payrollService.approvePayroll(id, user.id);
  }

  @Post(':id/post')
  postPayroll(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.payrollService.postPayroll(id, user.id);
  }

  @Post(':id/payments')
  async recordSalaryPayment(
    @Body('item_id') itemId: string,
    @Body('bank_account_id') bankAccountId: string,
    @Body('payment_mode') paymentMode: any,
    @Body('amount') amount: number | string | undefined,
    @CurrentUser() user: { id: string },
  ) {
    return this.payrollService.recordSalaryPayment(
      itemId,
      bankAccountId,
      paymentMode,
      user.id,
      amount,
    );
  }

  @Get(':id/payslips')
  getPayslips(@Param('id') id: string) {
    return this.payrollService.getPayslips(id);
  }
}
