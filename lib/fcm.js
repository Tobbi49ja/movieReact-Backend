let admin = null;
let initError = null;

function getAdmin() {
  if (admin) return admin;
  if (initError) return null;

  try {
    const b64 = process.env.FIREBASE_SERVICE_ACCOUNT_B64;
    if (!b64) {
      initError = new Error('FIREBASE_SERVICE_ACCOUNT_B64 is not set');
      return null;
    }

    const json = Buffer.from(b64, 'base64').toString('utf8');
    const serviceAccount = JSON.parse(json);

    admin = require('firebase-admin');
    if (!admin.apps.length) {
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
      });
    }
    return admin;
  } catch (err) {
    initError = err;
    console.warn('[fcm] Failed to initialize firebase-admin:', err.message);
    return null;
  }
}

async function sendToAll({ title, body, link } = {}) {
  const adminApp = getAdmin();
  if (!adminApp) {
    console.warn('[fcm] sendToAll skipped — firebase-admin not available');
    return { sent: 0, skipped: true };
  }

  const DeviceToken = require('../models/DeviceToken');

  let sent = 0;
  let failed = 0;
  let removed = 0;

  const deadCodes = new Set([
    'messaging/registration-token-not-registered',
    'messaging/invalid-registration-token',
  ]);

  let lastId = null;
  const batchSize = 500;

  while (true) {
    const query = DeviceToken.find({})
      .sort({ _id: 1 })
      .limit(batchSize);
    if (lastId) query.where('_id').gt(lastId);

    const batch = await query.lean();
    if (!batch.length) break;

    lastId = batch[batch.length - 1]._id;

    const tokens = batch.map((d) => d.token).filter(Boolean);
    if (!tokens.length) continue;

    const message = {
      notification: { title, body },
      data: { link: link || '' },
      android: {
        priority: 'high',
        notification: { channelId: 'tb_announcements_v2', sound: 'tb_announce' },
      },
      tokens,
    };

    try {
      const resp = await adminApp.messaging().sendEachForMulticast(message);
      sent += resp.successCount;
      failed += resp.failureCount;

      const deadTokens = [];
      (resp.responses || []).forEach((r, i) => {
        if (r && r.error && deadCodes.has(r.error.code)) {
          deadTokens.push(tokens[i]);
        }
      });

      if (deadTokens.length) {
        await DeviceToken.deleteMany({ token: { $in: deadTokens } });
        removed += deadTokens.length;
      }
    } catch (err) {
      failed += tokens.length;
      console.warn('[fcm] sendEachForMulticast failed for a batch:', err.message);
    }
  }

  return { sent, failed, removed };
}

module.exports = { sendToAll };