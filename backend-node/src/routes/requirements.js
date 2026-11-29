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
        const result = db.run(`INSERT INTO shipment_customer_requirements (
        shipment_id, customer_id, product_name, hsn_code,
        required_quantity, unit, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`, shipmentId, body.customer_id || null, prodName, hsn, body.required_quantity || 1.0, body.unit || 'KG', body.notes || null);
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
        product_name = COALESCE(?, product_name),
        hsn_code = COALESCE(?, hsn_code),
        required_quantity = COALESCE(?, required_quantity),
        unit = COALESCE(?, unit),
        notes = COALESCE(?, notes),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND shipment_id = ?`, body.product_name ?? null, body.hsn_code ?? null, body.required_quantity ?? null, body.unit ?? null, body.notes ?? null, reqId, shipmentId);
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
            const existing = db.get(`SELECT * FROM shipment_customer_requirements WHERE shipment_id = ? AND LOWER(TRIM(product_name)) = LOWER(?)`, shipmentId, cleanName);
            if (existing) {
                db.run(`UPDATE shipment_customer_requirements SET
            customer_id = ?,
            hsn_code = COALESCE(?, hsn_code),
            required_quantity = ?,
            unit = ?,
            notes = COALESCE(?, notes),
            updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`, rowCustId, hsn, qty, unit, notes, existing.id);
                processedRows.push(db.get(`SELECT * FROM shipment_customer_requirements WHERE id = ?`, existing.id));
            }
            else {
                const ins = db.run(`INSERT INTO shipment_customer_requirements (
            shipment_id, customer_id, product_name, hsn_code,
            required_quantity, unit, notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`, shipmentId, rowCustId, cleanName, hsn, qty, unit, notes);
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
                db.run(`INSERT INTO shipment_products (
            shipment_id, customer_id, product_name, hsn_code,
            quantity, unit, weight_val, weight_unit, is_active, stage_status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'KG', 1, 'REQUESTED')`, shipmentId, r.customer_id, r.product_name, r.hsn_code, r.required_quantity, r.unit || 'KG', r.required_quantity);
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
