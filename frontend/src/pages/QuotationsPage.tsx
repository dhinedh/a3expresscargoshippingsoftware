import React, { useEffect, useState } from 'react';
import { FileText, ArrowRight, Search, CheckCircle2, Clock } from 'lucide-react';
import { apiClient } from '../api/client';
import { toast } from '../utils/toast';

interface QuotationsPageProps {
  onConvertedToShipment: (shipmentId: number) => void;
}

export const QuotationsPage: React.FC<QuotationsPageProps> = ({ onConvertedToShipment }) => {
  const [quotations, setQuotations] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [convertingId, setConvertingId] = useState<number | null>(null);

  const loadQuotations = async () => {
    setLoading(true);
    try {
      const data = await apiClient.getQuotations();
      setQuotations(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('Failed to load quotations:', err);
      toast.error('Failed to load quotations');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadQuotations();
  }, []);

  const handleConvert = async (q: any) => {
    setConvertingId(q.id);
    try {
      const res = await apiClient.convertQuotationToShipment(q.id);
      toast.success(
        q.converted_shipment_id
          ? 'Opening converted shipment'
          : `Converted ${q.quote_no} to Shipment`
      );
      onConvertedToShipment(res.shipment_id);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to convert quotation');
    } finally {
      setConvertingId(null);
    }
  };

  const filtered = quotations.filter((q) => {
    const s = search.trim().toLowerCase();
    if (!s) return true;
    return (
      String(q.quote_no || '').toLowerCase().includes(s) ||
      String(q.customer_name || '').toLowerCase().includes(s)
    );
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-4 sm:p-5 rounded-xl border border-slate-200 shadow-xs">
        <div className="flex items-center gap-2.5">
          <FileText className="w-5 h-5 text-blue-600 shrink-0" />
          <h1 className="text-lg sm:text-xl font-bold text-slate-800">Saved Quotations</h1>
          <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-slate-100 text-slate-700">
            {quotations.length}
          </span>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search quote # or customer..."
            className="w-full pl-9 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-blue-500"
          />
        </div>
      </div>

      {loading ? (
        <div className="bg-white p-10 rounded-xl border border-slate-200 text-center text-xs text-slate-500">
          Loading quotations...
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white p-10 rounded-xl border border-slate-200 text-center text-xs text-slate-500">
          No saved quotations yet. Create one in Price Simulator and click "Save Quotation".
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Quote #</th>
                  <th className="py-3 px-3">Customer</th>
                  <th className="py-3 px-3 hidden sm:table-cell">Items</th>
                  <th className="py-3 px-3 text-right">Total (LKR)</th>
                  <th className="py-3 px-3 hidden sm:table-cell">Status</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((q) => (
                  <tr key={q.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono font-bold text-blue-700">
                      {q.quote_no}
                    </td>
                    <td className="py-3 px-3 font-medium text-slate-800">
                      {q.customer_name || 'Walk-in'}
                    </td>
                    <td className="py-3 px-3 hidden sm:table-cell text-slate-600">
                      {q.item_count || 0}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-bold text-slate-900">
                      {Number(q.total_sell_lkr || 0).toLocaleString()}
                    </td>
                    <td className="py-3 px-3 hidden sm:table-cell">
                      {q.status === 'CONVERTED' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700">
                          <CheckCircle2 className="w-3 h-3" /> Converted
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700">
                          <Clock className="w-3 h-3" /> Draft
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        onClick={() => handleConvert(q)}
                        disabled={convertingId === q.id}
                        className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                          q.status === 'CONVERTED'
                            ? 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                            : 'bg-blue-600 hover:bg-blue-700 text-white'
                        }`}
                      >
                        <span>{q.status === 'CONVERTED' ? 'Open Shipment' : convertingId === q.id ? 'Converting...' : 'Convert to Shipment'}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
