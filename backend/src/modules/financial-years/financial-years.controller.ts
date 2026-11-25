
import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Param,
  Body,
  UseGuards,
  Req,
  ParseUUIDPipe,
} from '@nestjs/common';

import { FinancialYearsService } from './financial-years.service';

import { CreateFinancialYearDto } from './dto/create-financial-year.dto';
import { UpdateFinancialYearDto } from './dto/update-financial-year.dto';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';

import { Role } from '../../shared/enums/role.enum';

import { AuthenticatedRequest } from
  '../../shared/interfaces/authenticated-request.interface';

@Controller('financial-years')
@UseGuards(JwtAuthGuard, RolesGuard)
export class FinancialYearsController {
  constructor(
    private readonly financialYearsService: FinancialYearsService,
  ) {}

  // ==========================================
  // VIEW FINANCIAL YEARS
  // CEO AND ACCOUNTANT
  // ==========================================

  @Get()
  @Roles(Role.CEO, Role.ACCOUNTANT)
  getFinancialYears() {
    return this.financialYearsService.getFinancialYears();
  }

  @Get('active')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  getActiveFinancialYear() {
    return this.financialYearsService.getActiveFinancialYear();
  }

  @Get(':id')
  @Roles(Role.CEO, Role.ACCOUNTANT)
  getFinancialYearById(
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.financialYearsService.getFinancialYearById(id);
  }

  // ==========================================
  // CREATE FINANCIAL YEAR
  // CEO ONLY
  // ==========================================

  @Post()
  @Roles(Role.CEO)
  createFinancialYear(
    @Body() dto: CreateFinancialYearDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.financialYearsService.createFinancialYear(
      dto,
      req.user.id,
      req.ip,
    );
  }

  // ==========================================
  // UPDATE FINANCIAL YEAR
  // CEO ONLY
  // ==========================================

  @Put(':id')
  @Roles(Role.CEO)
  updateFinancialYear(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateFinancialYearDto,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.financialYearsService.updateFinancialYear(
      id,
      dto,
      req.user.id,
      req.ip,
    );
  }

  // ==========================================
  // ACTIVATE FINANCIAL YEAR
  // CEO ONLY
  // ==========================================

  @Patch(':id/activate')
  @Roles(Role.CEO)
  activateFinancialYear(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.financialYearsService.activateFinancialYear(
      id,
      req.user.id,
      req.ip,
    );
  }

  // ==========================================
  // CLOSE FINANCIAL YEAR
  // CEO ONLY
  // ==========================================

  @Patch(':id/close')
  @Roles(Role.CEO)
  closeFinancialYear(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.financialYearsService.closeFinancialYear(
      id,
      req.user.id,
      req.ip,
    );
  }

  // ==========================================
  // DELETE FINANCIAL YEAR
  // CEO ONLY
  // ==========================================

  @Delete(':id')
  @Roles(Role.CEO)
  deleteFinancialYear(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ) {
    return this.financialYearsService.deleteFinancialYear(
      id,
      req.user.id,
      req.ip,
    );
  }
}
