import type { Repository } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { CompanySettings } from '../company/entities/company-settings.entity';
import { CompanyPdfFooter } from '../company/company-pdf-footer';
import { Expense } from '../expenses/entities/expense.entity';
import { Attachment } from './entities/attachment.entity';
import { AttachmentsService } from './attachments.service';

describe('AttachmentsService PDF downloads', () => {
  it('applies the current company footer to downloaded PDFs only', async () => {
    const attachment = {
      id: 'attachment-1',
      mime_type: 'application/pdf',
      file_name: 'proof.pdf',
    } as Attachment;
    const source = Buffer.from('%PDF-source');
    const decorated = Buffer.from('%PDF-decorated');
    const companySettingsRepository = {
      find: vi.fn().mockResolvedValue([
        { pdf_footer_text: 'Powered by Durozen' },
      ]),
    };
    const service = new AttachmentsService(
      {} as Repository<Attachment>,
      {} as Repository<Expense>,
      companySettingsRepository as unknown as Repository<CompanySettings>,
    );
    vi.spyOn(service, 'getFile').mockResolvedValue({ attachment, buffer: source });
    const appendFooter = vi
      .spyOn(CompanyPdfFooter, 'appendToExistingPdf')
      .mockResolvedValue(decorated);

    const result = await service.getFileForDownload(attachment.id);

    expect(companySettingsRepository.find).toHaveBeenCalledWith({ take: 1 });
    expect(appendFooter).toHaveBeenCalledWith(source, 'Powered by Durozen');
    expect(result).toEqual({ attachment, buffer: decorated });
    appendFooter.mockRestore();
  });

  it('leaves non-PDF attachment downloads unchanged', async () => {
    const attachment = {
      id: 'attachment-2',
      mime_type: 'image/png',
      file_name: 'proof.png',
    } as Attachment;
    const source = Buffer.from('image-content');
    const companySettingsRepository = {
      find: vi.fn(),
    };
    const service = new AttachmentsService(
      {} as Repository<Attachment>,
      {} as Repository<Expense>,
      companySettingsRepository as unknown as Repository<CompanySettings>,
    );
    vi.spyOn(service, 'getFile').mockResolvedValue({ attachment, buffer: source });

    await expect(service.getFileForDownload(attachment.id)).resolves.toEqual({
      attachment,
      buffer: source,
    });
    expect(companySettingsRepository.find).not.toHaveBeenCalled();
  });
});
