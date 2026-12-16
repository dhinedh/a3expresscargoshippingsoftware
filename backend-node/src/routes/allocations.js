import { Router } from 'express';
import multer from 'multer';
import * as XLSX from 'xlsx';
import { db } from '../db/sqlite.js';
import { recalculateShipment } from '../services/calculationEngine.js';
import { calculateProductDuty } from './quotationSimulator.js';
export const allocationsRouter = Router();
const upload = multer({ storage: multer.memoryStorage() });
// ── Ensure all tables exist (idempotent, safe to run on every startup) ─────────
db.exec(`
  CREATE TABLE IF NOT EXISTS customer_quotation_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shipment_id INTEGER NOT NULL,
    requirement_id INTEGER,
    vendor_id INTEGER,
    product_name TEXT NOT NULL,
    hsn_code TEXT,
    quantity REAL DEFAULT 1.0,
    unit TEXT DEFAULT 'PCS',
    unit_price_inr REAL DEFAULT 0.0,
    unit_cost_lkr REAL DEFAULT 0.0,
    estimated_selling_price_lkr REAL DEFAULT 0.0,
    customer_target_price REAL,
    approval_status TEXT DEFAULT 'PENDING',
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS customer_quotation_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shipment_id INTEGER NOT NULL,
    quotation_item_id INTEGER,
    product_name TEXT NOT NULL,
    action_type TEXT NOT NULL,
    old_value TEXT,
    new_value TEXT,
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS shipment_vendor_payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shipment_id INTEGER NOT NULL,
    vendor_id INTEGER NOT NULL,
    payment_ref TEXT NOT NULL,
    payment_type TEXT DEFAULT 'ADVANCE',
    amount_paid REAL DEFAULT 0.0,
    currency TEXT DEFAULT 'INR',
    payment_date TEXT,
    payment_method TEXT DEFAULT 'BANK_TT',
    status TEXT DEFAULT 'COMPLETED',
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS shipment_purchase_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shipment_id INTEGER NOT NULL,
    vendor_id INTEGER NOT NULL,
    po_number TEXT NOT NULL,
    po_date TEXT,
    total_amount REAL DEFAULT 0.0,
    currency TEXT DEFAULT 'INR',
    status TEXT DEFAULT 'CONFIRMED',
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS shipment_actual_vendor_invoice_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shipment_id INTEGER NOT NULL,
    vendor_id INTEGER,
    product_name TEXT NOT NULL,
    proforma_price REAL DEFAULT 0.0,
    actual_price REAL DEFAULT 0.0,
    proforma_cartons INTEGER DEFAULT 0,
    actual_cartons INTEGER DEFAULT 0,
    proforma_units REAL DEFAULT 0.0,
    actual_units REAL DEFAULT 0.0,
    proforma_net_weight_kg REAL DEFAULT 0.0,
    actual_net_weight_kg REAL DEFAULT 0.0,
    proforma_gross_weight_kg REAL DEFAULT 0.0,
    actual_gross_weight_kg REAL DEFAULT 0.0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )
`);
db.exec(`
  CREATE TABLE IF NOT EXISTS shipment_packing_lists (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shipment_id INTEGER NOT NULL,
    vendor_id INTEGER,
    pl_number TEXT NOT NULL,
    generated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    notes TEXT
  )
`);
try {
    db.exec(`ALTER TABLE shipment_packing_lists ADD COLUMN vendor_id INTEGER`);
}
catch { /* column already exists */ }
try {
    db.exec(`ALTER TABLE shipment_vendor_proforma_items ADD COLUMN unit_type TEXT DEFAULT 'PCS'`);
}
catch { /* column already exists */ }
db.exec(`
  CREATE TABLE IF NOT EXISTS shipment_packing_list_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    packing_list_id INTEGER NOT NULL,
    product_name TEXT NOT NULL,
    cartons_count REAL DEFAULT 0,
    qty_units REAL DEFAULT 0.0,
    net_weight_kg REAL DEFAULT 0.0,
    gross_weight_kg REAL DEFAULT 0.0,
    cbm REAL DEFAULT 0.0,
    notes TEXT
  )
`);
// ───────────────────────────────────────────────────────────────────────────────
// GET /api/v1/shipments/:id/allocations
allocationsRouter.get('/:id/allocations', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const rows = db.all(`SELECT sva.*, v.name as vendor_name, scr.product_name
       FROM shipment_vendor_allocations sva
       LEFT JOIN vendors v ON sva.vendor_id = v.id
       LEFT JOIN shipment_customer_requirements scr ON sva.requirement_id = scr.id
       WHERE sva.shipment_id = ?
       ORDER BY sva.id ASC`, shipmentId);
        res.json(rows);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST /api/v1/shipments/:id/allocations
allocationsRouter.post('/:id/allocations', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const body = req.body;
        const result = db.run(`INSERT INTO shipment_vendor_allocations (
        shipment_id, requirement_id, vendor_id, allocated_quantity,
        allocated_unit, status, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`, shipmentId, body.requirement_id, body.vendor_id, body.allocated_quantity || 1.0, body.allocated_unit || 'KG', body.status || 'PENDING_PI', body.notes || null);
        const created = db.get(`SELECT * FROM shipment_vendor_allocations WHERE id = ?`, result.lastInsertRowid);
        res.status(201).json(created);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:id/vendors/:vendorId/rfq/pdf
allocationsRouter.get('/:id/vendors/:vendorId/rfq/pdf', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const vendorId = parseInt(req.params.vendorId, 10);
        const s = db.get(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
        if (!s)
            return res.status(404).json({ detail: 'Shipment not found' });
        const vendor = db.get(`SELECT * FROM vendors WHERE id = ?`, vendorId);
        const allocs = db.all(`SELECT sva.*, scr.product_name, scr.hsn_code, scr.unit as req_unit, scr.notes as req_notes
       FROM shipment_vendor_allocations sva
       LEFT JOIN shipment_customer_requirements scr ON sva.requirement_id = scr.id
       WHERE sva.shipment_id = ? AND sva.vendor_id = ?
       ORDER BY sva.id ASC`, shipmentId, vendorId);
        const shipmentNo = s.shipment_number || s.shipment_no || `SHP-${s.id}`;
        const esc = (v) => String(v ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
        const rowsHtml = allocs.length === 0
            ? `<tr><td colspan="6" style="text-align:center;padding:24px;color:#64748b;">No products allocated to this vendor yet.</td></tr>`
            : allocs
                .map((a, i) => `<tr>
                <td>${i + 1}</td>
                <td><strong>${esc(a.product_name || `Requirement #${a.requirement_id}`)}</strong></td>
                <td style="font-family:monospace;">${esc(a.hsn_code || '-')}</td>
                <td style="text-align:right;font-weight:700;">${esc(a.allocated_quantity)}</td>
                <td>${esc(a.allocated_unit || a.req_unit || 'PCS')}</td>
                <td>${esc(a.notes || a.req_notes || '-')}</td>
              </tr>`)
                .join('');
        const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Vendor RFQ - ${esc(vendor?.name || `Vendor #${vendorId}`)} (${esc(shipmentNo)})</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; margin: 0; padding: 24px; background: #f8fafc; }
    .toolbar { max-width: 860px; margin: 0 auto 14px; display: flex; justify-content: flex-end; }
    .btn { background: #1d4ed8; color: #fff; border: none; padding: 10px 18px; border-radius: 8px; font-weight: 600; font-size: 13px; cursor: pointer; }
    .sheet { max-width: 860px; margin: 0 auto; background: #fff; padding: 34px 38px; border: 1px solid #e2e8f0; border-radius: 10px; }
    .hdr { display: flex; justify-content: space-between; border-bottom: 2px solid #1e293b; padding-bottom: 16px; margin-bottom: 20px; }
    .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 20px; font-size: 12px; }
    .box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; line-height: 1.6; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th { background: #1e293b; color: #fff; padding: 9px 10px; text-align: left; font-size: 11px; text-transform: uppercase; }
    td { padding: 9px 10px; border-bottom: 1px solid #e2e8f0; }
    @media print { body { background: #fff; padding: 0; } .toolbar { display: none; } .sheet { border: none; padding: 16px; } }
  </style>
</head>
<body>
  <div class="toolbar"><button class="btn" onclick="window.print()">Print / Save as PDF</button></div>
  <div class="sheet">
    <div class="hdr">
      <div><strong style="font-size:19px;">A3 EXPRESS CARGO</strong><div style="font-size:12px;color:#64748b;">Request For Quotation (RFQ)</div></div>
      <div style="text-align:right;font-size:12px;"><strong style="font-size:16px;color:#1d4ed8;">VENDOR RFQ</strong><div>Shipment: ${esc(shipmentNo)}</div></div>
    </div>
    <div class="meta">
      <div class="box">
        <div style="font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;">Supplier / Vendor</div>
        <strong>${esc(vendor?.name || `Vendor #${vendorId}`)}</strong><br/>
        Code: ${esc(vendor?.code || '-')}<br/>
        ${vendor?.phone ? `Phone: ${esc(vendor.phone)}<br/>` : ''}
        ${vendor?.email ? `Email: ${esc(vendor.email)}` : ''}
      </div>
      <div class="box">
        <div style="font-size:10px;font-weight:700;color:#64748b;text-transform:uppercase;">Shipment Info</div>
        <strong>Date:</strong> ${esc(s.shipment_date || new Date().toISOString().slice(0, 10))}<br/>
        <strong>Destination:</strong> ${esc(s.destination || 'Colombo Port, Sri Lanka')}<br/>
        <strong>Allocated Items:</strong> ${allocs.length}
      </div>
    </div>
    <table>
      <thead>
        <tr><th>#</th><th>Product / SKU</th><th>HSN Code</th><th style="text-align:right;">Qty</th><th>Unit</th><th>Notes</th></tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <div style="margin-top:24px;font-size:11px;color:#64748b;">Please reply with your Proforma Invoice (unit price, cartons, units/carton, net &amp; gross weight).</div>
  </div>
</body>
</html>`;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(html);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:id/vendors/:vendorId/rfq/excel
allocationsRouter.get('/:id/vendors/:vendorId/rfq/excel', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const vendorId = parseInt(req.params.vendorId, 10);
        const s = db.get(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
        if (!s)
            return res.status(404).json({ detail: 'Shipment not found' });
        const vendor = db.get(`SELECT * FROM vendors WHERE id = ?`, vendorId);
        const allocs = db.all(`SELECT sva.*, scr.product_name, scr.hsn_code, scr.unit as req_unit, scr.notes as req_notes
       FROM shipment_vendor_allocations sva
       LEFT JOIN shipment_customer_requirements scr ON sva.requirement_id = scr.id
       WHERE sva.shipment_id = ? AND sva.vendor_id = ?
       ORDER BY sva.id ASC`, shipmentId, vendorId);
        const rows = allocs.map((a, idx) => ({
            'SL NO': idx + 1,
            'PRODUCT NAME': a.product_name || `Requirement #${a.requirement_id}`,
            'HSN CODE': a.hsn_code || '',
            'REQUIRED QTY': Number(a.allocated_quantity) || 1,
            'UNIT': a.allocated_unit || a.req_unit || 'PCS',
            'UNIT PRICE (INR)': '',
            'CARTONS': '',
            'UNITS PER CARTON': '',
            'NET WT (KG)': '',
            'GROSS WT (KG)': '',
            'NOTES': a.notes || a.req_notes || '',
        }));
        const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ 'PRODUCT NAME': 'No allocated items yet' }]);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Vendor RFQ');
        const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
        const safeVendor = (vendor?.code || `VENDOR_${vendorId}`).replace(/[^a-zA-Z0-9_-]/g, '_');
        const safeShp = (s.shipment_number || s.shipment_no || `SHP_${s.id}`).replace(/\//g, '_');
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename=RFQ_${safeVendor}_${safeShp}.xlsx`);
        res.send(buf);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:id/proforma-items
allocationsRouter.get('/:id/proforma-items', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const rows = db.all(`SELECT svpi.*, v.name as vendor_name, v.code as vendor_code
       FROM shipment_vendor_proforma_items svpi
       LEFT JOIN vendors v ON svpi.vendor_id = v.id
       WHERE svpi.shipment_id = ?
       ORDER BY svpi.id ASC`, shipmentId);
        const spRows = db.all(`SELECT * FROM shipment_products WHERE shipment_id = ?`, shipmentId);
        const spMap = new Map();
        for (const sp of spRows) {
            if (sp.product_name)
                spMap.set(sp.product_name.trim().toLowerCase(), sp);
        }
        const mapped = rows.map((r) => {
            let cartons = Number(r.cartons_count) || 1;
            let unitsPerCtn = Number(r.units_per_carton) || 1;
            let qty = Number(r.proforma_qty) || 0;
            let unitWt = Number(r.unit_weight_val) || 0;
            if (unitWt <= 0 && r.product_name) {
                const wtMatch = String(r.product_name).match(/(\d+(?:\.\d+)?)\s*(kg|kgs|g|gm|gms|ml|l)\b/i);
                if (wtMatch) {
                    const val = parseFloat(wtMatch[1]);
                    const u = wtMatch[2].toLowerCase();
                    unitWt = u === 'g' || u === 'gm' || u === 'gms' || u === 'ml' ? val / 1000 : val;
                }
                else {
                    try {
                        const ie = db.get(`SELECT weight_val, weight_unit FROM item_entries WHERE LOWER(TRIM(item_name)) = ?`, r.product_name.trim().toLowerCase());
                        if (ie && Number(ie.weight_val) > 0) {
                            const u = String(ie.weight_unit || 'KG').toLowerCase();
                            unitWt = u === 'g' || u === 'gm' || u === 'gms' ? Number(ie.weight_val) / 1000 : Number(ie.weight_val);
                        }
                    }
                    catch { /* ignore */ }
                    if (unitWt <= 0)
                        unitWt = 1.0;
                }
            }
            const hadDefaultOneCtn = unitsPerCtn <= 1 && cartons > 1 && (qty === cartons || qty === 0);
            if (hadDefaultOneCtn) {
                unitsPerCtn = unitWt >= 1 ? 20 : unitWt === 0.5 ? 60 : 100;
                qty = cartons * unitsPerCtn;
            }
            let netWt = hadDefaultOneCtn ? Number((qty * unitWt).toFixed(2)) : (Number(r.net_weight_kg) || 0);
            let grossWt = hadDefaultOneCtn ? Number((netWt * 1.05).toFixed(2)) : (Number(r.gross_weight_kg) || 0);
            let totalPayable = Number(r.total_payable) || 0;
            let price = Number(r.proforma_price) || 0;
            // Normalize legacy Bags rows where cartons was saved as 1 and qty held bag count
            if (cartons <= 1 && qty > 1 && unitsPerCtn > 1 && qty !== cartons * unitsPerCtn) {
                cartons = qty >= unitsPerCtn ? Math.ceil(qty / unitsPerCtn) : Math.round(qty);
            }
            const expectedQty = cartons * unitsPerCtn;
            if (unitsPerCtn > 1 && expectedQty > 0) {
                const expectedNet = unitWt > 0 ? Math.round(expectedQty * unitWt * 100) / 100 : netWt;
                const expectedGross = expectedNet > 0 ? Math.round(expectedNet * 1.05 * 100) / 100 : grossWt;
                const expectedTotal = totalPayable > 0 ? totalPayable : Math.round(qty * price * 100) / 100;
                const expectedPrice = expectedTotal > 0 ? Math.round((expectedTotal / expectedQty) * 100) / 100 : price;
                if (qty !== expectedQty ||
                    Math.abs(netWt - expectedNet) > 0.05 ||
                    Number(r.cartons_count) !== cartons) {
                    qty = expectedQty;
                    netWt = expectedNet;
                    grossWt = expectedGross;
                    totalPayable = expectedTotal;
                    price = expectedPrice;
                    try {
                        db.run(`UPDATE shipment_vendor_proforma_items
               SET cartons_count = ?, proforma_qty = ?, unit_weight_val = ?, net_weight_kg = ?, gross_weight_kg = ?, proforma_price = ?, total_payable = ?
               WHERE id = ?`, cartons, qty, unitWt, netWt, grossWt, price, totalPayable, r.id);
                    }
                    catch { /* ignore */ }
                }
            }
            const sp = spMap.get(r.product_name?.trim().toLowerCase());
            const effectiveUnitPrice = hadDefaultOneCtn && totalPayable > 0 && qty > 0 ? Number((totalPayable / qty).toFixed(2)) : price;
            let calculatedDutyLkr = Number(sp?.calculated_duty_lkr) || 0;
            if (effectiveUnitPrice > 0) {
                const lkrInrRate = 3.59;
                const perUnitWeightKg = qty > 0 && netWt > 0 ? netWt / qty : unitWt || 1;
                const dutyRes = calculateProductDuty({
                    productName: r.product_name || '',
                    hsnCode: sp?.hsn_code || '',
                    baseCostLkr: effectiveUnitPrice * lkrInrRate,
                    weightKg: perUnitWeightKg,
                });
                calculatedDutyLkr = dutyRes.dutyPerPktLkr;
            }
            const totalDutyLkr = Number((calculatedDutyLkr * qty).toFixed(2));
            return {
                ...r,
                cartons_count: cartons,
                units_per_carton: unitsPerCtn,
                proforma_qty: qty,
                unit_weight_val: unitWt,
                net_weight_kg: netWt,
                gross_weight_kg: grossWt,
                proforma_price: hadDefaultOneCtn && totalPayable > 0 && qty > 0 ? Number((totalPayable / qty).toFixed(2)) : price,
                total_payable: totalPayable,
                calculated_duty_lkr: calculatedDutyLkr,
                total_duty_lkr: totalDutyLkr,
                general_duty_rate: sp?.general_duty_rate || null,
                vat_rate: sp?.vat_rate || null,
                vendor: r.vendor_id ? { id: r.vendor_id, name: r.vendor_name, code: r.vendor_code } : null,
            };
        });
        res.json(mapped);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST /api/v1/shipments/:id/proforma-items
allocationsRouter.post('/:id/proforma-items', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const body = req.body;
        const proformaQty = Number(body.proforma_qty) || 1.0;
        let proformaPrice = Number(body.proforma_price) || 0.0;
        let totalPayable = Number(body.total_payable) || 0.0;
        if (proformaPrice <= 0 && totalPayable > 0 && proformaQty > 0) {
            proformaPrice = Math.round((totalPayable / proformaQty) * 100) / 100;
        }
        else if (totalPayable <= 0 && proformaPrice > 0) {
            totalPayable = Math.round(proformaQty * proformaPrice * 100) / 100;
        }
        const result = db.run(`INSERT INTO shipment_vendor_proforma_items (
        shipment_id, allocation_id, vendor_id, product_name, sku, hsn_code,
        proforma_qty, cartons_count, units_per_carton, unit_weight_val, unit_weight_unit,
        net_weight_kg, gross_weight_kg, proforma_price, mrp, discount_pct, gst_pct,
        total_payable, currency, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`, shipmentId, body.allocation_id || null, body.vendor_id, body.product_name, body.sku || '', body.hsn_code || null, proformaQty, Number(body.cartons_count ?? body.no_bags_qty) || 0, Number(body.units_per_carton ?? body.pkt_size_g) || 0, Number(body.unit_weight_val) || 0.0, body.unit_weight_unit || 'KG', Number(body.net_weight_kg) || 0.0, Number(body.gross_weight_kg) || 0.0, proformaPrice, Number(body.mrp) || 0.0, Number(body.discount_pct) || 0.0, Number(body.gst_pct) || 0.0, totalPayable, body.currency || 'INR', body.notes ?? body.remarks ?? null);
        const created = db.get(`SELECT * FROM shipment_vendor_proforma_items WHERE id = ?`, result.lastInsertRowid);
        const vendor = created?.vendor_id ? db.get(`SELECT * FROM vendors WHERE id = ?`, created.vendor_id) : null;
        res.status(201).json({ ...created, vendor: vendor || null });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// PUT /api/v1/shipments/:id/proforma-items/:itemId
allocationsRouter.put('/:id/proforma-items/:itemId', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const itemId = parseInt(req.params.itemId, 10);
        const body = req.body;
        db.run(`UPDATE shipment_vendor_proforma_items SET
        vendor_id = COALESCE(?, vendor_id),
        allocation_id = COALESCE(?, allocation_id),
        product_name = COALESCE(?, product_name),
        sku = COALESCE(?, sku),
        hsn_code = COALESCE(?, hsn_code),
        proforma_qty = COALESCE(?, proforma_qty),
        cartons_count = COALESCE(?, cartons_count),
        units_per_carton = COALESCE(?, units_per_carton),
        unit_weight_val = COALESCE(?, unit_weight_val),
        unit_weight_unit = COALESCE(?, unit_weight_unit),
        net_weight_kg = COALESCE(?, net_weight_kg),
        gross_weight_kg = COALESCE(?, gross_weight_kg),
        proforma_price = COALESCE(?, proforma_price),
        mrp = COALESCE(?, mrp),
        discount_pct = COALESCE(?, discount_pct),
        gst_pct = COALESCE(?, gst_pct),
        total_payable = COALESCE(?, total_payable),
        currency = COALESCE(?, currency),
        notes = COALESCE(?, notes)
      WHERE id = ? AND shipment_id = ?`, body.vendor_id ?? null, body.allocation_id ?? null, body.product_name ?? null, body.sku ?? null, body.hsn_code ?? null, body.proforma_qty ?? null, body.cartons_count ?? body.no_bags_qty ?? null, body.units_per_carton ?? body.pkt_size_g ?? null, body.unit_weight_val ?? null, body.unit_weight_unit ?? null, body.net_weight_kg ?? null, body.gross_weight_kg ?? null, body.proforma_price ?? null, body.mrp ?? null, body.discount_pct ?? null, body.gst_pct ?? null, body.total_payable ?? null, body.currency ?? null, body.notes ?? body.remarks ?? null, itemId, shipmentId);
        const updated = db.get(`SELECT * FROM shipment_vendor_proforma_items WHERE id = ?`, itemId);
        const vendor = updated?.vendor_id ? db.get(`SELECT * FROM vendors WHERE id = ?`, updated.vendor_id) : null;
        res.json({ ...updated, vendor: vendor || null });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// DELETE /api/v1/shipments/:id/proforma-items/:itemId
allocationsRouter.delete('/:id/proforma-items/:itemId', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const itemId = parseInt(req.params.itemId, 10);
        db.run(`DELETE FROM shipment_vendor_proforma_items WHERE id = ? AND shipment_id = ?`, itemId, shipmentId);
        res.json({ message: 'Proforma item deleted' });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST /api/v1/shipments/:id/proforma/upload-excel
allocationsRouter.post('/:id/proforma/upload-excel', upload.single('file'), (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        if (!req.file)
            return res.status(400).json({ detail: 'No Excel file uploaded' });
        const s = db.get(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
        if (!s)
            return res.status(404).json({ detail: 'Shipment not found' });
        const queryVendorId = req.query.vendor_id ? Number(req.query.vendor_id) : null;
        const allocVendor = db.get(`SELECT vendor_id FROM shipment_vendor_allocations WHERE shipment_id = ? LIMIT 1`, shipmentId);
        const firstVendor = db.get(`SELECT id FROM vendors ORDER BY id ASC LIMIT 1`);
        const allVendors = db.all(`SELECT * FROM vendors`);
        const defaultVendorId = queryVendorId || allocVendor?.vendor_id || firstVendor?.id || 1;
        const workbook = XLSX.read(req.file.buffer, { type: 'buffer' });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const rawRows = XLSX.utils.sheet_to_json(sheet);
        const createdItems = [];
        for (const raw of rawRows) {
            const r = {};
            for (const [k, v] of Object.entries(raw)) {
                const normKey = String(k).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
                r[normKey] = v;
            }
            const pName = r.product_name || r.product_sku_name || r.product || r.description || r.description_of_goods || r.item_name;
            if (!pName || !String(pName).trim())
                continue;
            const cleanName = String(pName).trim();
            let vendorId = defaultVendorId;
            const vText = String(r.vendor || r.vendor_name || r.supplier || '').trim().toLowerCase();
            const vCode = String(r.vendor_code || '').trim().toLowerCase();
            if (vText || vCode) {
                const matchedV = allVendors.find((v) => (vText && (String(v.name || '').toLowerCase() === vText || String(v.code || '').toLowerCase() === vText)) ||
                    (vCode && String(v.code || '').toLowerCase() === vCode));
                if (matchedV)
                    vendorId = matchedV.id;
            }
            else if (cleanName.toUpperCase().includes('NAGA')) {
                const nagaV = allVendors.find(v => (v.name || '').toLowerCase().includes('naga'));
                if (nagaV)
                    vendorId = nagaV.id;
            }
            const cleanNum = (val, fallback = 0) => {
                if (val === null || val === undefined || val === '')
                    return fallback;
                const n = parseFloat(String(val).replace(/,/g, '').trim());
                return isNaN(n) ? fallback : n;
            };
            const unitType = String(r.unit_type || r.unit || r.uom || 'PCS').trim() || 'PCS';
            const rawQty = cleanNum(r.proforma_qty ?? r.total_qty ?? r.quantity ?? r.qty ?? r.required_qty, 0);
            const rawUnitsPerCtn = Math.round(cleanNum(r.unit_per_carton ?? r.unit_per_corton ?? r.units_per_carton ?? r.units_ctn ?? r.pcs_per_ctn, 0));
            const rawCartons = Math.round(cleanNum(r.cartons_count ?? r.cartons ?? r.no_of_pkgs ?? r.pkgs, 0));
            const unitsPerCtn = rawUnitsPerCtn || 1;
            let cartons = 1;
            let qty = 1;
            if (rawCartons > 0) {
                cartons = rawCartons;
                qty = rawQty > 0 ? Math.round(rawQty) : cartons * unitsPerCtn;
            }
            else if (rawQty > 0) {
                if (unitsPerCtn > 1 && rawQty >= unitsPerCtn) {
                    cartons = Math.ceil(rawQty / unitsPerCtn);
                    qty = Math.round(rawQty);
                }
                else {
                    cartons = Math.round(rawQty);
                    qty = cartons * unitsPerCtn;
                }
            }
            let unitWt = cleanNum(r.unit_weight_val ?? r.unit_weight_kg ?? r.unit_wt ?? r.unit_wt_kg, 0);
            if (unitWt <= 0) {
                const wtMatch = cleanName.match(/(\d+(?:\.\d+)?)\s*(kg|kgs|g|gm|gms|ml|l)\b/i);
                if (wtMatch) {
                    const val = parseFloat(wtMatch[1]);
                    const u = wtMatch[2].toLowerCase();
                    unitWt = u === 'g' || u === 'gm' || u === 'gms' || u === 'ml' ? val / 1000 : val;
                }
                else {
                    try {
                        const ie = db.get(`SELECT weight_val, weight_unit FROM item_entries WHERE LOWER(TRIM(item_name)) = ?`, cleanName.toLowerCase());
                        if (ie && Number(ie.weight_val) > 0) {
                            const u = String(ie.weight_unit || 'KG').toLowerCase();
                            unitWt = u === 'g' || u === 'gm' || u === 'gms' ? Number(ie.weight_val) / 1000 : Number(ie.weight_val);
                        }
                    }
                    catch { /* ignore */ }
                    if (unitWt <= 0)
                        unitWt = 1.0;
                }
            }
            const netWt = cleanNum(r.net_weight_kg ?? r.net_wt ?? r.net_wt_kg, qty * unitWt);
            const grossWt = cleanNum(r.gross_weight_kg ?? r.gross_wt ?? r.gross_wt_kg, netWt > 0 ? netWt * 1.05 : 0);
            let price = cleanNum(r.proforma_price ?? r.price_per_unit ?? r.unit_price ?? r.unit_price_inr ?? r.rate ?? r.price, 0);
            const netPricePerKg = cleanNum(r.net_price_per_kg ?? r.net_price_kg ?? r.net_price ?? r.price_per_kg, 0);
            const mrp = cleanNum(r.mrp, 0);
            const discountPct = cleanNum(r.discount_pct ?? r.discount, 0);
            const gstPct = cleanNum(r.gst_pct ?? r.gst, 0);
            let totalPayable = cleanNum(r.total_payable ?? r.total_price ?? r.total_amount ?? r.amount, 0);
            if (totalPayable <= 0 && netPricePerKg > 0) {
                totalPayable = Math.round((netWt > 0 ? netWt * netPricePerKg : qty * netPricePerKg) * 100) / 100;
            }
            if (price <= 0 && totalPayable > 0 && qty > 0) {
                price = Math.round((totalPayable / qty) * 100) / 100;
            }
            else if (totalPayable <= 0 && price > 0) {
                totalPayable = Math.round(qty * price * 100) / 100;
            }
            const hsn = r.hsn_code || r.hs_code || r.hsn ? String(r.hsn_code || r.hs_code || r.hsn).trim() : null;
            const sku = r.sku ? String(r.sku).trim() : null;
            const currency = String(r.currency || 'INR').trim().toUpperCase();
            const notes = r.notes || r.remarks ? String(r.notes || r.remarks).trim() : null;
            const existingPi = db.get(`SELECT id FROM shipment_vendor_proforma_items WHERE shipment_id = ? AND vendor_id = ? AND LOWER(TRIM(product_name)) = LOWER(?)`, shipmentId, vendorId, cleanName);
            if (existingPi) {
                db.run(`UPDATE shipment_vendor_proforma_items SET
            sku = COALESCE(?, sku),
            hsn_code = COALESCE(?, hsn_code),
            unit_type = ?,
            proforma_qty = ?,
            cartons_count = ?,
            units_per_carton = ?,
            unit_weight_val = ?,
            net_weight_kg = ?,
            gross_weight_kg = ?,
            proforma_price = ?,
            mrp = ?,
            discount_pct = ?,
            gst_pct = ?,
            total_payable = ?,
            currency = ?,
            notes = COALESCE(?, notes)
           WHERE id = ?`, sku, hsn, unitType, qty, cartons, unitsPerCtn, unitWt, Math.round(netWt * 100) / 100, Math.round(grossWt * 100) / 100, price, mrp, discountPct, gstPct, Math.round(totalPayable * 100) / 100, currency, notes, existingPi.id);
                createdItems.push(db.get(`SELECT * FROM shipment_vendor_proforma_items WHERE id = ?`, existingPi.id));
            }
            else {
                const ins = db.run(`INSERT INTO shipment_vendor_proforma_items (
            shipment_id, allocation_id, vendor_id, product_name, sku, hsn_code, unit_type,
            proforma_qty, cartons_count, units_per_carton, unit_weight_val, unit_weight_unit,
            net_weight_kg, gross_weight_kg, proforma_price, mrp, discount_pct, gst_pct,
            total_payable, currency, notes, created_at
          ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'KG', ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`, shipmentId, vendorId, cleanName, sku, hsn, unitType, qty, cartons, unitsPerCtn, unitWt, Math.round(netWt * 100) / 100, Math.round(grossWt * 100) / 100, price, mrp, discountPct, gstPct, Math.round(totalPayable * 100) / 100, currency, notes);
                createdItems.push(db.get(`SELECT * FROM shipment_vendor_proforma_items WHERE id = ?`, ins.lastInsertRowid));
            }
        }
        if (createdItems.length === 0) {
            return res.status(400).json({ detail: 'No valid proforma rows found in uploaded Excel file.' });
        }
        const allItems = db.all(`SELECT svpi.*, v.name as vendor_name, v.code as vendor_code
       FROM shipment_vendor_proforma_items svpi
       LEFT JOIN vendors v ON svpi.vendor_id = v.id
       WHERE svpi.shipment_id = ?
       ORDER BY svpi.id ASC`, shipmentId).map((r) => ({
            ...r,
            vendor: r.vendor_id ? { id: r.vendor_id, name: r.vendor_name || `Vendor #${r.vendor_id}`, code: r.vendor_code || '' } : undefined,
        }));
        res.status(201).json(allItems);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:id/proforma/excel-template (and /shipments/proforma/excel-template)
allocationsRouter.get(['/:id/proforma/excel-template', '/proforma/excel-template'], (req, res) => {
    try {
        const shipmentId = req.params.id ? parseInt(req.params.id, 10) : null;
        const queryVendorId = req.query.vendor_id ? Number(req.query.vendor_id) : null;
        const pickedVendor = queryVendorId ? db.get(`SELECT * FROM vendors WHERE id = ?`, queryVendorId) : null;
        const allocRows = shipmentId
            ? db.all(`SELECT sva.*, v.name as vendor_name, v.code as vendor_code,
                  scr.product_name, scr.hsn_code, scr.required_quantity, scr.unit as req_unit, scr.notes as req_notes
           FROM shipment_vendor_allocations sva
           LEFT JOIN vendors v ON sva.vendor_id = v.id
           LEFT JOIN shipment_customer_requirements scr ON sva.requirement_id = scr.id
           WHERE sva.shipment_id = ?
           ORDER BY v.name ASC, sva.id ASC`, shipmentId)
            : [];
        const reqs = shipmentId
            ? db.all(`SELECT * FROM shipment_customer_requirements WHERE shipment_id = ? ORDER BY id ASC`, shipmentId)
            : [];
        const allocatedReqIds = new Set(allocRows.map((a) => Number(a.requirement_id)));
        const unallocatedReqs = reqs.filter((r) => !allocatedReqIds.has(Number(r.id)));
        const rows = [];
        for (const a of allocRows) {
            const qty = Number(a.allocated_quantity) || Number(a.required_quantity) || 12;
            rows.push({
                'Vendor Name': pickedVendor?.name || a.vendor_name || '',
                'Product Name': a.product_name || `Requirement #${a.requirement_id}`,
                'Unit Type': a.req_unit || 'Bags',
                'Quantity': qty,
                'Unit Per Carton': 1,
                'Price Per Unit': '',
                'Total Price': '',
            });
        }
        for (const r of unallocatedReqs) {
            const qty = Number(r.required_quantity) || 12;
            rows.push({
                'Vendor Name': pickedVendor?.name || '',
                'Product Name': r.product_name,
                'Unit Type': r.unit || 'Bags',
                'Quantity': qty,
                'Unit Per Carton': 1,
                'Price Per Unit': '',
                'Total Price': '',
            });
        }
        if (rows.length === 0) {
            rows.push({
                'Vendor Name': pickedVendor?.name || 'Sample Vendor',
                'Product Name': 'NAGA MAIDA 1KG',
                'Unit Type': 'Bags',
                'Quantity': 200,
                'Unit Per Carton': 25,
                'Price Per Unit': '',
                'Total Price': '',
            });
        }
        const ws = XLSX.utils.json_to_sheet(rows);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Proforma Template');
        const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename=Vendor_PI_Template${shipmentId ? `_${shipmentId}` : ''}.xlsx`);
        res.send(buf);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:id/proforma/export/excel
allocationsRouter.get('/:id/proforma/export/excel', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const items = db.all(`SELECT svpi.*, v.name as vendor_name
       FROM shipment_vendor_proforma_items svpi
       LEFT JOIN vendors v ON svpi.vendor_id = v.id
       WHERE svpi.shipment_id = ?
       ORDER BY svpi.id ASC`, shipmentId);
        const rows = items.map((p, idx) => ({
            'SL NO': idx + 1,
            'VENDOR': p.vendor_name || `Vendor #${p.vendor_id || ''}`,
            'PRODUCT NAME': p.product_name,
            'HSN CODE': p.hsn_code || '',
            'CARTONS': Number(p.cartons_count) || 0,
            'UNITS / CTN': Number(p.units_per_carton) || 0,
            'TOTAL QTY': Number(p.proforma_qty) || 0,
            'NET WT (KG)': Number(p.net_weight_kg) || 0,
            'GROSS WT (KG)': Number(p.gross_weight_kg) || 0,
            'UNIT PRICE': Number(p.proforma_price) || 0,
            'TOTAL AMOUNT': Number(p.total_payable) || (Number(p.proforma_qty) || 0) * (Number(p.proforma_price) || 0),
            'CURRENCY': p.currency || 'INR',
        }));
        const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ 'PRODUCT NAME': 'No proforma items yet' }]);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Vendor Proforma');
        const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename=Vendor_Proforma_SHP_${shipmentId}.xlsx`);
        res.send(buf);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:id/proforma/export/pdf
allocationsRouter.get('/:id/proforma/export/pdf', async (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const s = db.get(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
        const items = db.all(`SELECT svpi.*, v.name as vendor_name
       FROM shipment_vendor_proforma_items svpi
       LEFT JOIN vendors v ON svpi.vendor_id = v.id
       WHERE svpi.shipment_id = ?
       ORDER BY svpi.id ASC`, shipmentId);
        const shipmentNo = s?.shipment_number || s?.shipment_no || `SHP-${shipmentId}`;
        const PDFDocument = (await import('pdfkit')).default;
        const doc = new PDFDocument({ margin: 36, size: 'A4' });
        const chunks = [];
        doc.on('data', (c) => chunks.push(c));
        doc.on('end', () => {
            const pdfBuf = Buffer.concat(chunks);
            const cleanName = `Proforma_Invoice_${String(shipmentNo).replace(/[^a-zA-Z0-9_-]+/g, '_')}.pdf`;
            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader('Content-Disposition', `attachment; filename="${cleanName}"`);
            res.send(pdfBuf);
        });
        doc.fontSize(16).font('Helvetica-Bold').text(`PROFORMA INVOICE - ${shipmentNo}`, { align: 'center' });
        doc.moveDown(0.3);
        doc.fontSize(9).font('Helvetica').fillColor('#475569').text(`Date: ${new Date().toLocaleDateString('en-GB')} | Currency: INR`, { align: 'center' });
        doc.moveDown(0.8);
        const colX = [36, 62, 235, 285, 335, 390, 455, 559];
        const drawRow = (y, vals, isHeader = false) => {
            if (isHeader) {
                doc.rect(36, y, 523, 20).fill('#DCE6F1');
                doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8);
            }
            else {
                doc.fillColor('#0F172A').font('Helvetica').fontSize(8.5);
            }
            doc.text(vals[0], colX[0] + 3, y + 5, { width: colX[1] - colX[0] - 6, align: 'center' });
            doc.text(vals[1], colX[1] + 4, y + 5, { width: colX[2] - colX[1] - 8 });
            doc.text(vals[2], colX[2] + 3, y + 5, { width: colX[3] - colX[2] - 6, align: 'right' });
            doc.text(vals[3], colX[3] + 3, y + 5, { width: colX[4] - colX[3] - 6, align: 'right' });
            doc.text(vals[4], colX[4] + 3, y + 5, { width: colX[5] - colX[4] - 6, align: 'right' });
            doc.text(vals[5], colX[5] + 3, y + 5, { width: colX[6] - colX[5] - 6, align: 'right' });
            doc.text(vals[6], colX[6] + 3, y + 5, { width: colX[7] - colX[6] - 6, align: 'right' });
            doc.moveTo(36, y + 20).lineTo(559, y + 20).strokeColor('#CBD5E1').lineWidth(0.5).stroke();
        };
        let y = doc.y;
        drawRow(y, ['S.No', 'PRODUCT NAME', 'CARTONS', 'QTY', 'NET WT', 'PRICE (INR)', 'TOTAL (INR)'], true);
        y += 20;
        let grandTotal = 0;
        items.forEach((p, i) => {
            if (y > 760) {
                doc.addPage();
                y = 36;
                drawRow(y, ['S.No', 'PRODUCT NAME', 'CARTONS', 'QTY', 'NET WT', 'PRICE (INR)', 'TOTAL (INR)'], true);
                y += 20;
            }
            const cartons = Number(p.cartons_count) || 1;
            let unitsPerCtn = Number(p.units_per_carton) || 1;
            let qty = Number(p.proforma_qty) || 0;
            let unitWt = Number(p.unit_weight_val) || 1;
            if (unitsPerCtn <= 1 && cartons > 1 && (qty === cartons || qty === 0)) {
                unitsPerCtn = unitWt >= 1 ? 20 : unitWt === 0.5 ? 60 : 100;
                qty = cartons * unitsPerCtn;
            }
            const netWt = qty * unitWt;
            const amt = Number(p.total_payable) || qty * (Number(p.proforma_price) || 0);
            const unitPrice = amt > 0 && qty > 0 ? amt / qty : Number(p.proforma_price) || 0;
            grandTotal += amt;
            drawRow(y, [
                String(i + 1),
                String(p.product_name || ''),
                String(cartons),
                qty.toLocaleString('en-US'),
                `${netWt.toFixed(0)} kg`,
                unitPrice.toFixed(2),
                amt.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
            ]);
            y += 20;
        });
        doc.rect(36, y, 523, 22).fill('#F1F5F9');
        doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9);
        doc.text('TOTAL', colX[1] + 4, y + 6);
        doc.text(`INR ${grandTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, colX[5] + 3, y + 6, { width: colX[7] - colX[5] - 6, align: 'right' });
        doc.end();
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST /api/v1/shipments/:id/proforma/ocr-upload
allocationsRouter.post('/:id/proforma/ocr-upload', upload.single('file'), (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        if (!req.file)
            return res.status(400).json({ detail: 'No PDF/Image file uploaded' });
        res.json({
            message: `Processed ${req.file.originalname}. Please review or upload via Excel for bulk line items.`,
            filename: req.file.originalname,
            shipment_id: shipmentId,
            items: [],
        });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST /api/v1/shipments/:id/convert-to-products
allocationsRouter.post('/:id/convert-to-products', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const pItems = db.all(`SELECT * FROM shipment_vendor_proforma_items WHERE shipment_id = ?`, shipmentId);
        const s = db.get(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
        if (!s)
            return res.status(404).json({ detail: 'Shipment not found' });
        const custRows = db.all(`SELECT customer_id FROM shipment_customers WHERE shipment_id = ?`, shipmentId);
        const defaultCustId = custRows.length > 0 ? custRows[0].customer_id : 1;
        for (const item of pItems) {
            db.run(`INSERT INTO shipment_products (
          shipment_id, customer_id, product_name, hsn_code, quantity,
          unit, purchase_price, currency, weight_val, weight_unit,
          net_weight_kg, gross_weight_kg, no_bags_qty, pkt_size_g, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'KG', ?, ?, ?, ?, 1)`, shipmentId, defaultCustId, item.product_name, item.hsn_code, item.proforma_qty, 'PCS', item.proforma_price, item.currency, item.unit_weight_val, item.net_weight_kg, item.gross_weight_kg, item.cartons_count || 0, item.units_per_carton || 0);
        }
        recalculateShipment(shipmentId);
        res.json(s);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:id/preliminary-quotation
allocationsRouter.get('/:id/preliminary-quotation', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const shipment = db.get(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
        const lkrInrRate = Number(shipment?.lkr_inr_rate) || 3.65;
        const marginPct = Number(shipment?.colombo_invoice_margin_pct ?? shipment?.profit_margin_pct) || 15.0;
        // Sync any proforma items missing from customer_quotation_items
        const proformaItems = db.all(`SELECT * FROM shipment_vendor_proforma_items WHERE shipment_id = ? ORDER BY id ASC`, shipmentId);
        const existingQuotes = db.all(`SELECT * FROM customer_quotation_items WHERE shipment_id = ?`, shipmentId);
        for (const pi of proformaItems) {
            const alreadyExists = existingQuotes.some((q) => String(q.product_name || '').toLowerCase() === String(pi.product_name || '').toLowerCase() &&
                Number(q.vendor_id || 0) === Number(pi.vendor_id || 0));
            if (!alreadyExists) {
                const unitPriceInr = Number(pi.proforma_price) || 0;
                const unitCostLkr = lkrInrRate > 0 ? unitPriceInr / lkrInrRate : unitPriceInr;
                const estimatedSellingLkr = unitCostLkr * (1 + marginPct / 100);
                db.run(`INSERT INTO customer_quotation_items (
            shipment_id, vendor_id, product_name, hsn_code, quantity, unit,
            unit_price_inr, unit_cost_lkr, estimated_selling_price_lkr,
            approval_status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`, shipmentId, pi.vendor_id ?? null, pi.product_name, pi.hsn_code ?? null, Number(pi.proforma_qty) || 1, 'PCS', Math.round(unitPriceInr * 100) / 100, Math.round(unitCostLkr * 100) / 100, Math.round(estimatedSellingLkr * 100) / 100);
            }
        }
        const items = db.all(`SELECT cqi.*, v.name as vendor_name
       FROM customer_quotation_items cqi
       LEFT JOIN vendors v ON cqi.vendor_id = v.id
       WHERE cqi.shipment_id = ?
       ORDER BY cqi.id ASC`, shipmentId);
        res.json(items);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST /api/v1/shipments/:id/quotation/:itemId/approve
allocationsRouter.post('/:id/quotation/:itemId/approve', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const itemId = parseInt(req.params.itemId, 10);
        const { quantity, target_price } = req.body || {};
        db.run(`UPDATE customer_quotation_items SET
        quantity = COALESCE(?, quantity),
        customer_target_price = COALESCE(?, customer_target_price),
        approval_status = 'APPROVED',
        updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND shipment_id = ?`, quantity ?? null, target_price ?? null, itemId, shipmentId);
        const updated = db.get(`SELECT * FROM customer_quotation_items WHERE id = ?`, itemId);
        res.json(updated);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST /api/v1/shipments/:id/quotation/:itemId/remove
allocationsRouter.post('/:id/quotation/:itemId/remove', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const itemId = parseInt(req.params.itemId, 10);
        db.run(`UPDATE customer_quotation_items SET approval_status = 'REJECTED', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND shipment_id = ?`, itemId, shipmentId);
        const updated = db.get(`SELECT * FROM customer_quotation_items WHERE id = ?`, itemId);
        res.json(updated);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST /api/v1/shipments/:id/quotation/:itemId/negotiate
allocationsRouter.post('/:id/quotation/:itemId/negotiate', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const itemId = parseInt(req.params.itemId, 10);
        const { quantity, target_price, notes } = req.body || {};
        db.run(`UPDATE customer_quotation_items SET
        quantity = COALESCE(?, quantity),
        customer_target_price = COALESCE(?, customer_target_price),
        notes = COALESCE(?, notes),
        approval_status = 'NEGOTIATING',
        updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND shipment_id = ?`, quantity ?? null, target_price ?? null, notes ?? null, itemId, shipmentId);
        const updated = db.get(`SELECT * FROM customer_quotation_items WHERE id = ?`, itemId);
        res.json(updated);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:id/vendor-payments
allocationsRouter.get('/:id/vendor-payments', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const rows = db.all(`SELECT * FROM shipment_vendor_payments WHERE shipment_id = ? ORDER BY id DESC`, shipmentId);
        res.json(rows);
    }
    catch {
        res.json([]);
    }
});
// POST /api/v1/shipments/:id/vendor-payments
allocationsRouter.post('/:id/vendor-payments', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const src = { ...(req.body || {}), ...(req.query || {}) };
        const vendorId = Number(src.vendor_id);
        const totalPurchaseAmount = Number(src.total_purchase_amount) || 0;
        const advancePaid = Number(src.advance_paid ?? src.amount_paid) || 0;
        const paymentRef = String(src.payment_ref || `TT-${Date.now().toString().slice(-6)}`);
        const paymentMethod = String(src.payment_method || 'BANK_TT');
        const paymentType = String(src.payment_type || 'ADVANCE');
        const notes = src.notes ? String(src.notes) : '';
        if (!vendorId) {
            return res.status(400).json({ detail: 'vendor_id is required' });
        }
        const shipment = db.get(`SELECT id FROM shipments WHERE id = ?`, shipmentId);
        if (!shipment) {
            return res.status(404).json({ detail: 'Shipment not found' });
        }
        const balance = Math.max(0, totalPurchaseAmount - advancePaid);
        const status = balance <= 0.01 && totalPurchaseAmount > 0 ? 'COMPLETED' : 'PARTIAL_ADVANCE';
        const paymentDate = new Date().toISOString().slice(0, 10);
        const formattedNotes = `Total: ₹${totalPurchaseAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} | Advance: ₹${advancePaid.toLocaleString('en-IN', { minimumFractionDigits: 2 })} | Balance: ₹${balance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}. ${notes}`.trim();
        const result = db.run(`INSERT INTO shipment_vendor_payments (
        shipment_id, vendor_id, payment_ref, payment_type, amount_paid,
        currency, payment_date, payment_method, status, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, 'INR', ?, ?, ?, ?, CURRENT_TIMESTAMP)`, shipmentId, vendorId, paymentRef, paymentType, Math.round(advancePaid * 100) / 100, paymentDate, paymentMethod, status, formattedNotes);
        res.status(201).json({
            payment_id: result.lastInsertRowid,
            vendor_id: vendorId,
            total_purchase_amount: totalPurchaseAmount,
            advance_paid: advancePaid,
            balance_pending: balance,
            payment_ref: paymentRef,
            status,
        });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// DELETE /api/v1/shipments/:id/vendor-payments/:paymentId
allocationsRouter.delete('/:id/vendor-payments/:paymentId', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const paymentId = parseInt(req.params.paymentId, 10);
        const result = db.run(`DELETE FROM shipment_vendor_payments WHERE id = ? AND shipment_id = ?`, paymentId, shipmentId);
        if (result.changes === 0) {
            return res.status(404).json({ detail: 'Vendor payment not found' });
        }
        res.json({ deleted: true, payment_id: paymentId });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:id/vendor-payments/summary
allocationsRouter.get('/:id/vendor-payments/summary', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const pos = (() => {
            try {
                return db.all(`SELECT * FROM shipment_purchase_orders WHERE shipment_id = ?`, shipmentId);
            }
            catch {
                return [];
            }
        })();
        const allocs = (() => {
            try {
                return db.all(`SELECT * FROM shipment_vendor_allocations WHERE shipment_id = ?`, shipmentId);
            }
            catch {
                return [];
            }
        })();
        const payments = (() => {
            try {
                return db.all(`SELECT * FROM shipment_vendor_payments WHERE shipment_id = ?`, shipmentId);
            }
            catch {
                return [];
            }
        })();
        const proformaItems = (() => {
            try {
                return db.all(`SELECT * FROM shipment_vendor_proforma_items WHERE shipment_id = ?`, shipmentId);
            }
            catch {
                return [];
            }
        })();
        const vendorIdSet = new Set();
        for (const po of pos)
            if (po.vendor_id)
                vendorIdSet.add(Number(po.vendor_id));
        for (const a of allocs)
            if (a.vendor_id)
                vendorIdSet.add(Number(a.vendor_id));
        for (const p of payments)
            if (p.vendor_id)
                vendorIdSet.add(Number(p.vendor_id));
        if (vendorIdSet.size === 0) {
            for (const pi of proformaItems)
                if (pi.vendor_id)
                    vendorIdSet.add(Number(pi.vendor_id));
        }
        const summary = Array.from(vendorIdSet).map((vId) => {
            const vendor = db.get(`SELECT * FROM vendors WHERE id = ?`, vId);
            const vPayments = payments.filter((p) => Number(p.vendor_id) === vId);
            const vPo = pos.find((po) => Number(po.vendor_id) === vId);
            const vPis = proformaItems.filter((pi) => Number(pi.vendor_id) === vId);
            const poTotal = vPo ? Number(vPo.total_amount) || 0 : 0;
            const piTotal = vPis.reduce((acc, pi) => acc + (Number(pi.proforma_qty) || 0) * (Number(pi.proforma_price) || 0), 0);
            const totalPurchase = poTotal > 0 ? poTotal : piTotal;
            const advancePaid = vPayments
                .filter((p) => String(p.payment_type || '').toUpperCase() === 'ADVANCE')
                .reduce((acc, p) => acc + (Number(p.amount_paid) || 0), 0);
            const totalPaid = vPayments.reduce((acc, p) => acc + (Number(p.amount_paid) || 0), 0);
            const pendingAmount = Math.max(0, totalPurchase - totalPaid);
            const excessAmount = Math.max(0, totalPaid - totalPurchase);
            let paymentStatus = 'UNPAID';
            if (excessAmount > 0.01 && totalPurchase > 0)
                paymentStatus = 'OVERPAID';
            else if (pendingAmount <= 0.01 && totalPurchase > 0)
                paymentStatus = 'FULLY_PAID';
            else if (totalPaid > 0)
                paymentStatus = 'PARTIALLY_PAID';
            return {
                vendor_id: vId,
                vendor_name: vendor?.name || `Vendor #${vId}`,
                vendor_code: vendor?.code || `VEND-${vId}`,
                total_purchase_amount: Math.round(totalPurchase * 100) / 100,
                advance_amount: Math.round(advancePaid * 100) / 100,
                paid_amount: Math.round(totalPaid * 100) / 100,
                pending_amount: Math.round(pendingAmount * 100) / 100,
                excess_amount: Math.round(excessAmount * 100) / 100,
                payment_status: paymentStatus,
                payments_list: vPayments.map((p) => ({
                    id: p.id,
                    payment_ref: p.payment_ref,
                    payment_type: p.payment_type,
                    amount_paid: Number(p.amount_paid) || 0,
                    currency: p.currency,
                    payment_date: p.payment_date,
                    payment_method: p.payment_method,
                    status: p.status,
                    notes: p.notes,
                })),
            };
        });
        res.json(summary);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST /api/v1/shipments/:id/proforma-actual-comparison
allocationsRouter.post('/:id/proforma-actual-comparison', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const vendorId = Number(req.query.vendor_id ?? req.body?.vendor_id);
        const actualItems = Array.isArray(req.body) ? req.body : (req.body?.actual_items || []);
        if (!vendorId) {
            return res.status(400).json({ detail: 'vendor_id is required' });
        }
        const shipment = db.get(`SELECT id FROM shipments WHERE id = ?`, shipmentId);
        if (!shipment) {
            return res.status(404).json({ detail: 'Shipment not found' });
        }
        const proformaList = db.all(`SELECT * FROM shipment_vendor_proforma_items WHERE shipment_id = ? AND vendor_id = ?`, shipmentId, vendorId);
        const pfMap = new Map();
        for (const pi of proformaList) {
            pfMap.set(String(pi.product_name || '').trim().toLowerCase(), pi);
        }
        db.run(`DELETE FROM shipment_actual_vendor_invoice_items WHERE shipment_id = ? AND vendor_id = ?`, shipmentId, vendorId);
        const matchedKeys = new Set();
        const results = [];
        for (const item of actualItems) {
            const name = String(item.product_name || '').trim();
            const normName = name.toLowerCase();
            const actPrice = Number(item.actual_price) || 0;
            const actCartons = Number(item.actual_cartons) || 0;
            const actUnits = Number(item.actual_units) || 0;
            const actNetWt = Number(item.actual_net_weight_kg) || 0;
            const actGrossWt = Number(item.actual_gross_weight_kg) || 0;
            const pfItem = pfMap.get(normName);
            let pfPrice = 0;
            let pfCartons = 0;
            let pfUnits = 0;
            let pfNetWt = 0;
            let pfGrossWt = 0;
            let priceMismatch = false;
            let qtyMismatch = true;
            let weightMismatch = false;
            let status = 'ADDITIONAL_PRODUCT';
            let noteStr = 'Additional Product: Present in Actual Invoice but NOT in Vendor Proforma';
            if (pfItem) {
                matchedKeys.add(normName);
                pfPrice = Number(pfItem.proforma_price) || 0;
                pfCartons = Number(pfItem.cartons_count) || 0;
                pfUnits = Number(pfItem.proforma_qty) || 0;
                pfNetWt = Number(pfItem.net_weight_kg) || 0;
                pfGrossWt = Number(pfItem.gross_weight_kg) || 0;
                priceMismatch = Math.abs(actPrice - pfPrice) > 0.01;
                qtyMismatch = Math.abs(actUnits - pfUnits) > 0.01 || Math.abs(actCartons - pfCartons) > 0.01;
                weightMismatch = Math.abs(actNetWt - pfNetWt) > 0.1;
                status = !(priceMismatch || qtyMismatch || weightMismatch) ? 'PERFECT_MATCH' : 'MISMATCH_DETECTED';
                const notes = [];
                if (priceMismatch)
                    notes.push(`Price: Proforma ₹${pfPrice} vs Actual ₹${actPrice}`);
                if (qtyMismatch)
                    notes.push(`Qty: Proforma ${pfUnits} vs Actual ${actUnits}`);
                if (weightMismatch)
                    notes.push(`Weight: Proforma ${pfNetWt}kg vs Actual ${actNetWt}kg`);
                noteStr = notes.length > 0 ? notes.join(' | ') : 'Perfect Match';
            }
            db.run(`INSERT INTO shipment_actual_vendor_invoice_items (
          shipment_id, vendor_id, product_name,
          proforma_price, actual_price, proforma_cartons, actual_cartons,
          proforma_units, actual_units, proforma_net_weight_kg, actual_net_weight_kg,
          proforma_gross_weight_kg, actual_gross_weight_kg,
          price_mismatch, qty_mismatch, weight_mismatch, notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`, shipmentId, vendorId, name, Math.round(pfPrice * 100) / 100, Math.round(actPrice * 100) / 100, Math.round(pfCartons * 100) / 100, Math.round(actCartons * 100) / 100, Math.round(pfUnits * 100) / 100, Math.round(actUnits * 100) / 100, Math.round(pfNetWt * 100) / 100, Math.round(actNetWt * 100) / 100, Math.round(pfGrossWt * 100) / 100, Math.round(actGrossWt * 100) / 100, priceMismatch ? 1 : 0, qtyMismatch ? 1 : 0, weightMismatch ? 1 : 0, noteStr);
            results.push({
                product_name: name,
                proforma_price: pfPrice,
                actual_price: actPrice,
                proforma_cartons: pfCartons,
                actual_cartons: actCartons,
                proforma_units: pfUnits,
                actual_units: actUnits,
                proforma_net_weight_kg: pfNetWt,
                actual_net_weight_kg: actNetWt,
                price_mismatch: priceMismatch,
                qty_mismatch: qtyMismatch,
                weight_mismatch: weightMismatch,
                status,
                notes: noteStr,
            });
        }
        // Any missing proforma items not in actual delivery
        for (const [normKey, pfItem] of pfMap.entries()) {
            if (matchedKeys.has(normKey))
                continue;
            const pfPrice = Number(pfItem.proforma_price) || 0;
            const pfCartons = Number(pfItem.cartons_count) || 0;
            const pfUnits = Number(pfItem.proforma_qty) || 0;
            const pfNetWt = Number(pfItem.net_weight_kg) || 0;
            const pfGrossWt = Number(pfItem.gross_weight_kg) || 0;
            const noteStr = 'Short-Shipped / Missing in Actual Delivery Invoice';
            db.run(`INSERT INTO shipment_actual_vendor_invoice_items (
          shipment_id, vendor_id, product_name,
          proforma_price, actual_price, proforma_cartons, actual_cartons,
          proforma_units, actual_units, proforma_net_weight_kg, actual_net_weight_kg,
          proforma_gross_weight_kg, actual_gross_weight_kg,
          price_mismatch, qty_mismatch, weight_mismatch, notes, created_at
        ) VALUES (?, ?, ?, ?, 0, ?, 0, ?, 0, ?, 0, ?, 0, 0, 1, 1, ?, CURRENT_TIMESTAMP)`, shipmentId, vendorId, pfItem.product_name, pfPrice, pfCartons, pfUnits, pfNetWt, pfGrossWt, noteStr);
            results.push({
                product_name: pfItem.product_name,
                proforma_price: pfPrice,
                actual_price: 0,
                proforma_cartons: pfCartons,
                actual_cartons: 0,
                proforma_units: pfUnits,
                actual_units: 0,
                proforma_net_weight_kg: pfNetWt,
                actual_net_weight_kg: 0,
                price_mismatch: false,
                qty_mismatch: true,
                weight_mismatch: true,
                status: 'MISSING_IN_ACTUAL',
                notes: noteStr,
            });
        }
        res.json({
            shipment_id: shipmentId,
            vendor_id: vendorId,
            total_items_audited: results.length,
            mismatches: results.filter((r) => r.status !== 'PERFECT_MATCH').length,
            results,
        });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:id/proforma-actual-comparison
allocationsRouter.get('/:id/proforma-actual-comparison', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const vendorId = req.query.vendor_id ? parseInt(String(req.query.vendor_id), 10) : null;
        const rows = vendorId
            ? db.all(`SELECT * FROM shipment_actual_vendor_invoice_items WHERE shipment_id = ? AND vendor_id = ?`, shipmentId, vendorId)
            : db.all(`SELECT * FROM shipment_actual_vendor_invoice_items WHERE shipment_id = ?`, shipmentId);
        res.json(rows);
    }
    catch {
        res.json([]);
    }
});
// POST /api/v1/shipments/:id/packing-lists/next-number
// Returns the next packing list number for a shipment (e.g. PL-AEC-17-003)
allocationsRouter.post('/:id/packing-lists/next-number', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const vendorId = req.query.vendor_id ? Number(req.query.vendor_id) : null;
        const existing = (() => {
            try {
                return db.all(`SELECT * FROM shipment_packing_lists WHERE shipment_id = ? ORDER BY id ASC`, shipmentId);
            }
            catch {
                return [];
            }
        })();
        const sequence = existing.length + 1;
        const shipment = db.get(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
        const keyPart = (shipment?.shipment_number || shipment?.shipment_key || `SHP-${shipmentId}`).replace(/\//g, '-').replace(/\s/g, '');
        const plNumber = `PL-${keyPart}-${String(sequence).padStart(3, '0')}`;
        res.json({ pl_number: plNumber, sequence_val: sequence, vendor_id: vendorId });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST /api/v1/shipments/:id/packing-lists/generate
// Auto-generates a packing list from proforma items (optionally filtered by vendor)
allocationsRouter.post('/:id/packing-lists/generate', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const vendorId = req.query.vendor_id ? Number(req.query.vendor_id) : null;
        const notes = req.query.notes ? String(req.query.notes) : (req.body?.notes || null);
        const shipment = db.get(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
        if (!shipment)
            return res.status(404).json({ detail: 'Shipment not found' });
        // Determine next PL number
        const existing = (() => {
            try {
                return db.all(`SELECT id FROM shipment_packing_lists WHERE shipment_id = ?`, shipmentId);
            }
            catch {
                return [];
            }
        })();
        const sequence = existing.length + 1;
        const keyPart = (shipment.shipment_number || shipment.shipment_key || `SHP-${shipmentId}`).replace(/\//g, '-').replace(/\s/g, '');
        const plNumber = `PL-${keyPart}-${String(sequence).padStart(3, '0')}`;
        // Fetch proforma items (filtered by vendor if supplied)
        const proformaItems = (() => {
            try {
                if (vendorId) {
                    return db.all(`SELECT * FROM shipment_vendor_proforma_items WHERE shipment_id = ? AND vendor_id = ? ORDER BY id ASC`, shipmentId, vendorId);
                }
                return db.all(`SELECT * FROM shipment_vendor_proforma_items WHERE shipment_id = ? ORDER BY id ASC`, shipmentId);
            }
            catch {
                return [];
            }
        })();
        // Create the packing list header
        const plResult = db.run(`INSERT INTO shipment_packing_lists (shipment_id, vendor_id, pl_number, generated_at, notes)
       VALUES (?, ?, ?, CURRENT_TIMESTAMP, ?)`, shipmentId, vendorId ?? null, plNumber, notes ?? null);
        const plId = plResult.lastInsertRowid;
        // Insert line items from proforma
        const insertedItems = [];
        for (const pi of proformaItems) {
            const cartons = Number(pi.cartons_count) || 0;
            const qtyUnits = Number(pi.proforma_qty) || 0;
            const netWt = Number(pi.net_weight_kg) || 0;
            const grossWt = Number(pi.gross_weight_kg) || 0;
            db.run(`INSERT INTO shipment_packing_list_items
           (packing_list_id, product_name, cartons_count, qty_units, net_weight_kg, gross_weight_kg, cbm, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, plId, pi.product_name, cartons, qtyUnits, netWt, grossWt, 0, null);
            insertedItems.push({
                product_name: pi.product_name,
                cartons_count: cartons,
                qty_units: qtyUnits,
                net_weight_kg: netWt,
                gross_weight_kg: grossWt,
                hsn_code: pi.hsn_code ?? null,
            });
        }
        res.status(201).json({
            id: plId,
            shipment_id: shipmentId,
            pl_number: plNumber,
            sequence_val: sequence,
            vendor_id: vendorId,
            notes: notes ?? null,
            generated_at: new Date().toISOString(),
            items: insertedItems,
            items_count: insertedItems.length,
        });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:id/packing-lists
allocationsRouter.get('/:id/packing-lists', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const pls = db.all(`SELECT * FROM shipment_packing_lists WHERE shipment_id = ?`, shipmentId);
        // Build a lookup map of product_name -> proforma item so we can recalculate
        // net_weight_kg on the fly (corrects any stale / double-multiplied stored values).
        const proformaItems = (() => {
            try {
                return db.all(`SELECT product_name, cartons_count, units_per_carton, unit_weight_val, unit_type
             FROM shipment_vendor_proforma_items
            WHERE shipment_id = ?`, shipmentId);
            }
            catch {
                return [];
            }
        })();
        const proformaMap = new Map();
        for (const pi of proformaItems) {
            if (!proformaMap.has(pi.product_name))
                proformaMap.set(pi.product_name, pi);
        }
        const result = pls.map((pl) => {
            const vendor = pl.vendor_id ? db.get(`SELECT name FROM vendors WHERE id = ?`, pl.vendor_id) : null;
            const items = (() => {
                try {
                    return db.all(`SELECT * FROM shipment_packing_list_items WHERE packing_list_id = ?`, pl.id);
                }
                catch {
                    return [];
                }
            })();
            return {
                id: pl.id,
                shipment_id: pl.shipment_id,
                vendor_id: pl.vendor_id,
                vendor_name: vendor?.name || 'All Vendors',
                pl_number: pl.pl_number || pl.packing_list_number,
                generated_at: pl.generated_at,
                notes: pl.notes,
                items: items.map((item) => {
                    const cartons = Number(item.cartons_count) || 0;
                    let qtyUnits = Number(item.qty_units) || 0;
                    let netWt = Number(item.net_weight_kg) || 0;
                    let grossWt = Number(item.gross_weight_kg) || 0;
                    // Recalculate from proforma item if available to fix stale/double-multiplied values
                    const pi = proformaMap.get(item.product_name);
                    if (pi) {
                        const piCartons = Number(pi.cartons_count) || cartons;
                        const unitsPerCtn = Number(pi.units_per_carton) || 1;
                        const unitWt = Number(pi.unit_weight_val) || 0;
                        qtyUnits = piCartons * unitsPerCtn;
                        netWt = Number((qtyUnits * unitWt).toFixed(2));
                        grossWt = Number((netWt * 1.05).toFixed(2));
                    }
                    return {
                        id: item.id,
                        product_name: item.product_name,
                        cartons_count: cartons,
                        qty_units: qtyUnits,
                        net_weight_kg: netWt,
                        gross_weight_kg: grossWt,
                        notes: item.notes,
                    };
                }),
            };
        });
        res.json(result);
    }
    catch {
        res.json([]);
    }
});
// GET /api/v1/shipments/:id/quotation/history
allocationsRouter.get('/:id/quotation/history', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const logs = db.all(`SELECT * FROM customer_quotation_history WHERE shipment_id = ? ORDER BY created_at DESC`, shipmentId);
        res.json(logs);
    }
    catch {
        res.json([]);
    }
});
