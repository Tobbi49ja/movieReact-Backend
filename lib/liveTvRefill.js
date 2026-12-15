// server/lib/liveTvRefill.js
// Stage 3a: refill the LiveChannel collection from iptv-org API JSON
// (channels.json + streams.json, logos.json only fills the existing logo field)
// and run a daily health check (HTTP 200 and body starts with #EXTM3U).
const https = require('https');
const mongoose = require('mongoose');
const LiveChannel = require('../models/LiveChannel');

const CHANNELS_URL = 'https://iptv-org.github.io/api/channels.json';
const STREAMS_URL = 'https://iptv-org.github.io/api/streams.json';
const FEEDS_URL = 'https://iptv-org.github.io/api/feeds.json';
const LOGOS_URL = 'https://iptv-org.github.io/api/logos.json';

const ALLOWED_COUNTRIES = ['NG', 'GH', 'ZA', 'KE', 'UK', 'US'];
const DAY_MS = 24 * 60 * 60 * 1000;
const JSON_FETCH_TIMEOUT_MS = 30000;
const STREAM_CHECK_TIMEOUT_MS = 10000;
const HEALTH_CONCURRENCY = 8;

function fetchJson(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    const request = https.get(
      url,
      { headers: { 'User-Agent': 'Tobbihub/1.0', Accept: 'application/json' } },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          if (redirects >= 5) return reject(new Error(`Too many redirects for ${url}`));
          return fetchJson(res.headers.location, redirects + 1).then(resolve, reject);
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`iptv-org HTTP ${res.statusCode} for ${url}`));
        }
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    request.setTimeout(JSON_FETCH_TIMEOUT_MS, () => {
      request.destroy(new Error(`Timeout fetching ${url}`));
    });
    request.on('error', reject);
  });
}

function isClosedChannel(channel, now = Date.now()) {
  if (channel.closed === true) return true;
  if (typeof channel.closed === 'string' && channel.closed.trim()) {
    const closedTime = Date.parse(channel.closed);
    if (!Number.isNaN(closedTime)) return closedTime <= now;
  }
  return false;
}

function isUsableStreamUrl(url) {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!/^https:\/\//i.test(trimmed)) return false;
  // Same exclusion as the legacy M3U parser: hls.js / the inline player cannot play DASH manifests.
  if (/\.mpd(\?|$)/i.test(trimmed)) return false;
  // Token-signed proxy URLs expire and break; skip them.
  if (/[?&](token|tkn|sig|signature|expires)=/i.test(trimmed)) return false;
  return true;
}

function qualityScore(stream) {
  const match = String(stream.quality || '').match(/(\d{3,4})/);
  return match ? parseInt(match[1], 10) : 0;
}

// Lower is better: prefer streams needing no referrer/User-Agent, not geo-blocked,
// then higher advertised quality, then URL for determinism.
function compareStreams(a, b) {
  const aProtected = a.referrer || a.user_agent ? 1 : 0;
  const bProtected = b.referrer || b.user_agent ? 1 : 0;
  if (aProtected !== bProtected) return aProtected - bProtected;

  const aGeo = Array.isArray(a.labels) && a.labels.includes('Geo-blocked') ? 1 : 0;
  const bGeo = Array.isArray(b.labels) && b.labels.includes('Geo-blocked') ? 1 : 0;
  if (aGeo !== bGeo) return aGeo - bGeo;

  const qualityDiff = qualityScore(b) - qualityScore(a);
  if (qualityDiff !== 0) return qualityDiff;

  return String(a.url).localeCompare(String(b.url));
}

function buildLogoMap(logos = []) {
  const byChannel = new Map();
  for (const logo of logos) {
    if (!logo || !logo.channel || !logo.url || logo.in_use === false) continue;
    const url = String(logo.url).trim();
    if (!url) continue;
    const existing = byChannel.get(logo.channel);
    if (!existing) {
      byChannel.set(logo.channel, logo);
      continue;
    }
    const existingPng = existing.format === 'PNG';
    const candidatePng = logo.format === 'PNG';
    if (candidatePng && !existingPng) byChannel.set(logo.channel, logo);
  }
  const urls = new Map();
  for (const [channelId, logo] of byChannel.entries()) {
    urls.set(channelId, String(logo.url).trim());
  }
  return urls;
}

// Pure join/filter step (exported for fixture testing):
// keep channels in ALLOWED_COUNTRIES, non-NSFW, not closed, with a usable https stream.
function buildChannelDocs(channels = [], streams = [], logos = [], now = Date.now(), feeds = []) {
  const allowed = new Set(ALLOWED_COUNTRIES);
  const logoByChannel = buildLogoMap(logos);

  const bestStreamByChannel = new Map();
  // Native player sends no custom Referer/User-Agent, so streams that need them are excluded.
  for (const stream of streams) {
    if (!stream || !stream.channel || stream.referrer || stream.user_agent || !isUsableStreamUrl(stream.url)) continue;
    const existing = bestStreamByChannel.get(stream.channel);
    if (!existing || compareStreams(stream, existing) < 0) {
      bestStreamByChannel.set(stream.channel, stream);
    }
  }

  const feedsByChannel = new Map();
  for (const feed of feeds) {
    if (!feed || !feed.channel) continue;
    if (!feedsByChannel.has(feed.channel)) feedsByChannel.set(feed.channel, []);
    feedsByChannel.get(feed.channel).push(feed);
  }

  const docs = [];
  const seen = new Set();
  for (const channel of channels) {
    if (!channel || !channel.id || !channel.name) continue;
    const country = String(channel.country || '').trim().toUpperCase();
    if (!allowed.has(country)) continue;
    if (channel.is_nsfw === true) continue;
    if (isClosedChannel(channel, now)) continue;

    const stream = bestStreamByChannel.get(channel.id);
    if (!stream) continue;
    if (seen.has(channel.id)) continue;
    seen.add(channel.id);

    const channelFeeds = feedsByChannel.get(channel.id) || [];
    const chosenFeed = stream.feed ? channelFeeds.find((f) => f.id === stream.feed) : undefined;
    const mainFeed = channelFeeds.find((f) => f.is_main === true);
    const langFeeds = chosenFeed ? [chosenFeed] : mainFeed ? [mainFeed] : channelFeeds;
    const languages = [
      ...new Set(
        langFeeds
          .flatMap((f) => (Array.isArray(f.languages) ? f.languages : f.languages ? [f.languages] : []))
          .map((l) => String(l).trim().toLowerCase())
          .filter(Boolean)
      ),
    ];

    docs.push({
      channelId: String(channel.id),
      name: String(channel.name).trim(),
      logo: logoByChannel.get(channel.id) || '',
      url: String(stream.url).trim(),
      country,
      categories: Array.isArray(channel.categories)
        ? channel.categories.filter((c) => typeof c === 'string' && c.trim()).map((c) => c.trim())
        : [],
      languages,
      group: '',
      referrer: stream.referrer ? String(stream.referrer) : '',
      userAgent: stream.user_agent ? String(stream.user_agent) : '',
      healthy: true,
      lastCheckedAt: null,
      httpStatus: null,
    });
  }
  return docs;
}

function assertDbConnected(action) {
  if (mongoose.connection.readyState !== 1) {
    throw new Error(`Cannot ${action}: MongoDB is not connected`);
  }
}

async function refillLiveTv() {
  assertDbConnected('refill Live TV channels');

  const [channels, streams] = await Promise.all([
    fetchJson(CHANNELS_URL),
    fetchJson(STREAMS_URL),
  ]);
  // channels.json carries no logo field in the current schema; logos.json only
  // fills the existing logo route field. A logos failure must not block the refill.
  let logos = [];
  try {
    logos = await fetchJson(LOGOS_URL);
  } catch (err) {
    console.warn('Live TV logo fetch failed, continuing with empty logos:', err.message);
  }

  let feeds = [];
  try {
    feeds = await fetchJson(FEEDS_URL);
  } catch (err) {
    console.warn('Live TV feeds fetch failed, continuing with empty feeds:', err.message);
  }

  const docs = buildChannelDocs(channels, streams, logos, Date.now(), feeds);
  if (!docs.length) {
    throw new Error('iptv-org refill produced 0 channels; keeping the existing collection');
  }

  const existing = await LiveChannel.find(
    {},
    'channelId url healthy lastCheckedAt httpStatus'
  ).lean();
  const existingById = new Map(existing.map((doc) => [doc.channelId, doc]));

  const ops = docs.map((doc) => {
    const prev = existingById.get(doc.channelId);
    const set = { ...doc };
    if (prev && prev.url === doc.url) {
      set.healthy = prev.healthy !== false;
      set.lastCheckedAt = prev.lastCheckedAt || null;
      set.httpStatus = prev.httpStatus ?? null;
    } else {
      set.healthy = true;
      set.lastCheckedAt = null;
      set.httpStatus = null;
    }
    return {
      updateOne: {
        filter: { channelId: doc.channelId },
        update: { $set: set },
        upsert: true,
      },
    };
  });

  await LiveChannel.bulkWrite(ops, { ordered: false });

  const ids = docs.map((doc) => doc.channelId);
  const removed = await LiveChannel.deleteMany({ channelId: { $nin: ids } });

  console.log(
    `Live TV refill: upserted ${docs.length}, removed ${removed.deletedCount}`
  );
  return { upserted: docs.length, removed: removed.deletedCount };
}

function isHealthyPlaylistText(text) {
  if (typeof text !== 'string') return false;
  return text.replace(/^\uFEFF/, '').trimStart().startsWith('#EXTM3U');
}

function checkStreamUrl(url, redirects = 0) {
  return new Promise((resolve) => {
    let settled = false;
    let request = null;
    let deadline = null;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      try {
        if (request) request.destroy();
      } catch {
        // ignore
      }
      resolve(result);
    };

    deadline = setTimeout(
      () => finish({ ok: false, httpStatus: null }),
      STREAM_CHECK_TIMEOUT_MS
    );

    try {
      request = https.get(
        url,
        {
          headers: {
            'User-Agent': 'Tobbihub/1.0',
            Accept: 'application/vnd.apple.mpegurl, application/x-mpegURL, */*',
          },
        },
        (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            res.resume();
            if (redirects >= 5) return finish({ ok: false, httpStatus: res.statusCode });
            let next;
            try {
              next = new URL(res.headers.location, url).toString();
            } catch {
              return finish({ ok: false, httpStatus: res.statusCode });
            }
            if (!/^https:\/\//i.test(next)) {
              return finish({ ok: false, httpStatus: res.statusCode });
            }
            return checkStreamUrl(next, redirects + 1).then(finish);
          }
          if (res.statusCode !== 200) {
            return finish({ ok: false, httpStatus: res.statusCode });
          }
          let head = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            if (settled) return;
            head += chunk;
            const probe = head.replace(/^\uFEFF/, '').trimStart();
            if (probe.length >= 7 || head.length > 8192) {
              finish({ ok: isHealthyPlaylistText(head), httpStatus: res.statusCode });
            }
          });
          res.on('end', () =>
            finish({ ok: isHealthyPlaylistText(head), httpStatus: res.statusCode })
          );
          res.on('error', () => finish({ ok: false, httpStatus: res.statusCode }));
        }
      );
      request.on('error', () => finish({ ok: false, httpStatus: null }));
    } catch {
      finish({ ok: false, httpStatus: null });
    }
  });
}

async function runHealthChecks() {
  assertDbConnected('run Live TV health checks');

  const docs = await LiveChannel.find({ url: /^https:\/\//i }, '_id url').lean();
  const checkedAt = new Date();
  const ops = [];
  let healthyCount = 0;
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < docs.length) {
      const doc = docs[nextIndex];
      nextIndex += 1;
      const result = await checkStreamUrl(doc.url);
      if (result.ok) healthyCount += 1;
      ops.push({
        updateOne: {
          filter: { _id: doc._id },
          update: {
            $set: {
              healthy: result.ok,
              lastCheckedAt: checkedAt,
              httpStatus: result.httpStatus,
            },
          },
        },
      });
    }
  }

  const workers = Array.from(
    { length: Math.min(HEALTH_CONCURRENCY, docs.length) },
    () => worker()
  );
  await Promise.all(workers);

  if (ops.length) {
    await LiveChannel.bulkWrite(ops, { ordered: false });
  }

  const summary = {
    checked: docs.length,
    healthy: healthyCount,
    unhealthy: docs.length - healthyCount,
  };
  console.log(
    `Live TV health check: checked ${summary.checked}, healthy ${summary.healthy}, unhealthy ${summary.unhealthy}`
  );
  return summary;
}

let jobsScheduled = false;
let jobRunning = false;

async function runDailyJob(reason) {
  if (jobRunning) return;
  jobRunning = true;
  try {
    await refillLiveTv();
    await runHealthChecks();
    console.log(`Live TV daily job (${reason}) completed`);
  } catch (err) {
    console.error(`Live TV daily job (${reason}) failed:`, err.message);
  } finally {
    jobRunning = false;
  }
}

function startLiveTvJobs() {
  if (jobsScheduled) return;
  jobsScheduled = true;

  const onConnected = async () => {
    try {
      const count = await LiveChannel.estimatedDocumentCount();
      if (count === 0) {
        await runDailyJob('startup-empty-collection');
      } else {
        console.log(`Live TV collection already has ${count} channels; startup refill skipped`);
      }
    } catch (err) {
      console.error('Live TV startup job failed:', err.message);
    }
    const timer = setInterval(() => {
      runDailyJob('daily');
    }, DAY_MS);
    if (typeof timer.unref === 'function') timer.unref();
  };

  if (mongoose.connection.readyState === 1) {
    onConnected();
  } else {
    mongoose.connection.once('connected', onConnected);
  }
}

module.exports = {
  ALLOWED_COUNTRIES,
  CHANNELS_URL,
  STREAMS_URL,
  LOGOS_URL,
  buildChannelDocs,
  checkStreamUrl,
  isHealthyPlaylistText,
  refillLiveTv,
  runHealthChecks,
  runDailyJob,
  startLiveTvJobs,
};
