import Restaurant from '../models/restaurant';
import { runWithoutTenant } from '../middlewares/tenant_context';

/** Where a restaurant is, for work that starts from a table or a WhatsApp number instead of someone signed in there. */
export default async function marketSettings(restaurantId: string) {
  const restaurant = await runWithoutTenant(() => Restaurant.findById(restaurantId).select('settings'));
  return restaurant?.settings ?? {};
}
