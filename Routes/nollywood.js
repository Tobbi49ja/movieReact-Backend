// server/Routes/nollywood.js
// Nigerian (Nollywood) content via TMDB — origin country filter
const express = require("express");
const router = express.Router();
const https = require("https");

const TMDB_KEY = process.env.TMDB_API_KEY;
const TMDB_BASE = "https://api.themoviedb.org/3";

if (!TMDB_KEY) {
  console.warn("⚠️  TMDB_API_KEY is not set — Nollywood routes will fail");
}

const fetchTMDB = (url) => {
  return new Promise((resolve, reject) => {
    https
      .get(url, (res) => {
        // TMDB returns non-200 for auth/rate-limit errors — surface them
        if (res.statusCode < 200 || res.statusCode >= 300) {
          let body = "";
          res.on("data", (chunk) => (body += chunk));
          res.on("end", () => {
            reject(new Error(`TMDB HTTP ${res.statusCode}: ${body.slice(0, 200)}`));
          });
          return;
        }

        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try {
            const parsed = JSON.parse(data);
            // TMDB wraps errors in { status_code, status_message }
            if (parsed.status_code && parsed.status_message) {
              reject(new Error(`TMDB error [${parsed.status_code}]: ${parsed.status_message}`));
              return;
            }
            resolve(parsed);
          } catch (err) {
            reject(new Error("Invalid TMDB response"));
          }
        });
      })
      .on("error", reject);
  });
};

const FILLER_WORDS = [
  "latest", "new", "newest", "recent", "recently",
  "release", "releases", "movie", "movies", "film", "films",
  "nollywood", "nigerian", "show", "shows",
];

const YEAR_RE = /\b(20\d{2})\b/;

function normalizeQuery(raw) {
  let q = String(raw || "").toLowerCase().trim();
  let year = "";
  const yearMatch = q.match(YEAR_RE);
  if (yearMatch) {
    year = yearMatch[1];
    q = q.replace(yearMatch[0], " ");
  }
  q = q
    .split(/\s+/)
    .filter((word) => word !== "" && !FILLER_WORDS.includes(word))
    .join(" ")
    .trim();
  return { q, year };
}

function mergeResults(movieData, tvData, page) {
  const movieResults = Array.isArray(movieData?.results) ? movieData.results : [];
  const tvResults = Array.isArray(tvData?.results) ? tvData.results : [];

  const movieMapped = movieResults.map((m) => ({ ...m, media_type: "movie" }));
  const tvMapped = tvResults.map((t) => ({ ...t, media_type: "tv" }));

  const seen = new Set();
  const merged = [];
  for (const item of [...movieMapped, ...tvMapped]) {
    const key = `${item.media_type}:${item.id}`;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(item);
    }
  }

  merged.sort((a, b) => {
    const dateA = new Date(a.release_date || a.first_air_date || 0).getTime();
    const dateB = new Date(b.release_date || b.first_air_date || 0).getTime();
    return dateB - dateA;
  });

  return {
    results: merged,
    page: movieData?.page || page,
    total_pages: Math.max(movieData?.total_pages || 1, tvData?.total_pages || 1),
    source: "tmdb-ng",
  };
}

const NG_CACHE = new Map();
const NG_TTL = 24 * 60 * 60 * 1000;
const SEARCH_CACHE = new Map();
const SEARCH_TTL = 10 * 60 * 1000;

async function isNigerianMovie(m) {
  const hit = NG_CACHE.get(m.id);
  if (hit && Date.now() - hit.t < NG_TTL) return hit.v;
  try {
    const d = await fetchTMDB(`${TMDB_BASE}/movie/${m.id}?api_key=${TMDB_KEY}&language=en-US`);
    const v =
      (Array.isArray(d.origin_country) && d.origin_country.includes("NG")) ||
      (Array.isArray(d.production_countries) &&
        d.production_countries.some((c) => c.iso_3166_1 === "NG"));
    NG_CACHE.set(m.id, { v, t: Date.now() });
    if (NG_CACHE.size > 5000) NG_CACHE.delete(NG_CACHE.keys().next().value);
    return v;
  } catch (e) {
    return false;
  }
}

async function filterPool(items, fn, limit = 8) {
  const flags = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: limit }, async () => {
      while (i < items.length) {
        const idx = i++;
        flags[idx] = await fn(items[idx]);
      }
    })
  );
  return items.filter((_, k) => flags[k]);
}

// -----------------------------
// GET /api/nollywood/trending
// Nigerian movies sorted by popularity
// -----------------------------
router.get("/trending", async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const today = new Date().toISOString().slice(0, 10);

  try {
    const url = `${TMDB_BASE}/discover/movie?api_key=${TMDB_KEY}&language=en-US&with_origin_country=NG&sort_by=primary_release_date.desc&vote_count.gte=1&primary_release_date.lte=${today}&include_adult=false&page=${page}`;
    const data = await fetchTMDB(url);

    res.json({
      results: Array.isArray(data?.results) ? data.results : [],
      page: data?.page || page,
      total_pages: data?.total_pages || 1,
      source: "tmdb-ng",
    });
  } catch (err) {
    console.error("Nollywood trending error:", err.message);
    res.status(500).json({ error: "Failed to fetch Nollywood trending movies" });
  }
});

// -----------------------------
// GET /api/nollywood/search?q=&page=
// Search Nigerian movies by query; falls back to TMDB discover when the
// normalised query is empty (filler/year only input).
// -----------------------------
router.get("/search", async (req, res) => {
  const rawQ = req.query.q || "";
  const page = Math.max(1, parseInt(req.query.page) || 1);

  if (!rawQ.trim()) {
    return res.status(400).json({ error: "Search query (q) is required" });
  }

  const { q, year } = normalizeQuery(rawQ);
  const today = new Date().toISOString().slice(0, 10);

  const movieYearParam = year ? `&primary_release_year=${year}` : "";
  const tvYearParam = year ? `&first_air_date_year=${year}` : "";

  try {
    if (!q) {
      // Discover path: query normalised to nothing (filler/year only).
      const movieUrl = `${TMDB_BASE}/discover/movie?api_key=${TMDB_KEY}&language=en-US&with_origin_country=NG&sort_by=primary_release_date.desc&primary_release_date.lte=${today}&include_adult=false&page=${page}${movieYearParam}`;
      const tvUrl = `${TMDB_BASE}/discover/tv?api_key=${TMDB_KEY}&language=en-US&with_origin_country=NG&sort_by=first_air_date.desc&first_air_date.lte=${today}&page=${page}${tvYearParam}`;

      const [movieData, tvData] = await Promise.all([
        fetchTMDB(movieUrl).catch(() => ({ results: [] })),
        fetchTMDB(tvUrl).catch(() => ({ results: [] })),
      ]);

      return res.json(mergeResults(movieData, tvData, page));
    }

    if (page > 1) {
      return res.json({ results: [], page, total_pages: 1, source: "tmdb-ng" });
    }
    const cacheKey = `${q.toLowerCase()}|${year || ""}`;
    const cached = SEARCH_CACHE.get(cacheKey);
    if (cached && Date.now() - cached.t < SEARCH_TTL) return res.json(cached.data);

    const pages = [1, 2, 3];
    const grab = async (kind, extra) =>
      (
        await Promise.all(
          pages.map((p) =>
            fetchTMDB(
              `${TMDB_BASE}/search/${kind}?api_key=${TMDB_KEY}&language=en-US&query=${encodeURIComponent(q)}${extra}&page=${p}`
            ).catch(() => ({ results: [] }))
          )
        )
      ).flatMap((r) => r.results || []);

    const [movieAll, tvAll] = await Promise.all([
      grab("movie", movieYearParam),
      grab("tv", tvYearParam),
    ]);

    const langs = new Set(["en", "yo", "ig", "ha", "pcm"]);
    const movieCands = movieAll.filter((m) => langs.has(m.original_language)).slice(0, 30);
    const movies = await filterPool(movieCands, isNigerianMovie, 8);
    const tv = tvAll.filter(
      (t) => Array.isArray(t.origin_country) && t.origin_country.includes("NG")
    );

    const merged = mergeResults({ results: movies }, { results: tv }, 1);
    merged.total_pages = 1;
    const ql = q.toLowerCase();
    merged.results.sort(
      (a, b) =>
        ((b.title || b.name || "").toLowerCase() === ql) -
        ((a.title || a.name || "").toLowerCase() === ql)
    );

    SEARCH_CACHE.set(cacheKey, { data: merged, t: Date.now() });
    if (SEARCH_CACHE.size > 500) SEARCH_CACHE.delete(SEARCH_CACHE.keys().next().value);
    return res.json(merged);
  } catch (err) {
    console.error("Nollywood search error:", err.message);
    res.status(500).json({ error: "Failed to search Nollywood movies" });
  }
});

// -----------------------------
// GET /api/nollywood/:id
// Fetch full movie detail by TMDB id
// -----------------------------
router.get("/:id", async (req, res) => {
  const { id } = req.params;

  if (!/^\d+$/.test(id)) {
    return res.status(400).json({ error: "Invalid movie id — must be numeric" });
  }

  try {
    const url = `${TMDB_BASE}/movie/${id}?api_key=${TMDB_KEY}&language=en-US&append_to_response=credits`;
    const data = await fetchTMDB(url);

    if (!data || !data.id) {
      return res.status(404).json({ error: "Nollywood movie not found" });
    }

    res.json({ ...data, source: "tmdb-ng" });
  } catch (err) {
    console.error("Nollywood detail error:", err.message);
    res.status(500).json({ error: "Failed to fetch Nollywood movie details" });
  }
});

module.exports = router;