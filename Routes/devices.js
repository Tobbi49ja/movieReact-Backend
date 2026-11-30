const express = require('express');
const router = express.Router();
const DeviceToken = require('../models/DeviceToken');

// POST /api/devices/register — public
router.post('/register', async (req, res) => {
  const { token } = req.body || {};

  if (typeof token !== 'string' || token.length === 0 || token.length >= 4096) {
    return res.status(400).json({ error: 'token is required and must be a string under 4096 chars' });
  }

  try {
    await DeviceToken.findOneAndUpdate(
      { token },
      { $set: { lastSeen: new Date() } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    return res.status(204).end();
  } catch (err) {
    return res.status(500).json({ error: err.message, code: 500 });
  }
});

module.exports = router;