import React, { useState, useMemo, useEffect, useRef } from 'react';
import axios from 'axios';
import { ArrowDown, ArrowUp, Download, GripVertical, Layers, ListOrdered, Plus, Truck } from 'lucide-react';
import { toast } from '../utils/toast';

export interface PackingBatchEntry {
  id: string;
  productName: string;
  cartons: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  netWtKg: number;
  grossWtKg: number;
  isLicensed: boolean;
}

interface PackingStuffingDispatchPanelProps {
  shipmentId?: number;
  availableProducts?: string[];
}

export const PackingStuffingDispatchPanel: React.FC<PackingStuffingDispatchPanelProps> = ({
  shipmentId,
  availableProducts = [],
}) => {
  const storageKey = shipmentId ? `a3_packing_batches_${shipmentId}` : null;
  const [entries, setEntries] = useState<PackingBatchEntry[]>(() => {
    if (!storageKey) return [];
    try {
      const saved = localStorage.getItem(storageKey);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const loadedFromServer = useRef(false);
  const baseUrl = import.meta.env.VITE_API_BASE_URL || '';

  useEffect(() => {
    if (!shipmentId) return;
    axios
      .get(`${baseUrl}/api/v1/shipments/${shipmentId}/packing-batches`)
      .then((res) => {
        const serverBatches = res.data?.batches;
        if (Array.isArray(serverBatches) && serverBatches.length > 0) {
          setEntries(serverBatches);
        } else if (entries.length > 0) {
          axios.put(`${baseUrl}/api/v1/shipments/${shipmentId}/packing-batches`, { batches: entries }).catch(() => {});
        }
        loadedFromServer.current = true;
      })
      .catch(() => {
        loadedFromServer.current = true;
      });
  }, [shipmentId]);

  useEffect(() => {
    if (storageKey) {
      try {
        localStorage.setItem(storageKey, JSON.stringify(entries));
      } catch {
        /* ignore */
      }
    }
    if (shipmentId && loadedFromServer.current) {
      axios
        .put(`${baseUrl}/api/v1/shipments/${shipmentId}/packing-batches`, { batches: entries })
        .catch(() => {
          /* ignore */
        });
    }
  }, [entries, storageKey, shipmentId]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [activeView, setActiveView] = useState<'packing' | 'stuffing' | 'dispatch'>('packing');
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  // Single-line incremental entry state
  const [productName, setProductName] = useState('');
  const [cartons, setCartons] = useState<number>(0);
  const [lengthCm, setLengthCm] = useState<number>(0);
  const [widthCm, setWidthCm] = useState<number>(0);
  const [heightCm, setHeightCm] = useState<number>(0);
  const [netWtKg, setNetWtKg] = useState<number>(0);
  const [grossWtKg, setGrossWtKg] = useState<number>(0);
  const [isLicensed, setIsLicensed] = useState<boolean>(false);

  // Auto-calculate continuous package numbers (1-60, 61-100, etc.)
  const numberedEntries = useMemo(() => {
    let cursor = 1;
    return entries.map((entry) => {
      const start = cursor;
      const end = cursor + Math.max(1, entry.cartons) - 1;
      cursor = end + 1;
      const orientation =
        entry.heightCm > 0 && entry.lengthCm > 0 && entry.heightCm < Math.min(entry.lengthCm, entry.widthCm || entry.lengthCm)
          ? 'Flat / Upright or 90° Horizontal (No Flip)'
          : 'Upright or 90° Horizontal (No Flip)';
      return { ...entry, pkgStart: start, pkgEnd: end, orientation };
    });
  }, [entries]);

  const handleAddBatch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!productName.trim() || cartons <= 0) {
      toast.error('Enter product name and cartons > 0');
      return;
    }
    setEntries((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        productName: productName.trim(),
        cartons,
        lengthCm,
        widthCm,
        heightCm,
        netWtKg,
        grossWtKg: grossWtKg > 0 ? grossWtKg : Number((netWtKg * 1.05).toFixed(2)),
        isLicensed,
      },
    ]);
    setProductName('');
    setCartons(0);
    setNetWtKg(0);
    setGrossWtKg(0);
    toast.success('Batch logged with continuous package numbers');
  };

  const moveRow = (from: number, to: number) => {
    if (to < 0 || to >= entries.length) return;
    setEntries((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(from, 1);
      copy.splice(to, 0, moved);
      return copy;
    });
  };

  const handleClubSelected = () => {
    if (selectedIds.length < 2) {
      toast.error('Select at least 2 rows to club');
      return;
    }
    const toClub = entries.filter((e) => selectedIds.includes(e.id));
    const first = toClub[0];
    const clubbed: PackingBatchEntry = {
      ...first,
      cartons: toClub.reduce((s, x) => s + x.cartons, 0),
      netWtKg: toClub.reduce((s, x) => s + x.netWtKg, 0),
      grossWtKg: toClub.reduce((s, x) => s + x.grossWtKg, 0),
    };
    const firstIdx = entries.findIndex((e) => e.id === first.id);
    setEntries((prev) => {
      const remaining = prev.filter((e) => !selectedIds.includes(e.id));
      remaining.splice(firstIdx, 0, clubbed);
      return remaining;
    });
    setSelectedIds([]);
    toast.success('Selected batches clubbed into a single continuous range');
  };

  const displayList = useMemo(() => {
    if (activeView === 'dispatch') {
      return [...numberedEntries].reverse();
    }
    return numberedEntries;
  }, [numberedEntries, activeView]);

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-2xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Incremental Packing List, Stuffing &amp; Dispatch</h3>
          <p className="text-xs text-slate-500">
            Log arriving batches incrementally. Drag rows to renumber, club split batches, or switch to Stuffing / Dispatch (reverse order).
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveView('packing')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
              activeView === 'packing' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            Packing List
          </button>
          <button
            type="button"
            onClick={() => setActiveView('stuffing')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer flex items-center gap-1 ${
              activeView === 'stuffing' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <ListOrdered className="w-3.5 h-3.5" /> Stuffing List
          </button>
          <button
            type="button"
            onClick={() => setActiveView('dispatch')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer flex items-center gap-1 ${
              activeView === 'dispatch' ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            <Truck className="w-3.5 h-3.5" /> Dispatch List (Reverse)
          </button>
          {shipmentId && entries.length > 0 && (
            <>
              <a
                href={`${import.meta.env.VITE_API_BASE_URL || ''}/api/v1/shipments/${shipmentId}/documents/packing-list-pdf`}
                target="_blank"
                rel="noreferrer"
                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-teal-600 hover:bg-teal-700 text-white flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> PL PDF
              </a>
              <a
                href={`${import.meta.env.VITE_API_BASE_URL || ''}/api/v1/shipments/${shipmentId}/documents/packing-list`}
                target="_blank"
                rel="noreferrer"
                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-teal-700 hover:bg-teal-800 text-white flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> PL Excel
              </a>
            </>
          )}
        </div>
      </div>

      {/* Single-line incremental entry */}
      {activeView === 'packing' && (
        <form onSubmit={handleAddBatch} className="grid grid-cols-2 sm:grid-cols-9 gap-2 items-end text-xs">
          <div className="col-span-2">
            <label className="block text-[10px] font-bold text-slate-500 mb-1">Product</label>
            <input
              type="text"
              list="packing-products-list"
              placeholder="Product name..."
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg"
              required
            />
            <datalist id="packing-products-list">
              {availableProducts.map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-500 mb-1">Cartons</label>
            <input type="number" min={1} value={cartons || ''} onChange={(e) => setCartons(parseInt(e.target.value, 10) || 0)} className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-mono text-right" required />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-500 mb-1">L (cm)</label>
            <input type="number" min={0} value={lengthCm || ''} onChange={(e) => setLengthCm(parseFloat(e.target.value) || 0)} className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-mono text-right" />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-500 mb-1">W (cm)</label>
            <input type="number" min={0} value={widthCm || ''} onChange={(e) => setWidthCm(parseFloat(e.target.value) || 0)} className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-mono text-right" />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-500 mb-1">H (cm)</label>
            <input type="number" min={0} value={heightCm || ''} onChange={(e) => setHeightCm(parseFloat(e.target.value) || 0)} className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-mono text-right" />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-500 mb-1">Net Wt (KG)</label>
            <input type="number" min={0} step="0.01" value={netWtKg || ''} onChange={(e) => setNetWtKg(parseFloat(e.target.value) || 0)} className="w-full px-2 py-1.5 border border-slate-300 rounded-lg font-mono text-right" />
          </div>
          <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 pb-1.5 cursor-pointer">
            <input type="checkbox" checked={isLicensed} onChange={(e) => setIsLicensed(e.target.checked)} />
            Licensed
          </label>
          <button type="submit" className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-lg cursor-pointer flex items-center justify-center gap-1">
            <Plus className="w-3.5 h-3.5" /> Log Batch
          </button>
        </form>
      )}

      {selectedIds.length >= 2 && activeView === 'packing' && (
        <div className="flex items-center justify-between bg-blue-50 border border-blue-200 px-3 py-2 rounded-xl text-xs">
          <span className="font-semibold text-blue-900">{selectedIds.length} batches selected</span>
          <button
            type="button"
            onClick={handleClubSelected}
            className="px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg cursor-pointer flex items-center gap-1"
          >
            <Layers className="w-3.5 h-3.5" /> Club Selected
          </button>
        </div>
      )}

      {displayList.length > 0 && (
        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                {activeView === 'packing' && <th className="py-2 px-2 w-8"></th>}
                <th className="py-2 px-3">Pkg No.</th>
                <th className="py-2 px-3">Product</th>
                <th className="py-2 px-3 text-center">Cartons</th>
                <th className="py-2 px-3 text-right">Net / Gross (KG)</th>
                <th className="py-2 px-3">Stacking Orientation</th>
                {activeView === 'packing' && <th className="py-2 px-3 text-center">Order</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {displayList.map((row, idx) => (
                <tr
                  key={row.id}
                  draggable={activeView === 'packing'}
                  onDragStart={() => setDragIndex(idx)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragIndex !== null && dragIndex !== idx) {
                      moveRow(dragIndex, idx);
                    }
                    setDragIndex(null);
                  }}
                  className={`${row.isLicensed ? 'bg-amber-50/60' : 'hover:bg-slate-50'}`}
                >
                  {activeView === 'packing' && (
                    <td className="py-2 px-2">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(row.id)}
                        onChange={(e) =>
                          setSelectedIds((prev) =>
                            e.target.checked ? [...prev, row.id] : prev.filter((id) => id !== row.id)
                          )
                        }
                      />
                    </td>
                  )}
                  <td className="py-2 px-3 font-mono font-bold text-blue-700 whitespace-nowrap">
                    {row.pkgStart}–{row.pkgEnd}
                  </td>
                  <td className="py-2 px-3 font-semibold text-slate-900">
                    <div className="flex items-center gap-1.5">
                      {activeView === 'packing' && <GripVertical className="w-3.5 h-3.5 text-slate-400 cursor-grab" />}
                      <span>{row.productName}</span>
                      {row.isLicensed && (
                        <span className="px-1.5 py-0.5 text-[9px] font-bold uppercase bg-amber-200 text-amber-900 rounded">Licensed</span>
                      )}
                    </div>
                  </td>
                  <td className="py-2 px-3 text-center font-mono font-bold">{row.cartons}</td>
                  <td className="py-2 px-3 text-right font-mono whitespace-nowrap">
                    {row.netWtKg.toFixed(2)} / {row.grossWtKg.toFixed(2)}
                  </td>
                  <td className="py-2 px-3 text-[11px] text-slate-600 whitespace-nowrap">{row.orientation}</td>
                  {activeView === 'packing' && (
                    <td className="py-2 px-3 text-center">
                      <div className="inline-flex items-center gap-1">
                        <button type="button" onClick={() => moveRow(idx, idx - 1)} className="p-1 hover:bg-slate-200 rounded cursor-pointer" title="Move Up">
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button type="button" onClick={() => moveRow(idx, idx + 1)} className="p-1 hover:bg-slate-200 rounded cursor-pointer" title="Move Down">
                          <ArrowDown className="w-3 h-3" />
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
