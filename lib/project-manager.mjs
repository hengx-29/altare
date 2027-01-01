import { fork, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { setTimeout as delay } from 'node:timers/promises';
import { AppError } from './errors.mjs';
import { migratePublicProjects, publicRoute, scanPublic, syncPublicProjects } from './public-projects.mjs';
import { ProjectLogs } from './project-logs.mjs';
import { nextVersion, ProjectStore, validateProject } from './project-store.mjs';
import { assertPortFree, portReady, terminateTree } from './process-tools.mjs';

const activeStatuses = new Set(['starting', 'running', 'stopping']);
function changeDefault(projects, id) {
  for (const p of projects) {
    if (p.isDefault === (p.id === id)) continue;
    p.isDefault = p.id === id;
    p.updatedAt = nextVersion(p);
  }
}
const launchSettings = (project) => JSON.stringify([project.cwd, project.command, project.port, project.env, project.startupTimeoutMs]);
const freshRuntime = () => ({ status: 'stopped', child: null, operation: null, pending: null, lastError: null, lastExitCode: null, startedAt: null, stoppedAt: null, activeConfig: null, expectedStop: false, exited: false });

export class ProjectManager {
  static async open({ rootDir, dataDir, seed = true, sitePort = 3001, jimaoPort = 3002, managerPort = 3000 }) {
    const store = await ProjectStore.open(dataDir);
    const manager = new ProjectManager(rootDir, store, new ProjectLogs(dataDir));
    try {
      if (seed) {
        manager.scanOptions = { preferredPorts: [sitePort, jimaoPort], managerPort };
        await store.mutate(migratePublicProjects);
      }
      for (const project of store.projects) {
        manager.runtimes.set(project.id, freshRuntime());
        await manager.logger.load(project.id);
      }
      await manager.refreshPublic();
      return manager;
    } catch (error) { await store.close(); throw error; }
  }

  constructor(rootDir, store, logger) {
    this.rootDir = rootDir;
    this.store = store;
    this.logger = logger;
    this.runtimes = new Map();
    this.publicCache = new Map();
    this.automaticStarted = false;
    this.closing = false;
    this.closePromise = null;
  }

  refreshPublic() {
    if (!this.scanOptions) return;
    this.checkOpen();
    // 多个控制台同时轮询时只执行一次扫描，不重复注册或停止进程。
    this.scanPending ??= this.syncPublic().finally(() => { this.scanPending = null; });
    return this.scanPending;
  }

  async syncPublic() {
    const found = await scanPublic(this.rootDir, this.publicCache);
    if (found.size === this.publicCache.size && [...found].every(([dir, entry]) => this.publicCache.get(dir) === entry)) return;
    // 更新文件时入口可能短暂消失。停止服务并隐藏，不删除配置和历史日志。
    for (const p of this.store.projects) {
      if (!p.publicTitle || found.has(p.cwd)) continue;
      const runtime = this.runtimes.get(p.id);
      if (runtime?.pending) await runtime.pending.catch(() => {});
      if (runtime?.child && !runtime.exited) await this.action(p.id, 'stop');
    }
    await this.store.mutate(projects => syncPublicProjects(projects, found, this.scanOptions));
    for (const p of this.store.projects) {
      if (!p.publicTitle || this.runtimes.has(p.id)) continue;
      this.runtimes.set(p.id, freshRuntime());
      await this.logger.load(p.id);
    }
    const added = this.store.projects.filter(p => p.publicTitle && found.has(p.cwd) && !this.publicCache.has(p.cwd) && p.autoStart);
    this.publicCache = found;
    if (this.automaticStarted) {
      for (let i = 0; i < added.length; i += 100) await this.batch(added.slice(i, i + 100).map(p => p.id), 'start');
    }
  }

  isPresent(project) {
    return !project.publicTitle || this.publicCache.has(project.cwd);
  }

  projectAtFolder(folder) {
    if (['admin','p','_altare','upload'].includes(folder)) return;
    const project = this.store.projects.find(p => p.publicTitle && p.cwd === `public/${folder}`);
    return project && this.getProject(project.id);
  }

  config(id) {
    const project = this.store.projects.find((entry) => entry.id === id);
    if (!project || !this.isPresent(project)) throw new AppError('项目不存在，可能已被删除', 404, 'PROJECT_NOT_FOUND');
    return project;
  }

  getProject(id) {
    const project = this.config(id);
    const runtime = this.runtimes.get(id) ?? freshRuntime();
    return structuredClone({
      ...project, publicRoute: publicRoute(project), status: runtime.status, operation: runtime.operation,
      pid: runtime.child && !runtime.exited ? runtime.child.pid ?? null : null,
      startedAt: runtime.startedAt, stoppedAt: runtime.stoppedAt,
      lastError: runtime.lastError, lastExitCode: runtime.lastExitCode,
      activePort: activeStatuses.has(runtime.status) ? runtime.activeConfig?.port ?? null : null,
      needsRestart: activeStatuses.has(runtime.status) && !!runtime.activeConfig && launchSettings(project) !== launchSettings(runtime.activeConfig),
    });
  }

  list() { return this.store.projects.filter(p => this.isPresent(p)).map(p => this.getProject(p.id)); }
  defaultProject() { const project = this.store.projects.find(p => p.isDefault && this.isPresent(p)); return project ? this.getProject(project.id) : null; }

  checkOpen() { if (this.closing) throw new AppError('后台正在退出，请稍后重试', 503, 'SHUTTING_DOWN'); }

  async addProject(input) {
    this.checkOpen();
    const config = validateProject(input);
    const id = randomUUID();
    await this.store.mutate((projects) => {
      if (projects.some((entry) => entry.name.toLowerCase() === config.name.toLowerCase())) throw new AppError('项目名称已存在', 409, 'DUPLICATE_NAME');
      if (config.isDefault || !projects.length) {
        changeDefault(projects, id);
        config.isDefault = true;
      }
      const time = new Date().toISOString();
      projects.push({ ...config, id, createdAt: time, updatedAt: time });
    });
    this.runtimes.set(id, freshRuntime());
    await this.logger.load(id);
    this.logger.append(id, 'system', '项目配置已创建');
    if (this.automaticStarted && config.autoStart) await this.batch([id], 'start');
    return this.getProject(id);
  }

  async updateProject(id, input) {
    this.checkOpen();
    this.config(id);
    if (this.runtimes.get(id)?.operation) throw new AppError('项目正在执行操作，请完成后再编辑', 409, 'PROJECT_BUSY');
    await this.store.mutate((projects) => {
      const index = projects.findIndex((entry) => entry.id === id);
      if (index === -1) throw new AppError('项目已被删除', 404);
      const previous = projects[index];
      if (input.updatedAt !== undefined && input.updatedAt !== previous.updatedAt) {
        throw new AppError('配置已在其他页面修改，请重新打开编辑窗口', 409, 'STALE_CONFIG');
      }
      const updated = validateProject({ ...previous, ...input });
      if (previous.publicTitle) {
        if (updated.cwd !== previous.cwd) throw new AppError('扫描项目的目录由 public 文件夹决定');
        if (!updated.port) throw new AppError('扫描项目需要服务端口');
        updated.publicTitle = previous.publicTitle;
      }
      if (previous.isDefault && !updated.isDefault) throw new AppError('请先将其他项目设为默认项目');
      if (projects.some((entry) => entry.id !== id && entry.name.toLowerCase() === updated.name.toLowerCase())) throw new AppError('项目名称已存在', 409);
      if (updated.isDefault) changeDefault(projects, id);
      projects[index] = { ...updated, id, createdAt: previous.createdAt, updatedAt: nextVersion(previous) };
    });
    this.logger.append(id, 'system', '项目配置已保存' + (this.getProject(id).needsRestart ? '；启动参数将在重启项目后生效' : ''));
    return this.getProject(id);
  }

  async deleteProject(id) {
    this.checkOpen();
    const project = this.config(id);
    if (project.publicTitle) throw new AppError('请从 public 移出项目目录后刷新列表');
    const runtime = this.runtimes.get(id);
    if (runtime.operation) throw new AppError('项目正在执行操作，请稍后再删除', 409, 'PROJECT_BUSY');
    runtime.operation = 'delete';
    const pending = (async () => {
      await this.stop(id, runtime);
      await this.store.mutate((projects) => {
        const index = projects.findIndex((entry) => entry.id === id);
        const [deleted] = projects.splice(index, 1);
        if (deleted.isDefault && projects.length) changeDefault(projects, (projects.find(p => this.isPresent(p)) ?? projects[0]).id);
      });
      await this.logger.remove(id);
      this.runtimes.delete(id);
      return { id };
    })();
    runtime.pending = pending;
    try { return await pending; } finally { runtime.operation = null; runtime.pending = null; }
  }

  async action(id, action) {
    this.checkOpen();
    this.config(id);
    if (!['start', 'stop', 'restart'].includes(action)) throw new AppError('不支持的项目操作');
    const runtime = this.runtimes.get(id);
    if (runtime.operation) throw new AppError('项目正在执行操作，请等待完成', 409, 'PROJECT_BUSY');
    runtime.operation = action;
    const pending = (async () => {
      if (action === 'stop' || action === 'restart') await this.stop(id, runtime);
      if (action === 'start' || action === 'restart') await this.start(id, runtime);
    })();
    runtime.pending = pending;
    try { await pending; } finally { runtime.operation = null; runtime.pending = null; }
    return this.getProject(id);
  }

  attachOutput(id, child, streamName) {
    const decoder = new StringDecoder('utf8');
    let pending = '';
    child[streamName].on('data', (chunk) => {
      pending += decoder.write(chunk);
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) this.logger.append(id, streamName, line);
      if (pending.length > 8192) { this.logger.append(id, streamName, pending); pending = ''; }
    });
    child[streamName].on('end', () => {
      pending += decoder.end();
      if (pending) this.logger.append(id, streamName, pending);
      pending = '';
    });
  }

  failureReason(id, runtime) {
    const entries = this.logger.states.get(id)?.entries ?? [];
    const detail = entries.filter((entry) => entry.seq > (runtime.startLogSequence ?? 0) && entry.stream === 'stderr').slice(-4).map((entry) => entry.message).join(' · ');
    let reason = `启动命令退出（${runtime.exitSignal ? '信号 ' + runtime.exitSignal : '退出码 ' + runtime.lastExitCode}）`;
    if (detail) reason += `：${detail}`;
    if (/not recognized|not found|不是内部或外部命令/i.test(detail)) reason += '。请检查启动命令是否安装，以及 PATH 环境变量';
    if (/MODULE_NOT_FOUND|Cannot find module|Missing.*dependency/i.test(detail)) reason += '。请先在项目目录安装依赖';
    return reason;
  }

  async start(id, runtime) {
    if (runtime.status === 'running' && !runtime.exited) return;
    if (runtime.child && !runtime.exited) throw new AppError('原进程尚未退出，请先停止项目', 409);
    const project = structuredClone(this.config(id));
    runtime.child = null;
    runtime.spawnError = null;
    runtime.startedAt = null;
    runtime.status = 'starting';
    runtime.lastError = null;
    runtime.lastExitCode = null;
    runtime.exitSignal = null;
    runtime.expectedStop = false;
    runtime.exited = false;
    runtime.activeConfig = project;
    runtime.startLogSequence = this.logger.states.get(id)?.sequence ?? 0;
    this.logger.append(id, 'system', `准备启动：${project.command}`);
    try {
      const cwd = resolve(this.rootDir, project.cwd);
      let directory;
      try { directory = await stat(cwd); } catch (error) {
        throw new AppError(error.code === 'ENOENT' ? `工作目录不存在：${cwd}` : `无法读取工作目录：${error.message}`, 400, 'INVALID_DIRECTORY');
      }
      if (!directory.isDirectory()) throw new AppError(`工作目录不是文件夹：${cwd}`);
      if (project.port) {
        for (const [otherId, other] of this.runtimes) {
          if (otherId !== id && activeStatuses.has(other.status) && other.activeConfig?.port === project.port) {
            throw new AppError(`端口 ${project.port} 已被其他项目占用`, 409, 'PORT_IN_USE');
          }
        }
        await assertPortFree(project.port);
      }
      this.checkOpen();
      const env = { ...process.env };
      delete env.PORT;
      delete env.HOST;
      Object.assign(env, project.env);
      if (project.port) env.PORT = String(project.port);
      // 后台的登录口令不传递给子项目。
      delete env.ADMIN_TOKEN;
      delete env.MANAGER_DATA_DIR;
      const options = { cwd, env, detached: true, windowsHide: true };
      const child = process.platform === 'win32'
        ? fork(new URL('./windows-runner.mjs', import.meta.url), [project.command], {
          ...options, execArgv: [], stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        })
        : spawn(project.command, { ...options, shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
      runtime.child = child;
      this.attachOutput(id, child, 'stdout');
      this.attachOutput(id, child, 'stderr');
      child.on('error', (error) => {
        runtime.spawnError = error;
        runtime.exited = true;
        runtime.lastError = `无法创建进程：${error.message}`;
        if (!runtime.expectedStop) runtime.status = 'failed';
        this.logger.append(id, 'stderr', runtime.lastError);
      });
      child.once('exit', (code, signal) => {
        runtime.exited = true;
        runtime.lastExitCode = code;
        runtime.exitSignal = signal;
        runtime.stoppedAt = new Date().toISOString();
        if (runtime.expectedStop) runtime.status = 'stopped';
        else if (runtime.status === 'running') {
          // Unix 的进程组会在组长退出后继续存在。回收结束前不允许再次启动。
          runtime.status = 'stopping';
          runtime.operation = 'cleanup';
          runtime.pending = (async () => {
            try {
              if (process.platform !== 'win32') await terminateTree(child);
              runtime.lastError = code === 0 ? null : this.failureReason(id, runtime);
            } catch (error) { runtime.lastError = `清理子进程失败：${error.message}`; }
            runtime.status = runtime.lastError ? 'failed' : 'stopped';
            this.logger.append(id, 'system', runtime.lastError ?? '项目进程已正常结束');
            runtime.operation = null;
            runtime.pending = null;
          })();
        }
      });
      const started = Date.now();
      while (true) {
        if (runtime.exited) {
          await delay(50);
          throw new AppError(runtime.spawnError ? `创建进程失败：${runtime.spawnError.message}` : this.failureReason(id, runtime), 422, 'START_FAILED');
        }
        if (this.closing) throw new AppError('后台正在退出，已取消启动', 503);
        if (Date.now() - started >= 500 && (!project.port || await portReady(project.port))) break;
        if (Date.now() - started >= project.startupTimeoutMs) {
          throw new AppError(`启动超时：${project.startupTimeoutMs / 1000} 秒内未检测到端口 ${project.port} 就绪。请检查日志、端口及服务监听地址`, 422, 'START_TIMEOUT');
        }
        await delay(100);
      }
      if (runtime.exited) throw new AppError(this.failureReason(id, runtime), 422, 'START_FAILED');
      runtime.status = 'running';
      runtime.startedAt = new Date().toISOString();
      runtime.stoppedAt = null;
      this.logger.append(id, 'system', project.port ? `启动成功，端口 ${project.port} 已就绪` : '启动成功，进程持续运行（未配置端口探测）');
    } catch (error) {
      runtime.expectedStop = true;
      try { await terminateTree(runtime.child); } catch (stopError) { error.message += `；${stopError.message}`; }
      runtime.status = 'failed';
      runtime.lastError = error.message;
      runtime.stoppedAt = new Date().toISOString();
      if (!runtime.child || runtime.exited) runtime.child = null;
      this.logger.append(id, 'system', `启动失败：${error.message}`);
      throw error;
    }
  }

  async stop(id, runtime) {
    if (!runtime.child || runtime.exited) {
      runtime.child = null;
      runtime.status = 'stopped';
      return;
    }
    runtime.status = 'stopping';
    runtime.expectedStop = true;
    this.logger.append(id, 'system', '正在停止项目及其子进程');
    try {
      await terminateTree(runtime.child);
      runtime.child = null;
      runtime.exited = true;
      runtime.status = 'stopped';
      runtime.stoppedAt = new Date().toISOString();
      runtime.lastError = null;
      this.logger.append(id, 'system', '项目已停止');
    } catch (error) {
      runtime.status = 'failed';
      runtime.lastError = error.message;
      this.logger.append(id, 'system', error.message);
      throw error;
    }
  }

  async batch(ids, action) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 100 || ids.some((id) => typeof id !== 'string')) throw new AppError('请选择 1 到 100 个项目');
    if (!['start', 'stop', 'restart'].includes(action)) throw new AppError('不支持的批量操作');
    const results = await Promise.all([...new Set(ids)].map(async (id) => {
      try { return { id, ok: true, project: await this.action(id, action) }; }
      catch (error) { return { id, ok: false, error: error.message, code: error.code ?? 'OPERATION_FAILED' }; }
    }));
    return { results, succeeded: results.filter((entry) => entry.ok).length, failed: results.filter((entry) => !entry.ok).length };
  }

  getLogs(id, after = 0) { this.config(id); return this.logger.read(id, after); }
  async waitForStart(id) {
    await this.runtimes.get(id)?.pending?.catch(() => {});
    return this.getProject(id);
  }

  async startAutomatic() {
    this.automaticStarted = true;
    const ids = this.store.projects.filter(p => this.isPresent(p) && (p.isDefault || p.autoStart)).map((p) => p.id);
    const results = [];
    for (let i = 0; i < ids.length; i += 100) {
      results.push(...(await this.batch(ids.slice(i, i + 100), 'start')).results);
    }
    const succeeded = results.filter((entry) => entry.ok).length;
    return { results, succeeded, failed: results.length - succeeded };
  }

  close() {
    if (this.closePromise) return this.closePromise;
    this.closing = true;
    this.closePromise = (async () => {
      await this.scanPending?.catch(() => {});
      await Promise.all([...this.runtimes.values()].map((runtime) => runtime.pending?.catch(() => {})));
      const results = await Promise.allSettled([...this.runtimes].map(([id, runtime]) => this.stop(id, runtime)));
      await this.logger.close();
      await this.store.close();
      const failed = results.find((entry) => entry.status === 'rejected');
      if (failed) throw failed.reason;
    })();
    return this.closePromise;
  }
}
