import mongoose from 'mongoose';
import { COLLECTION_METHODS, DEFAULT_COLLECTION_METHOD, REQUEST_STATUSES, VEHICLE_TYPES } from '../lib/constants.js';

const requestSchema = new mongoose.Schema(
  {
    donation: { type: mongoose.Schema.Types.ObjectId, ref: 'Donation', required: true, index: true },
    donor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    organization: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    organizationName: { type: String, trim: true, maxlength: 120, default: '' },
    requestedQuantity: { type: Number, required: true, min: 0.5 },
    collectionNotes: { type: String, trim: true, maxlength: 500, default: '' },
    pickupContactName: { type: String, required: true, trim: true, maxlength: 80 },
    pickupContactPhone: { type: String, required: true, trim: true, maxlength: 20 },
    vehicleType: { type: String, enum: [...VEHICLE_TYPES, ''], default: '' },
    // Who collects the food. Legacy rows have no value stored; readers must
    // normalize missing/invalid to volunteer_delivery (see lib/constants).
    collectionMethod: { type: String, enum: COLLECTION_METHODS, default: DEFAULT_COLLECTION_METHOD },
    collectionMethodSetBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    collectionMethodSetAt: { type: Date, default: null },
    // Legacy correction/display note (e.g. pre-collection-method closures).
    correctionNote: { type: String, trim: true, maxlength: 300, default: '' },
    status: { type: String, enum: REQUEST_STATUSES, default: 'pending', index: true },
    donorResponseNote: { type: String, trim: true, maxlength: 300, default: '' },
    respondedAt: { type: Date, default: null },
    readyAt: { type: Date, default: null },
    pickedUpAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    distributionNotes: { type: String, trim: true, maxlength: 400, default: '' },
    distributedCount: { type: Number, default: null },
    // True only for records created by the isolated demo seed (lib/demoSeed.js).
    demo: { type: Boolean, default: false, index: true },
  },
  { timestamps: true }
);

// One request per organization per donation prevents duplicate or spam requests.
requestSchema.index({ donation: 1, organization: 1 }, { unique: true });
requestSchema.index({ organization: 1, status: 1, createdAt: -1 });
requestSchema.index({ donor: 1, status: 1, createdAt: -1 });

export default mongoose.models.DonationRequest || mongoose.model('DonationRequest', requestSchema);
