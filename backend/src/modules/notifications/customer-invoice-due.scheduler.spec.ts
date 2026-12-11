import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InvoiceStatus } from '../../shared/enums/invoice-status.enum';
import { Role } from '../../shared/enums/role.enum';
import { UserStatus } from '../../shared/enums/user-status.enum';
import { CustomerInvoiceDueScheduler } from './customer-invoice-due.scheduler';

describe('CustomerInvoiceDueScheduler', () => {
  const invoice = {
    id: 'invoice-id',
    invoice_number: 'INV-100',
    due_date: '2026-12-12',
    total_amount: '1250.00',
    balance_due: '750.00',
    status: InvoiceStatus.PARTIALLY_PAID,
    customer: { name: 'Acme Customer' },
  };
  const vendorBillRepository = { find: vi.fn().mockResolvedValue([]) };
  let invoiceRepository: { find: ReturnType<typeof vi.fn> };
  let userRepository: { find: ReturnType<typeof vi.fn> };
  let notificationsService: {
    createOrUpdateNotification: ReturnType<typeof vi.fn>;
  };

  function createScheduler() {
    return new CustomerInvoiceDueScheduler(
      invoiceRepository as never,
      userRepository as never,
      notificationsService as never,
      vendorBillRepository as never,
    );
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T00:00:00.000Z'));
    invoiceRepository = {
      find: vi.fn().mockResolvedValue([invoice]),
    };
    userRepository = {
      find: vi.fn().mockResolvedValue([{ id: 'active-user' }]),
    };
    notificationsService = {
      createOrUpdateNotification: vi.fn().mockResolvedValue(undefined),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('creates an advance reminder exactly two calendar days before due date', async () => {
    await createScheduler().processDueInvoiceNotifications();

    expect(invoiceRepository.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          due_date: expect.anything(),
          balance_due: expect.anything(),
        }),
        relations: { customer: true },
      }),
    );
    expect(
      notificationsService.createOrUpdateNotification,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'active-user',
        title: 'Customer invoice due in 2 days',
        message: expect.stringContaining('Payment due in 2 days.'),
        related_record_id: invoice.id,
        event_key: `customer-invoice-due:${invoice.id}:two-days`,
      }),
    );
    const data =
      notificationsService.createOrUpdateNotification.mock.calls[0][0];
    expect(data.message).toContain('Customer: Acme Customer');
    expect(data.message).toContain('Invoice Number: INV-100');
    expect(data.message).toContain('Invoice Amount:');
    expect(data.message).toContain('Outstanding Amount:');
    expect(data.message).toContain('₹750.00');
    expect(data.message).toContain('Due Date: 12 Dec 2026');
  });

  it('creates the due-today reminder on the invoice due date', async () => {
    const previousTimezone = process.env.TZ;
    process.env.TZ = 'Asia/Kolkata';
    vi.setSystemTime(new Date('2026-12-12T00:00:00.000Z'));
    invoiceRepository.find.mockResolvedValue([
      { ...invoice, due_date: new Date(2026, 11, 12) },
    ]);

    try {
      await createScheduler().processDueInvoiceNotifications();

      expect(
        notificationsService.createOrUpdateNotification,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Customer invoice due today',
          message: expect.stringContaining('Payment due today.'),
          event_key: `customer-invoice-due:${invoice.id}:due-today`,
        }),
      );
    } finally {
      if (previousTimezone === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = previousTimezone;
      }
    }
  });

  it('does not send a new reminder on the day between the two scheduled dates', async () => {
    vi.setSystemTime(new Date('2026-12-11T00:00:00.000Z'));
    invoiceRepository.find.mockResolvedValue([]);

    await createScheduler().processDueInvoiceNotifications();

    expect(
      invoiceRepository.find.mock.calls[0][0].where.due_date._value,
    ).toEqual(['2026-12-11', '2026-12-13']);
    expect(
      notificationsService.createOrUpdateNotification,
    ).not.toHaveBeenCalled();
  });

  it('excludes overdue, fully paid, cancelled, and reversed invoices', async () => {
    await createScheduler().processDueInvoiceNotifications();

    const conditions = invoiceRepository.find.mock.calls[0][0].where;
    expect(conditions.status._value).toEqual([
      InvoiceStatus.POSTED,
      InvoiceStatus.PARTIALLY_PAID,
    ]);
    expect(conditions.balance_due._type).toBe('moreThan');
    expect(conditions.due_date._value).toEqual(['2026-12-10', '2026-12-12']);
  });

  it('uses the latest stored outstanding balance for partial payments', async () => {
    invoiceRepository.find.mockResolvedValue([
      { ...invoice, balance_due: '125.45' },
    ]);

    await createScheduler().processDueInvoiceNotifications();

    expect(
      notificationsService.createOrUpdateNotification.mock.calls[0][0].message,
    ).toContain('₹125.45');
  });

  it('targets active CEO and accountant users and reuses the event key on repeated runs', async () => {
    userRepository.find.mockResolvedValue([
      { id: 'ceo-id' },
      { id: 'accountant-id' },
    ]);
    const scheduler = createScheduler();

    await scheduler.processDueInvoiceNotifications();
    await scheduler.processDueInvoiceNotifications();

    expect(userRepository.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: [
          { role: Role.CEO, status: UserStatus.ACTIVE },
          { role: Role.ACCOUNTANT, status: UserStatus.ACTIVE },
        ],
      }),
    );
    const eventKeys =
      notificationsService.createOrUpdateNotification.mock.calls.map(
        ([data]) => data.event_key,
      );
    expect(eventKeys).toEqual([
      `customer-invoice-due:${invoice.id}:two-days`,
      `customer-invoice-due:${invoice.id}:two-days`,
      `customer-invoice-due:${invoice.id}:two-days`,
      `customer-invoice-due:${invoice.id}:two-days`,
    ]);
  });

  it('runs a check when the scheduler starts after a server restart', () => {
    createScheduler().onModuleInit();

    expect(invoiceRepository.find).toHaveBeenCalledOnce();
  });
});
