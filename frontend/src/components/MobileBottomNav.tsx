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
  FileText,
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
    { id: 'shipments', label: 'Shipments', icon: Ship },
    { id: 'simulator', label: 'Simulator', icon: Calculator },
    { id: 'customers', label: 'Customers', icon: Users },
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  ];

  const moreItems = [
    { id: 'quotations', label: 'Quotations', icon: FileText },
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
          className="md:hidden fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs"
          onClick={() => setMoreOpen(false)}
        >
          <aside
            className="fixed top-0 right-0 bottom-0 w-72 max-w-[85vw] bg-white shadow-2xl border-l border-slate-200 flex flex-col justify-between p-4 z-50"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-100">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  Menu
                </span>
                <button
                  onClick={() => setMoreOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-1.5">
                <button
                  onClick={() => {
                    setMoreOpen(false);
                    onCreateShipment();
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl bg-blue-50 text-blue-700 text-sm font-semibold"
                >
                  <PlusCircle className="w-5 h-5" />
                  <span>New Shipment</span>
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
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium ${
                        active
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="w-5 h-5" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              onClick={() => {
                setMoreOpen(false);
                onLogout();
              }}
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-sm font-medium text-red-600 bg-red-50 hover:bg-red-100"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out</span>
            </button>
          </aside>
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
