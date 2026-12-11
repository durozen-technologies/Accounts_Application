import { jsPDF } from 'jspdf';

export interface ReceiptRegisterPdfRow {
  receiptNumber: string;
  customer: string;
  date: string;
  paymentMode: string;
  depositedTo: string;
  reference: string;
  received: string;
  advance: string;
  status: string;
}

const columnWidths = [31, 39, 19, 25, 39, 45, 28, 29, 26];
const columnLabels = [
  'RECEIPT #',
  'CUSTOMER',
  'DATE',
  'MODE',
  'DEPOSITED TO',
  'REFERENCE / UTR',
  'RECEIVED',
  'ADVANCE',
  'STATUS',
];
const minFontSize = 5.2;
const maxFontSize = 7.2;
const pointToMillimetres = 25.4 / 72;

export function createReceiptRegisterPdf(
  rows: ReceiptRegisterPdfRow[],
  totalReceived: string,
  totalAdvance: string,
) {
  if (rows.length === 0) {
    throw new Error('There are no matching receipts to export.');
  }

  const document = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });
  const pageWidth = document.internal.pageSize.getWidth();
  const pageHeight = document.internal.pageSize.getHeight();
  const margin = 8;
  const tableWidth = pageWidth - margin * 2;
  const tableStartY = 25;
  const tableBottomY = pageHeight - 13;
  const paddingX = 1.2;
  const paddingY = 0.8;
  const headerFontSize = 6.2;
  const contentRows = [
    ...rows.map((row) => [
      row.receiptNumber,
      row.customer,
      row.date,
      row.paymentMode,
      row.depositedTo,
      row.reference,
      row.received,
      row.advance,
      row.status,
    ]),
    [
      'TOTAL',
      `${rows.length} receipts`,
      '',
      '',
      '',
      '',
      totalReceived,
      totalAdvance,
      '',
    ],
  ];
  const boldColumns = new Set([0, 6, 7, 8]);

  document.setProperties({
    title: 'DUROZEN Accounts - Receipt Register',
    subject: 'Customer payment receipts register',
    author: 'DUROZEN ACCOUNTS',
  });

  document.setFont('helvetica', 'bold');
  document.setFontSize(12);
  const titleY = 10;
  const subtitleY = 17;
  document.setTextColor('#173e48');
  document.text('DUROZEN ACCOUNTS', margin, titleY);
  document.setFont('helvetica', 'normal');
  document.setFontSize(7);
  document.setTextColor('#758195');
  document.text(
    `CUSTOMER PAYMENT RECEIPTS REGISTER - ${rows.length} matching receipts`,
    margin,
    subtitleY,
  );
  document.setDrawColor('#e8edf3');
  document.setLineWidth(0.3);
  document.line(margin, 21, pageWidth - margin, 21);

  const headerLines = columnLabels.map((label, index) => {
    document.setFont('helvetica', 'bold');
    document.setFontSize(headerFontSize);
    return document.splitTextToSize(label, columnWidths[index] - paddingX * 2);
  });
  const headerLineHeight = headerFontSize * pointToMillimetres * 1.15;
  const headerHeight = Math.max(
    6.4,
    Math.max(...headerLines.map((lines) => lines.length)) *
      headerLineHeight +
      paddingY * 2,
  );
  const bodyAvailableHeight = tableBottomY - tableStartY - headerHeight;

  const prepareRows = (fontSize: number) => {
    const lineHeight = fontSize * pointToMillimetres * 1.18;
    const preparedRows = contentRows.map((values) => {
      const lines = values.map((value, index) => {
        document.setFont('helvetica', boldColumns.has(index) ? 'bold' : 'normal');
        document.setFontSize(fontSize);
        return document.splitTextToSize(
          value || '-',
          columnWidths[index] - paddingX * 2,
        );
      });
      const lineCount = Math.max(...lines.map((cellLines) => cellLines.length));
      return {
        lines,
        height: Math.max(3.2, lineCount * lineHeight + paddingY * 2),
      };
    });

    return {
      rows: preparedRows,
      height: preparedRows.reduce((total, row) => total + row.height, 0),
    };
  };

  let fontSize = maxFontSize;
  let prepared = prepareRows(fontSize);
  while (prepared.height > bodyAvailableHeight && fontSize > minFontSize) {
    fontSize = Math.max(minFontSize, fontSize - 0.2);
    prepared = prepareRows(fontSize);
  }
  if (prepared.height > bodyAvailableHeight) {
    throw new Error(
      'The complete receipt register does not fit on one A4 page at a readable size. Narrow the register with its filters and try again.',
    );
  }

  let y = tableStartY;
  let x = margin;
  document.setFillColor('#173e48');
  document.setDrawColor('#e8edf3');
  document.rect(margin, y, tableWidth, headerHeight, 'F');
  headerLines.forEach((lines, index) => {
    document.setFont('helvetica', 'bold');
    document.setFontSize(headerFontSize);
    document.setTextColor('#ffffff');
    const baseline =
      y +
      (headerHeight - lines.length * headerLineHeight) / 2 +
      headerFontSize * pointToMillimetres * 0.82;
    document.text(lines, x + paddingX, baseline, {
      align: index >= 6 ? 'right' : 'left',
      maxWidth: columnWidths[index] - paddingX * 2,
      lineHeightFactor: 1.15,
    });
    x += columnWidths[index];
  });
  y += headerHeight;

  prepared.rows.forEach((row, rowIndex) => {
    const isTotalRow = rowIndex === prepared.rows.length - 1;
    const background = isTotalRow
      ? '#edf6f4'
      : rowIndex % 2 === 0
        ? '#ffffff'
        : '#fbfcfd';
    x = margin;
    row.lines.forEach((lines, columnIndex) => {
      const cellWidth = columnWidths[columnIndex];
      document.setFillColor(background);
      document.setDrawColor('#e8edf3');
      document.setLineWidth(0.15);
      document.rect(x, y, cellWidth, row.height, 'FD');
      document.setFont(
        'helvetica',
        boldColumns.has(columnIndex) || isTotalRow ? 'bold' : 'normal',
      );
      document.setFontSize(fontSize);
      document.setTextColor(
        columnIndex === 6 || columnIndex === 7
          ? '#1b9e76'
          : isTotalRow
            ? '#173e48'
            : '#17223a',
      );
      const lineHeight = fontSize * pointToMillimetres * 1.18;
      const baseline =
        y +
        (row.height - lines.length * lineHeight) / 2 +
        fontSize * pointToMillimetres * 0.82;
      const align = columnIndex >= 6 ? 'right' : 'left';
      const textX =
        align === 'right' ? x + cellWidth - paddingX : x + paddingX;
      document.text(lines, textX, baseline, {
        align,
        maxWidth: cellWidth - paddingX * 2,
        lineHeightFactor: 1.18,
      });
      x += cellWidth;
    });
    y += row.height;
  });

  if (document.getNumberOfPages() !== 1 || y > tableBottomY + 0.01) {
    throw new Error('The receipt register could not be laid out on one A4 page.');
  }

  return document;
}
