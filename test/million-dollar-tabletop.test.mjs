import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFile, cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import test from 'node:test';
import { createApplication } from '../lib/manager-app.mjs';
import { RELEASE } from '../public/million-dollar-tabletop/src/release.js';

const root = resolve(import.meta.dirname, '..');
const folder = 'million-dollar-tabletop';
async function freePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise(done => server.close(done));
  return port;
}

async function setup(t) {
  const directory = await mkdtemp(join(tmpdir(), 'altare-tabletop-'));
  const rootDir = join(directory, 'site');
  let app;
  t.after(async () => {
    await app?.close();
    assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + sep + 'altare-tabletop-'));
    await rm(directory, { recursive: true, force: true });
  });
  await mkdir(join(rootDir, 'public', 'Hurricane-Sonic-3D'), { recursive: true });
  await writeFile(join(rootDir, 'public', 'Hurricane-Sonic-3D', 'index.html'), '<title>原首页</title>');
  await copyFile(join(root, 'server.mjs'), join(rootDir, 'server.mjs'));
  await cp(join(root, 'public', folder), join(rootDir, 'public', folder), { recursive: true });
  app = await createApplication({
    rootDir, dataDir: join(directory, 'data'),
    sitePort: await freePort(), jimaoPort: await freePort(),
  });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  return { ...app, origin };
}

test('百万美金由后台发现并独立启动，默认入口进入大厅且子路径资源可用', async t => {
  const { manager, origin } = await setup(t);
  assert.equal(manager.getProject(folder).status, 'stopped');
  assert.equal(manager.getProject(folder).publicRoute, `/${folder}/`);
  assert.equal((await fetch(`${origin}/${folder}/`)).status, 503);
  await manager.action(folder, 'start');
  const page = await fetch(`${origin}/${folder}/`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /id="online-app"/);
  for (const path of ['play.html', 'index.html', 'src/online.js', 'src/online.css', 'assets/characters/thief.svg']) {
    const response = await fetch(`${origin}/${folder}/${path}`);
    assert.equal(response.status, 200, path);
  }
  assert.match(await (await fetch(`${origin}/${folder}/index.html`)).text(), /id="app"/);
  for (const path of ['server.mjs', 'server/rooms.mjs', 'package.json', '.gitignore']) {
    assert.equal((await fetch(`${origin}/${folder}/${path}`)).status, 404, path);
  }
  await manager.updateProject(folder, { isDefault: true });
  assert.match(await (await fetch(origin+'/')).text(), /Altare.*游戏大厅/);
  for (const prefix of [`/${folder}/`, `/p/${folder}/`]) {
    assert.match(await (await fetch(origin + prefix)).text(), /id="online-app"/);
    assert.equal((await fetch(origin + prefix + 'api/info')).status, 200);
    assert.equal((await fetch(origin + prefix + 'src/online.js')).status, 200);
  }
});

test('百万美金经后台代理可三人建房入座、SSE同步和开局，停止后不可访问', async t => {
  const { manager, origin } = await setup(t);
  await manager.action(folder, 'start');
  const base = `${origin}/${folder}`;
  const post = async (path, body, session, headers = {}) => {
    const response = await fetch(base + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin,
        ...(session && { Authorization: `Bearer ${session}` }), ...headers },
      body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
    });
    const data = await response.json();
    return { response, data };
  };
  const info = await fetch(base + '/api/info');
  assert.equal(info.status, 200);
  const version = await info.json();
  assert.equal(version.version, RELEASE.version);
  assert.equal(version.release, RELEASE.tag);
  const created = await post('/api/rooms', { name: '房主' });
  assert.equal(created.response.status, 201);
  const a = created.data;
  const members = [a];
  for (const name of ['朋友甲', '朋友乙']) {
    const joined = await post(`/api/rooms/${a.code}/join`, { name });
    assert.equal(joined.response.status, 201);
    members.push(joined.data);
  }
  const controller = new AbortController();
  t.after(() => controller.abort());
  const events = await fetch(`${base}/api/rooms/${a.code}/events`, {
    headers: { Authorization: `Bearer ${a.session}` }, signal: controller.signal,
  });
  assert.equal(events.status, 200);
  assert.match(events.headers.get('content-type'), /text\/event-stream/);
  const reader = events.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const next = async () => {
    while (!buffer.includes('\n\n')) {
      const chunk = await reader.read();
      assert.equal(chunk.done, false);
      buffer += decoder.decode(chunk.value, { stream: true });
    }
    const end = buffer.indexOf('\n\n');
    const frame = buffer.slice(0, end);
    buffer = buffer.slice(end + 2);
    return JSON.parse(frame.slice('data: '.length));
  };
  let snapshot = await next();
  assert.deepEqual(snapshot.members.map(member => member.name), ['房主', '朋友甲', '朋友乙']);
  for (const [index, member] of members.entries()) {
    const ready = await post(`/api/rooms/${a.code}/action`, {
      revision: snapshot.revision, requestId: `ready-${index}`, action: { type: 'READY', ready: true },
    }, member.session);
    assert.equal(ready.response.status, 200);
    snapshot = await next();
    assert.equal(snapshot.members[index].ready, true);
  }
  const started = await post(`/api/rooms/${a.code}/action`, {
    revision: snapshot.revision, requestId: 'start', action: { type: 'START', leader: 0 },
  }, a.session);
  assert.equal(started.response.status, 200);
  snapshot = await next();
  assert.equal(snapshot.game.players.length, 3);
  assert.equal(snapshot.game.slotsPerPlayer, 2);
  const blocked = await post('/api/rooms', { name: '跨站' }, null, { Origin: 'https://other.example' });
  assert.equal(blocked.response.status, 403);
  controller.abort();
  await manager.action(folder, 'stop');
  assert.equal((await fetch(base + '/')).status, 503);
  await manager.action(folder, 'start');
  assert.equal((await fetch(`${base}/api/rooms/${a.code}/state`, {
    headers: { Authorization: `Bearer ${a.session}` },
  })).status, 404);
});

test('百万美金在平台改写Host后接受浏览器同源请求，仍拒绝跨站请求', async t => {
  const { manager, origin } = await setup(t);
  await manager.action(folder, 'start');
  const request = headers => fetch(`${origin}/${folder}/api/rooms`, {
    method: 'POST', mode: 'same-origin', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ name: '线上玩家' }),
  });
  const response = await request({
    Origin: 'https://table.example', Referer: 'https://table.example/',
    'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'same-origin',
  });
  assert.equal(response.status, 201);
  const blocked = await request({
    Origin: 'https://table.example', Referer: 'https://table.example/',
    'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'cors',
    'X-Forwarded-Host': 'table.example',
  });
  assert.equal(blocked.status, 403);
});
