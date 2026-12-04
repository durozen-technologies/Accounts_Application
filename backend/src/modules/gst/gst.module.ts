import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { TaxRate } from './entities/tax-rate.entity';
import { Invoice } from '../invoices/entities/invoice.entity';
import { VendorBill } from '../vendor-bills/entities/vendor-bill.entity';
import { CreditNote } from '../invoices/entities/credit-note.entity';
import { JournalEntryLine } from '../accounting/entities/journal-entry-line.entity';
import { ChartOfAccounts } from '../accounting/entities/chart-of-accounts.entity';
import { GstService } from './gst.service';
import { GstController } from './gst.controller';
import { VendorBillItcClassification } from './entities/vendor-bill-itc-classification.entity';
import { FinancialYear } from '../company/entities/financial-year.entity';
import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      TaxRate,
      Invoice,
      VendorBill,
      CreditNote,
      JournalEntryLine,
      ChartOfAccounts,
      VendorBillItcClassification,
      FinancialYear,
    ]),
    AuditModule,
  ],
  controllers: [GstController],
  providers: [GstService],
  exports: [GstService],
})
export class GstModule {}
