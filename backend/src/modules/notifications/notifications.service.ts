
import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';

import { Notification } from './entities/notification.entity';
import { User } from '../users/entities/user.entity';
import { Role } from '../../shared/enums/role.enum';
import { UserStatus } from '../../shared/enums/user-status.enum';

export interface CreateNotificationDto {
  user_id: string;
  message: string;
  type?: string;
  title?: string;
  module?: string;
  related_record_id?: string | null;
  event_key?: string | null;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @InjectRepository(Notification)
    private readonly notificationRepository: Repository<Notification>,

    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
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

    const notificationData = {
      user_id: data.user_id,
      message: data.message.trim(),
      type: data.type || 'INFO',
      read_at: null,
      ...(data.title !== undefined && { title: data.title }),
      ...(data.module !== undefined && { module: data.module }),
      ...(data.related_record_id !== undefined && {
        related_record_id: data.related_record_id,
      }),
      ...(data.event_key !== undefined && { event_key: data.event_key }),
    };
    const notification =
      this.notificationRepository.create(notificationData);

    return this.notificationRepository.save(notification);
  }

  private async createNotificationOnce(
    data: CreateNotificationDto,
  ): Promise<void> {
    if (!data.event_key) {
      await this.createNotification(data);
      return;
    }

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
      title: data.title,
      module: data.module,
      related_record_id: data.related_record_id,
      event_key: data.event_key,
      read_at: null,
    });

    await this.notificationRepository
      .createQueryBuilder()
      .insert()
      .into(Notification)
      .values(notification)
      .orIgnore()
      .execute();
  }

  async createNotificationSafely(
    data: CreateNotificationDto,
  ): Promise<void> {
    try {
      await this.createNotificationOnce(data);
    } catch (error) {
      this.logger.error(
        `Failed to create notification for user ${data.user_id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  async createOrUpdateNotification(
    data: CreateNotificationDto,
  ): Promise<void> {
    if (!data.user_id) {
      throw new BadRequestException('User ID is required');
    }

    if (!data.message?.trim()) {
      throw new BadRequestException('Notification message is required');
    }

    if (!data.event_key) {
      throw new BadRequestException(
        'An event key is required for an idempotent notification.',
      );
    }

    const notification = this.notificationRepository.create({
      user_id: data.user_id,
      message: data.message.trim(),
      type: data.type || 'INFO',
      title: data.title,
      module: data.module,
      related_record_id: data.related_record_id,
      event_key: data.event_key,
      read_at: null,
    });

    await this.notificationRepository
      .createQueryBuilder()
      .insert()
      .into(Notification)
      .values(notification)
      .orUpdate(
        ['title', 'message', 'type', 'module', 'related_record_id'],
        ['user_id', 'event_key'],
      )
      .execute();
  }

  async notifyOtherRoleSafely(
    actorId: string,
    data: Omit<CreateNotificationDto, 'user_id'> & {
      deduplicate?: boolean;
    },
  ): Promise<void> {
    try {
      const actor = await this.userRepository.findOne({
        where: { id: actorId },
        select: { id: true, role: true },
      });

      if (!actor) {
        throw new NotFoundException('Acting user not found.');
      }

      const recipientRole =
        actor.role === Role.CEO ? Role.ACCOUNTANT : Role.CEO;
      const recipients = await this.userRepository.find({
        where: {
          role: recipientRole,
          status: UserStatus.ACTIVE,
        },
        select: { id: true },
      });
      const otherUsers = recipients.filter(
        (recipient) => recipient.id !== actorId,
      );

      if (otherUsers.length === 0) {
        this.logger.warn(
          `No ${recipientRole} notification recipient found for actor ${actorId}.`,
        );
        return;
      }

      await Promise.all(
        otherUsers.map(async (recipient) => {
          const type = data.type || 'INFO';
          const message = data.message.trim();
          const { deduplicate, ...notificationData } = data;

          if (deduplicate && !notificationData.event_key) {
            const existing =
              await this.notificationRepository.findOne({
                where: {
                  user_id: recipient.id,
                  type,
                  message,
                },
                select: { id: true },
              });

            if (existing) {
              return;
            }
          }

          await this.createNotificationSafely({
            ...notificationData,
            type,
            message,
            user_id: recipient.id,
          });
        }),
      );
    } catch (error) {
      this.logger.error(
        `Failed to resolve notification recipient for actor ${actorId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
        error instanceof Error ? error.stack : undefined,
      );
    }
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
