import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  UseGuards,
  Query,
  Headers,
} from '@nestjs/common';
import { PayrollService } from './payroll.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../../shared/enums/role.enum';
import { RecordSalaryPaymentDto } from './dto/record-salary-payment.dto';
import { ReversePayrollDto } from './dto/reverse-payroll.dto';
import { ReversalPermissionGuard } from '../auth/guards/reversal-permission.guard';
import { RequireReversalPage } from '../auth/decorators/reversal-page.decorator';
import { ReversalPage } from '../../shared/enums/reversal-page.enum';

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CEO, Role.ACCOUNTANT)
@Controller('payroll')
export class PayrollController {
  constructor(private readonly payrollService: PayrollService) {}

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

  @Get('employee/:employeeId/payment-history')
  getEmployeeSalaryPaymentHistory(@Param('employeeId') employeeId: string) {
    return this.payrollService.getEmployeeSalaryPaymentHistory(employeeId);
  }

  @Post('draft')
  async saveDraft(
    @Body('month') month: number,
    @Body('year') year: number,
    @CurrentUser() user: { id: string; name: string; role: Role },
  ) {
    return this.payrollService.saveDraft(
      Number(month),
      Number(year),
      user.id,
      user,
    );
  }

  @Post('calculate')
  async calculate(
    @Body('month') month: number,
    @Body('year') year: number,
    @CurrentUser() user: { id: string; name: string; role: Role },
  ) {
    return this.payrollService.calculatePayroll(
      Number(month),
      Number(year),
      user.id,
      user,
    );
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.payrollService.findById(id);
  }

  @Post(':id/approve')
  approvePayroll(
    @Param('id') id: string,
    @CurrentUser() user: { id: string; name: string; role: Role },
  ) {
    return this.payrollService.approvePayroll(id, user.id, user);
  }

  @Post(':id/post')
  postPayroll(
    @Param('id') id: string,
    @CurrentUser() user: { id: string; name: string; role: Role },
  ) {
    return this.payrollService.postPayroll(id, user.id, user);
  }

  @Post(':id/reverse')
  @RequireReversalPage(ReversalPage.EMPLOYEE_PAYROLL)
  @UseGuards(ReversalPermissionGuard)
  reversePayroll(
    @Param('id') id: string,
    @Body() dto: ReversePayrollDto,
    @CurrentUser() user: { id: string; name: string; role: Role },
  ) {
    return this.payrollService.reversePayroll(id, dto.reason, user.id, user);
  }

  @Post(':id/items/:itemId/reverse')
  @RequireReversalPage(ReversalPage.EMPLOYEE_PAYROLL)
  @UseGuards(ReversalPermissionGuard)
  reversePayrollItem(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() dto: ReversePayrollDto,
    @CurrentUser() user: { id: string; name: string; role: Role },
  ) {
    return this.payrollService.reversePayrollItem(
      id,
      itemId,
      dto.reason,
      user.id,
      user,
    );
  }

  @Post(':id/payments')
  async recordSalaryPayment(
    @Param('id') runId: string,
    @Body() dto: RecordSalaryPaymentDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @CurrentUser() user: { id: string; name: string; role: Role },
  ) {
    return this.payrollService.recordSalaryPayment(
      runId,
      dto.item_id,
      dto.bank_account_id,
      dto.payment_mode,
      user.id,
      dto.amount,
      idempotencyKey ?? dto.idempotency_key,
      user,
    );
  }

  @Get(':id/payslips')
  getPayslips(@Param('id') id: string) {
    return this.payrollService.getPayslips(id);
  }

  @Get(':id/items/:itemId/payments')
  getPayrollItemSalaryPaymentHistory(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
  ) {
    return this.payrollService.getPayrollItemSalaryPaymentHistory(id, itemId);
  }
}
