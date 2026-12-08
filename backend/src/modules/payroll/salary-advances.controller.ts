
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
import { AuditActorContext } from '../audit/audit.service';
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
    @CurrentUser() user: { id: string } & AuditActorContext,
  ) {
    return this.salaryAdvancesService.create(dto, user.id, user);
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
    @CurrentUser() user: { id: string } & AuditActorContext,
  ) {
    return this.salaryAdvancesService.approve(id, user.id, user);
  }

  @Post(':id/reject')
  reject(
    @Param('id') id: string,
    @CurrentUser() user: { id: string } & AuditActorContext,
  ) {
    return this.salaryAdvancesService.reject(id, user.id, user);
  }

  @Post(':id/activate')
  activate(
    @Param('id') id: string,
    @CurrentUser() user: { id: string } & AuditActorContext,
  ) {
    return this.salaryAdvancesService.activate(id, user.id, user);
  }

  @Post(':id/cancel')
  cancel(
    @Param('id') id: string,
    @CurrentUser() user: { id: string } & AuditActorContext,
  ) {
    return this.salaryAdvancesService.cancel(id, user.id, user);
  }

  @Post(':id/complete')
  complete(
    @Param('id') id: string,
    @CurrentUser() user: { id: string } & AuditActorContext,
  ) {
    return this.salaryAdvancesService.complete(id, user.id, user);
  }
}
