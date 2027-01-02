import { describe, expect, it } from 'bun:test';
import { runWithTenant } from '../src/middlewares/tenant_context';
import { invoiceLines, invoiceMessage } from '../src/utils/whatsapp_invoice';
import COUNTRIES from '@shared/countries';
import { billOf } from '@shared/bill';
import { addDays, clockTime, dayIn, zonedToIso } from '@shared/clock';
import { countryOfZone, creditWords, marketOf, taxLine } from '@shared/market';
import { formatMoney, parseMoney } from '@shared/money';
import { phoneDigits, showPhone, toPhone } from '@shared/phone';

const at = (country: string, timeZone?: string) => marketOf({ country, timeZone });

describe('countries', () => {
  it('has a working clock and a sample number that can be saved for every country', () => {
    expect(COUNTRIES.length).toBeGreaterThan(200);
    for (const [code, , , , , , , , samplePhone, timeZones] of COUNTRIES) {
      for (const timeZone of timeZones) expect(() => new Intl.DateTimeFormat('en', { timeZone })).not.toThrow();
      expect([code, toPhone(samplePhone, at(code))]).not.toEqual([code, null]);
    }
  });

  it('keeps a restaurant without a country, or with an unknown one, in Pakistan', () => {
    for (const market of [marketOf(), marketOf({}), at('XX')]) expect([market.country, market.currency, market.timeZone, market.taxIncluded]).toEqual(['PK', 'PKR', 'Asia/Karachi', false]);
    expect(at('GB', 'Mars/Base').timeZone).toBe('Europe/London');
    expect(countryOfZone('Asia/Calcutta')).toBe('IN');
    expect(countryOfZone('UTC')).toBeUndefined();
  });

  it('offers JazzCash and Easypaisa only in Pakistan', () => {
    expect(at('PK').paymentMethods).toEqual(['cash', 'card', 'jazzcash', 'easypaisa', 'bank']);
    expect(at('IN').paymentMethods).toEqual(['cash', 'card', 'wallet', 'bank']);
    expect(at('IN').paymentLabels.wallet).toBe('UPI');
  });
});

describe('money', () => {
  it('is written the way each currency is', () => {
    expect(formatMoney(1250, at('PK'))).toBe('Rs 1,250');
    expect(formatMoney(12.5, at('US'))).toBe('$12.50');
    expect(formatMoney(-12.5, at('GB'))).toBe('-£12.50');
    expect(formatMoney(100000, at('IN'))).toBe('₹1,00,000.00');
    expect(formatMoney(1.25, at('KW'))).toBe('KWD 1.250');
    expect(formatMoney(1250, at('JP'))).toBe('¥1,250');
    expect(formatMoney(-0.001, at('US'))).toBe('$0.00');
  });

  it('reads what a cashier types', () => {
    const typed: [string, string | number, number][] = [
      ['PK', 'Rs 1,250', 1250], ['PK', '1250', 1250], ['US', '12.50', 12.5], ['US', '1,250', 1250], ['US', '1,250.5', 1250.5], ['US', '12.', 12],
      ['DE', '12,50', 12.5], ['DE', '1.250,50', 1250.5], ['KW', '1.250', 1.25], ['US', '', 0], ['US', 'abc', 0], ['US', 12.5, 12.5],
    ];
    for (const [country, text, amount] of typed) expect([country, text, parseMoney(text, at(country))]).toEqual([country, text, amount]);
  });

  it('adds cents without drift, and adds or shows the tax', () => {
    const items = [{ price: 0.1, qty: 3 }, { price: 12.5, qty: 2 }];
    expect(billOf({ items, discount: 0, taxRate: 8.875 }, at('US'))).toEqual({ subtotal: 25.3, discount: 0, tax: 2.25, serviceCharge: 0, total: 27.55 });
    expect(billOf({ items, discount: 0, taxRate: 20, taxIncluded: true }, at('GB'))).toEqual({ subtotal: 25.3, discount: 0, tax: 4.22, serviceCharge: 0, total: 25.3 });
    // Pakistan: whole rupees, tax on top, as before.
    expect(billOf({ items: [{ price: 1250, qty: 1 }], discount: 100, taxRate: 16, deliveryFee: 150 }, at('PK'))).toEqual({ subtotal: 1250, discount: 100, tax: 184, serviceCharge: 0, total: 1484 });
    expect(taxLine(20, at('GB'), true)).toBe('Includes VAT (20%)');
    expect(taxLine(16, at('PK'))).toBe('Tax (16%)');
  });
});

describe('phones', () => {
  it('are read the local way and saved with their country', () => {
    const numbers: [string, string, string | null][] = [
      ['PK', '0300-1234567', '+923001234567'], ['PK', '00923001234567', '+923001234567'], ['PK', '923001234567', '+923001234567'], ['PK', '042 35761234', null], ['PK', '+44 7400 123456', '+447400123456'],
      ['GB', '07400 123456', '+447400123456'], ['GB', '+44 (0)7400 123456', '+447400123456'], ['GB', '0300 1234567', '+443001234567'], ['US', '(201) 555-0123', '+12015550123'], ['US', '1 201 555 0123', '+12015550123'],
      ['AE', '050 123 4567', '+971501234567'], ['GB', '+92 300 1234567', '+923001234567'], ['US', '555', null], ['US', 'Ali', null],
    ];
    for (const [country, typed, saved] of numbers) expect([country, typed, toPhone(typed, at(country))]).toEqual([country, typed, saved]);
    expect(showPhone('+923001234567', at('PK'))).toBe('0300-1234567');
    expect(showPhone('+447400123456', at('GB'))).toBe('+44 7400123456');
    expect(phoneDigits('0300 12', at('PK'))).toBe('30012');
    expect(phoneDigits('+44 7400 123', at('GB'))).toBe('7400123');
  });
});

describe('clocks', () => {
  it('turn a local day and time into an instant, through daylight saving', () => {
    expect(zonedToIso('Asia/Karachi', '2026-03-05', '19:30')).toBe('2026-03-05T14:30:00.000Z');
    expect(zonedToIso('America/New_York', '2026-07-04')).toBe('2026-07-04T04:00:00.000Z');
    expect(zonedToIso('America/New_York', '2026-12-04')).toBe('2026-12-04T05:00:00.000Z');
    expect(zonedToIso('Europe/London', '2026-03-29', '12:00')).toBe('2026-03-29T11:00:00.000Z');
    expect(zonedToIso('Asia/Kathmandu', '2026-07-01')).toBe('2026-06-30T18:15:00.000Z');
  });

  it('give the restaurant its own day and hour', () => {
    const instant = Date.parse('2026-07-01T02:30:00Z');
    expect(dayIn('America/New_York', instant)).toBe('2026-06-30');
    expect(dayIn('Asia/Karachi', instant)).toBe('2026-07-01');
    expect(clockTime('America/New_York', instant)).toEqual({ day: 2, time: '22:30' });
    expect(clockTime('Asia/Karachi', Date.parse('2026-06-30T19:00:00Z'))).toEqual({ day: 3, time: '00:00' });
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
  });
});

it('says tab where khata is not a word', () => {
  expect(creditWords('Khata needs a customer: on khata', at('GB'))).toBe('Tab needs a customer: on tab');
  expect(creditWords('On khata', at('PK'))).toBe('On khata');
});

it('writes a WhatsApp invoice in the currency of the restaurant, with plain letters in the PDF', async () => {
  const order = { dailyToken: 7, createdAt: '2026-07-01T18:30:00Z', items: [{ name: 'Pizza', qty: 2, price: 12.5 }], subtotal: 25, tax: 4.17, taxRate: 20, taxIncluded: true, total: 25, paymentStatus: 'paid', payments: [{ method: 'cash', amount: 10 }, { method: 'wallet', amount: 15 }] } as never;
  const [message, pdf] = await runWithTenant('r', () => [invoiceMessage(order, 'Olive'), invoiceLines(order, 'Olive').join('\n')], { country: 'GB' });
  expect(message).toContain('Total: £25.00\nCash: £10.00, Mobile wallet: £15.00');
  expect(message).toContain('01 Jul 2026, 19:30');
  expect(pdf).toContain('Includes VAT (20%): GBP 4.17');
});
