
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';

import { VendorBillsService } from './vendor-bills.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateVendorBillDto } from './dto/create-vendor-bill.dto';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CurrentUser } from '../../shared/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('vendor-bills')
export class VendorBillsController {
  constructor(
    private readonly vendorBillsService: VendorBillsService,
    private readonly notificationsService: NotificationsService,
  ) {}

  // CREATE VENDOR BILL
  @Post()
  async create(
    @Body() createVendorBillDto: CreateVendorBillDto,
    @CurrentUser() user: any,
  ) {
    const data = await this.vendorBillsService.create(
      createVendorBillDto,
      user.id,
      user.role,
    );

    if (data.status === 'POSTED') {
      await this.notificationsService.notifyOtherRoleSafely(
        user.id,
        {
          type: 'VENDOR_BILL_POSTED',
          deduplicate: true,
          message: `Vendor Bill ${data.id} has been posted successfully.`,
        },
      );
    }

    return {
      success: true,
      message:
        data.status === 'POSTED'
          ? 'Vendor bill posted successfully'
          : 'Vendor bill saved as draft',
      data,
    };
  }

  // GET ALL VENDOR BILLS
  @Get()
  async findAll(@Query() query: any) {
    const data = await this.vendorBillsService.findAll(query);

    return {
      success: true,
      data,
    };
  }

  @Get('summary')
  async getSummary() {
    const data = await this.vendorBillsService.getSummary();
    return {
      success: true,
      message: 'Vendor bill summary retrieved successfully',
      data,
    };
  }

  @Get(':id/pdf')
  async downloadPdf(
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    const pdf =
      await this.vendorBillsService.generatePurchaseBillPdf(id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${pdf.filename}"`,
      'Content-Length': pdf.buffer.length,
    });
    res.end(pdf.buffer);
  }

  // GET SINGLE VENDOR BILL
  @Get(':id')
  async findOne(
    @Param('id') id: string,
  ) {
    const data = await this.vendorBillsService.findOne(id);

    return {
      success: true,
      data,
    };
  }

  // UPDATE DRAFT VENDOR BILL
  @Patch(':id')
  async updateDraft(
    @Param('id') id: string,
    @Body() dto: Partial<CreateVendorBillDto>,
    @CurrentUser() user: any,
  ) {
    const data = await this.vendorBillsService.updateDraft(
      id,
      dto,
      user.id,
    );

    return {
      success: true,
      message: 'Draft vendor bill updated successfully',
      data,
    };
  }

  // DELETE DRAFT VENDOR BILL
  @Delete(':id')
  async deleteDraft(
    @Param('id') id: string,
    @CurrentUser() user: any,
  ) {
    const data = await this.vendorBillsService.deleteDraft(
      id,
      user.id,
    );

    return {
      success: true,
      message: 'Draft vendor bill deleted successfully',
      data,
    };
  }

  // POST VENDOR BILL TO ACCOUNTING
  @Post(':id/post')
  async postBill(
    @Param('id') id: string,
    @CurrentUser() user: any,
  ) {
    const data = await this.vendorBillsService.postBill(
      id,
      user.id,
    );

    await this.notificationsService.notifyOtherRoleSafely(
      user.id,
      {
        type: 'VENDOR_BILL_POSTED',
        deduplicate: true,
        message: `Vendor Bill ${data.id} has been posted successfully.`,
      },
    );

    return {
      success: true,
      message: 'Vendor bill posted to accounting ledger successfully',
      data,
    };
  }

  // CANCEL VENDOR BILL
  @Post(':id/cancel')
  async cancelBill(
    @Param('id') id: string,
    @Body('reason') reason: string,
    @CurrentUser() user: any,
  ) {
    const data = await this.vendorBillsService.cancelBill(
      id,
      reason || '',
      user.id,
    );

    await this.notificationsService.notifyOtherRoleSafely(
      user.id,
      {
        type: 'VENDOR_BILL_CANCELLED',
        deduplicate: true,
        message: `Vendor Bill ${data.id} has been cancelled.`,
      },
    );

    return {
      success: true,
      message: 'Vendor bill cancelled successfully',
      data,
    };
  }
}
