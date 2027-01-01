import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';

const publicRoot = await realpath(resolve(import.meta.dirname, 'public'));
// 后台按游戏目录独立启动；单独运行 server.mjs 时仍提供整个 public 目录。
const publicDir = process.argv[2] === '--game' ? await realpath(process.cwd()) : publicRoot;
if (process.argv[2] === '--game' && dirname(publicDir) !== publicRoot) {
  throw new Error('游戏工作目录必须是 public 下的独立子目录');
}
const host = process.env.HOST ?? '0.0.0.0';
const portValue = process.env.PORT ?? '3000';
const port = Number(portValue);
if (!/^\d+$/.test(portValue) || !Number.isInteger(port) || port > 65535) {
  throw new Error('PORT 必须是 0 到 65535 之间的整数');
}

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

function sendText(response, status, message) {
  response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end(message);
}

function isInsidePublic(filePath) {
  const pathFromRoot = relative(publicDir, filePath);
  return pathFromRoot !== '..' && !pathFromRoot.startsWith('..' + sep) && !isAbsolute(pathFromRoot);
}

const server = createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  if (publicDir===publicRoot && /^\/upload(?:\/|$)/.test(new URL(request.url,'http://localhost').pathname)) {
    if (!['GET','HEAD'].includes(request.method)) return sendText(response,405,'Method Not Allowed');
    if (!['/upload','/upload/'].includes(new URL(request.url,'http://localhost').pathname)) return sendText(response,404,'Not Found');
    return sendText(response,200,'文件空投需要主服务。请在仓库根目录使用 npm start 启动，再访问 /upload。');
  }
  const publicAlias = publicDir===publicRoot && request.url.startsWith('/_altare/public/');
  if (publicDir===publicRoot && !publicAlias && request.url.startsWith('/_altare/')) {
    try {
      const {serveHub}=await import('./hub/http.mjs');
      if(await serveHub(request,response,new URL(request.url,'http://localhost'),{rootDir:import.meta.dirname,includeHome:false}))return;
    } catch(error) {console.error('读取大厅失败:',error.message);return sendText(response,500,'大厅暂不可用');}
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('Allow', 'GET, HEAD');
    return sendText(response, 405, 'Method Not Allowed');
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (publicAlias) pathname = pathname.slice('/_altare/public'.length);
    if (/[\0\\:*?"<>|]/.test(pathname)) throw new Error('Invalid path');
  } catch {
    return sendText(response, 400, 'Bad Request');
  }

  if (pathname.split('/').some((segment) => segment.startsWith('.'))) {
    return sendText(response, 403, 'Forbidden');
  }

  const candidate = resolve(publicDir, '.' + pathname + (pathname.endsWith('/') ? 'index.html' : ''));
  if (!isInsidePublic(candidate)) return sendText(response, 403, 'Forbidden');

  try {
    // realpath 同时防止通过符号链接访问 public 目录之外的文件。
    const filePath = await realpath(candidate);
    if (!isInsidePublic(filePath)) return sendText(response, 403, 'Forbidden');
    const fileInfo = await stat(filePath);
    if (!fileInfo.isFile()) return sendText(response, 404, 'Not Found');

    response.writeHead(200, {
      'Content-Type': contentTypes[extname(filePath).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': fileInfo.size,
      'Cache-Control': 'no-cache',
    });
    if (request.method === 'HEAD') return response.end();
    await pipeline(createReadStream(filePath), response);
  } catch (error) {
    if (response.headersSent) return response.destroy();
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return sendText(response, 404, 'Not Found');
    if (error.code === 'EACCES' || error.code === 'EPERM') return sendText(response, 403, 'Forbidden');
    console.error('读取静态文件失败:', error.message);
    sendText(response, 500, 'Internal Server Error');
  }
});

server.on('error', (error) => {
  console.error('服务启动失败:', error.message);
  process.exitCode = 1;
});

// 需要房间等服务端功能的项目显式声明自己的入口，沿用后台的独立进程与端口管理。
let projectPackage;
if (process.argv[2] === '--game') {
  try { projectPackage = JSON.parse(await readFile(resolve(publicDir, 'package.json'), 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
if (projectPackage?.altare?.server === 'server.mjs') {
  await import(pathToFileURL(resolve(publicDir, 'server.mjs')).href);
} else {
  server.listen(port, host, () => {
    const address = server.address();
    const displayHost = host === '0.0.0.0' ? 'localhost' : host.includes(':') ? `[${host}]` : host;
    console.log(`服务已启动: http://${displayHost}:${address.port}`);
  });
}
