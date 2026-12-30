require("dotenv").config();

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const session = require("express-session");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const { openDatabase } = require("./src/database");

const requiredEnv = ["ADMIN_USERNAME", "ADMIN_PASSWORD", "SESSION_SECRET"];
const missingEnv = requiredEnv.filter((name) => !process.env[name]);
if (missingEnv.length) {
  throw new Error(`Missing required environment variables: ${missingEnv.join(", ")}`);
}
if (process.env.SESSION_SECRET.length < 32) {
  throw new Error("SESSION_SECRET must contain at least 32 characters.");
}

const app = express();
const dbFile = process.env.DATABASE_PATH || process.env.DB_PATH || "./central_licenses.db";
fs.mkdirSync(path.dirname(path.resolve(dbFile)), { recursive: true });
const db = openDatabase(dbFile);
const isProduction = process.env.NODE_ENV === "production";

app.set("trust proxy", 1);

class SQLiteSessionStore extends session.Store {
  constructor(database) {
    super();
    this.database = database;
    database.exec(`
      CREATE TABLE IF NOT EXISTS admin_sessions (
        sid TEXT PRIMARY KEY,
        sess TEXT NOT NULL,
        expired_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS admin_sessions_expired_at ON admin_sessions(expired_at);
    `);
    this.getStatement = database.prepare("SELECT sess FROM admin_sessions WHERE sid = ? AND expired_at > ?");
    this.setStatement = database.prepare("INSERT OR REPLACE INTO admin_sessions (sid, sess, expired_at) VALUES (?, ?, ?)");
    this.destroyStatement = database.prepare("DELETE FROM admin_sessions WHERE sid = ?");
    this.touchStatement = database.prepare("UPDATE admin_sessions SET expired_at = ? WHERE sid = ?");
    this.cleanupStatement = database.prepare("DELETE FROM admin_sessions WHERE expired_at <= ?");
  }

  get(sid, callback) {
    try {
      const row = this.getStatement.get(sid, Date.now());
      callback(null, row ? JSON.parse(row.sess) : null);
    } catch (error) {
      callback(error);
    }
  }

  set(sid, sess, callback = () => {}) {
    try {
      const expiry = sess.cookie?.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + 8 * 60 * 60 * 1000;
      this.setStatement.run(sid, JSON.stringify(sess), expiry);
      if (Math.random() < 0.02) this.cleanupStatement.run(Date.now());
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  destroy(sid, callback = () => {}) {
    try {
      this.destroyStatement.run(sid);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }

  touch(sid, sess, callback = () => {}) {
    try {
      const expiry = sess.cookie?.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + 8 * 60 * 60 * 1000;
      this.touchStatement.run(expiry, sid);
      callback(null);
    } catch (error) {
      callback(error);
    }
  }
}

app.disable("x-powered-by");
app.use(helmet());
app.use(express.json({ limit: "32kb" }));
app.use(
  session({
    name: "license_dashboard_session",
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    store: new SQLiteSessionStore(db),
    cookie: {
      httpOnly: true,
      sameSite: "strict",
      secure: isProduction,
      maxAge: 8 * 60 * 60 * 1000
    }
  })
);

app.use("/api/v1/verify", rateLimit({ windowMs: 60_000, limit: 60 }));
app.use("/api", (req, res, next) => {
  if (req.method === "GET" || req.method === "HEAD") return next();
  const origin = req.get("origin");
  if (origin) {
    const forwardedProto = req.get("x-forwarded-proto");
    const protocol = forwardedProto ? forwardedProto.split(",")[0].trim() : req.protocol;
    const expectedOrigin = `${protocol}://${req.get("host")}`;
    if (origin !== expectedOrigin) {
      return res.status(403).json({ error: "Permintaan lintas origin ditolak." });
    }
  }
  next();
});

function safeEqual(left, right) {
  const a = Buffer.from(String(left));
  const b = Buffer.from(String(right));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function ensureCsrf(req, res, next) {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString("hex");
  }
  res.set("Cache-Control", "no-store");
  next();
}

function requireCsrf(req, res, next) {
  if (!req.session.csrfToken || !safeEqual(req.get("x-csrf-token") || "", req.session.csrfToken)) {
    return res.status(403).json({ error: "Token keamanan tidak valid. Muat ulang halaman." });
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!req.session.admin) return res.status(401).json({ error: "Silakan login kembali." });
  next();
}

function validText(value, label, maxLength = 200) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
    throw httpError(400, `${label} wajib diisi (maksimal ${maxLength} karakter).`);
  }
  return value.trim();
}

function optionalText(value, label, maxLength = 1000) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || value.length > maxLength) {
    throw httpError(400, `${label} maksimal ${maxLength} karakter.`);
  }
  return value.trim() || null;
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function addCalendarDuration(date, months = 0, years = 0) {
  const result = new Date(date);
  const day = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months + years * 12);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(day, lastDay));
  return result;
}

function getExpiry(planType, customExpiry, issuedAt) {
  switch (planType) {
    case "TRIAL":
      return new Date(issuedAt.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();
    case "MONTHLY":
      return addCalendarDuration(issuedAt, 1).toISOString();
    case "YEARLY":
      return addCalendarDuration(issuedAt, 0, 1).toISOString();
    case "CUSTOM": {
      const expiry = new Date(customExpiry);
      if (!customExpiry || Number.isNaN(expiry.getTime()) || expiry <= issuedAt) {
        throw httpError(400, "Tanggal kedaluwarsa kustom harus berada di masa depan.");
      }
      return expiry.toISOString();
    }
    case "LIFETIME":
      return null;
    default:
      throw httpError(400, "Paket lisensi tidak valid.");
  }
}

function createLicenseKey(payload, secret) {
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", secret).update(encodedPayload).digest("base64url");
  return `${encodedPayload}.${signature}`;
}

function parseId(value, label = "ID") {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw httpError(400, `${label} tidak valid.`);
  return id;
}

function licenseStatus(license, now = Date.now()) {
  if (license.status === "REVOKED") return "REVOKED";
  if (license.expires_at && new Date(license.expires_at).getTime() <= now) return "EXPIRED";
  return license.status;
}

app.get("/api/auth/session", ensureCsrf, (req, res) => {
  res.json({ authenticated: Boolean(req.session.admin), csrfToken: req.session.csrfToken });
});

app.post("/api/auth/login", ensureCsrf, requireCsrf, (req, res) => {
  const username = typeof req.body.username === "string" ? req.body.username : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";
  if (!safeEqual(username, process.env.ADMIN_USERNAME) || !safeEqual(password, process.env.ADMIN_PASSWORD)) {
    return res.status(401).json({ error: "Username atau password salah." });
  }
  req.session.regenerate((error) => {
    if (error) return res.status(500).json({ error: "Gagal memulai sesi login." });
    req.session.admin = true;
    req.session.csrfToken = crypto.randomBytes(32).toString("hex");
    res.json({ authenticated: true, csrfToken: req.session.csrfToken });
  });
});

app.post("/api/auth/logout", requireAdmin, requireCsrf, (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie("license_dashboard_session");
    res.json({ success: true });
  });
});

app.get("/api/dashboard", requireAdmin, (req, res) => {
  const appId = req.query.appId ? parseId(req.query.appId, "Aplikasi") : null;
  const licenseFilter = appId ? "WHERE app_id = ?" : "";
  const args = appId ? [appId] : [];
  const now = new Date().toISOString();
  const soon = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
  const licenseStats = db.prepare(`
    SELECT
      SUM(CASE WHEN status = 'ACTIVE' AND (expires_at IS NULL OR expires_at > ?) THEN 1 ELSE 0 END) AS active,
      SUM(CASE WHEN status = 'ACTIVE' AND expires_at > ? AND expires_at <= ? THEN 1 ELSE 0 END) AS expiring,
      SUM(CASE WHEN status = 'EXPIRED' OR (status = 'ACTIVE' AND expires_at IS NOT NULL AND expires_at <= ?) THEN 1 ELSE 0 END) AS expired
    FROM issued_licenses ${licenseFilter}
  `).get(now, now, soon, now, ...args);
  res.json({
    stats: {
      applications: db.prepare("SELECT COUNT(*) AS count FROM applications").get().count,
      clients: db.prepare("SELECT COUNT(*) AS count FROM clients").get().count,
      activeLicenses: licenseStats.active || 0,
      expiringLicenses: licenseStats.expiring || 0,
      expiredLicenses: licenseStats.expired || 0
    }
  });
});

app.get("/api/apps", requireAdmin, (req, res) => {
  const applications = db.prepare(`
    SELECT a.id, a.app_code, a.app_name, a.description, a.is_active, a.created_at,
      COUNT(l.id) AS license_count
    FROM applications a
    LEFT JOIN issued_licenses l ON l.app_id = a.id
    GROUP BY a.id
    ORDER BY a.app_name COLLATE NOCASE
  `).all();
  res.json({ applications });
});

app.post("/api/apps", requireAdmin, requireCsrf, (req, res) => {
  const appCode = validText(req.body.app_code, "Kode aplikasi", 60).toUpperCase();
  if (!/^[A-Z][A-Z0-9_]*$/.test(appCode)) {
    throw httpError(400, "Kode aplikasi harus berupa huruf kapital, angka, atau garis bawah.");
  }
  const appName = validText(req.body.app_name, "Nama aplikasi", 120);
  const description = optionalText(req.body.description, "Deskripsi");
  const secret = crypto.randomBytes(32).toString("hex");
  try {
    const result = db.prepare(`
      INSERT INTO applications (app_code, app_name, app_secret, description)
      VALUES (?, ?, ?, ?)
    `).run(appCode, appName, secret, description);
    res.status(201).json({ application: db.prepare("SELECT id, app_code, app_name, description, is_active FROM applications WHERE id = ?").get(result.lastInsertRowid) });
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") throw httpError(409, "Kode aplikasi sudah digunakan.");
    throw error;
  }
});

app.patch("/api/apps/:id", requireAdmin, requireCsrf, (req, res) => {
  const id = parseId(req.params.id, "Aplikasi");
  const current = db.prepare("SELECT * FROM applications WHERE id = ?").get(id);
  if (!current) throw httpError(404, "Aplikasi tidak ditemukan.");
  const appName = req.body.app_name === undefined ? current.app_name : validText(req.body.app_name, "Nama aplikasi", 120);
  const description = req.body.description === undefined ? current.description : optionalText(req.body.description, "Deskripsi");
  const isActive = req.body.is_active === undefined ? current.is_active : Number(req.body.is_active);
  if (![0, 1].includes(isActive)) throw httpError(400, "Status aplikasi tidak valid.");
  db.prepare("UPDATE applications SET app_name = ?, description = ?, is_active = ? WHERE id = ?")
    .run(appName, description, isActive, id);
  res.json({ success: true });
});

app.delete("/api/apps/:id", requireAdmin, requireCsrf, (req, res) => {
  const id = parseId(req.params.id, "Aplikasi");
  const application = db.prepare("SELECT id FROM applications WHERE id = ?").get(id);
  if (!application) throw httpError(404, "Aplikasi tidak ditemukan.");
  const licenseCount = db.prepare("SELECT COUNT(*) AS count FROM issued_licenses WHERE app_id = ?").get(id).count;
  if (licenseCount) throw httpError(409, "Aplikasi masih memiliki lisensi dan tidak dapat dihapus.");
  db.prepare("DELETE FROM applications WHERE id = ?").run(id);
  res.json({ success: true });
});

app.get("/api/apps/:id/config", requireAdmin, (req, res) => {
  const id = parseId(req.params.id, "Aplikasi");
  const application = db.prepare("SELECT app_code, app_secret FROM applications WHERE id = ?").get(id);
  if (!application) throw httpError(404, "Aplikasi tidak ditemukan.");
  res.set("Cache-Control", "no-store");
  res.json({ snippet: `APP_CODE=${application.app_code}\nAPP_SECRET=${application.app_secret}` });
});

app.get("/api/clients", requireAdmin, (req, res) => {
  res.json({ clients: db.prepare("SELECT id, client_name, pic_name, no_wa, alamat FROM clients ORDER BY client_name COLLATE NOCASE").all() });
});

app.get("/api/licenses", requireAdmin, (req, res) => {
  const filters = [];
  const args = [];
  const limit = req.query.limit === undefined ? 500 : Number(req.query.limit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
    throw httpError(400, "Batas hasil harus berupa angka antara 1 dan 500.");
  }
  if (req.query.appId) {
    filters.push("l.app_id = ?");
    args.push(parseId(req.query.appId, "Aplikasi"));
  }
  if (req.query.status && ["ACTIVE", "REVOKED", "EXPIRED"].includes(req.query.status)) {
    if (req.query.status === "EXPIRED") {
      filters.push("(l.status = 'EXPIRED' OR (l.status = 'ACTIVE' AND l.expires_at IS NOT NULL AND l.expires_at <= ?))");
      args.push(new Date().toISOString());
    } else if (req.query.status === "ACTIVE") {
      filters.push("l.status = 'ACTIVE' AND (l.expires_at IS NULL OR l.expires_at > ?)");
      args.push(new Date().toISOString());
    } else {
      filters.push("l.status = ?");
      args.push(req.query.status);
    }
  }
  if (typeof req.query.search === "string" && req.query.search.trim()) {
    const search = `%${req.query.search.trim().slice(0, 100)}%`;
    filters.push("(c.client_name LIKE ? OR l.machine_id LIKE ?)");
    args.push(search, search);
  }
  const where = filters.length ? `WHERE ${filters.join(" AND ")}` : "";
  const licenses = db.prepare(`
    SELECT l.id, l.app_id, l.client_id, l.machine_id, l.plan_type, l.max_devices,
      l.expires_at, l.license_key, l.status, l.notes, l.created_at,
      a.app_code, a.app_name, c.client_name, c.no_wa
    FROM issued_licenses l
    JOIN applications a ON a.id = l.app_id
    JOIN clients c ON c.id = l.client_id
    ${where}
    ORDER BY l.created_at DESC
    LIMIT ?
  `).all(...args, limit).map((license) => ({ ...license, display_status: licenseStatus(license) }));
  res.json({ licenses });
});

app.post("/api/clients", requireAdmin, requireCsrf, (req, res) => {
  const clientName = validText(req.body.client_name, "Nama pelanggan", 160);
  const picName = optionalText(req.body.pic_name, "Nama PIC", 120);
  const noWa = optionalText(req.body.no_wa, "Nomor WhatsApp", 40);
  const alamat = optionalText(req.body.alamat, "Alamat", 500);
  const result = db.prepare(`
    INSERT INTO clients (client_name, pic_name, no_wa, alamat)
    VALUES (?, ?, ?, ?)
  `).run(clientName, picName, noWa, alamat);
  res.status(201).json({ client: db.prepare("SELECT id, client_name, pic_name, no_wa, alamat FROM clients WHERE id = ?").get(result.lastInsertRowid) });
});

app.post("/api/licenses", requireAdmin, requireCsrf, (req, res) => {
  const appId = parseId(req.body.app_id, "Aplikasi");
  const application = db.prepare("SELECT id, app_code, app_secret, is_active FROM applications WHERE id = ?").get(appId);
  if (!application || !application.is_active) throw httpError(400, "Aplikasi tidak ditemukan atau sedang nonaktif.");
  const clientId = parseId(req.body.client_id, "Pelanggan");
  const client = db.prepare("SELECT id, client_name, no_wa FROM clients WHERE id = ?").get(clientId);
  if (!client) throw httpError(400, "Pelanggan tidak ditemukan.");
  const machineId = validText(req.body.machine_id, "Machine ID", 200);
  const planType = validText(req.body.plan_type, "Paket", 20).toUpperCase();
  const issuedAt = new Date();
  const expiresAt = getExpiry(planType, req.body.expires_at, issuedAt);
  const maxDevices = Number(req.body.max_devices ?? 1);
  if (!Number.isSafeInteger(maxDevices) || maxDevices < 1 || maxDevices > 10000) {
    throw httpError(400, "Batas perangkat harus berupa angka antara 1 dan 10000.");
  }
  const payload = {
    app_code: application.app_code,
    machine_id: machineId,
    client_name: clientName,
    no_wa: client.no_wa,
    plan_type: planType,
    issued_at: issuedAt.toISOString(),
    expires_at: expiresAt
  };
  const licenseKey = createLicenseKey(payload, application.app_secret);
  const result = db.prepare(`
    INSERT INTO issued_licenses
      (app_id, client_id, machine_id, plan_type, max_devices, expires_at, license_key, status, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)
  `).run(appId, clientId, machineId, planType, maxDevices, expiresAt, licenseKey, optionalText(req.body.notes, "Catatan"), issuedAt.toISOString());
  res.status(201).json({
    license: {
      id: result.lastInsertRowid,
      license_key: licenseKey,
      app_code: application.app_code,
      app_name: db.prepare("SELECT app_name FROM applications WHERE id = ?").get(appId).app_name,
      client_name: client.client_name,
      machine_id: machineId,
      plan_type: planType,
      expires_at: expiresAt
    }
  });
});

app.patch("/api/licenses/:id", requireAdmin, requireCsrf, (req, res) => {
  const id = parseId(req.params.id, "Lisensi");
  const license = db.prepare(`
    SELECT l.*, a.app_secret, c.client_name
    FROM issued_licenses l
    JOIN applications a ON a.id = l.app_id
    JOIN clients c ON c.id = l.client_id
    WHERE l.id = ?
  `).get(id);
  if (!license) throw httpError(404, "Lisensi tidak ditemukan.");
  if (license.status === "REVOKED") {
    throw httpError(409, "Lisensi yang dicabut tidak dapat diedit.");
  }

  const appId = parseId(req.body.app_id, "Aplikasi");
  const application = db.prepare("SELECT id, app_code, app_secret, is_active FROM applications WHERE id = ?").get(appId);
  if (!application || (!application.is_active && application.id !== license.app_id)) {
    throw httpError(400, "Aplikasi tidak ditemukan atau sedang nonaktif.");
  }
  const clientId = parseId(req.body.client_id, "Pelanggan");
  const client = db.prepare("SELECT id, client_name, no_wa FROM clients WHERE id = ?").get(clientId);
  if (!client) throw httpError(400, "Pelanggan tidak ditemukan.");
  const clientName = validText(req.body.client_name, "Nama pelanggan", 160);
  const picName = optionalText(req.body.pic_name, "Nama PIC", 120);
  const noWa = optionalText(req.body.no_wa, "Nomor WhatsApp", 40);
  const alamat = optionalText(req.body.alamat, "Alamat", 500);

  const machineId = validText(req.body.machine_id, "Machine ID", 200);
  const planType = validText(req.body.plan_type, "Paket", 20).toUpperCase();
  const issuedAt = new Date();
  const planChanged = planType !== license.plan_type;
  const expiresAt = planChanged
    ? getExpiry(planType, req.body.expires_at, issuedAt)
    : planType === "CUSTOM" && req.body.expires_at
      ? getExpiry(planType, req.body.expires_at, issuedAt)
      : license.expires_at;
  const maxDevices = Number(req.body.max_devices);
  if (!Number.isSafeInteger(maxDevices) || maxDevices < 1 || maxDevices > 10000) {
    throw httpError(400, "Batas perangkat harus berupa angka antara 1 dan 10000.");
  }
  const status =
    expiresAt && new Date(expiresAt).getTime() <= issuedAt.getTime() ? "EXPIRED" : "ACTIVE";
  const payload = {
    app_code: application.app_code,
    machine_id: machineId,
    client_name: client.client_name,
    no_wa: noWa,
    plan_type: planType,
    issued_at: issuedAt.toISOString(),
    expires_at: expiresAt
  };
  const licenseKey = createLicenseKey(payload, application.app_secret);
  const notes = optionalText(req.body.notes, "Catatan");

  db.prepare(`
    UPDATE clients
    SET client_name = ?, pic_name = ?, no_wa = ?, alamat = ?
    WHERE id = ?
  `).run(clientName, picName, noWa, alamat, clientId);

  db.prepare(`
    UPDATE issued_licenses
    SET app_id = ?, client_id = ?, machine_id = ?, plan_type = ?, max_devices = ?,
        expires_at = ?, license_key = ?, status = ?, notes = ?, created_at = ?
    WHERE id = ?
  `).run(
    appId,
    clientId,
    machineId,
    planType,
    maxDevices,
    expiresAt,
    licenseKey,
    status,
    notes,
    issuedAt.toISOString(),
    id,
  );
  res.json({
    license: {
      id,
      license_key: licenseKey,
      app_code: application.app_code,
      app_name: db.prepare("SELECT app_name FROM applications WHERE id = ?").get(appId).app_name,
      client_name: clientName,
      no_wa: noWa,
      machine_id: machineId,
      plan_type: planType,
      expires_at: expiresAt,
    },
  });
});

app.delete("/api/licenses/:id", requireAdmin, requireCsrf, (req, res) => {
  const id = parseId(req.params.id, "Lisensi");
  const result = db.prepare("DELETE FROM issued_licenses WHERE id = ?").run(id);
  if (!result.changes) throw httpError(404, "Lisensi tidak ditemukan.");
  res.json({ success: true });
});

app.post("/api/licenses/:id/revoke", requireAdmin, requireCsrf, (req, res) => {
  const id = parseId(req.params.id, "Lisensi");
  const result = db.prepare("UPDATE issued_licenses SET status = 'REVOKED' WHERE id = ? AND status != 'REVOKED'").run(id);
  if (!result.changes) throw httpError(404, "Lisensi tidak ditemukan atau sudah dicabut.");
  res.json({ success: true });
});

app.post("/api/licenses/:id/renew", requireAdmin, requireCsrf, (req, res) => {
  const id = parseId(req.params.id, "Lisensi");
  const license = db.prepare(`
    SELECT l.*, a.app_code, a.app_secret, c.client_name, c.no_wa
    FROM issued_licenses l
    JOIN applications a ON a.id = l.app_id
    JOIN clients c ON c.id = l.client_id
    WHERE l.id = ?
  `).get(id);
  if (!license) throw httpError(404, "Lisensi tidak ditemukan.");
  if (license.status === "REVOKED") throw httpError(409, "Lisensi yang dicabut tidak dapat diperpanjang.");
  const issuedAt = new Date();
  const base = license.expires_at && new Date(license.expires_at) > issuedAt ? new Date(license.expires_at) : issuedAt;
  let expiresAt;
  if (license.plan_type === "LIFETIME") {
    expiresAt = null;
  } else if (license.plan_type === "CUSTOM") {
    const requested = new Date(req.body.expires_at);
    if (!req.body.expires_at || Number.isNaN(requested.getTime()) || requested <= issuedAt) {
      throw httpError(400, "Masukkan tanggal kedaluwarsa baru di masa depan.");
    }
    expiresAt = requested.toISOString();
  } else if (license.plan_type === "TRIAL") {
    expiresAt = new Date(base.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();
  } else if (license.plan_type === "MONTHLY") {
    expiresAt = addCalendarDuration(base, 1).toISOString();
  } else {
    expiresAt = addCalendarDuration(base, 0, 1).toISOString();
  }
  const payload = {
    app_code: license.app_code,
    machine_id: license.machine_id,
    client_name: license.client_name,
    no_wa: license.no_wa,
    plan_type: license.plan_type,
    issued_at: issuedAt.toISOString(),
    expires_at: expiresAt
  };
  const licenseKey = createLicenseKey(payload, license.app_secret);
  db.prepare(`
    UPDATE issued_licenses SET expires_at = ?, license_key = ?, status = 'ACTIVE', created_at = ?
    WHERE id = ?
  `).run(expiresAt, licenseKey, issuedAt.toISOString(), id);
  res.json({ success: true, expires_at: expiresAt, license_key: licenseKey });
});

app.post("/api/v1/verify", (req, res) => {
  const { app_code: appCode, machine_id: machineId, license_key: licenseKey } = req.body || {};
  if (typeof appCode !== "string" || typeof machineId !== "string" || typeof licenseKey !== "string") {
    return res.status(400).json({ valid: false, reason: "invalid_request" });
  }
  const parts = licenseKey.split(".");
  if (parts.length !== 2 || parts.some((part) => !part)) {
    return res.json({ valid: false, reason: "invalid_license" });
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  } catch {
    return res.json({ valid: false, reason: "invalid_license" });
  }
  const application = db.prepare("SELECT id, app_secret FROM applications WHERE app_code = ? AND is_active = 1").get(appCode);
  if (!application || payload.app_code !== appCode) return res.json({ valid: false, reason: "app_mismatch" });
  const expectedSignature = crypto.createHmac("sha256", application.app_secret).update(parts[0]).digest("base64url");
  if (!safeEqual(parts[1], expectedSignature)) return res.json({ valid: false, reason: "invalid_signature" });
  const license = db.prepare(`
    SELECT l.*, c.client_name, a.app_code
    FROM issued_licenses l
    JOIN clients c ON c.id = l.client_id
    JOIN applications a ON a.id = l.app_id
    WHERE l.license_key = ? AND l.app_id = ? AND l.machine_id = ?
  `).get(licenseKey, application.id, machineId);
  if (!license ||
      payload.machine_id !== machineId ||
      payload.client_name !== license.client_name ||
      payload.plan_type !== license.plan_type ||
      payload.expires_at !== license.expires_at) {
    return res.json({ valid: false, reason: "license_mismatch" });
  }
  const status = licenseStatus(license);
  if (status === "REVOKED") return res.json({ valid: false, reason: "revoked" });
  if (status === "EXPIRED") {
    db.prepare("UPDATE issued_licenses SET status = 'EXPIRED' WHERE id = ? AND status = 'ACTIVE'").run(license.id);
    return res.json({ valid: false, reason: "expired" });
  }
  res.json({ valid: true, app_code: appCode, machine_id: machineId, expires_at: license.expires_at });
});

app.use(express.static(path.join(__dirname, "public"), { index: "index.html" }));
app.use("/api", (req, res) => res.status(404).json({ error: "Endpoint API tidak ditemukan." }));

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.code === "SQLITE_CONSTRAINT_FOREIGNKEY") {
    return res.status(409).json({ error: "Data masih digunakan dan tidak dapat dihapus." });
  }
  console.error(error);
  res.status(error.status || 500).json({ error: error.status ? error.message : "Terjadi kesalahan pada server." });
});

const port = Number(process.env.PORT || 4000);
const server = app.listen(port, "0.0.0.0", () => {
  console.log(`License dashboard listening on http://0.0.0.0:${port}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
