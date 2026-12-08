
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { PayrollRun } from './entities/payroll-run.entity';
import { PayrollItem } from './entities/payroll-item.entity';
import { SalaryPayment } from './entities/salary-payment.entity';
import { EmployeeSalaryAdvance } from './entities/employee-salary-advance.entity';
import { EmployeeSalaryAdvanceRecoveryAllocation } from './entities/employee-salary-advance-recovery-allocation.entity';
import { Employee } from '../employees/entities/employee.entity';
import { EmployeeInactivePeriod } from '../employees/entities/employee-inactive-period.entity';
import { CashBankAccount } from '../cash-bank/entities/cash-bank-account.entity';

import { PayrollService } from './payroll.service';
import { PayrollController } from './payroll.controller';
import { SalaryAdvancesService } from './salary-advances.service';
import { SalaryAdvancesController } from './salary-advances.controller';

import { AccountingModule } from '../accounting/accounting.module';
import { CompanyModule } from '../company/company.module';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ReversalPermissionGuard } from '../auth/guards/reversal-permission.guard';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      PayrollRun,
      PayrollItem,
      SalaryPayment,
      EmployeeSalaryAdvance,
      EmployeeSalaryAdvanceRecoveryAllocation,
      Employee,
      EmployeeInactivePeriod,
      CashBankAccount,
    ]),
    AccountingModule,
    CompanyModule,
    AuditModule,
    NotificationsModule,
  ],
  // Register the static advances path before PayrollController's dynamic :id route.
  controllers: [SalaryAdvancesController, PayrollController],
  providers: [PayrollService, SalaryAdvancesService, ReversalPermissionGuard],
  exports: [PayrollService],
})
export class PayrollModule {}
