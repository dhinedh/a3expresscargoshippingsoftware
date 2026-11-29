import React, { useState, useEffect, useRef } from 'react';
import { Search, ChevronDown, X, Tag, FileText, Check } from 'lucide-react';
import { apiClient } from '../api/client';
import type { ItemEntry } from '../types';

export interface ProductOption {
  item_name: string;
  hs_code?: string;
  item_category?: string;
  unit?: string;
  general_duty_rate?: string;
  vat_rate?: string;
  pal_rate?: string;
  cess_rate?: string;
  sscl_rate?: string;
  source?: string;
}

interface ProductSearchSelectProps {
  value: string;
  onChange: (val: string) => void;
  onSelectProduct?: (product: ProductOption) => void;
  placeholder?: string;
  label?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
}

export const ProductSearchSelect: React.FC<ProductSearchSelectProps> = ({
  value,
  onChange,
  onSelectProduct,
  placeholder = "Search product name, HSN code, or category...",
  label,
  required = false,
  disabled = false,
  className = ""
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState(value || "");
  const [options, setOptions] = useState<ProductOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Sync external value change
  useEffect(() => {
    setSearchQuery(value || "");
  }, [value]);

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Fetch search results on input change
  useEffect(() => {
    let isSubscribed = true;
    const fetchOptions = async () => {
      setLoading(true);
      try {
        if (!searchQuery.trim()) {
          // Fetch initial top 30 item master items
          const res = await apiClient.getItemEntries({ page: 1, page_size: 30 });
          if (isSubscribed) {
            setOptions(
              res.items.map((i: ItemEntry) => ({
                item_name: i.item_name,
                hs_code: i.hs_code || '',
                item_category: i.item_category || 'General Cargo',
                unit: i.unit || 'KG',
                general_duty_rate: i.general_duty_rate || '20%',
                vat_rate: i.vat_rate || '18%',
                pal_rate: i.pal_rate || 'Ex',
                cess_rate: i.cess_rate || '10%',
                sscl_rate: i.sscl_rate || '2.5%',
                source: 'Item Master'
              }))
            );
          }
        } else {
          // Search across Item Master & Tariff
          const unified = await apiClient.searchAllProducts(searchQuery, 30);
          if (isSubscribed) {
            setOptions(
              unified.map((u) => ({
                item_name: u.item_name,
                hs_code: u.hs_code || '',
                item_category: u.item_category || u.source || 'Tariff Schedule',
                unit: u.unit || 'KG',
                general_duty_rate: u.general_duty_rate || '20%',
                vat_rate: u.vat_rate || '18%',
                pal_rate: u.pal_rate || 'Ex',
                cess_rate: u.cess_rate || '10%',
                sscl_rate: u.sscl_rate || '2.5%',
                source: u.source
              }))
            );
          }
        }
      } catch (err) {
        console.error('Error searching products:', err);
      } finally {
        if (isSubscribed) setLoading(false);
      }
    };

    const timer = setTimeout(fetchOptions, 180);
    return () => {
      isSubscribed = false;
      clearTimeout(timer);
    };
  }, [searchQuery]);

  const handleSelect = (option: ProductOption) => {
    onChange(option.item_name);
    setSearchQuery(option.item_name);
    if (onSelectProduct) {
      onSelectProduct(option);
    }
    setIsOpen(false);
  };

  const handleUseCustomName = () => {
    const trimmed = searchQuery.trim();
    if (!trimmed) return;
    onChange(trimmed);
    setIsOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'Enter') {
        setIsOpen(true);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev + 1) % Math.max(1, options.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev - 1 + options.length) % Math.max(1, options.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (options[highlightedIndex]) {
        handleSelect(options[highlightedIndex]);
      } else {
        handleUseCustomName();
      }
    } else if (e.key === 'Escape') {
      setIsOpen(false);
    }
  };

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation();
    onChange('');
    setSearchQuery('');
    setIsOpen(true);
    inputRef.current?.focus();
  };

  return (
    <div className={`relative w-full ${className}`} ref={containerRef}>
      {label && (
        <label className="block text-xs font-bold text-slate-700 mb-1.5">
          {label} {required && <span className="text-red-500">*</span>}
        </label>
      )}

      <div className="relative">
        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
          <Search className="w-4 h-4 text-slate-400" />
        </div>

        <input
          ref={inputRef}
          type="text"
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            onChange(e.target.value);
            setIsOpen(true);
            setHighlightedIndex(0);
          }}
          onFocus={() => setIsOpen(true)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          disabled={disabled}
          required={required}
          className="w-full pl-9 pr-14 py-2 bg-white border border-slate-300 rounded-lg text-slate-900 placeholder-slate-400 text-xs sm:text-sm focus:outline-hidden focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all disabled:bg-slate-100 disabled:text-slate-500"
        />

        <div className="absolute inset-y-0 right-0 pr-2 flex items-center gap-0.5 text-slate-400">
          {searchQuery && !disabled && (
            <button
              type="button"
              onClick={handleClear}
              className="p-1 hover:bg-slate-100 rounded-md text-slate-400 hover:text-slate-700 transition-colors cursor-pointer"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsOpen(!isOpen)}
            className="p-1 hover:bg-slate-100 rounded-md text-slate-400 hover:text-slate-700 transition-colors cursor-pointer"
            aria-label="Toggle product suggestions"
          >
            <ChevronDown className={`w-4 h-4 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {/* Typeahead Search Select Dropdown Menu */}
      {isOpen && (
        <div className="absolute z-50 mt-1.5 w-full bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden max-h-72 overflow-y-auto divide-y divide-slate-100 animate-in fade-in slide-in-from-top-1 duration-150">
          {loading ? (
            <div className="p-4 text-center text-slate-500 text-xs flex items-center justify-center gap-2">
              <div className="w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
              <span>Searching products &amp; tariff...</span>
            </div>
          ) : options.length === 0 ? (
            searchQuery.trim() ? (
              <div className="p-3.5 text-center text-slate-600 text-xs space-y-2">
                <div>
                  No matching products found for <span className="font-semibold text-slate-800">"{searchQuery.trim()}"</span>.
                </div>
                <button
                  type="button"
                  onClick={handleUseCustomName}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold text-xs border border-blue-200 transition-colors cursor-pointer"
                >
                  Use "{searchQuery.trim()}" as custom item
                </button>
              </div>
            ) : (
              <div className="p-3.5 text-center text-slate-500 text-xs">
                Type a product name or HS code to search, or enter a custom item name.
              </div>
            )
          ) : (
            options.map((opt, idx) => {
              const isSelected = value.toLowerCase() === opt.item_name.toLowerCase();
              const isHighlighted = idx === highlightedIndex;

              return (
                <div
                  key={`${opt.item_name}-${opt.hs_code}-${idx}`}
                  onClick={() => handleSelect(opt)}
                  onMouseEnter={() => setHighlightedIndex(idx)}
                  className={`p-2.5 cursor-pointer transition-colors duration-100 ${
                    isHighlighted
                      ? 'bg-blue-50 text-slate-900 border-l-4 border-blue-600'
                      : isSelected
                      ? 'bg-slate-50 text-slate-900'
                      : 'hover:bg-slate-50 text-slate-800'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-xs sm:text-sm text-slate-900 truncate flex items-center gap-1.5">
                        <span>{opt.item_name}</span>
                        {isSelected && <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px]">
                        {opt.hs_code && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 font-mono font-semibold border border-blue-200">
                            <FileText className="w-3 h-3 text-blue-600" />
                            HS: {opt.hs_code}
                          </span>
                        )}

                        {opt.item_category && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200">
                            <Tag className="w-3 h-3 text-amber-500" />
                            {opt.item_category}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Duty Rate Preview Badge */}
                    {opt.general_duty_rate && (
                      <div className="text-right text-[10px] text-slate-600 font-mono bg-slate-50 px-2 py-1 rounded-md border border-slate-200 shrink-0">
                        <div className="text-blue-700 font-bold">GEN: {opt.general_duty_rate}</div>
                        <div>VAT: {opt.vat_rate || '18%'}</div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
};
