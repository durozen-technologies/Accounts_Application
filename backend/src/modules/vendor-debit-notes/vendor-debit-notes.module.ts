
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { VendorDebitNote } from './entities/vendor-debit-note.entity';
import { VendorBill } from '../vendor-bills/entities/vendor-bill.entity';

import { VendorDebitNotesService } from './vendor-debit-notes.service';
import { VendorDebitNotesController } from './vendor-debit-notes.controller';

import { AccountingModule } from '../accounting/accounting.module';
import { CompanyModule } from '../company/company.module';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      VendorDebitNote,
      VendorBill,
    ]),
    AccountingModule,
    CompanyModule,
    AuditModule,
    NotificationsModule,
  ],
  controllers: [VendorDebitNotesController],
  providers: [VendorDebitNotesService],
  exports: [VendorDebitNotesService],
})
export class VendorDebitNotesModule {}
