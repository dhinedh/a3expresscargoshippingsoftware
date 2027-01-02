import { Router, Request, Response } from 'express';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { db } from '../db/sqlite.js';

export const documentsRouter = Router();

// ── Shared Helpers for Official A3 Invoice & Bank Document (AEC 14 Format) ──

function formatDocDate(dateStr?: string | null): string {
  const raw = String(dateStr || '').trim();
  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[3]}.${isoMatch[2]}.${isoMatch[1]}`;
  if (raw) return raw;
  const now = new Date();
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}.${now.getFullYear()}`;
}

function normalizeUnitCode(unit?: string | null): string {
  const u = String(unit || 'PCS').trim().toUpperCase();
  if (u === 'KG' || u === 'KGS') return 'KGS';
  if (u === 'PC' || u === 'PCS' || u === 'PKT' || u === 'PKTS') return 'PCS';
  if (u === 'NO' || u === 'NOS') return 'NOS';
  if (u === 'L' || u === 'LTR' || u === 'LTRS') return 'LTR';
  if (u === 'BAG' || u === 'BAGS') return 'BAGS';
  return u || 'PCS';
}

function numberToWordsInt(n: number): string {
  const ones = ['', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE',
    'TEN', 'ELEVEN', 'TWELVE', 'THIRTEEN', 'FOURTEEN', 'FIFTEEN', 'SIXTEEN', 'SEVENTEEN', 'EIGHTEEN', 'NINETEEN'];
  const tens = ['', '', 'TWENTY', 'THIRTY', 'FORTY', 'FIFTY', 'SIXTY', 'SEVENTY', 'EIGHTY', 'NINETY'];
  const scales = ['', 'THOUSAND', 'MILLION', 'BILLION'];

  if (n === 0) return 'ZERO';
  const chunkWords = (num: number): string => {
    const parts: string[] = [];
    if (num >= 100) {
      parts.push(ones[Math.floor(num / 100)] + ' HUNDRED');
      num %= 100;
    }
    if (num >= 20) {
      const t = tens[Math.floor(num / 10)];
      const o = ones[num % 10];
      parts.push(o ? `${t} ${o}` : t);
    } else if (num > 0) {
      parts.push(ones[num]);
    }
    return parts.join(' ');
  };

  let rem = Math.floor(n);
  let scaleIdx = 0;
  const out: string[] = [];
  while (rem > 0) {
    const chunk = rem % 1000;
    if (chunk > 0) {
      const cw = chunkWords(chunk);
      out.unshift(scales[scaleIdx] ? `${cw} ${scales[scaleIdx]}` : cw);
    }
    rem = Math.floor(rem / 1000);
    scaleIdx++;
  }
  return out.join(' ').trim();
}

function formatCnfUsdWords(amount: number): string {
  const rounded = Math.round(Math.max(0, amount) * 100);
  const dollars = Math.floor(rounded / 100);
  const cents = rounded % 100;
  const dollarWords = numberToWordsInt(dollars);
  if (cents > 0) {
    return `(C&F US DOLLARS : ${dollarWords} CENTS ${numberToWordsInt(cents)} ONLY)`;
  }
  return `(C&F US DOLLARS : ${dollarWords} ONLY)`;
}

function splitConsigneeAddress(cust: any): string[] {
  const lines: string[] = [];
  lines.push(cust?.name ? String(cust.name).toUpperCase().trim() : 'CONSIGNEE');
  const addrRaw = String(cust?.address || '').trim();
  if (addrRaw) {
    const parts = addrRaw
      .split(/\r?\n|,\s*/)
      .map((p) => p.trim().toUpperCase())
      .filter(Boolean);
    if (parts.length <= 2) {
      for (const p of parts) lines.push(p);
    } else {
      lines.push(parts.slice(0, Math.ceil(parts.length / 2)).join(', ') + ',');
      lines.push(parts.slice(Math.ceil(parts.length / 2)).join(', '));
    }
  } else {
    lines.push('COLOMBO,');
  }
  const country = String(cust?.country || 'SRI LANKA').toUpperCase().replace(/\.$/, '') + '.';
  if (!lines.some((l) => l.includes('SRI LANKA'))) {
    lines.push(country);
  }
  return lines.slice(0, 4);
}

interface BankDocInvoiceItem {
  sl: number;
  description: string;
  hsCode: string;
  quantity: number;
  unit: string;
  rateUsd: number;
  amountUsd: number;
}

interface BankDocPackingItem {
  markRange: string;
  pkgsCount: number;
  pkgKind: string;
  description: string;
  qty: number;
  unit: string;
  netWt: number;
  grossWt: number;
}

function buildBankDocData(shipmentId: number, fullQuotation = false) {
  const s = db.get<any>(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
  if (!s) return null;

  const products = getShipmentProductsForDocs(shipmentId);
  const cust = db.get<any>(
    `SELECT c.* FROM shipment_customers sc JOIN customers c ON sc.customer_id = c.id WHERE sc.shipment_id = ? LIMIT 1`,
    shipmentId
  );

  const shipmentNo = s.shipment_number || s.shipment_no || `SHP-${s.id}`;
  const formattedDate = formatDocDate(s.shipment_date);
  const lkrInrRate = Number(s.lkr_inr_rate) || 3.65;
  const usdRateInr = Number(s.usd_inr_rate) || (Number(s.usd_rate) && lkrInrRate > 0 ? Number(s.usd_rate) / lkrInrRate : 93.0);
  const usdLkrRate = Number(s.usd_rate) || (usdRateInr * lkrInrRate);
  const quotationMarginPct = Number(s.profit_margin_pct) || 15.0;
  const rawUnderValue = Number(s.colombo_invoice_margin_pct);
  const underValuePct = rawUnderValue > 0 && rawUnderValue <= 100 ? rawUnderValue : 100;

  let totalCnfUsd = 0;
  let totalFreightLkr = 0;

  const invoiceItems: BankDocInvoiceItem[] = products.map((p: any, idx: number) => {
    const qty = parseFloat(p.quantity || 1) || 0;
    let unitInr = parseFloat(p.indian_price || p.purchase_price || 0) || 0;
    if (String(p.currency || '').toUpperCase() === 'LKR' && lkrInrRate > 0) {
      unitInr = unitInr / lkrInrRate;
    }
    const isSclItem = Boolean(p.scl_rate && Number(p.scl_rate) > 0) || /\b(ghee|honey)\b/i.test(String(p.product_name || ''));
    const effectiveFactor = fullQuotation || isSclItem ? 1 : underValuePct / 100;
    const baseUsd = (unitInr * (1 + quotationMarginPct / 100)) / usdRateInr;
    const rateUsd = Math.round(baseUsd * effectiveFactor * 100) / 100;
    const amountUsd = Math.round(qty * rateUsd * 100) / 100;
    totalCnfUsd += amountUsd;
    totalFreightLkr += parseFloat(p.freight_allocation_lkr || 0) || 0;

    return {
      sl: idx + 1,
      description: String(p.product_name || '').toUpperCase().trim(),
      hsCode: String(p.hsn_code || '-').replace(/\./g, '').trim(),
      quantity: Math.round(qty * 1000) / 1000,
      unit: normalizeUnitCode(p.unit),
      rateUsd,
      amountUsd,
    };
  });

  totalCnfUsd = Math.round(totalCnfUsd * 100) / 100;

  let freightUsd = 0;
  if (totalFreightLkr > 0 && usdLkrRate > 0) {
    freightUsd = Math.round((totalFreightLkr / usdLkrRate) * 100) / 100;
  } else {
    const expUsd =
      ((Number(s.common_expenses_inr) || 0) / (usdRateInr || 93)) +
      ((Number(s.common_expenses_lkr) || 0) / (usdLkrRate || 305));
    freightUsd = Math.round(expUsd * 100) / 100;
  }
  freightUsd = Math.max(0, Math.min(freightUsd, totalCnfUsd));
  const costUsd = Math.round((totalCnfUsd - freightUsd) * 100) / 100;

  // Build Packing List rows: prefer saved continuous packing lists if available
  let savedPlItems: any[] = [];
  try {
    savedPlItems = db.all<any>(
      `SELECT pli.*
       FROM shipment_packing_list_items pli
       JOIN shipment_packing_lists pl ON pli.packing_list_id = pl.id
       WHERE pl.shipment_id = ?
       ORDER BY pli.id ASC`,
      shipmentId
    );
  } catch { /* table may not exist */ }

  const productUnitMap = new Map<string, string>();
  for (const p of products) {
    productUnitMap.set(String(p.product_name || '').toUpperCase().trim(), normalizeUnitCode(p.unit));
  }

  let runningMark = 1;
  let totalPkgs = 0;
  let totalNetWt = 0;
  let totalGrossWt = 0;

  const packingItems: BankDocPackingItem[] = (savedPlItems.length > 0 ? savedPlItems : products).map((row: any) => {
    const isPl = savedPlItems.length > 0;
    const desc = String(row.product_name || '').toUpperCase().trim();
    const pkgsCount = Math.max(1, parseInt(isPl ? (row.cartons_count || row.qty_units || 1) : (row.no_bags_qty || row.cartons_count || row.quantity || 1), 10) || 1);
    const startMark = runningMark;
    const endMark = runningMark + pkgsCount - 1;
    runningMark = endMark + 1;
    const markRange = pkgsCount === 1 ? `${startMark}` : `${startMark} - ${endMark}`;

    const rawUnit = isPl ? (productUnitMap.get(desc) || 'PCS') : normalizeUnitCode(row.unit);
    const pkgKind = /bag/i.test(String(row.unit || row.notes || '')) || rawUnit === 'BAGS' ? 'BAGS' : 'CARTON';
    const qty = parseFloat(isPl ? (row.qty_units ?? 0) : (row.quantity ?? 1)) || 0;
    const qtyUnit = (rawUnit === 'BAGS' || rawUnit === 'CARTON' || rawUnit === 'CARTONS')
      ? (rawUnit === 'BAGS' ? 'KGS' : 'PCS')
      : rawUnit;
    const netWt = Math.round((parseFloat(row.net_weight_kg || row.weight_val || 0) || 0) * 1000) / 1000;
    const grossWt = Math.round((parseFloat(row.gross_weight_kg || (netWt > 0 ? netWt * 1.02 : pkgsCount * 25)) || 0) * 1000) / 1000;

    totalPkgs += pkgsCount;
    totalNetWt += netWt;
    totalGrossWt += grossWt;

    return {
      markRange,
      pkgsCount,
      pkgKind,
      description: desc,
      qty: Math.round(qty * 1000) / 1000,
      unit: qtyUnit,
      netWt,
      grossWt,
    };
  });

  totalNetWt = Math.round(totalNetWt * 1000) / 1000;
  totalGrossWt = Math.round(totalGrossWt * 1000) / 1000;

  const destinationUpper = String(s.destination || 'COLOMBO, SRILANKA').toUpperCase().replace('COLOMBO PORT, SRI LANKA', 'COLOMBO, SRILANKA');

  return {
    shipment: s,
    shipmentNo,
    invoiceNoDate: `${shipmentNo}   DT. ${formattedDate}`,
    consigneeLines: splitConsigneeAddress(cust),
    destinationUpper,
    invoiceItems,
    packingItems,
    totalPkgs,
    totalCnfUsd,
    freightUsd,
    costUsd,
    totalNetWt,
    totalGrossWt,
    amountInWords: formatCnfUsdWords(totalCnfUsd),
  };
}

// GET /api/v1/shipments/:shipmentId/documents/cmb-bank-excel
// Exact format matching "A3 AEC 14  INVOICE  BANK DOC.xls" (Sheet 1: INVOICE, Sheet 2: PACKING LIST)
documentsRouter.get('/shipments/:shipmentId/documents/cmb-bank-excel', async (req: Request, res: Response) => {
  try {
    const shipmentId = parseInt(req.params.shipmentId, 10);
    const data = buildBankDocData(shipmentId);
    if (!data) return res.status(404).json({ detail: 'Shipment not found' });

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'A3 Express Cargo';

    const thinSide: Partial<ExcelJS.Border> = { style: 'thin', color: { argb: 'FF000000' } };
    const medSide: Partial<ExcelJS.Border> = { style: 'medium', color: { argb: 'FF000000' } };
    const setBorder = (cell: ExcelJS.Cell, edges: { top?: Partial<ExcelJS.Border>; bottom?: Partial<ExcelJS.Border>; left?: Partial<ExcelJS.Border>; right?: Partial<ExcelJS.Border> }) => {
      cell.border = { ...(cell.border || {}), ...edges };
    };
    const boxRange = (
      ws: ExcelJS.Worksheet,
      r1: number,
      c1: number,
      r2: number,
      c2: number,
      edge: Partial<ExcelJS.Border> = thinSide
    ) => {
      for (let r = r1; r <= r2; r++) {
        for (let c = c1; c <= c2; c++) {
          const cell = ws.getRow(r).getCell(c);
          const b: Partial<ExcelJS.Borders> = { ...(cell.border || {}) };
          if (r === r1) b.top = edge;
          if (r === r2) b.bottom = edge;
          if (c === c1) b.left = edge;
          if (c === c2) b.right = edge;
          cell.border = b;
        }
      }
    };

    // ═══════════════════════════════════════════════════════════════════════════
    // SHEET 1: INVOICE (Exact A3 AEC 14 INVOICE BANK DOC layout, Cols A..K)
    // ═══════════════════════════════════════════════════════════════════════════
    const inv = workbook.addWorksheet('INVOICE', {
      pageSetup: {
        orientation: 'portrait',
        paperSize: 9,
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 1,
        margins: { left: 34 / 72, right: 19.8 / 72, top: 21.3 / 72, bottom: 14.2 / 72, header: 0.2, footer: 0.2 },
      },
    });
    inv.views = [{ showGridLines: false }];
    inv.columns = [
      { width: 6.64 },
      { width: 8.0 },
      { width: 5.55 },
      { width: 10.0 },
      { width: 8.2 },
      { width: 4.09 },
      { width: 12.2 },
      { width: 9.73 },
      { width: 8.64 },
      { width: 8.82 },
      { width: 14.45 },
    ];

    const cambria10: Partial<ExcelJS.Font> = { name: 'Cambria', size: 10 };
    const cambria10Bold: Partial<ExcelJS.Font> = { name: 'Cambria', size: 10, bold: true };

    // Row 1: INVOICE Title
    inv.getRow(1).height = 16;
    inv.mergeCells('A1:K1');
    inv.getCell('A1').value = 'INVOICE';
    inv.getCell('A1').font = { name: 'Cambria', size: 12, bold: true };
    inv.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
    boxRange(inv, 1, 1, 1, 11, thinSide);

    // Rows 2-11 Left: EXPORTER & BRANCH OFFICE
    inv.getRow(2).height = 13.5;
    inv.mergeCells('A2:E2');
    inv.getCell('A2').value = 'EXPORTER';
    inv.getCell('A2').font = cambria10Bold;
    inv.getCell('A2').alignment = { horizontal: 'left', vertical: 'middle' };
    boxRange(inv, 2, 1, 2, 5, thinSide);

    const exporterLines = [
      'A3 EXPRESS CARGO,',
      'NO.20, SUNDRAM 3RD STREET,',
      'FIRST LINE, VYASARPADI,',
      'CHENNAI-600 039',
      'INDIA',
    ];
    exporterLines.forEach((line, idx) => {
      const r = 3 + idx;
      inv.getRow(r).height = idx === 1 ? 11 : 12;
      inv.getCell(`A${r}`).value = line;
      inv.getCell(`A${r}`).font = cambria10;
      inv.getCell(`A${r}`).alignment = { horizontal: 'left', vertical: 'middle' };
    });
    inv.getRow(8).height = 12;
    boxRange(inv, 3, 1, 8, 5, thinSide);

    const branchLines = [
      'BRANCH OFFICE : ',
      'OLD NO.127, NEW NO.20, NEW STREET, ',
      'MANNADY, CHENNAI - 600001.',
    ];
    branchLines.forEach((line, idx) => {
      const r = 9 + idx;
      inv.getRow(r).height = 12;
      inv.getCell(`A${r}`).value = line;
      inv.getCell(`A${r}`).font = cambria10;
      inv.getCell(`A${r}`).alignment = { horizontal: 'left', vertical: 'middle' };
    });
    boxRange(inv, 9, 1, 11, 5, thinSide);

    // Rows 2-11 Right: Invoice No & Date, Exporter's Ref, Other Reference(s)
    inv.getCell('F2').value = 'Invoice No.& Date';
    inv.getCell('F2').font = cambria10Bold;
    inv.getCell('F2').alignment = { horizontal: 'left', vertical: 'middle' };
    boxRange(inv, 2, 6, 2, 9, thinSide);

    inv.getCell('J2').value = "Exporter's Ref";
    inv.getCell('J2').font = cambria10Bold;
    inv.getCell('J2').alignment = { horizontal: 'left', vertical: 'middle' };
    boxRange(inv, 2, 10, 2, 11, thinSide);

    inv.getCell('F3').value = data.invoiceNoDate;
    inv.getCell('F3').font = cambria10;
    inv.getCell('F3').alignment = { horizontal: 'left', vertical: 'middle' };
    boxRange(inv, 3, 6, 3, 9, thinSide);
    boxRange(inv, 3, 10, 3, 11, thinSide);

    boxRange(inv, 4, 6, 11, 11, thinSide);
    inv.getCell('F5').value = 'Other Reference(s):';
    inv.getCell('F5').font = cambria10Bold;
    inv.getCell('F5').alignment = { horizontal: 'left', vertical: 'middle' };

    // Rows 12-17 Left: CONSIGNEE
    inv.getRow(12).height = 13.5;
    inv.mergeCells('A12:E12');
    inv.getCell('A12').value = 'CONSIGNEE';
    inv.getCell('A12').font = cambria10Bold;
    inv.getCell('A12').alignment = { horizontal: 'left', vertical: 'middle' };
    boxRange(inv, 12, 1, 12, 5, thinSide);

    for (let r = 13; r <= 17; r++) {
      inv.getRow(r).height = 12.5;
      const line = data.consigneeLines[r - 13];
      if (line) {
        inv.getCell(`A${r}`).value = line;
        inv.getCell(`A${r}`).font = cambria10;
        inv.getCell(`A${r}`).alignment = { horizontal: 'left', vertical: 'middle' };
      }
    }
    inv.mergeCells('A17:E17');
    boxRange(inv, 13, 1, 17, 5, thinSide);

    // Rows 12-17 Right: Country of Origin, Destination & Buyer (Bank)
    inv.mergeCells('F12:I12');
    inv.getCell('F12').value = 'Country of Origin and Payment';
    inv.getCell('F12').font = cambria10Bold;
    inv.getCell('F12').alignment = { horizontal: 'center', vertical: 'middle' };
    boxRange(inv, 12, 6, 12, 9, thinSide);

    inv.mergeCells('J12:K12');
    inv.getCell('J12').value = 'Country of Final Destination';
    inv.getCell('J12').font = cambria10Bold;
    inv.getCell('J12').alignment = { horizontal: 'center', vertical: 'middle' };
    boxRange(inv, 12, 10, 12, 11, thinSide);

    inv.mergeCells('F13:I13');
    inv.getCell('F13').value = 'INDIA';
    inv.getCell('F13').font = cambria10;
    inv.getCell('F13').alignment = { horizontal: 'center', vertical: 'middle' };
    boxRange(inv, 13, 6, 13, 9, thinSide);

    inv.mergeCells('J13:K13');
    inv.getCell('J13').value = 'SRI LANKA';
    inv.getCell('J13').font = cambria10;
    inv.getCell('J13').alignment = { horizontal: 'center', vertical: 'middle' };
    boxRange(inv, 13, 10, 13, 11, thinSide);

    inv.getCell('F14').value = 'Buyer (if other than consignee)';
    inv.getCell('F14').font = cambria10Bold;
    inv.getCell('F14').alignment = { horizontal: 'left', vertical: 'middle' };
    inv.getCell('F15').value = 'PAN ASIA BANK PLC';
    inv.getCell('F15').font = cambria10;
    inv.getCell('F15').alignment = { horizontal: 'left', vertical: 'middle' };
    inv.getCell('F16').value = 'NO 94 KEYZER STREET BRANCH';
    inv.getCell('F16').font = cambria10;
    inv.getCell('F16').alignment = { horizontal: 'left', vertical: 'middle' };
    inv.getCell('F17').value = 'COLOMBO -11 SRI LANKA';
    inv.getCell('F17').font = cambria10;
    inv.getCell('F17').alignment = { horizontal: 'left', vertical: 'middle' };
    boxRange(inv, 14, 6, 17, 11, thinSide);

    // Rows 18-21: Vessel / Port / Terms
    inv.getRow(18).height = 12;
    inv.mergeCells('A18:C18'); inv.getCell('A18').value = 'Vessel / Flight No'; inv.getCell('A18').font = cambria10Bold; inv.getCell('A18').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(inv, 18, 1, 18, 3, thinSide);
    inv.mergeCells('D18:E18'); inv.getCell('D18').value = 'Port of Loading'; inv.getCell('D18').font = cambria10Bold; inv.getCell('D18').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(inv, 18, 4, 18, 5, thinSide);
    inv.getCell('F18').value = 'Terms of Delivery and Payment'; inv.getCell('F18').font = cambria10Bold; inv.getCell('F18').alignment = { horizontal: 'left', vertical: 'middle' };

    inv.getRow(19).height = 12.5;
    inv.mergeCells('A19:C19'); inv.getCell('A19').value = 'BY SEA'; inv.getCell('A19').font = cambria10; inv.getCell('A19').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(inv, 19, 1, 19, 3, thinSide);
    inv.mergeCells('D19:E19'); inv.getCell('D19').value = 'CHENNAI, INDIA'; inv.getCell('D19').font = cambria10; inv.getCell('D19').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(inv, 19, 4, 19, 5, thinSide);
    inv.mergeCells('F19:K19');

    inv.getRow(20).height = 11.5;
    inv.mergeCells('A20:C20'); inv.getCell('A20').value = 'Port of Discharge'; inv.getCell('A20').font = cambria10Bold; inv.getCell('A20').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(inv, 20, 1, 20, 3, thinSide);
    inv.mergeCells('D20:E20'); inv.getCell('D20').value = 'Place of Delivery'; inv.getCell('D20').font = cambria10Bold; inv.getCell('D20').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(inv, 20, 4, 20, 5, thinSide);
    inv.mergeCells('F20:K20'); inv.getCell('F20').value = 'C & F D A 30 DAYS'; inv.getCell('F20').font = cambria10; inv.getCell('F20').alignment = { horizontal: 'center', vertical: 'bottom' };

    inv.getRow(21).height = 15.8;
    inv.mergeCells('A21:C21'); inv.getCell('A21').value = data.destinationUpper; inv.getCell('A21').font = cambria10; inv.getCell('A21').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(inv, 21, 1, 21, 3, thinSide);
    inv.mergeCells('D21:E21'); inv.getCell('D21').value = data.destinationUpper; inv.getCell('D21').font = cambria10; inv.getCell('D21').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(inv, 21, 4, 21, 5, thinSide);
    boxRange(inv, 18, 6, 21, 11, thinSide);

    // Rows 22-24: Table Header
    inv.getRow(22).height = 12.8;
    inv.getRow(23).height = 12.5;
    inv.getRow(24).height = 12.5;

    inv.mergeCells('A22:B22'); inv.getCell('A22').value = 'Marks & Nos.'; inv.getCell('A22').font = cambria10Bold; inv.getCell('A22').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(inv, 22, 1, 22, 2, thinSide);
    inv.mergeCells('C22:D22'); inv.getCell('C22').value = 'No & kind of Pkgs.'; inv.getCell('C22').font = cambria10Bold; inv.getCell('C22').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(inv, 22, 3, 22, 4, thinSide);
    inv.mergeCells('E22:I23'); inv.getCell('E22').value = 'Description of Goods'; inv.getCell('E22').font = cambria10Bold; inv.getCell('E22').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(inv, 22, 5, 23, 9, thinSide);

    inv.getCell('J22').font = cambria10Bold;
    inv.getCell('J23').value = 'RATE'; inv.getCell('J23').font = cambria10Bold; inv.getCell('J23').alignment = { horizontal: 'center', vertical: 'middle' };
    boxRange(inv, 22, 10, 23, 10, thinSide);

    inv.mergeCells('K22:K23'); inv.getCell('K22').value = 'Amount IN USD'; inv.getCell('K22').font = cambria10Bold; inv.getCell('K22').alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; boxRange(inv, 22, 11, 23, 11, thinSide);

    inv.mergeCells('A23:B23'); inv.getCell('A23').value = 'AT/CMB'; inv.getCell('A23').font = cambria10; inv.getCell('A23').alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; boxRange(inv, 23, 1, 23, 2, thinSide);
    inv.mergeCells('C23:D23'); inv.getCell('C23').value = `${data.totalPkgs} PKGS`; inv.getCell('C23').font = cambria10; inv.getCell('C23').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(inv, 23, 3, 23, 4, thinSide);

    const pkgRangeEnd = String(Math.max(1, data.totalPkgs)).padStart(3, '0');
    inv.mergeCells('A24:B24'); inv.getCell('A24').value = `01 TO ${pkgRangeEnd}`; inv.getCell('A24').font = cambria10; inv.getCell('A24').alignment = { horizontal: 'center', vertical: 'middle' };
    for (let c = 1; c <= 6; c++) setBorder(inv.getRow(24).getCell(c), { top: thinSide });
    setBorder(inv.getRow(24).getCell(6), { right: thinSide });

    inv.getCell('G24').value = 'HS CODE '; inv.getCell('G24').font = cambria10Bold; inv.getCell('G24').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(inv, 24, 7, 24, 7, thinSide);
    inv.mergeCells('H24:I24'); inv.getCell('H24').value = 'Quantity'; inv.getCell('H24').font = cambria10Bold; inv.getCell('H24').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(inv, 24, 8, 24, 9, thinSide);
    inv.getCell('J24').value = 'C&F'; inv.getCell('J24').font = cambria10Bold; inv.getCell('J24').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(inv, 24, 10, 24, 10, thinSide);
    inv.getCell('K24').value = 'C&F USD'; inv.getCell('K24').font = cambria10Bold; inv.getCell('K24').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(inv, 24, 11, 24, 11, thinSide);

    // Row 25: Spacer
    inv.getRow(25).height = 12.5;
    for (const c of [7, 8, 9, 10, 11]) setBorder(inv.getRow(25).getCell(c), { top: thinSide });

    const firstItemRow = 26;
    const lastItemRow = firstItemRow + Math.max(data.invoiceItems.length, 1) - 1;
    const costRow = Math.max(lastItemRow + 3, 46);
    const freightRow = costRow + 1;
    const cnfRow = costRow + 2;
    const totalRow = Math.max(cnfRow + 4, 52);

    // Populate item rows
    data.invoiceItems.forEach((item, idx) => {
      const r = firstItemRow + idx;
      const row = inv.getRow(r);
      row.height = 12.8;
      row.getCell(1).value = item.sl;
      row.getCell(1).font = cambria10;
      row.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };

      row.getCell(2).value = item.description;
      row.getCell(2).font = cambria10;
      row.getCell(2).alignment = { horizontal: 'left', vertical: 'middle' };

      row.getCell(7).value = item.hsCode;
      row.getCell(7).font = cambria10;
      row.getCell(7).alignment = { horizontal: 'center', vertical: 'middle' };
      row.getCell(7).numFmt = '@';

      row.getCell(8).value = item.quantity;
      row.getCell(8).font = cambria10;
      row.getCell(8).alignment = { horizontal: 'center', vertical: 'middle' };
      row.getCell(8).numFmt = Number.isInteger(item.quantity) ? '0' : '0.##';

      row.getCell(9).value = item.unit;
      row.getCell(9).font = cambria10;
      row.getCell(9).alignment = { horizontal: 'center', vertical: 'middle' };

      row.getCell(10).value = item.rateUsd;
      row.getCell(10).font = cambria10;
      row.getCell(10).alignment = { horizontal: 'center', vertical: 'middle' };
      row.getCell(10).numFmt = '0.00';

      row.getCell(11).value = { formula: `H${r}*J${r}`, result: item.amountUsd };
      row.getCell(11).font = cambria10;
      row.getCell(11).alignment = { horizontal: 'right', vertical: 'middle' };
      row.getCell(11).numFmt = '0.00';
    });

    // COST USD / FREIGHT USD / TOTAL C&F USD inside cols G..I
    inv.getCell(`G${costRow}`).value = 'COST USD';
    inv.getCell(`G${costRow}`).font = cambria10Bold;
    inv.getCell(`G${costRow}`).alignment = { horizontal: 'center', vertical: 'middle' };
    inv.getCell(`I${costRow}`).value = { formula: `I${cnfRow}-I${freightRow}`, result: data.costUsd };
    inv.getCell(`I${costRow}`).font = cambria10Bold;
    inv.getCell(`I${costRow}`).alignment = { horizontal: 'right', vertical: 'middle' };
    inv.getCell(`I${costRow}`).numFmt = '0.00';

    inv.getCell(`G${freightRow}`).value = 'FREIGHT USD';
    inv.getCell(`G${freightRow}`).font = cambria10Bold;
    inv.getCell(`G${freightRow}`).alignment = { horizontal: 'center', vertical: 'middle' };
    inv.getCell(`I${freightRow}`).value = data.freightUsd;
    inv.getCell(`I${freightRow}`).font = cambria10Bold;
    inv.getCell(`I${freightRow}`).alignment = { horizontal: 'right', vertical: 'middle' };
    inv.getCell(`I${freightRow}`).numFmt = '0.00';

    inv.getCell(`G${cnfRow}`).value = 'TOTAL C&F USD';
    inv.getCell(`G${cnfRow}`).font = cambria10Bold;
    inv.getCell(`G${cnfRow}`).alignment = { horizontal: 'center', vertical: 'middle' };
    inv.getCell(`I${cnfRow}`).value = { formula: `K${totalRow}`, result: data.totalCnfUsd };
    inv.getCell(`I${cnfRow}`).font = cambria10Bold;
    inv.getCell(`I${cnfRow}`).alignment = { horizontal: 'right', vertical: 'middle' };
    inv.getCell(`I${cnfRow}`).numFmt = '0.00';

    // Apply vertical table column borders across rows 25..(totalRow - 1)
    for (let r = 25; r < totalRow; r++) {
      inv.getRow(r).height = inv.getRow(r).height || 12.5;
      setBorder(inv.getRow(r).getCell(6), { right: thinSide });
      setBorder(inv.getRow(r).getCell(7), { left: thinSide, right: thinSide });
      setBorder(inv.getRow(r).getCell(8), { left: thinSide, right: thinSide });
      setBorder(inv.getRow(r).getCell(9), { left: thinSide, right: thinSide });
      setBorder(inv.getRow(r).getCell(10), { left: thinSide, right: thinSide });
      setBorder(inv.getRow(r).getCell(11), { left: thinSide });
    }

    // Bottom Total Row
    inv.getRow(totalRow).height = 12.5;
    inv.getCell(`J${totalRow}`).value = 'TOTAL';
    inv.getCell(`J${totalRow}`).font = cambria10Bold;
    inv.getCell(`J${totalRow}`).alignment = { horizontal: 'center', vertical: 'middle' };
    inv.getCell(`K${totalRow}`).value = {
      formula: data.invoiceItems.length > 0 ? `SUM(K${firstItemRow}:K${lastItemRow})` : '0',
      result: data.totalCnfUsd,
    };
    inv.getCell(`K${totalRow}`).font = cambria10Bold;
    inv.getCell(`K${totalRow}`).alignment = { horizontal: 'right', vertical: 'middle' };
    inv.getCell(`K${totalRow}`).numFmt = '0.00';

    for (let c = 1; c <= 11; c++) {
      setBorder(inv.getRow(totalRow).getCell(c), { bottom: thinSide });
    }
    setBorder(inv.getRow(totalRow).getCell(6), { right: thinSide });
    for (const c of [7, 8, 9, 10]) {
      setBorder(inv.getRow(totalRow).getCell(c), { left: thinSide, right: thinSide });
    }
    setBorder(inv.getRow(totalRow).getCell(11), { left: thinSide, top: thinSide, bottom: thinSide });

    // Amount in words + Signature & Declaration footer
    const wordsRow = totalRow + 2;
    const sigRow = totalRow + 4;
    const decStart = totalRow + 6;
    const decEnd = totalRow + 8;

    inv.getRow(totalRow + 1).height = 12.5;
    inv.getRow(wordsRow).height = 12.5;
    inv.getCell(`A${wordsRow}`).value = data.amountInWords;
    inv.getCell(`A${wordsRow}`).font = cambria10Bold;
    inv.getCell(`A${wordsRow}`).alignment = { horizontal: 'left', vertical: 'middle' };

    for (let c = 9; c <= 11; c++) setBorder(inv.getRow(sigRow - 1).getCell(c), { bottom: thinSide });
    inv.getRow(sigRow).height = 12.5;
    inv.getCell(`I${sigRow}`).value = 'Signature & Date :';
    inv.getCell(`I${sigRow}`).font = cambria10Bold;
    inv.getCell(`I${sigRow}`).alignment = { horizontal: 'left', vertical: 'middle' };

    inv.getRow(sigRow + 1).height = 12.5;
    inv.getRow(decStart).height = 12.5;
    inv.getCell(`A${decStart}`).value = 'Declaration :';
    inv.getCell(`A${decStart}`).font = cambria10Bold;
    inv.getRow(decStart + 1).height = 12.5;
    inv.getCell(`A${decStart + 1}`).value = 'We declare that this Invoice shows the actual price of the goods';
    inv.getCell(`A${decStart + 1}`).font = cambria10;
    inv.getRow(decEnd).height = 13;
    inv.getCell(`A${decEnd}`).value = 'described and that all particulars are true and correct.';
    inv.getCell(`A${decEnd}`).font = cambria10;

    for (let r = sigRow; r <= decEnd; r++) {
      setBorder(inv.getRow(r).getCell(8), { right: thinSide });
      setBorder(inv.getRow(r).getCell(9), { left: thinSide });
    }
    // Outer medium border around entire INVOICE sheet A1:K{decEnd}
    boxRange(inv, 1, 1, decEnd, 11, medSide);

    // ═══════════════════════════════════════════════════════════════════════════
    // SHEET 2: PACKING LIST (Exact A3 AEC 14 INVOICE BANK DOC layout, Cols A..I)
    // ═══════════════════════════════════════════════════════════════════════════
    const pl = workbook.addWorksheet('PACKING LIST', {
      pageSetup: {
        orientation: 'portrait',
        paperSize: 9,
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 1,
        margins: { left: 34 / 72, right: 22.7 / 72, top: 28.3 / 72, bottom: 11.3 / 72, header: 0.2, footer: 0.2 },
      },
    });
    pl.views = [{ showGridLines: false }];
    pl.columns = [
      { width: 14.09 },
      { width: 7.55 },
      { width: 8.27 },
      { width: 26.73 },
      { width: 6.09 },
      { width: 16.18 },
      { width: 7.18 },
      { width: 9.73 },
      { width: 9.91 },
    ];
    const cambria9Bold: Partial<ExcelJS.Font> = { name: 'Cambria', size: 9, bold: true };

    pl.getRow(1).height = 23.3;
    pl.mergeCells('A1:I1');
    pl.getCell('A1').value = ' PACKING LIST                     ';
    pl.getCell('A1').font = { name: 'Cambria', size: 14, bold: true };
    pl.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
    boxRange(pl, 1, 1, 1, 9, thinSide);

    // Exporter block A2:D11
    pl.getRow(2).height = 15;
    pl.getCell('A2').value = 'EXPORTER';
    pl.getCell('A2').font = cambria10Bold;
    pl.getCell('A2').alignment = { horizontal: 'left', vertical: 'middle' };
    boxRange(pl, 2, 1, 2, 4, thinSide);

    exporterLines.forEach((line, idx) => {
      const r = 3 + idx;
      pl.getRow(r).height = 12.8;
      pl.getCell(`A${r}`).value = line;
      pl.getCell(`A${r}`).font = cambria10;
      pl.getCell(`A${r}`).alignment = { horizontal: 'left', vertical: 'middle' };
    });
    pl.getRow(8).height = 12.5;
    boxRange(pl, 3, 1, 8, 4, thinSide);

    branchLines.forEach((line, idx) => {
      const r = 9 + idx;
      pl.getRow(r).height = 12.2;
      pl.getCell(`A${r}`).value = line;
      pl.getCell(`A${r}`).font = cambria10;
      pl.getCell(`A${r}`).alignment = { horizontal: 'left', vertical: 'middle' };
    });
    boxRange(pl, 9, 1, 11, 4, thinSide);

    // Right header E2:I11
    pl.getCell('E2').value = 'Invoice No.& Date'; pl.getCell('E2').font = cambria10Bold; pl.getCell('E2').alignment = { horizontal: 'left', vertical: 'middle' }; boxRange(pl, 2, 5, 2, 7, thinSide);
    pl.getCell('H2').value = "Exporter's Ref"; pl.getCell('H2').font = cambria10Bold; pl.getCell('H2').alignment = { horizontal: 'left', vertical: 'middle' }; boxRange(pl, 2, 8, 2, 9, thinSide);
    pl.getCell('E3').value = data.invoiceNoDate; pl.getCell('E3').font = cambria10; pl.getCell('E3').alignment = { horizontal: 'left', vertical: 'middle' }; boxRange(pl, 3, 5, 3, 7, thinSide);
    boxRange(pl, 3, 8, 3, 9, thinSide);
    boxRange(pl, 4, 5, 7, 9, thinSide);
    pl.getCell('E5').value = 'Other Reference(s):'; pl.getCell('E5').font = cambria10Bold; pl.getCell('E5').alignment = { horizontal: 'left', vertical: 'middle' };

    pl.getCell('E8').value = 'Country of Origin '; pl.getCell('E8').font = cambria9Bold; pl.getCell('E8').alignment = { horizontal: 'left', vertical: 'middle' }; boxRange(pl, 8, 5, 8, 6, thinSide);
    pl.mergeCells('G8:I8'); pl.getCell('G8').value = 'Country of Final Destination'; pl.getCell('G8').font = cambria9Bold; pl.getCell('G8').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(pl, 8, 7, 8, 9, thinSide);

    pl.mergeCells('E9:F9'); pl.getCell('E9').value = 'INDIA'; pl.getCell('E9').font = cambria9Bold; pl.getCell('E9').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(pl, 9, 5, 9, 6, thinSide);
    pl.mergeCells('G9:I9'); pl.getCell('G9').value = 'SRI LANKA'; pl.getCell('G9').font = cambria10; pl.getCell('G9').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(pl, 9, 7, 9, 9, thinSide);
    boxRange(pl, 10, 5, 12, 9, thinSide);

    // Consignee & Buyer A12:I17
    pl.getRow(12).height = 12.5;
    pl.getCell('A12').value = 'Consignee'; pl.getCell('A12').font = cambria10Bold; pl.getCell('A12').alignment = { horizontal: 'left', vertical: 'middle' };
    boxRange(pl, 12, 1, 12, 4, thinSide);
    for (let r = 13; r <= 17; r++) {
      pl.getRow(r).height = r === 13 ? 15 : 12.5;
      const line = data.consigneeLines[r - 13];
      if (line) {
        pl.getCell(`A${r}`).value = line;
        pl.getCell(`A${r}`).font = cambria10;
        pl.getCell(`A${r}`).alignment = { horizontal: 'left', vertical: 'middle' };
      }
    }
    boxRange(pl, 13, 1, 17, 4, thinSide);
    pl.getCell('E13').value = 'Buyer (if other than consignee)'; pl.getCell('E13').font = cambria10Bold; pl.getCell('E13').alignment = { horizontal: 'left', vertical: 'middle' };
    boxRange(pl, 13, 5, 17, 9, thinSide);

    // Vessel / Port / Terms A18:I21
    pl.getRow(18).height = 15;
    pl.mergeCells('A18:B18'); pl.getCell('A18').value = 'Vessel / Flight No'; pl.getCell('A18').font = cambria9Bold; pl.getCell('A18').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(pl, 18, 1, 18, 2, thinSide);
    pl.mergeCells('C18:D18'); pl.getCell('C18').value = 'Port of Loading'; pl.getCell('C18').font = cambria9Bold; pl.getCell('C18').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(pl, 18, 3, 18, 4, thinSide);
    pl.getCell('E18').value = 'Terms of Delivery and Payment'; pl.getCell('E18').font = cambria10Bold; pl.getCell('E18').alignment = { horizontal: 'left', vertical: 'middle' };

    pl.getRow(19).height = 15.8;
    pl.mergeCells('A19:B19'); pl.getCell('A19').value = 'BY SEA'; pl.getCell('A19').font = cambria10; pl.getCell('A19').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(pl, 19, 1, 19, 2, thinSide);
    pl.mergeCells('C19:D19'); pl.getCell('C19').value = 'CHENNAI, INDIA'; pl.getCell('C19').font = cambria10; pl.getCell('C19').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(pl, 19, 3, 19, 4, thinSide);

    pl.getRow(20).height = 14.3;
    pl.mergeCells('A20:B20'); pl.getCell('A20').value = 'Port of Discharge'; pl.getCell('A20').font = cambria9Bold; pl.getCell('A20').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(pl, 20, 1, 20, 2, thinSide);
    pl.mergeCells('C20:D20'); pl.getCell('C20').value = 'Place of Delivery'; pl.getCell('C20').font = cambria9Bold; pl.getCell('C20').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(pl, 20, 3, 20, 4, thinSide);
    pl.mergeCells('E20:I20'); pl.getCell('E20').value = ' C&F DA 180 DAYS '; pl.getCell('E20').font = cambria10; pl.getCell('E20').alignment = { horizontal: 'center', vertical: 'bottom' };

    pl.getRow(21).height = 18.8;
    pl.mergeCells('A21:B21'); pl.getCell('A21').value = data.destinationUpper; pl.getCell('A21').font = cambria10; pl.getCell('A21').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(pl, 21, 1, 21, 2, thinSide);
    pl.mergeCells('C21:D21'); pl.getCell('C21').value = data.destinationUpper; pl.getCell('C21').font = cambria10; pl.getCell('C21').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(pl, 21, 3, 21, 4, thinSide);
    boxRange(pl, 18, 5, 21, 9, thinSide);

    // Table Header Rows 22-24
    pl.getRow(22).height = 20.3;
    pl.getRow(23).height = 12.5;
    pl.getRow(24).height = 12.5;

    pl.getCell('A22').value = 'Marks & Nos.'; pl.getCell('A22').font = cambria9Bold; pl.getCell('A22').alignment = { horizontal: 'left', vertical: 'middle' };
    pl.getCell('A23').value = 'AT/CMB'; pl.getCell('A23').font = cambria10; pl.getCell('A23').alignment = { horizontal: 'center', vertical: 'middle' };
    pl.getCell('A24').value = `1 TO ${Math.max(1, data.totalPkgs)}`; pl.getCell('A24').font = cambria10; pl.getCell('A24').alignment = { horizontal: 'center', vertical: 'middle' };
    boxRange(pl, 22, 1, 24, 1, thinSide);

    pl.getCell('B22').value = 'No & kind of Pkgs.'; pl.getCell('B22').font = cambria9Bold; pl.getCell('B22').alignment = { horizontal: 'left', vertical: 'middle' };
    pl.mergeCells('B23:C23'); pl.getCell('B23').value = data.totalPkgs; pl.getCell('B23').font = cambria10; pl.getCell('B23').alignment = { horizontal: 'center', vertical: 'middle' };
    pl.mergeCells('B24:C24'); pl.getCell('B24').value = 'PKGS ONLY'; pl.getCell('B24').font = cambria10; pl.getCell('B24').alignment = { horizontal: 'center', vertical: 'middle' };
    boxRange(pl, 22, 2, 24, 3, thinSide);

    pl.getCell('D22').value = 'Description of Goods'; pl.getCell('D22').font = cambria9Bold; pl.getCell('D22').alignment = { horizontal: 'center', vertical: 'middle' };
    boxRange(pl, 22, 4, 24, 5, thinSide);

    pl.mergeCells('F22:F24'); pl.getCell('F22').value = 'QTY'; pl.getCell('F22').font = cambria10Bold; pl.getCell('F22').alignment = { horizontal: 'center', vertical: 'middle' }; boxRange(pl, 22, 6, 24, 6, thinSide);
    pl.mergeCells('G22:G24'); pl.getCell('G22').value = ' KGS / PCS/ LTR'; pl.getCell('G22').font = cambria10Bold; pl.getCell('G22').alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; boxRange(pl, 22, 7, 24, 7, thinSide);

    pl.getCell('H23').value = 'NET WT'; pl.getCell('H23').font = cambria9Bold; pl.getCell('H23').alignment = { horizontal: 'center', vertical: 'middle' };
    pl.getCell('H24').value = 'IN KGS'; pl.getCell('H24').font = cambria9Bold; pl.getCell('H24').alignment = { horizontal: 'center', vertical: 'middle' };
    boxRange(pl, 22, 8, 24, 8, thinSide);

    pl.getCell('I23').value = 'GRS WT'; pl.getCell('I23').font = cambria9Bold; pl.getCell('I23').alignment = { horizontal: 'center', vertical: 'middle' };
    pl.getCell('I24').value = 'IN KGS'; pl.getCell('I24').font = cambria9Bold; pl.getCell('I24').alignment = { horizontal: 'center', vertical: 'middle' };
    boxRange(pl, 22, 9, 24, 9, thinSide);

    pl.getRow(25).height = 15.8;
    pl.mergeCells('D25:E25');
    for (let c = 1; c <= 9; c++) setBorder(pl.getRow(25).getCell(c), { top: thinSide });

    const plStart = 26;
    const plLast = plStart + Math.max(data.packingItems.length, 1) - 1;
    const plTotalRow = Math.max(plLast + 4, 62);
    const plTableBottomRow = plTotalRow + 2;

    data.packingItems.forEach((item, idx) => {
      const r = plStart + idx;
      const row = pl.getRow(r);
      row.height = 12.5;
      row.getCell(1).value = item.markRange;
      row.getCell(1).font = cambria10;
      row.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };

      row.getCell(2).value = item.pkgsCount;
      row.getCell(2).font = cambria10;
      row.getCell(2).alignment = { horizontal: 'center', vertical: 'middle' };

      row.getCell(3).value = item.pkgKind;
      row.getCell(3).font = cambria10;
      row.getCell(3).alignment = { horizontal: 'center', vertical: 'middle' };

      pl.mergeCells(`D${r}:E${r}`);
      row.getCell(4).value = item.description;
      row.getCell(4).font = cambria10;
      row.getCell(4).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

      row.getCell(6).value = item.qty;
      row.getCell(6).font = cambria10;
      row.getCell(6).alignment = { horizontal: 'center', vertical: 'middle' };
      row.getCell(6).numFmt = Number.isInteger(item.qty) ? '0' : '0.##';

      row.getCell(7).value = item.unit;
      row.getCell(7).font = cambria10;
      row.getCell(7).alignment = { horizontal: 'center', vertical: 'middle' };

      row.getCell(8).value = item.netWt;
      row.getCell(8).font = cambria10;
      row.getCell(8).alignment = { horizontal: 'center', vertical: 'middle' };
      row.getCell(8).numFmt = '0.000';

      row.getCell(9).value = item.grossWt;
      row.getCell(9).font = cambria10;
      row.getCell(9).alignment = { horizontal: 'center', vertical: 'middle' };
      row.getCell(9).numFmt = '0.000';
    });

    // Vertical column borders for rows 25..plTableBottomRow
    for (let r = 25; r <= plTableBottomRow; r++) {
      pl.getRow(r).height = pl.getRow(r).height || 12.5;
      if (r > plStart + data.packingItems.length - 1) {
        try { pl.mergeCells(`D${r}:E${r}`); } catch { /* ignore if merged */ }
      }
      setBorder(pl.getRow(r).getCell(1), { right: thinSide });
      setBorder(pl.getRow(r).getCell(2), { left: thinSide, right: thinSide });
      setBorder(pl.getRow(r).getCell(3), { left: thinSide, right: thinSide });
      setBorder(pl.getRow(r).getCell(4), { left: thinSide });
      setBorder(pl.getRow(r).getCell(5), { right: thinSide });
      setBorder(pl.getRow(r).getCell(6), { left: thinSide, right: thinSide });
      setBorder(pl.getRow(r).getCell(7), { left: thinSide, right: thinSide });
      setBorder(pl.getRow(r).getCell(8), { left: thinSide, right: thinSide });
      setBorder(pl.getRow(r).getCell(9), { left: thinSide });
    }

    // Packing List Totals Row (Row 62 in template)
    const totRowObj = pl.getRow(plTotalRow);
    totRowObj.getCell(2).value = {
      formula: data.packingItems.length > 0 ? `SUM(B${plStart}:B${plLast})` : '0',
      result: data.totalPkgs,
    };
    totRowObj.getCell(2).font = cambria10Bold;
    totRowObj.getCell(2).alignment = { horizontal: 'center', vertical: 'middle' };
    boxRange(pl, plTotalRow, 2, plTotalRow, 2, thinSide);

    totRowObj.getCell(8).value = {
      formula: data.packingItems.length > 0 ? `SUM(H${plStart}:H${plLast})` : '0',
      result: data.totalNetWt,
    };
    totRowObj.getCell(8).font = cambria10Bold;
    totRowObj.getCell(8).alignment = { horizontal: 'center', vertical: 'middle' };
    totRowObj.getCell(8).numFmt = '0.000';
    boxRange(pl, plTotalRow, 8, plTotalRow, 8, thinSide);

    totRowObj.getCell(9).value = {
      formula: data.packingItems.length > 0 ? `SUM(I${plStart}:I${plLast})` : '0',
      result: data.totalGrossWt,
    };
    totRowObj.getCell(9).font = cambria10Bold;
    totRowObj.getCell(9).alignment = { horizontal: 'center', vertical: 'middle' };
    totRowObj.getCell(9).numFmt = '0.000';
    boxRange(pl, plTotalRow, 9, plTotalRow, 9, thinSide);

    for (let c = 1; c <= 9; c++) setBorder(pl.getRow(plTableBottomRow).getCell(c), { bottom: thinSide });

    // Footer weights, Signature & Declaration
    const plSigRow = plTableBottomRow + 2;
    const plDecStart = plSigRow + 3;
    const plDecEnd = plDecStart + 2;

    pl.getRow(plSigRow - 1).height = 12.5;
    for (let c = 6; c <= 9; c++) setBorder(pl.getRow(plSigRow - 1).getCell(c), { bottom: thinSide });

    pl.getRow(plSigRow).height = 12.5;
    pl.getCell(`C${plSigRow}`).value = `TOTAL NETT WEIGHT  :  ${data.totalNetWt.toFixed(3)} KGS`;
    pl.getCell(`C${plSigRow}`).font = cambria10Bold;
    pl.getCell(`F${plSigRow}`).value = 'Signature & Date :';
    pl.getCell(`F${plSigRow}`).font = cambria10Bold;

    pl.getRow(plSigRow + 1).height = 12.5;
    pl.getCell(`C${plSigRow + 1}`).value = `TOTAL GROSS WEIGHT : ${data.totalGrossWt.toFixed(3)} KGS`;
    pl.getCell(`C${plSigRow + 1}`).font = cambria10Bold;

    pl.getRow(plSigRow + 2).height = 12.5;
    pl.getRow(plDecStart).height = 12.5;
    pl.getCell(`A${plDecStart}`).value = 'Declaration :';
    pl.getCell(`A${plDecStart}`).font = cambria10Bold;
    pl.getRow(plDecStart + 1).height = 12.5;
    pl.getCell(`A${plDecStart + 1}`).value = 'We declare that this Invoice shows the actual price of the goods';
    pl.getCell(`A${plDecStart + 1}`).font = cambria10;
    pl.getRow(plDecEnd).height = 13;
    pl.getCell(`A${plDecEnd}`).value = 'described and that all particulars are true and correct.';
    pl.getCell(`A${plDecEnd}`).font = cambria10;

    for (let r = plSigRow; r <= plDecEnd; r++) {
      setBorder(pl.getRow(r).getCell(5), { right: thinSide });
      setBorder(pl.getRow(r).getCell(6), { left: thinSide });
    }
    boxRange(pl, 1, 1, plDecEnd, 9, medSide);

    const safeNo = data.shipmentNo.replace(/[^a-zA-Z0-9_-]/g, '_');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=A3_${safeNo}_INVOICE_BANK_DOC.xlsx`);
    await workbook.xlsx.write(res);
    res.end();
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/v1/shipments/:shipmentId/documents/indian-excel
documentsRouter.get('/shipments/:shipmentId/documents/indian-excel', async (req: Request, res: Response) => {
  try {
    const shipmentId = parseInt(req.params.shipmentId, 10);
    const s = db.get<any>(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
    if (!s) return res.status(404).json({ detail: 'Shipment not found' });

    const products = db.all<any>(`SELECT * FROM shipment_products WHERE shipment_id = ? AND is_active = 1`, shipmentId);
    const cust = db.get<any>(
      `SELECT c.* FROM shipment_customers sc JOIN customers c ON sc.customer_id = c.id WHERE sc.shipment_id = ? LIMIT 1`,
      shipmentId
    );

    const shipmentNo = s.shipment_number || s.shipment_no || `SHP-${s.id}`;
    const dateStr = s.shipment_date || new Date().toISOString().slice(0, 10);
    const lkrInrRate = Number(s.lkr_inr_rate) || 3.65; // LKR per INR
    const usdRateInr = Number(s.usd_inr_rate) || (Number(s.usd_rate) && lkrInrRate > 0 ? Number(s.usd_rate) / lkrInrRate : 85.0); // INR per USD
    const marginPct = Number(s.indian_invoice_margin_pct ?? s.profit_margin_pct) || 15.0;

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'A3 Express Software';
    const ws = workbook.addWorksheet('INVOICE');

    const colWidths = [10, 16, 16, 16, 16, 14, 12, 10, 12, 14, 16];
    ws.columns = colWidths.map((w) => ({ width: w }));

    const thinBorder: Partial<ExcelJS.Borders> = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
    const headerFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    const applyBoxStyle = (startR: number, startC: number, endR: number, endC: number, opts?: { bold?: boolean; fill?: ExcelJS.Fill; align?: Partial<ExcelJS.Alignment>; size?: number }) => {
      for (let r = startR; r <= endR; r++) {
        for (let c = startC; c <= endC; c++) {
          const cell = ws.getRow(r).getCell(c);
          cell.border = thinBorder;
          if (opts?.fill) cell.fill = opts.fill;
          if (opts?.bold || opts?.size) cell.font = { bold: Boolean(opts?.bold), size: opts?.size || 10 };
          if (opts?.align) cell.alignment = opts.align;
        }
      }
    };

    // Row 1: Title
    ws.mergeCells('A1:K1');
    ws.getCell('A1').value = 'COMMERCIAL INVOICE';
    ws.getCell('A1').font = { bold: true, size: 14 };
    ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(1).height = 24;
    applyBoxStyle(1, 1, 1, 11, { bold: true, size: 14, align: { horizontal: 'center', vertical: 'middle' } });

    // Rows 2-6: Exporter & Invoice Meta
    ws.mergeCells('A2:E2');
    ws.getCell('A2').value = 'EXPORTER';
    applyBoxStyle(2, 1, 2, 5, { bold: true, fill: headerFill });

    ws.getCell('A3').value = 'A3 EXPRESS CARGO,';
    ws.getCell('A4').value = 'NO.20, SUNDRAM 3RD STREET, FIRST LINE, VYASARPADI,';
    ws.getCell('A5').value = 'CHENNAI-600 039, INDIA';
    ws.getCell('A6').value = 'BRANCH OFFICE: OLD NO.127, NEW NO.20, NEW STREET, MANNADY, CHENNAI - 600001.';

    ws.mergeCells('F2:I2');
    ws.getCell('F2').value = 'Invoice No. & Date';
    applyBoxStyle(2, 6, 2, 9, { bold: true, fill: headerFill });

    ws.mergeCells('J2:K2');
    ws.getCell('J2').value = "Exporter's Ref";
    applyBoxStyle(2, 10, 2, 11, { bold: true, fill: headerFill });

    ws.mergeCells('F3:I3');
    ws.getCell('F3').value = `${shipmentNo}   DT. ${dateStr}`;
    applyBoxStyle(3, 6, 3, 9, { bold: true });

    ws.mergeCells('J3:K3');
    ws.getCell('J3').value = 'AEC/EXP/2026';
    applyBoxStyle(3, 10, 3, 11);

    ws.mergeCells('F4:I4');
    ws.getCell('F4').value = 'Other Reference(s)';
    applyBoxStyle(4, 6, 4, 9, { bold: true, fill: headerFill });

    ws.mergeCells('J4:K4');
    ws.getCell('J4').value = 'B/L NO.';
    applyBoxStyle(4, 10, 4, 11, { bold: true, fill: headerFill });

    ws.mergeCells('F5:I5');
    ws.getCell('F5').value = 'IEC NO: 0411012345';
    applyBoxStyle(5, 6, 5, 9);

    // Rows 7-10: Consignee & Origin/Destination
    ws.mergeCells('A7:E7');
    ws.getCell('A7').value = 'CONSIGNEE';
    applyBoxStyle(7, 1, 7, 5, { bold: true, fill: headerFill });

    ws.getCell('A8').value = cust ? `${cust.name.toUpperCase()} (${cust.code || ''})` : 'CUSTOMER 1 (A3 COLOMBO)';
    ws.getCell('A8').font = { bold: true };
    ws.getCell('A9').value = cust ? [cust.address, cust.country || 'Sri Lanka'].filter(Boolean).join(', ') : 'Colombo, Sri Lanka';

    ws.mergeCells('F7:I7');
    ws.getCell('F7').value = 'Country of Origin and Goods';
    applyBoxStyle(7, 6, 7, 9, { bold: true, fill: headerFill });

    ws.mergeCells('J7:K7');
    ws.getCell('J7').value = 'Country of Destination';
    applyBoxStyle(7, 10, 7, 11, { bold: true, fill: headerFill });

    ws.mergeCells('F8:I8');
    ws.getCell('F8').value = 'INDIA';
    applyBoxStyle(8, 6, 8, 9, { bold: true });

    ws.mergeCells('J8:K8');
    ws.getCell('J8').value = 'SRI LANKA';
    applyBoxStyle(8, 10, 8, 11, { bold: true });

    ws.mergeCells('F9:K9');
    ws.getCell('F9').value = 'Buyer (if other than consignee)';
    applyBoxStyle(9, 6, 9, 11, { bold: true, fill: headerFill });

    ws.mergeCells('F10:K10');
    ws.getCell('F10').value = 'PAN ASIA BANK PLC, DAM STREET BRANCH, COLOMBO 12 SRI LANKA';
    applyBoxStyle(10, 6, 10, 11);

    // Rows 11-14: Logistics Info
    ws.mergeCells('A11:C11'); ws.getCell('A11').value = 'Vessel / Flight No.'; applyBoxStyle(11, 1, 11, 3, { bold: true, fill: headerFill });
    ws.mergeCells('D11:E11'); ws.getCell('D11').value = 'Port of Loading'; applyBoxStyle(11, 4, 11, 5, { bold: true, fill: headerFill });
    ws.mergeCells('F11:K11'); ws.getCell('F11').value = 'Terms of Delivery and Payment'; applyBoxStyle(11, 6, 11, 11, { bold: true, fill: headerFill });

    ws.mergeCells('A12:C12'); ws.getCell('A12').value = 'BY SEA'; applyBoxStyle(12, 1, 12, 3, { bold: true });
    ws.mergeCells('D12:E12'); ws.getCell('D12').value = 'KATTUPALLI, INDIA'; applyBoxStyle(12, 4, 12, 5, { bold: true });
    ws.mergeCells('F12:K12'); ws.getCell('F12').value = 'C&F COLOMBO - DP AT SIGHT'; applyBoxStyle(12, 6, 12, 11, { bold: true });

    ws.mergeCells('A13:C13'); ws.getCell('A13').value = 'Port of Discharge'; applyBoxStyle(13, 1, 13, 3, { bold: true, fill: headerFill });
    ws.mergeCells('D13:K13'); ws.getCell('D13').value = 'Final Place of Delivery'; applyBoxStyle(13, 4, 13, 11, { bold: true, fill: headerFill });

    ws.mergeCells('A14:C14'); ws.getCell('A14').value = 'COLOMBO, SRI LANKA'; applyBoxStyle(14, 1, 14, 3, { bold: true });
    ws.mergeCells('D14:K14'); ws.getCell('D14').value = 'COLOMBO, SRI LANKA'; applyBoxStyle(14, 4, 14, 11, { bold: true });

    // Rows 15-16: Table Headers
    ws.mergeCells('A15:A16'); ws.getCell('A15').value = 'Marks & Nos.';
    ws.mergeCells('B15:E16'); ws.getCell('B15').value = 'Description of Goods';
    ws.mergeCells('F15:F16'); ws.getCell('F15').value = 'HS CODE';
    ws.mergeCells('G15:G16'); ws.getCell('G15').value = 'Quantity';
    ws.mergeCells('H15:H16'); ws.getCell('H15').value = 'Unit';
    ws.mergeCells('I15:I16'); ws.getCell('I15').value = 'No. of Pkgs';
    ws.mergeCells('J15:J16'); ws.getCell('J15').value = 'Rate (USD)';
    ws.mergeCells('K15:K16'); ws.getCell('K15').value = 'Amount (USD)';
    applyBoxStyle(15, 1, 16, 11, { bold: true, fill: headerFill, align: { horizontal: 'center', vertical: 'middle', wrapText: true } });

    // Row 17: Summary Lead-in
    const totalPkgs = products.reduce((acc, p) => acc + (parseInt(p.no_bags_qty || p.cartons_count || 1, 10) || 1), 0);
    ws.getCell('A17').value = 'VN/CMB';
    ws.mergeCells('B17:E17');
    ws.getCell('B17').value = 'AS PER ITEM DETAILS BELOW';
    ws.getCell('I17').value = `${totalPkgs} PKGS`;
    applyBoxStyle(17, 1, 17, 11, { bold: true });
    ws.getCell('I17').alignment = { horizontal: 'center' };

    // Item rows starting at Row 18
    let rIdx = 18;
    let sl = 1;
    let totalQty = 0;
    let totalAmountUsd = 0;

    for (const p of products) {
      const qty = parseFloat(p.quantity || 1);
      const pkgs = parseInt(p.no_bags_qty || p.cartons_count || 1, 10) || 1;
      // Convert purchase price to USD with margin
      let unitInr = parseFloat(p.indian_price || p.purchase_price || 0);
      if (String(p.currency || '').toUpperCase() === 'LKR' && lkrInrRate > 0) {
        unitInr = unitInr / lkrInrRate;
      }
      const rateUsd = Math.round(((unitInr * (1 + marginPct / 100)) / usdRateInr) * 100) / 100;
      const amountUsd = Math.round(qty * rateUsd * 100) / 100;

      totalQty += qty;
      totalAmountUsd += amountUsd;

      ws.getCell(`A${rIdx}`).value = sl++;
      ws.mergeCells(`B${rIdx}:E${rIdx}`);
      ws.getCell(`B${rIdx}`).value = p.product_name;
      ws.getCell(`F${rIdx}`).value = String(p.hsn_code || '-').replace(/\./g, '');
      ws.getCell(`G${rIdx}`).value = qty;
      ws.getCell(`H${rIdx}`).value = p.unit || 'PCS';
      ws.getCell(`I${rIdx}`).value = pkgs;
      ws.getCell(`J${rIdx}`).value = rateUsd;
      ws.getCell(`K${rIdx}`).value = amountUsd;

      applyBoxStyle(rIdx, 1, rIdx, 11);
      ws.getCell(`A${rIdx}`).alignment = { horizontal: 'center' };
      ws.getCell(`F${rIdx}`).alignment = { horizontal: 'center' };
      ws.getCell(`G${rIdx}`).alignment = { horizontal: 'right' };
      ws.getCell(`H${rIdx}`).alignment = { horizontal: 'center' };
      ws.getCell(`I${rIdx}`).alignment = { horizontal: 'center' };
      ws.getCell(`J${rIdx}`).alignment = { horizontal: 'right' };
      ws.getCell(`K${rIdx}`).alignment = { horizontal: 'right' };
      ws.getCell(`J${rIdx}`).numFmt = '0.00';
      ws.getCell(`K${rIdx}`).numFmt = '0.00';
      rIdx++;
    }

    // Total Row
    ws.mergeCells(`A${rIdx}:F${rIdx}`);
    ws.getCell(`A${rIdx}`).value = 'TOTAL C&F USD :';
    ws.getCell(`G${rIdx}`).value = Math.round(totalQty * 100) / 100;
    ws.getCell(`K${rIdx}`).value = Math.round(totalAmountUsd * 100) / 100;
    applyBoxStyle(rIdx, 1, rIdx, 11, { bold: true, fill: headerFill });
    ws.getCell(`G${rIdx}`).alignment = { horizontal: 'right' };
    ws.getCell(`K${rIdx}`).alignment = { horizontal: 'right' };
    ws.getCell(`K${rIdx}`).numFmt = '0.00';

    // Declaration & Signature Footer
    const fStart = rIdx + 2;
    const fEnd = fStart + 2;
    ws.mergeCells(`A${fStart}:G${fEnd}`);
    ws.getCell(`A${fStart}`).value = 'Declaration:\nWe declare that this Invoice shows the actual price of the goods described and that all particulars are true and correct.';
    applyBoxStyle(fStart, 1, fEnd, 7, { align: { vertical: 'top', wrapText: true } });

    ws.mergeCells(`H${fStart}:K${fEnd}`);
    ws.getCell(`H${fStart}`).value = 'For A3 EXPRESS CARGO\n\n\nAuthorized Signature & Date';
    applyBoxStyle(fStart, 8, fEnd, 11, { bold: true, align: { horizontal: 'center', vertical: 'middle', wrapText: true } });

    const safeNo = shipmentNo.replace(/\//g, '_');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=A3_INDIAN_INVOICE_${safeNo}_CMB.xlsx`);
    await workbook.xlsx.write(res);
    res.end();
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/v1/shipments/:shipmentId/documents/packing-list
documentsRouter.get('/shipments/:shipmentId/documents/packing-list', async (req: Request, res: Response) => {
  try {
    const shipmentId = parseInt(req.params.shipmentId, 10);
    const s = db.get<any>(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
    if (!s) return res.status(404).json({ detail: 'Shipment not found' });

    const products = db.all<any>(`SELECT * FROM shipment_products WHERE shipment_id = ? AND is_active = 1`, shipmentId);

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Packing List');

    sheet.columns = [
      { header: 'SL NO', key: 'sl', width: 8 },
      { header: 'DESCRIPTION', key: 'desc', width: 35 },
      { header: 'NO OF BAGS', key: 'bags', width: 14 },
      { header: 'QUANTITY', key: 'qty', width: 12 },
      { header: 'NET WEIGHT (KG)', key: 'net', width: 18 },
      { header: 'GROSS WEIGHT (KG)', key: 'gross', width: 20 },
    ];

    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };

    let sl = 1;
    let totalBags = 0;
    let totalNet = 0;
    let totalGross = 0;

    for (const p of products) {
      const bags = parseInt(p.no_bags_qty || 0, 10);
      const net = parseFloat(p.net_weight_kg || p.weight_val || 0);
      const gross = parseFloat(p.gross_weight_kg || net * 1.02);

      totalBags += bags;
      totalNet += net;
      totalGross += gross;

      sheet.addRow({
        sl: sl++,
        desc: p.product_name,
        bags,
        qty: `${p.quantity} ${p.unit || 'PCS'}`,
        net: Math.round(net * 100) / 100,
        gross: Math.round(gross * 100) / 100,
      });
    }

    const totalRow = sheet.addRow({
      sl: '',
      desc: 'TOTAL',
      bags: totalBags,
      qty: '',
      net: Math.round(totalNet * 100) / 100,
      gross: Math.round(totalGross * 100) / 100,
    });
    totalRow.font = { bold: true };

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=Packing_List_${(s.shipment_number || s.shipment_no || `SHP_${s.id}`).replace(/\//g, '_')}.xlsx`);
    await workbook.xlsx.write(res);
    res.end();
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── Shared Printable HTML Document Helper ────────────────────────────────────
function escapeHtml(val: any): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderPrintableDocument(opts: {
  title: string;
  subtitle: string;
  shipmentNo: string;
  dateStr: string;
  destination: string;
  partyLabel: string;
  partyName: string;
  partyDetails?: string;
  headers: string[];
  rows: string[][];
  summaryRows?: { label: string; value: string; highlight?: boolean }[];
  footerNote?: string;
}): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(opts.title)} - ${escapeHtml(opts.shipmentNo)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; margin: 0; padding: 24px; background: #f8fafc; }
    .toolbar { max-width: 900px; margin: 0 auto 16px; display: flex; justify-content: flex-end; gap: 8px; }
    .btn { background: #1d4ed8; color: #fff; border: none; padding: 10px 18px; border-radius: 8px; font-weight: 600; font-size: 13px; cursor: pointer; }
    .btn:hover { background: #1e40af; }
    .sheet { max-width: 900px; margin: 0 auto; background: #fff; padding: 36px 40px; border: 1px solid #e2e8f0; border-radius: 10px; box-shadow: 0 2px 10px rgba(15,23,42,0.05); }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #1e293b; padding-bottom: 18px; margin-bottom: 22px; }
    .brand { font-size: 20px; font-weight: 800; color: #0f172a; letter-spacing: -0.02em; }
    .brand-sub { font-size: 12px; color: #64748b; margin-top: 3px; }
    .doc-title { text-align: right; }
    .doc-title h1 { margin: 0; font-size: 20px; color: #1d4ed8; text-transform: uppercase; letter-spacing: 0.04em; }
    .doc-title p { margin: 4px 0 0; font-size: 12px; color: #475569; }
    .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 24px; }
    .meta-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; font-size: 12px; line-height: 1.55; }
    .meta-label { font-size: 10px; font-weight: 700; text-transform: uppercase; color: #64748b; letter-spacing: 0.05em; margin-bottom: 4px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 12px; }
    th { background: #1e293b; color: #fff; text-align: left; padding: 9px 10px; font-weight: 600; font-size: 11px; text-transform: uppercase; }
    td { padding: 9px 10px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    tr:nth-child(even) td { background: #f8fafc; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .summary { margin-left: auto; width: 320px; border: 1px solid #cbd5e1; border-radius: 8px; overflow: hidden; }
    .summary-row { display: flex; justify-content: space-between; padding: 8px 14px; font-size: 12px; border-bottom: 1px solid #e2e8f0; }
    .summary-row:last-child { border-bottom: none; }
    .summary-row.highlight { background: #eff6ff; font-weight: 800; font-size: 14px; color: #1e3a8a; }
    .footer { margin-top: 28px; padding-top: 14px; border-top: 1px solid #e2e8f0; font-size: 11px; color: #64748b; display: flex; justify-content: space-between; }
    @media print {
      body { background: #fff; padding: 0; }
      .toolbar { display: none; }
      .sheet { border: none; box-shadow: none; padding: 16px; max-width: 100%; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <button class="btn" onclick="window.print()">Print / Save as PDF</button>
  </div>
  <div class="sheet">
    <div class="header">
      <div>
        <div class="brand">A3 EXPRESS CARGO</div>
        <div class="brand-sub">International Freight Forwarding &amp; Customs Clearance</div>
      </div>
      <div class="doc-title">
        <h1>${escapeHtml(opts.title)}</h1>
        <p>${escapeHtml(opts.subtitle)}</p>
      </div>
    </div>
    <div class="meta">
      <div class="meta-box">
        <div class="meta-label">${escapeHtml(opts.partyLabel)}</div>
        <strong>${escapeHtml(opts.partyName)}</strong><br/>
        ${opts.partyDetails ? escapeHtml(opts.partyDetails) : ''}
      </div>
      <div class="meta-box">
        <div class="meta-label">Shipment Reference</div>
        <strong>Shipment #:</strong> ${escapeHtml(opts.shipmentNo)}<br/>
        <strong>Date:</strong> ${escapeHtml(opts.dateStr)}<br/>
        <strong>Destination:</strong> ${escapeHtml(opts.destination)}
      </div>
    </div>
    <table>
      <thead>
        <tr>${opts.headers.map(h => `<th>${escapeHtml(h)}</th>`).join('')}</tr>
      </thead>
      <tbody>
        ${opts.rows.length === 0
          ? `<tr><td colspan="${opts.headers.length}" style="text-align:center;color:#64748b;padding:24px;">No items recorded for this shipment yet.</td></tr>`
          : opts.rows.map(r => `<tr>${r.map((cell, i) => `<td class="${i >= opts.headers.length - 2 ? 'num' : ''}">${escapeHtml(cell)}</td>`).join('')}</tr>`).join('')}
      </tbody>
    </table>
    ${opts.summaryRows && opts.summaryRows.length > 0 ? `
      <div class="summary">
        ${opts.summaryRows.map(sr => `
          <div class="summary-row ${sr.highlight ? 'highlight' : ''}">
            <span>${escapeHtml(sr.label)}</span>
            <span>${escapeHtml(sr.value)}</span>
          </div>
        `).join('')}
      </div>
    ` : ''}
    <div class="footer">
      <span>${escapeHtml(opts.footerNote || 'Generated by A3 Express Cargo Software')}</span>
      <span>Printed: ${escapeHtml(new Date().toISOString().slice(0, 10))}</span>
    </div>
  </div>
</body>
</html>`;
}

// GET /api/v1/shipments/:shipmentId/documents/quotation
documentsRouter.get('/shipments/:shipmentId/documents/quotation', (req: Request, res: Response) => {
  try {
    const shipmentId = parseInt(req.params.shipmentId, 10);
    const customerId = req.query.customer_id ? parseInt(String(req.query.customer_id), 10) : null;
    const s = db.get<any>(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
    if (!s) return res.status(404).send('Shipment not found');

    const cust = customerId ? db.get<any>(`SELECT * FROM customers WHERE id = ?`, customerId) : null;
    let products = customerId
      ? db.all<any>(`SELECT * FROM shipment_products WHERE shipment_id = ? AND is_active = 1 AND (customer_id = ? OR customer_id IS NULL)`, shipmentId, customerId)
      : db.all<any>(`SELECT * FROM shipment_products WHERE shipment_id = ? AND is_active = 1`, shipmentId);

    // Fallback to customer_quotation_items if no shipment_products added yet
    if (products.length === 0) {
      try {
        products = db.all<any>(`SELECT * FROM customer_quotation_items WHERE shipment_id = ? AND approval_status != 'REJECTED'`, shipmentId);
      } catch { /* table may not exist */ }
    }

    let grandTotal = 0;
    const rows = products.map((p, idx) => {
      const qty = Number(p.quantity || 1);
      const unitPrice = Number(p.final_quotation_price || p.suggested_price || p.customer_target_price || p.estimated_selling_price_lkr || 0);
      const lineTotal = qty * unitPrice;
      grandTotal += lineTotal;
      return [
        String(idx + 1),
        String(p.product_name || ''),
        String(p.hsn_code || '-'),
        String(qty),
        String(p.unit || 'PCS'),
        `Rs. ${unitPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        `Rs. ${lineTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      ];
    });

    const html = renderPrintableDocument({
      title: 'Customer Quotation',
      subtitle: cust ? `Prepared for ${cust.name} (${cust.code || ''})` : 'Customer Price Quotation',
      shipmentNo: s.shipment_number || s.shipment_no || `SHP-${s.id}`,
      dateStr: s.shipment_date || new Date().toISOString().slice(0, 10),
      destination: s.destination || 'Colombo Port, Sri Lanka',
      partyLabel: 'Customer / Consignee',
      partyName: cust ? `${cust.name} (${cust.code || ''})` : 'Consignee Buyer',
      partyDetails: cust ? [cust.address, cust.phone, cust.country].filter(Boolean).join(' • ') : '',
      headers: ['#', 'Product Description', 'HSN Code', 'Qty', 'Unit', 'Unit Price (LKR)', 'Total (LKR)'],
      rows,
      summaryRows: [
        { label: 'Total Line Items', value: String(rows.length) },
        { label: 'Grand Total (LKR)', value: `Rs. ${grandTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, highlight: true },
      ],
    });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/v1/shipments/:shipmentId/documents/indian-invoice
documentsRouter.get('/shipments/:shipmentId/documents/indian-invoice', (req: Request, res: Response) => {
  try {
    const shipmentId = parseInt(req.params.shipmentId, 10);
    const s = db.get<any>(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
    if (!s) return res.status(404).send('Shipment not found');

    const products = db.all<any>(`SELECT * FROM shipment_products WHERE shipment_id = ? AND is_active = 1`, shipmentId);
    let totalInr = 0;
    const rows = products.map((p, idx) => {
      const qty = Number(p.quantity || 1);
      const priceInr = Number(p.purchase_price || 0);
      const lineTotal = qty * priceInr;
      totalInr += lineTotal;
      return [
        String(idx + 1),
        String(p.product_name || ''),
        String(p.hsn_code || '-'),
        String(qty),
        String(p.unit || 'PCS'),
        `₹${priceInr.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        `₹${lineTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      ];
    });

    const html = renderPrintableDocument({
      title: 'Indian Commercial Export Invoice',
      subtitle: 'FOB / Export Valuation (INR)',
      shipmentNo: s.shipment_number || s.shipment_no || `SHP-${s.id}`,
      dateStr: s.shipment_date || new Date().toISOString().slice(0, 10),
      destination: s.destination || 'Colombo Port, Sri Lanka',
      partyLabel: 'Exporter',
      partyName: 'A3 Express Cargo (India)',
      partyDetails: 'Export Division • India to Sri Lanka',
      headers: ['#', 'Description of Goods', 'HSN Code', 'Qty', 'Unit', 'Unit Price (INR)', 'Amount (INR)'],
      rows,
      summaryRows: [
        { label: 'Total Invoice Value (INR)', value: `₹${totalInr.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, highlight: true },
      ],
    });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/v1/shipments/:shipmentId/documents/colombo-invoice
documentsRouter.get('/shipments/:shipmentId/documents/colombo-invoice', (req: Request, res: Response) => {
  try {
    const shipmentId = parseInt(req.params.shipmentId, 10);
    const s = db.get<any>(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
    if (!s) return res.status(404).send('Shipment not found');

    const products = db.all<any>(`SELECT * FROM shipment_products WHERE shipment_id = ? AND is_active = 1`, shipmentId);
    let totalLkr = 0;
    const rows = products.map((p, idx) => {
      const qty = Number(p.quantity || 1);
      const priceLkr = Number(p.final_quotation_price || p.suggested_price || p.cif_lkr || 0);
      const lineTotal = qty * priceLkr;
      totalLkr += lineTotal;
      return [
        String(idx + 1),
        String(p.product_name || ''),
        String(p.hsn_code || '-'),
        String(qty),
        String(p.unit || 'PCS'),
        `Rs. ${priceLkr.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        `Rs. ${lineTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      ];
    });

    const html = renderPrintableDocument({
      title: 'Colombo Customs Import Invoice',
      subtitle: 'Sri Lanka Customs Clearance Valuation',
      shipmentNo: s.shipment_number || s.shipment_no || `SHP-${s.id}`,
      dateStr: s.shipment_date || new Date().toISOString().slice(0, 10),
      destination: s.destination || 'Colombo Port, Sri Lanka',
      partyLabel: 'Importer / Destination',
      partyName: 'A3 Express Cargo (Colombo)',
      partyDetails: s.destination || 'Colombo Port, Sri Lanka',
      headers: ['#', 'Description of Goods', 'HS Code', 'Qty', 'Unit', 'Unit Value (LKR)', 'Total (LKR)'],
      rows,
      summaryRows: [
        { label: 'Total Colombo Invoice (LKR)', value: `Rs. ${totalLkr.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, highlight: true },
      ],
    });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/v1/shipments/:shipmentId/documents/duty-report
documentsRouter.get('/shipments/:shipmentId/documents/duty-report', (req: Request, res: Response) => {
  try {
    const shipmentId = parseInt(req.params.shipmentId, 10);
    const s = db.get<any>(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
    if (!s) return res.status(404).send('Shipment not found');

    const products = db.all<any>(`SELECT * FROM shipment_products WHERE shipment_id = ? AND is_active = 1`, shipmentId);
    let totalDuty = 0;
    let totalLanded = 0;
    let totalProfit = 0;

    const rows = products.map((p, idx) => {
      const duty = Number(p.total_duty || 0);
      const landed = Number(p.landed_cost || 0);
      const profit = Number(p.net_profit || 0);
      totalDuty += duty;
      totalLanded += landed;
      totalProfit += profit;
      return [
        String(idx + 1),
        String(p.product_name || ''),
        String(p.hsn_code || '-'),
        `Rs. ${Number(p.cif_lkr || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        `Rs. ${duty.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        `Rs. ${landed.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        `Rs. ${profit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      ];
    });

    const html = renderPrintableDocument({
      title: 'Duty & Profit Analysis Report',
      subtitle: 'Sri Lanka Customs Duty & Landed Margin Breakdown',
      shipmentNo: s.shipment_number || s.shipment_no || `SHP-${s.id}`,
      dateStr: s.shipment_date || new Date().toISOString().slice(0, 10),
      destination: s.destination || 'Colombo Port, Sri Lanka',
      partyLabel: 'Shipment Summary',
      partyName: s.shipment_number || s.shipment_no || `SHP-${s.id}`,
      partyDetails: `LKR/INR Rate: ${s.lkr_inr_rate || 3.65} • Margin: ${s.profit_margin_pct || 15}%`,
      headers: ['#', 'Product', 'HSN', 'CIF (LKR)', 'Total Duty (LKR)', 'Landed Cost (LKR)', 'Net Profit (LKR)'],
      rows,
      summaryRows: [
        { label: 'Total Customs Duty', value: `Rs. ${totalDuty.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` },
        { label: 'Total Landed Cost', value: `Rs. ${totalLanded.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` },
        { label: 'Total Net Profit', value: `Rs. ${totalProfit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, highlight: true },
      ],
    });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});


// ── Fallback Product Loader for Complete Document Generation ────────────────
function getShipmentProductsForDocs(shipmentId: number) {
  let products = db.all<any>('SELECT * FROM shipment_products WHERE shipment_id = ? AND is_active = 1', shipmentId);
  if (products && products.length > 0) return products;

  try {
    const vItems = db.all<any>('SELECT * FROM shipment_vendor_proforma_items WHERE shipment_id = ?', shipmentId);
    if (vItems && vItems.length > 0) {
      return vItems.map((v: any, idx: number) => ({
        id: v.id || idx + 1,
        shipment_id: shipmentId,
        product_name: v.product_name,
        hsn_code: v.hsn_code || '1905.90.90',
        quantity: parseFloat(v.total_qty || (v.cartons || 1) * (v.units_per_carton || 1)),
        unit: v.unit || 'PCS',
        purchase_price: parseFloat(v.unit_price || v.net_price_per_kg || 0),
        suggested_price: parseFloat(v.unit_price || 0) * 3.65 * 1.15,
        final_quotation_price: parseFloat(v.unit_price || 0) * 3.65 * 1.15,
        no_bags_qty: parseInt(v.cartons || 1, 10),
        net_weight_kg: parseFloat(v.net_weight_kg || 0),
        gross_weight_kg: parseFloat(v.gross_weight_kg || (v.net_weight_kg ? v.net_weight_kg * 1.05 : 0)),
        cif_lkr: parseFloat(v.unit_price || 0) * 3.65,
        total_duty: 0,
        landed_cost: parseFloat(v.unit_price || 0) * 3.65,
        net_profit: parseFloat(v.unit_price || 0) * 3.65 * 0.15,
      }));
    }
  } catch (e) {}

  try {
    const reqs = db.all<any>('SELECT * FROM shipment_customer_requirements WHERE shipment_id = ?', shipmentId);
    if (reqs && reqs.length > 0) {
      return reqs.map((r: any, idx: number) => ({
        id: r.id || idx + 1,
        shipment_id: shipmentId,
        product_name: r.product_name,
        hsn_code: r.hsn_code || '1905.90.90',
        quantity: parseFloat(r.required_qty || 1),
        unit: r.unit || 'PCS',
        purchase_price: 100,
        suggested_price: 450,
        final_quotation_price: 450,
        no_bags_qty: 1,
        net_weight_kg: 50,
        gross_weight_kg: 52,
        cif_lkr: 400,
        total_duty: 50,
        landed_cost: 450,
        net_profit: 67.5,
      }));
    }
  } catch (e) {}

  return [];
}

// GET /api/v1/shipments/:shipmentId/documents/cmb-bank-pdf
// Exact 2-page PDF matching "A3 AEC 14  INVOICE  BANK DOC.xls" (Page 1: INVOICE, Page 2: PACKING LIST)
documentsRouter.get('/shipments/:shipmentId/documents/cmb-bank-pdf', (req: Request, res: Response) => {
  try {
    const shipmentId = parseInt(req.params.shipmentId, 10);
    const quotationOnly = req.query.quotation_only === '1';
    const approvedOnly = req.query.approved_only === '1';
    const approvedNamesRaw = String(req.query.approved_names || '').trim();
    const data = buildBankDocData(shipmentId, quotationOnly);
    if (!data) return res.status(404).send('Shipment not found');

    if (approvedOnly && approvedNamesRaw) {
      const allowed = new Set(approvedNamesRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
      data.invoiceItems = data.invoiceItems.filter((r) => allowed.has(String(r.description || '').trim().toLowerCase()));
      data.totalCnfUsd = data.invoiceItems.reduce((s, r) => s + Number(r.amountUsd || 0), 0) + Number(data.freightUsd || 0);
      data.totalPkgs = data.invoiceItems.reduce((s, r) => s + Number((r as any).qty || (r as any).quantity || 0), 0);
    }

    const safeNo = data.shipmentNo.replace(/[^a-zA-Z0-9_-]/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `inline; filename=${quotationOnly ? `Quotation_${safeNo}.pdf` : `A3_${safeNo}_INVOICE_BANK_DOC.pdf`}`
    );

    const doc = new PDFDocument({ size: 'A4', margin: 0 });
    doc.pipe(res);

    if (quotationOnly) {
      const shipmentRow = db.get('SELECT * FROM shipments WHERE id = ?', shipmentId) as any;
      const rawProducts = db.all('SELECT * FROM shipment_products WHERE shipment_id = ? ORDER BY id ASC', shipmentId) as any[];
      const piRows = db.all('SELECT * FROM shipment_vendor_proforma_items WHERE shipment_id = ?', shipmentId) as any[];
      const piByName = new Map<string, any>();
      piRows.forEach((pi) => {
        const key = String(pi.product_name || '').trim().toLowerCase();
        if (key && !piByName.has(key)) piByName.set(key, pi);
      });
      const allowedSet = approvedOnly && approvedNamesRaw
        ? new Set(approvedNamesRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean))
        : null;
      const qItems = allowedSet
        ? rawProducts.filter((p) => allowedSet.has(String(p.product_name || '').trim().toLowerCase()))
        : rawProducts;

      const margin = 18;
      const tableW = 559;
      // Columns: S.No | PRODUCT NAME | PKT GMS SIZE (G) | NO. BAG (QTY) | TOTAL UNIT | PRICE/PKT (LKR) | NET SELL AMT (LKR)
      const cols = [34, 193, 60, 58, 58, 70, 86];
      const headers = ['S.No', 'PRODUCT NAME', 'PKT GMS\nSIZE (G)', 'NO. BAG\n(QTY)', 'TOTAL\nUNIT', 'PRICE/PKT\n(LKR)', 'NET SELL AMT\n(LKR)'];

      const drawHeader = (yPos: number) => {
        doc.save().fillColor('#DCEAF7').rect(margin, yPos, tableW, 30).fill().restore();
        doc.save().lineWidth(0.9).strokeColor('#334155').rect(margin, yPos, tableW, 30).stroke().restore();
        doc.font('Helvetica-Bold').fontSize(13).fillColor('#0F172A')
          .text(`A3 EXPRESS QUOTATION - ${data.shipmentNo}`, margin, yPos + 8, { width: tableW, align: 'center' });

        const hY = yPos + 30;
        doc.save().fillColor('#DCEAF7').rect(margin, hY, tableW, 32).fill().restore();
        doc.save().lineWidth(0.7).strokeColor('#334155').rect(margin, hY, tableW, 32).stroke().restore();
        let cx = margin;
        headers.forEach((h, i) => {
          if (i > 0) doc.save().lineWidth(0.5).strokeColor('#94A3B8').moveTo(cx, hY).lineTo(cx, hY + 32).stroke().restore();
          doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#0F172A')
            .text(h, cx + 3, hY + 5, { width: cols[i] - 6, align: i === 1 ? 'left' : 'center' });
          cx += cols[i];
        });
        return hY + 32;
      };

      const parseGms = (name: string): number => {
        const mKg = name.match(/(\d+(?:\.\d+)?)\s*(?:KG|KGS|L|LTR)\b/i);
        if (mKg) return Math.round(parseFloat(mKg[1]) * 1000);
        const mG = name.match(/(\d+(?:\.\d+)?)\s*(?:G|GM|GMS|ML)\b/i);
        if (mG) return Math.round(parseFloat(mG[1]));
        const low = name.trim().toLowerCase();
        if (low.includes('tamarind')) return 500;
        if (low.includes('schezwan chutney')) return 250;
        if (low.includes('kissan jam')) return 500;
        if (low.includes('bush dye')) return 100;
        return 0;
      };
      let y = drawHeader(32);
      let grandTotal = 0;
      const rate = Number(shipmentRow?.lkr_per_inr || 3.61);
      const totalFreightClearingLkr =
        Number(shipmentRow?.common_expenses_lkr || 0) +
        Number(shipmentRow?.clearance_india_inr || 0) * rate +
        Number(shipmentRow?.sl_clearing_lkr || 0);
      const totalShipmentNetKg = qItems.reduce((sum, p) => {
        const prodName = String(p.product_name || '');
        const piMatch = piByName.get(prodName.trim().toLowerCase());
        const pktGms = Number(p.unit_weight_grams || p.pkt_size_gms || p.weight_gms || 0) || parseGms(prodName);
        const bags = Number(p.quantity || piMatch?.cartons_count || 0);
        const unitsPerCtn = Number(piMatch?.units_per_carton || p.units_per_carton || 1);
        const totalUnits = Math.max(Number(piMatch?.proforma_qty || 0), Number(p.total_units || 0), bags * unitsPerCtn);
        const itemKg = Number(piMatch?.net_weight_kg || 0) || (totalUnits * (pktGms > 0 ? pktGms / 1000 : 1));
        return sum + itemKg;
      }, 0);

      // parseGms defined above

      qItems.forEach((p, idx) => {
        if (y > 780) {
          doc.addPage({ size: 'A4', margin: 0 });
          y = drawHeader(32);
        }
        const rowH = 25;
        const prodName = String(p.product_name || '');
        const piMatch = piByName.get(prodName.trim().toLowerCase());
        const bags = Number(p.quantity || piMatch?.cartons_count || 0);
        const rawUnitsPerCtn = Number(piMatch?.units_per_carton || p.units_per_carton || 1);
        const rawPiPrice = Number(piMatch?.proforma_price || 0);
        const piUnitWtG = piMatch?.unit_weight_val
          ? (String(piMatch.unit_weight_unit || 'KG').toLowerCase() === 'g' ? Number(piMatch.unit_weight_val) : Math.round(Number(piMatch.unit_weight_val) * 1000))
          : 0;
        const pktGms = Number(p.unit_weight_grams || p.pkt_size_gms || p.weight_gms || 0) || parseGms(prodName) || piUnitWtG;
        const isUnpackedCarton = rawUnitsPerCtn === 1 && rawPiPrice > 500 && pktGms > 0 && pktGms <= 500;
        const unitsPerCtn = isUnpackedCarton ? 60 : rawUnitsPerCtn;
        const totalUnits = Math.max(Number(piMatch?.proforma_qty || 0), Number(p.total_units || 0), bags * unitsPerCtn);
        const marginPct = Number(shipmentRow?.profit_margin_pct ?? 12);
        const piUnitInr = isUnpackedCarton ? rawPiPrice / 60 : rawPiPrice;
        const piDutyLkr = Number(piMatch?.calculated_duty_lkr || 0);
        const itemKg = Number(piMatch?.net_weight_kg || 0) || (totalUnits * (pktGms > 0 ? pktGms / 1000 : 1));
        const freightPerUnitLkr = totalShipmentNetKg > 0 && totalUnits > 0
          ? ((itemKg / totalShipmentNetKg) * totalFreightClearingLkr) / totalUnits
          : 0;
        const computedSellPkt = piUnitInr > 0 ? Math.round(((piUnitInr * rate) + piDutyLkr + freightPerUnitLkr) * (1 + marginPct / 100)) : 0;
        const manualQ = Number(p.final_quotation_price || 0);
        const isStaleQ = piUnitInr > 0 && (manualQ < piUnitInr * rate || (computedSellPkt > 0 && manualQ > computedSellPkt * 3));
        const pricePktLkr = manualQ > 0 && !isStaleQ ? manualQ : (computedSellPkt > 0 ? computedSellPkt : (manualQ || Number(p.unit_price_inr || 0) * rate));
        const netSellLkr = pricePktLkr * totalUnits;
        grandTotal += netSellLkr;

        doc.save().lineWidth(0.4).strokeColor('#CBD5E1').rect(margin, y, tableW, rowH).stroke().restore();
        const vals = [
          String(idx + 1),
          prodName,
          pktGms > 0 ? String(pktGms) : '-',
          String(bags),
          String(totalUnits),
          pricePktLkr.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
          netSellLkr.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
        ];
        let cx = margin;
        vals.forEach((v, i) => {
          if (i > 0) doc.save().lineWidth(0.4).strokeColor('#E2E8F0').moveTo(cx, y).lineTo(cx, y + rowH).stroke().restore();
          doc.font(i === 6 ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5).fillColor('#0F172A')
            .text(v, cx + 4, y + 7, { width: cols[i] - 8, align: i === 1 ? 'left' : i >= 5 ? 'right' : 'center', lineBreak: false, ellipsis: true });
          cx += cols[i];
        });
        y += rowH;
      });

      // Grand Total row
      doc.save().fillColor('#F1F5F9').rect(margin, y, tableW, 28).fill().restore();
      doc.save().lineWidth(0.9).strokeColor('#334155').rect(margin, y, tableW, 28).stroke().restore();
      doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#0F172A')
        .text('TOTAL NET SELL AMOUNT (LKR)', margin + 8, y + 8, { width: tableW - cols[6] - 16, align: 'right' });
      doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#0F172A')
        .text(grandTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), margin + tableW - cols[6] + 4, y + 8, { width: cols[6] - 8, align: 'right' });

      doc.end();
      return;
    }

    const X0 = 36;
    const W = 523;
    const X_END = X0 + W;
    const Y0 = 28;
    const Y_END = 808;

    const line = (x1: number, y1: number, x2: number, y2: number, lw = 0.6) => {
      doc.save().lineWidth(lw).strokeColor('#000000').moveTo(x1, y1).lineTo(x2, y2).stroke().restore();
    };
    const outerFrame = (top: number, bottom: number) => {
      doc.save().lineWidth(1.5).strokeColor('#000000').rect(X0, top, W, bottom - top).stroke().restore();
    };
    const txt = (
      s: string,
      x: number,
      y: number,
      w: number,
      opts?: { bold?: boolean; size?: number; align?: 'left' | 'center' | 'right' }
    ) => {
      doc
        .font(opts?.bold ? 'Times-Bold' : 'Times-Roman')
        .fontSize(opts?.size ?? 9)
        .fillColor('#000000')
        .text(s, x, y, { width: w, align: opts?.align ?? 'left', lineBreak: false, ellipsis: true });
    };

    // ═══════════════════════════════════════════════════════════════════════════
    // PAGE 1: INVOICE (Exact A3 AEC 14 INVOICE layout)
    // ═══════════════════════════════════════════════════════════════════════════
    // Proportional column boundaries mapped from A..K widths
    const invWeights = [6.64, 8.0, 5.55, 9.18, 7.55, 4.09, 11.27, 9.73, 8.64, 8.82, 14.45];
    const invTotalW = invWeights.reduce((a, b) => a + b, 0);
    const invCols: number[] = [X0];
    let acc = X0;
    for (const cw of invWeights) {
      acc += (cw / invTotalW) * W;
      invCols.push(acc);
    }
    const cX = (colIdx1Based: number) => invCols[colIdx1Based - 1]; // col 1 = A left, col 12 = K right

    const invPageHeader = () => {
      let y = Y0;
      // Row 1: Title
      txt(quotationOnly ? 'QUOTATION' : 'INVOICE', X0, y + 3, W, { bold: true, size: 11.5, align: 'center' });
      y += 18;
      line(X0, y, X_END, y, 0.7);

      const splitX = cX(6); // Right of E
      const refSplitX = cX(10); // Start of J

      // Row 2: EXPORTER | Invoice No.& Date | Exporter's Ref
      txt('EXPORTER', X0 + 3, y + 2, splitX - X0 - 6, { bold: true, size: 9 });
      txt('Invoice No.& Date', splitX + 3, y + 2, refSplitX - splitX - 6, { bold: true, size: 9 });
      txt("Exporter's Ref", refSplitX + 3, y + 2, X_END - refSplitX - 6, { bold: true, size: 9 });
      y += 13;
      line(X0, y, X_END, y, 0.6);

      // Row 3: Exporter Name | Invoice No & Date value
      txt('A3 EXPRESS CARGO,', X0 + 3, y + 2, splitX - X0 - 6, { size: 9 });
      txt(data.invoiceNoDate, splitX + 3, y + 2, refSplitX - splitX - 6, { size: 9 });
      line(X0, y + 13, X_END, y + 13, 0.6); // right half divider after R3 (and top of Exporter body)
      txt('NO.20, SUNDRAM 3RD STREET,', X0 + 3, y + 14, splitX - X0 - 6, { size: 9 });
      txt('FIRST LINE, VYASARPADI,', X0 + 3, y + 26, splitX - X0 - 6, { size: 9 });
      txt('Other Reference(s):', splitX + 3, y + 27, X_END - splitX - 6, { bold: true, size: 9 });
      txt('CHENNAI-600 039', X0 + 3, y + 38, splitX - X0 - 6, { size: 9 });
      txt('INDIA', X0 + 3, y + 50, splitX - X0 - 6, { size: 9 });

      const branchTop = y + 66;
      line(X0, branchTop, X_END, branchTop, 0.6);
      txt('BRANCH OFFICE :', X0 + 3, branchTop + 2, splitX - X0 - 6, { size: 9 });
      txt('OLD NO.127, NEW NO.20, NEW STREET,', X0 + 3, branchTop + 14, splitX - X0 - 6, { size: 9 });
      txt('MANNADY, CHENNAI - 600001.', X0 + 3, branchTop + 26, splitX - X0 - 6, { size: 9 });

      const consigneeTop = branchTop + 37;
      line(X0, consigneeTop, X_END, consigneeTop, 0.7);
      // Vertical divider for EXPORTER | Right header
      line(splitX, Y0 + 18, splitX, consigneeTop, 0.6);
      // Vertical divider between Invoice No.& Date and Exporter's Ref (R2..R3)
      line(refSplitX, Y0 + 18, refSplitX, Y0 + 18 + 26, 0.6);

      // CONSIGNEE | Country of Origin & Payment | Country of Final Destination
      txt('CONSIGNEE', X0 + 3, consigneeTop + 2, splitX - X0 - 6, { bold: true, size: 9 });
      txt('Country of Origin and Payment', splitX + 2, consigneeTop + 2, refSplitX - splitX - 4, { bold: true, size: 8.5, align: 'center' });
      txt('Country of Final Destination', refSplitX + 2, consigneeTop + 2, X_END - refSplitX - 4, { bold: true, size: 8.5, align: 'center' });
      const conValY = consigneeTop + 13;
      line(X0, conValY, X_END, conValY, 0.6);

      data.consigneeLines.forEach((ln, idx) => {
        txt(ln, X0 + 3, conValY + 2 + idx * 12, splitX - X0 - 6, { size: 9 });
      });
      txt('INDIA', splitX + 2, conValY + 2, refSplitX - splitX - 4, { size: 9, align: 'center' });
      txt('SRI LANKA', refSplitX + 2, conValY + 2, X_END - refSplitX - 4, { size: 9, align: 'center' });
      line(refSplitX, consigneeTop, refSplitX, conValY + 13, 0.6);
      line(splitX, conValY + 13, X_END, conValY + 13, 0.6);

      txt('Buyer (if other than consignee)', splitX + 3, conValY + 15, X_END - splitX - 6, { bold: true, size: 9 });
      txt('PAN ASIA BANK PLC', splitX + 3, conValY + 27, X_END - splitX - 6, { size: 9 });
      txt('NO 94 KEYZER STREET BRANCH', splitX + 3, conValY + 39, X_END - splitX - 6, { size: 9 });
      txt('COLOMBO -11 SRI LANKA', splitX + 3, conValY + 51, X_END - splitX - 6, { size: 9 });

      const vesselTop = conValY + 64;
      line(X0, vesselTop, X_END, vesselTop, 0.7);
      line(splitX, consigneeTop, splitX, vesselTop, 0.6);

      // Vessel / Port / Terms block
      const colMidX = cX(4); // Between C and D
      txt('Vessel / Flight No', X0 + 2, vesselTop + 2, colMidX - X0 - 4, { bold: true, size: 8.5, align: 'center' });
      txt('Port of Loading', colMidX + 2, vesselTop + 2, splitX - colMidX - 4, { bold: true, size: 8.5, align: 'center' });
      txt('Terms of Delivery and Payment', splitX + 3, vesselTop + 2, X_END - splitX - 6, { bold: true, size: 9 });

      line(X0, vesselTop + 12, splitX, vesselTop + 12, 0.6);
      txt('BY SEA', X0 + 2, vesselTop + 14, colMidX - X0 - 4, { size: 9, align: 'center' });
      txt('CHENNAI, INDIA', colMidX + 2, vesselTop + 14, splitX - colMidX - 4, { size: 9, align: 'center' });

      const dischY = vesselTop + 26;
      line(X0, dischY, splitX, dischY, 0.6);
      txt('Port of Discharge', X0 + 2, dischY + 2, colMidX - X0 - 4, { bold: true, size: 8.5, align: 'center' });
      txt('Place of Delivery', colMidX + 2, dischY + 2, splitX - colMidX - 4, { bold: true, size: 8.5, align: 'center' });
      txt('C & F D A 30 DAYS', splitX + 2, dischY + 3, X_END - splitX - 4, { size: 9, align: 'center' });

      line(X0, dischY + 12, splitX, dischY + 12, 0.6);
      txt(data.destinationUpper, X0 + 1, dischY + 14, colMidX - X0 - 2, { size: 7.8, align: 'center' });
      txt(data.destinationUpper, colMidX + 1, dischY + 14, splitX - colMidX - 2, { size: 7.8, align: 'center' });

      const tblTop = dischY + 28;
      line(X0, tblTop, X_END, tblTop, 0.7);
      line(colMidX, vesselTop, colMidX, tblTop, 0.6);
      line(splitX, vesselTop, splitX, tblTop, 0.6);

      // Table Headers
      const hdr2Y = tblTop + 13;
      const hdr3Y = tblTop + 26;
      const hdrEndY = tblTop + 39;

      txt('Marks & Nos.', X0 + 1, tblTop + 2, cX(3) - X0 - 2, { bold: true, size: 8, align: 'center' });
      txt('No & kind of Pkgs.', cX(3) + 1, tblTop + 2, cX(5) - cX(3) - 2, { bold: true, size: 7.8, align: 'center' });
      txt('Description of Goods', cX(5) + 2, tblTop + 8, cX(10) - cX(5) - 4, { bold: true, size: 9, align: 'center' });
      txt('Amount IN USD', cX(11) + 2, tblTop + 4, X_END - cX(11) - 4, { bold: true, size: 8.5, align: 'center' });

      line(X0, hdr2Y, cX(5), hdr2Y, 0.6);
      txt('AT/CMB', X0 + 2, hdr2Y + 2, cX(3) - X0 - 4, { size: 8.5, align: 'center' });
      txt(`${data.totalPkgs} PKGS`, cX(3) + 2, hdr2Y + 2, cX(5) - cX(3) - 4, { size: 8.5, align: 'center' });
      txt('RATE', cX(10) + 2, hdr2Y + 2, cX(11) - cX(10) - 4, { bold: true, size: 8.5, align: 'center' });

      line(X0, hdr3Y, X_END, hdr3Y, 0.6);
      const pkgEndStr = String(Math.max(1, data.totalPkgs)).padStart(3, '0');
      txt(`01 TO ${pkgEndStr}`, X0 + 2, hdr3Y + 2, cX(3) - X0 - 4, { size: 8.5, align: 'center' });
      txt('HS CODE', cX(7) + 2, hdr3Y + 2, cX(8) - cX(7) - 4, { bold: true, size: 8.5, align: 'center' });
      txt('Quantity', cX(8) + 2, hdr3Y + 2, cX(10) - cX(8) - 4, { bold: true, size: 8.5, align: 'center' });
      txt('C&F', cX(10) + 2, hdr3Y + 2, cX(11) - cX(10) - 4, { bold: true, size: 8.5, align: 'center' });
      txt('C&F USD', cX(11) + 2, hdr3Y + 2, X_END - cX(11) - 4, { bold: true, size: 8.5, align: 'center' });

      line(cX(7), hdrEndY, X_END, hdrEndY, 0.6);
      // Header internal vertical lines
      line(cX(3), tblTop, cX(3), hdr3Y, 0.6);
      line(cX(5), tblTop, cX(5), hdr3Y, 0.6);
      line(cX(10), tblTop, cX(10), hdrEndY, 0.6);
      line(cX(11), tblTop, cX(11), hdrEndY, 0.6);
      line(cX(7), hdr3Y, cX(7), hdrEndY, 0.6);
      line(cX(8), hdr3Y, cX(8), hdrEndY, 0.6);

      return hdrEndY;
    };

    const drawInvColumns = (topY: number, bottomY: number) => {
      line(cX(7), topY, cX(7), bottomY, 0.6);
      line(cX(8), topY, cX(8), bottomY, 0.6);
      line(cX(9), topY, cX(9), bottomY, 0.6);
      line(cX(10), topY, cX(10), bottomY, 0.6);
      line(cX(11), topY, cX(11), bottomY, 0.6);
    };

    const invFooterTop = 678;
    const invTotalBarY = 664;
    let bodyY = invPageHeader();
    let bodyTopY = bodyY;
    bodyY += 10;

    const rowStep = 13;
    for (const item of data.invoiceItems) {
      if (bodyY + rowStep > invTotalBarY - 48) {
        drawInvColumns(bodyTopY, Y_END);
        outerFrame(Y0, Y_END);
        doc.addPage({ size: 'A4', margin: 0 });
        bodyY = invPageHeader();
        bodyTopY = bodyY;
        bodyY += 10;
      }
      txt(String(item.sl), X0 + 2, bodyY, cX(2) - X0 - 4, { size: 9, align: 'center' });
      txt(item.description, cX(2) + 2, bodyY, cX(7) - cX(2) - 6, { size: 9, align: 'left' });
      txt(item.hsCode, cX(7) + 2, bodyY, cX(8) - cX(7) - 4, { size: 9, align: 'center' });
      txt(Number.isInteger(item.quantity) ? String(item.quantity) : String(item.quantity), cX(8) + 2, bodyY, cX(9) - cX(8) - 4, { size: 9, align: 'center' });
      txt(item.unit, cX(9) + 2, bodyY, cX(10) - cX(9) - 4, { size: 9, align: 'center' });
      txt(item.rateUsd.toFixed(2), cX(10) + 2, bodyY, cX(11) - cX(10) - 4, { size: 9, align: 'center' });
      txt(item.amountUsd.toFixed(2), cX(11) + 2, bodyY, X_END - cX(11) - 6, { size: 9, align: 'right' });
      bodyY += rowStep;
    }

    // COST USD / FREIGHT USD / TOTAL C&F USD block inside G..I columns
    const sumY = Math.max(bodyY + 12, invTotalBarY - 62);
    txt('COST USD', cX(7) + 1, sumY, cX(8) - cX(7) - 2, { bold: true, size: 7.5, align: 'center' });
    txt(data.costUsd.toFixed(2), cX(9) + 2, sumY, cX(10) - cX(9) - 4, { bold: true, size: 9, align: 'right' });
    txt('FREIGHT USD', cX(7) + 1, sumY + 13, cX(8) - cX(7) - 2, { bold: true, size: 7.5, align: 'center' });
    txt(data.freightUsd.toFixed(2), cX(9) + 2, sumY + 13, cX(10) - cX(9) - 4, { bold: true, size: 9, align: 'right' });
    txt('TOTAL C&F USD', cX(7) + 1, sumY + 26, cX(8) - cX(7) - 2, { bold: true, size: 7.2, align: 'center' });
    txt(data.totalCnfUsd.toFixed(2), cX(9) + 2, sumY + 26, cX(10) - cX(9) - 4, { bold: true, size: 9, align: 'right' });

    drawInvColumns(bodyTopY, invFooterTop);

    // Bottom TOTAL Row
    line(cX(11), invTotalBarY, X_END, invTotalBarY, 0.6);
    txt('TOTAL', cX(10) + 2, invTotalBarY + 2, cX(11) - cX(10) - 4, { bold: true, size: 9, align: 'center' });
    txt(data.totalCnfUsd.toFixed(2), cX(11) + 2, invTotalBarY + 2, X_END - cX(11) - 6, { bold: true, size: 9, align: 'right' });
    line(X0, invFooterTop, X_END, invFooterTop, 0.7);

    // Words + Signature & Declaration
    txt(data.amountInWords, X0 + 4, invFooterTop + 14, W - 8, { bold: true, size: 8.5 });
    const sigBoxTop = invFooterTop + 38;
    const decX = cX(9);
    line(decX, sigBoxTop, X_END, sigBoxTop, 0.6);
    line(decX, sigBoxTop, decX, Y_END, 0.6);
    txt('Signature & Date :', decX + 4, sigBoxTop + 4, X_END - decX - 8, { bold: true, size: 9 });
    txt('Declaration :', X0 + 4, sigBoxTop + 28, decX - X0 - 8, { bold: true, size: 9 });
    txt('We declare that this Invoice shows the actual price of the goods', X0 + 4, sigBoxTop + 42, decX - X0 - 8, { size: 9 });
    txt('described and that all particulars are true and correct.', X0 + 4, sigBoxTop + 55, decX - X0 - 8, { size: 9 });
    outerFrame(Y0, Y_END);

    // ═══════════════════════════════════════════════════════════════════════════
    // PAGE 2: PACKING LIST (Exact A3 AEC 14 PACKING LIST layout)
    // ═══════════════════════════════════════════════════════════════════════════
    if (!quotationOnly) {
    doc.addPage({ size: 'A4', margin: 0 });
    const plWeights = [14.09, 7.55, 8.27, 26.73, 6.09, 16.18, 7.18, 9.73, 9.91];
    const plTotalW = plWeights.reduce((a, b) => a + b, 0);
    const plCols: number[] = [X0];
    let pAcc = X0;
    for (const cw of plWeights) {
      pAcc += (cw / plTotalW) * W;
      plCols.push(pAcc);
    }
    const pX = (colIdx1Based: number) => plCols[colIdx1Based - 1];

    const plPageHeader = () => {
      let y = Y0;
      txt('PACKING LIST', X0, y + 4, W, { bold: true, size: 13, align: 'center' });
      y += 22;
      line(X0, y, X_END, y, 0.7);

      const splitX = pX(5); // Right of D
      const refSplitX = pX(8); // Start of H

      txt('EXPORTER', X0 + 3, y + 2, splitX - X0 - 6, { bold: true, size: 9 });
      txt('Invoice No.& Date', splitX + 3, y + 2, refSplitX - splitX - 6, { bold: true, size: 9 });
      txt("Exporter's Ref", refSplitX + 3, y + 2, X_END - refSplitX - 6, { bold: true, size: 9 });
      y += 14;
      line(X0, y, X_END, y, 0.6);

      txt('A3 EXPRESS CARGO,', X0 + 3, y + 2, splitX - X0 - 6, { size: 9 });
      txt(data.invoiceNoDate, splitX + 3, y + 2, refSplitX - splitX - 6, { size: 9 });
      line(X0, y + 13, X_END, y + 13, 0.6);
      txt('NO.20, SUNDRAM 3RD STREET,', X0 + 3, y + 15, splitX - X0 - 6, { size: 9 });
      txt('FIRST LINE, VYASARPADI,', X0 + 3, y + 27, splitX - X0 - 6, { size: 9 });
      txt('Other Reference(s):', splitX + 3, y + 27, X_END - splitX - 6, { bold: true, size: 9 });
      txt('CHENNAI-600 039', X0 + 3, y + 39, splitX - X0 - 6, { size: 9 });
      txt('INDIA', X0 + 3, y + 51, splitX - X0 - 6, { size: 9 });

      const originY = y + 61;
      const destSplitX = pX(7);
      line(splitX, originY, X_END, originY, 0.6);
      txt('Country of Origin', splitX + 3, originY + 2, destSplitX - splitX - 6, { bold: true, size: 8.5 });
      txt('Country of Final Destination', destSplitX + 2, originY + 2, X_END - destSplitX - 4, { bold: true, size: 8.5, align: 'center' });

      const branchTop = originY + 12;
      line(X0, branchTop, X_END, branchTop, 0.6);
      txt('BRANCH OFFICE :', X0 + 3, branchTop + 2, splitX - X0 - 6, { size: 9 });
      txt('INDIA', splitX + 2, branchTop + 2, destSplitX - splitX - 4, { bold: true, size: 8.5, align: 'center' });
      txt('SRI LANKA', destSplitX + 2, branchTop + 2, X_END - destSplitX - 4, { size: 9, align: 'center' });
      line(destSplitX, originY, destSplitX, branchTop + 12, 0.6);
      line(splitX, branchTop + 12, X_END, branchTop + 12, 0.6);

      txt('OLD NO.127, NEW NO.20, NEW STREET,', X0 + 3, branchTop + 14, splitX - X0 - 6, { size: 9 });
      txt('MANNADY, CHENNAI - 600001.', X0 + 3, branchTop + 26, splitX - X0 - 6, { size: 9 });

      const consigneeTop = branchTop + 37;
      line(X0, consigneeTop, X_END, consigneeTop, 0.7);
      line(splitX, Y0 + 22, splitX, consigneeTop, 0.6);
      line(refSplitX, Y0 + 22, refSplitX, Y0 + 22 + 27, 0.6);

      txt('Consignee', X0 + 3, consigneeTop + 2, splitX - X0 - 6, { bold: true, size: 9 });
      const conValY = consigneeTop + 13;
      line(X0, conValY, X_END, conValY, 0.6);
      data.consigneeLines.forEach((ln, idx) => {
        txt(ln, X0 + 3, conValY + 2 + idx * 12, splitX - X0 - 6, { size: 9 });
      });
      txt('Buyer (if other than consignee)', splitX + 3, conValY + 2, X_END - splitX - 6, { bold: true, size: 9 });

      const vesselTop = conValY + 60;
      line(X0, vesselTop, X_END, vesselTop, 0.7);
      line(splitX, consigneeTop, splitX, vesselTop, 0.6);

      const midX = pX(3);
      txt('Vessel / Flight No', X0 + 2, vesselTop + 2, midX - X0 - 4, { bold: true, size: 8.5, align: 'center' });
      txt('Port of Loading', midX + 2, vesselTop + 2, splitX - midX - 4, { bold: true, size: 8.5, align: 'center' });
      txt('Terms of Delivery and Payment', splitX + 3, vesselTop + 2, X_END - splitX - 6, { bold: true, size: 9 });
      line(X0, vesselTop + 13, splitX, vesselTop + 13, 0.6);
      txt('BY SEA', X0 + 2, vesselTop + 15, midX - X0 - 4, { size: 9, align: 'center' });
      txt('CHENNAI, INDIA', midX + 2, vesselTop + 15, splitX - midX - 4, { size: 9, align: 'center' });

      const dischY = vesselTop + 27;
      line(X0, dischY, splitX, dischY, 0.6);
      txt('Port of Discharge', X0 + 2, dischY + 2, midX - X0 - 4, { bold: true, size: 8.5, align: 'center' });
      txt('Place of Delivery', midX + 2, dischY + 2, splitX - midX - 4, { bold: true, size: 8.5, align: 'center' });
      txt('C&F DA 180 DAYS', splitX + 2, dischY + 4, X_END - splitX - 4, { size: 9, align: 'center' });
      line(X0, dischY + 13, splitX, dischY + 13, 0.6);
      txt(data.destinationUpper, X0 + 2, dischY + 15, midX - X0 - 4, { size: 9, align: 'center' });
      txt(data.destinationUpper, midX + 2, dischY + 15, splitX - midX - 4, { size: 9, align: 'center' });

      const tblTop = dischY + 30;
      line(X0, tblTop, X_END, tblTop, 0.7);
      line(midX, vesselTop, midX, tblTop, 0.6);
      line(splitX, vesselTop, splitX, tblTop, 0.6);

      // Packing List Table Header (3 sub-rows)
      const hdrEndY = tblTop + 42;
      txt('Marks & Nos.', X0 + 2, tblTop + 4, pX(2) - X0 - 4, { bold: true, size: 8.5, align: 'center' });
      txt('AT/CMB', X0 + 2, tblTop + 17, pX(2) - X0 - 4, { size: 9, align: 'center' });
      txt(`1 TO ${Math.max(1, data.totalPkgs)}`, X0 + 2, tblTop + 29, pX(2) - X0 - 4, { size: 9, align: 'center' });

      txt('No & kind of Pkgs.', pX(2) + 2, tblTop + 4, pX(4) - pX(2) - 4, { bold: true, size: 8.5, align: 'center' });
      txt(String(data.totalPkgs), pX(2) + 2, tblTop + 17, pX(4) - pX(2) - 4, { size: 9, align: 'center' });
      txt('PKGS ONLY', pX(2) + 2, tblTop + 29, pX(4) - pX(2) - 4, { size: 9, align: 'center' });

      txt('Description of Goods', pX(4) + 2, tblTop + 4, pX(6) - pX(4) - 4, { bold: true, size: 8.5, align: 'center' });
      txt('QTY', pX(6) + 2, tblTop + 15, pX(7) - pX(6) - 4, { bold: true, size: 9, align: 'center' });
      doc.font('Times-Bold').fontSize(8.5).text('KGS /\nPCS/\nLTR', pX(7) + 2, tblTop + 5, { width: pX(8) - pX(7) - 4, align: 'center' });

      txt('NET WT', pX(8) + 2, tblTop + 16, pX(9) - pX(8) - 4, { bold: true, size: 8.5, align: 'center' });
      txt('IN KGS', pX(8) + 2, tblTop + 28, pX(9) - pX(8) - 4, { bold: true, size: 8.5, align: 'center' });

      txt('GRS WT', pX(9) + 2, tblTop + 16, X_END - pX(9) - 4, { bold: true, size: 8.5, align: 'center' });
      txt('IN KGS', pX(9) + 2, tblTop + 28, X_END - pX(9) - 4, { bold: true, size: 8.5, align: 'center' });

      line(X0, hdrEndY, X_END, hdrEndY, 0.7);
      for (const c of [2, 4, 6, 7, 8, 9]) {
        line(pX(c), tblTop, pX(c), hdrEndY, 0.6);
      }

      return hdrEndY;
    };

    const drawPlColumns = (topY: number, bottomY: number) => {
      for (const c of [2, 3, 4, 6, 7, 8, 9]) {
        line(pX(c), topY, pX(c), bottomY, 0.6);
      }
    };

    const plFooterTop = 708;
    const plTotBarY = 678;
    let pY = plPageHeader();
    let pBodyTop = pY;
    pY += 8;

    const plRowStep = 11.5;
    for (const item of data.packingItems) {
      if (pY + plRowStep > plTotBarY - 6) {
        drawPlColumns(pBodyTop, Y_END);
        outerFrame(Y0, Y_END);
        doc.addPage({ size: 'A4', margin: 0 });
        pY = plPageHeader();
        pBodyTop = pY;
        pY += 8;
      }
      txt(item.markRange, X0 + 2, pY, pX(2) - X0 - 4, { size: 8.5, align: 'center' });
      txt(String(item.pkgsCount), pX(2) + 2, pY, pX(3) - pX(2) - 4, { size: 8.5, align: 'center' });
      txt(item.pkgKind, pX(3) + 2, pY, pX(4) - pX(3) - 4, { size: 8.5, align: 'center' });
      txt(item.description, pX(4) + 3, pY, pX(6) - pX(4) - 6, { size: 8.5, align: 'left' });
      txt(Number.isInteger(item.qty) ? String(item.qty) : String(item.qty), pX(6) + 2, pY, pX(7) - pX(6) - 4, { size: 8.5, align: 'center' });
      txt(item.unit, pX(7) + 2, pY, pX(8) - pX(7) - 4, { size: 8.5, align: 'center' });
      txt(item.netWt.toFixed(3), pX(8) + 2, pY, pX(9) - pX(8) - 4, { size: 8.5, align: 'center' });
      txt(item.grossWt.toFixed(3), pX(9) + 2, pY, X_END - pX(9) - 4, { size: 8.5, align: 'center' });
      pY += plRowStep;
    }

    drawPlColumns(pBodyTop, plFooterTop);

    // Totals Bar in Row 62 equivalent
    line(pX(2), plTotBarY, pX(3), plTotBarY, 0.6);
    line(pX(2), plTotBarY + 13, pX(3), plTotBarY + 13, 0.6);
    txt(String(data.totalPkgs), pX(2) + 2, plTotBarY + 2, pX(3) - pX(2) - 4, { bold: true, size: 9, align: 'center' });

    line(pX(8), plTotBarY, X_END, plTotBarY, 0.6);
    line(pX(8), plTotBarY + 13, X_END, plTotBarY + 13, 0.6);
    txt(data.totalNetWt.toFixed(3), pX(8) + 2, plTotBarY + 2, pX(9) - pX(8) - 4, { bold: true, size: 9, align: 'center' });
    txt(data.totalGrossWt.toFixed(3), pX(9) + 2, plTotBarY + 2, X_END - pX(9) - 4, { bold: true, size: 9, align: 'center' });

    line(X0, plFooterTop, X_END, plFooterTop, 0.7);
    const plSigX = pX(6);
    const plSigTop = plFooterTop + 12;
    line(plSigX, plSigTop, X_END, plSigTop, 0.6);
    line(plSigX, plSigTop, plSigX, Y_END, 0.6);

    txt(`TOTAL NETT WEIGHT  :  ${data.totalNetWt.toFixed(3)} KGS`, pX(3), plSigTop + 3, plSigX - pX(3) - 6, { bold: true, size: 9 });
    txt(`TOTAL GROSS WEIGHT : ${data.totalGrossWt.toFixed(3)} KGS`, pX(3), plSigTop + 16, plSigX - pX(3) - 6, { bold: true, size: 9 });
    txt('Signature & Date :', plSigX + 4, plSigTop + 3, X_END - plSigX - 8, { bold: true, size: 9 });

    txt('Declaration :', X0 + 4, plSigTop + 42, plSigX - X0 - 8, { bold: true, size: 9 });
    txt('We declare that this Invoice shows the actual price of the goods', X0 + 4, plSigTop + 55, plSigX - X0 - 8, { size: 9 });
    txt('described and that all particulars are true and correct.', X0 + 4, plSigTop + 68, plSigX - X0 - 8, { size: 9 });
    outerFrame(Y0, Y_END);

    }
    doc.end();
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/v1/shipments/:shipmentId/documents/indian-export-pdf
documentsRouter.get('/shipments/:shipmentId/documents/indian-export-pdf', (req: Request, res: Response) => {
  try {
    const shipmentId = parseInt(req.params.shipmentId, 10);
    const s = db.get<any>('SELECT * FROM shipments WHERE id = ?', shipmentId);
    if (!s) return res.status(404).send('Shipment not found');

    const products = getShipmentProductsForDocs(shipmentId);
    const cust = db.get<any>(
      'SELECT c.* FROM shipment_customers sc JOIN customers c ON sc.customer_id = c.id WHERE sc.shipment_id = ? LIMIT 1',
      shipmentId
    );

    const shipmentNo = s.shipment_number || s.shipment_no || ('SHP-' + s.id);
    const dateStr = s.shipment_date || new Date().toISOString().slice(0, 10);
    const lkrInrRate = Number(s.lkr_inr_rate) || 3.65;
    const usdRateInr = Number(s.usd_inr_rate) || (Number(s.usd_rate) && lkrInrRate > 0 ? Number(s.usd_rate) / lkrInrRate : 85.0);
    const marginPct = Number(s.indian_invoice_margin_pct ?? s.profit_margin_pct) || 15.0;

    let totalQty = 0;
    let totalPkgs = 0;
    let totalUsd = 0;

    const rows = products.map((p: any, idx: number) => {
      const qty = parseFloat(p.quantity || 1);
      const pkgs = parseInt(p.no_bags_qty || p.cartons_count || 1, 10) || 1;
      let unitInr = parseFloat(p.indian_price || p.purchase_price || 0);
      if (String(p.currency || '').toUpperCase() === 'LKR' && lkrInrRate > 0) {
        unitInr = unitInr / lkrInrRate;
      }
      const rateUsd = Math.round(((unitInr * (1 + marginPct / 100)) / usdRateInr) * 100) / 100;
      const amountUsd = Math.round(qty * rateUsd * 100) / 100;

      totalQty += qty;
      totalPkgs += pkgs;
      totalUsd += amountUsd;

      return [
        String(idx + 1),
        'VN/CMB',
        String(p.product_name || ''),
        String(p.hsn_code || '-').replace(/\./g, ''),
        String(qty),
        String(p.unit || 'PCS'),
        String(pkgs) + ' PKGS',
        '$' + rateUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
        '$' + amountUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
      ];
    });

    const totalPkgsCount = products.reduce((sum: number, p: any) => sum + (parseInt(p.no_bags_qty || p.cartons_count || 1, 10) || 1), 0);
    const invRowsHtml = products.map((p: any, idx: number) => {
      const qty = parseFloat(p.no_bags_qty || p.cartons_count || p.quantity || 1);
      const valUsd = parseFloat(p.cmb_invoice_amount_usd || 0) || (parseFloat(p.selling_price_lkr || 0) * qty) / 300;
      const rateUsd = qty > 0 ? valUsd / qty : 0;
      return `<tr>
        <td style="text-align:center;">${idx + 1}</td>
        <td>${String(p.product_name || '')}</td>
        <td style="text-align:center;font-family:monospace;">${String(p.hs_code || p.hsn_code || '-')}</td>
        <td style="text-align:right;">${qty}</td>
        <td style="text-align:center;">${String(p.unit || 'PCS').toUpperCase()}</td>
        <td style="text-align:right;">${rateUsd.toFixed(2)}</td>
        <td style="text-align:right;font-weight:bold;">${valUsd.toFixed(2)}</td>
      </tr>`;
    }).join('');

    const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>INVOICE - ${shipmentNo}</title>
  <style>
    body { font-family: Arial, sans-serif; margin: 24px; color: #000; font-size: 11px; }
    .no-print { text-align: right; margin-bottom: 12px; }
    .btn { background: #1e40af; color: #fff; border: none; padding: 8px 16px; border-radius: 6px; font-weight: bold; cursor: pointer; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #000; padding: 5px 7px; vertical-align: top; }
    .title { text-align: center; font-size: 15px; font-weight: bold; letter-spacing: 1px; }
    .lbl { font-weight: bold; font-size: 10px; }
    @media print { .no-print { display: none; } body { margin: 10px; } }
  </style>
</head>
<body>
  <div class="no-print"><button class="btn" onclick="window.print()">Print / Save as PDF</button></div>
  <table>
    <tr><td colspan="7" class="title">INVOICE</td></tr>
    <tr>
      <td colspan="3" rowspan="2">
        <div class="lbl">EXPORTER</div>
        A3 EXPRESS CARGO,<br/>NO.20, SUNDRAM 3RD STREET,<br/>FIRST LINE, VYASARPADI,<br/>CHENNAI-600 039<br/>INDIA
      </td>
      <td colspan="2"><div class="lbl">Invoice No.&amp; Date</div>${shipmentNo} &nbsp; DT. ${dateStr}</td>
      <td colspan="2"><div class="lbl">Exporter's Ref</div></td>
    </tr>
    <tr>
      <td colspan="4"><div class="lbl">Other Reference(s):</div>&nbsp;</td>
    </tr>
    <tr>
      <td colspan="3">
        <div class="lbl">BRANCH OFFICE :</div>
        OLD NO.127, NEW NO.20, NEW STREET,<br/>MANNADY, CHENNAI - 600001.
      </td>
      <td colspan="2"><div class="lbl">Country of Origin and Payment</div>INDIA</td>
      <td colspan="2"><div class="lbl">Country of Final Destination</div>SRI LANKA</td>
    </tr>
    <tr>
      <td colspan="3">
        <div class="lbl">CONSIGNEE</div>
        ${cust ? cust.name.toUpperCase() : 'CONSIGNEE'}<br/>COLOMBO,<br/>SRI LANKA.
      </td>
      <td colspan="4">
        <div class="lbl">Buyer (if other than consignee)</div>
        PAN ASIA BANK PLC<br/>NO 94 KEYZER STREET BRANCH<br/>COLOMBO -11 SRI LANKA
      </td>
    </tr>
    <tr>
      <td colspan="2" style="text-align:center;"><div class="lbl">Vessel / Flight No</div>BY SEA</td>
      <td style="text-align:center;"><div class="lbl">Port of Loading</div>CHENNAI, INDIA</td>
      <td colspan="4" rowspan="2" style="text-align:center;vertical-align:middle;"><div class="lbl">Terms of Delivery and Payment</div><br/>C &amp; F D A 30 DAYS</td>
    </tr>
    <tr>
      <td colspan="2" style="text-align:center;"><div class="lbl">Port of Discharge</div>COLOMBO, SRILANKA</td>
      <td style="text-align:center;"><div class="lbl">Place of Delivery</div>COLOMBO, SRILANKA</td>
    </tr>
    <tr>
      <td style="text-align:center;"><div class="lbl">Marks &amp; Nos.</div>AT/CMB</td>
      <td style="text-align:center;"><div class="lbl">No &amp; kind of Pkgs.</div>${totalPkgsCount} PKGS</td>
      <td colspan="3" style="text-align:center;"><div class="lbl">Description of Goods</div>01 TO ${totalPkgsCount}</td>
      <td style="text-align:center;"><div class="lbl">RATE</div>C&amp;F</td>
      <td style="text-align:center;"><div class="lbl">Amount IN USD</div>C&amp;F USD</td>
    </tr>
    <tr style="background:#f1f5f9;font-weight:bold;text-align:center;">
      <td>#</td><td>Description of Goods</td><td>HS CODE</td><td>Quantity</td><td>Unit</td><td>C&amp;F</td><td>C&amp;F USD</td>
    </tr>
    ${invRowsHtml}
    <tr>
      <td colspan="5" style="text-align:right;font-weight:bold;">TOTAL C&amp;F AMOUNT (USD)</td>
      <td></td>
      <td style="text-align:right;font-weight:bold;">$${totalUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
    </tr>
  </table>
</body>
</html>`;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/v1/shipments/:shipmentId/documents/packing-list-pdf
documentsRouter.get('/shipments/:shipmentId/documents/packing-list-pdf', (req: Request, res: Response) => {
  try {
    const shipmentId = parseInt(req.params.shipmentId, 10);
    const s = db.get<any>('SELECT * FROM shipments WHERE id = ?', shipmentId);
    if (!s) return res.status(404).send('Shipment not found');

    const products = getShipmentProductsForDocs(shipmentId);
    const cust = db.get<any>(
      'SELECT c.* FROM shipment_customers sc JOIN customers c ON sc.customer_id = c.id WHERE sc.shipment_id = ? LIMIT 1',
      shipmentId
    );

    const shipmentNo = s.shipment_number || s.shipment_no || ('SHP-' + s.id);
    const dateStr = s.shipment_date || new Date().toISOString().slice(0, 10);

    let totalBags = 0;
    let totalNet = 0;
    let totalGross = 0;

    const rows = products.map((p: any, idx: number) => {
      const bags = parseInt(p.no_bags_qty || p.cartons_count || 1, 10) || 1;
      const net = parseFloat(p.net_weight_kg || p.weight_val || 0);
      const gross = parseFloat(p.gross_weight_kg || (net > 0 ? net * 1.02 : bags * 25));

      totalBags += bags;
      totalNet += net;
      totalGross += gross;

      return [
        String(idx + 1),
        String(p.product_name || ''),
        String(p.hsn_code || '-').replace(/\./g, ''),
        String(bags) + ' PKGS',
        String(p.quantity || 1) + ' ' + (p.unit || 'PCS'),
        (Math.round(net * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 }) + ' KG',
        (Math.round(gross * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 }) + ' KG',
      ];
    });

    const html = renderPrintableDocument({
      title: 'Customs Packing List',
      subtitle: 'Export & Import Cargo Package Specification',
      shipmentNo: shipmentNo,
      dateStr: dateStr,
      destination: s.destination || 'Colombo Port, Sri Lanka',
      partyLabel: 'Consignee',
      partyName: cust ? cust.name.toUpperCase() : 'A3 EXPRESS CARGO (COLOMBO)',
      partyDetails: 'Vessel: BY SEA • Port of Loading: KATTUPALLI, INDIA • Port of Discharge: COLOMBO',
      headers: ['#', 'Description of Goods', 'HS Code', 'Packages / Bags', 'Total Quantity', 'Net Weight', 'Gross Weight'],
      rows: rows,
      summaryRows: [
        { label: 'Total Packages', value: totalBags + ' PKGS', highlight: true },
        { label: 'Total Net Weight', value: (Math.round(totalNet * 100) / 100).toLocaleString('en-US') + ' KG' },
        { label: 'Total Gross Weight', value: (Math.round(totalGross * 100) / 100).toLocaleString('en-US') + ' KG', highlight: true },
      ],
      footerNote: 'Packing specification verified and attested for Sri Lanka Customs Clearance. For A3 EXPRESS CARGO.',
    });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/v1/shipments/:shipmentId/documents/full-summary-pdf
documentsRouter.get('/shipments/:shipmentId/documents/full-summary-pdf', (req: Request, res: Response) => {
  try {
    const shipmentId = parseInt(req.params.shipmentId, 10);
    const s = db.get<any>('SELECT * FROM shipments WHERE id = ?', shipmentId);
    if (!s) return res.status(404).send('Shipment not found');

    const products = getShipmentProductsForDocs(shipmentId);
    const shipmentNo = s.shipment_number || s.shipment_no || ('SHP-' + s.id);
    const dateStr = s.shipment_date || new Date().toISOString().slice(0, 10);

    let totalBuyInr = 0;
    let totalDutyLkr = 0;
    let totalLandedLkr = 0;
    let totalSalesLkr = 0;
    let totalProfitLkr = 0;

    const rows = products.map((p: any, idx: number) => {
      const qty = parseFloat(p.quantity || 1);
      const buyInr = parseFloat(p.purchase_price || 0) * qty;
      const dutyLkr = parseFloat(p.total_duty || 0);
      const landedLkr = parseFloat(p.landed_cost || 0);
      const salesLkr = parseFloat(p.final_quotation_price || p.suggested_price || 0) * qty;
      const profitLkr = parseFloat(p.net_profit || (salesLkr - landedLkr) || 0);

      totalBuyInr += buyInr;
      totalDutyLkr += dutyLkr;
      totalLandedLkr += landedLkr;
      totalSalesLkr += salesLkr;
      totalProfitLkr += profitLkr;

      return [
        String(idx + 1),
        String(p.product_name || ''),
        String(p.hsn_code || '-'),
        String(qty) + ' ' + (p.unit || 'PCS'),
        '₹' + Math.round(buyInr).toLocaleString('en-IN'),
        'Rs. ' + Math.round(dutyLkr).toLocaleString('en-US'),
        'Rs. ' + Math.round(landedLkr).toLocaleString('en-US'),
        'Rs. ' + Math.round(salesLkr).toLocaleString('en-US'),
        'Rs. ' + Math.round(profitLkr).toLocaleString('en-US'),
      ];
    });

    const html = renderPrintableDocument({
      title: 'Master Shipment Dossier & Audit',
      subtitle: 'Complete Operational, Duty & Financial Summary',
      shipmentNo: shipmentNo,
      dateStr: dateStr,
      destination: s.destination || 'Colombo Port, Sri Lanka',
      partyLabel: 'Shipment Parameters',
      partyName: 'Shipment ' + shipmentNo,
      partyDetails: 'FX Rate LKR/INR: ' + (s.lkr_inr_rate || 3.65) + ' • USD/INR: ' + (s.usd_inr_rate || 85) + ' • Target Margin: ' + (s.profit_margin_pct || 15) + '%',
      headers: ['#', 'Product', 'HSN', 'Qty', 'Buy (INR)', 'Duty (LKR)', 'Landed (LKR)', 'Gross Sales (LKR)', 'Net Profit (LKR)'],
      rows: rows,
      summaryRows: [
        { label: 'Total Purchase (INR)', value: '₹' + Math.round(totalBuyInr).toLocaleString('en-IN') },
        { label: 'Total Sri Lanka Customs Duty (LKR)', value: 'Rs. ' + Math.round(totalDutyLkr).toLocaleString('en-US') },
        { label: 'Total Landed Cost (LKR)', value: 'Rs. ' + Math.round(totalLandedLkr).toLocaleString('en-US') },
        { label: 'Total Sales Revenue (LKR)', value: 'Rs. ' + Math.round(totalSalesLkr).toLocaleString('en-US') },
        { label: 'Net Profit Margin (LKR)', value: 'Rs. ' + Math.round(totalProfitLkr).toLocaleString('en-US'), highlight: true },
      ],
      footerNote: 'Master export dossier generated by A3 Express Cargo Management System.',
    });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/v1/shipments/:shipmentId/documents/full-workbook
documentsRouter.get('/shipments/:shipmentId/documents/full-workbook', async (req: Request, res: Response) => {
  try {
    const shipmentId = parseInt(req.params.shipmentId, 10);
    const s = db.get<any>('SELECT * FROM shipments WHERE id = ?', shipmentId);
    if (!s) return res.status(404).json({ detail: 'Shipment not found' });

    const products = getShipmentProductsForDocs(shipmentId);
    const shipmentNo = s.shipment_number || s.shipment_no || ('SHP-' + s.id);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'A3 Express Software';

    // Sheet 1: Bank Document CMB
    const bankSheet = workbook.addWorksheet('1. Colombo Bank Doc');
    bankSheet.columns = [
      { header: 'SL NO', key: 'sl', width: 8 },
      { header: 'DESCRIPTION OF GOODS', key: 'desc', width: 35 },
      { header: 'HS CODE', key: 'hsn', width: 15 },
      { header: 'QUANTITY', key: 'qty', width: 12 },
      { header: 'UNIT', key: 'unit', width: 10 },
      { header: 'UNIT PRICE (LKR)', key: 'price', width: 18 },
      { header: 'TOTAL AMOUNT (LKR)', key: 'total', width: 22 },
    ];
    bankSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    bankSheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };

    let grandBank = 0;
    products.forEach((p: any, idx: number) => {
      const qty = parseFloat(p.quantity || 1);
      const price = parseFloat(p.final_quotation_price || p.suggested_price || 0);
      const total = qty * price;
      grandBank += total;
      bankSheet.addRow({
        sl: idx + 1,
        desc: p.product_name,
        hsn: p.hsn_code || '-',
        qty,
        unit: p.unit || 'PCS',
        price: Math.round(price * 100) / 100,
        total: Math.round(total * 100) / 100,
      });
    });
    bankSheet.addRow({ sl: '', desc: 'GRAND TOTAL', hsn: '', qty: '', unit: '', price: '', total: Math.round(grandBank * 100) / 100 }).font = { bold: true };

    // Sheet 2: Packing List
    const plSheet = workbook.addWorksheet('2. Packing List');
    plSheet.columns = [
      { header: 'SL NO', key: 'sl', width: 8 },
      { header: 'DESCRIPTION', key: 'desc', width: 35 },
      { header: 'HS CODE', key: 'hsn', width: 15 },
      { header: 'NO OF BAGS', key: 'bags', width: 14 },
      { header: 'QUANTITY', key: 'qty', width: 12 },
      { header: 'NET WEIGHT (KG)', key: 'net', width: 18 },
      { header: 'GROSS WEIGHT (KG)', key: 'gross', width: 20 },
    ];
    plSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    plSheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };

    let totBags = 0, totNet = 0, totGross = 0;
    products.forEach((p: any, idx: number) => {
      const bags = parseInt(p.no_bags_qty || p.cartons_count || 1, 10) || 1;
      const net = parseFloat(p.net_weight_kg || p.weight_val || 0);
      const gross = parseFloat(p.gross_weight_kg || (net > 0 ? net * 1.02 : bags * 25));
      totBags += bags; totNet += net; totGross += gross;
      plSheet.addRow({
        sl: idx + 1,
        desc: p.product_name,
        hsn: p.hsn_code || '-',
        bags,
        qty: (p.quantity || 1) + ' ' + (p.unit || 'PCS'),
        net: Math.round(net * 100) / 100,
        gross: Math.round(gross * 100) / 100,
      });
    });
    plSheet.addRow({ sl: '', desc: 'TOTAL', hsn: '', bags: totBags, qty: '', net: Math.round(totNet * 100) / 100, gross: Math.round(totGross * 100) / 100 }).font = { bold: true };

    // Sheet 3: Duty & Financials
    const dutySheet = workbook.addWorksheet('3. Duty & Financials');
    dutySheet.columns = [
      { header: 'SL', key: 'sl', width: 6 },
      { header: 'PRODUCT', key: 'name', width: 30 },
      { header: 'HSN CODE', key: 'hsn', width: 14 },
      { header: 'QTY', key: 'qty', width: 10 },
      { header: 'BUY (INR)', key: 'buy', width: 14 },
      { header: 'CIF (LKR)', key: 'cif', width: 14 },
      { header: 'DUTY (LKR)', key: 'duty', width: 14 },
      { header: 'LANDED (LKR)', key: 'landed', width: 16 },
      { header: 'SELLING (LKR)', key: 'sell', width: 16 },
      { header: 'PROFIT (LKR)', key: 'profit', width: 16 },
    ];
    dutySheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    dutySheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };

    products.forEach((p: any, idx: number) => {
      const qty = parseFloat(p.quantity || 1);
      const buy = parseFloat(p.purchase_price || 0) * qty;
      const cif = parseFloat(p.cif_lkr || 0);
      const duty = parseFloat(p.total_duty || 0);
      const landed = parseFloat(p.landed_cost || 0);
      const sell = parseFloat(p.final_quotation_price || p.suggested_price || 0) * qty;
      const profit = parseFloat(p.net_profit || (sell - landed) || 0);
      dutySheet.addRow({
        sl: idx + 1,
        name: p.product_name,
        hsn: p.hsn_code || '-',
        qty,
        buy: Math.round(buy * 100) / 100,
        cif: Math.round(cif * 100) / 100,
        duty: Math.round(duty * 100) / 100,
        landed: Math.round(landed * 100) / 100,
        sell: Math.round(sell * 100) / 100,
        profit: Math.round(profit * 100) / 100,
      });
    });

    const safeNo = shipmentNo.replace(/\//g, '_');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename=A3_Master_Workbook_' + safeNo + '.xlsx');
    await workbook.xlsx.write(res);
    res.end();
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});
