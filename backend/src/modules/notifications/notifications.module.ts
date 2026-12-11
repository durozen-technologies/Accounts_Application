
import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Notification } from './entities/notification.entity';
import { User } from '../users/entities/user.entity';
import { Invoice } from '../invoices/entities/invoice.entity';
import { VendorBill } from '../vendor-bills/entities/vendor-bill.entity';
import { NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { CustomerInvoiceDueScheduler } from './customer-invoice-due.scheduler';

@Global()
@Module({
  imports: [
    TypeOrmModule.forFeature([Notification, User, Invoice, VendorBill]),
  ],
  controllers: [
    NotificationsController,
  ],
  providers: [
    NotificationsService,
    CustomerInvoiceDueScheduler,
  ],
  exports: [
    NotificationsService,
  ],
})
export class NotificationsModule {}
