import { describe, expect, it, vi } from 'vitest';
import PDFDocument from 'pdfkit';
import { PDFDocument as EditablePdfDocument } from 'pdf-lib';
import { CompanyPdfFooter } from './company-pdf-footer';

describe('CompanyPdfFooter', () => {
  it.each([
    { pageCount: 1, expectedLastPage: 0 },
    { pageCount: 2, expectedLastPage: 1 },
  ])(
    'draws a footer on the last page of a $pageCount-page PDF',
    async ({ pageCount, expectedLastPage }) => {
      const document = new PDFDocument({ bufferPages: true });
      const chunks: Buffer[] = [];
      const finished = new Promise<Buffer>((resolve) => {
        document.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        document.on('end', () => resolve(Buffer.concat(chunks)));
      });
      for (let page = 1; page < pageCount; page += 1) {
        document.addPage();
      }

      const text = vi.spyOn(document, 'text');
      const switchToPage = vi.spyOn(document, 'switchToPage');
      CompanyPdfFooter.draw(document, 'Powered by Durozen');

      expect(switchToPage).toHaveBeenCalledWith(expectedLastPage);
      expect(text).toHaveBeenCalledTimes(1);
      expect(text).toHaveBeenCalledWith(
        'Powered by Durozen',
        40,
        expect.any(Number),
        expect.objectContaining({ align: 'center' }),
      );
      document.end();
      const pdf = await finished;
      expect(pdf.toString('latin1', 0, 5)).toBe('%PDF-');
    },
  );

  it.each([1, 2])(
    'appends a footer to an existing %i-page PDF without adding pages',
    async (pageCount) => {
      const sourceDocument = await EditablePdfDocument.create();
      for (let page = 0; page < pageCount; page += 1) {
        sourceDocument.addPage();
      }
      const source = Buffer.from(await sourceDocument.save());

      const result = await CompanyPdfFooter.appendToExistingPdf(
        source,
        'Powered by Durozen',
      );
      const decoratedDocument = await EditablePdfDocument.load(result);

      expect(result.toString('latin1', 0, 5)).toBe('%PDF-');
      expect(decoratedDocument.getPageCount()).toBe(pageCount);
      expect(result.equals(source)).toBe(false);
    },
  );
});
