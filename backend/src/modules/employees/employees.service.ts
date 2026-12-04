
import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';

import {
  QueryFailedError,
  Repository,
} from 'typeorm';

import { Employee } from './entities/employee.entity';

import { EmployeeStatus } from '../../shared/enums/employee-status.enum';

import { EmployeeListResponse } from './dto/employee-list-response.dto';

import { EmployeeDetailsResponse } from './dto/employee-details-response.dto';

import { AuditService } from '../audit/audit.service';

@Injectable()
export class EmployeesService {
  constructor(
    @InjectRepository(Employee)
    private readonly employeeRepository: Repository<Employee>,

    private readonly auditService: AuditService,
  ) {}

  // Fields permitted in employee audit snapshots.
  // Salary, PAN, UAN, ESI and bank details are excluded.
  private createAuditSnapshot(employee: Employee) {
    return {
      id: employee.id,
      employee_code: employee.employee_code,
      name: employee.name,
      department: employee.department,
      designation: employee.designation,
      joining_date: employee.joining_date,
      status: employee.status,
    };
  }

  async findAll(): Promise<EmployeeListResponse[]> {
    const employees = await this.employeeRepository.find({
      order: { name: 'ASC' },
    });

    return employees.map((employee) => ({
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
    }));
  }

  async findActive(): Promise<Employee[]> {
    return this.employeeRepository.find({
      where: { status: EmployeeStatus.ACTIVE },
      order: { name: 'ASC' },
    });
  }

  async findById(id: string): Promise<Employee> {
    const employee = await this.employeeRepository.findOne({
      where: { id },
    });

    if (!employee) {
      throw new NotFoundException('Employee not found');
    }

    return employee;
  }

  async findDetailsById(
    id: string,
  ): Promise<EmployeeDetailsResponse> {
    const employee = await this.findById(id);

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

  async create(
    data: Partial<Employee>,
    userId?: string,
  ): Promise<Employee> {
    if (!data.employee_code) {
      const count = await this.employeeRepository.count();

      data.employee_code = `EMP-${String(count + 1).padStart(4, '0')}`;
    }

    const existing = await this.employeeRepository.findOne({
      where: {
        employee_code: data.employee_code,
      },
    });

    if (existing) {
      throw new ConflictException(
        'Employee code already exists',
      );
    }

    const emp = this.employeeRepository.create(data);

    try {
      const savedEmployee =
        await this.employeeRepository.save(emp);

      // Record employee creation.
      await this.auditService.log({
        user_id: userId ?? null,
        action: 'CREATE_EMPLOYEE',
        entity_type: 'EMPLOYEE',
        entity_id: savedEmployee.id,
        new_values: this.createAuditSnapshot(savedEmployee),
      });

      return savedEmployee;
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        'code' in error.driverError &&
        error.driverError.code === '23505'
      ) {
        throw new ConflictException(
          'Employee code already exists',
        );
      }

      throw error;
    }
  }

  async update(
    id: string,
    data: Partial<Employee>,
    userId?: string,
  ): Promise<Employee> {
    const emp = await this.findById(id);

    const oldValues = this.createAuditSnapshot(emp);

    const updatePatch: Partial<Employee> =
      Object.fromEntries(
        Object.entries(data).filter(
          ([, value]) => value !== undefined,
        ),
      );

    if (Object.keys(updatePatch).length === 0) {
      throw new BadRequestException(
        'At least one employee field must be provided',
      );
    }

    if (
      updatePatch.employee_code !== undefined &&
      updatePatch.employee_code !== emp.employee_code
    ) {
      const existing = await this.employeeRepository.findOne({
        where: {
          employee_code: updatePatch.employee_code,
        },
      });

      if (existing && existing.id !== emp.id) {
        throw new ConflictException(
          'Employee code already exists',
        );
      }
    }

    Object.assign(emp, updatePatch);

    try {
      const updatedEmployee =
        await this.employeeRepository.save(emp);

      // Record employee update.
      await this.auditService.log({
        user_id: userId ?? null,
        action: 'UPDATE_EMPLOYEE',
        entity_type: 'EMPLOYEE',
        entity_id: updatedEmployee.id,
        old_values: oldValues,
        new_values: this.createAuditSnapshot(updatedEmployee),
      });

      return updatedEmployee;
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        'code' in error.driverError &&
        error.driverError.code === '23505'
      ) {
        throw new ConflictException(
          'Employee code already exists',
        );
      }

      throw error;
    }
  }
}
