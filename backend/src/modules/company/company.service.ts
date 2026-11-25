
import {
  Injectable,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { CompanySettings } from './entities/company-settings.entity';
import { FinancialYear } from './entities/financial-year.entity';

import { AuditService } from '../audit/audit.service';
import { FinancialYearsService } from '../financial-years/financial-years.service';

import { CreateFinancialYearDto } from '../financial-years/dto/create-financial-year.dto';

@Injectable()
export class CompanyService {
  constructor(
    @InjectRepository(CompanySettings)
    private readonly companyRepository: Repository<CompanySettings>,

    private readonly auditService: AuditService,

    private readonly financialYearsService: FinancialYearsService,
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
  // CENTRALIZED FINANCIAL YEAR SERVICE
  // ==========================================

  async getFinancialYears(): Promise<FinancialYear[]> {
    return this.financialYearsService.getFinancialYears();
  }

  async getActiveFinancialYear(): Promise<FinancialYear | null> {
    return this.financialYearsService.getActiveFinancialYear();
  }

  async createFinancialYear(
    data: CreateFinancialYearDto,
    userId?: string,
    ipAddress?: string,
  ): Promise<FinancialYear> {
    return this.financialYearsService.createFinancialYear(
      data,
      userId,
      ipAddress,
    );
  }
}
