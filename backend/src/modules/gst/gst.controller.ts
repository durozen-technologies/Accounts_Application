
import {
  Controller,
  Get,
  Patch,
  Post,
  Body,
  Query,
  Param,
  ParseUUIDPipe,
  UseGuards,
  Req,
} from '@nestjs/common';
import { Request } from 'express';

import { GstService } from './gst.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  ClassifyVendorBillItcDto,
  CreateTaxRateDto,
  UpdateTaxRateDto,
} from './dto/gst.dto';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Role } from '../../shared/enums/role.enum';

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
  getEffectiveTaxRate(
    @Query('taxType') taxType: string,
    @Query('date') date: string,
    @Query('hsnSac') hsnSac?: string,
    @Query('rate') rate?: string,
    @Query('taxName') taxName?: string,
  ) {
    return this.gstService.getEffectiveTaxRate(
      taxType,
      date,
      hsnSac,
      rate !== undefined && rate !== '' ? Number(rate) : undefined,
      taxName,
    );
  }

  @Post('gst/rates')
  @Roles(Role.CEO)
  async createTaxRate(
    @Body() data: CreateTaxRateDto,
    @CurrentUser() user: any,
    @Req() request: Request,
  ) {
    const taxRate = await this.gstService.createTaxRate(
      data as any,
      user.id,
      request.ip,
    );

    await this.notificationsService.notifyOtherRoleSafely(user.id, {
      type: 'GST_TAX_RATE_CREATED',
      message: `GST tax rate ${taxRate.tax_name || taxRate.id} was created.`,
    });

    return taxRate;
  }

  @Patch('gst/rates/:id')
  @Roles(Role.CEO)
  async updateTaxRate(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() data: UpdateTaxRateDto,
    @CurrentUser() user: any,
    @Req() request: Request,
  ) {
    const taxRate = await this.gstService.updateTaxRate(
      id,
      data as any,
      user.id,
      request.ip,
    );

    await this.notificationsService.notifyOtherRoleSafely(user.id, {
      type: 'GST_TAX_RATE_UPDATED',
      message: `GST tax rate ${taxRate.tax_name || taxRate.id} was updated.`,
    });

    return taxRate;
  }

  @Get('reports/gstr1')
  @Roles(Role.CEO)
  getGstr1(
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('financialYearId') financialYearId?: string,
  ) {
    return this.gstService.getGstr1Report(startDate, endDate, financialYearId);
  }

  @Get('reports/gstr3b')
  @Roles(Role.CEO)
  getGstr3b(
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('financialYearId') financialYearId?: string,
  ) {
    return this.gstService.getGstr3bReport(startDate, endDate, financialYearId);
  }

  @Get('reports/gst-summary')
  @Roles(Role.CEO)
  getGstSummary(
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('financialYearId') financialYearId?: string,
  ) {
    return this.gstService.getGstSummary(startDate, endDate, financialYearId);
  }

  @Get('gst/itc-reviews')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  getItcReviews(
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('financialYearId') financialYearId?: string,
  ) {
    return this.gstService.getItcReviews(startDate, endDate, financialYearId);
  }

  @Post('gst/vendor-bills/:id/itc-classification')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  classifyVendorBill(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ClassifyVendorBillItcDto,
    @CurrentUser() user: any,
    @Req() request?: Request,
  ) {
    return this.gstService.classifyVendorBill(
      id,
      body.status,
      user.id,
      body.notes,
      request?.ip,
    );
  }
}
