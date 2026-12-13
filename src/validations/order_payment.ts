import { z } from 'zod';
import PAYMENT_METHODS from '../constants/payment_methods';

const single = z.object({
  payments: z.never().optional(),
  paymentMethod: z.enum(PAYMENT_METHODS),
  paymentRequestId: z.uuid().optional(),
  paymentStatus: z.enum(['paid', 'khata']).default('paid'),
  discount: z.coerce.number().min(0).optional(),
  deliveryFee: z.coerce.number().min(0).optional(),
});

// A distinct method also prevents older servers from treating a split as one full payment.
const amount = z.number().int().positive();
const split = z.object({
  paymentMethod: z.literal('split'),
  paymentRequestId: z.uuid(),
  payments: z.tuple([
    z.object({ method: z.enum(PAYMENT_METHODS), amount }),
    z.object({ method: z.enum([...PAYMENT_METHODS, 'khata']), amount }),
  ]),
}).transform(({ payments, paymentRequestId }) => ({
  paymentRequestId, payments, paymentMethod: payments[0].method,
  paymentStatus: payments[1].method === 'khata' ? 'khata' as const : 'paid' as const,
  discount: undefined, deliveryFee: undefined,
}));

export const orderPaymentSchema = z.union([single, split]);
export type OrderPayment = z.output<typeof orderPaymentSchema>;
export default orderPaymentSchema;
