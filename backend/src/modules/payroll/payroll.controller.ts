import { Controller, Get, Post, Param, Body, UseGuards } from '@nestjs/common';
import { PayrollService } from './payroll.service';
import { NotificationsService } from '../notifications/notifications.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('payroll')
export class PayrollController {
  constructor(
    private readonly payrollService: PayrollService,
    private readonly notificationsService: NotificationsService,
  ) {}

  @Get()
  findAll() {
    return this.payrollService.findAll();
  }

  @Post('calculate')
  async calculate(
    @Body('month') month: number,
    @Body('year') year: number,
    @CurrentUser() user: any,
  ) {
    const payroll = await this.payrollService.calculatePayroll(
      Number(month),
      Number(year),
      user.id,
    );
    await this.notificationsService.notifyOtherRoleSafely(user.id, {
      type: 'PAYROLL_PROCESSED',
      deduplicate: true,
      message: `Payroll run ${payroll.id} has been processed successfully.`,
    });
    return payroll;
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.payrollService.findById(id);
  }

  @Post(':id/post')
  async postPayroll(@Param('id') id: string, @CurrentUser() user: any) {
    const payroll = await this.payrollService.postPayroll(id, user.id);
    await this.notificationsService.notifyOtherRoleSafely(user.id, {
      type: 'PAYROLL_POSTED',
      deduplicate: true,
      message: `Payroll run ${payroll.id} has been posted successfully.`,
    });
    return payroll;
  }

  @Post(':id/payments')
  async recordSalaryPayment(
    @Body('item_id') itemId: string,
    @Body('bank_account_id') bankAccountId: string,
    @Body('payment_mode') paymentMode: any,
    @CurrentUser() user: any,
  ) {
    const payment = await this.payrollService.recordSalaryPayment(
      itemId,
      bankAccountId,
      paymentMode,
      user.id,
    );
    await this.notificationsService.notifyOtherRoleSafely(user.id, {
      type: 'SALARY_PAYMENT_RECORDED',
      deduplicate: true,
      message: `Salary payment ${payment.id} has been recorded successfully.`,
    });
    return payment;
  }

  @Get(':id/payslips')
  getPayslips(@Param('id') id: string) {
    return this.payrollService.getPayslips(id);
  }
}
