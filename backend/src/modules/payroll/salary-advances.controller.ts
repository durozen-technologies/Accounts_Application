
import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';

import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';

import { Role } from '../../shared/enums/role.enum';
import { CreateSalaryAdvanceDto } from './dto/create-salary-advance.dto';
import { SalaryAdvancesService } from './salary-advances.service';

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CEO, Role.ACCOUNTANT)
@Controller('payroll/advances')
export class SalaryAdvancesController {
  constructor(
    private readonly salaryAdvancesService: SalaryAdvancesService,
  ) {}

  @Post()
  create(
    @Body() dto: CreateSalaryAdvanceDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.salaryAdvancesService.create(dto, user.id);
  }

  @Get()
  findAll() {
    return this.salaryAdvancesService.findAll();
  }

  @Get(':id')
  findById(@Param('id') id: string) {
    return this.salaryAdvancesService.findById(id);
  }

  @Post(':id/approve')
  approve(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
  ) {
    return this.salaryAdvancesService.approve(id, user.id);
  }

  @Post(':id/reject')
  reject(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
  ) {
    return this.salaryAdvancesService.reject(id, user.id);
  }

  @Post(':id/activate')
  activate(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
  ) {
    return this.salaryAdvancesService.activate(id, user.id);
  }

  @Post(':id/cancel')
  cancel(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
  ) {
    return this.salaryAdvancesService.cancel(id, user.id);
  }

  @Post(':id/complete')
  complete(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
  ) {
    return this.salaryAdvancesService.complete(id, user.id);
  }
}
