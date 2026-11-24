
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { FinancialYearsController } from './financial-years.controller';
import { FinancialYearsService } from './financial-years.service';

// Reuse the existing FinancialYear entity
import { FinancialYear } from '../company/entities/financial-year.entity';

// Audit module
import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([FinancialYear]),
    AuditModule,
  ],

  controllers: [
    FinancialYearsController,
  ],

  providers: [
    FinancialYearsService,
  ],

  exports: [
    FinancialYearsService,
  ],
})
export class FinancialYearsModule {}
