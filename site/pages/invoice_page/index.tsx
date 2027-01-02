import { clockOf } from '@shared/clock';
import { marketOf, taxLine, type Market } from '@shared/market';
import { formatMoney, formatNumber } from '@shared/money';
import type { IOrder } from '../../../src/models/order';
import { ShieldCheck, ShieldAlert } from 'lucide-react';

export default function InvoicePage({ order, restaurant, branch, market = marketOf() }: { order?: IOrder; restaurant?: string; branch?: string; market?: Market }) {
  if (!order) return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center px-6">
      <ShieldAlert className="size-10 text-chili" aria-hidden="true" />
      <h1 className="display mt-3 text-3xl">Invoice not found</h1>
      <p className="mt-3 text-ink-2">This verification link is invalid or the invoice is no longer available. Please contact the restaurant.</p>
    </main>
  );
  const cancelled = order.status === 'cancelled';
  const paid = !cancelled && order.paymentStatus === 'paid';
  const status = cancelled ? 'Cancelled' : paid ? 'Paid' : order.paymentStatus === 'khata' ? 'On account' : 'Unpaid';
  const date = order.createdAt ? clockOf(market.timeZone, 'en-GB', { dateStyle: 'medium', timeStyle: 'short', hour12: market.hour12 }).format(new Date(order.createdAt)) : '';
  const money = (value: number) => formatMoney(value, market);
  const totals = [
    ['Subtotal', money(order.subtotal)],
    ...(order.discount ? [['Discount', '− ' + money(order.discount)]] : []),
    [taxLine(order.taxRate, market, order.taxIncluded), money(order.tax)],
    ...(order.deliveryFee ? [['Delivery', money(order.deliveryFee)]] : []),
    ...(order.serviceCharge ? [['Service charge', money(order.serviceCharge)]] : []),
  ];
  return (
    <main className="mx-auto max-w-xl px-4 py-8">
      <div className="flex items-start gap-3 rounded-panel bg-paper p-5">
        {cancelled ? <ShieldAlert className="size-7 shrink-0 text-chili" aria-hidden="true" /> : <ShieldCheck className="size-7 shrink-0 text-leaf" aria-hidden="true" />}
        <div>
          <h1 className="display text-2xl">{cancelled ? 'Cancelled invoice' : 'Invoice found'}</h1>
          <p className="text-sm text-ink-2">Current record from Restora. Compare it with the printed receipt.</p>
          {order.editedAt && <p className="mt-2 text-sm text-haldi-deep">This order was edited. An older printed copy may differ.</p>}
        </div>
      </div>
      <article className="mt-4 rounded-panel bg-paper p-5 shadow-slip">
        <header className="border-b border-rule pb-4">
          <h2 className="display text-2xl">{restaurant}</h2>
          <p className="text-ink-3">{branch}</p>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="font-slip font-semibold">Order #{order.dailyToken}</p>
            <span className={paid ? 'font-semibold text-leaf' : 'font-semibold text-chili'}>{status}</span>
          </div>
          <p className="text-sm text-ink-3">{date}</p>
          {paid && order.paymentMethod && <p className="text-sm text-ink-3">Payment: {market.paymentLabels[order.paymentMethod]}</p>}
        </header>
        <table className="mt-3 w-full text-sm">
          <thead className="border-b border-rule"><tr><th className="py-2 text-start">Item</th><th className="py-2 text-end">Qty</th><th className="py-2 text-end">Rate</th><th className="py-2 text-end">Amount</th></tr></thead>
          <tbody>{order.items.map((item, i) => (
            <tr key={i} className="border-b border-rule">
              <td className="py-3 pe-2">{item.name}
                <p className="text-xs text-ink-3">{[item.includes?.map(part => (part.qty > 1 ? part.qty + '× ' : '') + part.name + (part.sizeName ? ' (' + part.sizeName + ')' : '')).join(', '), item.sizeName, item.addons?.map(addon => addon.name).join(', ')].filter(Boolean).join(' · ')}</p>
              </td>
              <td className="py-3 text-end align-top">{item.qty}</td>
              <td className="py-3 ps-2 text-end align-top tabular-nums">{formatNumber(item.price, market)}</td>
              <td className="py-3 ps-2 text-end align-top tabular-nums">{formatNumber(item.qty * item.price, market)}</td>
            </tr>
          ))}</tbody>
        </table>
        <dl className="mt-4 space-y-1 text-sm">
          {totals.map(([label, value]) => <div key={label} className="flex justify-between gap-2"><dt>{label}</dt><dd className="tabular-nums">{value}</dd></div>)}
          <div className="flex justify-between gap-2 border-t border-rule pt-3 text-xl font-semibold"><dt>Total</dt><dd className="tabular-nums">{money(order.total)}</dd></div>
        </dl>
      </article>
      <p className="mt-5 text-center text-xs text-ink-3">Verified against Restora's records, not a government tax verification service.</p>
    </main>
  );
}
