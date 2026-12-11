import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Query,
} from '@nestjs/common';
import { PayablesService } from './payables.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateVendorPaymentDto } from './dto/create-vendor-payment.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { UseGuards } from '@nestjs/common';
import { ReversalPermissionGuard } from '../auth/guards/reversal-permission.guard';
import { RequireReversalPage } from '../auth/decorators/reversal-page.decorator';
import { ReversalPage } from '../../shared/enums/reversal-page.enum';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('vendor-payments')
export class PayablesController {
  constructor(
    private readonly payablesService: PayablesService,
    private readonly notificationsService: NotificationsService,
  ) {}

  @Post()
  async createPayment(@Body() dto: CreateVendorPaymentDto, @CurrentUser() user: any) {
    const data = await this.payablesService.createPayment(dto, user.id);
    await this.notificationsService.notifyOtherRoleSafely(user.id, {
      type: 'VENDOR_PAYMENT_RECORDED',
      deduplicate: true,
      message: `Vendor Payment ${data.payment_number || data.id} has been recorded successfully.`,
    });
    return {
      success: true,
      message: 'Vendor payment recorded and allocated successfully',
      data,
    };
  }

  @Get()
  async findAllPayments(@Query() query: any) {
    const data = await this.payablesService.findAllPayments(query);
    return {
      success: true,
      data,
    };
  }

  @Get('summary')
  async getSummary() {
    const data = await this.payablesService.getSummary();
    return {
      success: true,
      message: 'Payables summary retrieved successfully',
      data,
    };
  }

    // ============================================
  // VENDOR ADVANCE BALANCES
  // ============================================

  @Get('advances')
  async getVendorAdvanceBalances() {
    const data =
      await this.payablesService.getVendorAdvanceBalances();

    return {
      success: true,
      message: 'Vendor advance balances retrieved successfully',
      data,
    };
  }

  @Get('ageing')
  async getPayablesAgeing() {
    const data = await this.payablesService.getPayablesAgeing();
    return {
      success: true,
      message: 'Payables ageing retrieved successfully',
      data,
    };
  }

  // APPLY EXISTING VENDOR ADVANCE TO A BILL
  @Post(':id/apply-advance')
  async applyVendorAdvance(
    @Param('id') paymentId: string,
    @Body('bill_id') billId: string,
    @Body('amount') amount: number,
    @CurrentUser() user: any,
  ) {
    const data = await this.payablesService.applyVendorAdvance(
      paymentId,
      billId,
      amount,
      user.id,
    );

    return {
      success: true,
      message: 'Vendor advance applied successfully',
      data,
    };
  }


  @Get(':id')
  async findOnePayment(@Param('id') id: string) {
    const data = await this.payablesService.findOnePayment(id);
    return {
      success: true,
      data,
    };
  }

  @Post(':id/reverse')
  @RequireReversalPage(ReversalPage.PAYABLES)
  @UseGuards(ReversalPermissionGuard)
  async reversePayment(
    @Param('id') id: string,
    @Body('reason') reason?: string,
    @CurrentUser() user?: any,
  ) {
    const data = await this.payablesService.reversePayment(id, reason || '', user?.id);
    await this.notificationsService.notifyOtherRoleSafely(user.id, {
      type: 'VENDOR_PAYMENT_REVERSED',
      deduplicate: true,
      message: `Vendor Payment ${data.payment_number || data.id} has been reversed.`,
    });
    return {
      success: true,
      message: 'Vendor payment reversed successfully',
      data,
    };
  }
}
