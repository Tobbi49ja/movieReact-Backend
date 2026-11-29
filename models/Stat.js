const mongoose = require('mongoose');

const statSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ['visit', 'app_open', 'apk_download'],
      required: true,
    },
    deviceId: { type: String },
    platform: { type: String },
    createdAt: { type: Date, default: Date.now },
  },
  { timestamps: false }
);

statSchema.index({ type: 1, createdAt: 1 });

module.exports = mongoose.model('Stat', statSchema);
