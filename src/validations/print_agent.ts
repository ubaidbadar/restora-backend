import { z } from 'zod';

export const printAgentCreateSchema = z.object({
  name: z.string().trim().min(1, 'Name the PC, e.g. Counter PC').max(40),
  client: z.enum(['desktop', 'legacy']).default('legacy'),
});

const margin = (max: number) => z.number().min(0).max(max).multipleOf(0.1);

export const printerUpdateSchema = z.object({
  calibration: z.object({
    darkerText: z.boolean(),
    margins: z.object({ top: margin(10), bottom: margin(10), left: margin(8), right: margin(8) }),
  }).optional(),
  label: z.string().trim().min(1, 'Name this printer, e.g. Kitchen').max(30),
  prints: z.array(z.enum(['kitchen', 'receipt'])).default([]),
  categoryIds: z.array(z.string()).default([]),
  width: z.union([z.literal(48), z.literal(32)]),
  copies: z.coerce.number().int().min(1).max(5),
});

/** What the agent sends: the printers Windows lists, and its version. */
export const printersReportSchema = z.object({
  version: z.string().max(20).optional(),
  printers: z.array(z.string().min(1).max(200)).max(50),
  // Additive metadata: older agents still send only printers/name strings.
  printerStatuses: z.array(z.object({
    systemName: z.string().min(1).max(200),
    port: z.string().max(512),
    state: z.enum(['ready', 'offline', 'paper_out', 'error', 'not_found', 'unknown']),
    source: z.enum(['spooler', 'pnp', 'printer']),
    checkedAt: z.number().int().nonnegative(),
  })).max(50).optional(),
  wpp: z.union([z.boolean(), z.literal('unknown')]).optional(),
});

export const agentPairSchema = printersReportSchema.extend({
  code: z.string().regex(/^\d{6}$/, 'The code is 6 digits'),
  client: z.enum(['desktop', 'legacy']).default('legacy'),
});

export const printJobResultSchema = z.object({
  status: z.enum(['printed', 'failed']),
  error: z.string().max(300).optional(),
});

export const printJobCreateSchema = z.object({
  orderId: z.string().min(1),
  kind: z.enum(['kitchen', 'receipt']),
  layout: z.enum(['light', 'professional']).optional(),
});
