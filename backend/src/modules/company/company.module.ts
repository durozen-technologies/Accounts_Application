
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { CompanySettings } from './entities/company-settings.entity';
import { FinancialYear } from './entities/financial-year.entity';

import { CompanyService } from './company.service';
import { CompanyController } from './company.controller';

import { AuditModule } from '../audit/audit.module';
import { FinancialYearsModule } from '../financial-years/financial-years.module';
import { AttachmentsModule } from '../attachments/attachments.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      CompanySettings,
      FinancialYear,
    ]),
    AuditModule,
    FinancialYearsModule,
    AttachmentsModule,
  ],
  controllers: [CompanyController],
  providers: [CompanyService],
  exports: [CompanyService],
})
export class CompanyModule {}
