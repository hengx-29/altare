import { appendFile, mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

const MAX_ENTRIES = 500;
const MAX_BYTES = 1024 * 1024;

export class ProjectLogs {
  constructor(dataDir) {
    this.directory = join(dataDir, 'logs');
    this.states = new Map();
  }

  async load(id) {
    if (this.states.has(id)) return;
    await mkdir(this.directory, { recursive: true });
    const file = join(this.directory, id + '.jsonl');
    const entries = [];
    for (const path of [file + '.1', file]) {
      try {
        const content = await readFile(path, 'utf8');
        for (const line of content.split('\n')) {
          try {
            const entry = JSON.parse(line);
            if (Number.isSafeInteger(entry.seq) && typeof entry.message === 'string') entries.push(entry);
          } catch { /* 忽略异常退出留下的不完整日志行。 */ }
        }
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    this.states.set(id, {
      file, entries: entries.slice(-MAX_ENTRIES), sequence: entries.at(-1)?.seq ?? 0,
      bytes: await stat(file).then((info) => info.size).catch(() => 0),
      pending: [], queue: Promise.resolve(), timer: null, error: null,
    });
  }

  append(id, stream, message) {
    const state = this.states.get(id);
    if (!state) return;
    const clean = String(message).replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/\r/g, '').slice(0, 8192);
    const entry = { seq: ++state.sequence, time: new Date().toISOString(), stream, message: clean };
    state.entries.push(entry);
    if (state.entries.length > MAX_ENTRIES) state.entries.shift();
    // 限制等待磁盘写入的队列，避免高频日志拖垮其他项目。
    if (state.pending.length < 1000) state.pending.push(entry);
    if (!state.timer) {
      state.timer = setTimeout(() => { state.timer = null; this.flush(id); }, 80);
      state.timer.unref();
    }
  }

  flush(id) {
    const state = this.states.get(id);
    if (!state) return Promise.resolve();
    if (state.timer) { clearTimeout(state.timer); state.timer = null; }
    const pending = state.pending.splice(0);
    state.queue = state.queue.then(async () => {
      if (!pending.length) return;
      if (state.bytes >= MAX_BYTES) {
        await rm(state.file + '.1', { force: true });
        await rename(state.file, state.file + '.1');
        state.bytes = 0;
      }
      const body = pending.map((entry) => JSON.stringify(entry) + '\n').join('');
      await appendFile(state.file, body, { mode: 0o600 });
      state.bytes += Buffer.byteLength(body);
      state.error = null;
    }).catch((error) => { state.error = `日志保存失败：${error.message}`; });
    return state.queue;
  }

  async read(id, after = 0) {
    await this.load(id);
    const state = this.states.get(id);
    return {
      entries: state.entries.filter((entry) => entry.seq > after),
      cursor: state.sequence,
      truncated: after > 0 && (state.entries[0]?.seq ?? 0) > after + 1,
      error: state.error,
    };
  }

  async remove(id) {
    await this.flush(id);
    const state = this.states.get(id);
    if (state) {
      await Promise.all([rm(state.file, { force: true }), rm(state.file + '.1', { force: true })]);
      this.states.delete(id);
    }
  }

  async close() {
    await Promise.all([...this.states.keys()].map((id) => this.flush(id)));
  }
}
