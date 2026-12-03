import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Calculator,
  Download,
  Copy,
  Plus,
  Trash2,
  RefreshCw,
  TrendingUp,
  DollarSign,
  Package,
  Layers,
  Check,
  Search,
  ExternalLink,
  Percent,
  FileSpreadsheet,
  UploadCloud,
  Users,
  X,
  ChevronDown,
  Loader2
} from 'lucide-react';
import { apiClient } from '../api/client';
import { ProductSearchSelect, type ProductOption } from '../components/ProductSearchSelect';
import type { Shipment, Customer, QuotationSimulationItem } from '../types';

interface PriceSimulatorPageProps {
  initialShipmentId?: number | null;
  onNavigateToShipment?: (shipmentId: number) => void;
}

export const PriceSimulatorPage: React.FC<PriceSimulatorPageProps> = ({
  initialShipmentId,
  onNavigateToShipment
}) => {
  const [shipments, setShipments] = useState<Shipment[]>([]);
  const [selectedShipmentId, setSelectedShipmentId] = useState<number | null>(initialShipmentId || null);

  // Customer search & selection state
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [customerSearchQuery, setCustomerSearchQuery] = useState('');
  const [customerDropdownOpen, setCustomerDropdownOpen] = useState(false);
  const customerBoxRef = useRef<HTMLDivElement>(null);

  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [uploadingExcel, setUploadingExcel] = useState(false);
  const [copied, setCopied] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  // Simulation parameters
  const [marginPct, setMarginPct] = useState<number>(15);
  const [lkrInrRate, setLkrInrRate] = useState<number>(3.58);
  const [usdRate, setUsdRate] = useState<number>(332.95);
  const [freightPerKgLkr] = useState<number>(45);
  const [quotationTitle, setQuotationTitle] = useState<string>('QUOTATION - AEC 17');

  // Items table
  const [items, setItems] = useState<QuotationSimulationItem[]>([]);

  // Directory of historical prices
  const [vendorPrices, setVendorPrices] = useState<any[]>([]);
  const [showPriceDirectory, setShowPriceDirectory] = useState(false);
  const [priceSearch, setPriceSearch] = useState('');

  // Manual product entry state
  const [newProductName, setNewProductName] = useState('');
  const [newProductHsn, setNewProductHsn] = useState('');
  const [newPktSizeG, setNewPktSizeG] = useState<number>(1000);
  const [newBags, setNewBags] = useState<number>(1);
  const [newUnitsPerBag, setNewUnitsPerBag] = useState<number>(20);
  const [newLastVendorPrice, setNewLastVendorPrice] = useState<string>('');
  const [addingManual, setAddingManual] = useState(false);
  const manualSectionRef = useRef<HTMLDivElement>(null);

  // Load initial data on mount
  useEffect(() => {
    loadShipments();
    loadCustomers();
    loadVendorPrices();
  }, []);

  // Close customer dropdown on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (customerBoxRef.current && !customerBoxRef.current.contains(e.target as Node)) {
        setCustomerDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const loadShipments = async () => {
    try {
      const data = await apiClient.getShipments();
      setShipments(data);
      if (!selectedShipmentId && data.length > 0) {
        setSelectedShipmentId(data[0].id);
      }
    } catch (err) {
      console.error('Failed to load shipments:', err);
    }
  };

  const loadCustomers = async () => {
    try {
      const data = await apiClient.getCustomers();
      setCustomers(data);
    } catch (err) {
      console.error('Failed to load customers:', err);
    }
  };

  const loadVendorPrices = async () => {
    try {
      const prices = await apiClient.getLastVendorPrices();
      setVendorPrices(prices);
    } catch (err) {
      console.error('Failed to load historical vendor prices:', err);
    }
  };

  // Filtered customers for search dropdown
  const filteredCustomers = useMemo(() => {
    const q = customerSearchQuery.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.code && c.code.toLowerCase().includes(q)) ||
        (c.phone && c.phone.toLowerCase().includes(q)) ||
        (c.country && c.country.toLowerCase().includes(q))
    );
  }, [customers, customerSearchQuery]);

  // Helper to parse packet size in grams from product name
  const parsePktSizeGrams = (name: string): number => {
    if (!name) return 1000;
    const upper = name.toUpperCase();
    const matchKg = upper.match(/(\d+(?:\.\d+)?)\s*KG/);
    if (matchKg) return Math.round(parseFloat(matchKg[1]) * 1000);
    const matchG = upper.match(/(\d+(?:\.\d+)?)\s*(?:GMS?|GM|GRAMS?|G)(?![A-Z])/);
    if (matchG) return Math.round(parseFloat(matchG[1]));
    const matchL = upper.match(/(\d+(?:\.\d+)?)\s*(?:LTR|LITRE|L)/);
    if (matchL) return Math.round(parseFloat(matchL[1]) * 1000);
    const matchMl = upper.match(/(\d+(?:\.\d+)?)\s*ML/);
    if (matchMl) return Math.round(parseFloat(matchMl[1]));
    return 1000;
  };

  // Run simulation when selected shipment changes
  useEffect(() => {
    if (selectedShipmentId) {
      runSimulation(selectedShipmentId);
    }
  }, [selectedShipmentId]);

  const runSimulation = async (shipmentId: number) => {
    setLoading(true);
    try {
      const sim = await apiClient.simulateRoughQuotation(shipmentId, {
        margin_pct: marginPct,
        lkr_inr_rate: lkrInrRate,
        usd_rate: usdRate
      });

      setMarginPct(sim.margin_pct);
      setLkrInrRate(sim.lkr_inr_rate);
      setUsdRate(sim.usd_rate);

      if (sim.customers && sim.customers.length > 0 && !selectedCustomer) {
        const primary = sim.customers[0];
        const matched = customers.find((c) => c.id === primary.id) || {
          id: primary.id,
          name: primary.name,
          code: primary.code,
          country: primary.country || 'Sri Lanka',
          phone: primary.phone
        };
        setSelectedCustomer(matched);
        setCustomerSearchQuery(matched.name);
        setQuotationTitle(`QUOTATION - ${matched.name.toUpperCase()} (${sim.shipment_no || 'AEC'})`);
      } else if (selectedCustomer) {
        setQuotationTitle(`QUOTATION - ${selectedCustomer.name.toUpperCase()} (${sim.shipment_no || 'AEC'})`);
      } else {
        setQuotationTitle(`QUOTATION - ${sim.shipment_no || 'AEC 17'}`);
      }

      setItems(sim.items);
    } catch (err) {
      console.error('Simulation failed:', err);
    } finally {
      setLoading(false);
    }
  };

  // Handle selecting a customer
  const handleSelectCustomer = (customer: Customer) => {
    setSelectedCustomer(customer);
    setCustomerSearchQuery(customer.name);
    setCustomerDropdownOpen(false);

    const activeShip = shipments.find((s) => s.id === selectedShipmentId);
    const shipRef = activeShip ? (activeShip.shipment_number || activeShip.shipment_no) : '';
    setQuotationTitle(
      shipRef
        ? `QUOTATION - ${customer.name.toUpperCase()} (${shipRef})`
        : `QUOTATION - ${customer.name.toUpperCase()}`
    );
  };

  const handleClearCustomer = () => {
    setSelectedCustomer(null);
    setCustomerSearchQuery('');
    const activeShip = shipments.find((s) => s.id === selectedShipmentId);
    const shipRef = activeShip ? (activeShip.shipment_number || activeShip.shipment_no) : '';
    setQuotationTitle(shipRef ? `QUOTATION - ${shipRef}` : 'QUOTATION - AEC 17');
  };

  // Recalculate prices for all items when margin or rates change
  const handleRecalculate = () => {
    setItems((prevItems) =>
      prevItems.map((item) => {
        const pktKg = item.pkt_size_g / 1000;
        const baseCostLkr = item.last_vendor_currency === 'INR'
          ? item.last_vendor_price * lkrInrRate
          : item.last_vendor_price * usdRate;

        const dutyLkr = baseCostLkr * (item.duty_pct / 100);
        const freightLkr = pktKg * freightPerKgLkr;
        const landedCost = baseCostLkr + dutyLkr + freightLkr;

        const calculatedPrice = Math.ceil((landedCost / (1 - marginPct / 100)) / 10) * 10;
        const pricePerPkt = calculatedPrice > 0 ? calculatedPrice : 100;
        const netSell = item.total_unit * pricePerPkt;

        return {
          ...item,
          landed_cost_lkr: Math.round(landedCost * 100) / 100,
          price_per_pkt_lkr: pricePerPkt,
          net_sell_amt_lkr: netSell
        };
      })
    );
  };

  // Update a single item cell
  const handleUpdateItem = (index: number, field: keyof QuotationSimulationItem, value: any) => {
    setItems((prev) => {
      const updated = [...prev];
      const target = { ...updated[index], [field]: value };

      if (field === 'no_bags' || field === 'units_per_bag') {
        target.total_unit = Math.round(Number(target.no_bags || 0) * Number(target.units_per_bag || 1));
        target.net_sell_amt_lkr = Math.round(target.total_unit * Number(target.price_per_pkt_lkr || 0));
      } else if (field === 'total_unit') {
        target.net_sell_amt_lkr = Math.round(Number(value || 0) * Number(target.price_per_pkt_lkr || 0));
      } else if (field === 'price_per_pkt_lkr') {
        target.net_sell_amt_lkr = Math.round(Number(target.total_unit || 0) * Number(value || 0));
      } else if (field === 'last_vendor_price') {
        const pktKg = target.pkt_size_g / 1000;
        const baseCost = target.last_vendor_currency === 'INR' ? Number(value || 0) * lkrInrRate : Number(value || 0) * usdRate;
        const landed = baseCost + (baseCost * (target.duty_pct / 100)) + (pktKg * freightPerKgLkr);
        target.landed_cost_lkr = Math.round(landed * 100) / 100;
        target.price_per_pkt_lkr = Math.ceil((landed / (1 - marginPct / 100)) / 10) * 10;
        target.net_sell_amt_lkr = target.total_unit * target.price_per_pkt_lkr;
      }

      updated[index] = target;
      return updated;
    });
  };

  // Remove row
  const handleRemoveItem = (index: number) => {
    setItems((prev) => prev.filter((_, i) => i !== index).map((it, idx) => ({ ...it, s_no: idx + 1 })));
  };

  // Handle selecting a product from catalog/tariff search in manual entry bar
  const handleSelectManualProduct = (prod: ProductOption) => {
    setNewProductName(prod.item_name);
    setNewProductHsn(prod.hs_code || '');

    const pktG = parsePktSizeGrams(prod.item_name);
    setNewPktSizeG(pktG);

    const hist = vendorPrices.find(
      (p) => p.product_name.toLowerCase().trim() === prod.item_name.toLowerCase().trim()
    ) || vendorPrices.find(
      (p) => p.product_name.toLowerCase().includes(prod.item_name.toLowerCase().trim())
    );

    if (hist) {
      setNewUnitsPerBag(hist.units_per_carton || (pktG >= 1000 ? 20 : pktG === 500 ? 60 : 100));
      setNewLastVendorPrice(String(hist.last_price));
    } else {
      setNewUnitsPerBag(pktG >= 1000 ? 20 : pktG === 500 ? 60 : 100);
      setNewLastVendorPrice('');
    }
  };

  // Also update defaults when typing a custom product name manually
  const handleManualNameChange = (val: string) => {
    setNewProductName(val);
    if (!val.trim()) {
      setNewProductHsn('');
      setNewLastVendorPrice('');
      return;
    }
    const pktG = parsePktSizeGrams(val);
    setNewPktSizeG(pktG);
    const hist = vendorPrices.find((p) => p.product_name.toLowerCase().trim() === val.toLowerCase().trim());
    if (hist) {
      setNewUnitsPerBag(hist.units_per_carton || (pktG >= 1000 ? 20 : pktG === 500 ? 60 : 100));
      setNewLastVendorPrice(String(hist.last_price));
    }
  };

  // Add new product item manually (resolves via backend for exact tariff duty & historical vendor cost)
  const handleAddItem = async () => {
    const trimmed = newProductName.trim();
    if (!trimmed) return;

    setAddingManual(true);
    try {
      const parsedCost = parseFloat(newLastVendorPrice);
      const simItem = await apiClient.simulateSingleItem({
        product_name: trimmed,
        pkt_size_g: newPktSizeG > 0 ? newPktSizeG : undefined,
        no_bags: newBags > 0 ? newBags : 1,
        units_per_bag: newUnitsPerBag > 0 ? newUnitsPerBag : undefined,
        last_vendor_price: !isNaN(parsedCost) && parsedCost > 0 ? parsedCost : undefined,
        hsn_code: newProductHsn || undefined,
        margin_pct: marginPct,
        lkr_inr_rate: lkrInrRate,
        usd_rate: usdRate,
        freight_per_kg_lkr: freightPerKgLkr,
      });

      setItems((prev) => [...prev, { ...simItem, s_no: prev.length + 1 }]);
      setNewProductName('');
      setNewProductHsn('');
      setNewPktSizeG(1000);
      setNewBags(1);
      setNewUnitsPerBag(20);
      setNewLastVendorPrice('');
    } catch (err) {
      // Fallback local calculation if offline
      const pktG = newPktSizeG > 0 ? newPktSizeG : parsePktSizeGrams(trimmed);
      const totalUnits = newBags * newUnitsPerBag;
      const hist = vendorPrices.find((p) => p.product_name.toLowerCase().includes(trimmed.toLowerCase()));
      const parsedCost = parseFloat(newLastVendorPrice);
      const lastPrice = !isNaN(parsedCost) && parsedCost > 0
        ? parsedCost
        : (hist ? hist.last_price : pktG >= 1000 ? 55 : pktG === 500 ? 35 : 15);
      const vendorName = hist ? hist.vendor_name : 'Estimated';

      const baseCostLkr = lastPrice * lkrInrRate;
      const landed = baseCostLkr * 1.20 + (pktG / 1000) * freightPerKgLkr;
      const pricePerPkt = Math.ceil((landed / (1 - marginPct / 100)) / 10) * 10;

      const newItem: QuotationSimulationItem = {
        s_no: items.length + 1,
        product_name: trimmed.toUpperCase(),
        pkt_size_g: pktG,
        no_bags: newBags,
        units_per_bag: newUnitsPerBag,
        total_unit: totalUnits,
        last_vendor_price: lastPrice,
        last_vendor_currency: 'INR',
        last_vendor_name: vendorName,
        last_shipment_no: hist?.shipment_no || '',
        hsn_code: newProductHsn || '',
        duty_pct: 20,
        landed_cost_lkr: Math.round(landed * 100) / 100,
        price_per_pkt_lkr: pricePerPkt,
        net_sell_amt_lkr: totalUnits * pricePerPkt
      };
      setItems((prev) => [...prev, newItem]);
      setNewProductName('');
      setNewProductHsn('');
      setNewBags(1);
      setNewUnitsPerBag(20);
      setNewLastVendorPrice('');
    } finally {
      setAddingManual(false);
    }
  };

  // Upload Excel sheet of products into Price Simulator
  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    setUploadingExcel(true);
    setImportNotice(null);
    try {
      const result = await apiClient.uploadSimulatorExcel(file, {
        margin_pct: marginPct,
        lkr_inr_rate: lkrInrRate,
        usd_rate: usdRate,
        freight_per_kg_lkr: freightPerKgLkr,
      });

      if (!result.items || result.items.length === 0) {
        alert('No valid product rows found in the uploaded Excel file. Ensure a "Product Name" column is present.');
        return;
      }

      setItems((prev) => {
        const merged = [...prev, ...result.items].map((it, idx) => ({ ...it, s_no: idx + 1 }));
        return merged;
      });

      setImportNotice(
        `Added ${result.imported_count} product(s) from "${file.name}" (${result.matched_history_count} matched with historical vendor prices).`
      );
      setTimeout(() => setImportNotice(null), 6000);
    } catch (err: any) {
      console.error('Excel upload failed:', err);
      alert('Failed to import Excel file: ' + (err.response?.data?.error || err.message || 'Unknown error'));
    } finally {
      setUploadingExcel(false);
    }
  };

  // Add from Historical Price Directory
  const handleAddFromDirectory = (priceRow: any) => {
    const pktG = parsePktSizeGrams(priceRow.product_name);
    const unitsPerBag = priceRow.units_per_carton || (pktG >= 1000 ? 20 : pktG === 500 ? 60 : 100);
    const lastPrice = priceRow.last_price || 50;

    const baseCostLkr = lastPrice * lkrInrRate;
    const landed = baseCostLkr * 1.20 + (pktG / 1000) * freightPerKgLkr;
    const pricePerPkt = Math.ceil((landed / (1 - marginPct / 100)) / 10) * 10;

    const newItem: QuotationSimulationItem = {
      s_no: items.length + 1,
      product_name: priceRow.product_name.toUpperCase(),
      pkt_size_g: pktG,
      no_bags: 10,
      units_per_bag: unitsPerBag,
      total_unit: 10 * unitsPerBag,
      last_vendor_price: lastPrice,
      last_vendor_currency: priceRow.currency || 'INR',
      last_vendor_name: priceRow.vendor_name || 'Vendor',
      last_shipment_no: priceRow.shipment_no || '',
      hsn_code: '',
      duty_pct: 20,
      landed_cost_lkr: Math.round(landed * 100) / 100,
      price_per_pkt_lkr: pricePerPkt,
      net_sell_amt_lkr: (10 * unitsPerBag) * pricePerPkt
    };

    setItems((prev) => [...prev, newItem]);
  };

  // Calculated Totals
  const totals = useMemo(() => {
    const totalBags = items.reduce((acc, it) => acc + (Number(it.no_bags) || 0), 0);
    const totalUnits = items.reduce((acc, it) => acc + (Number(it.total_unit) || 0), 0);
    const totalSellAmtLkr = items.reduce((acc, it) => acc + (Number(it.net_sell_amt_lkr) || 0), 0);
    const totalSellAmtUsd = usdRate > 0 ? totalSellAmtLkr / usdRate : 0;
    return {
      totalBags,
      totalUnits,
      totalSellAmtLkr,
      totalSellAmtUsd
    };
  }, [items, usdRate]);

  // Export to Excel (Exact AEC_17.xlsx)
  const handleExportExcel = async () => {
    if (items.length === 0) return;
    setExporting(true);
    try {
      const blob = await apiClient.exportRoughQuotationExcel({
        title: quotationTitle,
        items
      });

      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${quotationTitle.replace(/[^a-zA-Z0-9_-]/g, '_')}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Export failed:', err);
      alert('Failed to export quotation Excel.');
    } finally {
      setExporting(false);
    }
  };

  // Copy WhatsApp Quotation
  const handleCopyWhatsApp = () => {
    if (items.length === 0) return;

    let text = `*${quotationTitle.toUpperCase()}*\n`;
    if (selectedCustomer) {
      text += `*CUSTOMER:* ${selectedCustomer.name} (${selectedCustomer.code})\n`;
    }
    text += `*A3 EXPRESS CARGO - ROUGH QUOTATION*\n`;
    text += `━━━━━━━━━━━━━━━━━━━━━\n\n`;

    items.forEach((it, i) => {
      text += `${i + 1}. *${it.product_name}*\n`;
      text += `   • Size: ${it.pkt_size_g}g | Qty: ${it.no_bags} Bags (${it.total_unit} pkts)\n`;
      text += `   • Rate: *LKR ${Number(it.price_per_pkt_lkr).toLocaleString('en-US', { minimumFractionDigits: 2 })}* / pkt\n`;
      text += `   • Amount: LKR ${Number(it.net_sell_amt_lkr).toLocaleString('en-US', { minimumFractionDigits: 2 })}\n\n`;
    });

    text += `━━━━━━━━━━━━━━━━━━━━━\n`;
    text += `*TOTAL UNITS:* ${totals.totalUnits.toLocaleString('en-US')}\n`;
    text += `*TOTAL AMOUNT (LKR):* LKR ${totals.totalSellAmtLkr.toLocaleString('en-US', { minimumFractionDigits: 2 })}\n`;
    text += `*TOTAL AMOUNT (USD):* $${totals.totalSellAmtUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}\n\n`;
    text += `_Note: Rough quotation based on estimated freight & import levies. Final invoice subject to confirmed vendor bill._`;

    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 3000);
  };

  // Filtered vendor prices for lookup drawer
  const filteredPrices = useMemo(() => {
    if (!priceSearch.trim()) return vendorPrices;
    const q = priceSearch.toLowerCase();
    return vendorPrices.filter(
      (p) =>
        p.product_name.toLowerCase().includes(q) ||
        (p.vendor_name && p.vendor_name.toLowerCase().includes(q))
    );
  }, [vendorPrices, priceSearch]);

  const selectedShipment = shipments.find((s) => s.id === selectedShipmentId);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 pb-16 overflow-x-clip">
      {/* Top Banner & Title Bar (sticky below Navbar on desktop only so mobile never clips or overlaps) */}
      <div className="bg-white border-b border-slate-200 lg:sticky lg:top-14 z-20 shadow-sm">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-3.5 sm:py-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 sm:gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-md shadow-blue-500/20 shrink-0">
                <Calculator className="w-4.5 h-4.5 sm:w-5 sm:h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">Price Simulator</h1>
                  <span className="px-2 py-0.5 text-[11px] sm:text-xs font-semibold rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                    AEC_17 Engine
                  </span>
                </div>
                <p className="text-xs text-slate-500 line-clamp-2 sm:line-clamp-none">
                  Instant customer rough quotations powered by historical vendor purchase prices & customs duty
                </p>
              </div>
            </div>

            {/* Quick Action Buttons */}
            <div className="grid grid-cols-2 sm:flex sm:items-center sm:flex-wrap gap-2 w-full md:w-auto">
              <button
                type="button"
                onClick={() => setShowPriceDirectory(!showPriceDirectory)}
                className={`col-span-2 sm:col-span-1 px-3 py-2 text-xs font-medium rounded-lg border transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                  showPriceDirectory
                    ? 'bg-blue-50 border-blue-300 text-blue-700 shadow-sm'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Search className="w-3.5 h-3.5 shrink-0" />
                <span>Vendor Price Book ({vendorPrices.length})</span>
              </button>

              <button
                type="button"
                onClick={handleCopyWhatsApp}
                disabled={items.length === 0}
                className="px-3 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white transition-all shadow-sm flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {copied ? <Check className="w-3.5 h-3.5 shrink-0" /> : <Copy className="w-3.5 h-3.5 shrink-0" />}
                <span className="truncate">{copied ? 'Copied!' : 'Copy WhatsApp'}</span>
              </button>

              <button
                type="button"
                onClick={handleExportExcel}
                disabled={exporting || items.length === 0}
                className="px-3 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-all shadow-sm flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{exporting ? 'Exporting...' : 'Export Excel'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-4 sm:pt-6 space-y-4 sm:space-y-6">
        {/* Configuration Bar */}
        <div className="bg-white rounded-xl border border-slate-200 p-3.5 sm:p-5 shadow-sm space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4 items-end">
            {/* Search & Select Customer */}
            <div className="relative" ref={customerBoxRef}>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5 flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-blue-600" />
                  <span>Search & Select Customer</span>
                </span>
                {selectedCustomer && (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                    {selectedCustomer.code}
                  </span>
                )}
              </label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={customerSearchQuery}
                  onFocus={() => setCustomerDropdownOpen(true)}
                  onChange={(e) => {
                    setCustomerSearchQuery(e.target.value);
                    setCustomerDropdownOpen(true);
                    if (selectedCustomer && e.target.value !== selectedCustomer.name) {
                      setSelectedCustomer(null);
                    }
                  }}
                  placeholder="Search customer name or code..."
                  className="w-full text-sm rounded-lg border border-slate-300 bg-white py-2 pl-8 pr-14 text-slate-900 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 font-medium"
                />
                <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                  {(customerSearchQuery || selectedCustomer) && (
                    <button
                      type="button"
                      onClick={handleClearCustomer}
                      title="Clear customer"
                      className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setCustomerDropdownOpen(!customerDropdownOpen)}
                    className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <ChevronDown className={`w-3.5 h-3.5 transition-transform ${customerDropdownOpen ? 'rotate-180' : ''}`} />
                  </button>
                </div>
              </div>

              {customerDropdownOpen && (
                <div className="absolute z-40 mt-1 w-full bg-white border border-slate-200 rounded-xl shadow-xl max-h-64 overflow-y-auto py-1">
                  {filteredCustomers.length === 0 ? (
                    <div className="px-3 py-4 text-center text-xs text-slate-400">
                      No customers matched "{customerSearchQuery}".
                    </div>
                  ) : (
                    filteredCustomers.map((cust) => {
                      const isSelected = selectedCustomer?.id === cust.id;
                      return (
                        <button
                          key={cust.id}
                          type="button"
                          onClick={() => handleSelectCustomer(cust)}
                          className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            isSelected ? 'bg-blue-50 text-blue-800' : 'hover:bg-slate-50 text-slate-800'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-bold truncate">{cust.name}</div>
                            <div className="text-[10px] text-slate-500 truncate">
                              {cust.country || 'Sri Lanka'}
                              {cust.phone ? ` • ${cust.phone}` : ''}
                            </div>
                          </div>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 shrink-0">
                            {cust.code}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {/* Shipment Selection */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Load Demands from Shipment (Optional):
              </label>
              <div className="flex items-center gap-2 min-w-0">
                <select
                  value={selectedShipmentId || ''}
                  onChange={(e) => {
                    const nextId = Number(e.target.value) || null;
                    setSelectedShipmentId(nextId);
                    if (!nextId) {
                      setQuotationTitle(
                        selectedCustomer
                          ? `QUOTATION - ${selectedCustomer.name.toUpperCase()}`
                          : 'QUOTATION - AEC 17'
                      );
                    }
                  }}
                  className="w-full min-w-0 text-sm rounded-lg border border-slate-300 bg-white py-2 px-3 text-slate-900 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 font-medium"
                >
                  <option value="">-- Manual / Excel Only --</option>
                  {shipments.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.shipment_number || s.shipment_no} ({s.destination || 'Sri Lanka'})
                    </option>
                  ))}
                </select>
                {selectedShipment && onNavigateToShipment && (
                  <button
                    type="button"
                    onClick={() => onNavigateToShipment(selectedShipment.id)}
                    title="Open Shipment Details"
                    className="p-2 text-slate-500 hover:text-blue-600 hover:bg-slate-100 rounded-lg transition-colors border border-slate-200 cursor-pointer"
                  >
                    <ExternalLink className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {/* Quotation Title */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Quotation Header:</label>
              <input
                type="text"
                value={quotationTitle}
                onChange={(e) => setQuotationTitle(e.target.value)}
                className="w-full text-sm rounded-lg border border-slate-300 py-2 px-3 text-slate-900 focus:ring-2 focus:ring-blue-500 font-semibold"
                placeholder="QUOTATION - AEC 17"
              />
            </div>

            {/* Target Margin + FX Rates */}
            <div className="grid grid-cols-3 gap-2 items-end">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1.5">Margin %</label>
                <div className="relative">
                  <input
                    type="number"
                    min="0"
                    max="95"
                    step="0.5"
                    value={marginPct}
                    onChange={(e) => setMarginPct(parseFloat(e.target.value) || 0)}
                    className="w-full text-xs rounded-lg border border-slate-300 py-2 px-2.5 pr-6 text-slate-900 font-bold"
                  />
                  <Percent className="w-3 h-3 text-slate-400 absolute right-2 top-2.5" />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1.5">LKR/INR</label>
                <input
                  type="number"
                  step="0.01"
                  value={lkrInrRate}
                  onChange={(e) => setLkrInrRate(parseFloat(e.target.value) || 3.58)}
                  className="w-full text-xs rounded-lg border border-slate-300 py-2 px-2 text-slate-900 font-bold"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1.5">USD/LKR</label>
                <div className="flex gap-1">
                  <input
                    type="number"
                    step="0.05"
                    value={usdRate}
                    onChange={(e) => setUsdRate(parseFloat(e.target.value) || 332.95)}
                    className="w-full text-xs rounded-lg border border-slate-300 py-2 px-2 text-slate-900 font-bold"
                  />
                  <button
                    type="button"
                    onClick={handleRecalculate}
                    title="Recalculate all prices with current margin & FX rates"
                    className="px-2.5 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-lg transition-colors flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Excel Upload Notice Banner */}
        {importNotice && (
          <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between shadow-xs">
            <span className="flex items-center gap-2">
              <Check className="w-4 h-4 text-emerald-600" />
              {importNotice}
            </span>
            <button
              type="button"
              onClick={() => setImportNotice(null)}
              className="text-emerald-600 hover:text-emerald-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* KPI Cards Matching AEC_17 Totals */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Total Bags / Cartons</p>
              <p className="text-2xl font-bold text-slate-900 mt-1">
                {totals.totalBags.toLocaleString('en-US')}
              </p>
              <p className="text-xs text-slate-400 mt-0.5">{items.length} unique product lines</p>
            </div>
            <div className="w-11 h-11 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Package className="w-6 h-6" />
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Total Packets / Units</p>
              <p className="text-2xl font-bold text-blue-700 mt-1">
                {totals.totalUnits.toLocaleString('en-US')}
              </p>
              <p className="text-xs text-slate-400 mt-0.5">Sum of all carton contents</p>
            </div>
            <div className="w-11 h-11 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
              <Layers className="w-6 h-6" />
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Net Sell Amount (LKR)</p>
              <p className="text-2xl font-bold text-emerald-700 mt-1">
                Rs {totals.totalSellAmtLkr.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
              <p className="text-xs text-emerald-600 mt-0.5 font-medium">Formula: =E*F column sum</p>
            </div>
            <div className="w-11 h-11 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <TrendingUp className="w-6 h-6" />
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-slate-500 uppercase tracking-wider">Equivalent USD Amount</p>
              <p className="text-2xl font-bold text-slate-900 mt-1">
                ${totals.totalSellAmtUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
              <p className="text-xs text-slate-400 mt-0.5">@ {usdRate} LKR/USD</p>
            </div>
            <div className="w-11 h-11 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
              <DollarSign className="w-6 h-6" />
            </div>
          </div>
        </div>

        {/* Historical Price Directory Drawer (Collapsible) */}
        {showPriceDirectory && (
          <div className="bg-white rounded-xl border border-blue-200 p-3.5 sm:p-5 shadow-md">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 mb-3">
              <div className="flex items-center gap-2 flex-wrap">
                <Search className="w-4 h-4 text-blue-600 shrink-0" />
                <h3 className="text-sm font-bold text-slate-900">Historical Vendor Purchase Prices</h3>
                <span className="text-xs text-slate-500">Click any item to add to quote</span>
              </div>
              <div className="w-full sm:w-64">
                <input
                  type="text"
                  value={priceSearch}
                  onChange={(e) => setPriceSearch(e.target.value)}
                  placeholder="Filter product or vendor..."
                  className="w-full text-xs rounded-lg border border-slate-300 py-1.5 px-3 text-slate-800"
                />
              </div>
            </div>

            <div className="max-h-60 overflow-y-auto border border-slate-100 rounded-lg">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 font-semibold sticky top-0">
                  <tr>
                    <th className="py-2 px-3">Product Name</th>
                    <th className="py-2 px-3">Last Purchase Price</th>
                    <th className="py-2 px-3">Pack Config</th>
                    <th className="py-2 px-3">Vendor</th>
                    <th className="py-2 px-3">Shipment Ref</th>
                    <th className="py-2 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPrices.slice(0, 25).map((row, idx) => (
                    <tr key={idx} className="hover:bg-blue-50/50 transition-colors">
                      <td className="py-2 px-3 font-semibold text-slate-800">{row.product_name}</td>
                      <td className="py-2 px-3 font-bold text-emerald-700">
                        ₹{Number(row.last_price).toFixed(2)} {row.currency || 'INR'}
                      </td>
                      <td className="py-2 px-3 text-slate-600">
                        {row.units_per_carton || 1} units/ctn ({Number(row.unit_weight_val || 1) * 1000}g)
                      </td>
                      <td className="py-2 px-3 text-slate-700">{row.vendor_name || 'Vendor'}</td>
                      <td className="py-2 px-3 text-slate-500">{row.shipment_no || '-'}</td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleAddFromDirectory(row)}
                          className="px-2.5 py-1 text-xs font-semibold rounded bg-blue-100 hover:bg-blue-200 text-blue-800 transition-colors cursor-pointer"
                        >
                          + Add to Quote
                        </button>
                      </td>
                    </tr>
                  ))}
                  {filteredPrices.length === 0 && (
                    <tr>
                      <td colSpan={6} className="text-center py-4 text-slate-400">
                        No vendor prices matched "{priceSearch}".
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Quotation Table Matching AEC_17.xlsx Exactly */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-visible">
          <div className="p-4 border-b border-slate-200 bg-slate-50/80 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 rounded-t-xl">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base font-bold text-slate-900 tracking-tight">
                  {quotationTitle.toUpperCase()}
                </h2>
                {selectedCustomer && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded-full bg-blue-100 text-blue-800 border border-blue-200">
                    <Users className="w-3 h-3" />
                    {selectedCustomer.name} ({selectedCustomer.code})
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Add products manually below or upload an Excel sheet. Landed formula: Base + Duty + {freightPerKgLkr} LKR/KG ({marginPct}% margin)
              </p>
            </div>

            {/* Excel Upload, Template, Manual Scroll & Clear Actions */}
            <div className="flex items-center flex-wrap gap-2">
              <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5 shadow-2xs">
                <button
                  type="button"
                  onClick={() => apiClient.downloadSimulatorTemplate()}
                  className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:text-blue-700 hover:bg-slate-50 rounded-md transition-colors flex items-center gap-1.5 cursor-pointer"
                  title="Download sample Excel template for adding products"
                >
                  <Download className="w-3.5 h-3.5 text-blue-600" />
                  <span>Template</span>
                </button>
                <span className="w-px h-4 bg-slate-200"></span>
                <label className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:text-emerald-700 hover:bg-emerald-50/60 rounded-md transition-colors flex items-center gap-1.5 cursor-pointer">
                  {uploadingExcel ? (
                    <Loader2 className="w-3.5 h-3.5 text-emerald-600 animate-spin" />
                  ) : (
                    <UploadCloud className="w-3.5 h-3.5 text-emerald-600" />
                  )}
                  <span>{uploadingExcel ? 'Importing...' : 'Upload Excel'}</span>
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleExcelUpload}
                    disabled={uploadingExcel}
                    className="hidden"
                  />
                </label>
              </div>

              <button
                type="button"
                onClick={() => manualSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Manually</span>
              </button>

              {items.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('Clear all product lines from the simulator table?')) {
                      setItems([]);
                    }
                  }}
                  className="px-2.5 py-1.5 text-xs font-semibold rounded-lg text-rose-600 hover:bg-rose-50 border border-rose-200 transition-colors flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear</span>
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-300 text-xs font-bold text-slate-700 uppercase tracking-wider">
                  <th className="py-3 px-3 w-12 text-center">S.No</th>
                  <th className="py-3 px-4 min-w-[260px]">Product Name</th>
                  <th className="py-3 px-3 w-28 text-right">Pkt Size (g)</th>
                  <th className="py-3 px-3 w-28 text-right">No. Bag (Qty)</th>
                  <th className="py-3 px-3 w-32 text-right">Total Unit</th>
                  <th className="py-3 px-3 w-36 text-right">Price/Pkt (LKR)</th>
                  <th className="py-3 px-4 w-44 text-right">Net Sell Amt (LKR)</th>
                  <th className="py-3 px-3 w-16 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-400">
                      <RefreshCw className="w-6 h-6 animate-spin mx-auto mb-2 text-blue-500" />
                      Loading quotation requirements and historical prices...
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center">
                      <div className="max-w-md mx-auto space-y-3">
                        <p className="text-sm font-semibold text-slate-600">
                          No products added yet
                        </p>
                        <p className="text-xs text-slate-400">
                          Select a customer above, then add products manually using the form below or upload an Excel sheet.
                        </p>
                        <div className="flex items-center justify-center gap-2 pt-1">
                          <label className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer">
                            <UploadCloud className="w-3.5 h-3.5" />
                            <span>Upload Excel Sheet</span>
                            <input
                              type="file"
                              accept=".xlsx,.xls,.csv"
                              onChange={handleExcelUpload}
                              disabled={uploadingExcel}
                              className="hidden"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => apiClient.downloadSimulatorTemplate()}
                            className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 transition-colors flex items-center gap-1.5 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5 text-blue-600" />
                            <span>Download Template</span>
                          </button>
                        </div>
                      </div>
                    </td>
                  </tr>
                ) : (
                  items.map((it, idx) => (
                    <tr key={idx} className="hover:bg-slate-50/80 transition-colors">
                      {/* S.No */}
                      <td className="py-2.5 px-3 text-center text-xs font-medium text-slate-500">
                        {it.s_no}
                      </td>

                      {/* Product Name & Source Badge */}
                      <td className="py-2.5 px-4">
                        <div className="font-bold text-slate-900 text-sm">{it.product_name}</div>
                        <div className="flex items-center flex-wrap gap-2 mt-0.5">
                          <span className="text-[11px] text-slate-500 font-medium flex items-center gap-1">
                            Last Vendor Cost:
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={it.last_vendor_price}
                              onChange={(e) => handleUpdateItem(idx, 'last_vendor_price', parseFloat(e.target.value) || 0)}
                              className="w-16 text-right text-[11px] font-bold text-emerald-700 border border-slate-200 rounded px-1 py-0.5 bg-white"
                              title="Edit last vendor cost (INR) to recalculate price"
                            />
                            {it.last_vendor_name && <span>({it.last_vendor_name})</span>}
                          </span>
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                            Landed: Rs {it.landed_cost_lkr}
                          </span>
                        </div>
                      </td>

                      {/* Packet Size (G) */}
                      <td className="py-2.5 px-3 text-right">
                        <input
                          type="number"
                          step="1"
                          value={it.pkt_size_g}
                          onChange={(e) => handleUpdateItem(idx, 'pkt_size_g', parseFloat(e.target.value) || 0)}
                          className="w-20 text-right text-xs py-1 px-2 rounded border border-slate-200 focus:border-blue-500 font-medium"
                        />
                      </td>

                      {/* No. Bag (Qty) */}
                      <td className="py-2.5 px-3 text-right">
                        <input
                          type="number"
                          step="1"
                          min="0"
                          value={it.no_bags}
                          onChange={(e) => handleUpdateItem(idx, 'no_bags', parseFloat(e.target.value) || 0)}
                          className="w-20 text-right text-xs py-1 px-2 rounded border border-slate-200 focus:border-blue-500 font-bold text-slate-900"
                        />
                      </td>

                      {/* Total Unit (no_bags * units_per_bag) */}
                      <td className="py-2.5 px-3 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <input
                            type="number"
                            step="1"
                            min="0"
                            value={it.total_unit}
                            onChange={(e) => handleUpdateItem(idx, 'total_unit', parseFloat(e.target.value) || 0)}
                            className="w-24 text-right text-xs py-1 px-2 rounded border border-slate-200 focus:border-blue-500 font-bold text-blue-700 bg-blue-50/30"
                          />
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5 text-right flex items-center justify-end gap-1">
                          <span>(</span>
                          <input
                            type="number"
                            min="1"
                            value={it.units_per_bag}
                            onChange={(e) => handleUpdateItem(idx, 'units_per_bag', parseInt(e.target.value, 10) || 1)}
                            className="w-10 text-right text-[10px] border-b border-slate-300 bg-transparent text-slate-600 font-semibold focus:outline-none"
                          />
                          <span>/ bag)</span>
                        </div>
                      </td>

                      {/* Price/Pkt (LKR) */}
                      <td className="py-2.5 px-3 text-right">
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          value={it.price_per_pkt_lkr}
                          onChange={(e) => handleUpdateItem(idx, 'price_per_pkt_lkr', parseFloat(e.target.value) || 0)}
                          className="w-28 text-right text-xs py-1 px-2 rounded border border-slate-300 focus:border-blue-500 font-bold text-emerald-800 bg-emerald-50/40"
                        />
                      </td>

                      {/* Net Sell Amt (LKR) Formula = E*F */}
                      <td className="py-2.5 px-4 text-right font-bold text-slate-900">
                        {Number(it.net_sell_amt_lkr).toLocaleString('en-US', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2
                        })}
                      </td>

                      {/* Action */}
                      <td className="py-2.5 px-3 text-center">
                        <button
                          type="button"
                          onClick={() => handleRemoveItem(idx)}
                          className="p-1 text-slate-400 hover:text-red-600 rounded transition-colors cursor-pointer"
                          title="Remove item"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>

              {/* Total Summary Row (Matches AEC_17 =SUM(G4:G23)) */}
              <tfoot>
                <tr className="bg-slate-100/90 border-t-2 border-slate-800 font-bold text-slate-900 text-sm">
                  <td colSpan={3} className="py-3 px-4 text-left uppercase tracking-wider text-xs font-extrabold">
                    TOTAL SUMMARY
                  </td>
                  <td className="py-3 px-3 text-right font-extrabold text-slate-900">
                    {totals.totalBags.toLocaleString('en-US')}
                  </td>
                  <td className="py-3 px-3 text-right font-extrabold text-blue-700">
                    {totals.totalUnits.toLocaleString('en-US')}
                  </td>
                  <td className="py-3 px-3 text-right text-xs text-slate-500 font-semibold">
                    Formula: =E*F
                  </td>
                  <td className="py-3 px-4 text-right font-black text-emerald-800 text-base">
                    Rs {totals.totalSellAmtLkr.toLocaleString('en-US', {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2
                    })}
                  </td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Add Product Manually Bar at Bottom */}
          <div ref={manualSectionRef} className="p-3.5 sm:p-4 bg-slate-50 border-t border-slate-200 rounded-b-xl space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
              <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <Plus className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>Add Product Manually (Search Catalog or type any product)</span>
              </span>
              <span className="text-[11px] text-slate-500">
                Leave Cost (₹) blank to auto-fetch Last Vendor Price
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-12 gap-2.5 items-end">
              <div className="col-span-2 sm:col-span-4 lg:col-span-5">
                <label className="block text-[10px] font-semibold text-slate-500 uppercase mb-1">
                  Product Name (Search or Type)
                </label>
                <ProductSearchSelect
                  value={newProductName}
                  onChange={handleManualNameChange}
                  onSelectProduct={handleSelectManualProduct}
                  placeholder="Search product or type e.g. NAGA GRAM FLOUR 500G..."
                />
              </div>

              <div className="col-span-1 lg:col-span-1">
                <label className="block text-[10px] font-semibold text-slate-500 uppercase mb-1">
                  Pkt (g)
                </label>
                <input
                  type="number"
                  min="1"
                  value={newPktSizeG}
                  onChange={(e) => setNewPktSizeG(parseInt(e.target.value, 10) || 0)}
                  className="w-full text-xs rounded-lg border border-slate-300 bg-white py-2 px-2 text-right text-slate-900 font-medium"
                />
              </div>

              <div className="col-span-1 lg:col-span-1">
                <label className="block text-[10px] font-semibold text-slate-500 uppercase mb-1">
                  No. Bags
                </label>
                <input
                  type="number"
                  min="1"
                  value={newBags}
                  onChange={(e) => setNewBags(parseInt(e.target.value, 10) || 1)}
                  className="w-full text-xs rounded-lg border border-slate-300 bg-white py-2 px-2 text-right text-slate-900 font-bold"
                />
              </div>

              <div className="col-span-1 lg:col-span-2">
                <label className="block text-[10px] font-semibold text-slate-500 uppercase mb-1">
                  Units / Bag
                </label>
                <input
                  type="number"
                  min="1"
                  value={newUnitsPerBag}
                  onChange={(e) => setNewUnitsPerBag(parseInt(e.target.value, 10) || 1)}
                  className="w-full text-xs rounded-lg border border-slate-300 bg-white py-2 px-2 text-right text-slate-900 font-medium"
                />
              </div>

              <div className="col-span-1 lg:col-span-2">
                <label className="block text-[10px] font-semibold text-slate-500 uppercase mb-1">
                  Vendor Cost (₹ Opt.)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={newLastVendorPrice}
                  onChange={(e) => setNewLastVendorPrice(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAddItem();
                  }}
                  placeholder="Auto"
                  className="w-full text-xs rounded-lg border border-slate-300 bg-white py-2 px-2.5 text-right text-emerald-700 font-bold"
                />
              </div>

              <div className="col-span-2 sm:col-span-4 lg:col-span-1">
                <button
                  type="button"
                  onClick={handleAddItem}
                  disabled={addingManual || !newProductName.trim()}
                  className="w-full px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold shadow-sm transition-colors flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  {addingManual ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  <span>Add</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
