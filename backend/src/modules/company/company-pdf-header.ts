import { Logger } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import type { CompanyService } from './company.service';
import { CompanyPdfFooter } from './company-pdf-footer';

type PdfKitDocument = InstanceType<typeof PDFDocument>;

export interface CompanyPdfBranding {
  companyName: string;
  address: string;
  contact: string;
  gstin: string;
  logo: Buffer | null;
  pdfFooterText: string;
}

interface PdfKitHeaderOptions {
  left?: number;
  top?: number;
  logoWidth?: number;
  logoHeight?: number;
  textWidth?: number;
  title?: string;
  titleYOffset?: number;
}

export class CompanyPdfHeader {
  private static readonly logger = new Logger(CompanyPdfHeader.name);

  static async loadBranding(
    companyService: Pick<CompanyService, 'getSettings' | 'getCompanyLogo'>,
  ): Promise<CompanyPdfBranding> {
    let companyName = 'Durozen Technologies';
    let address = '';
    let contact = '';
    let gstin = '';
    let logo: Buffer | null = null;
    const settings = await companyService.getSettings();
    companyName = settings.legal_name || companyName;
    address = [
      settings.address,
      settings.city,
      settings.state,
      settings.pincode,
    ]
      .filter((part) => Boolean(part?.trim()))
      .join(', ');
    contact = [settings.phone, settings.email]
      .filter((part) => Boolean(part?.trim()))
      .join(' | ');
    gstin = settings.gstin || '';
    const pdfFooterText = CompanyPdfFooter.getText(settings);

    try {
      logo = (await companyService.getCompanyLogo())?.buffer ?? null;
    } catch (error: unknown) {
      this.logger.warn(
        `Unable to load company logo for PDF: ${this.errorMessage(error)}`,
      );
    }

    return { companyName, address, contact, gstin, logo, pdfFooterText };
  }

  static drawPdfKitHeader(
    document: PdfKitDocument,
    branding: CompanyPdfBranding,
    options: PdfKitHeaderOptions = {},
  ): void {
    const {
      left = 40,
      top = 32,
      logoWidth = 52,
      logoHeight = 42,
      textWidth = 430,
      title,
      titleYOffset = 0,
    } = options;
    const originalX = document.x;
    const originalY = document.y;
    let textX = left;
    let availableTextWidth = textWidth;

    document.save();
    if (branding.logo) {
      try {
        document.image(branding.logo, left, top, {
          fit: [logoWidth, logoHeight],
          valign: 'center',
        });
        textX += logoWidth + 10;
        availableTextWidth = Math.max(100, textWidth - logoWidth - 10);
      } catch (error: unknown) {
        this.logger.warn(
          `Unable to render company logo in PDF: ${this.errorMessage(error)}`,
        );
      }
    }

    document
      .fillColor('#173e48')
      .font('Helvetica-Bold')
      .fontSize(12)
      .text(branding.companyName, textX, top, {
        width: availableTextWidth,
        lineBreak: false,
        ellipsis: true,
      });

    const detailLines = [branding.address, branding.contact, branding.gstin]
      .filter(Boolean)
      .slice(0, 3);
    document.fillColor('#526174').font('Helvetica').fontSize(7);
    detailLines.forEach((line, index) => {
      document.text(line, textX, top + 16 + index * 10, {
        width: availableTextWidth,
        lineBreak: false,
        ellipsis: true,
      });
    });

    if (title) {
      document
        .fillColor('#17223a')
        .font('Helvetica-Bold')
        .fontSize(10)
        .text(title, left, top + logoHeight + 4 + titleYOffset, {
          width: textWidth,
          lineBreak: false,
          ellipsis: true,
        });
    }
    document.restore();
    document.x = originalX;
    document.y = originalY;
  }

  static addPdfKitPageNumbers(
    document: PdfKitDocument,
    branding: CompanyPdfBranding,
  ): void {
    const range = document.bufferedPageRange();
    const originalPage = range.start + range.count - 1;
    for (let pageIndex = range.start; pageIndex < range.start + range.count; pageIndex += 1) {
      document.switchToPage(pageIndex);
      document.save();
      const pageNumberY =
        pageIndex === range.start + range.count - 1
          ? CompanyPdfFooter.pageNumberY(
              document,
              branding.pdfFooterText,
              document.page.height - 18,
            )
          : document.page.height - 18;
      document
        .fillColor('#758195')
        .font('Helvetica')
        .fontSize(7)
        .text(
          `${branding.companyName} | Page ${pageIndex - range.start + 1} of ${range.count}`,
          40,
          pageNumberY,
          {
            width: document.page.width - 80,
            align: 'right',
            lineBreak: false,
          },
        );
      document.restore();
    }
    document.switchToPage(originalPage);
  }

  private static errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'Unknown error';
  }
}
