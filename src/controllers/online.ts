import { createHash, randomUUID } from 'node:crypto';
import type { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { streamSSE } from 'hono/streaming';
import type { z } from 'zod';
import { runWithTenant, runWithoutTenant } from '../middlewares/tenant_context';
import Branch from '../models/branch';
import DailyCounter from '../models/daily_counter';
import Order, { type IOrder } from '../models/order';
import Restaurant from '../models/restaurant';
import onOrderEvent from '../services/order_events';
import notifyStaff from '../services/push';
import calcTotals from '../utils/calc_totals';
import dayKey from '../utils/day_key';
import httpError from '../utils/http_error';
import runInTransaction from '../utils/transaction';
import type { Workplace } from '../utils/workplace';
import type { onlineOrder, onlineSettings } from '../validations/online';
import { priceItems } from './order';
import { loadMenu, toPublicTableOrder } from './public_menu';

const open = { isActive: true, archivedAt: { $exists: false } };

async function current(c: Context) {
  const { branch } = c.get('workplace') as Workplace;
  const found = branch && await Branch.findOne({ _id: branch._id, ...open });
  if (!found) throw httpError(409, 'Select a branch first');
  return found;
}

async function get(c: Context) {
  return c.json({ online: (await current(c)).online ?? null });
}

async function save(c: Context) {
  const branch = await current(c);
  const settings = c.get('validatedJson') as z.infer<typeof onlineSettings>;
  const { restaurant } = c.get('workplace') as Workplace;
  const prefix = [restaurant.name, branch.name].join('-').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48).replace(/^-|-$/g, '');
  // Concurrent first saves cannot silently replace a link already shared with guests.
  const slug = branch.online?.slug ?? (prefix || 'menu') + '-' + randomUUID().slice(0, 12);
  const saved = await Branch.findOneAndUpdate(
    { _id: branch._id, ...open, 'online.slug': branch.online?.slug ?? { $exists: false } },
    { $set: { online: { ...settings, slug } } }, { returnDocument: 'after' }
  );
  if (!saved) throw httpError(409, 'Branch changed. Refresh and try again.');
  return c.json({ online: saved.online });
}

async function resolve(slug: string | undefined) {
  if (!slug || !/^[a-z0-9-]{3,64}$/.test(slug)) return null;
  return runWithoutTenant(async () => {
    const branch = await Branch.findOne({ ...open, 'online.slug': slug });
    if (!branch?.restaurantId || !branch.online || !(branch.online.pickup || branch.online.delivery)) return null;
    const restaurantId = branch.restaurantId;
    if (!await Restaurant.exists({ _id: restaurantId, status: { $ne: 'deleting' } })) return null;
    return { restaurantId, branchId: String(branch._id), online: branch.online, address: branch.address };
  });
}

export async function storefront(slug: string | undefined) {
  const outlet = await resolve(slug);
  if (!outlet) return null;
  const menu = await loadMenu(outlet.restaurantId, outlet.branchId);
  if (typeof menu === 'string') return null;
  return { code: 'order:' + slug, menu, online: { slug: outlet.online.slug, pickup: outlet.online.pickup, delivery: outlet.online.delivery, fee: outlet.online.fee, address: outlet.address } };
}

// The cookie holds a random checkout secret. Even a copy of a POS order only contains its digest.
const key = (slug: string, secret: string) => 'online:' + createHash('sha256').update(slug + ':' + secret).digest('hex');

async function place(c: Context) {
  const outlet = await resolve(c.req.param('slug'));
  if (!outlet) throw httpError(404, 'Online ordering is closed');
  const { restaurantId, branchId, online } = outlet;
  const input = c.get('validatedJson') as z.infer<typeof onlineOrder>;
  const clientId = key(online.slug, input.clientId);
  const delivery = input.type === 'delivery';
  const { order, created } = await runWithTenant(restaurantId, async () => {
    const existing = () => Order.findOne({ branchId, clientId });
    const previous = await existing();
    if (previous) return { order: previous, created: false };
    if (!(delivery ? online.delivery : online.pickup)) throw httpError(409, 'This option is unavailable. Refresh the menu.');
    const today = dayKey();
    if (await Order.countDocuments({ branchId, dayKey: today, 'customer.phone': input.phone, status: 'pending' }) >= 3)
      throw httpError(429, 'Please wait for the restaurant to confirm your earlier orders.');
    const items = await priceItems(input.items, branchId);
    if (typeof items === 'string') throw httpError(400, items);
    const deliveryFee = delivery ? online.fee : 0;
    const totals = calcTotals(items, 0, 0, deliveryFee);
    if (totals.total !== input.total) throw httpError(409, 'Prices changed. Clear your cart and reload the menu before ordering.');
    try {
      const order = await runInTransaction(async (session) => {
        const counter = await DailyCounter.findOneAndUpdate(
          { restaurantId, branchId, dayKey: today }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after', session }
        );
        const [saved] = await Order.create([{
          branchId, dayKey: today, dailyToken: counter!.seq, clientId, items, ...totals, deliveryFee,
          type: input.type, status: 'pending', paymentStatus: 'unpaid', takenBy: 'Online order',
          customer: { name: input.name, phone: input.phone }, address: delivery ? input.address : undefined,
        }], { session });
        return saved!;
      });
      return { order, created: true };
    } catch (err) {
      const retry = await existing();
      if (!retry) throw err;
      return { order: retry, created: false };
    }
  });
  if (created) {
    notifyStaff(restaurantId, branchId, 'orders:view', {
      title: 'Online order #' + order.dailyToken, body: delivery ? 'Delivery requested' : 'Pickup requested',
      screen: 'orders', tag: 'order-' + order._id,
    }).catch((err) => console.error('[Push] online order alert failed', err));
  }
  setCookie(c, 'restora_track', input.clientId, {
    path: '/api/v1/public/order/' + online.slug + '/' + order._id + '/stream',
    httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'Strict', maxAge: 86400,
  });
  return c.json(toPublicTableOrder(order), created ? 201 : 200);
}

async function stream(c: Context) {
  const secret = getCookie(c, 'restora_track');
  const { slug, id } = c.req.param();
  if (!secret || !slug || !id || !/^[a-f0-9]{24}$/.test(id)) return c.body(null, 404);
  // Pausing new orders must not strand customers already waiting.
  const query = { _id: id, clientId: key(slug, secret), createdAt: { $gte: new Date(Date.now() - 86400000).toISOString() } };
  const order = await runWithoutTenant(() => Order.findOne(query));
  if (!order?.restaurantId) return c.body(null, 404);
  const restaurantId = order.restaurantId;
  (c.env as { timeout?: (req: Request, seconds: number) => void } | undefined)?.timeout?.(c.req.raw, 0);
  c.header('X-Accel-Buffering', 'no');
  c.header('Cache-Control', 'private, no-store, no-transform');
  return streamSSE(c, async (s) => {
    const send = (data: IOrder) => s.writeSSE({ data: JSON.stringify({ status: data.status, dailyToken: data.dailyToken, total: data.total }) });
    let changed = false;
    const off = onOrderEvent({ restaurantId, branchId: order.branchId, calls: false, send: ({ data }) => {
      if ('items' in data && String(data._id) === id) {
        changed = true;
        void send(data);
      }
    } });
    const ping = setInterval(() => void s.write(': ping\n\n'), 25000);
    const done = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 300000);
      s.onAbort(() => { clearTimeout(timer); resolve(); });
    });
    try {
      const latest = await runWithTenant(restaurantId, () => Order.findOne(query));
      if (latest && !changed) await send(latest);
      await done;
    } finally {
      clearInterval(ping);
      off();
    }
  });
}

// One menu refresh per active branch, shared by all its browsers. This also catches scheduled deals
// and works on standalone MongoDB, where change streams are unavailable.
type Feed = { readers: Set<(json: string) => void>; snapshot?: string; timer?: ReturnType<typeof setTimeout> };
const feeds = new Map<string, Feed>();

async function menuStream(c: Context) {
  const slug = c.req.param('slug');
  if (!slug || !await resolve(slug)) return c.body(null, 404);
  (c.env as { timeout?: (req: Request, seconds: number) => void } | undefined)?.timeout?.(c.req.raw, 0);
  c.header('X-Accel-Buffering', 'no');
  c.header('Cache-Control', 'no-store, no-transform');
  return streamSSE(c, async (s) => {
    const feed: Feed = feeds.get(slug) ?? { readers: new Set() };
    const refresh = async () => {
      try {
        const snapshot = JSON.stringify(await storefront(slug));
        if (snapshot !== feed.snapshot) {
          feed.snapshot = snapshot;
          for (const notify of feed.readers) notify(snapshot);
        }
      } catch (err) {
        console.error('[Menu] Refresh failed', err);
      }
      if (feed.readers.size) feed.timer = setTimeout(refresh, 8000);
    };
    const notify = (data: string) => void s.writeSSE({ data });
    feed.readers.add(notify);
    if (!feeds.has(slug)) {
      feeds.set(slug, feed);
      void refresh();
    } else if (feed.snapshot) notify(feed.snapshot);
    const ping = setInterval(() => void s.write(': ping\n\n'), 25000);
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 300000);
      s.onAbort(() => { clearTimeout(timer); resolve(); });
    });
    clearInterval(ping);
    feed.readers.delete(notify);
    if (!feed.readers.size) {
      clearTimeout(feed.timer);
      feeds.delete(slug);
    }
  });
}

export default { get, save, place, stream, menuStream };
