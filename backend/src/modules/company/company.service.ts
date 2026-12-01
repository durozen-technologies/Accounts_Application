
import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';

import { CompanySettings } from './entities/company-settings.entity';
import { FinancialYear } from './entities/financial-year.entity';

import { FinancialYearStatus } from '../../shared/enums/financial-year-status.enum';

import { AuditService } from '../audit/audit.service';

@Injectable()
export class CompanyService {
  constructor(
    @InjectRepository(CompanySettings)
    private readonly companyRepository: Repository<CompanySettings>,

    @InjectRepository(FinancialYear)
    private readonly fyRepository: Repository<FinancialYear>,

    private readonly auditService: AuditService,
    private readonly dataSource: DataSource,
  ) {}

  // ==========================================
  // REMOVE SENSITIVE / INTERNAL FIELDS
  // ==========================================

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

  // ==========================================
  // COMPANY SETTINGS
  // ==========================================

  async getSettings(): Promise<CompanySettings> {
    const settings = await this.companyRepository.find();

    if (settings.length > 0) {
      return settings[0];
    }

    const defaultSettings = this.companyRepository.create({
      legal_name: 'Durozen Technologies Pvt. Ltd.',
      gstin: '33AABCD1234E1Z5',
      address: '123 Tech Park, Anna Salai',
      city: 'Chennai',
      state: 'Tamil Nadu',
      state_code: '33',
      pincode: '600002',
      phone: '+91 98765 43210',
      email: 'accounts@durozen.com',
    });

    return this.companyRepository.save(defaultSettings);
  }

  async updateSettings(
    data: Partial<CompanySettings>,
    userId?: string,
    ipAddress?: string,
  ): Promise<CompanySettings> {
    const current = await this.getSettings();

    const oldValues = this.safeSnapshot(current);

    Object.assign(current, data);

    const updated = await this.companyRepository.save(current);

    await this.auditService.log({
      user_id: userId ?? null,
      action: 'COMPANY_SETTINGS_UPDATED',
      entity_type: 'COMPANY',
      entity_id: updated.id,
      old_values: oldValues,
      new_values: this.safeSnapshot(updated),
      ip_address: ipAddress ?? null,
    });

    return updated;
  }

  // ==========================================
  // FINANCIAL YEARS
  // ==========================================

  async getFinancialYears(): Promise<FinancialYear[]> {
    return this.fyRepository.find({
      order: {
        start_date: 'DESC',
      },
    });
  }

  async getActiveFinancialYear(): Promise<FinancialYear | null> {
    return this.fyRepository.findOne({
      where: {
        status: FinancialYearStatus.ACTIVE,
      },
    });
  }

  async createFinancialYear(
    data: Partial<FinancialYear>,
    userId?: string,
    ipAddress?: string,
  ): Promise<FinancialYear> {
    const fy = this.fyRepository.create(data);

    const saved = await this.fyRepository.save(fy);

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

  async closeFinancialYear(id: string, userId: string, ipAddress?: string) {
    return this.dataSource.transaction(async (manager) => {
      await manager.query("SELECT pg_advisory_xact_lock(hashtext('durozen-financial-year-status'))");
      const fy = await manager.getRepository(FinancialYear).createQueryBuilder('fy').where('fy.id = :id', { id }).setLock('pessimistic_write').getOne();
      if (!fy) throw new NotFoundException('Financial year not found');
      if (fy.status !== FinancialYearStatus.ACTIVE) throw new BadRequestException('Financial year is already closed');
      const oldValues = this.safeSnapshot(fy); fy.status = FinancialYearStatus.CLOSED;
      const saved = await manager.save(fy);
      await this.auditService.log({ user_id: userId, action: 'FINANCIAL_YEAR_CLOSED', entity_type: 'FINANCIAL_YEAR', entity_id: saved.id, old_values: oldValues, new_values: this.safeSnapshot(saved), ip_address: ipAddress ?? null }, manager);
      return saved;
    });
  }

  async reopenFinancialYear(id: string, userId: string, ipAddress?: string) {
    return this.dataSource.transaction(async (manager) => {
      await manager.query("SELECT pg_advisory_xact_lock(hashtext('durozen-financial-year-status'))");
      const fy = await manager.getRepository(FinancialYear).createQueryBuilder('fy').where('fy.id = :id', { id }).setLock('pessimistic_write').getOne();
      if (!fy) throw new NotFoundException('Financial year not found');
      if (fy.status !== FinancialYearStatus.CLOSED) throw new BadRequestException('Financial year is already active');
      const active = await manager.getRepository(FinancialYear).findOne({ where: { status: FinancialYearStatus.ACTIVE } });
      if (active) throw new BadRequestException('Another financial year is already active');
      const oldValues = this.safeSnapshot(fy); fy.status = FinancialYearStatus.ACTIVE;
      const saved = await manager.save(fy);
      await this.auditService.log({ user_id: userId, action: 'FINANCIAL_YEAR_REOPENED', entity_type: 'FINANCIAL_YEAR', entity_id: saved.id, old_values: oldValues, new_values: this.safeSnapshot(saved), ip_address: ipAddress ?? null }, manager);
      return saved;
    });
  }
}
