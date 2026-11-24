
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';

import {
  Repository,
  DataSource,
  EntityManager,
} from 'typeorm';

import { FinancialYear } from '../company/entities/financial-year.entity';
import { FinancialYearStatus } from '../../shared/enums/financial-year-status.enum';

import { CreateFinancialYearDto } from './dto/create-financial-year.dto';
import { UpdateFinancialYearDto } from './dto/update-financial-year.dto';

import { AuditService } from '../audit/audit.service';

@Injectable()
export class FinancialYearsService {
  constructor(
    @InjectRepository(FinancialYear)
    private readonly fyRepository: Repository<FinancialYear>,

    private readonly dataSource: DataSource,

    private readonly auditService: AuditService,
  ) {}

  // SAFE SNAPSHOT FOR AUDIT
  private safeSnapshot(data: any) {
    if (!data) return null;

    const {
      password,
      password_hash,
      secret,
      token,
      ...safeData
    } = data;

    return JSON.parse(JSON.stringify(safeData));
  }

  // GET ALL FINANCIAL YEARS
  async getFinancialYears(): Promise<FinancialYear[]> {
    return this.fyRepository.find({
      order: {
        start_date: 'DESC',
      },
    });
  }

  // GET FINANCIAL YEAR BY ID
  async getFinancialYearById(id: string): Promise<FinancialYear> {
    const financialYear = await this.fyRepository.findOne({
      where: { id },
    });

    if (!financialYear) {
      throw new NotFoundException('Financial year not found');
    }

    return financialYear;
  }

  // GET ACTIVE FINANCIAL YEAR
  async getActiveFinancialYear(): Promise<FinancialYear | null> {
    return this.fyRepository.findOne({
      where: {
        status: FinancialYearStatus.ACTIVE,
      },
    });
  }

  // VALIDATE FINANCIAL YEAR DATES
  private validateDates(startDate: string, endDate: string) {
    const start = new Date(`${startDate}T00:00:00.000Z`);
    const end = new Date(`${endDate}T00:00:00.000Z`);

    if (
      Number.isNaN(start.getTime()) ||
      Number.isNaN(end.getTime())
    ) {
      throw new BadRequestException(
        'Invalid financial year dates',
      );
    }

    if (start >= end) {
      throw new BadRequestException(
        'End date must be after start date',
      );
    }

    // Indian financial year: 1 April to 31 March
    if (
      start.getUTCMonth() !== 3 ||
      start.getUTCDate() !== 1
    ) {
      throw new BadRequestException(
        'Financial year must start on 1 April',
      );
    }

    if (
      end.getUTCMonth() !== 2 ||
      end.getUTCDate() !== 31 ||
      end.getUTCFullYear() !== start.getUTCFullYear() + 1
    ) {
      throw new BadRequestException(
        'Financial year must end on 31 March of the following year',
      );
    }
  }

  // CHECK OVERLAPPING FINANCIAL YEARS
  private async checkOverlap(
    startDate: string,
    endDate: string,
    excludeId?: string,
  ) {
    const query = this.fyRepository
      .createQueryBuilder('fy')
      .where('fy.start_date <= :endDate', { endDate })
      .andWhere('fy.end_date >= :startDate', { startDate });

    if (excludeId) {
      query.andWhere('fy.id != :excludeId', { excludeId });
    }

    const overlapping = await query.getOne();

    if (overlapping) {
      throw new ConflictException(
        `Financial year overlaps with ${overlapping.name}`,
      );
    }
  }

  // CHECK LINKED TRANSACTIONS
  private async getLinkedTransactionCount(
    id: string,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<number> {
    const foreignKeys = await manager.query(`
      SELECT
        k.table_schema,
        k.table_name,
        k.column_name
      FROM information_schema.key_column_usage k
      INNER JOIN information_schema.constraint_column_usage c
        ON c.constraint_catalog = k.constraint_catalog
        AND c.constraint_schema = k.constraint_schema
        AND c.constraint_name = k.constraint_name
      WHERE k.table_schema = current_schema()
        AND k.position_in_unique_constraint IS NOT NULL
        AND c.table_schema = current_schema()
        AND c.table_name = 'financial_years'
        AND c.column_name = 'id'
    `);

    let total = 0;

    for (const fk of foreignKeys) {
      const schemaName = String(fk.table_schema).replace(/"/g, '""');
      const tableName = String(fk.table_name).replace(/"/g, '""');
      const columnName = String(fk.column_name).replace(/"/g, '""');

      const result = await manager.query(
        `SELECT COUNT(*)::int AS count
         FROM "${schemaName}"."${tableName}"
         WHERE "${columnName}" = $1`,
        [id],
      );

      total += Number(result[0]?.count ?? 0);
    }

    return total;
  }

  // CREATE FINANCIAL YEAR
  async createFinancialYear(
    data: CreateFinancialYearDto,
    userId?: string,
    ipAddress?: string,
  ): Promise<FinancialYear> {
    this.validateDates(data.start_date, data.end_date);

    const existingName = await this.fyRepository.findOne({
      where: { name: data.name },
    });

    if (existingName) {
      throw new ConflictException(
        'Financial year name already exists',
      );
    }

    await this.checkOverlap(data.start_date, data.end_date);

    const financialYear = this.fyRepository.create({
      name: data.name,
      start_date: data.start_date as any,
      end_date: data.end_date as any,
      status: FinancialYearStatus.CLOSED,
    });

    const saved = await this.fyRepository.save(financialYear);

    await this.auditService.log({
      user_id: userId ?? null,
      action: 'FINANCIAL_YEAR_CREATED',
      entity_type: 'FINANCIAL_YEAR',
      entity_id: saved.id,
      old_values: null,
      new_values: this.safeSnapshot(saved),
      ip_address: ipAddress ?? null,
    });

    return saved;
  }

  // UPDATE FINANCIAL YEAR
  async updateFinancialYear(
    id: string,
    data: UpdateFinancialYearDto,
    userId?: string,
    ipAddress?: string,
  ): Promise<FinancialYear> {
    const financialYear = await this.getFinancialYearById(id);

    if (financialYear.status === FinancialYearStatus.CLOSED) {
      throw new BadRequestException(
        'A closed financial year cannot be edited',
      );
    }

    const oldValues = this.safeSnapshot(financialYear);

    const startDate =
      data.start_date ?? String(financialYear.start_date).slice(0, 10);

    const endDate =
      data.end_date ?? String(financialYear.end_date).slice(0, 10);

    this.validateDates(startDate, endDate);

    await this.checkOverlap(startDate, endDate, id);

    if (data.name && data.name !== financialYear.name) {
      const duplicate = await this.fyRepository.findOne({
        where: { name: data.name },
      });

      if (duplicate) {
        throw new ConflictException(
          'Financial year name already exists',
        );
      }
    }

    const datesChanged =
      data.start_date !== undefined ||
      data.end_date !== undefined;

    if (datesChanged) {
      const linkedCount = await this.getLinkedTransactionCount(id);

      if (linkedCount > 0) {
        throw new BadRequestException(
          'Financial year dates cannot be changed because transactions are linked to it',
        );
      }
    }

    Object.assign(financialYear, data);

    const updated = await this.fyRepository.save(financialYear);

    await this.auditService.log({
      user_id: userId ?? null,
      action: 'FINANCIAL_YEAR_UPDATED',
      entity_type: 'FINANCIAL_YEAR',
      entity_id: updated.id,
      old_values: oldValues,
      new_values: this.safeSnapshot(updated),
      ip_address: ipAddress ?? null,
    });

    return updated;
  }

  // ACTIVATE FINANCIAL YEAR
  async activateFinancialYear(
    id: string,
    userId?: string,
    ipAddress?: string,
  ): Promise<FinancialYear> {
    const financialYear = await this.getFinancialYearById(id);

    const oldValues = this.safeSnapshot(
      await this.getActiveFinancialYear(),
    );

    await this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(FinancialYear);

      await repository
        .createQueryBuilder()
        .update(FinancialYear)
        .set({
          status: FinancialYearStatus.CLOSED,
        })
        .where('status = :status', {
          status: FinancialYearStatus.ACTIVE,
        })
        .execute();

      await repository.update(id, {
        status: FinancialYearStatus.ACTIVE,
      });
    });

    const updated = await this.getFinancialYearById(id);

    await this.auditService.log({
      user_id: userId ?? null,
      action: 'FINANCIAL_YEAR_ACTIVATED',
      entity_type: 'FINANCIAL_YEAR',
      entity_id: updated.id,
      old_values: oldValues,
      new_values: this.safeSnapshot(updated),
      ip_address: ipAddress ?? null,
    });

    return updated;
  }

  // CLOSE FINANCIAL YEAR
  async closeFinancialYear(
    id: string,
    userId?: string,
    ipAddress?: string,
  ): Promise<FinancialYear> {
    const financialYear = await this.getFinancialYearById(id);

    if (financialYear.status === FinancialYearStatus.CLOSED) {
      throw new BadRequestException(
        'Financial year is already closed',
      );
    }

    const oldValues = this.safeSnapshot(financialYear);

    financialYear.status = FinancialYearStatus.CLOSED;

    const updated = await this.fyRepository.save(financialYear);

    await this.auditService.log({
      user_id: userId ?? null,
      action: 'FINANCIAL_YEAR_CLOSED',
      entity_type: 'FINANCIAL_YEAR',
      entity_id: updated.id,
      old_values: oldValues,
      new_values: this.safeSnapshot(updated),
      ip_address: ipAddress ?? null,
    });

    return updated;
  }

  // DELETE FINANCIAL YEAR
  async deleteFinancialYear(
    id: string,
    userId?: string,
    ipAddress?: string,
  ): Promise<{ message: string }> {
    const oldValues = await this.dataSource.transaction(
      async (manager) => {
        const repository = manager.getRepository(FinancialYear);

        // Lock the financial year during deletion checks
        const financialYear = await repository.findOne({
          where: { id },
          lock: {
            mode: 'pessimistic_write',
          },
        });

        if (!financialYear) {
          throw new NotFoundException(
            'Financial year not found',
          );
        }

        // Active financial years cannot be deleted
        if (financialYear.status === FinancialYearStatus.ACTIVE) {
          throw new BadRequestException(
            'Active financial year cannot be deleted. Close it first.',
          );
        }

        // Check linked transactions inside the transaction
        const linkedCount = await this.getLinkedTransactionCount(
          id,
          manager,
        );

        if (linkedCount > 0) {
          throw new BadRequestException(
            `Cannot delete this financial year. ${linkedCount} linked transaction record(s) exist.`,
          );
        }

        const snapshot = this.safeSnapshot(financialYear);

        // Delete only after all checks pass
        await repository.remove(financialYear);

        return snapshot;
      },
    );

    // Audit after successful deletion
    await this.auditService.log({
      user_id: userId ?? null,
      action: 'FINANCIAL_YEAR_DELETED',
      entity_type: 'FINANCIAL_YEAR',
      entity_id: id,
      old_values: oldValues,
      new_values: null,
      ip_address: ipAddress ?? null,
    });

    return {
      message: 'Financial year deleted successfully',
    };
  }
}
