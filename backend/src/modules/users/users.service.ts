
import {
  Injectable,
  ConflictException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';

import { User } from './entities/user.entity';

import {
  CreateUserDto,
  UpdateUserDto,
} from './dto/create-user.dto';

import { UserStatus } from '../../shared/enums/user-status.enum';
import { Role } from '../../shared/enums/role.enum';

import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,

    private readonly auditService: AuditService,

    private readonly notificationsService: NotificationsService,
  ) {}

  // ==========================================
  // SAFE USER DATA FOR AUDIT LOGS
  // ==========================================

  private safeUserSnapshot(user: User) {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
    };
  }

  // ==========================================
  // CREATE USER
  // ==========================================

  async create(
    createUserDto: CreateUserDto,
    adminId?: string,
    ipAddress?: string,
  ): Promise<User> {
    const existing = await this.userRepository.findOne({
      where: { email: createUserDto.email },
    });

    if (existing) {
      throw new ConflictException(
        'User with this email already exists',
      );
    }

    const password_hash = await bcrypt.hash(
      createUserDto.password,
      12,
    );

    const user = this.userRepository.create({
      name: createUserDto.name,
      email: createUserDto.email,
      password_hash,
      role: createUserDto.role,
      status: createUserDto.status || UserStatus.ACTIVE,
    });

    const savedUser = await this.userRepository.save(user);

    await this.auditService.log({
      user_id: adminId ?? null,
      action: 'USER_CREATED',
      entity_type: 'USER',
      entity_id: savedUser.id,
      old_values: null,
      new_values: this.safeUserSnapshot(savedUser),
      ip_address: ipAddress ?? null,
    });

    return savedUser;
  }

  // ==========================================
  // FIND ALL USERS
  // ==========================================

  async findAll(): Promise<User[]> {
    return this.userRepository.find({
      select: [
        'id',
        'name',
        'email',
        'role',
        'status',
        'last_login_at',
        'created_at',
        'updated_at',
      ],
      order: { created_at: 'DESC' },
    });
  }

  // ==========================================
  // FIND USER BY ID
  // ==========================================

  async findById(id: string): Promise<User | null> {
    return this.userRepository.findOne({
      where: { id },
    });
  }

  // ==========================================
  // FIND USER BY EMAIL
  // ==========================================

  async findByEmail(email: string): Promise<User | null> {
    return this.userRepository.findOne({
      where: { email },
    });
  }

  // ==========================================
  // UPDATE USER
  // ==========================================

  async update(
    id: string,
    updateUserDto: UpdateUserDto,
    adminId?: string,
    ipAddress?: string,
  ): Promise<User> {
    const user = await this.findById(id);

    if (!user) {
      throw new NotFoundException(
        `User with ID ${id} not found`,
      );
    }

    const oldValues = this.safeUserSnapshot(user);

    if (
      updateUserDto.email &&
      updateUserDto.email !== user.email
    ) {
      const existing = await this.findByEmail(
        updateUserDto.email,
      );

      if (existing) {
        throw new ConflictException('Email already in use');
      }

      user.email = updateUserDto.email;
    }

    if (updateUserDto.name) {
      user.name = updateUserDto.name;
    }

    if (updateUserDto.role) {
      user.role = updateUserDto.role;
    }

    if (updateUserDto.status) {
      user.status = updateUserDto.status;
    }

    if (updateUserDto.password) {
      user.password_hash = await bcrypt.hash(
        updateUserDto.password,
        12,
      );

      user.token_version += 1;
    }

    const updatedUser = await this.userRepository.save(user);

    await this.auditService.log({
      user_id: adminId ?? null,
      action: 'USER_UPDATED',
      entity_type: 'USER',
      entity_id: updatedUser.id,
      old_values: oldValues,
      new_values: this.safeUserSnapshot(updatedUser),
      ip_address: ipAddress ?? null,
    });

    return updatedUser;
  }

  // ==========================================
  // UPDATE LAST LOGIN
  // ==========================================

  async updateLastLogin(id: string): Promise<void> {
    await this.userRepository.update(id, {
      last_login_at: new Date(),
    });
  }

  // ==========================================
  // UPDATE PASSWORD AND TOKEN VERSION
  // ==========================================

  async updatePasswordAndIncrementTokenVersion(
    id: string,
    passwordHash: string,
  ): Promise<void> {
    const result = await this.userRepository
      .createQueryBuilder()
      .update(User)
      .set({
        password_hash: passwordHash,
        token_version: () => '"token_version" + 1',
      })
      .where('id = :id', { id })
      .execute();

    if (!result.affected) {
      throw new NotFoundException(
        `User with ID ${id} not found`,
      );
    }
  }

  // ==========================================
  // CEO RESETS ACCOUNTANT PASSWORD
  // ==========================================

  async resetAccountantPassword(
    accountantId: string,
    newPassword: string,
    adminId: string,
    ipAddress?: string,
  ): Promise<{ message: string }> {
    const accountant = await this.findById(accountantId);

    if (!accountant) {
      throw new NotFoundException('Accountant not found');
    }

    if (accountant.role !== Role.ACCOUNTANT) {
      throw new BadRequestException(
        'Password reset is allowed only for accountant accounts',
      );
    }

    const isSamePassword = await bcrypt.compare(
      newPassword,
      accountant.password_hash,
    );

    if (isSamePassword) {
      throw new BadRequestException(
        'New password must be different from the existing password',
      );
    }

    const newPasswordHash = await bcrypt.hash(
      newPassword,
      12,
    );

    // Update password and invalidate existing sessions
    await this.updatePasswordAndIncrementTokenVersion(
      accountantId,
      newPasswordHash,
    );

    // Record password reset in audit logs
    await this.auditService.log({
      user_id: adminId,
      action: 'ACCOUNTANT_PASSWORD_RESET',
      entity_type: 'USER',
      entity_id: accountantId,
      old_values: null,
      new_values: {
        password_reset: true,
        target_user_id: accountantId,
        sessions_invalidated: true,
      },
      ip_address: ipAddress ?? null,
    });

    // Create notification for the accountant
    try {
      console.log(
        '[NOTIFICATION] Creating notification for accountant:',
        accountantId,
      );

      const notification =
        await this.notificationsService.createNotification({
          user_id: accountantId,
          message:
            'Your account password has been reset by the CEO. Please log in using your new password.',
          type: 'SUCCESS',
        });

      console.log(
        '[NOTIFICATION] Created successfully:',
        notification.id,
      );
    } catch (error) {
      console.error(
        '[NOTIFICATION] Failed to create notification:',
        error,
      );

      throw error;
    }

    return {
      message: 'Accountant password reset successfully',
    };
  }

  // ==========================================
  // DEACTIVATE ACCOUNTANT
  // ==========================================

  async deactivate(
    accountantId: string,
    adminId: string,
    ipAddress?: string,
  ): Promise<User> {
    const accountant = await this.findById(accountantId);

    if (!accountant) {
      throw new NotFoundException('Accountant not found');
    }

    if (accountant.role !== Role.ACCOUNTANT) {
      throw new BadRequestException(
        'Only accountant accounts can be deactivated',
      );
    }

    if (accountant.status === UserStatus.INACTIVE) {
      throw new BadRequestException(
        'This accountant account is already inactive',
      );
    }

    const oldValues = this.safeUserSnapshot(accountant);

    accountant.status = UserStatus.INACTIVE;
    accountant.token_version += 1;

    const updatedAccountant =
      await this.userRepository.save(accountant);

    await this.auditService.log({
      user_id: adminId,
      action: 'ACCOUNTANT_DEACTIVATED',
      entity_type: 'USER',
      entity_id: accountantId,
      old_values: oldValues,
      new_values: {
        ...this.safeUserSnapshot(updatedAccountant),
        sessions_invalidated: true,
      },
      ip_address: ipAddress ?? null,
    });

    return updatedAccountant;
  }

  // ==========================================
  // REACTIVATE ACCOUNTANT
  // ==========================================

  async reactivate(
    accountantId: string,
    adminId: string,
    ipAddress?: string,
  ): Promise<User> {
    const accountant = await this.findById(accountantId);

    if (!accountant) {
      throw new NotFoundException('Accountant not found');
    }

    if (accountant.role !== Role.ACCOUNTANT) {
      throw new BadRequestException(
        'Only accountant accounts can be reactivated',
      );
    }

    if (accountant.status === UserStatus.ACTIVE) {
      throw new BadRequestException(
        'This accountant account is already active',
      );
    }

    const oldValues = this.safeUserSnapshot(accountant);

    accountant.status = UserStatus.ACTIVE;
    accountant.token_version += 1;

    const updatedAccountant =
      await this.userRepository.save(accountant);

    await this.auditService.log({
      user_id: adminId,
      action: 'ACCOUNTANT_REACTIVATED',
      entity_type: 'USER',
      entity_id: accountantId,
      old_values: oldValues,
      new_values: {
        ...this.safeUserSnapshot(updatedAccountant),
        sessions_invalidated: true,
      },
      ip_address: ipAddress ?? null,
    });

    return updatedAccountant;
  }
}
