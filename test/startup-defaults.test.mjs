import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import test from 'node:test';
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
  return {
    rootDir, dataDir,
    async open() {
      await manager?.close();
      manager = await ProjectManager.open({ rootDir, dataDir });
      return manager;
    },
  };
}

test('全新部署时 RAVEN-357 随默认首页启动，其他项目仍可按需启动', async (t) => {
  const ctx = await fixture(t);
  const manager = await ctx.open();
  const result = await manager.startAutomatic();
  assert.equal(result.failed, 0);
  assert.equal(result.succeeded, 2);
  assert.equal(manager.defaultProject().id, 'Hurricane-Sonic-3D');
  assert.equal(manager.getProject('RAVEN-357').status, 'running');
  assert.equal(manager.getProject('jimao').status, 'stopped');
  const response = await fetch(`http://127.0.0.1:${manager.getProject('RAVEN-357').activePort}/`);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '<title>RAVEN-357</title>');
});

test('已有部署一次性启用 RAVEN-357 自动启动，随后手动关闭仍能跨重启保留', async (t) => {
  const ctx = await fixture(t);
  let manager = await ctx.open();
  await manager.close();
  const file = join(ctx.dataDir, 'projects.json');
  const saved = JSON.parse(await readFile(file, 'utf8'));
  saved.version = 1;
  const raven = saved.projects.find(project => project.id === 'RAVEN-357');
  raven.autoStart = false;
  raven.name = '自定义 RAVEN';
  raven.port = 4321;
  await writeFile(file, JSON.stringify(saved));
  manager = await ctx.open();
  assert.equal(manager.getProject('RAVEN-357').autoStart, true);
  assert.equal(manager.getProject('RAVEN-357').name, '自定义 RAVEN');
  assert.equal(manager.getProject('RAVEN-357').port, 4321);
  await manager.updateProject('RAVEN-357', { autoStart: false });
  manager = await ctx.open();
  assert.equal(manager.getProject('RAVEN-357').autoStart, false);
});
