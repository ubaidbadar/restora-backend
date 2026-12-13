import Order from '../models/order';
import randomToken from '../utils/random_token';

/** Backfill old orders in bounded batches, without changing order totals or their business timestamps. */
export default async function upgradeInvoiceCodes() {
  for (;;) {
    const orders = await Order.collection.find({ verificationCode: { $exists: false } }, { projection: { _id: 1 } }).limit(500).toArray();
    if (!orders.length) return;
    await Order.collection.bulkWrite(orders.map(order => ({
      updateOne: {
        filter: { _id: order._id, verificationCode: { $exists: false } },
        update: { $set: { verificationCode: randomToken(16) } },
      },
    })), { ordered: false });
  }
}
