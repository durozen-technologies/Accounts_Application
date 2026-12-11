import { describe, expect, it, vi } from 'vitest';
import { AttachmentsController } from './attachments.controller';

describe('AttachmentsController routes', () => {
  it('declares the static download route before the generic entity route', () => {
    const methodNames = Object.getOwnPropertyNames(
      AttachmentsController.prototype,
    );

    expect(methodNames.indexOf('download')).toBeGreaterThan(-1);
    expect(methodNames.indexOf('findForEntity')).toBeGreaterThan(-1);
    expect(methodNames.indexOf('download')).toBeLessThan(
      methodNames.indexOf('findForEntity'),
    );
  });

  it('delegates download requests to the attachment service', async () => {
    const service = {
      getFileForDownload: vi.fn().mockResolvedValue({
        attachment: {
          mime_type: 'application/pdf',
          file_name: 'invoice.pdf',
        },
        buffer: Buffer.from('pdf'),
      }),
    };
    const controller = new AttachmentsController(service as any);

    const result = await controller.download('attachment-1');

    expect(service.getFileForDownload).toHaveBeenCalledWith('attachment-1');
    expect(result).toBeDefined();
  });
});
