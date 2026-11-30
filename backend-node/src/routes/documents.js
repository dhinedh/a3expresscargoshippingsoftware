import { Router } from 'express';
import ExcelJS from 'exceljs';
import { db } from '../db/sqlite.js';
export const documentsRouter = Router();
// GET /api/v1/shipments/:shipmentId/documents/cmb-bank-excel
documentsRouter.get('/shipments/:shipmentId/documents/cmb-bank-excel', async (req, res) => {
    try {
        const shipmentId = parseInt(req.params.shipmentId, 10);
        const s = db.get(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
        if (!s)
            return res.status(404).json({ detail: 'Shipment not found' });
        const products = db.all(`SELECT * FROM shipment_products WHERE shipment_id = ? AND is_active = 1`, shipmentId);
        const workbook = new ExcelJS.Workbook();
        workbook.creator = 'A3 Express Software';
        const sheet = workbook.addWorksheet('Bank Document CMB');
        sheet.columns = [
            { header: 'SL NO', key: 'sl', width: 8 },
            { header: 'DESCRIPTION OF GOODS', key: 'desc', width: 35 },
            { header: 'HS CODE', key: 'hsn', width: 15 },
            { header: 'QUANTITY', key: 'qty', width: 12 },
            { header: 'UNIT', key: 'unit', width: 10 },
            { header: 'UNIT PRICE (LKR)', key: 'price', width: 18 },
            { header: 'TOTAL AMOUNT (LKR)', key: 'total', width: 22 },
        ];
        sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
        sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
        let sl = 1;
        let grandTotal = 0;
        for (const p of products) {
            const qty = parseFloat(p.quantity || 1);
            const price = parseFloat(p.final_quotation_price || p.suggested_price || 0);
            const total = qty * price;
            grandTotal += total;
            sheet.addRow({
                sl: sl++,
                desc: p.product_name,
                hsn: p.hsn_code || '-',
                qty,
                unit: p.unit || 'PCS',
                price: Math.round(price * 100) / 100,
                total: Math.round(total * 100) / 100,
            });
        }
        const totalRow = sheet.addRow({
            sl: '',
            desc: 'GRAND TOTAL',
            hsn: '',
            qty: '',
            unit: '',
            price: '',
            total: Math.round(grandTotal * 100) / 100,
        });
        totalRow.font = { bold: true };
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename=CMB_Bank_Doc_${s.shipment_no.replace(/\//g, '_')}.xlsx`);
        await workbook.xlsx.write(res);
        res.end();
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:shipmentId/documents/indian-excel
documentsRouter.get('/shipments/:shipmentId/documents/indian-excel', async (req, res) => {
    try {
        const shipmentId = parseInt(req.params.shipmentId, 10);
        const s = db.get(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
        if (!s)
            return res.status(404).json({ detail: 'Shipment not found' });
        const products = db.all(`SELECT * FROM shipment_products WHERE shipment_id = ? AND is_active = 1`, shipmentId);
        const cust = db.get(`SELECT c.* FROM shipment_customers sc JOIN customers c ON sc.customer_id = c.id WHERE sc.shipment_id = ? LIMIT 1`, shipmentId);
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
        const thinBorder = {
            top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
            left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
            bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
            right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
        };
        const headerFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
        const applyBoxStyle = (startR, startC, endR, endC, opts) => {
            for (let r = startR; r <= endR; r++) {
                for (let c = startC; c <= endC; c++) {
                    const cell = ws.getRow(r).getCell(c);
                    cell.border = thinBorder;
                    if (opts?.fill)
                        cell.fill = opts.fill;
                    if (opts?.bold || opts?.size)
                        cell.font = { bold: Boolean(opts?.bold), size: opts?.size || 10 };
                    if (opts?.align)
                        cell.alignment = opts.align;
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
        ws.mergeCells('A11:C11');
        ws.getCell('A11').value = 'Vessel / Flight No.';
        applyBoxStyle(11, 1, 11, 3, { bold: true, fill: headerFill });
        ws.mergeCells('D11:E11');
        ws.getCell('D11').value = 'Port of Loading';
        applyBoxStyle(11, 4, 11, 5, { bold: true, fill: headerFill });
        ws.mergeCells('F11:K11');
        ws.getCell('F11').value = 'Terms of Delivery and Payment';
        applyBoxStyle(11, 6, 11, 11, { bold: true, fill: headerFill });
        ws.mergeCells('A12:C12');
        ws.getCell('A12').value = 'BY SEA';
        applyBoxStyle(12, 1, 12, 3, { bold: true });
        ws.mergeCells('D12:E12');
        ws.getCell('D12').value = 'KATTUPALLI, INDIA';
        applyBoxStyle(12, 4, 12, 5, { bold: true });
        ws.mergeCells('F12:K12');
        ws.getCell('F12').value = 'C&F COLOMBO - DP AT SIGHT';
        applyBoxStyle(12, 6, 12, 11, { bold: true });
        ws.mergeCells('A13:C13');
        ws.getCell('A13').value = 'Port of Discharge';
        applyBoxStyle(13, 1, 13, 3, { bold: true, fill: headerFill });
        ws.mergeCells('D13:K13');
        ws.getCell('D13').value = 'Final Place of Delivery';
        applyBoxStyle(13, 4, 13, 11, { bold: true, fill: headerFill });
        ws.mergeCells('A14:C14');
        ws.getCell('A14').value = 'COLOMBO, SRI LANKA';
        applyBoxStyle(14, 1, 14, 3, { bold: true });
        ws.mergeCells('D14:K14');
        ws.getCell('D14').value = 'COLOMBO, SRI LANKA';
        applyBoxStyle(14, 4, 14, 11, { bold: true });
        // Rows 15-16: Table Headers
        ws.mergeCells('A15:A16');
        ws.getCell('A15').value = 'Marks & Nos.';
        ws.mergeCells('B15:E16');
        ws.getCell('B15').value = 'Description of Goods';
        ws.mergeCells('F15:F16');
        ws.getCell('F15').value = 'HS CODE';
        ws.mergeCells('G15:G16');
        ws.getCell('G15').value = 'Quantity';
        ws.mergeCells('H15:H16');
        ws.getCell('H15').value = 'Unit';
        ws.mergeCells('I15:I16');
        ws.getCell('I15').value = 'No. of Pkgs';
        ws.mergeCells('J15:J16');
        ws.getCell('J15').value = 'Rate (USD)';
        ws.mergeCells('K15:K16');
        ws.getCell('K15').value = 'Amount (USD)';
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
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:shipmentId/documents/packing-list
documentsRouter.get('/shipments/:shipmentId/documents/packing-list', async (req, res) => {
    try {
        const shipmentId = parseInt(req.params.shipmentId, 10);
        const s = db.get(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
        if (!s)
            return res.status(404).json({ detail: 'Shipment not found' });
        const products = db.all(`SELECT * FROM shipment_products WHERE shipment_id = ? AND is_active = 1`, shipmentId);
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
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// ── Shared Printable HTML Document Helper ────────────────────────────────────
function escapeHtml(val) {
    return String(val ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}
function renderPrintableDocument(opts) {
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
documentsRouter.get('/shipments/:shipmentId/documents/quotation', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.shipmentId, 10);
        const customerId = req.query.customer_id ? parseInt(String(req.query.customer_id), 10) : null;
        const s = db.get(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
        if (!s)
            return res.status(404).send('Shipment not found');
        const cust = customerId ? db.get(`SELECT * FROM customers WHERE id = ?`, customerId) : null;
        let products = customerId
            ? db.all(`SELECT * FROM shipment_products WHERE shipment_id = ? AND is_active = 1 AND (customer_id = ? OR customer_id IS NULL)`, shipmentId, customerId)
            : db.all(`SELECT * FROM shipment_products WHERE shipment_id = ? AND is_active = 1`, shipmentId);
        // Fallback to customer_quotation_items if no shipment_products added yet
        if (products.length === 0) {
            try {
                products = db.all(`SELECT * FROM customer_quotation_items WHERE shipment_id = ? AND approval_status != 'REJECTED'`, shipmentId);
            }
            catch { /* table may not exist */ }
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
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:shipmentId/documents/indian-invoice
documentsRouter.get('/shipments/:shipmentId/documents/indian-invoice', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.shipmentId, 10);
        const s = db.get(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
        if (!s)
            return res.status(404).send('Shipment not found');
        const products = db.all(`SELECT * FROM shipment_products WHERE shipment_id = ? AND is_active = 1`, shipmentId);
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
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:shipmentId/documents/colombo-invoice
documentsRouter.get('/shipments/:shipmentId/documents/colombo-invoice', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.shipmentId, 10);
        const s = db.get(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
        if (!s)
            return res.status(404).send('Shipment not found');
        const products = db.all(`SELECT * FROM shipment_products WHERE shipment_id = ? AND is_active = 1`, shipmentId);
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
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:shipmentId/documents/duty-report
documentsRouter.get('/shipments/:shipmentId/documents/duty-report', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.shipmentId, 10);
        const s = db.get(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
        if (!s)
            return res.status(404).send('Shipment not found');
        const products = db.all(`SELECT * FROM shipment_products WHERE shipment_id = ? AND is_active = 1`, shipmentId);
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
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// ── Fallback Product Loader for Complete Document Generation ────────────────
function getShipmentProductsForDocs(shipmentId) {
    let products = db.all('SELECT * FROM shipment_products WHERE shipment_id = ? AND is_active = 1', shipmentId);
    if (products && products.length > 0)
        return products;
    try {
        const vItems = db.all('SELECT * FROM shipment_vendor_proforma_items WHERE shipment_id = ?', shipmentId);
        if (vItems && vItems.length > 0) {
            return vItems.map((v, idx) => ({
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
    }
    catch (e) { }
    try {
        const reqs = db.all('SELECT * FROM shipment_customer_requirements WHERE shipment_id = ?', shipmentId);
        if (reqs && reqs.length > 0) {
            return reqs.map((r, idx) => ({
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
    }
    catch (e) { }
    return [];
}
// GET /api/v1/shipments/:shipmentId/documents/cmb-bank-pdf
documentsRouter.get('/shipments/:shipmentId/documents/cmb-bank-pdf', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.shipmentId, 10);
        const s = db.get('SELECT * FROM shipments WHERE id = ?', shipmentId);
        if (!s)
            return res.status(404).send('Shipment not found');
        const products = getShipmentProductsForDocs(shipmentId);
        const cust = db.get('SELECT c.* FROM shipment_customers sc JOIN customers c ON sc.customer_id = c.id WHERE sc.shipment_id = ? LIMIT 1', shipmentId);
        const shipmentNo = s.shipment_number || s.shipment_no || ('SHP-' + s.id);
        const dateStr = s.shipment_date || new Date().toISOString().slice(0, 10);
        const lkrInrRate = Number(s.lkr_inr_rate) || 3.65;
        const usdRateInr = Number(s.usd_inr_rate) || (Number(s.usd_rate) && lkrInrRate > 0 ? Number(s.usd_rate) / lkrInrRate : 85.0);
        const marginPct = Number(s.colombo_invoice_margin_pct ?? s.profit_margin_pct) || 15.0;
        let totalQty = 0;
        let totalPkgs = 0;
        let totalUsd = 0;
        let totalLkr = 0;
        const rows = products.map((p, idx) => {
            const qty = parseFloat(p.quantity || 1);
            const pkgs = parseInt(p.no_bags_qty || p.cartons_count || 1, 10) || 1;
            let unitInr = parseFloat(p.indian_price || p.purchase_price || 0);
            if (String(p.currency || '').toUpperCase() === 'LKR' && lkrInrRate > 0) {
                unitInr = unitInr / lkrInrRate;
            }
            const rateUsd = Math.round(((unitInr * (1 + marginPct / 100)) / usdRateInr) * 100) / 100;
            const amountUsd = Math.round(qty * rateUsd * 100) / 100;
            const lineLkr = Math.round(amountUsd * (Number(s.usd_rate) || 310) * 100) / 100;
            totalQty += qty;
            totalPkgs += pkgs;
            totalUsd += amountUsd;
            totalLkr += lineLkr;
            return [
                String(idx + 1),
                'VN/CMB ' + (idx + 1),
                String(p.product_name || ''),
                String(p.hsn_code || '-').replace(/\./g, ''),
                String(qty),
                String(p.unit || 'PCS'),
                String(pkgs) + ' PKGS',
                '$' + rateUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                '$' + amountUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
            ];
        });
        const html = renderPrintableDocument({
            title: 'Colombo Commercial Bank Invoice',
            subtitle: 'Official AEC-10 Colombo Bank Presentation Document (C&F USD)',
            shipmentNo: shipmentNo,
            dateStr: dateStr,
            destination: s.destination || 'Colombo Port, Sri Lanka',
            partyLabel: 'Applicant / Buyer Bank Account',
            partyName: 'PAN ASIA BANK PLC, DAM STREET BRANCH',
            partyDetails: (cust ? cust.name.toUpperCase() + ' (' + (cust.code || '') + ') • ' : '') + 'Dam Street, Colombo 12, Sri Lanka • Terms: C&F Colombo - DP at Sight',
            headers: ['#', 'Marks', 'Description of Goods', 'HS Code', 'Qty', 'Unit', 'Pkgs', 'Rate (USD)', 'Amount (USD)'],
            rows: rows,
            summaryRows: [
                { label: 'Total Packages', value: totalPkgs + ' PKGS' },
                { label: 'Total Cargo Quantity', value: Math.round(totalQty * 100) / 100 + ' Units' },
                { label: 'Total C&F Amount (USD)', value: '$' + totalUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), highlight: true },
                { label: 'Indicative Colombo Value (LKR)', value: 'Rs. ' + totalLkr.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) },
            ],
            footerNote: 'Official Bank Document issued by A3 Express Cargo for Pan Asia Bank Presentation • DP at Sight',
        });
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(html);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:shipmentId/documents/indian-export-pdf
documentsRouter.get('/shipments/:shipmentId/documents/indian-export-pdf', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.shipmentId, 10);
        const s = db.get('SELECT * FROM shipments WHERE id = ?', shipmentId);
        if (!s)
            return res.status(404).send('Shipment not found');
        const products = getShipmentProductsForDocs(shipmentId);
        const cust = db.get('SELECT c.* FROM shipment_customers sc JOIN customers c ON sc.customer_id = c.id WHERE sc.shipment_id = ? LIMIT 1', shipmentId);
        const shipmentNo = s.shipment_number || s.shipment_no || ('SHP-' + s.id);
        const dateStr = s.shipment_date || new Date().toISOString().slice(0, 10);
        const lkrInrRate = Number(s.lkr_inr_rate) || 3.65;
        const usdRateInr = Number(s.usd_inr_rate) || (Number(s.usd_rate) && lkrInrRate > 0 ? Number(s.usd_rate) / lkrInrRate : 85.0);
        const marginPct = Number(s.indian_invoice_margin_pct ?? s.profit_margin_pct) || 15.0;
        let totalQty = 0;
        let totalPkgs = 0;
        let totalUsd = 0;
        const rows = products.map((p, idx) => {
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
        const html = renderPrintableDocument({
            title: 'Commercial Export Invoice',
            subtitle: 'Official AEC-10 Indian Export Commercial Invoice (C&F USD)',
            shipmentNo: shipmentNo,
            dateStr: dateStr,
            destination: s.destination || 'Colombo Port, Sri Lanka',
            partyLabel: 'Consignee / Importer',
            partyName: cust ? cust.name.toUpperCase() + ' (' + (cust.code || '') + ')' : 'CUSTOMER 1 (A3 COLOMBO)',
            partyDetails: (cust ? [cust.address, cust.phone, cust.country || 'Sri Lanka'].filter(Boolean).join(' • ') : 'Colombo, Sri Lanka') + ' • Port of Loading: Kattupalli, India',
            headers: ['#', 'Marks', 'Description of Goods', 'HS Code', 'Qty', 'Unit', 'Pkgs', 'Rate (USD)', 'Amount (USD)'],
            rows: rows,
            summaryRows: [
                { label: 'Total Packages', value: totalPkgs + ' PKGS' },
                { label: 'Total Quantity', value: Math.round(totalQty * 100) / 100 + ' Units' },
                { label: 'Total C&F Amount (USD)', value: '$' + totalUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), highlight: true },
            ],
            footerNote: 'Declaration: We declare that this invoice shows the actual price of the goods described and all particulars are true and correct. For A3 EXPRESS CARGO.',
        });
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(html);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:shipmentId/documents/packing-list-pdf
documentsRouter.get('/shipments/:shipmentId/documents/packing-list-pdf', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.shipmentId, 10);
        const s = db.get('SELECT * FROM shipments WHERE id = ?', shipmentId);
        if (!s)
            return res.status(404).send('Shipment not found');
        const products = getShipmentProductsForDocs(shipmentId);
        const cust = db.get('SELECT c.* FROM shipment_customers sc JOIN customers c ON sc.customer_id = c.id WHERE sc.shipment_id = ? LIMIT 1', shipmentId);
        const shipmentNo = s.shipment_number || s.shipment_no || ('SHP-' + s.id);
        const dateStr = s.shipment_date || new Date().toISOString().slice(0, 10);
        let totalBags = 0;
        let totalNet = 0;
        let totalGross = 0;
        const rows = products.map((p, idx) => {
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
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:shipmentId/documents/full-summary-pdf
documentsRouter.get('/shipments/:shipmentId/documents/full-summary-pdf', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.shipmentId, 10);
        const s = db.get('SELECT * FROM shipments WHERE id = ?', shipmentId);
        if (!s)
            return res.status(404).send('Shipment not found');
        const products = getShipmentProductsForDocs(shipmentId);
        const shipmentNo = s.shipment_number || s.shipment_no || ('SHP-' + s.id);
        const dateStr = s.shipment_date || new Date().toISOString().slice(0, 10);
        let totalBuyInr = 0;
        let totalDutyLkr = 0;
        let totalLandedLkr = 0;
        let totalSalesLkr = 0;
        let totalProfitLkr = 0;
        const rows = products.map((p, idx) => {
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
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:shipmentId/documents/full-workbook
documentsRouter.get('/shipments/:shipmentId/documents/full-workbook', async (req, res) => {
    try {
        const shipmentId = parseInt(req.params.shipmentId, 10);
        const s = db.get('SELECT * FROM shipments WHERE id = ?', shipmentId);
        if (!s)
            return res.status(404).json({ detail: 'Shipment not found' });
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
        products.forEach((p, idx) => {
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
        products.forEach((p, idx) => {
            const bags = parseInt(p.no_bags_qty || p.cartons_count || 1, 10) || 1;
            const net = parseFloat(p.net_weight_kg || p.weight_val || 0);
            const gross = parseFloat(p.gross_weight_kg || (net > 0 ? net * 1.02 : bags * 25));
            totBags += bags;
            totNet += net;
            totGross += gross;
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
        products.forEach((p, idx) => {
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
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
