const express = require('express');
const mongoose = require('mongoose');
const Complaint = require('../models/Complaint');
const { protect } = require('../middleware/auth');
const { adminOnly } = require('../middleware/adminOnly');

const router = express.Router();
const isValidId = (id) => mongoose.Types.ObjectId.isValid(id);
const statuses = ['open', 'answered', 'solved'];

const serverError = (res) =>
  res.status(500).json({ success: false, error: 'Server error', code: 500 });

router.post('/', protect, async (req, res) => {
  try {
    if (!isValidId(req.user.id)) {
      return res.status(400).json({ success: false, error: 'Invalid user id', code: 400 });
    }

    const subject = typeof req.body?.subject === 'string' ? req.body.subject.trim() : '';
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!subject) {
      return res.status(400).json({ success: false, error: 'subject is required', code: 400 });
    }
    if (subject.length > 120) {
      return res.status(400).json({ success: false, error: 'subject max 120 chars', code: 400 });
    }
    if (!message) {
      return res.status(400).json({ success: false, error: 'message is required', code: 400 });
    }
    if (message.length > 2000) {
      return res.status(400).json({ success: false, error: 'message max 2000 chars', code: 400 });
    }

    const [openCount, hourlyCount] = await Promise.all([
      Complaint.countDocuments({ user: req.user.id, status: 'open' }),
      Complaint.countDocuments({
        user: req.user.id,
        createdAt: { $gte: new Date(Date.now() - 60 * 60 * 1000) },
      }),
    ]);
    if (openCount >= 5) {
      return res.status(429).json({ success: false, error: 'Maximum of 5 open complaints reached', code: 429 });
    }
    if (hourlyCount >= 5) {
      return res.status(429).json({ success: false, error: 'Complaint rate limit exceeded', code: 429 });
    }

    const complaint = await Complaint.create({ user: req.user.id, subject, message });
    return res.status(201).json({ success: true, data: complaint, message: 'ok' });
  } catch (err) {
    return serverError(res);
  }
});

router.get('/mine', protect, async (req, res) => {
  try {
    if (!isValidId(req.user.id)) {
      return res.status(400).json({ success: false, error: 'Invalid user id', code: 400 });
    }
    const complaints = await Complaint.find({ user: req.user.id })
      .sort({ createdAt: -1 })
      .limit(50);
    return res.json({ success: true, data: complaints, message: 'ok' });
  } catch (err) {
    return serverError(res);
  }
});

router.patch('/:id/seen', protect, async (req, res) => {
  try {
    if (!isValidId(req.params.id) || !isValidId(req.user.id)) {
      return res.status(400).json({ success: false, error: 'Invalid id', code: 400 });
    }
    const complaint = await Complaint.findOneAndUpdate(
      { _id: req.params.id, user: req.user.id },
      { userSeenReply: true },
      { new: true }
    );
    if (!complaint) {
      return res.status(404).json({ success: false, error: 'Not found', code: 404 });
    }
    return res.json({ success: true, data: complaint, message: 'ok' });
  } catch (err) {
    return serverError(res);
  }
});

router.get('/', protect, adminOnly, async (req, res) => {
  try {
    const filter = {};
    if (req.query.status !== undefined) {
      if (!statuses.includes(req.query.status)) {
        return res.status(400).json({ success: false, error: 'Invalid status', code: 400 });
      }
      filter.status = req.query.status;
    }

    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
    const [items, total] = await Promise.all([
      Complaint.find(filter)
        .populate('user', 'name email')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      Complaint.countDocuments(filter),
    ]);
    return res.json({
      success: true,
      data: items,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
      message: 'ok',
    });
  } catch (err) {
    return serverError(res);
  }
});

router.put('/:id', protect, adminOnly, async (req, res) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ success: false, error: 'Invalid id', code: 400 });
    }

    const { reply, status } = req.body || {};
    if (reply === undefined && status === undefined) {
      return res.status(400).json({ success: false, error: 'reply or status is required', code: 400 });
    }

    const update = {};
    if (reply !== undefined) {
      if (typeof reply !== 'string' || !reply.trim() || reply.trim().length > 2000) {
        return res.status(400).json({ success: false, error: 'invalid reply', code: 400 });
      }
      update.reply = reply.trim();
      update.repliedAt = new Date();
      update.status = 'answered';
      update.userSeenReply = false;
    }
    if (status !== undefined) {
      if (!statuses.includes(status)) {
        return res.status(400).json({ success: false, error: 'Invalid status', code: 400 });
      }
      update.status = status;
    }
    const complaint = await Complaint.findByIdAndUpdate(req.params.id, update, { new: true, runValidators: true });
    if (!complaint) {
      return res.status(404).json({ success: false, error: 'Not found', code: 404 });
    }
    return res.json({ success: true, data: complaint, message: 'ok' });
  } catch (err) {
    return serverError(res);
  }
});

router.delete('/:id', protect, adminOnly, async (req, res) => {
  try {
    if (!isValidId(req.params.id)) {
      return res.status(400).json({ success: false, error: 'Invalid id', code: 400 });
    }
    const complaint = await Complaint.findByIdAndDelete(req.params.id);
    if (!complaint) {
      return res.status(404).json({ success: false, error: 'Not found', code: 404 });
    }
    return res.json({ success: true, data: complaint, message: 'ok' });
  } catch (err) {
    return serverError(res);
  }
});

module.exports = router;
