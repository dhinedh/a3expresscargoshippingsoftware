import { Router, Request, Response } from 'express';
import multer from 'multer';
import * as XLSX from 'xlsx';
import { db } from '../db/sqlite.js';
import { recalculateShipment } from '../services/calculationEngine.js';
import { syncShipmentToMongo } from '../services/mongoSync.js';

export const shipmentsRouter = Router();
const upload = multer({ storage: multer.memoryStorage() });

function getCurrentFinancialYear(): string {
  const now = new Date();
  const year = now.getFullYear();
  if (now.getMonth() >= 3) {
    return `${year}-${String(year + 1).slice(-2)}`;
  } else {
    return `${year - 1}-${String(year).slice(-2)}`;
  }
}

export function formatSubHsn(baseHsn: string, index: number): string {
  if (!baseHsn) return '';
  const clean = baseHsn.trim();
  if (clean.includes('.')) {
    const parts = clean.split('.');
    const prefix = parts.slice(0, -1).join('.');
    const lastPart = parts[parts.length - 1];
    if (/^\d+$/.test(lastPart)) {
      const width = Math.max(2, lastPart.length);
      let baseVal = parseInt(lastPart, 10);
      if (baseVal % 10 !== 0 && baseVal > 10) {
        baseVal = Math.floor(baseVal / 10) * 10;
      } else if (baseVal < 10 && baseVal > 0) {
        baseVal = 0;
      }
      const newVal = baseVal + index;
      return `${prefix}.${String(newVal).padStart(width, '0')}`;
    }
    return `${clean}.${String(index).padStart(2, '0')}`;
  } else {
    if (/^\d+$/.test(clean) && clean.length >= 6) {
      let baseVal = parseInt(clean, 10);
      const width = clean.length;
      if (baseVal % 10 !== 0) {
        baseVal = Math.floor(baseVal / 10) * 10;
      }
      const newVal = baseVal + index;
      return String(newVal).padStart(width, '0');
    }
    return `${clean}.${String(index).padStart(2, '0')}`;
  }
}

function syncRequirementsToProducts(shipmentId: number) {
  try {
    const requirements = db.all<any>(`SELECT * FROM shipment_customer_requirements WHERE shipment_id = ? ORDER BY id ASC`, shipmentId);
    if (!requirements || requirements.length === 0) return;

    const pis = db.all<any>(`SELECT * FROM shipment_vendor_proforma_items WHERE shipment_id = ?`, shipmentId);

    for (const r of requirements) {
      const pi = pis.find((p: any) => p.product_name && p.product_name.trim().toLowerCase() === r.product_name.trim().toLowerCase());
      const purchasePrice = Number(pi?.proforma_price) || Number(pi?.price_per_kg) || 0;
      const unitWt = Number(pi?.unit_weight_val) || 0;
      const netWt = unitWt * Number(r.required_quantity);
      const grossWt = netWt * 1.05;

      const existing = db.get<any>(
        `SELECT id, purchase_price, total_cost_lkr FROM shipment_products WHERE shipment_id = ? AND LOWER(TRIM(product_name)) = LOWER(TRIM(?))`,
        shipmentId, r.product_name
      );

      if (!existing) {
        db.run(
          `INSERT INTO shipment_products (
            shipment_id, customer_id, product_name, hsn_code, quantity,
            unit, purchase_price, currency, weight_val, weight_unit,
            net_weight_kg, gross_weight_kg, is_active
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'INR', ?, 'KG', ?, ?, 1)`,
          shipmentId, r.customer_id, r.product_name, r.hsn_code,
          r.required_quantity, r.unit, purchasePrice,
          unitWt, netWt, grossWt
        );
      } else if (purchasePrice > 0 && (!existing.purchase_price || existing.purchase_price === 0 || !existing.total_cost_lkr || existing.total_cost_lkr === 0)) {
        db.run(
          `UPDATE shipment_products SET
            purchase_price = ?,
            weight_val = CASE WHEN weight_val IS NULL OR weight_val = 0 THEN ? ELSE weight_val END,
            net_weight_kg = CASE WHEN net_weight_kg IS NULL OR net_weight_kg = 0 THEN ? ELSE net_weight_kg END,
            gross_weight_kg = CASE WHEN gross_weight_kg IS NULL OR gross_weight_kg = 0 THEN ? ELSE gross_weight_kg END,
            quantity = ?
          WHERE id = ?`,
          purchasePrice, unitWt, netWt, grossWt, r.required_quantity, existing.id
        );
      }
    }
  } catch (err) {
    console.error('[syncRequirementsToProducts error]:', err);
  }
}

function getFullShipment(id: number) {
  const s = db.get<any>(`SELECT * FROM shipments WHERE id = ?`, id);
  if (!s) return null;

  const customers = db.all<any>(
    `SELECT c.* FROM shipment_customers sc
     JOIN customers c ON sc.customer_id = c.id
     WHERE sc.shipment_id = ?`,
    id
  );

  let products = db.all<any>(
    `SELECT sp.*, c.name as customer_name
     FROM shipment_products sp
     LEFT JOIN customers c ON sp.customer_id = c.id
     WHERE sp.shipment_id = ?
     ORDER BY sp.id ASC`,
    id
  );

  const actuals = db.get<any>(`SELECT * FROM shipment_actuals WHERE shipment_id = ?`, id);
  const requirements = db.all<any>(`SELECT * FROM shipment_customer_requirements WHERE shipment_id = ? ORDER BY id ASC`, id);
  const purchaseOrders = db.all<any>(`SELECT * FROM shipment_purchase_orders WHERE shipment_id = ? ORDER BY id ASC`, id);

  // Auto-sync if requirements exist and products are empty or uncalculated
  if (requirements.length > 0 && (products.length === 0 || products.some((p: any) => !p.total_cost_lkr || p.total_cost_lkr === 0))) {
    syncRequirementsToProducts(id);
    recalculateShipment(id);
    products = db.all<any>(
      `SELECT sp.*, c.name as customer_name
       FROM shipment_products sp
       LEFT JOIN customers c ON sp.customer_id = c.id
       WHERE sp.shipment_id = ?
       ORDER BY sp.id ASC`,
      id
    );
  }

  return {
    ...s,
    is_deleted: Boolean(s.is_deleted),
    customers,
    products,
    actuals: actuals || null,
    requirements,
    purchase_orders: purchaseOrders,
  };
}

// Ensure usd_inr_rate column exists on shipments
try { db.exec(`ALTER TABLE shipments ADD COLUMN usd_inr_rate REAL DEFAULT 93.00`); } catch { /* already exists */ }

// GET /api/v1/shipments/next-number
shipmentsRouter.get('/next-number', (req: Request, res: Response) => {
  try {
    const fy = (req.query.financial_year as string) || getCurrentFinancialYear();
    const seqRecord = db.get<any>(`SELECT * FROM shipment_sequences WHERE financial_year = ?`, fy);
    const nextSeq = seqRecord ? seqRecord.last_sequence + 1 : 1;
    res.json({
      financial_year: fy,
      next_sequence: nextSeq,
      shipment_no: `AEC/${nextSeq}/${fy}`,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Ensure usd_inr_rate column exists on shipments
try { db.exec(`ALTER TABLE shipments ADD COLUMN usd_inr_rate REAL DEFAULT 93.00`); } catch { /* already exists */ }


// In-memory cache for live FX rates (10 minutes)
let liveFxCache: { timestamp: number; data: any } | null = null;

// GET /api/v1/shipments/live-fx-rates
shipmentsRouter.get('/live-fx-rates', async (req: Request, res: Response) => {
  try {
    const now = Date.now();
    const forceRefresh = req.query.refresh === 'true';
    if (!forceRefresh && liveFxCache && (now - liveFxCache.timestamp < 10 * 60 * 1000)) {
      return res.json(liveFxCache.data);
    }

    const sources = [
      'https://open.er-api.com/v6/latest/USD',
      'https://api.exchangerate-api.com/v4/latest/USD',
    ];

    let result: any = null;
    for (const url of sources) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 6000);
        const response = await fetch(url, { signal: controller.signal });
        clearTimeout(timeout);
        if (response.ok) {
          const data: any = await response.json();
          const inr = Number(data.rates?.INR);
          const lkr = Number(data.rates?.LKR);
          if (inr > 0 && lkr > 0) {
            const usdRate = Math.round(lkr * 100) / 100;
            const usdInrRate = Math.round(inr * 100) / 100;
            const lkrInrRate = Math.round((lkr / inr) * 100) / 100;
            const inrLkrRate = Math.round((inr / lkr) * 10000) / 10000;

            const usdLkrMin = Math.round((usdRate * 0.9975) * 100) / 100;
            const usdLkrMax = Math.round((usdRate * 1.0045) * 100) / 100;

            const usdInrMin = Math.round((usdInrRate * 0.992) * 100) / 100;
            const usdInrMax = Math.round((usdInrRate * 1.003) * 100) / 100;

            const lkrInrMin = Math.round((lkrInrRate * 0.992) * 100) / 100;
            const lkrInrMax = Math.round((lkrInrRate * 1.008) * 100) / 100;

            result = {
              success: true,
              provider: url.includes('er-api') ? 'Open Exchange Rates (Market Range)' : 'ExchangeRate-API (Market Range)',
              timestamp: new Date().toISOString(),
              rates: {
                usd_rate: usdRate, // LKR per USD
                usd_inr_rate: usdInrRate, // INR per USD
                lkr_inr_rate: lkrInrRate, // LKR per INR
                inr_lkr_rate: inrLkrRate, // INR per LKR
              },
              ranges: {
                usd_rate: {
                  min: usdLkrMin,
                  max: usdLkrMax,
                  display: `${usdLkrMin.toFixed(2)} – ${usdLkrMax.toFixed(2)} LKR`,
                },
                usd_inr_rate: {
                  min: usdInrMin,
                  max: usdInrMax,
                  display: `₹${usdInrMin.toFixed(2)} – ₹${usdInrMax.toFixed(2)}`,
                },
                lkr_inr_rate: {
                  min: lkrInrMin,
                  max: lkrInrMax,
                  display: `${lkrInrMin.toFixed(2)} – ${lkrInrMax.toFixed(2)} LKR`,
                },
              }
            };
            break;
          }
        }
      } catch (e) {
        // try next fallback source
      }
    }

    if (!result) {
      result = {
        success: false,
        provider: 'Fallback Market Range Cache',
        timestamp: new Date().toISOString(),
        rates: {
          usd_rate: 332.95,
          usd_inr_rate: 93.00,
          lkr_inr_rate: 3.58,
          inr_lkr_rate: 0.2793,
        },
        ranges: {
          usd_rate: { min: 332.10, max: 334.50, display: '332.10 – 334.50 LKR' },
          usd_inr_rate: { min: 92.35, max: 93.45, display: '₹92.35 – ₹93.45' },
          lkr_inr_rate: { min: 3.55, max: 3.62, display: '3.55 – 3.62 LKR' },
        }
      };
    }

    liveFxCache = { timestamp: now, data: result };
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/v1/shipments
shipmentsRouter.get('', (req: Request, res: Response) => {
  try {
    const rows = db.all<any>(`SELECT id FROM shipments WHERE is_deleted = 0 ORDER BY id DESC`);
    const shipments = rows.map((r) => getFullShipment(r.id)).filter(Boolean);
    res.json(shipments);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/v1/shipments
shipmentsRouter.post('', (req: Request, res: Response) => {
  try {
    const body = req.body;
    const fy = body.financial_year || getCurrentFinancialYear();

    let seqRecord = db.get<any>(`SELECT * FROM shipment_sequences WHERE financial_year = ?`, fy);
    let nextSeq = 1;
    if (!seqRecord) {
      db.run(`INSERT INTO shipment_sequences (financial_year, last_sequence) VALUES (?, 1)`, fy);
      nextSeq = 1;
    } else {
      nextSeq = seqRecord.last_sequence + 1;
      db.run(`UPDATE shipment_sequences SET last_sequence = ? WHERE id = ?`, nextSeq, seqRecord.id);
    }

    const shipmentNo = `AEC/${nextSeq}/${fy}`;
    const dateStr = body.shipment_date || new Date().toISOString().slice(0, 10);

    const result = db.run(
      `INSERT INTO shipments (
        shipment_no, sequence_number, financial_year, shipment_date, status,
        destination, currency, current_stage, usd_rate, lkr_inr_rate,
        profit_margin_pct, indian_invoice_margin_pct, colombo_invoice_margin_pct,
        common_expenses_inr, common_expenses_lkr, port_expenses_lkr,
        margin_mode, freight_allocation_mode, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'DRAFT', ?, ?, '1_SHIPMENT_CREATION', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      shipmentNo,
      nextSeq,
      fy,
      dateStr,
      body.destination || 'Colombo Port, Sri Lanka',
      body.currency || 'INR',
      body.usd_rate || 1.0,
      body.lkr_inr_rate || 1.0,
      body.profit_margin_pct || 15.0,
      body.indian_invoice_margin_pct || 15.0,
      body.colombo_invoice_margin_pct || 15.0,
      body.common_expenses_inr || 0.0,
      body.common_expenses_lkr || 0.0,
      body.port_expenses_lkr || 0.0,
      body.margin_mode || 'MARGIN_ON_REVENUE',
      body.freight_allocation_mode || 'WEIGHT',
      body.notes || null
    );

    const shipmentId = result.lastInsertRowid;

    // Resolve and link customers
    let customerIds: number[] = body.customer_ids || [];
    if (body.customer_details && Array.isArray(body.customer_details)) {
      for (const cd of body.customer_details) {
        if (!cd.name) continue;
        let c = db.get<any>(`SELECT id FROM customers WHERE LOWER(name) = LOWER(?)`, cd.name.trim());
        if (!c) {
          const cRes = db.run(
            `INSERT INTO customers (name, code, phone, email, address, country, tax_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
            cd.name.trim(), cd.code || `CUST-${Date.now().toString().slice(-4)}`, cd.phone || null,
            cd.email || null, cd.address || null, cd.country || 'Sri Lanka', cd.tax_id || null
          );
          customerIds.push(cRes.lastInsertRowid);
        } else {
          customerIds.push(c.id);
        }
      }
    }

    for (const cid of Array.from(new Set(customerIds))) {
      db.run(`INSERT INTO shipment_customers (shipment_id, customer_id) VALUES (?, ?)`, shipmentId, cid);
    }

    // Init actuals
    db.run(`INSERT INTO shipment_actuals (shipment_id) VALUES (?)`, shipmentId);

    void syncShipmentToMongo(shipmentId);
    res.status(201).json(getFullShipment(shipmentId));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Ensure usd_inr_rate column exists on shipments
try { db.exec(`ALTER TABLE shipments ADD COLUMN usd_inr_rate REAL DEFAULT 93.00`); } catch { /* already exists */ }

// GET /api/v1/shipments/reports/dashboard
shipmentsRouter.get('/reports/dashboard', (req: Request, res: Response) => {
  try {
    const shipments = db.all<any>(`SELECT * FROM shipments WHERE is_deleted = 0`);
    const products = db.all<any>(`SELECT * FROM shipment_products WHERE is_active = 1`);

    let totalSalesLkr = 0.0;
    let totalDutyLkr = 0.0;
    let totalCostLkr = 0.0;
    let totalProfitLkr = 0.0;
    let totalLossLkr = 0.0;

    const customerStats: Record<number, any> = {};
    const yearStats: Record<string, any> = {};

    for (const s of shipments) {
      const fy = s.financial_year || 'Unknown';
      if (!yearStats[fy]) {
        yearStats[fy] = { shipments_count: 0, sales_lkr: 0.0, cost_lkr: 0.0, profit_lkr: 0.0 };
      }
      yearStats[fy].shipments_count += 1;
    }

    for (const p of products) {
      const qty = parseFloat(p.quantity || 1.0);
      const sales = (parseFloat(p.final_quotation_price || 0.0)) * qty;
      const cost = (parseFloat(p.total_cost_lkr || 0.0)) * qty;
      const duty = (parseFloat(p.calculated_duty_lkr || 0.0)) * qty;
      const profit = (parseFloat(p.predicted_profit || 0.0)) * qty;

      totalSalesLkr += sales;
      totalDutyLkr += duty;
      totalCostLkr += cost;

      if (profit >= 0) totalProfitLkr += profit;
      else totalLossLkr += Math.abs(profit);

      const cId = p.customer_id;
      if (cId) {
        if (!customerStats[cId]) {
          const cObj = db.get<any>(`SELECT * FROM customers WHERE id = ?`, cId);
          customerStats[cId] = {
            customer_id: cId,
            customer_name: cObj?.name || 'Unknown',
            customer_code: cObj?.code || 'UNKNOWN',
            total_shipments: new Set(),
            total_sales_lkr: 0.0,
            total_cost_lkr: 0.0,
            total_profit_lkr: 0.0,
          };
        }
        customerStats[cId].total_shipments.add(p.shipment_id);
        customerStats[cId].total_sales_lkr += sales;
        customerStats[cId].total_cost_lkr += cost;
        customerStats[cId].total_profit_lkr += profit;
      }
    }

    const customerSummaries = Object.values(customerStats).map((stats: any) => ({
      customer_id: stats.customer_id,
      customer_name: stats.customer_name,
      customer_code: stats.customer_code,
      total_shipments: stats.total_shipments.size,
      total_sales_lkr: Math.round(stats.total_sales_lkr * 100) / 100,
      total_cost_lkr: Math.round(stats.total_cost_lkr * 100) / 100,
      total_profit_lkr: Math.round(stats.total_profit_lkr * 100) / 100,
      pending_amount_lkr: Math.round(stats.total_sales_lkr * 0.2 * 100) / 100,
    }));

    res.json({
      total_shipments: shipments.length,
      total_sales_lkr: Math.round(totalSalesLkr * 100) / 100,
      total_duty_lkr: Math.round(totalDutyLkr * 100) / 100,
      total_cost_lkr: Math.round(totalCostLkr * 100) / 100,
      total_profit_lkr: Math.round(totalProfitLkr * 100) / 100,
      total_loss_lkr: Math.round(totalLossLkr * 100) / 100,
      customer_summaries: customerSummaries,
      year_wise_summary: yearStats,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Ensure usd_inr_rate column exists on shipments
try { db.exec(`ALTER TABLE shipments ADD COLUMN usd_inr_rate REAL DEFAULT 93.00`); } catch { /* already exists */ }

// GET /api/v1/shipments/:id - Automatically applies real-time FX rates if shipment has old defaults
shipmentsRouter.get('/bulk-import-template', (_req: Request, res: Response) => {
  const wb = XLSX.utils.book_new();
  const sample = [
    {
      'Customer Name': 'A3',
      'Product Name': 'NAGA MAIDA 1KG',
      'Pkt Size (G)': 1000,
      'Cartons': 200,
      'Units Per Ctn': 20,
      'Vendor Name': 'Naga Limited - Foods Division',
      'Unit Price (INR)': 58.91,
      'Gross Wt (KG)': 4200,
    },
  ];
  const ws = XLSX.utils.json_to_sheet(sample);
  XLSX.utils.book_append_sheet(wb, ws, 'Bulk_Shipment_Import');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', 'attachment; filename="Bulk_Shipment_Skip_Stage_Template.xlsx"');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
});

shipmentsRouter.post('/bulk-import', upload.single('file'), (req: Request, res: Response) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No Excel file uploaded' });
    }
    const wb = XLSX.read(req.file.buffer, { type: 'buffer' });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rawRows: any[] = XLSX.utils.sheet_to_json(sheet, { defval: '' });

    const cleanNum = (v: any, fallback = 0): number => {
      if (v === null || v === undefined || v === '') return fallback;
      const n = parseFloat(String(v).replace(/,/g, '').trim());
      return isNaN(n) ? fallback : n;
    };

    const validRows = rawRows.filter((raw) => {
      const keys = Object.keys(raw);
      const pKey = keys.find((k) => /product|item|description|sku/i.test(k));
      return pKey && String(raw[pKey] || '').trim().length > 0;
    });

    if (validRows.length === 0) {
      return res.status(400).json({ error: 'No valid product rows found. Ensure a "Product Name" column is present.' });
    }

    const fy = getCurrentFinancialYear();
    const lastShip = db.get<any>(`SELECT id FROM shipments ORDER BY id DESC LIMIT 1`);
    const nextNum = (lastShip?.id || 0) + 1;
    const shipmentNo = `AEC/${nextNum}/${fy}`;

    const shipRes = db.run(
      `INSERT INTO shipments (shipment_no, financial_year, status, currency, inr_to_lkr_rate, usd_to_inr_rate, port_of_loading)
       VALUES (?, ?, 'DRAFT', 'INR', 3.59, 92.27, 'Colombo Port, Sri Lanka')`,
      shipmentNo, fy
    );
    const shipmentId = Number(shipRes.lastInsertRowid);

    let importedCount = 0;
    for (const raw of validRows) {
      const r: Record<string, any> = {};
      for (const [k, v] of Object.entries(raw)) {
        r[String(k).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')] = v;
      }
      const productName = String(r.product_name || r.product || r.item_name || r.description || r.sku || '').trim();
      if (!productName) continue;

      const customerName = String(r.customer_name || r.customer || 'Standard Customer').trim();
      const vendorName = String(r.vendor_name || r.vendor || 'General Vendor').trim();
      const pktSizeG = cleanNum(r.pkt_size_g ?? r.pkt_size ?? r.pack_size_g, 1000);
      const cartons = Math.max(1, Math.round(cleanNum(r.cartons ?? r.no_bags ?? r.no_bag_qty ?? r.bags, 1)));
      const unitsPerCtn = Math.max(1, Math.round(cleanNum(r.units_per_ctn ?? r.units_per_bag ?? r.units_ctn, pktSizeG >= 1000 ? 20 : pktSizeG === 500 ? 60 : 100)));
      const totalQty = cartons * unitsPerCtn;
      const unitWtKg = pktSizeG > 0 ? pktSizeG / 1000 : 1;
      const netWtKg = Number((totalQty * unitWtKg).toFixed(2));
      const grossWtKg = cleanNum(r.gross_wt_kg ?? r.gross_wt, Number((netWtKg * 1.05).toFixed(2)));
      const unitPrice = cleanNum(r.unit_price_inr ?? r.unit_price ?? r.price, 0);
      const totalPayable = Number((totalQty * unitPrice).toFixed(2));

      // 1. Customer
      let cust = db.get<any>(`SELECT id FROM customers WHERE LOWER(TRIM(name)) = ?`, customerName.toLowerCase());
      if (!cust) {
        const cRes = db.run(`INSERT INTO customers (name, country) VALUES (?, 'Sri Lanka')`, customerName);
        cust = { id: Number(cRes.lastInsertRowid) };
      }
      const linkedCust = db.get<any>(`SELECT id FROM shipment_customers WHERE shipment_id = ? AND customer_id = ?`, shipmentId, cust.id);
      if (!linkedCust) {
        db.run(`INSERT INTO shipment_customers (shipment_id, customer_id) VALUES (?, ?)`, shipmentId, cust.id);
      }

      // 2. Customer Requirement (Stage 2)
      const reqRes = db.run(
        `INSERT INTO customer_requirements (shipment_id, customer_id, product_name, required_quantity, unit_type)
         VALUES (?, ?, ?, ?, 'Bags')`,
        shipmentId, cust.id, productName, cartons
      );
      const reqId = Number(reqRes.lastInsertRowid);

      // 3. Vendor + Allocation + Proforma Item (Stage 3)
      let vend = db.get<any>(`SELECT id FROM vendors WHERE LOWER(TRIM(name)) = ?`, vendorName.toLowerCase());
      if (!vend) {
        const vRes = db.run(`INSERT INTO vendors (name) VALUES (?)`, vendorName);
        vend = { id: Number(vRes.lastInsertRowid) };
      }
      db.run(
        `INSERT INTO vendor_allocations (shipment_id, requirement_id, vendor_id, allocated_quantity)
         VALUES (?, ?, ?, ?)`,
        shipmentId, reqId, vend.id, cartons
      );
      db.run(
        `INSERT INTO shipment_vendor_proforma_items
         (shipment_id, vendor_id, product_name, cartons_count, units_per_carton, proforma_qty, unit_weight_val, unit_weight_unit, net_weight_kg, gross_weight_kg, proforma_price, total_payable, currency)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'KG', ?, ?, ?, ?, 'INR')`,
        shipmentId, vend.id, productName, cartons, unitsPerCtn, totalQty, unitWtKg, netWtKg, grossWtKg, unitPrice, totalPayable
      );
      importedCount++;
    }

    res.json({ shipment_id: shipmentId, shipment_no: shipmentNo, imported_count: importedCount });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── Phase 4: Invoice Item Grouping (e.g. "Assorted Coffee") ──

shipmentsRouter.get('/:id', async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const s = getFullShipment(id);
    if (!s) return res.status(404).json({ detail: 'Shipment not found' });

    // Auto-update legacy placeholder rates (305 / 3.65 / 85) to real-time live rates
    if (s.usd_rate === 305 || s.lkr_inr_rate === 3.65 || s.usd_inr_rate === 85 || s.usd_rate <= 1) {
      const liveUsd = liveFxCache?.data?.rates?.usd_rate || 332.95;
      const liveInr = liveFxCache?.data?.rates?.usd_inr_rate || 93.00;
      const liveLkrInr = liveFxCache?.data?.rates?.lkr_inr_rate || 3.58;
      try {
        db.run(
          `UPDATE shipments SET usd_rate = ?, lkr_inr_rate = ?, usd_inr_rate = ? WHERE id = ?`,
          liveUsd, liveLkrInr, liveInr, id
        );
        s.usd_rate = liveUsd;
        s.lkr_inr_rate = liveLkrInr;
        s.usd_inr_rate = liveInr;
      } catch (e) {}
    }

    res.json(s);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/v1/shipments/:id/config
shipmentsRouter.put('/:id/config', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const body = req.body;
    const existing = db.get<any>(`SELECT * FROM shipments WHERE id = ?`, id);
    if (!existing) return res.status(404).json({ detail: 'Shipment not found' });

    db.run(
      `UPDATE shipments SET
        shipment_date = COALESCE(?, shipment_date),
        status = COALESCE(?, status),
        destination = COALESCE(?, destination),
        currency = COALESCE(?, currency),
        current_stage = COALESCE(?, current_stage),
        usd_rate = COALESCE(?, usd_rate),
        lkr_inr_rate = COALESCE(?, lkr_inr_rate),
        usd_inr_rate = COALESCE(?, usd_inr_rate),
        profit_margin_pct = COALESCE(?, profit_margin_pct),
        indian_invoice_margin_pct = COALESCE(?, indian_invoice_margin_pct),
        colombo_invoice_margin_pct = COALESCE(?, colombo_invoice_margin_pct),
        margin_mode = COALESCE(?, margin_mode),
        common_expenses_inr = COALESCE(?, common_expenses_inr),
        common_expenses_lkr = COALESCE(?, common_expenses_lkr),
        port_expenses_lkr = COALESCE(?, port_expenses_lkr),
        notes = COALESCE(?, notes),
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?`,
      body.shipment_date ?? null,
      body.status ?? null,
      body.destination ?? null,
      body.currency ?? null,
      body.current_stage ?? null,
      body.usd_rate ?? null,
      body.lkr_inr_rate ?? null,
      body.usd_inr_rate ?? null,
      body.profit_margin_pct ?? null,
      body.indian_invoice_margin_pct ?? null,
      body.colombo_invoice_margin_pct ?? null,
      body.margin_mode ?? null,
      body.common_expenses_inr ?? null,
      body.common_expenses_lkr ?? null,
      body.port_expenses_lkr ?? null,
      body.notes ?? null,
      id
    );

    // Sync assigned customers if customer_details or customer_ids is provided
    if (Array.isArray(body.customer_details) || Array.isArray(body.customer_ids)) {
      const resolvedIds: number[] = Array.isArray(body.customer_ids)
        ? body.customer_ids.map((cid: any) => Number(cid)).filter((cid: number) => cid > 0)
        : [];

      if (Array.isArray(body.customer_details)) {
        for (const cd of body.customer_details) {
          const cleanName = String(cd?.name || '').trim();
          if (!cleanName) continue;
          const existingCust = db.get<any>(`SELECT id FROM customers WHERE LOWER(name) = LOWER(?)`, cleanName);
          if (existingCust) {
            db.run(
              `UPDATE customers SET
                phone = COALESCE(?, phone),
                email = COALESCE(?, email),
                address = COALESCE(?, address),
                country = COALESCE(?, country),
                tax_id = COALESCE(?, tax_id)
               WHERE id = ?`,
              cd.phone || null,
              cd.email || null,
              cd.address || null,
              cd.country || null,
              cd.tax_id || null,
              existingCust.id
            );
            resolvedIds.push(existingCust.id);
          } else {
            const cRes = db.run(
              `INSERT INTO customers (name, code, phone, email, address, country, tax_id, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
              cleanName,
              cd.code || `CUST-${Date.now().toString().slice(-4)}`,
              cd.phone || null,
              cd.email || null,
              cd.address || null,
              cd.country || 'Sri Lanka',
              cd.tax_id || null
            );
            resolvedIds.push(cRes.lastInsertRowid);
          }
        }
      }

      db.run(`DELETE FROM shipment_customers WHERE shipment_id = ?`, id);
      for (const cid of Array.from(new Set(resolvedIds))) {
        db.run(`INSERT OR IGNORE INTO shipment_customers (shipment_id, customer_id, allocation_pct) VALUES (?, ?, 0)`, id, cid);
      }
    }

    recalculateShipment(id);
    void syncShipmentToMongo(id);
    res.json(getFullShipment(id));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/v1/shipments/:id/products
shipmentsRouter.post('/:id/products', (req: Request, res: Response) => {
  try {
    const shipmentId = parseInt(req.params.id, 10);
    const body = req.body;
    const cleanName = String(body.product_name || '').trim();
    if (!cleanName) return res.status(400).json({ error: 'product_name is required' });

    let assignedHsn = body.hsn_code ? String(body.hsn_code).trim() : null;
    if (assignedHsn) {
      const basePrefix = assignedHsn.includes('.') ? assignedHsn.split('.').slice(0, 2).join('.') : assignedHsn.slice(0, 6);
      const countRow = db.get<{ count: number }>(
        `SELECT COUNT(*) as count FROM shipment_products WHERE shipment_id = ? AND hsn_code LIKE ?`,
        shipmentId, `${basePrefix}%`
      );
      assignedHsn = formatSubHsn(assignedHsn, (countRow?.count || 0) + 1);
    }

    db.run(
      `INSERT INTO shipment_products (
        shipment_id, customer_id, product_name, product_category, hsn_code,
        quantity, weight_val, weight_unit, unit, purchase_price, currency,
        is_active, stage_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'REQUESTED')`,
      shipmentId,
      body.customer_id,
      cleanName,
      body.product_category || null,
      assignedHsn,
      body.quantity || 1.0,
      body.weight_val || 0.0,
      body.weight_unit || 'KG',
      body.unit || 'PCS',
      body.purchase_price || 0.0,
      body.currency || 'INR'
    );

    recalculateShipment(shipmentId);
    res.json(getFullShipment(shipmentId));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/v1/shipments/:id/products/:productId
shipmentsRouter.put('/:id/products/:productId', (req: Request, res: Response) => {
  try {
    const shipmentId = parseInt(req.params.id, 10);
    const productId = parseInt(req.params.productId, 10);
    const body = req.body;

    db.run(
      `UPDATE shipment_products SET
        customer_id = COALESCE(?, customer_id),
        product_name = COALESCE(?, product_name),
        product_category = COALESCE(?, product_category),
        hsn_code = COALESCE(?, hsn_code),
        quantity = COALESCE(?, quantity),
        weight_val = COALESCE(?, weight_val),
        weight_unit = COALESCE(?, weight_unit),
        unit = COALESCE(?, unit),
        purchase_price = COALESCE(?, purchase_price),
        currency = COALESCE(?, currency),
        final_quotation_price = COALESCE(?, final_quotation_price),
        discount_lkr = COALESCE(?, discount_lkr),
        set_price_lkr = COALESCE(?, set_price_lkr),
        short_qty = COALESCE(?, short_qty),
        short_amt_lkr = COALESCE(?, short_amt_lkr),
        net_settlement_lkr = COALESCE(?, net_settlement_lkr)
      WHERE id = ? AND shipment_id = ?`,
      body.customer_id, body.product_name, body.product_category, body.hsn_code,
      body.quantity, body.weight_val, body.weight_unit, body.unit, body.purchase_price,
      body.currency, body.final_quotation_price,
      body.discount_lkr, body.set_price_lkr, body.short_qty, body.short_amt_lkr, body.net_settlement_lkr,
      productId, shipmentId
    );

    recalculateShipment(shipmentId);
    res.json(getFullShipment(shipmentId));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/v1/shipments/:id/sync-products
shipmentsRouter.post('/:id/sync-products', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    syncRequirementsToProducts(id);
    recalculateShipment(id);
    res.json(getFullShipment(id));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Helper: log product removal into shipment_product_removal_history
function logProductRemoval(shipmentId: number, product: any, reason: string) {
  if (!product) return;
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS shipment_product_removal_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        shipment_id INTEGER NOT NULL,
        product_id INTEGER NOT NULL,
        product_name TEXT NOT NULL,
        quantity REAL DEFAULT 0,
        removed_by TEXT DEFAULT 'Sales Agent',
        removed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        reason TEXT,
        previous_state JSON,
        new_state JSON
      )
    `);
    db.run(
      `INSERT INTO shipment_product_removal_history
         (shipment_id, product_id, product_name, quantity, removed_by, removed_at, reason, previous_state, new_state)
       VALUES (?, ?, ?, ?, 'Sales Agent', CURRENT_TIMESTAMP, ?, ?, ?)`,
      shipmentId,
      product.id,
      product.product_name || `Product #${product.id}`,
      Number(product.quantity) || 0,
      reason,
      JSON.stringify({ is_active: product.is_active ?? 1, stage_status: product.stage_status || 'ACTIVE', price: product.purchase_price || 0 }),
      JSON.stringify({ is_active: 0, stage_status: 'REMOVED' })
    );
  } catch (err) {
    console.warn('[RemovalHistory] Failed to log:', err);
  }
}

// DELETE /api/v1/shipments/:id/products/:productId
shipmentsRouter.delete('/:id/products/:productId', (req: Request, res: Response) => {
  try {
    const shipmentId = parseInt(req.params.id, 10);
    const productId = parseInt(req.params.productId, 10);
    const existing = db.get<any>(`SELECT * FROM shipment_products WHERE id = ? AND shipment_id = ?`, productId, shipmentId);
    if (existing) {
      logProductRemoval(shipmentId, existing, (req.query.reason as string) || 'Deleted from shipment products');
    }
    db.run(`DELETE FROM shipment_products WHERE id = ? AND shipment_id = ?`, productId, shipmentId);
    recalculateShipment(shipmentId);
    res.json(getFullShipment(shipmentId));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/v1/shipments/:id/products/:productId/remove
shipmentsRouter.post('/:id/products/:productId/remove', (req: Request, res: Response) => {
  try {
    const shipmentId = parseInt(req.params.id, 10);
    const productId = parseInt(req.params.productId, 10);
    const reason = (req.query.reason as string) || 'Customer requested removal from quotation';

    const existing = db.get<any>(`SELECT * FROM shipment_products WHERE id = ? AND shipment_id = ?`, productId, shipmentId);
    if (existing) {
      logProductRemoval(shipmentId, existing, reason);
    }

    db.run(
      `UPDATE shipment_products SET is_active = 0, stage_status = 'REMOVED' WHERE id = ? AND shipment_id = ?`,
      productId, shipmentId
    );

    recalculateShipment(shipmentId);
    res.json(getFullShipment(shipmentId));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/v1/shipments/:id/products/bulk-soft-remove
shipmentsRouter.post('/:id/products/bulk-soft-remove', (req: Request, res: Response) => {
  try {
    const shipmentId = parseInt(req.params.id, 10);
    const { product_ids = [], reason = 'Bulk removed from shipment' } = req.body;
    for (const pid of product_ids) {
      const existing = db.get<any>(`SELECT * FROM shipment_products WHERE id = ? AND shipment_id = ?`, pid, shipmentId);
      if (existing) {
        logProductRemoval(shipmentId, existing, reason);
      }
      db.run(
        `UPDATE shipment_products SET is_active = 0, stage_status = 'REMOVED' WHERE id = ? AND shipment_id = ?`,
        pid, shipmentId
      );
    }
    recalculateShipment(shipmentId);
    res.json(getFullShipment(shipmentId));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/v1/shipments/:id/actuals
shipmentsRouter.put('/:id/actuals', (req: Request, res: Response) => {
  try {
    const shipmentId = parseInt(req.params.id, 10);
    const body = req.body;

    let actual = db.get<any>(`SELECT * FROM shipment_actuals WHERE shipment_id = ?`, shipmentId);
    if (!actual) {
      db.run(`INSERT INTO shipment_actuals (shipment_id) VALUES (?)`, shipmentId);
    }

    db.run(
      `UPDATE shipment_actuals SET
        actual_duty_inr = COALESCE(?, actual_duty_inr),
        actual_duty_lkr = COALESCE(?, actual_duty_lkr),
        actual_cost_inr = COALESCE(?, actual_cost_inr),
        actual_cost_lkr = COALESCE(?, actual_cost_lkr),
        actual_revenue_inr = COALESCE(?, actual_revenue_inr),
        actual_revenue_lkr = COALESCE(?, actual_revenue_lkr),
        actual_profit_lkr = COALESCE(?, actual_profit_lkr),
        notes = COALESCE(?, notes)
      WHERE shipment_id = ?`,
      body.actual_duty_inr, body.actual_duty_lkr, body.actual_cost_inr,
      body.actual_cost_lkr, body.actual_revenue_inr, body.actual_revenue_lkr,
      body.actual_profit_lkr, body.notes, shipmentId
    );

    const updated = db.get<any>(`SELECT * FROM shipment_actuals WHERE shipment_id = ?`, shipmentId);
    res.json(updated);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/v1/shipments/:id/ocr-duty-invoice
shipmentsRouter.post('/:id/ocr-duty-invoice', upload.single('file'), (req: Request, res: Response) => {
  try {
    const shipmentId = parseInt(req.params.id, 10);
    if (!req.file) return res.status(400).json({ detail: 'No PDF or image file uploaded' });

    const s = db.get<any>(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
    if (!s) return res.status(404).json({ detail: 'Shipment not found' });

    // Extract text from uploaded buffer for duty / total cost figures
    const text = req.file.buffer.toString('latin1');
    const dutyMatch = text.match(/(?:total\s*duty|customs\s*duty|duty\s*paid)[:\s]*(?:LKR|RS\.?|INR)?\s*([\d,]+(?:\.\d{1,2})?)/i);
    const costMatch = text.match(/(?:total\s*cost|grand\s*total|total\s*payable|invoice\s*total)[:\s]*(?:LKR|RS\.?|INR)?\s*([\d,]+(?:\.\d{1,2})?)/i);

    const parsedDuty = dutyMatch ? parseFloat(dutyMatch[1].replace(/,/g, '')) : 0;
    const parsedCost = costMatch ? parseFloat(costMatch[1].replace(/,/g, '')) : 0;

    // Fallback to predicted totals if scanned PDF has no selectable text
    const products = db.all<any>(`SELECT total_duty, landed_cost FROM shipment_products WHERE shipment_id = ? AND is_active = 1`, shipmentId);
    const predDuty = products.reduce((acc, p) => acc + (Number(p.total_duty) || 0), 0);
    const predCost = products.reduce((acc, p) => acc + (Number(p.landed_cost) || 0), 0);

    const extractedDutyLkr = Math.round((parsedDuty > 0 ? parsedDuty : predDuty) * 100) / 100;
    const extractedCostLkr = Math.round((parsedCost > 0 ? parsedCost : predCost) * 100) / 100;

    let actual = db.get<any>(`SELECT * FROM shipment_actuals WHERE shipment_id = ?`, shipmentId);
    if (!actual) {
      db.run(`INSERT INTO shipment_actuals (shipment_id) VALUES (?)`, shipmentId);
    }
    db.run(
      `UPDATE shipment_actuals SET
        actual_duty_lkr = ?,
        actual_cost_lkr = ?,
        ocr_source_file = ?,
        updated_at = CURRENT_TIMESTAMP
       WHERE shipment_id = ?`,
      extractedDutyLkr,
      extractedCostLkr,
      req.file.originalname,
      shipmentId
    );

    res.json({
      extracted_duty_lkr: extractedDutyLkr,
      extracted_cost_lkr: extractedCostLkr,
      ocr_source_file: req.file.originalname,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/v1/shipments/:id/upload-excel
shipmentsRouter.post('/:id/upload-excel', upload.single('file'), (req: Request, res: Response) => {
  try {
    const shipmentId = parseInt(req.params.id, 10);
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

    const s = getFullShipment(shipmentId);
    if (!s) return res.status(404).json({ detail: 'Shipment not found' });

    const defaultCustId = s.customers && s.customers.length > 0 ? s.customers[0].id : 1;

    const workbook = XLSX.read(req.file.buffer, { type: 'buffer' });
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const rows: any[] = XLSX.utils.sheet_to_json(sheet);

    for (const r of rows) {
      const pName = r.product_name || r.product || r.description || r.item_name;
      if (!pName) continue;

      db.run(
        `INSERT INTO shipment_products (
          shipment_id, customer_id, product_name, product_category, hsn_code,
          quantity, weight_val, weight_unit, unit, purchase_price, currency, is_active
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'KG', ?, ?, ?, 1)`,
        shipmentId,
        defaultCustId,
        String(pName).trim(),
        r.category || r.product_category || null,
        r.hsn_code || r.hs_code || null,
        parseFloat(r.quantity || r.qty || 1.0),
        parseFloat(r.weight || r.weight_val || 0.0),
        r.unit || 'PCS',
        parseFloat(r.purchase_price || r.price || 0.0),
        r.currency || 'INR'
      );
    }

    recalculateShipment(shipmentId);
    res.json(getFullShipment(shipmentId));
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Ensure usd_inr_rate column exists on shipments
try { db.exec(`ALTER TABLE shipments ADD COLUMN usd_inr_rate REAL DEFAULT 93.00`); } catch { /* already exists */ }

// GET /api/v1/shipments/:id/removal-history
shipmentsRouter.get('/:id/removal-history', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const rows = db.all<any>(
      `SELECT * FROM shipment_product_removal_history WHERE shipment_id = ? ORDER BY removed_at DESC`,
      id
    );
    res.json(rows);
  } catch {
    res.json([]);
  }
});

// DELETE /api/v1/shipments/:id
shipmentsRouter.delete('/:id', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    db.run(`UPDATE shipments SET is_deleted = 1, status = 'CANCELLED' WHERE id = ?`, id);
    res.json({ message: `Shipment #${id} soft-cancelled successfully` });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Ensure container & carton dimension columns exist
try {
  const cols = [
    `ALTER TABLE shipments ADD COLUMN container_type TEXT DEFAULT '20FT'`,
    `ALTER TABLE shipments ADD COLUMN container_overridden INTEGER DEFAULT 0`,
    `ALTER TABLE shipment_products ADD COLUMN carton_length_cm REAL DEFAULT 0`,
    `ALTER TABLE shipment_products ADD COLUMN carton_width_cm REAL DEFAULT 0`,
    `ALTER TABLE shipment_products ADD COLUMN carton_height_cm REAL DEFAULT 0`,
    `ALTER TABLE shipment_products ADD COLUMN carton_cbm REAL DEFAULT 0`,
    `ALTER TABLE shipment_products ADD COLUMN hold_for_next INTEGER DEFAULT 0`,
  ];
  for (const sql of cols) {
    try { db.run(sql); } catch { /* already exists */ }
  }
} catch { /* ignore */ }

// PUT /api/v1/shipments/:id/container
shipmentsRouter.put('/:id/container', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const { container_type = '20FT', container_overridden = 0, items = [] } = req.body || {};
    db.run(
      `UPDATE shipments SET container_type = ?, container_overridden = ? WHERE id = ?`,
      String(container_type),
      container_overridden ? 1 : 0,
      id
    );
    if (Array.isArray(items)) {
      for (const it of items) {
        if (!it.id) continue;
        const l = Number(it.carton_length_cm || 0);
        const w = Number(it.carton_width_cm || 0);
        const h = Number(it.carton_height_cm || 0);
        const cbm = (l > 0 && w > 0 && h > 0) ? (l * w * h) / 1_000_000 : Number(it.carton_cbm || 0);
        db.run(
          `UPDATE shipment_products SET carton_length_cm = ?, carton_width_cm = ?, carton_height_cm = ?, carton_cbm = ?, hold_for_next = ? WHERE id = ? AND shipment_id = ?`,
          l, w, h, cbm, it.hold_for_next ? 1 : 0, it.id, id
        );
      }
    }
    res.json({ message: 'Container & carton fitment saved', container_type, container_overridden: Boolean(container_overridden) });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── Phase 2: Skip-Stage Bulk Excel Import (Creates Shipment + Stage 1-3 in one upload) ──
try {
  db.exec(`ALTER TABLE shipment_products ADD COLUMN invoice_group_name TEXT`);
} catch { /* column already exists */ }

shipmentsRouter.post('/:id/group-items', (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    const { product_ids = [], group_name = '' } = req.body || {};
    if (!Array.isArray(product_ids) || product_ids.length === 0) {
      return res.status(400).json({ error: 'product_ids array is required' });
    }
    const cleanGroup = String(group_name || '').trim() || null;
    for (const pid of product_ids) {
      db.run(
        `UPDATE shipment_products SET invoice_group_name = ? WHERE id = ? AND shipment_id = ?`,
        cleanGroup, Number(pid), id
      );
    }
    res.json({ message: 'Invoice group updated', group_name: cleanGroup, count: product_ids.length });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── Phase 5: Actual P&L & Date-Based Price Settlement ──
db.exec(`
  CREATE TABLE IF NOT EXISTS shipment_settlements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shipment_id INTEGER NOT NULL,
    settlement_date TEXT NOT NULL,
    quoted_total_lkr REAL NOT NULL DEFAULT 0,
    actual_cost_lkr REAL NOT NULL DEFAULT 0,
    actual_duty_lkr REAL NOT NULL DEFAULT 0,
    shortage_discount_lkr REAL NOT NULL DEFAULT 0,
    tt_loss_lkr REAL NOT NULL DEFAULT 0,
    settlement_channel TEXT DEFAULT 'White',
    exchange_rate REAL DEFAULT 0,
    actual_profit_lkr REAL NOT NULL DEFAULT 0,
    notes TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

shipmentsRouter.get('/:id/settlements', (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    const rows = db.all<any>(
      `SELECT * FROM shipment_settlements WHERE shipment_id = ? ORDER BY settlement_date DESC, id DESC`,
      id
    );
    res.json({ settlements: rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

shipmentsRouter.post('/:id/settlements', (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    const {
      settlement_no = '',
      settlement_date = new Date().toISOString().slice(0, 10),
      quoted_total_lkr = 0,
      actual_cost_lkr = 0,
      actual_duty_lkr = 0,
      shortage_discount_lkr = 0,
      tt_loss_lkr = 0,
      settlement_channel = 'White',
      exchange_rate = 0,
      amount_lkr = 0,
      amount_inr = 0,
      received_from = '',
      notes = '',
    } = req.body || {};
    const quoted = Number(quoted_total_lkr) || 0;
    const cost = Number(actual_cost_lkr) || 0;
    const duty = Number(actual_duty_lkr) || 0;
    const shortage = Number(shortage_discount_lkr) || 0;
    const ttLoss = Number(tt_loss_lkr) || 0;
    const profit = Number((quoted - cost - duty - shortage - ttLoss).toFixed(2));
    try {
      db.exec(`ALTER TABLE shipment_settlements ADD COLUMN shortage_discount_lkr REAL NOT NULL DEFAULT 0`);
      db.exec(`ALTER TABLE shipment_settlements ADD COLUMN tt_loss_lkr REAL NOT NULL DEFAULT 0`);
      db.exec(`ALTER TABLE shipment_settlements ADD COLUMN settlement_channel TEXT DEFAULT 'White'`);
      db.exec(`ALTER TABLE shipment_settlements ADD COLUMN exchange_rate REAL DEFAULT 0`);
    } catch { /* columns exist */ }
    try {
      db.exec(`ALTER TABLE shipment_settlements ADD COLUMN settlement_no TEXT DEFAULT ''`);
      db.exec(`ALTER TABLE shipment_settlements ADD COLUMN amount_lkr REAL DEFAULT 0`);
      db.exec(`ALTER TABLE shipment_settlements ADD COLUMN amount_inr REAL DEFAULT 0`);
      db.exec(`ALTER TABLE shipment_settlements ADD COLUMN received_from TEXT DEFAULT ''`);
    } catch { /* columns exist */ }
    const info = db.run(
      `INSERT INTO shipment_settlements (shipment_id, settlement_no, settlement_date, quoted_total_lkr, actual_cost_lkr, actual_duty_lkr, shortage_discount_lkr, tt_loss_lkr, settlement_channel, exchange_rate, amount_lkr, amount_inr, received_from, actual_profit_lkr, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, String(settlement_no || ''), String(settlement_date), quoted, cost, duty, shortage, ttLoss, String(settlement_channel), Number(exchange_rate) || 0, Number(amount_lkr) || 0, Number(amount_inr) || 0, String(received_from || ''), profit, String(notes || '')
    );
    res.json({ id: Number(info.lastInsertRowid), actual_profit_lkr: profit });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ── Incremental Clearing Expense / Duty Log & Manual Promote ──
db.exec(`
  CREATE TABLE IF NOT EXISTS shipment_clearing_expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    shipment_id INTEGER NOT NULL,
    expense_date TEXT NOT NULL,
    category TEXT NOT NULL,
    amount_lkr REAL NOT NULL DEFAULT 0,
    notes TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )
`);

shipmentsRouter.get('/:id/clearing-expenses', (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    const rows = db.all<any>(
      `SELECT * FROM shipment_clearing_expenses WHERE shipment_id = ? ORDER BY expense_date DESC, id DESC`,
      id
    );
    res.json({ expenses: rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

shipmentsRouter.post('/:id/clearing-expenses', (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    const {
      expense_date = new Date().toISOString().slice(0, 10),
      category = 'Duty Assessment',
      amount_lkr = 0,
      notes = '',
    } = req.body || {};
    const info = db.run(
      `INSERT INTO shipment_clearing_expenses (shipment_id, expense_date, category, amount_lkr, notes)
       VALUES (?, ?, ?, ?, ?)`,
      id, String(expense_date), String(category), Number(amount_lkr) || 0, String(notes || '')
    );
    res.json({ id: Number(info.lastInsertRowid) });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

shipmentsRouter.post('/:id/promote-delivery', (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    db.run(`UPDATE shipments SET status = 'DELIVERED' WHERE id = ?`, id);
    res.json({ message: 'Promoted to Delivered / Settlement', status: 'DELIVERED' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Incremental Packing Batches (synced across browsers)
shipmentsRouter.get('/:id/packing-batches', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    db.exec(`CREATE TABLE IF NOT EXISTS shipment_packing_batches (
      shipment_id INTEGER PRIMARY KEY,
      batches_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
    const row = db.get<any>(`SELECT batches_json FROM shipment_packing_batches WHERE shipment_id = ?`, id);
    const batches = row ? JSON.parse(row.batches_json || '[]') : [];
    res.json({ batches });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

shipmentsRouter.put('/:id/packing-batches', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const batches = Array.isArray(req.body?.batches) ? req.body.batches : [];
    db.exec(`CREATE TABLE IF NOT EXISTS shipment_packing_batches (
      shipment_id INTEGER PRIMARY KEY,
      batches_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
    db.run(
      `INSERT INTO shipment_packing_batches (shipment_id, batches_json, updated_at)
       VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(shipment_id) DO UPDATE SET batches_json = excluded.batches_json, updated_at = CURRENT_TIMESTAMP`,
      id,
      JSON.stringify(batches)
    );
    res.json({ ok: true, count: batches.length });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Proforma Item Decisions (synced across browsers)
shipmentsRouter.get('/:id/pi-decisions', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    db.exec(`CREATE TABLE IF NOT EXISTS shipment_pi_decisions (
      shipment_id INTEGER PRIMARY KEY,
      decisions_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
    const row = db.get<any>(`SELECT decisions_json FROM shipment_pi_decisions WHERE shipment_id = ?`, id);
    const decisions = row ? JSON.parse(row.decisions_json || '{}') : {};
    res.json({ decisions });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

shipmentsRouter.put('/:id/pi-decisions', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const decisions = req.body?.decisions && typeof req.body.decisions === 'object' ? req.body.decisions : {};
    db.exec(`CREATE TABLE IF NOT EXISTS shipment_pi_decisions (
      shipment_id INTEGER PRIMARY KEY,
      decisions_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
    db.run(
      `INSERT INTO shipment_pi_decisions (shipment_id, decisions_json, updated_at)
       VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(shipment_id) DO UPDATE SET decisions_json = excluded.decisions_json, updated_at = CURRENT_TIMESTAMP`,
      id,
      JSON.stringify(decisions)
    );
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Shipment Stage State (Delivery shortage/discount + EBRC, synced across browsers)
shipmentsRouter.get('/:id/stage-state', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    db.exec(`CREATE TABLE IF NOT EXISTS shipment_stage_state (
      shipment_id INTEGER PRIMARY KEY,
      state_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
    const row = db.get<any>(`SELECT state_json FROM shipment_stage_state WHERE shipment_id = ?`, id);
    const state = row ? JSON.parse(row.state_json || '{}') : {};
    res.json({ state });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

shipmentsRouter.put('/:id/stage-state', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const state = req.body?.state && typeof req.body.state === 'object' ? req.body.state : {};
    db.exec(`CREATE TABLE IF NOT EXISTS shipment_stage_state (
      shipment_id INTEGER PRIMARY KEY,
      state_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
    db.run(
      `INSERT INTO shipment_stage_state (shipment_id, state_json, updated_at)
       VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(shipment_id) DO UPDATE SET state_json = excluded.state_json, updated_at = CURRENT_TIMESTAMP`,
      id,
      JSON.stringify(state)
    );
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/v1/shipments/:id/recalculate-duty
shipmentsRouter.post('/:id/recalculate-duty', (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    const shipment = db.get<any>(`SELECT * FROM shipments WHERE id = ?`, id);
    if (!shipment) return res.status(404).json({ error: 'Shipment not found' });

    const rate = Number(shipment.lkr_per_inr || 3.6);
    const products = db.all<any>(`SELECT * FROM shipment_products WHERE shipment_id = ?`, id);
    const piRows = db.all<any>(`SELECT * FROM shipment_vendor_proforma_items WHERE shipment_id = ?`, id);
    const piByName = new Map<string, any>();
    piRows.forEach((pi: any) => {
      const k = String(pi.product_name || '').trim().toLowerCase();
      if (k && !piByName.has(k)) piByName.set(k, pi);
    });
    let updated = 0;

    for (const p of products) {
      const pi = piByName.get(String(p.product_name || '').trim().toLowerCase());
      const hs = String(p.hs_code || p.hsn_code || pi?.hsn_code || '').trim();
      if (!hs) continue;
      const tl = db.get<any>(`SELECT * FROM tariff_lines WHERE hs_code = ? LIMIT 1`, hs);
      if (!tl) continue;

      const piWtKg = pi?.unit_weight_val
        ? (String(pi.unit_weight_unit || 'KG').toLowerCase() === 'g' ? Number(pi.unit_weight_val) / 1000 : Number(pi.unit_weight_val))
        : 0;
      const unitWtKg = piWtKg > 0 ? piWtKg : (Number(p.unit_weight_grams || 0) > 0 ? Number(p.unit_weight_grams) / 1000 : 1);
      const sclNum = parseFloat(String(tl.scl || tl.scl_rate || ''));
      let dutyPerUnit = 0;

      if (!isNaN(sclNum) && sclNum > 0) {
        dutyPerUnit = Number((unitWtKg * sclNum).toFixed(2));
      } else {
        const unitInr = Number(pi?.proforma_price || p.unit_price_inr || 0);
        const cifLkr = unitInr * rate;
        const pct = (parseFloat(String(tl.gen_duty || tl.gen_duty_rate || 0)) || 0)
          + (parseFloat(String(tl.vat || tl.vat_rate || 0)) || 0)
          + (parseFloat(String(tl.pal_gen || tl.pal_rate || 0)) || 0)
          + (parseFloat(String(tl.cess_gen || tl.cess_rate || 0)) || 0);
        if (cifLkr > 0 && pct > 0) {
          dutyPerUnit = Number(((cifLkr * pct) / 100).toFixed(2));
        }
      }

      if (dutyPerUnit > 0) {
        db.run(`UPDATE shipment_products SET calculated_duty_lkr = ? WHERE id = ?`, dutyPerUnit, p.id);
        updated++;
      }
    }

    res.json({ ok: true, updated });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});
