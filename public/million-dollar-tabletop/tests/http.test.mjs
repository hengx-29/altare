import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createApplication } from "../server/http.mjs";

test("整套图鉴、牌面与预览可经HTTP加载且使用正确媒体类型", async () => {
  const app = createApplication();
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    const page = await fetch(base + "/cards.html");
    assert.equal(page.status, 200);
    assert.match(await page.text(), /id="cards-gallery"/);
    for (const [resource, type] of [
      ["/src/cards-gallery.js", "text/javascript; charset=utf-8"],
      ["/src/cards.css", "text/css; charset=utf-8"],
      ["/assets/cards/roles-preview.png", "image/png"],
      ["/assets/cards/roles/technician.webp", "image/webp"],
    ]) {
      const response = await fetch(base + resource);
      assert.equal(response.status, 200, resource);
      assert.equal(response.headers.get("content-type"), type, resource);
      assert.ok((await response.arrayBuffer()).byteLength > 0);
    }
    const response = await fetch(base + "/assets/cards/manifest.json");
    assert.equal(response.status, 200);
    const manifest = await response.json();
    assert.equal(manifest.faces.length, 46);
    for (const face of manifest.faces) {
      const asset = await fetch(base + "/assets/" + face.file);
      assert.equal(asset.status, 200, face.id);
      assert.equal(asset.headers.get("content-type"), "image/svg+xml");
      assert.match(await asset.text(), /<svg/);
    }
    assert.equal((await fetch(base + "/scripts/build-card-assets.mjs")).status, 404);
  } finally {
    await app.close();
  }
});

test("分块HTTP请求拆开UTF-8汉字时，姓名仍完整还原", async () => {
  const app = createApplication();
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  try {
    const body = Buffer.from(JSON.stringify({ name: "甲乙" })),
      cut = body.indexOf(Buffer.from("甲")) + 1;
    const data = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port: app.server.address().port,
          path: "/api/rooms",
          method: "POST",
          headers: { "Content-Type": "application/json" },
        },
        (res) => {
          let text = "";
          res.setEncoding("utf8");
          res.on("data", (chunk) => (text += chunk));
          res.on("end", () => resolve(JSON.parse(text)));
        },
      );
      req.on("error", reject);
      req.write(body.subarray(0, cut));
      setTimeout(() => req.end(body.subarray(cut)), 25);
    });
    assert.equal(
      app.store.snapshot(data.code, data.session).members[0].name,
      "甲乙",
    );
  } finally {
    await app.close();
  }
});

test("真实HTTP三客户端：SSE同步、并发版本冲突、会话恢复、静态目录边界", async () => {
  const app = createApplication({ disconnectGrace: 20 });
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const post = async (path, body, session) => {
    const r = await fetch(base + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(session ? { Authorization: `Bearer ${session}` } : {}),
      },
      body: JSON.stringify(body),
    });
    return { status: r.status, data: await r.json() };
  };
  let stream;
  try {
    const a = (await post("/api/rooms", { name: "甲" })).data;
    const b = (await post(`/api/rooms/${a.code}/join`, { name: "乙" })).data;
    const c = (await post(`/api/rooms/${a.code}/join`, { name: "丙" })).data;
    stream = new AbortController();
    const events = await fetch(`${base}/api/rooms/${a.code}/events`, {
      headers: { Authorization: `Bearer ${a.session}` },
      signal: stream.signal,
    });
    assert.match(events.headers.get("content-type"), /text\/event-stream/);
    const reader = events.body.getReader(),
      decoder = new TextDecoder();
    let buffer = "";
    async function nextSnapshot() {
      for (let i = 0; i < 30; i++) {
        const split = buffer.indexOf("\n\n");
        if (split >= 0) {
          const chunk = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);
          const line = chunk.split("\n").find((x) => x.startsWith("data:"));
          if (line) return JSON.parse(line.slice(5));
        } else {
          const p = await reader.read();
          if (p.done) throw new Error("stream closed");
          buffer += decoder.decode(p.value);
        }
      }
      throw new Error("no snapshot");
    }
    let snap = await nextSnapshot();
    assert.equal(snap.members.length, 3);
    let result = await post(
      `/api/rooms/${a.code}/action`,
      {
        revision: snap.revision,
        requestId: "ready-a",
        action: { type: "READY", ready: true },
      },
      a.session,
    );
    assert.equal(result.status, 200);
    snap = await nextSnapshot();
    assert.equal(snap.members[0].ready, true);
    const rev = snap.revision;
    const responses = await Promise.all(
      [b, c].map((m, i) =>
        post(
          `/api/rooms/${a.code}/action`,
          {
            revision: rev,
            requestId: `race-${i}`,
            action: { type: "READY", ready: true },
          },
          m.session,
        ),
      ),
    );
    assert.deepEqual(responses.map((x) => x.status).sort(), [200, 409]);
    const loser = responses[0].status === 409 ? b : c;
    let fresh = await fetch(`${base}/api/rooms/${a.code}/state`, {
      headers: { Authorization: `Bearer ${loser.session}` },
    }).then((r) => r.json());
    assert.equal(fresh.self, loser === b ? 1 : 2);
    await post(
      `/api/rooms/${a.code}/action`,
      {
        revision: fresh.revision,
        requestId: "retry-ready",
        action: { type: "READY", ready: true },
      },
      loser.session,
    );
    fresh = app.store.snapshot(a.code, a.session);
    result = await post(
      `/api/rooms/${a.code}/action`,
      {
        revision: fresh.revision,
        requestId: "start",
        action: { type: "START", leader: 0 },
      },
      a.session,
    );
    assert.equal(result.status, 200);
    assert.equal(result.data.game.slotsPerPlayer, 2);
    const unauthorized = await fetch(`${base}/api/rooms/${a.code}/state`);
    assert.equal(unauthorized.status, 401);
    assert.equal((await fetch(base + "/server/rooms.mjs")).status, 404);
    assert.equal((await fetch(base + "/play.html")).status, 200);
    const cover = await fetch(base + "/assets/box-cover-source.jpg");
    assert.equal(cover.status, 200);
    assert.equal(cover.headers.get("content-type"), "image/jpeg");
    assert.deepEqual(new Uint8Array(await cover.arrayBuffer()).slice(0, 3), new Uint8Array([0xff, 0xd8, 0xff]));
    const info = await fetch(base + "/api/info").then((r) => r.json());
    assert.ok(Array.isArray(info.addresses));
    stream.abort();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(app.store.snapshot(a.code, b.session).paused, true);
  } finally {
    stream?.abort();
    await app.close();
  }
});

test("即使推送连接未关闭，没有客户端心跳也应标记离线，心跳恢复同座位", async () => {
  let now = 1000;
  const app = createApplication({
    presenceTimeout: 50,
    presenceInterval: 10,
    now: () => now,
  });
  const a = app.store.create("甲"),
    b = app.store.join(a.code, "乙"),
    c = app.store.join(a.code, "丙");
  await new Promise((resolve) => app.server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  let controller;
  try {
    controller = new AbortController();
    const r = await fetch(`${base}/api/rooms/${a.code}/events`, {
      headers: { Authorization: `Bearer ${a.session}` },
      signal: controller.signal,
    });
    const reader = r.body.getReader();
    await reader.read();
    const room = app.store.room(a.code);
    room.members.forEach((m) => {
      m.seen = now;
    });
    now += 100;
    await new Promise((r) => setTimeout(r, 35));
    assert.equal(
      app.store.snapshot(a.code, a.session).members[0].connected,
      false,
    );
    const response = await fetch(`${base}/api/rooms/${a.code}/presence`, {
      headers: { Authorization: `Bearer ${a.session}` },
    });
    assert.equal(response.status, 200);
    assert.equal(
      app.store.snapshot(a.code, a.session).members[0].connected,
      true,
    );
  } finally {
    controller?.abort();
    await app.close();
  }
});
