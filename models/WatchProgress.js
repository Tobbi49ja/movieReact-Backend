const mongoose = require('mongoose');

const watchProgressSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    mediaType: { type: String, enum: ['movie', 'tv'], required: true },
    tmdbId: { type: Number, required: true, min: 1 },
    season: { type: Number, integer: true, default: 0, min: 0 },
    episode: { type: Number, integer: true, default: 0, min: 0 },
    title: { type: String, trim: true, maxlength: 200, required: true },
    poster: { type: String, maxlength: 300, default: '' },
    positionSec: { type: Number, default: 0, min: 0, max: 86400 },
    durationSec: { type: Number, default: 0, min: 0, max: 86400 },
    watchedAt: { type: Date, required: true },
  },
  { timestamps: true, strict: true }
);

watchProgressSchema.index(
  { user: 1, mediaType: 1, tmdbId: 1, season: 1, episode: 1 },
  { unique: true }
);
watchProgressSchema.index({ user: 1, watchedAt: -1 });

module.exports = mongoose.model('WatchProgress', watchProgressSchema);
