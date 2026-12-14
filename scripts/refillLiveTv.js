// Manual Stage 3a refill: node scripts/refillLiveTv.js [health]
// Refills LiveChannel from iptv-org channels.json + streams.json.
// Pass "health" to also run the 200 + #EXTM3U health check afterwards.
require('dotenv').config();
const mongoose = require('mongoose');
const dns = require('dns');
const { refillLiveTv, runHealthChecks } = require('../lib/liveTvRefill');

const runHealth = process.argv.includes('health');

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

const run = async () => {
  try {
    await connect();

    const refill = await refillLiveTv();
    console.log(`✅ Refill done: upserted ${refill.upserted}, removed ${refill.removed}`);

    if (runHealth) {
      const health = await runHealthChecks();
      console.log(
        `✅ Health check done: checked ${health.checked}, healthy ${health.healthy}, unhealthy ${health.unhealthy}`
      );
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
