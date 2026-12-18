import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { Calendar, Plus, TrendingUp } from 'lucide-react';
import { toast } from '../utils/toast';

interface ShipmentSettlementPanelProps {
  shipmentId: number;
  defaultQuotedTotalLkr?: number;
}

export const ShipmentSettlementPanel: React.FC<ShipmentSettlementPanelProps> = ({
  shipmentId,
  defaultQuotedTotalLkr = 0,
}) => {
  const [settlements, setSettlements] = useState<any[]>([]);
  const [settlementNo, setSettlementNo] = useState<string>('1');
  const [settlementDate, setSettlementDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [exchangeRate, setExchangeRate] = useState<number>(3.61);
  const [amountLkr, setAmountLkr] = useState<number>(0);
  const [amountInr, setAmountInr] = useState<number>(0);
  const [receivedFrom, setReceivedFrom] = useState<string>('');
  const [quotedTotalLkr, setQuotedTotalLkr] = useState<number>(defaultQuotedTotalLkr);
  const [actualCostLkr, setActualCostLkr] = useState<number>(0);
  const [actualDutyLkr, setActualDutyLkr] = useState<number>(0);
  const [shortageDiscountLkr, setShortageDiscountLkr] = useState<number>(0);
  const [shortQty, setShortQty] = useState<number>(0);
  const [shortUnitPriceLkr, setShortUnitPriceLkr] = useState<number>(0);
  const [discountLkr, setDiscountLkr] = useState<number>(0);
  const [ttLossLkr, setTtLossLkr] = useState<number>(0);
  const [settlementChannel, setSettlementChannel] = useState<string>('White');
  const [notes, setNotes] = useState<string>('');
  const [saving, setSaving] = useState(false);

  // Incremental Clearing Expense Log
  const [expenses, setExpenses] = useState<any[]>([]);
  const [expDate, setExpDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [expCategory, setExpCategory] = useState<string>('Duty Assessment');
  const [expAmount, setExpAmount] = useState<number>(0);
  const [expNotes, setExpNotes] = useState<string>('');
  const [promoting, setPromoting] = useState(false);

  const baseUrl = import.meta.env.VITE_API_BASE_URL || '';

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

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await axios.post(`${baseUrl}/api/v1/shipments/${shipmentId}/clearing-expenses`, {
        expense_date: expDate,
        category: expCategory,
        amount_lkr: expAmount,
        notes: expNotes,
      });
      toast.success('Clearing expense logged');
      setExpAmount(0);
      setExpNotes('');
      await loadSettlements();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to log expense');
    }
  };

  const handlePromote = async () => {
    setPromoting(true);
    try {
      await axios.post(`${baseUrl}/api/v1/shipments/${shipmentId}/promote-delivery`);
      toast.success('Promoted to Delivered / Settlement');
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to promote');
    } finally {
      setPromoting(false);
    }
  };

  useEffect(() => {
    loadSettlements();
  }, [shipmentId]);

  const liveProfit = quotedTotalLkr - actualCostLkr - actualDutyLkr - shortageDiscountLkr - ttLossLkr;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await axios.post(`${baseUrl}/api/v1/shipments/${shipmentId}/settlements`, {
        settlement_no: settlementNo,
        settlement_date: settlementDate,
        exchange_rate: exchangeRate,
        amount_lkr: amountLkr,
        amount_inr: amountInr,
        received_from: receivedFrom,
        quoted_total_lkr: quotedTotalLkr,
        actual_cost_lkr: actualCostLkr,
        actual_duty_lkr: actualDutyLkr,
        shortage_discount_lkr: shortageDiscountLkr,
        tt_loss_lkr: ttLossLkr,
        settlement_channel: settlementChannel,
        notes,
      });
      toast.success('Settlement recorded');
      setNotes('');
      await loadSettlements();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to save settlement');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-6">
      {/* 1. Incremental Clearing Expense / Duty Log + Manual Promote */}
      <div className="space-y-3 border-b border-slate-200 pb-5">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">1. Incremental Duty &amp; Clearing Expense Log</h3>
            <p className="text-xs text-slate-500">
              Total Logged: <strong className="text-slate-900">LKR {expenses.reduce((s, x) => s + Number(x.amount_lkr || 0), 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={handlePromote}
            disabled={promoting}
            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
          >
            {promoting ? 'Promoting...' : 'Promote to Delivery / Settlement'}
          </button>
        </div>

        <form onSubmit={handleAddExpense} className="grid grid-cols-1 sm:grid-cols-5 gap-2 items-end text-xs">
          <input type="date" value={expDate} onChange={(e) => setExpDate(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-lg" required />
          <input
            type="text"
            list="expense-categories-list"
            value={expCategory}
            onChange={(e) => setExpCategory(e.target.value)}
            placeholder="Search or type category..."
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
            required
          />
          <datalist id="expense-categories-list">
            <option value="Duty Assessment" />
            <option value="RTF Fine" />
            <option value="Clearing Agent (N & Brothers)" />
            <option value="Other Expense" />
            {Array.from(new Set(expenses.map((ex) => ex.category).filter(Boolean))).map((cat: any) => (
              <option key={cat} value={cat} />
            ))}
          </datalist>
          <input type="number" step="0.01" placeholder="Amount (LKR)" value={expAmount} onChange={(e) => setExpAmount(parseFloat(e.target.value) || 0)} className="px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-right" />
          <input type="text" placeholder="Reason / Note" value={expNotes} onChange={(e) => setExpNotes(e.target.value)} className="px-2.5 py-1.5 border border-slate-300 rounded-lg" />
          <button type="submit" className="px-3 py-1.5 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-lg cursor-pointer">
            + Add Entry
          </button>
        </form>

        {expenses.length > 0 && (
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
                {expenses.map((ex) => (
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

      {/* 2. Product Shortage & Discount Settlement */}
      <div className="space-y-3 border-b border-slate-200 pb-5">
        <div>
          <h3 className="text-sm font-bold text-slate-900">2. Product Shortage &amp; Discount Settlement</h3>
          <p className="text-xs text-slate-500">Record damaged/short stock and offer discounts (LKR) separate from clearing expenses.</p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <label className="space-y-1">
            <span className="font-bold text-slate-600">Short Qty</span>
            <input
              type="number"
              min="0"
              value={shortQty}
              onChange={(e) => {
                const q = Math.max(0, parseFloat(e.target.value) || 0);
                setShortQty(q);
                setShortageDiscountLkr(Math.round((q * shortUnitPriceLkr + discountLkr) * 100) / 100);
              }}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-right"
            />
          </label>
          <label className="space-y-1">
            <span className="font-bold text-slate-600">Unit Price (LKR)</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={shortUnitPriceLkr}
              onChange={(e) => {
                const p = Math.max(0, parseFloat(e.target.value) || 0);
                setShortUnitPriceLkr(p);
                setShortageDiscountLkr(Math.round((shortQty * p + discountLkr) * 100) / 100);
              }}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-right"
            />
          </label>
          <label className="space-y-1">
            <span className="font-bold text-slate-600">Short Amount (LKR)</span>
            <input
              type="number"
              readOnly
              value={Math.round(shortQty * shortUnitPriceLkr * 100) / 100}
              className="w-full px-2.5 py-1.5 border border-slate-200 bg-slate-50 rounded-lg font-mono text-right text-slate-700"
            />
          </label>
          <label className="space-y-1">
            <span className="font-bold text-slate-600">Discount (LKR)</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={discountLkr}
              onChange={(e) => {
                const d = Math.max(0, parseFloat(e.target.value) || 0);
                setDiscountLkr(d);
                setShortageDiscountLkr(Math.round((shortQty * shortUnitPriceLkr + d) * 100) / 100);
              }}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-right"
            />
          </label>
          <label className="space-y-1">
            <span className="font-bold text-slate-600">Reason for Discount</span>
            <input
              type="text"
              placeholder="e.g. Aged stock, offer"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
            />
          </label>
        </div>
      </div>

      {/* 3. Date-Based Price Settlement & Actual P&L */}
      <div className="flex items-center justify-between flex-wrap gap-2 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-5 h-5 text-emerald-600" />
          <div>
            <h3 className="text-sm font-bold text-slate-900">3. Date-Based Price Settlement &amp; Actual P&amp;L</h3>
            <p className="text-xs text-slate-500">Record White / Singapore / Indonesia settlement, TT loss, and actuals by date.</p>
          </div>
        </div>
        <div className={`px-3 py-1 rounded-lg text-xs font-bold ${liveProfit >= 0 ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'}`}>
          Live Profit: LKR {liveProfit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </div>
      </div>

      <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end text-xs">
        <label className="space-y-1">
          <span className="font-bold text-slate-600">Settlement No</span>
          <input type="text" value={settlementNo} onChange={(e) => setSettlementNo(e.target.value)} placeholder="1" className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono" />
        </label>
        <label className="space-y-1">
          <span className="font-bold text-slate-600 block">Date</span>
          <input type="date" value={settlementDate} onChange={(e) => setSettlementDate(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg" required />
        </label>
        <label className="space-y-1">
          <span className="font-bold text-slate-600">Rate (LKR/INR)</span>
          <input
            type="number"
            step="0.01"
            value={exchangeRate}
            onChange={(e) => {
              const r = parseFloat(e.target.value) || 0;
              setExchangeRate(r);
              if (r > 0 && amountLkr > 0) setAmountInr(Math.round((amountLkr / r) * 100) / 100);
            }}
            className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-right"
          />
        </label>
        <label className="space-y-1">
          <span className="font-bold text-slate-600">LKR</span>
          <input
            type="number"
            step="0.01"
            value={amountLkr}
            onChange={(e) => {
              const lkr = parseFloat(e.target.value) || 0;
              setAmountLkr(lkr);
              if (exchangeRate > 0) setAmountInr(Math.round((lkr / exchangeRate) * 100) / 100);
            }}
            className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-right"
          />
        </label>
        <label className="space-y-1">
          <span className="font-bold text-slate-600">INR</span>
          <input type="number" step="0.01" value={amountInr} onChange={(e) => setAmountInr(parseFloat(e.target.value) || 0)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-right" />
        </label>
        <label className="space-y-1">
          <span className="font-bold text-slate-600">FROM</span>
          <input type="text" value={receivedFrom} onChange={(e) => setReceivedFrom(e.target.value)} placeholder="Customer / Agent" className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg" />
        </label>
        <label className="space-y-1">
          <span className="font-bold text-slate-600">Actual Cost (LKR)</span>
          <input type="number" step="0.01" value={actualCostLkr} onChange={(e) => setActualCostLkr(parseFloat(e.target.value) || 0)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-right" />
        </label>
        <label className="space-y-1">
          <span className="font-bold text-slate-600">Actual Duty (LKR)</span>
          <input type="number" step="0.01" value={actualDutyLkr} onChange={(e) => setActualDutyLkr(parseFloat(e.target.value) || 0)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-right" />
        </label>
        <label className="space-y-1">
          <span className="font-bold text-slate-600">TT Loss (LKR)</span>
          <input type="number" step="0.01" value={ttLossLkr} onChange={(e) => setTtLossLkr(parseFloat(e.target.value) || 0)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-right" />
        </label>
        <button type="submit" disabled={saving} className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50">
          <Plus className="w-3.5 h-3.5" />
          <span>{saving ? 'Saving...' : 'Record Settlement'}</span>
        </button>
      </form>

      {settlements.length > 0 && (
        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                <th className="py-2 px-3">No</th>
                <th className="py-2 px-3">Date</th>
                <th className="py-2 px-3 text-right">Rate</th>
                <th className="py-2 px-3 text-right">LKR</th>
                <th className="py-2 px-3 text-right">INR</th>
                <th className="py-2 px-3">FROM</th>
                <th className="py-2 px-3 text-right">Actual Profit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {settlements.map((s) => (
                <tr key={s.id}>
                  <td className="py-2 px-3 font-mono">{s.settlement_no || s.id}</td>
                  <td className="py-2 px-3 font-mono">{s.settlement_date}</td>
                  <td className="py-2 px-3 text-right font-mono">{Number(s.exchange_rate || 0).toFixed(2)}</td>
                  <td className="py-2 px-3 text-right font-mono">{Number(s.amount_lkr || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                  <td className="py-2 px-3 text-right font-mono">{Number(s.amount_inr || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                  <td className="py-2 px-3">{s.received_from || '-'}</td>
                  <td className={`py-2 px-3 text-right font-mono font-bold ${Number(s.actual_profit_lkr) >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                    {Number(s.actual_profit_lkr || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

    </div>
  );
};
