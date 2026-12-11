import { BadRequestException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import { CompanyService } from './company.service';
import { DEFAULT_PDF_FOOTER_TEXT } from './company.constants';
import { CompanySettings } from './entities/company-settings.entity';
import { CompanyController } from './company.controller';
import { CompanyPdfHeader } from './company-pdf-header';
import PDFDocument from 'pdfkit';
import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { Role } from '../../shared/enums/role.enum';
import type { AuditService } from '../audit/audit.service';
import type { FinancialYearsService } from '../financial-years/financial-years.service';
import type { AttachmentsService } from '../attachments/attachments.service';
import type { DataSource } from 'typeorm';

function createCompanyService(logoId: string | null = 'logo-old') {
  const settings = {
    id: 'company-settings-1',
    legal_name: 'Durozen Technologies',
    logo_url: logoId,
  } as CompanySettings;
  const companyRepository = {
    find: vi.fn().mockResolvedValue([settings]),
    save: vi.fn(async (value: CompanySettings) => value),
  };
  const attachmentsService = {
    upload: vi.fn().mockResolvedValue({ id: 'logo-new' }),
    getFile: vi.fn(),
    removeCompanyLogoAttachment: vi.fn().mockResolvedValue(undefined),
  };
  const auditService = { log: vi.fn().mockResolvedValue(undefined) };
  const service = new CompanyService(
    companyRepository as unknown as Repository<CompanySettings>,
    auditService as unknown as AuditService,
    {} as DataSource,
    {} as FinancialYearsService,
    attachmentsService as unknown as AttachmentsService,
  );

  return { service, settings, companyRepository, attachmentsService, auditService };
}

describe('CompanyService company logo management', () => {
  it('stores the logo reference on the existing company settings record', async () => {
    const { service, settings, attachmentsService, auditService } =
      createCompanyService();
    const file = {
      buffer: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      originalname: 'company.png',
      mimetype: 'image/png',
      size: 8,
    };

    await service.updateCompanyLogo(file, 'ceo-1', '127.0.0.1');

    expect(settings.logo_url).toBe('logo-new');
    expect(attachmentsService.upload).toHaveBeenCalledWith(
      'company-logo',
      settings.id,
      file,
      'ceo-1',
    );
    expect(attachmentsService.removeCompanyLogoAttachment).toHaveBeenCalledWith(
      'logo-old',
      settings.id,
    );
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'COMPANY_LOGO_UPDATED' }),
    );
  });

  it('rejects unsupported image signatures', async () => {
    const { service, attachmentsService } = createCompanyService();

    await expect(
      service.updateCompanyLogo(
        {
          buffer: Buffer.from('not-an-image'),
          originalname: 'company.png',
          mimetype: 'image/png',
          size: 12,
        },
        'ceo-1',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(attachmentsService.upload).not.toHaveBeenCalled();
  });

  it('removes the active logo reference and stored attachment', async () => {
    const { service, settings, attachmentsService, auditService } =
      createCompanyService();

    await service.removeCompanyLogo('ceo-1');

    expect(settings.logo_url).toBeNull();
    expect(attachmentsService.removeCompanyLogoAttachment).toHaveBeenCalledWith(
      'logo-old',
      settings.id,
    );
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'COMPANY_LOGO_REMOVED' }),
    );
  });

  it('limits logo mutations to the CEO role', () => {
    expect(
      Reflect.getMetadata(ROLES_KEY, CompanyController.prototype.uploadLogo),
    ).toEqual([Role.CEO]);
    expect(
      Reflect.getMetadata(ROLES_KEY, CompanyController.prototype.removeLogo),
    ).toEqual([Role.CEO]);
  });

  it('generates multi-page PDF headers when no logo is configured', async () => {
    const document = new PDFDocument({ bufferPages: true });
    const chunks: Buffer[] = [];
    const finished = new Promise<Buffer>((resolve) => {
      document.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
      document.on('end', () => resolve(Buffer.concat(chunks)));
    });
    const branding = {
      companyName: 'Durozen Technologies',
      address: '',
      contact: '',
      gstin: '',
      logo: null,
      pdfFooterText: DEFAULT_PDF_FOOTER_TEXT,
    };

    CompanyPdfHeader.drawPdfKitHeader(document, branding, {
      title: 'Expense Report',
    });
    document.addPage();
    CompanyPdfHeader.drawPdfKitHeader(document, branding, {
      title: 'Expense Report',
    });
    CompanyPdfHeader.addPdfKitPageNumbers(document, branding);
    document.end();

    const pdf = await finished;
    expect(pdf.toString('latin1', 0, 4)).toBe('%PDF');
  });
});

describe('CompanyService PDF footer setting', () => {
  it('uses the default footer for existing settings without a saved value', async () => {
    const { service } = createCompanyService();

    await expect(service.getSettings()).resolves.toMatchObject({
      pdf_footer_text: DEFAULT_PDF_FOOTER_TEXT,
    });
  });

  it('persists the complete custom footer as one company setting', async () => {
    const { service, companyRepository } = createCompanyService();
    const footer = 'Powered by Durozen|www.durozen.in';

    const updated = await service.updateSettings(
      { pdf_footer_text: footer },
      'ceo-1',
    );

    expect(companyRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ pdf_footer_text: footer }),
    );
    expect(updated.pdf_footer_text).toBe(footer);
  });
});
