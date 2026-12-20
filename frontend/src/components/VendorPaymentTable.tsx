import React from 'react';
import { Trash2 } from 'lucide-react';
import { apiClient } from '../api/client';

interface VendorPaymentTableProps {
  shipmentId: number;
  paymentSummaryList: any[];
  proformaItems: any[];
  piItemDecisions: Record<number, string>;
  onRefresh: () => void;
}

export const VendorPaymentTable: React.FC<VendorPaymentTableProps> = ({
  shipmentId,
  paymentSummaryList,
  proformaItems,
  piItemDecisions,
  onRefresh,
}) => {
  const rows = paymentSummaryList.filter(
    (vPymt) =>
      Number(vPymt.total_purchase_amount || 0) > 0 ||
      Number(vPymt.advance_paid || 0) > 0 ||
      (vPymt.transactions && vPymt.transactions.length > 0)
  );

  return (
    <div className="order-1 overflow-x-auto border border-slate-200 rounded-xl">
      <table className="w-full text-left text-xs border-collapse">
        <thead>
          <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold uppercase text-slate-500">
            <th className="py-2.5 px-3">Vendor</th>
            <th className="py-2.5 px-3 text-center">Status</th>
            <th className="py-2.5 px-3 text-right">Vendor Total</th>
            <th className="py-2.5 px-3 text-right">Advance Paid</th>
            <th className="py-2.5 px-3 text-right">Balance Pending</th>
            <th className="py-2.5 px-3">Transaction Ledger</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((vPymt) => {
            const approvedVendorItems = proformaItems.filter(
              (pi) => pi.vendor_id === vPymt.vendor_id && piItemDecisions[pi.id] === 'APPROVED'
            );
            const effectiveTotal =
              approvedVendorItems.length > 0
                ? approvedVendorItems.reduce(
                    (s, it) =>
                      s +
                      (Number(it.total_payable) ||
                        Number(it.proforma_qty || 0) * Number(it.proforma_price || 0)),
                    0
                  )
                : Number(vPymt.total_purchase_amount || 0);
            const effectivePaid = Number(vPymt.paid_amount ?? vPymt.advance_amount ?? 0);
            const effectivePending = Math.max(0, effectiveTotal - effectivePaid);
            const excess =
              vPymt.excess_amount ??
              Math.max(0, (vPymt.paid_amount || 0) - (vPymt.total_purchase_amount || 0));
            const isOverpaid = vPymt.payment_status === 'OVERPAID' && excess > 5;
            const isFullyPaid =
              vPymt.payment_status === 'FULLY_PAID' ||
              (vPymt.payment_status === 'OVERPAID' && !isOverpaid);
            const txs = (vPymt.payments_list || []).filter(
              (tx: any) => Number(tx.amount_paid ?? tx.paid_amount ?? tx.amount ?? 0) > 0
            );

            return (
              <tr key={vPymt.vendor_id} className="hover:bg-slate-50/70">
                <td className="py-2.5 px-3">
                  <div className="font-bold text-slate-900">{vPymt.vendor_name}</div>
                  <div className="text-[10px] font-mono text-slate-500">{vPymt.vendor_code}</div>
                </td>
                <td className="py-2.5 px-3 text-center whitespace-nowrap">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                      isOverpaid
                        ? 'bg-rose-100 text-rose-900 border-rose-300'
                        : isFullyPaid
                        ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                        : vPymt.payment_status === 'PARTIALLY_PAID'
                        ? 'bg-amber-100 text-amber-900 border-amber-300'
                        : 'bg-rose-100 text-rose-900 border-rose-300'
                    }`}
                  >
                    {isOverpaid
                      ? `⚠ OVERPAID (+₹${excess.toLocaleString()})`
                      : isFullyPaid
                      ? '✓ FULLY PAID'
                      : vPymt.payment_status === 'PARTIALLY_PAID'
                      ? 'PARTIALLY PAID'
                      : 'UNPAID'}
                  </span>
                </td>
                <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900">
                  ₹{effectiveTotal.toLocaleString()}
                </td>
                <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-800">
                  ₹{effectivePaid.toLocaleString()}
                </td>
                <td className="py-2.5 px-3 text-right font-mono font-bold text-amber-800">
                  ₹{effectivePending.toLocaleString()}
                </td>
                <td className="py-2.5 px-3">
                  {txs.length === 0 ? (
                    <span className="text-slate-400">-</span>
                  ) : (
                    <div className="space-y-1">
                      {txs.map((tx: any) => (
                        <div
                          key={tx.id}
                          className="flex items-center justify-between gap-2 bg-slate-50 px-2 py-1 rounded border border-slate-200 text-[11px] font-mono"
                        >
                          <span>
                            <strong className="text-purple-900">{tx.payment_ref}</strong>{' '}
                            <span className="text-slate-500">({tx.payment_type})</span>
                          </span>
                          <span className="flex items-center gap-1.5 font-bold text-emerald-800">
                            ₹{tx.amount_paid?.toLocaleString()}
                            <button
                              type="button"
                              title="Delete this payment record"
                              onClick={async () => {
                                if (
                                  !window.confirm(
                                    `Delete payment ${tx.payment_ref} (₹${tx.amount_paid?.toLocaleString()})?`
                                  )
                                )
                                  return;
                                try {
                                  await apiClient.deleteVendorPayment(shipmentId, tx.id);
                                  onRefresh();
                                } catch {
                                  alert('Failed to delete payment record');
                                }
                              }}
                              className="text-rose-500 hover:text-rose-700 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
