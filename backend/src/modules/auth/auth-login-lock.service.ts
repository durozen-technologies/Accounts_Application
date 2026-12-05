import {
  Injectable,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

import { AuditService } from '../audit/audit.service';
import { AuditLog } from '../audit/entities/audit-log.entity';
import { User } from '../users/entities/user.entity';

export const LOGIN_LOCK_MESSAGE =
  'Too many failed login attempts. Please try again in 60 seconds.';

export interface LoginLockStatus {
  locked: boolean;
  retryAfter: number;
  retryAfterMs: number;
}

const LOCK_DURATION_MS = 60_000;
const LOCKOUT_VERSION = '1';

@Injectable()
export class AuthLoginLockService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly auditService: AuditService,
  ) {}

  async getStatus(ipAddress: string): Promise<LoginLockStatus> {
    return this.withIpLock(ipAddress, (manager) =>
      this.getStatusWithManager(manager, ipAddress),
    );
  }

  async recordFailedLogin(
    ipAddress: string,
    email: string,
    reason: string,
    userId?: string,
  ): Promise<LoginLockStatus> {
    return this.withIpLock(ipAddress, async (manager) => {
      const currentStatus = await this.getStatusWithManager(
        manager,
        ipAddress,
      );

      if (currentStatus.locked) {
        return currentStatus;
      }

      const event = await this.auditService.log(
        {
          user_id: userId ?? null,
          action: 'LOGIN_FAILED',
          entity_type: 'AUTH',
          entity_id: userId ?? null,
          ip_address: ipAddress,
          new_values: {
            email,
            reason,
            message: 'Login attempt failed',
            login_lockout_version: LOCKOUT_VERSION,
          },
        },
        manager,
      );
      await this.stampEventTime(manager, event.id);

      return this.getStatusWithManager(manager, ipAddress);
    });
  }

  async recordSuccessfulLogin(
    user: Pick<User, 'id' | 'email'>,
    ipAddress: string,
    sessionId: string,
  ): Promise<void> {
    await this.withIpLock(ipAddress, async (manager) => {
      const status = await this.getStatusWithManager(
        manager,
        ipAddress,
      );

      if (status.locked) {
        throw this.createLockedException(status);
      }

      const event = await this.auditService.log(
        {
          user_id: user.id,
          action: 'LOGIN',
          entity_type: 'AUTH',
          entity_id: user.id,
          ip_address: ipAddress,
          new_values: {
            email: user.email,
            session_id: sessionId,
            message: 'User logged in successfully',
            login_lockout_version: LOCKOUT_VERSION,
          },
        },
        manager,
      );
      await this.stampEventTime(manager, event.id);
    });
  }

  createLockedException(status: LoginLockStatus): HttpException {
    return new HttpException(
      {
        message: LOGIN_LOCK_MESSAGE,
        retryAfter: status.retryAfter,
        retryAfterMs: status.retryAfterMs,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  private async withIpLock<T>(
    ipAddress: string,
    callback: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query(
        'SELECT pg_advisory_xact_lock(hashtext($1))',
        [`durozen-login-lock:${ipAddress}`],
      );

      return callback(manager);
    });
  }

  private async getStatusWithManager(
    manager: EntityManager,
    ipAddress: string,
  ): Promise<LoginLockStatus> {
    const recentEvents = await manager
      .getRepository(AuditLog)
      .createQueryBuilder('audit')
      .where('audit.ip_address = :ipAddress', { ipAddress })
      .andWhere('audit.entity_type = :entityType', {
        entityType: 'AUTH',
      })
      .andWhere(
        `(audit.action IN (:...resetActions)
          OR (
            audit.action = :failedAction
            AND audit.new_values ->> 'login_lockout_version' = :lockoutVersion
          ))`,
        {
          resetActions: [
            'LOGIN',
            'LOGIN_ATTEMPT_COUNTER_RESET',
          ],
          failedAction: 'LOGIN_FAILED',
          lockoutVersion: LOCKOUT_VERSION,
        },
      )
      .orderBy('audit.created_at', 'DESC')
      .addOrderBy('audit.id', 'DESC')
      .take(3)
      .getMany();

    if (
      recentEvents.length < 3 ||
      recentEvents.some((event) => event.action !== 'LOGIN_FAILED')
    ) {
      return this.unlockedStatus();
    }

    const newestFailure = recentEvents[0];
    if (!newestFailure.new_values?.lock_expires_at) {
      await manager.query(
        `UPDATE "audit_logs"
         SET "new_values" = COALESCE("new_values", '{}'::jsonb)
           || jsonb_build_object(
             'lock_expires_at',
             ("created_at" + ($1 * INTERVAL '1 millisecond'))::text
           )
         WHERE "id" = $2`,
        [LOCK_DURATION_MS, newestFailure.id],
      );
    }

    const [lockRecord] = await manager.query(
      `SELECT GREATEST(
         0,
         FLOOR(
           EXTRACT(
             EPOCH FROM (
               ("new_values" ->> 'lock_expires_at')::timestamp
               - clock_timestamp()::timestamp
             )
           ) * 1000
         )
       )::bigint AS "retryAfterMs"
       FROM "audit_logs"
       WHERE "id" = $1`,
      [newestFailure.id],
    );
    const retryAfterMs = Number(lockRecord?.retryAfterMs);

    if (!Number.isSafeInteger(retryAfterMs)) {
      throw new Error(
        'Unable to determine login lock expiration time.',
      );
    }

    if (retryAfterMs <= 0) {
      const event = await this.auditService.log(
        {
          action: 'LOGIN_ATTEMPT_COUNTER_RESET',
          entity_type: 'AUTH',
          ip_address: ipAddress,
          new_values: {
            reason: 'LOCK_EXPIRED',
            message: 'Login attempt lock expired',
          },
        },
        manager,
      );
      await this.stampEventTime(manager, event.id);

      return this.unlockedStatus();
    }

    return {
      locked: true,
      retryAfter: Math.ceil(retryAfterMs / 1000),
      retryAfterMs,
    };
  }

  private unlockedStatus(): LoginLockStatus {
    return {
      locked: false,
      retryAfter: 0,
      retryAfterMs: 0,
    };
  }

  private async stampEventTime(
    manager: EntityManager,
    eventId: string,
  ): Promise<void> {
    const [event] = await manager.query(
      `UPDATE "audit_logs"
       SET "created_at" = clock_timestamp()
       WHERE "id" = $1
       RETURNING "id"`,
      [eventId],
    );

    if (!event) {
      throw new Error('Unable to persist login lock event timestamp.');
    }
  }
}
