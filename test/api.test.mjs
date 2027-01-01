import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import test from 'node:test';
import { createApplication } from '../lib/manager-app.mjs';

const rootDir = resolve(import.meta.dirname, '..');
const api = '/admin/api';
// RFC 6238 附录 B 的公开 SHA-1 测试数据。59 秒时 8 位码为 94287082。
const testKey = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
async function freePort() {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise((done) => socket.close(done));
  return port;
}

async function setup(t, options = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'altare-http-'));
  let app;
  t.after(async () => {
    await app?.close();
    assert.ok(resolve(dataDir).startsWith(resolve(tmpdir()) + sep));
    await rm(dataDir, { recursive: true, force: true });
  });
  await writeFile(join(dataDir, 'admin-totp.json'), JSON.stringify({ secret: testKey, lastStep: -1 }));
  let clock = 59000;
  // 只装入本用例需要的目录，避免本地新增项目改变测试的首项和项目数。
  const appRoot = join(dataDir, 'fixture');
  const publicDir = join(appRoot, 'public');
  await mkdir(publicDir, { recursive: true });
  await copyFile(join(rootDir, 'server.mjs'), join(appRoot, 'server.mjs'));
  if (options.fixture) await options.fixture(publicDir);
  else {
    for (const folder of ['Hurricane-Sonic-3D', 'jimao']) {
      await mkdir(join(publicDir, folder));
      await copyFile(join(rootDir, 'public', folder, 'index.html'), join(publicDir, folder, 'index.html'));
    }
  }
  const appOptions = {
    rootDir: appRoot, dataDir, sitePort: await freePort(), jimaoPort: await freePort(), now: () => clock, publicOrigin: options.publicOrigin,
    twoFactorSecret: options.twoFactorSecret,
  };
  app = await createApplication(appOptions);
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const url = `http://127.0.0.1:${app.server.address().port}`;
  let token;
  const call = (path, method = 'GET', body, headers) => fetch(url + api + path, {
    method, mode: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Altare': 'dashboard',
      ...(token && { Authorization: `Bearer ${token}` }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!options.anonymous) {
    const login = await call('/login', 'POST', { code: '287082' });
    assert.equal(login.status, 200);
    token = (await login.json()).token;
  }
  return { ...app, url, call, dataDir, publicDir, advance(ms) { clock += ms; },
    async restart(clearData = false) {
      const port = app.server.address().port;
      await app.close();
      if (clearData) {
        for (const file of ['admin-totp.json', 'projects.json']) await rm(join(dataDir, file));
      }
      app = await createApplication(appOptions);
      app.server.listen(port, '127.0.0.1');
      await once(app.server, 'listening');
    },
  };
}

test('控制台扫描 public 一级目录，新增自动启动且手动停止后不能访问', async (t) => {
  const { manager, url, call, publicDir: dir } = await setup(t, { fixture: async (root) => {
    await writeFile(join(root, 'index.html'), '不单独计数');
    await mkdir(join(root, 'assets', 'nested'), { recursive: true });
    await writeFile(join(root, 'assets', 'nested', 'index.html'), '不递归');
    await mkdir(join(root, 'demo'));
    await writeFile(join(root, 'demo', 'index.html'), '没有标题');
  } });
  const list = async () => (await (await call('/projects')).json()).projects;
  assert.deepEqual(manager.list().map(p => p.name), ['demo']);
  assert.equal((await manager.startAutomatic()).succeeded, 1);
  const folder = '新项目 v1.0';
  const route = `/${encodeURIComponent(folder)}/`;
  const html = '<TITLE> 新项目 &amp; 示例 </TITLE>';
  await mkdir(join(dir, folder));
  await writeFile(join(dir, folder, 'index.html'), html);
  await writeFile(join(dir, folder, 'asset.txt'), 'hello');
  const [projects, same] = await Promise.all([list(), list()]);
  assert.deepEqual(same, projects);
  assert.equal(projects.length, 2);
  const project = projects[1];
  assert.equal(project.name, '新项目 & 示例');
  assert.equal(project.publicRoute, route);
  assert.equal(project.status, 'running');
  assert.notEqual(project.port, projects[0].port);
  assert.equal((await fetch(url + route)).status, 200);
  const path = `/projects/${project.id}`;
  assert.equal((await call(path + '/start', 'POST', {})).status, 200);
  assert.equal(await (await fetch(url + route)).text(), html);
  assert.equal(await (await fetch(url + route + 'asset.txt?v=1')).text(), 'hello');
  assert.equal((await call(path + '/stop', 'POST', {})).status, 200);
  assert.equal((await list())[1].status, 'stopped');
  for (const prefix of [route, `/p/${project.id}/`]) assert.equal((await fetch(url + prefix)).status, 503);
  assert.equal((await call(path + '/start', 'POST', {})).status, 200);
  await rm(join(dir, folder, 'index.html'));
  assert.deepEqual((await list()).map(p => p.name), ['demo']);
  assert.equal((await fetch(url + route)).status, 404);
  assert.equal((await fetch(url + `/p/${project.id}/`)).status, 404);
  await writeFile(join(dir, folder, 'index.html'), '<title>更新后的标题</title>');
  const restored = (await list())[1];
  assert.equal(restored.name, '更新后的标题');
  assert.equal(restored.status, 'running');
  assert.equal(restored.port, project.port);
});

test('大厅不随默认项目切换或停止，游戏独立启停且管理台保持可用', async (t) => {
  const { manager, url, call } = await setup(t);
  const start = manager.startAutomatic();
  const home = await readFile(join(rootDir, 'public/Hurricane-Sonic-3D/index.html'));
  const cats = await readFile(join(rootDir, 'public/jimao/index.html'));
  assert.ok(home.includes('<title>飓风音速 · HURRICANE SONIC</title>'));
  assert.ok(cats.includes('<title>几猫3A大作</title>'));
  async function checkPage(path, expected) {
    const response = await fetch(url + path);
    assert.equal(response.status, 200, path);
    assert.ok(Buffer.from(await response.arrayBuffer()).equals(expected), path);
  }
  const hub = await readFile(join(rootDir,'hub/index.html'));
  await checkPage('/?from=test', hub);
  assert.equal((await start).succeeded, 2);
  await checkPage('/Hurricane-Sonic-3D/', home);
  await checkPage('/p/Hurricane-Sonic-3D/', home);
  await checkPage('/jimao/', cats);
  await checkPage('/p/jimao/', cats);
  assert.equal((await fetch(url + '/p/unknown/')).status, 404);
  assert.equal((await fetch(url + '/admin/data/projects.json')).status, 404);
  const admin = await fetch(url + '/admin');
  const html = await admin.text();
  assert.match(html, /项目管理/);
  assert.match(html, /autocomplete="one-time-code"/);
  assert.doesNotMatch(html, /TOTP|ADMIN_TOKEN|admin-token|长期密钥|绑定验证器|启动日志/);
  for (const file of ['app.js', 'styles.css']) assert.equal((await fetch(url + '/admin/' + file)).status, 200);
  const { projects } = await (await call('/projects')).json();
  assert.deepEqual(projects.map(p => [p.id, p.name, p.isDefault, p.status]), [
    ['Hurricane-Sonic-3D', '飓风音速 · HURRICANE SONIC', true, 'running'],
    ['jimao', '几猫3A大作', false, 'running'],
  ]);
  assert.notEqual(projects[0].port, projects[1].port);
  assert.equal((await call('/projects/jimao/start', 'POST', {})).status, 200);
  await checkPage('/jimao/', cats);
  await checkPage('/p/jimao/index.html?from=test', cats);
  const redirect = await fetch(url + '/jimao?a=1', { redirect: 'manual' });
  assert.equal(redirect.headers.get('location'), '/jimao/?a=1');
  assert.equal((await fetch(url + '/p/Hurricane-Sonic-3D/jimao/index.html')).status, 404);
  const head = await fetch(url + '/p/jimao/', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(Number(head.headers.get('content-length')), cats.length);
  await checkPage('/', hub);
  assert.equal((await call('/projects/jimao', 'PUT', { isDefault: true })).status, 200);
  await checkPage('/', hub);
  await checkPage('/Hurricane-Sonic-3D/', home);
  assert.equal((await call('/projects/jimao/stop', 'POST', {})).status, 200);
  await checkPage('/', hub);
  assert.equal((await fetch(url + '/jimao/')).status, 503);
  await checkPage('/p/Hurricane-Sonic-3D/', home);
  assert.equal((await fetch(url + '/admin')).status, 200);
});

test('匿名大厅目录动态更新且不泄漏管理配置，停止游戏不被目录自动重启',async t=>{
  const {manager,url,publicDir}=await setup(t,{anonymous:true});
  await manager.startAutomatic();
  const list=async()=>{const r=await fetch(url+'/_altare/games.json');assert.equal(r.status,200);return(await r.json()).games;};
  let games=await list();assert.equal(games.length,2);
  assert.deepEqual(Object.keys(games[0]).sort(),['id','name','description','href','status','art'].sort());
  assert.doesNotMatch(JSON.stringify(games),/command|cwd|activePort|startedAt|TOKEN/);
  assert.equal((await fetch(url+'/admin/api/projects')).status,401);
  manager.scanOptions.preferredPorts.push(await freePort());
  await mkdir(join(publicDir,'new-game'));await writeFile(join(publicDir,'new-game','index.html'),'<title>新增游戏</title>');
  games=await list();const game=games.find(g=>g.name==='新增游戏');assert.ok(game);assert.equal(game.status,'running');
  await manager.action(game.id,'stop');assert.equal((await list()).find(g=>g.id===game.id).status,'stopped');
  assert.equal((await fetch(url+game.href)).status,503);
  await rm(join(publicDir,'new-game','index.html'));assert.equal((await list()).length,2);
  assert.equal((await fetch(url+'/_altare/games.json',{method:'POST'})).status,405);
  assert.equal((await fetch(url+'/_altare/http.mjs')).status,404);
  for(const path of ['/unknown-game/','/unknown-game','/unknown-game/index.html','/unknown-game/api/info','/api/info','/favicon.ico']) {
    assert.equal((await fetch(url+path)).status,404,path);
    assert.equal((await fetch(url+path,{method:'POST',body:'ignored'})).status,404,path);
  }
  const head=await fetch(url+'/',{method:'HEAD'});assert.equal(head.status,200);assert.equal(await head.text(),'');
});

test('移除文件空投后页面和接口均不可用，管理登录与历史文件保持独立',async t=>{
  const {url,call,dataDir,restart}=await setup(t,{anonymous:true});
  const legacy=join(dataDir,'airdrop');await mkdir(join(legacy,'incoming'),{recursive:true});
  await writeFile(join(legacy,'index.json'),'{legacy-unread');
  await writeFile(join(legacy,'incoming','keep.part'),'historical upload');
  await restart();
  for(const path of ['/upload','/upload/','/upload/app.js','/upload/styles.css','/upload/api/state','/upload/api/files/00000000-0000-0000-0000-000000000000']){
    const response=await fetch(url+path);assert.equal(response.status,404,path);assert.equal(response.headers.get('set-cookie'),null);
  }
  for(const [path,method] of [['boxes','POST'],['join','POST'],['logout','POST'],['files?name=test','POST'],['box','DELETE']]){
    const response=await fetch(url+'/upload/api/'+path,{method,headers:{'Content-Type':'application/json','X-Altare':'airdrop'},body:method==='POST'?'{}':undefined});
    assert.equal(response.status,404,path);assert.equal(response.headers.get('set-cookie'),null);
  }
  assert.equal((await call('/projects')).status,401);
  assert.equal(await readFile(join(legacy,'index.json'),'utf8'),'{legacy-unread');
  assert.equal(await readFile(join(legacy,'incoming','keep.part'),'utf8'),'historical upload');
  const home=await(await fetch(url+'/')).text();assert.doesNotMatch(home,/href=["']\/upload(?:["'/])/);
});

test('后台样式和脚本各自按文件内容生成版本号，换码不改变资源地址', async (t) => {
  const { url, advance } = await setup(t, { anonymous: true });
  const html = await (await fetch(url + '/admin')).text();
  advance(30000);
  const next = await (await fetch(url + '/admin/')).text();
  for (const [file, attr, type] of [['styles.css', 'href', 'text/css'], ['app.js', 'src', 'text/javascript']]) {
    const bytes = await readFile(join(rootDir, 'dashboard', file));
    const path = `/admin/${file}?v=${hash('sha256', bytes).slice(0, 16)}`;
    for (const page of [html, next]) assert.ok(page.includes(`${attr}="${path}"`), `未引用 ${path}`);
    const response = await fetch(url + path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type').split(';')[0], type);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
  }
});

test('登录页仅提供验证码输入和服务器换码时间，不显示绑定说明和控制台内容', async (t) => {
  const { url, advance } = await setup(t, { anonymous: true });
  for (const [path, time] of [['/admin', 59000], ['/admin/', 60000]]) {
    const response = await fetch(url + path);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const html = await response.text();
    const form = html.match(/<form id="auth"[\s\S]*?<\/form>/)?.[0] ?? '';
    assert.ok(form.includes('novalidate') && !form.includes('method="dialog"'));
    assert.match(form, /id="sign-in"[^>]*type="submit"/);
    assert.match(form, /role="timer"/);
    assert.ok(form.includes(`data-server-time="${time}"`) && form.includes('data-period="30000"'));
    assert.doesNotMatch(form, /<details|<summary|绑定|密钥|日志|SHA-1|placeholder=/);
    assert.ok(html.includes('id="workspace" hidden') && !html.includes(testKey));
    advance(1000);
  }
});

test('受保护的管理接口拒绝未登录、跨站、非 JSON 和无效参数', async (t) => {
  const { url, call } = await setup(t);
  assert.equal((await fetch(url + api + '/projects')).status, 401);
  assert.equal((await call('/projects', 'GET', undefined, { Authorization: 'Bearer invalid' })).status, 401);
  assert.equal((await call('/projects')).status, 200);
  assert.equal((await call('/projects', 'POST', {}, { Origin: 'https://other.example' })).status, 403);
  assert.equal((await call('/projects', 'POST', {}, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await call('/projects', 'POST', { name: 'x'.repeat(140000) })).status, 413);
  assert.equal((await call('/projects', 'POST', { name: 'x', port: -1 })).status, 400);
  assert.equal((await call('/projects/missing')).status, 404);
  assert.equal((await call('/projects/jimao/logs?after=-1')).status, 400);
});

test('代理改写 Host 时，浏览器同源登录、读取项目和退出正常，跨站请求仍被拒绝', async (t) => {
  const { call, url } = await setup(t, { anonymous: true });
  const origin = 'https://console.example.org';
  const headers = { Origin: origin, Referer: origin + '/', 'Sec-Fetch-Site': 'same-origin' };
  const login = (overrides = {}) => call('/login', 'POST', { code: '287082' }, { ...headers, ...overrides });
  for (const overrides of [
    { 'Sec-Fetch-Site': 'same-site' }, { 'Sec-Fetch-Site': 'cross-site' },
    { 'Sec-Fetch-Site': 'none' }, { 'X-Altare': '' }, { Referer: 'https://other.example/' },
    { Origin: 'null', Referer: 'null/' }, { Origin: 'http://other.example', Referer: 'http://other.example/' },
  ]) assert.equal((await login(overrides)).status, 403);
  const forwarded = { Origin: origin, 'X-Forwarded-Host': 'console.example.org' };
  assert.equal((await call('/login', 'POST', { code: '287082' }, forwarded)).status, 403);
  const wrongMode = await fetch(url + api + '/login', {
    method: 'POST', headers: { ...headers, 'X-Altare': 'dashboard', 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: '287082' }),
  });
  assert.equal(wrongMode.status, 403);
  const response = await login();
  assert.equal(response.status, 200);
  const session = { ...headers, Authorization: 'Bearer ' + (await response.json()).token };
  assert.equal((await call('/projects', 'GET', undefined, session)).status, 200);
  assert.equal((await call('/logout', 'POST', {}, session)).status, 200);
});

test('指定公网来源时只接受精确匹配的 HTTPS 来源，不依赖代理转发浏览器标记', async (t) => {
  const origin = 'https://console.example.org:8443';
  const { call, url } = await setup(t, { anonymous: true, publicOrigin: origin + '/' });
  for (const other of [url, 'https://console.example.org', 'https://other.example', 'null']) {
    const headers = { Origin: other, Referer: other + '/', 'Sec-Fetch-Site': 'same-origin' };
    assert.equal((await call('/login', 'POST', { code: '287082' }, headers)).status, 403);
  }
  const cross = { Origin: origin, 'Sec-Fetch-Site': 'cross-site' };
  assert.equal((await call('/login', 'POST', { code: '287082' }, cross)).status, 403);
  assert.equal((await call('/login', 'POST', { code: '287082' })).status, 403);
  const login = await call('/login', 'POST', { code: '287082' }, { Origin: origin });
  assert.equal(login.status, 200);
  const session = { Authorization: 'Bearer ' + (await login.json()).token };
  assert.equal((await call('/projects', 'GET', undefined, session)).status, 200);
});

test('拒绝将非 HTTPS、通配符或带路径的地址配置为后台公网来源', async () => {
  for (const publicOrigin of ['http://console.example.org', 'https://*.example.org', 'https://example.org/admin', 'null']) {
    await assert.rejects(createApplication({ rootDir, publicOrigin }), /MANAGER_PUBLIC_ORIGIN/);
  }
});

test('本机和反向代理均要求动态码登录，长期密钥不能直接作为口令', async (t) => {
  const { call, url } = await setup(t, { anonymous: true });
  assert.equal((await call('/projects')).status, 401);
  assert.equal((await call('/projects', 'GET', undefined, { Authorization: `Bearer ${testKey}` })).status, 401);
  assert.equal((await call('/projects/jimao/logs')).status, 401);
  assert.equal((await call('/projects/jimao/start', 'POST', {})).status, 401);
  assert.equal((await call('/login', 'POST', { code: '287082' }, { Origin: 'https://other.example' })).status, 403);
  assert.equal((await call('/login', 'POST', { code: '287082' }, { 'X-Altare': '' })).status, 403);
  assert.equal((await call('/login', 'POST', { code: testKey })).status, 400);
  assert.equal((await call('/login', 'POST', { code: 287082 })).status, 400);
  const login = await call('/login', 'POST', { code: '287082' }, { 'X-Forwarded-For': '192.0.2.2' });
  assert.equal(login.status, 200);
  assert.equal(login.headers.get('cache-control'), 'no-store');
  const result = await login.json();
  assert.match(result.token, /^[a-zA-Z0-9_-]{43}$/);
  const headers = { Authorization: `Bearer ${result.token}` };
  for (const path of ['/admin', '/admin/app.js', '/admin/api/projects', '/admin/api/projects/jimao/logs']) {
    const text = await (await fetch(url + path, { headers })).text();
    assert.ok(!text.includes(testKey));
  }
  assert.equal((await call('/projects', 'GET', undefined, headers)).status, 200);
  assert.equal((await call('/logout', 'POST', {}, headers)).status, 200);
  assert.equal((await call('/projects', 'GET', undefined, headers)).status, 401);
  assert.equal((await call('/login', 'POST', { code: '287082' })).status, 401);
});

test('控制台 Cookie 固定有效 72 小时，刷新不会续期，过期后恢复验证页', async (t) => {
  const { call, url, advance } = await setup(t, { anonymous: true });
  const login = await call('/login', 'POST', { code: '287082', session: 'cookie' });
  assert.equal(login.status, 200);
  assert.deepEqual(await login.json(), { ok: true });
  const cookie = login.headers.get('set-cookie');
  assert.match(cookie, /^altare_session=v1\.[0-9]+\.[\w-]{43}\.[\w-]{43};/);
  for (const flag of ['HttpOnly', 'SameSite=Strict', 'Path=/admin', 'Max-Age=259200']) {
    assert.ok(cookie.split('; ').includes(flag), flag);
  }
  const headers = { Cookie: cookie.split(';')[0] };
  const page = async () => (await fetch(url + '/admin', { headers })).text();
  const read = () => call('/projects', 'GET', undefined, headers);
  advance(72 * 3600000 - 1);
  const html = await page();
  assert.match(html, /<section id="login"[^>]* hidden/);
  assert.ok(!html.includes(headers.Cookie.split('=')[1]));
  const list = await read();
  assert.equal(list.status, 200);
  assert.equal(list.headers.get('set-cookie'), null);
  assert.equal((await call('/projects', 'GET', undefined, { ...headers, 'X-Altare': '' })).status, 401);
  assert.equal((await call('/projects', 'GET', undefined, { ...headers, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  advance(1);
  assert.equal((await read()).status, 401);
  assert.doesNotMatch(await page(), /<section id="login"[^>]* hidden/);
});

test('HTTPS 控制台使用 Secure Cookie，退出后即使重新带上旧 Cookie 也不能访问', async (t) => {
  const origin = 'https://console.example.org';
  const { call } = await setup(t, { anonymous: true, publicOrigin: origin });
  const login = await call('/login', 'POST', { code: '287082', session: 'cookie' }, { Origin: origin });
  const cookie = login.headers.get('set-cookie');
  assert.match(cookie, /; Secure/);
  const headers = { Origin: origin, Cookie: cookie.split(';')[0] };
  assert.equal((await call('/projects', 'GET', undefined, headers)).status, 200);
  const logout = await call('/logout', 'POST', {}, headers);
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await call('/projects', 'GET', undefined, headers)).status, 401);
});

for (const origin of [undefined, 'https://console.example.org']) {
  test((origin ? '线上 HTTPS' : '本地 HTTP') + '：部署清空数据后直接进入后台，原 72 小时到期仍需验证', async (t) => {
    const { call, url, advance, restart } = await setup(t, {
      anonymous: true, publicOrigin: origin, twoFactorSecret: testKey,
    });
    const source = origin ? { Origin: origin } : {};
    const login = await call('/login', 'POST', { code: '287082', session: 'cookie' }, source);
    assert.equal(login.status, 200);
    const headers = { ...source, Cookie: login.headers.get('set-cookie').split(';')[0] };
    advance(3600000);
    await restart(true);
    assert.equal((await call('/projects', 'GET', undefined, headers)).status, 200);
    const page = await fetch(url + '/admin', { headers });
    assert.match(await page.text(), /<section id="login"[^>]* hidden/);
    assert.equal(page.headers.get('set-cookie'), null);
    advance(255600000);
    assert.equal((await call('/projects', 'GET', undefined, headers)).status, 401);
    assert.doesNotMatch(await (await fetch(url + '/admin', { headers })).text(), /<section id="login"[^>]* hidden/);
  });
}

test('退出后重启后台也不接受原浏览器 Cookie', async (t) => {
  const { call, restart } = await setup(t, { anonymous: true });
  const login = await call('/login', 'POST', { code: '287082', session: 'cookie' });
  const headers = { Cookie: login.headers.get('set-cookie').split(';')[0] };
  assert.equal((await call('/logout', 'POST', {}, headers)).status, 200);
  await restart();
  assert.equal((await call('/projects', 'GET', undefined, headers)).status, 401);
});

test('连续输错动态码后暂时限流，已有会话与首页不受影响', async (t) => {
  const { call, advance } = await setup(t);
  for (let i = 0; i < 5; i++) assert.equal((await call('/login', 'POST', { code: '000000' })).status, 401);
  const limited = await call('/login', 'POST', { code: '000000' });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('retry-after'), '60');
  assert.equal((await call('/projects')).status, 200);
  advance(61000);
  assert.equal((await call('/login', 'POST', { code: '000000' })).status, 401);
  advance(8 * 3600000);
  assert.equal((await call('/projects')).status, 401);
});

test('本机管理也拒绝无自定义请求头的写入及不支持的方法', async (t) => {
  const { call } = await setup(t);
  assert.equal((await call('/projects/jimao', 'DELETE', undefined, { 'X-Altare': '' })).status, 403);
  assert.equal((await call('/projects', 'PUT', {})).status, 405);
});

test('HTTP 增删改查、默认项目切换、批量失败隔离、代理请求和增量日志', async (t) => {
  const { call, url, dataDir } = await setup(t);
  await writeFile(join(dataDir, 'echo.mjs'), `
    import { createServer } from 'node:http';
    console.log('echo ready');
    createServer(async (req, res) => {
      if (req.url === '/cookies') {
        res.setHeader('Set-Cookie', ['altare_session=project; Path=/admin', 'theme=dark']);
        return res.end(req.headers.cookie);
      }
      let body = '';
      for await (const chunk of req) body += chunk;
      res.end(req.url + ':' + body);
    }).listen(Number(process.env.PORT), '127.0.0.1');
  `);
  const config = { name: '回显', cwd: dataDir, command: 'node echo.mjs', port: await freePort(), env: { TEST: 'yes' } };
  const added = await call('/projects', 'POST', config);
  assert.equal(added.status, 201);
  const { project } = await added.json();
  const path = '/projects/' + project.id;
  assert.deepEqual((await (await call(path)).json()).project.env, config.env);
  assert.equal((await call('/projects', 'POST', config)).status, 409);
  assert.equal((await call(path, 'PUT', { isDefault: true })).status, 200);
  const batch = await (await call('/batch', 'POST', { ids: [project.id, 'missing'], action: 'start' })).json();
  assert.equal(batch.succeeded, 1);
  assert.equal(batch.failed, 1);
  assert.match(batch.results[1].error, /不存在/);
  for (const prefix of ['/p/' + project.id]) {
    const result = await fetch(url + prefix + '/a?q=1', { method: 'POST', body: 'test' });
    assert.equal(await result.text(), '/a?q=1:test');
  }
  for(const unknown of ['/a','/unknown','/unknown/index.html','/unknown/api/info']) assert.equal((await fetch(url+unknown)).status,404,unknown);
  const cookies = await fetch(url + '/p/' + project.id + '/cookies', { headers: { Cookie: 'theme=light; altare_session=example' } });
  assert.equal(await cookies.text(), 'theme=light');
  assert.deepEqual(cookies.headers.getSetCookie(), ['theme=dark']);
  const logs = await (await call(path + '/logs')).json();
  assert.ok(logs.entries.some((e) => e.message.includes('echo ready')));
  assert.equal((await (await call(path + '/logs?after=' + logs.cursor)).json()).entries.length, 0);
  assert.equal((await call(path + '/restart', 'POST', {})).status, 200);
  assert.equal((await call(path, 'DELETE')).status, 200);
  const { projects } = await (await call('/projects')).json();
  assert.equal(projects.length, 2);
  assert.equal(projects[0].isDefault, true);
});
