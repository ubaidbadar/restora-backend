import type { Market } from './market';
import { roundMoney, tidySum } from './money';

export interface Bill {
  subtotal: number;
  discount: number;
  tax: number;
  serviceCharge: number;
  total: number;
}

/**
 * A bill. `taxRate` is a percentage (16 means 16%). Tax and a percentage service charge use the dishes after the discount;
 * the delivery fee is not taxed. With `taxIncluded` the menu prices already hold the tax: it is shown, not added.
 */
export function billOf(
  { items, discount, taxRate, deliveryFee = 0, serviceChargeType, serviceChargeValue = 0, taxIncluded = false }: {
    items: { price: number; qty: number }[];
    discount: number;
    taxRate: number;
    deliveryFee?: number;
    serviceChargeType?: 'percentage' | 'fixed';
    serviceChargeValue?: number;
    taxIncluded?: boolean;
  },
  market: Pick<Market, 'decimals'>,
): Bill {
  const round = (amount: number) => roundMoney(amount, market.decimals);
  const subtotal = tidySum(items.reduce((sum, item) => sum + item.price * item.qty, 0));
  const applied = Math.min(Math.max(0, discount), subtotal);
  const net = tidySum(subtotal - applied);
  const tax = round(taxIncluded ? (net * taxRate) / (100 + taxRate) : (net * taxRate) / 100);
  const serviceCharge = serviceChargeType === 'percentage'
    ? round((net * serviceChargeValue) / 100)
    : serviceChargeType === 'fixed' ? round(serviceChargeValue) : 0;
  return { subtotal, discount: applied, tax, serviceCharge, total: tidySum(net + (taxIncluded ? 0 : tax) + deliveryFee + serviceCharge) };
}
