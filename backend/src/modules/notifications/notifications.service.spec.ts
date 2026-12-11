import { describe, expect, it, vi } from 'vitest';
import { Role } from '../../shared/enums/role.enum';
import { UserStatus } from '../../shared/enums/user-status.enum';
import { Notification } from './entities/notification.entity';
import { NotificationsService } from './notifications.service';

describe('NotificationsService.notifyOtherRoleSafely', () => {
  it('uses an atomic event-key insert for permitted recipients', async () => {
    let insertedValues: Record<string, unknown> | undefined;
    const insertedEventKeys = new Set<string>();
    const insertBuilder = {
      insert: vi.fn(() => insertBuilder),
      into: vi.fn(() => insertBuilder),
      values: vi.fn((values: Record<string, unknown>) => {
        insertedValues = values;
        return insertBuilder;
      }),
      orIgnore: vi.fn(() => insertBuilder),
      execute: vi.fn(async () => {
        const eventKey = `${insertedValues?.user_id}:${insertedValues?.event_key}`;
        if (insertedEventKeys.has(eventKey)) return;
        insertedEventKeys.add(eventKey);
      }),
    };
    const notificationRepository = {
      create: vi.fn((values: Record<string, unknown>) => values),
      createQueryBuilder: vi.fn(() => insertBuilder),
    };
    const userRepository = {
      findOne: vi.fn().mockResolvedValue({
        id: 'ceo-id',
        role: Role.CEO,
      }),
      find: vi.fn().mockResolvedValue([
        { id: 'accountant-id' },
        { id: 'ceo-id' },
      ]),
    };
    const service = new NotificationsService(
      notificationRepository as never,
      userRepository as never,
    );

    await service.notifyOtherRoleSafely('ceo-id', {
      title: 'Employee updated',
      message: 'An employee record has been updated.',
      type: 'EMPLOYEE_UPDATED',
      module: 'employees',
      related_record_id: 'employee-id',
      event_key: 'audit:audit-log-id:notification',
    });
    await service.notifyOtherRoleSafely('ceo-id', {
      title: 'Employee updated',
      message: 'An employee record has been updated.',
      type: 'EMPLOYEE_UPDATED',
      module: 'employees',
      related_record_id: 'employee-id',
      event_key: 'audit:audit-log-id:notification',
    });

    expect(userRepository.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          role: Role.ACCOUNTANT,
          status: UserStatus.ACTIVE,
        },
      }),
    );
    expect(notificationRepository.createQueryBuilder).toHaveBeenCalled();
    expect(insertBuilder.orIgnore).toHaveBeenCalled();
    expect(insertBuilder.execute).toHaveBeenCalledTimes(2);
    expect(insertedEventKeys.size).toBe(1);
    expect(insertedValues).toMatchObject({
      user_id: 'accountant-id',
      title: 'Employee updated',
      type: 'EMPLOYEE_UPDATED',
      module: 'employees',
      related_record_id: 'employee-id',
      event_key: 'audit:audit-log-id:notification',
    });
    expect(insertBuilder.into).toHaveBeenCalledWith(Notification);
  });
});

describe('NotificationsService.createOrUpdateNotification', () => {
  it('upserts by the unique user event key without resetting read state', async () => {
    const insertBuilder = {
      insert: vi.fn(() => insertBuilder),
      into: vi.fn(() => insertBuilder),
      values: vi.fn(() => insertBuilder),
      orUpdate: vi.fn(() => insertBuilder),
      execute: vi.fn().mockResolvedValue(undefined),
    };
    const notificationRepository = {
      create: vi.fn((values: Record<string, unknown>) => values),
      createQueryBuilder: vi.fn(() => insertBuilder),
    };
    const service = new NotificationsService(
      notificationRepository as never,
      {} as never,
    );

    await service.createOrUpdateNotification({
      user_id: 'user-id',
      title: 'Invoice due',
      message: 'Outstanding amount: ₹750.00',
      type: 'WARNING',
      module: 'invoices',
      related_record_id: 'invoice-id',
      event_key: 'customer-invoice-due:invoice-id:two-days',
    });

    expect(insertBuilder.orUpdate).toHaveBeenCalledWith(
      ['title', 'message', 'type', 'module', 'related_record_id'],
      ['user_id', 'event_key'],
    );
    expect(insertBuilder.execute).toHaveBeenCalledOnce();
    expect(notificationRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'user-id',
        event_key: 'customer-invoice-due:invoice-id:two-days',
        read_at: null,
      }),
    );
  });
});

describe('NotificationsService notification access', () => {
  it('returns pagination data scoped to the authenticated user', async () => {
    const records = [{ id: 'notification-id', user_id: 'user-id' }];
    const notificationRepository = {
      findAndCount: vi.fn().mockResolvedValue([records, 1]),
    };
    const service = new NotificationsService(
      notificationRepository as never,
      {} as never,
    );

    const response = await service.getMyNotifications('user-id', 2, 10);

    expect(notificationRepository.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { user_id: 'user-id' },
        skip: 10,
        take: 10,
      }),
    );
    expect(response).toEqual({
      data: records,
      pagination: {
        total: 1,
        page: 2,
        limit: 10,
        totalPages: 1,
      },
    });
  });

  it('counts unread notifications only for the authenticated user', async () => {
    const notificationRepository = {
      count: vi.fn().mockResolvedValue(3),
    };
    const service = new NotificationsService(
      notificationRepository as never,
      {} as never,
    );

    await expect(service.getUnreadCount('user-id')).resolves.toEqual({
      unread_count: 3,
    });
    expect(notificationRepository.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ user_id: 'user-id' }),
      }),
    );
  });

  it('marks all read only for the specified user', async () => {
    const updateBuilder = {
      update: vi.fn(() => updateBuilder),
      set: vi.fn(() => updateBuilder),
      where: vi.fn(() => updateBuilder),
      andWhere: vi.fn(() => updateBuilder),
      execute: vi.fn().mockResolvedValue({ affected: 2 }),
    };
    const notificationRepository = {
      createQueryBuilder: vi.fn(() => updateBuilder),
    };
    const service = new NotificationsService(
      notificationRepository as never,
      {} as never,
    );

    await expect(service.markAllAsRead('user-id')).resolves.toEqual({
      message: 'All notifications marked as read',
      updated_count: 2,
    });
    expect(updateBuilder.where).toHaveBeenCalledWith(
      'user_id = :userId',
      { userId: 'user-id' },
    );
    expect(updateBuilder.andWhere).toHaveBeenCalledWith(
      'read_at IS NULL',
    );
  });

  it('looks up a notification using both its ID and owning user ID', async () => {
    const notificationRepository = {
      findOne: vi.fn().mockResolvedValue(null),
    };
    const service = new NotificationsService(
      notificationRepository as never,
      {} as never,
    );

    await expect(
      service.markAsRead('notification-id', 'another-user-id'),
    ).rejects.toThrow('Notification not found');
    expect(notificationRepository.findOne).toHaveBeenCalledWith({
      where: {
        id: 'notification-id',
        user_id: 'another-user-id',
      },
    });
  });
});
