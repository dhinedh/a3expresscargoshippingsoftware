import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Copy,
  Plus,
  Trash2,
  TrendingUp,
  DollarSign,
  Package,
  Layers,
  Check,
  Search,
  Percent,
  FileSpreadsheet,
  FileText,
  UploadCloud,
  ChevronUp,
  Users,
  X,
  ChevronDown,
  Loader2,
  RotateCcw,
  Sparkles,
  BookOpen
} from 'lucide-react';
import { apiClient } from '../api/client';
import { ProductSearchSelect, type ProductOption } from '../components/ProductSearchSelect';
import type { Customer, QuotationSimulationItem } from '../types';

interface PriceSimulatorPageProps {
  initialShipmentId?: number | null;
  onNavigateToShipment?: (shipmentId: number) => void;
}

export const PriceSimulatorPage: React.FC<PriceSimulatorPageProps> = ({
  initialShipmentId
}) => {
  const [selectedShipmentId] = useState<number | null>(initialShipmentId || null);

  // Customer search & selection state
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [customerSearchQuery, setCustomerSearchQuery] = useState('');
  const [customerDropdownOpen, setCustomerDropdownOpen] = useState(false);
  const [customerLastOrder, setCustomerLastOrder] = useState<{
    shipment_id: number | null;
    shipment_no: string | null;
    items: QuotationSimulationItem[];
  } | null>(null);
  const [loadingLastOrder, setLoadingLastOrder] = useState(false);
  const customerBoxRef = useRef<HTMLDivElement>(null);

  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [uploadingExcel, setUploadingExcel] = useState(false);
  const [dragOverExcel, setDragOverExcel] = useState(false);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: 'emerald' | 'blue' } | null>(null);

  // Pricing levers
  const [marginPct, setMarginPct] = useState<number>(15);
  const [lkrInrRate, setLkrInrRate] = useState<number>(3.58);
  const [usdRate, setUsdRate] = useState<number>(332.95);
  const [freightPerKgLkr, setFreightPerKgLkr] = useState<number>(45);
  const [containerMode, setContainerMode] = useState<'LCL' | 'FCL'>('LCL');
  const [indiaExpenseInr, setIndiaExpenseInr] = useState<number>(50000);
  const [slExpenseLkr, setSlExpenseLkr] = useState<number>(500000);
  const [targetCurrency, setTargetCurrency] = useState<'LKR' | 'USD' | 'SGD' | 'AED' | 'MYR'>('LKR');
  const [calculateDuty, setCalculateDuty] = useState<boolean>(true);
  const [ratesExpanded, setRatesExpanded] = useState<boolean>(true);
  const [addDetailsExpanded, setAddDetailsExpanded] = useState<boolean>(true);
  const [quotationTitle, setQuotationTitle] = useState<string>('QUOTATION - AEC 17');

  // Items table
  const [items, setItems] = useState<QuotationSimulationItem[]>([]);
  const [ltpMap, setLtpMap] = useState<Record<string, any>>({});

  useEffect(() => {
    const baseUrl = import.meta.env.VITE_API_BASE_URL || '';
    fetch(`${baseUrl}/api/v1/quotation-simulator/ltp`)
      .then((r) => (r.ok ? r.json() : { ltp: {} }))
      .then((d) => {
        if (d?.ltp) setLtpMap(d.ltp);
      })
      .catch(() => { });
  }, []);

  // Vendor Price Book drawer
  const [vendorPrices, setVendorPrices] = useState<any[]>([]);
  const [showPriceDirectory, setShowPriceDirectory] = useState(false);
  const [priceSearch, setPriceSearch] = useState('');

  // Top Quick-Add Manual Product composer
  const [newProductName, setNewProductName] = useState('');
  const [newProductHsn, setNewProductHsn] = useState('');
  const [newPktSizeG, setNewPktSizeG] = useState<number>(1000);
  const [newBags, setNewBags] = useState<number>(1);
  const [newUnitsPerBag, setNewUnitsPerBag] = useState<number>(20);
  const [newLastVendorPrice, setNewLastVendorPrice] = useState<string>('');
  const [newDutyPerPktLkr, setNewDutyPerPktLkr] = useState<string>('');
  const [matchedPreview, setMatchedPreview] = useState<{ price: number; vendor: string } | null>(null);
  const [addingManual, setAddingManual] = useState(false);

  // Load customers & vendor price directory on mount
  useEffect(() => {
    loadCustomers();
    loadVendorPrices();
    if (initialShipmentId) {
      runSimulation(initialShipmentId);
    }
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

  const showToastNotice = (text: string, tone: 'emerald' | 'blue' = 'emerald') => {
    setNotice({ text, tone });
    setTimeout(() => setNotice(null), 5000);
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

  // Recalculate helper for a single item when pricing levers change
  const recalculateRow = (
    item: QuotationSimulationItem,
    margin: number,
    fxInr: number,
    fxUsd: number,
    freightKg: number,
    explicitDutyLkr?: number
  ): QuotationSimulationItem => {
    const pktKg = item.pkt_size_g / 1000;
    const baseCostLkr =
      item.last_vendor_currency === 'INR'
        ? item.last_vendor_price * fxInr
        : item.last_vendor_price * fxUsd;

    const freightLkr = pktKg * freightKg;
    const cifLkr = baseCostLkr + freightLkr;

    const dutyPerPkt =
      explicitDutyLkr !== undefined
        ? Math.round(explicitDutyLkr * 100) / 100
        : Math.round(cifLkr * ((item.duty_pct || 0) / 100) * 100) / 100;
    const nextDutyPct =
      explicitDutyLkr !== undefined
        ? (cifLkr > 0 ? Math.round((dutyPerPkt / cifLkr) * 1000) / 10 : 0)
        : (item.duty_pct || 0);

    const landedCost = cifLkr + dutyPerPkt;
    const calculatedPrice = Math.round(landedCost * ((100 + margin) / 100));
    const pricePerPkt = calculatedPrice > 0 ? calculatedPrice : 100;
    const netSell = Math.round(item.total_unit * pricePerPkt * 100) / 100;
    const totalDuty = Math.round(dutyPerPkt * item.total_unit * 100) / 100;

    return {
      ...item,
      duty_pct: nextDutyPct,
      duty_per_pkt_lkr: dutyPerPkt,
      total_duty_lkr: totalDuty,
      landed_cost_lkr: Math.round(landedCost * 100) / 100,
      price_per_pkt_lkr: pricePerPkt,
      net_sell_amt_lkr: netSell
    };
  };

  const applyPricingLevers = (
    nextMargin: number,
    nextInrRate: number,
    nextUsdRate: number,
    nextFreightKg: number
  ) => {
    setItems((prev) =>
      prev.map((it) => recalculateRow(it, nextMargin, nextInrRate, nextUsdRate, nextFreightKg))
    );
  };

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
        const matched: Customer = customers.find((c) => c.id === primary.id) || {
          id: primary.id,
          name: primary.name,
          code: primary.code,
          country: primary.country || 'Sri Lanka',
          phone: primary.phone,
          created_at: ''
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
      if (sim.items.length > 0) {
        showToastNotice(`Loaded ${sim.items.length} products from ${sim.shipment_no || 'shipment'}.`, 'blue');
      } else {
        showToastNotice(`${sim.shipment_no || 'Selected shipment'} has no requirements yet. Add products below or upload Excel.`, 'blue');
      }
    } catch (err) {
      console.error('Simulation failed:', err);
    } finally {
      setLoading(false);
    }
  };

  // Handle selecting a customer + check their most recent shipment items
  const handleSelectCustomer = async (customer: Customer) => {
    setSelectedCustomer(customer);
    setCustomerSearchQuery(customer.name);
    setCustomerDropdownOpen(false);
    setCustomerLastOrder(null);
    setQuotationTitle(`QUOTATION - ${customer.name.toUpperCase()}`);

    setLoadingLastOrder(true);
    try {
      const last = await apiClient.getCustomerLastSimulatorItems(customer.id, {
        margin_pct: marginPct,
        lkr_inr_rate: lkrInrRate,
        usd_rate: usdRate,
        freight_per_kg_lkr: freightPerKgLkr
      });
      if (last.items && last.items.length > 0) {
        setCustomerLastOrder({
          shipment_id: last.shipment_id,
          shipment_no: last.shipment_no,
          items: last.items
        });
      }
    } catch (err) {
      console.error('Failed to check customer history:', err);
    } finally {
      setLoadingLastOrder(false);
    }
  };

  const handleLoadCustomerLastOrder = () => {
    if (!customerLastOrder || customerLastOrder.items.length === 0) return;
    setItems((prev) => {
      const combined = [...prev, ...customerLastOrder.items].map((it, idx) => ({ ...it, s_no: idx + 1 }));
      return combined;
    });
    showToastNotice(
      `Loaded ${customerLastOrder.items.length} items from ${selectedCustomer?.name}'s last order (${customerLastOrder.shipment_no}).`,
      'emerald'
    );
    setCustomerLastOrder(null);
  };

  const handleClearCustomer = () => {
    setSelectedCustomer(null);
    setCustomerSearchQuery('');
    setCustomerLastOrder(null);
    setQuotationTitle(selectedShipmentId ? `QUOTATION - SHP-${selectedShipmentId}` : 'QUOTATION - AEC 17');
  };

  // Update a single item cell
  const handleUpdateItem = (index: number, field: keyof QuotationSimulationItem, value: any) => {
    setItems((prev) => {
      const updated = [...prev];
      let target = { ...updated[index], [field]: value };

      if (field === 'no_bags' || field === 'units_per_bag') {
        target.total_unit = Math.round(Number(target.no_bags || 0) * Number(target.units_per_bag || 1));
        target.net_sell_amt_lkr = Math.round(target.total_unit * Number(target.price_per_pkt_lkr || 0));
        target.total_duty_lkr = Math.round((Number(target.duty_per_pkt_lkr) || 0) * target.total_unit * 100) / 100;
      } else if (field === 'total_unit') {
        target.net_sell_amt_lkr = Math.round(Number(value || 0) * Number(target.price_per_pkt_lkr || 0));
        target.total_duty_lkr = Math.round((Number(target.duty_per_pkt_lkr) || 0) * Number(value || 0) * 100) / 100;
      } else if (field === 'price_per_pkt_lkr') {
        target.net_sell_amt_lkr = Math.round(Number(target.total_unit || 0) * Number(value || 0));
      } else if (field === 'duty_per_pkt_lkr') {
        target = recalculateRow(target, marginPct, lkrInrRate, usdRate, freightPerKgLkr, Math.max(0, Number(value) || 0));
      } else if (field === 'pkt_size_g' || field === 'last_vendor_price') {
        target = recalculateRow(target, marginPct, lkrInrRate, usdRate, freightPerKgLkr);
      }

      updated[index] = target;
      return updated;
    });
  };

  // Remove row
  const handleRemoveItem = (index: number) => {
    setItems((prev) => prev.filter((_, i) => i !== index).map((it, idx) => ({ ...it, s_no: idx + 1 })));
  };

  // Handle selecting a product from catalog/tariff search in top manual entry bar
  const handleSelectManualProduct = (prod: ProductOption) => {
    setNewProductName(prod.item_name);
    setNewProductHsn(prod.hs_code || '');

    const pktG = parsePktSizeGrams(prod.item_name);
    setNewPktSizeG(pktG);

    const hist =
      vendorPrices.find(
        (p) => p.product_name.toLowerCase().trim() === prod.item_name.toLowerCase().trim()
      ) ||
      vendorPrices.find((p) =>
        p.product_name.toLowerCase().includes(prod.item_name.toLowerCase().trim())
      );

    if (hist) {
      setNewUnitsPerBag(hist.units_per_carton || (pktG >= 1000 ? 20 : pktG === 500 ? 60 : 100));
      setNewLastVendorPrice(String(hist.last_price));
      setMatchedPreview({ price: Number(hist.last_price), vendor: hist.vendor_name || 'Vendor' });
    } else {
      setNewUnitsPerBag(pktG >= 1000 ? 20 : pktG === 500 ? 60 : 100);
      setNewLastVendorPrice('');
      setMatchedPreview(null);
    }
  };

  // Also update defaults when typing a custom product name manually
  const handleManualNameChange = (val: string) => {
    setNewProductName(val);
    if (!val.trim()) {
      setNewProductHsn('');
      setNewLastVendorPrice('');
      setMatchedPreview(null);
      return;
    }
    const pktG = parsePktSizeGrams(val);
    setNewPktSizeG(pktG);
    const hist = vendorPrices.find((p) => p.product_name.toLowerCase().trim() === val.toLowerCase().trim());
    if (hist) {
      setNewUnitsPerBag(hist.units_per_carton || (pktG >= 1000 ? 20 : pktG === 500 ? 60 : 100));
      setNewLastVendorPrice(String(hist.last_price));
      setMatchedPreview({ price: Number(hist.last_price), vendor: hist.vendor_name || 'Vendor' });
    } else {
      setMatchedPreview(null);
    }
  };

  // Add new product item manually
  const handleAddItem = async () => {
    const trimmed = newProductName.trim();
    if (!trimmed) return;

    setAddingManual(true);
    try {
      const parsedCost = parseFloat(newLastVendorPrice);
      const parsedDuty = parseFloat(newDutyPerPktLkr);
      const simItem = await apiClient.simulateSingleItem({
        product_name: trimmed,
        pkt_size_g: newPktSizeG > 0 ? newPktSizeG : undefined,
        no_bags: newBags > 0 ? newBags : 1,
        units_per_bag: newUnitsPerBag > 0 ? newUnitsPerBag : undefined,
        last_vendor_price: !isNaN(parsedCost) && parsedCost > 0 ? parsedCost : undefined,
        duty_per_pkt_lkr: !isNaN(parsedDuty) && parsedDuty >= 0 ? parsedDuty : undefined,
        hsn_code: newProductHsn || undefined,
        margin_pct: marginPct,
        lkr_inr_rate: lkrInrRate,
        usd_rate: usdRate,
        freight_per_kg_lkr: freightPerKgLkr,
      });

      setItems((prev) => [...prev, { ...simItem, s_no: prev.length + 1 }]);
      setNewProductName('');
      setAddDetailsExpanded(false);
      setRatesExpanded(false);
      setNewProductHsn('');
      setNewPktSizeG(1000);
      setNewBags(1);
      setNewUnitsPerBag(20);
      setNewLastVendorPrice('');
      setNewDutyPerPktLkr('');
      setMatchedPreview(null);
    } catch {
      const pktG = newPktSizeG > 0 ? newPktSizeG : parsePktSizeGrams(trimmed);
      const totalUnits = newBags * newUnitsPerBag;
      const hist = vendorPrices.find((p) => p.product_name.toLowerCase().includes(trimmed.toLowerCase()));
      const parsedCost = parseFloat(newLastVendorPrice);
      const parsedDuty = parseFloat(newDutyPerPktLkr);
      const lastPrice =
        !isNaN(parsedCost) && parsedCost > 0
          ? parsedCost
          : hist
            ? hist.last_price
            : pktG >= 1000
              ? 55
              : pktG === 500
                ? 35
                : 15;
      const vendorName = hist ? hist.vendor_name : 'Estimated';

      const baseCostLkr = lastPrice * lkrInrRate;
      const dutyPerPkt = !isNaN(parsedDuty) && parsedDuty >= 0 ? parsedDuty : Math.round(baseCostLkr * 0.2 * 100) / 100;
      const dutyPct = baseCostLkr > 0 ? Math.round((dutyPerPkt / baseCostLkr) * 1000) / 10 : 20;
      const landed = baseCostLkr + dutyPerPkt + (pktG / 1000) * freightPerKgLkr;
      const divisor = 1 - marginPct / 100;
      const pricePerPkt = divisor > 0 ? Math.ceil(landed / divisor / 10) * 10 : Math.ceil(landed / 10) * 10;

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
        duty_pct: dutyPct,
        duty_per_pkt_lkr: dutyPerPkt,
        total_duty_lkr: Math.round(dutyPerPkt * totalUnits * 100) / 100,
        landed_cost_lkr: Math.round(landed * 100) / 100,
        price_per_pkt_lkr: pricePerPkt,
        net_sell_amt_lkr: totalUnits * pricePerPkt
      };
      setItems((prev) => [...prev, newItem]);
      setNewProductName('');
      setAddDetailsExpanded(false);
      setRatesExpanded(false);
      setNewProductHsn('');
      setNewBags(1);
      setNewUnitsPerBag(20);
      setNewLastVendorPrice('');
      setNewDutyPerPktLkr('');
      setMatchedPreview(null);
    } finally {
      setAddingManual(false);
    }
  };

  // Shared Excel processing function (for file picker or drag-and-drop)
  const processExcelFile = async (file: File) => {
    setUploadingExcel(true);
    try {
      const result = await apiClient.uploadSimulatorExcel(file, {
        margin_pct: marginPct,
        lkr_inr_rate: lkrInrRate,
        usd_rate: usdRate,
        freight_per_kg_lkr: freightPerKgLkr,
      });

      if (!result.items || result.items.length === 0) {
        alert('No valid product rows found in the uploaded file. Ensure a "Product Name" column is present.');
        return;
      }

      setItems(result.items.map((it: any, idx: number) => ({ ...it, s_no: idx + 1 })));
      showToastNotice(
        `Added ${result.imported_count} product(s) from "${file.name}" (${result.matched_history_count} matched with historical vendor prices).`,
        'emerald'
      );
      setAddDetailsExpanded(false);
      setRatesExpanded(false);
    } catch (err: any) {
      console.error('Excel upload failed:', err);
      alert('Failed to import Excel file: ' + (err.response?.data?.error || err.message || 'Unknown error'));
    } finally {
      setUploadingExcel(false);
    }
  };

  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    await processExcelFile(file);
  };

  const handleDropExcel = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOverExcel(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      await processExcelFile(file);
    }
  };

  // Add from Historical Price Directory or Quick-Pick Chip
  const handleAddFromDirectory = async (priceRow: any) => {
    const pktG = parsePktSizeGrams(priceRow.product_name);
    const defaultUnits = pktG >= 1000 ? 20 : pktG === 500 ? 60 : 100;
    const rawUnits = Number(priceRow.units_per_carton) || 0;
    const unitsPerBag = rawUnits > 1 ? rawUnits : defaultUnits;
    const rawPrice = Number(priceRow.last_price) || 50;
    // If stored price is a carton price (e.g. 3000 for 100-unit carton), divide by unitsPerBag
    const lastPrice = rawUnits <= 1 && rawPrice >= 500 && unitsPerBag > 1
      ? Math.round((rawPrice / unitsPerBag) * 100) / 100
      : rawPrice;

    try {
      const simItem = await apiClient.simulateItem({
        product_name: priceRow.product_name.toUpperCase(),
        pkt_size_g: pktG,
        no_bags: 1,
        units_per_bag: unitsPerBag,
        last_vendor_price: lastPrice,
        margin_pct: marginPct,
        lkr_inr_rate: lkrInrRate,
        usd_rate: usdRate,
        freight_per_kg_lkr: freightPerKgLkr,
      });
      setItems((prev) => [...prev, { ...simItem, s_no: prev.length + 1 }]);
      return;
    } catch {
      // Fallback to local calculation if API call fails
    }

    const totalUnits = 10 * unitsPerBag;
    const baseCostLkr = lastPrice * lkrInrRate;
    const dutyPerPkt = Math.round(baseCostLkr * 0.2 * 100) / 100;
    const landed = baseCostLkr + dutyPerPkt + (pktG / 1000) * freightPerKgLkr;
    const divisor = 1 - marginPct / 100;
    const pricePerPkt = divisor > 0 ? Math.ceil(landed / divisor / 10) * 10 : Math.ceil(landed / 10) * 10;

    const newItem: QuotationSimulationItem = {
      s_no: items.length + 1,
      product_name: priceRow.product_name.toUpperCase(),
      pkt_size_g: pktG,
      no_bags: 10,
      units_per_bag: unitsPerBag,
      total_unit: totalUnits,
      last_vendor_price: lastPrice,
      last_vendor_currency: priceRow.currency || 'INR',
      last_vendor_name: priceRow.vendor_name || 'Vendor',
      last_shipment_no: priceRow.shipment_no || '',
      hsn_code: '',
      duty_pct: 20,
      duty_per_pkt_lkr: dutyPerPkt,
      total_duty_lkr: Math.round(dutyPerPkt * totalUnits * 100) / 100,
      landed_cost_lkr: Math.round(landed * 100) / 100,
      price_per_pkt_lkr: pricePerPkt,
      net_sell_amt_lkr: totalUnits * pricePerPkt
    };

    setItems((prev) => [...prev, newItem]);
  };

  // Calculated Totals + Projected Profit/Margin + Total Duty
  const totals = useMemo(() => {
    const totalBags = items.reduce((acc, it) => acc + (Number(it.no_bags) || 0), 0);
    const totalUnits = items.reduce((acc, it) => acc + (Number(it.total_unit) || 0), 0);
    const totalDutyLkr = items.reduce(
      (acc, it) => acc + (Number(it.total_duty_lkr) || ((Number(it.duty_per_pkt_lkr) || 0) * (Number(it.total_unit) || 0))),
      0
    );
    const totalSellAmtLkr = items.reduce((acc, it) => acc + (Number(it.net_sell_amt_lkr) || 0), 0);
    const totalLandedLkr = items.reduce((acc, it) => acc + (Number(it.landed_cost_lkr) || 0) * (Number(it.total_unit) || 0), 0);
    const estProfitLkr = totalSellAmtLkr - totalLandedLkr;
    const realizedMarginPct = totalSellAmtLkr > 0 ? (estProfitLkr / totalSellAmtLkr) * 100 : 0;
    const totalSellAmtUsd = usdRate > 0 ? totalSellAmtLkr / usdRate : 0;
    return {
      totalBags,
      totalUnits,
      totalDutyLkr: Math.round(totalDutyLkr * 100) / 100,
      totalSellAmtLkr,
      totalLandedLkr,
      estProfitLkr,
      realizedMarginPct,
      totalSellAmtUsd
    };
  }, [items, usdRate]);

  const autoSaveQuotation = async () => {
    try {
      await apiClient.saveQuotation({
        customer_id: selectedCustomer?.id || null,
        customer_name: selectedCustomer?.name || 'Walk-in / General',
        margin_pct: marginPct,
        lkr_inr_rate: lkrInrRate,
        inr_usd_rate: lkrInrRate > 0 ? usdRate / lkrInrRate : 92.98,
        total_freight_lkr: indiaExpenseInr * lkrInrRate,
        total_misc_lkr: slExpenseLkr,
        items,
      });
    } catch {
      // Non-blocking auto-save
    }
  };

  // Export to Excel (Exact AEC_17.xlsx)
  const handleExportExcel = async () => {
    if (items.length === 0) return;
    setExporting(true);
    try {
      autoSaveQuotation();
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

  // Export to PDF (A4 Quotation matching AEC_17)
  const handleExportPdf = async () => {
    if (items.length === 0) return;
    setExportingPdf(true);
    try {
      autoSaveQuotation();
      const blob = await apiClient.exportRoughQuotationPdf({
        title: quotationTitle,
        customerName: selectedCustomer?.name,
        customerCode: selectedCustomer?.code,
        usdRate,
        items,
      });

      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${quotationTitle.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error('PDF export failed:', err);
      alert('Failed to export quotation PDF.');
    } finally {
      setExportingPdf(false);
    }
  };

  // Copy WhatsApp Quotation
  const handleCopyWhatsApp = () => {
    if (items.length === 0) return;
    autoSaveQuotation();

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
    text += `_Note: Rough quotation based on estimated freight & customs duty. Final invoice subject to confirmed supplier bill._`;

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

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 pb-24 overflow-x-clip">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-4 sm:pt-5 space-y-4 sm:space-y-5">
        {/* Zone A: Customer Context & Pricing Levers */}
        <div className="bg-white rounded-xl border border-slate-200 p-3.5 sm:p-4 shadow-xs">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-end">
            {/* Primary: Search & Select Customer */}
            <div className="lg:col-span-5 relative" ref={customerBoxRef}>
              <label className="block text-xs font-bold text-slate-700 mb-1.5 flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-blue-600" />
                  <span>1. Who is this quote for?</span>
                </span>
                <span className="flex items-center gap-1.5">
                  {selectedCustomer && (
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                      {selectedCustomer.code}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setRatesExpanded((v) => !v)}
                    className="p-1 rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
                    title={ratesExpanded ? 'Hide rates & margin' : 'Show rates & margin'}
                  >
                    {ratesExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </button>
                </span>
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
                      setCustomerLastOrder(null);
                    }
                  }}
                  placeholder="Search customer by name, code, or phone..."
                  className="w-full text-sm rounded-lg border border-slate-300 bg-white py-2 pl-8 pr-14 text-slate-900 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 font-medium"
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
                          className={`w-full text-left px-3 py-2 text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${isSelected ? 'bg-blue-50 text-blue-800' : 'hover:bg-slate-50 text-slate-800'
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

            {/* Pricing Levers (Auto-recalculate live on change) */}
            <div className={`lg:col-span-7 ${ratesExpanded ? 'grid' : 'hidden lg:grid'} grid-cols-2 sm:grid-cols-4 gap-2 items-end`}>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1.5">Target Margin</label>
                <div className="relative">
                  <input
                    type="number"
                    min="0"
                    max="95"
                    step="0.5"
                    value={marginPct}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value) || 0;
                      setMarginPct(val);
                      applyPricingLevers(val, lkrInrRate, usdRate, freightPerKgLkr);
                    }}
                    className="w-full text-xs rounded-lg border border-slate-300 py-2 px-2.5 pr-6 text-slate-900 font-bold"
                  />
                  <Percent className="w-3 h-3 text-slate-400 absolute right-2 top-2.5" />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1.5">LKR / INR</label>
                <input
                  type="number"
                  step="0.01"
                  value={lkrInrRate}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value) || 3.58;
                    setLkrInrRate(val);
                    applyPricingLevers(marginPct, val, usdRate, freightPerKgLkr);
                  }}
                  className="w-full text-xs rounded-lg border border-slate-300 py-2 px-2.5 text-slate-900 font-bold"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1.5">USD / LKR</label>
                <input
                  type="number"
                  step="0.05"
                  value={usdRate}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value) || 332.95;
                    setUsdRate(val);
                    applyPricingLevers(marginPct, lkrInrRate, val, freightPerKgLkr);
                  }}
                  className="w-full text-xs rounded-lg border border-slate-300 py-2 px-2.5 text-slate-900 font-bold"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1.5">Freight / KG</label>
                <div className="relative">
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={freightPerKgLkr}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value) || 0;
                      setFreightPerKgLkr(val);
                      applyPricingLevers(marginPct, lkrInrRate, usdRate, val);
                    }}
                    className="w-full text-xs rounded-lg border border-slate-300 py-2 px-2.5 pr-8 text-slate-900 font-bold"
                  />
                  <span className="text-[10px] font-semibold text-slate-400 absolute right-2 top-2.5">LKR</span>
                </div>
              </div>
            </div>
          </div>

          {/* Smart 1-Click Repeat Order Offer when a Customer with past history is selected */}
          {(loadingLastOrder || customerLastOrder) && (
            <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
              {loadingLastOrder ? (
                <span className="text-xs text-slate-500 flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                  Checking previous orders for {selectedCustomer?.name}...
                </span>
              ) : customerLastOrder ? (
                <>
                  <span className="text-xs text-slate-600">
                    Found <strong className="text-slate-900">{customerLastOrder.items.length} items</strong> from{' '}
                    <strong className="text-slate-900">{selectedCustomer?.name}</strong>'s previous shipment ({customerLastOrder.shipment_no}).
                  </span>
                  <button
                    type="button"
                    onClick={handleLoadCustomerLastOrder}
                    className="px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Load Previous Order ({customerLastOrder.items.length} items)</span>
                  </button>
                </>
              ) : null}
            </div>
          )}
        </div>

        {/* Toast / Status Banner */}
        {notice && (
          <div
            className={`px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-between shadow-xs border ${notice.tone === 'emerald'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-blue-50 border-blue-200 text-blue-800'
              }`}
          >
            <span className="flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0" />
              <span>{notice.text}</span>
            </span>
            <button type="button" onClick={() => setNotice(null)} className="opacity-70 hover:opacity-100 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Historical Price Book Drawer (Collapsible) */}
        {showPriceDirectory && (
          <div className="bg-white rounded-xl border border-blue-200 p-3.5 sm:p-5 shadow-md">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 mb-3">
              <div className="flex items-center gap-2 flex-wrap">
                <BookOpen className="w-4 h-4 text-blue-600 shrink-0" />
                <h3 className="text-sm font-bold text-slate-900">Supplier Last Price Book</h3>
                <span className="text-xs text-slate-500">Tap any item to add straight into this quotation</span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={priceSearch}
                  onChange={(e) => setPriceSearch(e.target.value)}
                  placeholder="Filter product or supplier..."
                  className="w-full sm:w-64 text-xs rounded-lg border border-slate-300 py-1.5 px-3 text-slate-800"
                />
                <button
                  type="button"
                  onClick={() => setShowPriceDirectory(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="max-h-60 overflow-y-auto border border-slate-100 rounded-lg">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 font-semibold sticky top-0">
                  <tr>
                    <th className="py-2 px-3">Product Name</th>
                    <th className="py-2 px-3">Last Paid Price</th>
                    <th className="py-2 px-3">Packing</th>
                    <th className="py-2 px-3">Supplier</th>
                    <th className="py-2 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredPrices.slice(0, 30).map((row, idx) => (
                    <tr key={idx} className="hover:bg-blue-50/50 transition-colors">
                      <td className="py-2 px-3 font-semibold text-slate-800">{row.product_name}</td>
                      <td className="py-2 px-3 font-bold text-emerald-700">
                        ₹{Number(row.last_price).toFixed(2)} {row.currency || 'INR'}
                      </td>
                      <td className="py-2 px-3 text-slate-600">
                        {row.units_per_carton || 1} units/bag ({Number(row.unit_weight_val || 1) * 1000}g)
                      </td>
                      <td className="py-2 px-3 text-slate-700">{row.vendor_name || 'Vendor'}</td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => handleAddFromDirectory(row)}
                          className="px-2.5 py-1 text-xs font-semibold rounded bg-blue-100 hover:bg-blue-200 text-blue-800 transition-colors cursor-pointer"
                        >
                          + Add
                        </button>
                      </td>
                    </tr>
                  ))}
                  {filteredPrices.length === 0 && (
                    <tr>
                      <td colSpan={5} className="text-center py-4 text-slate-400">
                        No products matched "{priceSearch}".
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Live Quote Summary KPIs (Desktop only) */}
        {items.length > 0 && (
          <>
            <div className="hidden md:flex bg-white rounded-xl border border-slate-200 p-3 shadow-xs flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1.5 font-semibold text-slate-700">
                  <span>Target Currency:</span>
                  <select
                    value={targetCurrency}
                    onChange={(e) => setTargetCurrency(e.target.value as any)}
                    className="px-2 py-1 border border-slate-300 rounded-lg font-bold text-blue-800 bg-white cursor-pointer"
                  >
                    <option value="LKR">LKR (Sri Lankan Rupee)</option>
                    <option value="USD">USD (US Dollar)</option>
                    <option value="SGD">SGD (Singapore Dollar)</option>
                    <option value="AED">AED (UAE Dirham)</option>
                    <option value="MYR">MYR (Malaysian Ringgit)</option>
                  </select>
                </label>

                <label className="flex items-center gap-1.5 font-semibold text-slate-700">
                  <span>Domestic (INR):</span>
                  <input
                    type="number"
                    min="0"
                    value={indiaExpenseInr}
                    onChange={(e) => setIndiaExpenseInr(parseFloat(e.target.value) || 0)}
                    className="w-24 px-2 py-1 border border-slate-300 rounded-lg text-right font-mono"
                  />
                </label>

                <label className="flex items-center gap-1.5 font-semibold text-slate-700">
                  <span>International ({targetCurrency}):</span>
                  <input
                    type="number"
                    min="0"
                    value={slExpenseLkr}
                    onChange={(e) => setSlExpenseLkr(parseFloat(e.target.value) || 0)}
                    className="w-24 px-2 py-1 border border-slate-300 rounded-lg text-right font-mono"
                  />
                </label>
              </div>

              <button
                type="button"
                onClick={() => {
                  const next = !calculateDuty;
                  setCalculateDuty(next);
                  if (!next) {
                    setItems((prev) =>
                      prev.map((it) => {
                        const baseLkr = (Number(it.last_vendor_price) || 0) * lkrInrRate;
                        const landed = Math.round(baseLkr);
                        const price = Math.round(landed * (1 + marginPct / 100));
                        return {
                          ...it,
                          duty_per_pkt_lkr: 0,
                          duty_pct: 0,
                          total_duty_lkr: 0,
                          landed_cost_lkr: landed,
                          price_per_pkt_lkr: price,
                          net_sell_amt_lkr: Math.round(price * (Number(it.total_unit) || 0)),
                        };
                      })
                    );
                  }
                }}
                className={`px-3 py-1.5 rounded-lg font-bold cursor-pointer transition-colors border ${calculateDuty
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                    : 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                  }`}
              >
                {calculateDuty ? 'Calculate Duty: ON' : 'Calculate Duty: OFF (No Duty)'}
              </button>
            </div>

            <div className="hidden md:grid md:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <div className="bg-white rounded-xl border border-slate-200 p-3.5 sm:p-4 shadow-xs flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] sm:text-xs font-semibold text-slate-500 uppercase tracking-wider">Bags / Cartons</p>
                  <p className="text-xl sm:text-2xl font-bold text-slate-900 mt-0.5">
                    {totals.totalBags.toLocaleString('en-US')}
                  </p>
                  <p className="text-[11px] text-slate-400">{items.length} products</p>
                </div>
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                  <Package className="w-5 h-5" />
                </div>
              </div>

              <div className="bg-white rounded-xl border border-slate-200 p-3.5 sm:p-4 shadow-xs flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] sm:text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Packets</p>
                  <p className="text-xl sm:text-2xl font-bold text-blue-700 mt-0.5">
                    {totals.totalUnits.toLocaleString('en-US')}
                  </p>
                  <p className="text-[11px] text-slate-400">Total sellable units</p>
                </div>
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                  <Layers className="w-5 h-5" />
                </div>
              </div>

              <div className="bg-white rounded-xl border border-slate-200 p-3.5 sm:p-4 shadow-xs flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] sm:text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Quote ({targetCurrency})</p>
                  <p className="text-lg sm:text-2xl font-bold text-emerald-700 mt-0.5 truncate">
                    {(() => {
                      const fxFromUsd: Record<string, { rate: number; sym: string }> = {
                        LKR: { rate: usdRate || 332.95, sym: 'Rs ' },
                        USD: { rate: 1, sym: '$' },
                        SGD: { rate: 1.35, sym: 'S$' },
                        AED: { rate: 3.6725, sym: 'AED ' },
                        MYR: { rate: 4.45, sym: 'RM ' },
                      };
                      const cfg = fxFromUsd[targetCurrency] || fxFromUsd.LKR;
                      const val = targetCurrency === 'LKR'
                        ? totals.totalSellAmtLkr
                        : (totals.totalSellAmtLkr / (usdRate || 332.95)) * cfg.rate;
                      return `${cfg.sym}${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                    })()}
                  </p>
                  <p className="text-[11px] text-emerald-600 font-medium truncate">
                    Margin: {totals.realizedMarginPct.toFixed(1)}% • Duty: Rs {totals.totalDutyLkr.toLocaleString('en-US', { maximumFractionDigits: 0 })}
                  </p>
                </div>
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                  <TrendingUp className="w-5 h-5" />
                </div>
              </div>

              <div className="bg-white rounded-xl border border-slate-200 p-3.5 sm:p-4 shadow-xs flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] sm:text-xs font-semibold text-slate-500 uppercase tracking-wider">Equivalent USD</p>
                  <p className="text-xl sm:text-2xl font-bold text-slate-900 mt-0.5 truncate">
                    ${totals.totalSellAmtUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </p>
                  <p className="text-[11px] text-slate-400">@ {usdRate} LKR/USD</p>
                </div>
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                  <DollarSign className="w-5 h-5" />
                </div>
              </div>
            </div>
          </>
        )}

        {/* Main Quotation Builder Card */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-visible">
          {/* Card Header: Search & Select Product Item + Packing/Cost Inputs + Excel Actions */}
          <div className="p-3.5 sm:p-4 border-b border-slate-200 bg-slate-50/70 rounded-t-xl space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                {matchedPreview && (
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                    Last Paid: ₹{matchedPreview.price.toFixed(2)} ({matchedPreview.vendor})
                  </span>
                )}
                {items.length > 0 && (
                  <span className="text-[11px] text-slate-500 font-medium">
                    • {items.length} {items.length === 1 ? 'item' : 'items'} ({totals.totalUnits.toLocaleString('en-US')} pkts)
                  </span>
                )}
              </div>

              {/* Toolbar Actions: Price Book, Excel Import/Template, Export & Clear */}
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  onClick={() => setShowPriceDirectory(!showPriceDirectory)}
                  className={`hidden md:flex px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-all items-center gap-1.5 cursor-pointer ${showPriceDirectory
                    ? 'bg-blue-50 border-blue-300 text-blue-700'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                    }`}
                >
                  <BookOpen className="w-3.5 h-3.5 text-blue-600" />
                  <span>Price Book ({vendorPrices.length})</span>
                </button>

                <div className="inline-flex items-center rounded-lg border border-slate-300 bg-white p-0.5 shadow-2xs">
                  <button
                    type="button"
                    onClick={() => apiClient.downloadSimulatorTemplate()}
                    className="px-2.5 py-1 text-xs font-semibold text-slate-700 hover:text-blue-700 hover:bg-slate-50 rounded-md transition-colors flex items-center gap-1 cursor-pointer"
                    title="Download sample Excel template"
                  >
                    <span>Template</span>
                  </button>
                  <span className="w-px h-3.5 bg-slate-200"></span>
                  <label className="px-2.5 py-1 text-xs font-semibold text-slate-700 hover:text-emerald-700 hover:bg-emerald-50/60 rounded-md transition-colors flex items-center gap-1.5 cursor-pointer">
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

                {items.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={handleCopyWhatsApp}
                      className="hidden md:inline-flex px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white transition-all shadow-xs items-center gap-1.5 cursor-pointer"
                    >
                      {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copied ? 'Copied!' : 'WhatsApp'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleExportExcel}
                      disabled={exporting}
                      className="hidden md:inline-flex px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-all shadow-xs items-center gap-1.5 cursor-pointer disabled:opacity-45"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>{exporting ? 'Exporting...' : 'Download Excel'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleExportPdf}
                      disabled={exportingPdf}
                      className="hidden md:inline-flex px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-rose-600 hover:bg-rose-700 text-white transition-all shadow-xs items-center gap-1.5 cursor-pointer disabled:opacity-45"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>{exportingPdf ? 'Generating...' : 'Download PDF'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm('Clear all product lines from this quotation?')) {
                          setItems([]);
                        }
                      }}
                      className="px-2.5 py-1.5 text-xs font-semibold rounded-lg text-rose-600 hover:bg-rose-50 border border-rose-200 transition-colors flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Clear</span>
                    </button>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => setAddDetailsExpanded((v) => !v)}
                className="p-1 rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 transition-colors cursor-pointer shrink-0"
                title={addDetailsExpanded ? 'Collapse section' : 'Expand section'}
              >
                {addDetailsExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
            </div>

            <div className={`grid grid-cols-2 sm:grid-cols-6 lg:grid-cols-12 gap-2.5 items-end ${addDetailsExpanded ? '' : 'hidden lg:grid'}`}>
              <div className="col-span-2 sm:col-span-6 lg:col-span-4">
                <label className="text-[10px] font-semibold text-slate-500 uppercase mb-1 flex items-center justify-between">
                  <span>Product Name</span>
                  <button
                    type="button"
                    onClick={() => setAddDetailsExpanded((v) => !v)}
                    className="p-0.5 rounded text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
                    title={addDetailsExpanded ? 'Hide item details' : 'Show item details'}
                  >
                    {addDetailsExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                </label>
                <ProductSearchSelect
                  value={newProductName}
                  onChange={handleManualNameChange}
                  onSelectProduct={handleSelectManualProduct}
                  placeholder="Search product item or type custom name..."
                />
              </div>

              <div className={`col-span-1 sm:col-span-1 lg:col-span-1 ${addDetailsExpanded ? '' : 'hidden lg:block'}`}>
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

              <div className={`col-span-1 sm:col-span-1 lg:col-span-1 ${addDetailsExpanded ? '' : 'hidden lg:block'}`}>
                <label className="block text-[10px] font-semibold text-slate-500 uppercase mb-1">
                  Bags
                </label>
                <input
                  type="number"
                  min="1"
                  value={newBags}
                  onChange={(e) => setNewBags(parseInt(e.target.value, 10) || 1)}
                  className="w-full text-xs rounded-lg border border-slate-300 bg-white py-2 px-2 text-right text-slate-900 font-bold"
                />
              </div>

              <div className={`col-span-1 sm:col-span-1 lg:col-span-1 ${addDetailsExpanded ? '' : 'hidden lg:block'}`}>
                <label className="block text-[10px] font-semibold text-slate-500 uppercase mb-1">
                  Units/Bag
                </label>
                <input
                  type="number"
                  min="1"
                  value={newUnitsPerBag}
                  onChange={(e) => setNewUnitsPerBag(parseInt(e.target.value, 10) || 1)}
                  className="w-full text-xs rounded-lg border border-slate-300 bg-white py-2 px-2 text-right text-slate-900 font-medium"
                />
              </div>

              <div className={`col-span-1 sm:col-span-1 lg:col-span-2 ${addDetailsExpanded ? '' : 'hidden lg:block'}`}>
                <label className="block text-[10px] font-semibold text-slate-500 uppercase mb-1">
                  Supplier Cost (₹)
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

              <div className="hidden md:block col-span-1 sm:col-span-1 lg:col-span-2">
                <label className="block text-[10px] font-semibold text-purple-700 uppercase mb-1">
                  Duty / Pkt (LKR)
                </label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={newDutyPerPktLkr}
                  onChange={(e) => setNewDutyPerPktLkr(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAddItem();
                  }}
                  placeholder="Auto"
                  className="w-full text-xs rounded-lg border border-purple-200 bg-purple-50/40 py-2 px-2.5 text-right text-purple-800 font-bold"
                />
              </div>

              <div className="col-span-1 sm:col-span-1 lg:col-span-1">
                <button
                  type="button"
                  onClick={handleAddItem}
                  disabled={addingManual || !newProductName.trim()}
                  className="w-full px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold shadow-xs transition-colors flex items-center justify-center gap-1 cursor-pointer disabled:opacity-45"
                >
                  {addingManual ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  <span>Add</span>
                </button>
              </div>
            </div>
          </div>

          {/* Zone C vs Zone D: Smart Empty State OR Desktop Table + Mobile Cards */}
          {loading ? (
            <div className="py-16 text-center text-slate-400 text-sm">
              <Loader2 className="w-7 h-7 animate-spin mx-auto mb-2.5 text-blue-500" />
              Loading products & latest supplier rates...
            </div>
          ) : items.length === 0 ? (
            <div className="p-5 sm:p-8 space-y-6">
              {/* Drag & Drop Excel Import Zone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverExcel(true);
                }}
                onDragLeave={() => setDragOverExcel(false)}
                onDrop={handleDropExcel}
                className={`hidden md:block border-2 border-dashed rounded-xl p-6 text-center transition-all ${dragOverExcel
                  ? 'border-emerald-500 bg-emerald-50/70'
                  : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
                  }`}
              >
                <UploadCloud className={`w-8 h-8 mx-auto mb-2 ${dragOverExcel ? 'text-emerald-600' : 'text-slate-400'}`} />
                <p className="text-sm font-bold text-slate-800">
                  Start your quotation by searching above, or drop a customer Excel sheet here
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  Supports .xlsx, .xls, or .csv product lists — last vendor prices & duties fill in automatically
                </p>
                <div className="flex items-center justify-center gap-4 mt-4 flex-wrap">
                  <label className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer">
                    <UploadCloud className="w-3.5 h-3.5" />
                    <span>{uploadingExcel ? 'Uploading...' : 'Browse Excel / CSV'}</span>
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
                    className="text-xs font-semibold text-blue-600 hover:text-blue-800 underline underline-offset-2 cursor-pointer"
                  >
                    Download sample .xlsx format
                  </button>
                </div>
              </div>

              {/* 1-Click Quick-Pick Frequent Items from Vendor Price Book */}
              {vendorPrices.length > 0 && (
                <div className="hidden md:block space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-600 uppercase tracking-wider flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                      Quick-Add Frequent Items (Last Vendor Price Ready)
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowPriceDirectory(true)}
                      className="text-xs font-semibold text-blue-600 hover:text-blue-800 cursor-pointer"
                    >
                      View all {vendorPrices.length} →
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {vendorPrices.slice(0, 8).map((row, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handleAddFromDirectory(row)}
                        className="px-3 py-1.5 rounded-lg bg-white hover:bg-blue-50 border border-slate-200 hover:border-blue-300 text-xs font-semibold text-slate-700 hover:text-blue-800 transition-all flex items-center gap-2 shadow-2xs cursor-pointer"
                      >
                        <Plus className="w-3 h-3 text-blue-600" />
                        <span>{row.product_name}</span>
                        <span className="text-[11px] font-bold text-emerald-700">₹{Number(row.last_price).toFixed(0)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <>
              {/* Desktop Spreadsheet Table (>= md) */}
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                      <th className="hidden md:table-cell py-2.5 px-3 w-12 text-center">#</th>
                      <th className="py-2.5 px-2.5 md:px-4 md:min-w-[230px]">Product</th>
                      <th className="hidden md:table-cell py-2.5 px-3 w-24 text-right">Pkt Size (g)</th>
                      <th className="hidden md:table-cell py-2.5 px-3 w-24 text-right">No. Bag (Qty)</th>
                      <th className="py-2.5 px-2 md:px-3 text-right">Unit</th>
                      <th className="hidden md:table-cell py-2.5 px-3 w-36 text-right text-purple-900 bg-purple-50/70">Duty / Pkt (LKR)</th>
                      <th className="py-2.5 px-2 md:px-3 text-right">Price</th>
                      <th className="hidden sm:table-cell py-2.5 px-4 w-40 text-right">Net Sell Amt (LKR)</th>
                      <th className="py-2.5 px-3 w-12 text-center"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {items.map((it, idx) => (
                      <tr key={idx} className="hover:bg-blue-50/30 transition-colors group">
                        <td className="hidden md:table-cell py-2.5 px-3 text-center text-xs font-medium text-slate-400">
                          {it.s_no}
                        </td>

                        <td className="py-2.5 px-2.5 md:px-4">
                          <div className="font-bold text-slate-900 text-sm">{it.product_name}</div>
                          <div className="flex items-center flex-wrap gap-2 mt-0.5 text-[11px] text-slate-500">
                            <span className="inline-flex items-center gap-1 whitespace-nowrap">
                              Cost: ₹
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={it.last_vendor_price}
                                onChange={(e) => handleUpdateItem(idx, 'last_vendor_price', parseFloat(e.target.value) || 0)}
                                className="w-16 text-right font-bold text-emerald-700 border border-slate-300 focus:border-blue-500 bg-white rounded px-1.5 py-0.5 focus:outline-none"
                                title="Click to edit supplier cost (INR)"
                              />
                            </span>
                            <span className="text-slate-500 font-medium">• LP Rs {it.landed_cost_lkr}</span>
                            {(() => {
                              const ltp = ltpMap[String(it.product_name || '').trim().toLowerCase()];
                              if (!ltp || !ltp.ltp_price_lkr) return null;
                              const lp = Number(it.landed_cost_lkr) || 0;
                              const marginAtLtp = lp > 0 ? (((Number(ltp.ltp_price_lkr) - lp) / lp) * 100).toFixed(1) : '0.0';
                              return (
                                <span className="text-blue-700 font-semibold">
                                  • LTP Rs {ltp.ltp_price_lkr} ({marginAtLtp}%)
                                </span>
                              );
                            })()}
                          </div>
                        </td>

                        <td className="hidden md:table-cell py-2.5 px-3 text-right">
                          <input
                            type="number"
                            step="1"
                            value={it.pkt_size_g}
                            onChange={(e) => handleUpdateItem(idx, 'pkt_size_g', parseFloat(e.target.value) || 0)}
                            className="w-20 text-right text-xs py-1 px-2 rounded border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-white bg-transparent font-medium focus:outline-none"
                          />
                        </td>

                        <td className="hidden md:table-cell py-2.5 px-3 text-right">
                          <input
                            type="number"
                            step="1"
                            min="0"
                            value={it.no_bags}
                            onChange={(e) => handleUpdateItem(idx, 'no_bags', parseFloat(e.target.value) || 0)}
                            className="w-20 text-right text-xs py-1 px-2 rounded border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-white bg-transparent font-bold text-slate-900 focus:outline-none"
                          />
                        </td>

                        <td className="py-2.5 px-3 text-right">
                          <input
                            type="number"
                            step="1"
                            min="0"
                            value={it.total_unit}
                            onChange={(e) => handleUpdateItem(idx, 'total_unit', parseFloat(e.target.value) || 0)}
                            className="w-14 sm:w-24 text-right text-xs py-1 px-1 sm:px-2 rounded border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-white bg-transparent font-bold text-blue-700 focus:outline-none"
                          />
                          <div className="hidden text-[10px] text-slate-400 mt-0.5 items-center justify-end gap-0.5">
                            <span>(</span>
                            <input
                              type="number"
                              min="1"
                              value={it.units_per_bag}
                              onChange={(e) => handleUpdateItem(idx, 'units_per_bag', parseInt(e.target.value, 10) || 1)}
                              className="w-9 text-right text-[10px] border-b border-transparent hover:border-slate-300 focus:border-blue-500 bg-transparent text-slate-500 font-semibold focus:outline-none"
                            />
                            <span>/bag)</span>
                          </div>
                        </td>

                        <td className="hidden md:table-cell py-2.5 px-3 text-right bg-purple-50/30">
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            value={Number(it.duty_per_pkt_lkr ?? 0)}
                            onChange={(e) => handleUpdateItem(idx, 'duty_per_pkt_lkr', parseFloat(e.target.value) || 0)}
                            className="w-24 text-right text-xs py-1 px-2 rounded border border-purple-200/70 hover:border-purple-400 focus:border-purple-600 font-bold text-purple-900 bg-white/80 focus:bg-white focus:outline-none"
                            title="Per-packet customs duty (LKR) - edit to override"
                          />
                          <div className="text-[10px] text-purple-700/80 mt-0.5 tabular-nums">
                            {it.duty_pct}% • Total: Rs {Number(it.total_duty_lkr ?? ((Number(it.duty_per_pkt_lkr) || 0) * it.total_unit)).toLocaleString('en-US', { maximumFractionDigits: 0 })}
                          </div>
                        </td>

                        <td className="py-2.5 px-3 text-right">
                          <input
                            type="number"
                            step="0.5"
                            min="0"
                            value={it.price_per_pkt_lkr}
                            onChange={(e) => handleUpdateItem(idx, 'price_per_pkt_lkr', parseFloat(e.target.value) || 0)}
                            title={`Landing: LKR ${Number(it.landed_cost_lkr || 0).toFixed(2)}`}
                            className={`w-16 sm:w-28 text-right text-xs py-1.5 px-1.5 sm:px-2 rounded border font-bold focus:bg-white focus:outline-none ${Number(it.price_per_pkt_lkr) < Number(it.landed_cost_lkr || 0)
                              ? 'border-rose-400 text-rose-800 bg-rose-50'
                              : Number(it.price_per_pkt_lkr) <= Number(it.landed_cost_lkr || 0) * 1.05
                                ? 'border-amber-400 text-amber-800 bg-amber-50'
                                : 'border-emerald-300 text-emerald-800 bg-emerald-50/40'
                              }`}
                          />
                        </td>

                        <td className="hidden sm:table-cell py-2.5 px-4 text-right font-bold text-slate-900 tabular-nums">
                          {Number(it.net_sell_amt_lkr).toLocaleString('en-US', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2
                          })}
                        </td>

                        <td className="py-2.5 px-3 text-center">
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(idx)}
                            className="p-1 text-slate-300 group-hover:text-slate-400 hover:!text-red-600 rounded transition-colors cursor-pointer"
                            title="Remove line"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>

                  <tfoot>
                    <tr className="bg-slate-100/80 border-t-2 border-slate-800 font-bold text-slate-900 text-sm">
                      <td className="hidden md:table-cell"></td>
                      <td className="py-3 px-2.5 md:px-4 text-left">
                        <span className="uppercase tracking-wider text-xs font-extrabold">Total</span>
                        <span className="block sm:inline sm:ml-3 text-[11px] sm:text-xs font-medium text-slate-500">
                          Est. Profit: Rs {totals.estProfitLkr.toLocaleString('en-US', { maximumFractionDigits: 0 })} ({totals.realizedMarginPct.toFixed(1)}%)
                        </span>
                      </td>
                      <td className="hidden md:table-cell"></td>
                      <td className="hidden md:table-cell py-3 px-3 text-right font-extrabold text-slate-900 tabular-nums">
                        {totals.totalBags.toLocaleString('en-US')}
                      </td>
                      <td className="py-3 px-3 text-right font-extrabold text-blue-700 tabular-nums">
                        {totals.totalUnits.toLocaleString('en-US')}
                      </td>
                      <td className="hidden md:table-cell py-3 px-3 text-right font-extrabold text-purple-900 bg-purple-100/50 text-xs tabular-nums">
                        Rs {totals.totalDutyLkr.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="py-3 px-3 text-right text-xs text-slate-500 font-semibold whitespace-nowrap">
                        ${totals.totalSellAmtUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD
                      </td>
                      <td className="hidden sm:table-cell py-3 px-4 text-right font-black text-emerald-800 text-base tabular-nums whitespace-nowrap">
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

              {/* Mobile Line Cards (< md) — Zero Horizontal Scrolling Needed */}
              <div className="hidden">
                {items.map((it, idx) => (
                  <div key={idx} className="p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-slate-900">
                          <span className="text-slate-400 font-semibold mr-1.5">#{it.s_no}</span>
                          {it.product_name}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 flex items-center flex-wrap gap-1.5">
                          <span>Cost ₹{Number(it.last_vendor_price).toFixed(2)}</span>
                          {it.last_vendor_name && <span>• {it.last_vendor_name}</span>}
                          <span>• Landed Rs {it.landed_cost_lkr}</span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(idx)}
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded-lg cursor-pointer shrink-0"
                        title="Remove"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-4 gap-2">
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-400 uppercase mb-0.5">Pkt (g)</label>
                        <input
                          type="number"
                          value={it.pkt_size_g}
                          onChange={(e) => handleUpdateItem(idx, 'pkt_size_g', parseFloat(e.target.value) || 0)}
                          className="w-full text-xs py-1.5 px-2 rounded border border-slate-200 text-right font-medium"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-400 uppercase mb-0.5">Bags</label>
                        <input
                          type="number"
                          min="0"
                          value={it.no_bags}
                          onChange={(e) => handleUpdateItem(idx, 'no_bags', parseFloat(e.target.value) || 0)}
                          className="w-full text-xs py-1.5 px-2 rounded border border-slate-200 text-right font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-400 uppercase mb-0.5">Units/Bag</label>
                        <input
                          type="number"
                          min="1"
                          value={it.units_per_bag}
                          onChange={(e) => handleUpdateItem(idx, 'units_per_bag', parseInt(e.target.value, 10) || 1)}
                          className="w-full text-xs py-1.5 px-2 rounded border border-slate-200 text-right font-medium"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-400 uppercase mb-0.5">Total Unit</label>
                        <input
                          type="number"
                          min="0"
                          value={it.total_unit}
                          onChange={(e) => handleUpdateItem(idx, 'total_unit', parseFloat(e.target.value) || 0)}
                          className="w-full text-xs py-1.5 px-2 rounded border border-slate-200 bg-blue-50/40 text-right font-bold text-blue-700"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-semibold text-purple-800">Duty:</span>
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          value={Number(it.duty_per_pkt_lkr ?? 0)}
                          onChange={(e) => handleUpdateItem(idx, 'duty_per_pkt_lkr', parseFloat(e.target.value) || 0)}
                          className="w-20 text-right text-xs py-1 px-2 rounded border border-purple-200 bg-purple-50/50 font-bold text-purple-900"
                        />
                        <span className="text-[10px] text-purple-600">({it.duty_pct}%)</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-semibold text-slate-500">Rate (LKR):</span>
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          value={it.price_per_pkt_lkr}
                          onChange={(e) => handleUpdateItem(idx, 'price_per_pkt_lkr', parseFloat(e.target.value) || 0)}
                          className="w-24 text-right text-xs py-1.5 px-2 rounded border border-slate-300 bg-emerald-50/50 font-bold text-emerald-800"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                      <span className="text-[11px] text-purple-700 font-medium">
                        Total Duty: Rs {Number(it.total_duty_lkr ?? ((Number(it.duty_per_pkt_lkr) || 0) * it.total_unit)).toLocaleString('en-US', { maximumFractionDigits: 0 })}
                      </span>
                      <div className="text-right">
                        <span className="text-[10px] uppercase text-slate-400 font-semibold mr-1.5">Line Total</span>
                        <span className="text-sm font-extrabold text-slate-900">
                          Rs {Number(it.net_sell_amt_lkr).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}

                {/* Mobile Summary Footer */}
                <div className="p-3.5 bg-slate-100/90 flex items-center justify-between">
                  <div>
                    <div className="text-xs font-extrabold uppercase text-slate-800">Total Quotation</div>
                    <div className="text-[11px] text-slate-500">
                      {totals.totalBags} bags • {totals.totalUnits.toLocaleString('en-US')} pkts
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-base font-black text-emerald-800">
                      Rs {totals.totalSellAmtLkr.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      ${totals.totalSellAmtUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}

          {items.length > 0 && (
            <div className="p-3 border-t border-slate-200 bg-slate-50/80 flex items-center gap-2">
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={exporting}
                className="flex-1 py-2 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Excel</span>
              </button>
              <button
                type="button"
                onClick={handleExportPdf}
                disabled={exportingPdf}
                className="flex-1 py-2 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={autoSaveQuotation}
                className="flex-1 py-2 px-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Save</span>
              </button>
              <button
                type="button"
                onClick={handleCopyWhatsApp}
                className="flex-1 py-2 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Share</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Zone E: Sticky Bottom Quick-Share Bar on Mobile when items > 0 */}
      {items.length > 0 && (
        <div className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 px-3 py-2.5 shadow-lg flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopyWhatsApp}
            className="flex-1 py-2.5 px-2.5 rounded-lg bg-emerald-600 text-white text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
          >
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            <span>{copied ? 'Copied!' : 'WhatsApp'}</span>
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={exporting}
            className="flex-1 py-2.5 px-2.5 rounded-lg bg-blue-600 text-white text-xs font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>{exporting ? 'Excel...' : 'Excel'}</span>
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={exportingPdf}
            className="flex-1 py-2.5 px-2.5 rounded-lg bg-rose-600 text-white text-xs font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <FileText className="w-4 h-4" />
            <span>{exportingPdf ? 'PDF...' : 'PDF'}</span>
          </button>
        </div>
      )}
    </div>
  );
};
