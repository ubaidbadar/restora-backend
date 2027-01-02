import { dayIn } from '@shared/clock';
import { getMarket } from '../middlewares/tenant_context';

/** The restaurant's calendar day as YYYY-MM-DD. */
const dayKey = (value: string | number | Date = Date.now()) => dayIn(getMarket().timeZone, value);

export default dayKey;
