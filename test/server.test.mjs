import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import test from 'node:test';

test('静态服务能够提供页面和资源，并限制文件访问范围', { timeout: 15000 }, async (t) => {
  const serverFile = resolve(import.meta.dirname, '../server.mjs');
  assert.ok(existsSync(serverFile), '需要先提供 server.mjs 静态文件服务');

  const fixture = await mkdtemp(join(tmpdir(), 'jimao-server-test-'));
  let child;
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const closed = once(child, 'exit');
      child.kill();
      await closed;
    }
    assert.ok(resolve(fixture).startsWith(resolve(tmpdir()) + sep));
    await rm(fixture, { recursive: true, force: true });
  });

  await mkdir(join(fixture, 'public/guide'), { recursive: true });
  await copyFile(serverFile, join(fixture, 'server.mjs'));
  const html = '<!doctype html><title>几猫页面</title>';
  await Promise.all([
    writeFile(join(fixture, 'public/index.html'), html),
    writeFile(join(fixture, 'public/app.css'), 'body { color: red; }'),
    writeFile(join(fixture, 'public/中文.html'), html),
    writeFile(join(fixture, 'public/guide/index.html'), '<p>说明</p>'),
    writeFile(join(fixture, 'public/.env'), 'PRIVATE_VALUE=secret'),
    writeFile(join(fixture, 'secret.txt'), 'outside public'),
  ]);

  child = spawn(process.execPath, ['server.mjs'], {
    cwd: fixture,
    env: { ...process.env, PORT: '0', HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const baseUrl = await new Promise((resolveReady, reject) => {
    let output = '';
    let errors = '';
    child.stdout.on('data', (chunk) => {
      output += chunk;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (match) resolveReady(match[0]);
    });
    child.stderr.on('data', (chunk) => { errors += chunk; });
    child.once('error', reject);
    child.once('exit', (code) => reject(new Error(`服务提前退出 (${code}): ${errors}`)));
  });

  await t.test('首页和中文文件按 UTF-8 返回，支持查询参数', async () => {
    for (const path of ['/?v=1', '/index.html', '/%E4%B8%AD%E6%96%87.html']) {
      const response = await fetch(baseUrl + path);
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type'), /^text\/html; charset=utf-8$/);
      assert.equal(await response.text(), html);
    }
  });

  await t.test('HEAD 返回真实文件长度且没有正文', async () => {
    const response = await fetch(baseUrl, { method: 'HEAD' });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-length'), String(Buffer.byteLength(html)));
    assert.equal(await response.text(), '');
  });

  await t.test('样式和子目录首页可以访问', async () => {
    const css = await fetch(baseUrl + '/app.css?v=1');
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type'), /^text\/css/);
    assert.equal(await css.text(), 'body { color: red; }');
    const guide = await fetch(baseUrl + '/guide/');
    assert.equal(guide.status, 200);
    assert.equal(await guide.text(), '<p>说明</p>');
  });

  await t.test('找不到的文件返回 404，写入请求返回 405', async () => {
    assert.equal((await fetch(baseUrl + '/missing.js')).status, 404);
    const response = await fetch(baseUrl, { method: 'POST' });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'GET, HEAD');
  });

  await t.test('阻止越过 public 目录、隐藏文件和无效编码', async () => {
    for (const path of ['/%2e%2e%2fsecret.txt', '/.env', '/%2eenv']) {
      assert.equal((await fetch(baseUrl + path)).status, 403, path);
    }
    for (const path of ['/%E0%A4%A', '/%00', '/..%5csecret.txt']) {
      assert.equal((await fetch(baseUrl + path)).status, 400, path);
    }
  });
});
