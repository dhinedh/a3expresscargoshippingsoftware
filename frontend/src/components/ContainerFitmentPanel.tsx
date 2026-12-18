import React, { useState, useEffect, useMemo } from 'react';
import axios from 'axios';
import { Box, AlertTriangle, CheckCircle2, Save } from 'lucide-react';
import { toast } from '../utils/toast';

const CONTAINER_SPECS: Record<string, { label: string; maxCbm: number; maxKg: number }> = {
  LCL: { label: 'LCL (Shared)', maxCbm: 15, maxKg: 10000 },
  '20FT': { label: '20ft Standard (28 CBM)', maxCbm: 28, maxKg: 28000 },
  '40FT': { label: '40ft Standard (58 CBM)', maxCbm: 58, maxKg: 26500 },
  '40FT_HC': { label: '40ft High Cube (68 CBM)', maxCbm: 68, maxKg: 26500 },
};

interface ContainerFitmentPanelProps {
  shipmentId: number;
  initialContainerType?: string;
  initialOverridden?: boolean;
  products: any[];
  onSaved?: () => void;
}

export const ContainerFitmentPanel: React.FC<ContainerFitmentPanelProps> = ({
  shipmentId,
  initialContainerType = '20FT',
  initialOverridden = false,
  products,
  onSaved,
}) => {
  const [containerType, setContainerType] = useState<string>(initialContainerType || '20FT');
  const [overridden, setOverridden] = useState<boolean>(Boolean(initialOverridden));
  const [saving, setSaving] = useState(false);
  const [rows, setRows] = useState<any[]>([]);

  useEffect(() => {
    setRows(
      (products || []).map((p) => ({
        id: p.id,
        product_name: p.product_name,
        no_bags: Number(p.no_bags || p.cartons || 1),
        gross_kg: Number(p.total_gross_weight_kg || p.total_unit_kg || 0),
        carton_length_cm: Number(p.carton_length_cm || 0),
        carton_width_cm: Number(p.carton_width_cm || 0),
        carton_height_cm: Number(p.carton_height_cm || 0),
        hold_for_next: Boolean(p.hold_for_next),
      }))
    );
  }, [products]);

  const spec = CONTAINER_SPECS[containerType] || CONTAINER_SPECS['20FT'];

  const totals = useMemo(() => {
    let usedCbm = 0;
    let usedKg = 0;
    let activeCartons = 0;
    for (const r of rows) {
      if (r.hold_for_next) continue;
      const cbmPerCarton =
        r.carton_length_cm > 0 && r.carton_width_cm > 0 && r.carton_height_cm > 0
          ? (r.carton_length_cm * r.carton_width_cm * r.carton_height_cm) / 1_000_000
          : 0;
      usedCbm += cbmPerCarton * r.no_bags;
      usedKg += r.gross_kg;
      activeCartons += r.no_bags;
    }
    const cbmPct = spec.maxCbm > 0 ? (usedCbm / spec.maxCbm) * 100 : 0;
    const isOverloaded = usedCbm > spec.maxCbm || usedKg > spec.maxKg;
    return { usedCbm, usedKg, activeCartons, cbmPct, isOverloaded };
  }, [rows, spec]);

  const updateRow = (idx: number, field: string, value: any) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, [field]: value } : r)));
  };

  const handleSave = async (forceOverride = false) => {
    setSaving(true);
    try {
      const apiBase = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000';
      const nextOverridden = forceOverride ? true : overridden;
      await axios.put(`${apiBase}/api/v1/shipments/${shipmentId}/container`, {
        container_type: containerType,
        container_overridden: nextOverridden ? 1 : 0,
        items: rows,
      });
      if (forceOverride) setOverridden(true);
      toast.success(nextOverridden ? 'Saved (Container Overridden)' : 'Container & carton fitment saved');
      onSaved?.();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Failed to save container fitment');
    } finally {
      setSaving(false);
    }
  };

  if (!rows.length) return null;

  return (
    <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Box className="w-4 h-4 text-blue-600" />
          <h3 className="text-sm font-bold text-slate-800">Container &amp; Carton Fitment</h3>
          {overridden && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
              Overridden
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={containerType}
            onChange={(e) => setContainerType(e.target.value)}
            className="px-2.5 py-1.5 text-xs font-bold border border-slate-300 rounded-lg bg-white text-slate-800"
          >
            {Object.entries(CONTAINER_SPECS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => handleSave(false)}
            disabled={saving}
            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving...' : 'Save Fitment'}</span>
          </button>
        </div>
      </div>

      {/* Capacity Progress Bar */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-700">
            Volume: <strong>{totals.usedCbm.toFixed(2)}</strong> / {spec.maxCbm} CBM ({totals.cbmPct.toFixed(0)}%)
            {' • '}Weight: <strong>{Math.round(totals.usedKg).toLocaleString()}</strong> / {spec.maxKg.toLocaleString()} kg
          </span>
          {totals.isOverloaded ? (
            <span className="inline-flex items-center gap-1 text-rose-600 font-bold">
              <AlertTriangle className="w-3.5 h-3.5" /> Overloaded — switch to 40ft, Hold items, or Override
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5" /> Fits in {containerType}
            </span>
          )}
        </div>
        <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
          <div
            className={`h-full transition-all ${
              totals.isOverloaded ? 'bg-rose-500' : totals.cbmPct > 90 ? 'bg-amber-500' : 'bg-emerald-500'
            }`}
            style={{ width: `${Math.min(100, totals.cbmPct)}%` }}
          />
        </div>
        {totals.isOverloaded && !overridden && (
          <div className="pt-1">
            <button
              type="button"
              onClick={() => handleSave(true)}
              className="px-2.5 py-1 bg-amber-100 hover:bg-amber-200 text-amber-900 text-[11px] font-bold rounded-md cursor-pointer"
            >
              Override &amp; Proceed Anyway
            </button>
          </div>
        )}
      </div>

      {/* Compact Carton Dimensions Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
              <th className="py-2 px-2">Product</th>
              <th className="py-2 px-2 text-right">Cartons</th>
              <th className="py-2 px-2 text-right">L (cm)</th>
              <th className="py-2 px-2 text-right">W (cm)</th>
              <th className="py-2 px-2 text-right">H (cm)</th>
              <th className="py-2 px-2 text-center">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(() => {
              const spec = CONTAINER_SPECS[containerType] || CONTAINER_SPECS['20FT'];
              let runningCbm = 0;
              let runningKg = 0;
              return rows.map((r, idx) => {
                const l = Number(r.carton_length_cm) || 0;
                const w = Number(r.carton_width_cm) || 0;
                const h = Number(r.carton_height_cm) || 0;
                const qty = Number(r.no_bags) || 0;
                const rowCbm = (l > 0 && w > 0 && h > 0) ? ((l * w * h) / 1_000_000) * qty : 0;
                const rowKg = (Number(r.net_weight_kg) || 0);
                let isOverflowRow = false;
                if (!r.hold_for_next) {
                  runningCbm += rowCbm;
                  runningKg += rowKg;
                  if (runningCbm > spec.maxCbm || runningKg > spec.maxKg) {
                    isOverflowRow = true;
                  }
                }
                return (
              <tr key={r.id} className={r.hold_for_next ? 'opacity-50 bg-slate-50' : isOverflowRow ? 'bg-rose-50/90 text-rose-950' : ''}>
                <td className="py-1.5 px-2 font-medium text-slate-800">
                  {r.product_name}
                  {isOverflowRow && (
                    <span className="ml-2 px-1.5 py-0.5 bg-rose-100 text-rose-700 border border-rose-300 rounded text-[10px] font-bold">
                      Exceeds {containerType}
                    </span>
                  )}
                </td>
                <td className="py-1.5 px-2 text-right">
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => updateRow(idx, 'no_bags', Math.max(0, (Number(r.no_bags) || 0) - 1))}
                      className="w-5 h-5 flex items-center justify-center rounded border border-slate-300 bg-slate-50 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
                      title="Reduce quantity"
                    >
                      -
                    </button>
                    <input
                      type="number"
                      min="0"
                      value={r.no_bags ?? 0}
                      onChange={(e) => updateRow(idx, 'no_bags', Math.max(0, parseInt(e.target.value, 10) || 0))}
                      className="w-12 text-center px-1 py-0.5 border border-slate-300 rounded text-xs font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => updateRow(idx, 'no_bags', (Number(r.no_bags) || 0) + 1)}
                      className="w-5 h-5 flex items-center justify-center rounded border border-slate-300 bg-slate-50 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
                      title="Add quantity"
                    >
                      +
                    </button>
                  </div>
                </td>
                <td className="py-1.5 px-2 text-right">
                  <input
                    type="number"
                    min="0"
                    value={r.carton_length_cm || ''}
                    onChange={(e) => updateRow(idx, 'carton_length_cm', parseFloat(e.target.value) || 0)}
                    placeholder="L"
                    className="w-14 text-right px-1.5 py-1 border border-slate-300 rounded text-xs"
                  />
                </td>
                <td className="py-1.5 px-2 text-right">
                  <input
                    type="number"
                    min="0"
                    value={r.carton_width_cm || ''}
                    onChange={(e) => updateRow(idx, 'carton_width_cm', parseFloat(e.target.value) || 0)}
                    placeholder="W"
                    className="w-14 text-right px-1.5 py-1 border border-slate-300 rounded text-xs"
                  />
                </td>
                <td className="py-1.5 px-2 text-right">
                  <input
                    type="number"
                    min="0"
                    value={r.carton_height_cm || ''}
                    onChange={(e) => updateRow(idx, 'carton_height_cm', parseFloat(e.target.value) || 0)}
                    placeholder="H"
                    className="w-14 text-right px-1.5 py-1 border border-slate-300 rounded text-xs"
                  />
                </td>
                <td className="py-1.5 px-2 text-center">
                  <button
                    type="button"
                    onClick={() => updateRow(idx, 'hold_for_next', !r.hold_for_next)}
                    className={`px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer transition-colors ${
                      r.hold_for_next
                        ? 'bg-rose-100 text-rose-700 hover:bg-rose-200 border border-rose-200'
                        : 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200 border border-emerald-200'
                    }`}
                    title={r.hold_for_next ? 'Click to Select for this shipment' : 'Click to Reject / Hold for next shipment'}
                  >
                    {r.hold_for_next ? 'Rejected' : 'Selected'}
                  </button>
                </td>
              </tr>
                );
              });
            })()}
          </tbody>
        </table>
      </div>
    </div>
  );
};
