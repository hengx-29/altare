import { hash } from 'node:crypto';
import { mkdir, readFile, realpath } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import { isAbsolute, join, relative, sep } from 'node:path';
import { DASHBOARD_SESSION_SECONDS, openAdminAuth, OTP_PERIOD_MS } from './admin-auth.mjs';
import { AppError } from './errors.mjs';
import { ProjectManager } from './project-manager.mjs';
import { serveHub } from '../hub/http.mjs';
import { openAirdrop } from '../upload/http.mjs';

const assets = new Map([
  ['/admin', ['index.html', 'text/html']], ['/admin/', ['index.html', 'text/html']],
  ['/admin/app.js', ['app.js', 'text/javascript']], ['/admin/styles.css', ['styles.css', 'text/css']],
]);

const readDashboardFile = (file) => readFile(join(import.meta.dirname, '../dashboard', file));

async function renderDashboard(now, signedIn) {
  // 线上代理可能缓存静态资源。按文件内容分别更新地址，不受换码时间影响。
  const [html, css, js] = await Promise.all(['index.html', 'styles.css', 'app.js'].map(readDashboardFile));
  return html.toString('utf8')
    .replace('{{loginVisibility}}', signedIn ? ' hidden' : '')
    .replace('{{cssVersion}}', hash('sha256', css).slice(0, 16))
    .replace('{{jsVersion}}', hash('sha256', js).slice(0, 16))
    .replace('{{serverTime}}', String(now()))
    .replace('{{period}}', String(OTP_PERIOD_MS));
}

function parsePublicOrigin(value) {
  if (value === undefined) return;
  const url = URL.parse(value);
  if (!url || !/^https:\/\/[^/?#@*\\\s]+\/?$/i.test(value) || url.hostname.includes('*')) {
    throw new Error('MANAGER_PUBLIC_ORIGIN 必须是完整的 HTTPS 来源，例如 https://console.example.org，不能包含路径或通配符');
  }
  return url.origin;
}

function checkOrigin(req, publicOrigin) {
  const h = req.headers;
  const site = h['sec-fetch-site'];
  if (site && !['same-origin', 'none'].includes(site)) {
    throw new AppError('拒绝非本站的管理请求', 403);
  }
  if (req.method !== 'GET' && h['x-altare'] !== 'dashboard') {
    throw new AppError('管理请求缺少必要标记，请检查代理是否保留 X-Altare 请求头。', 403);
  }
  const { origin, host } = h;
  if (origin === undefined && (req.method === 'GET' || !publicOrigin)) return;
  if (publicOrigin) {
    if (origin === publicOrigin) return;
  } else {
    if (origin === 'https://' + host || origin === 'http://' + host) return;
    // 代理可能把 Host 改写为内部地址。只认可浏览器明确限定同源的 HTTPS 请求，
    // 并核对仅含来源的 Referer，不根据 X-Forwarded-Host 放行。
    if (site === 'same-origin' && h['sec-fetch-mode'] === 'same-origin' && h['x-altare'] === 'dashboard' &&
        origin.startsWith('https://') && URL.parse(origin)?.origin === origin && h.referer === origin + '/') return;
  }
  throw new AppError('管理页面来源不匹配，请检查代理域名或 MANAGER_PUBLIC_ORIGIN 配置。', 403);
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

function dashboardCookie(req) {
  return /(?:^|;\s*)altare_session=([\w.-]{1,150})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1];
}

function setDashboardCookie(req, res, token) {
  // 反向代理可能已终止 TLS，使用通过 checkOrigin 校验的浏览器来源。
  const secure = req.socket.encrypted || req.headers.origin?.startsWith('https://');
  const age = token ? DASHBOARD_SESSION_SECONDS : 0;
  res.setHeader('Set-Cookie', `altare_session=${token}; Path=/admin; Max-Age=${age}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`);
}

async function api(req, res, url, manager, auth) {
  const path = url.pathname.slice('/admin/api'.length);
  const method = req.method;
  if (path === '/login' && method === 'POST') {
    const { code, session } = await readBody(req);
    const dashboard = session === 'cookie';
    const token = await auth.login(code, dashboard);
    if (!dashboard) return json(res, { token });
    await auth.logout(dashboardCookie(req));
    setDashboardCookie(req, res, token);
    return json(res, { ok: true });
  }
  const cookie = req.headers['x-altare'] === 'dashboard' ? dashboardCookie(req) : undefined;
  const session = auth.requireSession(req.headers.authorization, cookie);
  if (path === '/logout' && method === 'POST') {
    await auth.logout(session);
    if (session === cookie) setDashboardCookie(req, res, '');
    return json(res, { ok: true });
  }
  if (path === '/batch' && method === 'POST') {
    const { ids, action } = await readBody(req);
    return json(res, await manager.batch(ids, action));
  }
  const route = /^\/projects(?:\/([\w-]+)(?:\/(logs|start|stop|restart))?)?$/.exec(path);
  if (!route) throw new AppError('接口不存在', 404);
  const [, id, action] = route;
  if (!id) {
    if (method === 'GET') {
      await manager.refreshPublic();
      const projects = manager.list().map(({ env, ...summary }) => summary);
      return json(res, { projects });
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
  // 管理会话不转发给子项目，也不允许其响应覆盖管理 Cookie。
  const projectCookie = value => !/^\s*altare_session\s*=/.test(value);
  if (copy.cookie) {
    copy.cookie = copy.cookie.split(/;\s*/).filter(projectCookie).join('; ');
    if (!copy.cookie) delete copy.cookie;
  }
  if (copy['set-cookie']) {
    copy['set-cookie'] = copy['set-cookie'].filter(projectCookie);
    if (!copy['set-cookie'].length) delete copy['set-cookie'];
  }
  return copy;
}

// 只转发到由此后台启动、已通过就绪检查的本机端口。运行中编辑配置不会改变目标。
async function proxy(req, res, url, manager) {
  const byId = /^\/p\/([\w-]+)(\/.*)?$/.exec(url.pathname);
  const byFolder = /^\/([^/]+)(\/.*)?$/.exec(url.pathname);
  let project;
  if (byId) project = manager.getProject(byId[1]);
  else if (byFolder) {
    let folder;
    try { folder = decodeURIComponent(byFolder[1]); }
    catch { return send(res, 400, 'Bad Request'); }
    project = manager.projectAtFolder(folder);
  }
  const match = project && (byId || byFolder);
  if (!project) return send(res,404,'Not Found');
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

// 在创建项目配置和长期密钥之前，检查真实路径（包括指向 public 的目录链接）。
async function checkDataDir(rootDir, dataDir) {
  await mkdir(dataDir, { recursive: true });
  let publicDir;
  try { publicDir = await realpath(join(rootDir, 'public')); }
  catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  const path = relative(publicDir, await realpath(dataDir));
  if (!isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)) {
    throw new Error('MANAGER_DATA_DIR 不能位于公开站点 public 目录中，请选择独立的持久化目录');
  }
}

export async function createApplication({ rootDir, dataDir, seed = true, sitePort, jimaoPort, managerPort, now = Date.now, publicOrigin, twoFactorSecret, airdropOptions }) {
  const allowedOrigin = parsePublicOrigin(publicOrigin);
  await checkDataDir(rootDir, dataDir);
  const manager = await ProjectManager.open({ rootDir, dataDir, seed, sitePort, jimaoPort, managerPort });
  let auth;
  try { auth = await openAdminAuth(dataDir, now, twoFactorSecret); }
  catch (error) { await manager.close(); throw error; }
  let airdrop;
  try { airdrop = await openAirdrop({dataDir,now,publicOrigin:allowedOrigin,options:airdropOptions}); }
  catch (error) { await auth.close(); await manager.close(); throw error; }
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      if (!req.url.startsWith('/')) return send(res, 400, 'Bad Request');
      const url = new URL('http://localhost' + req.url);
      if (await airdrop.handle(req,res,url)) return;
      if (await serveHub(req,res,url,{rootDir,manager})) return;
      if (!/^\/admin(?:\/|$)/.test(url.pathname)) return await proxy(req, res, url, manager);
      res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'");
      res.setHeader('Referrer-Policy', 'no-referrer');
      if (url.pathname.startsWith('/admin/api/')) {
        checkOrigin(req, allowedOrigin);
        return await api(req, res, url, manager, auth);
      }
      const asset = assets.get(url.pathname);
      if (!asset) return send(res, 404, 'Not Found');
      if (!['GET', 'HEAD'].includes(req.method)) return send(res, 405, 'Method Not Allowed');
      const [file, type] = asset;
      const body = file === 'index.html' ? await renderDashboard(now, auth.isSessionValid(dashboardCookie(req))) : await readDashboardFile(file);
      return send(res, 200, body, type);
    } catch (error) {
      req.resume();
      if (res.headersSent) return res.destroy();
      if (error instanceof AppError) {
        if (error.retryAfter) res.setHeader('Retry-After', error.retryAfter);
        return json(res, { error: error.message, code: error.code }, error.status);
      }
      console.error('请求处理失败：', error.message);
      json(res, { error: '后台处理失败，请检查服务日志' }, 500);
    }
  });
  async function close() {
    server.close();
    server.closeAllConnections();
    await airdrop.close();
    await auth.close();
    await manager.close();
  }
  return { server, manager, close, startupSecret: auth.secret, secretCreated: auth.secretCreated };
}
