
import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';

import { Notification } from './entities/notification.entity';

export interface CreateNotificationDto {
  user_id: string;
  message: string;
  type?: string;
}

@Injectable()
export class NotificationsService {
  constructor(
    @InjectRepository(Notification)
    private readonly notificationRepository: Repository<Notification>,
  ) {}

  // Create notification for a specific user.
  // This method is intended for internal module/service use.
  async createNotification(
    data: CreateNotificationDto,
  ): Promise<Notification> {
    if (!data.user_id) {
      throw new BadRequestException('User ID is required');
    }

    if (!data.message?.trim()) {
      throw new BadRequestException('Notification message is required');
    }

    const notification = this.notificationRepository.create({
      user_id: data.user_id,
      message: data.message.trim(),
      type: data.type || 'INFO',
      read_at: null,
    });

    return this.notificationRepository.save(notification);
  }

  // Get notifications belonging to the logged-in user.
  async getMyNotifications(
    userId: string,
    page = 1,
    limit = 20,
  ) {
    const safePage = Math.max(1, Math.floor(page));
    const safeLimit = Math.min(
      Math.max(1, Math.floor(limit)),
      100,
    );

    const [data, total] =
      await this.notificationRepository.findAndCount({
        where: {
          user_id: userId,
        },
        order: {
          created_at: 'DESC',
        },
        skip: (safePage - 1) * safeLimit,
        take: safeLimit,
      });

    return {
      data,
      pagination: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

  // Get unread notification count.
  async getUnreadCount(userId: string) {
    const count = await this.notificationRepository.count({
      where: {
        user_id: userId,
        read_at: IsNull(),
      },
    });

    return {
      unread_count: count,
    };
  }

  // Mark one notification as read.
  async markAsRead(
    notificationId: string,
    userId: string,
  ) {
    const notification =
      await this.notificationRepository.findOne({
        where: {
          id: notificationId,
          user_id: userId,
        },
      });

    if (!notification) {
      throw new NotFoundException('Notification not found');
    }

    if (!notification.read_at) {
      notification.read_at = new Date();
      await this.notificationRepository.save(notification);
    }

    return {
      message: 'Notification marked as read',
      data: notification,
    };
  }

  // Mark all notifications as read.
  async markAllAsRead(userId: string) {
    const result = await this.notificationRepository
      .createQueryBuilder()
      .update(Notification)
      .set({
        read_at: new Date(),
      })
      .where('user_id = :userId', { userId })
      .andWhere('read_at IS NULL')
      .execute();

    return {
      message: 'All notifications marked as read',
      updated_count: result.affected || 0,
    };
  }

  // Delete a notification belonging to the logged-in user.
  async deleteNotification(
    notificationId: string,
    userId: string,
  ) {
    const notification =
      await this.notificationRepository.findOne({
        where: {
          id: notificationId,
          user_id: userId,
        },
      });

    if (!notification) {
      throw new NotFoundException('Notification not found');
    }

    await this.notificationRepository.remove(notification);

    return {
      message: 'Notification deleted successfully',
    };
  }
}
