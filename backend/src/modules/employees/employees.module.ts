
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Employee } from './entities/employee.entity';
import { EmployeeDataEncryptionService } from './employee-data-encryption.service';
import { EmployeesService } from './employees.service';
import { EmployeesController } from './employees.controller';

import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Employee]),
    AuditModule,
  ],
  controllers: [EmployeesController],
  providers: [EmployeeDataEncryptionService, EmployeesService],
  exports: [EmployeesService],
})
export class EmployeesModule {}
