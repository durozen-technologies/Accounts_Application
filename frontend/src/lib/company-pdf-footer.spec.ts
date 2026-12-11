import { describe, expect, it, vi } from 'vitest';
import { jsPDF } from 'jspdf';
import { addCompanyPdfFooter } from './company-pdf-footer';

describe('addCompanyPdfFooter', () => {
  it.each([
    { pageCount: 1, expectedLastPage: 1 },
    { pageCount: 2, expectedLastPage: 2 },
  ])(
    'adds the footer only to the last of $pageCount pages',
    ({ pageCount, expectedLastPage }) => {
      const document = new jsPDF();
      for (let page = 1; page < pageCount; page += 1) {
        document.addPage();
      }

      const text = vi.spyOn(document, 'text');
      const setPage = vi.spyOn(document, 'setPage');
      addCompanyPdfFooter(document, 'Powered by Durozen');

      expect(setPage).toHaveBeenCalledWith(expectedLastPage);
      expect(text).toHaveBeenCalledTimes(1);
      expect(text).toHaveBeenCalledWith(
        ['Powered by Durozen'],
        expect.any(Number),
        expect.any(Number),
        expect.objectContaining({ align: 'center' }),
      );
      expect(document.output()).toMatch(/^%PDF-/);
    },
  );

  it('does not draw an intentionally blank footer', () => {
    const document = new jsPDF();
    const text = vi.spyOn(document, 'text');

    addCompanyPdfFooter(document, '');

    expect(text).not.toHaveBeenCalled();
  });
});
