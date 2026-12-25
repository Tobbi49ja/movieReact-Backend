const express = require('express');
const router = express.Router();
const WatchProgress = require('../models/WatchProgress');
const { protect } = require('../middleware/auth');

function sanitizeItem(raw) {
  if (!raw || typeof raw !== 'object') return null;

  const mediaType = raw.mediaType;
  if (mediaType !== 'movie' && mediaType !== 'tv') return null;

  const tmdbId = Number(raw.tmdbId);
  if (!Number.isInteger(tmdbId) || tmdbId < 1) return null;

  let title = raw.title;
  if (typeof title !== 'string') return null;
  title = title.trim().slice(0, 200);
  if (!title) return null;

  let poster = '';
  if (typeof raw.poster === 'string') poster = raw.poster.trim().slice(0, 300);

  let season = 0;
  let episode = 0;
  if (mediaType === 'tv') {
    if (raw.season !== undefined && raw.season !== null) {
      season = Number(raw.season);
      if (!Number.isInteger(season) || season < 0) return null;
    }
    if (raw.episode !== undefined && raw.episode !== null) {
      episode = Number(raw.episode);
      if (!Number.isInteger(episode) || episode < 0) return null;
    }
  }

  let positionSec = Number(raw.positionSec);
  if (!Number.isFinite(positionSec) || positionSec < 0) positionSec = 0;
  positionSec = Math.min(positionSec, 86400);

  let durationSec = Number(raw.durationSec);
  if (!Number.isFinite(durationSec) || durationSec < 0) durationSec = 0;
  durationSec = Math.min(durationSec, 86400);

  let watchedAt;
  const now = new Date();
  if (raw.watchedAt === undefined || raw.watchedAt === null) {
    watchedAt = now;
  } else {
    watchedAt = new Date(raw.watchedAt);
    if (!isFinite(watchedAt.getTime())) watchedAt = now;
  }
  if (watchedAt > now) watchedAt = now;

  return { mediaType, tmdbId, season, episode, title, poster, positionSec, durationSec, watchedAt };
}

router.get('/', protect, async (req, res) => {
  try {
    const items = await WatchProgress.find({ user: req.user.id })
      .sort({ watchedAt: -1 })
      .limit(100)
      .lean();
    return res.json({ success: true, data: items });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Server error' });
  }
});

router.put('/', protect, async (req, res) => {
  try {
    const item = sanitizeItem(req.body);
    if (!item) return res.status(400).json({ success: false, error: 'Invalid item' });
    try {
const update = { ...item };
if (item.positionSec === 0) {
  delete update.positionSec;
  delete update.durationSec;
}
await WatchProgress.updateOne(
  {
    user: req.user.id,
    mediaType: item.mediaType,
    tmdbId: item.tmdbId,
    season: item.season,
    episode: item.episode,
    watchedAt: { $lt: item.watchedAt },
  },
  { $set: update },
  { upsert: true }
);
    } catch (err) {
      if (err.code !== 11000) throw err;
    }
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Server error' });
  }
});

router.post('/merge', protect, async (req, res) => {
  try {
    const { items } = req.body || {};
    if (!Array.isArray(items)) {
      return res.status(400).json({ success: false, error: 'items must be an array' });
    }
    if (items.length > 100) {
      return res.status(400).json({ success: false, error: 'Too many items' });
    }

    const ops = [];
    for (const raw of items) {
      const item = sanitizeItem(raw);
      if (!item) continue;
const update = { ...item };
if (item.positionSec === 0) {
  delete update.positionSec;
  delete update.durationSec;
}
ops.push({
  updateOne: {
    filter: {
      user: req.user.id,
      mediaType: item.mediaType,
      tmdbId: item.tmdbId,
      season: item.season,
      episode: item.episode,
      watchedAt: { $lt: item.watchedAt },
    },
    update: { $set: update },
    upsert: true,
  },
});
    }

    if (ops.length > 0) {
      try {
        await WatchProgress.bulkWrite(ops, { ordered: false });
      } catch (err) {
        const isOnlyDup = err.writeErrors && err.writeErrors.length > 0 && err.writeErrors.every((e) => e.code === 11000);
        if (!isOnlyDup) throw err;
      }
    }

    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Server error' });
  }
});

router.delete('/', protect, async (req, res) => {
  try {
    await WatchProgress.deleteMany({ user: req.user.id });
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Server error' });
  }
});

router.delete('/:mediaType/:tmdbId', protect, async (req, res) => {
  try {
    const { mediaType, tmdbId } = req.params;
    if (mediaType !== 'movie' && mediaType !== 'tv') {
      return res.status(400).json({ success: false, error: 'Invalid mediaType' });
    }
    const idNum = Number(tmdbId);
    if (!Number.isInteger(idNum) || idNum < 1) {
      return res.status(400).json({ success: false, error: 'Invalid tmdbId' });
    }
    await WatchProgress.deleteMany({ user: req.user.id, mediaType, tmdbId: idNum });
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Server error' });
  }
});

module.exports = router;
router.sanitizeItem = sanitizeItem;
