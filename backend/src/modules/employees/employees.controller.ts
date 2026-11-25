
import {
  Controller,
  Get,
  Post,
  Put,
  Param,
  Body,
  UseGuards,
  Req,
} from '@nestjs/common';

import { Request } from 'express';

import { EmployeesService } from './employees.service';

import { CreateEmployeeDto } from './dto/create-employee.dto';

import { UpdateEmployeeDto } from './dto/update-employee.dto';

import { EmployeeDetailsResponse } from './dto/employee-details-response.dto';

import { Employee } from './entities/employee.entity';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

import { RolesGuard } from '../auth/guards/roles.guard';

@UseGuards(JwtAuthGuard, RolesGuard)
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
      name: employee.name,
      department: employee.department,
      designation: employee.designation,
      joining_date: employee.joining_date,
      status: employee.status,
      basic_salary: employee.basic_salary,
      hra: employee.hra,
      allowances: employee.allowances,
    };
  }

  @Get()
  findAll() {
    return this.employeesService.findAll();
  }

  @Post()
  async create(
    @Req() req: Request,
    @Body() createEmployeeDto: CreateEmployeeDto,
  ): Promise<EmployeeDetailsResponse> {
    const userId = req.user?.['id'] as string;

    const employee = await this.employeesService.create(
      {
        ...createEmployeeDto,
        joining_date: new Date(
          createEmployeeDto.joining_date,
        ),
      },
      userId,
    );

    return this.toSafeResponse(employee);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.employeesService.findDetailsById(id);
  }

  @Put(':id')
  async update(
    @Req() req: Request,
    @Param('id') id: string,
    @Body() updateEmployeeDto: UpdateEmployeeDto,
  ): Promise<EmployeeDetailsResponse> {
    const userId = req.user?.['id'] as string;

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
      userId,
    );

    return this.toSafeResponse(employee);
  }
}
