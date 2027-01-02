import React, { useState, useMemo, useEffect } from 'react';
import axios from 'axios';
import {
  PanelRightClose,
  PanelRightOpen,
  Calculator,
  Scale,
  Receipt,
  ChevronRight,
  Sliders,
  Box,
  Truck,
  CheckCircle2,
  ArrowUpRight,
  TrendingUp,
  Percent,
  Layers,
  Package,
  Download,
  FileText
} from 'lucide-react';
import type { Shipment, ShipmentCustomerRequirement, ShipmentVendorProformaItem } from '../types';

interface RightCalculationReportSidebarProps {
  shipment: Shipment | null;
  isOpen: boolean;
  onToggle: (open: boolean) => void;
  onUpdateRates?: (usdRate: number, lkrInrRate: number) => void;
  onOpenTraceability?: (type: string, id: number) => void;
  requirements?: ShipmentCustomerRequirement[];
  proformaItems?: ShipmentVendorProformaItem[];
}

// Safe formatting helper to prevent NaN or multi-decimal strings
const fmt = (val: any, decimals: number = 2): string => {
  const num = Number(val);
  if (isNaN(num) || !isFinite(num)) return '0.00';
  return num.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
};

export const RightCalculationReportSidebar: React.FC<RightCalculationReportSidebarProps> = ({
  shipment,
  isOpen,
  onToggle,
  onUpdateRates,
  onOpenTraceability,
  requirements,
  proformaItems
}) => {
  const [activeTab, setActiveTab] = useState<'duty' | 'breakdown' | 'rates' | 'unit_metrics' | 'downloads' | 'pnl'>('duty');
  const [pnlCurrency, setPnlCurrency] = useState<'INR' | 'LKR' | 'USD'>('INR');
  const [liveSettlements, setLiveSettlements] = useState<any[]>([]);
  const [liveExpenses, setLiveExpenses] = useState<any[]>([]);
  const baseUrl = import.meta.env.VITE_API_BASE_URL || '';

  useEffect(() => {
    if (!shipment?.id) return;
    Promise.all([
      axios.get(`${baseUrl}/api/v1/shipments/${shipment.id}/settlements`).catch(() => ({ data: [] })),
      axios.get(`${baseUrl}/api/v1/shipments/${shipment.id}/expenses`).catch(() => ({ data: [] })),
    ]).then(([sRes, eRes]) => {
      setLiveSettlements(Array.isArray(sRes.data) ? sRes.data : []);
      setLiveExpenses(Array.isArray(eRes.data) ? eRes.data : []);
    });
  }, [shipment?.id, activeTab]);
  const [expandedHsn, setExpandedHsn] = useState<string | null>(null);

  // Exchange rate simulator state
  const [usdRateSim, setUsdRateSim] = useState<number>(shipment?.usd_rate || 332.95);
  const [lkrInrRateSim, setLkrInrRateSim] = useState<number>(shipment?.lkr_inr_rate || 3.58);

  // Sync simulation rates if shipment updates
  React.useEffect(() => {
    if (shipment) {
      setUsdRateSim(Number(shipment.usd_rate) || 332.95);
      setLkrInrRateSim(Number(shipment.lkr_inr_rate) || 3.58);
    }
  }, [shipment?.usd_rate, shipment?.lkr_inr_rate]);

  React.useEffect(() => {
    fetch('https://open.er-api.com/v6/latest/INR')
      .then((r) => r.json())
      .then((d) => {
        const live = Number(d?.rates?.LKR);
        if (live > 0) setLkrInrRateSim(Math.round(live * 100) / 100);
      })
      .catch(() => {});
  }, [shipment?.id]);

  // Aggregate background calculations across all products (or live PI / requirements fallback)
  const calculations = useMemo(() => {
    const commonExpLkr = Number(shipment?.common_expenses_lkr) || 0;
    const rateLkrInr = Number(lkrInrRateSim) || Number(shipment?.lkr_inr_rate) || 3.58;
    const marginPct = Number(shipment?.profit_margin_pct) || 15.0;
    const marginMode = shipment?.margin_mode || 'MARGIN_ON_REVENUE';

    if (!shipment || !shipment.products || shipment.products.length === 0) {
      const piList = proformaItems || [];
      if (piList.length > 0) {
        let totalQty = 0;
        let totalWeight = 0;
        let totalInr = 0;
        const piSummaries = piList.map((pi) => {
          const qty = Number(pi.proforma_qty) || 1;
          const wt = Number(pi.net_weight_kg) || (Number(pi.unit_weight_val) || 0) * qty;
          const lineInr = Number(pi.total_payable) || (Number(pi.proforma_price) || 0) * qty;
          const lineLkr = lineInr * rateLkrInr;
          const lineRevLkr =
            marginMode === 'MARKUP_ON_COST'
              ? lineLkr * (1 + marginPct / 100)
              : marginPct < 100
              ? lineLkr / (1 - marginPct / 100)
              : lineLkr * 1.15;
          totalQty += qty;
          totalWeight += wt;
          totalInr += lineInr;
          return {
            id: pi.id,
            name: pi.product_name,
            hsn: pi.hsn_code || '-',
            qty,
            weightKg: wt,
            purchaseInr: lineInr,
            dutyLkr: 0,
            costLkr: lineLkr,
            revLkr: lineRevLkr,
            profitLkr: lineRevLkr - lineLkr,
            dutyPerKg: 0,
            dutyPerUnit: 0,
          };
        });

        const totalPurchaseLkr = totalInr * rateLkrInr;
        const totalCostLkr = totalPurchaseLkr + commonExpLkr;
        const totalRevLkr =
          marginMode === 'MARKUP_ON_COST'
            ? totalCostLkr * (1 + marginPct / 100)
            : marginPct < 100
            ? totalCostLkr / (1 - marginPct / 100)
            : totalCostLkr * 1.15;
        const totalProfitLkr = totalRevLkr - totalCostLkr;

        return {
          totalProducts: piList.length,
          totalQuantity: totalQty,
          totalWeightKg: totalWeight,
          totalPurchaseInr: totalInr,
          totalPurchaseLkr,
          totalCalculatedDutyLkr: 0,
          totalCalculatedDutyInr: 0,
          effectiveDutyPct: 0,
          totalFreightLkr: 0,
          commonExpensesLkr: commonExpLkr,
          totalCostLkr,
          totalQuotationRevenueLkr: totalRevLkr,
          totalProjectedProfitLkr: totalProfitLkr,
          avgDutyPerKg: 0,
          avgDutyPerUnit: 0,
          avgCostPerKg: totalWeight > 0 ? totalCostLkr / totalWeight : 0,
          dutyBreakdown: { iddLkr: 0, vatLkr: 0, palLkr: 0, cessLkr: 0, ssclLkr: 0, exciseLkr: 0 },
          productSummaries: piSummaries,
        };
      }

      const reqList = requirements || shipment?.requirements || [];
      const reqQty = reqList.reduce((acc, r) => acc + (Number(r.required_quantity) || 1), 0);
      return {
        totalProducts: reqList.length,
        totalQuantity: reqQty,
        totalWeightKg: 0,
        totalPurchaseInr: 0,
        totalPurchaseLkr: 0,
        totalCalculatedDutyLkr: 0,
        totalCalculatedDutyInr: 0,
        effectiveDutyPct: 0,
        totalFreightLkr: 0,
        commonExpensesLkr: commonExpLkr,
        totalCostLkr: commonExpLkr,
        totalQuotationRevenueLkr: 0,
        totalProjectedProfitLkr: 0,
        avgDutyPerKg: 0,
        avgDutyPerUnit: 0,
        avgCostPerKg: 0,
        dutyBreakdown: {
          iddLkr: 0,
          vatLkr: 0,
          palLkr: 0,
          cessLkr: 0,
          ssclLkr: 0,
          exciseLkr: 0
        },
        productSummaries: []
      };
    }

    let totalQty = 0;
    let totalWeight = 0;
    let totalInrVal = 0;
    let totalDutyLkr = 0;
    let totalFreightLkr = 0;
    let totalCostLkr = 0;
    let totalRevLkr = 0;

    let iddLkr = 0;
    let vatLkr = 0;
    let palLkr = 0;
    let cessLkr = 0;
    let ssclLkr = 0;
    let exciseLkr = 0;

    const prodSummaries = shipment.products.map(p => {
      const qty = Number(p.quantity) || 1;
      const weight = (Number(p.weight_val) || 0) * (p.weight_unit === 'Grams' ? 0.001 : p.weight_unit === 'TONS' ? 1000 : 1);
      const purchaseInr = (Number(p.purchase_price) || 0) * qty;
      const dutyLkr = Number(p.calculated_duty_lkr) || 0;
      const freightLkr = Number(p.freight_allocation_lkr) || 0;
      const costLkr = Number(p.total_cost_lkr) || 0;
      const finalRevLkr = (Number(p.final_quotation_price) || 0) * qty;

      totalQty += qty;
      totalWeight += weight;
      totalInrVal += purchaseInr;
      totalDutyLkr += dutyLkr;
      totalFreightLkr += freightLkr;
      totalCostLkr += costLkr;
      totalRevLkr += finalRevLkr;

      const cifLkr = purchaseInr * lkrInrRateSim;
      const pIdd = dutyLkr * 0.40;
      const pPal = cifLkr * 0.10;
      const pVat = (cifLkr + dutyLkr) * 0.18;
      const pSscl = (cifLkr + dutyLkr) * 0.025;
      const pCess = Math.max(0, dutyLkr - pIdd - pPal - pVat - pSscl);

      iddLkr += pIdd;
      palLkr += pPal;
      vatLkr += pVat;
      ssclLkr += pSscl;
      cessLkr += pCess;

      return {
        id: p.id,
        name: p.product_name,
        hsn: p.hsn_code || 'N/A',
        qty,
        unit: p.unit || 'PCS',
        weightKg: weight,
        purchaseInr,
        dutyLkr,
        dutyPerKg: weight > 0 ? dutyLkr / weight : 0,
        dutyPerUnit: qty > 0 ? dutyLkr / qty : 0,
        costLkr,
        finalRevLkr,
        profitLkr: finalRevLkr - costLkr
      };
    });

    const totalLkrVal = totalInrVal * lkrInrRateSim;
    const effectiveDutyPct = totalLkrVal > 0 ? (totalDutyLkr / totalLkrVal) * 100 : 0;
    const commonExp = Number(shipment.common_expenses_lkr) || 0;
    const grandCostLkr = totalCostLkr + commonExp;
    const grandProfitLkr = totalRevLkr - grandCostLkr;

    return {
      totalProducts: shipment.products.length,
      totalQuantity: totalQty,
      totalWeightKg: totalWeight,
      totalPurchaseInr: totalInrVal,
      totalPurchaseLkr: totalLkrVal,
      totalCalculatedDutyLkr: totalDutyLkr,
      totalCalculatedDutyInr: lkrInrRateSim > 0 ? totalDutyLkr / lkrInrRateSim : 0,
      effectiveDutyPct: isNaN(effectiveDutyPct) ? 0 : effectiveDutyPct,
      totalFreightLkr,
      commonExpensesLkr: commonExp,
      totalCostLkr: grandCostLkr,
      totalQuotationRevenueLkr: totalRevLkr,
      totalProjectedProfitLkr: isNaN(grandProfitLkr) ? 0 : grandProfitLkr,
      avgDutyPerKg: totalWeight > 0 ? totalDutyLkr / totalWeight : 0,
      avgDutyPerUnit: totalQty > 0 ? totalDutyLkr / totalQty : 0,
      avgCostPerKg: totalWeight > 0 ? grandCostLkr / totalWeight : 0,
      dutyBreakdown: {
        iddLkr,
        vatLkr,
        palLkr,
        cessLkr,
        ssclLkr,
        exciseLkr
      },
      productSummaries: prodSummaries
    };
  }, [shipment, lkrInrRateSim]);

  // Slim docked collapse strip when closed (never overlaps content)
  if (!isOpen) {
    return (
      <aside className="hidden lg:flex sticky top-14 h-[calc(100vh-56px)] w-11 shrink-0 bg-slate-900 border-l border-slate-800 flex-col items-center py-4 gap-3 z-20 select-none">
        <button
          onClick={() => onToggle(true)}
          className="p-2 rounded-xl bg-slate-800 hover:bg-indigo-600 text-indigo-400 hover:text-white transition-all border border-slate-700 cursor-pointer"
          title="Open Duty & Profit Report Sidebar"
        >
          <PanelRightOpen className="w-4 h-4" />
        </button>
        <div className="relative mt-1" title="Duty & Profit Report">
          <Calculator className="w-4 h-4 text-slate-400" />
          <span className="absolute -top-1 -right-1 w-2 h-2 bg-emerald-400 rounded-full" />
        </div>
        <button
          onClick={() => {
            setActiveTab('downloads');
            onToggle(true);
          }}
          className="p-2 rounded-xl bg-slate-800 hover:bg-emerald-600 text-emerald-400 hover:text-white transition-all border border-slate-700 cursor-pointer"
          title="Downloads (Quotation, Invoices, Packing List)"
        >
          <Download className="w-4 h-4" />
        </button>
        <button
          onClick={() => {
            setActiveTab('pnl');
            onToggle(true);
          }}
          className="p-2 rounded-xl bg-slate-800 hover:bg-amber-600 text-amber-400 hover:text-white transition-all border border-slate-700 cursor-pointer"
          title="Shipment Profit & Loss (P&L)"
        >
          <TrendingUp className="w-4 h-4" />
        </button>
      </aside>
    );
  }

  return (
    <aside className="sticky top-14 h-[calc(100vh-56px)] w-[360px] xl:w-[420px] shrink-0 bg-slate-900 border-l border-slate-800 text-slate-100 flex flex-col shadow-xl transition-all duration-200 select-none overflow-hidden z-20">
      
      {/* Executive Header Bar */}
      <div className="p-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="p-2 bg-indigo-500/20 border border-indigo-400/30 rounded-xl text-indigo-400">
            <Calculator className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-extrabold text-sm text-white flex items-center gap-2 tracking-tight">
              <span>Duty & Profit Report</span>
              <span className="px-1.5 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 font-mono">
                LIVE
              </span>
            </h3>
            <p className="text-[11px] text-slate-400 font-mono">
              Shipment {shipment?.shipment_no || 'N/A'}
            </p>
          </div>
        </div>

        <button
          onClick={() => onToggle(false)}
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          title="Close Report Sidebar"
        >
          <PanelRightClose className="w-5 h-5" />
        </button>
      </div>

      {/* Segmented Control Navigation Tabs */}
      <div className="grid grid-cols-5 bg-slate-950 p-1.5 border-b border-slate-800 text-[11px] font-semibold shrink-0 gap-1">
        <button
          onClick={() => setActiveTab('duty')}
          className={`py-1.5 px-1 text-center rounded-lg transition-all cursor-pointer font-bold ${
            activeTab === 'duty'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
          }`}
        >
          Overview
        </button>
        <button
          onClick={() => setActiveTab('breakdown')}
          className={`py-1.5 px-1 text-center rounded-lg transition-all cursor-pointer font-bold ${
            activeTab === 'breakdown'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
          }`}
        >
          Duty Tax
        </button>
        <button
          onClick={() => setActiveTab('unit_metrics')}
          className={`py-1.5 px-1 text-center rounded-lg transition-all cursor-pointer font-bold ${
            activeTab === 'unit_metrics'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
          }`}
        >
          Items ({calculations.totalProducts})
        </button>
        <button
          onClick={() => setActiveTab('pnl')}
          className={`py-1.5 px-1 text-center rounded-lg transition-all cursor-pointer font-bold ${
            activeTab === 'pnl'
              ? 'bg-amber-600 text-white shadow-sm'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
          }`}
        >
          P&amp;L
        </button>
        <button
          onClick={() => setActiveTab('rates')}
          className={`py-1.5 px-1 text-center rounded-lg transition-all cursor-pointer font-bold ${
            activeTab === 'rates'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
          }`}
        >
          Rates ⚙️
        </button>
      </div>

      {/* Main Report Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 custom-scrollbar">

        {/* TAB: SHIPMENT P&L (INR) */}
        {activeTab === 'pnl' && (() => {
          const rate = Number(shipment?.lkr_per_inr || 3.61);
          const products = shipment?.products || [];
          const piList = proformaItems || [];
          let purchaseInr = products.reduce((acc: number, p: any) => {
            const qty = Number(p.total_units || p.quantity || 0);
            const unitInr = Number(p.purchase_price_inr || p.vendor_price_inr || p.cost_price_inr || p.unit_price_inr || p.price_inr || 0);
            return acc + qty * unitInr;
          }, 0);
          if (purchaseInr === 0 && piList.length > 0) {
            purchaseInr = piList.reduce((acc: number, pi: any) => {
              const line = Number(pi.total_payable || 0) || Number(pi.proforma_qty || 0) * Number(pi.proforma_price || 0);
              return acc + line;
            }, 0);
          }
          const gstInr = products.reduce((acc: number, p: any) => {
            const qty = Number(p.total_units || p.quantity || 0);
            const unitInr = Number(p.purchase_price_inr || p.vendor_price_inr || p.cost_price_inr || p.unit_price_inr || p.price_inr || 0);
            const gstPct = Number(p.gst_pct || p.gst_rate || p.gst_percentage || 0);
            return acc + (Number(p.gst_amount_inr || 0) || qty * unitInr * (gstPct / 100));
          }, 0);
          const quotedLkr = products.reduce((acc: number, p: any) => acc + Number(p.final_quotation_price || 0) * Number(p.total_units || p.quantity || 0), 0) || Number(shipment?.total_predicted_revenue_lkr || 0);
          const quotedRevInr = rate > 0 ? quotedLkr / rate : 0;
          const settledInr = liveSettlements.reduce((acc: number, s: any) => acc + Number(s.amount_inr || 0), 0);
          const pendingInr = Math.max(0, quotedRevInr - settledInr);
          const dutyLkr = liveExpenses.filter((e: any) => String(e.expense_type || '').toUpperCase().includes('DUTY')).reduce((acc: number, e: any) => acc + Number(e.amount_lkr || 0), 0);
          const clearingLkr = liveExpenses.filter((e: any) => !String(e.expense_type || '').toUpperCase().includes('DUTY')).reduce((acc: number, e: any) => acc + Number(e.amount_lkr || 0), 0);
          const dutyInr = rate > 0 ? dutyLkr / rate : 0;
          const clearingInr = rate > 0 ? clearingLkr / rate : 0;
          const ttLossInr = rate > 0 ? liveSettlements.reduce((acc: number, s: any) => acc + Number(s.tt_loss_lkr || 0), 0) / rate : 0;
          const effectiveRevInr = settledInr > 0 ? settledInr : quotedRevInr;
          const grossProfitInr = effectiveRevInr - purchaseInr - gstInr;
          const grossMarginPct = effectiveRevInr > 0 ? (grossProfitInr / effectiveRevInr) * 100 : 0;
          const netProfitInr = grossProfitInr - dutyInr - clearingInr - ttLossInr;
          const netMarginPct = effectiveRevInr > 0 ? (netProfitInr / effectiveRevInr) * 100 : 0;
          const usdInr = Number((shipment as any)?.usd_inr_rate || (rate > 0 ? Number((shipment as any)?.usd_rate || 332.99) / rate : 92.5));
          const mult = pnlCurrency === 'LKR' ? rate : pnlCurrency === 'USD' ? (usdInr > 0 ? 1 / usdInr : 1 / 92.5) : 1;
          const sym = pnlCurrency === 'LKR' ? 'LKR ' : pnlCurrency === 'USD' ? '$ ' : '₹ ';
          const fmt = (n: number) => `${sym}${(n * mult).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

          const handlePrintPnl = () => {
            const html = `<!DOCTYPE html><html><head><title>Shipment P&L - ${shipment?.shipment_number || shipment?.id}</title>
              <style>body{font-family:Arial,sans-serif;padding:32px;color:#0f172a}h1{font-size:20px;margin-bottom:4px}p{color:#475569;font-size:12px;margin-top:0}table{width:100%;border-collapse:collapse;margin-top:16px}th,td{padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:13px}th{text-align:left;background:#f8fafc}td.num{text-align:right;font-family:monospace}tr.sec td{background:#f1f5f9;font-weight:bold;font-size:11px;text-transform:uppercase;color:#475569}tr.total td{font-weight:bold;font-size:15px;border-top:2px solid #0f172a;background:#f8fafc}</style>
              </head><body>
              <h1>Shipment Profit &amp; Loss (P&amp;L) Statement</h1>
              <p>Shipment: ${shipment?.shipment_number || shipment?.id} · Generated: ${new Date().toLocaleDateString('en-IN')} · 1 INR = ${rate.toFixed(2)} LKR</p>
              <table>
                <thead><tr><th>Particulars</th><th style="text-align:right">Amount (INR)</th></tr></thead>
                <tbody>
                  <tr class="sec"><td colspan="2">1. Revenue &amp; Collections</td></tr>
                  <tr><td>Quoted Revenue (INR Eqv.)</td><td class="num">${fmt(quotedRevInr)}</td></tr>
                  <tr><td>Actual Settled Received</td><td class="num">${fmt(settledInr)}</td></tr>
                  <tr><td>Pending / Unsettled Balance</td><td class="num">${fmt(pendingInr)}</td></tr>
                  <tr class="sec"><td colspan="2">2. Direct Purchase &amp; GST (COGS)</td></tr>
                  <tr><td>Purchase Cost (${products.length} items)</td><td class="num">- ${fmt(purchaseInr)}</td></tr>
                  <tr><td>Additional GST Charges</td><td class="num">- ${fmt(gstInr)}</td></tr>
                  <tr><td><strong>Gross Profit (${grossMarginPct.toFixed(1)}%)</strong></td><td class="num"><strong>${fmt(grossProfitInr)}</strong></td></tr>
                  <tr class="sec"><td colspan="2">3. Duty, Clearing &amp; FX</td></tr>
                  <tr><td>Sri Lanka Duty (INR Eqv.)</td><td class="num">- ${fmt(dutyInr)}</td></tr>
                  <tr><td>Clearing &amp; Port Charges (INR Eqv.)</td><td class="num">- ${fmt(clearingInr)}</td></tr>
                  <tr><td>TT / FX Loss (INR Eqv.)</td><td class="num">- ${fmt(ttLossInr)}</td></tr>
                  <tr class="total"><td>Net Profit / (Loss) (${netMarginPct.toFixed(1)}%)</td><td class="num" style="color:${netProfitInr >= 0 ? '#059669' : '#e11d48'}">${fmt(netProfitInr)}</td></tr>
                </tbody>
              </table>
              <script>window.onload=()=>window.print();</script>
              </body></html>`;
            const w = window.open('', '_blank');
            if (w) { w.document.write(html); w.document.close(); }
          };

          return (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5" />
                  <span>Shipment P&amp;L ({pnlCurrency})</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <select
                    value={pnlCurrency}
                    onChange={(e) => setPnlCurrency(e.target.value as 'INR' | 'LKR' | 'USD')}
                    className="px-2 py-1 bg-slate-800 border border-slate-700 text-slate-100 text-[10px] font-bold rounded-lg cursor-pointer"
                    title="Choose P&L Currency"
                  >
                    <option value="INR">INR (₹)</option>
                    <option value="LKR">LKR</option>
                    <option value="USD">USD ($)</option>
                  </select>
                  <button
                    type="button"
                    onClick={handlePrintPnl}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white text-[10px] font-bold rounded-lg cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    <span>PDF</span>
                  </button>
                </div>
              </div>
              <div className="bg-slate-950 border border-slate-800 rounded-xl p-3 space-y-2 text-xs">
                <div className="text-[10px] font-bold uppercase text-slate-500">Revenue &amp; Collections</div>
                <div className="flex justify-between"><span className="text-slate-400">Quoted Revenue</span><span className="font-mono text-white">{fmt(quotedRevInr)}</span></div>
                <div className="flex justify-between"><span className="text-slate-400">Settled Received</span><span className="font-mono text-emerald-400">{fmt(settledInr)}</span></div>
                <div className="flex justify-between"><span className="text-slate-400">Pending Balance</span><span className="font-mono text-amber-400">{fmt(pendingInr)}</span></div>
                <div className="border-t border-slate-800 my-1" />
                <div className="text-[10px] font-bold uppercase text-slate-500">Purchase &amp; GST (COGS)</div>
                <div className="flex justify-between"><span className="text-slate-400">Purchase Cost ({products.length})</span><span className="font-mono text-slate-200">- {fmt(purchaseInr)}</span></div>
                <div className="flex justify-between"><span className="text-slate-400">GST Charges</span><span className="font-mono text-slate-200">- {fmt(gstInr)}</span></div>
                <div className="flex justify-between font-semibold"><span className="text-slate-300">Gross Profit ({grossMarginPct.toFixed(1)}%)</span><span className="font-mono text-indigo-300">{fmt(grossProfitInr)}</span></div>
                <div className="border-t border-slate-800 my-1" />
                <div className="text-[10px] font-bold uppercase text-slate-500">Duty, Clearing &amp; FX</div>
                <div className="flex justify-between"><span className="text-slate-400">Sri Lanka Duty</span><span className="font-mono text-slate-200">- {fmt(dutyInr)}</span></div>
                <div className="flex justify-between"><span className="text-slate-400">Clearing Charges</span><span className="font-mono text-slate-200">- {fmt(clearingInr)}</span></div>
                <div className="flex justify-between"><span className="text-slate-400">TT / FX Loss</span><span className="font-mono text-rose-400">- {fmt(ttLossInr)}</span></div>
                <div className="border-t border-slate-700 pt-2 flex justify-between items-center font-bold">
                  <span className="text-slate-200">Net Profit ({netMarginPct.toFixed(1)}%)</span>
                  <span className={`font-mono text-sm ${netProfitInr >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{fmt(netProfitInr)}</span>
                </div>
              </div>
            </div>
          );
        })()}

        {/* TAB 1: FINANCIAL OVERVIEW & SUMMARY */}
        {activeTab === 'downloads' && (
          <div className="space-y-3">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
              <FileText className="w-4 h-4" />
              <span>Shipment Downloads</span>
            </div>
            {!shipment?.id ? (
              <div className="text-xs text-slate-400">Open a shipment to download documents.</div>
            ) : (
              <div className="space-y-2 text-xs">
                {(() => {
                  const hasItems = (shipment.products?.length || 0) > 0 || (proformaItems?.length || 0) > 0;
                  let approvedNames: string[] = [];
                  try {
                    const raw = localStorage.getItem(`a3_pi_approved_names_${shipment.id}`);
                    const arr = raw ? JSON.parse(raw) : [];
                    if (Array.isArray(arr)) approvedNames = arr;
                  } catch {
                    /* ignore */
                  }
                  const isAdvancedStage = ['IN_TRANSIT', 'DELIVERED', 'SETTLED', 'COMPLETED'].includes(String(shipment.status || '').toUpperCase());
                  const hasApproved = approvedNames.length > 0 || isAdvancedStage;
                  let allDecided = isAdvancedStage;
                  try {
                    const rawDec = localStorage.getItem(`a3_pi_decisions_${shipment.id}`);
                    const decObj = rawDec ? JSON.parse(rawDec) : {};
                    const decidedCount = Object.keys(decObj).length;
                    const totalPi = proformaItems?.length || 0;
                    allDecided = totalPi > 0 && decidedCount >= totalPi;
                  } catch {
                    /* ignore */
                  }
                  const hasPacking = (shipment?.packing_batches?.length || 0) > 0;
                  const namesParam = hasApproved ? `&approved_names=${encodeURIComponent(approvedNames.join(','))}` : '';
                  const docs = [
                    { label: 'Quotation (PDF)', path: `/api/v1/shipments/${shipment.id}/documents/cmb-bank-pdf?quotation_only=1`, available: hasItems },
                    { label: 'Updated Quotation (Approved)', path: `/api/v1/shipments/${shipment.id}/documents/cmb-bank-pdf?quotation_only=1&approved_only=1${namesParam}`, available: hasApproved },
                    { label: 'Colombo Invoice (Excel)', path: `/api/v1/shipments/${shipment.id}/documents/cmb-bank-excel`, available: hasPacking },
                    { label: 'Colombo Invoice (Bank PDF)', path: `/api/v1/shipments/${shipment.id}/documents/cmb-bank-pdf`, available: hasPacking },
                    { label: 'Indian Export Invoice (Excel)', path: `/api/v1/shipments/${shipment.id}/documents/indian-excel`, available: hasPacking },
                    { label: 'Indian Export Invoice (PDF)', path: `/api/v1/shipments/${shipment.id}/documents/indian-export-pdf`, available: hasPacking },
                    { label: 'Packing List (PDF)', path: `/api/v1/shipments/${shipment.id}/documents/packing-list-pdf`, available: hasPacking },
                    { label: 'Packing List (Excel)', path: `/api/v1/shipments/${shipment.id}/documents/packing-list`, available: hasPacking },
                    { label: 'Duty Report (PDF)', path: `/api/v1/shipments/${shipment.id}/documents/duty-report`, available: hasItems },
                    { label: 'Master Dossier (PDF)', path: `/api/v1/shipments/${shipment.id}/documents/full-summary-pdf`, available: hasItems },
                  ];
                  return docs.map((doc) =>
                    doc.available ? (
                      <a
                        key={doc.label}
                        href={`${import.meta.env.VITE_API_BASE_URL || ''}${doc.path}`}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold transition-colors"
                      >
                        <span>{doc.label}</span>
                        <Download className="w-3.5 h-3.5 text-emerald-400" />
                      </a>
                    ) : (
                      <div
                        key={doc.label}
                        className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-900/50 border border-slate-800 text-slate-500 font-semibold opacity-50 cursor-not-allowed"
                        title="Not yet available for this shipment"
                      >
                        <span>{doc.label}</span>
                        <span className="text-[10px] uppercase">Pending</span>
                      </div>
                    )
                  );
                })()}
              </div>
            )}
          </div>
        )}

        {activeTab === 'duty' && (
          <div className="space-y-4 animate-in fade-in duration-200">
            {calculations.totalProducts === 0 && (requirements?.length || shipment?.requirements?.length || 0) > 0 && (
              <div className="bg-indigo-950/60 border border-indigo-700/60 rounded-2xl p-3.5 space-y-1.5">
                <div className="flex items-center gap-2 text-indigo-300 font-bold text-xs">
                  <Package className="w-4 h-4 text-indigo-400" />
                  <span>Stage 1 Requirements: {(requirements || shipment?.requirements)?.length} Items Registered</span>
                </div>
                <p className="text-[11px] text-slate-400">
                  Products are in requirement stage. Final calculations will activate once vendor allocations are finalized or imported in Step 5.
                </p>
              </div>
            )}

            {/* Top KPI Highlight Cards */}
            <div className="grid grid-cols-2 gap-3">
              <div className="bg-slate-800/90 border border-slate-700/70 rounded-2xl p-3.5 space-y-1">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 block">
                  Calculated Duty
                </span>
                <div className="text-base font-black font-mono text-emerald-400">
                  LKR {fmt(calculations.totalCalculatedDutyLkr, 2)}
                </div>
                <div className="text-[11px] text-slate-400 font-mono">
                  ₹ {fmt(calculations.totalCalculatedDutyInr, 2)} INR
                </div>
              </div>

              <div className="bg-slate-800/90 border border-slate-700/70 rounded-2xl p-3.5 space-y-1">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 block">
                  Effective Duty %
                </span>
                <div className="text-base font-black font-mono text-amber-400">
                  {fmt(calculations.effectiveDutyPct, 2)}%
                </div>
                <div className="text-[11px] text-slate-400 font-mono">
                  Ratio to CIF Value
                </div>
              </div>
            </div>

            {/* Financial Summary Report Card */}
            <div
              onClick={() => shipment && onOpenTraceability && onOpenTraceability('SHIPMENT', shipment.id)}
              className={`bg-slate-950 rounded-2xl p-4 border border-slate-800 space-y-3 transition-all ${
                onOpenTraceability ? 'hover:border-indigo-500/60 cursor-pointer group' : ''
              }`}
              title={onOpenTraceability ? 'Click to open dynamic Traceability Graph for this shipment' : undefined}
            >
              <div className="flex items-center justify-between border-b border-slate-800/80 pb-2.5">
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-indigo-400 flex items-center gap-1.5">
                  <Receipt className="w-4 h-4 text-indigo-400" />
                  <span>Financial Summary Report</span>
                </h4>

                <div className="flex items-center gap-1.5">
                  {shipment?.id && (
                    <a
                      href={`${import.meta.env.VITE_API_BASE_URL || ''}/api/v1/shipments/${shipment.id}/documents/quotation?customer_id=${shipment.customers?.[0]?.id || 1}`}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="text-[10px] text-emerald-300 font-extrabold flex items-center gap-1 bg-emerald-950/80 border border-emerald-500/40 px-2 py-0.5 rounded-md hover:bg-emerald-600 hover:text-white transition-all"
                    >
                      Quotation PDF
                    </a>
                  )}
                  {onOpenTraceability && (
                    <span className="text-[10px] text-indigo-300 font-extrabold flex items-center gap-1 bg-indigo-950 border border-indigo-500/40 px-2 py-0.5 rounded-md group-hover:bg-indigo-600 group-hover:text-white transition-all">
                      <ArrowUpRight className="w-3 h-3" />
                      Trace Graph
                    </span>
                  )}
                </div>
              </div>

              <div className="space-y-2.5 text-xs font-medium">
                <div className="flex justify-between items-center text-slate-300">
                  <span className="text-slate-400">Total Purchase Value:</span>
                  <span className="font-mono font-bold text-slate-100">
                    ₹ {fmt(calculations.totalPurchaseInr, 2)}
                  </span>
                </div>

                <div className="flex justify-between items-center text-slate-300">
                  <span className="text-slate-400">CIF Value (LKR):</span>
                  <span className="font-mono font-bold text-slate-200">
                    LKR {fmt(calculations.totalPurchaseLkr, 2)}
                  </span>
                </div>

                <div className="flex justify-between items-center text-slate-300">
                  <span className="text-slate-400">Sri Lanka Customs Duty:</span>
                  <span className="font-mono font-bold text-emerald-400">
                    + LKR {fmt(calculations.totalCalculatedDutyLkr, 2)}
                  </span>
                </div>

                <div className="flex justify-between items-center text-slate-300">
                  <span className="text-slate-400">Freight & Common Exp:</span>
                  <span className="font-mono font-bold text-blue-400">
                    + LKR {fmt(calculations.totalFreightLkr + calculations.commonExpensesLkr, 2)}
                  </span>
                </div>

                <div className="border-t border-slate-800 pt-2.5 flex justify-between items-center text-slate-100 font-extrabold">
                  <span>Grand Total Cost (LKR):</span>
                  <span className="font-mono text-indigo-300 text-sm">
                    LKR {fmt(calculations.totalCostLkr, 2)}
                  </span>
                </div>

                <div className="flex justify-between items-center text-slate-100 font-extrabold">
                  <span>Projected Sales Revenue:</span>
                  <span className="font-mono text-emerald-400 text-sm">
                    LKR {fmt(calculations.totalQuotationRevenueLkr, 2)}
                  </span>
                </div>

                {/* Net Profit Highlight Banner */}
                <div className="bg-emerald-950/40 border border-emerald-500/40 rounded-xl p-3 flex justify-between items-center mt-3">
                  <div>
                    <span className="text-[10px] uppercase font-extrabold text-emerald-400 block tracking-wider">
                      Net Projected Profit
                    </span>
                    <span className="text-[11px] font-mono text-emerald-200 font-semibold">
                      Margin: {calculations.totalCostLkr > 0 ? fmt((calculations.totalProjectedProfitLkr / calculations.totalCostLkr) * 100, 1) : '15.0'}%
                    </span>
                  </div>
                  <span className="font-mono font-black text-base text-emerald-300">
                    LKR {fmt(calculations.totalProjectedProfitLkr, 2)}
                  </span>
                </div>
              </div>
            </div>

            {/* Quick Metrics Cards */}
            <div className="bg-slate-800/70 border border-slate-700/60 rounded-2xl p-3.5 space-y-2.5 text-xs font-medium">
              <div className="flex justify-between items-center">
                <span className="text-slate-400 flex items-center gap-1.5">
                  <Scale className="w-3.5 h-3.5 text-indigo-400" />
                  Total Net Weight:
                </span>
                <span className="font-mono font-extrabold text-slate-100">
                  {fmt(calculations.totalWeightKg, 2)} KG
                </span>
              </div>

              <div className="flex justify-between items-center">
                <span className="text-slate-400 flex items-center gap-1.5">
                  <Truck className="w-3.5 h-3.5 text-blue-400" />
                  Avg Duty per KG:
                </span>
                <span className="font-mono font-extrabold text-emerald-400">
                  LKR {fmt(calculations.avgDutyPerKg, 2)} / kg
                </span>
              </div>

              <div className="flex justify-between items-center">
                <span className="text-slate-400 flex items-center gap-1.5">
                  <Box className="w-3.5 h-3.5 text-amber-400" />
                  Avg Duty per Unit:
                </span>
                <span className="font-mono font-extrabold text-amber-300">
                  LKR {fmt(calculations.avgDutyPerUnit, 2)} / unit
                </span>
              </div>
            </div>

          </div>
        )}

        {/* TAB 2: DUTY TAX BREAKDOWN */}
        {activeTab === 'breakdown' && (
          <div className="space-y-4 animate-in fade-in duration-200">
            <div className="bg-slate-950 rounded-2xl p-4 border border-slate-800 space-y-3">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-indigo-400 border-b border-slate-800 pb-2 flex items-center justify-between">
                <span>Customs Duty Tax Breakdown</span>
                <span className="text-[10px] text-slate-400 font-mono">Sri Lanka Tariff</span>
              </h4>

              <div className="space-y-2.5 text-xs font-medium">
                {/* IDD */}
                <div className="bg-slate-900 p-3 rounded-xl border border-slate-800 flex justify-between items-center">
                  <div>
                    <span className="font-bold text-slate-200 block">General Duty (IDD)</span>
                    <span className="text-[10px] text-slate-400">Import Duty Rate (Standard 0-30%)</span>
                  </div>
                  <span className="font-mono font-extrabold text-emerald-400 text-sm">
                    LKR {fmt(calculations.dutyBreakdown.iddLkr, 0)}
                  </span>
                </div>

                {/* VAT */}
                <div className="bg-slate-900 p-3 rounded-xl border border-slate-800 flex justify-between items-center">
                  <div>
                    <span className="font-bold text-slate-200 block">Value Added Tax (VAT)</span>
                    <span className="text-[10px] text-slate-400">Standard 18.0% on (CIF + Duty)</span>
                  </div>
                  <span className="font-mono font-extrabold text-indigo-400 text-sm">
                    LKR {fmt(calculations.dutyBreakdown.vatLkr, 0)}
                  </span>
                </div>

                {/* PAL */}
                <div className="bg-slate-900 p-3 rounded-xl border border-slate-800 flex justify-between items-center">
                  <div>
                    <span className="font-bold text-slate-200 block">Ports & Airports Levy (PAL)</span>
                    <span className="text-[10px] text-slate-400">Standard 10.0% on CIF Value</span>
                  </div>
                  <span className="font-mono font-extrabold text-blue-400 text-sm">
                    LKR {fmt(calculations.dutyBreakdown.palLkr, 0)}
                  </span>
                </div>

                {/* SSCL */}
                <div className="bg-slate-900 p-3 rounded-xl border border-slate-800 flex justify-between items-center">
                  <div>
                    <span className="font-bold text-slate-200 block">SSCL Levy</span>
                    <span className="text-[10px] text-slate-400">Social Security Contribution 2.5%</span>
                  </div>
                  <span className="font-mono font-extrabold text-amber-400 text-sm">
                    LKR {fmt(calculations.dutyBreakdown.ssclLkr, 0)}
                  </span>
                </div>

                {/* CESS / SCL */}
                <div className="bg-slate-900 p-3 rounded-xl border border-slate-800 flex justify-between items-center">
                  <div>
                    <span className="font-bold text-slate-200 block">CESS / SCL Duty</span>
                    <span className="text-[10px] text-slate-400">Commodity & Special Duty</span>
                  </div>
                  <span className="font-mono font-extrabold text-purple-400 text-sm">
                    LKR {fmt(calculations.dutyBreakdown.cessLkr, 0)}
                  </span>
                </div>

                {/* Total Duty */}
                <div className="bg-indigo-950/80 border border-indigo-500/40 p-3.5 rounded-xl flex justify-between items-center mt-3">
                  <span className="font-extrabold text-indigo-200">Total Customs Duty Payable:</span>
                  <span className="font-mono font-black text-base text-emerald-400">
                    LKR {fmt(
                      calculations.dutyBreakdown.iddLkr +
                        calculations.dutyBreakdown.vatLkr +
                        calculations.dutyBreakdown.palLkr +
                        calculations.dutyBreakdown.ssclLkr +
                        calculations.dutyBreakdown.cessLkr,
                      0
                    )}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: ITEM-WISE DUTY & PROFIT */}
        {activeTab === 'unit_metrics' && (
          <div className="space-y-3 animate-in fade-in duration-200">
            <div className="flex items-center justify-between px-1">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
                Item-wise Duty Breakdown
              </h4>
              <span className="text-[10px] text-indigo-400 font-mono font-bold">
                {calculations.totalProducts} Items Total
              </span>
            </div>

            {calculations.productSummaries.length === 0 ? (
              (requirements?.length || shipment?.requirements?.length || 0) > 0 ? (
                <div className="p-4 bg-indigo-950/40 rounded-2xl border border-indigo-800/60 text-xs space-y-3">
                  <div className="flex items-center gap-2 text-indigo-300 font-bold">
                    <Package className="w-4 h-4 text-indigo-400" />
                    <span>Customer Requirements ({(requirements || shipment?.requirements)?.length} Products)</span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    These items are captured as Stage 1 purchase requirements before vendor allocations and final calculations:
                  </p>
                  <div className="space-y-1.5 max-h-60 overflow-y-auto custom-scrollbar">
                    {(requirements || shipment?.requirements || []).map(r => (
                      <div key={r.id} className="flex justify-between items-center p-2.5 bg-slate-900/90 rounded-xl border border-slate-800 font-mono text-[11px]">
                        <div>
                          <span className="text-white font-bold block">{r.product_name}</span>
                          <span className="text-slate-500 text-[10px]">HSN: {r.hsn_code || '-'}</span>
                        </div>
                        <span className="text-indigo-300 font-bold bg-indigo-950/80 px-2 py-0.5 rounded border border-indigo-800/50">
                          {r.required_quantity} {r.unit}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="p-8 text-center text-slate-500 text-xs bg-slate-950 rounded-2xl border border-slate-800">
                  No items added to this shipment yet.
                </div>
              )
            ) : (
              <div className="space-y-2.5">
                {calculations.productSummaries.map(p => (
                  <div
                    key={p.id}
                    className="bg-slate-950 border border-slate-800 rounded-2xl p-3.5 text-xs space-y-2.5 hover:border-slate-700 transition-colors"
                  >
                    <div className="flex justify-between items-start">
                      <div>
                        <h5 className="font-extrabold text-white text-xs leading-snug">
                          {p.name}
                        </h5>
                        <span className="text-[10px] font-mono text-indigo-300 bg-indigo-950 px-2 py-0.5 rounded border border-indigo-800/60 inline-block mt-1">
                          HSN: {p.hsn}
                        </span>
                      </div>
                      <span className="font-mono font-black text-emerald-400 text-xs shrink-0">
                        LKR {fmt(p.dutyLkr, 0)}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px] bg-slate-900 p-2.5 rounded-xl border border-slate-800/80 font-mono">
                      <div>
                        <span className="text-slate-400 block text-[9px] uppercase font-semibold">Qty & Weight</span>
                        <span className="text-slate-100 font-bold">{p.qty} {p.unit} ({fmt(p.weightKg, 1)} kg)</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[9px] uppercase font-semibold">Duty / KG</span>
                        <span className="text-emerald-400 font-bold">LKR {fmt(p.dutyPerKg, 2)}/kg</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[9px] uppercase font-semibold">Duty / Unit</span>
                        <span className="text-amber-300 font-bold">LKR {fmt(p.dutyPerUnit, 2)}/unit</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[9px] uppercase font-semibold">Est. Profit</span>
                        <span className="text-emerald-300 font-bold">LKR {fmt(p.profitLkr, 0)}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 4: EXCHANGE RATES SIMULATOR */}
        {activeTab === 'rates' && (
          <div className="space-y-4 animate-in fade-in duration-200">
            <div className="bg-slate-950 rounded-2xl p-4 border border-slate-800 space-y-4">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-indigo-400 flex items-center gap-1.5 border-b border-slate-800 pb-2.5">
                <Sliders className="w-3.5 h-3.5" />
                <span>Live FX Rate Simulator</span>
              </h4>

              <div className="space-y-3.5 text-xs font-medium">
                <div>
                  <label className="block text-slate-300 mb-1 font-semibold">USD Rate (LKR)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={usdRateSim}
                    onChange={e => setUsdRateSim(parseFloat(e.target.value) || 332.95)}
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-slate-100 font-mono font-bold text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                <div>
                  <label className="block text-slate-300 mb-1 font-semibold">LKR / INR Conversion Rate</label>
                  <input
                    type="number"
                    step="0.01"
                    value={lkrInrRateSim}
                    onChange={e => setLkrInrRateSim(parseFloat(e.target.value) || 3.58)}
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-slate-100 font-mono font-bold text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                {onUpdateRates && (
                  <button
                    onClick={() => onUpdateRates(usdRateSim, lkrInrRateSim)}
                    className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-extrabold text-xs shadow-md transition-colors cursor-pointer"
                  >
                    Apply Rates to Shipment
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

      </div>

      {/* Persistent Bottom Status Bar */}
      <div className="p-3 bg-slate-950 border-t border-slate-800 flex items-center justify-between text-[11px] font-mono text-slate-400 shrink-0">
        <span className="flex items-center gap-1.5 font-medium">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
          <span>Auto-Calculated Report</span>
        </span>
        <span className="text-slate-200 font-bold">
          1 INR = {fmt(lkrInrRateSim, 2)} LKR
        </span>
      </div>

    </aside>
  );
};
