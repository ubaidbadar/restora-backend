import { z } from 'zod';

/** A guest at a table agreeing to WhatsApp offers. */
export const publicOptInSchema = z.object({
  name: z.string().trim().max(80).optional(),
  phone: z.string().trim().min(1, 'Enter your phone number').max(40),
  consent: z.literal(true, { error: 'Tick the box to agree' }),
});

export default publicOptInSchema;
