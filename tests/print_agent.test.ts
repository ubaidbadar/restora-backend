import PrintAgent from '../src/models/print_agent';
import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { app } from '../index';

type Json = any;

let mongod: MongoMemoryServer;
let headers: Record<string, string>;
let branchId: string;
let food: Json;
let drinks: Json;
let karahi: Json;
let naan: Json;
let coke: Json;
let agent: Json;
let token: string;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  if (mongoose.connection.readyState === 0) await mongoose.connect(mongod.getUri());

  const signup = await app.request('/api/auth/sign-up/email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'print@restaurant.com', name: 'Print Owner', password: 'StrongPassword123!' }),
  });
  const cookie = signup.headers.get('set-cookie') || '';
  const onboard = await app.request('/api/v1/onboarding', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ name: 'Print House', branchName: 'Gulberg', city: 'Lahore' }),
  });
  const { restaurantId } = (await onboard.json()) as Json;
  headers = { 'Content-Type': 'application/json', Cookie: cookie, 'x-restaurant-id': restaurantId };
  branchId = ((await (await app.request('/api/v1/branches', { headers })).json()) as Json[])[0]._id;
  food = (await post('/api/v1/menu/categories', { name: 'Mains' })).body;
  drinks = (await post('/api/v1/menu/categories', { name: 'Drinks' })).body;
  karahi = (await post('/api/v1/menu/items', { categoryId: food._id, name: 'Chicken Karahi', sizes: [{ price: 1400 }] })).body;
  naan = (await post('/api/v1/menu/items', { categoryId: food._id, name: 'Roghni Naan', sizes: [{ price: 80 }] })).body;
  coke = (await post('/api/v1/menu/items', { categoryId: drinks._id, name: 'Coke', sizes: [{ price: 120 }] })).body;
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

async function post(path: string, body: unknown, method = 'POST', extra: Record<string, string> = {}) {
  const res = await app.request(path, { method, headers: { ...headers, ...extra }, body: JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as Json };
}

const agentGet = async (path: string) => {
  const res = await app.request(`/api/v1/print-agent${path}`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: res.status, body: (await res.json()) as Json };
};
const placeOrder = (items: unknown[], extra: Record<string, unknown> = {}) => post('/api/v1/orders', { branchId, type: 'takeaway', paymentStatus: 'unpaid', items, ...extra });

describe('Print agents', () => {
  it('adds a PC with a pairing code, and refuses a stranger', async () => {
    const res = await post('/api/v1/print-agents', { name: 'Counter PC', client: 'desktop' });
    expect(res.status).toBe(201);
    agent = res.body;
    expect(agent.pairing.code).toMatch(/^\d{6}$/);
    const remaining = Date.parse(agent.pairing.expiresAt) - Date.now();
    expect(remaining).toBeGreaterThan(9 * 60_000);
    expect(remaining).toBeLessThanOrEqual(10 * 60_000);
    expect(agent.printers).toEqual([]);
    expect(agent.tokenLookup).toBeUndefined();

    const noSignIn = await app.request('/api/v1/print-agents');
    expect(noSignIn.status).toBe(401);
  });

  it('pairs with the code once, and the answer holds the token only then', async () => {
    const wrong = await post('/api/v1/print-agent/pair', { code: '000000', printers: [] }, 'POST', { Cookie: '' });
    expect(wrong.status).toBe(400);

    const legacyAttempt = await post('/api/v1/print-agent/pair', { code: agent.pairing.code, printers: [] }, 'POST', { Cookie: '' });
    expect(legacyAttempt.status).toBe(400);
    const paired = await post('/api/v1/print-agent/pair', { code: agent.pairing.code, client: 'desktop', version: '0.1.0', printers: ['EPSON TM-T20', 'Kitchen Star'] }, 'POST', { Cookie: '' });
    expect(paired.status).toBe(200);
    token = paired.body.token;
    expect(token.length).toBeGreaterThan(30);
    expect(paired.body.agent.name).toBe('Counter PC');
    expect(paired.body.printers.map((p: Json) => p.systemName)).toEqual(['EPSON TM-T20', 'Kitchen Star']);

    const again = await post('/api/v1/print-agent/pair', { code: agent.pairing.code, printers: [] }, 'POST', { Cookie: '' });
    expect(again.status).toBe(400);

    const list = (await (await app.request('/api/v1/print-agents', { headers })).json()) as Json[];
    expect(list[0].pairing).toBeNull();
    expect(list[0].version).toBe('0.1.0');
    expect(list[0].lastSeenAt).toBeTruthy();
    expect(list[0].printers.map((p: Json) => [p.systemName, p.prints, p.present])).toEqual([['EPSON TM-T20', [], true], ['Kitchen Star', [], true]]);
    expect(JSON.stringify(list[0])).not.toContain(token);
  });

  it('labels the printers; a bar printer takes only the drinks', async () => {
    const receipt = await post(`/api/v1/print-agents/${agent._id}/printers/${encodeURIComponent('EPSON TM-T20')}`, { label: 'Counter', prints: ['receipt'], categoryIds: [], width: 48, copies: 1 }, 'PATCH');
    expect(receipt.status).toBe(200);
    const kitchen = await post(`/api/v1/print-agents/${agent._id}/printers/${encodeURIComponent('Kitchen Star')}`, { label: 'Kitchen', prints: ['kitchen'], categoryIds: [food._id], width: 32, copies: 2 }, 'PATCH');
    expect(kitchen.body.printers[1]).toMatchObject({ label: 'Kitchen', categoryIds: [food._id], width: 32, copies: 2 });

    const saved = await post('/api/v1/settings', { kitchen: { layout: 'lite' } }, 'PATCH');
    expect(saved.status).toBe(200);
    expect(saved.body.kitchen).toMatchObject({ layout: 'lite' });
    const sample = (await placeOrder([{ itemId: karahi._id, qty: 1 }])).body;
    const sampleJob = (await agentGet('/jobs')).body.find((job: Json) => job.order._id === sample._id && job.kind === 'kitchen');
    expect(sampleJob.header.kitchenLayout).toBe('lite');
    await app.request(`/api/v1/print-agent/jobs/${sampleJob._id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ status: 'printed' }) });

    const missing = await post(`/api/v1/print-agents/${agent._id}/printers/Nope`, { label: 'X', prints: [], categoryIds: [], width: 48, copies: 1 }, 'PATCH');
    expect(missing.status).toBe(404);
  });

  it('does not send new jobs to a configured legacy PC agent', async () => {
    const legacy = (await post('/api/v1/print-agents', { name: 'Old PC' })).body;
    const paired = (await post('/api/v1/print-agent/pair', { code: legacy.pairing.code, printers: ['Old Printer'] }, 'POST', { Cookie: '' })).body;
    await post(`/api/v1/print-agents/${legacy._id}/printers/Old%20Printer`, { label: 'Old printer', prints: ['receipt'], categoryIds: [], width: 48, copies: 1 }, 'PATCH');
    // This order contains only drinks: no kitchen job; only the desktop receipt should be queued.
    const order = (await placeOrder([{ itemId: coke._id, qty: 1 }])).body;
    const queued = await post('/api/v1/print-jobs', { orderId: order._id, kind: 'receipt' });
    expect(queued.body.queued).toBe(1);
    const oldJobs = await app.request('/api/v1/print-agent/jobs', { headers: { Authorization: `Bearer ${paired.token}` } });
    expect(await oldJobs.json()).toEqual([]);
    const jobs = (await agentGet('/jobs')).body;
    expect(jobs).toHaveLength(1);
    await app.request(`/api/v1/print-agent/jobs/${jobs[0]._id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ status: 'printed' }) });
    const result = await app.request('/api/v1/print-jobs/status?ids=' + queued.body.jobIds.join(','), { headers });
    expect(await result.json()).toEqual({ status: 'submitted' });
    await post(`/api/v1/print-agents/${legacy._id}`, {}, 'DELETE');
  });

  it('queues a kitchen slip with only the printer\'s dishes when an order is taken', async () => {
    const res = await placeOrder([{ itemId: karahi._id, qty: 1 }, { itemId: coke._id, qty: 2 }]);
    expect(res.status).toBe(201);

    const jobs = await agentGet('/jobs');
    expect(jobs.status).toBe(200);
    expect(jobs.body).toHaveLength(1);
    const job = jobs.body[0];
    expect(job).toMatchObject({ printer: 'Kitchen Star', kind: 'kitchen', width: 32, copies: 2, orderKey: res.body._id });
    expect(job.order.items.map((item: Json) => item.name)).toEqual(['Chicken Karahi']);
  });

  it('queues nothing twice for an order sent twice, and a drinks-only order makes no kitchen slip', async () => {
    const clientId = 'offline-order-0001';
    const first = await placeOrder([{ itemId: karahi._id, qty: 1 }], { clientId });
    const second = await placeOrder([{ itemId: karahi._id, qty: 1 }], { clientId });
    expect(second.body._id).toBe(first.body._id);
    const jobs = await agentGet('/jobs');
    expect(jobs.body.filter((j: Json) => j.orderKey === clientId)).toHaveLength(1);

    await placeOrder([{ itemId: coke._id, qty: 1 }]);
    expect((await agentGet('/jobs')).body).toHaveLength(2);
  });

  it('reprints a receipt on request, and says when no printer is set up', async () => {
    const order = (await placeOrder([{ itemId: coke._id, qty: 1 }])).body;
    await PrintAgent.updateOne({ _id: agent._id }, { $set: { lastSeenAt: new Date(Date.now() - 120_000).toISOString() } });
    expect((await post('/api/v1/print-jobs', { orderId: order._id, kind: 'receipt' })).status).toBe(409);
    await agentGet('/jobs');
    const queued = await post('/api/v1/print-jobs', { orderId: order._id, kind: 'receipt' });
    expect(queued.status).toBe(201);
    const check = await app.request('/api/v1/print-jobs/status?ids=' + queued.body.jobIds.join(','), { headers });
    expect(await check.json()).toEqual({ status: 'pending' });
    const again = await post('/api/v1/print-jobs', { orderId: order._id, kind: 'receipt', layout: 'professional' });
    expect(again.body.queued).toBe(1);

    const jobs = (await agentGet('/jobs')).body.filter((j: Json) => j.kind === 'receipt');
    expect(jobs).toHaveLength(2);
    expect(jobs.some((j: Json) => j.header.layout === 'professional')).toBe(true);
    expect(jobs[0].header.restaurant).toBe('Print House');
    // The agent prints a slip once per key, so each reprint has its own.
    expect(new Set(jobs.map((j: Json) => j.orderKey)).size).toBe(2);
    expect(jobs.every((j: Json) => j.orderKey.startsWith(`${order._id}~`))).toBe(true);

    await post(`/api/v1/print-agents/${agent._id}/printers/${encodeURIComponent('EPSON TM-T20')}`, { label: 'Counter', prints: [], categoryIds: [], width: 48, copies: 1 }, 'PATCH');
    const none = await post('/api/v1/print-jobs', { orderId: order._id, kind: 'receipt' });
    expect(none.status).toBe(409);
  });

  it('prints only what changed for the kitchen when an order is edited, and CANCEL when it is cancelled', async () => {
    const daal = (await post('/api/v1/menu/items', { categoryId: food._id, name: 'Daal', sizes: [{ price: 500 }] })).body;
    const order = (await placeOrder([{ itemId: karahi._id, qty: 2 }, { itemId: coke._id, qty: 1 }, { itemId: naan._id, qty: 2 }])).body;
    const sizeOf = (itemId: string) => order.items.find((item: Json) => item.itemId === itemId)?.sizeId;
    const kitchenSlips = async () => (await agentGet('/jobs')).body.filter((j: Json) => j.kind === 'kitchen' && j.order._id === order._id);
    expect(await kitchenSlips()).toHaveLength(1);

    const edited = await post(`/api/v1/orders/${order._id}`, { type: 'takeaway', items: [{ itemId: karahi._id, sizeId: sizeOf(karahi._id), qty: 1 }, { itemId: daal._id, qty: 2 }, { itemId: naan._id, sizeId: sizeOf(naan._id), qty: 2 }] }, 'PUT');
    expect(edited.status).toBe(200);
    const [, changed] = await kitchenSlips();
    expect(changed.order.dailyToken).toBe(`${order.dailyToken} CHANGED`);
    expect(changed.orderKey).not.toBe(order._id);
    // The Coke left too, but this printer only makes the mains.
    expect(changed.order.items.map((item: Json) => `${item.qty}x ${item.name}`)).toEqual(['2x CANCEL Chicken Karahi', '1x NEW Chicken Karahi', '2x NEW Daal', '2x ALREADY SENT Roghni Naan']);

    // Only the customer changed: nothing for the kitchen.
    await post(`/api/v1/orders/${order._id}`, { type: 'takeaway', items: edited.body.items.map((item: Json) => ({ itemId: item.itemId, sizeId: item.sizeId, qty: item.qty })), discount: 0 }, 'PUT');
    expect(await kitchenSlips()).toHaveLength(2);

    // A receipt of the changed order says so.
    await post(`/api/v1/print-agents/${agent._id}/printers/${encodeURIComponent('EPSON TM-T20')}`, { label: 'Counter', prints: ['receipt'], categoryIds: [], width: 48, copies: 1 }, 'PATCH');
    expect((await post('/api/v1/print-jobs', { orderId: order._id, kind: 'receipt' })).status).toBe(201);
    const receipt = (await agentGet('/jobs')).body.find((j: Json) => j.kind === 'receipt' && j.order._id === order._id);
    expect(receipt.order.dailyToken).toBe(`${order.dailyToken} UPDATED`);
    await post(`/api/v1/print-agents/${agent._id}/printers/${encodeURIComponent('EPSON TM-T20')}`, { label: 'Counter', prints: [], categoryIds: [], width: 48, copies: 1 }, 'PATCH');

    const cancelled = await post(`/api/v1/orders/${order._id}/cancel`, { reason: 'customer_left' });
    expect(cancelled.body.status).toBe('cancelled');
    const slips = await kitchenSlips();
    expect(slips).toHaveLength(3);
    expect(slips[2].order.dailyToken).toBe(`${order.dailyToken} CANCELLED`);
    // The agent prints who cancelled it and why.
    expect(slips[2].order.cancellation).toMatchObject({ reason: 'customer_left', byName: 'Print Owner' });
    expect(slips[2].order.items.map((item: Json) => `${item.qty}x ${item.name}`)).toEqual(['1x CANCEL Chicken Karahi', '2x CANCEL Daal', '2x CANCEL Roghni Naan']);

    // The order's history: the edit with each dish's count before and after, then the cancel. Saving it unchanged added nothing.
    const timeline = (await (await app.request(`/api/v1/orders/${order._id}/timeline`, { headers })).json()) as Json[];
    expect(timeline.map((entry) => entry.action)).toEqual(['order.created', 'order.edited', 'order.cancelled']);
    expect(timeline[1].actor).toEqual({ via: 'web', name: 'Print Owner', email: 'print@restaurant.com' });
    expect(timeline[1].changes.after.lines.map((l: Json) => `${l.name} ${l.was}>${l.now}`)).toEqual(['Coke 1>0', 'Chicken Karahi 2>1', 'Daal 0>2']);
    expect(timeline[1].changes.after.total).toBeGreaterThan(0);
    expect(timeline[2].changes.after.reason).toBe('customer_left');

    // Renamed later, they still show as who they are now, with the name they used then: a name can't hide a person.
    expect((await post('/api/v1/account/profile', { name: 'Someone Else' }, 'PATCH')).status).toBe(200);
    const renamed = (await (await app.request(`/api/v1/orders/${order._id}/timeline`, { headers })).json()) as Json[];
    expect(renamed[1].actor).toEqual({ via: 'web', name: 'Someone Else', email: 'print@restaurant.com', was: 'Print Owner' });
    const log = (await (await app.request('/api/v1/audit?action=order.cancelled', { headers })).json()) as Json[];
    expect(log[0].actor).toMatchObject({ name: 'Someone Else', was: 'Print Owner' });
    await post('/api/v1/account/profile', { name: 'Print Owner' }, 'PATCH');
  });

  it('reprints a kitchen slip as REPRINT, with a key of its own', async () => {
    const order = (await placeOrder([{ itemId: karahi._id, qty: 1 }])).body;
    expect((await post('/api/v1/print-jobs', { orderId: order._id, kind: 'kitchen' })).status).toBe(201);
    const slips = (await agentGet('/jobs')).body.filter((j: Json) => j.kind === 'kitchen' && j.order._id === order._id);
    expect(slips.map((j: Json) => j.order.dailyToken)).toEqual([order.dailyToken, `${order.dailyToken} REPRINT`]);
    expect(slips[1].orderKey).not.toBe(slips[0].orderKey);
  });

  it('marks slips printed or failed, and keeps answering when told twice', async () => {
    const [job, other] = (await agentGet('/jobs')).body;
    const printed = await app.request(`/api/v1/print-agent/jobs/${job._id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ status: 'printed' }) });
    expect(printed.status).toBe(200);
    const twice = await app.request(`/api/v1/print-agent/jobs/${job._id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ status: 'printed' }) });
    expect(twice.status).toBe(200);
    await app.request(`/api/v1/print-agent/jobs/${other._id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ status: 'failed', error: 'out of paper' }) });

    const waiting = (await agentGet('/jobs')).body.map((j: Json) => j._id);
    expect(waiting).not.toContain(job._id);
    expect(waiting).not.toContain(other._id);
  });

  it('keeps staff\'s labels when the agent reports its printers again, and marks a missing one', async () => {
    const res = await app.request('/api/v1/print-agent/printers', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ printers: ['Kitchen Star', 'Bar Star'] }) });
    expect(res.status).toBe(200);
    // The answer carries staff's settings for the agent to keep.
    expect(((await res.json()) as Json).printers.map((p: Json) => p.systemName)).toEqual(['Kitchen Star', 'Bar Star', 'EPSON TM-T20']);
    const list = (await (await app.request('/api/v1/print-agents', { headers })).json()) as Json[];
    const byName = Object.fromEntries(list[0].printers.map((p: Json) => [p.systemName, p]));
    expect(byName['Kitchen Star']).toMatchObject({ label: 'Kitchen', present: true });
    expect(byName['Bar Star']).toMatchObject({ label: 'Bar Star', prints: [], present: true });
    expect(byName['EPSON TM-T20'].present).toBe(false);
  });


  it('does not send an unchanged-only update to a station that has no changed dishes', async () => {
    const barAgent = (await post('/api/v1/print-agents', { name: 'Bar PC', client: 'desktop' })).body;
    const paired = (await post('/api/v1/print-agent/pair', {
      code: barAgent.pairing.code, client: 'desktop', version: '0.1.0', printers: ['Bar Station'],
    }, 'POST', { Cookie: '' })).body;
    await post('/api/v1/print-agents/' + barAgent._id + '/printers/' + encodeURIComponent('Bar Station'), {
      label: 'Bar', prints: ['kitchen'], categoryIds: [drinks._id], width: 32, copies: 1,
    }, 'PATCH');
    const barGet = async () => {
      const res = await app.request('/api/v1/print-agent/jobs', { headers: { Authorization: 'Bearer ' + paired.token } });
      return (await res.json()) as Json[];
    };

    const order = (await placeOrder([{ itemId: karahi._id, qty: 1 }, { itemId: coke._id, qty: 1 }])).body;
    const initial = await barGet();
    expect(initial).toHaveLength(1);
    expect(initial[0].order.items.map((line: Json) => line.name)).toEqual(['Coke']);
    await app.request('/api/v1/print-agent/jobs/' + initial[0]._id, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + paired.token },
      body: JSON.stringify({ status: 'printed' }),
    });

    await post('/api/v1/orders/' + order._id, {
      type: 'takeaway',
      items: [
        { itemId: karahi._id, sizeId: order.items.find((line: Json) => line.itemId === karahi._id)?.sizeId, qty: 2 },
        { itemId: coke._id, sizeId: order.items.find((line: Json) => line.itemId === coke._id)?.sizeId, qty: 1 },
      ],
    }, 'PUT');
    expect(await barGet()).toEqual([]);

    const mainJobs = (await agentGet('/jobs')).body.filter((job: Json) => job.order._id === order._id);
    for (const job of mainJobs) {
      await app.request('/api/v1/print-agent/jobs/' + job._id, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ status: 'printed' }),
      });
    }
    await post('/api/v1/print-agents/' + barAgent._id, {}, 'DELETE');
  });

  it('stores additive health and WPP without changing the legacy printers array', async () => {
    const report = {
      printers: ['Kitchen Star', 'Bar Star'],
      printerStatuses: [
        { systemName: 'Kitchen Star', port: 'USB001', state: 'unknown', source: 'spooler', checkedAt: 1890000000 },
        { systemName: 'Bar Star', port: '', state: 'offline', source: 'spooler', checkedAt: 1890000000 },
        { systemName: 'unconfigured', port: 'USB999', state: 'ready', source: 'printer', checkedAt: 1890000000 },
      ],
      wpp: false,
    };
    const res = await app.request('/api/v1/print-agent/printers', {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(report),
    });
    expect(res.status).toBe(200);
    expect(Array.isArray(((await res.json()) as Json).printers)).toBe(true);
    let list = (await (await app.request('/api/v1/print-agents', { headers })).json()) as Json[];
    expect(list[0].wpp).toBe(false);
    expect(list[0].printerStatuses).toHaveLength(2);
    expect(list[0].printerStatuses[0]).toMatchObject({ systemName: 'Kitchen Star', state: 'unknown' });
    expect(list[0].printerStatuses[1]).toMatchObject({ systemName: 'Bar Star', port: '', state: 'offline' });
    // Old installed agents send only string[]; stale health must not survive them.
    const older = await app.request('/api/v1/print-agent/printers', {
      method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ printers: ['Kitchen Star', 'Bar Star'] }),
    });
    expect(older.status).toBe(200);
    list = (await (await app.request('/api/v1/print-agents', { headers })).json()) as Json[];
    expect(list[0].printerStatuses).toHaveLength(0);
    expect(list[0].wpp).toBe('unknown');
    expect(list[0].printers.find((p: Json) => p.systemName === 'Kitchen Star').label).toBe('Kitchen');
  });

  it('announces settings edits immediately without replacing the jobs array', async () => {
    const auth = { Authorization: `Bearer ${token}` };
    const jobs = () => app.request('/api/v1/print-agent/jobs', { headers: auth });
    const settings = () => app.request('/api/v1/print-agent/printers', { headers: auth });
    const revision = 'X-Restora-Printer-Revision';
    const before = await jobs();
    const original = before.headers.get(revision);
    expect(original).toMatch(/^[a-f0-9]{64}$/);
    expect(Array.isArray(await before.json())).toBe(true);
    expect((await settings()).headers.get(revision)).toBe(original);
    expect((await jobs()).headers.get(revision)).toBe(original);

    const edit = await post(`/api/v1/print-agents/${agent._id}/printers/${encodeURIComponent('Kitchen Star')}`, {
      label: 'Hot kitchen', prints: ['kitchen'], categoryIds: [], width: 48, copies: 2,
    }, 'PATCH');
    expect(edit.status).toBe(200);
    const next = (await jobs()).headers.get(revision);
    expect(next).toMatch(/^[a-f0-9]{64}$/);
    expect(next).not.toBe(original);
    const refreshed = await settings();
    expect(refreshed.headers.get(revision)).toBe(next);
    expect(refreshed.headers.get('Cache-Control')).toBe('no-store');
    const body = await refreshed.json() as Json;
    expect(body.printers.find((p: Json) => p.systemName === 'Kitchen Star')).toMatchObject({ label: 'Hot kitchen', copies: 2 });
    expect((await app.request('/api/v1/print-agent/printers')).status).toBe(401);
  });

  it('refuses a wrong token, and stops a removed agent at once', async () => {
    const wrong = await app.request('/api/v1/print-agent/jobs', { headers: { Authorization: 'Bearer ' + 'x'.repeat(43) } });
    expect(wrong.status).toBe(401);

    const removed = await post(`/api/v1/print-agents/${agent._id}`, {}, 'DELETE');
    expect(removed.status).toBe(200);
    expect((await agentGet('/jobs')).status).toBe(401);
  });
});
