const WINDOW_MS = 60 * 1000;
const MAX_REQUESTS = 30;
const requestsByIp = new Map();
let lastCleanupAt = 0;

const statsThrottle = (req, res, next) => {
  const now = Date.now();
  const ip = req.ip || "unknown";
  let entry = requestsByIp.get(ip);

  if (!entry || now - entry.windowStartedAt >= WINDOW_MS) {
    entry = { windowStartedAt: now, count: 1 };
    requestsByIp.set(ip, entry);
  } else if (entry.count >= MAX_REQUESTS) {
    req.statsThrottled = true;
  } else {
    entry.count += 1;
  }

  if (now - lastCleanupAt >= WINDOW_MS) {
    for (const [storedIp, storedEntry] of requestsByIp) {
      if (now - storedEntry.windowStartedAt >= WINDOW_MS) {
        requestsByIp.delete(storedIp);
      }
    }
    lastCleanupAt = now;
  }

  next();
};

module.exports = { statsThrottle };
