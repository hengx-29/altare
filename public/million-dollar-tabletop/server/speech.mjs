import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export const SPEECH_VOICE = "zh-CN-XiaoxiaoNeural";
const helper = fileURLToPath(new URL("./speech.py", import.meta.url));
export class SpeechError extends Error {
  constructor(message, status = 503) { super(message); this.status = status; }
}
export function synthesizeEdge(text, { signal } = {}) {
  return new Promise((resolve, reject) => {
    const python = process.env.MILLION_DOLLAR_TTS_PYTHON || (process.platform === "win32" ? "python" : "python3");
    const child = spawn(python, [helper], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], signal });
    const chunks = [];
    let size = 0;
    child.stdout.on("data", chunk => {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) { child.kill(); return; }
      chunks.push(chunk);
    });
    // 服务错误不返回请求文本、外部服务内容或本机路径。
    child.stderr.resume();
    child.stdin.on("error", () => {});
    child.on("error", reject);
    child.on("close", code => {
      if (code !== 0 || !size || size > 2 * 1024 * 1024) reject(new SpeechError("晓晓在线语音暂不可用，请稍后重试"));
      else resolve(Buffer.concat(chunks));
    });
    child.stdin.end(JSON.stringify({ text }));
  });
}

export function createSpeechService({ synthesize = synthesizeEdge, timeoutMs = 20000, maxConcurrent = 2, maxPending = 16, maxCacheBytes = 16 * 1024 * 1024 } = {}) {
  const cache = new Map(), pending = new Map(), queue = [], active = new Set();
  let cacheBytes = 0, closed = false;
  function remember(text, buffer) {
    cache.set(text, buffer); cacheBytes += buffer.length;
    while (cache.size > 96 || cacheBytes > maxCacheBytes) {
      const oldest = cache.keys().next().value;
      cacheBytes -= cache.get(oldest).length; cache.delete(oldest);
    }
  }
  function pump() {
    while (!closed && queue.length && active.size < maxConcurrent) {
      const job = queue.shift();
      active.add(job);
      const timer = setTimeout(() => job.controller.abort(), timeoutMs);
      const aborted = new Promise((_, reject) => job.controller.signal.addEventListener("abort", () => reject(new SpeechError("晓晓在线语音请求超时，请稍后重试")), { once: true }));
      Promise.race([Promise.resolve().then(() => synthesize(job.text, { signal: job.controller.signal })), aborted])
        .then(buffer => {
          if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 2 * 1024 * 1024) throw new SpeechError("晓晓在线语音暂不可用，请稍后重试");
          job.settled = true;
          if (!closed) remember(job.text, buffer);
          job.resolve(buffer);
        }).catch(() => { job.settled = true; job.reject(new SpeechError("晓晓在线语音暂不可用，请稍后重试")); })
        .finally(() => { clearTimeout(timer); if (pending.get(job.text) === job) pending.delete(job.text); active.delete(job); pump(); });
    }
  }
  function observe(job, signal) {
    job.users++;
    return new Promise((resolve, reject) => {
      let released = false;
      const release = (complete, result) => {
        if (released) return;
        released = true; signal?.removeEventListener("abort", abort); job.users--;
        complete(result);
        if (!job.users && !job.settled) {
          if (pending.get(job.text) === job) pending.delete(job.text);
          job.controller.abort();
          const index = queue.indexOf(job);
          if (index >= 0) { queue.splice(index, 1); job.settled = true; job.reject(new SpeechError("语音请求已取消")); }
        }
      };
      const abort = () => release(reject, new SpeechError("语音请求已取消"));
      job.promise.then(result => release(resolve, result), error => release(reject, error));
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort();
    });
  }
  function speak(raw, { signal } = {}) {
    if (typeof raw !== "string" || !raw.trim() || raw.length > 220) return Promise.reject(new SpeechError("播报文字需要1–220个字符", 400));
    if (closed) return Promise.reject(new SpeechError("语音服务已关闭"));
    if (signal?.aborted) return Promise.reject(new SpeechError("语音请求已取消"));
    const text = raw.replace(/s+/gu, " ").trim();
    if (cache.has(text)) {
      const buffer = cache.get(text); cache.delete(text); cache.set(text, buffer);
      return Promise.resolve(buffer);
    }
    if (pending.has(text)) return observe(pending.get(text), signal);
    if (pending.size >= maxPending) return Promise.reject(new SpeechError("语音请求较多，请稍后重试", 429));
    const job = { text, controller: new AbortController(), users: 0, settled: false };
    job.promise = new Promise((resolve, reject) => Object.assign(job, { resolve, reject }));
    pending.set(text, job); queue.push(job);
    const result = observe(job, signal); pump();
    return result;
  }
  return { speak, close() {
    closed = true;
    for (const job of queue.splice(0)) { pending.delete(job.text); job.settled = true; job.reject(new SpeechError("语音服务已关闭")); }
    for (const job of active) job.controller.abort();
    cache.clear(); cacheBytes = 0;
  } };
}
