import { hash } from 'node:crypto';
import { lstat, open, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from './errors.mjs';
import { nextVersion, validateProject } from './project-store.mjs';

const command = 'node ../../server.mjs --game';
const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

async function readTitle(path, folder) {
  const file = await open(path, 'r');
  try {
    // 游戏可能把所有资源内嵌在 HTML 中，只读取页面头部。
    const { buffer, bytesRead } = await file.read(Buffer.alloc(65536));
    const head = buffer.toString('utf8', 0, bytesRead).replace(/<!--[\s\S]*?-->/g, '');
    const title = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(head)?.[1]
      .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, key) => entities[key])
      .replace(/[\s\0]+/g, ' ').trim();
    return (title || folder).slice(0, 80).trim();
  } finally { await file.close(); }
}

export async function scanPublic(rootDir, cache) {
  const root = join(rootDir, 'public');
  const found = new Map();
  let entries;
  try { entries = await readdir(root, { withFileTypes: true }); }
  catch (error) {
    if (error.code === 'ENOENT') return found;
    throw error;
  }
  for (const folder of entries.filter(e => e.isDirectory()).map(e => e.name).sort()) {
    if (folder.startsWith('.') || folder !== folder.trimEnd()) continue;
    const path = join(root, folder, 'index.html');
    try {
      const info = await lstat(path);
      if (!info.isFile()) continue;
      const version = `${info.mtimeMs}:${info.ctimeMs}:${info.size}`;
      const cwd = `public/${folder}`;
      const last = cache.get(cwd);
      found.set(cwd, last?.version === version ? last : { folder, version, title: await readTitle(path, folder) });
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code)) throw error;
    }
  }
  return found;
}

export function publicRoute(project) {
  if (!project.publicTitle) return null;
  const folder = project.cwd.slice('public/'.length);
  return ['admin', 'p', '_altare', 'upload'].includes(folder) ? `/p/${project.id}/` : `/${encodeURIComponent(folder)}/`;
}

function availableName(title, names) {
  let name = title;
  for (let i = 2; names.has(name.toLowerCase()); i++) {
    const suffix = ` (${i})`;
    name = title.slice(0, 80 - suffix.length) + suffix;
  }
  names.add(name.toLowerCase());
  return name;
}

// 兼容旧版单站点和两个独立的预置项目，不把手工添加的服务当成扫描结果。
export function migratePublicProjects(projects) {
  const old = projects.find(p => p.id === 'jimao' && p.cwd === '.' && p.command === 'node server.mjs');
  const legacy = new Map([['Hurricane-Sonic-3D', '飓风音速 · HURRICANE SONIC'], ['jimao', '几猫3A大作']]);
  if (old && [...legacy.values()].includes(old.name) && !projects.some(p => p.id === 'Hurricane-Sonic-3D')) {
    old.id = 'Hurricane-Sonic-3D';
    const names = new Set(projects.filter(p => p !== old).map(p => p.name.toLowerCase()));
    old.name = availableName(legacy.get(old.id), names);
    old.updatedAt = nextVersion(old);
    old.cwd = `public/${old.id}`;
    old.command = command;
    old.description = `独立 HTML 项目 · /${old.id}/`;
  }
  let changed = false;
  for (const p of projects) {
    if (!p.publicTitle && legacy.has(p.id) && p.cwd === `public/${p.id}` && p.command === command) {
      p.publicTitle = legacy.get(p.id);
      changed = true;
    }
  }
  return changed;
}

function allocatePort(preferred, ports) {
  let port = preferred;
  for (let attempt = 0; attempt <= ports.size; attempt++) {
    if (!ports.has(port)) {
      ports.add(port);
      return port;
    }
    port = port === 65535 ? 1024 : port + 1;
  }
  throw new AppError('没有可分配的项目端口');
}

export function syncPublicProjects(projects, found, { managerPort, preferredPorts }) {
  const byDir = new Map(projects.filter(p => p.publicTitle).map(p => [p.cwd, p]));
  const names = new Set(projects.map(p => p.name.toLowerCase()));
  const ports = new Set([managerPort, ...projects.map(p => p.port)]);
  const ids = new Set(projects.map(p => p.id));
  let changed = false;
  let index = 0;
  for (const [cwd, { folder, title }] of found) {
    const preferred = preferredPorts[index++] ?? preferredPorts[0];
    const current = byDir.get(cwd);
    if (current) {
      if (current.publicTitle === title) continue;
      if (current.name === current.publicTitle) {
        names.delete(current.name.toLowerCase());
        current.name = availableName(title, names);
      }
      current.publicTitle = title;
      current.updatedAt = nextVersion(current);
      changed = true;
      continue;
    }
    let id = /^[\w-]{1,100}$/.test(folder) ? folder : 'site-' + hash('sha256', folder).slice(0, 20);
    while (ids.has(id)) id += '_';
    ids.add(id);
    const port = allocatePort(preferred, ports);
    const config = validateProject({
      name: availableName(title, names), description: `独立 HTML 项目 · ${cwd}`, cwd,
      command, port, env: { HOST: '127.0.0.1' }, isDefault: !projects.length,
      autoStart: true,
    });
    const now = new Date().toISOString();
    projects.push({ ...config, id, publicTitle: title, createdAt: now, updatedAt: now });
    changed = true;
  }
  return changed;
}
