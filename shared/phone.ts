import type { Market } from './market';

/**
 * A phone number as it is saved: +, the country, the number. Typed the local way ("0300 1234567", "07400 123456"), with the
 * country ("+92 300…", "0092…", "92…") or from abroad with a +. Null when it cannot be a number. Pakistan takes mobiles
 * only, as it always has.
 */
export function toPhone(input: string, market: Market): string | null {
  if (!input || typeof input !== 'string') return null;
  const text = input.replace(/[\s\-().\u00a0]/g, '');
  if (!/^\+?\d+$/.test(text)) return null;
  const fits = (number: string) => (market.country === 'PK' ? /^3\d{9}$/.test(number) : market.lengths.includes(number.length));
  const national = (number: string) => {
    const short = market.trunk && number.startsWith(market.trunk) ? number.slice(market.trunk.length) : '';
    return short && fits(short) ? short : fits(number) ? number : null;
  };
  const abroad = text.startsWith('+') ? text.slice(1) : text.startsWith('00') ? text.slice(2) : null;
  if (abroad !== null) {
    if (abroad.startsWith(market.dial)) {
      const number = national(abroad.slice(market.dial.length));
      // North America and the Caribbean share +1, Russia and Kazakhstan +7: the same length, so this covers them.
      return number ? `+${market.dial}${number}` : null;
    }
    return /^[1-9]\d{7,14}$/.test(abroad) ? `+${abroad}` : null;
  }
  const local = national(text);
  if (local) return `+${market.dial}${local}`;
  const rest = text.startsWith(market.dial) ? text.slice(market.dial.length) : '';
  return rest && fits(rest) ? `+${market.dial}${rest}` : null;
}

/** A saved number as people here read it: 0300-1234567 in Pakistan, "+44 7400123456" elsewhere. */
export function showPhone(phone: string, market: Market): string {
  const saved = toPhone(phone, market);
  if (!saved?.startsWith(`+${market.dial}`)) return phone;
  const number = saved.slice(market.dial.length + 1);
  return market.country === 'PK' ? `0${number.slice(0, 3)}-${number.slice(3)}` : `+${market.dial} ${number}`;
}

/** The digits two ways of writing one number share, for searching: no country, no trunk prefix. */
export function phoneDigits(input: string, market: Market): string {
  const digits = input.replace(/\D/g, '').replace(/^00/, '');
  if (digits.startsWith(market.dial) && digits.length - market.dial.length >= 7) return digits.slice(market.dial.length);
  return market.trunk && digits.startsWith(market.trunk) ? digits.slice(market.trunk.length) : digits;
}
