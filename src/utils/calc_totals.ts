import { billOf, type Bill } from '@shared/bill';
import { getMarket } from '../middlewares/tenant_context';

export interface LineItem {
  price: number;
  qty: number;
}

export type Totals = Bill;

/** A bill in the restaurant's currency (see `billOf`). `taxIncluded` is the order's own: a later change of the setting leaves placed orders alone. */
export default function calcTotals(
  items: LineItem[], discount: number, taxRate: number, taxIncluded: boolean, deliveryFee = 0,
  serviceChargeType?: 'percentage' | 'fixed', serviceChargeValue = 0,
): Totals {
  return billOf({ items, discount, taxRate, taxIncluded, deliveryFee, serviceChargeType, serviceChargeValue }, getMarket());
}
