import { Router } from 'express';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import multer from 'multer';
import * as XLSX from 'xlsx';
import { db } from '../db/sqlite.js';
import { parseTariffRateVal } from '../services/calculationEngine.js';
export const quotationSimulatorRouter = Router();
const upload = multer({ storage: multer.memoryStorage() });
// Helper to parse packet size in grams from product name
export function parsePktSizeGrams(productName) {
    if (!productName)
        return 1000;
    const upper = productName.toUpperCase();
    // Match KG e.g., 1KG, 2.5 KG, 5KGS
    const matchKg = upper.match(/(\d+(?:\.\d+)?)\s*KG/);
    if (matchKg) {
        return Math.round(parseFloat(matchKg[1]) * 1000);
    }
    // Match Grams e.g., 500G, 200GM, 100GMS, 250 GRAM
    const matchG = upper.match(/(\d+(?:\.\d+)?)\s*(?:GMS?|GM|GRAMS?|G)(?![A-Z])/);
    if (matchG) {
        return Math.round(parseFloat(matchG[1]));
    }
    // Match ML or LTR
    const matchL = upper.match(/(\d+(?:\.\d+)?)\s*(?:LTR|LITRE|L)/);
    if (matchL) {
        return Math.round(parseFloat(matchL[1]) * 1000);
    }
    const matchMl = upper.match(/(\d+(?:\.\d+)?)\s*ML/);
    if (matchMl) {
        return Math.round(parseFloat(matchMl[1]));
    }
    return 1000;
}
// Helper to get historical last vendor price and packing info for a product
export function getLastVendorInfo(productName) {
    const cleanName = productName.trim().toLowerCase();
    // 1. Look in proforma items
    const pi = db.get(`SELECT p.*, v.name as vendor_name, s.shipment_no, s.shipment_date
     FROM shipment_vendor_proforma_items p
     LEFT JOIN vendors v ON v.id = p.vendor_id
     LEFT JOIN shipments s ON s.id = p.shipment_id
     WHERE LOWER(TRIM(p.product_name)) = ? AND p.proforma_price > 0
     ORDER BY p.id DESC LIMIT 1`, cleanName);
    if (pi) {
        let fallbackHsn = pi.hsn_code || '';
        if (!fallbackHsn) {
            const ieHsn = db.get(`SELECT hs_code FROM item_entries WHERE LOWER(TRIM(item_name)) = ? LIMIT 1`, cleanName);
            const spHsn = !ieHsn?.hs_code ? db.get(`SELECT hsn_code FROM shipment_products WHERE LOWER(TRIM(product_name)) = ? AND hsn_code IS NOT NULL AND hsn_code != '' ORDER BY id DESC LIMIT 1`, cleanName) : null;
            fallbackHsn = ieHsn?.hs_code || spHsn?.hsn_code || '';
        }
        return {
            last_price: Number(pi.proforma_price),
            currency: pi.currency || 'INR',
            units_per_carton: Number(pi.units_per_carton) || 1,
            unit_weight_val: Number(pi.unit_weight_val) || (parsePktSizeGrams(productName) / 1000),
            hsn_code: fallbackHsn,
            vendor_name: pi.vendor_name || 'Vendor',
            shipment_no: pi.shipment_no || '',
            source: 'Vendor Proforma History'
        };
    }
    // 2. Look in actual vendor invoice items
    const actual = db.get(`SELECT a.*, v.name as vendor_name
     FROM shipment_actual_vendor_invoice_items a
     LEFT JOIN vendors v ON v.id = a.vendor_id
     WHERE LOWER(TRIM(a.product_name)) = ? AND (a.actual_price > 0 OR a.proforma_price > 0)
     ORDER BY a.id DESC LIMIT 1`, cleanName);
    if (actual) {
        const ieHsn = db.get(`SELECT hs_code FROM item_entries WHERE LOWER(TRIM(item_name)) = ? LIMIT 1`, cleanName);
        return {
            last_price: Number(actual.actual_price || actual.proforma_price),
            currency: 'INR',
            units_per_carton: Number(actual.actual_units) || 1,
            unit_weight_val: parsePktSizeGrams(productName) / 1000,
            hsn_code: ieHsn?.hs_code || '',
            vendor_name: actual.vendor_name || 'Vendor',
            shipment_no: '',
            source: 'Actual Invoice History'
        };
    }
    // 3. Look in shipment products
    const sp = db.get(`SELECT * FROM shipment_products
     WHERE LOWER(TRIM(product_name)) = ? AND purchase_price > 0
     ORDER BY id DESC LIMIT 1`, cleanName);
    if (sp) {
        const unitWtKg = Number(sp.pkt_size_g) > 0
            ? Number(sp.pkt_size_g) / 1000
            : (Number(sp.weight_val) > 0
                ? (String(sp.weight_unit || 'KG').toLowerCase().startsWith('g') ? Number(sp.weight_val) / 1000 : Number(sp.weight_val))
                : (parsePktSizeGrams(productName) / 1000));
        return {
            last_price: Number(sp.purchase_price),
            currency: sp.currency || 'INR',
            units_per_carton: 1,
            unit_weight_val: unitWtKg,
            hsn_code: sp.hsn_code || '',
            vendor_name: 'Catalog',
            shipment_no: '',
            source: 'Shipment Catalog History'
        };
    }
    // 4. Look in item_entries (master catalog)
    const ie = db.get(`SELECT * FROM item_entries
     WHERE LOWER(TRIM(item_name)) = ?
     ORDER BY id DESC LIMIT 1`, cleanName);
    if (ie) {
        const wtKg = Number(ie.weight_val) > 0
            ? (String(ie.weight_unit || 'KG').toLowerCase().startsWith('g') ? Number(ie.weight_val) / 1000 : Number(ie.weight_val))
            : (parsePktSizeGrams(productName) / 1000);
        return {
            last_price: Number(ie.purchase_price) > 0 ? Number(ie.purchase_price) : 0,
            currency: ie.currency || 'INR',
            units_per_carton: 0,
            unit_weight_val: wtKg,
            hsn_code: ie.hs_code || '',
            vendor_name: Number(ie.purchase_price) > 0 ? 'Item Catalog' : 'Estimated',
            shipment_no: '',
            source: 'Item Catalog'
        };
    }
    return null;
}
// Calculate per-product customs duty in LKR using tariff.db / item_entries (or explicit overrides)
export function calculateProductDuty(opts) {
    const { hsnCode, productName, baseCostLkr, weightKg, mrpLkr = 0, mrpPct = 0, overrideDutyPerPktLkr, overrideDutyPct } = opts;
    if (overrideDutyPerPktLkr !== undefined && overrideDutyPerPktLkr >= 0) {
        const pct = baseCostLkr > 0 ? Math.round((overrideDutyPerPktLkr / baseCostLkr) * 1000) / 10 : 0;
        return { dutyPerPktLkr: Math.round(overrideDutyPerPktLkr * 100) / 100, dutyPct: pct };
    }
    if (overrideDutyPct !== undefined && overrideDutyPct >= 0) {
        const lkr = baseCostLkr * (overrideDutyPct / 100);
        return { dutyPerPktLkr: Math.round(lkr * 100) / 100, dutyPct: Math.round(overrideDutyPct * 10) / 10 };
    }
    try {
        let rateRow = null;
        let effectiveHsn = hsnCode ? hsnCode.trim() : '';
        if (productName && /\b(maida|atta|wheat\s*flour)\b/i.test(productName)) {
            effectiveHsn = '11010010';
        }
        if (effectiveHsn.replace(/[.\s]/g, '') === '11010010') {
            rateRow = {
                general_duty_rate: '20%',
                vat_rate: '0%',
                pal_rate: '10%',
                cess_rate: '0%',
                sscl_rate: '2.5%',
                excise_rate: '0%',
                scl_rate: '0%',
            };
        }
        else if (effectiveHsn) {
            const rawHs = effectiveHsn;
            const cleanHs = rawHs.replace(/[.\s]/g, '');
            rateRow = db.get(`SELECT general_duty_rate, vat_rate, pal_rate, cess_rate, sscl_rate, excise_rate, scl_rate
         FROM tariff_lines
         WHERE hs_code = ? OR REPLACE(hs_code, '.', '') = ? OR REPLACE(hs_code, '.', '') LIKE ?
         LIMIT 1`, rawHs, cleanHs, `${cleanHs.slice(0, 6)}%`);
        }
        if (!rateRow && productName) {
            rateRow = db.get(`SELECT general_duty_rate, vat_rate, pal_rate, cess_rate, sscl_rate, excise_rate, scl_rate
         FROM item_entries
         WHERE LOWER(TRIM(item_name)) = ?
         ORDER BY id DESC LIMIT 1`, productName.trim().toLowerCase());
        }
        if (rateRow) {
            const sclAmt = rateRow.scl_rate ? parseTariffRateVal(rateRow.scl_rate, baseCostLkr, weightKg) : 0;
            let calculatedDuty = 0;
            if (sclAmt > 0) {
                calculatedDuty = sclAmt;
            }
            else {
                const cidAmt = parseTariffRateVal(rateRow.general_duty_rate, baseCostLkr, weightKg);
                const palAmt = parseTariffRateVal(rateRow.pal_rate, baseCostLkr, weightKg);
                const cessAmt = parseTariffRateVal(rateRow.cess_rate, baseCostLkr, weightKg);
                const exciseAmt = parseTariffRateVal(rateRow.excise_rate, baseCostLkr, weightKg);
                // DUTY_2025 cascading base: (CIF * 1.1) + GenDuty + PAL + CESS
                const cascadingBase = (baseCostLkr * 1.10) + cidAmt + palAmt + cessAmt;
                const ssclAmt = rateRow.sscl_rate ? parseTariffRateVal(rateRow.sscl_rate, cascadingBase, weightKg) : 0;
                const vatAmt = parseTariffRateVal(rateRow.vat_rate, cascadingBase, weightKg);
                const mrpDutyAmt = mrpLkr > 0 && mrpPct > 0 ? mrpLkr * (mrpPct / 100) : 0;
                calculatedDuty = Math.max(cidAmt + palAmt + cessAmt + exciseAmt + ssclAmt + vatAmt, mrpDutyAmt);
            }
            if (calculatedDuty > 0) {
                const pct = baseCostLkr > 0 ? Math.round((calculatedDuty / baseCostLkr) * 1000) / 10 : 20;
                return { dutyPerPktLkr: Math.round(calculatedDuty * 100) / 100, dutyPct: pct };
            }
        }
    }
    catch { /* fallback below */ }
    // Default 20% duty fallback
    const fallbackLkr = Math.round(baseCostLkr * 0.20 * 100) / 100;
    return { dutyPerPktLkr: fallbackLkr, dutyPct: 20 };
}
export function buildSimulationItem(input) {
    const productName = String(input.productName || '').trim().toUpperCase();
    const vendorInfo = getLastVendorInfo(productName);
    const pktSizeG = input.pktSizeG && input.pktSizeG > 0
        ? Math.round(input.pktSizeG)
        : (vendorInfo?.unit_weight_val && vendorInfo.unit_weight_val > 0
            ? Math.round(vendorInfo.unit_weight_val * 1000)
            : parsePktSizeGrams(productName));
    const defaultUnitsPerBag = pktSizeG >= 1000 ? 20 : pktSizeG === 500 ? 60 : 100;
    const unitsPerBag = input.unitsPerBag && input.unitsPerBag > 0
        ? Math.round(input.unitsPerBag)
        : (vendorInfo?.units_per_carton && vendorInfo.units_per_carton > 0 ? vendorInfo.units_per_carton : defaultUnitsPerBag);
    const noBags = input.noBags && input.noBags > 0 ? Number(input.noBags) : 1;
    const isB1G1 = input.b1g1 === true || input.b1g1 === 1;
    const hasExplicitTotalUnit = Boolean(input.totalUnit && input.totalUnit > 0);
    const rawTotalUnits = hasExplicitTotalUnit
        ? Math.round(Number(input.totalUnit))
        : Math.round(noBags * unitsPerBag);
    const effectiveUnitsPerBag = hasExplicitTotalUnit && noBags > 0
        ? Math.max(1, Math.round(rawTotalUnits / noBags))
        : unitsPerBag;
    const totalUnits = isB1G1 ? Math.round(rawTotalUnits / 2) : rawTotalUnits;
    const hsnCode = input.hsnCode || vendorInfo?.hsn_code || '';
    const fallbackPrice = pktSizeG >= 1000 ? 55.0 : pktSizeG === 500 ? 35.0 : 15.0;
    const lastVendorPrice = input.lastVendorPrice && input.lastVendorPrice > 0
        ? Number(input.lastVendorPrice)
        : (vendorInfo?.last_price && vendorInfo.last_price > 0 ? vendorInfo.last_price : fallbackPrice);
    const currency = vendorInfo?.currency || 'INR';
    const gstPct = input.gstPct && input.gstPct > 0 ? Number(input.gstPct) : 0;
    const inrUsdRate = input.inrUsdRate && input.inrUsdRate > 0
        ? Number(input.inrUsdRate)
        : (input.lkrInrRate > 0 ? input.usdRate / input.lkrInrRate : 92.98);
    // Total net price in INR (before GST stripping)
    const netPriceInr = currency === 'INR'
        ? lastVendorPrice * rawTotalUnits
        : (lastVendorPrice * inrUsdRate) * rawTotalUnits;
    // Strip GST: GROSS (INR) = ROUND(X * 100 / (100 + GST), 0)
    const grossInr = gstPct > 0
        ? Math.round((netPriceInr * 100) / (100 + gstPct))
        : Math.round(netPriceInr);
    // NET PRICE (LKR) = ROUND(GROSS_INR * LKR_INR_RATE, 0)
    const netPriceLkr = Math.round(grossInr * input.lkrInrRate);
    const baseCostLkr = rawTotalUnits > 0 ? netPriceLkr / rawTotalUnits : 0;
    const weightKg = pktSizeG / 1000;
    const totalWeightKg = weightKg * rawTotalUnits;
    // 50/50 Price + Weight allocation ratio when both totals are provided, else 100% price ratio
    const hasPriceSum = Boolean(input.sumNetPriceInr && input.sumNetPriceInr > 0);
    const hasWeightSum = Boolean(input.sumTotalWeightKg && input.sumTotalWeightKg > 0);
    const allocRatio = (hasPriceSum && hasWeightSum)
        ? (0.5 * (netPriceInr / input.sumNetPriceInr) + 0.5 * (totalWeightKg / input.sumTotalWeightKg))
        : (hasPriceSum ? (netPriceInr / input.sumNetPriceInr) : 0);
    // Freight allocation: proportional if totalFreightLkr & allocRatio > 0, else per-kg fallback
    const freightRate = input.freightPerKgLkr ?? 45.0;
    const freightLkrTotal = (input.totalFreightLkr && input.totalFreightLkr > 0 && allocRatio > 0)
        ? Math.round(input.totalFreightLkr * allocRatio)
        : Math.round(totalWeightKg * freightRate);
    const cifAmtLkr = Math.round(netPriceLkr + freightLkrTotal);
    const cifPerPktLkr = rawTotalUnits > 0 ? cifAmtLkr / rawTotalUnits : baseCostLkr;
    const invoicePct = input.invoicePct !== undefined && input.invoicePct > 0 ? Number(input.invoicePct) : 100;
    const dutyCifPerPktLkr = cifPerPktLkr * (invoicePct / 100);
    // DUTY_2025 calculates duty on CIF value (scaled by Invoice % for undervaluation)
    const { dutyPerPktLkr, dutyPct } = calculateProductDuty({
        hsnCode,
        productName,
        baseCostLkr: dutyCifPerPktLkr,
        weightKg,
        overrideDutyPerPktLkr: input.overrideDutyPerPktLkr,
        overrideDutyPct: input.overrideDutyPct,
    });
    const totalDutyLkr = Math.round(dutyPerPktLkr * rawTotalUnits * 100) / 100;
    // Bunker Adj (LKR) = ROUND(AMOUNT_IN_DLR * 10 * LKR_INR_RATE / 2, 0)
    const amountInDlr = (input.lkrInrRate > 0 && inrUsdRate > 0)
        ? Math.round((netPriceLkr / (input.lkrInrRate * inrUsdRate)) * 100) / 100
        : 0;
    const bunkerAdjLkr = Math.round((amountInDlr * 10 * input.lkrInrRate) / 2);
    // Misc (LKR) = ROUND(TOTAL_MISC_LKR * allocRatio, 0)
    const miscLkr = (input.totalMiscLkr && input.totalMiscLkr > 0 && allocRatio > 0)
        ? Math.round(input.totalMiscLkr * allocRatio)
        : 0;
    const expensesLkr = totalDutyLkr + miscLkr + bunkerAdjLkr;
    const expensesPerPktLkr = totalUnits > 0 ? Math.round(expensesLkr / totalUnits) : 0;
    const netPricePerPktLkr = totalUnits > 0 ? Math.round(cifAmtLkr / totalUnits) : 0;
    const totalPricePerPktLkr = expensesPerPktLkr + netPricePerPktLkr;
    const landedCostPerPkt = totalPricePerPktLkr;
    // Markup formula: SUG.PRICE/PKT (LKR) = ROUND(TOTAL_PRICE_PER_PKT * ((100 + marginPct) / 100), 0)
    const calculatedPricePerPkt = Math.round(totalPricePerPktLkr * ((100 + input.marginPct) / 100));
    const pricePerPktLkr = input.overridePricePerPktLkr && input.overridePricePerPktLkr > 0
        ? Number(input.overridePricePerPktLkr)
        : (calculatedPricePerPkt > 0 ? calculatedPricePerPkt : 100);
    const netSellAmtLkr = Math.round(totalUnits * pricePerPktLkr * 100) / 100;
    return {
        s_no: input.sNo,
        ...(input.requirementId ? { requirement_id: input.requirementId } : {}),
        product_name: productName,
        pkt_size_g: pktSizeG,
        no_bags: noBags,
        units_per_bag: unitsPerBag,
        total_unit: totalUnits,
        last_vendor_price: lastVendorPrice,
        last_vendor_currency: currency,
        last_vendor_name: (vendorInfo?.last_price && vendorInfo.last_price > 0) ? vendorInfo.vendor_name : 'Estimated',
        last_shipment_no: vendorInfo?.shipment_no || '',
        matched_history: Boolean(vendorInfo?.last_price && vendorInfo.last_price > 0),
        hsn_code: hsnCode,
        duty_pct: dutyPct,
        duty_per_pkt_lkr: dutyPerPktLkr,
        total_duty_lkr: totalDutyLkr,
        landed_cost_lkr: Math.round(landedCostPerPkt * 100) / 100,
        price_per_pkt_lkr: pricePerPktLkr,
        net_sell_amt_lkr: netSellAmtLkr
    };
}
// GET /api/v1/quotation-simulator/shipments/:id/simulate
// Auto-builds quotation simulation rows matching AEC_17.xlsx format from shipment requirements
quotationSimulatorRouter.get('/shipments/:id/simulate', (req, res) => {
    try {
        const shipmentId = parseInt(req.params.id, 10);
        const shipment = db.get(`SELECT * FROM shipments WHERE id = ?`, shipmentId);
        if (!shipment) {
            return res.status(404).json({ detail: 'Shipment not found' });
        }
        const marginPct = Number(req.query.margin_pct) || Number(shipment.colombo_invoice_margin_pct ?? shipment.profit_margin_pct) || 15.0;
        const lkrInrRate = Number(req.query.lkr_inr_rate) || Number(shipment.lkr_inr_rate) || 3.58;
        const usdRate = Number(req.query.usd_rate) || Number(shipment.usd_rate) || 332.95;
        const customers = db.all(`SELECT c.id, c.name, c.code, c.country, c.phone
       FROM shipment_customers sc
       JOIN customers c ON sc.customer_id = c.id
       WHERE sc.shipment_id = ?
       ORDER BY c.id ASC`, shipmentId);
        // Fetch customer requirements for this shipment
        const requirements = db.all(`SELECT * FROM shipment_customer_requirements WHERE shipment_id = ? ORDER BY id ASC`, shipmentId);
        const items = requirements.map((reqItem, index) => buildSimulationItem({
            sNo: index + 1,
            requirementId: reqItem.id,
            productName: reqItem.product_name,
            noBags: Number(reqItem.required_quantity) || 1,
            hsnCode: reqItem.hsn_code || '',
            marginPct,
            lkrInrRate,
            usdRate,
        }));
        const totalBags = items.reduce((acc, it) => acc + it.no_bags, 0);
        const totalUnits = items.reduce((acc, it) => acc + it.total_unit, 0);
        const totalDutyLkr = items.reduce((acc, it) => acc + (it.total_duty_lkr || 0), 0);
        const totalSellAmtLkr = items.reduce((acc, it) => acc + it.net_sell_amt_lkr, 0);
        const totalSellAmtUsd = Math.round((totalSellAmtLkr / usdRate) * 100) / 100;
        res.json({
            shipment_id: shipment.id,
            shipment_no: shipment.shipment_number || shipment.shipment_no,
            financial_year: shipment.financial_year,
            destination: shipment.destination,
            customers,
            lkr_inr_rate: lkrInrRate,
            usd_rate: usdRate,
            margin_pct: marginPct,
            items,
            totals: {
                total_bags: totalBags,
                total_units: totalUnits,
                total_duty_lkr: Math.round(totalDutyLkr * 100) / 100,
                total_sell_amt_lkr: totalSellAmtLkr,
                total_sell_amt_usd: totalSellAmtUsd
            }
        });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST /api/v1/quotation-simulator/simulate-item
// Resolves last vendor price, duty %, landed cost & selling rate for a single manual product
quotationSimulatorRouter.post('/simulate-item', (req, res) => {
    try {
        const body = req.body || {};
        const productName = String(body.product_name || '').trim();
        if (!productName) {
            return res.status(400).json({ error: 'product_name is required' });
        }
        const item = buildSimulationItem({
            sNo: Number(body.s_no) || 1,
            productName,
            pktSizeG: body.pkt_size_g ? Number(body.pkt_size_g) : undefined,
            noBags: body.no_bags ? Number(body.no_bags) : 1,
            unitsPerBag: body.units_per_bag ? Number(body.units_per_bag) : undefined,
            totalUnit: body.total_unit ? Number(body.total_unit) : undefined,
            lastVendorPrice: body.last_vendor_price ? Number(body.last_vendor_price) : undefined,
            hsnCode: body.hsn_code ? String(body.hsn_code) : undefined,
            overrideDutyPerPktLkr: body.duty_per_pkt_lkr !== undefined ? Number(body.duty_per_pkt_lkr) : undefined,
            overrideDutyPct: body.duty_pct !== undefined ? Number(body.duty_pct) : undefined,
            marginPct: body.margin_pct !== undefined ? Number(body.margin_pct) : 15,
            lkrInrRate: body.lkr_inr_rate ? Number(body.lkr_inr_rate) : 3.58,
            usdRate: body.usd_rate ? Number(body.usd_rate) : 332.95,
            freightPerKgLkr: body.freight_per_kg_lkr !== undefined ? Number(body.freight_per_kg_lkr) : 45,
        });
        res.json(item);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/quotation-simulator/excel-template
// Downloads an Excel template for importing products into Price Simulator
quotationSimulatorRouter.get('/excel-template', async (_req, res) => {
    try {
        const workbook = new ExcelJS.Workbook();
        const ws = workbook.addWorksheet('Simulator Products');
        ws.columns = [
            { header: 'Product Name', key: 'product_name', width: 36 },
            { header: 'Pkt Size (G)', key: 'pkt_size_g', width: 15 },
            { header: 'No. Bag (Qty)', key: 'no_bags', width: 16 },
            { header: 'Units Per Bag', key: 'units_per_bag', width: 16 },
        ];
        const headerRow = ws.getRow(1);
        headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        headerRow.eachCell((cell) => {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0C66E4' } };
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
        });
        headerRow.height = 24;
        ws.addRow({ product_name: 'NAGA MAIDA 1KG', pkt_size_g: 1000, no_bags: 10, units_per_bag: 20 });
        ws.addRow({ product_name: 'NAGA GRAM FLOUR 500G', pkt_size_g: 500, no_bags: 50, units_per_bag: 60 });
        ws.addRow({ product_name: 'MADURAI MEENAKSHI APPALAM 100G', pkt_size_g: 100, no_bags: 25, units_per_bag: 200 });
        const buffer = await workbook.xlsx.writeBuffer();
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', 'attachment; filename="Price_Simulator_Products_Template.xlsx"');
        res.send(Buffer.from(buffer));
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST /api/v1/quotation-simulator/upload-excel
// Parses an uploaded Excel/CSV sheet of products & calculates prices from historical vendor rates
quotationSimulatorRouter.post('/upload-excel', upload.single('file'), (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'No Excel or CSV file uploaded' });
        }
        const marginPct = Number(req.query.margin_pct ?? req.body?.margin_pct) || 15.0;
        const lkrInrRate = Number(req.query.lkr_inr_rate ?? req.body?.lkr_inr_rate) || 3.58;
        const usdRate = Number(req.query.usd_rate ?? req.body?.usd_rate) || 332.95;
        const freightPerKgLkr = Number(req.query.freight_per_kg_lkr ?? req.body?.freight_per_kg_lkr) || 45.0;
        const workbook = XLSX.read(req.file.buffer, { type: 'buffer' });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        // Detect header row automatically (supports Row 1 standard templates and Row 2 AEC_17 sheets)
        const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
        let headerRowIdx = 0;
        for (let i = 0; i < Math.min(matrix.length, 6); i++) {
            const joined = (matrix[i] || []).map((c) => String(c || '').toLowerCase()).join(' ');
            if (joined.includes('product') ||
                joined.includes('item') ||
                joined.includes('description') ||
                joined.includes('sku')) {
                headerRowIdx = i;
                break;
            }
        }
        const rawRows = XLSX.utils.sheet_to_json(sheet, { range: headerRowIdx, defval: '' });
        const cleanNum = (v) => {
            if (v === null || v === undefined || v === '')
                return 0;
            const n = parseFloat(String(v).replace(/,/g, '').trim());
            return isNaN(n) ? 0 : n;
        };
        const items = [];
        for (const raw of rawRows) {
            const r = {};
            for (const [k, v] of Object.entries(raw)) {
                const normKey = String(k).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
                r[normKey] = v;
            }
            const pName = r.product_name ||
                r.product_sku_name ||
                r.product ||
                r.item_name ||
                r.description ||
                r.description_of_goods ||
                r.sku ||
                r.name;
            if (!pName || !String(pName).trim())
                continue;
            const nameStr = String(pName).trim();
            const upperName = nameStr.toUpperCase();
            if (upperName === 'TOTAL' || upperName.startsWith('TOTAL ') || upperName === 'GRAND TOTAL')
                continue;
            const pktSizeG = cleanNum(r.pkt_size_g ?? r.pkt_size ?? r.pack_size_g ?? r.packet_size);
            const noBags = cleanNum(r.no_bag_qty ?? r.no_bags ?? r.no_bag ?? r.bags ?? r.required_quantity ?? r.required_qty ?? r.qty ?? r.quantity);
            const rawUnitsPerBag = cleanNum(r.units_per_bag ?? r.units_bag ?? r.units_per_carton ?? r.units_ctn);
            const rawTotalUnit = cleanNum(r.total_unit ?? r.total_units ?? r.total_qty);
            // If user put total units in "Units Per Bag" column (e.g. 4000 for 200 bags, 600 for 10 bags)
            const isTotalInUnitsPerBag = noBags > 1 && rawTotalUnit <= 0 && rawUnitsPerBag >= 180 && rawUnitsPerBag % noBags === 0;
            const unitsPerBag = isTotalInUnitsPerBag ? 0 : rawUnitsPerBag;
            const totalUnit = isTotalInUnitsPerBag ? rawUnitsPerBag : rawTotalUnit;
            const lastVendorPrice = cleanNum(r.last_vendor_cost_inr ?? r.last_vendor_price ?? r.vendor_cost ?? r.purchase_price ?? r.cost);
            const overrideDutyLkr = cleanNum(r.duty_pkt_lkr ?? r.duty_per_pkt_lkr ?? r.duty_lkr ?? r.duty);
            const overridePriceLkr = cleanNum(r.price_pkt_lkr ?? r.price_per_pkt_lkr ?? r.rate_lkr ?? r.selling_price_lkr);
            const hsnCode = r.hsn_code || r.hs_code || r.hsn ? String(r.hsn_code || r.hs_code || r.hsn).trim() : '';
            const simItem = buildSimulationItem({
                sNo: items.length + 1,
                productName: nameStr,
                pktSizeG: pktSizeG > 0 ? pktSizeG : undefined,
                noBags: noBags > 0 ? noBags : 1,
                unitsPerBag: unitsPerBag > 0 ? unitsPerBag : undefined,
                totalUnit: totalUnit > 0 ? totalUnit : undefined,
                lastVendorPrice: lastVendorPrice > 0 ? lastVendorPrice : undefined,
                overrideDutyPerPktLkr: overrideDutyLkr > 0 ? overrideDutyLkr : undefined,
                overridePricePerPktLkr: overridePriceLkr > 0 ? overridePriceLkr : undefined,
                hsnCode,
                marginPct,
                lkrInrRate,
                usdRate,
                freightPerKgLkr,
            });
            items.push(simItem);
        }
        const matchedHistoryCount = items.filter((it) => it.matched_history).length;
        res.json({
            items,
            imported_count: items.length,
            matched_history_count: matchedHistoryCount,
        });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/quotation-simulator/customers/:customerId/last-items
// Returns the latest simulated items for a customer based on their most recent shipment order
quotationSimulatorRouter.get('/customers/:customerId/last-items', (req, res) => {
    try {
        const customerId = parseInt(req.params.customerId, 10);
        if (!customerId) {
            return res.status(400).json({ error: 'Invalid customerId' });
        }
        const marginPct = Number(req.query.margin_pct) || 15.0;
        const lkrInrRate = Number(req.query.lkr_inr_rate) || 3.58;
        const usdRate = Number(req.query.usd_rate) || 332.95;
        const freightPerKgLkr = Number(req.query.freight_per_kg_lkr) || 45.0;
        // Find most recent shipment where this customer has requirements
        const latestReqShip = db.get(`SELECT scr.shipment_id, s.shipment_no
       FROM shipment_customer_requirements scr
       LEFT JOIN shipments s ON s.id = scr.shipment_id
       WHERE scr.customer_id = ?
       ORDER BY scr.shipment_id DESC, scr.id DESC
       LIMIT 1`, customerId);
        if (latestReqShip) {
            const reqRows = db.all(`SELECT * FROM shipment_customer_requirements
         WHERE customer_id = ? AND shipment_id = ?
         ORDER BY id ASC`, customerId, latestReqShip.shipment_id);
            const items = reqRows.map((reqItem, idx) => buildSimulationItem({
                sNo: idx + 1,
                requirementId: reqItem.id,
                productName: reqItem.product_name,
                noBags: Number(reqItem.required_quantity) || 1,
                hsnCode: reqItem.hsn_code || '',
                marginPct,
                lkrInrRate,
                usdRate,
                freightPerKgLkr,
            }));
            return res.json({
                customer_id: customerId,
                shipment_id: latestReqShip.shipment_id,
                shipment_no: latestReqShip.shipment_no || `SHP-${latestReqShip.shipment_id}`,
                items,
            });
        }
        // Fallback: check shipment_products for that customer
        const latestProdShip = db.get(`SELECT sp.shipment_id, s.shipment_no
       FROM shipment_products sp
       LEFT JOIN shipments s ON s.id = sp.shipment_id
       WHERE sp.customer_id = ?
       ORDER BY sp.shipment_id DESC, sp.id DESC
       LIMIT 1`, customerId);
        if (latestProdShip) {
            const prodRows = db.all(`SELECT * FROM shipment_products
         WHERE customer_id = ? AND shipment_id = ?
         ORDER BY id ASC`, customerId, latestProdShip.shipment_id);
            const items = prodRows.map((p, idx) => buildSimulationItem({
                sNo: idx + 1,
                productName: p.product_name,
                pktSizeG: p.pkt_size_g ? Number(p.pkt_size_g) : undefined,
                noBags: Number(p.no_bags_qty || p.quantity) || 1,
                lastVendorPrice: Number(p.purchase_price) > 0 ? Number(p.purchase_price) : undefined,
                hsnCode: p.hsn_code || '',
                marginPct,
                lkrInrRate,
                usdRate,
                freightPerKgLkr,
            }));
            return res.json({
                customer_id: customerId,
                shipment_id: latestProdShip.shipment_id,
                shipment_no: latestProdShip.shipment_no || `SHP-${latestProdShip.shipment_id}`,
                items,
            });
        }
        res.json({
            customer_id: customerId,
            shipment_id: null,
            shipment_no: null,
            items: [],
        });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/quotation-simulator/last-prices - Directory of all historical last vendor prices
quotationSimulatorRouter.get('/last-prices', (req, res) => {
    try {
        const prices = db.all(`
      SELECT 
        p.product_name,
        p.proforma_price as last_price,
        p.currency,
        p.units_per_carton,
        p.unit_weight_val,
        v.name as vendor_name,
        s.shipment_no,
        p.created_at
      FROM shipment_vendor_proforma_items p
      LEFT JOIN vendors v ON v.id = p.vendor_id
      LEFT JOIN shipments s ON s.id = p.shipment_id
      WHERE p.id IN (
        SELECT MAX(id)
        FROM shipment_vendor_proforma_items
        WHERE proforma_price > 0
        GROUP BY LOWER(TRIM(product_name))
      )
      ORDER BY p.product_name ASC
    `);
        res.json(prices);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST /api/v1/quotation-simulator/export-excel
// Generates exact AEC_17.xlsx quotation workbook
quotationSimulatorRouter.post('/export-excel', async (req, res) => {
    try {
        const { title = 'QUOTATION - AEC 17', items = [] } = req.body;
        const workbook = new ExcelJS.Workbook();
        workbook.creator = 'A3 Express Software';
        const ws = workbook.addWorksheet('Sheet1');
        // Column widths matching AEC_17.xlsx
        ws.columns = [
            { width: 8 }, // A: S.No
            { width: 36 }, // B: PRODUCT NAME
            { width: 14 }, // C: PKT SIZE (G)
            { width: 15 }, // D: NO. BAG (QTY)
            { width: 15 }, // E: TOTAL UNIT
            { width: 18 }, // F: PRICE/PKT (LKR)
            { width: 22 }, // G: NET SELL AMT (LKR)
        ];
        // Row 1: Quotation Title (A1)
        const titleRow = ws.getRow(1);
        titleRow.getCell(1).value = title.toUpperCase();
        titleRow.getCell(1).font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FF000000' } };
        titleRow.height = 24;
        // Row 2: Headers matching AEC_17.xlsx
        const headerRow = ws.getRow(2);
        const headers = [
            'S.No',
            'PRODUCT NAME',
            'PKT SIZE\r\n (G)',
            'NO.\r\nBAG (QTY)',
            'TOTAL\r\nUNIT',
            'PRICE/PKT \r\n(LKR)',
            'NET SELL AMT\r\n (LKR)'
        ];
        headers.forEach((h, idx) => {
            const cell = headerRow.getCell(idx + 1);
            cell.value = h;
            cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF000000' } };
            cell.alignment = {
                vertical: 'middle',
                horizontal: idx === 1 ? 'left' : idx === 0 ? 'center' : 'right',
                wrapText: true
            };
            cell.border = {
                top: { style: 'thin', color: { argb: 'FF000000' } },
                bottom: { style: 'medium', color: { argb: 'FF000000' } },
                left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
                right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
            };
            cell.fill = {
                type: 'pattern',
                pattern: 'solid',
                fgColor: { argb: 'FFF8FAFC' }
            };
        });
        headerRow.height = 30;
        // Row 3: Blank separator (like AEC_17.xlsx)
        ws.getRow(3).height = 8;
        // Rows 4 to N: Data items
        let startRow = 4;
        items.forEach((it, i) => {
            const currRow = ws.getRow(startRow + i);
            const rowIdx = startRow + i;
            currRow.getCell(1).value = i + 1;
            currRow.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
            currRow.getCell(2).value = it.product_name;
            currRow.getCell(2).alignment = { horizontal: 'left', vertical: 'middle' };
            currRow.getCell(2).font = { name: 'Calibri', size: 11, bold: true };
            currRow.getCell(3).value = Number(it.pkt_size_g) || 1000;
            currRow.getCell(3).numFmt = '#,##0';
            currRow.getCell(3).alignment = { horizontal: 'right', vertical: 'middle' };
            currRow.getCell(4).value = Number(it.no_bags) || 0;
            currRow.getCell(4).numFmt = '#,##0';
            currRow.getCell(4).alignment = { horizontal: 'right', vertical: 'middle' };
            currRow.getCell(5).value = Number(it.total_unit) || 0;
            currRow.getCell(5).numFmt = '#,##0';
            currRow.getCell(5).alignment = { horizontal: 'right', vertical: 'middle' };
            currRow.getCell(5).font = { name: 'Calibri', size: 11, bold: true };
            currRow.getCell(6).value = Number(it.price_per_pkt_lkr) || 0;
            currRow.getCell(6).numFmt = '#,##0.00';
            currRow.getCell(6).alignment = { horizontal: 'right', vertical: 'middle' };
            // Column G: Formula =E{row}*F{row}
            currRow.getCell(7).value = { formula: `E${rowIdx}*F${rowIdx}`, result: (Number(it.total_unit) || 0) * (Number(it.price_per_pkt_lkr) || 0) };
            currRow.getCell(7).numFmt = '#,##0.00';
            currRow.getCell(7).alignment = { horizontal: 'right', vertical: 'middle' };
            currRow.getCell(7).font = { name: 'Calibri', size: 11, bold: true };
            for (let c = 1; c <= 7; c++) {
                currRow.getCell(c).border = {
                    top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
                    bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
                    left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
                    right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
                };
            }
            currRow.height = 20;
        });
        // Total Row
        const totalRowIdx = startRow + items.length;
        const totalRow = ws.getRow(totalRowIdx);
        totalRow.getCell(1).value = 'TOTAL';
        totalRow.getCell(1).font = { name: 'Calibri', size: 11, bold: true };
        totalRow.getCell(1).alignment = { horizontal: 'left', vertical: 'middle' };
        // Column G Total Formula =SUM(G4:G{N})
        totalRow.getCell(7).value = {
            formula: `SUM(G${startRow}:G${totalRowIdx - 1})`,
            result: items.reduce((acc, it) => acc + ((Number(it.total_unit) || 0) * (Number(it.price_per_pkt_lkr) || 0)), 0)
        };
        totalRow.getCell(7).numFmt = '#,##0.00';
        totalRow.getCell(7).font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FF000000' } };
        totalRow.getCell(7).alignment = { horizontal: 'right', vertical: 'middle' };
        for (let c = 1; c <= 7; c++) {
            totalRow.getCell(c).border = {
                top: { style: 'medium', color: { argb: 'FF000000' } },
                bottom: { style: 'double', color: { argb: 'FF000000' } }
            };
            totalRow.getCell(c).fill = {
                type: 'pattern',
                pattern: 'solid',
                fgColor: { argb: 'FFF1F5F9' }
            };
        }
        totalRow.height = 24;
        const buffer = await workbook.xlsx.writeBuffer();
        const cleanFileName = (title.replace(/[^a-zA-Z0-9_-]/g, '_') || 'QUOTATION') + '.xlsx';
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${cleanFileName}"`);
        res.send(Buffer.from(buffer));
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST /api/v1/quotation-simulator/export-pdf
// Generates clean A4 PDF quotation matching AEC_17.xlsx format
quotationSimulatorRouter.post('/export-pdf', async (req, res) => {
    try {
        const { title = 'QUOTATION - AEC 17', customerName = '', customerCode = '', usdRate = 0, items = [], } = req.body || {};
        const doc = new PDFDocument({ size: 'A4', margin: 36 });
        const chunks = [];
        doc.on('data', (chunk) => chunks.push(chunk));
        const pdfDone = new Promise((resolve, reject) => {
            doc.on('end', () => resolve(Buffer.concat(chunks)));
            doc.on('error', reject);
        });
        const startX = 36;
        const cols = [
            { label: 'S.No', width: 32, align: 'center' },
            { label: 'PRODUCT NAME', width: 175, align: 'left' },
            { label: 'PKT SIZE\n(G)', width: 58, align: 'right' },
            { label: 'NO.\nBAG (QTY)', width: 58, align: 'right' },
            { label: 'TOTAL\nUNIT', width: 60, align: 'right' },
            { label: 'PRICE/PKT\n(LKR)', width: 68, align: 'right' },
            { label: 'NET SELL AMT\n(LKR)', width: 96, align: 'right' },
        ];
        const totalWidth = cols.reduce((s, c) => s + c.width, 0); // 523pt
        // Document Title Banner
        doc.fillColor('#091E42').font('Helvetica-Bold').fontSize(15).text('A3 EXPRESS CARGO', startX, 36);
        doc.fillColor('#475569').font('Helvetica').fontSize(9).text(`Date: ${new Date().toISOString().slice(0, 10)}`, startX, 39, {
            width: totalWidth,
            align: 'right',
        });
        doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(12).text(String(title).toUpperCase(), startX, 58);
        let y = 78;
        if (customerName) {
            const custText = customerCode ? `Customer: ${customerName} (${customerCode})` : `Customer: ${customerName}`;
            doc.fillColor('#334155').font('Helvetica-Bold').fontSize(9.5).text(custText, startX, y);
            y += 16;
        }
        y += 4;
        const drawTableHeader = (currY) => {
            doc.rect(startX, currY, totalWidth, 28).fillAndStroke('#F1F5F9', '#CBD5E1');
            let x = startX;
            doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(8);
            for (const col of cols) {
                doc.text(col.label, x + 4, currY + 5, {
                    width: col.width - 8,
                    align: col.align,
                });
                x += col.width;
            }
            return currY + 28;
        };
        y = drawTableHeader(y);
        const fmtInt = (n) => Math.round(n).toLocaleString('en-US');
        const fmtDec = (n) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        let totalBags = 0;
        let totalUnits = 0;
        let totalSellAmt = 0;
        items.forEach((it, idx) => {
            const pktSizeG = Number(it.pkt_size_g) || 1000;
            const noBags = Number(it.no_bags) || 0;
            const totalUnit = Number(it.total_unit) || 0;
            const pricePerPkt = Number(it.price_per_pkt_lkr) || 0;
            const netSell = totalUnit * pricePerPkt;
            totalBags += noBags;
            totalUnits += totalUnit;
            totalSellAmt += netSell;
            const nameStr = String(it.product_name || '');
            doc.font('Helvetica-Bold').fontSize(8.5);
            const nameHeight = doc.heightOfString(nameStr, { width: cols[1].width - 8 });
            const rowHeight = Math.max(20, Math.ceil(nameHeight) + 10);
            if (y + rowHeight > 760) {
                doc.addPage();
                y = drawTableHeader(36);
            }
            if (idx % 2 === 1) {
                doc.rect(startX, y, totalWidth, rowHeight).fill('#F8FAFC');
            }
            doc.rect(startX, y, totalWidth, rowHeight).strokeColor('#E2E8F0').lineWidth(0.5).stroke();
            const cells = [
                String(idx + 1),
                nameStr,
                fmtInt(pktSizeG),
                fmtInt(noBags),
                fmtInt(totalUnit),
                fmtDec(pricePerPkt),
                fmtDec(netSell),
            ];
            let x = startX;
            cells.forEach((val, cIdx) => {
                const isBold = cIdx === 1 || cIdx === 4 || cIdx === 6;
                doc.fillColor('#0F172A').font(isBold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
                doc.text(val, x + 4, y + 6, {
                    width: cols[cIdx].width - 8,
                    align: cols[cIdx].align,
                });
                x += cols[cIdx].width;
            });
            y += rowHeight;
        });
        // Summary Total Row
        if (y + 30 > 770) {
            doc.addPage();
            y = 36;
        }
        doc.rect(startX, y, totalWidth, 26).fill('#F1F5F9');
        doc.moveTo(startX, y).lineTo(startX + totalWidth, y).strokeColor('#0F172A').lineWidth(1.2).stroke();
        doc.moveTo(startX, y + 26).lineTo(startX + totalWidth, y + 26).strokeColor('#0F172A').lineWidth(1.2).stroke();
        const totalCells = [
            '',
            'TOTAL',
            '',
            fmtInt(totalBags),
            fmtInt(totalUnits),
            '',
            `Rs ${fmtDec(totalSellAmt)}`,
        ];
        let tx = startX;
        totalCells.forEach((val, cIdx) => {
            if (val) {
                doc.fillColor('#091E42').font('Helvetica-Bold').fontSize(9);
                doc.text(val, tx + 4, y + 8, {
                    width: cols[cIdx].width - 8,
                    align: cols[cIdx].align,
                });
            }
            tx += cols[cIdx].width;
        });
        y += 38;
        if (y < 780) {
            doc.fillColor('#64748B').font('Helvetica-Oblique').fontSize(8).text('Note: Rough quotation based on estimated freight & customs duty. Final invoice subject to confirmed supplier bill.', startX, y, { width: totalWidth });
        }
        doc.end();
        const pdfBuffer = await pdfDone;
        const cleanFileName = (String(title).replace(/[^a-zA-Z0-9_-]/g, '_') || 'QUOTATION') + '.pdf';
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${cleanFileName}"`);
        res.send(pdfBuffer);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// Ensure quotations tables exist
try {
    db.run(`
    CREATE TABLE IF NOT EXISTS quotations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quote_no TEXT NOT NULL,
      customer_id INTEGER,
      customer_name TEXT,
      margin_pct REAL DEFAULT 15,
      lkr_inr_rate REAL DEFAULT 3.59,
      inr_usd_rate REAL DEFAULT 92.98,
      total_freight_lkr REAL DEFAULT 0,
      total_misc_lkr REAL DEFAULT 0,
      total_sell_lkr REAL DEFAULT 0,
      status TEXT DEFAULT 'DRAFT',
      converted_shipment_id INTEGER,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);
    db.run(`
    CREATE TABLE IF NOT EXISTS quotation_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quotation_id INTEGER NOT NULL,
      product_name TEXT NOT NULL,
      pkt_size_g REAL DEFAULT 1000,
      no_bags REAL DEFAULT 1,
      units_per_bag REAL DEFAULT 20,
      total_unit INTEGER DEFAULT 20,
      last_vendor_price REAL DEFAULT 0,
      hsn_code TEXT DEFAULT '',
      duty_per_pkt_lkr REAL DEFAULT 0,
      landed_cost_lkr REAL DEFAULT 0,
      price_per_pkt_lkr REAL DEFAULT 0,
      net_sell_amt_lkr REAL DEFAULT 0
    )
  `);
}
catch { /* ignore */ }
// POST /api/v1/quotation-simulator/quotations
quotationSimulatorRouter.get('/ltp', (req, res) => {
    try {
        db.exec(`
      CREATE TABLE IF NOT EXISTS customer_ltp (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        customer_name TEXT NOT NULL,
        product_name TEXT NOT NULL,
        ltp_price_lkr REAL NOT NULL DEFAULT 0,
        tool_price_lkr REAL NOT NULL DEFAULT 0,
        assistant_price_lkr REAL NOT NULL DEFAULT 0,
        manager_price_lkr REAL NOT NULL DEFAULT 0,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(customer_name, product_name)
      )
    `);
        const customerName = String(req.query.customer_name || '').trim();
        const rows = customerName
            ? db.all(`SELECT * FROM customer_ltp WHERE LOWER(TRIM(customer_name)) = ?`, customerName.toLowerCase())
            : db.all(`SELECT * FROM customer_ltp ORDER BY updated_at DESC LIMIT 200`);
        const map = {};
        for (const r of rows) {
            map[String(r.product_name).trim().toLowerCase()] = r;
        }
        res.json({ ltp: map });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
quotationSimulatorRouter.post('/quotations', (req, res) => {
    try {
        const { customer_id = null, customer_name = '', margin_pct = 15, lkr_inr_rate = 3.59, inr_usd_rate = 92.98, total_freight_lkr = 0, total_misc_lkr = 0, items = [], } = req.body || {};
        if (!Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ error: 'At least one item is required to save a quotation' });
        }
        const totalSellLkr = items.reduce((sum, it) => sum + Number(it.net_sell_amt_lkr || 0), 0);
        const countRow = db.get(`SELECT COUNT(*) as cnt FROM quotations`);
        const nextNum = (countRow?.cnt || 0) + 1;
        const quoteNo = `QT-${new Date().getFullYear()}-${String(nextNum).padStart(3, '0')}`;
        const info = db.run(`INSERT INTO quotations (quote_no, customer_id, customer_name, margin_pct, lkr_inr_rate, inr_usd_rate, total_freight_lkr, total_misc_lkr, total_sell_lkr, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT')`, quoteNo, customer_id, customer_name || 'Walk-in / General', margin_pct, lkr_inr_rate, inr_usd_rate, total_freight_lkr, total_misc_lkr, Math.round(totalSellLkr * 100) / 100);
        const quotationId = Number(info.lastInsertRowid);
        db.exec(`
      CREATE TABLE IF NOT EXISTS customer_ltp (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        customer_name TEXT NOT NULL,
        product_name TEXT NOT NULL,
        ltp_price_lkr REAL NOT NULL DEFAULT 0,
        tool_price_lkr REAL NOT NULL DEFAULT 0,
        assistant_price_lkr REAL NOT NULL DEFAULT 0,
        manager_price_lkr REAL NOT NULL DEFAULT 0,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(customer_name, product_name)
      )
    `);
        const custKey = (customer_name || 'Walk-in / General').trim();
        for (const it of items) {
            const pName = String(it.product_name || '').trim();
            const finalPrice = Number(it.price_per_pkt_lkr || 0);
            const toolPrice = Number(it.tool_price_lkr || it.landed_cost_lkr || finalPrice);
            const assistantPrice = Number(it.assistant_price_lkr || finalPrice);
            const managerPrice = Number(it.manager_price_lkr || finalPrice);
            if (pName && finalPrice > 0) {
                db.run(`INSERT INTO customer_ltp (customer_name, product_name, ltp_price_lkr, tool_price_lkr, assistant_price_lkr, manager_price_lkr, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
           ON CONFLICT(customer_name, product_name) DO UPDATE SET
             ltp_price_lkr = excluded.ltp_price_lkr,
             tool_price_lkr = excluded.tool_price_lkr,
             assistant_price_lkr = excluded.assistant_price_lkr,
             manager_price_lkr = excluded.manager_price_lkr,
             updated_at = CURRENT_TIMESTAMP`, custKey, pName, finalPrice, toolPrice, assistantPrice, managerPrice);
            }
            db.run(`INSERT INTO quotation_items (quotation_id, product_name, pkt_size_g, no_bags, units_per_bag, total_unit, last_vendor_price, hsn_code, duty_per_pkt_lkr, landed_cost_lkr, price_per_pkt_lkr, net_sell_amt_lkr)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, quotationId, String(it.product_name || ''), Number(it.pkt_size_g || 1000), Number(it.no_bags || 1), Number(it.units_per_bag || 20), Number(it.total_unit || 20), Number(it.last_vendor_price || 0), String(it.hsn_code || ''), Number(it.duty_per_pkt_lkr || 0), Number(it.landed_cost_lkr || 0), Number(it.price_per_pkt_lkr || 0), Number(it.net_sell_amt_lkr || 0));
        }
        res.json({ id: quotationId, quote_no: quoteNo, status: 'DRAFT' });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/quotation-simulator/quotations
quotationSimulatorRouter.get('/quotations', (_req, res) => {
    try {
        const rows = db.all(`SELECT q.*, (SELECT COUNT(*) FROM quotation_items qi WHERE qi.quotation_id = q.id) as item_count
       FROM quotations q
       ORDER BY q.id DESC`);
        res.json(rows);
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// GET /api/v1/quotation-simulator/quotations/:id
quotationSimulatorRouter.get('/quotations/:id', (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        const quotation = db.get(`SELECT * FROM quotations WHERE id = ?`, id);
        if (!quotation)
            return res.status(404).json({ error: 'Quotation not found' });
        const items = db.all(`SELECT * FROM quotation_items WHERE quotation_id = ? ORDER BY id ASC`, id);
        res.json({ ...quotation, items });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST /api/v1/quotation-simulator/quotations/:id/convert-to-shipment
quotationSimulatorRouter.post('/quotations/:id/convert-to-shipment', (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        const quotation = db.get(`SELECT * FROM quotations WHERE id = ?`, id);
        if (!quotation)
            return res.status(404).json({ error: 'Quotation not found' });
        if (quotation.converted_shipment_id) {
            return res.json({ shipment_id: quotation.converted_shipment_id, already_converted: true });
        }
        const items = db.all(`SELECT * FROM quotation_items WHERE quotation_id = ? ORDER BY id ASC`, id);
        const cntRow = db.get(`SELECT COUNT(*) as cnt FROM shipments`);
        const nextShipNum = (cntRow?.cnt || 0) + 1;
        const shipmentNo = `AEC/${nextShipNum}/${new Date().getFullYear()}-${String((new Date().getFullYear() + 1) % 100).padStart(2, '0')}`;
        const today = new Date().toISOString().slice(0, 10);
        const shipInfo = db.run(`INSERT INTO shipments (shipment_no, shipment_date, status, lkr_inr_rate, usd_rate, profit_margin_pct, colombo_invoice_margin_pct)
       VALUES (?, ?, 'DRAFT', ?, ?, ?, ?)`, shipmentNo, today, quotation.lkr_inr_rate || 3.59, (quotation.lkr_inr_rate || 3.59) * (quotation.inr_usd_rate || 92.98), quotation.margin_pct || 15, quotation.margin_pct || 15);
        const shipmentId = Number(shipInfo.lastInsertRowid);
        if (quotation.customer_id) {
            try {
                db.run(`INSERT INTO shipment_customers (shipment_id, customer_id) VALUES (?, ?)`, shipmentId, quotation.customer_id);
            }
            catch { /* ignore */ }
        }
        for (const it of items) {
            try {
                db.run(`INSERT INTO customer_requirements (shipment_id, customer_id, product_name, pkt_size_g, no_bags, units_per_bag, total_unit, hsn_code)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, shipmentId, quotation.customer_id || null, it.product_name, it.pkt_size_g, it.no_bags, it.units_per_bag, it.total_unit, it.hsn_code || '');
            }
            catch { /* ignore */ }
            try {
                db.run(`INSERT INTO shipment_products (shipment_id, product_name, pkt_size_g, no_bags, units_per_bag, total_unit, hsn_code, purchase_price, duty_per_pkt_lkr, landed_cost_lkr, selling_price_lkr, net_sell_amt_lkr)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, shipmentId, it.product_name, it.pkt_size_g, it.no_bags, it.units_per_bag, it.total_unit, it.hsn_code || '', it.last_vendor_price || 0, it.duty_per_pkt_lkr || 0, it.landed_cost_lkr || 0, it.price_per_pkt_lkr || 0, it.net_sell_amt_lkr || 0);
            }
            catch { /* ignore */ }
        }
        db.run(`UPDATE quotations SET status = 'CONVERTED', converted_shipment_id = ? WHERE id = ?`, shipmentId, id);
        res.json({ shipment_id: shipmentId, shipment_no: shipmentNo });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// POST /api/v1/quotation-simulator/duty-2025/bulk-upload
quotationSimulatorRouter.post('/duty-2025/bulk-upload', (req, res) => {
    try {
        const { rows = [] } = req.body || {};
        if (!Array.isArray(rows) || rows.length === 0) {
            return res.status(400).json({ error: 'rows array is required' });
        }
        let upserted = 0;
        for (const r of rows) {
            const hs = String(r.hs_code || r.hsn_code || '').trim();
            if (!hs)
                continue;
            db.run(`INSERT OR REPLACE INTO tariff_rates (hsn_code, description, general_duty_rate, vat_rate, pal_rate, cess_rate, sscl_rate, excise_rate, scl_rate)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, hs, String(r.description || ''), String(r.general_duty_rate || '0%'), String(r.vat_rate || '18%'), String(r.pal_rate || '0%'), String(r.cess_rate || '0%'), String(r.sscl_rate || '2.5%'), String(r.excise_rate || '0%'), String(r.scl_rate || ''));
            upserted++;
        }
        res.json({ message: `Uploaded ${upserted} DUTY_2025 rows`, upserted });
    }
    catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// Ensure critical DUTY_2025 tariff_lines corrections are applied on startup (including Render)
try {
    db.run(`UPDATE tariff_lines SET general_duty_rate = '20%', vat_rate = '0%', pal_rate = '10%', cess_rate = '0%', sscl_rate = '2.5%' WHERE hs_code = '11010010'`);
}
catch { /* ignore */ }
