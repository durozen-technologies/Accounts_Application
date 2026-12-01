
import {
  Injectable,
  BadRequestException,
} from '@nestjs/common';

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

export type AuditModule =
  | 'customers'
  | 'vendors'
  | 'expenses'
  | 'invoices'
  | 'employees'
  | 'payroll'
  | 'reports'
  | 'accounting'
  | 'all';

export type AccountingAuditTab =
  | 'TRIAL_BALANCE'
  | 'LEDGER'
  | 'JOURNALS'
  | 'COA'
  | 'AUDIT';

// Entity types must match the values saved in audit_logs.
export const AUDIT_MODULE_ENTITY_TYPES: Record<
  AuditModule,
  string[]
> = {
  customers: [
    'CUSTOMER',
    'CUSTOMER_RECEIPT',
    'RECEIPT',
  ],

  vendors: [
    'VENDOR',
    'VENDOR_PAYMENT',
    'VENDOR_PAYMENT_ALLOCATION',
    'PAYABLE',
  ],

  expenses: [
    'EXPENSE',
    'EXPENSE_PAYMENT',
  ],

  invoices: [
    'INVOICE',
    'SALES_INVOICE',
  ],

  employees: [
    'EMPLOYEE',
  ],

  payroll: [
    'PAYROLL',
    'PAYROLL_ITEM',
    'MONTHLY_PAYROLL',
  ],

  reports: [
    'FINANCIAL_REPORT',
  ],

  accounting: [
    'ACCOUNT',
    'JOURNAL_ENTRY',
  ],

  all: [],
};

export interface AuditFilterOptions {
  action?: string;
  entityType?: string;
  module: AuditModule;
  tab?: AccountingAuditTab;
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
    // Passwords
    'password',
    'passwordhash',
    'currentpassword',
    'newpassword',
    'oldpassword',
    'confirmpassword',
    'userpassword',

    // Authentication secrets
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

    // Employee personal information
    'pan',
    'uan',
    'esi',
    'esinumber',

    // Employee bank information
    'bankname',
    'bankaccountnumber',
    'accountnumber',
    'bankifsc',
    'ifsc',

    // Salary information
    'basicsalary',
    'hra',
    'allowances',

    // Payroll and compensation information
    'grosssalary',
    'netsalary',
    'netpay',
    'grosspay',
    'deductions',
    'tax',
    'tds',
    'providentfund',
    'pf',
    'professionaltax',
    'bonus',
    'incentive',
    'overtime',

    // Financial report data
    'amount',
    'balance',
    'totalincome',
    'totalexpense',
    'netprofit',
    'totalassets',
    'totalliabilities',
    'totalequity',
    'currentyearearnings',
    'financialdata',
    'reportdata',
    'accountbalances',
  ]);

  // Recursively remove sensitive information.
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

  // Apply accounting tab entity filtering.
  private applyAccountingTabFilter(
    query: SelectQueryBuilder<AuditLog>,
    tab: AccountingAuditTab,
  ): void {
    const tabEntityTypes: Record<
      AccountingAuditTab,
      string[]
    > = {
      TRIAL_BALANCE: [
        'JOURNAL_ENTRY',
      ],

      LEDGER: [
        'JOURNAL_ENTRY',
      ],

      JOURNALS: [
        'JOURNAL_ENTRY',
      ],

      COA: [
        'ACCOUNT',
      ],

      AUDIT: [
        'ACCOUNT',
        'JOURNAL_ENTRY',
      ],
    };

    query.andWhere(
      'audit.entity_type IN (:...tabEntityTypes)',
      {
        tabEntityTypes: tabEntityTypes[tab],
      },
    );
  }

  // Retrieve audit logs with module filters,
  // tab filters, action filters and pagination.
  async findAll(
    filters: AuditFilterOptions,
  ) {
    const {
      action,
      entityType,
      module,
      tab,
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

    // Apply module-level entity filtering.
    // "all" does not restrict entity types.
    if (module !== 'all') {
      const moduleEntityTypes =
        AUDIT_MODULE_ENTITY_TYPES[module];

      if (
        !moduleEntityTypes ||
        moduleEntityTypes.length === 0
      ) {
        throw new BadRequestException(
          'Invalid audit module configuration',
        );
      }

      query.andWhere(
        'audit.entity_type IN (:...moduleEntityTypes)',
        { moduleEntityTypes },
      );

      // Ensure entity type belongs to selected module.
      if (
        entityType &&
        !moduleEntityTypes.includes(entityType)
      ) {
        throw new BadRequestException(
          'Entity type does not belong to the selected audit module',
        );
      }
    }

    // Tab filter is supported only for accounting.
    if (tab) {
      if (module !== 'accounting') {
        throw new BadRequestException(
          'Tab filter is only supported for the accounting module',
        );
      }

      this.applyAccountingTabFilter(query, tab);
    }

    if (entityType) {
      query.andWhere(
        'audit.entity_type = :entityType',
        { entityType },
      );
    }

    // Accountant is restricted to their own activity
    // by the controller-supplied userId.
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

    // Get available actions for the selected module/tab.
    // This query intentionally excludes the selected action
    // so the dropdown continues showing all available options.
    const actionsQuery = query.clone();

    const actionsResult = await actionsQuery
      .select('DISTINCT audit.action', 'action')
      .orderBy('audit.action', 'ASC')
      .getRawMany<{ action: string }>();

    const actions = actionsResult
      .map((item) => item.action)
      .filter(Boolean);

    // Apply selected action only to the actual log results.
    if (action) {
      query.andWhere(
        'audit.action = :action',
        { action },
      );
    }

    const [data, total] = await query
      .orderBy('audit.created_at', 'DESC')
      .skip((safePage - 1) * safeLimit)
      .take(safeLimit)
      .getManyAndCount();

    return {
      data,
      actions,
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
  // Accountant: only their own activity.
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
