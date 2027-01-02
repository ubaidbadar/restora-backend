import { HOME_COUNTRY, marketOf } from '@shared/market';
import defaultTax from '../constants/default_tax';
import mongoose, { Schema, type Model } from 'mongoose';
import type { PaymentMethod } from '../constants/payment_methods';
import type { TemplateKey } from '../constants/template_keys';
import tenantPlugin from './plugins/tenant_plugin';
import type { StoredRestaurantSettings } from './restaurant';

export interface ISettings {
  _id?: string;
  restaurantId?: string;
  restaurantName: string;
  logo?: string;
  onboarded?: boolean;
  taxSet?: boolean;
  taxByPaymentMethod?: Record<PaymentMethod, number>;
  whatsappTemplates?: Record<TemplateKey, string>;
  /** Printed on customer receipts; each line is left off while empty. */
  receipt?: { ntn?: string; strn?: string; footer?: string; showVerificationQr?: boolean };
  kitchen?: { layout?: 'standard' | 'lite' };
  /** The restaurant's theme, light or dark, and sidebar (see shared/restaurant_settings). */
  appearance?: { theme?: string; mode?: string; sidebar?: string };
  updatedAt?: string;
  createdAt?: string;
}

const SettingsSchema = new Schema<ISettings>(
  {
    restaurantId: { type: String, required: true, unique: true },
    restaurantName: { type: String, required: true, trim: true },
    logo: { type: String },
    onboarded: { type: Boolean, default: false },
    taxSet: { type: Boolean, default: false },
    taxByPaymentMethod: {
      cash: { type: Number, default: 16 },
      card: { type: Number, default: 5 },
      jazzcash: { type: Number, default: 5 },
      easypaisa: { type: Number, default: 5 },
      bank: { type: Number, default: 5 },
      wallet: { type: Number, default: 0 },
    },
    receipt: {
      ntn: { type: String, trim: true },
      strn: { type: String, trim: true },
      footer: { type: String, trim: true },
      showVerificationQr: { type: Boolean, default: false },
    },
    kitchen: { layout: { type: String, enum: ['standard', 'lite'], default: 'standard' } },
    appearance: {
      theme: { type: String, enum: ['indigo', 'saffron', 'emerald', 'ocean', 'bordeaux', 'onyx'], default: 'indigo' },
      mode: { type: String, enum: ['light', 'dark', 'system'], default: 'light' },
      sidebar: { type: String, enum: ['theme', 'plain'], default: 'plain' },
    },
    whatsappTemplates: {
      winback: {
        type: String,
        default: 'Assalam o Alaikum {name}! We miss you at {restaurant}. Order this week and get 10% off your karahi.',
      },
      reservation: {
        type: String,
        default: 'Hi {name}, your table for {party} at {restaurant} is booked for {date} at {time}. Reply YES to confirm.',
      },
    },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform: (_doc, ret: Record<string, unknown>) => {
        if (ret._id) ret._id = String(ret._id);
        delete ret.__v;
        return ret;
      },
    },
    toObject: {
      virtuals: true,
      transform: (_doc, ret: Record<string, unknown>) => {
        if (ret._id) ret._id = String(ret._id);
        delete ret.__v;
        return ret;
      },
    },
  }
);

SettingsSchema.plugin(tenantPlugin);

const Settings: Model<ISettings> =
  mongoose.models.Settings || mongoose.model<ISettings>('Settings', SettingsSchema);

/** The first win-back message of a restaurant outside Pakistan; the owner can change it. */
const WINBACK_ABROAD = 'Hi {name}, we miss you at {restaurant}! Order this week and get 10% off.';

// Existing restaurants keep their legacy settings until the first write to the restaurant document.
export function restaurantSettingsSnapshot(saved?: Partial<StoredRestaurantSettings>): StoredRestaurantSettings {
  const defaults = new Settings();
  const market = marketOf(saved);
  return {
    country: market.country,
    timeZone: market.timeZone,
    pricesIncludeTax: market.taxIncluded,
    onboarded: saved?.onboarded ?? false,
    taxSet: saved?.taxSet ?? false,
    taxByPaymentMethod: { ...defaultTax(market.country), ...saved?.taxByPaymentMethod },
    whatsappTemplates: { ...defaults.whatsappTemplates!, ...(market.country !== HOME_COUNTRY && { winback: WINBACK_ABROAD }), ...saved?.whatsappTemplates },
    receipt: { showVerificationQr: false, ...saved?.receipt },
    kitchen: { layout: saved?.kitchen?.layout ?? 'standard' },
    orderActions: { customPrices: saved?.orderActions?.customPrices === true, removeOrders: saved?.orderActions?.removeOrders === true },
    appearance: { theme: 'indigo', mode: 'light', sidebar: 'plain', ...saved?.appearance },
    ...(saved?.updatedAt && { updatedAt: new Date(saved.updatedAt).toISOString() }),
  };
}

export default Settings;
