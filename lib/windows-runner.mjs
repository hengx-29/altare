import { spawn } from 'node:child_process';
import { terminateTree } from './process-tools.mjs';

// npm 所在终端关闭时，后台本身可能来不及等待 taskkill 完成。
// 单独的隐藏进程通过 IPC 感知后台消失，负责清理它启动的命令及子进程。
const command = spawn(process.argv[2], { shell: true, windowsHide: true, stdio: 'inherit' });
process.once('disconnect', () => {
  if (command.exitCode === null && command.signalCode === null) {
    terminateTree(command).catch(() => command.kill());
  }
});
command.once('error', (error) => {
  console.error('无法执行启动命令：', error.message);
  process.exitCode = 1;
});
command.once('close', (code) => {
  process.exitCode = code ?? 1;
  if (process.connected) process.disconnect();
});
