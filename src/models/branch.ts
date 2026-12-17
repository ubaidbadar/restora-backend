import mongoose, { Schema, type Document, type Model } from 'mongoose';
import tenantPlugin from './plugins/tenant_plugin';

export interface IBranch {
  _id?: string;
  restaurantId?: string;
  name: string;
  address?: string;
  area?: string;
  city?: string;
  phone?: string;
  online?: { slug: string; pickup: boolean; delivery: boolean; fee: number };
  isActive?: boolean;
  archivedAt?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const BranchSchema = new Schema<IBranch>(
  {
    name: { type: String, required: true, trim: true },
    address: { type: String, trim: true },
    area: { type: String, trim: true },
    city: { type: String, trim: true },
    phone: { type: String, trim: true },
    online: { type: new Schema({ slug: String, pickup: Boolean, delivery: Boolean, fee: Number }, { _id: false }) },
    isActive: { type: Boolean, default: true },
    archivedAt: { type: String },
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

BranchSchema.index({ 'online.slug': 1 }, { unique: true, sparse: true });
BranchSchema.plugin(tenantPlugin);

const Branch: Model<IBranch> = mongoose.models.Branch || mongoose.model<IBranch>('Branch', BranchSchema);

export default Branch;
