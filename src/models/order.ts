import PAYMENT_METHODS, { type PaymentMethod } from '../constants/payment_methods';
import mongoose, { Schema, type Document, type Model } from 'mongoose';
import tenantPlugin from './plugins/tenant_plugin';
import randomToken from '../utils/random_token';
import ORDER_STATUSES, { type OrderStatus } from '../constants/order_status';
import CANCEL_REASONS, { type CancelReason } from '../constants/cancel_reasons';
import type { IAuditEntry } from './audit_entry';

export interface IOrderItem {
  itemId: string;
  name: string;
  /** The size and add-ons as picked, so the order can be opened for editing. */
  sizeId?: string;
  sizeName?: string;
  addonIds?: string[];
  addons?: { name: string; price: number }[];
  /** For a deal: the dishes in it, per one deal, as they were when ordered (for the kitchen and the receipt). */
  includes?: { name: string; sizeName?: string; qty: number }[];
  note?: string;
  /** Menu price per unit when this order was saved; optional for orders created before price overrides existed. */
  menuPrice?: number;
  /** Whether staff explicitly set a custom price for this order line. */
  priceOverridden?: boolean;
  /** Final per-unit price charged for this order line. */
  price: number;
  qty: number;
}

export interface IOrderCustomer {
  _id?: string;
  name: string;
  phone?: string;
}

/** Who cancelled the order, when and why. Older cancellations have no reason. */
export interface IOrderCancellation {
  reason?: CancelReason;
  note?: string;
  byName?: string;
  at: Date;
}

export interface IOrder {
  _id?: string;
  restaurantId?: string;
  dailyToken: number;
  /** Public, unguessable reference for the customer invoice (not an authentication credential). */
  verificationCode?: string;
  branchId: string;
  customerId?: string;
  /** Immutable WhatsApp recipient/number used for the order's invoice. */
  whatsappPhone?: string;
  whatsappPhoneNumberId?: string;
  customer?: IOrderCustomer;
  type: 'dine_in' | 'takeaway' | 'delivery';
  status: OrderStatus;
  items: IOrderItem[];
  subtotal: number;
  discount: number;
  taxRate: number;
  tax: number;
  /** The prices held the tax when the order was taken: `tax` is part of the total, not added to it. */
  taxIncluded?: boolean;
  deliveryFee: number;
  /** Dine-in service charge configuration and applied amount. */
  serviceChargeType?: 'percentage' | 'fixed';
  serviceChargeValue?: number;
  serviceCharge: number;
  total: number;
  payments?: { method: PaymentMethod | 'khata'; amount: number }[];
  paymentMethod?: PaymentMethod;
  paymentStatus: 'paid' | 'unpaid' | 'khata';
  /** Stable identity of a payment submission, used to reconcile a lost response. */
  paymentRequestId?: string;
  paymentRequestFingerprint?: string;
  tableId?: string;
  tableName?: string;
  area?: string;
  address?: string;
  rider?: string;
  /** Name of the person who placed the order, printed on the receipt. */
  takenBy?: string;
  dayKey: string; // YYYY-MM-DD on the restaurant's clock, for querying/indexing
  /** Made on the device that took the order; sending it again (offline sync, a retry) returns the same order. */
  clientId?: string;
  /** When the order was taken, if that was before it reached the server (taken offline). */
  placedAt?: string;
  /** Set when the order is cancelled. */
  cancellation?: IOrderCancellation;
  /** Irreversibly voided; retained for invoice verification, audit and retry deduplication. */
  removedAt?: Date;
  /** When its dishes or details were last changed after it was placed (the receipt then says UPDATED). */
  editedAt?: string;
  createdAt?: string;
  updatedAt?: string;
  /** Activity / audit timeline entries for the order (populated on listOrders). */
  entries?: IAuditEntry[];
}

const OrderItemSchema = new Schema(
  {
    itemId: { type: String, required: true },
    name: { type: String, required: true },
    sizeId: { type: String },
    sizeName: { type: String },
    addonIds: { type: [String], default: undefined },
    addons: [{ name: { type: String }, price: { type: Number } }],
    includes: { type: [{ _id: false, name: { type: String }, sizeName: { type: String }, qty: { type: Number } }], default: undefined },
    note: { type: String },
    menuPrice: { type: Number, min: 0 },
    priceOverridden: { type: Boolean, default: false },
    price: { type: Number, required: true, min: 0 },
    qty: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

const OrderCustomerSchema = new Schema(
  {
    _id: { type: String },
    name: { type: String, required: true },
    phone: { type: String },
  },
  { _id: false }
);

const OrderCancellationSchema = new Schema(
  {
    reason: { type: String, enum: CANCEL_REASONS },
    note: { type: String },
    byName: { type: String },
    at: { type: Date, required: true },
  },
  { _id: false }
);

const OrderSchema = new Schema<IOrder>(
  {
    dailyToken: { type: Number, required: true },
    verificationCode: { type: String, immutable: true },
    branchId: { type: String, required: true, index: true },
    customerId: { type: String, index: true },
    whatsappPhone: { type: String, index: true },
    whatsappPhoneNumberId: { type: String },
    customer: { type: OrderCustomerSchema },
    type: { type: String, enum: ['dine_in', 'takeaway', 'delivery'], required: true },
    status: {
      type: String,
      enum: ORDER_STATUSES,
      default: 'new',
      index: true,
    },
    items: { type: [OrderItemSchema], default: [] },
    subtotal: { type: Number, required: true, default: 0 },
    discount: { type: Number, required: true, default: 0 },
    taxRate: { type: Number, required: true, default: 0 },
    tax: { type: Number, required: true, default: 0 },
    taxIncluded: { type: Boolean },
    deliveryFee: { type: Number, required: true, default: 0 },
    serviceChargeType: { type: String, enum: ['percentage', 'fixed'] },
    serviceChargeValue: { type: Number, min: 0 },
    serviceCharge: { type: Number, required: true, default: 0 },
    total: { type: Number, required: true, default: 0 },
    payments: { type: [new Schema({ method: { type: String, required: true }, amount: { type: Number, required: true, min: 0 } }, { _id: false })], default: undefined },
    paymentMethod: { type: String, enum: PAYMENT_METHODS },
    paymentStatus: { type: String, enum: ['paid', 'unpaid', 'khata'], default: 'unpaid', index: true },
    paymentRequestId: { type: String },
    paymentRequestFingerprint: { type: String },
    tableId: { type: String },
    tableName: { type: String },
    area: { type: String },
    address: { type: String },
    rider: { type: String },
    takenBy: { type: String },
    dayKey: { type: String, required: true, index: true },
    clientId: { type: String },
    placedAt: { type: String },
    cancellation: { type: OrderCancellationSchema },
    removedAt: { type: Date },
    editedAt: { type: String },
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

OrderSchema.plugin(tenantPlugin);
OrderSchema.pre('validate', function () {
  if (this.isNew && !this.verificationCode) this.verificationCode = randomToken(16);
});
OrderSchema.index({ verificationCode: 1 }, { unique: true, partialFilterExpression: { verificationCode: { $type: 'string' } } });
// Live updates on a standalone MongoDB read what changed lately (services/order_events).
OrderSchema.index({ updatedAt: 1 });
OrderSchema.index({ restaurantId: 1, branchId: 1, dayKey: 1, dailyToken: 1 });
OrderSchema.index({ customerId: 1, restaurantId: 1, createdAt: -1 });
OrderSchema.index({ restaurantId: 1, createdAt: -1 });
// One order per device-made id: an order synced twice is saved once.
OrderSchema.index({ restaurantId: 1, clientId: 1 }, { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } });

const Order: Model<IOrder> = mongoose.models.Order || mongoose.model<IOrder>('Order', OrderSchema);

export default Order;
