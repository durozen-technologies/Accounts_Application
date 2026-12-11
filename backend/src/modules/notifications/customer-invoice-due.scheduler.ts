import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { In, MoreThan, Repository } from 'typeorm';

import { BillStatus } from '../../shared/enums/bill-status.enum';
import { getCalendarDateString } from '../../shared/utils/ageing.util';
import { Invoice } from '../invoices/entities/invoice.entity';
import { InvoiceStatus } from '../../shared/enums/invoice-status.enum';
import { VendorBill } from '../vendor-bills/entities/vendor-bill.entity';
import { User } from '../users/entities/user.entity';
import { Role } from '../../shared/enums/role.enum';
import { UserStatus } from '../../shared/enums/user-status.enum';
import { NotificationsService } from './notifications.service';

type DueNotificationType = 'two-days' | 'due-today';

@Injectable()
export class CustomerInvoiceDueScheduler implements OnModuleInit {
  private readonly logger = new Logger(CustomerInvoiceDueScheduler.name);
  private isRunning = false;

  constructor(
    @InjectRepository(Invoice)
    private readonly invoiceRepository: Repository<Invoice>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly notificationsService: NotificationsService,
    @InjectRepository(VendorBill)
    private readonly vendorBillRepository: Repository<VendorBill>,
  ) {}

  onModuleInit(): void {
    void this.processDueInvoiceNotifications();
  }

  @Cron('0 */15 * * * *', { timeZone: 'Asia/Kolkata' })
  async processDueInvoiceNotifications(): Promise<void> {
    if (this.isRunning) {
      return;
    }

    this.isRunning = true;
    try {
      await this.generateDueInvoiceNotifications();
    } catch (error) {
      this.logger.error(
        'Customer invoice due-date notification processing failed.',
        error instanceof Error ? error.stack : String(error),
      );
    }

    try {
      await this.generateDueVendorBillNotifications();
    } catch (error) {
      this.logger.error(
        'Vendor bill due-date notification processing failed.',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.isRunning = false;
    }
  }

  private async generateDueInvoiceNotifications(): Promise<void> {
    const today = this.getTodayInIndia();
    const twoDaysFromNow = this.addCalendarDays(today, 2);
    const invoices = await this.invoiceRepository.find({
      where: {
        status: In([InvoiceStatus.POSTED, InvoiceStatus.PARTIALLY_PAID]),
        balance_due: MoreThan(0),
        due_date: In([today, twoDaysFromNow]),
      },
      relations: { customer: true },
    });

    if (invoices.length === 0) {
      return;
    }

    const users = await this.userRepository.find({
      where: [
        { role: Role.CEO, status: UserStatus.ACTIVE },
        { role: Role.ACCOUNTANT, status: UserStatus.ACTIVE },
      ],
      select: { id: true },
    });

    for (const invoice of invoices) {
      const dueDate = getCalendarDateString(invoice.due_date);
      const notificationType: DueNotificationType =
        dueDate === today ? 'due-today' : 'two-days';
      const description =
        notificationType === 'due-today'
          ? 'Payment due today.'
          : 'Payment due in 2 days.';
      const message = [
        `Customer: ${invoice.customer?.name ?? 'Unknown customer'}`,
        `Invoice Number: ${invoice.invoice_number ?? 'Unknown'}`,
        `Invoice Amount: ${this.formatAmount(invoice.total_amount)}`,
        `Outstanding Amount: ${this.formatAmount(invoice.balance_due)}`,
        `Due Date: ${this.formatDueDate(dueDate)}`,
        '',
        description,
      ].join('\n');

      await Promise.all(
        users.map((user) =>
          this.notificationsService.createOrUpdateNotification({
            user_id: user.id,
            title:
              notificationType === 'due-today'
                ? 'Customer invoice due today'
                : 'Customer invoice due in 2 days',
            message,
            type: 'WARNING',
            module: 'invoices',
            related_record_id: invoice.id,
            event_key: `customer-invoice-due:${invoice.id}:${notificationType}`,
          }),
        ),
      );
    }
  }

  private async generateDueVendorBillNotifications(): Promise<void> {
    const today = this.getTodayInIndia();
    const twoDaysFromNow = this.addCalendarDays(today, 2);
    const bills = await this.vendorBillRepository.find({
      where: {
        status: In([BillStatus.POSTED, BillStatus.PARTIALLY_PAID]),
        balance_due: MoreThan(0),
        due_date: In([today, twoDaysFromNow]),
      },
      relations: { vendor: true },
    });

    if (bills.length === 0) {
      return;
    }

    const users = await this.userRepository.find({
      where: [
        { role: Role.CEO, status: UserStatus.ACTIVE },
        { role: Role.ACCOUNTANT, status: UserStatus.ACTIVE },
      ],
      select: { id: true },
    });

    for (const bill of bills) {
      const dueDate = getCalendarDateString(bill.due_date);
      const notificationType: DueNotificationType =
        dueDate === today ? 'due-today' : 'two-days';
      const description =
        notificationType === 'due-today'
          ? 'Payment due today.'
          : 'Payment due in 2 days.';
      const message = [
        `Vendor: ${bill.vendor?.name ?? 'Unknown vendor'}`,
        `Vendor Bill Number: ${bill.bill_number ?? 'Unknown'}`,
        `Bill Amount: ${this.formatAmount(bill.total_amount)}`,
        `Outstanding Payable Amount: ${this.formatAmount(bill.balance_due)}`,
        `Due Date: ${this.formatDueDate(dueDate)}`,
        '',
        description,
      ].join('\n');

      await Promise.all(
        users.map((user) =>
          this.notificationsService.createOrUpdateNotification({
            user_id: user.id,
            title:
              notificationType === 'due-today'
                ? 'Vendor bill due today'
                : 'Vendor bill due in 2 days',
            message,
            type: 'WARNING',
            module: 'vendor-bills',
            related_record_id: bill.id,
            event_key: `vendor-bill-due:${bill.id}:${notificationType}`,
          }),
        ),
      );
    }
  }

  private getTodayInIndia(): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const part = (type: string) =>
      parts.find((value) => value.type === type)?.value ?? '';

    return `${part('year')}-${part('month')}-${part('day')}`;
  }

  private addCalendarDays(date: string, days: number): string {
    const value = new Date(`${date}T00:00:00.000Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
  }

  private formatDueDate(date: string): string {
    const [year, month, day] = date.split('-').map(Number);
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(new Date(Date.UTC(year, month - 1, day)));
  }

  private formatAmount(amount: number | string): string {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number(amount));
  }
}
