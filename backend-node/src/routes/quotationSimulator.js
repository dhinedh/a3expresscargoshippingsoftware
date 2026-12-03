import { Router } from 'express';
import ExcelJS from 'exceljs';
import { db } from '../db/sqlite.js';
export const quotationSimulatorRouter = Router();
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
        return {
            last_price: Number(pi.proforma_price),
            currency: pi.currency || 'INR',
            units_per_carton: Number(pi.units_per_carton) || 1,
            unit_weight_val: Number(pi.unit_weight_val) || (parsePktSizeGrams(productName) / 1000),
            hsn_code: pi.hsn_code || '',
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
        return {
            last_price: Number(actual.actual_price || actual.proforma_price),
            currency: 'INR',
            units_per_carton: Number(actual.actual_units) || 1,
            unit_weight_val: parsePktSizeGrams(productName) / 1000,
            hsn_code: '',
            vendor_name: actual.vendor_name || 'Vendor',
            shipment_no: '',
            source: 'Actual Invoice History'
        };
    }
    // 3. Look in shipment products
    const sp = db.get(`SELECT * FROM shipment_products
     WHERE LOWER(TRIM(name)) = ? AND purchase_price > 0
     ORDER BY id DESC LIMIT 1`, cleanName);
    if (sp) {
        return {
            last_price: Number(sp.purchase_price),
            currency: sp.currency || 'INR',
            units_per_carton: 1,
            unit_weight_val: Number(sp.net_weight_kg) || (parsePktSizeGrams(productName) / 1000),
            hsn_code: sp.hs_code || '',
            vendor_name: 'Catalog',
            shipment_no: '',
            source: 'Shipment Catalog History'
        };
    }
    return null;
}
// Helper to look up customs duty estimate from tariff.db
export function getDutyPctForHsCode(hsnCode) {
    if (!hsnCode)
        return 0.20; // default 20%
    try {
        const cleanHs = hsnCode.replace(/[.\s]/g, '');
        const line = db.get(`SELECT general_duty_rate, vat_rate, pal_rate, cess_rate, scl_rate
       FROM tariff_lines
       WHERE REPLACE(hs_code, '.', '') LIKE ?
       LIMIT 1`, `${cleanHs.slice(0, 6)}%`);
        if (!line)
            return 0.20;
        let totalLevy = 0;
        const parseRate = (r) => {
            if (!r)
                return 0;
            const m = String(r).match(/(\d+(?:\.\d+)?)\s*%/);
            return m ? parseFloat(m[1]) / 100 : 0;
        };
        totalLevy += parseRate(line.general_duty_rate);
        totalLevy += parseRate(line.pal_rate);
        totalLevy += parseRate(line.cess_rate);
        totalLevy += parseRate(line.vat_rate);
        totalLevy += parseRate(line.scl_rate);
        return totalLevy > 0 ? totalLevy : 0.20;
    }
    catch {
        return 0.20;
    }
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
        // Fetch customer requirements for this shipment
        const requirements = db.all(`SELECT * FROM shipment_customer_requirements WHERE shipment_id = ? ORDER BY id ASC`, shipmentId);
        const items = requirements.map((reqItem, index) => {
            const productName = reqItem.product_name;
            const pktSizeG = parsePktSizeGrams(productName);
            const noBags = Number(reqItem.required_quantity) || 1;
            // Historical vendor lookup
            const vendorInfo = getLastVendorInfo(productName);
            const unitsPerBag = vendorInfo?.units_per_carton || (pktSizeG >= 1000 ? 20 : pktSizeG === 500 ? 60 : 100);
            const totalUnits = Math.round(noBags * unitsPerBag);
            const hsnCode = reqItem.hsn_code || vendorInfo?.hsn_code || '';
            // Last purchase price in INR (or base currency)
            const lastVendorPrice = vendorInfo?.last_price || (pktSizeG >= 1000 ? 55.0 : pktSizeG === 500 ? 35.0 : 15.0);
            const currency = vendorInfo?.currency || 'INR';
            // Landed cost calculation in LKR:
            // Base cost in LKR = purchase_price * LKR/INR rate
            const baseCostLkr = currency === 'INR' ? lastVendorPrice * lkrInrRate : lastVendorPrice * usdRate;
            // Estimate duty + freight allocation per packet
            const dutyPct = getDutyPctForHsCode(hsnCode);
            const dutyLkr = baseCostLkr * dutyPct;
            const freightLkr = (pktSizeG / 1000) * 45.0; // estimated 45 LKR/kg freight
            const landedCostPerPkt = baseCostLkr + dutyLkr + freightLkr;
            // Selling price per packet with target margin %
            // Using Margin on Revenue: Landed / (1 - Margin%)
            const calculatedPricePerPkt = Math.ceil((landedCostPerPkt / (1 - (marginPct / 100))) / 10) * 10; // rounded to nearest 10 LKR
            const pricePerPktLkr = calculatedPricePerPkt > 0 ? calculatedPricePerPkt : 100;
            const netSellAmtLkr = totalUnits * pricePerPktLkr;
            return {
                s_no: index + 1,
                requirement_id: reqItem.id,
                product_name: productName,
                pkt_size_g: pktSizeG,
                no_bags: noBags,
                units_per_bag: unitsPerBag,
                total_unit: totalUnits,
                last_vendor_price: lastVendorPrice,
                last_vendor_currency: currency,
                last_vendor_name: vendorInfo?.vendor_name || 'Estimated',
                last_shipment_no: vendorInfo?.shipment_no || '',
                hsn_code: hsnCode,
                duty_pct: Math.round(dutyPct * 100),
                landed_cost_lkr: Math.round(landedCostPerPkt * 100) / 100,
                price_per_pkt_lkr: pricePerPktLkr,
                net_sell_amt_lkr: netSellAmtLkr
            };
        });
        const totalBags = items.reduce((acc, it) => acc + it.no_bags, 0);
        const totalUnits = items.reduce((acc, it) => acc + it.total_unit, 0);
        const totalSellAmtLkr = items.reduce((acc, it) => acc + it.net_sell_amt_lkr, 0);
        const totalSellAmtUsd = Math.round((totalSellAmtLkr / usdRate) * 100) / 100;
        res.json({
            shipment_id: shipment.id,
            shipment_no: shipment.shipment_number || shipment.shipment_no,
            financial_year: shipment.financial_year,
            destination: shipment.destination,
            lkr_inr_rate: lkrInrRate,
            usd_rate: usdRate,
            margin_pct: marginPct,
            items,
            totals: {
                total_bags: totalBags,
                total_units: totalUnits,
                total_sell_amt_lkr: totalSellAmtLkr,
                total_sell_amt_usd: totalSellAmtUsd
            }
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
