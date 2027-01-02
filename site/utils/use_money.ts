import { createContext, useContext } from 'react';
import { formatMoney, type Currency } from '@shared/money';

/** The currency of the restaurant whose menu is open, and whether its prices include tax. It comes with the menu, so the page never downloads a list of countries. */
export const CurrencyContext = createContext<Currency & { taxIncluded?: boolean }>({ currency: 'PKR', decimals: 0, sign: 'Rs' });

/** Writes amounts in the restaurant's currency: "Rs 1,250", "$12.50". */
export default function useMoney() {
  const currency = useContext(CurrencyContext);
  return (amount: number) => formatMoney(amount, currency);
}
