import ExcelJS from 'exceljs';
import { Router } from 'express';
import multer from 'multer';
import * as XLSX from 'xlsx';
import { db } from '../db/sqlite.js';
import { recalculateShipment } from '../services/calculationEngine.js';
export const requirementsRouter = Router();
const upload = multer({ storage: multer.memoryStorage() });
const TRADE_HSN_MAP = {
    urad: '0713.31.90',
    dal: '0713.90.90',
    dhal: '0713.90.90',
    lentil: '0713.40.00',
    sugar: '1701.99.90',
    ragi: '1008.29.00',
    millet: '1008.29.00',
    grain: '1008.90.00',
    rice: '1006.30.90',
    biscuit: '1905.31.00',
    rusk: '1905.40.10',
    appalam: '1905.90.90',
    papad: '1905.90.90',
    chilli: '0904.21.90',
    chilly: '0904.21.90',
    coriander: '0909.22.00',
    daniya: '0909.22.00',
    dhaniya: '0909.22.00',
    turmeric: '0910.30.30',
    cardamom: '0908.32.90',
    cinnamon: '0906.11.00',
    pepper: '0904.11.90',
    cumin: '0909.31.00',
    asafoetida: '1301.20.00',
    pickle: '2001.90.00',
    ghee: '0405.90.00',
    oats: '1104.22.00',
    coffee: '2101.12.00',
    tea: '0902.30.21',
    salt: '2501.00.10',
    oil: '1514.99.90',
    masala: '2106.90.99',
    khatta: '2106.90.99',
    rasgulla: '2106.90.99',
    health: '2106.90.99',
    payasam: '2106.90.99',
};
function autoResolveHsn(productName) {
    const clean = String(productName || '').trim().toLowerCase();
    if (!clean)
        return null;
    // 1. Check Saved Item Master
    try {
        const exactItem = db.get(`SELECT hs_code FROM item_entries WHERE LOWER(item_name) = ? AND hs_code IS NOT NULL AND hs_code != '' LIMIT 1`, clean);
        if (exactItem?.hs_code)
            return String(exactItem.hs_code);
        const words = clean.split(/[\s\-_,/()]+/).filter((w) => w.length >= 3);
        for (const w of words) {
            const likeItem = db.get(`SELECT hs_code FROM item_entries WHERE LOWER(item_name) LIKE ? AND hs_code IS NOT NULL AND hs_code != '' LIMIT 1`, `%${w}%`);
            if (likeItem?.hs_code)
                return String(likeItem.hs_code);
        }
    }
    catch { /* ignore */ }
    // 2. Check Trade Name Commodity Map
    for (const [kw, hsn] of Object.entries(TRADE_HSN_MAP)) {
        if (clean.includes(kw))
            return hsn;
    }
    // 3. Check Tariff DB
    try {
        const words = clean.split(/[\s\-_,/()]+/).filter((w) => w.length >= 3);
        for (const w of words) {
            const tariff = db.get(`SELECT hs_code FROM tariff_lines WHERE LOWER(description) LIKE ? AND hs_code IS NOT NULL AND hs_code != '' LIMIT 1`, `%${w}%`);
            if (tariff?.hs_code)
                return String(tariff.hs_code);
        }
    }
    catch { /* ignore */ }
    return null;
}
// GET /api/v1/shipments/:id/requirements
requirementsRouter.get('/:id/requirements', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const rows = db.all(`SELECT scr.*, c.name as customer_name
       FROM shipment_customer_requirements scr
       LEFT JOIN customers c ON scr.customer_id = c.id
       WHERE scr.shipment_id = ?
       ORDER BY scr.id ASC`, shipmentId);
        // Backfill missing HSN codes on the fly
        for (const row of rows) {
            if (!row.hsn_code && row.product_name) {
                const resolved = autoResolveHsn(row.product_name);
                if (resolved) {
                    row.hsn_code = resolved;
                    try {
                        db.run(`UPDATE shipment_customer_requirements SET hsn_code = ? WHERE id = ?`, resolved, row.id);
                    }
                    catch { /* ignore */ }
                }
            }
        }
        res.json(rows);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST /api/v1/shipments/:id/requirements
requirementsRouter.post('/:id/requirements', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const body = req.body;
        const prodName = String(body.product_name || '').trim();
        if (!prodName)
            return res.status(400).json({ error: 'product_name is required' });
        const hsn = body.hsn_code ? String(body.hsn_code).trim() : autoResolveHsn(prodName);
        const unitPerQty = body.unit_per_quantity ? String(body.unit_per_quantity).trim() : null;
        const result = db.run(`INSERT INTO shipment_customer_requirements (
        shipment_id, customer_id, product_name, hsn_code,
        required_quantity, unit, unit_per_quantity, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`, shipmentId, body.customer_id || null, prodName, hsn, body.required_quantity || 1.0, body.unit || 'KG', unitPerQty, body.notes || null);
        const created = db.get(`SELECT * FROM shipment_customer_requirements WHERE id = ?`, result.lastInsertRowid);
        res.status(201).json(created);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// PUT /api/v1/shipments/:id/requirements/:reqId
requirementsRouter.put('/:id/requirements/:reqId', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const reqId = parseInt(req.params.reqId, 10);
        const body = req.body;
        db.run(`UPDATE shipment_customer_requirements SET
        customer_id = COALESCE(?, customer_id),
        product_name = COALESCE(?, product_name),
        hsn_code = COALESCE(?, hsn_code),
        required_quantity = COALESCE(?, required_quantity),
        unit = COALESCE(?, unit),
        unit_per_quantity = COALESCE(?, unit_per_quantity),
        notes = COALESCE(?, notes),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND shipment_id = ?`, body.customer_id ?? null, body.product_name ?? null, body.hsn_code ?? null, body.required_quantity ?? null, body.unit ?? null, body.unit_per_quantity ?? null, body.notes ?? null, reqId, shipmentId);
        const updated = db.get(`SELECT * FROM shipment_customer_requirements WHERE id = ?`, reqId);
        res.json(updated);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// DELETE /api/v1/shipments/:id/requirements/:reqId
requirementsRouter.delete('/:id/requirements/:reqId', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const reqId = parseInt(req.params.reqId, 10);
        db.run(`DELETE FROM shipment_customer_requirements WHERE id = ? AND shipment_id = ?`, reqId, shipmentId);
        res.json({ message: 'Requirement deleted successfully' });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST /api/v1/shipments/:id/requirements/bulk-delete
requirementsRouter.post('/:id/requirements/bulk-delete', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const { requirement_ids = [] } = req.body;
        for (const rid of requirement_ids) {
            db.run(`DELETE FROM shipment_customer_requirements WHERE id = ? AND shipment_id = ?`, rid, shipmentId);
        }
        res.json({ message: 'Requirements deleted' });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// DELETE /api/v1/shipments/:id/requirements/clear-all
requirementsRouter.delete('/:id/requirements/clear-all', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        db.run(`DELETE FROM shipment_customer_requirements WHERE shipment_id = ?`, shipmentId);
        res.json({ message: 'All requirements cleared' });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST /api/v1/shipments/:id/requirements/bulk-assign-customer
requirementsRouter.post('/:id/requirements/bulk-assign-customer', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const { requirement_ids = [], customer_id } = req.body;
        if (!customer_id)
            return res.status(400).json({ error: 'customer_id is required' });
        for (const rid of requirement_ids) {
            db.run(`UPDATE shipment_customer_requirements SET customer_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND shipment_id = ?`, customer_id, rid, shipmentId);
        }
        res.json({ message: 'Customers reassigned successfully' });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:id/requirements/excel-template
requirementsRouter.get(['/:id/requirements/excel-template', '/requirements/excel-template'], async (req, res) => {
    try {
        const shipmentId = req.params.id ? parseInt(req.params.id, 10) : null;
        let assignedCustomers = [];
        let shipmentNo = '';
        if (shipmentId) {
            const s = db.get('SELECT * FROM shipments WHERE id = ?', shipmentId);
            if (s)
                shipmentNo = s.shipment_number || s.shipment_no || ('SHP-' + s.id);
            assignedCustomers = db.all('SELECT c.* FROM shipment_customers sc JOIN customers c ON sc.customer_id = c.id WHERE sc.shipment_id = ? ORDER BY c.id ASC', shipmentId);
        }
        if (assignedCustomers.length === 0) {
            assignedCustomers = db.all('SELECT * FROM customers ORDER BY id ASC LIMIT 5');
        }
        const defaultCustomerName = assignedCustomers[0]?.name || 'Kumaran';
        const workbook = new ExcelJS.Workbook();
        workbook.creator = 'A3 Express Software';
        // Sheet 1: Template
        const ws = workbook.addWorksheet('Customer Requirements');
        ws.columns = [
            { header: 'SL NO', key: 'sl', width: 8 },
            { header: 'CUSTOMER NAME', key: 'customer', width: 26 },
            { header: 'PRODUCT / SKU NAME', key: 'product_name', width: 36 },
            { header: 'HSN CODE', key: 'hsn_code', width: 16 },
            { header: 'UNIT PER QUANTITY (PACK SIZE)', key: 'unit_per_qty', width: 28 },
            { header: 'REQUIRED QUANTITY', key: 'qty', width: 20 },
            { header: 'UNIT', key: 'unit', width: 14 },
            { header: 'NOTES / SPECIFICATIONS', key: 'notes', width: 32 },
        ];
        ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
        ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
        ws.getRow(1).alignment = { vertical: 'middle', horizontal: 'center' };
        ws.getRow(1).height = 28;
        // Sample rows illustrating real customer requirements with Unit per Quantity (e.g. 500g, 1kg)
        const samples = [
            {
                sl: 1,
                customer: defaultCustomerName,
                product_name: 'NAGA MAIDA 1KG',
                hsn_code: '11010010',
                unit_per_qty: '1 KG',
                qty: 150,
                unit: 'Bags',
                notes: 'Priority requirement'
            },
            {
                sl: 2,
                customer: defaultCustomerName,
                product_name: 'NAGA IDIYAPPAM FLOUR 500G',
                hsn_code: '11029010',
                unit_per_qty: '500 G',
                qty: 5,
                unit: 'Bags',
                notes: '500g x 5 bags'
            },
            {
                sl: 3,
                customer: assignedCustomers[1]?.name || defaultCustomerName,
                product_name: 'NAGA GRAM FLOUR 500G',
                hsn_code: '11061010',
                unit_per_qty: '500 G',
                qty: 50,
                unit: 'Bags',
                notes: ''
            },
            {
                sl: 4,
                customer: assignedCustomers[1]?.name || defaultCustomerName,
                product_name: 'UZHAVAN JAGGERY 500G',
                hsn_code: '17029021',
                unit_per_qty: '500 G',
                qty: 7,
                unit: 'Bags',
                notes: ''
            },
            {
                sl: 5,
                customer: assignedCustomers[2]?.name || defaultCustomerName,
                product_name: 'MADURAI MEENAKSHI APPALAM 100G',
                hsn_code: '19059090',
                unit_per_qty: '100 G',
                qty: 25,
                unit: 'Carton',
                notes: ''
            }
        ];
        samples.forEach(s => {
            const row = ws.addRow(s);
            row.alignment = { vertical: 'middle' };
            row.getCell('sl').alignment = { horizontal: 'center' };
            row.getCell('customer').alignment = { horizontal: 'left' };
            row.getCell('hsn_code').alignment = { horizontal: 'center' };
            row.getCell('unit_per_qty').alignment = { horizontal: 'center' };
            row.getCell('qty').alignment = { horizontal: 'right' };
            row.getCell('unit').alignment = { horizontal: 'center' };
        });
        // Sheet 2: Guidelines & Available Customers
        const wsGuide = workbook.addWorksheet('Instructions & Customers');
        wsGuide.columns = [
            { header: 'FIELD NAME', key: 'field', width: 24 },
            { header: 'MANDATORY / OPTIONAL', key: 'req', width: 22 },
            { header: 'DESCRIPTION & MULTI-CUSTOMER RULES', key: 'desc', width: 65 }
        ];
        wsGuide.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
        wsGuide.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
        wsGuide.addRow({ field: 'CUSTOMER NAME', req: 'Recommended', desc: 'Enter customer name from assigned consignees. If left blank or unknown, software defaults to primary customer, and you can reassign anytime in 1 click in the UI.' });
        wsGuide.addRow({ field: 'PRODUCT / SKU NAME', req: 'MANDATORY', desc: 'Exact product trade description (e.g. Naga Atta 1kg, Rice Flour 500g).' });
        wsGuide.addRow({ field: 'HSN CODE', req: 'Optional', desc: '8-digit tariff code. If left blank, A3 Express tariff engine auto-resolves it.' });
        wsGuide.addRow({ field: 'UNIT PER QUANTITY', req: 'Recommended', desc: 'Pack size per unit (e.g. 500g, 1kg, 250g, 50kg) so packing calculations know exact piece grammage.' });
        wsGuide.addRow({ field: 'REQUIRED QUANTITY', req: 'MANDATORY', desc: 'Total number of bags, cartons, or packs ordered.' });
        wsGuide.addRow({ field: 'UNIT', req: 'MANDATORY', desc: 'Bags, Carton, KG, Pack, Box, etc.' });
        wsGuide.addRow({ field: '', req: '', desc: '' });
        wsGuide.addRow({ field: 'ASSIGNED CUSTOMERS:', req: '', desc: assignedCustomers.map(c => c.name + (c.code ? ' (' + c.code + ')' : '')).join(' | ') || 'No customers assigned yet' });
        const safeShipmentNo = shipmentNo.replace(/\//g, '_');
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename=Customer_Requirements_Template${safeShipmentNo ? '_' + safeShipmentNo : ''}.xlsx`);
        await workbook.xlsx.write(res);
        res.end();
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST /api/v1/shipments/:id/requirements/upload-excel
requirementsRouter.post('/:id/requirements/upload-excel', upload.single('file'), (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        if (!req.file)
            return res.status(400).json({ error: 'No file uploaded' });
        const s = db.get(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
        if (!s)
            return res.status(404).json({ detail: 'Shipment not found' });
        const customers = db.all(`SELECT c.* FROM shipment_customers sc JOIN customers c ON sc.customer_id = c.id WHERE sc.shipment_id = ?`, shipmentId);
        const allCustomers = db.all(`SELECT * FROM customers ORDER BY id ASC`);
        const defaultCustId = customers.length > 0 ? customers[0].id : (allCustomers.length > 0 ? allCustomers[0].id : 1);
        const workbook = XLSX.read(req.file.buffer, { type: 'buffer' });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const rawRows = XLSX.utils.sheet_to_json(sheet);
        const processedRows = [];
        for (const raw of rawRows) {
            const r = {};
            for (const [k, v] of Object.entries(raw)) {
                const normKey = String(k).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
                r[normKey] = v;
            }
            const pName = r.product_name || r.product_sku_name || r.product || r.item_name || r.sku || r.description || r.name;
            if (!pName || !String(pName).trim())
                continue;
            const cleanName = String(pName).trim();
            const custText = String(r.customer || r.customer_name || '').trim().toLowerCase();
            let rowCustId = defaultCustId;
            if (custText) {
                const matchedCust = allCustomers.find((c) => String(c.name || '').toLowerCase() === custText || String(c.code || '').toLowerCase() === custText);
                if (matchedCust)
                    rowCustId = matchedCust.id;
            }
            const qty = parseFloat(r.required_quantity ?? r.required_qty ?? r.quantity ?? r.qty ?? 1) || 1.0;
            const unit = String(r.unit || r.unit_type || r.uom || r.units || r.unit_of_measurement || 'PCS').trim() || 'PCS';
            const hsn = (r.hsn_code || r.hs_code || r.hsn ? String(r.hsn_code || r.hs_code || r.hsn).trim() : null) || autoResolveHsn(cleanName);
            const notes = r.notes || r.remarks || r.specifications ? String(r.notes || r.remarks || r.specifications).trim() : null;
            // Parse unit_per_quantity / pack size (e.g. 500g, 1kg)
            const rawUnitPerQty = (r.unit_per_quantity ||
                r.unit_per_qty ||
                r.unit_per_quantity_pack_size ||
                r.pack_size ||
                r.package_size ||
                r.unit_weight ||
                r.packing_size ||
                r.packing ||
                r.size ||
                r.grammage ||
                '');
            // Fallback: auto-detect from product name (e.g. "Naga Flour 500g" -> "500 G")
            const packMatch = cleanName.match(/(\d+(?:\.\d+)?\s*(?:kg|g|gm|gms|ml|l|ltr|oz|pk|pack|pcs))/i);
            const unitPerQty = rawUnitPerQty ? String(rawUnitPerQty).trim() : (packMatch ? packMatch[1].toUpperCase() : null);
            const existing = db.get(`SELECT * FROM shipment_customer_requirements WHERE shipment_id = ? AND LOWER(TRIM(product_name)) = LOWER(?)`, shipmentId, cleanName);
            if (existing) {
                db.run(`UPDATE shipment_customer_requirements SET
            customer_id = ?,
            hsn_code = COALESCE(?, hsn_code),
            required_quantity = ?,
            unit = ?,
            unit_per_quantity = COALESCE(?, unit_per_quantity),
            notes = COALESCE(?, notes),
            updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`, rowCustId, hsn, qty, unit, unitPerQty, notes, existing.id);
                processedRows.push(db.get(`SELECT * FROM shipment_customer_requirements WHERE id = ?`, existing.id));
            }
            else {
                const ins = db.run(`INSERT INTO shipment_customer_requirements (
            shipment_id, customer_id, product_name, hsn_code,
            required_quantity, unit, unit_per_quantity, notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`, shipmentId, rowCustId, cleanName, hsn, qty, unit, unitPerQty, notes);
                processedRows.push(db.get(`SELECT * FROM shipment_customer_requirements WHERE id = ?`, ins.lastInsertRowid));
            }
        }
        if (processedRows.length === 0) {
            return res.status(400).json({ detail: 'No valid product rows found in uploaded Excel file. Expected column: Product / SKU Name (or product_name).' });
        }
        res.json(processedRows);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST /api/v1/shipments/:id/requirements/sync-to-products
requirementsRouter.post('/:id/requirements/sync-to-products', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const reqs = db.all(`SELECT * FROM shipment_customer_requirements WHERE shipment_id = ?`, shipmentId);
        for (const r of reqs) {
            const existing = db.get(`SELECT id FROM shipment_products WHERE shipment_id = ? AND LOWER(product_name) = LOWER(?)`, shipmentId, r.product_name.trim());
            if (!existing) {
                // Parse grammage if unit_per_quantity exists (e.g. "500g" -> 500, "1kg" -> 1000)
                let pktGrams = 0;
                if (r.unit_per_quantity) {
                    const gMatch = String(r.unit_per_quantity).match(/(\d+(?:\.\d+)?)\s*(kg|g|gm|gms)/i);
                    if (gMatch) {
                        const val = parseFloat(gMatch[1]);
                        const unit = gMatch[2].toLowerCase();
                        pktGrams = unit.includes('k') ? val * 1000 : val;
                    }
                }
                db.run(`INSERT INTO shipment_products (
            shipment_id, customer_id, product_name, hsn_code,
            quantity, unit, weight_val, weight_unit, no_bags_qty, pkt_size_g, is_active, stage_status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'KG', ?, ?, 1, 'REQUESTED')`, shipmentId, r.customer_id, r.product_name, r.hsn_code, r.required_quantity, r.unit || 'KG', r.required_quantity, r.required_quantity, pktGrams || null);
            }
        }
        recalculateShipment(shipmentId);
        const s = db.get(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
        res.json(s);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:id/requirements/history
requirementsRouter.get('/:id/requirements/history', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const history = db.all(`SELECT * FROM customer_requirement_history WHERE shipment_id = ? ORDER BY id DESC`, shipmentId);
        res.json(history);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:id/requirements/export/excel
requirementsRouter.get('/:id/requirements/export/excel', async (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const s = db.get('SELECT * FROM shipments WHERE id = ?', shipmentId);
        const shipmentNo = s ? (s.shipment_number || s.shipment_no || ('SHP-' + s.id)) : ('Shipment-' + shipmentId);
        const rows = db.all(`SELECT scr.*, c.name as customer_name
       FROM shipment_customer_requirements scr
       LEFT JOIN customers c ON scr.customer_id = c.id
       WHERE scr.shipment_id = ?
       ORDER BY scr.id ASC`, shipmentId);
        const workbook = new ExcelJS.Workbook();
        workbook.creator = 'A3 Express Software';
        const ws = workbook.addWorksheet('Customer Requirements');
        ws.columns = [
            { header: 'SL NO', key: 'sl', width: 8 },
            { header: 'CUSTOMER', key: 'cust', width: 24 },
            { header: 'PRODUCT / SKU NAME', key: 'name', width: 36 },
            { header: 'HSN CODE', key: 'hsn', width: 16 },
            { header: 'UNIT PER QTY (PACK SIZE)', key: 'pack', width: 26 },
            { header: 'REQUIRED QTY', key: 'qty', width: 16 },
            { header: 'UNIT', key: 'unit', width: 12 },
            { header: 'NOTES', key: 'notes', width: 30 },
        ];
        ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
        ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
        rows.forEach((r, idx) => {
            ws.addRow({
                sl: idx + 1,
                cust: r.customer_name || ('Customer #' + r.customer_id),
                name: r.product_name,
                hsn: r.hsn_code || '-',
                pack: r.unit_per_quantity || '-',
                qty: r.required_quantity,
                unit: r.unit,
                notes: r.notes || '',
            });
        });
        const safeNo = shipmentNo.replace(/\//g, '_');
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename=Customer_Requirements_' + safeNo + '.xlsx');
        await workbook.xlsx.write(res);
        res.end();
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/shipments/:id/requirements/export/pdf
requirementsRouter.get('/:id/requirements/export/pdf', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const s = db.get('SELECT * FROM shipments WHERE id = ?', shipmentId);
        const shipmentNo = s ? (s.shipment_number || s.shipment_no || ('SHP-' + s.id)) : ('Shipment-' + shipmentId);
        const dateStr = s ? (s.shipment_date || new Date().toISOString().slice(0, 10)) : new Date().toISOString().slice(0, 10);
        const rows = db.all(`SELECT scr.*, c.name as customer_name
       FROM shipment_customer_requirements scr
       LEFT JOIN customers c ON scr.customer_id = c.id
       WHERE scr.shipment_id = ?
       ORDER BY scr.id ASC`, shipmentId);
        let totalQty = 0;
        const tableRows = rows.map((r, idx) => {
            totalQty += Number(r.required_quantity || 0);
            return [
                String(idx + 1),
                String(r.customer_name || ('Customer #' + r.customer_id)),
                String(r.product_name),
                String(r.hsn_code || '-'),
                String(r.unit_per_quantity || '-'),
                String(r.required_quantity),
                String(r.unit),
                String(r.notes || '-'),
            ];
        });
        const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8"/>
  <title>Customer Requirements - ${shipmentNo}</title>
  <style>
    body { font-family: -apple-system, sans-serif; padding: 24px; color: #1e293b; background: #f8fafc; }
    .toolbar { display: flex; justify-content: flex-end; margin-bottom: 16px; }
    .btn { background: #1d4ed8; color: #fff; border: none; padding: 10px 18px; border-radius: 8px; font-weight: 700; cursor: pointer; }
    .sheet { background: #fff; padding: 32px; border-radius: 12px; border: 1px solid #e2e8f0; max-width: 950px; margin: 0 auto; box-shadow: 0 4px 12px rgba(0,0,0,0.05); }
    .header { border-bottom: 2px solid #0f172a; padding-bottom: 16px; margin-bottom: 20px; display: flex; justify-content: space-between; align-items: flex-start; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 16px; }
    th { background: #1e293b; color: #fff; padding: 8px 10px; text-align: left; }
    td { padding: 8px 10px; border-bottom: 1px solid #e2e8f0; }
    tr:nth-child(even) td { background: #f8fafc; }
    @media print { .toolbar { display: none; } body { background: #fff; padding: 0; } .sheet { border: none; box-shadow: none; padding: 0; max-width: 100%; } }
  </style>
</head>
<body>
  <div class="toolbar"><button class="btn" onclick="window.print()">Print / Save as PDF</button></div>
  <div class="sheet">
    <div class="header">
      <div>
        <h2 style="margin:0;color:#0f172a;">A3 EXPRESS CARGO</h2>
        <p style="margin:4px 0 0;color:#64748b;font-size:12px;">Stage 1: Customer Requirements Manifest</p>
      </div>
      <div style="text-align:right;">
        <h3 style="margin:0;color:#1d4ed8;">${shipmentNo}</h3>
        <p style="margin:4px 0 0;color:#64748b;font-size:12px;">Date: ${dateStr}</p>
      </div>
    </div>
    <table>
      <thead>
        <tr>
          <th>#</th><th>Customer</th><th>Product / SKU</th><th>HSN Code</th><th>Unit per Qty (Pack Size)</th><th>Qty</th><th>Unit</th><th>Notes</th>
        </tr>
      </thead>
      <tbody>
        ${tableRows.length === 0 ? '<tr><td colspan="8" style="text-align:center;padding:24px;color:#94a3b8;">No requirements found</td></tr>' : tableRows.map((r) => '<tr>' + r.map((c, i) => '<td style="' + (i === 5 ? 'text-align:right;font-weight:bold;' : '') + '">' + c + '</td>').join('') + '</tr>').join('')}
      </tbody>
    </table>
    <div style="margin-top:20px;text-align:right;font-size:13px;font-weight:bold;color:#0f172a;">
      Total Line Items: ${rows.length} • Total Units: ${totalQty}
    </div>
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
