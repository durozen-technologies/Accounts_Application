import {
  PDFDocument as EditablePdfDocument,
  rgb,
  StandardFonts,
  type PDFFont,
} from 'pdf-lib';
import PDFDocument from 'pdfkit';
import { DEFAULT_PDF_FOOTER_TEXT } from './company.constants';
import type { CompanySettings } from './entities/company-settings.entity';

type PdfKitDocument = InstanceType<typeof PDFDocument>;

export class CompanyPdfFooter {
  private static readonly fontSize = 8;

  static getText(
    settings: Pick<CompanySettings, 'pdf_footer_text'>,
  ): string {
    return settings.pdf_footer_text ?? DEFAULT_PDF_FOOTER_TEXT;
  }

  static draw(
    document: PdfKitDocument,
    footerText: string,
    contentBottomY?: number,
  ): void {
    if (footerText.length === 0) return;

    const { start, count } = document.bufferedPageRange();
    if (count === 0) return;

    const lastPage = start + count - 1;
    document.switchToPage(lastPage);
    const width = document.page.width - 80;
    const options = { width, align: 'center' as const, lineGap: 1 };

    document.save();
    document.font('Helvetica').fontSize(this.fontSize);
    const footerHeight = document.heightOfString(footerText, options);
    const footerY = contentBottomY ?? document.y + 10;
    document
      .fillColor('#758195')
      .text(footerText, 40, Math.max(40, footerY), options);
    document.restore();
  }

  static pageNumberY(
    document: PdfKitDocument,
    _footerText: string,
    defaultY: number,
  ): number {
    return defaultY;
  }

  static async appendToExistingPdf(
    source: Buffer,
    footerText: string,
  ): Promise<Buffer> {
    if (footerText.length === 0) return source;

    const pdf = await EditablePdfDocument.load(source);
    const pages = pdf.getPages();
    const lastPage = pages[pages.length - 1];
    if (!lastPage) {
      throw new Error('The PDF document has no pages.');
    }

    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const pageWidth = lastPage.getWidth();
    const maxWidth = pageWidth - 80;
    const lines = this.wrapText(footerText, font, maxWidth);
    const lineHeight = this.fontSize * 1.2;
    lines.forEach((line, index) => {
      const textWidth = font.widthOfTextAtSize(line, this.fontSize);
      lastPage.drawText(line, {
        x: (pageWidth - textWidth) / 2,
        y: 8 + (lines.length - index - 1) * lineHeight,
        size: this.fontSize,
        font,
        color: rgb(117 / 255, 129 / 255, 149 / 255),
      });
    });

    return Buffer.from(await pdf.save());
  }

  private static wrapText(
    text: string,
    font: PDFFont,
    maxWidth: number,
  ): string[] {
    const lines: string[] = [];
    for (const paragraph of text.split(/\r?\n/)) {
      let line = '';
      for (const word of paragraph.split(/\s+/).filter(Boolean)) {
        const candidate = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(candidate, this.fontSize) <= maxWidth) {
          line = candidate;
          continue;
        }

        if (line) lines.push(line);
        line = '';
        for (const character of word) {
          const next = `${line}${character}`;
          if (font.widthOfTextAtSize(next, this.fontSize) > maxWidth && line) {
            lines.push(line);
            line = character;
          } else {
            line = next;
          }
        }
      }
      if (line) lines.push(line);
    }
    return lines;
  }
}
