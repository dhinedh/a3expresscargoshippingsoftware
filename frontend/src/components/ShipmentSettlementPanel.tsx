import React, { useState, useEffect, useMemo } from 'react';
import axios from 'axios';
import {
  CheckCircle2,
  ClipboardCheck,
  DollarSign,
  Download,
  FileCheck2,
  PackageCheck,
  Plus,
  TrendingUp,
  Upload,
} from 'lucide-react';
import { toast } from '../utils/toast';

type StageKey = 'audit' | 'delivery' | 'settlement' | 'ebrc';

interface ShipmentSettlementPanelProps {
  shipmentId: number;
  forcedStage?: StageKey;
  defaultQuotedTotalLkr?: number;
  predictedDutyLkr?: number;
  predictedClearingLkr?: number;
  underValuedPct?: number;
  exchangeRate?: number;
  items?: any[];
  onStageChange?: (stage: StageKey) => void;
}

interface DeliveryRowState {
  shortQty: number;
  discountPerUnit: number;
  reason: string;
}

export const ShipmentSettlementPanel: React.FC<ShipmentSettlementPanelProps> = ({
  shipmentId,
  forcedStage,
  defaultQuotedTotalLkr = 0,
  predictedDutyLkr = 0,
  predictedClearingLkr = 0,
  underValuedPct = 30,
  exchangeRate: defaultRate = 3.61,
  items = [],
  onStageChange,
}) => {
  const [internalStage, setInternalStage] = useState<StageKey>(forcedStage || 'audit');
  const activeStage = forcedStage || internalStage;
  const goToStage = (stage: StageKey) => {
    setInternalStage(stage);
    onStageChange?.(stage);
  };

  // Shared backend data
  const [settlements, setSettlements] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [promoting, setPromoting] = useState(false);

  // Stage 1A: Incremental Duty Log
  const [dutyDate, setDutyDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [dutyCategory, setDutyCategory] = useState<string>('Duty Advance');
  const [dutyPaidBy, setDutyPaidBy] = useState<'Us' | 'Customer'>('Us');
  const [dutyAmount, setDutyAmount] = useState<number>(0);
  const [dutyNotes, setDutyNotes] = useState<string>('');

  // Stage 1B: Clearing Expenses Log
  const [clearDate, setClearDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [clearCategory, setClearCategory] = useState<string>('Clearing Agent (N & Brothers)');
  const [clearAmount, setClearAmount] = useState<number>(0);
  const [clearNotes, setClearNotes] = useState<string>('');

  // Stage 2: Delivery (Shortage & Discount per product)
  const [deliveryEdits, setDeliveryEdits] = useState<Record<number, DeliveryRowState>>({});

  // Stage 3: Settlement
  const [settlementDate, setSettlementDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [currency, setCurrency] = useState<string>('LKR');
  const [exchangeRate, setExchangeRate] = useState<number>(Number((defaultRate || 3.61).toFixed(4)));
  const [foreignAmount, setForeignAmount] = useState<number>(0);
  const [channel, setChannel] = useState<string>('White (Direct)');
  const [description, setDescription] = useState<string>('');
  const [ttLossLkr, setTtLossLkr] = useState<number>(0);
  const [saving, setSaving] = useState(false);

  // Stage 4: EBRC & Close
  const [ebrcRemittanceId, setEbrcRemittanceId] = useState<string>('');
  const [ebrcLetterheadName, setEbrcLetterheadName] = useState<string>('');
  const [ebrcClosed, setEbrcClosed] = useState<boolean>(false);
  const stageStateLoaded = React.useRef(false);

  const baseUrl = import.meta.env.VITE_API_BASE_URL || '';

  useEffect(() => {
    axios
      .get(`${baseUrl}/api/v1/shipments/${shipmentId}/stage-state`)
      .then((res) => {
        const st = res.data?.state;
        if (st && typeof st === 'object') {
          if (st.deliveryEdits) setDeliveryEdits(st.deliveryEdits);
          if (st.ebrcRemittanceId) setEbrcRemittanceId(st.ebrcRemittanceId);
          if (st.ebrcLetterheadName) setEbrcLetterheadName(st.ebrcLetterheadName);
          if (typeof st.ebrcClosed === 'boolean') setEbrcClosed(st.ebrcClosed);
        }
        stageStateLoaded.current = true;
      })
      .catch(() => {
        stageStateLoaded.current = true;
      });
  }, [shipmentId]);

  useEffect(() => {
    if (!stageStateLoaded.current) return;
    const timer = setTimeout(() => {
      axios
        .put(`${baseUrl}/api/v1/shipments/${shipmentId}/stage-state`, {
          state: { deliveryEdits, ebrcRemittanceId, ebrcLetterheadName, ebrcClosed },
        })
        .catch(() => {});
    }, 400);
    return () => clearTimeout(timer);
  }, [deliveryEdits, ebrcRemittanceId, ebrcLetterheadName, ebrcClosed, shipmentId]);

  const loadSettlements = async () => {
    try {
      const [sRes, eRes] = await Promise.all([
        axios.get(`${baseUrl}/api/v1/shipments/${shipmentId}/settlements`),
        axios.get(`${baseUrl}/api/v1/shipments/${shipmentId}/clearing-expenses`),
      ]);
      setSettlements(sRes.data?.settlements || []);
      setExpenses(eRes.data?.expenses || []);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    loadSettlements();
  }, [shipmentId]);

  const dutyCategories = ['Duty Advance', 'Duty Assessment', 'RTF Fine', 'Other Duty'];
  const dutyEntries = useMemo(
    () =>
      expenses.filter(
        (ex) =>
          dutyCategories.includes(ex.category) ||
          String(ex.category || '').toLowerCase().includes('duty') ||
          String(ex.category || '').toLowerCase().includes('rtf')
      ),
    [expenses]
  );
  const clearingEntries = useMemo(
    () => expenses.filter((ex) => !dutyEntries.includes(ex)),
    [expenses, dutyEntries]
  );

  const totalDutyLogged = dutyEntries.reduce((s, x) => s + Number(x.amount_lkr || 0), 0);
  const totalClearingLogged = clearingEntries.reduce((s, x) => s + Number(x.amount_lkr || 0), 0);

  const handleAddDuty = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await axios.post(`${baseUrl}/api/v1/shipments/${shipmentId}/clearing-expenses`, {
        expense_date: dutyDate,
        category: dutyCategory,
        amount_lkr: dutyAmount,
        notes: `[Paid by: ${dutyPaidBy}] ${dutyNotes}`.trim(),
      });
      toast.success('Duty entry logged');
      setDutyAmount(0);
      setDutyNotes('');
      await loadSettlements();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to log duty');
    }
  };

  const handleAddClearing = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await axios.post(`${baseUrl}/api/v1/shipments/${shipmentId}/clearing-expenses`, {
        expense_date: clearDate,
        category: clearCategory,
        amount_lkr: clearAmount,
        notes: clearNotes,
      });
      toast.success('Clearing expense logged');
      setClearAmount(0);
      setClearNotes('');
      await loadSettlements();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to log clearing expense');
    }
  };

  const handlePromoteToDelivery = async () => {
    setPromoting(true);
    try {
      await axios.post(`${baseUrl}/api/v1/shipments/${shipmentId}/promote-delivery`);
      toast.success('Promoted to Delivery stage');
      goToStage('delivery');
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to promote');
    } finally {
      setPromoting(false);
    }
  };

  // Delivery calculations
  const deliverySummary = useMemo(() => {
    let totalQuoted = 0;
    let totalShortage = 0;
    let totalDiscount = 0;
    items.forEach((it, idx) => {
      const id = it.id ?? idx;
      const qty = Number(it.total_units || it.quantity || 0);
      const unitPrice = Number(
        it.final_quotation_price ||
          it.selling_price_lkr ||
          it.unit_price_lkr ||
          it.final_price_lkr ||
          it.quoted_price_lkr ||
          (Number(it.unit_price_inr || it.price_inr || 0) * (defaultRate || 3.61)) ||
          0
      );
      const row = deliveryEdits[id] || { shortQty: 0, discountPerUnit: 0, reason: '' };
      totalQuoted += qty * unitPrice;
      totalShortage += row.shortQty * unitPrice;
      totalDiscount += Math.max(0, qty - row.shortQty) * row.discountPerUnit;
    });
    if (totalQuoted === 0 && defaultQuotedTotalLkr > 0) {
      totalQuoted = defaultQuotedTotalLkr;
    }
    const netToBeSettled = Math.max(0, totalQuoted - totalShortage - totalDiscount);
    return { totalQuoted, totalShortage, totalDiscount, netToBeSettled };
  }, [items, deliveryEdits, defaultQuotedTotalLkr]);

  // Settlement auto-calculations
  const nextSettlementNo = String(settlements.length + 1);
  const autoInrEquivalent = useMemo(() => {
    if (!foreignAmount || !exchangeRate) return 0;
    return currency === 'LKR' ? foreignAmount / exchangeRate : foreignAmount * exchangeRate;
  }, [foreignAmount, exchangeRate, currency]);

  const pnlSummary = useMemo(() => {
    const rate = defaultRate || 3.61;
    let totalPurchaseInr = 0;
    let totalGstInr = 0;
    items.forEach((it) => {
      const qty = Number(it.total_units || it.quantity || 0);
      const unitInr = Number(
        it.purchase_price_inr ||
          it.vendor_price_inr ||
          it.cost_price_inr ||
          it.unit_price_inr ||
          it.price_inr ||
          0
      );
      const gstPct = Number(it.gst_pct || it.gst_rate || it.gst_percentage || 0);
      const base = qty * unitInr;
      totalPurchaseInr += base;
      totalGstInr += Number(it.gst_amount_inr || 0) || base * (gstPct / 100);
    });
    const grossQuotedInr = rate > 0 ? deliverySummary.totalQuoted / rate : 0;
    const shortageDiscountInr = rate > 0 ? (deliverySummary.totalShortage + deliverySummary.totalDiscount) / rate : 0;
    const netReceivableInr = rate > 0 ? deliverySummary.netToBeSettled / rate : 0;
    const totalSettledInr = settlements.reduce((acc, s) => acc + Number(s.amount_inr || 0), 0);
    const pendingReceivableInr = Math.max(0, netReceivableInr - totalSettledInr);

    const dutyLkr = expenses
      .filter((e) => String(e.expense_type || '').toUpperCase().includes('DUTY'))
      .reduce((acc, e) => acc + Number(e.amount_lkr || 0), 0);
    const clearingLkr = expenses
      .filter((e) => !String(e.expense_type || '').toUpperCase().includes('DUTY'))
      .reduce((acc, e) => acc + Number(e.amount_lkr || 0), 0);
    const dutyInr = rate > 0 ? dutyLkr / rate : 0;
    const clearingInr = rate > 0 ? clearingLkr / rate : 0;
    const dutyClearingInr = dutyInr + clearingInr;
    const totalTtLossLkr = settlements.reduce((acc, s) => acc + Number(s.tt_loss_lkr || 0), 0);
    const ttLossInr = rate > 0 ? totalTtLossLkr / rate : 0;

    const effectiveRevenueInr = totalSettledInr > 0 ? totalSettledInr : netReceivableInr;
    const grossProfitInr = effectiveRevenueInr - totalPurchaseInr - totalGstInr;
    const grossMarginPct = effectiveRevenueInr > 0 ? (grossProfitInr / effectiveRevenueInr) * 100 : 0;
    const netProfitInr = grossProfitInr - dutyClearingInr - ttLossInr;
    const netMarginPct = effectiveRevenueInr > 0 ? (netProfitInr / effectiveRevenueInr) * 100 : 0;

    return {
      grossQuotedInr,
      shortageDiscountInr,
      netReceivableInr,
      totalSettledInr,
      pendingReceivableInr,
      totalPurchaseInr,
      totalGstInr,
      dutyInr,
      clearingInr,
      dutyClearingInr,
      ttLossInr,
      effectiveRevenueInr,
      grossProfitInr,
      grossMarginPct,
      netProfitInr,
      netMarginPct,
    };
  }, [items, expenses, settlements, defaultRate, deliverySummary]);

  const handleDownloadPnl = () => {
    const fmt = (n: number) => `₹ ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const html = `<!DOCTYPE html><html><head><title>Shipment P&L - #${shipmentId}</title>
      <style>body{font-family:Arial,sans-serif;padding:32px;color:#0f172a}h1{font-size:20px;margin-bottom:4px}p{color:#475569;font-size:12px;margin-top:0}table{width:100%;border-collapse:collapse;margin-top:16px}th,td{padding:8px 12px;border-bottom:1px solid #e2e8f0;font-size:13px}th{text-align:left;background:#f8fafc}td.num{text-align:right;font-family:monospace}tr.sec td{background:#f1f5f9;font-weight:bold;font-size:11px;text-transform:uppercase;color:#475569}tr.total td{font-weight:bold;font-size:15px;border-top:2px solid #0f172a;background:#f8fafc}</style>
      </head><body>
      <h1>Shipment Profit &amp; Loss (P&amp;L) Statement</h1>
      <p>Shipment ID: #${shipmentId} · Generated: ${new Date().toLocaleDateString('en-IN')} · Base Currency: INR (1 INR = ${(defaultRate || 3.61).toFixed(2)} LKR)</p>
      <table>
        <thead><tr><th>Particulars</th><th style="text-align:right">Amount (INR)</th></tr></thead>
        <tbody>
          <tr class="sec"><td colspan="2">1. Revenue &amp; Collections</td></tr>
          <tr><td>Gross Quoted / Invoiced Value</td><td class="num">${fmt(pnlSummary.grossQuotedInr)}</td></tr>
          <tr><td>Less: Delivery Shortages &amp; Discounts</td><td class="num">- ${fmt(pnlSummary.shortageDiscountInr)}</td></tr>
          <tr><td><strong>Net Receivable Revenue</strong></td><td class="num"><strong>${fmt(pnlSummary.netReceivableInr)}</strong></td></tr>
          <tr><td>Actual Settled Revenue (Inward Remittance)</td><td class="num">${fmt(pnlSummary.totalSettledInr)}</td></tr>
          <tr><td>Pending / Unsettled Balance</td><td class="num">${fmt(pnlSummary.pendingReceivableInr)}</td></tr>
          <tr class="sec"><td colspan="2">2. Direct Purchase &amp; GST Costs (COGS)</td></tr>
          <tr><td>Vendor Purchase Cost (${items.length} items)</td><td class="num">- ${fmt(pnlSummary.totalPurchaseInr)}</td></tr>
          <tr><td>Additional GST Charges</td><td class="num">- ${fmt(pnlSummary.totalGstInr)}</td></tr>
          <tr><td><strong>Gross Profit (${pnlSummary.grossMarginPct.toFixed(1)}%)</strong></td><td class="num"><strong>${fmt(pnlSummary.grossProfitInr)}</strong></td></tr>
          <tr class="sec"><td colspan="2">3. Logistics, Customs &amp; FX Adjustments</td></tr>
          <tr><td>Sri Lanka Customs Duty (INR Eqv.)</td><td class="num">- ${fmt(pnlSummary.dutyInr)}</td></tr>
          <tr><td>Clearing Agent &amp; Port Charges (INR Eqv.)</td><td class="num">- ${fmt(pnlSummary.clearingInr)}</td></tr>
          <tr><td>TT / Bank Charges &amp; FX Loss (INR Eqv.)</td><td class="num">- ${fmt(pnlSummary.ttLossInr)}</td></tr>
          <tr class="total"><td>Net Profit / (Loss) (${pnlSummary.netMarginPct.toFixed(1)}%)</td><td class="num" style="color:${pnlSummary.netProfitInr >= 0 ? '#059669' : '#e11d48'}">${fmt(pnlSummary.netProfitInr)}</td></tr>
        </tbody>
      </table>
      <script>window.onload=()=>window.print();</script>
      </body></html>`;
    const win = window.open('', '_blank');
    if (win) {
      win.document.write(html);
      win.document.close();
    }
  };

  const handleSaveSettlement = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await axios.post(`${baseUrl}/api/v1/shipments/${shipmentId}/settlements`, {
        settlement_no: nextSettlementNo,
        settlement_date: settlementDate,
        exchange_rate: exchangeRate,
        amount_lkr: currency === 'LKR' ? foreignAmount : 0,
        amount_inr: Number(autoInrEquivalent.toFixed(2)),
        received_from: description,
        quoted_total_lkr: deliverySummary.netToBeSettled,
        actual_cost_lkr: totalClearingLogged,
        actual_duty_lkr: totalDutyLogged,
        shortage_discount_lkr: deliverySummary.totalShortage + deliverySummary.totalDiscount,
        tt_loss_lkr: ttLossLkr,
        settlement_channel: channel,
        notes: `${currency} ${foreignAmount} @ ${exchangeRate}${description ? ` - ${description}` : ''}`,
      });
      toast.success(`Settlement #${nextSettlementNo} recorded`);
      setForeignAmount(0);
      setDescription('');
      setTtLossLkr(0);
      await loadSettlements();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to save settlement');
    } finally {
      setSaving(false);
    }
  };

  // EBRC calculations
  const totalSettledLkr = settlements.reduce((s, x) => s + Number(x.amount_lkr || 0), 0);
  const whiteDirectAmount = (deliverySummary.netToBeSettled * underValuedPct) / 100;
  const remainingInformalAmount = Math.max(0, deliverySummary.netToBeSettled - whiteDirectAmount);

  const stages: { key: StageKey; label: string; icon: React.ReactNode }[] = [
    { key: 'audit', label: '1. Audit (Duty & Clearing)', icon: <ClipboardCheck className="w-3.5 h-3.5" /> },
    { key: 'delivery', label: '2. Delivery (Shortage & Discount)', icon: <PackageCheck className="w-3.5 h-3.5" /> },
    { key: 'settlement', label: '3. Settlement (TT & Currency)', icon: <DollarSign className="w-3.5 h-3.5" /> },
    { key: 'ebrc', label: '4. Settled → EBRC → Close', icon: <FileCheck2 className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-5">
      {/* Stage Switcher (hidden when controlled by top-level shipment stage) */}
      {!forcedStage && (
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {stages.map((st) => {
          const active = activeStage === st.key;
          return (
            <button
              key={st.key}
              type="button"
              onClick={() => setActiveStage(st.key)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                active
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {st.icon}
              <span>{st.label}</span>
            </button>
          );
        })}
      </div>
      )}

      {/* STAGE 1: AUDIT */}
      {activeStage === 'audit' && (
        <div className="space-y-6">
          {/* 1A. Incremental Duty Log */}
          <div className="space-y-3 border-b border-slate-200 pb-5">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">1A. Incremental Duty Log</h3>
                <p className="text-xs text-slate-500">
                  Predicted Duty: <strong className="text-slate-700">LKR {predictedDutyLkr.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
                  {' · '}
                  Actual Logged: <strong className="text-blue-700">LKR {totalDutyLogged.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={handlePromoteToDelivery}
                disabled={promoting}
                className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
              >
                {promoting ? 'Promoting...' : 'Promote to Delivery →'}
              </button>
            </div>

            <form onSubmit={handleAddDuty} className="grid grid-cols-1 sm:grid-cols-6 gap-2 items-end text-xs">
              <input type="date" value={dutyDate} onChange={(e) => setDutyDate(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-lg" required />
              <input
                type="text"
                list="duty-categories-list"
                value={dutyCategory}
                onChange={(e) => setDutyCategory(e.target.value)}
                placeholder="Duty category..."
                className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                required
              />
              <datalist id="duty-categories-list">
                <option value="Duty Advance" />
                <option value="Duty Assessment" />
                <option value="RTF Fine" />
                <option value="Other Duty" />
              </datalist>
              <select value={dutyPaidBy} onChange={(e) => setDutyPaidBy(e.target.value as 'Us' | 'Customer')} className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white">
                <option value="Us">Paid by Us</option>
                <option value="Customer">Paid by Customer</option>
              </select>
              <input type="number" step="0.01" placeholder="Amount (LKR)" value={dutyAmount || ''} onChange={(e) => setDutyAmount(parseFloat(e.target.value) || 0)} className="px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-right" required />
              <input type="text" placeholder="Reason / Note" value={dutyNotes} onChange={(e) => setDutyNotes(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-lg" />
              <button type="submit" className="px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-lg cursor-pointer flex items-center justify-center gap-1">
                <Plus className="w-3.5 h-3.5" /> Add Duty
              </button>
            </form>

            {dutyEntries.length > 0 && (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Category</th>
                      <th className="py-2 px-3">Note</th>
                      <th className="py-2 px-3 text-right">Amount (LKR)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {dutyEntries.map((ex) => (
                      <tr key={ex.id}>
                        <td className="py-1.5 px-3 font-mono">{ex.expense_date}</td>
                        <td className="py-1.5 px-3 font-semibold">{ex.category}</td>
                        <td className="py-1.5 px-3 text-slate-600">{ex.notes || '-'}</td>
                        <td className="py-1.5 px-3 text-right font-mono font-bold">{Number(ex.amount_lkr || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 1B. Clearing Expenses Log */}
          <div className="space-y-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">1B. Clearing Expenses Log</h3>
              <p className="text-xs text-slate-500">
                Predicted Clearing: <strong className="text-slate-700">LKR {predictedClearingLkr.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
                {' · '}
                Actual Logged: <strong className="text-emerald-700">LKR {totalClearingLogged.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
              </p>
            </div>

            <form onSubmit={handleAddClearing} className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-end text-xs">
              <input type="date" value={clearDate} onChange={(e) => setClearDate(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-lg" required />
              <input
                type="text"
                list="clearing-categories-list"
                value={clearCategory}
                onChange={(e) => setClearCategory(e.target.value)}
                placeholder="Clearing category..."
                className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                required
              />
              <datalist id="clearing-categories-list">
                <option value="Clearing Agent (N & Brothers)" />
                <option value="Port / Demurrage" />
                <option value="Transport / Unloading" />
                <option value="Other Clearing Expense" />
              </datalist>
              <input type="number" step="0.01" placeholder="Amount (LKR)" value={clearAmount || ''} onChange={(e) => setClearAmount(parseFloat(e.target.value) || 0)} className="px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-right" required />
              <input type="text" placeholder="Bill Ref / Note" value={clearNotes} onChange={(e) => setClearNotes(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-lg" />
              <button type="submit" className="px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-lg cursor-pointer flex items-center justify-center gap-1">
                <Plus className="w-3.5 h-3.5" /> Add Clearing
              </button>
            </form>

            {clearingEntries.length > 0 && (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Category</th>
                      <th className="py-2 px-3">Bill Ref / Note</th>
                      <th className="py-2 px-3 text-right">Amount (LKR)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {clearingEntries.map((ex) => (
                      <tr key={ex.id}>
                        <td className="py-1.5 px-3 font-mono">{ex.expense_date}</td>
                        <td className="py-1.5 px-3 font-semibold">{ex.category}</td>
                        <td className="py-1.5 px-3 text-slate-600">{ex.notes || '-'}</td>
                        <td className="py-1.5 px-3 text-right font-mono font-bold">{Number(ex.amount_lkr || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* STAGE 2: DELIVERY (SHORTAGE & DISCOUNT) */}
      {activeStage === 'delivery' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Step 6: Delivery — Product Shortage &amp; Discount</h3>
              <p className="text-xs text-slate-500">Enter short quantities and per-unit discounts (LKR) to calculate the final Net To Be Settled amount.</p>
            </div>
            <button
              type="button"
              onClick={() => goToStage('settlement')}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg cursor-pointer"
            >
              Proceed to Settlement →
            </button>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                  <th className="py-2 px-3">Product</th>
                  <th className="py-2 px-3 text-right">Qty</th>
                  <th className="py-2 px-3 text-right">Unit Price (LKR)</th>
                  <th className="py-2 px-3 text-right">Short Qty</th>
                  <th className="py-2 px-3 text-right">Short Amt (LKR)</th>
                  <th className="py-2 px-3 text-right">Discount / Unit</th>
                  <th className="py-2 px-3">Reason</th>
                  <th className="py-2 px-3 text-right">To Be Settled (LKR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-4 text-center text-slate-400">No items in this shipment yet.</td>
                  </tr>
                ) : (
                  items.map((it, idx) => {
                    const id = it.id ?? idx;
                    const qty = Number(it.total_units || it.quantity || 0);
                    const unitPrice = Number(
                      it.final_quotation_price ||
                        it.selling_price_lkr ||
                        it.unit_price_lkr ||
                        it.final_price_lkr ||
                        it.quoted_price_lkr ||
                        (Number(it.unit_price_inr || it.price_inr || 0) * (defaultRate || 3.61)) ||
                        0
                    );
                    const row = deliveryEdits[id] || { shortQty: 0, discountPerUnit: 0, reason: '' };
                    const shortAmt = row.shortQty * unitPrice;
                    const discAmt = Math.max(0, qty - row.shortQty) * row.discountPerUnit;
                    const rowSettled = Math.max(0, qty * unitPrice - shortAmt - discAmt);

                    const updateRow = (patch: Partial<DeliveryRowState>) => {
                      setDeliveryEdits((prev) => ({
                        ...prev,
                        [id]: { ...row, ...patch },
                      }));
                    };

                    return (
                      <tr key={id}>
                        <td className="py-1.5 px-3 font-semibold text-slate-800">{it.product_name || it.name || `Item #${idx + 1}`}</td>
                        <td className="py-1.5 px-3 text-right font-mono">{qty}</td>
                        <td className="py-1.5 px-3 text-right font-mono">{unitPrice.toFixed(2)}</td>
                        <td className="py-1.5 px-3 text-right">
                          <input
                            type="number"
                            min={0}
                            max={qty}
                            value={row.shortQty || ''}
                            onChange={(e) => updateRow({ shortQty: parseFloat(e.target.value) || 0 })}
                            className="w-20 px-2 py-1 border border-slate-300 rounded text-right font-mono"
                          />
                        </td>
                        <td className="py-1.5 px-3 text-right font-mono text-rose-600">{shortAmt.toFixed(2)}</td>
                        <td className="py-1.5 px-3 text-right">
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={row.discountPerUnit || ''}
                            onChange={(e) => updateRow({ discountPerUnit: parseFloat(e.target.value) || 0 })}
                            className="w-20 px-2 py-1 border border-slate-300 rounded text-right font-mono"
                          />
                        </td>
                        <td className="py-1.5 px-3">
                          <input
                            type="text"
                            placeholder="Reason..."
                            value={row.reason}
                            onChange={(e) => updateRow({ reason: e.target.value })}
                            className="w-32 px-2 py-1 border border-slate-300 rounded"
                          />
                        </td>
                        <td className="py-1.5 px-3 text-right font-mono font-bold text-slate-900">{rowSettled.toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs">
            <div>
              <span className="text-slate-500 block">Quoted Total</span>
              <strong className="font-mono text-slate-900">LKR {deliverySummary.totalQuoted.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
            </div>
            <div>
              <span className="text-slate-500 block">Total Shortages</span>
              <strong className="font-mono text-rose-600">- LKR {deliverySummary.totalShortage.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
            </div>
            <div>
              <span className="text-slate-500 block">Total Discounts</span>
              <strong className="font-mono text-amber-600">- LKR {deliverySummary.totalDiscount.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
            </div>
            <div>
              <span className="text-slate-500 block">Net To Be Settled</span>
              <strong className="font-mono text-emerald-700 text-sm">LKR {deliverySummary.netToBeSettled.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
            </div>
          </div>
        </div>
      )}

      {/* STAGE 3: SETTLEMENT */}
      {activeStage === 'settlement' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-600" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">Step 7: Settlement (TT &amp; Foreign Currency)</h3>
                <p className="text-xs text-slate-500">
                  To Be Settled: <strong>LKR {deliverySummary.netToBeSettled.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
                  {' · '}
                  Settled So Far: <strong className="text-emerald-700">LKR {totalSettledLkr.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveStage('ebrc')}
              className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg cursor-pointer"
            >
              Mark as Settled → EBRC
            </button>
          </div>

          <form onSubmit={handleSaveSettlement} className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Date</label>
              <input type="date" value={settlementDate} onChange={(e) => setSettlementDate(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg" required />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Foreign Currency</label>
              <select value={currency} onChange={(e) => setCurrency(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white">
                <option value="LKR">LKR (Sri Lankan Rupee)</option>
                <option value="USD">USD (US Dollar)</option>
                <option value="SGD">SGD (Singapore Dollar)</option>
                <option value="EUR">EUR (Euro)</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Rate ({currency}/INR)</label>
              <input type="number" step="0.0001" value={exchangeRate} onChange={(e) => setExchangeRate(parseFloat(e.target.value) || 0)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-right" />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Amount ({currency})</label>
              <input type="number" step="0.01" value={foreignAmount || ''} onChange={(e) => setForeignAmount(parseFloat(e.target.value) || 0)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-right" required />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">INR Equivalent (Auto)</label>
              <input type="text" value={`₹ ${autoInrEquivalent.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`} readOnly className="w-full px-2.5 py-1.5 border border-slate-200 bg-slate-50 rounded-lg font-mono text-right text-slate-700" />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Channel</label>
              <input
                type="text"
                list="settlement-channel-list"
                value={channel}
                onChange={(e) => setChannel(e.target.value)}
                placeholder="White / Singapore / Hundial..."
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
              />
              <datalist id="settlement-channel-list">
                <option value="White (Direct)" />
                <option value="Singapore" />
                <option value="Indonesia" />
                <option value="Hundial (Cash)" />
              </datalist>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Description</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional note / details..."
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">TT Loss (LKR)</label>
              <input type="number" step="0.01" value={ttLossLkr || ''} onChange={(e) => setTtLossLkr(parseFloat(e.target.value) || 0)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-right" />
            </div>
            <div className="sm:col-span-4 flex justify-end">
              <button type="submit" disabled={saving} className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg cursor-pointer disabled:opacity-50">
                {saving ? 'Saving...' : '+ Record Settlement'}
              </button>
            </div>
          </form>

          {settlements.length > 0 && (
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                    <th className="py-2 px-3">#</th>
                    <th className="py-2 px-3">Date</th>
                    <th className="py-2 px-3">Channel</th>
                    <th className="py-2 px-3">Description</th>
                    <th className="py-2 px-3 text-right">Amount (LKR)</th>
                    <th className="py-2 px-3 text-right">Rate</th>
                    <th className="py-2 px-3 text-right">INR Equivalent</th>
                    <th className="py-2 px-3 text-right">TT Loss (LKR)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {settlements.map((s) => (
                    <tr key={s.id}>
                      <td className="py-1.5 px-3 font-mono">{s.settlement_no}</td>
                      <td className="py-1.5 px-3 font-mono">{s.settlement_date}</td>
                      <td className="py-1.5 px-3 font-semibold">{s.settlement_channel || s.received_from}</td>
                      <td className="py-1.5 px-3 text-slate-600">{s.notes || '-'}</td>
                      <td className="py-1.5 px-3 text-right font-mono">{Number(s.amount_lkr || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                      <td className="py-1.5 px-3 text-right font-mono">{s.exchange_rate}</td>
                      <td className="py-1.5 px-3 text-right font-mono font-bold">₹ {Number(s.amount_inr || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                      <td className="py-1.5 px-3 text-right font-mono text-rose-600">{Number(s.tt_loss_lkr || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {/* Shipment P&L Summary (INR) */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wide">Shipment Profit &amp; Loss (P&amp;L — INR)</h4>
                <p className="text-[11px] text-slate-500">Auto-calculated from Purchases, GST, Duty/Clearing, TT Loss &amp; Settled Revenue.</p>
              </div>
              <button
                type="button"
                onClick={handleDownloadPnl}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-lg cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download P&amp;L (PDF)</span>
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                <span className="text-[10px] text-slate-500 block">Net Receivable (INR)</span>
                <strong className="font-mono text-slate-900">₹ {pnlSummary.netReceivableInr.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
              </div>
              <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                <span className="text-[10px] text-slate-500 block">Settled Revenue</span>
                <strong className="font-mono text-emerald-700">₹ {pnlSummary.totalSettledInr.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
              </div>
              <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                <span className="text-[10px] text-slate-500 block">Pending Balance</span>
                <strong className="font-mono text-amber-700">₹ {pnlSummary.pendingReceivableInr.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
              </div>
              <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                <span className="text-[10px] text-slate-500 block">Purchase Cost ({items.length})</span>
                <strong className="font-mono text-slate-700">₹ {pnlSummary.totalPurchaseInr.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
              </div>
              <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                <span className="text-[10px] text-slate-500 block">GST Charges</span>
                <strong className="font-mono text-slate-700">₹ {pnlSummary.totalGstInr.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
              </div>
              <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                <span className="text-[10px] text-slate-500 block">Duty &amp; Clearing</span>
                <strong className="font-mono text-slate-700">₹ {pnlSummary.dutyClearingInr.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
              </div>
              <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                <span className="text-[10px] text-slate-500 block">TT / FX Loss</span>
                <strong className="font-mono text-rose-600">₹ {pnlSummary.ttLossInr.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
              </div>
              <div className={`p-2.5 rounded-lg border ${pnlSummary.netProfitInr >= 0 ? 'bg-emerald-50 border-emerald-200' : 'bg-rose-50 border-rose-200'}`}>
                <span className="text-[10px] text-slate-600 block">Net Profit ({pnlSummary.netMarginPct.toFixed(1)}%)</span>
                <strong className={`font-mono ${pnlSummary.netProfitInr >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  ₹ {pnlSummary.netProfitInr.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </strong>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STAGE 4: EBRC & CLOSE */}
      {activeStage === 'ebrc' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Step 8: Settled → EBRC → Close</h3>
              <p className="text-xs text-slate-500">Track White (Under-Valued) inward remittance vs. remaining settlement and attach EBRC letterhead.</p>
            </div>
            {ebrcClosed && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold">
                <CheckCircle2 className="w-3.5 h-3.5" /> Shipment Closed
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
              <span className="text-slate-500 block">White / Direct (Under-Valued {underValuedPct}%)</span>
              <strong className="font-mono text-slate-900 text-sm">LKR {whiteDirectAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
            </div>
            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50">
              <span className="text-slate-500 block">Remaining (Singapore / Indonesia / Other)</span>
              <strong className="font-mono text-indigo-700 text-sm">LKR {remainingInformalAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs items-end">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Bank Remittance / HDFC ID</label>
              <input
                type="text"
                placeholder="e.g. HDFC-EBRC-2026-001"
                value={ebrcRemittanceId}
                onChange={(e) => setEbrcRemittanceId(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Company Letterhead (PDF/Image)</label>
              <label className="flex items-center gap-2 px-3 py-1.5 border border-dashed border-slate-300 rounded-lg cursor-pointer hover:bg-slate-50">
                <Upload className="w-3.5 h-3.5 text-slate-500" />
                <span className="truncate text-slate-600">{ebrcLetterheadName || 'Upload Letterhead...'}</span>
                <input
                  type="file"
                  className="hidden"
                  onChange={(e) => setEbrcLetterheadName(e.target.files?.[0]?.name || '')}
                />
              </label>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    await axios.put(`${baseUrl}/api/v1/shipments/${shipmentId}/stage-state`, {
                      state: { deliveryEdits, ebrcRemittanceId, ebrcLetterheadName, ebrcClosed },
                    });
                    toast.success('EBRC details saved');
                  } catch {
                    toast.error('Failed to save EBRC details');
                  }
                }}
                className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg cursor-pointer"
              >
                Save EBRC
              </button>
              <button
                type="button"
                onClick={() => {
                  setEbrcClosed(true);
                  toast.success('EBRC recorded — Shipment marked as Closed');
                }}
                className="px-4 py-1.5 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-lg cursor-pointer"
              >
                {ebrcClosed ? 'EBRC Completed (Closed)' : 'Complete EBRC & Close'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
