import React, { useState, useEffect } from 'react';
import {
  BarChart3, DollarSign, TrendingUp, ShieldAlert,
  Ship, ArrowUpRight, Search
} from 'lucide-react';
import type { DashboardSummary } from '../types';
import { apiClient } from '../api/client';

export const DashboardPage: React.FC = () => {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [customerSearch, setCustomerSearch] = useState('');

  const loadDashboard = async () => {
    setLoading(true);
    try {
      const data = await apiClient.getDashboardSummary();
      setSummary(data);
    } catch (err) {
      console.error('Failed to load dashboard summary:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, []);

  if (loading) {
    return <div className="text-center py-12 text-slate-500">Loading SI Analytics Dashboard...</div>;
  }

  if (!summary) {
    return <div className="text-center py-12 text-slate-500">No dashboard data available.</div>;
  }

  return (
    <div className="space-y-6">

      {/* KPI Cards Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 md:gap-4">
        {/* Total Shipments */}
        <div className="bg-white p-3.5 sm:p-5 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between gap-2 min-w-0 overflow-hidden">
          <div className="min-w-0 w-full">
            <span className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Total Shipments</span>
            <div className="text-2xl font-bold text-slate-800 mt-1">{summary.total_shipments}</div>
            <span className="text-xs text-blue-600 font-semibold flex items-center gap-1 mt-1">
              <Ship className="w-3 h-3" /> Active Operations
            </span>
          </div>
          <div className="hidden sm:flex w-12 h-12 bg-blue-50 text-blue-600 rounded-xl flex items-center justify-center">
            <Ship className="w-6 h-6" />
          </div>
        </div>

        {/* Total Sales */}
        <div className="bg-white p-3.5 sm:p-5 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between gap-2 min-w-0 overflow-hidden">
          <div className="min-w-0 w-full">
            <span className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Total Revenue (LKR)</span>
            <div className="text-xl font-mono font-bold text-blue-900 mt-1">
              <span className="hidden sm:inline">LKR </span>{summary.total_sales_lkr.toLocaleString()}
            </div>
            <span className="text-xs text-emerald-600 font-semibold flex items-center gap-1 mt-1">
              <ArrowUpRight className="w-3 h-3" /> Gross Invoiced
            </span>
          </div>
          <div className="hidden sm:flex w-12 h-12 bg-emerald-50 text-emerald-600 rounded-xl flex items-center justify-center">
            <DollarSign className="w-6 h-6" />
          </div>
        </div>

        {/* Total Duty */}
        <div className="bg-white p-3.5 sm:p-5 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between gap-2 min-w-0 overflow-hidden">
          <div className="min-w-0 w-full">
            <span className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Total Customs Duty</span>
            <div className="text-xl font-mono font-bold text-amber-900 mt-1">
              <span className="hidden sm:inline">LKR </span>{summary.total_duty_lkr.toLocaleString()}
            </div>
            <span className="text-xs text-amber-600 font-semibold flex items-center gap-1 mt-1">
              Customs Paid
            </span>
          </div>
          <div className="hidden sm:flex w-12 h-12 bg-amber-50 text-amber-600 rounded-xl flex items-center justify-center">
            <ShieldAlert className="w-6 h-6" />
          </div>
        </div>

        {/* Total Profit */}
        <div className="bg-white p-3.5 sm:p-5 rounded-xl border border-slate-200 shadow-xs flex items-center justify-between gap-2 min-w-0 overflow-hidden">
          <div className="min-w-0 w-full">
            <span className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Net Profit (LKR)</span>
            <div className="text-xl font-mono font-bold text-emerald-700 mt-1">
              <span className="hidden sm:inline">LKR </span>{summary.total_profit_lkr.toLocaleString()}
            </div>
            <span className="text-xs text-emerald-600 font-semibold flex items-center gap-1 mt-1">
              <TrendingUp className="w-3 h-3" /> Net Earnings
            </span>
          </div>
          <div className="hidden sm:flex w-12 h-12 bg-emerald-50 text-emerald-600 rounded-xl flex items-center justify-center">
            <TrendingUp className="w-6 h-6" />
          </div>
        </div>
      </div>

      {/* Customer-wise Performance Table */}
      <div className="md:bg-white md:p-6 md:rounded-xl md:border md:border-slate-200 md:shadow-xs space-y-3 md:space-y-4">
        <div className="flex justify-between items-center gap-2">
          <h3 className="text-base md:text-lg font-bold text-slate-800 shrink-0">Customer-wise Profit</h3>
          <div className="relative w-40 sm:w-56 min-w-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={customerSearch}
              onChange={(e) => setCustomerSearch(e.target.value)}
              placeholder="Search customer..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        {summary.customer_summaries.length === 0 ? (
          <div className="text-center py-6 text-slate-400 text-sm">No customer transactions recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-100 text-slate-700 font-semibold">
                  <th className="p-2.5 md:p-3">Customer</th>
                  <th className="p-3 hidden md:table-cell">Code</th>
                  <th className="p-3 text-center hidden sm:table-cell">Shipments</th>
                  <th className="p-2.5 md:p-3 text-right">Sales (LKR)</th>
                  <th className="p-3 text-right hidden lg:table-cell">Total Cost (LKR)</th>
                  <th className="p-2.5 md:p-3 text-right">Profit (LKR)</th>
                  <th className="p-3 text-right hidden md:table-cell">Pending (LKR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {summary.customer_summaries
                  .filter(c => {
                    const q = customerSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      c.customer_name.toLowerCase().includes(q) ||
                      (c.customer_code && c.customer_code.toLowerCase().includes(q))
                    );
                  })
                  .map(c => (
                  <tr key={c.customer_id} className="hover:bg-slate-50">
                    <td className="p-2.5 md:p-3 font-bold text-slate-800">
                      <div>{c.customer_name}</div>
                      <div className="md:hidden text-[10px] font-mono font-normal text-blue-600">{c.customer_code}</div>
                    </td>
                    <td className="p-3 font-mono font-semibold text-blue-600 hidden md:table-cell">{c.customer_code}</td>
                    <td className="p-3 text-center font-semibold hidden sm:table-cell">{c.total_shipments}</td>
                    <td className="p-2.5 md:p-3 text-right font-mono font-bold text-slate-800">{c.total_sales_lkr.toLocaleString()}</td>
                    <td className="p-3 text-right font-mono text-slate-600 hidden lg:table-cell">LKR {c.total_cost_lkr.toLocaleString()}</td>
                    <td className="p-2.5 md:p-3 text-right font-mono font-bold text-emerald-600">{c.total_profit_lkr.toLocaleString()}</td>
                    <td className="p-3 text-right font-mono text-amber-700 font-semibold hidden md:table-cell">LKR {c.pending_amount_lkr.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Year-wise Summary Breakdown */}
      <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-xs space-y-4">
        <h3 className="text-lg font-bold text-slate-800">Financial Year-wise Summary Breakdown</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {Object.entries(summary.year_wise_summary).map(([fy, stats]: [string, any]) => (
            <div key={fy} className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2">
              <div className="flex justify-between items-center">
                <span className="font-mono font-bold text-sm text-blue-900">FY {fy}</span>
                <span className="text-xs bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full font-semibold">
                  {stats.shipments_count} Shipments
                </span>
              </div>

              <div className="space-y-1 text-xs pt-2 border-t border-slate-200">
                <div className="flex justify-between">
                  <span className="text-slate-500">Sales Invoiced:</span>
                  <span className="font-mono font-bold">LKR {stats.sales_lkr.toLocaleString()}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Total Costs:</span>
                  <span className="font-mono">LKR {stats.cost_lkr.toLocaleString()}</span>
                </div>
                <div className="flex justify-between border-t pt-1 font-semibold">
                  <span>Net FY Profit:</span>
                  <span className="font-mono text-emerald-700">LKR {stats.profit_lkr.toLocaleString()}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
