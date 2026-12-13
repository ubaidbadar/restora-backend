import { afterEach, expect, it, mock, spyOn } from 'bun:test';
import type { Context } from 'hono';
import Order from '../src/models/order';
import Customer from '../src/models/customer';
import KhataEntry from '../src/models/khata_entry';
import { recordPayment, cancelOrder } from '../src/controllers/order';
import schema from '../src/validations/order_payment';

afterEach(() => mock.restore());

const request = (method = 'khata', amount = 60) => ({
  paymentMethod: 'split', paymentRequestId: crypto.randomUUID(),
  payments: [{ method: 'cash', amount: 40 }, { method, amount }],
});

function context(input: unknown) {
  const state: Record<string, unknown> = {
    workplace: { settings: { taxByPaymentMethod: { cash: 0, card: 5, bank: 0 } } },
    validatedJson: schema.parse(input),
  };
  return {
    req: { param: () => 'order', json: async () => ({}) },
    get: (key: string) => state[key],
    json: (data: unknown, status = 200) => Response.json(data, { status }),
  } as unknown as Context;
}

const order = () => new Order({
  status: 'completed', type: 'takeaway', paymentStatus: 'unpaid', customerId: 'saved',
  items: [{ name: 'Tea', qty: 1, price: 100 }], total: 100, deliveryFee: 0, discount: 0,
});

it('requires exactly two positive whole amounts, a retry ID and a real first tender', () => {
  expect(schema.safeParse(request('card', 0)).success).toBe(false);
  expect(schema.safeParse(request('bank', 1.5)).success).toBe(false);
  expect(schema.safeParse({ ...request(), paymentRequestId: undefined }).success).toBe(false);
  expect(schema.safeParse({ ...request(), payments: request().payments.reverse() }).success).toBe(false);
  expect(schema.safeParse({ ...request(), paymentMethod: 'cash' }).success).toBe(false);
  expect(schema.parse(request('bank')).paymentStatus).toBe('paid');
});

it('rejects mismatched totals, tax rates and credit without a saved customer before writing', async () => {
  const doc = order();
  spyOn(Order, 'findOne').mockResolvedValue(doc);
  const write = spyOn(Order, 'findOneAndUpdate').mockResolvedValue(null);
  expect((await recordPayment(context(request('bank', 59)))).status).toBe(409);
  expect((await recordPayment(context(request('card')))).status).toBe(400);
  doc.customerId = undefined;
  expect((await recordPayment(context(request()))).status).toBe(400);
  expect(write).not.toHaveBeenCalled();
});

it('books only the remainder once, rejects changed retries and reverses only that remainder', async () => {
  const doc = order();
  const body = request();
  spyOn(Order, 'findOne').mockResolvedValue(doc);
  const writes: { findOneAndUpdate: (filter: unknown, update: unknown) => Promise<typeof doc> } = Order as unknown as typeof writes;
  const write = spyOn(writes, 'findOneAndUpdate').mockResolvedValue(doc);
  const customer = spyOn(Customer, 'findOneAndUpdate').mockResolvedValue(new Customer({ khataBalance: 60 }));
  spyOn(Customer, 'updateOne').mockResolvedValue({ acknowledged: true, matchedCount: 1, modifiedCount: 1, upsertedCount: 0, upsertedId: null });
  const ledger = spyOn(KhataEntry, 'create').mockResolvedValue([new KhataEntry()]);
  const apply = (update: unknown) => doc.set((update as { $set: Record<string, unknown> }).$set);
  write.mockImplementationOnce(async (_filter, update) => apply(update));
  expect((await recordPayment(context(body))).status).toBe(200);
  expect(doc.paymentStatus).toBe('khata');
  expect(doc.total).toBe(100);
  expect((await recordPayment(context(body))).status).toBe(200);
  expect((await recordPayment(context({ ...body, payments: request('bank').payments }))).status).toBe(409);
  expect(ledger).toHaveBeenCalledTimes(1);
  expect(ledger.mock.calls[0]?.[0]).toMatchObject([{ amount: 60 }]);
  expect((await cancelOrder(context(body))).status).toBe(200);
  expect(ledger.mock.calls[1]?.[0]).toMatchObject([{ amount: -60 }]);
  expect(customer).toHaveBeenCalledTimes(2);
});
