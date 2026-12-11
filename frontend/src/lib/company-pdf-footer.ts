import type { jsPDF } from 'jspdf';

export const DEFAULT_PDF_FOOTER_TEXT =
  'This is a system-generated document by Durozen | www.durozen.in';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function getCompanyPdfFooterTextFromSettings(
  settings: { pdf_footer_text?: unknown },
): string {
  const footerText = settings.pdf_footer_text;
  if (typeof footerText === 'string') return footerText;
  if (footerText === undefined || footerText === null) {
    return DEFAULT_PDF_FOOTER_TEXT;
  }
  throw new Error('Company PDF footer text is invalid.');
}

export async function getCompanyPdfFooterText(): Promise<string> {
  const { default: api } = await import('./api');
  const response = await api.get<unknown>('/company/settings');
  const payload = response.data;
  const settings =
    isRecord(payload) && 'data' in payload ? payload.data : payload;

  if (!isRecord(settings)) {
    throw new Error('Company settings response is invalid.');
  }

  return getCompanyPdfFooterTextFromSettings(settings);
}

export function addCompanyPdfFooter(
  document: jsPDF,
  footerText: string,
  contentBottomY?: number,
): void {
  if (footerText.length === 0) return;

  const pageCount = document.getNumberOfPages();
  const pageWidth = document.internal.pageSize.getWidth();
  const footerLines = document.splitTextToSize(footerText, pageWidth - 24);
  const lineHeight = 3.2;
  const footerY = contentBottomY
    ? contentBottomY + 8
    : 40;

  document.setPage(pageCount);
  document.setFont('helvetica', 'normal');
  document.setFontSize(8);
  document.setTextColor(117, 129, 149);
  document.text(
    footerLines,
    pageWidth / 2,
    footerY + (footerLines.length - 1) * lineHeight,
    {
      align: 'center',
      lineHeightFactor: 1.15,
    },
  );
}

export function getCompanyPdfFooterPageNumberY(
  document: jsPDF,
  _footerText: string,
): number {
  return document.internal.pageSize.getHeight() - 5;
}

export async function printElementWithCompanyPdfFooter(
  printableElement: HTMLElement | null,
): Promise<void> {
  if (!printableElement) {
    throw new Error('The printable document could not be found.');
  }

  printableElement
    .querySelector('.company-pdf-print-footer')
    ?.remove();
  const footerText = await getCompanyPdfFooterText();
  const footer = document.createElement('div');
  footer.className = 'company-pdf-print-footer';
  footer.textContent = footerText;
  printableElement.append(footer);

  const cleanup = () => footer.remove();
  const handleAfterPrint = () => cleanup();
  window.addEventListener('afterprint', handleAfterPrint, { once: true });

  try {
    window.print();
  } catch (error: unknown) {
    window.removeEventListener('afterprint', handleAfterPrint);
    cleanup();
    throw error;
  }
}
