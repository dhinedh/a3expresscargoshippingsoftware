import { Router } from 'express';
import multer from 'multer';
import { db } from '../db/sqlite.js';
import { recalculateShipment } from '../services/calculationEngine.js';
export const allocationsRouter = Router();
const upload = multer({ storage: multer.memoryStorage() });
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
// GET /api/v1/shipments/:id/proforma-items
allocationsRouter.get('/:id/proforma-items', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const rows = db.all(`SELECT svpi.*, v.name as vendor_name
       FROM shipment_vendor_proforma_items svpi
       LEFT JOIN vendors v ON svpi.vendor_id = v.id
       WHERE svpi.shipment_id = ?
       ORDER BY svpi.id ASC`, shipmentId);
        res.json(rows);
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
        const result = db.run(`INSERT INTO shipment_vendor_proforma_items (
        shipment_id, vendor_id, allocation_id, product_name, hsn_code,
        proforma_qty, proforma_unit, proforma_price, currency,
        net_weight_kg, gross_weight_kg, unit_weight_val, unit_weight_unit,
        no_bags_qty, pkt_size_g, remarks
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, shipmentId, body.vendor_id, body.allocation_id || null, body.product_name, body.hsn_code || null, body.proforma_qty || 1.0, body.proforma_unit || 'PCS', body.proforma_price || 0.0, body.currency || 'INR', body.net_weight_kg || 0.0, body.gross_weight_kg || 0.0, body.unit_weight_val || 0.0, body.unit_weight_unit || 'KG', body.no_bags_qty || 0, body.pkt_size_g || 0, body.remarks || null);
        const created = db.get(`SELECT * FROM shipment_vendor_proforma_items WHERE id = ?`, result.lastInsertRowid);
        res.status(201).json(created);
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
        product_name = COALESCE(?, product_name),
        hsn_code = COALESCE(?, hsn_code),
        proforma_qty = COALESCE(?, proforma_qty),
        proforma_unit = COALESCE(?, proforma_unit),
        proforma_price = COALESCE(?, proforma_price),
        currency = COALESCE(?, currency),
        net_weight_kg = COALESCE(?, net_weight_kg),
        gross_weight_kg = COALESCE(?, gross_weight_kg),
        unit_weight_val = COALESCE(?, unit_weight_val),
        unit_weight_unit = COALESCE(?, unit_weight_unit),
        no_bags_qty = COALESCE(?, no_bags_qty),
        pkt_size_g = COALESCE(?, pkt_size_g),
        remarks = COALESCE(?, remarks)
      WHERE id = ? AND shipment_id = ?`, body.product_name, body.hsn_code, body.proforma_qty, body.proforma_unit, body.proforma_price, body.currency, body.net_weight_kg, body.gross_weight_kg, body.unit_weight_val, body.unit_weight_unit, body.no_bags_qty, body.pkt_size_g, body.remarks, itemId, shipmentId);
        const updated = db.get(`SELECT * FROM shipment_vendor_proforma_items WHERE id = ?`, itemId);
        res.json(updated);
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
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'KG', ?, ?, ?, ?, 1)`, shipmentId, defaultCustId, item.product_name, item.hsn_code, item.proforma_qty, item.proforma_unit, item.proforma_price, item.currency, item.unit_weight_val, item.net_weight_kg, item.gross_weight_kg, item.no_bags_qty, item.pkt_size_g);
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
        const items = db.all(`SELECT * FROM customer_quotation_items WHERE shipment_id = ?`, shipmentId);
        res.json(items);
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
            let paymentStatus = 'UNPAID';
            if (pendingAmount <= 0.01 && totalPurchase > 0)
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
// GET /api/v1/shipments/:id/packing-lists
allocationsRouter.get('/:id/packing-lists', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const pls = db.all(`SELECT * FROM shipment_packing_lists WHERE shipment_id = ?`, shipmentId);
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
                pl_number: pl.pl_number,
                generated_at: pl.generated_at,
                notes: pl.notes,
                items: items.map((item) => ({
                    id: item.id,
                    product_name: item.product_name,
                    cartons_count: Number(item.cartons_count) || 0,
                    qty_units: Number(item.qty_units) || 0,
                    net_weight_kg: Number(item.net_weight_kg) || 0,
                    gross_weight_kg: Number(item.gross_weight_kg) || 0,
                    notes: item.notes,
                })),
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
