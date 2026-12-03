const express = require('express');
const router = express.Router();
const LegalPage = require('../models/LegalPage');
const { protect } = require('../middleware/auth');
const { adminOnly } = require('../middleware/adminOnly');

const VALID_DOCS = ['terms', 'privacy', 'copyright'];

router.get('/:doc', async (req, res) => {
  try {
    const { doc } = req.params;
    if (!VALID_DOCS.includes(doc)) {
      return res.status(404).json({ success: false, error: 'Unknown legal doc', code: 404 });
    }
    let page = await LegalPage.findOne({ doc });
    if (!page) {
      page = { doc, content: '', updatedAt: null };
    }
    return res.json({ success: true, data: page, message: 'ok' });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message, code: 500 });
  }
});

router.put('/:doc', protect, adminOnly, async (req, res) => {
  try {
    const { doc } = req.params;
    if (!VALID_DOCS.includes(doc)) {
      return res.status(404).json({ success: false, error: 'Unknown legal doc', code: 404 });
    }
    const { content } = req.body || {};
    if (content === undefined || content === null) {
      return res.status(400).json({ success: false, error: 'content is required', code: 400 });
    }
    if (typeof content !== 'string') {
      return res.status(400).json({ success: false, error: 'content must be a string', code: 400 });
    }
    if (content.length > 60000) {
      return res.status(400).json({ success: false, error: 'content max 60000 chars', code: 400 });
    }
    const page = await LegalPage.findOneAndUpdate(
      { doc },
      { content, updatedAt: new Date() },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    return res.json({ success: true, data: page, message: 'ok' });
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message, code: 500 });
  }
});

module.exports = router;
