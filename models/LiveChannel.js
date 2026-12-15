const mongoose = require('mongoose');

const liveChannelSchema = new mongoose.Schema(
  {
    channelId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    logo: {
      type: String,
      default: '',
    },
    url: {
      type: String,
      required: true,
    },
    country: {
      type: String,
      required: true,
      index: true,
      uppercase: true,
      trim: true,
    },
    categories: {
      type: [String],
      default: [],
    },
    languages: { type: [String], default: [], index: true },
    group: {
      type: String,
      default: '',
    },
    referrer: {
      type: String,
      default: '',
    },
    userAgent: {
      type: String,
      default: '',
    },
    healthy: {
      type: Boolean,
      default: true,
      index: true,
    },
    lastCheckedAt: {
      type: Date,
      default: null,
    },
    httpStatus: {
      type: Number,
      default: null,
    },
  },
  { timestamps: true }
);

liveChannelSchema.index({ country: 1, categories: 1, healthy: 1, name: 1 });
liveChannelSchema.index({ healthy: 1, name: 1 });

module.exports = mongoose.model('LiveChannel', liveChannelSchema);
