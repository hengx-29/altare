import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import test from 'node:test';
import { openAdminAuth } from '../lib/admin-auth.mjs';
import { createApplication } from '../lib/manager-app.mjs';

const testSecret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
async function fixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'altare-otp-'));
  t.after(async () => {
    assert.ok(resolve(dataDir).startsWith(resolve(tmpdir()) + sep + 'altare-otp-'));
    await rm(dataDir, { recursive: true, force: true });
  });
  return { dataDir, file: join(dataDir, 'admin-totp.json') };
}

test('动态码符合 RFC 6238 附录 B 的 SHA-1 向量，支持前导零和 2038 年之后的时间', async (t) => {
  const { dataDir, file } = await fixture(t);
  await writeFile(file, JSON.stringify({ secret: testSecret, lastStep: -1 }));
  let time;
  const auth = await openAdminAuth(dataDir, () => time);
  for (const [seconds, code] of [
    [59, '287082'], [1111111109, '081804'], [1111111111, '050471'],
    [1234567890, '005924'], [2000000000, '279037'], [20000000000, '353130'],
  ]) {
    time = seconds * 1000;
    assert.ok(await auth.login(code));
  }
});

test('仅容许前后各 30 秒的时差，并发或重启后不能复用同一动态码', async (t) => {
  const { dataDir, file } = await fixture(t);
  await writeFile(file, JSON.stringify({ secret: testSecret, lastStep: -1 }));
  let time = 90000;
  const auth = await openAdminAuth(dataDir, () => time);
  await assert.rejects(auth.login('287082'), /动态码/);
  time = 60000;
  const attempts = await Promise.allSettled([auth.login('287082'), auth.login('287082')]);
  assert.equal(attempts.filter((r) => r.status === 'fulfilled').length, 1);
  const again = await openAdminAuth(dataDir, () => time);
  await assert.rejects(again.login('287082'), /动态码/);
  time = 1111111109000 - 30000;
  assert.ok(await again.login('081804'));
});

test('密钥文件损坏时停止初始化，不泄露原文件内容，不重新生成密钥', async (t) => {
  const { dataDir, file } = await fixture(t);
  const broken = `{"secret":"${testSecret}"`;
  await writeFile(file, broken);
  await assert.rejects(openAdminAuth(dataDir), (e) => /2FA 密钥文件损坏/.test(e.message) && !e.message.includes(testSecret));
  assert.equal(await readFile(file, 'utf8'), broken);
});

test('控制台登录立即持久保存，重启后沿用原来的 72 小时到期时间', async (t) => {
  const { dataDir, file } = await fixture(t);
  await writeFile(file, JSON.stringify({ secret: testSecret, lastStep: -1 }));
  let time = 59000;
  const first = await openAdminAuth(dataDir, () => time);
  const token = await first.login('287082', true);
  // 不调用 close，模拟进程在响应登录成功后退出。
  const second = await openAdminAuth(dataDir, () => time);
  assert.equal(second.requireSession(undefined, token), token);
  const saved = await readFile(file, 'utf8');
  assert.ok(!saved.includes(token), '数据文件不保存可直接使用的会话令牌');
  await first.close();
  await second.close();
  time += 259200000 - 1;
  const third = await openAdminAuth(dataDir, () => time);
  assert.equal(third.isSessionValid(token), true);
  time++;
  assert.throws(() => third.requireSession(undefined, token), { status: 401 });
  await third.close();
  const expired = await openAdminAuth(dataDir, () => time);
  assert.equal(expired.isSessionValid(token), false);
  await expired.close();
});

test('多个浏览器各自保留会话，退出的会话在重启后也不能恢复', async (t) => {
  const { dataDir, file } = await fixture(t);
  await writeFile(file, JSON.stringify({ secret: testSecret, lastStep: -1 }));
  let time = 1111111109000;
  const auth = await openAdminAuth(dataDir, () => time);
  const first = await auth.login('081804', true);
  time = 1111111111000;
  const second = await auth.login('050471', true);
  await auth.logout(first);
  await auth.close();
  const again = await openAdminAuth(dataDir, () => time);
  assert.equal(again.isSessionValid(first), false);
  assert.equal(again.isSessionValid(second), true);
  await again.close();
});

test('Bearer API 会话仍为 8 小时且不跨重启保存', async (t) => {
  const { dataDir, file } = await fixture(t);
  await writeFile(file, JSON.stringify({ secret: testSecret, lastStep: -1 }));
  let time = 59000;
  const auth = await openAdminAuth(dataDir, () => time);
  const token = await auth.login('287082');
  time += 28800000 - 1;
  assert.equal(auth.isSessionValid(token), true);
  const again = await openAdminAuth(dataDir, () => time);
  assert.equal(again.isSessionValid(token), false);
  time++;
  assert.equal(auth.isSessionValid(token), false);
  await auth.close();
  await again.close();
});

test('固定 2FA 环境密钥后，重新部署清空数据也可继续使用未满 72 小时的浏览器会话', async (t) => {
  const first = await fixture(t);
  const deployed = await fixture(t);
  let time = 59000;
  const auth = await openAdminAuth(first.dataDir, () => time, testSecret);
  assert.equal(auth.secret, testSecret);
  const token = await auth.login('287082', true);
  await auth.close();
  time += 3600000;
  const again = await openAdminAuth(deployed.dataDir, () => time, testSecret);
  assert.equal(again.secret, testSecret);
  assert.equal(again.isSessionValid(token), true);
  assert.equal(again.isSessionValid(token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A')), false);
  const different = await fixture(t);
  const other = await openAdminAuth(different.dataDir, () => time);
  assert.equal(other.isSessionValid(token), false);
  time = 59000 + 259200000;
  assert.equal(again.isSessionValid(token), false);
  await again.close();
  await other.close();
});

test('公开站点目录及其子目录不能用作后台数据目录', async (t) => {
  const { dataDir: rootDir } = await fixture(t);
  for (const dataDir of [join(rootDir, 'public'), join(rootDir, 'public', 'data')]) {
    await assert.rejects(async () => {
      const app = await createApplication({ rootDir, dataDir });
      await app.close();
    }, /MANAGER_DATA_DIR.*public/);
    for (const file of ['admin-totp.json', 'projects.json']) {
      await assert.rejects(readFile(join(dataDir, file)), { code: 'ENOENT' });
    }
  }
});

async function captureStartup(dataDir) {
  const child = spawn(process.execPath, ['manager.mjs'], {
    cwd: resolve(import.meta.dirname, '..'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, HOST: '127.0.0.1', PORT: '0', MANAGER_DATA_DIR: dataDir, ADMIN_TOKEN: 'legacy-test-value' },
  });
  let output = '';
  child.stdout.setEncoding('utf8');
  try {
    return await new Promise((done, reject) => {
      child.once('error', reject);
      child.once('exit', () => reject(new Error('没有输出启动密钥')));
      const timer = setTimeout(() => reject(new Error('等待启动密钥超时')), 5000);
      child.once('exit', () => clearTimeout(timer));
      child.stdout.on('data', (chunk) => {
        output += chunk;
        const key = output.match(/2FA 长期密钥（Base32）：([A-Z2-7]{32})/);
        if (key) {
          clearTimeout(timer);
          if (output.includes('legacy-test-value')) return reject(new Error('旧口令不应出现在日志中'));
          const status = output.match(/2FA 密钥状态：(首次生成|沿用已有)/)?.[1];
          done({ secret: key[1], status });
        }
      });
    });
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const ended = once(child, 'exit');
      child.kill();
      await ended;
    }
  }
}

test('启动日志每次输出同一把 2FA 长期密钥；独立数据目录使用各自的密钥', async (t) => {
  const { dataDir, file } = await fixture(t);
  await writeFile(join(dataDir, 'projects.json'), JSON.stringify({ version: 1, projects: [] }));
  const first = await captureStartup(dataDir);
  const saved = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(first.status, '首次生成');
  assert.ok(first.secret === saved.secret);
  const second = await captureStartup(dataDir);
  assert.equal(second.status, '沿用已有');
  assert.ok(second.secret === first.secret);
  const other = await fixture(t);
  await openAdminAuth(other.dataDir);
  assert.ok(JSON.parse(await readFile(other.file, 'utf8')).secret !== first.secret);
});
