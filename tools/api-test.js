/* Uji API server: jalankan dengan `node tools/api-test.js` */
"use strict";

const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const assert = require("assert");

const ROOT = path.join(__dirname, "..");
const PORT = 8099;
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = path.join(ROOT, ".test-data");
const ADMIN = { username: "testadmin", password: "testpassword123" };

function clean() {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
}

async function waitReady(timeout = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch (e) {
      /* server belum siap */
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("Server tidak siap");
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name} -> ${err.message}`);
  }
}

(async () => {
  clean();
  const child = spawn(process.execPath, [path.join(ROOT, "server.js")], {
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: "127.0.0.1",
      SATRIA_DATA_DIR: DATA_DIR,
      SATRIA_ADMIN_USER: ADMIN.username,
      SATRIA_ADMIN_PASS: ADMIN.password,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", () => {});
  child.stderr.on("data", () => {});

  try {
    await waitReady();
    let cookie = "";

    await test("GET /api/content publik", async () => {
      const res = await fetch(`${BASE}/api/content`);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.ok(Array.isArray(data.cabang) && data.cabang.length > 0);
      assert.ok(data.profil && data.profil.brandName);
    });

    await test("login salah ditolak", async () => {
      const res = await fetch(`${BASE}/api/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: ADMIN.username, password: "salah" }),
      });
      assert.equal(res.status, 401);
    });

    await test("login benar mengembalikan cookie", async () => {
      const res = await fetch(`${BASE}/api/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(ADMIN),
      });
      assert.equal(res.status, 200);
      const setCookie = res.headers.get("set-cookie");
      assert.ok(setCookie && setCookie.includes("satria_session="));
      cookie = setCookie.split(";")[0];
    });

    await test("GET /api/me dengan sesi", async () => {
      const res = await fetch(`${BASE}/api/me`, { headers: { cookie } });
      assert.equal(res.status, 200);
      assert.equal((await res.json()).username, ADMIN.username);
    });

    await test("PUT /api/content tanpa login ditolak", async () => {
      const res = await fetch(`${BASE}/api/content`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ profil: {}, cabang: [] }),
      });
      assert.equal(res.status, 401);
    });

    await test("PUT /api/content dengan login tersimpan", async () => {
      const content = { profil: { brandName: "SATRIA UJI" }, cabang: [{ id: "uji", nama: "Cabang Uji", lokasi: [] }] };
      const res = await fetch(`${BASE}/api/content`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify(content),
      });
      assert.equal(res.status, 200);
      const pub = await (await fetch(`${BASE}/api/content`)).json();
      assert.equal(pub.profil.brandName, "SATRIA UJI");
      assert.equal(pub.cabang[0].nama, "Cabang Uji");
    });

    await test("ganti akun: password lama salah ditolak", async () => {
      const res = await fetch(`${BASE}/api/account`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ username: "admin2", currentPassword: "salah", password: "passwordbaru123" }),
      });
      assert.equal(res.status, 401);
    });

    await test("ganti akun berhasil", async () => {
      const res = await fetch(`${BASE}/api/account`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ username: "admin2", currentPassword: ADMIN.password, password: "passwordbaru123" }),
      });
      assert.equal(res.status, 200);
    });

    await test("password lama tidak bisa login lagi", async () => {
      const res = await fetch(`${BASE}/api/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(ADMIN),
      });
      assert.equal(res.status, 401);
    });

    await test("password baru bisa login", async () => {
      const res = await fetch(`${BASE}/api/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "admin2", password: "passwordbaru123" }),
      });
      assert.equal(res.status, 200);
    });

    let editorId = "";
    let editorCookie = "";

    await test("daftar admin (superadmin)", async () => {
      const res = await fetch(`${BASE}/api/admins`, { headers: { cookie } });
      assert.equal(res.status, 200);
      const list = await res.json();
      assert.equal(list.length, 1);
      assert.equal(list[0].role, "superadmin");
      assert.equal(list[0].hash, undefined);
    });

    await test("superadmin membuat editor", async () => {
      const res = await fetch(`${BASE}/api/admins`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ username: "editor1", password: "editorpass123", role: "editor" }),
      });
      assert.equal(res.status, 201);
      const admin = await res.json();
      editorId = admin.id;
      assert.equal(admin.role, "editor");
    });

    await test("editor login", async () => {
      const res = await fetch(`${BASE}/api/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "editor1", password: "editorpass123" }),
      });
      assert.equal(res.status, 200);
      editorCookie = res.headers.get("set-cookie").split(";")[0];
    });

    await test("editor tidak boleh kelola admin", async () => {
      const res = await fetch(`${BASE}/api/admins`, { headers: { cookie: editorCookie } });
      assert.equal(res.status, 403);
    });

    await test("editor tidak boleh reset konten", async () => {
      const res = await fetch(`${BASE}/api/content/reset`, { method: "POST", headers: { cookie: editorCookie } });
      assert.equal(res.status, 403);
    });

    await test("editor boleh mengedit konten", async () => {
      const res = await fetch(`${BASE}/api/content`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", cookie: editorCookie },
        body: JSON.stringify({ profil: { brandName: "Diedit Editor" }, cabang: [] }),
      });
      assert.equal(res.status, 200);
    });

    await test("upload gambar dan sajikan", async () => {
      const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
      const res = await fetch(`${BASE}/api/uploads`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: editorCookie },
        body: JSON.stringify({ mime: "image/png", data: png }),
      });
      assert.equal(res.status, 201);
      const { url } = await res.json();
      const img = await fetch(BASE + url);
      assert.equal(img.status, 200);
      assert.equal(img.headers.get("content-type"), "image/png");
    });

    await test("upload menolak file bukan gambar", async () => {
      const res = await fetch(`${BASE}/api/uploads`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: editorCookie },
        body: JSON.stringify({ mime: "image/png", data: Buffer.from("bukan gambar").toString("base64") }),
      });
      assert.equal(res.status, 400);
    });

    let registrationId = "";

    await test("pendaftaran publik tersimpan", async () => {
      const res = await fetch(`${BASE}/api/registrations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nama: "Pendaftar Uji", email: "uji@example.com", telepon: "08123456789", usia: 20, cabangId: "taekwondo", cabangNama: "Taekwondo", lokasi: "TK Pusat Kebayoran" }),
      });
      assert.equal(res.status, 201);
      registrationId = (await res.json()).id;
    });

    await test("pendaftaran tidak valid ditolak", async () => {
      const res = await fetch(`${BASE}/api/registrations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nama: "X", email: "bukan-email", telepon: "", usia: 3 }),
      });
      assert.equal(res.status, 400);
    });

    await test("daftar pendaftar butuh login", async () => {
      const res = await fetch(`${BASE}/api/registrations`);
      assert.equal(res.status, 401);
    });

    await test("admin melihat pendaftar", async () => {
      const res = await fetch(`${BASE}/api/registrations`, { headers: { cookie } });
      assert.equal(res.status, 200);
      const list = await res.json();
      assert.equal(list.length, 1);
      assert.equal(list[0].nama, "Pendaftar Uji");
      assert.equal(list[0].status, "baru");
    });

    await test("admin mengubah status pendaftar", async () => {
      const res = await fetch(`${BASE}/api/registrations/${registrationId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ status: "selesai", catatanAdmin: "Sudah dihubungi" }),
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.status, "selesai");
      assert.equal(data.catatanAdmin, "Sudah dihubungi");
    });

    await test("admin menghapus pendaftar", async () => {
      const res = await fetch(`${BASE}/api/registrations/${registrationId}`, { method: "DELETE", headers: { cookie } });
      assert.equal(res.status, 200);
      const list = await (await fetch(`${BASE}/api/registrations`, { headers: { cookie } })).json();
      assert.equal(list.length, 0);
    });

    await test("superadmin terakhir tidak bisa diturunkan", async () => {
      const me = await (await fetch(`${BASE}/api/me`, { headers: { cookie } })).json();
      const res = await fetch(`${BASE}/api/admins/${me.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ username: me.username, role: "editor" }),
      });
      assert.equal(res.status, 400);
    });

    await test("superadmin menghapus editor", async () => {
      const res = await fetch(`${BASE}/api/admins/${editorId}`, { method: "DELETE", headers: { cookie } });
      assert.equal(res.status, 200);
    });

    await test("reset konten ke seed", async () => {
      const res = await fetch(`${BASE}/api/content/reset`, { method: "POST", headers: { cookie } });
      assert.equal(res.status, 200);
      const pub = await (await fetch(`${BASE}/api/content`)).json();
      assert.ok(pub.cabang.length > 1);
      assert.notEqual(pub.profil.brandName, "SATRIA UJI");
    });

    await test("file statis frontend disajikan", async () => {
      const res = await fetch(`${BASE}/`);
      assert.equal(res.status, 200);
      assert.ok((await res.text()).includes("SATRIA"));
    });

    await test("path traversal ditolak", async () => {
      const res = await fetch(`${BASE}/..%2fserver.js`);
      assert.ok([403, 404].includes(res.status));
    });

    await test("file rahasia data tidak disajikan", async () => {
      const res = await fetch(`${BASE}/../data/db.json`);
      assert.ok([403, 404].includes(res.status));
    });

    await test("logout menghapus sesi", async () => {
      const res = await fetch(`${BASE}/api/logout`, { method: "POST", headers: { cookie } });
      assert.equal(res.status, 200);
      const me = await fetch(`${BASE}/api/me`, { headers: { cookie } });
      assert.equal(me.status, 401);
    });
  } finally {
    child.kill();
    await new Promise((resolve) => setTimeout(resolve, 500));
    clean();
  }

  console.log(`\n${passed} lolos, ${failed} gagal`);
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
