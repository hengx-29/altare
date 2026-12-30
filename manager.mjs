import { once } from 'node:events';
import { join, resolve } from 'node:path';
import { createApplication, resolveToken } from './lib/manager-app.mjs';

const rootDir = import.meta.dirname;
const dataDir = resolve(rootDir, process.env.MANAGER_DATA_DIR || 'data');
const host = process.env.HOST || (process.env.PORT ? '0.0.0.0' : '127.0.0.1');
const port = process.env.PORT ?? '3000';
let app;

async function shutdown() {
  try { await app?.close(); }
  catch (error) { console.error('关闭后台失败：', error.message); process.exitCode = 1; }
}

try {
  if (!/^\d+$/.test(port) || Number(port) > 65535) throw new Error('PORT 必须是 0 到 65535 之间的整数');
  const token = await resolveToken(host, dataDir, process.env.ADMIN_TOKEN);
  app = await createApplication({ rootDir, dataDir, token, sitePort: Number(port) === 3001 ? 3002 : 3001 });
  app.server.listen(Number(port), host);
  await once(app.server, 'listening');
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  const displayHost = host === '0.0.0.0' ? 'localhost' : host.includes(':') ? `[${host}]` : host;
  const base = `http://${displayHost}:${app.server.address().port}`;
  console.log(`默认项目：${base}/\n管理后台：${base}/admin`);
  if (token) console.log(process.env.ADMIN_TOKEN?.trim() ? '后台已启用 ADMIN_TOKEN 登录' : `请从服务器文件读取管理口令：${join(dataDir, 'admin-token')}`);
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
