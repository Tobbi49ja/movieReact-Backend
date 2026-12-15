// Manual push test: node scripts/pushTest.js [send]
// Prints the registered device count; with "send", sends one test push
// to the most recently seen device.
require('dotenv').config();
const mongoose = require('mongoose');
const dns = require('dns');
const DeviceToken = require('../models/DeviceToken');

const shouldSend = process.argv.includes('send');

const connectionOptions = {
  maxPoolSize: 10,
  serverSelectionTimeoutMS: 5000,
  connectTimeoutMS: 10000,
  socketTimeoutMS: 45000,
};

const connect = async () => {
  if (process.env.ATLAS_URI) {
    try {
      await mongoose.connect(process.env.ATLAS_URI, connectionOptions);
      return;
    } catch (err) {
      console.warn('⚠️ Atlas DNS lookup failed, retrying with fallback DNS...');
      try {
        dns.setServers(['8.8.8.8', '1.1.1.1']);
        await mongoose.connect(process.env.ATLAS_URI, connectionOptions);
        return;
      } catch (retryErr) {
        console.warn('⚠️ Atlas fallback failed:', retryErr.message);
      }
    }
  }
  if (process.env.LOCAL_URI) {
    try {
      await mongoose.connect(process.env.LOCAL_URI, connectionOptions);
      return;
    } catch (err) {
      console.warn('⚠️ Local MongoDB connection failed:', err.message);
    }
  }
  throw new Error('No MongoDB connection available');
};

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

const sendTest = async () => {
  const doc = await DeviceToken.findOne().sort({ lastSeen: -1 }).lean();
  if (!doc?.token) {
    console.log('no-device-token');
    return;
  }
  const firebaseAdmin = getAdmin();
  if (!firebaseAdmin) {
    console.log(initError?.code || initError?.message || 'firebase-admin-not-available');
    return;
  }
  try {
    const messageId = await firebaseAdmin.messaging().send({
      token: doc.token,
      notification: { title: 'Test', body: 'Push test' },
      data: { link: '/downloads' },
      android: {
        priority: 'high',
        notification: { channelId: 'tb_announcements_v2', sound: 'tb_announce' },
      },
    });
    console.log(messageId);
  } catch (err) {
    console.log(err.code || err.message || 'send-failed');
  }
};

const run = async () => {
  try {
    await connect();

    const count = await DeviceToken.countDocuments();
    console.log(`Registered devices: ${count}`);

    if (shouldSend) {
      await sendTest();
    }

    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.error('❌ Error:', err.message);
    try {
      await mongoose.disconnect();
    } catch {}
    process.exit(1);
  }
};

run();
