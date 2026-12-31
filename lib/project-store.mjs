import { hash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { AppError } from './errors.mjs';

export const nextVersion = (project) => new Date(Math.max(Date.now(), (Date.parse(project.updatedAt) || 0) + 1)).toISOString();

function text(value, label, max, required = false) {
  if (typeof value !== 'string' || value.length > max || value.includes('\0')) {
    throw new AppError(`${label}格式不正确，最多 ${max} 个字符`);
  }
  const result = value.trim();
  if (required && !result) throw new AppError(`请填写${label}`);
  return result;
}

export function validateProject(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new AppError('项目配置必须是对象');
  const port = input.port === '' || input.port == null ? null : input.port;
  if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    throw new AppError('项目端口必须是 1 到 65535 之间的整数');
  }
  const startupTimeoutMs = input.startupTimeoutMs ?? 15000;
  if (!Number.isInteger(startupTimeoutMs) || startupTimeoutMs < 1000 || startupTimeoutMs > 120000) {
    throw new AppError('启动超时必须在 1 到 120 秒之间');
  }
  const env = input.env ?? {};
  if (!env || typeof env !== 'object' || Array.isArray(env) || Object.keys(env).length > 100) {
    throw new AppError('环境变量必须是对象，最多 100 项');
  }
  for (const [key, value] of Object.entries(env)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || typeof value !== 'string' || value.includes('\0') || value.length > 8192) {
      throw new AppError(`环境变量 ${key} 格式不正确`);
    }
  }
  const url = text(input.url ?? '', '访问地址', 2048);
  if (url) {
    let parsed;
    try { parsed = new URL(url); } catch { throw new AppError('访问地址必须是完整的 HTTP 或 HTTPS 地址'); }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
      throw new AppError('访问地址只支持不含用户名密码的 HTTP / HTTPS 地址');
    }
  }
  for (const key of ['autoStart', 'isDefault']) {
    if (input[key] !== undefined && typeof input[key] !== 'boolean') throw new AppError(`${key} 必须是布尔值`);
  }
  return {
    name: text(input.name, '项目名称', 80, true),
    description: text(input.description ?? '', '项目说明', 500),
    cwd: text(input.cwd, '工作目录', 1024, true),
    command: text(input.command, '启动命令', 2000, true),
    port, url, env: { ...env }, startupTimeoutMs,
    autoStart: input.autoStart ?? false,
    isDefault: input.isDefault ?? false,
  };
}

export class ProjectStore {
  static async open(dataDir) {
    const store = new ProjectStore(dataDir);
    await mkdir(dataDir, { recursive: true });
    try {
      await store.lock();
      try {
        const saved = JSON.parse(await readFile(store.file, 'utf8'));
        if (![1, 2].includes(saved.version) || !Array.isArray(saved.projects)) throw new Error('不支持的配置结构');
        const ids = new Set();
        const names = new Set();
        let defaults = 0;
        store.projects = saved.projects.map((project) => {
          if (typeof project.id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(project.id) || ids.has(project.id)) throw new Error('项目 ID 重复或无效');
          const validated = validateProject(project);
          if (project.publicTitle !== undefined) {
            if (!/^public\/[^/]+$/.test(validated.cwd)) throw new Error('自动发现的项目目录无效');
            validated.publicTitle = text(project.publicTitle, '页面标题', 80, true);
            // 只在升级旧配置时应用新默认值，之后保留管理员手动设置。
            if (saved.version === 1 && validated.cwd === 'public/RAVEN-357') validated.autoStart = true;
          }
          if (names.has(validated.name.toLowerCase())) throw new Error('项目名称重复');
          names.add(validated.name.toLowerCase());
          ids.add(project.id);
          if (validated.isDefault) defaults++;
          return { ...validated, id: project.id, createdAt: project.createdAt, updatedAt: project.updatedAt };
        });
        if (defaults > 1) throw new Error('只能配置一个默认项目');
        if (!defaults && store.projects.length) store.projects[0].isDefault = true;
        if (saved.version === 1) await store.persist(store.projects);
      } catch (error) {
        if (error.code !== 'ENOENT') throw new AppError(`项目配置读取失败或已损坏：${error.message}。原文件已保留。`, 500, 'CONFIG_CORRUPT');
        await store.persist(store.projects);
      }
      return store;
    } catch (error) {
      await store.unlock();
      throw error;
    }
  }

  constructor(dataDir) {
    this.file = join(dataDir, 'projects.json');
    this.mutex = createServer((socket) => socket.destroy());
    this.queue = Promise.resolve();
    this.projects = [];
  }

  async lock() {
    // 让操作系统独占本地 IPC 名称，不依据可复用的 PID 删除其他实例的锁。
    const directory = await realpath(dirname(this.file));
    const windows = process.platform === 'win32';
    const key = 'altare-' + hash('sha256', windows ? directory.toLowerCase() : directory).slice(0, 32);
    const path = windows ? `\\\\.\\pipe\\${key}` : process.platform === 'linux' ? `\0${key}` : `/tmp/${key}.sock`;
    try {
      this.mutex.listen({ path, exclusive: true });
      await once(this.mutex, 'listening');
    } catch (error) {
      if (error.code !== 'EADDRINUSE') throw error;
      throw new AppError('已有管理后台正在使用此数据目录', 409);
    }
  }

  async unlock() {
    if (this.mutex.listening) await new Promise((done) => this.mutex.close(done));
  }

  async persist(projects) {
    const tempFile = this.file + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(tempFile, JSON.stringify({ version: 2, projects }, null, 2) + '\n', { mode: 0o600 });
      await rename(tempFile, this.file);
    } catch (error) {
      await rm(tempFile, { force: true }).catch(() => {});
      throw new AppError(`保存项目配置失败：${error.message}`, 500, 'SAVE_FAILED');
    }
  }

  mutate(callback) {
    const operation = this.queue.catch(() => {}).then(async () => {
      const projects = structuredClone(this.projects);
      const result = callback(projects);
      if (result === false) return false; // 扫描无变化时不重写配置。
      await this.persist(projects);
      this.projects = projects;
      return structuredClone(result);
    });
    this.queue = operation;
    return operation;
  }

  async close() {
    await this.queue.catch(() => {});
    await this.unlock();
  }
}
