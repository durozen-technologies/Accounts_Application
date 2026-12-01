import { Controller, Get, Post, Body, Query, UseGuards, Param } from '@nestjs/common';
import { GstService } from './gst.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../../shared/enums/role.enum';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ItcStatus } from './entities/itc-status.enum';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller()
export class GstController {
  constructor(private readonly gstService: GstService) {}

  @Get('gst/rates')
  getTaxRates() {
    return this.gstService.getTaxRates();
  }

  @Get('gst/rates/effective')
  getEffectiveTaxRate(@Query('taxType') taxType: string, @Query('date') date: string, @Query('hsnSac') hsnSac?: string) {
    return this.gstService.getEffectiveTaxRate(taxType, date, hsnSac);
  }

  @Post('gst/rates')
  @Roles(Role.CEO)
  createTaxRate(@Body() data: any) {
    return this.gstService.createTaxRate(data);
  }

  @Get('reports/gstr1')
  getGstr1(@Query('startDate') startDate?: string, @Query('endDate') endDate?: string) {
    return this.gstService.getGstr1Report(startDate, endDate);
  }

  @Get('reports/gstr3b')
  getGstr3b(@Query('startDate') startDate?: string, @Query('endDate') endDate?: string) {
    return this.gstService.getGstr3bReport(startDate, endDate);
  }

  @Get('reports/gst-summary')
  getGstSummary(@Query('startDate') startDate?: string, @Query('endDate') endDate?: string) {
    return this.gstService.getGstSummary(startDate, endDate);
  }

  @Post('gst/vendor-bills/:id/itc-classification')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  classifyVendorBill(@Param('id') id: string, @Body() body: { status: ItcStatus; notes?: string }, @CurrentUser() user: any) {
    return this.gstService.classifyVendorBill(id, body.status, user.id, body.notes);
  }
}
