import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import test from 'node:test';
import { createServer } from 'node:net';
import { ProjectManager } from '../lib/project-manager.mjs';

async function fixture(t) {
  const rootDir = await mkdtemp(join(tmpdir(), 'altare-startup-'));
  const dataDir = join(rootDir, 'data');
  let manager;
  t.after(async () => {
    await manager?.close();
    assert.ok(resolve(rootDir).startsWith(resolve(tmpdir()) + sep + 'altare-startup-'));
    await rm(rootDir, { recursive: true, force: true });
  });
  await copyFile(new URL('../server.mjs', import.meta.url), join(rootDir, 'server.mjs'));
  for (const folder of ['Hurricane-Sonic-3D', 'RAVEN-357', 'jimao']) {
    const directory = join(rootDir, 'public', folder);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'index.html'), `<title>${folder}</title>`);
  }
  await mkdir(dataDir);
  // 保留一个端口区间，避免并行 HTTP 测试的临时连接占用相邻端口。
  let port;
  for (let attempt = 0; attempt < 30; attempt++) {
    const candidate = 20000 + Math.floor(Math.random() * 10000), sockets = [];
    try {
      for (let i = 0; i < 5; i++) {
        const socket = createServer(); sockets.push(socket);
        await new Promise((done, reject) => { socket.once('error', reject); socket.listen(candidate + i, '127.0.0.1', done); });
      }
      port = candidate;
    } catch {} finally {
      await Promise.all(sockets.filter(s => s.listening).map(s => new Promise(done => s.close(done))));
    }
    if (port) break;
  }
  assert.ok(port, '需要空闲的测试端口区间');
  return {
    rootDir, dataDir,
    async open() {
      await manager?.close();
      manager = await ProjectManager.open({ rootDir, dataDir, sitePort: port, jimaoPort: port + 1 });
      return manager;
    },
  };
}

test('全新部署时所有项目默认启动，运行后新增项目立即启动而手动停止保持停止', async (t) => {
  const ctx = await fixture(t);
  const manager = await ctx.open();
  const result = await manager.startAutomatic();
  assert.equal(result.failed, 0, JSON.stringify(result.results));
  assert.equal(result.succeeded, 3);
  assert.equal(manager.defaultProject().id, 'Hurricane-Sonic-3D');
  assert.equal(manager.getProject('RAVEN-357').status, 'running');
  assert.equal(manager.getProject('jimao').status, 'running');
  const response = await fetch(`http://127.0.0.1:${manager.getProject('RAVEN-357').activePort}/`);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '<title>RAVEN-357</title>');
  await mkdir(join(ctx.rootDir, 'public', 'new-game'));
  await writeFile(join(ctx.rootDir, 'public', 'new-game', 'index.html'), '<title>新游戏</title>');
  await manager.refreshPublic();
  assert.equal(manager.getProject('new-game').status, 'running');
  await manager.action('new-game', 'stop');
  await manager.refreshPublic();
  assert.equal(manager.getProject('new-game').status, 'stopped');
  const manual = await manager.addProject({ name: '手动新增', cwd: 'public/jimao', command: 'node ../../server.mjs --game', port: portFor(manager) });
  assert.equal(manual.status, 'running');
  const off = await manager.addProject({ name: '关闭自动启动', cwd: '.', command: 'node missing.mjs', autoStart: false });
  assert.equal(off.status, 'stopped');
  const failed = await manager.addProject({ name: '无效目录', cwd: 'missing', command: 'node missing.mjs' });
  assert.equal(failed.status, 'failed');
  assert.equal(manager.getProject('jimao').status, 'running');
});
const portFor = manager => Math.max(...manager.list().map(p => p.port)) + 1;

for (const version of [1, 2]) test(`旧版 v${version} 一次性启用全部项目，随后手动关闭仍跨重启保留`, async (t) => {
  const ctx = await fixture(t);
  let manager = await ctx.open();
  await manager.close();
  const file = join(ctx.dataDir, 'projects.json');
  const saved = JSON.parse(await readFile(file, 'utf8'));
  saved.version = version;
  for (const p of saved.projects) p.autoStart = false;
  const raven = saved.projects.find(project => project.id === 'RAVEN-357');
  raven.autoStart = false;
  raven.name = '自定义 RAVEN';
  raven.port = 4321;
  await writeFile(file, JSON.stringify(saved));
  manager = await ctx.open();
  assert.ok(manager.list().every(p => p.autoStart));
  assert.equal(manager.getProject('RAVEN-357').autoStart, true);
  assert.equal(manager.getProject('RAVEN-357').name, '自定义 RAVEN');
  assert.equal(manager.getProject('RAVEN-357').port, 4321);
  await manager.updateProject('RAVEN-357', { autoStart: false });
  manager = await ctx.open();
  assert.equal(manager.getProject('RAVEN-357').autoStart, false);
  assert.equal(JSON.parse(await readFile(file, 'utf8')).version, 3);
});
