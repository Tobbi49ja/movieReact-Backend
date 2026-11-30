const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const Notification = require('../models/Notification');
const { protect } = require('../middleware/auth');
const { adminOnly } = require('../middleware/adminOnly');

const VALID_TYPES = ['announcement', 'movie', 'update'];

function sanitizeLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 30;
  return Math.max(1, Math.min(50, Math.floor(n)));
}

function sanitizeSince(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const d = new Date(trimmed);
  return Number.isFinite(d.getTime()) ? d : null;
}

function isValidLink(value) {
  if (typeof value !== 'string') return false;
  const link = value.trim();
  if (link === '') return true;
  if (link.startsWith('/')) return true;
  try {
    const url = new URL(link);
    return url.protocol === 'https:';
  } catch {
    return false;
  }
}

function validate(body) {
  const errors = [];
  const title = body.title !== undefined ? body.title : undefined;
  const bodyText = body.body !== undefined ? body.body : undefined;

  if (typeof title !== 'string' || title.trim() === '') {
    errors.push('title is required');
  } else if (title.trim().length > 80) {
    errors.push('title max 80 chars');
  }

  if (typeof bodyText !== 'string' || bodyText.trim() === '') {
    errors.push('body is required');
  } else if (bodyText.trim().length > 280) {
    errors.push('body max 280 chars');
  }

  if (body.type !== undefined && !VALID_TYPES.includes(body.type)) {
    errors.push('type invalid');
  }

  if (body.link !== undefined && !isValidLink(body.link)) {
    errors.push('link must be empty, a path starting with /, or an https:// URL');
  }

  return errors;
}

// GET /api/notifications — public
router.get('/', async (req, res) => {
  try {
    const since = sanitizeSince(req.query.since);
    const limit = sanitizeLimit(req.query.limit);
    const filter = {};
    if (since) filter.createdAt = { $gt: since };

    const items = await Notification.find(filter)
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    res.setHeader('Cache-Control', 'public, max-age=30');
    return res.json({ items });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 500 });
  }
});

// POST /api/notifications — admin only
router.post('/', protect, adminOnly, async (req, res) => {
  const errors = validate(req.body || {});
  if (errors.length) {
    return res.status(400).json({ error: errors.join('; ') });
  }

  try {
    const b = req.body || {};
    const doc = await Notification.create({
      title: String(b.title).trim(),
      body: String(b.body).trim(),
      type: b.type || 'announcement',
      link: b.link !== undefined ? String(b.link).trim() : '',
    });

    let push;
    if (b.push === true) {
      try {
        const { sendToAll } = require('../lib/fcm');
        push = await sendToAll({ title: doc.title, body: doc.body, link: doc.link });
      } catch (err) {
        push = { error: true };
      }
    }

    return res.status(201).json({ item: doc, ...(push ? { push } : {}) });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 500 });
  }
});

// DELETE /api/notifications/:id — admin only
router.delete('/:id', protect, adminOnly, async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    return res.status(400).json({ error: 'Invalid id' });
  }

  try {
    const deleted = await Notification.findByIdAndDelete(id);
    if (!deleted) {
      return res.status(404).json({ error: 'Notification not found' });
    }
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 500 });
  }
});

module.exports = router;
