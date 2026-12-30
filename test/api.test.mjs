import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import test from 'node:test';
import { createApplication, resolveToken } from '../lib/manager-app.mjs';

const rootDir = resolve(import.meta.dirname, '..');
const api = '/admin/api';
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
  app = await createApplication({ rootDir, dataDir, sitePort: await freePort(), ...options });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const url = `http://127.0.0.1:${app.server.address().port}`;
  const call = (path, method = 'GET', body, headers) => fetch(url + api + path, {
    method, headers: { 'Content-Type': 'application/json', 'X-Altare': 'dashboard',
      ...(options.token && { Authorization: `Bearer ${options.token}` }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { ...app, url, call, dataDir };
}

test('原站点继续作为首页，管理台、资源和接口使用独立路径', async (t) => {
  const { manager, url, call } = await setup(t);
  const start = manager.startAutomatic();
  const page = await fetch(url + '/?from=test');
  assert.equal(page.status, 200);
  assert.equal(await page.text(), await readFile(join(rootDir, 'public/index.html'), 'utf8'));
  assert.equal((await start).succeeded, 1);
  const head = await fetch(url + '/p/jimao/', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.ok(+head.headers.get('content-length') > 1000000);
  assert.equal((await fetch(url + '/p/unknown/')).status, 404);
  assert.equal((await fetch(url + '/admin/data/projects.json')).status, 404);
  const admin = await fetch(url + '/admin');
  assert.match(await admin.text(), /项目管理/);
  for (const file of ['app.js', 'styles.css']) assert.equal((await fetch(url + '/admin/' + file)).status, 200);
  const { projects } = await (await call('/projects')).json();
  assert.equal(projects[0].status, 'running');
  assert.ok(projects[0].isDefault);
  assert.equal((await call('/projects/jimao/stop', 'POST', {})).status, 200);
  assert.equal((await fetch(url)).status, 503);
  assert.equal((await fetch(url + '/admin')).status, 200);
});

test('远程访问要求管理口令，拒绝跨站、非 JSON 和无效参数', async (t) => {
  const { url, call, dataDir } = await setup(t, { token: 'test-only-key' });
  assert.equal((await fetch(url + api + '/projects')).status, 401);
  assert.equal((await call('/projects', 'GET', undefined, { Authorization: 'Bearer invalid' })).status, 401);
  assert.equal((await call('/projects')).status, 200);
  assert.equal((await call('/projects', 'POST', {}, { Origin: 'https://other.example' })).status, 403);
  assert.equal((await call('/projects', 'POST', {}, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await call('/projects', 'POST', { name: 'x'.repeat(140000) })).status, 413);
  assert.equal((await call('/projects', 'POST', { name: 'x', port: -1 })).status, 400);
  assert.equal((await call('/projects/missing')).status, 404);
  assert.equal((await call('/projects/jimao/logs?after=-1')).status, 400);
  assert.equal(await resolveToken('127.0.0.1', dataDir, ''), '');
  assert.equal(await resolveToken('0.0.0.0', dataDir, 'given'), 'given');
  const generated = await resolveToken('0.0.0.0', dataDir, '');
  assert.ok(generated.length >= 32);
  assert.equal(await resolveToken('0.0.0.0', dataDir, ''), generated);
});

test('本机管理也拒绝无自定义请求头的写入及代理转发', async (t) => {
  const { call } = await setup(t);
  assert.equal((await call('/projects/jimao', 'DELETE', undefined, { 'X-Altare': '' })).status, 403);
  assert.equal((await call('/projects', 'GET', undefined, { 'X-Forwarded-For': '192.0.2.2' })).status, 403);
  assert.equal((await call('/projects', 'PUT', {})).status, 405);
});

test('HTTP 增删改查、默认项目切换、批量失败隔离、代理请求和增量日志', async (t) => {
  const { call, url, dataDir } = await setup(t);
  await writeFile(join(dataDir, 'echo.mjs'), `
    import { createServer } from 'node:http';
    console.log('echo ready');
    createServer(async (req, res) => {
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
  for (const prefix of ['', '/p/' + project.id]) {
    const result = await fetch(url + prefix + '/a?q=1', { method: 'POST', body: 'test' });
    assert.equal(await result.text(), '/a?q=1:test');
  }
  const logs = await (await call(path + '/logs')).json();
  assert.ok(logs.entries.some((e) => e.message.includes('echo ready')));
  assert.equal((await (await call(path + '/logs?after=' + logs.cursor)).json()).entries.length, 0);
  assert.equal((await call(path + '/restart', 'POST', {})).status, 200);
  assert.equal((await call(path, 'DELETE')).status, 200);
  const { projects } = await (await call('/projects')).json();
  assert.equal(projects.length, 1);
  assert.equal(projects[0].isDefault, true);
});
