import type { Context } from 'hono';
import type { PipelineStage } from 'mongoose';
import type { z } from 'zod';
import { restaurantSettingsSnapshot } from '../models/settings';
import { marketOf } from '@shared/market';
import defaultTax from '../constants/default_tax';
import Order from '../models/order';
import Restaurant from '../models/restaurant';
import logAudit, { auditActor } from '../utils/audit';
import httpError from '../utils/http_error';
import storeImage from '../utils/store_image';
import type { Workplace } from '../utils/workplace';
import { runWithoutTenant } from '../middlewares/tenant_context';
import { uploadToCloudflare, IMAGE_TYPES, MAX_IMAGE_BYTES } from '../services/cloudflare_storage';
import type { settingsUpdateSchema } from '../validations/settings';

type SettingsUpdate = z.infer<typeof settingsUpdateSchema>;

export function getSettings(c: Context) {
  const { restaurant, settings } = c.get('workplace') as Workplace;
  return c.json({ ...restaurantSettingsSnapshot(settings), restaurantName: restaurant.name, logo: restaurant.logo });
}

async function saveSettings(c: Context, { restaurantName, logo, country, timeZone, pricesIncludeTax, ...groups }: SettingsUpdate) {
  const workplace = c.get('workplace') as Workplace;
  const updatedAt = new Date().toISOString();
  const taxSet = Object.keys(groups.taxByPaymentMethod ?? {}).length > 0;
  // Seed a legacy record only if no concurrent request has already saved it on the restaurant.
  const pipeline: PipelineStage[] = [{
    $set: {
      ...(restaurantName !== undefined && { name: { $literal: restaurantName } }),
      ...(logo !== undefined && { logo: logo === null ? '$$REMOVE' : { $literal: logo } }),
      settings: {
        $mergeObjects: [
          { $ifNull: ['$settings', { $literal: restaurantSettingsSnapshot(workplace.settings) }] },
          { updatedAt, ...(taxSet && { taxSet: true }), ...(country && { country }), ...(timeZone && { timeZone }), ...(pricesIncludeTax !== undefined && { pricesIncludeTax }) },
        ],
      },
    },
  }];

  const changes: Record<string, unknown> = {};
  for (const [group, values] of Object.entries(groups)) {
    for (const [key, value] of Object.entries(values ?? {})) {
      changes[`settings.${group}.${key}`] = group === 'receipt' && value === '' ? '$$REMOVE' : { $literal: value };
    }
  }
  if (Object.keys(changes).length) pipeline.push({ $set: changes });

  const saved = await runWithoutTenant(() => Restaurant.findOneAndUpdate(
    { _id: workplace.restaurant._id, status: 'active' },
    pipeline,
    { new: true, updatePipeline: true, projection: { name: 1, logo: 1, settings: 1 } },
  ));
  if (!saved) throw httpError(404, 'Restaurant not found');

  return { ...saved.settings!, restaurantName: saved.name, logo: saved.logo };
}

export async function updateSettings(c: Context) {
  const body = c.get('validatedJson') as SettingsUpdate;
  const current = marketOf((c.get('workplace') as Workplace).settings);
  if (body.country && body.country !== current.country) {
    // Amounts are saved without a currency, so a new country would turn Rs 500 into $500.
    if (await Order.exists({})) return c.json({ message: `This restaurant already has orders in ${current.currency}, so its country can no longer change` }, 409);
    const next = marketOf({ country: body.country, timeZone: body.timeZone, pricesIncludeTax: body.pricesIncludeTax });
    body.timeZone = next.timeZone;
    body.pricesIncludeTax = next.taxIncluded;
    body.taxByPaymentMethod ??= defaultTax(next.country);
  }
  const logo = await storeImage(c, body.logo, 'logos');
  const saved = await saveSettings(c, { ...body, logo });
  await logAudit({ action: 'settings.updated', actor: auditActor(c), target: { type: 'settings' } });
  return c.json(saved);
}

export async function uploadLogo(c: Context) {
  let logoUrl: string | null | undefined;
  let key: string | undefined;

  if ((c.req.header('content-type') || '').includes('multipart/form-data')) {
    const body = await c.req.parseBody();
    const file = body['file'] || body['logo'] || body['image'];
    if (!(file instanceof File) || !IMAGE_TYPES[file.type] || file.size > MAX_IMAGE_BYTES) {
      return c.json({ message: 'Use a JPEG, PNG, WebP or GIF image of up to 5 MB' }, 400);
    }
    const result = await uploadToCloudflare(new Uint8Array(await file.arrayBuffer()), {
      prefix: `r_${c.get('restaurantId')}/logos`,
      contentType: file.type,
    });
    logoUrl = result.url;
    key = result.key;
  } else {
    const json = await c.req.json().catch(() => null);
    if (typeof json?.dataUrl !== 'string' || !json.dataUrl.startsWith('data:')) {
      return c.json({ message: 'No valid image file uploaded' }, 400);
    }
    logoUrl = await storeImage(c, json.dataUrl, 'logos');
  }

  await saveSettings(c, { logo: logoUrl });
  await logAudit({
    action: 'settings.logo_uploaded',
    actor: auditActor(c),
    target: { type: 'settings', label: logoUrl ?? undefined },
  });

  return c.json({ logo: logoUrl, key });
}

export default {
  get: getSettings,
  update: updateSettings,
  uploadLogo,
};
