
import { Injectable } from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';

import {
  Repository,
  SelectQueryBuilder,
} from 'typeorm';

import { AuditLog } from './entities/audit-log.entity';

export interface CreateAuditLogInput {
  user_id?: string | null;
  action: string;
  entity_type: string;
  entity_id?: string | null;
  old_values?: any;
  new_values?: any;
  ip_address?: string | null;
}

export interface AuditFilterOptions {
  action?: string;
  entityType?: string;
  userId?: string;
  startDate?: Date;
  endDateExclusive?: Date;
  page: number;
  limit: number;
}

@Injectable()
export class AuditService {
  constructor(
    @InjectRepository(AuditLog)
    private readonly auditRepository: Repository<AuditLog>,
  ) {}

  // Sensitive field names after normalization.
  private readonly sensitiveKeys = new Set([
    'password',
    'passwordhash',
    'currentpassword',
    'newpassword',
    'oldpassword',
    'confirmpassword',
    'userpassword',
    'accesstoken',
    'refreshtoken',
    'token',
    'jwt',
    'secret',
    'jwtsecret',
    'authorization',
    'cookie',
    'setcookie',
    'recoverycode',
    'recoverycodehash',
    'apikey',
  ]);

  // Remove sensitive information recursively.
  private sanitizeValues(value: any): any {
    if (value === null || value === undefined) {
      return value;
    }

    if (Array.isArray(value)) {
      return value.map((item) =>
        this.sanitizeValues(item),
      );
    }

    if (typeof value === 'object') {
      if (value instanceof Date) {
        return value;
      }

      const sanitized: Record<string, any> = {};

      for (const [key, item] of Object.entries(value)) {
        const normalizedKey = key
          .replace(/[^a-zA-Z0-9]/g, '')
          .toLowerCase();

        const isSensitive =
          this.sensitiveKeys.has(normalizedKey);

        sanitized[key] = isSensitive
          ? '[REDACTED]'
          : this.sanitizeValues(item);
      }

      return sanitized;
    }

    return value;
  }

  // Create an audit record.
  async log(
    data: CreateAuditLogInput,
  ): Promise<AuditLog> {
    const sanitizedData = {
      ...data,
      user_id: data.user_id ?? null,
      entity_id: data.entity_id ?? null,
      ip_address: data.ip_address ?? null,
      old_values: this.sanitizeValues(data.old_values),
      new_values: this.sanitizeValues(data.new_values),
    };

    const entry =
      this.auditRepository.create(sanitizedData);

    return this.auditRepository.save(entry);
  }

  // Return only safe user information.
  private createSafeQuery(): SelectQueryBuilder<AuditLog> {
    return this.auditRepository
      .createQueryBuilder('audit')
      .leftJoin('audit.user', 'user')
      .addSelect([
        'user.id',
        'user.name',
        'user.email',
        'user.role',
      ]);
  }

  // Retrieve audit logs with filters and pagination.
  // The controller supplies the authenticated Accountant's ID.
  async findAll(
    filters: AuditFilterOptions,
  ) {
    const {
      action,
      entityType,
      userId,
      startDate,
      endDateExclusive,
      page,
      limit,
    } = filters;

    const safePage = Math.max(
      1,
      Math.floor(page),
    );

    const safeLimit = Math.min(
      Math.max(1, Math.floor(limit)),
      100,
    );

    const query = this.createSafeQuery();

    if (action) {
      query.andWhere(
        'audit.action = :action',
        { action },
      );
    }

    if (entityType) {
      query.andWhere(
        'audit.entity_type = :entityType',
        { entityType },
      );
    }

    if (userId) {
      query.andWhere(
        'audit.user_id = :userId',
        { userId },
      );
    }

    if (startDate) {
      query.andWhere(
        'audit.created_at >= :startDate',
        { startDate },
      );
    }

    if (endDateExclusive) {
      query.andWhere(
        'audit.created_at < :endDateExclusive',
        { endDateExclusive },
      );
    }

    const [data, total] = await query
      .orderBy('audit.created_at', 'DESC')
      .skip((safePage - 1) * safeLimit)
      .take(safeLimit)
      .getManyAndCount();

    return {
      data,
      pagination: {
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.ceil(
          total / safeLimit,
        ),
      },
    };
  }

  // Retrieve history for a specific entity.
  // CEO: complete entity history.
  // Accountant: only their own activity for that entity.
  async findByEntity(
    entityType: string,
    entityId: string,
    userId?: string,
  ): Promise<AuditLog[]> {
    const query = this.createSafeQuery()
      .where(
        'audit.entity_type = :entityType',
        { entityType },
      )
      .andWhere(
        'audit.entity_id = :entityId',
        { entityId },
      );

    if (userId) {
      query.andWhere(
        'audit.user_id = :userId',
        { userId },
      );
    }

    return query
      .orderBy('audit.created_at', 'ASC')
      .take(500)
      .getMany();
  }
}
