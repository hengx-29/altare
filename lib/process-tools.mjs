import { execFile } from 'node:child_process';
import { createConnection, createServer } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { AppError } from './errors.mjs';

const executeFile = promisify(execFile);

export async function assertPortFree(port) {
  const probe = createServer();
  await new Promise((done, reject) => {
    probe.once('error', (error) => reject(new AppError(
      error.code === 'EADDRINUSE' ? `端口 ${port} 已被占用，请停止占用进程或修改项目端口` : `无法使用端口 ${port}：${error.message}`,
      409, 'PORT_IN_USE',
    )));
    probe.listen(port, '127.0.0.1', () => probe.close(done));
  });
}

export function portReady(port) {
  return new Promise((done) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    const finish = (ready) => { socket.destroy(); done(ready); };
    socket.setTimeout(200);
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.once('timeout', () => finish(false));
  });
}

export async function terminateTree(child) {
  if (!child?.pid) return;
  if (process.platform === 'win32') {
    try {
      await executeFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 10000 });
    } catch (error) {
      if (child.exitCode === null && child.signalCode === null) throw new AppError(`停止进程树失败：${error.stderr || error.message}`, 500, 'STOP_FAILED');
    }
  } else {
    const signal = (name) => {
      try { process.kill(-child.pid, name); return true; } catch (error) { if (error.code === 'ESRCH') return false; throw error; }
    };
    if (signal('SIGTERM')) {
      for (let attempt = 0; attempt < 20; attempt++) {
        await delay(100);
        if (!signal(0)) break;
      }
      signal('SIGKILL');
    }
  }
  for (let attempt = 0; attempt < 30 && child.exitCode === null && child.signalCode === null; attempt++) await delay(50);
  if (child.exitCode === null && child.signalCode === null) throw new AppError('停止超时，进程仍未退出', 500, 'STOP_TIMEOUT');
}
