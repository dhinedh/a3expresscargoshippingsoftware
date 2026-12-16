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
  const [settlementDate, setSettlementDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [quotedTotalLkr, setQuotedTotalLkr] = useState<number>(defaultQuotedTotalLkr);
  const [actualCostLkr, setActualCostLkr] = useState<number>(0);
  const [actualDutyLkr, setActualDutyLkr] = useState<number>(0);
  const [notes, setNotes] = useState<string>('');
  const [saving, setSaving] = useState(false);

  const baseUrl = import.meta.env.VITE_API_BASE_URL || '';

  const loadSettlements = async () => {
    try {
      const res = await axios.get(`${baseUrl}/api/v1/shipments/${shipmentId}/settlements`);
      setSettlements(res.data?.settlements || []);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    loadSettlements();
  }, [shipmentId]);

  const liveProfit = quotedTotalLkr - actualCostLkr - actualDutyLkr;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await axios.post(`${baseUrl}/api/v1/shipments/${shipmentId}/settlements`, {
        settlement_date: settlementDate,
        quoted_total_lkr: quotedTotalLkr,
        actual_cost_lkr: actualCostLkr,
        actual_duty_lkr: actualDutyLkr,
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
    <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-5 h-5 text-emerald-600" />
          <div>
            <h3 className="text-sm font-bold text-slate-900">Date-Based Price Settlement &amp; Actual P&amp;L</h3>
            <p className="text-xs text-slate-500">Record actual landed cost and duty by settlement date.</p>
          </div>
        </div>
        <div className={`px-3 py-1 rounded-lg text-xs font-bold ${liveProfit >= 0 ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'}`}>
          Live Profit: LKR {liveProfit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        </div>
      </div>

      <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end text-xs">
        <label className="space-y-1">
          <span className="font-bold text-slate-600 flex items-center gap-1"><Calendar className="w-3.5 h-3.5" /> Settlement Date</span>
          <input type="date" value={settlementDate} onChange={(e) => setSettlementDate(e.target.value)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg" required />
        </label>
        <label className="space-y-1">
          <span className="font-bold text-slate-600">Quoted Total (LKR)</span>
          <input type="number" step="0.01" value={quotedTotalLkr} onChange={(e) => setQuotedTotalLkr(parseFloat(e.target.value) || 0)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-right" />
        </label>
        <label className="space-y-1">
          <span className="font-bold text-slate-600">Actual Cost (LKR)</span>
          <input type="number" step="0.01" value={actualCostLkr} onChange={(e) => setActualCostLkr(parseFloat(e.target.value) || 0)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-right" />
        </label>
        <label className="space-y-1">
          <span className="font-bold text-slate-600">Actual Duty (LKR)</span>
          <input type="number" step="0.01" value={actualDutyLkr} onChange={(e) => setActualDutyLkr(parseFloat(e.target.value) || 0)} className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-right" />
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
                <th className="py-2 px-3">Date</th>
                <th className="py-2 px-3 text-right">Quoted (LKR)</th>
                <th className="py-2 px-3 text-right">Actual Cost</th>
                <th className="py-2 px-3 text-right">Actual Duty</th>
                <th className="py-2 px-3 text-right">Actual Profit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {settlements.map((s) => (
                <tr key={s.id}>
                  <td className="py-2 px-3 font-mono">{s.settlement_date}</td>
                  <td className="py-2 px-3 text-right font-mono">{Number(s.quoted_total_lkr || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                  <td className="py-2 px-3 text-right font-mono">{Number(s.actual_cost_lkr || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                  <td className="py-2 px-3 text-right font-mono">{Number(s.actual_duty_lkr || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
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
