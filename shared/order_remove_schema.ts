import { z } from 'zod';

const orderRemoveSchema = z.object({
  ids: z.array(z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid order ID')).min(1).max(100)
    .transform(ids => [...new Set(ids.map(id => id.toLowerCase()))]),
  reason: z.string().trim().min(1, 'Explain why the orders are being removed').max(200, 'Keep the reason under 200 characters'),
});

export default orderRemoveSchema;
