import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import os from "node:os";
import { RoomStore, RoomError } from "./rooms.mjs";
import { RELEASE } from "../src/release.js";
import { createSpeechService, SPEECH_VOICE } from "./speech.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".json": "application/json; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
};
const headers = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
};
export function lanAddresses(port) {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((x) => x && x.family === "IPv4" && !x.internal)
    .map((x) => `http://${x.address}:${port}/play.html`);
}
async function readJSON(req) {
  if (!String(req.headers["content-type"] || "").startsWith("application/json"))
    throw new RoomError("请使用JSON请求", 415);
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 24000) throw new RoomError("请求过大", 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new RoomError("JSON格式不正确");
  }
}
export function createApplication({
  store = new RoomStore(),
  disconnectGrace = 2500,
  presenceTimeout = 10000,
  presenceInterval = 1000,
  now = Date.now,
  speech = createSpeechService(),
} = {}) {
  const active = new Map(),
    disconnectTimers = new Map(),
    streams = new Set();
  let stopping = false;
  const json = (res, status, data) => {
    res.writeHead(status, {
      ...headers,
      "Content-Type": "application/json; charset=utf-8",
    });
    res.end(JSON.stringify(data));
  };
  const server = http.createServer(async (req, res) => {
    let code, session;
    try {
      const url = new URL(req.url, "http://localhost");
      if (url.pathname.startsWith("/api/")) {
        // 同源浏览器请求，阻止第三方网页替用户向局域网房间提交操作。
        const { origin, host, referer } = req.headers;
        const site = req.headers["sec-fetch-site"];
        const proxySameOrigin =
          site === "same-origin" &&
          req.headers["sec-fetch-mode"] === "same-origin" &&
          origin?.startsWith("https://") &&
          new URL(origin).origin === origin &&
          referer === origin + "/";
        if (
          (site && !["same-origin", "none"].includes(site)) ||
          (origin && origin !== "http://" + host && origin !== "https://" + host && !proxySameOrigin)
        )
          throw new RoomError("只接受当前牌桌页面的请求", 403);
        if (req.method === "GET" && url.pathname === "/api/info")
          return json(res, 200, {
            addresses: lanAddresses(server.address().port),
            version: RELEASE.version,
            release: RELEASE.tag,
          });
        if (req.method === "POST" && url.pathname === "/api/speech") {
          const data = await readJSON(req);
          const controller = new AbortController();
          const cancel = () => controller.abort();
          res.once("close", cancel);
          let audio;
          try { audio = await speech.speak(data?.text, { signal: controller.signal }); }
          finally { res.removeListener("close", cancel); }
          if (res.destroyed) return;
          res.writeHead(200, { ...headers, "Content-Type": "audio/mpeg", "Content-Length": audio.length, "X-Speech-Voice": SPEECH_VOICE });
          return res.end(audio);
        }
        if (req.method === "POST" && url.pathname === "/api/rooms") {
          const data = await readJSON(req);
          return json(res, 201, store.create(data.name));
        }
        const match = url.pathname.match(
          /^\/api\/rooms\/(\d{6})\/(join|state|action|events|presence)$/,
        );
        if (!match) throw new RoomError("接口不存在", 404);
        code = match[1];
        const operation = match[2];
        if (operation === "join" && req.method === "POST") {
          const data = await readJSON(req);
          return json(res, 201, store.join(code, data.name));
        }
        session = String(req.headers.authorization || "").replace(
          /^Bearer /,
          "",
        );
        const room = store.room(code),
          member = store.member(room, session);
        if (operation === "presence" && req.method === "GET") {
          store.setConnected(code, session, true);
          member.seen = now();
          return json(res, 200, { revision: room.revision });
        }
        if (operation === "state" && req.method === "GET")
          return json(res, 200, store.snapshot(code, session));
        if (operation === "action" && req.method === "POST")
          return json(res, 200, store.act(code, session, await readJSON(req)));
        if (operation === "events" && req.method === "GET") {
          const key = code + ":" + session;
          if (disconnectTimers.has(key)) {
            clearTimeout(disconnectTimers.get(key));
            disconnectTimers.delete(key);
          }
          if (!active.has(key)) active.set(key, new Set());
          active.get(key).add(res);
          streams.add(res);
          store.setConnected(code, session, true);
          member.seen = now();
          res.writeHead(200, {
            ...headers,
            "Content-Type": "text/event-stream; charset=utf-8",
            Connection: "keep-alive",
            "X-Accel-Buffering": "no",
          });
          const send = () => {
            try {
              if (!res.writableEnded) {
                const text = JSON.stringify(store.snapshot(code, session));
                if (res.writableLength > 512000) {
                  res.end();
                  return;
                }
                res.write(`data: ${text}\n\n`);
              }
            } catch {
              res.end();
            }
          };
          const unsubscribe = store.subscribe(code, send);
          send();
          const ping = setInterval(() => {
            try {
              res.write(": keepalive\n\n");
            } catch {
              res.end();
            }
          }, 8000);
          res.on("close", () => {
            clearInterval(ping);
            unsubscribe();
            streams.delete(res);
            active.get(key)?.delete(res);
            if (!active.get(key)?.size) {
              active.delete(key);
              if (!stopping) {
                const timer = setTimeout(() => {
                  disconnectTimers.delete(key);
                  try {
                    store.setConnected(code, session, false);
                  } catch {}
                }, disconnectGrace);
                disconnectTimers.set(key, timer);
              }
            }
          });
          return;
        }
        throw new RoomError("请求方法不正确", 405);
      }
      if (!["GET", "HEAD"].includes(req.method))
        throw new RoomError("请求方法不正确", 405);
      const pathname = decodeURIComponent(url.pathname),
        safe =
          pathname === "/" ||
          pathname === "/index.html" ||
          pathname === "/play.html" ||
          pathname === "/cards.html" ||
          pathname === "/README.md" ||
          /^\/(src|assets|data|docs)\//.test(pathname);
      if (!safe) throw new RoomError("找不到此文件", 404);
      const file = path.resolve(
        root,
        "." + (pathname === "/" ? "/play.html" : pathname),
      );
      if (!file.startsWith(root + path.sep))
        throw new RoomError("找不到此文件", 404);
      const info = await stat(file);
      if (!info.isFile()) throw new RoomError("找不到此文件", 404);
      const buffer = await readFile(file);
      res.writeHead(200, {
        ...headers,
        "Content-Type": types[path.extname(file)] || "application/octet-stream",
        "Content-Length": buffer.length,
      });
      res.end(req.method === "HEAD" ? undefined : buffer);
    } catch (e) {
      if (res.headersSent) {
        res.end();
        return;
      }
      const status = e.status || (e.code === "ENOENT" ? 404 : 400);
      let snapshot;
      if (status === 409 && code && session)
        try {
          snapshot = store.snapshot(code, session);
        } catch {}
      json(res, status, {
        error: e instanceof RoomError || e.message ? e.message : "请求失败",
        ...(snapshot ? { snapshot } : {}),
      });
    }
  });
  server.headersTimeout = 15000;
  server.requestTimeout = 20000;
  const stale = setInterval(() => {
    for (const room of store.rooms.values())
      for (const m of room.members)
        if (m.connected && now() - m.seen > presenceTimeout)
          store.setConnected(room.code, m.session, false);
  }, presenceInterval);
  stale.unref();
  return {
    server,
    store,
    async close() {
      stopping = true;
      speech.close();
      clearInterval(stale);
      for (const t of disconnectTimers.values()) clearTimeout(t);
      for (const res of streams) res.end();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
