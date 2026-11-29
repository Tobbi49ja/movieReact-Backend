const express = require('express');
const Stat = require('../models/Stat');
const { protect } = require('../middleware/auth');
const { adminOnly } = require('../middleware/adminOnly');
const { statsThrottle } = require('../middleware/statsThrottle');

const router = express.Router();
const validDeviceId = /^[A-Za-z0-9-]{8,64}$/;
const botUserAgent = /bot|crawl|spider|preview|facebookexternalhit|whatsapp/i;

router.post('/track', statsThrottle, async (req, res) => {
  try {
    const { type, deviceId } = req.body || {};
    const userAgent = req.get('user-agent') || '';

    if (
      req.statsThrottled ||
      !['visit', 'app_open'].includes(type) ||
      typeof deviceId !== 'string' ||
      !validDeviceId.test(deviceId) ||
      botUserAgent.test(userAgent)
    ) {
      return res.sendStatus(204);
    }

    const since = new Date(Date.now() - 30 * 60 * 1000);
    const existing = await Stat.findOne({
      type,
      deviceId,
      createdAt: { $gte: since },
    }).select('_id');

    if (!existing) {
      await Stat.create({ type, deviceId });
    }
  } catch (error) {
    console.error('Track stat error:', error);
  }

  return res.sendStatus(204);
});

router.get('/summary', protect, adminOnly, async (req, res) => {
  const now = new Date();
  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  const last7Days = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const last30Days = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  try {
    const rows = await Stat.aggregate([
      {
        $group: {
          _id: { type: '$type', deviceId: '$deviceId' },
          total: { $sum: 1 },
          today: {
            $sum: {
              $cond: [
                { $and: [{ $gte: ['$createdAt', today] }, { $lte: ['$createdAt', now] }] },
                1,
                0,
              ],
            },
          },
          last7Days: {
            $sum: {
              $cond: [
                { $and: [{ $gte: ['$createdAt', last7Days] }, { $lte: ['$createdAt', now] }] },
                1,
                0,
              ],
            },
          },
          last30Days: {
            $sum: {
              $cond: [
                { $and: [{ $gte: ['$createdAt', last30Days] }, { $lte: ['$createdAt', now] }] },
                1,
                0,
              ],
            },
          },
        },
      },
      {
        $group: {
          _id: '$_id.type',
          total: { $sum: '$total' },
          today: { $sum: '$today' },
          last7Days: { $sum: '$last7Days' },
          last30Days: { $sum: '$last30Days' },
          uniqueTotal: { $sum: { $cond: [{ $ne: ['$_id.deviceId', null] }, 1, 0] } },
          uniqueToday: {
            $sum: {
              $cond: [
                { $and: [{ $ne: ['$_id.deviceId', null] }, { $gt: ['$today', 0] }] },
                1,
                0,
              ],
            },
          },
          uniqueLast7Days: {
            $sum: {
              $cond: [
                { $and: [{ $ne: ['$_id.deviceId', null] }, { $gt: ['$last7Days', 0] }] },
                1,
                0,
              ],
            },
          },
          uniqueLast30Days: {
            $sum: {
              $cond: [
                { $and: [{ $ne: ['$_id.deviceId', null] }, { $gt: ['$last30Days', 0] }] },
                1,
                0,
              ],
            },
          },
        },
      },
    ]);

    const summary = {
      visit: { total: 0, today: 0, last7Days: 0, last30Days: 0, uniqueDeviceIds: { total: 0, today: 0, last7Days: 0, last30Days: 0 } },
      app_open: { total: 0, today: 0, last7Days: 0, last30Days: 0, uniqueDeviceIds: { total: 0, today: 0, last7Days: 0, last30Days: 0 } },
      apk_download: { total: 0, today: 0, last7Days: 0, last30Days: 0 },
    };

    for (const row of rows) {
      const item = summary[row._id];
      if (!item) continue;

      item.total = row.total;
      item.today = row.today;
      item.last7Days = row.last7Days;
      item.last30Days = row.last30Days;

      if (item.uniqueDeviceIds) {
        item.uniqueDeviceIds = {
          total: row.uniqueTotal,
          today: row.uniqueToday,
          last7Days: row.uniqueLast7Days,
          last30Days: row.uniqueLast30Days,
        };
      }
    }

    return res.json(summary);
  } catch (error) {
    console.error('Get stats summary error:', error);
    return res.status(500).json({ message: 'Failed to fetch stats summary' });
  }
});

module.exports = router;
