import COUNTRIES, { OTHER_ZONES, type CountryRow } from './countries';

/** How a guest pays. JazzCash and Easypaisa are Pakistan's own wallets; everywhere else `wallet` is the local one. */
export type PaymentMethod = 'cash' | 'card' | 'jazzcash' | 'easypaisa' | 'bank' | 'wallet';

/** Everything that follows from where a restaurant is. */
export interface Market {
  country: string;
  name: string;
  currency: string;
  /** Digits after the point that are really used at a till: 0 for rupees in Pakistan and yen, 3 for Kuwaiti dinars. */
  decimals: 0 | 2 | 3;
  sign: string;
  dial: string;
  trunk: string;
  lengths: number[];
  samplePhone: string;
  /** The restaurant's clock. Days, daily numbers, deals and reports follow it, whatever the device is set to. */
  timeZone: string;
  timeZones: string[];
  hour12: boolean;
  /** What the tax is called on a receipt: Tax, VAT, GST, Sales tax. */
  taxName: string;
  /** Menu prices already hold the tax, so a bill shows it and does not add it. */
  taxIncluded: boolean;
  /** The tax numbers a receipt carries here, e.g. NTN and STRN. At least one. */
  taxNumbers: string[];
  paymentMethods: PaymentMethod[];
  paymentLabels: Record<PaymentMethod, string>;
  /** What a customer's running account is called. */
  credit: 'khata' | 'tab';
  /** The title of the page that lists them all. */
  creditTitle: 'Khata' | 'Tabs';
}

/** Restaurants from before countries were asked for are all here. */
export const HOME_COUNTRY = 'PK';

const rows = new Map(COUNTRIES.map((row) => [row[0], row]));
const markets = new Map<string, Market>();

/** Every country, by name, for the country picker. */
export const COUNTRY_OPTIONS = COUNTRIES.map(([value, label]) => ({ value, label }));

export const isCountry = (code: string) => rows.has(code);

/** Whether this device or server knows the time zone. An unknown one would make every date fail. */
export function isTimeZone(zone: string) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The country a device's time zone is in, to offer it first at sign-up. */
export function countryOfZone(zone: string | undefined): string | undefined {
  if (!zone) return undefined;
  return OTHER_ZONES[zone] ?? COUNTRIES.find((row) => row[9].includes(zone))?.[0];
}

const build = ([country, name, currency, decimals, sign, dial, trunk, lengths, samplePhone, timeZones, hour12, taxName, , taxNumbers, wallet]: CountryRow, timeZone: string, taxIncluded: boolean): Market => ({
  country, name, currency, decimals, sign, dial, trunk, lengths, samplePhone, timeZone, timeZones, hour12, taxName, taxIncluded, taxNumbers,
  paymentMethods: country === 'PK' ? ['cash', 'card', 'jazzcash', 'easypaisa', 'bank'] : ['cash', 'card', 'wallet', 'bank'],
  paymentLabels: { cash: 'Cash', card: 'Card', jazzcash: 'JazzCash', easypaisa: 'Easypaisa', wallet: wallet || 'Mobile wallet', bank: 'Bank transfer' },
  credit: country === 'PK' ? 'khata' : 'tab',
  creditTitle: country === 'PK' ? 'Khata' : 'Tabs',
});

/** What a restaurant saved about where it is (part of its settings). */
export interface MarketSettings {
  country?: string;
  timeZone?: string;
  pricesIncludeTax?: boolean;
}

/** The market a restaurant's settings describe. Anything missing or unknown falls back to what is usual there. */
export function marketOf(settings?: MarketSettings | null): Market {
  const { country, timeZone, pricesIncludeTax } = settings ?? {};
  const row = rows.get(country || HOME_COUNTRY) ?? rows.get(HOME_COUNTRY)!;
  const key = `${row[0]} ${timeZone ?? ''} ${pricesIncludeTax ?? ''}`;
  let market = markets.get(key);
  if (!market) {
    market = build(row, timeZone && isTimeZone(timeZone) ? timeZone : row[9][0]!, pricesIncludeTax ?? row[12]);
    markets.set(key, market);
  }
  return market;
}

/** The tax line of a bill: "Tax (16%)" added to it, "Includes VAT (20%)" when the prices hold it. */
export const taxLine = (taxRate: number, market: Pick<Market, 'taxName'>, taxIncluded = false) => `${taxIncluded ? 'Includes ' : ''}${market.taxName} (${taxRate}%)`;

/** Text written for Pakistan, in the restaurant's words: "On khata" is "On tab" where the word is not known. */
export const creditWords = (text: string, market: Market) =>
  market.credit === 'khata' ? text : text.replace(/khata/g, 'tab').replace(/Khata/g, 'Tab').replace(/KHATA/g, 'TAB');
