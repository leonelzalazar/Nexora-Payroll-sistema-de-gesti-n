import { jsPDF } from 'jspdf';
import {
  formatCurrency,
  formatDateDisplay,
  formatHours,
  formatPeriodLabel,
  formatPlainNumber,
} from '../payroll/calculator';
import type { PayrollReceipt, PayrollStatus, UserProfile } from '../../types/payroll';

const STATUS_LABELS: Record<PayrollStatus, string> = {
  issued: 'EMITIDO',
  paid: 'PAGADO',
  void: 'ANULADO',
};

function safeFilenamePart(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'documento';
}

export function downloadReceiptPdf(receipt: PayrollReceipt, profile: UserProfile): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 18;
  const contentWidth = pageWidth - margin * 2;
  const rightX = pageWidth - margin;

  // Top brand rule
  doc.setFillColor(15, 76, 92);
  doc.rect(margin, 14, contentWidth, 2, 'F');

  // Company header
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text(profile.companyName || 'Nexora Payroll', margin, 26);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  let leftY = 32;
  if (profile.companyTaxId) {
    doc.text(`ID fiscal: ${profile.companyTaxId}`, margin, leftY);
    leftY += 4.8;
  }
  if (profile.companyAddress) {
    const wrapped = doc.splitTextToSize(profile.companyAddress, 98) as string[];
    doc.text(wrapped.slice(0, 2), margin, leftY);
    leftY += wrapped.slice(0, 2).length * 4.5;
  }

  // Receipt title block (right aligned)
  doc.setTextColor(15, 76, 92);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('RECIBO DE SUELDO', rightX, 24, { align: 'right' });

  doc.setTextColor(15, 23, 42);
  doc.setFont('courier', 'bold');
  doc.setFontSize(11);
  doc.text(receipt.receiptNumber, rightX, 30.5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(`Período: ${formatPeriodLabel(receipt.period)}`, rightX, 36, { align: 'right' });
  doc.text(`Fecha de pago: ${formatDateDisplay(receipt.paymentDate)}`, rightX, 40.8, {
    align: 'right',
  });

  if (receipt.status === 'void') {
    doc.setTextColor(185, 28, 28);
  } else if (receipt.status === 'paid') {
    doc.setTextColor(21, 128, 61);
  } else {
    doc.setTextColor(15, 76, 92);
  }
  doc.setFont('helvetica', 'bold');
  doc.text(`Estado: ${STATUS_LABELS[receipt.status]}`, rightX, 46, { align: 'right' });

  // Divider
  let y = Math.max(leftY + 6, 52);
  doc.setDrawColor(226, 230, 236);
  doc.setLineWidth(0.35);
  doc.line(margin, y, rightX, y);

  // Employee details band
  y += 6;
  doc.setFillColor(246, 247, 249);
  doc.rect(margin, y, contentWidth, 24, 'F');
  doc.setDrawColor(226, 230, 236);
  doc.rect(margin, y, contentWidth, 24, 'S');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Empleado', margin + 5, y + 6.5);
  doc.text('DNI / Documento', margin + 96, y + 6.5);
  doc.text('Cargo', margin + 5, y + 16);
  doc.text('Departamento', margin + 96, y + 16);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text(receipt.employeeName.slice(0, 48), margin + 5, y + 11.2);
  doc.setFont('courier', 'normal');
  doc.text(receipt.employeeDni, margin + 96, y + 11.2);

  doc.setFont('helvetica', 'normal');
  doc.text(receipt.employeeRole.slice(0, 48), margin + 5, y + 20.6);
  doc.text((receipt.employeeDepartment || 'General').slice(0, 40), margin + 96, y + 20.6);

  // Line items table
  y += 34;
  const colConcept = margin + 3;
  const colQty = margin + 88;
  const colRate = margin + 119;
  const colHaberes = margin + 148;
  const colDesc = rightX - 3;

  doc.setFillColor(15, 23, 42);
  doc.rect(margin, y, contentWidth, 8.5, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('Concepto', colConcept, y + 5.7);
  doc.text('Cantidad', colQty, y + 5.7, { align: 'right' });
  doc.text('Tarifa unit.', colRate, y + 5.7, { align: 'right' });
  doc.text('Haberes', colHaberes, y + 5.7, { align: 'right' });
  doc.text('Descuentos', colDesc, y + 5.7, { align: 'right' });

  y += 8.5;
  const overtimeRate = Number((receipt.hourlyRate * receipt.overtimeMultiplier).toFixed(2));
  const rows: {
    concept: string;
    detail?: string;
    qty: string;
    rate: string;
    earning: string;
    deduction: string;
  }[] = [
    {
      concept: 'Horas regulares trabajadas',
      qty: formatHours(receipt.regularHours),
      rate: formatCurrency(receipt.hourlyRate, profile.currencyCode),
      earning: formatCurrency(receipt.regularPay, profile.currencyCode),
      deduction: '—',
    },
    {
      concept: `Horas extras (${formatPlainNumber(receipt.overtimeMultiplier, 2)}x)`,
      qty: formatHours(receipt.overtimeHours),
      rate: formatCurrency(overtimeRate, profile.currencyCode),
      earning:
        receipt.overtimePay > 0
          ? formatCurrency(receipt.overtimePay, profile.currencyCode)
          : formatCurrency(0, profile.currencyCode),
      deduction: '—',
    },
    {
      concept: 'Bonificaciones y adicionales',
      detail: receipt.bonusConcept || undefined,
      qty: receipt.bonus > 0 ? '1' : '—',
      rate: '—',
      earning: formatCurrency(receipt.bonus, profile.currencyCode),
      deduction: '—',
    },
    {
      concept: 'Descuentos y retenciones',
      detail: receipt.deductionConcept || undefined,
      qty: receipt.deduction > 0 ? '1' : '—',
      rate: '—',
      earning: '—',
      deduction: formatCurrency(receipt.deduction, profile.currencyCode),
    },
  ];

  rows.forEach((row, index) => {
    const rowHeight = row.detail ? 13.5 : 10;
    if (index % 2 === 1) {
      doc.setFillColor(250, 251, 252);
      doc.rect(margin, y, contentWidth, rowHeight, 'F');
    }
    doc.setDrawColor(226, 230, 236);
    doc.line(margin, y + rowHeight, rightX, y + rowHeight);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.2);
    doc.setTextColor(15, 23, 42);
    doc.text(row.concept, colConcept, y + 6.2);

    if (row.detail) {
      doc.setFontSize(7.8);
      doc.setTextColor(100, 116, 139);
      doc.text(row.detail.slice(0, 56), colConcept, y + 10.6);
    }

    doc.setFont('courier', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(51, 65, 85);
    doc.text(row.qty, colQty, y + 6.2, { align: 'right' });
    doc.text(row.rate, colRate, y + 6.2, { align: 'right' });
    doc.setTextColor(15, 23, 42);
    doc.text(row.earning, colHaberes, y + 6.2, { align: 'right' });
    doc.setTextColor(receipt.deduction > 0 && row.deduction !== '—' ? 185 : 100, 28, 28);
    if (row.deduction === '—') doc.setTextColor(148, 163, 184);
    doc.text(row.deduction, colDesc, y + 6.2, { align: 'right' });

    y += rowHeight;
  });

  // Subtotals row
  doc.setFillColor(246, 247, 249);
  doc.rect(margin, y, contentWidth, 9.5, 'F');
  doc.setDrawColor(203, 210, 220);
  doc.line(margin, y + 9.5, rightX, y + 9.5);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text('Subtotales', colConcept, y + 6.2);
  doc.setFont('courier', 'bold');
  doc.text(formatCurrency(receipt.grossPay, profile.currencyCode), colHaberes, y + 6.2, {
    align: 'right',
  });
  doc.setTextColor(185, 28, 28);
  doc.text(formatCurrency(receipt.deduction, profile.currencyCode), colDesc, y + 6.2, {
    align: 'right',
  });

  // Net pay summary card
  y += 16;
  const summaryW = 82;
  const summaryX = rightX - summaryW;
  doc.setFillColor(15, 76, 92);
  doc.rect(summaryX, y, summaryW, 18, 'F');
  doc.setTextColor(214, 232, 236);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    receipt.status === 'void' ? 'NETO ANULADO' : 'SUELDO NETO A COBRAR',
    summaryX + 6,
    y + 6.5,
  );
  doc.setTextColor(255, 255, 255);
  doc.setFont('courier', 'bold');
  doc.setFontSize(14);
  doc.text(formatCurrency(receipt.netPay, profile.currencyCode), rightX - 6, y + 13.8, {
    align: 'right',
  });

  // Moneda / horas note on the left
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  const totalHours = Number((receipt.regularHours + receipt.overtimeHours).toFixed(2));
  doc.text(`Total de horas liquidadas: ${formatHours(totalHours)}`, margin, y + 6.5);
  doc.text(`Moneda de emisión: ${profile.currencyCode}`, margin, y + 11.8);

  y += 28;
  if (receipt.notes) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text('Observaciones', margin, y);
    y += 4.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    const lines = doc.splitTextToSize(receipt.notes, contentWidth) as string[];
    doc.text(lines.slice(0, 6), margin, y);
    y += lines.slice(0, 6).length * 4.6 + 8;
  }

  // Signature area
  const sigY = Math.max(y + 24, 242);
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.3);
  doc.line(margin + 6, sigY, margin + 74, sigY);
  doc.line(rightX - 74, sigY, rightX - 6, sigY);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Firma del empleador', margin + 40, sigY + 5, { align: 'center' });
  doc.text(profile.companyName.slice(0, 32), margin + 40, sigY + 9.2, { align: 'center' });

  doc.text('Firma del empleado (conformidad)', rightX - 40, sigY + 5, { align: 'center' });
  doc.text(`DNI ${receipt.employeeDni}`, rightX - 40, sigY + 9.2, { align: 'center' });

  // Quiet footer
  doc.setFontSize(7.5);
  doc.setTextColor(148, 163, 184);
  doc.text(
    `Documento emitido mediante Nexora Payroll · Comprobante ${receipt.receiptNumber}`,
    pageWidth / 2,
    284,
    { align: 'center' },
  );

  doc.save(
    `recibo_${safeFilenamePart(receipt.receiptNumber)}_${safeFilenamePart(receipt.employeeDni)}.pdf`,
  );
}

export function downloadPayrollReportPdf(
  scopeLabel: string,
  receipts: PayrollReceipt[],
  profile: UserProfile,
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 15;
  const contentWidth = pageWidth - margin * 2;
  const rightX = pageWidth - margin;

  const activeReceipts = receipts.filter((r) => r.status !== 'void');
  const voidCount = receipts.length - activeReceipts.length;

  const totals = activeReceipts.reduce(
    (acc, r) => ({
      regularHours: acc.regularHours + r.regularHours,
      overtimeHours: acc.overtimeHours + r.overtimeHours,
      regularPay: acc.regularPay + r.regularPay,
      overtimePay: acc.overtimePay + r.overtimePay,
      bonus: acc.bonus + r.bonus,
      grossPay: acc.grossPay + r.grossPay,
      deduction: acc.deduction + r.deduction,
      netPay: acc.netPay + r.netPay,
    }),
    {
      regularHours: 0,
      overtimeHours: 0,
      regularPay: 0,
      overtimePay: 0,
      bonus: 0,
      grossPay: 0,
      deduction: 0,
      netPay: 0,
    },
  );

  const drawHeader = (isFirstPage: boolean) => {
    doc.setFillColor(15, 76, 92);
    doc.rect(margin, 11, contentWidth, 1.8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(isFirstPage ? 15 : 11);
    doc.setTextColor(15, 23, 42);
    doc.text(`${profile.companyName} — Reporte de nómina`, margin, 20);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Período: ${scopeLabel} · Recibos vigentes: ${activeReceipts.length}${voidCount > 0 ? ` · Anulados excluidos: ${voidCount}` : ''}`,
      rightX,
      20,
      { align: 'right' },
    );
  };

  drawHeader(true);

  // Summary KPI band
  let y = 26;
  const kpiWidth = contentWidth / 5;
  const kpis = [
    { label: 'Total bruto', value: formatCurrency(totals.grossPay, profile.currencyCode) },
    { label: 'Horas regulares', value: formatCurrency(totals.regularPay, profile.currencyCode) },
    { label: 'Horas extras', value: formatCurrency(totals.overtimePay, profile.currencyCode) },
    { label: 'Bonos / Descuentos', value: formatCurrency(totals.bonus - totals.deduction, profile.currencyCode) },
    { label: 'Total neto a pagar', value: formatCurrency(totals.netPay, profile.currencyCode) },
  ];

  doc.setFillColor(246, 247, 249);
  doc.rect(margin, y, contentWidth, 16, 'F');
  doc.setDrawColor(226, 230, 236);
  doc.rect(margin, y, contentWidth, 16, 'S');
  kpis.forEach((kpi, idx) => {
    const x = margin + idx * kpiWidth + 4;
    if (idx > 0) doc.line(margin + idx * kpiWidth, y, margin + idx * kpiWidth, y + 16);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(kpi.label, x, y + 5.8);
    doc.setFont('courier', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(idx === 4 ? 15 : 15, idx === 4 ? 76 : 23, idx === 4 ? 92 : 42);
    doc.text(kpi.value, x, y + 12.2);
  });

  y += 22;
  const drawTableHead = (topY: number) => {
    doc.setFillColor(15, 23, 42);
    doc.rect(margin, topY, contentWidth, 8, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.text('Recibo', margin + 2.5, topY + 5.3);
    doc.text('Período', margin + 35, topY + 5.3);
    doc.text('Empleado', margin + 54, topY + 5.3);
    doc.text('DNI', margin + 104, topY + 5.3);
    doc.text('Hs base', margin + 141, topY + 5.3, { align: 'right' });
    doc.text('Hs extra', margin + 159, topY + 5.3, { align: 'right' });
    doc.text('Bruto', margin + 190, topY + 5.3, { align: 'right' });
    doc.text('Descuentos', margin + 219, topY + 5.3, { align: 'right' });
    doc.text('Neto', margin + 248, topY + 5.3, { align: 'right' });
    doc.text('Estado', rightX - 2.5, topY + 5.3, { align: 'right' });
  };

  drawTableHead(y);
  y += 8;

  receipts.forEach((r, idx) => {
    if (y > pageHeight - 20) {
      doc.addPage();
      drawHeader(false);
      y = 26;
      drawTableHead(y);
      y += 8;
    }

    if (idx % 2 === 1) {
      doc.setFillColor(250, 251, 252);
      doc.rect(margin, y, contentWidth, 7.6, 'F');
    }
    doc.setDrawColor(232, 235, 240);
    doc.line(margin, y + 7.6, rightX, y + 7.6);

    const muted = r.status === 'void';
    doc.setTextColor(muted ? 148 : 15, muted ? 163 : 23, muted ? 184 : 42);
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.6);
    doc.text(r.receiptNumber.slice(0, 18), margin + 2.5, y + 5.1);
    doc.text(r.period, margin + 35, y + 5.1);
    doc.setFont('helvetica', 'normal');
    doc.text(r.employeeName.slice(0, 27), margin + 54, y + 5.1);
    doc.setFont('courier', 'normal');
    doc.text(r.employeeDni.slice(0, 15), margin + 104, y + 5.1);
    doc.text(formatPlainNumber(r.regularHours, 1), margin + 141, y + 5.1, { align: 'right' });
    doc.text(formatPlainNumber(r.overtimeHours, 1), margin + 159, y + 5.1, { align: 'right' });
    doc.text(formatCurrency(r.grossPay, profile.currencyCode), margin + 190, y + 5.1, {
      align: 'right',
    });
    doc.text(formatCurrency(r.deduction, profile.currencyCode), margin + 219, y + 5.1, {
      align: 'right',
    });
    doc.setFont('courier', 'bold');
    doc.text(formatCurrency(r.netPay, profile.currencyCode), margin + 248, y + 5.1, {
      align: 'right',
    });
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.1);
    doc.text(STATUS_LABELS[r.status], rightX - 2.5, y + 5.1, { align: 'right' });

    y += 7.6;
  });

  doc.save(`reporte_nomina_${safeFilenamePart(scopeLabel)}.pdf`);
}
