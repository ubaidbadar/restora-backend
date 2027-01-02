import type { Context } from 'hono';
import { getMarket } from '../middlewares/tenant_context';
import type { Workplace } from './workplace';

/**
 * The restaurant's details a receipt carries: logo, name, branch, phone, tax numbers and closing line. Empty ones are left
 * out. The logo is a bounded uploaded image data URL or an HTTPS address. The print client handles rendering and caching.
 */
export default function printHeader(c: Context) {
  const workplace = c.get('workplace') as Workplace | undefined;
  const branch = workplace?.branch;
  const receipt = workplace?.settings?.receipt;
  const logo = workplace?.restaurant.logo;
  return {
    restaurant: workplace?.restaurant.name ?? '',
    logo: logo && (logo.startsWith('https://') || logo.startsWith('/uploads/') || (logo.length <= 2_800_000 && /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(logo))) ? logo : undefined,
    branch: branch ? [branch.name, [branch.address, branch.area, branch.city].filter(Boolean).join(', ')].filter(Boolean).join(' · ') : undefined,
    phone: branch?.phone || undefined,
    // The PC prints with the restaurant's own currency, clock and tax words, whoever is signed in on it.
    market: { country: getMarket().country, timeZone: getMarket().timeZone, pricesIncludeTax: getMarket().taxIncluded },
    ntn: receipt?.ntn || undefined,
    strn: receipt?.strn || undefined,
    footer: receipt?.footer || undefined,
    showVerificationQr: receipt?.showVerificationQr === true,
    kitchenLayout: workplace?.settings?.kitchen?.layout ?? 'standard',
  };
}
