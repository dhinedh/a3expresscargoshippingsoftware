import { db } from '../db/sqlite.js';
import { getMongoDb } from '../db/mongo.js';

export async function restoreFromMongo(): Promise<void> {
  const mongoDb = getMongoDb();
  if (!mongoDb) return;

  db.exec('PRAGMA foreign_keys = OFF;');
  try {
    // 1. Restore Customers
    const mongoCustomers = await mongoDb.collection('customers').find({}).toArray();
    for (const c of mongoCustomers) {
      if (!c.id || !c.name) continue;
      const existing = db.get<{ id: number }>('SELECT id FROM customers WHERE id = ?', c.id);
      if (!existing) {
        db.run(
          `INSERT OR IGNORE INTO customers (id, name, code, email, phone, address, country, tax_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          c.id,
          c.name,
          c.code || `CUST-${c.id}`,
          c.email ?? null,
          c.phone ?? null,
          c.address ?? null,
          c.country || 'Sri Lanka',
          c.tax_id ?? null,
          c.created_at || new Date().toISOString()
        );
      }
    }

    // 2. Restore Vendors
    const mongoVendors = await mongoDb.collection('vendors').find({}).toArray();
    for (const v of mongoVendors) {
      if (!v.id || !v.name) continue;
      const existing = db.get<{ id: number }>('SELECT id FROM vendors WHERE id = ?', v.id);
      if (!existing) {
        db.run(
          `INSERT OR IGNORE INTO vendors (
            id, name, code, legal_name, trade_name, company_type, contact_person,
            email, phone, address, country, gstin, pan_number,
            bank_account_number, bank_ifsc_code, bank_name, bank_branch,
            main_category, sub_categories, products_supplied, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          v.id,
          v.name,
          v.code || `VEND-${v.id}`,
          v.legal_name ?? null,
          v.trade_name ?? null,
          v.company_type ?? null,
          v.contact_person ?? null,
          v.email ?? null,
          v.phone ?? null,
          v.address ?? null,
          v.country || 'India',
          v.gstin ?? null,
          v.pan_number ?? null,
          v.bank_account_number ?? null,
          v.bank_ifsc_code ?? null,
          v.bank_name ?? null,
          v.bank_branch ?? null,
          v.main_category ?? null,
          typeof v.sub_categories === 'string' ? v.sub_categories : JSON.stringify(v.sub_categories || []),
          typeof v.products_supplied === 'string' ? v.products_supplied : JSON.stringify(v.products_supplied || []),
          v.status || 'ACTIVE',
          v.created_at || new Date().toISOString()
        );
      }
    }

    // 3. Restore Item Entries
    const mongoItems = await mongoDb.collection('item_entries').find({}).toArray();
    for (const item of mongoItems) {
      if (!item.id || !item.item_name) continue;
      const existing = db.get<{ id: number }>('SELECT id FROM item_entries WHERE id = ?', item.id);
      if (!existing) {
        db.run(
          `INSERT OR IGNORE INTO item_entries (
            id, item_name, item_category, item_classification, unit, notes, currency,
            tariff_line_id, hs_code, tariff_description,
            general_duty_rate, vat_rate, pal_rate, cess_rate, sscl_rate, excise_rate, scl_rate,
            weight_val, weight_unit, is_favorite, purchase_price, price_per_kg,
            total_quantity_kg, per_month_qty_kg, total_value, per_month_value,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          item.id,
          item.item_name,
          item.item_category ?? 'General Cargo',
          item.item_classification ?? 'GENERAL',
          item.unit ?? 'KG',
          item.notes ?? null,
          item.currency ?? 'INR',
          item.tariff_line_id ?? null,
          item.hs_code ?? null,
          item.tariff_description ?? null,
          item.general_duty_rate ?? null,
          item.vat_rate ?? null,
          item.pal_rate ?? null,
          item.cess_rate ?? null,
          item.sscl_rate ?? null,
          item.excise_rate ?? null,
          item.scl_rate ?? null,
          item.weight_val ?? 0,
          item.weight_unit ?? 'KG',
          item.is_favorite ? 1 : 0,
          item.purchase_price ?? null,
          item.price_per_kg ?? null,
          item.total_quantity_kg ?? null,
          item.per_month_qty_kg ?? null,
          item.total_value ?? null,
          item.per_month_value ?? null,
          item.created_at || new Date().toISOString(),
          item.updated_at || new Date().toISOString()
        );
      }
    }

    // 4. Restore Shipments
    const mongoShipments = await mongoDb.collection('shipments').find({}).sort({ id: 1 }).toArray();
    let restoredCount = 0;

    for (const s of mongoShipments) {
      if (!s.id || !s.shipment_no) continue;

      const existing = db.get<{ id: number }>('SELECT id FROM shipments WHERE id = ?', s.id);
      if (!existing) {
        db.run(
          `INSERT OR IGNORE INTO shipments (
            id, shipment_no, sequence_number, financial_year, shipment_date,
            status, destination, currency, current_stage,
            usd_rate, lkr_inr_rate, profit_margin_pct,
            indian_invoice_margin_pct, colombo_invoice_margin_pct,
            common_expenses_inr, common_expenses_lkr, notes,
            created_at, updated_at, is_deleted
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
          s.id,
          s.shipment_no,
          s.sequence_number ?? s.id,
          s.financial_year || '2026-27',
          s.shipment_date ?? null,
          s.status || 'DRAFT',
          s.destination || 'Colombo Port, Sri Lanka',
          s.currency || 'INR',
          s.current_stage || 'CUSTOMER_REQUIREMENTS',
          s.usd_rate ?? 305.0,
          s.lkr_inr_rate ?? 3.65,
          s.profit_margin_pct ?? 15.0,
          s.indian_invoice_margin_pct ?? 15.0,
          s.colombo_invoice_margin_pct ?? 15.0,
          s.common_expenses_inr ?? 0.0,
          s.common_expenses_lkr ?? 0.0,
          s.notes ?? null,
          s.created_at || s.updated_at || new Date().toISOString(),
          s.updated_at || new Date().toISOString()
        );

        // Restore shipment_customers
        if (Array.isArray(s.customers)) {
          for (const c of s.customers) {
            if (!c?.id) continue;
            db.run(
              `INSERT OR IGNORE INTO shipment_customers (shipment_id, customer_id, allocation_pct)
               VALUES (?, ?, ?)`,
              s.id,
              c.id,
              c.allocation_pct ?? 0.0
            );
          }
        }

        // Restore shipment_products
        if (Array.isArray(s.products)) {
          for (const p of s.products) {
            db.run(
              `INSERT OR IGNORE INTO shipment_products (
                id, shipment_id, customer_id, product_name, product_category,
                hsn_code, item_classification, is_active, stage_status,
                quantity, weight_val, weight_unit, unit,
                purchase_price, currency, freight_allocation_lkr,
                calculated_duty_lkr, total_cost_lkr, final_quotation_price
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              p.id ?? null,
              s.id,
              p.customer_id ?? null,
              p.product_name || 'Unnamed Item',
              p.product_category ?? null,
              p.hsn_code ?? null,
              p.item_classification || 'GENERAL',
              p.is_active === false ? 0 : 1,
              p.stage_status || 'ALLOCATED',
              p.quantity ?? 0,
              p.weight_val ?? 0,
              p.weight_unit || 'kg',
              p.unit || 'PCS',
              p.purchase_price ?? 0,
              p.currency || 'INR',
              p.freight_allocation_lkr ?? 0,
              p.calculated_duty_lkr ?? 0,
              p.total_cost_lkr ?? 0,
              p.final_quotation_price ?? 0
            );
          }
        }

        // Restore shipment_customer_requirements
        if (Array.isArray(s.requirements)) {
          for (const r of s.requirements) {
            db.run(
              `INSERT OR IGNORE INTO shipment_customer_requirements (
                id, shipment_id, customer_id, product_name, hsn_code,
                required_quantity, unit, notes
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
              r.id ?? null,
              s.id,
              r.customer_id ?? null,
              r.product_name || 'Unnamed Requirement',
              r.hsn_code ?? null,
              r.required_quantity ?? 0,
              r.unit || 'PCS',
              r.notes ?? null
            );
          }
        }

        // Restore shipment_vendor_allocations
        if (Array.isArray(s.allocations)) {
          for (const a of s.allocations) {
            db.run(
              `INSERT OR IGNORE INTO shipment_vendor_allocations (
                id, shipment_id, requirement_id, vendor_id,
                allocated_quantity, allocated_unit, status, notes
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
              a.id ?? null,
              s.id,
              a.requirement_id ?? null,
              a.vendor_id ?? null,
              a.allocated_quantity ?? 0,
              a.allocated_unit || 'PCS',
              a.status || 'PENDING',
              a.notes ?? null
            );
          }
        }

        // Restore shipment_vendor_proforma_items
        if (Array.isArray(s.proforma_items)) {
          for (const pi of s.proforma_items) {
            db.run(
              `INSERT OR IGNORE INTO shipment_vendor_proforma_items (
                id, shipment_id, allocation_id, vendor_id, product_name,
                sku, hsn_code, proforma_qty, cartons_count, units_per_carton,
                unit_weight_val, unit_weight_unit, net_weight_kg, gross_weight_kg,
                proforma_price, mrp, discount_pct, gst_pct, total_payable, currency, notes
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              pi.id ?? null,
              s.id,
              pi.allocation_id ?? null,
              pi.vendor_id ?? null,
              pi.product_name || 'Unnamed Item',
              pi.sku ?? null,
              pi.hsn_code ?? null,
              pi.proforma_qty ?? 0,
              pi.cartons_count ?? 0,
              pi.units_per_carton ?? 0,
              pi.unit_weight_val ?? 0,
              pi.unit_weight_unit || 'kg',
              pi.net_weight_kg ?? 0,
              pi.gross_weight_kg ?? 0,
              pi.proforma_price ?? 0,
              pi.mrp ?? 0,
              pi.discount_pct ?? 0,
              pi.gst_pct ?? 0,
              pi.total_payable ?? 0,
              pi.currency || 'INR',
              pi.notes ?? null
            );
          }
        }

        // Restore shipment_actuals
        if (s.actuals) {
          db.run(
            `INSERT OR IGNORE INTO shipment_actuals (
              shipment_id, actual_duty_inr, actual_duty_lkr,
              actual_cost_inr, actual_cost_lkr, actual_revenue_inr,
              actual_revenue_lkr, actual_profit_lkr, ocr_source_file, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            s.id,
            s.actuals.actual_duty_inr ?? 0,
            s.actuals.actual_duty_lkr ?? 0,
            s.actuals.actual_cost_inr ?? 0,
            s.actuals.actual_cost_lkr ?? 0,
            s.actuals.actual_revenue_inr ?? 0,
            s.actuals.actual_revenue_lkr ?? 0,
            s.actuals.actual_profit_lkr ?? 0,
            s.actuals.ocr_source_file ?? null,
            s.actuals.notes ?? null
          );
        }

        // Restore shipment_vendor_payments
        if (Array.isArray(s.vendor_payments)) {
          for (const vp of s.vendor_payments) {
            try {
              db.run(
                `INSERT OR IGNORE INTO shipment_vendor_payments (
                  id, shipment_id, vendor_id, payment_ref, payment_type,
                  amount_paid, currency, payment_date, payment_method, status, notes
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                vp.id ?? null,
                s.id,
                vp.vendor_id,
                vp.payment_ref || 'TT-RESTORED',
                vp.payment_type || 'ADVANCE',
                vp.amount_paid ?? 0,
                vp.currency || 'INR',
                vp.payment_date ?? null,
                vp.payment_method || 'BANK_TT',
                vp.status || 'COMPLETED',
                vp.notes ?? null
              );
            } catch { /* table may not exist yet */ }
          }
        }

        // Restore customer_quotation_items
        if (Array.isArray(s.quotation_items)) {
          for (const qi of s.quotation_items) {
            try {
              db.run(
                `INSERT OR IGNORE INTO customer_quotation_items (
                  id, shipment_id, requirement_id, vendor_id, product_name,
                  hsn_code, quantity, unit, unit_price_inr, unit_cost_lkr,
                  estimated_selling_price_lkr, customer_target_price, approval_status, notes
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                qi.id ?? null,
                s.id,
                qi.requirement_id ?? null,
                qi.vendor_id ?? null,
                qi.product_name || 'Item',
                qi.hsn_code ?? null,
                qi.quantity ?? 1,
                qi.unit || 'PCS',
                qi.unit_price_inr ?? 0,
                qi.unit_cost_lkr ?? 0,
                qi.estimated_selling_price_lkr ?? 0,
                qi.customer_target_price ?? null,
                qi.approval_status || 'PENDING',
                qi.notes ?? null
              );
            } catch { /* table may not exist yet */ }
          }
        }

        restoredCount++;
      }

      // Ensure shipment_sequences is up to date for this financial year
      const fy = s.financial_year || '2026-27';
      const seqNum = Number(s.sequence_number) || 0;
      if (seqNum > 0) {
        const seqRow = db.get<{ id: number; last_sequence: number }>(
          'SELECT id, last_sequence FROM shipment_sequences WHERE financial_year = ?',
          fy
        );
        if (!seqRow) {
          db.run('INSERT INTO shipment_sequences (financial_year, last_sequence) VALUES (?, ?)', fy, seqNum);
        } else if (seqNum > seqRow.last_sequence) {
          db.run('UPDATE shipment_sequences SET last_sequence = ? WHERE id = ?', seqNum, seqRow.id);
        }
      }
    }

    console.log(
      `[MongoDB Restore] Checked ${mongoShipments.length} cloud shipments (${restoredCount} restored into SQLite).`
    );
  } catch (err: any) {
    console.error('[MongoDB Restore] Failed to restore from MongoDB Atlas:', err.message);
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
}

export async function syncShipmentToMongo(shipmentId: number): Promise<void> {
  const mongoDb = getMongoDb();
  if (!mongoDb) return;

  try {
    const s = db.get<any>('SELECT * FROM shipments WHERE id = ? AND is_deleted = 0', shipmentId);
    if (!s) return;

    const customers = db.all<any>(
      `SELECT c.id, c.name, c.code, c.country, sc.allocation_pct
       FROM shipment_customers sc
       JOIN customers c ON sc.customer_id = c.id
       WHERE sc.shipment_id = ?`,
      shipmentId
    );
    const products = db.all<any>('SELECT * FROM shipment_products WHERE shipment_id = ?', shipmentId);
    const requirements = db.all<any>(
      'SELECT * FROM shipment_customer_requirements WHERE shipment_id = ?',
      shipmentId
    );
    const allocations = db.all<any>(
      'SELECT * FROM shipment_vendor_allocations WHERE shipment_id = ?',
      shipmentId
    );
    const proformaItems = db.all<any>(
      'SELECT * FROM shipment_vendor_proforma_items WHERE shipment_id = ?',
      shipmentId
    );
    const actuals = db.get<any>('SELECT * FROM shipment_actuals WHERE shipment_id = ?', shipmentId);
    const vendorPayments = (() => {
      try { return db.all<any>('SELECT * FROM shipment_vendor_payments WHERE shipment_id = ?', shipmentId); }
      catch { return []; }
    })();
    const quotationItems = (() => {
      try { return db.all<any>('SELECT * FROM customer_quotation_items WHERE shipment_id = ?', shipmentId); }
      catch { return []; }
    })();

    const doc = {
      _id: s.id,
      id: s.id,
      financial_year: s.financial_year,
      sequence_number: s.sequence_number,
      shipment_no: s.shipment_no,
      shipment_date: s.shipment_date,
      status: s.status,
      destination: s.destination,
      currency: s.currency,
      current_stage: s.current_stage,
      usd_rate: s.usd_rate,
      lkr_inr_rate: s.lkr_inr_rate,
      usd_inr_rate: s.usd_inr_rate,
      profit_margin_pct: s.profit_margin_pct,
      indian_invoice_margin_pct: s.indian_invoice_margin_pct,
      colombo_invoice_margin_pct: s.colombo_invoice_margin_pct,
      common_expenses_inr: s.common_expenses_inr,
      common_expenses_lkr: s.common_expenses_lkr,
      notes: s.notes,
      customers,
      products,
      requirements,
      allocations,
      proforma_items: proformaItems,
      actuals: actuals || null,
      vendor_payments: vendorPayments,
      quotation_items: quotationItems,
      updated_at: new Date().toISOString(),
    };

    await mongoDb.collection('shipments').replaceOne({ _id: s.id }, doc, { upsert: true });
    await mongoDb.collection('shipments_cloud').replaceOne({ _id: s.id }, doc, { upsert: true });
    // Also ensure any newly created/linked customers are synced
    for (const c of customers) {
      const fullCust = db.get<any>('SELECT * FROM customers WHERE id = ?', c.id);
      if (fullCust) {
        await mongoDb.collection('customers').replaceOne({ _id: fullCust.id }, { ...fullCust, _id: fullCust.id }, { upsert: true });
      }
    }
  } catch (err: any) {
    console.error(`[MongoDB Sync] Failed to sync shipment #${shipmentId}:`, err.message);
  }
}

export async function deleteShipmentFromMongo(shipmentId: number): Promise<void> {
  const mongoDb = getMongoDb();
  if (!mongoDb) return;

  try {
    await mongoDb.collection('shipments').deleteOne({ _id: shipmentId as any });
    await mongoDb.collection('shipments_cloud').deleteOne({ _id: shipmentId as any });
  } catch (err: any) {
    console.error(`[MongoDB Sync] Failed to delete shipment #${shipmentId}:`, err.message);
  }
}

export async function syncAllCustomersToMongo(): Promise<void> {
  const mongoDb = getMongoDb();
  if (!mongoDb) return;
  try {
    const rows = db.all<any>('SELECT * FROM customers');
    for (const c of rows) {
      await mongoDb.collection('customers').replaceOne({ _id: c.id }, { ...c, _id: c.id }, { upsert: true });
    }
  } catch (err: any) {
    console.error('[MongoDB Sync] Failed to sync customers:', err.message);
  }
}

export async function syncAllVendorsToMongo(): Promise<void> {
  const mongoDb = getMongoDb();
  if (!mongoDb) return;
  try {
    const rows = db.all<any>('SELECT * FROM vendors');
    for (const v of rows) {
      await mongoDb.collection('vendors').replaceOne({ _id: v.id }, { ...v, _id: v.id }, { upsert: true });
    }
  } catch (err: any) {
    console.error('[MongoDB Sync] Failed to sync vendors:', err.message);
  }
}

export async function syncAllItemsToMongo(): Promise<void> {
  const mongoDb = getMongoDb();
  if (!mongoDb) return;
  try {
    const rows = db.all<any>('SELECT * FROM item_entries');
    for (const item of rows) {
      await mongoDb.collection('item_entries').replaceOne({ _id: item.id }, { ...item, _id: item.id }, { upsert: true });
    }
  } catch (err: any) {
    console.error('[MongoDB Sync] Failed to sync items:', err.message);
  }
}
