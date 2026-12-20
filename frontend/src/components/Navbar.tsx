import React, { useState, useRef, useEffect } from 'react';
import {
  Ship,
  Users,
  Truck,
  BarChart3,
  ChevronDown,
  Plus,
  Package,
  History,
  Database,
  Search,
  HelpCircle,
  Settings,
  Boxes,
  GitFork,
  Calculator,
  LogOut,
  Menu,
  X
} from 'lucide-react';
import type { AuthUser } from '../types';

interface NavbarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  onOpenCreateShipment: () => void;
  creatingShipment?: boolean;
  onOpenAddVendor: () => void;
  onOpenAddCustomer: () => void;
  user?: AuthUser | null;
  onLogout?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  setActiveTab,
  onOpenCreateShipment,
  creatingShipment = false,
  onOpenAddVendor,
  onOpenAddCustomer,
  user,
  onLogout
}) => {
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const navRef = useRef<HTMLDivElement>(null);

  // Close dropdowns on click outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const toggleMenu = (menuName: string) => {
    setOpenMenu(prev => (prev === menuName ? null : menuName));
  };

  const handleMenuClick = (action: () => void) => {
    action();
    setOpenMenu(null);
    setMobileMenuOpen(false);
  };

  return (
    <header className="bg-[#091E42] text-white border-b border-[#253858] sticky top-0 z-40 font-sans shadow-xs w-full">
      <div className="max-w-[1600px] mx-auto px-2.5 sm:px-5 h-14 flex items-center justify-between gap-2 min-w-0">
        {/* Left Section: Mobile Hamburger, Brand Logo & Context Navigation */}
        <div className="flex items-center gap-1 xl:gap-1.5 min-w-0" ref={navRef}>
          {/* Mobile Menu Toggle (< lg only) */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen(prev => !prev)}
            className="lg:hidden p-1.5 rounded-md text-[#DEEBFF] hover:text-white hover:bg-[#172B4D] transition-colors shrink-0 cursor-pointer"
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>

          {/* Logo & Brand */}
          <div
            className="flex items-center gap-1.5 sm:gap-2 cursor-pointer py-1 select-none shrink-0"
            onClick={() => handleMenuClick(() => setActiveTab('shipments'))}
            title="A3 Express Cargo - Home"
          >
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-[#0C66E4] hover:bg-[#0052CC] text-white flex items-center justify-center shadow-xs transition-colors shrink-0">
              <Ship className="w-4 h-4 sm:w-4.5 sm:h-4.5" />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-xs sm:text-sm font-black tracking-tight text-white font-mono whitespace-nowrap">
                A3 EXPRESS
              </span>
              <span className="hidden 2xl:inline-block text-[10px] font-bold bg-[#172B4D] text-[#4C9AFF] px-1.5 py-0.5 rounded border border-[#253858] font-mono">
                CARGO
              </span>
            </div>
          </div>

          {/* Navigation Menus (Optimized inline navbar for lg+) */}
          <nav className="hidden lg:flex items-center gap-0.5 min-w-0 overflow-x-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
            {/* 1. SHIPMENTS */}
            <div className="relative">
              <button
                onClick={() => toggleMenu('shipment')}
                className={`px-1.5 xl:px-2.5 py-1.5 rounded-md text-[11px] xl:text-xs font-bold transition-all flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                  activeTab === 'shipments' || activeTab === 'shipment_workspace' || activeTab === 'shipment_detail' || openMenu === 'shipment'
                    ? 'bg-[#172B4D] text-[#4C9AFF]'
                    : 'text-[#DEEBFF] hover:bg-[#172B4D]/60 hover:text-white'
                }`}
              >
                <span>Shipments</span>
                <ChevronDown className={`w-3.5 h-3.5 opacity-70 transition-transform ${openMenu === 'shipment' ? 'rotate-180' : ''}`} />
              </button>

              {openMenu === 'shipment' && (
                <div className="absolute left-0 mt-1.5 w-60 bg-[#091E42] border border-[#253858] rounded-xl shadow-2xl p-1.5 z-50 animate-in fade-in zoom-in-95 duration-100">
                  <button
                    onClick={() => handleMenuClick(onOpenCreateShipment)}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-bold text-[#4C9AFF] hover:bg-[#172B4D] rounded-lg transition-all cursor-pointer text-left"
                  >
                    <Plus className="w-4 h-4 text-[#4C9AFF]" />
                    <span>Create New Shipment</span>
                  </button>
                  <button
                    onClick={() => handleMenuClick(() => setActiveTab('shipments'))}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-[#DEEBFF] hover:bg-[#172B4D] rounded-lg transition-all cursor-pointer text-left"
                  >
                    <Package className="w-4 h-4 text-emerald-400" />
                    <span>All Shipments Hub</span>
                  </button>
                  <button
                    onClick={() => handleMenuClick(() => setActiveTab('shipments'))}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-[#DEEBFF] hover:bg-[#172B4D] rounded-lg transition-all cursor-pointer text-left"
                  >
                    <History className="w-4 h-4 text-purple-400" />
                    <span>Completed Archive</span>
                  </button>
                </div>
              )}
            </div>

            {/* 2. CUSTOMERS */}
            <div className="relative">
              <button
                onClick={() => toggleMenu('customer')}
                className={`px-1.5 xl:px-2.5 py-1.5 rounded-md text-[11px] xl:text-xs font-bold transition-all flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                  activeTab === 'customers' || openMenu === 'customer'
                    ? 'bg-[#172B4D] text-[#4C9AFF]'
                    : 'text-[#DEEBFF] hover:bg-[#172B4D]/60 hover:text-white'
                }`}
              >
                <span>Customers</span>
                <ChevronDown className={`w-3.5 h-3.5 opacity-70 transition-transform ${openMenu === 'customer' ? 'rotate-180' : ''}`} />
              </button>

              {openMenu === 'customer' && (
                <div className="absolute left-0 mt-1.5 w-56 bg-[#091E42] border border-[#253858] rounded-xl shadow-2xl p-1.5 z-50 animate-in fade-in zoom-in-95 duration-100">
                  <button
                    onClick={() => handleMenuClick(() => setActiveTab('customers'))}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-[#DEEBFF] hover:bg-[#172B4D] rounded-lg transition-all cursor-pointer text-left"
                  >
                    <Users className="w-4 h-4 text-emerald-400" />
                    <span>Customer Directory</span>
                  </button>
                  <button
                    onClick={() => handleMenuClick(onOpenAddCustomer)}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-bold text-emerald-400 hover:bg-[#172B4D] rounded-lg transition-all cursor-pointer text-left"
                  >
                    <Plus className="w-4 h-4 text-emerald-400" />
                    <span>Add New Customer</span>
                  </button>
                </div>
              )}
            </div>

            {/* 3. VENDORS */}
            <div className="relative">
              <button
                onClick={() => toggleMenu('vendor')}
                className={`px-1.5 xl:px-2.5 py-1.5 rounded-md text-[11px] xl:text-xs font-bold transition-all flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                  activeTab === 'vendors' || openMenu === 'vendor'
                    ? 'bg-[#172B4D] text-[#4C9AFF]'
                    : 'text-[#DEEBFF] hover:bg-[#172B4D]/60 hover:text-white'
                }`}
              >
                <span>Vendors</span>
                <ChevronDown className={`w-3.5 h-3.5 opacity-70 transition-transform ${openMenu === 'vendor' ? 'rotate-180' : ''}`} />
              </button>

              {openMenu === 'vendor' && (
                <div className="absolute left-0 mt-1.5 w-56 bg-[#091E42] border border-[#253858] rounded-xl shadow-2xl p-1.5 z-50 animate-in fade-in zoom-in-95 duration-100">
                  <button
                    onClick={() => handleMenuClick(() => setActiveTab('vendors'))}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-[#DEEBFF] hover:bg-[#172B4D] rounded-lg transition-all cursor-pointer text-left"
                  >
                    <Truck className="w-4 h-4 text-amber-400" />
                    <span>Vendor Management</span>
                  </button>
                  <button
                    onClick={() => handleMenuClick(onOpenAddVendor)}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-bold text-amber-400 hover:bg-[#172B4D] rounded-lg transition-all cursor-pointer text-left"
                  >
                    <Plus className="w-4 h-4 text-amber-400" />
                    <span>Add New Vendor</span>
                  </button>
                </div>
              )}
            </div>

            {/* 4. MASTER ITEMS */}
            <button
              onClick={() => setActiveTab('items')}
              className={`px-1.5 xl:px-2.5 py-1.5 rounded-md text-[11px] xl:text-xs font-bold transition-all flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                activeTab === 'items'
                  ? 'bg-[#172B4D] text-[#4C9AFF]'
                  : 'text-[#DEEBFF] hover:bg-[#172B4D]/60 hover:text-white'
              }`}
            >
              <Boxes className="hidden xl:inline-block w-3.5 h-3.5 opacity-80 shrink-0" />
              <span>Item Catalog</span>
            </button>

            {/* 5. TARIFF DATABASE */}
            <button
              onClick={() => setActiveTab('tariff')}
              className={`px-1.5 xl:px-2.5 py-1.5 rounded-md text-[11px] xl:text-xs font-bold transition-all flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                activeTab === 'tariff'
                  ? 'bg-[#172B4D] text-[#4C9AFF]'
                  : 'text-[#DEEBFF] hover:bg-[#172B4D]/60 hover:text-white'
              }`}
            >
              <Database className="hidden xl:inline-block w-3.5 h-3.5 opacity-80 shrink-0" />
              <span>Tariff Explorer</span>
            </button>

            {/* 6. TRACKING & TRACEABILITY */}
            <button
              onClick={() => setActiveTab('tracking')}
              className={`px-1.5 xl:px-2.5 py-1.5 rounded-md text-[11px] xl:text-xs font-bold transition-all flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                activeTab === 'tracking'
                  ? 'bg-[#172B4D] text-[#4C9AFF]'
                  : 'text-[#DEEBFF] hover:bg-[#172B4D]/60 hover:text-white'
              }`}
            >
              <GitFork className="hidden xl:inline-block w-3.5 h-3.5 text-[#4C9AFF] shrink-0" />
              <span>Tracking</span>
              <span className="hidden 2xl:inline-block text-[9px] bg-[#0C66E4] text-white px-1 rounded-full ml-0.5">NEW</span>
            </button>

            {/* 7. PRICE SIMULATOR (AEC_17) */}
            <button
              onClick={() => setActiveTab('simulator')}
              className={`px-1.5 xl:px-2.5 py-1.5 rounded-md text-[11px] xl:text-xs font-bold transition-all flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                activeTab === 'simulator'
                  ? 'bg-[#172B4D] text-[#4C9AFF]'
                  : 'text-[#DEEBFF] hover:bg-[#172B4D]/60 hover:text-white'
              }`}
            >
              <Calculator className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Price Simulator</span>
              <span className="hidden 2xl:inline-block text-[9px] bg-emerald-600 text-white px-1 rounded-full ml-0.5">AEC</span>
            </button>

            {/* 7b. QUOTATIONS */}
            <button
              onClick={() => setActiveTab('quotations')}
              className={`px-1.5 xl:px-2.5 py-1.5 rounded-md text-[11px] xl:text-xs font-bold transition-all flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                activeTab === 'quotations'
                  ? 'bg-[#172B4D] text-[#4C9AFF]'
                  : 'text-[#DEEBFF] hover:bg-[#172B4D]/60 hover:text-white'
              }`}
            >
              <Calculator className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>Quotations</span>
            </button>

            {/* 8. ANALYTICS */}
            <button
              onClick={() => setActiveTab('dashboard')}
              className={`px-1.5 xl:px-2.5 py-1.5 rounded-md text-[11px] xl:text-xs font-bold transition-all flex items-center gap-1 whitespace-nowrap cursor-pointer ${
                activeTab === 'dashboard'
                  ? 'bg-[#172B4D] text-[#4C9AFF]'
                  : 'text-[#DEEBFF] hover:bg-[#172B4D]/60 hover:text-white'
              }`}
            >
              <BarChart3 className="hidden xl:inline-block w-3.5 h-3.5 opacity-80 shrink-0" />
              <span>Analytics</span>
            </button>
          </nav>

          {/* Atlassian Primary "+ Create" Button */}
          <button
            type="button"
            disabled={creatingShipment}
            onClick={onOpenCreateShipment}
            className="bg-[#0C66E4] hover:bg-[#0052CC] text-white font-bold text-xs px-2.5 xl:px-3 py-1.5 rounded-md shadow-xs transition-all flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ml-1 active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed"
            title="Create New Shipment Pipeline"
          >
            <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>{creatingShipment ? 'Creating...' : 'Create'}</span>
          </button>
        </div>

        {/* Right Section: Search Bar & User / Utility Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Quick Search Input */}
          <div className="relative hidden 2xl:block">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="Search HS code, shipment..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-44 2xl:w-56 pl-8 pr-8 py-1 text-xs bg-[#172B4D] border border-[#253858] rounded-md text-white placeholder-slate-400 focus:outline-hidden focus:bg-[#091E42] focus:border-[#4C9AFF] transition-all"
            />
            <kbd className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 font-mono bg-[#091E42]/80 px-1 py-0.5 rounded border border-[#253858]">
              ⌘K
            </kbd>
          </div>

          {/* Settings Icon */}
          <button
            type="button"
            onClick={() => setActiveTab('dashboard')}
            className="hidden xl:inline-flex p-1.5 text-slate-300 hover:text-white hover:bg-[#172B4D] rounded-md cursor-pointer transition-colors"
            title="Settings & Dashboard"
          >
            <Settings className="w-4 h-4" />
          </button>

          {/* Help Icon */}
          <button
            type="button"
            onClick={() => alert('A3 Express Cargo Enterprise v2.0\nRefer to the Sidebar pipeline steps to manage customer requirements, vendor allocations, and export documents.')}
            className="hidden xl:inline-flex p-1.5 text-slate-300 hover:text-white hover:bg-[#172B4D] rounded-md cursor-pointer transition-colors"
            title="Help & Guidance"
          >
            <HelpCircle className="w-4 h-4" />
          </button>

          {/* User Profile Avatar */}
          <div className="relative">
            <button
              onClick={() => toggleMenu('profile')}
              className="w-7 h-7 rounded-full bg-[#0052CC] text-white font-bold text-[11px] flex items-center justify-center ring-2 ring-[#4C9AFF]/30 hover:ring-[#4C9AFF] transition-all cursor-pointer"
              title={user ? `${user.name} (${user.email})` : 'A3 Express Admin Profile'}
            >
              {user?.avatar_initials || 'AS'}
            </button>

            {openMenu === 'profile' && (
              <div className="absolute right-0 mt-1.5 w-64 bg-[#091E42] border border-[#253858] rounded-xl shadow-2xl p-3 z-50 animate-in fade-in zoom-in-95 duration-100 space-y-3">
                <div className="flex items-center gap-3 pb-3 border-b border-[#253858]">
                  <div className="w-9 h-9 rounded-xl bg-[#0C66E4] text-white font-extrabold flex items-center justify-center text-sm shadow-sm shrink-0">
                    {user?.avatar_initials || 'AS'}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate">
                      {user?.name || 'A3 Cargo Administrator'}
                    </div>
                    <div className="text-[10px] text-slate-400 truncate">
                      {user?.email || 'admin@a3expresscargo.com'}
                    </div>
                  </div>
                </div>

                <div className="space-y-1 text-xs font-medium">
                  <div className="flex justify-between py-1 text-slate-300">
                    <span>Role:</span>
                    <span className="font-bold text-[#4C9AFF]">{user?.role || 'Operations Admin'}</span>
                  </div>
                  <div className="flex justify-between py-1 text-slate-300">
                    <span>Region:</span>
                    <span className="font-bold text-emerald-400">India &bull; Sri Lanka</span>
                  </div>
                  <div className="flex justify-between py-1 text-slate-300">
                    <span>Platform:</span>
                    <span className="font-bold text-amber-400">Atlassian Cloud ADS</span>
                  </div>
                </div>

                {onLogout && (
                  <button
                    type="button"
                    onClick={() => handleMenuClick(onLogout)}
                    className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[#172B4D] hover:bg-red-500/20 text-red-300 hover:text-red-200 border border-[#253858] hover:border-red-500/40 text-xs font-bold transition-all cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign Out</span>
                  </button>
                )}
              </div>
            )}
          </div>
          {/* Direct Logout Button */}
          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              className="hidden sm:flex items-center gap-1.5 px-2 xl:px-2.5 py-1.5 rounded-md text-xs font-bold text-red-300 hover:text-white bg-[#172B4D] hover:bg-red-600/80 border border-[#253858] hover:border-red-500 transition-all whitespace-nowrap cursor-pointer"
              title="Log out"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Log out</span>
            </button>
          )}
        </div>
      </div>

      {/* Compact Mobile Navigation Drawer (< lg only) */}
      {mobileMenuOpen && (
        <div className="lg:hidden bg-[#091E42] border-t border-[#253858] px-3 py-3 space-y-1.5 shadow-xl">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => handleMenuClick(() => setActiveTab('shipments'))}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold text-left ${
                activeTab === 'shipments' || activeTab === 'shipment_detail' ? 'bg-[#172B4D] text-[#4C9AFF]' : 'text-[#DEEBFF] hover:bg-[#172B4D]/60'
              }`}
            >
              <Package className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Shipments</span>
            </button>
            <button
              type="button"
              onClick={() => handleMenuClick(() => setActiveTab('simulator'))}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold text-left ${
                activeTab === 'simulator' ? 'bg-[#172B4D] text-[#4C9AFF]' : 'text-[#DEEBFF] hover:bg-[#172B4D]/60'
              }`}
            >
              <Calculator className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Price Simulator</span>
            </button>
            <button
              type="button"
              onClick={() => handleMenuClick(() => setActiveTab('quotations'))}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold text-left ${
                activeTab === 'quotations' ? 'bg-[#172B4D] text-[#4C9AFF]' : 'text-[#DEEBFF] hover:bg-[#172B4D]/60'
              }`}
            >
              <Calculator className="w-4 h-4 text-sky-400 shrink-0" />
              <span>Quotations</span>
            </button>
            <button
              type="button"
              onClick={() => handleMenuClick(() => setActiveTab('customers'))}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold text-left ${
                activeTab === 'customers' ? 'bg-[#172B4D] text-[#4C9AFF]' : 'text-[#DEEBFF] hover:bg-[#172B4D]/60'
              }`}
            >
              <Users className="w-4 h-4 text-blue-400 shrink-0" />
              <span>Customers</span>
            </button>
            <button
              type="button"
              onClick={() => handleMenuClick(() => setActiveTab('vendors'))}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold text-left ${
                activeTab === 'vendors' ? 'bg-[#172B4D] text-[#4C9AFF]' : 'text-[#DEEBFF] hover:bg-[#172B4D]/60'
              }`}
            >
              <Truck className="w-4 h-4 text-amber-400 shrink-0" />
              <span>Vendors</span>
            </button>
            <button
              type="button"
              onClick={() => handleMenuClick(() => setActiveTab('items'))}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold text-left ${
                activeTab === 'items' ? 'bg-[#172B4D] text-[#4C9AFF]' : 'text-[#DEEBFF] hover:bg-[#172B4D]/60'
              }`}
            >
              <Boxes className="w-4 h-4 text-indigo-400 shrink-0" />
              <span>Item Catalog</span>
            </button>
            <button
              type="button"
              onClick={() => handleMenuClick(() => setActiveTab('tariff'))}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold text-left ${
                activeTab === 'tariff' ? 'bg-[#172B4D] text-[#4C9AFF]' : 'text-[#DEEBFF] hover:bg-[#172B4D]/60'
              }`}
            >
              <Database className="w-4 h-4 text-cyan-400 shrink-0" />
              <span>Tariff Explorer</span>
            </button>
            <button
              type="button"
              onClick={() => handleMenuClick(() => setActiveTab('tracking'))}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold text-left ${
                activeTab === 'tracking' ? 'bg-[#172B4D] text-[#4C9AFF]' : 'text-[#DEEBFF] hover:bg-[#172B4D]/60'
              }`}
            >
              <GitFork className="w-4 h-4 text-[#4C9AFF] shrink-0" />
              <span>Tracking</span>
            </button>
            <button
              type="button"
              onClick={() => handleMenuClick(() => setActiveTab('dashboard'))}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold text-left ${
                activeTab === 'dashboard' ? 'bg-[#172B4D] text-[#4C9AFF]' : 'text-[#DEEBFF] hover:bg-[#172B4D]/60'
              }`}
            >
              <BarChart3 className="w-4 h-4 text-purple-400 shrink-0" />
              <span>Analytics</span>
            </button>
          </div>
          {onLogout && (
            <button
              type="button"
              onClick={() => handleMenuClick(onLogout)}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-[#172B4D] text-red-300 border border-[#253858] text-xs font-bold mt-2"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          )}
        </div>
      )}
    </header>
  );
};
