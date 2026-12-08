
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
import { ReversalPage } from '../../shared/enums/reversal-page.enum';

import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuditActorContext } from '../audit/audit.service';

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
      reversal_page_permissions: user.reversal_page_permissions,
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

    if (
      adminId &&
      savedUser.role === Role.ACCOUNTANT &&
      savedUser.status === UserStatus.ACTIVE
    ) {
      await this.notificationsService.notifyOtherRoleSafely(adminId, {
        type: 'ACCOUNTANT_CREATED',
        message: `Accountant account ${savedUser.name} has been created.`,
      });
    }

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
        'reversal_page_permissions',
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

  // Authentication must remain available while an optional feature migration
  // is being deployed. Keep this projection limited to columns required by
  // authentication so it does not select newly introduced user columns.
  async findByIdForAuthentication(id: string): Promise<User | null> {
    return this.userRepository.findOne({
      where: { id },
      select: [
        'id',
        'name',
        'email',
        'password_hash',
        'role',
        'status',
        'last_login_at',
        'token_version',
        'created_at',
        'updated_at',
      ],
    });
  }

  async getReversalPagePermissions(
    id: string,
  ): Promise<Partial<Record<ReversalPage, boolean>> | null> {
    try {
      const rows = await this.userRepository.query(
        'SELECT reversal_page_permissions FROM "users" WHERE id = $1',
        [id],
      );
      return rows?.[0]?.reversal_page_permissions ?? null;
    } catch (error) {
      const queryError = error as {
        code?: string;
        driverError?: { code?: string };
      };
      if (
        queryError.code === '42703' ||
        queryError.driverError?.code === '42703'
      ) {
        return null;
      }
      throw error;
    }
  }

  // ==========================================
  // FIND USER BY EMAIL
  // ==========================================

  async findByEmail(email: string): Promise<User | null> {
    return this.userRepository.findOne({
      where: { email },
    });
  }

  async findByEmailForAuthentication(
    email: string,
  ): Promise<User | null> {
    return this.userRepository.findOne({
      where: { email },
      select: [
        'id',
        'name',
        'email',
        'password_hash',
        'role',
        'status',
        'last_login_at',
        'token_version',
        'created_at',
        'updated_at',
      ],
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

  async updateReversalPagePermissions(
    accountantId: string,
    permissions: Record<ReversalPage, boolean>,
    adminId: string,
    ipAddress?: string,
    admin?: AuditActorContext,
  ): Promise<{
    message: string;
    reversal_page_permissions: Record<ReversalPage, boolean>;
  }> {
    if (
      !permissions ||
      typeof permissions !== 'object' ||
      Array.isArray(permissions)
    ) {
      throw new BadRequestException(
        'Invalid reversal page permissions.',
      );
    }

    const validPages = Object.values(ReversalPage);

    for (const page of validPages) {
      if (typeof permissions[page] !== 'boolean') {
        throw new BadRequestException(
          `Permission for ${page} must be true or false.`,
        );
      }
    }

    if (
      Object.keys(permissions).some(
        (key) => !validPages.includes(key as ReversalPage),
      )
    ) {
      throw new BadRequestException(
        'Invalid reversal page provided.',
      );
    }

    const updatedPermissions = Object.fromEntries(
      validPages.map((page) => [page, permissions[page]]),
    ) as Record<ReversalPage, boolean>;
    const { updatedAccountant, changedPages, oldPermissions } =
      await this.userRepository.manager.transaction(async (manager) => {
        const accountant = await manager.findOne(User, {
          where: { id: accountantId },
          lock: { mode: 'pessimistic_write' },
        });

        if (!accountant) {
          throw new NotFoundException('Accountant not found.');
        }

        if (accountant.role !== Role.ACCOUNTANT) {
          throw new BadRequestException(
            'Reversal permissions can only be assigned to an Accountant.',
          );
        }

        const previousPermissions = accountant.reversal_page_permissions;
        const changedPermissionPages = validPages.filter(
          (page) =>
            previousPermissions?.[page] !== updatedPermissions[page],
        );

        if (changedPermissionPages.length > 0) {
          accountant.reversal_page_permissions = updatedPermissions;
          await manager.save(User, accountant);
        }

        for (const page of changedPermissionPages) {
          const granted = updatedPermissions[page];
          const employeePayroll = page === ReversalPage.EMPLOYEE_PAYROLL;
          await this.auditService.log(
            {
              user_id: adminId,
              action: employeePayroll
                ? granted
                  ? 'ENABLE_EMPLOYEE_PAYROLL_REVERSAL_PERMISSION'
                  : 'DISABLE_EMPLOYEE_PAYROLL_REVERSAL_PERMISSION'
                : granted
                  ? 'REVERSAL_PERMISSION_GRANTED'
                  : 'REVERSAL_PERMISSION_REVOKED',
              entity_type: employeePayroll
                ? 'EMPLOYEE_PAYROLL'
                : 'REVERSAL_PERMISSION',
              entity_id: accountantId,
              old_values: {
                page,
                permitted: previousPermissions?.[page] ?? false,
              },
              new_values: {
                page,
                permitted: granted,
                target_user_id: accountantId,
                ...(admin?.name ? { user_name: admin.name } : {}),
                ...(admin?.role ? { user_role: admin.role } : {}),
                operation_result: 'SUCCESS',
              },
              ip_address: ipAddress ?? null,
            },
            manager,
          );
        }

        return {
          updatedAccountant: accountant,
          changedPages: changedPermissionPages,
          oldPermissions: previousPermissions,
        };
      });

    const pageNames: Record<ReversalPage, string> = {
      [ReversalPage.JOURNAL_ENTRIES]: 'Journal Entries',
      [ReversalPage.INVOICES]: 'Invoices',
      [ReversalPage.EXPENSES]: 'Expenses',
      [ReversalPage.RECEIVABLES]: 'Receivables',
      [ReversalPage.PAYABLES]: 'Payables',
      [ReversalPage.VENDOR_BILLS]: 'Vendor Bills',
      [ReversalPage.EMPLOYEE_PAYROLL]: 'Employee Payroll',
    };

    for (const page of changedPages) {
      const granted = updatedPermissions[page];

      try {
        await this.notificationsService.createNotification({
          user_id: updatedAccountant.id,
          type: granted
            ? 'REVERSAL_PERMISSION_ENABLED'
            : 'REVERSAL_PERMISSION_DISABLED',
          message: granted
            ? `The CEO has enabled your reversal permission for ${pageNames[page]}. You can now reverse eligible transactions on this page.`
            : `The CEO has disabled your reversal permission for ${pageNames[page]}. You can no longer reverse transactions on this page.`,
        });
      } catch (error) {
        console.error(
          '[NOTIFICATION] Failed to create reversal permission notification:',
          error,
        );
        throw error;
      }
    }

    return {
      message: 'Accountant reversal permissions updated successfully.',
      reversal_page_permissions:
        updatedAccountant.reversal_page_permissions ?? oldPermissions,
    };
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

    await this.notificationsService.notifyOtherRoleSafely(adminId, {
      type: 'ACCOUNTANT_REACTIVATED',
      message: `Accountant account ${updatedAccountant.name} has been reactivated.`,
    });

    return updatedAccountant;
  }
}
