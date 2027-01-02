import type { Market } from './market';

/** The part of a market that amounts need. The guest's menu page gets only this, not the list of countries. */
export type Currency = Pick<Market, 'currency' | 'decimals' | 'sign'>;

/** Rounds half up to the currency's decimals, without the drift of 1.005 * 100. */
export function roundMoney(amount: number, decimals: number): number {
  const scale = 10 ** decimals;
  return Math.round(Number((amount * scale).toPrecision(15))) / scale;
}

/** Takes the dust off a sum (0.1 + 0.2), without rounding a price that was typed. */
export const tidySum = (amount: number) => roundMoney(amount, 4);

/** The smallest amount that can be paid: Rs 1, $0.01. */
export const smallestAmount = (market: Currency) => 1 / 10 ** market.decimals;

/** "1,250" or "12.50", with India's own grouping for its rupees ("1,00,000"). */
export function formatNumber(amount: number, market: Currency): string {
  const [whole = '0', fraction] = Math.abs(roundMoney(amount, market.decimals)).toFixed(market.decimals).split('.');
  const grouped = market.currency === 'INR' ? whole.replace(/(\d)(?=(\d\d)+\d$)/g, '$1,') : whole.replace(/\B(?=(\d{3})+$)/g, ',');
  return fraction ? `${grouped}.${fraction}` : grouped;
}

/** An amount with its currency: "Rs 1,250", "$12.50", "AED 12.50". */
export function formatMoney(amount: number, market: Currency): string {
  const minus = roundMoney(amount, market.decimals) < 0 ? '-' : '';
  const number = formatNumber(amount, market);
  return /[A-Za-zčł]{2}$/.test(market.sign) ? `${market.sign} ${minus}${number}` : `${minus}${market.sign}${number}`;
}

/**
 * Reads what a cashier typed ("1,250", "Rs 1250", "12.50", "12,50" on a keyboard with a decimal comma), rounded to what
 * the currency has. Anything that is not a number is 0.
 */
export function parseMoney(input: unknown, market: Currency): number {
  if (typeof input === 'number') return roundMoney(Math.abs(input), market.decimals) || 0;
  const text = String(input ?? '').replace(/[^\d.,]/g, '').replace(/[.,]+$/, '');
  // The last separator is the decimal one when what follows cannot be a group of thousands.
  const tail = /[.,](\d+)$/.exec(text)?.[1] ?? '';
  const separator = text.charAt(text.length - tail.length - 1);
  const pointDecimal = market.decimals === 3 && separator === '.';
  const commaDecimal = market.decimals === 3 && separator === ',' && ['TND', 'LYD'].includes(market.currency);
  const decimal = tail !== '' && (tail.length !== 3 || pointDecimal || commaDecimal || /^0[.,]/.test(text));
  const whole = (decimal ? text.slice(0, -tail.length - 1) : text).replace(/\D/g, '');
  return roundMoney(Number(`${whole || 0}.${decimal ? tail : 0}`), market.decimals) || 0;
}
