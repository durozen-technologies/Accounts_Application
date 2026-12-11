import type { jsPDF } from 'jspdf';
import api from './api';
import {
  addCompanyPdfFooter,
  getCompanyPdfFooterPageNumberY,
  getCompanyPdfFooterText,
  getCompanyPdfFooterTextFromSettings,
} from './company-pdf-footer';

interface CompanyPdfProfile {
  legal_name: string;
  address: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  logo_url?: string | null;
  pdf_footer_text?: string | null;
}

export interface CompanyPdfBranding {
  companyName: string;
  details: string[];
  logoDataUrl: string | null;
  logoFormat: 'PNG' | 'JPEG';
  pdfFooterText: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isCompanyPdfProfile(value: unknown): value is CompanyPdfProfile {
  return (
    isRecord(value) &&
    typeof value.legal_name === 'string' &&
    (typeof value.address === 'string' || value.address === null) &&
    (typeof value.city === 'string' || value.city === null) &&
    (typeof value.state === 'string' || value.state === null) &&
    (typeof value.pincode === 'string' || value.pincode === null) &&
    (typeof value.phone === 'string' || value.phone === null) &&
    (typeof value.email === 'string' || value.email === null) &&
    (typeof value.gstin === 'string' || value.gstin === null) &&
    (value.logo_url === undefined ||
      value.logo_url === null ||
      typeof value.logo_url === 'string') &&
    (value.pdf_footer_text === undefined ||
      value.pdf_footer_text === null ||
      typeof value.pdf_footer_text === 'string')
  );
}

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Unable to read the company logo file.'));
    };
    reader.onerror = () => reject(new Error('Unable to read the company logo file.'));
    reader.readAsDataURL(blob);
  });
}

export async function getCompanyPdfBranding(): Promise<CompanyPdfBranding> {
  let companyName = 'Durozen Technologies';
  let details: string[] = [];
  let logoDataUrl: string | null = null;
  let logoFormat: 'PNG' | 'JPEG' = 'PNG';
  let logoId: string | null = null;
  let pdfFooterText: string | null = null;

  try {
    const response = await api.get<unknown>('/company/settings');
    const payload = response.data;
    const profileValue =
      isRecord(payload) && 'data' in payload ? payload.data : payload;
    if (!isCompanyPdfProfile(profileValue)) {
      throw new Error('Company profile response is invalid.');
    }

    companyName = profileValue.legal_name || companyName;
    details = [
      [
        profileValue.address,
        profileValue.city,
        profileValue.state,
        profileValue.pincode,
      ]
        .filter((part) => Boolean(part?.trim()))
        .join(', '),
      [profileValue.phone, profileValue.email]
        .filter((part) => Boolean(part?.trim()))
        .join(' | '),
      profileValue.gstin?.trim()
        ? `GSTIN: ${profileValue.gstin}`
        : '',
    ].filter(Boolean);
    logoId = profileValue.logo_url ?? null;
    pdfFooterText = getCompanyPdfFooterTextFromSettings(profileValue);
  } catch (error: unknown) {
    console.warn('Unable to load company profile for PDF:', error);
  }

  if (logoId) {
    try {
      const response = await api.get<Blob>('/company/logo', {
        responseType: 'blob',
      });
      if (response.status !== 204 && response.data?.size > 0) {
        logoDataUrl = await toDataUrl(response.data);
        logoFormat = response.data.type.toLowerCase().includes('png')
          ? 'PNG'
          : 'JPEG';
      }
    } catch (error: unknown) {
      console.warn('Unable to load company logo for PDF:', error);
    }
  }

  const resolvedPdfFooterText =
    pdfFooterText ?? (await getCompanyPdfFooterText());
  return {
    companyName,
    details,
    logoDataUrl,
    logoFormat,
    pdfFooterText: resolvedPdfFooterText,
  };
}

export async function addCompanyPdfHeaders(
  document: jsPDF,
  documentTitle: string,
  contentBottomY?: number,
): Promise<void> {
  const branding = await getCompanyPdfBranding();
  const pageCount = document.getNumberOfPages();
  const pageWidth = document.internal.pageSize.getWidth();
  const pageHeight = document.internal.pageSize.getHeight();
  let logoDimensions: { width: number; height: number } | null = null;

  if (branding.logoDataUrl) {
    try {
      const properties = document.getImageProperties(branding.logoDataUrl);
      if (properties.width > 0 && properties.height > 0) {
        logoDimensions = {
          width: properties.width,
          height: properties.height,
        };
      }
    } catch (error: unknown) {
      console.warn('Unable to decode company logo for PDF:', error);
    }
  }

  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    document.setPage(pageNumber);
    let textX = 12;

    if (branding.logoDataUrl && logoDimensions) {
      const maxWidth = 22;
      const maxHeight = 16;
      const scale = Math.min(
        maxWidth / logoDimensions.width,
        maxHeight / logoDimensions.height,
      );
      const logoWidth = logoDimensions.width * scale;
      const logoHeight = logoDimensions.height * scale;
      try {
        document.addImage(
          branding.logoDataUrl,
          branding.logoFormat,
          12,
          7,
          logoWidth,
          logoHeight,
        );
        textX = 40;
      } catch (error: unknown) {
        console.warn('Unable to render company logo in PDF:', error);
      }
    }

    document.setFont('helvetica', 'bold');
    document.setFontSize(10);
    document.setTextColor(23, 62, 72);
    document.text(branding.companyName, textX, 12, {
      maxWidth: pageWidth - textX - 12,
    });

    document.setFont('helvetica', 'normal');
    document.setFontSize(7);
    document.setTextColor(82, 97, 116);
    branding.details.slice(0, 3).forEach((detail, index) => {
      document.text(detail, textX, 17 + index * 3.5, {
        maxWidth: pageWidth - textX - 12,
      });
    });

    document.setFont('helvetica', 'bold');
    document.setFontSize(9);
    document.setTextColor(23, 34, 58);
    document.text(documentTitle, 12, 30, {
      maxWidth: pageWidth - 24,
    });

    document.setFont('helvetica', 'normal');
    document.setFontSize(7);
    document.setTextColor(117, 129, 149);
    const pageNumberY =
      pageNumber === pageCount
        ? getCompanyPdfFooterPageNumberY(document, branding.pdfFooterText)
        : pageHeight - 5;
    document.text(
      `${branding.companyName} | Page ${pageNumber} of ${pageCount}`,
      pageWidth - 12,
      pageNumberY,
      { align: 'right' },
    );
  }

  addCompanyPdfFooter(document, branding.pdfFooterText, contentBottomY);
}
