import {
  Controller,
  Get,
  Post,
  Param,
  Body,
  Query,
  UseGuards,
  Headers,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  ReceivablesService,
} from './receivables.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateReceiptDto, AllocateAdvanceDto, ReverseReceiptDto } from './dto/receipt.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../../shared/enums/role.enum';

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CEO, Role.ACCOUNTANT)
@Controller('receipts')
export class ReceivablesController {
  constructor(
    private readonly receivablesService: ReceivablesService,
    private readonly notificationsService: NotificationsService,
  ) {}

  @Get()
  findAll(@Query('customer_id') customerId?: string) {
    return this.receivablesService.findAll(customerId);
  }

  @Get('ageing')
  getAgeing() {
    return this.receivablesService.getAgeingReport();
  }

  @Get('outstanding-invoices')
  getOutstandingInvoices(@Query('customer_id') customerId?: string) {
    return this.receivablesService.getOutstandingInvoices(customerId);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.receivablesService.findById(id);
  }

  @Post()
  createReceipt(
    @Body() dto: CreateReceiptDto,
    @CurrentUser() user: any,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.receivablesService
      .createReceipt(dto, user.id, idempotencyKey)
      .then(async (receipt) => {
        await this.notificationsService.notifyOtherRoleSafely(
          user.id,
          {
            type: 'CUSTOMER_RECEIPT_RECORDED',
            deduplicate: true,
            message: `Customer receipt ${receipt.id} has been recorded successfully.`,
          },
        );
        return receipt;
      });
  }

  @Get(':id/pdf')
  async downloadPdf(
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const pdf = await this.receivablesService.generateReceiptPdf(id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${pdf.filename}"`,
      'Content-Length': pdf.buffer.length,
    });
    res.end(pdf.buffer);
  }

  @Post(':id/allocate')
  allocateAdvance(
    @Param('id') id: string,
    @Body() dto: AllocateAdvanceDto,
    @CurrentUser() user: any,
  ) {
    return this.receivablesService
      .allocateAdvance(id, dto, user.id)
      .then(async (receipt) => {
        await this.notificationsService.notifyOtherRoleSafely(
          user.id,
          {
            type: 'CUSTOMER_RECEIPT_ALLOCATED',
            message: `Customer receipt ${receipt.id} has been allocated.`,
          },
        );
        return receipt;
      });
  }

  @Get(':id/history')
  getHistory(@Param('id') id: string) {
    return this.receivablesService.getReceiptHistory(id);
  }

  @Post(':id/reverse')
  @Roles(Role.CEO)
  reverseReceipt(
    @Param('id') id: string,
    @Body() dto: ReverseReceiptDto,
    @CurrentUser() user: any,
  ) {
    return this.receivablesService
      .reverseReceipt(id, dto, user.id)
      .then(async (receipt) => {
        await this.notificationsService.notifyOtherRoleSafely(
          user.id,
          {
            type: 'CUSTOMER_RECEIPT_REVERSED',
            deduplicate: true,
            message: `Customer receipt ${receipt.id} has been reversed.`,
          },
        );
        return receipt;
      });
  }
}
