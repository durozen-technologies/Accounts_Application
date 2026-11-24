
import {
  Controller,
  Get,
  Patch,
  Delete,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';

import { NotificationsService } from './notifications.service';

import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard)
@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly notificationsService: NotificationsService,
  ) {}

  // Get current user's notifications.
  @Get()
  getMyNotifications(
    @CurrentUser() user: { id: string },
    @Query('page') page = '1',
    @Query('limit') limit = '20',
  ) {
    return this.notificationsService.getMyNotifications(
      user.id,
      Number(page),
      Number(limit),
    );
  }

  // Get unread notification count.
  @Get('unread-count')
  getUnreadCount(
    @CurrentUser() user: { id: string },
  ) {
    return this.notificationsService.getUnreadCount(user.id);
  }

  // Mark one notification as read.
  @Patch(':id/read')
  markAsRead(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
  ) {
    return this.notificationsService.markAsRead(
      id,
      user.id,
    );
  }

  // Mark all notifications as read.
  @Patch('read-all')
  markAllAsRead(
    @CurrentUser() user: { id: string },
  ) {
    return this.notificationsService.markAllAsRead(user.id);
  }

  // Delete one notification.
  @Delete(':id')
  deleteNotification(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
  ) {
    return this.notificationsService.deleteNotification(
      id,
      user.id,
    );
  }
}
