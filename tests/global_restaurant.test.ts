import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { dayIn } from '@shared/clock';
import { app } from '../index';

// Restaurants outside Pakistan through the real API: their money, tax, clock, phone numbers and words.

let mongod: MongoMemoryServer;
beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  if (mongoose.connection.readyState === 0) await mongoose.connect(mongod.getUri());
});
afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

type Json = Record<string, any>;

async function open(email: string, place: Json) {
  const signed = await app.request('/api/v1/auth/sign-up/email', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, name: 'Owner', password: 'StrongPassword123!' }),
  });
  const cookie = signed.headers.get('set-cookie') || '';
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(`/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Json };
  };
  const made = await api('POST', '/onboarding', { name: 'Olive', branchName: 'Main', ...place });
  expect(made.status).toBe(201);
  const category = await api('POST', '/menu/categories', { name: 'Mains' });
  const dish = await api('POST', '/menu/items', { categoryId: category.body._id, name: 'Margherita', sizes: [{ price: 12.5 }] });
  const order = (extra: Json = {}) => api('POST', '/orders', { type: 'takeaway', items: [{ itemId: dish.body._id, qty: 2, addonIds: [] }], ...extra });
  return { api, me: made.body.me as Json, order, dishId: dish.body._id as string };
}

describe('a restaurant in London', () => {
  let london: Awaited<ReturnType<typeof open>>;
  beforeAll(async () => {
    london = await open('london@test.com', { country: 'GB' });
  });

  it('starts with British settings and no Pakistani tax', () => {
    const { settings } = london.me.workplace;
    expect([settings.country, settings.timeZone, settings.pricesIncludeTax]).toEqual(['GB', 'Europe/London', true]);
    expect(settings.taxByPaymentMethod).toMatchObject({ cash: 0, card: 0, wallet: 0 });
    expect(settings.whatsappTemplates.winback).not.toContain('karahi');
  });

  it('charges the menu price and shows the VAT in it', async () => {
    await london.api('PATCH', '/settings', { taxByPaymentMethod: { cash: 20, card: 20, wallet: 20, bank: 20 } });
    const placed = await london.order();
    expect([placed.body.total, placed.body.taxIncluded]).toEqual([25, true]);
    const paid = await london.api('POST', `/orders/${placed.body._id}/payment`, { paymentMethod: 'wallet' });
    expect([paid.status, paid.body.total, paid.body.tax, paid.body.paymentMethod]).toEqual([200, 25, 4.17, 'wallet']);
  });

  it('keeps an order as it was taken when the setting changes later', async () => {
    const placed = await london.order();
    await london.api('PATCH', '/settings', { pricesIncludeTax: false });
    const paid = await london.api('POST', `/orders/${placed.body._id}/payment`, { paymentMethod: 'cash' });
    expect(paid.body.total).toBe(25);
    const later = await london.order({ paymentStatus: 'paid', paymentMethod: 'cash' });
    expect([later.body.tax, later.body.total]).toEqual([5, 30]);
    await london.api('PATCH', '/settings', { pricesIncludeTax: true });
  });

  it('saves British phone numbers and runs a tab to the penny', async () => {
    const guest = await london.api('POST', '/customers', { name: 'Elena', phone: '07400 123456' });
    expect(guest.body.phone).toBe('+447400123456');
    expect((await london.api('GET', '/customers?q=07400 123')).body).toHaveLength(1);
    const wrong = await london.api('POST', '/customers', { name: 'X', phone: '12' });
    expect(JSON.stringify(wrong.body)).toContain('07400 123456');

    for (const discount of [24.9, 24.8]) await london.order({ customerId: guest.body._id, paymentStatus: 'khata', paymentMethod: 'cash', discount });
    const owed = (await london.api('GET', `/customers/${guest.body._id}`)).body;
    expect(owed.khataBalance).toBe(0.3);
    const settled = await london.api('POST', `/customers/${guest.body._id}/khata`, { type: 'payment', amount: 0.3 });
    expect(settled.body.customer.khataBalance).toBe(0);
  });

  it('splits a bill in pence and refuses less than a penny', async () => {
    const placed = await london.order();
    const split = (first: number, second: number) => london.api('POST', `/orders/${placed.body._id}/payment`, {
      paymentMethod: 'split', paymentRequestId: crypto.randomUUID(), payments: [{ method: 'cash', amount: first }, { method: 'card', amount: second }],
    });
    expect((await split(10.005, 14.995)).status).toBe(400);
    expect((await split(10.1, 14)).status).toBe(409);
    expect((await split(10.1, 14.9)).status).toBe(200);
  });

  it('says tab, not khata', async () => {
    const refused = await london.order({ paymentStatus: 'khata', paymentMethod: 'cash', newName: 'Walk-in' });
    expect(JSON.stringify(refused.body)).toContain('Tab needs a saved customer');
  });

  it('cannot change country once it has orders, as the amounts are in pounds', async () => {
    const refused = await london.api('PATCH', '/settings', { country: 'US' });
    expect([refused.status, refused.body.message]).toEqual([409, expect.stringContaining('GBP')]);
    expect((await london.api('PATCH', '/settings', { country: 'GB', restaurantName: 'Olive' })).status).toBe(200);
  });
});

describe('a restaurant far from Karachi', () => {
  it('counts its days on its own clock', async () => {
    const honolulu = await open('honolulu@test.com', { country: 'US', timeZone: 'Pacific/Honolulu' });
    const placed = await honolulu.order();
    expect(placed.body.dayKey).toBe(dayIn('Pacific/Honolulu'));
    expect([placed.body.taxIncluded, placed.body.total]).toEqual([false, 25]);
    expect((await honolulu.api('GET', '/dashboard')).body).toMatchObject({ stats: { orderCount: 1, sales: 25, notCollected: 25 } });

    const booking = { name: 'Dan', phone: '(808) 555-0123', partySize: 2, dateTime: '2026-07-02T05:00:00.000Z' };
    await honolulu.api('POST', '/reservations', booking);
    expect((await honolulu.api('GET', '/reservations?date=2026-07-01')).body).toHaveLength(1);
    expect((await honolulu.api('GET', '/reservations?date=2026-07-02')).body).toHaveLength(0);
  });

  it('can be moved before its first order, which starts its tax and clock again', async () => {
    const moved = await open('moved@test.com', {});
    expect(moved.me.workplace.settings).toMatchObject({ country: 'PK', timeZone: 'Asia/Karachi', pricesIncludeTax: false, taxByPaymentMethod: { cash: 16, card: 5 } });
    const saved = await moved.api('PATCH', '/settings', { country: 'AE' });
    expect(saved.body).toMatchObject({ country: 'AE', timeZone: 'Asia/Dubai', pricesIncludeTax: true, taxByPaymentMethod: { cash: 0, card: 0 } });
    expect((await moved.api('PATCH', '/settings', { country: 'Mars' })).status).toBe(400);
    expect((await moved.api('PATCH', '/settings', { timeZone: 'Mars/Base' })).status).toBe(400);
  });
});

it('the guest page of a table knows the currency and takes local numbers', async () => {
  const dubai = await open('dubai@test.com', { country: 'AE' });
  const table = await dubai.api('POST', '/tables', { name: 'T1', seats: 4 });
  const code = table.body.qrCode as string;
  const menu = await (await app.request(`/api/v1/public/t/${code}`)).json() as Json;
  expect(menu.market).toEqual({ country: 'AE', currency: 'AED', decimals: 2, sign: 'AED', samplePhone: '050 123 4567', hour12: true, taxIncluded: true });
  const optIn = (phone: string) => app.request(`/api/v1/public/t/${code}/opt-in`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Omar', phone, consent: true }) });
  expect((await optIn('050 123 4567')).status).toBe(200);
  expect((await optIn('nope')).status).toBe(400);
  expect((await dubai.api('GET', '/customers')).body[0].phone).toBe('+971501234567');
});

