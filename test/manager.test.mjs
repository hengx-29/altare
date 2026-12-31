import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { portReady } from '../lib/process-tools.mjs';

async function freePort() {
  const server = createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const port = server.address().port;
  await new Promise((done) => server.close(done));
  return port;
}

async function eventually(predicate) {
  for (let attempt = 0; attempt < 60; attempt++) {
    if (await predicate()) return;
    await delay(100);
  }
  assert.fail('状态未在预期时间内更新');
}

test('多项目管理器', { timeout: 60000 }, async (t) => {
  const { ProjectManager } = await import('../lib/project-manager.mjs');

  async function setup(context) {
    const rootDir = await mkdtemp(join(tmpdir(), 'altare-manager-test-'));
    const dataDir = join(rootDir, 'data');
    await writeFile(join(rootDir, 'service.mjs'), `
      import { createServer } from 'node:http';
      console.log('fixture stdout 中文');
      console.error('fixture stderr');
      if (process.env.FAIL) { console.error('Missing startup dependency'); process.exit(2); }
      if (process.env.IDLE) { setInterval(() => {}, 1000); }
      else {
        createServer((req, res) => res.end('hello ' + (process.env.TEST_VALUE || 'world')))
          .listen(Number(process.env.PORT), '127.0.0.1', () => console.log('ready'));
      }
      if (process.env.CRASH) setTimeout(() => { console.error('fixture crash'); process.exit(7); }, 1400);
    `);
    await writeFile(join(rootDir, 'parent.mjs'), `
      import { spawn } from 'node:child_process';
      spawn(process.execPath, ['service.mjs'], { stdio: 'inherit' });
      setInterval(() => {}, 1000);
    `);
    let manager = await ProjectManager.open({ rootDir, dataDir, seed: false });
    context.after(async () => {
      await manager.close();
      assert.ok(resolve(rootDir).startsWith(resolve(tmpdir()) + sep));
      await rm(rootDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    });
    return {
      rootDir, dataDir,
      get manager() { return manager; },
      async reopen(seed = false) { await manager.close(); manager = await ProjectManager.open({ rootDir, dataDir, seed }); },
      async add(name, overrides = {}) {
        return manager.addProject({ name, cwd: '.', command: `"${process.execPath}" service.mjs`, port: await freePort(), ...overrides });
      },
    };
  }

  await t.test('两版单项目配置均升级为独立游戏，保留已有配置、避免端口冲突且不重复添加', async (context) => {
    for (const name of ['几猫3A大作', '飓风音速 · HURRICANE SONIC']) {
      const ctx = await setup(context);
      await ctx.manager.close();
      for (const [folder, title] of [['Hurricane-Sonic-3D', '飓风音速 · HURRICANE SONIC'], ['jimao', '几猫3A大作']]) {
        const dir = join(ctx.rootDir, 'public', folder);
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, 'index.html'), `<title>${title}</title>`);
      }
      const saved = join(ctx.dataDir, 'projects.json');
      const old = { id: 'jimao', name, cwd: '.', command: 'node server.mjs', port: 3210, isDefault: true };
      const other = { id: 'docs', name: '文档', cwd: 'docs', command: 'npm start', port: 3002 };
      await writeFile(saved, JSON.stringify({ version: 1, projects: [old, other] }));
      await ctx.reopen(true);
      const current = ctx.manager.defaultProject();
      assert.equal(current.id, 'Hurricane-Sonic-3D');
      assert.equal(current.port, old.port);
      assert.equal(current.cwd, 'public/Hurricane-Sonic-3D');
      assert.equal(ctx.manager.getProject('jimao').cwd, 'public/jimao');
      assert.equal(ctx.manager.getProject('docs').port, 3002);
      assert.equal(new Set(ctx.manager.list().map(p => p.port)).size, 3);
      assert.equal(JSON.parse(await readFile(saved, 'utf8')).projects.length, 3);
      await ctx.manager.updateProject(current.id, { name: '我的首页' });
      await ctx.reopen(true);
      assert.equal(ctx.manager.list().length, 3);
      assert.equal(ctx.manager.defaultProject().name, '我的首页');
      await rm(join(ctx.rootDir, 'public/jimao/index.html'));
      await ctx.reopen(true);
      assert.equal(ctx.manager.list().length, 2);
    }
  });

  await t.test('目录扫描保留手动项目、已编辑的设置，隐藏缺失项目，不重复注册同名页面', async (context) => {
    const ctx = await setup(context);
    const manual = await ctx.add('手动项目', { port: 3001 });
    for (const name of ['admin', 'sample', 'p']) {
      const dir = join(ctx.rootDir, 'public', name);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'index.html'), '<title>示例</title>');
    }
    await ctx.reopen(true);
    const all = ctx.manager.list();
    assert.equal(all.length, 4);
    assert.equal(new Set(all.map(p => p.name)).size, 4);
    assert.equal(new Set(all.map(p => p.port)).size, 4);
    assert.equal(ctx.manager.getProject('admin').publicRoute, '/p/admin/');
    assert.equal(ctx.manager.getProject('p').publicRoute, '/p/p/');
    const entry = join(ctx.rootDir, 'public/sample/index.html');
    await ctx.manager.updateProject('sample', { name: '定制名称', port: 4150, autoStart: true });
    await rm(entry);
    await ctx.manager.refreshPublic();
    assert.equal(ctx.manager.list().length, 3);
    assert.throws(() => ctx.manager.getProject('sample'), /不存在/);
    assert.equal(ctx.manager.defaultProject().id, manual.id);
    await ctx.reopen(true);
    await writeFile(entry, '<title>页面标题已改变</title>');
    await ctx.manager.refreshPublic();
    const restored = ctx.manager.getProject('sample');
    assert.equal(restored.name, '定制名称');
    assert.equal(restored.port, 4150);
    assert.equal(restored.autoStart, true);
    assert.equal(restored.status, 'stopped');
    assert.equal(ctx.manager.list().length, 4);
  });

  await t.test('并发新增、编辑、删除可持久保存且默认项目唯一', async (context) => {
    const ctx = await setup(context);
    const projects = await Promise.all(['甲', '乙', '丙'].map((name) => ctx.add(name)));
    assert.equal(ctx.manager.list().length, 3);
    await ctx.manager.updateProject(projects[1].id, { description: '保存后的配置', isDefault: true, autoStart: true });
    await ctx.manager.deleteProject(projects[2].id);
    await ctx.reopen();
    assert.equal(ctx.manager.list().length, 2);
    assert.equal(ctx.manager.getProject(projects[1].id).description, '保存后的配置');
    assert.equal(ctx.manager.list().filter((p) => p.isDefault).length, 1);
    assert.equal(ctx.manager.defaultProject().id, projects[1].id);
    await assert.rejects(ctx.add('乙'), /名称/);
    assert.equal(JSON.parse(await readFile(join(ctx.dataDir, 'projects.json'), 'utf8')).projects.length, 2);
  });

  await t.test('重新启动后台时一定执行默认项目，同时仅启动勾选的其他项目', async (context) => {
    const ctx = await setup(context);
    const old = await ctx.add('原默认项目', { autoStart: false });
    const main = await ctx.add('首页', { isDefault: true });
    await ctx.add('同时启动', { autoStart: true });
    await ctx.reopen();
    const result = await ctx.manager.startAutomatic();
    assert.equal(result.succeeded, 2);
    assert.equal(ctx.manager.getProject(old.id).status, 'stopped');
    assert.equal(ctx.manager.getProject(main.id).status, 'running');
    await assert.rejects(ctx.manager.updateProject(main.id, { isDefault: false }), /默认项目/);
  });

  await t.test('异常退出遗留旧 PID 时，两个后台竞争同一数据目录也只有一个能写入', async (context) => {
    const ctx = await setup(context);
    await ctx.manager.close();
    await writeFile(join(ctx.dataDir, '.manager.lock'), JSON.stringify({ pid: process.pid, token: 'old' }));
    const open = () => ProjectManager.open({ rootDir: ctx.rootDir, dataDir: ctx.dataDir, seed: false });
    const attempts = await Promise.allSettled([open(), open()]);
    const owners = attempts.filter((r) => r.status === 'fulfilled');
    try {
      assert.equal(owners.length, 1);
      await assert.rejects(open(), /正在使用/);
    } finally { await Promise.all(owners.map((r) => r.value.close())); }
  });

  await t.test('拒绝用旧页面的数据覆盖刚保存的项目配置', async (context) => {
    const ctx = await setup(context);
    const initial = await ctx.add('并发配置');
    await ctx.manager.updateProject(initial.id, { ...initial, command: 'new command' });
    await assert.rejects(ctx.manager.updateProject(initial.id, { ...initial, description: '旧表单' }), /重新打开/);
    assert.equal(ctx.manager.getProject(initial.id).command, 'new command');
  });

  await t.test('启动脚本非正常退出时回收留在同一进程组的服务', async (context) => {
    const ctx = await setup(context);
    await writeFile(join(ctx.rootDir, 'wrapper.mjs'), `
      import { spawn } from 'node:child_process';
      spawn(process.execPath, ['-e', 'require("node:http").createServer((q,s)=>s.end()).listen(+process.env.PORT,"127.0.0.1");setTimeout(()=>process.exit(),5000)'], { stdio: 'ignore' }).unref();
      setTimeout(() => process.exit(7), 1300);
    `);
    const p = await ctx.add('派生服务', { command: 'node wrapper.mjs' });
    await ctx.manager.action(p.id, 'start');
    await eventually(() => ctx.manager.getProject(p.id).status === 'failed');
    await assert.rejects(fetch(`http://127.0.0.1:${p.port}`));
  });

  await t.test('Windows 终端意外关闭后台时不遗留占用端口的子服务', { skip: process.platform !== 'win32' }, async (context) => {
    const ctx = await setup(context);
    const p = await ctx.add('被托管的服务', { command: 'node bounded.mjs' });
    await writeFile(join(ctx.rootDir, 'bounded.mjs'), "import './service.mjs'; setTimeout(() => process.exit(), 7000);");
    await ctx.manager.close();
    const source = `
      import { ProjectManager } from './lib/project-manager.mjs';
      const manager = await ProjectManager.open(${JSON.stringify({ rootDir: ctx.rootDir, dataDir: ctx.dataDir })});
      await manager.startAutomatic();
      console.log('ready');
    `;
    const owner = spawn(process.execPath, ['--input-type=module', '-e', source], {
      cwd: resolve(import.meta.dirname, '..'), stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
    });
    try {
      await once(owner.stdout, 'data', { signal: AbortSignal.timeout(5000) });
      assert.ok(await portReady(p.port));
    } finally {
      if (owner.exitCode === null) { const exit = once(owner, 'exit'); owner.kill(); await exit; }
    }
    for (let i = 0; i < 30 && await portReady(p.port); i++) await delay(100);
    assert.equal(await portReady(p.port), false);
  });

  await t.test('真实进程支持启动、环境变量、重启、停止和日志恢复', async (context) => {
    const ctx = await setup(context);
    const project = await ctx.add('服务', { env: { TEST_VALUE: 'configured' } });
    const running = await ctx.manager.action(project.id, 'start');
    assert.equal(running.status, 'running');
    assert.equal(await (await fetch(`http://127.0.0.1:${project.port}`)).text(), 'hello configured');
    const restarted = await ctx.manager.action(project.id, 'restart');
    assert.equal(restarted.status, 'running');
    assert.notEqual(restarted.pid, running.pid);
    await ctx.manager.action(project.id, 'stop');
    assert.equal(ctx.manager.getProject(project.id).status, 'stopped');
    await assert.rejects(fetch(`http://127.0.0.1:${project.port}`));
    const logs = await ctx.manager.getLogs(project.id);
    assert.ok(logs.entries.some((entry) => entry.stream === 'stdout' && entry.message.includes('中文')));
    assert.ok(logs.entries.some((entry) => entry.stream === 'stderr'));
    await ctx.reopen();
    assert.ok((await ctx.manager.getLogs(project.id)).entries.some((entry) => entry.message.includes('中文')));
    assert.equal(ctx.manager.getProject(project.id).status, 'stopped');
  });

  await t.test('部分启动失败不影响其他项目，批量结果包含失败原因', async (context) => {
    const ctx = await setup(context);
    const good = await ctx.add('正常');
    const bad = await ctx.add('错误', { env: { FAIL: '1' } });
    const result = await ctx.manager.batch([good.id, bad.id], 'start');
    assert.equal(result.succeeded, 1);
    assert.equal(result.failed, 1);
    assert.match(result.results.find((entry) => !entry.ok).error, /Missing startup dependency/);
    assert.equal(ctx.manager.getProject(good.id).status, 'running');
    assert.equal(ctx.manager.getProject(bad.id).status, 'failed');
    assert.equal((await fetch(`http://127.0.0.1:${good.port}`)).status, 200);
    const stopped = await ctx.manager.batch([good.id, 'not-found'], 'stop');
    assert.equal(stopped.succeeded, 1);
    assert.equal(stopped.failed, 1);
  });

  await t.test('同一项目的重叠操作拒绝执行，不产生重复进程', async (context) => {
    const ctx = await setup(context);
    const project = await ctx.add('并发');
    const first = ctx.manager.action(project.id, 'start');
    await assert.rejects(ctx.manager.action(project.id, 'start'), /正在|操作/);
    const running = await first;
    assert.equal((await ctx.manager.action(project.id, 'start')).pid, running.pid);
  });

  await t.test('端口占用、目录缺失和启动超时有明确原因', async (context) => {
    const ctx = await setup(context);
    const occupied = createServer();
    await new Promise((done) => occupied.listen(0, '127.0.0.1', done));
    context.after(() => new Promise((done) => occupied.close(done)));
    const busy = await ctx.add('占用', { port: occupied.address().port });
    await assert.rejects(ctx.manager.action(busy.id, 'start'), /端口.*占用/);
    const missing = await ctx.add('缺失目录', { cwd: './does-not-exist' });
    await assert.rejects(ctx.manager.action(missing.id, 'start'), /目录.*不存在/);
    const idle = await ctx.add('超时', { env: { IDLE: '1' }, startupTimeoutMs: 1000 });
    await assert.rejects(ctx.manager.action(idle.id, 'start'), /启动超时/);
    assert.equal(ctx.manager.getProject(idle.id).pid, null);
  });

  await t.test('项目异常退出后更新失败状态，后台仍可管理其他项目', async (context) => {
    const ctx = await setup(context);
    const project = await ctx.add('异常', { env: { CRASH: '1' } });
    await ctx.manager.action(project.id, 'start');
    await eventually(() => ctx.manager.getProject(project.id).status === 'failed');
    assert.match(ctx.manager.getProject(project.id).lastError, /7|fixture crash/);
    const other = await ctx.add('其他');
    assert.equal((await ctx.manager.action(other.id, 'start')).status, 'running');
  });

  await t.test('运行中修改提示重启，删除会停止完整子进程树且保留项目文件', async (context) => {
    const ctx = await setup(context);
    const project = await ctx.add('父子进程', { command: `"${process.execPath}" parent.mjs` });
    await ctx.manager.action(project.id, 'start');
    const edited = await ctx.manager.updateProject(project.id, { env: { TEST_VALUE: 'new' } });
    assert.equal(edited.needsRestart, true);
    await ctx.manager.deleteProject(project.id);
    await assert.rejects(fetch(`http://127.0.0.1:${project.port}`));
    assert.equal(ctx.manager.list().length, 0);
    assert.ok(existsSync(join(ctx.rootDir, 'service.mjs')));
  });

  await t.test('损坏配置报错而不会覆盖原文件', async (context) => {
    const ctx = await setup(context);
    await ctx.manager.close();
    await mkdir(ctx.dataDir, { recursive: true });
    await writeFile(join(ctx.dataDir, 'projects.json'), '{broken json');
    await assert.rejects(ProjectManager.open({ rootDir: ctx.rootDir, dataDir: ctx.dataDir, seed: false }), /配置.*损坏|配置.*读取/);
    assert.equal(await readFile(join(ctx.dataDir, 'projects.json'), 'utf8'), '{broken json');
  });
});
