import type { Currency } from '@shared/money';
import type AddonGroup from './addon_group';
import type Dish from './dish';
import type TableOrder from './table_order';

/** What a guest sees after scanning a table's QR code (the same shape as `GET /api/v1/public/t/:code`). */
export default interface TableMenu {
  restaurant: { name: string; logo?: string };
  branch: { name: string };
  /** The restaurant's currency, a phone number as people there write it, whether they say "4pm" or "16:00", and whether prices include tax. */
  market: Currency & { country: string; samplePhone: string; hour12: boolean; taxIncluded: boolean };
  table: { name: string };
  orders: TableOrder[];
  categories: { _id: string; name: string }[];
  addonGroups: AddonGroup[];
  items: Dish[];
}
