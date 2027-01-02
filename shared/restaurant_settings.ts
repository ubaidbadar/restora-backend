import type { PaymentMethod } from './market';

/** The restaurant's settings, as every screen needs them (part of `/me`): name and logo, tax, WhatsApp texts. */
export type KitchenLayout = 'standard' | 'lite';

export default interface RestaurantSettings {
  restaurantName: string;
  /** The logo's URL. Shown on receipts and in the app. */
  logo?: string;
  onboarded: boolean;
  /** Where the restaurant is (ISO code, e.g. PK, GB): its currency, phone numbers, tax words and payment methods. Left out: Pakistan. */
  country?: string;
  /** Its clock, e.g. Asia/Karachi. Left out: the country's main one. */
  timeZone?: string;
  /** Menu prices already hold the tax (VAT, GST): bills show it instead of adding it. */
  pricesIncludeTax?: boolean;
  /** False until the tax rates are saved in the first-run setup. */
  taxSet: boolean;
  /** Tax percentage charged for each payment method, e.g. { cash: 16, card: 5 }. */
  taxByPaymentMethod: Record<PaymentMethod, number>;
  whatsappTemplates: Record<'winback' | 'reservation', string>;
  /** The country's tax numbers (`ntn` the first, `strn` the second where it has one) and a closing line printed on customer receipts; each is left off while empty (all of it in `/me`). */
  receipt?: { ntn?: string; strn?: string; footer?: string; showVerificationQr?: boolean };
  /** One restaurant-wide kitchen ticket design, shared by browser and Windows printing. */
  kitchen?: { layout?: KitchenLayout };
  /**
   * How Restora looks for everyone in the restaurant: one of the themes (each has a light and a dark side), light, dark
   * or each device's own setting, and the desktop sidebar in the theme colour or plain. Always in `/me`, with defaults.
   */
  appearance?: {
    theme: 'indigo' | 'saffron' | 'emerald' | 'ocean' | 'bordeaux' | 'onyx';
    mode: 'light' | 'dark' | 'system';
    sidebar: 'theme' | 'plain';
  };
  /** Explicit restaurant-wide opt-ins; both are off for existing and new restaurants. */
  orderActions?: { customPrices?: boolean; removeOrders?: boolean };
  /** When the settings were last saved (ISO). */
  updatedAt?: string;
}
