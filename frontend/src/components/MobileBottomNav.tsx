import React, { useState } from 'react';
import {
  LayoutDashboard,
  Ship,
  Calculator,
  Users,
  Menu,
  X,
  Building2,
  MapPin,
  Package,
  Upload,
  Download,
  PlusCircle,
  LogOut,
} from 'lucide-react';

interface MobileBottomNavProps {
  activeTab: string;
  setActiveTab: (tab: any) => void;
  onCreateShipment: () => void;
  onLogout: () => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeTab,
  setActiveTab,
  onCreateShipment,
  onLogout,
}) => {
  const [moreOpen, setMoreOpen] = useState(false);

  const navItems = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'shipments', label: 'Shipments', icon: Ship },
    { id: 'simulator', label: 'Simulator', icon: Calculator },
    { id: 'customers', label: 'Customers', icon: Users },
  ];

  const moreItems = [
    { id: 'vendors', label: 'Vendors', icon: Building2 },
    { id: 'tracking', label: 'Tracking', icon: MapPin },
    { id: 'items', label: 'Items', icon: Package },
    { id: 'upload', label: 'Upload', icon: Upload },
    { id: 'export', label: 'Export', icon: Download },
  ];

  return (
    <>
      {moreOpen && (
        <div
          className="md:hidden fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-xs"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="fixed bottom-16 inset-x-3 bg-white rounded-2xl shadow-xl border border-slate-200 p-3 z-50"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Quick Menu
              </span>
              <button
                onClick={() => setMoreOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <button
                onClick={() => {
                  setMoreOpen(false);
                  onCreateShipment();
                }}
                className="flex flex-col items-center justify-center gap-1 p-2.5 rounded-xl bg-blue-50 text-blue-700 text-xs font-medium"
              >
                <PlusCircle className="w-5 h-5" />
                <span>New Ship</span>
              </button>
              {moreItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setActiveTab(item.id);
                      setMoreOpen(false);
                    }}
                    className={`flex flex-col items-center justify-center gap-1 p-2.5 rounded-xl text-xs font-medium ${
                      active
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
            <button
              onClick={() => {
                setMoreOpen(false);
                onLogout();
              }}
              className="mt-2 w-full flex items-center justify-center gap-2 py-2 rounded-xl text-xs font-medium text-red-600 bg-red-50 hover:bg-red-100"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      )}

      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 shadow-[0_-2px_10px_rgba(15,23,42,0.06)]">
        <div className="grid grid-cols-5 h-16">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id || (item.id === 'shipments' && activeTab === 'shipment_detail');
            return (
              <button
                key={item.id}
                onClick={() => {
                  setActiveTab(item.id);
                  setMoreOpen(false);
                }}
                className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                  isActive ? 'text-blue-600' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className={`w-5 h-5 ${isActive ? 'stroke-[2.2]' : ''}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
          <button
            onClick={() => setMoreOpen((v) => !v)}
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
              moreOpen ? 'text-blue-600' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <Menu className="w-5 h-5" />
            <span>More</span>
          </button>
        </div>
      </nav>
    </>
  );
};
