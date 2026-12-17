import { z } from 'zod';
import { phoneSchema } from './customer';
import { orderItemInputSchema } from './order';

export const onlineSettings = z.strictObject({
  pickup: z.boolean(),
  delivery: z.boolean(),
  fee: z.number().int().min(0).max(100000),
});

export const onlineOrder = z.object({
  items: z.array(orderItemInputSchema.extend({
    itemId: z.string().regex(/^[a-f0-9]{24}$/),
    addonIds: z.array(z.string().max(64)).max(100).default([]),
    note: z.string().trim().max(300).nullish(),
    qty: z.number().int().min(1).max(20),
  })).min(1).max(30),
  clientId: z.uuidv4(),
  name: z.string().trim().min(1).max(80),
  phone: phoneSchema,
  type: z.enum(['takeaway', 'delivery']),
  address: z.string().trim().max(300).optional(),
  total: z.number().nonnegative(),
}).refine((order) => order.type !== 'delivery' || !!order.address, { message: 'Enter a delivery address', path: ['address'] });
