import type Online from '../../types/online';
import { useState } from 'react';
import api from '../../config/api';
import useCartStore from '../../store/cart_store';
import type CartLine from '../../types/cart_line';
import type TableOrder from '../../types/table_order';
import formatRs from '../../utils/format_rs';

/**
 * Sends the guest's cart to the kitchen's queue; staff accept it before it is cooked. `clientId` is made once per cart,
 * so a retry after a dropped connection gives the same order, not a second one. Prices are the API's, never the page's.
 */
export default function SendOrder({ online, code, lines, clientId, onOrderSent }: { online?: Online; code: string; lines: CartLine[]; clientId: string; onOrderSent?: (order: TableOrder) => void }) {
  const [send, setSend] = useState({ sending: false, error: '' });
  const [preferDelivery, setDelivery] = useState(false);
  const delivery = !!online?.delivery && (!online.pickup || preferDelivery);
  const fee = delivery && online ? online.fee : 0;
  const total = lines.reduce((sum, line) => sum + line.unitPrice * line.qty, fee);

  const submit = (form: FormData) => {
    if (send.sending) return;
    const checkout = online ? { ...Object.fromEntries(form), type: delivery ? 'delivery' : 'takeaway', total } : {};
    setSend({ sending: true, error: '' });
    const items = lines.map(({ itemId, sizeId, addonIds, note, qty }) => ({ itemId, sizeId, addonIds, note, qty }));
    api
      .post<TableOrder>(online ? '/public/order/' + online.slug : `/public/t/${code}/order`, { ...checkout, items, clientId })
      .then((res) => {
        navigator.vibrate?.([12, 60, 12]);
        useCartStore.getState().markSent(res.data.dailyToken, online ? res.data._id : undefined);
        if (res.data._id) {
          onOrderSent?.(res.data);
        }
      })
      .catch((err) => setSend({ sending: false, error: err.message }));
  };

  return (
    <form className="flex flex-col gap-2.5" onSubmit={(event) => { event.preventDefault(); submit(new FormData(event.currentTarget)); }}>
      {online && (
        <fieldset disabled={send.sending} className="flex flex-col gap-3 border-t border-rule py-4">
          <legend className="font-semibold">How would you like your order?</legend>
          <div className="flex gap-5">
            {online.pickup && <label><input type="radio" name="method" checked={!delivery} onChange={() => setDelivery(false)} /> Pickup</label>}
            {online.delivery && <label><input type="radio" name="method" checked={!!delivery} onChange={() => setDelivery(true)} /> Delivery · {formatRs(online.fee)}</label>}
          </div>
          <label>Name<input required name="name" autoComplete="name" maxLength={80} className="mt-1 block min-h-12 w-full rounded-control border border-rule bg-paper px-3" /></label>
          <label>Mobile number<input required type="tel" name="phone" autoComplete="tel" placeholder="0300 1234567" maxLength={24} className="mt-1 block min-h-12 w-full rounded-control border border-rule bg-paper px-3" /></label>
          {delivery && <label>Delivery address<textarea required name="address" autoComplete="street-address" maxLength={300} className="mt-1 block w-full rounded-control border border-rule bg-paper p-3" /></label>}
        </fieldset>
      )}
      {send.error && (
        <p role="alert" className="rounded-control bg-haldi-soft px-3.5 py-2.5 text-[0.95rem] font-semibold">
          {send.error}
        </p>
      )}
      <button type="submit" disabled={send.sending} className="inline-flex min-h-14 items-center justify-between gap-3 rounded-control bg-indigo px-5 text-lg font-semibold text-white hover:bg-indigo-deep disabled:opacity-70">
        <span>{send.sending ? 'Sending…' : online ? 'Place order' : 'Send to the kitchen'}</span>
        <span className="tabular-nums">{formatRs(total)}</span>
      </button>
      <p className="text-center text-sm text-ink-3">{online ? (delivery ? 'Pay on delivery.' : 'Pay at pickup.') : 'You pay at the end.'} Tax, if any, is added on the bill.</p>
    </form>
  );
}
