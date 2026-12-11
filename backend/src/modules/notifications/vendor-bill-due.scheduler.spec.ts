import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BillStatus } from '../../shared/enums/bill-status.enum';
import { Role } from '../../shared/enums/role.enum';
import { UserStatus } from '../../shared/enums/user-status.enum';
import { CustomerInvoiceDueScheduler } from './customer-invoice-due.scheduler';

describe('Vendor bill reminders', () => {
  const bill = {
    id: 'vendor-bill-id',
    bill_number: 'VB-100',
    vendor_bill_number: 'SUP-45',
    due_date: '2026-12-12',
    total_amount: '1250.00',
    balance_due: '750.00',
    status: BillStatus.PARTIALLY_PAID,
    vendor: { name: 'Acme Vendor' },
  };
  let invoiceRepository: { find: ReturnType<typeof vi.fn> };
  let billRepository: { find: ReturnType<typeof vi.fn> };
  let userRepository: { find: ReturnType<typeof vi.fn> };
  let notificationsService: {
    createOrUpdateNotification: ReturnType<typeof vi.fn>;
  };

  function createScheduler() {
    return new CustomerInvoiceDueScheduler(
      invoiceRepository as never,
      userRepository as never,
      notificationsService as never,
      billRepository as never,
    );
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T00:00:00.000Z'));
    invoiceRepository = {
      find: vi.fn().mockResolvedValue([]),
    };
    billRepository = {
      find: vi.fn().mockResolvedValue([bill]),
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

    expect(billRepository.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          due_date: expect.anything(),
          balance_due: expect.anything(),
        }),
        relations: { vendor: true },
      }),
    );
    expect(
      notificationsService.createOrUpdateNotification,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'active-user',
        title: 'Vendor bill due in 2 days',
        message: expect.stringContaining('Payment due in 2 days.'),
        module: 'vendor-bills',
        related_record_id: bill.id,
        event_key: `vendor-bill-due:${bill.id}:two-days`,
      }),
    );
    const data =
      notificationsService.createOrUpdateNotification.mock.calls[0][0];
    expect(data.message).toContain('Vendor: Acme Vendor');
    expect(data.message).toContain('Vendor Bill Number: VB-100');
    expect(data.message).toContain('Bill Amount:');
    expect(data.message).toContain('Outstanding Payable Amount:');
    expect(data.message).toContain('₹750.00');
    expect(data.message).toContain('Due Date: 12 Dec 2026');
  });

  it('creates the due-today reminder on the vendor bill due date', async () => {
    const previousTimezone = process.env.TZ;
    process.env.TZ = 'Asia/Kolkata';
    vi.setSystemTime(new Date('2026-12-12T00:00:00.000Z'));
    billRepository.find.mockResolvedValue([
      { ...bill, due_date: new Date(2026, 11, 12) },
    ]);

    try {
      await createScheduler().processDueInvoiceNotifications();

      expect(
        notificationsService.createOrUpdateNotification,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Vendor bill due today',
          message: expect.stringContaining('Payment due today.'),
          event_key: `vendor-bill-due:${bill.id}:due-today`,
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
    billRepository.find.mockResolvedValue([]);

    await createScheduler().processDueInvoiceNotifications();

    expect(billRepository.find.mock.calls[0][0].where.due_date._value).toEqual([
      '2026-12-11',
      '2026-12-13',
    ]);
    expect(
      notificationsService.createOrUpdateNotification,
    ).not.toHaveBeenCalled();
  });

  it('excludes overdue, fully paid, cancelled, and reversed bills', async () => {
    await createScheduler().processDueInvoiceNotifications();

    const conditions = billRepository.find.mock.calls[0][0].where;
    expect(conditions.status._value).toEqual([
      BillStatus.POSTED,
      BillStatus.PARTIALLY_PAID,
    ]);
    expect(conditions.balance_due._type).toBe('moreThan');
    expect(conditions.due_date._value).toEqual(['2026-12-10', '2026-12-12']);
  });

  it('uses the latest stored outstanding balance for partial payments', async () => {
    billRepository.find.mockResolvedValue([{ ...bill, balance_due: '125.45' }]);

    await createScheduler().processDueInvoiceNotifications();

    expect(
      notificationsService.createOrUpdateNotification.mock.calls[0][0].message,
    ).toContain('₹125.45');
  });

  it('targets active CEO and accountant users and reuses event keys', async () => {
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
      `vendor-bill-due:${bill.id}:two-days`,
      `vendor-bill-due:${bill.id}:two-days`,
      `vendor-bill-due:${bill.id}:two-days`,
      `vendor-bill-due:${bill.id}:two-days`,
    ]);
  });

  it('runs a check when the scheduler starts after a server restart', async () => {
    createScheduler().onModuleInit();

    await vi.waitFor(() => {
      expect(billRepository.find).toHaveBeenCalledOnce();
    });
  });
});
