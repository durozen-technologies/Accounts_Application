
import {
  Controller,
  Get,
  Put,
  Post,
  Body,
  UseGuards,
  Req,
  Param,
} from '@nestjs/common';

import { CompanyService } from './company.service';
import { CreateFinancialYearDto } from '../financial-years/dto/create-financial-year.dto';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';

import { Role } from '../../shared/enums/role.enum';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('company')
export class CompanyController {
  constructor(
    private readonly companyService: CompanyService,
  ) {}

  // ==============================
  // COMPANY SETTINGS
  // ==============================

  // CEO and Accountant can view settings
  @Get('settings')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  getSettings() {
    return this.companyService.getSettings();
  }

  // Only CEO can update company settings
  @Put('settings')
  @Roles(Role.CEO)
  updateSettings(
    @Body() data: any,
    @Req() req: any,
  ) {
    return this.companyService.updateSettings(
      data,
      req.user.id,
      req.ip,
    );
  }

  // ==============================
  // FINANCIAL YEARS
  // ==============================

  // CEO and Accountant can view financial years
  @Get('financial-years')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  getFinancialYears() {
    return this.companyService.getFinancialYears();
  }

  // CEO and Accountant can view active financial year
  @Get('financial-years/active')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  getActiveFinancialYear() {
    return this.companyService.getActiveFinancialYear();
  }

  // Only CEO can create financial years
  @Post('financial-years')
  @Roles(Role.CEO)
  createFinancialYear(
    @Body() data: CreateFinancialYearDto,
    @Req() req: any,
  ) {
    return this.companyService.createFinancialYear(
      data,
      req.user.id,
      req.ip,
    );
  }

  @Post('financial-years/:id/close')
  @Roles(Role.CEO)
  closeFinancialYear(@Param('id') id: string, @Req() req: any) {
    return this.companyService.closeFinancialYear(id, req.user.id, req.ip);
  }

  @Post('financial-years/:id/reopen')
  @Roles(Role.CEO)
  reopenFinancialYear(@Param('id') id: string, @Req() req: any) {
    return this.companyService.reopenFinancialYear(id, req.user.id, req.ip);
  }
}
