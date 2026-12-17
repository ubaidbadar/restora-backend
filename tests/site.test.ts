import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { app } from '../index';
import Table from '../src/models/table';
import Order from '../src/models/order';
import Branch from '../src/models/branch';
import Restaurant from '../src/models/restaurant';
import upgradeInvoiceCodes from '../src/workers/invoice_codes';
import upgradeTableCodes from '../src/workers/table_codes';
import upgradePhotoSizes from '../src/workers/photo_sizes';
import MenuItem from '../src/models/menu_item';
import sharp from 'sharp';

// restora.live, rendered by this server: the pages answer as HTML, and a table's menu is read into the page.

let mongod: MongoMemoryServer;

beforeAll(async () => {
  // The pages link to the built CSS and script, so the site is built once if it has not been.
  if (!(await Bun.file(`${import.meta.dir}/../site/dist/manifest.json`).exists())) {
    expect(Bun.spawnSync(['bun', 'site/build.ts'], { cwd: `${import.meta.dir}/..` }).success).toBe(true);
  }
  mongod = await MongoMemoryServer.create();
  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(mongod.getUri());
  }
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

type Json = Record<string, any>;

async function owner(email = 'site-owner@test.com') {
  const signup = await app.request('/api/v1/auth/sign-up/email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, name: 'Sana Owner', password: 'StrongPassword123!' }),
  });
  const cookie = signup.headers.get('set-cookie') || '';
  const onboarding = await app.request('/api/v1/onboarding', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ name: 'Lahori Karahi House', branchName: 'Gulberg' }),
  });
  const { restaurantId } = (await onboarding.json()) as Json;
  return (method: string, path: string, body?: unknown) =>
    app.request(`/api/v1${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Cookie: cookie, 'x-restaurant-id': restaurantId },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
}

describe('Site', () => {
  it('offers the full Windows POS from Microsoft Store', async () => {
    const html = await (await app.request('/download')).text();
    expect(html).toContain('apps.microsoft.com/detail/9N7V9CQFPB4H');
    expect(html).not.toMatch(/restora-pc-agent|Run anyway|Restora Print/i);
  });

  it('isolates online checkout, staff approval and private live status', async () => {
    const api = await owner('online@test.com');
    const path = '/settings/online-ordering';
    expect(await (await api('GET', path)).json()).toEqual({ online: null });
    const config = { pickup: false, delivery: true, fee: 80 };
    const saved = await api('PATCH', path, config);
    expect(saved.status).toBe(200);
    const { online } = await saved.json() as Json;
    const second = await owner('online-other@test.com');
    expect(await (await second('GET', path)).json()).toEqual({ online: null });
    const cat = await (await api('POST', '/menu/categories', { name: 'Dinner' })).json() as Json;
    const item = await (await api('POST', '/menu/items', { categoryId: cat._id, name: 'Online pulao', sizes: [{ price: 250 }] })).json() as Json;
    const url = '/order/' + online.slug;
    const menu = await app.request(url);
    expect(menu.status).toBe(200);
    expect(await menu.text()).toContain('Online pulao');
    const input = { name: 'Private guest', phone: '03001234567', address: 'Private address', type: 'delivery',
      items: [{ itemId: item._id, qty: 2, price: 1 }], total: 580, clientId: crypto.randomUUID() };
    const post = (changes = {}) => app.request('/api/v1/public' + url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...input, ...changes }),
    });
    const other = await (await second('PATCH', path, config)).json() as Json;
    expect(other.online.slug).not.toBe(online.slug);
    expect(await (await app.request('/order/' + other.online.slug)).text()).not.toContain('Online pulao');
    const crossTenant = await app.request('/api/v1/public/order/' + other.online.slug, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    });
    expect(crossTenant.status).toBe(400);
    expect((await post({ total: 2 })).status).toBe(409);
    expect((await post({ type: 'takeaway' })).status).toBe(409);
    expect((await post({ address: '' })).status).toBe(400);
    const res = await post();
    expect(res.status).toBe(201);
    const ticket = await res.json() as Json;
    expect(ticket).toMatchObject({ status: 'pending', paymentStatus: 'unpaid', total: 580 });
    expect(JSON.stringify(ticket)).not.toContain('Private');
    expect((await (await post()).json() as Json)._id).toBe(ticket._id);
    const stored = await Order.findById(ticket._id);
    expect(stored?.address).toBe(input.address);
    expect(stored?.clientId).not.toBe(input.clientId);
    expect(await (await app.request(url)).text()).not.toContain(ticket._id);
    const track = '/api/v1/public' + url + '/' + ticket._id + '/stream';
    expect((await app.request(track)).status).toBe(404);
    expect((await app.request(track, { headers: { Cookie: 'restora_track=' + crypto.randomUUID() } })).status).toBe(404);
    await api('PATCH', path, { ...config, delivery: false });
    expect((await app.request(url)).status).toBe(404);
    expect((await post({ clientId: crypto.randomUUID() })).status).toBe(404);
    const response = await app.request(track, { headers: { Cookie: res.headers.get('set-cookie')!.split(';')[0]! } });
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    const read = async () => new TextDecoder().decode((await reader.read()).value);
    try {
      const snapshot = await read();
      expect(snapshot).toContain('"pending"');
      expect(snapshot).not.toContain('Private');
      expect((await api('PATCH', '/orders/' + ticket._id + '/status', { status: 'new' })).status).toBe(200);
      let live = '';
      while (!live.includes('"new"')) live += await read();
      expect(live).not.toContain('Private');
    } finally {
      await reader.cancel();
    }
    const resumed = await api('PATCH', path, { ...config, pickup: true });
    expect((await resumed.json() as Json).online.slug).toBe(online.slug);
    expect((await post({ clientId: crypto.randomUUID(), type: 'takeaway', total: 500 })).status).toBe(201);
  }, 12000);
  it('streams sold-out changes to an open menu and refuses a stale cart', async () => {
    const api = await owner('availability@test.com');
    const config = { pickup: true, delivery: false, fee: 0 };
    const { online } = await (await api('PATCH', '/settings/online-ordering', config)).json() as Json;
    const branch = await Branch.findOne({ 'online.slug': online.slug });
    const cat = await (await api('POST', '/menu/categories', { name: 'Lunch' })).json() as Json;
    const item = await (await api('POST', '/menu/items', { categoryId: cat._id, name: 'Rice', sizes: [{ price: 150 }] })).json() as Json;
    const path = '/api/v1/public/order/' + online.slug;
    const response = await app.request(path + '/menu');
    const reader = response.body!.getReader();
    const read = async () => new TextDecoder().decode((await reader.read()).value);
    try {
      expect(await read()).toContain('"soldOut":false');
      await MenuItem.updateOne({ _id: item._id }, { $set: { soldOutBranchIds: [String(branch!._id)] } });
      const stale = await app.request(path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Guest', phone: '03001234567', type: 'takeaway', items: [{ itemId: item._id, qty: 1 }], total: 150, clientId: crypto.randomUUID() }),
      });
      expect(stale.status).toBe(400);
      expect(await read()).toContain('"soldOut":true');
    } finally {
      await reader.cancel();
    }
  }, 16000);

  it('verifies only a single invoice, excludes customer details and reflects cancellation', async () => {
    const restaurant = await Restaurant.create({ name: 'Verification Kitchen' });
    const branch = await Branch.create({ name: 'Verification Branch', restaurantId: String(restaurant._id) });
    const order = await Order.create({
      restaurantId: String(restaurant._id), branchId: String(branch._id), dailyToken: 7, dayKey: '2026-12-07',
      type: 'delivery', status: 'completed', paymentStatus: 'paid', paymentMethod: 'cash',
      items: [{ itemId: 'fixture', name: 'Verification Karahi', qty: 2, price: 500, note: 'private kitchen note' }],
      subtotal: 1000, total: 1000, customer: { name: 'Private customer', phone: '03001234567' },
      address: 'Private delivery address', takenBy: 'Private staff',
    });
    const code = order.verificationCode!;
    expect(code).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const response = await app.request('/v/' + code);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    const body = await response.text();
    expect(body).toContain('Verification Kitchen');
    expect(body).toContain('Verification Karahi');
    expect(body).toContain('Rs 1,000');
    expect(body).toContain('Paid');
    for (const secret of ['Private customer', '03001234567', 'private kitchen note', 'Private delivery address', 'Private staff', String(order._id)]) expect(body).not.toContain(secret);
    expect((await app.request('/v/' + 'x'.repeat(22))).status).toBe(404);
    expect((await app.request('/v/' + String(order._id))).status).toBe(404);
    await Order.updateOne({ _id: order._id }, { $set: { status: 'cancelled' } });
    expect(await (await app.request('/v/' + code)).text()).toContain('Cancelled invoice');
    await Order.collection.updateOne({ _id: new mongoose.Types.ObjectId(String(order._id)) }, { $unset: { verificationCode: '' } });
    await upgradeInvoiceCodes();
    const upgraded = await Order.findById(order._id);
    expect(upgraded?.verificationCode).toMatch(/^[A-Za-z0-9_-]{22}$/);
    await upgradeInvoiceCodes();
    expect((await Order.findById(order._id))?.verificationCode).toBe(upgraded?.verificationCode);
  });
  it('serves every marketing page as HTML with its own title, and no script', async () => {
    for (const [path, title] of [
      ['/', 'Restora: Orders, tables and khata for your restaurant'],
      ['/features', 'Restaurant POS features: orders, QR tables, khata | Restora'],
      ['/pricing', 'Pricing: free restaurant software, no card | Restora'],
      ['/contact', 'Contact us on WhatsApp or email | Restora'],
      ['/privacy', 'Privacy policy | Restora'],
    ]) {
      const res = await app.request(path!);
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
      expect(html).toContain(`<title>${title}</title>`);
      expect(html).not.toContain('type="module"');
    }
  });

  it('points each page\'s share link and canonical at the page itself', async () => {
    const html = await (await app.request('/pricing')).text();
    expect(html).toContain('<link rel="canonical" href="https://restora.live/pricing"/>');
    expect(html).toContain('<meta property="og:url" content="https://restora.live/pricing"/>');
    expect(html).toContain('"@type":"BreadcrumbList"');
    expect(await (await app.request('/')).text()).toContain('"logo":"https://restora.live/apple-icon.png"');
  });

  it('hydrates the demo form, and answers 404 for a page that is not there', async () => {
    expect(await (await app.request('/demo')).text()).toContain('id="page-data"');
    const missing = await app.request('/no-such-page');
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain('This page isn&#x27;t on the menu.');
  });

  it('serves robots.txt, the sitemap, the manifest and llms.txt', async () => {
    expect(await (await app.request('/robots.txt')).text()).toContain('Sitemap: https://restora.live/sitemap.xml');
    expect(await (await app.request('/sitemap.xml')).text()).toContain('<loc>https://restora.live/pricing</loc>');
    expect(((await (await app.request('/manifest.webmanifest')).json()) as Json).name).toBe('Restora');
    expect(await (await app.request('/llms.txt')).text()).toContain('# Restora');
  });

  it("renders a table's menu from the database into the page", async () => {
    const api = await owner();
    const cat = (await (await api('POST', '/menu/categories', { name: 'Karahi' })).json()) as Json;
    await api('POST', '/menu/items', { categoryId: cat._id, name: 'Chicken karahi', sizes: [{ price: 1200 }] });
    const [table] = (await (await api('POST', '/tables/batch', { names: ['T4'], section: 'Hall' })).json()) as Json[];

    const res = await app.request(`/t/${table!.qrCode}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const html = await res.text();
    expect(html).toContain('Lahori Karahi House');
    expect(html).toContain('Chicken karahi');
    expect(html).toContain('Rs 1,200');
    expect(html).toContain('noindex, nofollow');
    // The browser gets the same menu to take the page over, with no request of its own.
    const data = JSON.parse(html.match(/<script id="page-data" type="application\/json">(.*?)<\/script>/)![1]!) as Json;
    expect(data.page).toBe('table_page');
    expect(data.props.menu.items[0].name).toBe('Chicken karahi');

    const gone = await app.request('/t/not-a-table-code');
    expect(gone.status).toBe(404);
    expect(await gone.text()).toContain('menu isn&#x27;t here');
  });

  it('gives a table a readable link, and an older code keeps opening it until a new QR code', async () => {
    const api = await owner('links-owner@test.com');
    const [table] = (await (await api('POST', '/tables/batch', { names: ['Family Hall 2'], section: 'Hall' })).json()) as Json[];
    expect(table!.qrCode).toMatch(/^lahori-karahi-house\/family-hall-2-[2-9a-z]{6}$/);
    expect((await app.request(`/t/${table!.qrCode}`)).status).toBe(200);
    expect((await app.request(`/api/v1/public/t/${table!.qrCode}`)).status).toBe(200);

    // A table from before readable links: it gets one, and the code on its printed card still opens it.
    await Table.updateOne({ _id: table!._id }, { $set: { qrCode: 'oldRandomCode123' } });
    await upgradeTableCodes();
    const upgraded = (await Table.findById(table!._id))!;
    expect(upgraded.qrCode).toMatch(/^lahori-karahi-house\/family-hall-2-[2-9a-z]{6}$/);
    expect(upgraded.oldCodes).toEqual(['oldRandomCode123']);
    expect((await app.request('/t/oldRandomCode123')).status).toBe(200);
    expect((await app.request(`/t/${upgraded.qrCode}`)).status).toBe(200);
    const call = await app.request(`/api/v1/public/t/${upgraded.qrCode}/call`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'waiter' }) });
    expect(call.status).toBeLessThan(300);

    // A new QR code is for a lost card: the earlier codes stop opening the table.
    const fresh = (await (await api('POST', `/tables/${table!._id}/qr`)).json()) as Json;
    expect(fresh.qrCode).not.toBe(upgraded.qrCode);
    expect((await app.request('/t/oldRandomCode123')).status).toBe(404);
    expect((await app.request(`/t/${upgraded.qrCode}`)).status).toBe(404);
    expect((await app.request(`/t/${fresh.qrCode}`)).status).toBe(200);
  });

  it('saves a dish photo in small sizes for the menus, and gives older photos theirs', async () => {
    const api = await owner('photo-owner@test.com');
    const cat = (await (await api('POST', '/menu/categories', { name: 'BBQ' })).json()) as Json;
    // A phone photo, sideways in its EXIF like a camera saves it.
    const jpeg = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#b5532c' } }).jpeg({ quality: 95 }).withMetadata({ orientation: 6 }).toBuffer();
    const dish = (await (await api('POST', '/menu/items', { categoryId: cat._id, name: 'Malai boti', sizes: [{ price: 750 }], photo: `data:image/jpeg;base64,${jpeg.toString('base64')}` })).json()) as Json;
    expect(dish.photo).toMatch(/-1200\.webp$/);
    expect(dish.photoSizes.sm).toMatch(/-160\.webp$/);
    expect(dish.photoSizes.md).toMatch(/-480\.webp$/);
    expect(dish.photoSizes.blur).toMatch(/^data:image\/webp;base64,/);
    expect(dish.photoSizes.blur.length).toBeLessThan(1000);
    // Turned upright: taller than wide, and never more than 1200px wide.
    expect(dish.photoSizes.width).toBe(1200);
    expect(dish.photoSizes.height).toBe(1800);
    const small = await app.request(dish.photoSizes.sm);
    expect(small.headers.get('content-type')).toBe('image/webp');
    expect((await small.arrayBuffer()).byteLength).toBeLessThan(15_000);

    // The guest menu sends the sizes, and the page asks for the one that fits.
    const [table] = (await (await api('POST', '/tables/batch', { names: ['P1'], section: 'Hall' })).json()) as Json[];
    const html = await (await app.request(`/t/${table!.qrCode}`)).text();
    expect(html).toContain(`srcSet="${dish.photoSizes.sm} 160w, ${dish.photoSizes.md} 480w, ${dish.photo} 1200w"`);

    // Clearing the photo removes both fields.
    const cleared = (await (await api('PATCH', `/menu/items/${dish._id}`, { photo: null })).json()) as Json;
    expect(cleared.photo).toBeUndefined();
    expect(cleared.photoSizes).toBeUndefined();

    // A photo saved before sizes existed gets them from the upgrade worker; one that can't be read is left alone.
    await Bun.write(`${process.env.UPLOAD_DIR || './uploads'}/old_dish.jpg`, jpeg);
    await MenuItem.updateOne({ _id: dish._id }, { $set: { photo: '/uploads/old_dish.jpg' } });
    const lost = (await (await api('POST', '/menu/items', { categoryId: cat._id, name: 'Lost photo', sizes: [{ price: 100 }] })).json()) as Json;
    await MenuItem.updateOne({ _id: lost._id }, { $set: { photo: '/uploads/missing.jpg' } });
    await upgradePhotoSizes();
    const upgraded = (await MenuItem.findById(dish._id))!;
    expect(upgraded.photo).toMatch(/-1200\.webp$/);
    expect(upgraded.photoSizes?.md).toMatch(/-480\.webp$/);
    expect((await MenuItem.findById(lost._id))!.photoSizes).toBeUndefined();
  });

  it('provides realtime orders updates and SSE stream for table guests', async () => {
    const api = await owner('stream-owner@test.com');
    const cat = (await (await api('POST', '/menu/categories', { name: 'Desserts' })).json()) as Json;
    const item = (await (await api('POST', '/menu/items', { categoryId: cat._id, name: 'Kheer', sizes: [{ price: 250 }] })).json()) as Json;
    const [tableA, tableB] = (await (await api('POST', '/tables/batch', { names: ['T10', 'T20'], section: 'Hall' })).json()) as Json[];

    // 1. Initially no active orders
    const initialOrders = (await (await app.request(`/api/v1/public/t/${tableA!.qrCode}/orders`)).json()) as Json[];
    expect(initialOrders).toEqual([]);

    // 2. Open SSE stream for tableA
    const streamRes = await app.request(`/api/v1/public/t/${tableA!.qrCode}/stream`);
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get('content-type')).toContain('text/event-stream');

    const reader = streamRes.body?.getReader();
    expect(reader).toBeTruthy();
    const decoder = new TextDecoder();

    // 3. Guest places order on tableA
    const placeRes = await app.request(`/api/v1/public/t/${tableA!.qrCode}/order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ itemId: item._id, qty: 2 }] }),
    });
    expect(placeRes.status).toBe(201);
    const placedOrder = (await placeRes.json()) as Json;
    expect(placedOrder.dailyToken).toBeGreaterThan(0);
    expect(placedOrder.status).toBe('pending');
    expect(placedOrder.paymentStatus).toBe('unpaid');
    expect(placedOrder.items).toBeDefined();
    expect(Array.isArray(placedOrder.items)).toBe(true);
    expect((placedOrder.items as Array<unknown>).length).toBe(1);

    // 4. Guest on tableB places order
    const tableBRes = await app.request(`/api/v1/public/t/${tableB!.qrCode}/order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ itemId: item._id, qty: 1 }] }),
    });
    expect(tableBRes.status).toBe(201);

    // 5. Read stream chunk: should receive order.created for tableA, NOT tableB!
    let receivedText = '';
    const readStream = async () => {
      while (!receivedText.includes('order.created')) {
        const { value, done } = await reader!.read();
        if (done) break;
        receivedText += decoder.decode(value);
      }
    };
    await Promise.race([readStream(), new Promise((resolve) => setTimeout(resolve, 3000))]);

    expect(receivedText).toContain('event: order.created');
    expect(receivedText).toContain(`"dailyToken":${placedOrder.dailyToken}`);
    expect(receivedText).not.toContain(`Table 20`);

    // 6. Check that GET /orders for tableA lists placed order
    const activeOrders = (await (await app.request(`/api/v1/public/t/${tableA!.qrCode}/orders`)).json()) as Array<{
      dailyToken: number;
      status: string;
      items: Array<{ name: string; qty: number }>;
    }>;
    expect(activeOrders).toHaveLength(1);
    const firstOrder = activeOrders[0]!;
    expect(firstOrder.dailyToken).toBe(placedOrder.dailyToken);
    expect(firstOrder.status).toBe('pending');
    expect(firstOrder.items[0]?.name).toBe('Kheer');
    expect(firstOrder.items[0]?.qty).toBe(2);

    // 7. Check that SSR tablePage renders this active order into the page
    const pageHtml = await (await app.request(`/t/${tableA!.qrCode}`)).text();
    expect(pageHtml).toContain(`Order #${placedOrder.dailyToken}`);
    expect(pageHtml).toContain('Waiting for staff');
    expect(pageHtml).toContain('Kheer');

    // Clean up stream
    await reader!.cancel();
  });
});
