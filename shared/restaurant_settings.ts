/** The restaurant's settings, as every screen needs them (part of `/me`): name and logo, tax, WhatsApp texts. */
export type KitchenLayout = 'standard' | 'lite';

export default interface RestaurantSettings {
  restaurantName: string;
  /** The logo's URL. Shown on receipts and in the app. */
  logo?: string;
  onboarded: boolean;
  /** False until the tax rates are saved in the first-run setup. */
  taxSet: boolean;
  /** Tax percentage charged for each payment method, e.g. { cash: 16, card: 5 }. */
  taxByPaymentMethod: Record<'cash' | 'card' | 'jazzcash' | 'easypaisa' | 'bank', number>;
  whatsappTemplates: Record<'winback' | 'reservation', string>;
  /** Tax numbers and a closing line printed on customer receipts; each is left off while empty (all of it in `/me`). */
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
