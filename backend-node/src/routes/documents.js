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
        const workbook = new ExcelJS.Workbook();
        const sheet = workbook.addWorksheet('Indian Commercial Invoice');
        sheet.columns = [
            { header: 'SL NO', key: 'sl', width: 8 },
            { header: 'DESCRIPTION', key: 'desc', width: 35 },
            { header: 'HSN CODE', key: 'hsn', width: 15 },
            { header: 'QTY', key: 'qty', width: 10 },
            { header: 'UNIT', key: 'unit', width: 10 },
            { header: 'RATE (INR)', key: 'rate', width: 15 },
            { header: 'AMOUNT (INR)', key: 'amount', width: 18 },
        ];
        sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
        sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
        let sl = 1;
        let grandTotal = 0;
        for (const p of products) {
            const qty = parseFloat(p.quantity || 1);
            const rate = parseFloat(p.indian_price || p.purchase_price || 0);
            const total = qty * rate;
            grandTotal += total;
            sheet.addRow({
                sl: sl++,
                desc: p.product_name,
                hsn: p.hsn_code || '-',
                qty,
                unit: p.unit || 'PCS',
                rate: Math.round(rate * 100) / 100,
                amount: Math.round(total * 100) / 100,
            });
        }
        const totalRow = sheet.addRow({
            sl: '',
            desc: 'TOTAL',
            hsn: '',
            qty: '',
            unit: '',
            rate: '',
            amount: Math.round(grandTotal * 100) / 100,
        });
        totalRow.font = { bold: true };
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename=Indian_Invoice_${s.shipment_no.replace(/\//g, '_')}.xlsx`);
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
