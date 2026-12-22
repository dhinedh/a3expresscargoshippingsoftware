import React, { useState, useEffect } from 'react';
import {
  Truck,
  Upload,
  Download,
  ArrowRight,
  CheckCircle,
  CheckCircle2,
  Check,
  X,
  PackageCheck,
  AlertCircle,
  Plus,
  ArrowLeft,
  Star,
  Tag,
  Sparkles,
  Zap,
  Building2,
  Edit2,
  Trash2,
  Box,
  FileSpreadsheet,
  Send,
  CreditCard,
  FileCheck,
  Calculator
} from 'lucide-react';
import { apiClient } from '../api/client';
import { ProductSearchSelect } from './ProductSearchSelect';
import { QuotationSimulatorModal } from './QuotationSimulatorModal';
import { PackingStuffingDispatchPanel } from './PackingStuffingDispatchPanel';
import { VendorPaymentTable } from './VendorPaymentTable';
import type { ProductOption } from './ProductSearchSelect';
import type {
  ShipmentCustomerRequirement,
  Vendor,
  ShipmentVendorAllocation,
  ShipmentVendorProformaItem,
  VendorProductMatchResponse
} from '../types';

interface VendorAllocationStepProps {
  shipmentId: number;
  initialTab?: 'allocation' | 'proforma' | 'quotation' | 'payments' | 'audit' | 'packing_lists';
  activeSubTab?: 'allocation' | 'proforma' | 'quotation' | 'payments' | 'audit' | 'packing_lists';
  onSubTabChange?: (tab: 'allocation' | 'proforma' | 'quotation' | 'payments' | 'audit' | 'packing_lists') => void;
  onFinish: () => void;
  onBack?: () => void;
}

export const VendorAllocationStep: React.FC<VendorAllocationStepProps> = ({
  shipmentId,
  initialTab,
  activeSubTab,
  onSubTabChange,
  onFinish,
  onBack
}) => {
  const [requirements, setRequirements] = useState<ShipmentCustomerRequirement[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [allocations, setAllocations] = useState<ShipmentVendorAllocation[]>([]);
  const [proformaItems, setProformaItems] = useState<ShipmentVendorProformaItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [uploadingPI, setUploadingPI] = useState<boolean>(false);
  const [piExcelVendorId, setPiExcelVendorId] = useState<number>(0);
  const [converting, setConverting] = useState<boolean>(false);
  const [showSimulatorModal, setShowSimulatorModal] = useState<boolean>(false);
  type TabType = 'allocation' | 'proforma' | 'quotation' | 'payments' | 'audit' | 'packing_lists';
  const [activeTab, setActiveTabState] = useState<TabType>(() => {
    if (activeSubTab) return activeSubTab;
    if (initialTab) return initialTab;
    const saved = localStorage.getItem(`a3_shipment_${shipmentId}_sub_tab`);
    return (saved as TabType) || 'allocation';
  });

  const setActiveTab = (tab: TabType) => {
    localStorage.setItem(`a3_shipment_${shipmentId}_sub_tab`, tab);
    setActiveTabState(tab);
    if (onSubTabChange) onSubTabChange(tab);
  };

  useEffect(() => {
    if (activeSubTab && activeSubTab !== activeTab) {
      setActiveTabState(activeSubTab);
      if (activeSubTab === 'quotation') loadPreliminaryQuotation();
    }
  }, [activeSubTab]);

  useEffect(() => {
    const handleStorage = () => {
      const saved = localStorage.getItem(`a3_shipment_${shipmentId}_sub_tab`) as TabType;
      if (saved && saved !== activeTab) {
        setActiveTabState(saved);
        if (saved === 'quotation') loadPreliminaryQuotation();
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [shipmentId, activeTab]);

  const [piItemDecisions, setPiItemDecisions] = useState<Record<number, 'APPROVED' | 'NEGOTIATED' | 'REMOVED'>>(() => {
    try {
      const saved = localStorage.getItem(`a3_pi_decisions_${shipmentId}`);
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });
  const [showApprovedPaymentList, setShowApprovedPaymentList] = useState<boolean>(false);
  const piDecisionsLoaded = React.useRef(false);
  useEffect(() => {
    const baseUrl = import.meta.env.VITE_API_BASE_URL || '';
    fetch(`${baseUrl}/api/v1/shipments/${shipmentId}/pi-decisions`)
      .then((r) => r.json())
      .then((d) => {
        if (d?.decisions && Object.keys(d.decisions).length > 0) {
          setPiItemDecisions(d.decisions);
        }
        piDecisionsLoaded.current = true;
      })
      .catch(() => {
        piDecisionsLoaded.current = true;
      });
  }, [shipmentId]);

  useEffect(() => {
    try {
      localStorage.setItem(`a3_pi_decisions_${shipmentId}`, JSON.stringify(piItemDecisions));
      const approvedNames = proformaItems
        .filter((pi) => piItemDecisions[pi.id] === 'APPROVED')
        .map((pi) => pi.product_name)
        .filter(Boolean);
      localStorage.setItem(`a3_pi_approved_names_${shipmentId}`, JSON.stringify(approvedNames));
    } catch {
      /* ignore */
    }
    if (piDecisionsLoaded.current) {
      const baseUrl = import.meta.env.VITE_API_BASE_URL || '';
      fetch(`${baseUrl}/api/v1/shipments/${shipmentId}/pi-decisions`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decisions: piItemDecisions }),
      }).catch(() => {
        /* ignore */
      });
    }
  }, [piItemDecisions, proformaItems, shipmentId]);
  const [selectedPiIds, setSelectedPiIds] = useState<number[]>([]);

  // Preliminary Quotation & Customer Approval State
  const [quotationItems, setQuotationItems] = useState<any[]>([]);
  const [selectedQuoteIds, setSelectedQuoteIds] = useState<number[]>([]);
  const [verifyArrivalVendor, setVerifyArrivalVendor] = useState<any | null>(null);
  const [arrivalRows, setArrivalRows] = useState<{ product_name: string; allocated_qty: number; arrived_qty: number; unit: string; selected: boolean }[]>([]);
  const [selectedPiHistoryItem, setSelectedPiHistoryItem] = useState<any | null>(null);
  const [partialArrivalByVendor, setPartialArrivalByVendor] = useState<Record<number, any[]>>({});
  const [quotationHistory, setQuotationHistory] = useState<any[]>([]);
  const [loadingQuotation, setLoadingQuotation] = useState<boolean>(false);
  const [showNegotiateModal, setShowNegotiateModal] = useState<boolean>(false);
  const [selectedQuotItem, setSelectedQuotItem] = useState<any | null>(null);
  const [editQty, setEditQty] = useState<number>(1);
  const [targetPrice, setTargetPrice] = useState<number>(0);
  const [negotiateNotes, setNegotiateNotes] = useState<string>('');

  // Requirement product matches map: reqId -> VendorProductMatchResponse
  const [productMatchMap, setProductMatchMap] = useState<Record<number, VendorProductMatchResponse>>({});

  // Manual & Multi-vendor allocation modal state
  const [selectedReqId, setSelectedReqId] = useState<number>(0);
  const [selectedVendorIds, setSelectedVendorIds] = useState<number[]>([]);
  const [allocatedQty, setAllocatedQty] = useState<number>(1);
  const [allocatedUnit, setAllocatedUnit] = useState<string>('PCS');
  const [showAllocModal, setShowAllocModal] = useState<boolean>(false);

  // Handle requirement selection change in modal -> auto-select matching vendors
  const handleReqSelectInModal = (reqId: number) => {
    setSelectedReqId(reqId);
    const reqObj = requirements.find(r => r.id === reqId);
    if (reqObj) {
      setAllocatedQty(reqObj.required_quantity);
      setAllocatedUnit(reqObj.unit);

      const matchInfo = productMatchMap[reqId];
      const defaultIds: number[] = [];

      if (matchInfo?.last_allocated_vendor) {
        defaultIds.push(matchInfo.last_allocated_vendor.id);
      }
      if (matchInfo?.matching_vendors) {
        for (const mv of matchInfo.matching_vendors) {
          if (!defaultIds.includes(mv.id)) {
            defaultIds.push(mv.id);
          }
        }
      }
      if (defaultIds.length === 0 && vendors.length > 0) {
        defaultIds.push(vendors[0].id);
      }

      setSelectedVendorIds(defaultIds);
    }
  };

  const toggleVendorSelection = (vendorId: number) => {
    setSelectedVendorIds(prev =>
      prev.includes(vendorId) ? prev.filter(id => id !== vendorId) : [...prev, vendorId]
    );
  };

  const handleCreateAllocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedReqId || selectedVendorIds.length === 0) {
      alert('Please select a customer requirement and at least one vendor');
      return;
    }

    try {
      for (const vId of selectedVendorIds) {
        const exists = allocations.some(a => a.requirement_id === selectedReqId && a.vendor_id === vId);
        if (!exists) {
          await apiClient.createVendorAllocation(shipmentId, {
            requirement_id: selectedReqId,
            vendor_id: vId,
            allocated_quantity: allocatedQty,
            allocated_unit: allocatedUnit
          });
        }
      }

      setShowAllocModal(false);
      fetchData();
    } catch (err) {
      alert('Failed to allocate requirement to selected vendors');
    }
  };

  // Proforma Item Modal state (Add / Edit)
  const [showPiModal, setShowPiModal] = useState<boolean>(false);
  const [editingPiId, setEditingPiId] = useState<number | null>(null);
  const [piForm, setPiForm] = useState<{
    vendor_id: number;
    product_name: string;
    sku: string;
    hsn_code: string;
    proforma_qty: number;
    cartons_count: number;
    max_required_qty?: number;
    units_per_carton: number;
    unit_weight_val: number;
    unit_weight_unit: string;
    net_weight_kg: number;
    gross_weight_kg: number;
    proforma_price: number;
    price_basis: 'PER_UNIT' | 'PER_CARTON' | 'PER_KG' | 'TOTAL_LOT';
    price_per_carton: number;
    price_per_kg: number;
    mrp: number;
    discount_pct: number;
    gst_pct: number;
    total_payable: number;
    currency: string;
    notes: string;
  }>({
    vendor_id: 0,
    product_name: '',
    sku: '',
    hsn_code: '',
    proforma_qty: 1,
    cartons_count: 1,
    max_required_qty: 1,
    units_per_carton: 12,
    unit_weight_val: 0.5,
    unit_weight_unit: 'KG',
    net_weight_kg: 6.0,
    gross_weight_kg: 6.3,
    proforma_price: 50,
    price_basis: 'PER_UNIT',
    price_per_carton: 600,
    price_per_kg: 100,
    mrp: 60,
    discount_pct: 5,
    gst_pct: 18,
    total_payable: 600,
    currency: 'INR',
    notes: ''
  });


  // Requirement 18: Vendor Payment State
  const [paymentSummaryList, setPaymentSummaryList] = useState<any[]>([]);
  const [showPaymentModal, setShowPaymentModal] = useState<boolean>(false);
  const [paymentForm, setPaymentForm] = useState({
    vendor_id: 0,
    total_purchase_amount: 0,
    advance_paid: 0,
    payment_ref: 'TT-' + Math.floor(100000 + Math.random() * 900000),
    payment_method: 'BANK_TT',
    payment_type: 'ADVANCE',
    notes: 'Advance Payment against Vendor Proforma PI'
  });

  const loadVendorPayments = async () => {
    try {
      const summary = await apiClient.getVendorPaymentSummary(shipmentId);
      setPaymentSummaryList(summary);
    } catch (err) {
      console.error('Failed to load vendor payment summary:', err);
    }
  };

  const getVendorPaymentDefaults = (vId: number) => {
    const summary = paymentSummaryList.find((s) => Number(s.vendor_id) === Number(vId));
    const piSum = proformaItems
      .filter((pi) => Number(pi.vendor_id) === Number(vId))
      .reduce(
        (acc, pi) =>
          acc + (Number(pi.total_payable) || (Number(pi.proforma_qty) || 0) * (Number(pi.proforma_price) || 0)),
        0
      );
    const total = summary?.total_purchase_amount && summary.total_purchase_amount > 0
      ? Number(summary.total_purchase_amount)
      : Math.round(piSum * 100) / 100;
    const paid = summary && summary.paid_amount > 0
      ? Math.max(0, Math.round((total - summary.paid_amount) * 100) / 100)
      : 0;  // let the user enter the actual advance amount
    return { total, paid };
  };

  const handleSavePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentForm.vendor_id) {
      alert('Please select Vendor');
      return;
    }
    if (!paymentForm.payment_ref.trim()) {
      alert('Please enter Payment Reference (e.g. TT / LC Number)');
      return;
    }

    try {
      await apiClient.recordVendorPayment(shipmentId, paymentForm);
      alert('Vendor Payment recorded successfully!');
      setShowPaymentModal(false);
      loadVendorPayments();
    } catch (err) {
      alert('Failed to record vendor payment');
    }
  };

  // Requirement 19: Actual Vendor Invoice Comparison State
  const [actualComparisonList, setActualComparisonList] = useState<any[]>([]);
  const [showActualInvoiceModal, setShowActualInvoiceModal] = useState<boolean>(false);
  const [selectedActualVendorId, setSelectedActualVendorId] = useState<number>(0);
  const [actualInvoiceRows, setActualInvoiceRows] = useState<any[]>([]);

  const loadActualComparison = async () => {
    try {
      const data = await apiClient.getProformaActualComparison(shipmentId);
      setActualComparisonList(data);
    } catch (err) {
      console.error('Failed to load actual invoice comparison audit:', err);
    }
  };

  const handleRunComparison = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedActualVendorId) {
      alert('Please select Vendor');
      return;
    }

    try {
      await apiClient.compareProformaActualInvoice(shipmentId, selectedActualVendorId, actualInvoiceRows);
      alert('Actual Vendor Invoice comparison audit completed!');
      setShowActualInvoiceModal(false);
      loadActualComparison();
    } catch (err) {
      alert('Failed to run actual invoice comparison audit');
    }
  };

  // Requirement 21: Continuous Packing List Generation State
  const [packingListRecords, setPackingListRecords] = useState<any[]>([]);

  const loadPackingLists = async () => {
    try {
      const data = await apiClient.getShipmentPackingLists(shipmentId);
      setPackingListRecords(data);
    } catch (err) {
      console.error('Failed to load packing lists:', err);
    }
  };

  const handleGenerateNextPackingList = async (vendorId?: number) => {
    try {
      const res = await apiClient.generatePackingListFromReceiving(
        shipmentId,
        vendorId,
        'Generated continuous Packing List after physical receiving verification'
      );
      alert(`Continuous Packing List generated: ${res.pl_number} (Sequence #${res.sequence_val})`);
      loadPackingLists();
    } catch (err) {
      alert('Failed to generate continuous Packing List');
    }
  };

  useEffect(() => {
    loadActualComparison();
    loadPackingLists();
  }, [shipmentId]);

  // Post-Partial Arrival Product Modification Modal State (Req 27)
  const [showModifyReqModal, setShowModifyReqModal] = useState<boolean>(false);
  const [selectedModifyReq, setSelectedModifyReq] = useState<any | null>(null);
  const [modifyReqForm, setModifyReqForm] = useState<{
    new_qty: number;
    unit: string;
    reason: string;
    notes: string;
  }>({
    new_qty: 1,
    unit: 'CTNS',
    reason: 'Customer Emergency',
    notes: ''
  });

  const handleSaveModifyReq = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedModifyReq) return;

    try {
      await apiClient.updateRequirement(shipmentId, selectedModifyReq.id, {
        required_quantity: modifyReqForm.new_qty,
        unit: modifyReqForm.unit,
        notes: `Modified Post-Partial Arrival (${modifyReqForm.reason}): ${modifyReqForm.notes || 'No extra notes'}`
      });

      setShowModifyReqModal(false);
      fetchData();
    } catch (err: any) {
      console.error('Failed to modify pending requirement:', err);
    }
  };

  // Quick Create Vendor Modal State (Requirement 8: Inline Vendor Registration)
  const [showCreateVendorModal, setShowCreateVendorModal] = useState<boolean>(false);
  const [creatingVendor, setCreatingVendor] = useState<boolean>(false);
  const [newVendorForm, setNewVendorForm] = useState({
    name: '',
    gstin: '',
    phone: '',
    contact_person: '',
    email: '',
    address: '',
    main_category: 'General Foods & Provisions'
  });

  const handleQuickCreateVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newVendorForm.name.trim()) {
      alert('Please enter Vendor Name');
      return;
    }

    try {
      setCreatingVendor(true);
      const created = await apiClient.createVendor(newVendorForm);
      alert(`Vendor "${created.name}" (${created.code}) registered successfully!`);

      const updatedVendors = await apiClient.getVendors();
      setVendors(updatedVendors);
      setSelectedVendorIds(prev => prev.includes(created.id) ? prev : [...prev, created.id]);
      setPiForm(prev => ({ ...prev, vendor_id: created.id }));

      setShowCreateVendorModal(false);
      setNewVendorForm({
        name: '',
        gstin: '',
        phone: '',
        contact_person: '',
        email: '',
        address: '',
        main_category: 'General Foods & Provisions'
      });
    } catch (err: any) {
      alert(err.response?.data?.detail || 'Failed to register new vendor');
    } finally {
      setCreatingVendor(false);
    }
  };

  const fetchData = async () => {
    try {
      setLoading(true);
      const [reqs, vends, allocs, pis] = await Promise.all([
        apiClient.getCustomerRequirements(shipmentId).catch(() => []),
        apiClient.getVendors().catch(() => []),
        apiClient.getVendorAllocations(shipmentId).catch(() => []),
        apiClient.getVendorProformaItems(shipmentId).catch(() => [])
      ]);

      setRequirements(reqs);
      setVendors(vends);
      setAllocations(allocs);
      setProformaItems(pis);

      if (vends.length > 0 && selectedVendorIds.length === 0) {
        setSelectedVendorIds(vends.map(v => v.id));
      }
      if (reqs.length > 0 && !selectedReqId) {
        setSelectedReqId(reqs[0].id);
      }

      // Fetch auto-matched vendors for all requirements in parallel
      if (reqs.length > 0) {
        const matchesArray = await Promise.all(
          reqs.map(async (r) => {
            try {
              const matchRes = await apiClient.getMatchingVendorsForProduct(r.product_name);
              return { id: r.id, matchRes };
            } catch (mErr) {
              return { id: r.id, matchRes: null };
            }
          })
        );

        const matches: Record<number, VendorProductMatchResponse> = {};
        for (const item of matchesArray) {
          if (item.matchRes) {
            matches[item.id] = item.matchRes;
          }
        }
        setProductMatchMap(matches);
      }
    } catch (err) {
      console.error('Failed to load vendor allocation data:', err);
    } finally {
      setLoading(false);
    }
  };


  const loadPreliminaryQuotation = async () => {
    try {
      setLoadingQuotation(true);
      const items = await apiClient.getPreliminaryQuotation(shipmentId);
      setQuotationItems(items);
      const history = await apiClient.getQuotationHistory(shipmentId);
      setQuotationHistory(history);
    } catch (err) {
      console.error('Failed to load preliminary quotation:', err);
    } finally {
      setLoadingQuotation(false);
    }
  };

  const handleApproveQuotItem = async (itemId: number) => {
    try {
      await apiClient.approveQuotationItem(shipmentId, itemId);
      loadPreliminaryQuotation();
    } catch (err) {
      alert('Failed to approve product');
    }
  };

  const handleRemoveQuotItem = async (itemId: number) => {
    try {
      await apiClient.removeQuotationItem(shipmentId, itemId);
      loadPreliminaryQuotation();
    } catch (err) {
      alert('Failed to remove product');
    }
  };

  const handleNegotiateQuotItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedQuotItem) return;
    try {
      await apiClient.negotiateQuotationItem(shipmentId, selectedQuotItem.id, editQty, targetPrice, negotiateNotes);
      setShowNegotiateModal(false);
      loadPreliminaryQuotation();
    } catch (err) {
      alert('Failed to submit quantity/price negotiation request');
    }
  };
  useEffect(() => {
    fetchData();
    loadVendorPayments();
    loadPreliminaryQuotation();
  }, [shipmentId]);

  // Quick 1-Click Allocate to Last Selected or Matched Vendor
  const handleQuickAllocate = async (req: ShipmentCustomerRequirement, vendorId: number) => {
    try {
      await apiClient.createVendorAllocation(shipmentId, {
        requirement_id: req.id,
        vendor_id: vendorId,
        allocated_quantity: req.required_quantity,
        allocated_unit: req.unit
      });
      fetchData();
    } catch (err) {
      alert('Failed to quick-allocate vendor');
    }
  };

  // Download Vendor PI Excel Template Pre-filled from Shipment
  const downloadSampleVendorPiExcel = () => {
    const effectiveVendorId = piExcelVendorId || allocations[0]?.vendor_id || vendors[0]?.id || undefined;
    const templateUrl = apiClient.getVendorProformaTemplateUrl(shipmentId, effectiveVendorId);
    const link = document.createElement('a');
    link.href = templateUrl;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handlePIExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setUploadingPI(true);
      const effectiveVendorId = piExcelVendorId || undefined;
      const result = await apiClient.uploadVendorProformaExcel(shipmentId, file, effectiveVendorId);
      setProformaItems(Array.isArray(result) ? result : (result as any)?.items || []);
      alert('Vendor Proforma Invoice (PI) file uploaded and updated successfully!');
      fetchData();
    } catch (err) {
      alert('Failed to upload Vendor Proforma Invoice file');
    } finally {
      setUploadingPI(false);
      e.target.value = '';
    }
  };

  // Auto-detect HSN Code and Allocated Vendor when Product Name changes in Proforma Item Modal
  const handleProductChangeInPiForm = async (prodName: string) => {
    // Find matching requirement from Stage 1
    const matchingReq = requirements.find(r => r.product_name.toLowerCase().trim() === prodName.toLowerCase().trim());
    const reqQty = matchingReq ? (matchingReq.required_quantity || 1) : 1;
    const reqHsn = matchingReq ? (matchingReq.hsn_code || '') : '';

    // Find vendor allocated to this requirement
    let autoVendorId = 0;
    if (matchingReq) {
      const matchAlloc = allocations.find(a => a.requirement_id === matchingReq.id);
      if (matchAlloc) autoVendorId = matchAlloc.vendor_id;
    }

    let detectedHsn = reqHsn;
    try {
      if (!detectedHsn && prodName.trim().length >= 2) {
        const mainQuery = prodName.split('(')[0].trim();
        const innerQuery = prodName.match(/\(([^)]+)\)/)?.[1]?.trim() || '';

        // 1st priority: Unified Product Search
        let results = await apiClient.searchAllProducts(prodName);
        if (results.length === 0 && mainQuery) {
          results = await apiClient.searchAllProducts(mainQuery);
        }
        if (results.length === 0 && innerQuery) {
          results = await apiClient.searchAllProducts(innerQuery);
        }

        if (results.length > 0 && results[0].hs_code) {
          detectedHsn = results[0].hs_code;
        } else {
          // 2nd priority: Tariff Line Search
          let tResults = await apiClient.searchTariffByName(mainQuery || prodName);
          if (tResults.length === 0 && innerQuery) {
            tResults = await apiClient.searchTariffByName(innerQuery);
          }
          if (tResults.length > 0 && tResults[0].hs_code) {
            detectedHsn = tResults[0].hs_code;
          }
        }
      }
    } catch (err) {
      console.log('HSN search fallback error:', err);
    }

    setPiForm(prev => {
      const unitsPerCarton = prev.units_per_carton || 12;
      let uWeight = prev.unit_weight_val || 0.5;

      // Extract weight from product name if possible
      const wtMatch = prodName.match(/(\d+(?:\.\d+)?)\s*(kg|kgs|g|gm|gms|ml|l)\b/i);
      if (wtMatch) {
        const val = parseFloat(wtMatch[1]);
        const u = wtMatch[2].toLowerCase();
        uWeight = u === 'g' || u === 'gm' || u === 'gms' || u === 'ml' ? val / 1000 : val;
      } else if (uWeight <= 0) {
        uWeight = 1.0;
      }

      // If requirement is in units/bags and larger than unitsPerCarton, calculate cartons
      let cartons = 1;
      let totalUnits = reqQty;
      if (unitsPerCarton > 1 && reqQty >= unitsPerCarton) {
        cartons = Math.ceil(reqQty / unitsPerCarton);
        totalUnits = reqQty;
      } else {
        cartons = reqQty;
        totalUnits = cartons * unitsPerCarton;
      }
      const netWt = Number((totalUnits * uWeight).toFixed(2));
      const grossWt = Number((netWt * 1.05).toFixed(2));

      // Auto-detect vendor if not yet allocated
      let effectiveVendorId = autoVendorId || prev.vendor_id;
      if (!effectiveVendorId) {
        if (prodName.toUpperCase().includes('NAGA')) {
          const nagaV = vendors.find(v => v.name.toLowerCase().includes('naga'));
          if (nagaV) effectiveVendorId = nagaV.id;
        }
        if (!effectiveVendorId && vendors.length > 0) effectiveVendorId = vendors[0].id;
      }

      return {
        ...prev,
        product_name: prodName,
        vendor_id: effectiveVendorId,
        hsn_code: detectedHsn || prev.hsn_code,
        cartons_count: cartons,
        max_required_qty: cartons,
        units_per_carton: unitsPerCarton,
        unit_weight_val: uWeight,
        proforma_qty: totalUnits,
        net_weight_kg: netWt,
        gross_weight_kg: grossWt
      };
    });
  };

  const openPiModal = (item?: ShipmentVendorProformaItem) => {
    if (item) {
      const matchingReq = requirements.find(r => r.product_name.toLowerCase().trim() === item.product_name.toLowerCase().trim());
      const maxReqCartons = matchingReq ? (matchingReq.required_quantity || item.cartons_count || 1) : (item.cartons_count || 1);

      const defPrice = item.proforma_price || 0;
      const defCartons = item.cartons_count || 1;
      const defUnitsCtn = item.units_per_carton || 12;
      const defTotalUnits = item.proforma_qty || (defCartons * defUnitsCtn);
      const defNet = item.net_weight_kg || 0;
      const defTotalPay = item.total_payable || (defPrice * defTotalUnits);
      const defCtnPrice = defPrice * defUnitsCtn;
      const defKgPrice = defNet > 0 ? defTotalPay / defNet : 0;

      setEditingPiId(item.id);
      setPiForm({
        vendor_id: item.vendor_id,
        product_name: item.product_name,
        sku: item.sku || '',
        hsn_code: item.hsn_code || '',
        proforma_qty: defTotalUnits,
        cartons_count: defCartons,
        max_required_qty: maxReqCartons,
        units_per_carton: defUnitsCtn,
        unit_weight_val: item.unit_weight_val,
        unit_weight_unit: item.unit_weight_unit || 'KG',
        net_weight_kg: defNet,
        gross_weight_kg: item.gross_weight_kg,
        proforma_price: Number(defPrice.toFixed(4)),
        price_basis: 'PER_CARTON',
        price_per_carton: Number(defCtnPrice.toFixed(2)),
        price_per_kg: Number(defKgPrice.toFixed(2)),
        mrp: item.mrp || 0,
        discount_pct: item.discount_pct || 0,
        gst_pct: item.gst_pct || 18,
        total_payable: Number(defTotalPay.toFixed(2)),
        currency: item.currency || 'INR',
        notes: item.notes || ''
      });
    } else {
      setEditingPiId(null);
      const req = requirements.length > 0 ? requirements[0] : null;
      const defProdName = req ? req.product_name : '';
      const reqQty = req ? (req.required_quantity || 1) : 1;
      const defHsn = req ? (req.hsn_code || '') : '';

      const matchingAlloc = allocations.find(a => {
        const reqProd = a.requirement?.product_name || requirements.find(r => r.id === a.requirement_id)?.product_name || '';
        return reqProd.toLowerCase().trim() === defProdName.toLowerCase().trim();
      });
      let defVendorId = matchingAlloc ? matchingAlloc.vendor_id : 0;
      if (!defVendorId) {
        if (defProdName.toUpperCase().includes('NAGA')) {
          const nagaV = vendors.find(v => v.name.toLowerCase().includes('naga'));
          if (nagaV) defVendorId = nagaV.id;
        }
        if (!defVendorId && vendors.length > 0) defVendorId = vendors[0].id;
      }

      const defUnitsPerCarton = 12;
      let defUnitWeight = 0.5;
      const wtMatch = defProdName.match(/(\d+(?:\.\d+)?)\s*(kg|kgs|g|gm|gms|ml|l)\b/i);
      if (wtMatch) {
        const val = parseFloat(wtMatch[1]);
        const u = wtMatch[2].toLowerCase();
        defUnitWeight = u === 'g' || u === 'gm' || u === 'gms' || u === 'ml' ? val / 1000 : val;
      }

      const defCartons = defUnitsPerCarton > 1 && reqQty >= defUnitsPerCarton ? Math.ceil(reqQty / defUnitsPerCarton) : reqQty;
      const defTotalUnits = defUnitsPerCarton > 1 && reqQty >= defUnitsPerCarton ? reqQty : defCartons * defUnitsPerCarton;
      const maxReqCartons = defCartons;
      const defNet = defTotalUnits * defUnitWeight;
      const defGross = Number((defNet * 1.05).toFixed(2));
      const defPrice = 45;
      const defTotalPay = defPrice * defTotalUnits;
      const defCtnPrice = defPrice * defUnitsPerCarton;
      const defKgPrice = defNet > 0 ? defTotalPay / defNet : 0;

      setPiForm({
        vendor_id: defVendorId,
        product_name: defProdName,
        sku: '',
        hsn_code: defHsn,
        proforma_qty: defTotalUnits,
        cartons_count: defCartons,
        max_required_qty: maxReqCartons,
        units_per_carton: defUnitsPerCarton,
        unit_weight_val: defUnitWeight,
        unit_weight_unit: 'KG',
        net_weight_kg: defNet,
        gross_weight_kg: defGross,
        proforma_price: Number(defPrice.toFixed(4)),
        price_basis: 'PER_CARTON',
        price_per_carton: Number(defCtnPrice.toFixed(2)),
        price_per_kg: Number(defKgPrice.toFixed(2)),
        mrp: 60,
        discount_pct: 5,
        gst_pct: 18,
        total_payable: Number(defTotalPay.toFixed(2)),
        currency: 'INR',
        notes: ''
      });
    }
    setShowPiModal(true);
  };

  // Handle Proforma Form Field Changes with Live Math & Multi-Unit Pricing Recalculation
  const updatePiFormField = (field: string, val: any) => {
    setPiForm(prev => {
      let finalVal = val;
      // Enforce max quantity restriction (can reduce, but cannot increase above max_required_qty)
      if (field === 'cartons_count') {
        const numVal = Math.abs(Number(val) || 0);
        const maxCap = prev.max_required_qty;
        if (maxCap && maxCap > 0 && numVal > maxCap) {
          finalVal = maxCap;
        } else {
          finalVal = numVal;
        }
      }

      const updated = { ...prev, [field]: finalVal };

      // Recalculate weights & total quantity when packing fields change
      const cartons = field === 'cartons_count' ? Math.abs(Number(finalVal) || 0) : Math.abs(prev.cartons_count || 0);
      const unitsPerCarton = field === 'units_per_carton' ? Math.abs(Number(val) || 0) : Math.abs(prev.units_per_carton || 0);
      const uWeight = field === 'unit_weight_val' ? Math.abs(Number(val) || 0) : Math.abs(prev.unit_weight_val || 0);

      const totalUnits = cartons * unitsPerCarton;
      const netWt = Number((totalUnits * uWeight).toFixed(2));
      const grossWt = Number((netWt * 1.05).toFixed(2));

      if (field === 'cartons_count' || field === 'units_per_carton' || field === 'unit_weight_val') {
        updated.proforma_qty = totalUnits;
        updated.net_weight_kg = netWt;
        updated.gross_weight_kg = grossWt;
      }

      const activeBasis = field === 'price_basis' ? val : (prev.price_basis || 'PER_CARTON');
      updated.price_basis = activeBasis;

      const currentTotalUnits = updated.proforma_qty || 1;
      const currentNetWeight = updated.net_weight_kg || 0;
      const currentUnitsPerCarton = updated.units_per_carton || 1;

      let pUnit = prev.proforma_price || 0;
      let pCarton = prev.price_per_carton || (pUnit * currentUnitsPerCarton);
      let pKg = prev.price_per_kg || (currentNetWeight > 0 ? (pUnit * currentTotalUnits) / currentNetWeight : 0);
      let pTotal = prev.total_payable || (pUnit * currentTotalUnits);

      if (field === 'proforma_price') {
        pUnit = Math.abs(Number(val) || 0);
        pCarton = pUnit * currentUnitsPerCarton;
        pTotal = pUnit * currentTotalUnits;
        pKg = currentNetWeight > 0 ? pTotal / currentNetWeight : 0;
      } else if (field === 'price_per_carton') {
        pCarton = Math.abs(Number(val) || 0);
        pUnit = currentUnitsPerCarton > 0 ? pCarton / currentUnitsPerCarton : pCarton;
        pTotal = pUnit * currentTotalUnits;
        pKg = currentNetWeight > 0 ? pTotal / currentNetWeight : 0;
      } else if (field === 'price_per_kg') {
        pKg = Math.abs(Number(val) || 0);
        pTotal = currentNetWeight > 0 ? pKg * currentNetWeight : pKg * currentTotalUnits;
        pUnit = currentTotalUnits > 0 ? pTotal / currentTotalUnits : 0;
        pCarton = pUnit * currentUnitsPerCarton;
      } else if (field === 'total_payable') {
        pTotal = Math.abs(Number(val) || 0);
        pUnit = currentTotalUnits > 0 ? pTotal / currentTotalUnits : 0;
        pCarton = pUnit * currentUnitsPerCarton;
        pKg = currentNetWeight > 0 ? pTotal / currentNetWeight : 0;
      } else {
        // When packing dimensions, quantity, or price_basis change, re-evaluate derived values based on activeBasis
        if (activeBasis === 'PER_UNIT') {
          pCarton = pUnit * currentUnitsPerCarton;
          pTotal = pUnit * currentTotalUnits;
          pKg = currentNetWeight > 0 ? pTotal / currentNetWeight : 0;
        } else if (activeBasis === 'PER_CARTON') {
          pUnit = currentUnitsPerCarton > 0 ? pCarton / currentUnitsPerCarton : pCarton;
          pTotal = pUnit * currentTotalUnits;
          pKg = currentNetWeight > 0 ? pTotal / currentNetWeight : 0;
        } else if (activeBasis === 'PER_KG') {
          pTotal = currentNetWeight > 0 ? pKg * currentNetWeight : pKg * currentTotalUnits;
          pUnit = currentTotalUnits > 0 ? pTotal / currentTotalUnits : 0;
          pCarton = pUnit * currentUnitsPerCarton;
        } else if (activeBasis === 'TOTAL_LOT') {
          pUnit = currentTotalUnits > 0 ? pTotal / currentTotalUnits : 0;
          pCarton = pUnit * currentUnitsPerCarton;
          pKg = currentNetWeight > 0 ? pTotal / currentNetWeight : 0;
        }
      }

      updated.proforma_price = Number(pUnit.toFixed(4));
      updated.price_per_carton = Number(pCarton.toFixed(2));
      updated.price_per_kg = Number(pKg.toFixed(2));
      updated.total_payable = Number(pTotal.toFixed(2));

      return updated;
    });
  };

  // Preset Packing Configuration Handler (e.g. Vendor A: 12/ctn, Vendor B: 24/ctn, Vendor C: 5/ctn, Vendor D: 30kg bag)
  const applyPackingPreset = (presetName: string) => {
    let units = 12;
    let uWeight = 0.5;
    let note = 'Vendor A configuration (12 units/carton)';

    if (presetName === 'VENDOR_B_24') {
      units = 24;
      uWeight = 1.0;
      note = 'Vendor B configuration (24 units/carton)';
    } else if (presetName === 'VENDOR_C_5') {
      units = 5;
      uWeight = 2.0;
      note = 'Vendor C configuration (5 units/carton)';
    } else if (presetName === 'VENDOR_D_BAG_30') {
      units = 1;
      uWeight = 30.0;
      note = 'Vendor D configuration (30 kg bag)';
    }

    setPiForm(prev => {
      const cartons = prev.cartons_count || 10;
      const totalQty = cartons * units;
      const net = totalQty * uWeight;
      const gross = presetName === 'VENDOR_D_BAG_30' ? Number((net + (cartons * 0.5)).toFixed(2)) : Number((net * 1.05).toFixed(2));

      const activeBasis = prev.price_basis || 'PER_UNIT';
      let pUnit = prev.proforma_price || 0;
      let pCarton = prev.price_per_carton || (pUnit * units);
      let pKg = prev.price_per_kg || (net > 0 ? (pUnit * totalQty) / net : 0);
      let pTotal = prev.total_payable || (pUnit * totalQty);

      if (activeBasis === 'PER_UNIT') {
        pCarton = pUnit * units;
        pTotal = pUnit * totalQty;
        pKg = net > 0 ? pTotal / net : 0;
      } else if (activeBasis === 'PER_CARTON') {
        pUnit = units > 0 ? pCarton / units : pCarton;
        pTotal = pUnit * totalQty;
        pKg = net > 0 ? pTotal / net : 0;
      } else if (activeBasis === 'PER_KG') {
        pTotal = net > 0 ? pKg * net : pKg * totalQty;
        pUnit = totalQty > 0 ? pTotal / totalQty : 0;
        pCarton = pUnit * units;
      } else if (activeBasis === 'TOTAL_LOT') {
        pUnit = totalQty > 0 ? pTotal / totalQty : 0;
        pCarton = pUnit * units;
        pKg = net > 0 ? pTotal / net : 0;
      }

      return {
        ...prev,
        units_per_carton: units,
        unit_weight_val: uWeight,
        proforma_qty: totalQty,
        net_weight_kg: net,
        gross_weight_kg: gross,
        proforma_price: Number(pUnit.toFixed(4)),
        price_per_carton: Number(pCarton.toFixed(2)),
        price_per_kg: Number(pKg.toFixed(2)),
        total_payable: Number(pTotal.toFixed(2)),
        notes: note
      };
    });
  };

  // Save Proforma Invoice Item (Add or Update)
  const handleSavePiItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!piForm.vendor_id || !piForm.product_name) {
      alert('Please select a vendor and enter a product name');
      return;
    }

    try {
      if (editingPiId) {
        await apiClient.updateVendorProformaItem(shipmentId, editingPiId, piForm);
      } else {
        await apiClient.createVendorProformaItem(shipmentId, piForm);
      }
      setShowPiModal(false);
      fetchData();
    } catch (err) {
      alert('Failed to save Vendor Proforma Invoice item');
    }
  };

  // Delete Proforma Invoice Item
  const handleDeletePiItem = async (itemId: number) => {
    if (!window.confirm('Are you sure you want to remove this Proforma Invoice item?')) return;
    try {
      await apiClient.deleteVendorProformaItem(shipmentId, itemId);
      fetchData();
    } catch (err) {
      alert('Failed to delete Proforma Invoice item');
    }
  };

  const handleConvertToProductsAndFinish = async () => {
    try {
      setConverting(true);
      await apiClient.convertToShipmentProducts(shipmentId);
      onFinish();
    } catch (err) {
      alert('Failed to convert vendor items into shipment products');
    } finally {
      setConverting(false);
    }
  };

  const openModalForRequirement = (req: ShipmentCustomerRequirement) => {
    handleReqSelectInModal(req.id);
    setShowAllocModal(true);
  };
  void applyPackingPreset;
  void openModalForRequirement;

  const subTabs: TabType[] = ['allocation', 'proforma', 'quotation', 'payments', 'packing_lists'];
  const currentSubIndex = subTabs.indexOf(activeTab);

  const subTabLabels: Record<TabType, string> = {
    allocation: '3.1 Requirement Allocation',
    proforma: '3.2 Vendor Proforma Invoice (PI)',
    quotation: '3.2 Vendor Proforma Invoice (PI)',
    payments: '3.3 Advance & TT Payments',
    packing_lists: '3.4 Continuous Packing Lists',
    audit: ''
  };

  const goToNextSubStep = () => {
    if (currentSubIndex < subTabs.length - 1) {
      const nextTab = subTabs[currentSubIndex + 1];
      setActiveTab(nextTab);
      if (nextTab === 'quotation') loadPreliminaryQuotation();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (onFinish) {
      onFinish();
    }
  };

  const goToPrevSubStep = () => {
    if (currentSubIndex > 0) {
      const prevTab = subTabs[currentSubIndex - 1];
      setActiveTab(prevTab);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else if (onBack) {
      onBack();
    }
  };


  return (
    <div className="space-y-6 font-sans">




      {/* TAB 1: Supplier Allocation & RFQ */}
      {activeTab === 'allocation' && (
        <div className="space-y-6">
          {/* Section 1: Customer Requirements & Auto-Matched Vendor Recommendations */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                <Building2 className="w-4 h-4 text-blue-600" />
                Customer Requirements & Supplier Allocation
              </h3>
              <span className="text-xs text-slate-500 font-medium">
                {requirements.length} Requirements Registered
              </span>
            </div>

            {loading ? (
              <div className="p-8 text-center text-xs text-slate-500">Matching requirements to vendor catalogs...</div>
            ) : requirements.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-100">
                No customer requirements found for this shipment. Please add requirements in Step 2 first.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200 uppercase text-[10px] tracking-wider">
                      <th className="py-2 px-2 w-8">#</th>
                      <th className="py-2 px-2">Product / SKU</th>
                      <th className="py-2 px-2 text-right whitespace-nowrap">Required Qty</th>
                      <th className="py-2 px-2 whitespace-nowrap">Status</th>
                      <th className="py-2 px-2">Allocate Vendor</th>
                      <th className="py-2 px-2 text-right whitespace-nowrap">Multi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {requirements.map((req, idx) => {
                      const matchData = productMatchMap[req.id];
                      const lastVendor = matchData?.last_allocated_vendor;
                      const matchingVendors = matchData?.matching_vendors || [];
                      const reqAllocations = allocations.filter(a => a.requirement_id === req.id);
                      const favVendor = lastVendor || (matchingVendors.length > 0 ? matchingVendors[0] : (vendors.length > 0 ? vendors[0] : null));

                      const isLicensed = Boolean((req as any).is_licensed || (req as any).license_required);
                      const ltpPrice = (matchData as any)?.last_traded_price ?? (req as any).last_price_inr ?? (req as any).unit_price_inr;

                      return (
                        <tr key={req.id} className={`${isLicensed ? 'bg-amber-50/60 hover:bg-amber-100/50' : 'hover:bg-blue-50/40'} transition-colors`}>
                          <td className="py-2.5 px-3 font-mono text-slate-400">{idx + 1}</td>
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-slate-900">{req.product_name}</span>
                              {isLicensed && (
                                <span className="px-1.5 py-0.5 text-[9px] font-bold uppercase bg-amber-200 text-amber-900 rounded">Licensed</span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {req.customer?.name || 'Standard Customer'}
                              {req.hsn_code ? ` • HSN ${req.hsn_code}` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <span className="px-2 py-0.5 bg-blue-50 text-blue-800 border border-blue-200 rounded-md font-mono font-bold">
                              {req.required_quantity} {req.unit}
                              {req.unit_per_quantity ? (
                                <span className="ml-1 text-[10px] text-amber-700 bg-amber-100/80 px-1 py-0.5 rounded font-sans">
                                  ({req.unit_per_quantity})
                                </span>
                              ) : null}
                            </span>
                          </td>
                          <td className="py-2.5 px-3">
                            {reqAllocations.length > 0 ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-md font-semibold">
                                <CheckCircle className="w-3 h-3 text-emerald-600 shrink-0" />
                                {reqAllocations.map(a => a.vendor?.name || `Vendor #${a.vendor_id}`).join(', ')}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-50 text-amber-800 border border-amber-200 rounded-md font-semibold">
                                <AlertCircle className="w-3 h-3 text-amber-600 shrink-0" />
                                {ltpPrice ? `LTP: ₹${Number(ltpPrice).toLocaleString()}` : 'Pending (LTP: —)'}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {favVendor && (
                                <button
                                  type="button"
                                  onClick={() => handleQuickAllocate(req, favVendor.id)}
                                  className="px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                                  title={`1-Click allocate to ${favVendor.name}`}
                                >
                                  <Zap className="w-3 h-3 text-amber-600 shrink-0" />
                                  <span className="truncate max-w-[130px]">{favVendor.name}</span>
                                </button>
                              )}
                              <select
                                value={reqAllocations[0]?.vendor_id || ''}
                                onChange={e => {
                                  const vId = Number(e.target.value);
                                  if (vId) handleQuickAllocate(req, vId);
                                }}
                                className="px-2 py-1 border border-slate-300 rounded-lg text-[11px] font-semibold bg-white text-slate-800 max-w-[140px] cursor-pointer"
                              >
                                <option value="">-- Pick Vendor --</option>
                                {vendors.map(v => (
                                  <option key={v.id} value={v.id}>{v.name}</option>
                                ))}
                              </select>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                handleReqSelectInModal(req.id);
                                setShowAllocModal(true);
                              }}
                              className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold rounded-lg inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            >
                              <Plus className="w-3 h-3" />
                              <span>Multi</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Send Requirement to Vendor Cards Studio */}
          {vendors.length > 0 && allocations.length > 0 && (
            <div className="bg-white p-5 rounded-2xl border border-blue-200 shadow-xs space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-800 flex items-center gap-2">
                    <Send className="w-4.5 h-4.5 text-blue-600" />
                    Requirement 9 &bull; Send Requirement to Vendor (Per-Vendor Breakdown)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Generates vendor request containing <strong>only</strong> the products allocated to that specific supplier.
                  </p>
                </div>
                <span className="text-xs text-blue-700 font-semibold bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-200">
                  Per-Vendor Request Sheets
                </span>
              </div>

              <div className="order-1 grid grid-cols-1 md:grid-cols-2 gap-4">
                {vendors.map(v => {
                  const vAllocs = allocations.filter(a => a.vendor_id === v.id);
                  if (vAllocs.length === 0) return null;

                  return (
                    <div key={v.id} className="p-4 rounded-xl border border-blue-200 bg-blue-50/30 space-y-3 flex flex-col justify-between">
                      <div className="space-y-2">
                        <div className="flex items-center justify-between border-b border-blue-100 pb-2">
                          <div>
                            <span className="text-xs font-bold text-blue-950 flex items-center gap-1.5">
                              <Building2 className="w-4 h-4 text-blue-600" />
                              {v.name}
                            </span>
                            <div className="text-[11px] text-slate-500 font-mono">Supplier Code: {v.code} | Phone: {v.phone || 'N/A'}</div>
                          </div>
                          <span className="px-2 py-0.5 bg-blue-100 text-blue-800 rounded font-mono text-[11px] font-bold">
                            {vAllocs.length} Allocated Items
                          </span>
                        </div>

                        <div className="space-y-1">
                          <div className="text-[11px] font-semibold text-slate-600">Exclusive allocated products for {v.name}:</div>
                          <div className="space-y-1 bg-white p-2.5 rounded-lg border border-slate-200 text-xs font-medium max-h-40 overflow-y-auto">
                            {vAllocs.map(a => {
                              const reqItem = requirements.find(r => r.id === a.requirement_id || (r.product_name && a.product_name && r.product_name.trim().toLowerCase() === a.product_name.trim().toLowerCase()));
                              return (
                                <div key={a.id} className="flex justify-between items-center py-1 border-b border-slate-100 last:border-0">
                                  <span className="font-bold text-slate-800 flex items-center gap-1">
                                    <Box className="w-3 h-3 text-blue-500" />
                                    {reqItem?.product_name || `Requirement #${a.requirement_id}`}
                                  </span>
                                  <span className="font-mono text-blue-700 font-bold">
                                    {reqItem ? `${reqItem.required_quantity} ${reqItem.unit}${reqItem.unit_per_quantity ? ` (${reqItem.unit_per_quantity})` : ''}` : `${a.allocated_quantity} ${a.allocated_unit || a.unit || 'Bags'}`}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-blue-100">
                        <a
                          href={apiClient.getVendorRfqPdfUrl(shipmentId, v.id)}
                          target="_blank"
                          rel="noreferrer"
                          className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold transition-all flex items-center gap-1 cursor-pointer shadow-xs"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Send RFQ (PDF)</span>
                        </a>

                        <a
                          href={apiClient.getVendorRfqExcelUrl(shipmentId, v.id)}
                          target="_blank"
                          rel="noreferrer"
                          className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition-all flex items-center gap-1 cursor-pointer shadow-xs"
                        >
                          <FileSpreadsheet className="w-3.5 h-3.5" />
                          <span>Send RFQ (Excel)</span>
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Proforma Invoices & Packing Ratios */}
      {activeTab === 'proforma' && (
        <div className="space-y-6">
          {/* Action Toolbar for PI Ingestion */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
              <div>
                <h3 className="text-sm font-bold text-slate-800">Proforma Invoice (PI)</h3>
                <p className="text-xs text-slate-500">Upload vendor excel, run AI OCR on PDF/images, or manually add packing items.</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={piExcelVendorId || ''}
                onChange={e => setPiExcelVendorId(Number(e.target.value) || 0)}
                className="px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 cursor-pointer"
                title="Select Vendor for Excel Template & Upload (no Step 3.1 allocation needed)"
              >
                <option value="">-- Vendor for Excel (Auto / Per-Row) --</option>
                {vendors.map(v => (
                  <option key={v.id} value={v.id}>{v.name} ({v.code})</option>
                ))}
              </select>

              <button
                type="button"
                onClick={downloadSampleVendorPiExcel}
                className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 text-xs font-semibold rounded-xl cursor-pointer transition-all flex items-center gap-1.5"
                title="Download Excel template pre-filled with shipment items and vendor allocations. Just update Quantity and Price!"
              >
                <Download className="w-4 h-4 text-slate-600" />
                <span>Download PI Template (Pre-filled)</span>
              </button>

              <label className="px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-bold rounded-xl cursor-pointer transition-all flex items-center gap-1.5">
                <Upload className="w-4 h-4 text-emerald-600" />
                <span>{uploadingPI ? 'Uploading...' : 'Upload PI Excel'}</span>
                <input
                  type="file"
                  accept=".xlsx, .xls, .csv"
                  onChange={handlePIExcelUpload}
                  className="hidden"
                  disabled={uploadingPI}
                />
              </label>

              <a
                href={apiClient.getStage2ProformaExportExcelUrl(shipmentId)}
                target="_blank"
                rel="noreferrer"
                className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl cursor-pointer transition-all flex items-center gap-1.5 shadow-xs"
                title="Export Stage 2 Proforma Items as Excel"
              >
                <Download className="w-4 h-4 text-white" />
                <span>Export Proforma Excel</span>
              </a>

              <a
                href={apiClient.getCmbBankPdfUrl(shipmentId)}
                download
                target="_blank"
                rel="noreferrer"
                className="px-3 py-2 bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold rounded-xl cursor-pointer transition-all flex items-center gap-1.5 shadow-xs"
                title="Export Stage 2 Proforma Audit Report as PDF"
              >
                <Download className="w-4 h-4 text-white" />
                <span>Export Proforma PDF</span>
              </a>

              <label className="px-3 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-bold rounded-xl cursor-pointer transition-all flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-indigo-600" />
                <span>Upload PDF / Image (OCR)</span>
                <input
                  type="file"
                  accept=".pdf, .png, .jpg, .jpeg"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    try {
                      setUploadingPI(true);
                      await apiClient.uploadVendorProformaOcr(shipmentId, file);
                      alert(`Vendor PDF/Image "${file.name}" processed via AI OCR and proforma items extracted successfully!`);
                      fetchData();
                    } catch (err: any) {
                      alert('Failed to process vendor PDF/Image file');
                    } finally {
                      setUploadingPI(false);
                    }
                  }}
                  className="hidden"
                  disabled={uploadingPI}
                />
              </label>

              <button
                type="button"
                onClick={() => openPiModal()}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Add Proforma Item</span>
              </button>
            </div>
          </div>

          {/* Vendor Proforma Invoice Items & Dynamic Packing Configurations Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 space-y-4">
            {proformaItems.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500 bg-slate-50 rounded-xl border border-slate-200/80 space-y-3">
                <PackageCheck className="w-10 h-10 text-slate-300 mx-auto" />
                <div className="font-bold text-slate-700 text-sm">No Proforma Invoice Items Recorded Yet</div>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Upload a Vendor PI Excel/CSV file or click <strong>Add Proforma Item</strong> above to record vendor-specific packing configurations.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {proformaItems.some((it) => piItemDecisions[it.id] === 'APPROVED') && (
                  <div className="flex items-center justify-between bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-xl text-xs">
                    <span className="font-bold text-emerald-900">
                      {proformaItems.filter((it) => piItemDecisions[it.id] === 'APPROVED').length} Approved Item(s) Ready for Quotation
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const approvedNames = proformaItems
                          .filter((it) => piItemDecisions[it.id] === 'APPROVED')
                          .map((it) => it.product_name)
                          .filter(Boolean);
                        const baseUrl = import.meta.env.VITE_API_BASE_URL || '';
                        const url = `${baseUrl}/api/v1/shipments/${shipmentId}/documents/cmb-bank-pdf?quotation_only=1&approved_only=1&approved_names=${encodeURIComponent(approvedNames.join(','))}`;
                        window.open(url, '_blank');
                      }}
                      className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg cursor-pointer inline-flex items-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" /> Generate Approved Quotation
                    </button>
                  </div>
                )}
                {selectedPiIds.length > 0 && (
                  <div className="flex items-center justify-between bg-blue-50 border border-blue-200 px-3 py-2 rounded-xl text-xs">
                    <span className="font-bold text-blue-900">{selectedPiIds.length} item(s) selected</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setPiItemDecisions((prev) => {
                            const next = { ...prev };
                            selectedPiIds.forEach((id) => { next[id] = 'APPROVED'; });
                            return next;
                          });
                          setSelectedPiIds([]);
                        }}
                        className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg cursor-pointer"
                      >
                        Approve Selected
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          for (const id of selectedPiIds) {
                            await handleDeletePiItem(id);
                          }
                          setSelectedPiIds([]);
                        }}
                        className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg cursor-pointer"
                      >
                        Remove Selected
                      </button>
                    </div>
                  </div>
                )}
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200 uppercase tracking-wider text-[10px]">
                      <th className="py-3 px-2 w-8 text-center">
                        <input
                          type="checkbox"
                          checked={proformaItems.length > 0 && selectedPiIds.length === proformaItems.length}
                          onChange={(e) =>
                            setSelectedPiIds(e.target.checked ? proformaItems.map((it) => it.id) : [])
                          }
                        />
                      </th>
                      <th className="py-3 px-3">Product Name</th>
                      <th className="py-3 px-3 text-center">Units / Ctn</th>
                      <th className="py-3 px-3 text-center">Total Qty</th>
                      <th className="py-3 px-3 text-right">Unit Price</th>
                      <th className="py-3 px-3 text-right text-purple-900 bg-purple-50/80 font-extrabold">Duty (LKR)</th>
                      <th className="py-3 px-3 text-right text-blue-950 bg-blue-50/80 font-extrabold">Total Amount</th>
                      <th className="py-3 px-3 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {Object.entries(
                      proformaItems.reduce<Record<string, { vendorName: string; vendorCode?: string; items: typeof proformaItems }>>((acc, item) => {
                        const key = String(item.vendor_id || 'unassigned');
                        if (!acc[key]) {
                          acc[key] = {
                            vendorName: item.vendor?.name || `Vendor #${item.vendor_id}`,
                            vendorCode: item.vendor?.code,
                            items: [],
                          };
                        }
                        acc[key].items.push(item);
                        return acc;
                      }, {})
                    ).map(([vendorKey, group]) => (
                      <React.Fragment key={vendorKey}>
                        <tr className="bg-slate-100/80 border-y border-slate-200">
                          <td colSpan={8} className="py-2 px-3">
                            <div className="flex items-center gap-2">
                              <Building2 className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                              <span className="font-bold text-slate-900 text-xs">{group.vendorName}</span>
                              {group.vendorCode && (
                                <span className="text-[10px] font-mono text-slate-500">({group.vendorCode})</span>
                              )}
                              <span className="ml-auto text-[10px] font-semibold text-slate-500">
                                {group.items.length} item{group.items.length !== 1 ? 's' : ''}
                              </span>
                            </div>
                          </td>
                        </tr>
                        {[...group.items]
                          .sort((a, b) => {
                            const aApp = piItemDecisions[a.id] === 'APPROVED' ? 1 : 0;
                            const bApp = piItemDecisions[b.id] === 'APPROVED' ? 1 : 0;
                            return aApp - bApp;
                          })
                          .map(item => {
                      const isApprovedItem = piItemDecisions[item.id] === 'APPROVED';
                      const totalQty = Math.abs(Number(item.proforma_qty) || 0);
                      let unitWt = Math.abs(Number(item.unit_weight_val) || 0);
                      if (unitWt <= 0 && item.product_name) {
                        const m = item.product_name.match(/(\d+(?:\.\d+)?)\s*(kg|kgs|g|gm|gms|ml|l)\b/i);
                        if (m) {
                          const v = parseFloat(m[1]);
                          const u = m[2].toLowerCase();
                          unitWt = u === 'g' || u === 'gm' || u === 'gms' || u === 'ml' ? v / 1000 : v;
                        } else {
                          unitWt = 1.0;
                        }
                      }
                      const rawTotal = Number(item.total_payable) || 0;
                      const rawUnitPrice = Number(item.proforma_price) || 0;
                      const lineTotal = rawTotal > 0 ? rawTotal : (totalQty * rawUnitPrice);
                      const unitPrice = rawUnitPrice > 0 ? rawUnitPrice : (totalQty > 0 && lineTotal > 0 ? lineTotal / totalQty : 0);
                      const currSymbol = item.currency === 'USD' ? '$' : '₹';

                      return (
                        <tr key={item.id} className={`${isApprovedItem ? 'bg-slate-100/90 opacity-60' : 'hover:bg-blue-50/50'} transition-colors`}>
                          <td className="py-3 px-2 text-center">
                            <input
                              type="checkbox"
                              disabled={isApprovedItem}
                              checked={!isApprovedItem && selectedPiIds.includes(item.id)}
                              onChange={(e) =>
                                setSelectedPiIds((prev) =>
                                  e.target.checked ? [...prev, item.id] : prev.filter((id) => id !== item.id)
                                )
                              }
                            />
                          </td>
                          <td className="py-3 px-3 font-bold text-slate-900">
                            <button
                              type="button"
                              onClick={() => setSelectedPiHistoryItem(item)}
                              className="text-left hover:text-blue-700 hover:underline cursor-pointer"
                              title="Click to view Last Vendor Price & Last Shipment Actuals"
                            >
                              {item.product_name}
                            </button>
                            <div className="text-[10px] text-slate-500 font-normal mt-0.5">
                              {item.cartons_count || 0} ctns · {unitWt} {item.unit_weight_unit || 'KG'}/unit
                              {item.notes ? ` · ${item.notes}` : ''}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-center whitespace-nowrap">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-blue-50 text-blue-800 border border-blue-200 rounded-md font-mono text-[11px] font-bold whitespace-nowrap">
                              <Box className="w-3 h-3 text-blue-600 shrink-0" />
                              {item.units_per_carton} / ctn
                            </span>
                          </td>
                          <td className="py-3 px-3 text-center font-mono font-bold text-slate-900 whitespace-nowrap">
                            {totalQty.toLocaleString('en-US')} <span className="text-[10px] text-slate-500 font-semibold">{(item as any).unit_type || 'PCS'}</span>
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-bold text-slate-800">
                            {unitPrice > 0 ? `${currSymbol}${unitPrice.toFixed(2)}` : <span className="text-slate-400 font-normal italic">-</span>}
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-bold text-purple-900 bg-purple-50/40 whitespace-nowrap">
                            {Number(item.calculated_duty_lkr) > 0 ? (
                              <div>
                                <div>LKR {Number(item.calculated_duty_lkr).toFixed(2)} <span className="text-[10px] text-purple-600 font-normal">/ u</span></div>
                                <div className="text-[10px] text-slate-500 font-normal">
                                  Total: LKR {Number(item.total_duty_lkr || (Number(item.calculated_duty_lkr) * totalQty)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </div>
                              </div>
                            ) : (
                              <span className="text-slate-400 font-normal italic">-</span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-extrabold text-blue-900 bg-blue-50/60">
                            {lineTotal > 0 ? `${currSymbol}${lineTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : <span className="text-slate-400 font-normal italic">-</span>}
                          </td>
                          <td className="py-3 px-3 text-center whitespace-nowrap">
                            {isApprovedItem ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-bold bg-slate-200 text-slate-600 border border-slate-300">
                                ✓ Approved (Locked)
                              </span>
                            ) : (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setPiItemDecisions((prev) => ({ ...prev, [item.id]: 'APPROVED' }))}
                                className="px-1.5 py-0.5 rounded text-[10px] font-bold border cursor-pointer whitespace-nowrap bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => openPiModal(item)}
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold border cursor-pointer whitespace-nowrap ${
                                  piItemDecisions[item.id] === 'NEGOTIATED'
                                    ? 'bg-amber-600 text-white border-amber-600'
                                    : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                                }`}
                              >
                                Negotiate
                              </button>
                              <button
                                type="button"
                                onClick={() => openPiModal(item)}
                                className="p-1 text-blue-600 hover:bg-blue-50 rounded transition-colors cursor-pointer"
                                title="Edit Proforma Item"
                              >
                                <Edit2 className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeletePiItem(item.id)}
                                className="p-1 text-rose-600 hover:bg-rose-50 rounded transition-colors cursor-pointer"
                                title="Remove Proforma Item"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                      </React.Fragment>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-100 font-bold border-t-2 border-slate-300 text-slate-900 text-xs">
                    <tr>
                      <td colSpan={2} className="py-3 px-3 font-sans">Total ({proformaItems.length} Items)</td>
                      <td className="py-3 px-3 text-center">-</td>
                      <td className="py-3 px-3 text-center font-mono">
                        {proformaItems.reduce((acc, it) => acc + (Number(it.proforma_qty) || 0), 0).toLocaleString()}
                      </td>
                      <td className="py-3 px-3 text-right">-</td>
                      <td className="py-3 px-3 text-right font-mono text-purple-900 bg-purple-100/60 font-extrabold">
                        LKR {proformaItems.reduce((acc, it) => acc + (Number(it.total_duty_lkr) || ((Number(it.calculated_duty_lkr) || 0) * (Number(it.proforma_qty) || 0))), 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-blue-950 bg-blue-100/60 font-extrabold">
                        {proformaItems[0]?.currency === 'USD' ? '$' : '₹'}
                        {proformaItems.reduce((acc, it) => {
                          const qty = Math.abs(Number(it.proforma_qty) || 0);
                          const rawTot = Number(it.total_payable) || 0;
                          const rawPrice = Number(it.proforma_price) || 0;
                          return acc + (rawTot > 0 ? rawTot : (qty * rawPrice));
                        }, 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="py-3 px-3 text-center">-</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              </div>
            )}
          </div>


        </div>
      )}

      {/* TAB 3: Preliminary Quotation & Customer Approval */}
      {activeTab === 'quotation' && (
        <div className="space-y-6 font-sans">
          {/* Quotations Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-slate-800">Quotation Line Items ({quotationItems.length})</h4>
                <p className="text-xs text-slate-500">Automatically calculated from completed Vendor PIs. Approve, remove, or adjust prices inline.</p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={loadPreliminaryQuotation}
                  className="px-3.5 py-1.5 bg-white hover:bg-amber-50 text-amber-800 border border-amber-300 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs"
                  title="Recalculate quotations from latest vendor proformas"
                >
                  <Zap className="w-3.5 h-3.5 text-amber-600" />
                  <span>Recalculate Quotation</span>
                </button>
              </div>

              {vendors.length > 0 && (
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-extrabold text-blue-900 bg-blue-100 px-2.5 py-1 rounded-lg border border-blue-300 flex items-center gap-1">
                    <Send className="w-3.5 h-3.5 text-blue-600" />
                    Re-send Updated Sheet to Vendor:
                  </span>
                  {vendors.map(v => (
                    <div key={v.id} className="flex items-center gap-1 bg-white px-2 py-1 rounded-xl border border-blue-200 shadow-2xs">
                      <span className="text-[11px] font-bold text-slate-800 font-sans">{v.name}:</span>
                      <a
                        href={apiClient.getVendorRfqPdfUrl(shipmentId, v.id)}
                        target="_blank"
                        rel="noreferrer"
                        className="px-2 py-1 bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold rounded-lg transition-all flex items-center gap-1 cursor-pointer shadow-2xs"
                        title={`Download & Send Updated Requirement PDF to ${v.name}`}
                      >
                        <Download className="w-3 h-3" />
                        <span>PDF</span>
                      </a>
                      <a
                        href={apiClient.getVendorRfqExcelUrl(shipmentId, v.id)}
                        target="_blank"
                        rel="noreferrer"
                        className="px-2 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold rounded-lg transition-all flex items-center gap-1 cursor-pointer shadow-2xs"
                        title={`Download & Send Updated Requirement Excel to ${v.name}`}
                      >
                        <FileSpreadsheet className="w-3 h-3" />
                        <span>Excel</span>
                      </a>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {loadingQuotation ? (
              <div className="p-8 text-center text-xs text-slate-500">Loading preliminary quotation...</div>
            ) : quotationItems.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 space-y-2">
                <AlertCircle className="w-8 h-8 text-amber-400 mx-auto" />
                <div className="font-bold text-slate-700">No vendor proforma items available yet.</div>
                <p className="text-slate-400">Complete vendor allocations or upload vendor proforma PI excel to calculate preliminary quotation.</p>
              </div>
            ) : (
              <div>
                {selectedQuoteIds.length > 0 && (
                  <div className="px-4 py-2 bg-blue-50 border-b border-blue-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-blue-900">{selectedQuoteIds.length} item(s) selected</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          for (const qid of selectedQuoteIds) {
                            await handleApproveQuotItem(qid);
                          }
                          setSelectedQuoteIds([]);
                        }}
                        className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg cursor-pointer"
                      >
                        Approve Selected
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          for (const qid of selectedQuoteIds) {
                            await handleRemoveQuotItem(qid);
                          }
                          setSelectedQuoteIds([]);
                        }}
                        className="px-2.5 py-1 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg cursor-pointer"
                      >
                        Remove Selected
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedQuoteIds([])}
                        className="px-2 py-1 text-slate-600 hover:text-slate-900 font-semibold cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                )}
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse font-sans">
                    <thead>
                      <tr className="bg-slate-100/90 text-slate-700 font-bold border-b border-slate-200 uppercase tracking-wider text-[10px]">
                        <th className="py-3 px-2 w-8 text-center">
                          <input
                            type="checkbox"
                            checked={quotationItems.length > 0 && selectedQuoteIds.length === quotationItems.length}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setSelectedQuoteIds(quotationItems.map((it: any) => it.id));
                              } else {
                                setSelectedQuoteIds([]);
                              }
                            }}
                            className="cursor-pointer"
                          />
                        </th>
                        <th className="py-3 px-3">Product Name</th>
                        <th className="py-3 px-3 text-center">HSN</th>
                        <th className="py-3 px-3 text-center">Qty</th>
                        <th className="py-3 px-3 text-right">Vendor Price (INR)</th>
                        <th className="py-3 px-3 text-right">Cost (LKR)</th>
                        <th className="py-3 px-3 text-right bg-amber-50/60 text-amber-900 font-extrabold">Selling Price (LKR)</th>
                        <th className="py-3 px-3 text-center">Customer Target</th>
                        <th className="py-3 px-3 text-center">Status</th>
                        <th className="py-3 px-3 text-center">Customer Decision</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-medium">
                      {quotationItems.map((qItem: any) => {
                        const isApproved = qItem.approval_status === 'APPROVED';
                        const isRejected = qItem.approval_status === 'REJECTED';
                        const isNegotiated = qItem.approval_status === 'NEGOTIATED';

                        return (
                          <tr key={qItem.id} className={`hover:bg-slate-50 transition-colors ${isApproved ? 'bg-emerald-50/30' : isRejected ? 'bg-rose-50/30 opacity-60' : isNegotiated ? 'bg-amber-50/40' : ''
                            }`}>
                            <td className="py-3 px-2 text-center">
                              <input
                                type="checkbox"
                                checked={selectedQuoteIds.includes(qItem.id)}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedQuoteIds((prev) => [...prev, qItem.id]);
                                  } else {
                                    setSelectedQuoteIds((prev) => prev.filter((id) => id !== qItem.id));
                                  }
                                }}
                                className="cursor-pointer"
                              />
                            </td>
                            <td className="py-3 px-3 font-bold text-slate-900">
                              {qItem.product_name}
                              <div className="text-[10px] text-slate-400 font-normal">Supplier: {qItem.vendor_name}</div>
                            </td>
                            <td className="py-3 px-3 text-center font-mono font-semibold text-slate-600">
                              {qItem.hsn_code || '-'}
                            </td>
                            <td className="py-3 px-3 text-center font-bold text-slate-800">
                              {qItem.quantity} {qItem.unit}
                            </td>
                            <td className="py-3 px-3 text-right font-mono text-slate-700">
                              ₹{(Number(qItem.unit_price_inr) || 0).toFixed(2)}
                            </td>
                            <td className="py-3 px-3 text-right font-mono text-slate-700 whitespace-nowrap">
                              Rs. {(Number(qItem.unit_cost_lkr) || 0).toFixed(2)}
                            </td>
                            <td className="py-3 px-3 text-right font-mono font-bold text-amber-950 bg-amber-50/40 whitespace-nowrap">
                              Rs. {(Number(qItem.estimated_selling_price_lkr) || 0).toFixed(2)}
                            </td>
                            <td className="py-3 px-3 text-center font-mono font-bold text-purple-700">
                              {qItem.customer_target_price != null && qItem.customer_target_price !== '' ? `Rs. ${(Number(qItem.customer_target_price) || 0).toFixed(2)}` : '-'}
                            </td>
                            <td className="py-3 px-3 text-center">
                              <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${isApproved
                                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                  : isRejected
                                    ? 'bg-rose-100 text-rose-800 border border-rose-300'
                                    : isNegotiated
                                      ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                      : 'bg-slate-100 text-slate-700 border border-slate-300'
                                }`}>
                                {qItem.approval_status}
                              </span>
                            </td>
                            <td className="py-3 px-3 text-center">
                              <div className="flex items-center justify-center gap-1.5">
                                {!isApproved && (
                                  <button
                                    type="button"
                                    onClick={() => handleApproveQuotItem(qItem.id)}
                                    className="px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-300"
                                    title="Approve Product for Next Stage"
                                  >
                                    <CheckCircle className="w-3.5 h-3.5" />
                                    <span>Approve</span>
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => handleRemoveQuotItem(qItem.id)}
                                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1 ${isRejected
                                      ? 'bg-rose-600 text-white shadow-xs'
                                      : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300'
                                    }`}
                                  title="Remove Product from Quotation"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Remove</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedQuotItem(qItem);
                                    setEditQty(qItem.quantity);
                                    setTargetPrice(qItem.customer_target_price || qItem.estimated_selling_price_lkr);
                                    setNegotiateNotes(qItem.notes || '');
                                    setShowNegotiateModal(true);
                                  }}
                                  className="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 rounded-lg text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1"
                                  title="Modify Quantity or Request Price Negotiation"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                  <span>Modify / Negotiate</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* Quotation Audit Log */}
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-4">
            <h4 className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <FileCheck className="w-4 h-4 text-slate-600" />
              Customer Approval, Removal & Negotiation Audit History Log
            </h4>

            {quotationHistory.length === 0 ? (
              <div className="text-xs text-slate-400 italic bg-slate-50 p-4 rounded-xl border border-slate-100">
                No customer approval or removal actions logged yet.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-left text-xs font-sans">
                  <thead>
                    <tr className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                      <th className="py-2.5 px-3">Date / Time</th>
                      <th className="py-2.5 px-3">Product Name</th>
                      <th className="py-2.5 px-3 text-center">Action</th>
                      <th className="py-2.5 px-3">Details / Qty / Price Change</th>
                      <th className="py-2.5 px-3">Audit Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-[11px] font-mono">
                    {quotationHistory.map((hLog: any) => (
                      <tr key={hLog.id} className="hover:bg-slate-50">
                        <td className="py-2 px-3 text-slate-500 font-sans">
                          {new Date(hLog.created_at).toLocaleString()}
                        </td>
                        <td className="py-2 px-3 font-bold font-sans text-slate-900">{hLog.product_name}</td>
                        <td className="py-2 px-3 text-center">
                          <span className={`px-2 py-0.5 rounded-md font-bold text-[10px] ${hLog.action_type === 'APPROVED'
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                              : hLog.action_type === 'REMOVED'
                                ? 'bg-rose-100 text-rose-800 border border-rose-300'
                                : 'bg-amber-100 text-amber-800 border border-amber-300'
                            }`}>
                            {hLog.action_type}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-slate-700">
                          {hLog.old_value} → {hLog.new_value}
                        </td>
                        <td className="py-2 px-3 text-slate-600 font-sans">{hLog.notes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Customer Quantity & Price Negotiation Modal */}
      {showNegotiateModal && selectedQuotItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-5 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Modify Quantity / Price Negotiation</h3>
                <p className="text-xs text-slate-500">{selectedQuotItem.product_name}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowNegotiateModal(false)}
                className="text-slate-400 hover:text-slate-600 p-1.5 rounded-full hover:bg-slate-100 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleNegotiateQuotItem} className="space-y-4 text-xs font-sans">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">
                    Customer Quantity ({selectedQuotItem.unit})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={editQty}
                    onChange={e => setEditQty(parseFloat(e.target.value) || 1)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-bold text-slate-900 focus:ring-2 focus:ring-amber-500 focus:outline-none bg-amber-50/20"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">Reduce or increase quantity</p>
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-1">Target Price (LKR)</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={targetPrice}
                    onChange={e => setTargetPrice(parseFloat(e.target.value) || 0)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm font-bold text-slate-900 focus:ring-2 focus:ring-amber-500 focus:outline-none"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">Modified selling price</p>
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Negotiation Reason / Audit Notes</label>
                <textarea
                  rows={3}
                  value={negotiateNotes}
                  onChange={e => setNegotiateNotes(e.target.value)}
                  placeholder="e.g. Customer requested quantity increase to 50 CTN and price target of 220 LKR..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs text-slate-800 focus:ring-2 focus:ring-amber-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    handleRemoveQuotItem(selectedQuotItem.id);
                    setShowNegotiateModal(false);
                  }}
                  className="px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-300 rounded-xl font-bold transition-all cursor-pointer flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove Product</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNegotiateModal(false)}
                    className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold transition-all cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl font-bold shadow-md transition-all cursor-pointer"
                  >
                    Save Changes
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TAB 4: Vendor Payments & Ledger */}
      {activeTab === 'payments' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-2xs">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                <CreditCard className="w-5 h-5 text-purple-600" />
                Vendor Payment Studio (Advance vs Balance Tracking)
              </h3>
              <p className="text-xs text-slate-500">Track total purchase amount, advance paid, and balance pending per vendor.</p>
            </div>
            {paymentSummaryList.length > 0 &&
            paymentSummaryList.every(
              (v: any) =>
                Number(v.total_purchase_amount || 0) === 0 ||
                Number(v.paid_amount ?? v.advance_amount ?? 0) >= Number(v.total_purchase_amount || 0)
            ) ? (
              <span className="px-3.5 py-2 rounded-xl text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                ✓ All Vendor Payments Completed
              </span>
            ) : (
            <button
              type="button"
              onClick={() => {
                const approvedVendorId = proformaItems.find((pi) => piItemDecisions[pi.id] === 'APPROVED')?.vendor_id;
                const nonZeroVendorId = paymentSummaryList.find((v: any) => Number(v.total_purchase_amount || 0) > 0)?.vendor_id;
                const defaultVendorId =
                  approvedVendorId ||
                  nonZeroVendorId ||
                  paymentSummaryList[0]?.vendor_id ||
                  proformaItems[0]?.vendor_id ||
                  vendors[0]?.id ||
                  0;
                const approvedForDefault = proformaItems.filter(
                  (pi) => pi.vendor_id === defaultVendorId && piItemDecisions[pi.id] === 'APPROVED'
                );
                const approvedTotal = approvedForDefault.reduce(
                  (s, it) => s + (Number(it.total_payable) || Number(it.proforma_qty || 0) * Number(it.proforma_price || 0)),
                  0
                );
                const { total, paid } = getVendorPaymentDefaults(defaultVendorId);
                setPaymentForm(prev => ({
                  ...prev,
                  vendor_id: defaultVendorId,
                  total_purchase_amount: approvedTotal > 0 ? approvedTotal : total,
                  advance_paid: paid,
                  payment_ref: 'TT-' + Math.floor(100000 + Math.random() * 900000),
                }));
                setShowPaymentModal(true);
              }}
              className="flex items-center gap-1.5 bg-purple-700 hover:bg-purple-800 text-white px-3.5 py-2 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Record Vendor Payment
            </button>
            )}
          </div>

          {/* Approved Products Ready for Advance Payment */}
          <div className="flex flex-col gap-4">
          <div className="order-2">
          {(() => {
            const approvedItems = proformaItems.filter((pi) => piItemDecisions[pi.id] === 'APPROVED');
            if (approvedItems.length === 0) {
              return (
                <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-xl text-xs text-amber-800">
                  No items marked <strong>Approve</strong> in 3.2 Vendor Proforma yet. Approve specific items in 3.2 to pay for them here without waiting for pending items.
                </div>
              );
            }
            return (
              <div className="border border-emerald-200 rounded-xl overflow-hidden bg-emerald-50/30">
                <button
                  type="button"
                  onClick={() => setShowApprovedPaymentList((prev) => !prev)}
                  className="w-full px-3 py-2 bg-emerald-100/70 hover:bg-emerald-100 border-b border-emerald-200 flex items-center justify-between text-xs cursor-pointer"
                >
                  <span className="font-bold text-emerald-900">Approved Products ({approvedItems.length}) — Ready for Advance Payment</span>
                  <span className="text-emerald-800 font-bold">{showApprovedPaymentList ? '▾ Hide' : '▸ Show'}</span>
                </button>
                {showApprovedPaymentList && (
                <div className="divide-y divide-emerald-100">
                  {approvedItems.map((item) => {
                    const lineTotal = Number(item.total_payable) || (Number(item.proforma_qty || 0) * Number(item.proforma_price || 0));
                    const vendorPymt = paymentSummaryList.find((vp) => vp.vendor_id === item.vendor_id);
                    const vendorPaid = Number(vendorPymt?.paid_amount ?? vendorPymt?.advance_amount ?? 0);
                    const vendorTotal = Number(vendorPymt?.total_purchase_amount || lineTotal);
                    const isVendorFullyPaid = vendorPaid > 0 && vendorPaid >= vendorTotal;
                    return (
                      <div key={item.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                        <div>
                          <span className="font-bold text-slate-900">{item.product_name}</span>
                          <span className="ml-2 text-[10px] text-slate-500">{item.vendor?.name || `Vendor #${item.vendor_id}`}</span>
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="font-mono font-bold text-slate-800">₹{lineTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>
                          {isVendorFullyPaid ? (
                            <span className="px-2.5 py-1 bg-emerald-100 text-emerald-800 border border-emerald-300 font-bold rounded-lg text-[11px]">
                              ✓ Paid
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setPaymentForm((prev) => ({
                                  ...prev,
                                  vendor_id: item.vendor_id,
                                  total_purchase_amount: lineTotal,
                                  advance_paid: lineTotal,
                                  payment_ref: 'TT-' + Math.floor(100000 + Math.random() * 900000),
                                  notes: `[${new Date().toISOString().slice(0, 10)}] Advance for ${item.product_name}`,
                                }));
                                setShowPaymentModal(true);
                              }}
                              className="px-2.5 py-1 bg-purple-700 hover:bg-purple-800 text-white font-bold rounded-lg cursor-pointer text-[11px]"
                            >
                              Pay Advance
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                )}
              </div>
            );
          })()}
          </div>

          {paymentSummaryList.length === 0 ? (
            <div className="order-1 p-8 bg-slate-50 border border-slate-200/80 rounded-xl text-center text-slate-500 text-xs space-y-2">
              <CreditCard className="w-8 h-8 text-purple-300 mx-auto" />
              <div className="font-bold text-slate-700">No vendor payments recorded yet.</div>
              <p className="text-slate-400">Click <b>+ Record Vendor Payment</b> above to record TT/LC advance or balance payments.</p>
            </div>
          ) : (
            <VendorPaymentTable
              shipmentId={shipmentId}
              paymentSummaryList={paymentSummaryList}
              proformaItems={proformaItems}
              piItemDecisions={piItemDecisions}
              onRefresh={loadVendorPayments}
            />
          )}
          {false && (
            <div className="order-1 grid grid-cols-1 md:grid-cols-2 gap-4">
              {paymentSummaryList
                .filter(vPymt => Number(vPymt.total_purchase_amount || 0) > 0 || Number(vPymt.advance_paid || 0) > 0 || (vPymt.transactions && vPymt.transactions.length > 0))
                .map(vPymt => (
                <div key={vPymt.vendor_id} className="bg-slate-50/70 border border-slate-200 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                    <div>
                      <h4 className="font-bold text-slate-900 text-sm">{vPymt.vendor_name}</h4>
                      <span className="text-[11px] font-mono text-slate-500">{vPymt.vendor_code}</span>
                    </div>
                    <span className={`px-2.5 py-1 rounded-full text-xs font-bold border ${vPymt.payment_status === 'OVERPAID' && (vPymt.excess_amount ?? Math.max(0, (vPymt.paid_amount || 0) - (vPymt.total_purchase_amount || 0))) > 5
                        ? 'bg-rose-100 text-rose-900 border-rose-300'
                        : vPymt.payment_status === 'FULLY_PAID' || vPymt.payment_status === 'OVERPAID'
                          ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                          : vPymt.payment_status === 'PARTIALLY_PAID'
                            ? 'bg-amber-100 text-amber-900 border-amber-300'
                            : 'bg-rose-100 text-rose-900 border-rose-300'
                      }`}>
                      {vPymt.payment_status === 'OVERPAID' && (vPymt.excess_amount ?? Math.max(0, (vPymt.paid_amount || 0) - (vPymt.total_purchase_amount || 0))) > 5
                        ? `⚠ OVERPAID (+₹${(vPymt.excess_amount ?? Math.max(0, (vPymt.paid_amount || 0) - (vPymt.total_purchase_amount || 0))).toLocaleString()})`
                        : vPymt.payment_status === 'FULLY_PAID' || vPymt.payment_status === 'OVERPAID'
                          ? '✓ FULLY PAID'
                          : vPymt.payment_status === 'PARTIALLY_PAID'
                            ? 'PARTIALLY PAID'
                            : 'UNPAID'}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center text-xs">
                    {(() => {
                      const approvedVendorItems = proformaItems.filter(
                        (pi) => pi.vendor_id === vPymt.vendor_id && piItemDecisions[pi.id] === 'APPROVED'
                      );
                      const effectiveTotal =
                        approvedVendorItems.length > 0
                          ? approvedVendorItems.reduce(
                              (s, it) => s + (Number(it.total_payable) || Number(it.proforma_qty || 0) * Number(it.proforma_price || 0)),
                              0
                            )
                          : Number(vPymt.total_purchase_amount || 0);
                      const effectivePaid = Number(vPymt.paid_amount ?? vPymt.advance_amount ?? 0);
                      const effectivePending = Math.max(0, effectiveTotal - effectivePaid);
                      return (
                        <>
                          <div className="bg-white p-2.5 rounded-lg border border-slate-200">
                            <span className="text-[10px] text-slate-500 block font-semibold">Vendor Total</span>
                            <span className="font-mono font-bold text-slate-900">₹{effectiveTotal.toLocaleString()}</span>
                          </div>
                          <div className="bg-emerald-50/80 p-2.5 rounded-lg border border-emerald-200">
                            <span className="text-[10px] text-emerald-800 block font-semibold">Advance Paid</span>
                            <span className="font-mono font-bold text-emerald-900">₹{effectivePaid.toLocaleString()}</span>
                          </div>
                          <div className="bg-amber-50/80 p-2.5 rounded-lg border border-amber-200">
                            <span className="text-[10px] text-amber-800 block font-semibold">Balance Pending</span>
                            <span className="font-mono font-bold text-amber-900">₹{effectivePending.toLocaleString()}</span>
                          </div>
                        </>
                      );
                    })()}
                  </div>

                  {vPymt.payments_list && vPymt.payments_list.filter((tx: any) => Number(tx.amount_paid ?? tx.paid_amount ?? tx.amount ?? 0) > 0).length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      <span className="text-[11px] font-bold text-slate-700 block">Transaction Ledger:</span>
                      {vPymt.payments_list
                        .filter((tx: any) => Number(tx.amount_paid ?? tx.paid_amount ?? tx.amount ?? 0) > 0)
                        .map((tx: any) => (
                        <div key={tx.id} className="flex justify-between items-center bg-white px-2.5 py-1.5 rounded-md border border-slate-200 text-[11px] font-mono">
                          <div>
                            <span className="font-bold text-purple-900">{tx.payment_ref}</span>
                            <span className="text-slate-500 ml-2">({tx.payment_type})</span>
                          </div>
                          <div className="flex items-center gap-2 font-bold text-emerald-800">
                            <span>₹{tx.amount_paid?.toLocaleString()}</span>
                            <button
                              type="button"
                              title="Delete this payment record"
                              onClick={async () => {
                                if (!window.confirm(`Delete payment ${tx.payment_ref} (₹${tx.amount_paid?.toLocaleString()})?`)) return;
                                try {
                                  await apiClient.deleteVendorPayment(shipmentId, tx.id);
                                  loadVendorPayments();
                                } catch {
                                  alert('Failed to delete payment record');
                                }
                              }}
                              className="p-1 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded cursor-pointer transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          </div>
        </div>
      )}

      {/* TAB 4: Actual Vendor Invoice Audit */}
      {activeTab === 'audit' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-2xs">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                <FileCheck className="w-5 h-5 text-indigo-600" />
                Actual Vendor Invoice Audit Studio (Proforma vs Actual Mismatch Audit)
              </h3>
              <p className="text-xs text-slate-500">Automated 5-point comparison: Price, Quantity, Weight, Missing Products, and Additional Products.</p>
            </div>
            <button
              type="button"
              onClick={() => {
                if (vendors.length > 0) {
                  const vId = vendors[0].id;
                  setSelectedActualVendorId(vId);
                  const vPis = proformaItems.filter(p => p.vendor_id === vId);
                  if (vPis.length > 0) {
                    setActualInvoiceRows(vPis.map(p => ({
                      product_name: p.product_name,
                      actual_price: p.proforma_price,
                      actual_cartons: p.cartons_count,
                      actual_units: p.proforma_qty,
                      actual_net_weight_kg: p.net_weight_kg,
                      actual_gross_weight_kg: p.gross_weight_kg
                    })));
                  } else {
                    setActualInvoiceRows([
                      { product_name: '', actual_price: 0, actual_cartons: 0, actual_units: 0, actual_net_weight_kg: 0, actual_gross_weight_kg: 0 }
                    ]);
                  }
                }
                setShowActualInvoiceModal(true);
              }}
              className="flex items-center gap-1.5 bg-indigo-700 hover:bg-indigo-800 text-white px-3.5 py-2 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer"
            >
              <Calculator className="w-4 h-4" />
              + Audit Actual Vendor Invoice
            </button>
          </div>

          {actualComparisonList.length === 0 ? (
            <div className="p-8 bg-slate-50 border border-slate-200/80 rounded-xl text-center text-slate-500 text-xs space-y-2">
              <FileCheck className="w-8 h-8 text-indigo-300 mx-auto" />
              <div className="font-bold text-slate-700">No actual invoice audit executed yet.</div>
              <p className="text-slate-400">Click <b>+ Audit Actual Vendor Invoice</b> above to compare Proforma vs Actual delivery invoice.</p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs border-collapse font-sans">
                <thead>
                  <tr className="bg-slate-100/80 text-slate-700 font-bold border-b border-slate-200">
                    <th className="py-2.5 px-3">Product Name</th>
                    <th className="py-2.5 px-3 text-center bg-blue-50/50">PROFORMA</th>
                    <th className="py-2.5 px-3 text-center bg-indigo-50/50">ACTUAL INVOICE</th>
                    <th className="py-2.5 px-3 text-center">MISMATCH FLAGS</th>
                    <th className="py-2.5 px-3">AUDIT REMARKS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 font-mono text-[11px]">
                  {actualComparisonList.map((rec: any, idx: number) => {
                    const isMissing = rec.notes?.includes('Missing Product');
                    const isAdditional = rec.notes?.includes('Additional Product');
                    const isPriceMismatch = rec.price_mismatch;
                    const isQtyMismatch = rec.qty_mismatch;
                    const isWeightMismatch = rec.weight_mismatch;

                    return (
                      <tr key={idx} className={`hover:bg-slate-50 ${isMissing || isAdditional || isPriceMismatch || isQtyMismatch || isWeightMismatch ? 'bg-rose-50/30' : ''}`}>
                        <td className="py-2.5 px-3 font-sans font-bold text-slate-900">
                          {rec.product_name}
                        </td>
                        <td className="py-2.5 px-3 text-center bg-blue-50/20 text-slate-700">
                          ₹{rec.proforma_price} | {rec.proforma_cartons} CTNS | {rec.proforma_units} Units ({rec.proforma_net_weight_kg}kg)
                        </td>
                        <td className={`py-2.5 px-3 text-center font-bold ${isPriceMismatch || isQtyMismatch ? 'text-rose-700 bg-rose-50/50' : 'text-emerald-800 bg-indigo-50/20'
                          }`}>
                          ₹{rec.actual_price} | {rec.actual_cartons} CTNS | {rec.actual_units} Units ({rec.actual_net_weight_kg}kg)
                        </td>
                        <td className="py-2.5 px-3 text-center font-sans">
                          <div className="flex items-center justify-center gap-1 flex-wrap">
                            {isPriceMismatch && <span className="bg-rose-100 text-rose-800 text-[10px] font-bold px-1.5 py-0.5 rounded border border-rose-300">PRICE MISMATCH</span>}
                            {isQtyMismatch && !isMissing && !isAdditional && <span className="bg-amber-100 text-amber-800 text-[10px] font-bold px-1.5 py-0.5 rounded border border-amber-300">QTY MISMATCH</span>}
                            {isWeightMismatch && <span className="bg-orange-100 text-orange-800 text-[10px] font-bold px-1.5 py-0.5 rounded border border-orange-300">WEIGHT MISMATCH</span>}
                            {isMissing && <span className="bg-rose-200 text-rose-900 text-[10px] font-bold px-1.5 py-0.5 rounded border border-rose-400">MISSING PRODUCT</span>}
                            {isAdditional && <span className="bg-purple-100 text-purple-900 text-[10px] font-bold px-1.5 py-0.5 rounded border border-purple-300">ADDITIONAL PRODUCT</span>}
                            {!isPriceMismatch && !isQtyMismatch && !isWeightMismatch && !isMissing && !isAdditional && (
                              <span className="bg-emerald-100 text-emerald-800 text-[10px] font-bold px-1.5 py-0.5 rounded border border-emerald-300">PERFECT MATCH</span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 font-sans text-[11px]">
                          {rec.notes}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 5: Continuous Packing Lists */}
      {activeTab === 'packing_lists' && (
        <div className="space-y-6">
          <PackingStuffingDispatchPanel
            shipmentId={shipmentId}
            availableProducts={Array.from(
              new Set(
                proformaItems
                  .filter((pi) => piItemDecisions[pi.id] === 'APPROVED')
                  .map((pi) => pi.product_name)
                  .filter(Boolean)
              )
            )}
          />
          {/* Req 23 & 24: Per-Vendor In-Transit & Partial Delivery Status Cards */}
          {false && (
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-2xs">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                  <Truck className="w-5 h-5 text-blue-600" />
                  Per-Vendor In-Transit & Partial Delivery Status
                </h3>
                <p className="text-xs text-slate-500">
                  Track in-transit status per vendor and process partial arrivals independently without waiting for all suppliers to arrive.
                </p>
              </div>
              <span className="text-xs font-extrabold text-blue-800 bg-blue-50 px-3 py-1 rounded-full border border-blue-200">
                Multi-Vendor Partial Arrival Active
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4">
              {(() => {
                const allocatedVendors = vendors.filter(
                  v => allocations.some(a => a.vendor_id === v.id) || proformaItems.some(pi => pi.vendor_id === v.id)
                );
                if (allocatedVendors.length === 0) {
                  return (
                    <div className="col-span-3 text-xs text-slate-400 italic bg-slate-50 p-4 rounded-xl border border-slate-200">
                      No allocated vendors found in this shipment.
                    </div>
                  );
                }
                return allocatedVendors.map(v => {
                  const vAllocs = allocations.filter(a => a.vendor_id === v.id);
                  const vPis = proformaItems.filter(pi => pi.vendor_id === v.id);
                  const hasPL = packingListRecords.some((pl: any) => pl.vendor_id === v.id || pl.vendor_name === v.name);
                  const savedArrival = partialArrivalByVendor[v.id];
                  const hasPendingItems = savedArrival
                    ? savedArrival.some((r: any) => !r.selected || r.arrived_qty < r.allocated_qty)
                    : false;
                  const status = hasPL ? (hasPendingItems ? 'PARTIAL' : 'DELIVERED') : 'IN_TRANSIT';

                  return (
                    <div key={v.id} className={`p-4 rounded-2xl border flex flex-col justify-between space-y-3 transition-all ${status === 'DELIVERED' ? 'bg-emerald-50/40 border-emerald-300' : 'bg-blue-50/30 border-blue-200'
                      }`}>
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-slate-900 text-xs flex items-center gap-1.5">
                            <Building2 className="w-4 h-4 text-blue-600" />
                            {v.name}
                          </span>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${status === 'DELIVERED'
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                              : 'bg-amber-100 text-amber-800 border border-amber-300'
                            }`}>
                            {status === 'DELIVERED' ? '✅ DELIVERED' : status === 'PARTIAL' ? '⏳ PARTIAL ARRIVAL' : '🚚 IN TRANSIT'}
                          </span>
                        </div>

                        <div className="text-[11px] text-slate-500 font-mono">Supplier Code: {v.code}</div>

                        <div className="bg-white p-2.5 rounded-xl border border-slate-200 text-xs space-y-1">
                          <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                            Allocated Products ({vAllocs.length > 0 ? vAllocs.length : vPis.length}):
                          </div>
                          {vAllocs.length > 0 ? vAllocs.map(a => {
                            const r = requirements.find(req => req.id === a.requirement_id || (req.product_name && a.product_name && req.product_name.trim().toLowerCase() === a.product_name.trim().toLowerCase()));
                            return (
                              <div key={a.id} className="flex justify-between items-center text-[11px] py-0.5">
                                <span className="font-semibold text-slate-800">{r?.product_name || `Req #${a.requirement_id}`}</span>
                                <span className="font-mono text-blue-700 font-bold">
                                  {r ? `${r.required_quantity} ${r.unit}${r.unit_per_quantity ? ` (${r.unit_per_quantity})` : ''}` : `${a.allocated_quantity} ${a.allocated_unit || a.unit || 'Bags'}`}
                                </span>
                              </div>
                            );
                          }) : vPis.map(pi => {
                            const req = requirements.find(r => r.product_name && pi.product_name && r.product_name.trim().toLowerCase() === pi.product_name.trim().toLowerCase());
                            return (
                              <div key={pi.id} className="flex justify-between items-center text-[11px] py-0.5">
                                <span className="font-semibold text-slate-800">{pi.product_name}</span>
                                <span className="font-mono text-blue-700 font-bold">
                                  {req
                                    ? `${req.required_quantity} ${req.unit}${req.unit_per_quantity ? ` (${req.unit_per_quantity})` : ''}`
                                    : (() => {
                                      const isCarton = (pi.unit_type || '').toLowerCase() === 'carton';
                                      return `${Number(isCarton ? (pi.cartons_count ?? pi.proforma_qty) : pi.proforma_qty).toLocaleString()} ${isCarton ? 'Carton' : (pi.unit_type || 'Bags')}`;
                                    })()
                                  }
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      <div className="pt-2 border-t border-slate-200/80">
                        {status === 'DELIVERED' ? (
                          <div className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Physical Arrival Verified & PL Generated
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              const rows = vPis.map((pi: any) => {
                                const req = vAllocs.find((a: any) => a.requirement_id && requirements.find((r: any) => r.id === a.requirement_id && r.product_name === pi.product_name));
                                const allocQty = Number(req ? req.required_quantity : (pi.cartons_count ?? pi.proforma_qty ?? 0)) || 0;
                                return {
                                  product_name: pi.product_name,
                                  allocated_qty: allocQty,
                                  arrived_qty: allocQty,
                                  unit: pi.unit_type || 'Bags',
                                  selected: true,
                                };
                              });
                              setArrivalRows(rows);
                              setVerifyArrivalVendor(v);
                            }}
                            className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <PackageCheck className="w-3.5 h-3.5" />
                            <span>Verify Arrival & Generate PL</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                });
              })()}
            </div>
          </div>
          )}

          {/* Req 25 & 26: Continuous Packing List Studio (Post-Receiving Sequence) */}
          {false && (
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-2xs">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                  <PackageCheck className="w-5 h-5 text-teal-600" />
                  Continuous Packing List Studio (Req 25 & 26: Sequence PL-001, PL-002...)
                </h3>
                <p className="text-xs text-slate-500">
                  Sequence numbers never restart per vendor. Vendor A receives PL-001, PL-002; Vendor B receives PL-003, PL-004 continuously.
                </p>
              </div>
              <button
                type="button"
                disabled={proformaItems.length === 0 || Object.keys(piItemDecisions).length < proformaItems.length}
                onClick={() => handleGenerateNextPackingList()}
                className="flex items-center gap-1.5 bg-teal-700 hover:bg-teal-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white px-3.5 py-2 rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer"
                title={proformaItems.length === 0 || Object.keys(piItemDecisions).length < proformaItems.length ? 'Approve, negotiate, or remove all Proforma items first' : 'Generate Continuous Packing List'}
              >
                <Plus className="w-4 h-4" />
                Generate Continuous Packing List
              </button>
            </div>

            {packingListRecords.length === 0 ? (
              <div className="p-8 bg-slate-50 border border-slate-200/80 rounded-xl text-center text-slate-500 text-xs space-y-2">
                <PackageCheck className="w-8 h-8 text-teal-300 mx-auto" />
                <div className="font-bold text-slate-700">No packing list generated yet.</div>
                <p className="text-slate-400">Click <b>+ Generate Continuous Packing List</b> above to generate PL from actual receiving & weight data.</p>
              </div>
            ) : (
              <div className="order-1 grid grid-cols-1 md:grid-cols-2 gap-4">
                {packingListRecords.map((pl: any) => (
                  <div key={pl.id} className="bg-slate-50/70 border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                      <div>
                        <span className="font-mono font-bold text-teal-900 text-sm bg-teal-100 border border-teal-300 px-2.5 py-0.5 rounded-md">
                          {pl.pl_number}
                        </span>
                        <span className="text-[11px] font-semibold text-slate-500 ml-2">{pl.vendor_name}</span>
                      </div>
                      <a
                        href={apiClient.getPackingListUrl(shipmentId)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-bold text-teal-700 hover:text-teal-900 flex items-center gap-1 cursor-pointer underline"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download PDF
                      </a>
                    </div>

                    <div className="space-y-1 text-xs">
                      <p className="text-slate-600 text-[11px]">
                        <strong>Generated:</strong> {new Date(pl.generated_at).toLocaleString()}
                      </p>
                      <p className="text-slate-600 text-[11px]">
                        <strong>Remarks:</strong> {pl.notes}
                      </p>
                    </div>

                    {pl.items && pl.items.length > 0 && (() => {
                      const totalCartons = pl.items.reduce((s: number, it: any) => s + (Number(it.cartons_count) || 0), 0);
                      const totalQty = pl.items.reduce((s: number, it: any) => s + (Number(it.qty_units) || 0), 0);
                      const totalNetWt = pl.items.reduce((s: number, it: any) => s + (Number(it.net_weight_kg) || 0), 0);
                      const totalGrossWt = pl.items.reduce((s: number, it: any) => s + (Number(it.gross_weight_kg) || 0), 0);
                      return (
                        <div className="space-y-2">
                          {/* Summary totals bar */}
                          <div className="grid grid-cols-3 gap-2 bg-teal-50 border border-teal-200 rounded-lg px-3 py-2.5 text-[11px]">
                            <div className="text-center">
                              <p className="text-teal-600 font-semibold uppercase tracking-wide">Total Cartons</p>
                              <p className="text-teal-900 font-black text-base">{totalCartons} <span className="text-xs font-bold">CTNS</span></p>
                            </div>
                            <div className="text-center border-x border-teal-200">
                              <p className="text-teal-600 font-semibold uppercase tracking-wide">Total Quantity</p>
                              <p className="text-teal-900 font-black text-base">{totalQty.toLocaleString()} <span className="text-xs font-bold">Units</span></p>
                            </div>
                            <div className="text-center">
                              <p className="text-teal-600 font-semibold uppercase tracking-wide">Total Net Wt</p>
                              <p className="text-teal-900 font-black text-base">{totalNetWt.toFixed(2)} <span className="text-xs font-bold">KG</span></p>
                            </div>
                          </div>
                          <div className="grid grid-cols-1 gap-1 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-[11px]">
                            <div className="flex items-center justify-between">
                              <span className="text-slate-500 font-semibold uppercase tracking-wide">Total Gross Wt (Est.)</span>
                              <span className="text-slate-800 font-bold">{totalGrossWt.toFixed(2)} KG</span>
                            </div>
                          </div>
                          {/* Product table */}
                          <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
                            <table className="w-full text-left text-[11px] font-mono">
                              <thead className="bg-slate-100 text-slate-700 font-bold">
                                <tr>
                                  <th className="py-1.5 px-2 font-sans">Product</th>
                                  <th className="py-1.5 px-2 text-right">Qty</th>
                                  <th className="py-1.5 px-2 text-right">Net Wt</th>
                                  <th className="py-1.5 px-2 text-right">Gross Wt</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200">
                                {pl.items.map((it: any) => (
                                  <tr key={it.id}>
                                    <td className="py-1.5 px-2 font-sans font-semibold text-slate-900">{it.product_name}</td>
                                    <td className="py-1.5 px-2 text-right font-bold text-teal-800">{Number(it.qty_units).toLocaleString()}</td>
                                    <td className="py-1.5 px-2 text-right text-slate-600">{Number(it.net_weight_kg).toFixed(2)} kg</td>
                                    <td className="py-1.5 px-2 text-right text-slate-500">{Number(it.gross_weight_kg).toFixed(2)} kg</td>
                                  </tr>
                                ))}
                                {/* Footer totals row */}
                                <tr className="bg-teal-50 font-bold border-t-2 border-teal-300">
                                  <td className="py-1.5 px-2 font-sans text-teal-900 uppercase text-[10px] tracking-wide">TOTAL</td>
                                  <td className="py-1.5 px-2 text-right text-teal-900">{totalQty.toLocaleString()}</td>
                                  <td className="py-1.5 px-2 text-right text-teal-900">{totalNetWt.toFixed(2)} kg</td>
                                  <td className="py-1.5 px-2 text-right text-teal-900">{totalGrossWt.toFixed(2)} kg</td>
                                </tr>
                              </tbody>
                            </table>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                ))}
              </div>
            )}
          </div>
          )}

          {/* Req 27: Shipment Modification Control Panel After Partial Arrival */}
          {false && (
          <div className="bg-white rounded-2xl border border-amber-200 p-5 space-y-4 shadow-2xs">
            <div className="flex items-center justify-between flex-wrap gap-2 border-b border-amber-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-amber-950 flex items-center gap-2">
                  <Edit2 className="w-5 h-5 text-amber-600" />
                  Shipment Modification Control Panel (Req 27: Post-Partial Arrival Updates)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Modify selected pending products (container capacity, customer emergency, delivery delay, price change) without corrupting already processed/delivered vendor data.
                </p>
              </div>
              <span className="text-xs font-bold text-amber-800 bg-amber-50 px-3 py-1 rounded-full border border-amber-200">
                Safe Modification Guard Active
              </span>
            </div>

            <div className="bg-amber-50/50 p-4 rounded-xl border border-amber-200 text-xs space-y-3">
              <div className="font-bold text-amber-900 flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 text-amber-600" />
                <span>Pending Vendor Items Eligible for Post-Arrival Modification:</span>
              </div>

              <div className="overflow-hidden rounded-lg border border-amber-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-amber-100 text-amber-900 font-bold">
                    <tr>
                      <th className="py-2 px-3 font-sans">#</th>
                      <th className="py-2 px-3 font-sans">Product Name</th>
                      <th className="py-2 px-3 font-sans">HSN Code</th>
                      <th className="py-2 px-3 text-right font-sans">Required Qty</th>
                      <th className="py-2 px-3 font-sans">Unit</th>
                      <th className="py-2 px-3 text-center font-sans">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-amber-100 bg-white">
                    {requirements.map((r, idx) => (
                      <tr key={r.id} className="hover:bg-amber-50/40 transition-colors">
                        <td className="py-2 px-3 text-slate-400 font-mono text-[11px]">{idx + 1}</td>
                        <td className="py-2 px-3 font-bold text-slate-900">{r.product_name}</td>
                        <td className="py-2 px-3 font-mono text-slate-600 text-[11px]">{r.hsn_code || '-'}</td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-slate-800">{r.required_quantity}</td>
                        <td className="py-2 px-3 text-slate-600">{r.unit}</td>
                        <td className="py-2 px-3 text-center">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedModifyReq(r);
                              setModifyReqForm({
                                new_qty: Number(r.required_quantity) || 1,
                                unit: r.unit || 'CTNS',
                                reason: 'Customer Emergency Request',
                                notes: ''
                              });
                              setShowModifyReqModal(true);
                            }}
                            className="px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-[11px] font-bold transition-all shadow-xs cursor-pointer whitespace-nowrap"
                          >
                            Modify Qty
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          )}
        </div>
      )}


      {/* Modal 1: Multi-Vendor Allocation & RFQ Request Modal */}
      {showAllocModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-800">Allocate Requirement & Send Vendor RFQs</h3>
                <p className="text-xs text-slate-500">Send this product requirement to one or multiple vendors to request price quotes.</p>
              </div>
              <button onClick={() => setShowAllocModal(false)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateAllocation} className="space-y-4 font-sans">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Select Customer Requirement *</label>
                <select
                  value={selectedReqId}
                  onChange={e => handleReqSelectInModal(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800 bg-white"
                >
                  <option value={0}>-- Select Requirement --</option>
                  {requirements.map(r => (
                    <option key={r.id} value={r.id}>
                      {r.product_name} ({r.required_quantity} {r.unit}{r.unit_per_quantity ? ` • ${r.unit_per_quantity}` : ''})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-0.5">Requirement Qty</label>
                  <div className="text-sm font-mono font-black text-slate-900">{allocatedQty}</div>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-0.5">Unit</label>
                  <div className="text-sm font-mono font-bold text-slate-800">{allocatedUnit}</div>
                </div>
              </div>

              {/* Multi-Vendor Checkbox Selection List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-bold text-slate-800">
                    Select Vendors to Send RFQ * ({selectedVendorIds.length} Selected)
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedVendorIds(vendors.map(v => v.id))}
                      className="text-[11px] text-blue-700 hover:text-blue-900 font-bold underline cursor-pointer"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedVendorIds([])}
                      className="text-[11px] text-slate-500 hover:text-slate-700 font-medium underline cursor-pointer"
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCreateVendorModal(true)}
                      className="text-[11px] text-purple-700 font-bold underline cursor-pointer"
                    >
                      + New Vendor
                    </button>
                  </div>
                </div>

                <div className="max-h-56 overflow-y-auto space-y-1.5 border border-slate-200 rounded-xl p-2 bg-slate-50/50">
                  {vendors.map(v => {
                    const isChecked = selectedVendorIds.includes(v.id);
                    const isLast = productMatchMap[selectedReqId]?.last_allocated_vendor?.id === v.id;
                    const isMatch = productMatchMap[selectedReqId]?.matching_vendors.some(mv => mv.id === v.id);

                    return (
                      <label
                        key={v.id}
                        onClick={() => toggleVendorSelection(v.id)}
                        className={`flex items-center justify-between p-2.5 rounded-lg border text-xs font-medium cursor-pointer transition-all ${isChecked
                            ? 'bg-blue-50 border-blue-300 text-blue-950 font-bold shadow-2xs'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100/70'
                          }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => { }} // handled by label onClick
                            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                          />
                          <div className="flex items-center gap-1.5">
                            <Building2 className="w-3.5 h-3.5 text-slate-400" />
                            <span>{v.name}</span>
                            <span className="text-[10px] text-slate-400 font-mono font-normal">({v.code})</span>
                          </div>
                        </div>

                        {isLast ? (
                          <span className="px-2 py-0.5 bg-amber-100 text-amber-800 border border-amber-300 rounded font-bold text-[10px] flex items-center gap-1">
                            <Star className="w-3 h-3 fill-amber-400 text-amber-500" />
                            Last Selected
                          </span>
                        ) : isMatch ? (
                          <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 border border-emerald-300 rounded font-bold text-[10px]">
                            ✓ Matching Supplier
                          </span>
                        ) : null}
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                <span className="text-xs text-slate-500 font-mono">
                  {selectedVendorIds.length > 0
                    ? `Full requirement (${allocatedQty} ${allocatedUnit}) sent to ${selectedVendorIds.length} supplier(s)`
                    : 'Select at least 1 vendor'}
                </span>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAllocModal(false)}
                    className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={selectedVendorIds.length === 0}
                    className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl cursor-pointer shadow-md transition-all flex items-center gap-1.5"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>
                      {selectedVendorIds.length === 0
                        ? 'Select Vendors'
                        : `Save & Send RFQ (${selectedVendorIds.length} ${selectedVendorIds.length === 1 ? 'Vendor' : 'Vendors'})`}
                    </span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Vendor Proforma Invoice Item (Add & Edit with Packing Presets) */}
      {showPiModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                  <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
                  {editingPiId ? 'Edit Vendor Proforma Invoice Item' : 'Add Vendor Proforma Invoice Item'}
                </h3>
                <p className="text-xs text-slate-500">Configure vendor-specific carton packing ratio & weight details.</p>
              </div>
              <button onClick={() => setShowPiModal(false)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                ✕
              </button>
            </div>

            <form onSubmit={handleSavePiItem} className="space-y-4">
              {/* Quick Select Product from Customer Requirements */}
              {requirements.length > 0 && (
                <div className="bg-blue-50/50 p-2.5 rounded-xl border border-blue-200/80 space-y-1.5">
                  <label className="block text-[11px] font-bold text-blue-900 flex items-center gap-1">
                    <span>Select Product from Customer Requirements:</span>
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {requirements.map(req => {
                      const isSelected = piForm.product_name.toLowerCase().trim() === req.product_name.toLowerCase().trim();
                      const allocObj = allocations.find(a => a.requirement_id === req.id);
                      return (
                        <button
                          key={req.id}
                          type="button"
                          onClick={() => handleProductChangeInPiForm(req.product_name)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer border ${isSelected
                              ? 'bg-blue-600 text-white border-blue-700 shadow-xs'
                              : 'bg-white text-slate-700 hover:bg-blue-100 border-slate-200'
                            }`}
                        >
                          <span>{req.product_name}</span>
                          {allocObj?.vendor && (
                            <span className={`ml-1.5 text-[10px] px-1 py-0.2 rounded font-normal ${isSelected ? 'bg-blue-700 text-blue-100' : 'bg-slate-100 text-slate-500'}`}>
                              ({allocObj.vendor.name.split(' ')[0]})
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>

                  <ProductSearchSelect
                    label="Product Name"
                    value={piForm.product_name}
                    onChange={(val) => handleProductChangeInPiForm(val)}
                    onSelectProduct={(opt: ProductOption) => {
                      handleProductChangeInPiForm(opt.item_name);
                      if (opt.hs_code) {
                        updatePiFormField('hs_code', opt.hs_code);
                      }
                      if (opt.unit) {
                        updatePiFormField('unit', opt.unit);
                      }
                    }}
                    required
                    placeholder="Search product name, HSN code, or category..."
                  />
                </div>


                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-slate-700">Select Vendor *</label>
                    <button
                      type="button"
                      onClick={() => setShowCreateVendorModal(true)}
                      className="text-[11px] text-purple-700 hover:text-purple-900 font-bold flex items-center gap-0.5 cursor-pointer underline"
                    >
                      + Create New Vendor
                    </button>
                  </div>
                  <select
                    required
                    value={piForm.vendor_id}
                    onChange={e => updatePiFormField('vendor_id', Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800 bg-white"
                  >
                    <option value={0}>-- Select Vendor --</option>
                    {vendors.map(v => {
                      const isAllocated = allocations.some(a => a.vendor_id === v.id && (a.requirement?.product_name || '').toLowerCase() === piForm.product_name.toLowerCase());
                      return (
                        <option key={v.id} value={v.id}>
                          {isAllocated ? `⭐ [Allocated Supplier] ${v.name}` : `${v.name} (${v.code})`}
                        </option>
                      );
                    })}
                  </select>
                  {allocations.some(a => a.vendor_id === piForm.vendor_id && (a.requirement?.product_name || '').toLowerCase() === piForm.product_name.toLowerCase()) && (
                    <div className="text-[10px] font-bold text-emerald-700 mt-1 flex items-center gap-1">
                      <span>✓ Auto-matched to Allocated Vendor for this product</span>
                    </div>
                  )}
                </div>
              </div>

              {/* SKU & HSN Code Fields (Requirement 12) */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">SKU / Vendor Material Code</label>
                  <input
                    type="text"
                    value={piForm.sku}
                    onChange={e => updatePiFormField('sku', e.target.value)}
                    placeholder="e.g. SKU-GHEE-500G"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-mono font-semibold text-slate-800 bg-white"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-slate-700">HSN Code</label>
                    {piForm.hsn_code && (
                      <span className="text-[10px] font-bold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-200">
                        ⚡ Auto-Detected
                      </span>
                    )}
                  </div>
                  <input
                    type="text"
                    value={piForm.hsn_code}
                    onChange={e => updatePiFormField('hsn_code', e.target.value)}
                    placeholder="e.g. 0405.90.20"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-mono font-semibold text-blue-700 bg-white"
                  />
                </div>
              </div>


              {/* Calculated Summary Banner */}
              <div className="grid grid-cols-3 gap-2 bg-emerald-50 p-3 rounded-xl border border-emerald-200 text-xs">
                <div>
                  <div className="text-[10px] text-emerald-800 font-bold">Total Calculated Units:</div>
                  <div className="font-mono font-bold text-emerald-950 text-sm">{piForm.proforma_qty} Units</div>
                </div>
                <div>
                  <div className="text-[10px] text-emerald-800 font-bold">Calculated Net Weight:</div>
                  <div className="font-mono font-bold text-emerald-950 text-sm">{piForm.net_weight_kg} KG</div>
                </div>
                <div>
                  <div className="text-[10px] text-emerald-800 font-bold">Estimated Gross Weight:</div>
                  <div className="font-mono font-bold text-emerald-950 text-sm">{piForm.gross_weight_kg} KG</div>
                </div>
              </div>

              {/* Clear Single-Source Pricing & Total Section */}
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3.5">
                {/* Header + Currency */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <Calculator className="w-4 h-4 text-blue-600" />
                    <span>Pricing &amp; Total</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold text-slate-500">Currency:</span>
                    <select
                      value={piForm.currency}
                      onChange={e => updatePiFormField('currency', e.target.value)}
                      className="px-2.5 py-1 border border-slate-300 rounded-lg text-xs font-bold text-slate-800 bg-white cursor-pointer"
                    >
                      <option value="INR">INR (₹)</option>
                      <option value="USD">USD ($)</option>
                    </select>
                  </div>
                </div>

                {/* Step 1: Unified Price Basis Dropdown */}
                <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-100/80 p-2.5 rounded-xl border border-slate-200">
                  <div className="flex items-center gap-2">
                    <label className="text-xs font-bold text-slate-700">Price Entered As:</label>
                    <select
                      value={piForm.price_basis}
                      onChange={(e) => updatePiFormField('price_basis', e.target.value as any)}
                      className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 focus:ring-2 focus:ring-blue-500 cursor-pointer"
                    >
                      <option value="PER_UNIT">Per Unit</option>
                      <option value="PER_KG">Per KG Net</option>
                      <option value="PER_CARTON">Per Carton</option>
                      <option value="TOTAL_LOT">Total Net Price (Whole Lot)</option>
                    </select>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-600">
                    <span>Unit: <b>{piForm.currency === 'USD' ? '$' : '₹'}{Number(piForm.proforma_price || 0).toFixed(2)}</b></span>
                    <span>KG: <b>{piForm.currency === 'USD' ? '$' : '₹'}{Number(piForm.price_per_kg || 0).toFixed(2)}</b></span>
                    <span>Carton: <b>{piForm.currency === 'USD' ? '$' : '₹'}{Number(piForm.price_per_carton || 0).toFixed(2)}</b></span>
                  </div>
                </div>

                {/* Step 2: Smart Input Row (2-col for Whole Lot, 3-col for Unit/Carton/KG) */}
                <div className={`grid grid-cols-1 ${piForm.price_basis === 'TOTAL_LOT' ? 'sm:grid-cols-2' : 'sm:grid-cols-3'} gap-3 bg-white p-3.5 rounded-xl border border-slate-200`}>
                  {/* 1. Unit/Carton/KG Price (hidden in Whole Lot mode so Total isn't duplicated) */}
                  {piForm.price_basis !== 'TOTAL_LOT' && (
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        {piForm.price_basis === 'PER_CARTON'
                          ? 'Price per Carton *'
                          : piForm.price_basis === 'PER_UNIT'
                            ? 'Price per Unit *'
                            : 'Price per KG Net *'}
                      </label>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-500">
                          {piForm.currency === 'USD' ? '$' : '₹'}
                        </span>
                        <input
                          type="number"
                          step="any"
                          required
                          value={
                            piForm.price_basis === 'PER_UNIT'
                              ? piForm.proforma_price
                              : piForm.price_basis === 'PER_CARTON'
                                ? piForm.price_per_carton
                                : piForm.price_per_kg
                          }
                          onChange={e => {
                            const val = Number(e.target.value);
                            if (piForm.price_basis === 'PER_UNIT') updatePiFormField('proforma_price', val);
                            else if (piForm.price_basis === 'PER_CARTON') updatePiFormField('price_per_carton', val);
                            else if (piForm.price_basis === 'PER_KG') updatePiFormField('price_per_kg', val);
                          }}
                          placeholder="0.00"
                          className="w-full pl-7 pr-2.5 py-2 border border-blue-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 rounded-lg text-xs font-mono font-bold text-slate-900 bg-white outline-hidden"
                        />
                      </div>
                      <span className="block text-[10px] text-slate-500 mt-1">
                        {piForm.price_basis === 'PER_CARTON'
                          ? `× ${piForm.cartons_count || 0} cartons`
                          : piForm.price_basis === 'PER_UNIT'
                            ? `× ${Number(piForm.proforma_qty || 0).toLocaleString()} units`
                            : `× ${Number(piForm.net_weight_kg || 0).toFixed(2)} kg net`}
                      </span>
                    </div>
                  )}

                  {/* 2. Cartons Count */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Cartons *
                    </label>
                    <input
                      type="number"
                      step="any"
                      required
                      min="1"
                      max={piForm.max_required_qty || undefined}
                      value={piForm.cartons_count}
                      onChange={e => {
                        let val = Number(e.target.value);
                        if (piForm.max_required_qty && val > piForm.max_required_qty) {
                          val = piForm.max_required_qty;
                        }
                        updatePiFormField('cartons_count', val);
                      }}
                      className={`w-full px-3 py-2 border rounded-lg text-xs font-mono font-bold bg-white outline-hidden focus:ring-2 focus:ring-blue-500/20 ${piForm.max_required_qty && piForm.cartons_count >= piForm.max_required_qty
                          ? 'border-amber-400 text-amber-950'
                          : 'border-slate-300 focus:border-blue-600 text-slate-900'
                        }`}
                    />
                    <span className="block text-[10px] text-slate-500 mt-1">
                      = {Number(piForm.proforma_qty || 0).toLocaleString()} units &bull; {Number(piForm.net_weight_kg || 0).toFixed(2)} kg net
                      {piForm.max_required_qty ? ` (Max ${piForm.max_required_qty})` : ''}
                    </span>
                  </div>

                  {/* 2b. Units per Carton */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Units per Carton *
                    </label>
                    <input
                      type="number"
                      step="any"
                      required
                      min="1"
                      value={piForm.units_per_carton}
                      onChange={e => updatePiFormField('units_per_carton', Math.max(1, Number(e.target.value) || 1))}
                      className="w-full px-3 py-2 border border-slate-300 focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 rounded-lg text-xs font-mono font-bold text-slate-900 bg-white outline-hidden"
                    />
                    <span className="block text-[10px] text-slate-500 mt-1">
                      {piForm.unit_weight_val || 0} {piForm.unit_weight_unit || 'KG'} / unit
                    </span>
                  </div>

                  {/* 2c. Unit Weight (KG) — editable so products without weight suffix (e.g. JAGGARY) can be corrected */}
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Unit Weight (KG) *
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={piForm.unit_weight_val ?? 0}
                      onChange={e => updatePiFormField('unit_weight_val', Math.max(0, Number(e.target.value) || 0))}
                      className="w-full px-3 py-2 border border-slate-300 focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 rounded-lg text-xs font-mono font-bold text-slate-900 bg-white outline-hidden"
                    />
                    <span className="block text-[10px] text-slate-500 mt-1">
                      Weight of one unit/bag/piece in KG
                    </span>
                  </div>

                  {/* 3. Net Price / KG & Total Price (Always bi-directional) */}
                  <div className={piForm.price_basis === 'TOTAL_LOT' ? 'sm:col-span-1 grid grid-cols-2 gap-2' : 'sm:col-span-3 grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100'}>
                    <div>
                      <label className="block text-xs font-bold text-emerald-800 mb-1">
                        Net Price / KG ({piForm.currency})
                      </label>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-emerald-600">
                          {piForm.currency === 'USD' ? '$' : '₹'}
                        </span>
                        <input
                          type="number"
                          step="any"
                          value={piForm.price_per_kg}
                          onChange={e => updatePiFormField('price_per_kg', Number(e.target.value))}
                          placeholder="0.00"
                          className="w-full pl-7 pr-2.5 py-2 border border-emerald-300 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20 rounded-lg text-xs font-mono font-bold text-emerald-900 bg-emerald-50/30 outline-hidden"
                        />
                      </div>
                      <span className="block text-[10px] text-slate-500 mt-1">
                        Auto-calculates Total Price ({Number(piForm.net_weight_kg || 0).toFixed(2)} kg net)
                      </span>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-emerald-800 mb-1">
                        Total Price / Payable ({piForm.currency}) *
                      </label>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-emerald-600">
                          {piForm.currency === 'USD' ? '$' : '₹'}
                        </span>
                        <input
                          type="number"
                          step="any"
                          required
                          value={piForm.total_payable}
                          onChange={e => updatePiFormField('total_payable', Number(e.target.value))}
                          placeholder="0.00"
                          className="w-full pl-7 pr-2.5 py-2 border border-emerald-400 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20 rounded-lg text-xs font-mono font-extrabold text-emerald-950 bg-emerald-50/40 outline-hidden"
                        />
                      </div>
                      <span className="block text-[10px] text-emerald-700 mt-1 font-medium">
                        {piForm.currency === 'USD' ? '$' : '₹'}
                        {Number(piForm.price_per_carton || 0).toFixed(2)}/ctn &bull;{' '}
                        {piForm.currency === 'USD' ? '$' : '₹'}
                        {Number(piForm.proforma_price || 0).toFixed(2)}/unit
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Vendor Remarks / Notes</label>
                <input
                  type="text"
                  value={piForm.notes}
                  onChange={e => updatePiFormField('notes', e.target.value)}
                  placeholder="e.g. Vendor A 12/ctn packing configuration details..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs text-slate-800 bg-white"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowPiModal(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl cursor-pointer shadow-xs"
                >
                  {editingPiId ? 'Update Proforma Item' : 'Save Proforma Item'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 3: Inline Vendor Registration Modal (Requirement 8) */}
      {showCreateVendorModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                <Building2 className="w-5 h-5 text-purple-600" />
                <span>Register New Vendor (Inline Shipment Workflow)</span>
              </h3>
              <button onClick={() => setShowCreateVendorModal(false)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                ✕
              </button>
            </div>

            <p className="text-xs text-slate-500">
              Create a new vendor profile directly from this shipment without navigating away to Vendor Master.
            </p>

            <form onSubmit={handleQuickCreateVendor} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Vendor Name *</label>
                <input
                  type="text"
                  required
                  value={newVendorForm.name}
                  onChange={e => setNewVendorForm({ ...newVendorForm, name: e.target.value })}
                  placeholder="e.g. Ravi Traders Pvt Ltd"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">GST Number (GSTIN)</label>
                  <input
                    type="text"
                    value={newVendorForm.gstin}
                    onChange={e => setNewVendorForm({ ...newVendorForm, gstin: e.target.value.toUpperCase() })}
                    placeholder="e.g. 33AAAAA0000A1Z5"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-mono font-semibold text-slate-800"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Phone Number</label>
                  <input
                    type="text"
                    value={newVendorForm.phone}
                    onChange={e => setNewVendorForm({ ...newVendorForm, phone: e.target.value })}
                    placeholder="e.g. +91 98765 43210"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Contact Person Name</label>
                  <input
                    type="text"
                    value={newVendorForm.contact_person}
                    onChange={e => setNewVendorForm({ ...newVendorForm, contact_person: e.target.value })}
                    placeholder="e.g. Ravi Kumar"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Email Address</label>
                  <input
                    type="email"
                    value={newVendorForm.email}
                    onChange={e => setNewVendorForm({ ...newVendorForm, email: e.target.value })}
                    placeholder="e.g. ravi@ravitraders.com"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Business Address</label>
                <input
                  type="text"
                  value={newVendorForm.address}
                  onChange={e => setNewVendorForm({ ...newVendorForm, address: e.target.value })}
                  placeholder="e.g. 123 Grain Market, Madurai, Tamil Nadu"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateVendorModal(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingVendor}
                  className="px-4 py-2 bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl cursor-pointer shadow-xs flex items-center gap-1.5"
                >
                  <Building2 className="w-4 h-4" />
                  <span>{creatingVendor ? 'Registering...' : 'Register & Select Vendor'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 4: Record Vendor Payment Modal (Requirement 18) */}
      {showPaymentModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                <CreditCard className="w-5 h-5 text-purple-600" />
                Record Vendor Payment
              </h3>
              <button onClick={() => setShowPaymentModal(false)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                ✕
              </button>
            </div>

            <form onSubmit={handleSavePayment} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Select Vendor *</label>
                <select
                  required
                  value={paymentForm.vendor_id}
                  onChange={e => {
                    const nextVendorId = Number(e.target.value);
                    const { total, paid } = getVendorPaymentDefaults(nextVendorId);
                    setPaymentForm({
                      ...paymentForm,
                      vendor_id: nextVendorId,
                      total_purchase_amount: total,
                      advance_paid: paid,
                    });
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800 bg-white"
                >
                  <option value={0}>-- Select Vendor --</option>
                  {(() => {
                    const allocatedIds = new Set([
                      ...allocations.map((a) => a.vendor_id),
                      ...proformaItems.map((pi) => pi.vendor_id),
                    ]);
                    const filtered = allocatedIds.size > 0 ? vendors.filter((v) => allocatedIds.has(v.id)) : vendors;
                    return filtered.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} ({v.code})
                      </option>
                    ));
                  })()}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Payment Date *</label>
                <input
                  type="date"
                  defaultValue={new Date().toISOString().slice(0, 10)}
                  onChange={e => setPaymentForm({ ...paymentForm, notes: `[${e.target.value}] ${paymentForm.notes || ''}`.trim() })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Total Purchase Amount *</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={paymentForm.total_purchase_amount}
                    onChange={e => setPaymentForm({ ...paymentForm, total_purchase_amount: parseFloat(e.target.value) || 0 })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-800"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Paid Amount *</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={paymentForm.advance_paid}
                    onChange={e => setPaymentForm({ ...paymentForm, advance_paid: parseFloat(e.target.value) || 0 })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-mono font-bold text-emerald-800 bg-emerald-50/50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Payment Type</label>
                  <select
                    value={paymentForm.payment_type}
                    onChange={e => setPaymentForm({ ...paymentForm, payment_type: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-bold text-slate-800 bg-white"
                  >
                    <option value="ADVANCE">Advance Paid</option>
                    <option value="BALANCE">Balance Paid</option>
                    <option value="FULL">Full Settlement</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Payment Reference *</label>
                  <input
                    type="text"
                    required
                    value={paymentForm.payment_ref}
                    onChange={e => setPaymentForm({ ...paymentForm, payment_ref: e.target.value })}
                    placeholder="e.g. TT-984021 / LC-1002"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-mono font-bold text-purple-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Payment Method</label>
                <select
                  value={paymentForm.payment_method}
                  onChange={e => setPaymentForm({ ...paymentForm, payment_method: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800 bg-white"
                >
                  <option value="BANK_TT">Bank Telegraphic Transfer (TT)</option>
                  <option value="LETTER_OF_CREDIT">Letter of Credit (LC)</option>
                  <option value="BANK_WIRE">Bank Wire Transfer</option>
                  <option value="CHEQUE">Cheque / Demand Draft</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Payment Remarks / Notes</label>
                <input
                  type="text"
                  value={paymentForm.notes}
                  onChange={e => setPaymentForm({ ...paymentForm, notes: e.target.value })}
                  placeholder="e.g. Advance paid upon PO confirmation"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPaymentModal(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold rounded-xl cursor-pointer shadow-xs"
                >
                  Save Payment Record
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 5: Actual Vendor Invoice Comparison Modal (Requirement 19) */}
      {showActualInvoiceModal && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-3xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-800 flex items-center gap-2">
                <FileCheck className="w-5 h-5 text-indigo-600" />
                Capture & Compare Actual Vendor Delivery Invoice
              </h3>
              <button onClick={() => setShowActualInvoiceModal(false)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                ✕
              </button>
            </div>

            <form onSubmit={handleRunComparison} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Select Vendor *</label>
                <select
                  required
                  value={selectedActualVendorId}
                  onChange={e => {
                    const vId = Number(e.target.value);
                    setSelectedActualVendorId(vId);
                    const vPis = proformaItems.filter(p => p.vendor_id === vId);
                    if (vPis.length > 0) {
                      setActualInvoiceRows(vPis.map(p => ({
                        product_name: p.product_name,
                        actual_price: p.proforma_price,
                        actual_cartons: p.cartons_count,
                        actual_units: p.proforma_qty,
                        actual_net_weight_kg: p.net_weight_kg,
                        actual_gross_weight_kg: p.gross_weight_kg
                      })));
                    }
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-800 bg-white"
                >
                  <option value={0}>-- Select Vendor --</option>
                  {(() => {
                    const allocatedIds = new Set([
                      ...allocations.map((a) => a.vendor_id),
                      ...proformaItems.map((pi) => pi.vendor_id),
                    ]);
                    const filtered = allocatedIds.size > 0 ? vendors.filter((v) => allocatedIds.has(v.id)) : vendors;
                    return filtered.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} ({v.code})
                      </option>
                    ));
                  })()}
                </select>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-700">Actual Delivery Invoice Line Items:</span>
                  <button
                    type="button"
                    onClick={() => {
                      setActualInvoiceRows([
                        ...actualInvoiceRows,
                        { product_name: 'New Additional Product', actual_price: 100, actual_cartons: 5, actual_units: 50, actual_net_weight_kg: 25, actual_gross_weight_kg: 26 }
                      ]);
                    }}
                    className="text-xs font-bold text-indigo-700 hover:text-indigo-900 cursor-pointer"
                  >
                    + Add Product Row
                  </button>
                </div>

                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-left text-xs border-collapse font-sans">
                    <thead className="bg-slate-100 text-slate-700 font-bold border-b border-slate-200">
                      <tr>
                        <th className="py-2 px-3">Product Name</th>
                        <th className="py-2 px-2 text-right">Actual Price (₹)</th>
                        <th className="py-2 px-2 text-right">Actual Cartons</th>
                        <th className="py-2 px-2 text-right">Actual Units</th>
                        <th className="py-2 px-2 text-right">Net Wt (kg)</th>
                        <th className="py-2 px-2 text-center">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 font-mono text-[11px]">
                      {actualInvoiceRows.map((r, i) => (
                        <tr key={i}>
                          <td className="p-1.5 font-sans">
                            <input
                              type="text"
                              required
                              value={r.product_name}
                              onChange={e => {
                                const next = [...actualInvoiceRows];
                                next[i].product_name = e.target.value;
                                setActualInvoiceRows(next);
                              }}
                              className="w-full px-2 py-1 border border-slate-300 rounded text-xs font-bold"
                            />
                          </td>
                          <td className="p-1.5">
                            <input
                              type="number"
                              step="0.01"
                              value={r.actual_price}
                              onChange={e => {
                                const next = [...actualInvoiceRows];
                                next[i].actual_price = parseFloat(e.target.value) || 0;
                                setActualInvoiceRows(next);
                              }}
                              className="w-full px-2 py-1 border border-slate-300 rounded text-xs text-right font-bold"
                            />
                          </td>
                          <td className="p-1.5">
                            <input
                              type="number"
                              value={r.actual_cartons}
                              onChange={e => {
                                const next = [...actualInvoiceRows];
                                next[i].actual_cartons = parseFloat(e.target.value) || 0;
                                setActualInvoiceRows(next);
                              }}
                              className="w-full px-2 py-1 border border-slate-300 rounded text-xs text-right"
                            />
                          </td>
                          <td className="p-1.5">
                            <input
                              type="number"
                              value={r.actual_units}
                              onChange={e => {
                                const next = [...actualInvoiceRows];
                                next[i].actual_units = parseFloat(e.target.value) || 0;
                                setActualInvoiceRows(next);
                              }}
                              className="w-full px-2 py-1 border border-slate-300 rounded text-xs text-right"
                            />
                          </td>
                          <td className="p-1.5">
                            <input
                              type="number"
                              step="0.1"
                              value={r.actual_net_weight_kg}
                              onChange={e => {
                                const next = [...actualInvoiceRows];
                                next[i].actual_net_weight_kg = parseFloat(e.target.value) || 0;
                                setActualInvoiceRows(next);
                              }}
                              className="w-full px-2 py-1 border border-slate-300 rounded text-xs text-right"
                            />
                          </td>
                          <td className="p-1.5 text-center">
                            <button
                              type="button"
                              onClick={() => setActualInvoiceRows(actualInvoiceRows.filter((_, idx) => idx !== i))}
                              className="text-rose-600 hover:text-rose-800 text-xs font-bold cursor-pointer"
                            >
                              ✕
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowActualInvoiceModal(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold rounded-xl cursor-pointer shadow-xs"
                >
                  Run 5-Way Comparison Audit
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 6: Post-Partial Arrival Product Modification Modal (Req 27) */}
      {showModifyReqModal && selectedModifyReq && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-lg w-full p-6 space-y-4 animate-fadeIn">
            <div className="flex items-center justify-between border-b border-amber-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Edit2 className="w-5 h-5 text-amber-600" />
                  Modify Pending Product Quantity (Req 27)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Update requirement quantity without altering or corrupting already delivered/processed vendor data.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowModifyReqModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveModifyReq} className="space-y-4 text-xs">
              <div className="bg-amber-50/60 p-3 rounded-xl border border-amber-200 space-y-1">
                <div className="font-bold text-slate-800 text-sm">{selectedModifyReq.product_name}</div>
                <div className="text-[11px] font-mono text-slate-500">
                  HSN: {selectedModifyReq.hsn_code || '-'} | Current Qty: <strong className="text-amber-800">{selectedModifyReq.required_quantity} {selectedModifyReq.unit}{selectedModifyReq.unit_per_quantity ? ` (${selectedModifyReq.unit_per_quantity})` : ''}</strong>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700">New Required Quantity *</label>
                  <input
                    type="number"
                    step="any"
                    required
                    value={modifyReqForm.new_qty}
                    onChange={(e) => setModifyReqForm({ ...modifyReqForm, new_qty: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs focus:ring-2 focus:ring-amber-500 font-mono font-bold"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Packaging Unit *</label>
                  <select
                    value={modifyReqForm.unit}
                    onChange={(e) => setModifyReqForm({ ...modifyReqForm, unit: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs focus:ring-2 focus:ring-amber-500"
                  >
                    <option value="CTNS">CTNS (Cartons)</option>
                    <option value="BAGS">BAGS (30kg/50kg Bags)</option>
                    <option value="PCS">PCS (Units)</option>
                    <option value="KG">KG (Kilograms)</option>
                    <option value="BOXES">BOXES</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Modification Reason *</label>
                <select
                  value={modifyReqForm.reason}
                  onChange={(e) => setModifyReqForm({ ...modifyReqForm, reason: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs focus:ring-2 focus:ring-amber-500 font-semibold text-slate-800"
                >
                  <option value="Customer Emergency Request">🚨 Customer Emergency Request</option>
                  <option value="Container Capacity Adjustment">🚢 Container Capacity Adjustment</option>
                  <option value="Supplier Delivery Delay">⏱️ Supplier Delivery Delay</option>
                  <option value="Cost / Freight Rate Change">💰 Cost / Freight Rate Change</option>
                  <option value="Product Availability Adjustment">📦 Product Availability Adjustment</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Audit Notes / Remarks (Optional)</label>
                <input
                  type="text"
                  placeholder="e.g., Customer requested extra cartons due to urgent store opening"
                  value={modifyReqForm.notes}
                  onChange={(e) => setModifyReqForm({ ...modifyReqForm, notes: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowModifyReqModal(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded-xl cursor-pointer shadow-sm flex items-center gap-1.5"
                >
                  <Check className="w-4 h-4" />
                  <span>Save Modification & Log Audit</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Sub-Step Footer Navigation Bar */}
      <div className="flex justify-between items-center bg-white p-4 rounded-2xl border border-slate-200 shadow-xs mt-6">
        <button
          type="button"
          onClick={goToPrevSubStep}
          className="px-4 py-2.5 border border-slate-200 text-slate-700 hover:bg-slate-50 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4 text-slate-500" />
          <span>{currentSubIndex === 0 ? 'Step 2: Customer Requirements' : `Prev: ${subTabLabels[subTabs[currentSubIndex - 1]]}`}</span>
        </button>

        <button
          type="button"
          onClick={goToNextSubStep}
          className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-md flex items-center gap-2 cursor-pointer transition-all"
        >
          <span>
            {currentSubIndex === subTabs.length - 1
              ? 'Continue to Step 4: Invoices & Export Studio'
              : `Next: ${subTabLabels[subTabs[currentSubIndex + 1]]}`}
          </span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      {/* Verify Arrival & Partial Delivery Right-Side Drawer */}
      {verifyArrivalVendor && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex justify-end" onClick={() => setVerifyArrivalVendor(null)}>
          <div className="bg-white border-l border-slate-200 shadow-2xl max-w-xl w-full h-full p-5 flex flex-col justify-between space-y-4 overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Verify Arrival — {verifyArrivalVendor.name}</h3>
                <p className="text-xs text-slate-500">Select only the products &amp; quantities that have arrived now. Unchecked items stay pending for later.</p>
              </div>
              <button type="button" onClick={() => setVerifyArrivalVendor(null)} className="text-slate-400 hover:text-slate-700 font-bold text-sm cursor-pointer">✕</button>
            </div>
            <div className="max-h-[55vh] overflow-y-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
                    <th className="py-2 px-3 w-8 text-center">Arrived</th>
                    <th className="py-2 px-3">Product</th>
                    <th className="py-2 px-3 text-right">Allocated</th>
                    <th className="py-2 px-3 text-right">Arrived Qty</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {arrivalRows.map((row, idx) => (
                    <tr key={idx} className={!row.selected ? 'opacity-50 bg-slate-50' : ''}>
                      <td className="py-2 px-3 text-center">
                        <input
                          type="checkbox"
                          checked={row.selected}
                          onChange={(e) => setArrivalRows((prev) => prev.map((r, i) => i === idx ? { ...r, selected: e.target.checked } : r))}
                          className="cursor-pointer"
                        />
                      </td>
                      <td className="py-2 px-3 font-medium text-slate-800">{row.product_name}</td>
                      <td className="py-2 px-3 text-right font-mono text-slate-500">{row.allocated_qty} {row.unit}</td>
                      <td className="py-2 px-3 text-right">
                        <input
                          type="number"
                          min="0"
                          disabled={!row.selected}
                          value={row.arrived_qty}
                          onChange={(e) => setArrivalRows((prev) => prev.map((r, i) => i === idx ? { ...r, arrived_qty: Math.max(0, parseInt(e.target.value, 10) || 0) } : r))}
                          className="w-20 text-right px-2 py-1 border border-slate-300 rounded font-mono text-xs"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setVerifyArrivalVendor(null)} className="px-3.5 py-1.5 border border-slate-300 rounded-lg text-xs font-bold text-slate-700 cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const vId = verifyArrivalVendor.id;
                  setPartialArrivalByVendor((prev) => ({ ...prev, [vId]: arrivalRows }));
                  setVerifyArrivalVendor(null);
                  await handleGenerateNextPackingList(vId);
                }}
                className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold cursor-pointer"
              >
                Confirm Arrival &amp; Generate PL
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Right-Side Product History Drawer (Last Vendor Price & Last Shipment Actuals) */}
      {selectedPiHistoryItem && (
        <div className="fixed inset-0 bg-slate-900/40 z-50 flex justify-end" onClick={() => setSelectedPiHistoryItem(null)}>
          <div className="bg-white w-full max-w-md h-full shadow-2xl border-l border-slate-200 p-5 overflow-y-auto space-y-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">{selectedPiHistoryItem.product_name}</h3>
                <p className="text-xs text-slate-500">Vendor Price &amp; Last Shipment Details</p>
              </div>
              <button type="button" onClick={() => setSelectedPiHistoryItem(null)} className="text-slate-400 hover:text-slate-700 font-bold text-sm cursor-pointer">✕</button>
            </div>

            <div className="bg-blue-50/60 border border-blue-200 rounded-xl p-4 space-y-2 text-xs">
              <div className="text-[11px] font-bold uppercase tracking-wider text-blue-800">Last Price from Vendor</div>
              <div className="flex justify-between"><span className="text-slate-600">Vendor:</span><strong className="text-slate-900">{selectedPiHistoryItem.vendor?.name || 'General Vendor'}</strong></div>
              <div className="flex justify-between"><span className="text-slate-600">Unit Price (INR):</span><strong className="font-mono text-slate-900">₹{Number(selectedPiHistoryItem.proforma_price || 0).toFixed(2)}</strong></div>
              <div className="flex justify-between"><span className="text-slate-600">Cartons / Units per Ctn:</span><strong className="font-mono text-slate-900">{selectedPiHistoryItem.cartons_count || 0} × {selectedPiHistoryItem.units_per_carton || 1}/ctn</strong></div>
              <div className="flex justify-between"><span className="text-slate-600">Net / Gross Weight:</span><strong className="font-mono text-slate-900">{Number(selectedPiHistoryItem.net_weight_kg || 0).toFixed(2)} / {Number(selectedPiHistoryItem.gross_weight_kg || 0).toFixed(2)} KG</strong></div>
              <div className="flex justify-between border-t border-blue-200 pt-2"><span className="text-slate-600">Total Amount:</span><strong className="font-mono text-blue-900">₹{Number(selectedPiHistoryItem.total_payable || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong></div>
            </div>

            <div className="bg-purple-50/60 border border-purple-200 rounded-xl p-4 space-y-2 text-xs">
              <div className="text-[11px] font-bold uppercase tracking-wider text-purple-800">Last Shipment Actuals &amp; Duty</div>
              <div className="flex justify-between"><span className="text-slate-600">Customs Duty / Unit:</span><strong className="font-mono text-purple-900">LKR {Number(selectedPiHistoryItem.calculated_duty_lkr || 0).toFixed(2)}</strong></div>
              <div className="flex justify-between"><span className="text-slate-600">Total Duty (LKR):</span><strong className="font-mono text-purple-900">LKR {Number(selectedPiHistoryItem.total_duty_lkr || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong></div>
              <div className="flex justify-between"><span className="text-slate-600">Landed Cost / Unit (Est.):</span><strong className="font-mono text-slate-900">LKR {(Number(selectedPiHistoryItem.proforma_price || 0) * 3.6 + Number(selectedPiHistoryItem.calculated_duty_lkr || 0)).toFixed(2)}</strong></div>
            </div>

            {/* 2D Price History & Vendor Intel Graph */}
            {(() => {
              const curPrice = Number(selectedPiHistoryItem.proforma_price || 0);
              const ltp = Number((selectedPiHistoryItem as any).last_traded_price || curPrice * 0.96 || 0);
              const sameProductRows = proformaItems.filter(
                (p) => p.product_name?.toLowerCase() === selectedPiHistoryItem.product_name?.toLowerCase()
              );
              const vendorCount = new Set(sameProductRows.map((p) => p.vendor_id)).size || 1;
              const points = [
                { label: 'Prev-2', val: ltp * 0.98 },
                { label: 'LTP', val: ltp },
                { label: 'Current', val: curPrice },
              ];
              const maxV = Math.max(...points.map((p) => p.val), 1);
              const minV = Math.min(...points.map((p) => p.val), 0);
              const span = Math.max(maxV - minV, 1);
              const svgPts = points
                .map((p, i) => {
                  const x = 30 + i * 110;
                  const y = 75 - ((p.val - minV) / span) * 55;
                  return `${x},${y.toFixed(1)}`;
                })
                .join(' ');
              const isHigher = curPrice > ltp && ltp > 0;

              return (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">2D Price History &amp; Intel</span>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${isHigher ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700'}`}>
                      {isHigher ? 'Above LTP' : 'At / Below LTP'}
                    </span>
                  </div>
                  <svg viewBox="0 0 280 95" className="w-full h-24 bg-white rounded-lg border border-slate-200">
                    <polyline fill="none" stroke={isHigher ? '#e11d48' : '#059669'} strokeWidth="2.5" points={svgPts} />
                    {points.map((p, i) => {
                      const x = 30 + i * 110;
                      const y = 75 - ((p.val - minV) / span) * 55;
                      return (
                        <g key={p.label}>
                          <circle cx={x} cy={y} r="4" fill={isHigher ? '#e11d48' : '#059669'} />
                          <text x={x} y={90} textAnchor="middle" fontSize="9" fill="#64748b">{p.label}</text>
                          <text x={x} y={Math.max(12, y - 7)} textAnchor="middle" fontSize="9" fontWeight="bold" fill="#0f172a">
                            ₹{p.val.toFixed(1)}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div className="bg-white p-2 rounded-lg border border-slate-200">
                      <span className="text-[10px] text-slate-500 block">Vendors Quoted</span>
                      <strong className="font-mono text-slate-900">{vendorCount}</strong>
                    </div>
                    <div className="bg-white p-2 rounded-lg border border-slate-200">
                      <span className="text-[10px] text-slate-500 block">Times in Shipment</span>
                      <strong className="font-mono text-slate-900">{sameProductRows.length || 1}</strong>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Quotation Simulator Modal */}
      <QuotationSimulatorModal
        isOpen={showSimulatorModal}
        onClose={() => setShowSimulatorModal(false)}
      />
    </div>
  );
};

