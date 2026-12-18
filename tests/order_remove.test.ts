import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { app } from '../index';
import Order from '../src/models/order';
import Customer from '../src/models/customer';
import KhataEntry from '../src/models/khata_entry';
import AuditEntry from '../src/models/audit_entry';
import Role from '../src/models/role';
import PrintJob from '../src/models/print_job';
import dayKey from '../src/utils/day_key';
import type { IOrder } from '../src/models/order';

let replSet: MongoMemoryReplSet;
beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
  await Promise.all([Order.init(), Customer.init(), KhataEntry.init(), AuditEntry.init(), PrintJob.init()]);
});
afterAll(async () => {
  await mongoose.disconnect();
  await replSet.stop();
});

async function signup(email: string) {
  const response = await app.request('/api/auth/sign-up/email', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, name: 'Removal Test', password: 'StrongPassword123!' }),
  });
  expect(response.status).toBe(200);
  return { Cookie: response.headers.get('set-cookie') ?? '', 'Content-Type': 'application/json' };
}
const call = (headers: Record<string, string>, method: string, path: string, body?: unknown) =>
  app.request('/api/v1' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });

async function onboard(email: string) {
  const headers = await signup(email);
  const res = await call(headers, 'POST', '/onboarding', { name: 'Removal Grill', branchName: 'Main', city: 'Karachi' });
  expect(res.status).toBe(201);
  const data = await res.json() as { restaurantId: string; branch: { _id: string } };
  return { headers, restaurantId: data.restaurantId, branchId: data.branch._id };
}
const remove = (headers: Record<string, string>, ids: string[], reason = 'Duplicate entry') =>
  call(headers, 'POST', '/orders/remove', { ids, reason });

describe('Permanent order removal', () => {
  it('checks permissions and branch scope, reverses only linked amounts, and is idempotent', async () => {
    const a = await onboard('owner@remove.test');
    const b = await onboard('other@remove.test');
    const customer = await Customer.create({
      restaurantId: a.restaurantId, name: 'Customer', phone: '+923001234567',
      orderCount: 3, totalSpent: 300, khataBalance: 60,
    });
    const customerId = String(customer._id);
    const base = { restaurantId: a.restaurantId, branchId: a.branchId, customerId, type: 'takeaway' as const,
      status: 'completed' as const, dayKey: dayKey(), total: 100, subtotal: 100,
      items: [{ itemId: 'dish', name: 'Tea', qty: 1, price: 100 }] };
    const saved = (values: Partial<IOrder>) => Order.create({ ...base, ...values });
    const paid = await saved({ dailyToken: 1, paymentStatus: 'paid', paymentMethod: 'cash', clientId: crypto.randomUUID() });
    const split = await saved({ dailyToken: 2, paymentStatus: 'khata',
      payments: [{ method: 'cash', amount: 40 }, { method: 'khata', amount: 60 }] });
    const retained = await saved({ dailyToken: 3, paymentStatus: 'paid', paymentMethod: 'card' });
    const cancelled = await saved({ dailyToken: 4, status: 'cancelled', paymentStatus: 'paid' });
    const foreign = await saved({ restaurantId: b.restaurantId, branchId: b.branchId, dailyToken: 1, paymentStatus: 'unpaid' });
    const otherBranch = await saved({ branchId: String(new mongoose.Types.ObjectId()), dailyToken: 1, paymentStatus: 'unpaid' });
    const entry = await KhataEntry.create({ restaurantId: a.restaurantId, customerId, type: 'order',
      amount: 60, orderId: String(split._id), orderToken: 2, balanceAfter: 60 });
    const ids = [paid, split, cancelled].map(order => String(order._id));
    expect((await remove(a.headers, ids)).status).toBe(403);
    expect((await call(a.headers, 'PATCH', '/settings', { orderActions: { removeOrders: true } })).status).toBe(200);

    const manager = await Role.findOne({ restaurantId: a.restaurantId, key: 'manager' });
    expect(manager?.permissions).not.toContain('orders:delete');
    const res = await call(a.headers, 'POST', '/invitations', { channel: 'email', email: 'manager@remove.test',
      roleIds: [String(manager!._id)], branchScope: 'all' });
    expect(res.status).toBe(201);
    const invitation = await res.json() as { inviteUrl: string };
    const staff = await signup('manager@remove.test');
    expect((await call(staff, 'POST', '/invitations/accept/' + invitation.inviteUrl.split('/invite/')[1])).status).toBe(200);
    expect((await remove(staff, ids)).status).toBe(403);
    expect((await call(a.headers, 'PATCH', '/roles/' + manager!._id, { permissions: [...manager!.permissions, 'orders:delete'] })).status).toBe(200);
    expect((await remove(staff, [String(foreign._id)])).status).toBe(404);
    expect((await remove(a.headers, [...ids, String(foreign._id)])).status).toBe(404);
    expect((await remove(a.headers, [...ids, String(otherBranch._id)])).status).toBe(404);
    expect((await remove(a.headers, ids, ' ')).status).toBe(400);
    expect(await Order.countDocuments({ restaurantId: a.restaurantId, removedAt: { $exists: true } })).toBe(0);

    const response = await remove(staff, [...ids, ids[0]!]);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ids, removedCount: 3 });
    const repeat = await remove(a.headers, ids);
    expect(await repeat.json()).toMatchObject({ removedCount: 0 });
    const updated = await Customer.findById(customerId);
    expect(updated?.khataBalance).toBe(0);
    expect(updated?.orderCount).toBe(1);
    expect(updated?.totalSpent).toBe(100);
    expect(updated?.lastOrder?.total).toBe(100);
    expect((await KhataEntry.findById(entry._id))?.reversedAt).toBeTruthy();
    expect(await KhataEntry.find({ customerId, type: 'reversal' }).lean()).toMatchObject([{ amount: -60, orderId: String(split._id) }]);
    expect(await AuditEntry.countDocuments({ restaurantId: a.restaurantId, action: 'order.removed' })).toBe(3);

    const normal = await (await call(a.headers, 'GET', '/orders')).json() as { _id: string }[];
    expect(normal.map(row => row._id)).toEqual([String(retained._id)]);
    const history = await (await call(a.headers, 'GET', '/orders/history')).json() as { summary: { count: number; sales: number } };
    expect(history.summary).toMatchObject({ count: 1, sales: 100 });
    expect((await call(a.headers, 'GET', '/orders/' + ids[0])).status).toBe(404);
    expect((await call(a.headers, 'POST', '/orders/' + ids[1] + '/cancel')).status).toBe(404);
    const delta = await (await call(a.headers, 'GET', '/orders?includeRemoved=true&since=2000-01-01T00:00:00.000Z')).json() as { removedAt?: string }[];
    expect(delta.filter(order => order.removedAt)).toHaveLength(3);
    const tombstone = await Order.findById(paid._id);
    expect(tombstone?.status).toBe('cancelled');
    expect(tombstone?.verificationCode).toBe(paid.verificationCode);
    expect(tombstone?.clientId).toBe(paid.clientId);
  }, 30_000);

  it('rolls back the whole batch when a khata charge cannot be identified', async () => {
    const a = await onboard('ambiguous@remove.test');
    expect((await call(a.headers, 'PATCH', '/settings', { orderActions: { removeOrders: true } })).status).toBe(200);
    const customer = await Customer.create({ restaurantId: a.restaurantId, name: 'Customer',
      phone: '+923001234567', orderCount: 1, totalSpent: 100, khataBalance: 100 });
    const base = { restaurantId: a.restaurantId, branchId: a.branchId, customerId: String(customer._id),
      type: 'takeaway' as const, status: 'completed' as const, dayKey: dayKey(), total: 100, subtotal: 100 };
    const unpaid = await Order.create({ ...base, dailyToken: 1, paymentStatus: 'unpaid' });
    const missing = await Order.create({ ...base, dailyToken: 2, paymentStatus: 'khata' });
    expect((await remove(a.headers, [String(unpaid._id), String(missing._id)])).status).toBe(409);
    expect(await Order.countDocuments({ restaurantId: a.restaurantId, removedAt: { $exists: true } })).toBe(0);
    expect(await AuditEntry.countDocuments({ restaurantId: a.restaurantId, action: 'order.removed' })).toBe(0);
    expect((await Customer.findById(customer._id))?.khataBalance).toBe(100);
  }, 30_000);
  it('does not reverse an already manually reversed charge or allow overlapping removals to debit twice', async () => {
    const a = await onboard('reversed@remove.test');
    expect((await call(a.headers, 'PATCH', '/settings', { orderActions: { removeOrders: true } })).status).toBe(200);
    const customer = await Customer.create({ restaurantId: a.restaurantId, name: 'Customer',
      phone: '+923001234567', orderCount: 1, totalSpent: 100, khataBalance: 0 });
    const order = await Order.create({ restaurantId: a.restaurantId, branchId: a.branchId, customerId: String(customer._id),
      type: 'takeaway', status: 'completed', dayKey: dayKey(), total: 100, subtotal: 100, dailyToken: 1, paymentStatus: 'khata' });
    const id = String(order._id);
    await KhataEntry.create({ restaurantId: a.restaurantId, customerId: String(customer._id),
      type: 'order', amount: 100, orderId: id, orderToken: 1, balanceAfter: 100, reversedAt: new Date().toISOString() });
    await KhataEntry.create({ restaurantId: a.restaurantId, customerId: String(customer._id),
      type: 'reversal', amount: -100, orderId: id, orderToken: 1, balanceAfter: 0 });
    const results = await Promise.all([remove(a.headers, [id]), remove(a.headers, [id])]);
    expect(results.map(response => response.status)).toEqual([200, 200]);
    const bodies = await Promise.all(results.map(response => response.json() as Promise<{ removedCount: number }>));
    expect(bodies.reduce((sum, body) => sum + body.removedCount, 0)).toBe(1);
    expect(await KhataEntry.countDocuments({ orderId: id, type: 'reversal' })).toBe(1);
    const updated = await Customer.findById(customer._id);
    expect(updated?.khataBalance).toBe(0);
    expect(updated?.orderCount).toBe(0);
    expect(updated?.totalSpent).toBe(0);
    expect(await AuditEntry.countDocuments({ restaurantId: a.restaurantId, action: 'order.removed' })).toBe(1);
  }, 30_000);

});
