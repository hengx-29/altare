import { once } from 'node:events';
import { resolve } from 'node:path';
import { createApplication } from './lib/manager-app.mjs';

const rootDir = import.meta.dirname;
const dataDir = resolve(rootDir, process.env.MANAGER_DATA_DIR || 'data');
const host = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
const port = process.env.PORT ?? '3000';
let app;
function uploadCapacity(name,fallback) {
  const value=process.env[name]??String(fallback);
  if (!/^[0-9]+$/.test(value)||!Number.isSafeInteger(Number(value)*1024**2)||Number(value)<=0) throw new Error(name+' 必须是以 MiB 为单位的正整数');
  return Number(value)*1024**2;
}

async function shutdown() {
  try { await app?.close(); }
  catch (error) { console.error('关闭后台失败：', error.message); process.exitCode = 1; }
}

try {
  if (!/^\d+$/.test(port) || Number(port) > 65535) throw new Error('PORT 必须是 0 到 65535 之间的整数');
  app = await createApplication({
    rootDir, dataDir, managerPort: Number(port),
    publicOrigin: process.env.MANAGER_PUBLIC_ORIGIN,
    twoFactorSecret: process.env.MANAGER_2FA_SECRET,
    airdropOptions: {maxFileBytes:uploadCapacity('AIRDROP_MAX_FILE_MB',500),maxTotalBytes:uploadCapacity('AIRDROP_MAX_TOTAL_MB',5120)},
  });
  app.server.listen(Number(port), host);
  await once(app.server, 'listening');
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  const displayHost = host === '0.0.0.0' ? 'localhost' : host.includes(':') ? `[${host}]` : host;
  const base = `http://${displayHost}:${app.server.address().port}`;
  console.log(`默认项目：${base}/\n管理后台：${base}/admin`);
  console.log(`2FA 密钥状态：${app.secretCreated ? '首次生成' : '沿用已有'}。请持久化数据目录：${dataDir}`);
  console.log('请妥善保护启动日志，持有以下密钥即可生成管理后台的登录动态码。');
  console.log(`2FA 长期密钥（Base32）：${app.startupSecret}`);
  console.log('验证器手动添加：基于时间 / SHA-1 / 6 位 / 30 秒。登录时只输入动态码。');
  const { results } = await app.manager.startAutomatic();
  for (const result of results) {
    if (result.ok) console.log(`已启动：${result.project.name}`);
    else console.error(`启动失败 [${result.id}]：${result.error}`);
  }
} catch (error) {
  console.error('后台启动失败：', error.message);
  process.exitCode = 1;
  await shutdown();
}
