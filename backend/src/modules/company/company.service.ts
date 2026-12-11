
import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';

import { CompanySettings } from './entities/company-settings.entity';
import { DEFAULT_PDF_FOOTER_TEXT } from './company.constants';
import { FinancialYear } from './entities/financial-year.entity';
import { FinancialYearStatus } from '../../shared/enums/financial-year-status.enum';

import { AuditService } from '../audit/audit.service';
import { FinancialYearsService } from '../financial-years/financial-years.service';
import { AttachmentsService } from '../attachments/attachments.service';

import { CreateFinancialYearDto } from '../financial-years/dto/create-financial-year.dto';

export interface CompanyLogoUpload {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
  size: number;
}

export interface CompanyLogoContent {
  buffer: Buffer;
  mimeType: string;
}

@Injectable()
export class CompanyService {
  constructor(
    @InjectRepository(CompanySettings)
    private readonly companyRepository: Repository<CompanySettings>,

    private readonly auditService: AuditService,
    private readonly dataSource: DataSource,
    private readonly financialYearsService: FinancialYearsService,
    private readonly attachmentsService: AttachmentsService,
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
      settings[0].pdf_footer_text ??= DEFAULT_PDF_FOOTER_TEXT;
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
      pdf_footer_text: DEFAULT_PDF_FOOTER_TEXT,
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

    const settingsData = { ...data };
    delete settingsData.logo_url;
    if (
      settingsData.pdf_footer_text !== undefined &&
      typeof settingsData.pdf_footer_text !== 'string'
    ) {
      throw new BadRequestException('PDF footer text must be a string.');
    }
    Object.assign(current, settingsData);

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

  async getCompanyLogo(): Promise<CompanyLogoContent | null> {
    const settings = await this.getSettings();
    if (!settings.logo_url) return null;

    try {
      const { attachment, buffer } = await this.attachmentsService.getFile(
        settings.logo_url,
      );
      if (
        attachment.entity_type !== 'company-logo' ||
        attachment.entity_id !== settings.id ||
        !['image/png', 'image/jpeg'].includes(attachment.mime_type)
      ) {
        return null;
      }

      return {
        buffer,
        mimeType: attachment.mime_type,
      };
    } catch (error: unknown) {
      if (error instanceof NotFoundException) return null;
      throw error;
    }
  }

  async updateCompanyLogo(
    file: CompanyLogoUpload,
    userId: string,
    ipAddress?: string,
  ): Promise<CompanySettings> {
    this.validateCompanyLogo(file);
    const settings = await this.getSettings();
    const oldLogoId = settings.logo_url;
    const attachment = await this.attachmentsService.upload(
      'company-logo',
      settings.id,
      file,
      userId,
    );

    settings.logo_url = attachment.id;
    let updated: CompanySettings;
    try {
      updated = await this.companyRepository.save(settings);
    } catch (error: unknown) {
      await this.attachmentsService.removeCompanyLogoAttachment(
        attachment.id,
        settings.id,
      );
      throw error;
    }

    await this.auditService.log({
      user_id: userId,
      action: 'COMPANY_LOGO_UPDATED',
      entity_type: 'COMPANY',
      entity_id: updated.id,
      old_values: { logo_url: oldLogoId },
      new_values: { logo_url: attachment.id },
      ip_address: ipAddress ?? null,
    });

    if (oldLogoId && oldLogoId !== attachment.id) {
      await this.attachmentsService.removeCompanyLogoAttachment(
        oldLogoId,
        settings.id,
      );
    }

    return updated;
  }

  async removeCompanyLogo(
    userId: string,
    ipAddress?: string,
  ): Promise<CompanySettings> {
    const settings = await this.getSettings();
    const oldLogoId = settings.logo_url;
    if (!oldLogoId) return settings;

    settings.logo_url = null;
    const updated = await this.companyRepository.save(settings);

    await this.auditService.log({
      user_id: userId,
      action: 'COMPANY_LOGO_REMOVED',
      entity_type: 'COMPANY',
      entity_id: updated.id,
      old_values: { logo_url: oldLogoId },
      new_values: { logo_url: null },
      ip_address: ipAddress ?? null,
    });

    await this.attachmentsService.removeCompanyLogoAttachment(
      oldLogoId,
      settings.id,
    );
    return updated;
  }

  private validateCompanyLogo(file: CompanyLogoUpload): void {
    const maxFileSize = 5 * 1024 * 1024;
    if (!file?.buffer?.length || file.size !== file.buffer.length) {
      throw new BadRequestException('A valid company logo file is required');
    }
    if (file.size > maxFileSize) {
      throw new BadRequestException('Company logo must be 5 MB or smaller');
    }

    const extension = file.originalname.split('.').pop()?.toLowerCase();
    const isPng =
      extension === 'png' &&
      file.mimetype === 'image/png' &&
      file.buffer.length >= 8 &&
      file.buffer.subarray(0, 8).equals(
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      );
    const isJpeg =
      ['jpg', 'jpeg'].includes(extension ?? '') &&
      file.mimetype === 'image/jpeg' &&
      file.buffer.length >= 3 &&
      file.buffer[0] === 0xff &&
      file.buffer[1] === 0xd8 &&
      file.buffer[2] === 0xff;

    if (!isPng && !isJpeg) {
      throw new BadRequestException(
        'Company logo must be a valid PNG, JPG, or JPEG image',
      );
    }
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
