import { createHash } from 'node:crypto';
import MenuCategory from '../models/menu_category';
import MenuItem from '../models/menu_item';
import AddonGroup from '../models/addon_group';
import WhatsAppCart from '../models/whatsapp_cart';
import WhatsAppMessage from '../models/whatsapp_message';
import Order from '../models/order';
import DailyCounter from '../models/daily_counter';
import Customer from '../models/customer';
import Restaurant from '../models/restaurant';
import Branch from '../models/branch';
import { priceItems } from '../controllers/order';
import calcTotals from '../utils/calc_totals';
import runInTransaction from '../utils/transaction';
import dayKey from '../utils/day_key';
import money from '../utils/money';
import { customerPhone } from '../utils/whatsapp_phone';
import { getMarket } from '../middlewares/tenant_context';
import onSale from '../utils/on_sale';
import { paginateWhatsApp, safeWhatsAppText } from '../utils/whatsapp_menu';
import { validateWhatsAppLLM } from '../utils/whatsapp_match';
import { sendWhatsApp, uploadWhatsAppPdf } from './whatsapp_graph';
import notifyStaff from './push';
import { invoiceMessage, invoicePdf } from '../utils/whatsapp_invoice';
import WhatsAppInvoiceDelivery from '../models/whatsapp_invoice_delivery';
import { withinWhatsAppWindow } from '../controllers/whatsapp_inbox';
import type { IWhatsAppConnection } from '../models/whatsapp_connection';
import type { IOrder } from '../models/order';
import sortMenuItems from '../utils/sort_menu_items';

type Row = { id: string; title: string; description?: string };
type Inbound = { id: string; type?: string; text?: { body?: string }; interactive?: { type?: string; list_reply?: { id?: string }; button_reply?: { id?: string } } };
type MenuEntry = { id: string; name: string; categoryId: string; sizes: { id: string; name: string; price: number }[] };
const MAX_QTY = 10;
const MAX_LINES = 20;

function cartFilter(connection: IWhatsAppConnection, phone: string) {
  return { branchId: connection.branchId, phoneNumberId: connection.phoneNumberId, phone };
}
async function menu(connection: IWhatsAppConnection) {
  const [categories, rawItems] = await Promise.all([
    MenuCategory.find({}).sort({ sortOrder: 1, createdAt: 1, _id: 1 }),
    MenuItem.find({}),
  ]);
  const items = sortMenuItems(rawItems, categories);
  const available = items.filter((it) => !it.hidden && !it.soldOutBranchIds.includes(connection.branchId) &&
    onSale(it) && (it.includes || []).every((part) => {
      const dish = items.find((candidate) => String(candidate._id) === part.itemId);
      return !!dish && !dish.hidden && !dish.soldOutBranchIds.includes(connection.branchId);
    }));
  return {
    categories: categories.map((cat) => ({ id: String(cat._id), name: cat.name })),
    items: available.filter((it) => it.sizes.length > 0).map((it): MenuEntry => ({
      id: String(it._id), categoryId: it.categoryId, name: it.name,
      sizes: it.sizes.map((s) => ({ id: String(s._id), name: s.name, price: s.price })),
    })),
  };
}
async function recordOutbound(connection: IWhatsAppConnection, phone: string, id: string, type: string, text?: string) {
  await WhatsAppMessage.create({
    branchId: connection.branchId, phoneNumberId: connection.phoneNumberId, phone,
    from: connection.phoneNumberDisplay, to: phone, direction: 'outbound',
    metaMessageId: id, messageType: type, text, receivedAt: new Date(),
  });
}
async function send(connection: IWhatsAppConnection, phone: string, payload: Record<string, unknown>, type: string, preview?: string) {
  if (!await withinWhatsAppWindow(connection.phoneNumberId, phone)) return null;
  const id = await sendWhatsApp(connection, phone, payload);
  // Graph accepted the message; an inbox logging failure must not cause Meta to
  // retry the inbound webhook and send the same customer response again.
  try {
    await recordOutbound(connection, phone, id, type, preview);
  } catch (error) {
    console.error('[WhatsApp] Graph sent message but outbound inbox logging failed', id,
      error instanceof Error ? error.message : 'unknown error');
  }
  return id;
}
async function say(connection: IWhatsAppConnection, phone: string, text: string) {
  return send(connection, phone, { type: 'text', text: { body: text.slice(0, 4096) } }, 'text', text.slice(0, 4096));
}
async function choose(connection: IWhatsAppConnection, phone: string, body: string, button: string, rows: Row[]) {
  if (!rows.length) return say(connection, phone, 'Nothing available right now. Please contact the restaurant.');
  const limited = rows.slice(0, 10);
  await send(connection, phone, { type: 'interactive', interactive: {
    type: 'list', body: { text: body.slice(0, 1024) },
    action: { button: button.slice(0, 20), sections: [{ title: 'Options', rows: limited.map((row) => ({
      id: row.id.slice(0, 200), title: safeWhatsAppText(row.title), ...(row.description ? { description: row.description.slice(0, 72) } : {}),
    })) }] },
  } }, 'interactive', body);
}
async function showCategories(connection: IWhatsAppConnection, phone: string, page: number) {
  const live = await menu(connection);
  const { rows, next } = paginateWhatsApp(live.categories.filter((cat) => live.items.some((it) => it.categoryId === cat.id)), page);
  await choose(connection, phone, 'Choose a menu category', 'Categories',
    [...rows.map((cat) => ({ id: 'category:' + cat.id, title: cat.name })),
      ...(next === null ? [] : [{ id: 'cats:' + next, title: 'More categories' }])]);
}
async function showItems(connection: IWhatsAppConnection, phone: string, categoryId: string, page: number) {
  const live = await menu(connection);
  const category = live.categories.find((cat) => cat.id === categoryId);
  if (!category) return showCategories(connection, phone, 0);
  const { rows, next } = paginateWhatsApp(live.items.filter((it) => it.categoryId === categoryId), page);
  await choose(connection, phone, 'Dishes in ' + category.name, 'Choose dish',
    [...rows.map((it) => ({ id: 'dish:' + it.id, title: it.name, description: 'From ' + money(Math.min(...it.sizes.map((s) => s.price))) })),
      ...(next === null ? [] : [{ id: 'dishes:' + categoryId + ':' + next, title: 'More dishes' }])]);
}
async function showSizes(connection: IWhatsAppConnection, phone: string, itemId: string) {
  await resetConfirmedCart(connection, phone);
  const live = await menu(connection);
  const item = live.items.find((it) => it.id === itemId);
  if (!item) return say(connection, phone, 'This dish is unavailable. Send MENU for current options.');
  // Existing order pricing requires mandatory add-ons; WhatsApp currently has no
  // add-on selector. Explain this instead of inviting a cart that cannot confirm.
  const rawItem = await MenuItem.findById(itemId);
  if (rawItem?.addonGroupIds?.length) {
    const groups = await AddonGroup.find({ _id: { $in: rawItem.addonGroupIds } });
    if (groups.some((group) => group.min > 0)) {
      return say(connection, phone, item.name + ' needs customization. Please ask restaurant staff to order it for you. Send MENU for other dishes.');
    }
  }
  // A dish may have many sizes; show paginated size variants when necessary.
  if (item.sizes.length === 1) {
    await WhatsAppCart.findOneAndUpdate(cartFilter(connection, phone),
      { $set: { pendingItemId: item.id, pendingSizeId: item.sizes[0]!.id, branchId: connection.branchId, phoneNumberId: connection.phoneNumberId, phone } },
      { upsert: true, returnDocument: 'after' });
    return showQuantities(connection, phone, item.name);
  }
  await choose(connection, phone, 'Choose size for ' + item.name, 'Sizes',
    [...item.sizes.slice(0, 9).map((size) => ({ id: 'size:' + item.id + ':' + size.id, title: size.name || 'Regular', description: money(size.price) })),
      ...(item.sizes.length > 9 ? [{ id: 'sizes:' + item.id + ':1', title: 'More sizes' }] : [])]);
}
async function showSizePage(connection: IWhatsAppConnection, phone: string, itemId: string, page: number) {
  const item = (await menu(connection)).items.find((it) => it.id === itemId);
  if (!item) return say(connection, phone, 'Dish is unavailable. Send MENU.');
  const { rows, next } = paginateWhatsApp(item.sizes, page);
  await choose(connection, phone, 'Choose size for ' + item.name, 'Sizes',
    [...rows.map((size) => ({ id: 'size:' + itemId + ':' + size.id, title: size.name || 'Regular', description: money(size.price) })),
      ...(next === null ? [] : [{ id: 'sizes:' + itemId + ':' + next, title: 'More sizes' }])]);
}
async function showQuantities(connection: IWhatsAppConnection, phone: string, dish: string) {
  await choose(connection, phone, 'How many ' + dish + '?',
    'Quantity', Array.from({ length: MAX_QTY }, (_, i) => ({ id: 'qty:' + (i + 1), title: String(i + 1) })));
}
async function pricedCart(connection: IWhatsAppConnection, phone: string) {
  const cart = await WhatsAppCart.findOne(cartFilter(connection, phone));
  if (!cart?.items?.length) return { error: 'Your cart is empty. Send MENU to start.' } as const;
  const priced = await priceItems(cart.items.map((it) => ({ itemId: it.itemId, sizeId: it.sizeId, qty: it.qty, addonIds: [] })), connection.branchId);
  if (typeof priced === 'string') return { error: priced + '. Send MENU to update your cart.' } as const;
  return { priced, total: calcTotals(priced, 0, 0, false).total, cart } as const;
}
/** Bind a Confirm tap to the exact quoted cart, not whichever cart is current later. */
export function quoteActionId(fingerprint: string, cartIdentity: string): string {
  return 'confirm:' + createHash('sha256').update(cartIdentity + ':' + fingerprint).digest('hex').slice(0, 24);
}
async function summary(connection: IWhatsAppConnection, phone: string) {
  const result = await pricedCart(connection, phone);
  if (result.priced === undefined) return say(connection, phone, result.error);
  const lines = result.priced.map((item) => item.qty + ' x ' + item.name + (item.sizeName ? ' (' + item.sizeName + ')' : '') + ': ' + money(item.qty * item.price));
  const body = ['Your order:', ...lines, 'Total: ' + money(result.total), 'Confirm to place the order, or Cancel to discard.'].join('\n');
  // WhatsApp buttons allow only 1024 body characters. Never hide priced lines or the total.
  // Do not authorize Confirm until the customer actually receives the priced summary.
  if (body.length > 1024) {
    const summaryId = await say(connection, phone, body);
    if (!summaryId) return;
  }
  const sentId = await send(connection, phone, { type: 'interactive', interactive: {
    type: 'button', body: { text: body.length > 1024 ? 'Total: ' + money(result.total) + '. Confirm or cancel this order.' : body },
    action: { buttons: [
      { type: 'reply', reply: { id: quoteActionId(JSON.stringify([result.priced, result.total]), String(result.cart._id) + ':' + (result.cart.generation || 0)), title: 'Confirm' } },
      { type: 'reply', reply: { id: 'cancel', title: 'Cancel' } },
      { type: 'reply', reply: { id: 'menu', title: 'Add more' } },
    ] },
  } }, 'interactive', body);
  if (!sentId) return;
  await WhatsAppCart.updateOne(
    { ...cartFilter(connection, phone), state: 'active', updatedAt: result.cart.updatedAt },
    { $set: { quoteFingerprint: JSON.stringify([result.priced, result.total]) } },
  );
}
function parsePage(value: string) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 && n <= 10000 ? n : 0;
}
async function llmParse(text: string, live: Awaited<ReturnType<typeof menu>>) {
  const key = process.env.WHATSAPP_LLM_API_KEY;
  const url = process.env.WHATSAPP_LLM_API_URL;
  const model = process.env.WHATSAPP_LLM_MODEL;
  if (!key || !url || !model) return { error: 'Please browse the menu with MENU; natural-language ordering is not configured.' } as const;
  // The LLM is untrusted. It receives only the text and this restaurant's current menu; server validates every returned ID.
  const response = await fetch(url, {
    method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, temperature: 0, response_format: { type: 'json_object' }, messages: [
      { role: 'system', content: 'Extract requested dishes and integer quantities only. Return JSON object with items:[{itemId, sizeId, qty, rawName, rawSize}], unmatched:[strings]. Copy rawName as the exact dish phrase from the customer text and rawSize as its exact size phrase if specified. Use only IDs from the supplied menu. Never guess, substitute or calculate prices. If a dish or size is ambiguous put the phrase in unmatched.' },
      { role: 'user', content: JSON.stringify({ text, menu: live.items }) },
    ] }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) return { error: 'Ordering assistant is temporarily unavailable. Send MENU to browse.' } as const;
  const payload = await response.json() as { choices?: { message?: { content?: string } }[] };
  let parsed: unknown;
  try { parsed = JSON.parse(payload.choices?.[0]?.message?.content || ''); }
  catch { return { error: 'I could not understand that order. Please send MENU.' } as const; }
  if (!parsed || typeof parsed !== 'object') return { error: 'Please send MENU.' } as const;
  const value = parsed as { items?: unknown; unmatched?: unknown };
  const checked = validateWhatsAppLLM(text, live.items, value.items, value.unmatched);
  if (!checked.selections.length && !checked.unmatched.length)
    return { error: 'No dishes found. Send MENU to browse.' } as const;
  return checked as { selections: { itemId: string; sizeId: string; qty: number }[]; unmatched: string[] };
}
async function confirm(connection: IWhatsAppConnection, phone: string, confirmMessageId: string, actionId: string) {
  const filter = cartFilter(connection, phone);
  const cart = await WhatsAppCart.findOne(filter);
  if (!cart?.items.length) return say(connection, phone, 'There is no unconfirmed order. Send MENU to start.');
  if (cart.state === 'confirmed') {
    const saved = cart.orderId ? await Order.findOne({
      _id: cart.orderId, branchId: connection.branchId,
      whatsappPhone: phone, whatsappPhoneNumberId: connection.phoneNumberId,
    }).catch(() => null) : null;
    if (saved?.removedAt) return say(connection, phone, 'That order was removed by the restaurant. Send MENU for a new order.');
    if (saved) {
      // A webhook retry after an invoice/network failure must resume delivery
      // for the existing order, never create a new order from the old cart.
      await deliverInvoice(connection, phone, saved);
      return say(connection, phone, 'Order #' + saved.dailyToken + ' is already confirmed.');
    }
    return say(connection, phone, 'This order was already confirmed. Send MENU to start a new order.');
  }
  if (cart.state === 'confirming') return say(connection, phone, 'Your order is already being processed. Please wait a moment, then send CART if it does not update.');
  if (!cart.quoteFingerprint || quoteActionId(cart.quoteFingerprint, String(cart._id) + ':' + (cart.generation || 0)) !== actionId) {
    await say(connection, phone, 'That Confirm button is outdated. Please review the latest cart summary.');
    return summary(connection, phone);
  }
  const pricedBeforeClaim = await priceItems(cart.items.map((it) =>
    ({ itemId: it.itemId, sizeId: it.sizeId, qty: it.qty, addonIds: [] })), connection.branchId);
  if (typeof pricedBeforeClaim === 'string') {
    return say(connection, phone, pricedBeforeClaim + '. Your order was NOT placed. Send MENU to update your cart.');
  }
  const approvedFingerprint = JSON.stringify([pricedBeforeClaim, calcTotals(pricedBeforeClaim, 0, 0, false).total]);
  if (cart.quoteFingerprint !== approvedFingerprint) {
    await WhatsAppCart.updateOne({ ...filter, state: 'active', _id: cart._id }, { $unset: { quoteFingerprint: '' } });
    await say(connection, phone, 'Menu prices changed. Please review the new summary and tap Confirm again.');
    return summary(connection, phone);
  }
  // Claim the exact cart revision and exact prices that the customer approved.
  const claimed = await WhatsAppCart.findOneAndUpdate(
    { ...filter, state: 'active', updatedAt: cart.updatedAt, quoteFingerprint: approvedFingerprint },
    { $set: { state: 'confirming' } }, { returnDocument: 'after' });
  if (!claimed) return say(connection, phone, 'Your cart changed. Review it again before confirming.');
  const clientId = 'wa:' + String(claimed._id) + ':' + claimed.generation;
  let order: IOrder;
  let created = false;
  try {
    const existing = await Order.findOne({ clientId });
    if (existing) order = existing;
    else {
      const outstanding = await Order.countDocuments({ branchId: connection.branchId, whatsappPhone: phone, status: 'pending' });
      if (outstanding >= 3) throw new Error('Your earlier orders are waiting for staff. Please contact the restaurant.');
      // Recompute price with the exact live menu; never accept LLM-provided prices.
      const priced = await priceItems(claimed.items.map((it) =>
        ({ itemId: it.itemId, sizeId: it.sizeId, qty: it.qty, addonIds: [] })), connection.branchId);
      if (typeof priced === 'string') throw new Error(priced);
      const totals = calcTotals(priced, 0, 0, false);
      if (JSON.stringify([priced, totals.total]) !== cart.quoteFingerprint) {
        throw new Error('The menu prices changed; review your cart and confirm the new total');
      }
      if (JSON.stringify([priced, totals.total]) !== approvedFingerprint)
        throw new Error('Menu price or availability changed. Review CART and confirm the new amount.');
      const normalizedPhone = customerPhone(phone);
      if (!normalizedPhone) throw new Error('This phone number cannot be used');
      const customer = await Customer.findOneAndUpdate(
        { phone: normalizedPhone },
        { $setOnInsert: { name: 'WhatsApp Guest', phone: normalizedPhone, source: 'whatsapp' } },
        { upsert: true, returnDocument: 'after' }
      );
      if (!customer) throw new Error('Could not save customer');
      try {
        order = await runInTransaction(async (session) => {
          const prior = await Order.findOne({ clientId }).session(session || null);
          if (prior) return prior;
          const today = dayKey();
          const counter = await DailyCounter.findOneAndUpdate(
            { restaurantId: connection.restaurantId, branchId: connection.branchId, dayKey: today },
            { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after', session });
          const [saved] = await Order.create([{
            dailyToken: counter?.seq || 1, branchId: connection.branchId, type: 'takeaway', status: 'pending',
            items: priced, subtotal: totals.subtotal, discount: 0, taxRate: 0, tax: 0, taxIncluded: getMarket().taxIncluded, deliveryFee: 0,
            total: totals.total, paymentStatus: 'unpaid', dayKey: today, clientId,
            whatsappPhone: phone, whatsappPhoneNumberId: connection.phoneNumberId,
            customerId: String(customer._id),
            customer: { _id: String(customer._id), name: customer.name, phone: customer.phone },
            takenBy: 'Guest (WhatsApp)',
          }], { session });
          if (!saved) throw new Error('Could not save order');
          created = true;
          return saved;
        });
      } catch (error) {
        if ((error as { code?: number }).code === 11000) {
          const duplicate = await Order.findOne({ clientId });
          if (duplicate) order = duplicate;
          else throw error;
        } else throw error;
      }
    }
    await WhatsAppCart.updateOne({ ...filter, state: 'confirming' },
      { $set: { state: 'confirmed', orderId: String(order._id), items: [] },
        $unset: { pendingItemId: '', pendingSizeId: '' } });
  } catch (error) {
    await WhatsAppCart.updateOne({ ...filter, state: 'confirming' }, { $set: { state: 'active' }, $unset: { quoteFingerprint: '' } });
    await say(connection, phone, 'Order not confirmed: ' + (error instanceof Error ? error.message : 'Please try again') + '. Send CART for a fresh summary.');
    return;
  }
  if (order.removedAt) return say(connection, phone, 'That order was removed by the restaurant. Send MENU for a new order.');
  if (created) {
    notifyStaff(String(connection.restaurantId), connection.branchId, 'orders:view', {
      title: 'WhatsApp order #' + order.dailyToken,
      body: order.items.map((it) => it.qty + ' x ' + it.name).join(', '),
      screen: 'orders', tag: 'order-' + String(order._id),
    }).catch((error) => console.error('[WhatsApp] Staff notification failed:', error));
  }
  await say(connection, phone, 'Order #' + order.dailyToken + ' received. Status: ' + order.status + '.');
  try { await deliverInvoice(connection, phone, order); }
  catch (error) { console.error('[WhatsApp] Invoice send failed:', error instanceof Error ? error.message : 'unknown error'); }
}
async function resetConfirmedCart(connection: IWhatsAppConnection, phone: string) {
  const filter = cartFilter(connection, phone);
  await WhatsAppCart.findOneAndUpdate({ ...filter, state: 'confirmed' },
    { $set: { state: 'active', items: [] },
      $unset: { orderId: '', pendingItemId: '', pendingSizeId: '' },
      $inc: { generation: 1 } });
}
export async function deliverInvoice(
  connection: IWhatsAppConnection, phone: string, order: IOrder, stage: 'confirmed' | 'completed' = 'confirmed'
) {
  if (order.removedAt) throw new Error('This order was removed');
  if (order.whatsappPhone !== phone || order.whatsappPhoneNumberId !== connection.phoneNumberId)
    throw new Error('Invoice recipient/number must match the original WhatsApp order');
  const orderId = String(order._id);
  const key = { orderId, stage };
  await WhatsAppInvoiceDelivery.findOneAndUpdate(key,
    { $setOnInsert: { ...key, phone, phoneNumberId: connection.phoneNumberId, status: 'pending' } },
    { upsert: true, returnDocument: 'after' });
  if (!await withinWhatsAppWindow(connection.phoneNumberId, phone)) {
    await WhatsAppInvoiceDelivery.updateOne({ ...key, status: { $ne: 'sent' } }, { $set: { status: 'template_required' } });
    return { templateRequired: true };
  }
  // A crash may leave the job in 'sending'. Permit recovery after five minutes;
  // each successfully recorded bill/document ID is reused rather than sent again.
  const attempt = await WhatsAppInvoiceDelivery.findOneAndUpdate(
    { ...key, $or: [
      { status: { $in: ['pending', 'failed', 'template_required'] } },
      { status: 'sending', updatedAt: { $lt: new Date(Date.now() - 5 * 60_000) } },
    ] },
    { $set: { status: 'sending' }, $unset: { lastError: '' } },
    { returnDocument: 'after' }
  );
  if (!attempt) return { templateRequired: false };
  // A retry must never resend a PDF already acknowledged and recorded by Meta.
  if (attempt.documentMessageId) {
    await WhatsAppInvoiceDelivery.updateOne(key, { $set: { status: 'sent', sentAt: new Date() } });
    return { templateRequired: false };
  }
  try {
    const [restaurant, branch] = await Promise.all([
      Restaurant.findById(connection.restaurantId), Branch.findById(connection.branchId),
    ]);
    const name = restaurant?.name || branch?.name || 'Restaurant';
    if (!attempt.billMessageId) {
      const billId = await say(connection, phone, invoiceMessage(order, name));
      if (!billId) throw new Error('Customer service window expired before bill send');
      await WhatsAppInvoiceDelivery.updateOne(key, { $set: { billMessageId: billId } });
    }
    if (!await withinWhatsAppWindow(connection.phoneNumberId, phone)) {
      await WhatsAppInvoiceDelivery.updateOne(key, { $set: { status: 'template_required' } });
      return { templateRequired: true };
    }
    const pdf = invoicePdf(order, name, branch?.address);
    const mediaId = await uploadWhatsAppPdf(connection, pdf, 'invoice-' + order.dailyToken + '.pdf');
    if (!await withinWhatsAppWindow(connection.phoneNumberId, phone)) {
      await WhatsAppInvoiceDelivery.updateOne(key, { $set: { status: 'template_required' } });
      return { templateRequired: true };
    }
    const documentId = await send(connection, phone, {
      type: 'document', document: { id: mediaId, filename: 'invoice-' + order.dailyToken + '.pdf' },
    }, 'document', 'Invoice #' + order.dailyToken);
    if (!documentId) throw new Error('Customer service window expired before invoice send');
    await WhatsAppInvoiceDelivery.updateOne(key, { $set: { documentMessageId: documentId, status: 'sent', sentAt: new Date() } });
    return { templateRequired: false };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invoice send failed';
    await WhatsAppInvoiceDelivery.updateOne(key, { $set: { status: 'failed', lastError: message.slice(0, 300) } });
    throw error;
  }
}
export async function processWhatsAppMessage(connection: IWhatsAppConnection, phone: string, message: Inbound) {
  const branch = await Branch.findById(connection.branchId);
  if (!branch || branch.isActive === false) {
    return say(connection, phone, 'This restaurant branch is not taking WhatsApp orders right now. Please contact the restaurant.');
  }
  const cartFilterForMessage = cartFilter(connection, phone);
  const pendingCart = await WhatsAppCart.findOne(cartFilterForMessage);
  if (pendingCart?.state === 'confirming' && pendingCart.updatedAt &&
      pendingCart.updatedAt.getTime() < Date.now() - 2 * 60_000) {
    const clientId = 'wa:' + String(pendingCart._id) + ':' + pendingCart.generation;
    const existing = await Order.findOne({
      clientId, branchId: connection.branchId,
      whatsappPhone: phone, whatsappPhoneNumberId: connection.phoneNumberId,
    });
    if (existing) {
      await WhatsAppCart.updateOne(
        { ...cartFilterForMessage, state: 'confirming', updatedAt: pendingCart.updatedAt },
        { $set: { state: 'confirmed', orderId: String(existing._id), items: [] },
          $unset: { pendingItemId: '', pendingSizeId: '' } },
      );
      if (existing.removedAt) return say(connection, phone, 'That order was removed by the restaurant. Send MENU for a new order.');
      await say(connection, phone, 'Order #' + existing.dailyToken + ' was already confirmed.');
      try { await deliverInvoice(connection, phone, existing); }
      catch (error) { console.error('[WhatsApp] Recovered order invoice failed:', error instanceof Error ? error.message : 'unknown error'); }
      return;
    }
    await WhatsAppCart.updateOne(
      { ...cartFilterForMessage, state: 'confirming', updatedAt: pendingCart.updatedAt },
      { $set: { state: 'active' }, $unset: { quoteFingerprint: '' } },
    );
    await say(connection, phone, 'Your previous confirmation was interrupted. Your order was not confirmed. Please review your cart.');
  }
  const action = message.interactive?.list_reply?.id || message.interactive?.button_reply?.id || '';
  const text = (message.text?.body || '').trim();
  const lower = text.toLowerCase();
  if (action === 'menu' || /^(menu|hi|hello|start)$/i.test(text)) return showCategories(connection, phone, 0);
  if (action === 'cancel' || lower === 'cancel') {
    const cart = await WhatsAppCart.findOne(cartFilter(connection, phone));
    if (cart?.state === 'confirming') return say(connection, phone, 'Your order is being confirmed. Please check its status before cancelling.');
    await WhatsAppCart.deleteOne({ ...cartFilter(connection, phone), state: { $ne: 'confirming' } });
    return say(connection, phone, 'Cart cleared. Send MENU to begin again.');
  }
  if (action.startsWith('confirm:')) return confirm(connection, phone, message.id, action);
  if (action.startsWith('cats:')) return showCategories(connection, phone, parsePage(action.slice(5)));
  if (action.startsWith('category:')) return showItems(connection, phone, action.slice(9), 0);
  if (action.startsWith('dishes:')) {
    const parts = action.split(':');
    return showItems(connection, phone, parts[1] || '', parsePage(parts[2] || '0'));
  }
  if (action.startsWith('dish:')) {
    const cart = await WhatsAppCart.findOne(cartFilter(connection, phone));
    if (cart?.state === 'confirming') return say(connection, phone, 'Please wait while we confirm your current order.');
    return showSizes(connection, phone, action.slice(5));
  }
  if (action.startsWith('sizes:')) {
    const parts = action.split(':');
    return showSizePage(connection, phone, parts[1] || '', parsePage(parts[2] || '0'));
  }
  if (action.startsWith('size:')) {
    const inProgress = await WhatsAppCart.findOne(cartFilter(connection, phone));
    if (inProgress?.state === 'confirming') return say(connection, phone, 'Please wait while your order is confirmed.');
    await resetConfirmedCart(connection, phone);
    const [, itemId, sizeId] = action.split(':');
    const entry = (await menu(connection)).items.find((it) => it.id === itemId);
    if (!entry || !entry.sizes.some((s) => s.id === sizeId)) return say(connection, phone, 'That size is unavailable. Send MENU.');
    await WhatsAppCart.findOneAndUpdate(cartFilter(connection, phone),
      { $set: { pendingItemId: itemId, pendingSizeId: sizeId, ...cartFilter(connection, phone) } },
      { upsert: true });
    return showQuantities(connection, phone, entry.name);
  }
  if (action.startsWith('qty:')) {
    const inProgress = await WhatsAppCart.findOne(cartFilter(connection, phone));
    if (inProgress?.state === 'confirming') return say(connection, phone, 'Please wait while your order is confirmed.');
    const qty = Number(action.slice(4));
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) return say(connection, phone, 'Choose a quantity from 1 to 10.');
    const cart = await WhatsAppCart.findOne(cartFilter(connection, phone));
    if (!cart?.pendingItemId || !cart.pendingSizeId) return say(connection, phone, 'Please choose a dish first. Send MENU.');
    const entry = (await menu(connection)).items.find((it) => it.id === cart.pendingItemId);
    if (!entry?.sizes.some((s) => s.id === cart.pendingSizeId)) return say(connection, phone, 'That dish is no longer available. Send MENU.');
    const items = [...cart.items];
    const existing = items.find((it) => it.itemId === cart.pendingItemId && it.sizeId === cart.pendingSizeId);
    if (existing) existing.qty += qty;
    else items.push({ itemId: cart.pendingItemId, sizeId: cart.pendingSizeId, qty });
    if (items.length > MAX_LINES || items.some((it) => it.qty > 20)) return say(connection, phone, 'Maximum 20 lines and 20 of each dish per order.');
    await WhatsAppCart.updateOne(cartFilter(connection, phone), { $set: { items }, $unset: { pendingItemId: '', pendingSizeId: '' } });
    return summary(connection, phone);
  }
  if (lower === 'cart') return summary(connection, phone);
  if (action) return say(connection, phone, 'That menu choice is no longer available. Send MENU to browse the latest menu, or CART to review your order.');
  if (!text && !action) {
    const kind = message.type === 'image' ? 'photos' :
      message.type === 'audio' ? 'voice notes' :
      message.type === 'video' ? 'videos' :
      message.type === 'location' ? 'locations' :
      message.type === 'document' ? 'documents' : 'this message type';
    return say(connection, phone,
      'Thanks for your message. I cannot process ' + kind + ' for orders yet. Please type MENU to browse dishes or send your order as text.');
  }
  if (text) {
    const inProgress = await WhatsAppCart.findOne(cartFilter(connection, phone));
    if (inProgress?.state === 'confirming') return say(connection, phone, 'Please wait while your order is confirmed.');
    await resetConfirmedCart(connection, phone);
    const live = await menu(connection);
    const parsed = await llmParse(text, live);
    if ('error' in parsed) return say(connection, phone, parsed.error);
    if (parsed.unmatched.length) {
      return say(connection, phone, 'Please clarify these dishes or sizes (nothing was ordered): ' + parsed.unmatched.join(', ') + '. Send MENU to browse.');
    }
    if (parsed.selections.length > MAX_LINES) return say(connection, phone, 'Too many dishes. Please use MENU.');
    await WhatsAppCart.findOneAndUpdate(cartFilter(connection, phone),
      { $set: { ...cartFilter(connection, phone), items: parsed.selections }, $unset: { pendingItemId: '', pendingSizeId: '' } },
      { upsert: true });
    return summary(connection, phone);
  }
}

