#!/usr/bin/env node
/* ============================================================
   SATRIA MARTIAL ARTS CLUB — Server
   Node.js tanpa dependensi eksternal.
   - Menyajikan file frontend dari folder public/
   - API login (cookie HttpOnly), konten, admin, dan upload gambar
   - Data disimpan di data/db.json, gambar di data/uploads/
   ============================================================ */
"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const DATA_DIR = process.env.SATRIA_DATA_DIR ? path.resolve(process.env.SATRIA_DATA_DIR) : path.join(ROOT, "data");
const DB_FILE = path.join(DATA_DIR, "db.json");
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
const SEED_FILE = path.join(ROOT, "data", "seed.json");
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || "127.0.0.1";

const COOKIE_NAME = "satria_session";
const SESSION_TTL = 8 * 60 * 60 * 1000;           // 8 jam
const MAX_BODY = 6 * 1024 * 1024;                 // 6 MB (JSON)
const MAX_UPLOAD = 3 * 1024 * 1024;               // 3 MB per gambar
const LOGIN_WINDOW = 15 * 60 * 1000;
const LOGIN_MAX = 10;
const ROLES = ["superadmin", "staff", "pelatih"];

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};
const ALLOWED_EXT = new Set(Object.keys(MIME));

/* ---------------- Database ---------------- */
function readSeed() {
  try {
    return JSON.parse(fs.readFileSync(SEED_FILE, "utf8"));
  } catch (e) {
    console.error("Peringatan: data/seed.json tidak ditemukan/bisa dibaca.");
    return { profil: {}, cabang: [], program: [], pelatih: [], jadwal: [], testimoni: [], agenda: [], faq: [], prestasi: [] };
  }
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64);
}

function verifyPassword(admin, password) {
  const expected = Buffer.from(admin.hash, "hex");
  const actual = hashPassword(password, admin.salt);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function createAdmin(username, password, role) {
  const salt = crypto.randomBytes(16).toString("hex");
  return {
    id: crypto.randomBytes(6).toString("hex"),
    username,
    role: ROLES.includes(role) ? role : "staff",
    salt,
    hash: hashPassword(password, salt).toString("hex"),
    createdAt: new Date().toISOString(),
  };
}

function publicAdmin(admin) {
  return { id: admin.id, username: admin.username, role: admin.role, createdAt: admin.createdAt };
}

function migrateDb(database) {
  let changed = false;
  if (!Array.isArray(database.registrations)) {
    database.registrations = [];
    changed = true;
  }
  if (!Array.isArray(database.admins)) {
    database.admins = [];
    changed = true;
  }
  database.admins.forEach((admin, index) => {
    if (!admin.id) {
      admin.id = crypto.randomBytes(6).toString("hex");
      changed = true;
    }
    if (!admin.role) {
      admin.role = index === 0 ? "superadmin" : "staff";
      changed = true;
    }
    if (admin.role === "editor") {
      admin.role = "staff";
      changed = true;
    }
  });
  if (database.admins.length && !database.admins.some((a) => a.role === "superadmin")) {
    database.admins[0].role = "superadmin";
    changed = true;
  }
  return changed;
}

function writeDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

function initDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(DB_FILE)) {
    return JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  }
  const username = process.env.SATRIA_ADMIN_USER || "superadmin";
  const password = process.env.SATRIA_ADMIN_PASS || crypto.randomBytes(9).toString("base64url");
  const fresh = {
    version: 2,
    admins: [createAdmin(username, password, "superadmin")],
    content: readSeed(),
  };
  fs.writeFileSync(DB_FILE, JSON.stringify(fresh, null, 2));
  console.log("");
  console.log("==========================================");
  console.log(" AKUN ADMIN DIBUAT (simpan baik-baik)");
  console.log(` Username : ${username}`);
  console.log(` Password : ${password}`);
  console.log(" Ganti lewat menu Akun Admin setelah login.");
  console.log("==========================================");
  console.log("");
  return fresh;
}

const db = initDb();
if (migrateDb(db)) writeDb();
const sessions = new Map();

/* ---------------- Helper HTTP ---------------- */
function securityHeaders() {
  return {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
      "font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; base-uri 'none'; " +
      "form-action 'self'; frame-ancestors 'none'",
  };
}

function sendJson(res, status, payload, extra = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...securityHeaders(),
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
    ...extra,
  });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        req.destroy();
        resolve(undefined);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch (e) {
        resolve(undefined);
      }
    });
    req.on("error", () => resolve(undefined));
  });
}

function getToken(req) {
  const header = req.headers.cookie || "";
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === COOKIE_NAME) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

function getAuth(req) {
  const token = getToken(req);
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;
  if (session.expires < Date.now()) {
    sessions.delete(token);
    return null;
  }
  const admin = db.admins.find((a) => a.id === session.adminId);
  if (!admin) {
    sessions.delete(token);
    return null;
  }
  return { token, admin };
}

function requireAuth(req, res) {
  const auth = getAuth(req);
  if (!auth) {
    sendJson(res, 401, { error: "Silakan login terlebih dahulu." });
    return null;
  }
  return auth;
}

function requireSuperadmin(req, res) {
  const auth = requireAuth(req, res);
  if (!auth) return null;
  if (auth.admin.role !== "superadmin") {
    sendJson(res, 403, { error: "Fitur ini hanya untuk superadmin." });
    return null;
  }
  return auth;
}

function requireRole(req, res, roles) {
  const auth = requireAuth(req, res);
  if (!auth) return null;
  if (!roles.includes(auth.admin.role)) {
    sendJson(res, 403, { error: "Kamu tidak punya akses untuk fitur ini." });
    return null;
  }
  return auth;
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch (e) {
    return false;
  }
}

/* ---------------- Rate limit login ---------------- */
const loginAttempts = new Map();
function clientIp(req) {
  return (req.socket && req.socket.remoteAddress) || "unknown";
}
function isLoginBlocked(ip) {
  const a = loginAttempts.get(ip);
  if (!a) return false;
  if (Date.now() > a.reset) {
    loginAttempts.delete(ip);
    return false;
  }
  return a.count >= LOGIN_MAX;
}
function recordLoginFail(ip) {
  const a = loginAttempts.get(ip) || { count: 0, reset: Date.now() + LOGIN_WINDOW };
  a.count += 1;
  loginAttempts.set(ip, a);
}

/* ---------------- Validasi konten ---------------- */
const CONTENT_ARRAYS = ["cabang", "program", "pelatih", "jadwal", "testimoni", "agenda", "faq", "prestasi"];

function normalizeContent(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const out = { profil: input.profil && typeof input.profil === "object" && !Array.isArray(input.profil) ? input.profil : {} };
  for (const key of CONTENT_ARRAYS) {
    out[key] = Array.isArray(input[key]) ? input[key] : [];
  }
  if (JSON.stringify(out).length > MAX_BODY) return null;
  return out;
}

/* ---------------- Pendaftaran ---------------- */
const REG_STATUSES = ["baru", "diproses", "selesai"];
const regAttempts = new Map();

function normalizeRegistration(input) {
  if (!input || typeof input !== "object") return null;
  const text = (v, max) => String(v == null ? "" : v).trim().slice(0, max);
  const nama = text(input.nama, 120);
  const email = text(input.email, 160);
  const telepon = text(input.telepon, 40);
  const usia = Number(input.usia);
  const cabangId = text(input.cabangId, 80);
  const lokasi = text(input.lokasi, 200);
  if (!nama || !telepon || !cabangId || !lokasi) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  if (!Number.isFinite(usia) || usia < 4 || usia > 100) return null;
  return {
    nama,
    email,
    telepon,
    usia,
    cabangId,
    cabangNama: text(input.cabangNama, 120),
    program: text(input.program, 80),
    lokasi,
    catatan: text(input.catatan, 1000),
  };
}

/* ---------------- API ---------------- */
async function handleApi(req, res, url) {
  const route = `${req.method} ${url.pathname}`;

  if (route === "GET /api/health") {
    return sendJson(res, 200, { ok: true });
  }

  if (route === "GET /api/content") {
    return sendJson(res, 200, db.content);
  }

  if (route === "POST /api/login") {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: "Origin tidak diizinkan." });
    const ip = clientIp(req);
    if (isLoginBlocked(ip)) {
      return sendJson(res, 429, { error: "Terlalu banyak percobaan. Coba lagi beberapa menit lagi." });
    }
    const body = await readJson(req);
    if (!body) return sendJson(res, 400, { error: "Data tidak valid." });
    const admin = db.admins.find((a) => a.username === String(body.username || "").trim());
    if (!admin || !verifyPassword(admin, String(body.password || ""))) {
      recordLoginFail(ip);
      return sendJson(res, 401, { error: "Username atau password salah." });
    }
    loginAttempts.delete(ip);
    const token = crypto.randomBytes(32).toString("hex");
    sessions.set(token, { adminId: admin.id, expires: Date.now() + SESSION_TTL });
    const secure = process.env.COOKIE_SECURE === "1" ? "; Secure" : "";
    res.setHeader(
      "Set-Cookie",
      `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL / 1000}${secure}`
    );
    return sendJson(res, 200, { username: admin.username, role: admin.role, id: admin.id });
  }

  if (route === "POST /api/logout") {
    const token = getToken(req);
    if (token) sessions.delete(token);
    res.setHeader("Set-Cookie", `${COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`);
    return sendJson(res, 200, { ok: true });
  }

  if (route === "GET /api/me") {
    const auth = requireAuth(req, res);
    if (!auth) return;
    return sendJson(res, 200, { id: auth.admin.id, username: auth.admin.username, role: auth.admin.role });
  }

  if (route === "PUT /api/content") {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: "Origin tidak diizinkan." });
    const auth = requireRole(req, res, ["superadmin", "pelatih"]);
    if (!auth) return;
    const body = await readJson(req);
    const content = normalizeContent(body);
    if (!content) return sendJson(res, 400, { error: "Konten tidak valid atau terlalu besar." });
    if (auth.admin.role === "pelatih") {
      const changed = Object.keys(content).filter(
        (key) => JSON.stringify(content[key] ?? null) !== JSON.stringify(db.content[key] ?? null)
      );
      if (changed.some((key) => key !== "jadwal")) {
        return sendJson(res, 403, { error: "Pelatih hanya bisa mengubah jadwal latihan." });
      }
    }
    db.content = content;
    writeDb();
    return sendJson(res, 200, { ok: true });
  }

  if (route === "POST /api/content/reset") {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: "Origin tidak diizinkan." });
    const auth = requireSuperadmin(req, res);
    if (!auth) return;
    db.content = readSeed();
    writeDb();
    return sendJson(res, 200, { ok: true });
  }

  /* ---------- Pendaftaran anggota ---------- */
  if (route === "POST /api/registrations") {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: "Origin tidak diizinkan." });
    const ip = clientIp(req);
    const attempt = regAttempts.get(ip);
    if (attempt && Date.now() < attempt.reset && attempt.count >= 20) {
      return sendJson(res, 429, { error: "Terlalu banyak pendaftaran. Coba lagi nanti." });
    }
    const body = await readJson(req);
    const reg = normalizeRegistration(body);
    if (!reg) return sendJson(res, 400, { error: "Data pendaftaran tidak lengkap atau tidak valid." });
    const entry = {
      id: crypto.randomBytes(8).toString("hex"),
      ...reg,
      status: "baru",
      catatanAdmin: "",
      createdAt: new Date().toISOString(),
    };
    db.registrations.unshift(entry);
    writeDb();
    const current = regAttempts.get(ip) || { count: 0, reset: Date.now() + 10 * 60 * 1000 };
    current.count += 1;
    regAttempts.set(ip, current);
    return sendJson(res, 201, { ok: true, id: entry.id });
  }

  if (route === "GET /api/registrations") {
    const auth = requireRole(req, res, ["superadmin", "staff"]);
    if (!auth) return;
    return sendJson(res, 200, db.registrations);
  }

  const regMatch = url.pathname.match(/^\/api\/registrations\/([a-f0-9]{16})$/);
  if (regMatch && (req.method === "PATCH" || req.method === "DELETE")) {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: "Origin tidak diizinkan." });
    const auth = requireRole(req, res, ["superadmin", "staff"]);
    if (!auth) return;
    const reg = db.registrations.find((r) => r.id === regMatch[1]);
    if (!reg) return sendJson(res, 404, { error: "Pendaftar tidak ditemukan." });
    if (req.method === "DELETE") {
      db.registrations = db.registrations.filter((r) => r.id !== reg.id);
      writeDb();
      return sendJson(res, 200, { ok: true });
    }
    const body = await readJson(req);
    if (!body) return sendJson(res, 400, { error: "Data tidak valid." });
    if (body.status !== undefined) {
      if (!REG_STATUSES.includes(body.status)) return sendJson(res, 400, { error: "Status tidak valid." });
      reg.status = body.status;
    }
    if (body.catatanAdmin !== undefined) reg.catatanAdmin = String(body.catatanAdmin).slice(0, 1000);
    writeDb();
    return sendJson(res, 200, reg);
  }

  if (route === "POST /api/account") {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: "Origin tidak diizinkan." });
    const auth = requireAuth(req, res);
    if (!auth) return;
    const body = await readJson(req);
    if (!body) return sendJson(res, 400, { error: "Data tidak valid." });
    const admin = auth.admin;
    if (!verifyPassword(admin, String(body.currentPassword || ""))) {
      return sendJson(res, 401, { error: "Password saat ini salah." });
    }
    const username = String(body.username || "").trim();
    if (username.length < 3) return sendJson(res, 400, { error: "Username minimal 3 karakter." });
    if (db.admins.some((a) => a.id !== admin.id && a.username === username)) {
      return sendJson(res, 409, { error: "Username sudah dipakai." });
    }
    if (body.password) {
      const password = String(body.password);
      if (password.length < 8) return sendJson(res, 400, { error: "Password baru minimal 8 karakter." });
      admin.salt = crypto.randomBytes(16).toString("hex");
      admin.hash = hashPassword(password, admin.salt).toString("hex");
    }
    admin.username = username;
    writeDb();
    return sendJson(res, 200, { ok: true, id: admin.id, username, role: admin.role });
  }

  /* ---------- Kelola admin (superadmin) ---------- */
  if (route === "GET /api/admins") {
    const auth = requireSuperadmin(req, res);
    if (!auth) return;
    return sendJson(res, 200, db.admins.map(publicAdmin));
  }

  if (route === "POST /api/admins") {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: "Origin tidak diizinkan." });
    const auth = requireSuperadmin(req, res);
    if (!auth) return;
    const body = await readJson(req);
    if (!body) return sendJson(res, 400, { error: "Data tidak valid." });
    const username = String(body.username || "").trim();
    const password = String(body.password || "");
    const role = ROLES.includes(body.role) ? body.role : "staff";
    if (username.length < 3) return sendJson(res, 400, { error: "Username minimal 3 karakter." });
    if (db.admins.some((a) => a.username === username)) {
      return sendJson(res, 409, { error: "Username sudah dipakai." });
    }
    if (password.length < 8) return sendJson(res, 400, { error: "Password minimal 8 karakter." });
    const admin = createAdmin(username, password, role);
    db.admins.push(admin);
    writeDb();
    return sendJson(res, 201, publicAdmin(admin));
  }

  const adminMatch = url.pathname.match(/^\/api\/admins\/([a-f0-9]+)$/);
  if (adminMatch) {
    const id = adminMatch[1];
    if (req.method !== "PUT" && req.method !== "DELETE") {
      return sendJson(res, 405, { error: "Metode tidak diizinkan." });
    }
    if (!sameOrigin(req)) return sendJson(res, 403, { error: "Origin tidak diizinkan." });
    const auth = requireSuperadmin(req, res);
    if (!auth) return;
    const target = db.admins.find((a) => a.id === id);
    if (!target) return sendJson(res, 404, { error: "Admin tidak ditemukan." });
    const superadminCount = db.admins.filter((a) => a.role === "superadmin").length;

    if (req.method === "DELETE") {
      if (target.id === auth.admin.id) return sendJson(res, 400, { error: "Tidak bisa menghapus akun sendiri." });
      if (target.role === "superadmin" && superadminCount <= 1) {
        return sendJson(res, 400, { error: "Harus ada minimal satu superadmin." });
      }
      db.admins = db.admins.filter((a) => a.id !== id);
      for (const [token, s] of sessions) if (s.adminId === id) sessions.delete(token);
      writeDb();
      return sendJson(res, 200, { ok: true });
    }

    const body = await readJson(req);
    if (!body) return sendJson(res, 400, { error: "Data tidak valid." });
    const username = String(body.username || "").trim();
    const role = ROLES.includes(body.role) ? body.role : target.role;
    if (username.length < 3) return sendJson(res, 400, { error: "Username minimal 3 karakter." });
    if (db.admins.some((a) => a.id !== id && a.username === username)) {
      return sendJson(res, 409, { error: "Username sudah dipakai." });
    }
    if (target.role === "superadmin" && role !== "superadmin" && superadminCount <= 1) {
      return sendJson(res, 400, { error: "Harus ada minimal satu superadmin." });
    }
    if (body.password) {
      const password = String(body.password);
      if (password.length < 8) return sendJson(res, 400, { error: "Password minimal 8 karakter." });
      target.salt = crypto.randomBytes(16).toString("hex");
      target.hash = hashPassword(password, target.salt).toString("hex");
    }
    target.username = username;
    target.role = role;
    writeDb();
    return sendJson(res, 200, publicAdmin(target));
  }

  /* ---------- Upload gambar ---------- */
  if (route === "POST /api/uploads") {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: "Origin tidak diizinkan." });
    const auth = requireRole(req, res, ["superadmin"]);
    if (!auth) return;
    const body = await readJson(req);
    if (!body) return sendJson(res, 400, { error: "Data tidak valid." });
    const extMap = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif" };
    const ext = extMap[String(body.mime || "")];
    if (!ext) return sendJson(res, 400, { error: "Format gambar harus PNG, JPG, WebP, atau GIF." });
    let buf;
    try {
      buf = Buffer.from(String(body.data || ""), "base64");
    } catch (e) {
      return sendJson(res, 400, { error: "Data gambar tidak valid." });
    }
    if (!buf.length) return sendJson(res, 400, { error: "Data gambar kosong." });
    if (buf.length > MAX_UPLOAD) return sendJson(res, 413, { error: "Ukuran gambar maksimal 3 MB." });
    const valid =
      (ext === ".png" && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ||
      (ext === ".jpg" && buf[0] === 0xff && buf[1] === 0xd8) ||
      (ext === ".webp" && buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP") ||
      (ext === ".gif" && buf.subarray(0, 3).toString() === "GIF");
    if (!valid) return sendJson(res, 400, { error: "Isi file bukan gambar yang valid." });
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    const name = `${crypto.randomBytes(8).toString("hex")}${ext}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
    return sendJson(res, 201, { url: `/uploads/${name}` });
  }

  return sendJson(res, 404, { error: "Endpoint tidak ditemukan." });
}

/* ---------------- File statis ---------------- */
function serveStatic(req, res, url) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return sendJson(res, 405, { error: "Metode tidak diizinkan." });
  }
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch (e) {
    return sendJson(res, 400, { error: "URL tidak valid." });
  }
  if (pathname === "/") pathname = "/index.html";
  const filePath = path.resolve(PUBLIC_DIR, "." + pathname);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    return sendJson(res, 403, { error: "Forbidden" });
  }
  const ext = path.extname(filePath).toLowerCase();
  if (!ALLOWED_EXT.has(ext)) return sendJson(res, 404, { error: "Tidak ditemukan" });

  fs.readFile(filePath, (err, data) => {
    if (err) return sendJson(res, 404, { error: "Tidak ditemukan" });
    res.writeHead(200, {
      ...securityHeaders(),
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": "no-cache",
      "Content-Length": data.length,
    });
    res.end(req.method === "HEAD" ? undefined : data);
  });
}

function serveUpload(req, res, url) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return sendJson(res, 405, { error: "Metode tidak diizinkan." });
  }
  const name = path.basename(decodeURIComponent(url.pathname));
  if (!/^[a-f0-9]{16}\.(png|jpg|webp|gif)$/.test(name)) {
    return sendJson(res, 404, { error: "Tidak ditemukan" });
  }
  const filePath = path.join(UPLOAD_DIR, name);
  fs.readFile(filePath, (err, data) => {
    if (err) return sendJson(res, 404, { error: "Tidak ditemukan" });
    res.writeHead(200, {
      ...securityHeaders(),
      "Content-Type": MIME[path.extname(name).toLowerCase()],
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Length": data.length,
    });
    res.end(req.method === "HEAD" ? undefined : data);
  });
}

/* ---------------- Server ---------------- */
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
    if (url.pathname.startsWith("/uploads/")) return serveUpload(req, res, url);
    return serveStatic(req, res, url);
  } catch (err) {
    console.error("Kesalahan server:", err);
    if (!res.headersSent) sendJson(res, 500, { error: "Terjadi kesalahan server." });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`SATRIA berjalan di http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
  console.log(`Data: ${DB_FILE}`);
});

setInterval(() => {
  const now = Date.now();
  for (const [token, s] of sessions) if (s.expires < now) sessions.delete(token);
}, 10 * 60 * 1000).unref();

process.on("SIGINT", () => { console.log("\nServer dihentikan."); process.exit(0); });
process.on("SIGTERM", () => { console.log("\nServer dihentikan."); process.exit(0); });
