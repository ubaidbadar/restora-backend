import type { ClientSession } from 'mongoose';
import Order, { type IOrder } from '../models/order';
import KhataEntry from '../models/khata_entry';
import httpError from './http_error';
import inWords from './in_words';

/**
 * Claim the original charge rather than guessing from the order total.
 * Older entries have only a daily token; repeated tokens can be ambiguous across dates/branches.
 */
export default async function claimOrderKhataReversal(order: IOrder, session: ClientSession, at: string): Promise<number> {
  const orderId = String(order._id);
  const customerId = order.customerId;
  if (!customerId) throw httpError(409, inWords('A khata order has no linked customer. No orders were removed.'));
  const amount = order.payments?.find(part => part.method === 'khata')?.amount ?? order.total;
  const linked = await KhataEntry.find({ type: 'order', orderId, customerId }).limit(2).session(session);
  let charge = linked[0];
  if (linked.length > 1 || (charge && charge.amount !== amount)) {
    throw httpError(409, inWords('The linked khata charge is inconsistent. No orders were removed.'));
  }
  if (!charge) {
    const legacy = await KhataEntry.find({ type: 'order', orderId: { $exists: false }, customerId,
      orderToken: order.dailyToken, amount }).limit(2).session(session);
    const other = await Order.exists({ _id: { $ne: orderId }, customerId, dailyToken: order.dailyToken,
      paymentStatus: 'khata', $or: [{ 'payments.method': 'khata', 'payments.amount': amount }, { total: amount }] }).session(session);
    if (legacy.length !== 1 || other) {
      throw httpError(409, inWords('The original khata charge cannot be identified uniquely. Review the ledger before removing this order.'));
    }
    charge = legacy[0]!;
  }
  // A manually reversed charge must never be reversed again. Link it for future audit.
  const alreadyReversed = Boolean(charge.reversedAt);
  await KhataEntry.updateOne({ _id: charge._id }, { $set: { orderId, reversedAt: charge.reversedAt ?? at } }, { session });
  // Cancellation already applies its own reversal, even on older data whose original charge was not marked.
  return alreadyReversed || order.status === 'cancelled' ? 0 : charge.amount;
}
