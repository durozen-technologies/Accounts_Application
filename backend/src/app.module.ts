
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';

import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ThrottlerModule } from '@nestjs/throttler';
import { ScheduleModule } from '@nestjs/schedule';
import { ROOT_ENV_PATH } from './config/root-env';

// Application modules
import { UsersModule } from './modules/users/users.module';
import { AuthModule } from './modules/auth/auth.module';
import { CompanyModule } from './modules/company/company.module';
import { FinancialYearsModule } from './modules/financial-years/financial-years.module';

import { CustomersModule } from './modules/customers/customers.module';
import { VendorsModule } from './modules/vendors/vendors.module';
import { AccountingModule } from './modules/accounting/accounting.module';

import { InvoicesModule } from './modules/invoices/invoices.module';
import { ReceivablesModule } from './modules/receivables/receivables.module';
import { VendorBillsModule } from './modules/vendor-bills/vendor-bills.module';
import { VendorDebitNotesModule } from './modules/vendor-debit-notes/vendor-debit-notes.module';
import { PayablesModule } from './modules/payables/payables.module';

import { ExpensesModule } from './modules/expenses/expenses.module';
import { EmployeesModule } from './modules/employees/employees.module';
import { PayrollModule } from './modules/payroll/payroll.module';

import { CashBankModule } from './modules/cash-bank/cash-bank.module';
import { GstModule } from './modules/gst/gst.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { ReportsModule } from './modules/reports/reports.module';

import { AttachmentsModule } from './modules/attachments/attachments.module';
import { AuditModule } from './modules/audit/audit.module';
import { NotificationsModule } from './modules/notifications/notifications.module';

import { CsrfGuard } from './shared/guards/csrf.guard';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ROOT_ENV_PATH,
    }),

    // Financial Year scheduler
    ScheduleModule.forRoot(),

    // API rate limiting
    ThrottlerModule.forRoot([
      {
        ttl: 60000,
        limit: 100,
      },
    ]),

   // PostgreSQL database connection
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const host = configService.getOrThrow<string>('DB_HOST');
        const port = Number(configService.getOrThrow<string>('DB_PORT'));
        const username = configService.getOrThrow<string>('DB_USER');
        const password = configService.getOrThrow<string>('DB_PASSWORD');
        const database = configService.getOrThrow<string>('DB_NAME');
        const sslSetting = configService
          .getOrThrow<string>('DB_SSL')
          .toLowerCase();

        if (
          !host.trim() ||
          !Number.isInteger(port) ||
          port < 1 ||
          port > 65535 ||
          !username.trim() ||
          !password ||
          !database.trim() ||
          !['true', 'false'].includes(sslSetting)
        ) {
          throw new Error('Database connection configuration is invalid.');
        }

        return {
          type: 'postgres' as const,
          host,
          port,
          username,
          password,
          database,
          ssl:
            sslSetting === 'true'
              ? { rejectUnauthorized: true }
              : false,
          autoLoadEntities: true,
          synchronize: false,
          retryAttempts: 5,
          retryDelay: 3000,
        };
      },
    }),

    // Application modules
    UsersModule,
    AuthModule,
    CompanyModule,
    FinancialYearsModule,

    CustomersModule,
    VendorsModule,
    AccountingModule,

    InvoicesModule,
    ReceivablesModule,
    VendorBillsModule,
    VendorDebitNotesModule,
    PayablesModule,

    ExpensesModule,
    EmployeesModule,
    PayrollModule,

    CashBankModule,
    GstModule,
    DashboardModule,
    ReportsModule,

    AttachmentsModule,
    AuditModule,
    NotificationsModule,
  ],

  providers: [
    {
      provide: APP_GUARD,
      useClass: CsrfGuard,
    },
  ],
})
export class AppModule {}
