import mongoose from 'mongoose';
import type { Context } from 'hono';
import type { Workplace } from '../utils/workplace';
import Order, { type IOrder } from '../models/order';
import Customer from '../models/customer';
import AuditEntry from '../models/audit_entry';
import PrintJob from '../models/print_job';
import { auditActor } from '../utils/audit';
import applyKhata from '../utils/khata';
import inWords from '../utils/in_words';
import claimOrderKhataReversal from '../utils/claim_order_khata_reversal';
import httpError from '../utils/http_error';
import isReplicaSet from '../utils/is_replica_set';
import resolveBranchId from '../utils/resolve_branch';
import queuePrintJobs from '../utils/queue_print_jobs';
import printHeader from '../utils/print_header';
import kitchenChanges from '../utils/kitchen_changes';
import type { z } from 'zod';
import type orderRemoveSchema from '@shared/order_remove_schema';
type OrderRemoval = z.infer<typeof orderRemoveSchema>;

/** Void an entire batch, including accounting and audit, or none of it. Never fall back to standalone writes. */
export default async function removeOrders(c: Context) {
  if ((c.get('workplace') as Workplace | undefined)?.settings?.orderActions?.removeOrders !== true) {
    return c.json({ message: 'Order removal is disabled in restaurant settings' }, 403);
  }
  const { ids, reason } = c.get('validatedJson') as OrderRemoval;
  const branchId = await resolveBranchId(c);
  if (!isReplicaSet()) throw httpError(503, 'Order removal requires a transaction-enabled database. No orders were removed.');
  const actor = auditActor(c);
  const at = new Date();
  const session = await mongoose.startSession();
  let removed: IOrder[] = [];
  try {
    removed = await session.withTransaction(async () => {
      const orders = await Order.find({ _id: { $in: ids }, branchId }).session(session);
      if (orders.length !== ids.length) throw httpError(404, 'One or more orders are not in this branch');
      const affectedCustomers = new Set<string>();
      const changed: IOrder[] = [];
      for (const order of orders) {
        if (order.removedAt) continue; // Idempotent retries, including the same order in another batch.
        const id = String(order._id);
        const previous = order.status;
        const updated = await Order.updateOne({ _id: id, branchId, removedAt: { $exists: false } },
          { $set: { removedAt: at, status: 'cancelled' } }, { session });
        if (updated.modifiedCount !== 1) throw httpError(409, 'The order changed. Please try again.');

        // Cancellation already reverses customer totals and khata. Never reverse those twice.
        const counted = previous !== 'cancelled' && order.paymentStatus !== 'unpaid';
        const khata = order.paymentStatus === 'khata'
          ? await claimOrderKhataReversal(order, session, at.toISOString()) : 0;
        let customerAdjusted = false;
        if (order.customerId && order.paymentStatus !== 'unpaid') {
          const customer = await Customer.exists({ _id: order.customerId }).session(session);
          if (customer) affectedCustomers.add(order.customerId);
          if (khata) {
            if (!customer) throw httpError(409, inWords('The linked khata customer is missing. No orders were removed.'));
            await applyKhata({ customerId: order.customerId, delta: -khata, type: 'reversal',
              orderId: id, orderToken: order.dailyToken, note: `Order #${order.dailyToken} removed`,
              byName: actor.name, session, alsoInc: { orderCount: -1, totalSpent: -order.total } });
            customerAdjusted = true;
          } else if (counted && customer) {
            await Customer.updateOne({ _id: order.customerId },
              { $inc: { orderCount: -1, totalSpent: -order.total } }, { session });
            customerAdjusted = true;
          }
        }
        await AuditEntry.create([{
          action: 'order.removed', actor,
          target: { type: 'order', id, label: `#${order.dailyToken}` },
          changes: { before: {
            branchId, status: previous, dayKey: order.dayKey, customerId: order.customerId,
            paymentStatus: order.paymentStatus, paymentMethod: order.paymentMethod,
            payments: order.payments, total: order.total,
          }, after: { reason, removedAt: at.toISOString(), khataReversed: khata,
            salesRemoved: previous === 'cancelled' || previous === 'pending' ? 0 : order.total,
            customerAdjusted, refundIssued: false } },
          at: at.toISOString(),
        }], { session });
        // Suppress unprinted original jobs (an already submitted physical print cannot be recalled).
        await PrintJob.updateMany({ orderId: id, branchId, status: 'pending', orderKey: { $not: /~(?:cancel|remove)$/ } }, {
          $set: { status: 'failed', error: 'Order permanently removed' },
        }, { session });
        changed.push(order.toObject());
      }
      // Do not leave "repeat last order" pointing at an order that no longer exists.
      for (const customerId of affectedCustomers) {
        const last = await Order.findOne({ customerId, removedAt: { $exists: false },
          status: { $ne: 'cancelled' }, paymentStatus: { $in: ['paid', 'khata'] } })
          .sort({ createdAt: -1, _id: -1 }).session(session);
        await Customer.updateOne({ _id: customerId }, last ? {
          $set: { lastOrderAt: new Date(last.createdAt!).toISOString(), lastOrder: {
            items: last.items, type: last.type, paymentMethod: last.paymentMethod,
            total: last.total, area: last.area, address: last.address,
          } },
        } : { $unset: { lastOrderAt: '', lastOrder: '' } }, { session });
      }
      return changed;
    });
  } finally {
    await session.endSession();
  }
  // Only notify kitchens after a committed batch; a printer error must not redo the accounting.
  for (const order of removed) {
    if (!['new', 'preparing', 'ready'].includes(order.status)) continue;
    await queuePrintJobs({ ...order, status: 'cancelled', removedAt: at }, 'kitchen', printHeader(c), true,
      { items: kitchenChanges(order.items, []), label: 'CANCELLED', key: 'remove' })
      .catch(error => console.error('[Print] Queueing removed order slip failed:', error));
  }
  return c.json({ ids, removedCount: removed.length });
}
