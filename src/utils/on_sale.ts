import { clockTime } from '@shared/clock';
import { getMarket } from '../middlewares/tenant_context';

/**
 * Whether a dish or deal is sold at the given time on the restaurant's clock: on one of its days (none is every day) and within its
 * hours (none is all day). Hours where `to` comes before `from` run past midnight, so 22:00 to 02:00 is a late-night deal.
 */
export default function onSale(item: { days?: number[]; from?: string; to?: string }, at: number = Date.now()): boolean {
  const { day, time: now } = clockTime(getMarket().timeZone, at);
  if (item.days?.length && !item.days.includes(day)) return false;
  if (!item.from || !item.to) return true;
  return item.from < item.to ? now >= item.from && now < item.to : now >= item.from || now < item.to;
}
