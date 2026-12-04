import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  Param,
  UseGuards,
} from '@nestjs/common';

import { GstService } from './gst.service';
import { NotificationsService } from '../notifications/notifications.service';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Role } from '../../shared/enums/role.enum';
import { ItcStatus } from './entities/itc-status.enum';

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class GstController {
  constructor(
    private readonly gstService: GstService,
    private readonly notificationsService: NotificationsService,
  ) {}

  @Get('gst/rates')
  @Roles(Role.CEO)
  getTaxRates() {
    return this.gstService.getTaxRates();
  }

  @Get('gst/rates/effective')
  getEffectiveTaxRate(@Query('taxType') taxType: string, @Query('date') date: string, @Query('hsnSac') hsnSac?: string) {
    return this.gstService.getEffectiveTaxRate(taxType, date, hsnSac);
  }

  @Post('gst/rates')
  @Roles(Role.CEO)
  async createTaxRate(
    @Body() data: any,
    @CurrentUser() user: any,
  ) {
    const taxRate = await this.gstService.createTaxRate(data);
    await this.notificationsService.notifyOtherRoleSafely(user.id, {
      type: 'GST_TAX_RATE_CREATED',
      message: `GST tax rate ${taxRate.tax_name || taxRate.id} was created.`,
    });
    return taxRate;
  }

  @Get('reports/gstr1')
  @Roles(Role.CEO)
  getGstr1(
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    return this.gstService.getGstr1Report(startDate, endDate);
  }

  @Get('reports/gstr3b')
  @Roles(Role.CEO)
  getGstr3b(
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    return this.gstService.getGstr3bReport(startDate, endDate);
  }

  @Get('reports/gst-summary')
  @Roles(Role.CEO)
  getGstSummary(
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    return this.gstService.getGstSummary(startDate, endDate);
  }

  @Post('gst/vendor-bills/:id/itc-classification')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  classifyVendorBill(
    @Param('id') id: string,
    @Body() body: { status: ItcStatus; notes?: string },
    @CurrentUser() user: any,
  ) {
    return this.gstService.classifyVendorBill(
      id,
      body.status,
      user.id,
      body.notes,
    );
  }
}
