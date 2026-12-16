import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AcademySettings, Branch } from '@prisma/client';
import PDFDocument from 'pdfkit';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';

export const INDIAN_GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
export const OFFICIAL_RECEIPT_EMAIL = 'lakshyaacademyonline12@gmail.com';
export const DEFAULT_ACADEMY_ADDRESS = '18-24, Madhuram Complex, Unai';

export interface OfficialAcademyBranding {
  academyName: string;
  tagline: string;
  address: string;
  phone: string;
  email: string;
  gstNumber: string | null;
  gstDisplay: string;
  footerNote: string;
  authorizedSignatory: string;
}

export function formatGstinDisplay(gstNumber?: string | null): string {
  const normalized = (gstNumber || '').trim().toUpperCase();
  return normalized ? `GSTIN: ${normalized}` : 'GSTIN: Not Configured';
}

export function formatBranchAddressFallback(
  branch?: Pick<Branch, 'name' | 'address' | 'city' | 'pincode'> | null
): string {
  if (!branch) return '';
  return [branch.name, branch.address, branch.city, branch.pincode]
    .map((part) => (part || '').trim())
    .filter(Boolean)
    .join(', ');
}

/**
 * Resolves the single authoritative academy branding shown on Official Fee Receipts
 * and institutional PDFs. AcademySettings (configured via More -> Academy Settings)
 * takes precedence over legacy branch contact details so updates reflect immediately
 * without altering historical financial records.
 */
export function resolveOfficialAcademyBranding(
  settings: AcademySettings,
  branch?: Pick<Branch, 'name' | 'address' | 'city' | 'pincode' | 'phone' | 'email'> | null
): OfficialAcademyBranding {
  const academyName = (settings.academyName || '').trim() || 'Lakshya Academy';
  const tagline = (settings.tagline || '').trim() || 'HERE WE CREATE AWAKENED MINDS';
  const configuredAddress = (settings.address || '').trim();
  const address =
    configuredAddress || formatBranchAddressFallback(branch) || DEFAULT_ACADEMY_ADDRESS;
  const phone = (settings.phone || '').trim() || (branch?.phone || '').trim();
  const gstNumber = (settings.gstNumber || '').trim().toUpperCase() || null;

  return {
    academyName,
    tagline,
    address,
    phone,
    email: OFFICIAL_RECEIPT_EMAIL,
    gstNumber,
    gstDisplay: formatGstinDisplay(gstNumber),
    footerNote: (settings.receiptFooterNote || '').trim(),
    authorizedSignatory: (settings.authorizedSignatory || '').trim() || 'Controller of Finance',
  };
}

export async function getAcademySettingsOrDefault(): Promise<AcademySettings> {
  const existing = await prisma.academySettings.findUnique({ where: { id: 'default' } });
  const envGstin = env.academyGstin && INDIAN_GSTIN_REGEX.test(env.academyGstin) ? env.academyGstin : null;
  if (existing) {
    const normalizedDbGstin = (existing.gstNumber || '').trim().toUpperCase();
    return {
      ...existing,
      gstNumber: normalizedDbGstin || envGstin,
    };
  }
  return {
    id: 'default',
    academyName: 'Lakshya Academy',
    tagline: 'HERE WE CREATE AWAKENED MINDS',
    logoUrl: null,
    email: '',
    phone: '',
    website: '',
    address: DEFAULT_ACADEMY_ADDRESS,
    gstNumber: envGstin,
    defaultCurrency: 'INR',
    receiptPrefix: 'LA',
    receiptFormat: 'ACADEMIC_YEAR_SLASH',
    receiptFooterNote: 'Official fee receipt from Lakshya Academy.',
    authorizedSignatory: 'Controller of Finance',
    defaultLateFee: 0 as unknown as AcademySettings['defaultLateFee'],
    reminderDaysBefore: 5,
    reminderOnDueDate: true,
    reminderDaysAfter: 3,
    enableSmsReminders: false,
    enableWhatsappReminders: false,
    updatedAt: new Date(),
  };
}

export const PDF_PAGE = {
  size: 'A4' as const,
  width: 595.28,
  height: 841.89,
  marginX: 40,
  marginTop: 36,
  footerY: 798,
  bottomLimit: 774,
  contentWidth: 595.28 - 80,
};

export const PDF_COLORS = {
  primary: '#238C73',
  primaryDark: '#1A6B57',
  brandTeal: '#4BBE9D',
  softTeal: '#EAF7F3',
  tealBorder: '#BCE8DC',
  saffron: '#F5A600',
  saffronDark: '#B87400',
  saffronSoft: '#FFF8E6',
  saffronBorder: '#FDE09B',
  charcoal: '#202A32',
  slate: '#475258',
  muted: '#737D83',
  paperBg: '#F7F8F6',
  border: '#E3E6E2',
  borderStrong: '#CFD5D1',
  paid: '#1E8268',
  paidBg: '#ECF9F5',
  paidBorder: '#B7E7D9',
  overdue: '#B91C1C',
  overdueBg: '#FEF2F2',
  overdueBorder: '#FECACA',
  white: '#FFFFFF',
} as const;

export interface PdfFonts {
  regular: string;
  bold: string;
  italic: string;
  supportsRupee: boolean;
}

export interface PdfMetaItem {
  label: string;
  value: string;
}

export interface PdfHeaderOptions {
  academyName: string;
  tagline?: string | null;
  branchLine?: string | null;
  contactLine?: string | null;
  contactLines?: string[] | null;
  documentTitle: string;
  documentSubtitle?: string | null;
  documentNumber?: string | null;
  statusBadge?: { label: string; tone: 'paid' | 'partial' | 'overdue' | 'neutral' };
  generatedAt: Date;
  metadata?: PdfMetaItem[];
}

export interface PdfKpiCard {
  label: string;
  value: string;
  sublabel?: string;
  tone?: 'primary' | 'paid' | 'saffron' | 'overdue' | 'neutral';
}

export interface PdfTableColumn {
  key: string;
  label: string;
  width: number;
  align?: 'left' | 'right' | 'center';
  bold?: boolean;
  colorKey?: string;
}

export interface PdfTableRow {
  [key: string]: string | number | undefined;
}

export function resolveLogoPath(): string | null {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), 'assets/lakshya-academy-logo.png'),
    path.resolve(process.cwd(), 'assets/lakshya-logo.jpg'),
    path.resolve(dir, '../../assets/lakshya-academy-logo.png'),
    path.resolve(dir, '../../assets/lakshya-logo.jpg'),
    path.resolve(process.cwd(), '../mobile/assets/branding/lakshya-academy-logo.png'),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}

export function resolveFounderSignaturePath(): string | null {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), 'assets/founder-signature.png'),
    path.resolve(dir, '../../assets/founder-signature.png'),
    path.resolve(process.cwd(), '../mobile/assets/branding/founder-signature.png'),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}

function registerSystemFonts(doc: PDFKit.PDFDocument): PdfFonts {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const fontPairs: { regular: string; bold: string; italic?: string }[] = [
    {
      regular: path.resolve(dir, '../../assets/fonts/segoeui.ttf'),
      bold: path.resolve(dir, '../../assets/fonts/segoeuib.ttf'),
      italic: path.resolve(dir, '../../assets/fonts/segoeuii.ttf'),
    },
    {
      regular: 'C:/Windows/Fonts/segoeui.ttf',
      bold: 'C:/Windows/Fonts/segoeuib.ttf',
      italic: 'C:/Windows/Fonts/segoeuii.ttf',
    },
    {
      regular: 'C:/Windows/Fonts/arial.ttf',
      bold: 'C:/Windows/Fonts/arialbd.ttf',
      italic: 'C:/Windows/Fonts/ariali.ttf',
    },
    {
      regular: '/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf',
      bold: '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
    },
    {
      regular: '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
      bold: '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    },
  ];

  for (const pair of fontPairs) {
    if (fs.existsSync(pair.regular) && fs.existsSync(pair.bold)) {
      try {
        doc.registerFont('LakshyaRegular', pair.regular);
        doc.registerFont('LakshyaBold', pair.bold);
        if (pair.italic && fs.existsSync(pair.italic)) {
          doc.registerFont('LakshyaItalic', pair.italic);
        }
        doc.font('LakshyaRegular');
        const fontRef = (doc as unknown as { _font?: { font?: { hasGlyphForCodePoint?: (cp: number) => boolean } } })._font;
        const supportsRupee = Boolean(fontRef?.font?.hasGlyphForCodePoint?.(0x20b9));
        return {
          regular: 'LakshyaRegular',
          bold: 'LakshyaBold',
          italic: pair.italic && fs.existsSync(pair.italic) ? 'LakshyaItalic' : 'LakshyaRegular',
          supportsRupee,
        };
      } catch {
        // Fallback to next candidate
      }
    }
  }

  return {
    regular: 'Helvetica',
    bold: 'Helvetica-Bold',
    italic: 'Helvetica-Oblique',
    supportsRupee: false,
  };
}

export function formatIndianCurrency(
  amount: unknown,
  supportsRupee: boolean,
  decimals = 2
): string {
  const numeric = Number(amount ?? 0);
  const safe = Number.isFinite(numeric) ? numeric : 0;
  const formatted = Math.abs(safe).toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  const symbol = supportsRupee ? '₹' : 'INR ';
  return `${safe < 0 ? '-' : ''}${symbol}${formatted}`;
}

export function formatPdfDateTime(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  return date.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatPdfDate(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  return date.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export class LakshyaPdfBuilder {
  readonly doc: PDFKit.PDFDocument;
  readonly fonts: PdfFonts;
  readonly logoPath: string | null;
  readonly headerOptions: PdfHeaderOptions;
  private readonly chunks: Buffer[] = [];
  private currentY = 0;

  constructor(headerOptions: PdfHeaderOptions, docTitle?: string) {
    this.headerOptions = headerOptions;
    this.logoPath = resolveLogoPath();
    this.doc = new PDFDocument({
      size: PDF_PAGE.size,
      margins: { top: PDF_PAGE.marginTop, bottom: 52, left: PDF_PAGE.marginX, right: PDF_PAGE.marginX },
      bufferPages: true,
      info: {
        Title: docTitle || `${headerOptions.academyName} - ${headerOptions.documentTitle}`,
        Author: headerOptions.academyName,
        Creator: 'Lakshya Academy Institute Management Platform',
      },
    });
    this.doc.on('data', (chunk: Buffer) => this.chunks.push(chunk));
    this.fonts = registerSystemFonts(this.doc);
    this.drawPrimaryHeader();
  }

  get y(): number {
    return this.currentY;
  }

  set y(val: number) {
    this.currentY = val;
  }

  private drawTopBrandRibbon() {
    this.doc.rect(0, 0, PDF_PAGE.width, 6).fill(PDF_COLORS.primary);
    this.doc.rect(0, 6, PDF_PAGE.width, 2).fill(PDF_COLORS.saffron);
  }

  private drawPrimaryHeader() {
    const { doc, fonts, logoPath, headerOptions } = this;
    const x = PDF_PAGE.marginX;
    this.drawTopBrandRibbon();

    const logoBoxSize = 72;
    const headerTop = 24;

    if (logoPath) {
      doc.roundedRect(x, headerTop, logoBoxSize, logoBoxSize, 6).fillAndStroke(PDF_COLORS.white, PDF_COLORS.border);
      doc.image(logoPath, x + 3, headerTop + 3, {
        fit: [logoBoxSize - 6, logoBoxSize - 6],
        align: 'center',
        valign: 'center',
      });
    }

    const identityX = logoPath ? x + logoBoxSize + 14 : x;
    const rightBadgeWidth = 166;
    const identityWidth = PDF_PAGE.width - PDF_PAGE.marginX - rightBadgeWidth - 12 - identityX;

    let infoY = headerTop + 2;
    doc.fillColor(PDF_COLORS.primaryDark).font(fonts.bold).fontSize(15).text(headerOptions.academyName.toUpperCase(), identityX, infoY, {
      width: identityWidth,
    });
    infoY = doc.y + 1;

    const tagline = (headerOptions.tagline || 'HERE WE CREATE AWAKENED MINDS').trim() || 'HERE WE CREATE AWAKENED MINDS';
    doc.fillColor(PDF_COLORS.saffronDark).font(fonts.bold).fontSize(7.8).text(tagline, identityX, infoY, {
      width: identityWidth,
    });
    infoY = doc.y + 3;

    if (headerOptions.branchLine) {
      doc.fillColor(PDF_COLORS.slate).font(fonts.regular).fontSize(8.1).text(headerOptions.branchLine, identityX, infoY, {
        width: identityWidth,
      });
      infoY = doc.y + 2;
    }

    if (headerOptions.contactLines && headerOptions.contactLines.length > 0) {
      for (const line of headerOptions.contactLines) {
        const isGstin = line.startsWith('GSTIN:');
        doc
          .fillColor(isGstin ? PDF_COLORS.charcoal : PDF_COLORS.muted)
          .font(isGstin ? fonts.bold : fonts.regular)
          .fontSize(7.8)
          .text(line, identityX, infoY, {
            width: identityWidth,
          });
        infoY = doc.y + 1.5;
      }
    } else if (headerOptions.contactLine) {
      doc.fillColor(PDF_COLORS.muted).font(fonts.regular).fontSize(8).text(headerOptions.contactLine, identityX, infoY, {
        width: identityWidth,
      });
      infoY = doc.y;
    }

    // Right-hand Document Card
    const badgeX = PDF_PAGE.width - PDF_PAGE.marginX - rightBadgeWidth;
    const badgeHeight = Math.max(70, infoY - headerTop + 6);
    doc.roundedRect(badgeX, headerTop, rightBadgeWidth, badgeHeight, 6).fillAndStroke(PDF_COLORS.softTeal, PDF_COLORS.tealBorder);

    let bxY = headerTop + 9;
    doc.fillColor(PDF_COLORS.primaryDark).font(fonts.bold).fontSize(8).text(headerOptions.documentTitle.toUpperCase(), badgeX + 10, bxY, {
      width: rightBadgeWidth - 20,
      align: 'right',
    });
    bxY = doc.y + 3;

    if (headerOptions.documentNumber) {
      doc.fillColor(PDF_COLORS.charcoal).font(fonts.bold).fontSize(11).text(headerOptions.documentNumber, badgeX + 10, bxY, {
        width: rightBadgeWidth - 20,
        align: 'right',
      });
      bxY = doc.y + 3;
    } else if (headerOptions.documentSubtitle) {
      doc.fillColor(PDF_COLORS.charcoal).font(fonts.bold).fontSize(9.5).text(headerOptions.documentSubtitle, badgeX + 10, bxY, {
        width: rightBadgeWidth - 20,
        align: 'right',
      });
      bxY = doc.y + 3;
    }

    if (headerOptions.statusBadge) {
      const tone = headerOptions.statusBadge.tone;
      const pillBg =
        tone === 'paid'
          ? PDF_COLORS.paidBg
          : tone === 'overdue'
          ? PDF_COLORS.overdueBg
          : tone === 'partial'
          ? PDF_COLORS.saffronSoft
          : PDF_COLORS.white;
      const pillBorder =
        tone === 'paid'
          ? PDF_COLORS.paidBorder
          : tone === 'overdue'
          ? PDF_COLORS.overdueBorder
          : tone === 'partial'
          ? PDF_COLORS.saffronBorder
          : PDF_COLORS.borderStrong;
      const pillText =
        tone === 'paid'
          ? PDF_COLORS.paid
          : tone === 'overdue'
          ? PDF_COLORS.overdue
          : tone === 'partial'
          ? PDF_COLORS.saffronDark
          : PDF_COLORS.charcoal;

      const labelWidth = Math.min(rightBadgeWidth - 20, Math.max(66, doc.widthOfString(headerOptions.statusBadge.label) + 18));
      const pillX = badgeX + rightBadgeWidth - 10 - labelWidth;
      doc.roundedRect(pillX, bxY, labelWidth, 16, 4).fillAndStroke(pillBg, pillBorder);
      doc.fillColor(pillText).font(fonts.bold).fontSize(7.5).text(headerOptions.statusBadge.label, pillX, bxY + 4, {
        width: labelWidth,
        align: 'center',
      });
      bxY += 20;
    }

    doc.fillColor(PDF_COLORS.muted).font(fonts.regular).fontSize(7.5).text(
      `Generated: ${formatPdfDateTime(headerOptions.generatedAt)}`,
      badgeX + 10,
      Math.max(bxY, headerTop + badgeHeight - 16),
      { width: rightBadgeWidth - 20, align: 'right' }
    );

    let nextY = Math.max(headerTop + logoBoxSize, headerTop + badgeHeight, infoY) + 12;

    if (headerOptions.metadata && headerOptions.metadata.length > 0) {
      const metaHeight = headerOptions.metadata.length > 3 ? 38 : 24;
      doc.roundedRect(x, nextY, PDF_PAGE.contentWidth, metaHeight, 5).fillAndStroke(PDF_COLORS.paperBg, PDF_COLORS.border);

      const perRow = Math.min(3, headerOptions.metadata.length);
      const colW = (PDF_PAGE.contentWidth - 20) / perRow;
      headerOptions.metadata.forEach((item, idx) => {
        const rowIdx = Math.floor(idx / 3);
        const colIdx = idx % 3;
        const itemX = x + 10 + colIdx * colW;
        const itemY = nextY + 6 + rowIdx * 15;
        doc.fillColor(PDF_COLORS.muted).font(fonts.regular).fontSize(7.5).text(`${item.label}: `, itemX, itemY, {
          continued: true,
          width: colW - 6,
        });
        doc.fillColor(PDF_COLORS.charcoal).font(fonts.bold).fontSize(7.8).text(item.value, {
          width: colW - 6,
          ellipsis: true,
        });
      });

      nextY += metaHeight + 12;
    } else {
      doc.moveTo(x, nextY).lineTo(x + PDF_PAGE.contentWidth, nextY).strokeColor(PDF_COLORS.border).lineWidth(1).stroke();
      nextY += 12;
    }

    this.currentY = nextY;
  }

  addContinuationPage(): number {
    const { doc, fonts, logoPath, headerOptions } = this;
    doc.addPage();
    this.drawTopBrandRibbon();

    const x = PDF_PAGE.marginX;
    const top = 20;
    const miniSize = 26;

    if (logoPath) {
      doc.roundedRect(x, top, miniSize, miniSize, 4).fillAndStroke(PDF_COLORS.white, PDF_COLORS.border);
      doc.image(logoPath, x + 2, top + 2, { fit: [miniSize - 4, miniSize - 4], align: 'center', valign: 'center' });
    }

    const textX = logoPath ? x + miniSize + 10 : x;
    doc.fillColor(PDF_COLORS.primaryDark).font(fonts.bold).fontSize(9.5).text(
      `${headerOptions.academyName.toUpperCase()} — ${headerOptions.documentTitle.toUpperCase()}`,
      textX,
      top + 3,
      { width: 320 }
    );
    if (headerOptions.documentNumber || headerOptions.documentSubtitle) {
      doc.fillColor(PDF_COLORS.muted).font(fonts.regular).fontSize(8).text(
        headerOptions.documentNumber || headerOptions.documentSubtitle || '',
        textX,
        top + 15,
        { width: 320 }
      );
    }

    doc.fillColor(PDF_COLORS.muted).font(fonts.regular).fontSize(7.5).text(
      `Generated: ${formatPdfDateTime(headerOptions.generatedAt)}`,
      PDF_PAGE.width - PDF_PAGE.marginX - 160,
      top + 8,
      { width: 160, align: 'right' }
    );

    const ruleY = top + miniSize + 8;
    doc.moveTo(x, ruleY).lineTo(x + PDF_PAGE.contentWidth, ruleY).strokeColor(PDF_COLORS.border).lineWidth(0.75).stroke();
    this.currentY = ruleY + 12;
    return this.currentY;
  }

  ensureSpace(requiredHeight: number) {
    if (this.currentY + requiredHeight > PDF_PAGE.bottomLimit) {
      this.addContinuationPage();
    }
  }

  drawSectionHeading(title: string, subtitle?: string) {
    this.ensureSpace(subtitle ? 76 : 62);
    const { doc, fonts } = this;
    const x = PDF_PAGE.marginX;
    const y = this.currentY;

    doc.rect(x, y + 2, 4, 13).fill(PDF_COLORS.primary);
    doc.fillColor(PDF_COLORS.charcoal).font(fonts.bold).fontSize(11).text(title, x + 10, y, {
      width: PDF_PAGE.contentWidth - 12,
    });
    let nextY = doc.y + 1;

    if (subtitle) {
      doc.fillColor(PDF_COLORS.muted).font(fonts.regular).fontSize(8).text(subtitle, x + 10, nextY, {
        width: PDF_PAGE.contentWidth - 12,
      });
      nextY = doc.y + 3;
    }

    doc.moveTo(x, nextY + 2).lineTo(x + PDF_PAGE.contentWidth, nextY + 2).strokeColor(PDF_COLORS.border).lineWidth(0.75).stroke();
    this.currentY = nextY + 10;
  }

  drawKpiRow(cards: PdfKpiCard[]) {
    if (!cards.length) return;
    const cardHeight = 60;
    this.ensureSpace(cardHeight + 12);

    const { doc, fonts } = this;
    const x = PDF_PAGE.marginX;
    const y = this.currentY;
    const gap = 10;
    const count = cards.length;
    const cardWidth = (PDF_PAGE.contentWidth - gap * (count - 1)) / count;

    cards.forEach((card, idx) => {
      const cx = x + idx * (cardWidth + gap);
      const tone = card.tone ?? 'neutral';
      const accentColor =
        tone === 'paid'
          ? PDF_COLORS.paid
          : tone === 'saffron'
          ? PDF_COLORS.saffron
          : tone === 'overdue'
          ? PDF_COLORS.overdue
          : tone === 'primary'
          ? PDF_COLORS.primary
          : PDF_COLORS.borderStrong;
      const bg =
        tone === 'paid'
          ? PDF_COLORS.paidBg
          : tone === 'saffron'
          ? PDF_COLORS.saffronSoft
          : tone === 'overdue'
          ? PDF_COLORS.overdueBg
          : tone === 'primary'
          ? PDF_COLORS.softTeal
          : PDF_COLORS.paperBg;

      doc.roundedRect(cx, y, cardWidth, cardHeight, 6).fillAndStroke(bg, PDF_COLORS.border);
      doc.rect(cx, y + 8, 3, cardHeight - 16).fill(accentColor);

      doc.fillColor(PDF_COLORS.muted).font(fonts.bold).fontSize(7.5).text(card.label.toUpperCase(), cx + 11, y + 9, {
        width: cardWidth - 18,
        ellipsis: true,
      });
      doc.fillColor(tone === 'neutral' ? PDF_COLORS.charcoal : accentColor === PDF_COLORS.saffron ? PDF_COLORS.saffronDark : accentColor)
        .font(fonts.bold)
        .fontSize(count >= 4 ? 12 : 14)
        .text(card.value, cx + 11, y + 23, {
          width: cardWidth - 18,
          ellipsis: true,
        });
      if (card.sublabel) {
        doc.fillColor(PDF_COLORS.muted).font(fonts.regular).fontSize(7.2).text(card.sublabel, cx + 11, y + 43, {
          width: cardWidth - 18,
          ellipsis: true,
        });
      }
    });

    this.currentY = y + cardHeight + 14;
  }

  drawKeyValueCard(title: string, items: PdfMetaItem[], columns = 2) {
    const valid = items.filter((item) => item.value && item.value.trim() !== '');
    if (!valid.length) return;

    const { doc, fonts } = this;
    const x = PDF_PAGE.marginX;
    const colWidth = (PDF_PAGE.contentWidth - 24) / columns;
    const rows = Math.ceil(valid.length / columns);
    const estimatedHeight = 32 + rows * 20;
    this.ensureSpace(estimatedHeight + 8);

    const boxTop = this.currentY;
    const lineHeights: number[] = [];
    for (let r = 0; r < rows; r++) {
      let maxH = 16;
      for (let c = 0; c < columns; c++) {
        const idx = r * columns + c;
        if (idx >= valid.length) continue;
        doc.font(fonts.bold).fontSize(8.8);
        const h = doc.heightOfString(valid[idx].value, { width: colWidth - 96 });
        maxH = Math.max(maxH, h + 6);
      }
      lineHeights.push(maxH);
    }

    const totalHeight = 32 + lineHeights.reduce((a, b) => a + b, 0) + 6;
    doc.roundedRect(x, boxTop, PDF_PAGE.contentWidth, totalHeight, 6).fillAndStroke(PDF_COLORS.white, PDF_COLORS.border);
    doc.fillColor(PDF_COLORS.primaryDark).font(fonts.bold).fontSize(8.5).text(title.toUpperCase(), x + 12, boxTop + 10);
    doc.moveTo(x + 12, boxTop + 24).lineTo(x + PDF_PAGE.contentWidth - 12, boxTop + 24).strokeColor(PDF_COLORS.border).lineWidth(0.6).stroke();

    let ry = boxTop + 30;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < columns; c++) {
        const idx = r * columns + c;
        if (idx >= valid.length) continue;
        const item = valid[idx];
        const cx = x + 12 + c * colWidth;
        doc.fillColor(PDF_COLORS.muted).font(fonts.regular).fontSize(8.3).text(item.label, cx, ry, { width: 88 });
        doc.fillColor(PDF_COLORS.charcoal).font(fonts.bold).fontSize(8.5).text(item.value, cx + 90, ry, {
          width: colWidth - 98,
        });
      }
      ry += lineHeights[r];
    }

    this.currentY = boxTop + totalHeight + 12;
  }

  drawEmptyNotice(message: string) {
    this.ensureSpace(44);
    const { doc, fonts } = this;
    const x = PDF_PAGE.marginX;
    const y = this.currentY;
    doc.roundedRect(x, y, PDF_PAGE.contentWidth, 34, 5).fillAndStroke(PDF_COLORS.paperBg, PDF_COLORS.border);
    doc.fillColor(PDF_COLORS.muted).font(fonts.italic).fontSize(9).text(message, x + 12, y + 11, {
      width: PDF_PAGE.contentWidth - 24,
      align: 'center',
    });
    this.currentY = y + 44;
  }

  drawTable(options: {
    columns: PdfTableColumn[];
    rows: PdfTableRow[];
    totalsRow?: PdfTableRow;
    emptyMessage?: string;
  }) {
    if (!options.rows.length) {
      this.drawEmptyNotice(options.emptyMessage || 'No matching records found for the selected criteria.');
      return;
    }

    const { doc, fonts } = this;
    const x = PDF_PAGE.marginX;
    const headerHeight = 24;

    const drawHeaderRow = () => {
      const hy = this.currentY;
      doc.roundedRect(x, hy, PDF_PAGE.contentWidth, headerHeight, 4).fill(PDF_COLORS.primary);
      let cx = x + 8;
      doc.fillColor(PDF_COLORS.white).font(fonts.bold).fontSize(8);
      for (let i = 0; i < options.columns.length; i++) {
        const col = options.columns[i];
        const cellWidth = i === options.columns.length - 1 ? col.width - 16 : col.width - 8;
        doc.text(col.label, cx, hy + 7, {
          width: cellWidth,
          align: col.align ?? 'left',
          lineBreak: false,
          ellipsis: true,
        });
        cx += col.width;
      }
      this.currentY = hy + headerHeight + 2;
    };

    this.ensureSpace(headerHeight + 28);
    drawHeaderRow();

    options.rows.forEach((row, rowIndex) => {
      let rowHeight = 20;
      for (const col of options.columns) {
        const text = String(row[col.key] ?? '—');
        doc.font(col.bold ? fonts.bold : fonts.regular).fontSize(8.2);
        const h = doc.heightOfString(text, { width: col.width - 8 });
        rowHeight = Math.max(rowHeight, Math.ceil(h) + 10);
      }

      if (this.currentY + rowHeight > PDF_PAGE.bottomLimit) {
        this.addContinuationPage();
        drawHeaderRow();
      }

      const ry = this.currentY;
      if (rowIndex % 2 === 1) {
        doc.rect(x, ry, PDF_PAGE.contentWidth, rowHeight).fill(PDF_COLORS.paperBg);
      }

      let cx = x + 8;
      for (let i = 0; i < options.columns.length; i++) {
        const col = options.columns[i];
        const cellWidth = i === options.columns.length - 1 ? col.width - 16 : col.width - 8;
        const text = String(row[col.key] ?? '—');
        const customColor = col.colorKey ? (row[col.colorKey] as string | undefined) : undefined;
        doc
          .fillColor(customColor || PDF_COLORS.charcoal)
          .font(col.bold ? fonts.bold : fonts.regular)
          .fontSize(8.2)
          .text(text, cx, ry + 5, {
            width: cellWidth,
            align: col.align ?? 'left',
          });
        cx += col.width;
      }

      doc
        .moveTo(x, ry + rowHeight)
        .lineTo(x + PDF_PAGE.contentWidth, ry + rowHeight)
        .strokeColor(PDF_COLORS.border)
        .lineWidth(0.5)
        .stroke();

      this.currentY = ry + rowHeight;
    });

    if (options.totalsRow) {
      const totHeight = 24;
      if (this.currentY + totHeight > PDF_PAGE.bottomLimit) {
        this.addContinuationPage();
        drawHeaderRow();
      }
      const ty = this.currentY + 2;
      doc.roundedRect(x, ty, PDF_PAGE.contentWidth, totHeight, 4).fillAndStroke(PDF_COLORS.softTeal, PDF_COLORS.tealBorder);
      let cx = x + 8;
      for (let i = 0; i < options.columns.length; i++) {
        const col = options.columns[i];
        const cellWidth = i === options.columns.length - 1 ? col.width - 16 : col.width - 8;
        const val = options.totalsRow[col.key];
        if (val !== undefined) {
          doc
            .fillColor(PDF_COLORS.primaryDark)
            .font(fonts.bold)
            .fontSize(8.5)
            .text(String(val), cx, ty + 7, {
              width: cellWidth,
              align: col.align ?? 'left',
            });
        }
        cx += col.width;
      }
      this.currentY = ty + totHeight;
    }

    this.currentY += 12;
  }

  async finalize(footerNote?: string): Promise<Buffer> {
    const { doc, fonts, headerOptions } = this;
    const range = doc.bufferedPageRange();
    const totalPages = range.count;
    const timestamp = formatPdfDateTime(headerOptions.generatedAt);

    for (let i = range.start; i < range.start + totalPages; i++) {
      doc.switchToPage(i);
      // Clear bottom margin on switched page so footer text near bottom never triggers a blank page
      doc.page.margins.bottom = 0;
      const y = PDF_PAGE.footerY;
      doc
        .moveTo(PDF_PAGE.marginX, y - 6)
        .lineTo(PDF_PAGE.marginX + PDF_PAGE.contentWidth, y - 6)
        .strokeColor(PDF_COLORS.border)
        .lineWidth(0.6)
        .stroke();

      const leftText = footerNote
        ? `${headerOptions.academyName} • ${footerNote}`
        : `${headerOptions.academyName} • Here We Create Awakened Minds`;

      doc.fillColor(PDF_COLORS.muted).font(fonts.regular).fontSize(7.2).text(leftText, PDF_PAGE.marginX, y, {
        width: 310,
        ellipsis: true,
        lineBreak: false,
      });

      doc.fillColor(PDF_COLORS.muted).font(fonts.bold).fontSize(7.5).text(
        `Generated ${timestamp}  |  Page ${i + 1} of ${totalPages}`,
        PDF_PAGE.width - PDF_PAGE.marginX - 205,
        y,
        { width: 205, align: 'right', lineBreak: false }
      );
    }

    return new Promise<Buffer>((resolve, reject) => {
      doc.on('end', () => resolve(Buffer.concat(this.chunks)));
      doc.on('error', reject);
      doc.end();
    });
  }
}
