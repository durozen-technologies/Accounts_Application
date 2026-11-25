
import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  UseGuards,
} from '@nestjs/common';

import { GstService } from './gst.service';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../../shared/enums/role.enum';

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class GstController {
  constructor(private readonly gstService: GstService) {}

  // CEO and Accountant can view GST rates
  @Get('gst/rates')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  getTaxRates() {
    return this.gstService.getTaxRates();
  }

  // Only CEO can create GST rates
  @Post('gst/rates')
  @Roles(Role.CEO)
  createTaxRate(@Body() data: any) {
    return this.gstService.createTaxRate(data);
  }

  // CEO and Accountant can view GSTR-1
  @Get('reports/gstr1')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  getGstr1(
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    return this.gstService.getGstr1Report(startDate, endDate);
  }

  // CEO and Accountant can view GSTR-3B
  @Get('reports/gstr3b')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  getGstr3b(
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    return this.gstService.getGstr3bReport(startDate, endDate);
  }

  // CEO and Accountant can view GST summary
  @Get('reports/gst-summary')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  getGstSummary(
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    return this.gstService.getGstr3bReport(startDate, endDate);
  }
}
