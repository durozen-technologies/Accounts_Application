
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

import { Request } from 'express';

import { FinancialYearsService } from './financial-years.service';

import { CreateFinancialYearDto } from './dto/create-financial-year.dto';
import { UpdateFinancialYearDto } from './dto/update-financial-year.dto';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

@Controller('financial-years')
@UseGuards(JwtAuthGuard)
export class FinancialYearsController {
  constructor(
    private readonly financialYearsService: FinancialYearsService,
  ) {}

  @Get()
  getFinancialYears() {
    return this.financialYearsService.getFinancialYears();
  }

  @Get('active')
  getActiveFinancialYear() {
    return this.financialYearsService.getActiveFinancialYear();
  }

  @Get(':id')
  getFinancialYearById(
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.financialYearsService.getFinancialYearById(id);
  }

  @Post()
  createFinancialYear(
    @Body() dto: CreateFinancialYearDto,
    @Req() req: Request,
  ) {
    return this.financialYearsService.createFinancialYear(
      dto,
      req.user?.['id'],
      req.ip,
    );
  }

  @Put(':id')
  updateFinancialYear(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateFinancialYearDto,
    @Req() req: Request,
  ) {
    return this.financialYearsService.updateFinancialYear(
      id,
      dto,
      req.user?.['id'],
      req.ip,
    );
  }

  @Patch(':id/activate')
  activateFinancialYear(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.financialYearsService.activateFinancialYear(
      id,
      req.user?.['id'],
      req.ip,
    );
  }

  @Patch(':id/close')
  closeFinancialYear(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.financialYearsService.closeFinancialYear(
      id,
      req.user?.['id'],
      req.ip,
    );
  }

  @Delete(':id')
  deleteFinancialYear(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.financialYearsService.deleteFinancialYear(
      id,
      req.user?.['id'],
      req.ip,
    );
  }
}
