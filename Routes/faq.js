const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const Faq = require('../models/Faq');
const { protect } = require('../middleware/auth');
const { adminOnly } = require('../middleware/adminOnly');

const isValidId = (id) => mongoose.Types.ObjectId.isValid(id);

router.get('/', async (req, res) => {
  try {
    const items = await Faq.find({ published: true }).sort({ order: 1, createdAt: 1 });
    return res.json({ success: true, data: items, message: 'ok' });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message, code: 500 });
  }
});

router.get('/all', protect, adminOnly, async (req, res) => {
  try {
    const items = await Faq.find().sort({ order: 1, createdAt: 1 });
    return res.json({ success: true, data: items, message: 'ok' });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message, code: 500 });
  }
});

router.post('/', protect, adminOnly, async (req, res) => {
  try {
    const { question, answer, order, published } = req.body || {};
    if (typeof question !== 'string' || !question.trim()) {
      return res.status(400).json({ success: false, error: 'question is required', code: 400 });
    }
    if (question.length > 300) {
      return res.status(400).json({ success: false, error: 'question max 300 chars', code: 400 });
    }
    if (typeof answer !== 'string' || !answer.trim()) {
      return res.status(400).json({ success: false, error: 'answer is required', code: 400 });
    }
    if (answer.length > 5000) {
      return res.status(400).json({ success: false, error: 'answer max 5000 chars', code: 400 });
    }
    const doc = await Faq.create({
      question,
      answer,
      order: typeof order === 'number' ? order : 0,
      published: typeof published === 'boolean' ? published : true,
    });
    return res.status(201).json({ success: true, data: doc, message: 'ok' });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message, code: 500 });
  }
});

router.put('/:id', protect, adminOnly, async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) {
      return res.status(400).json({ success: false, error: 'Invalid id', code: 400 });
    }
    const { question, answer, order, published } = req.body || {};
    const update = {};
    if (question !== undefined) {
      if (typeof question !== 'string' || !question.trim() || question.length > 300) {
        return res.status(400).json({ success: false, error: 'invalid question', code: 400 });
      }
      update.question = question;
    }
    if (answer !== undefined) {
      if (typeof answer !== 'string' || !answer.trim() || answer.length > 5000) {
        return res.status(400).json({ success: false, error: 'invalid answer', code: 400 });
      }
      update.answer = answer;
    }
    if (order !== undefined) {
      if (typeof order !== 'number') {
        return res.status(400).json({ success: false, error: 'invalid order', code: 400 });
      }
      update.order = order;
    }
    if (published !== undefined) {
      if (typeof published !== 'boolean') {
        return res.status(400).json({ success: false, error: 'invalid published', code: 400 });
      }
      update.published = published;
    }
    const doc = await Faq.findByIdAndUpdate(id, update, { new: true });
    if (!doc) {
      return res.status(404).json({ success: false, error: 'Not found', code: 404 });
    }
    return res.json({ success: true, data: doc, message: 'ok' });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message, code: 500 });
  }
});

router.delete('/:id', protect, adminOnly, async (req, res) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) {
      return res.status(400).json({ success: false, error: 'Invalid id', code: 400 });
    }
    const doc = await Faq.findByIdAndDelete(id);
    if (!doc) {
      return res.status(404).json({ success: false, error: 'Not found', code: 404 });
    }
    return res.json({ success: true, data: doc, message: 'ok' });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message, code: 500 });
  }
});

module.exports = router;
