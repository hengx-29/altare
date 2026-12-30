import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import { join } from 'node:path';
import { AppError } from './errors.mjs';
import { ProjectManager } from './project-manager.mjs';

const loopback = new Set(['127.0.0.1', 'localhost', '::1', '[::1]', '::ffff:127.0.0.1']);
const assets = new Map([
  ['/admin', ['index.html', 'text/html']], ['/admin/', ['index.html', 'text/html']],
  ['/admin/app.js', ['app.js', 'text/javascript']], ['/admin/styles.css', ['styles.css', 'text/css']],
]);

export async function resolveToken(host, dataDir, configured) {
  if (configured?.trim()) return configured.trim();
  if (loopback.has(host)) return '';
  await mkdir(dataDir, { recursive: true });
  const file = join(dataDir, 'admin-token');
  try {
    await writeFile(file, randomBytes(32).toString('base64url'), { flag: 'wx', mode: 0o600 });
  } catch (error) { if (error.code !== 'EEXIST') throw error; }
  const token = (await readFile(file, 'utf8')).trim();
  if (!token) throw new Error('管理口令文件为空，请设置 ADMIN_TOKEN');
  return token;
}

function authorize(req, token) {
  const h = req.headers;
  if (!token) {
    const host = h.host?.replace(/:\d+$/, '').toLowerCase();
    if (!loopback.has(req.socket.remoteAddress) || !loopback.has(host) || h.forwarded || h['x-forwarded-for'] || h['x-forwarded-host']) {
      throw new AppError('非本机访问请设置 ADMIN_TOKEN', 403);
    }
  } else {
    const actual = Buffer.from(h.authorization ?? '');
    const expected = Buffer.from(`Bearer ${token}`);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      throw new AppError('请输入正确的管理口令', 401, 'UNAUTHORIZED');
    }
  }
  if ((h.origin && ![`https://${h.host}`, `http://${h.host}`].includes(h.origin)) ||
      (h['sec-fetch-site'] && !['same-origin', 'none'].includes(h['sec-fetch-site'])) ||
      (req.method !== 'GET' && h['x-altare'] !== 'dashboard')) {
    throw new AppError('拒绝非本站的管理请求', 403);
  }
}

function send(res, status, data, type = 'text/plain') {
  res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' });
  res.end(data);
}
const json = (res, data, status = 200) => send(res, status, JSON.stringify(data), 'application/json');

async function readBody(req) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new AppError('请提交 JSON 数据', 415);
  }
  const limit = 128 * 1024;
  if (Number(req.headers['content-length']) > limit) throw new AppError('请求超过 128 KB', 413);
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > limit) throw new AppError('请求超过 128 KB', 413);
    chunks.push(chunk);
  }
  let data;
  try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new AppError('JSON 格式不正确'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new AppError('请提交 JSON 对象');
  return data;
}

async function api(req, res, url, manager, token) {
  authorize(req, token);
  const path = url.pathname.slice('/admin/api'.length);
  const method = req.method;
  if (path === '/batch' && method === 'POST') {
    const { ids, action } = await readBody(req);
    return json(res, await manager.batch(ids, action));
  }
  const route = /^\/projects(?:\/([\w-]+)(?:\/(logs|start|stop|restart))?)?$/.exec(path);
  if (!route) throw new AppError('接口不存在', 404);
  const [, id, action] = route;
  if (!id) {
    if (method === 'GET') {
      const projects = manager.list().map(({ env, ...summary }) => summary);
      return json(res, { projects, protected: !!token });
    }
    if (method === 'POST') return json(res, { project: await manager.addProject(await readBody(req)) }, 201);
  } else if (!action) {
    if (method === 'GET') return json(res, { project: manager.getProject(id) });
    if (method === 'PUT') return json(res, { project: await manager.updateProject(id, await readBody(req)) });
    if (method === 'DELETE') return json(res, await manager.deleteProject(id));
  } else if (action === 'logs') {
    if (method === 'GET') {
      const after = Number(url.searchParams.get('after') ?? 0);
      if (!Number.isSafeInteger(after) || after < 0) throw new AppError('日志位置无效');
      return json(res, await manager.getLogs(id, after));
    }
  } else if (method === 'POST') {
    return json(res, { project: await manager.action(id, action) });
  }
  throw new AppError('不支持此请求方法', 405);
}

function forwardedHeaders(headers) {
  const copy = { ...headers };
  const extra = (headers.connection ?? '').toLowerCase().split(',').map((s) => s.trim());
  for (const name of ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', ...extra]) {
    delete copy[name];
  }
  return copy;
}

// 只转发到由此后台启动、已通过就绪检查的本机端口。运行中编辑配置不会改变目标。
async function proxy(req, res, url, manager) {
  const match = /^\/p\/([\w-]+)(\/.*)?$/.exec(url.pathname);
  let project = match ? manager.getProject(match[1]) : manager.defaultProject();
  if (match && !match[2]) {
    res.writeHead(308, { Location: `${url.pathname}/${url.search}` });
    return res.end();
  }
  if (project?.status === 'starting') project = await manager.waitForStart(project.id);
  if (project?.status !== 'running' || !project.activePort) {
    return send(res, 503, '项目暂不可用，请在 /admin 查看运行状态、端口和日志。');
  }
  const fail = () => {
    if (res.destroyed || res.writableEnded) return;
    if (res.headersSent) res.destroy();
    else send(res, 502, '无法连接项目服务，请在 /admin 查看日志。');
  };
  const upstream = httpRequest({
    hostname: '127.0.0.1', port: project.activePort, method: req.method,
    path: (match ? match[2] : url.pathname) + url.search, headers: forwardedHeaders(req.headers),
    agent: false,
  }, (response) => {
    response.on('error', fail);
    res.writeHead(response.statusCode, forwardedHeaders(response.headers));
    response.pipe(res);
  });
  upstream.on('error', fail);
  upstream.setTimeout(120000, () => upstream.destroy(new Error('项目响应超时')));
  res.on('close', () => upstream.destroy());
  req.on('error', () => upstream.destroy());
  req.pipe(upstream);
}

export async function createApplication({ rootDir, dataDir, token = '', seed = true, sitePort }) {
  const manager = await ProjectManager.open({ rootDir, dataDir, seed, sitePort });
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      if (!req.url.startsWith('/')) return send(res, 400, 'Bad Request');
      const url = new URL('http://localhost' + req.url);
      if (!/^\/admin(?:\/|$)/.test(url.pathname)) return await proxy(req, res, url, manager);
      res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'");
      res.setHeader('Referrer-Policy', 'no-referrer');
      if (url.pathname.startsWith('/admin/api/')) return await api(req, res, url, manager, token);
      const asset = assets.get(url.pathname);
      if (!asset) return send(res, 404, 'Not Found');
      if (!['GET', 'HEAD'].includes(req.method)) return send(res, 405, 'Method Not Allowed');
      const [file, type] = asset;
      return send(res, 200, await readFile(join(import.meta.dirname, '../dashboard', file)), type);
    } catch (error) {
      req.resume();
      if (res.headersSent) return res.destroy();
      if (error instanceof AppError) return json(res, { error: error.message, code: error.code }, error.status);
      console.error('请求处理失败：', error.message);
      json(res, { error: '后台处理失败，请检查服务日志' }, 500);
    }
  });
  async function close() {
    server.close();
    server.closeAllConnections();
    await manager.close();
  }
  return { server, manager, close };
}
