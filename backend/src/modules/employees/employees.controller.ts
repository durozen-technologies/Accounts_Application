
import {
  Controller,
  Get,
  Post,
  Put,
  Param,
  Body,
  UseGuards,
} from '@nestjs/common';

import { EmployeesService } from './employees.service';

import { CreateEmployeeDto } from './dto/create-employee.dto';

import { UpdateEmployeeDto } from './dto/update-employee.dto';

import { EmployeeDetailsResponse } from './dto/employee-details-response.dto';
import { EmployeeSensitiveDetailsResponse } from './dto/employee-sensitive-details-response.dto';
import { EmployeeEmploymentStatusDto } from './dto/employee-employment-status.dto';
import { ResolveEmploymentHistoryDto } from './dto/resolve-employment-history.dto';

import { Employee } from './entities/employee.entity';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { Role } from '../../shared/enums/role.enum';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CEO, Role.ACCOUNTANT)
@Controller('employees')
export class EmployeesController {
  constructor(
    private readonly employeesService: EmployeesService,
  ) {}

  private toSafeResponse(
    employee: Employee,
  ): EmployeeDetailsResponse {
    return {
      id: employee.id,
      employee_code: employee.employee_code,
      employee_id: employee.employee_id,
      name: employee.name,
      department: employee.department,
      designation: employee.designation,
      joining_date: employee.joining_date,
      status: employee.status,
      basic_salary: employee.basic_salary,
      hra: employee.hra,
      allowances: employee.allowances,
      incentives: employee.incentives,
      deductions: employee.deductions,
    };
  }

  @Get()
  findAll() {
    return this.employeesService.findAll();
  }

  @Get(':id/sensitive-details')
  findSensitiveDetails(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
  ): Promise<EmployeeSensitiveDetailsResponse> {
    return this.employeesService.findSensitiveDetailsById(id, user.id);
  }

  @Get(':id/employment-history')
  findEmploymentHistory(@Param('id') id: string) {
    return this.employeesService.findEmploymentHistory(id);
  }

  @Post(':id/employment-history/resolve')
  resolveEmploymentHistory(
    @CurrentUser() user: { id: string; name: string; role: Role },
    @Param('id') id: string,
    @Body() dto: ResolveEmploymentHistoryDto,
  ) {
    return this.employeesService.resolveEmploymentHistory(
      id,
      dto,
      user.id,
      user,
    );
  }

  @Put(':id/employment-status')
  async updateEmploymentStatus(
    @CurrentUser() user: { id: string },
    @Param('id') id: string,
    @Body() dto: EmployeeEmploymentStatusDto,
  ): Promise<EmployeeDetailsResponse> {
    const employee = await this.employeesService.updateEmploymentStatus(
      id,
      dto,
      user.id,
    );
    return this.toSafeResponse(employee);
  }

  @Post()
  async create(
    @CurrentUser() user: { id: string },
    @Body() createEmployeeDto: CreateEmployeeDto,
  ): Promise<EmployeeDetailsResponse> {
    const employee = await this.employeesService.create(
      {
        ...createEmployeeDto,
        joining_date: new Date(
          createEmployeeDto.joining_date,
        ),
      },
      user.id,
    );

    return this.toSafeResponse(employee);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.employeesService.findDetailsById(id);
  }

  @Put(':id')
  async update(
    @CurrentUser() user: { id: string },
    @Param('id') id: string,
    @Body() updateEmployeeDto: UpdateEmployeeDto,
  ): Promise<EmployeeDetailsResponse> {
    const {
      joining_date,
      ...employeeData
    } = updateEmployeeDto;

    const employee = await this.employeesService.update(
      id,
      {
        ...employeeData,
        ...(joining_date !== undefined
          ? {
              joining_date: new Date(joining_date),
            }
          : {}),
      },
      user.id,
    );

    return this.toSafeResponse(employee);
  }
}
