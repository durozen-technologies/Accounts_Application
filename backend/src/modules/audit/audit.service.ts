
import {
  Injectable,
  BadRequestException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';

import {
  Repository,
  SelectQueryBuilder,
  EntityManager,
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

export interface AuditActorContext {
  name?: string | null;
  role?: string | null;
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
  | 'journals'
  | 'chart_of_accounts'
  | 'general_ledger'
  | 'gst'
  | 'all';

export type AccountingAuditTab =
  | 'TRIAL_BALANCE'
  | 'LEDGER'
  | 'JOURNALS'
  | 'COA'
  | 'AUDIT';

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
    'VENDOR_DEBIT_NOTE',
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
    'EMPLOYEE_PAYROLL',
    'PAYROLL',
    'PAYROLL_ITEM',
    'MONTHLY_PAYROLL',
    'PAYROLL_RUN',
    'SALARY_PAYMENT',
  ],

  reports: [
    'FINANCIAL_REPORT',
  ],

  accounting: [
    'ACCOUNT',
    'JOURNAL_ENTRY',
    'CHART_OF_ACCOUNT',
    'REVERSAL_PERMISSION',
    'GENERAL_LEDGER',
  ],

  journals: [
    'JOURNAL_ENTRY',
    'REVERSAL_PERMISSION',
  ],

  chart_of_accounts: [
    'CHART_OF_ACCOUNT',
  ],

  general_ledger: [
    'GENERAL_LEDGER',
  ],

  gst: [
    'GST_TAX_RATE',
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

    'pan',
    'uan',
    'esi',
    'esinumber',

    'bankname',
    'bankaccountnumber',
    'accountnumber',
    'bankifsc',
    'ifsc',

    'basicsalary',
    'hra',
    'allowances',
    'incentives',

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

        sanitized[key] = this.sensitiveKeys.has(normalizedKey)
          ? '[REDACTED]'
          : this.sanitizeValues(item);
      }

      return sanitized;
    }

    return value;
  }

  async log(
    data: CreateAuditLogInput,
    transactionManager?: EntityManager,
  ): Promise<AuditLog> {
    const sanitizedData = {
      ...data,
      user_id: data.user_id ?? null,
      entity_id: data.entity_id ?? null,
      ip_address: data.ip_address ?? null,
      old_values: this.sanitizeValues(data.old_values),
      new_values: this.sanitizeValues(data.new_values),
    };

    if (transactionManager) {
      if (typeof transactionManager.getRepository === 'function') {
        const repo = transactionManager.getRepository(AuditLog);
        const entry = repo.create(sanitizedData);
        return repo.save(entry);
      }
      const entry = transactionManager.create(AuditLog, sanitizedData);
      return transactionManager.save(AuditLog, entry);
    }

    const entry = this.auditRepository.create(sanitizedData);
    return this.auditRepository.save(entry);
  }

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
        'CHART_OF_ACCOUNT',
      ],

      AUDIT: [
        'ACCOUNT',
        'CHART_OF_ACCOUNT',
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
  async findAll(filters: AuditFilterOptions) {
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

    const safePage = Math.max(1, Math.floor(page));

    const safeLimit = Math.min(
      Math.max(1, Math.floor(limit)),
      100,
    );

    const query = this.createSafeQuery();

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
        totalPages: Math.ceil(total / safeLimit),
      },
    };
  }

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
