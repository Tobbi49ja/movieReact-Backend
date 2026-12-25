// server.js
require("dotenv").config();
const express = require("express");
const mongoose = require("mongoose");
const path = require("path");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");
const dns = require("dns");
const { closeBrowser } = require("./utils/streamResolver");
const { isBot, prerenderPage, closeBrowser: closePrerenderBrowser } = require("./utils/prerender");
const Stat = require("./models/Stat");
const { statsThrottle } = require("./middleware/statsThrottle");

if (dns.setDefaultResultOrder) {
  dns.setDefaultResultOrder("ipv4first");
}

const app = express();
app.set("trust proxy", 1);
const server = http.createServer(app);

const allowedOrigins = [
  "http://localhost:5173",
  "http://localhost",
  "https://localhost",
  "capacitor://localhost",
  "https://moviereact-zzye.onrender.com",
];

const io = new Server(server, {
  cors: { origin: allowedOrigins, methods: ["GET", "POST"] },
});

app.use(
  cors({
    origin: allowedOrigins,
    methods: ["GET", "POST", "PUT", "DELETE"],
    credentials: true,
  })
);

const compression = require("compression");
app.use(compression());

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));

app.use((req, res, next) => {
  if (req.method === "GET" && req.path.startsWith("/api/tmdb")) {
    res.setHeader("Cache-Control", "public, max-age=300");
  }
  next();
});

// Prerender middleware — serve pre-rendered HTML to social crawlers so
// Open Graph / Twitter Card meta tags reach WhatsApp, Telegram, Twitter/X, etc.
app.use(async (req, res, next) => {
  const ua = req.headers["user-agent"] || "";
  if (!isBot(ua)) return next();
  // Don't prerender API routes
  if (req.path.startsWith("/api")) return next();

  const rendered = await prerenderPage(req.path);
  if (rendered) {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=300"); // cache 5 min
    return res.send(rendered);
  }
  next();
});

app.use(express.static(path.join(__dirname, "../client")));

const localMongoUri = process.env.LOCAL_URI;
const atlasMongoUri = process.env.ATLAS_URI;
const jwtSecret = process.env.JWT_SECRET;
const port = Number(process.env.PORT);
if (!port) { console.error("PORT is required (no default). Refusing to start."); process.exit(1); }
const host = process.env.HOST || "127.0.0.1";

console.log("🔑 ENV CHECK:");
console.log("LOCAL_URI:", localMongoUri ? "✅ Loaded" : "❌ Missing");
console.log("ATLAS_URI:", atlasMongoUri ? "✅ Loaded" : "❌ Missing");
console.log("JWT_SECRET:", jwtSecret ? "✅ Loaded" : "❌ Missing");
console.log("EMAIL_USER:", process.env.EMAIL_USER ? "✅ Loaded" : "❌ Missing");
console.log("EMAIL_PASS:", process.env.EMAIL_PASS ? "✅ Loaded" : "❌ Missing");

const connectionOptions = {
  maxPoolSize: 10,
  serverSelectionTimeoutMS: 5000,
  connectTimeoutMS: 10000,
  socketTimeoutMS: 45000,
  retryWrites: true,
  retryReads: true,
};

const connectToMongoDB = async () => {
  let connected = false;

  if (atlasMongoUri) {
    try {
      console.log("🌐 Connecting to MongoDB Atlas...");
      await mongoose.connect(atlasMongoUri, connectionOptions);
      console.log("✅ Connected to MongoDB Atlas");
      app.locals.dbEnv = "atlas";
      connected = true;
    } catch (err) {
      console.warn("⚠️ Initial Atlas DNS lookup failed:", err.message);
      try {
        dns.setServers(["8.8.8.8", "1.1.1.1"]);
        await mongoose.connect(atlasMongoUri, connectionOptions);
        console.log("✅ Connected to MongoDB Atlas (via Fallback DNS)");
        app.locals.dbEnv = "atlas";
        connected = true;
      } catch (retryErr) {
        console.warn("⚠️ Fallback DNS Atlas connection failed:", retryErr.message);
      }
    }
  }

  if (!connected && localMongoUri) {
    try {
      console.log("🖥️ Trying Local MongoDB...");
      await mongoose.connect(localMongoUri, connectionOptions);
      console.log("✅ Connected to Local MongoDB");
      app.locals.dbEnv = "local";
      connected = true;
    } catch (err) {
      console.warn("⚠️ Local MongoDB connection failed:", err.message);
    }
  }

  if (!connected) {
    console.warn("⚠️ Server starting without active MongoDB connection (DB-independent features like Download Proxy will continue to function).");
    app.locals.dbEnv = "disconnected";
  }
};

app.use((req, res, next) => {
  console.log(
    `[API] ${req.method} ${req.url} → DB: ${app.locals.dbEnv || "unknown"}`
  );
  next();
});

// -----------------------------
// Routes
// -----------------------------
const pingRoutes = require('./Routes/ping');
app.use('/api/ping', pingRoutes);

const statsRoutes = require('./Routes/stats');
app.use('/api/stats', statsRoutes);

app.get('/api/download/apk', statsThrottle, async (req, res) => {
  if (!req.statsThrottled) {
    try {
      await Stat.create({ type: 'apk_download' });
    } catch (error) {
      console.error('Record APK download stat error:', error);
    }
  }

  return res.redirect(302, 'https://moviereact-zzye.onrender.com/app/tobbihub.apk');
});

const commentRoutes = require("./Routes/comments");
app.use("/api/comments", commentRoutes);

const reactionRoutes = require("./Routes/reactions");
app.use("/api/reactions", reactionRoutes);

const contactRoutes = require("./Routes/contact");
app.use("/api/contact", contactRoutes);

const authRoutes = require("./Routes/auth");
app.use("/api/auth", authRoutes);

const watchlistRoutes = require("./Routes/watchlist");
app.use("/api/watchlist", watchlistRoutes);

const ratingRoutes = require("./Routes/ratings");
app.use("/api/ratings", ratingRoutes);

const adminRoutes = require("./Routes/admin");
app.use("/api/admin", adminRoutes);
const tmdbRoutes = require("./Routes/tmdb");
app.use("/api/tmdb", tmdbRoutes);

const nollywoodRoutes = require("./Routes/nollywood");
app.use("/api/nollywood", nollywoodRoutes);

const liveTvRoutes = require('./Routes/livetv');
app.use('/api/livetv', liveTvRoutes);

const appConfigRoutes = require('./Routes/appConfig');
app.use('/api/app-config', appConfigRoutes);

const legalRoutes = require('./Routes/legal');
app.use('/api/legal', legalRoutes);
const faqRoutes = require('./Routes/faq');
app.use('/api/faq', faqRoutes);

const complaintRoutes = require('./Routes/complaints');
app.use('/api/complaints', complaintRoutes);

const notificationRoutes = require('./Routes/notifications');
app.use('/api/notifications', notificationRoutes);

const deviceRoutes = require('./Routes/devices');
app.use('/api/devices', deviceRoutes);

const downloadRoutes = require('./Routes/downloads');
app.use('/api/downloads', downloadRoutes);

const progressRoutes = require('./Routes/progress');
app.use('/api/progress', progressRoutes);

const subtitleRoutes = require('./Routes/subtitles');
app.use('/api/subtitles', subtitleRoutes);

// -----------------------------
// -----------------------------
io.on("connection", (socket) => {
  console.log("New client connected:", socket.id);

  socket.on("join_room", ({ contentType, contentId }) => {
    const room = `${contentType}_${contentId}`;
    socket.join(room);
    console.log(`Socket ${socket.id} joined room: ${room}`);
  });

  socket.on("leave_room", ({ contentType, contentId }) => {
    const room = `${contentType}_${contentId}`;
    socket.leave(room);
    console.log(`Socket ${socket.id} left room: ${room}`);
  });

  socket.on("send_comment", (comment) => {
    const room = `${comment.contentType}_${comment.contentId}`;
    socket.to(room).emit("new_comment", comment);
  });

  socket.on("like_comment", (updatedComment) => {
    const room = `${updatedComment.contentType}_${updatedComment.contentId}`;
    socket.to(room).emit("comment_liked", updatedComment);
  });

  socket.on("disconnect", () => {
    console.log("Client disconnected:", socket.id);
  });
});

connectToMongoDB().then(() => {
  server.listen(port, host, () =>
    console.log(`🚀 Server running at ${host}:${port}`)
  );
});

// Graceful shutdown — close the shared Playwright browser before exiting.
process.on("SIGINT", async () => {
  console.log("SIGINT received — closing browsers...");
  try {
    await closeBrowser();
  } catch (err) {
    console.error("Stream browser close error during SIGINT:", err.message);
  }
  try {
    await closePrerenderBrowser();
  } catch (err) {
    console.error("Prerender browser close error during SIGINT:", err.message);
  }
  process.exit(0);
});

process.on("SIGTERM", async () => {
  console.log("SIGTERM received — closing browsers...");
  try {
    await closeBrowser();
  } catch (err) {
    console.error("Stream browser close error during SIGTERM:", err.message);
  }
  try {
    await closePrerenderBrowser();
  } catch (err) {
    console.error("Prerender browser close error during SIGTERM:", err.message);
  }
  process.exit(0);
});
