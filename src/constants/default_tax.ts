import { HOME_COUNTRY } from '@shared/market';
import type { PaymentMethod } from './payment_methods';

/** The tax rates a restaurant starts with. Only Pakistan's are known to differ by method; anywhere else the owner enters theirs. */
const defaultTax = (country?: string): Record<PaymentMethod, number> =>
  !country || country === HOME_COUNTRY
    ? { cash: 16, card: 5, jazzcash: 5, easypaisa: 5, bank: 5, wallet: 0 }
    : { cash: 0, card: 0, jazzcash: 0, easypaisa: 0, bank: 0, wallet: 0 };

export default defaultTax;
