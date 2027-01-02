import type { PaymentMethod } from '@shared/market';

/** Every method of every country; `marketOf` says which ones a restaurant uses. */
const PAYMENT_METHODS = ['cash', 'card', 'jazzcash', 'easypaisa', 'bank', 'wallet'] as const satisfies readonly PaymentMethod[];

export type { PaymentMethod };

export default PAYMENT_METHODS;
