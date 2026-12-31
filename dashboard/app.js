const $ = (id) => document.getElementById(id);
const all = (selector) => document.querySelectorAll(selector);
const icons = {
  layers: 'M3 7l9-4 9 4-9 4z M3 12l9 4 9-4 M3 17l9 4 9-4',
  playCircle: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M10 8l6 4-6 4z',
  stopCircle: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M9 9h6v6H9z',
  alert: 'M10.2 4a2.1 2.1 0 0 1 3.6 0l8 14a2 2 0 0 1-1.8 3H4a2 2 0 0 1-1.8-3z M12 9v4m0 4v.1',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M9 9a3 3 0 1 1 5 2.2c-1.5 1-2 1.3-2 2.7M12 17v.1',
  ok: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M8 12l3 3 5-6',
  logout: 'M10 3H4v18h6 M15 7l5 5-5 5 M20 12H9',
  refresh: 'M20 10a8.5 8.5 0 0 0-15-3L3 10m0-6v6h6 M4 14a8.5 8.5 0 0 0 15 3l2-3m0 6v-6h-6',
  plus: 'M5 12h14M12 5v14', close: 'M6 6l12 12M6 18 18 6', down: 'M6 9l6 6 6-6',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
  play: 'M6 4.5q0-1 1-.5l13 7.5q1 .5 0 1L7 20q-1 .5-1-.5z',
  stop: 'M6 5h12q1 0 1 1v12q0 1-1 1H6q-1 0-1-1V6q0-1 1-1z',
  restart: 'M4 4v6h6 M4 10a8.5 8.5 0 1 1 0 5',
  log: 'M14 3H5v18h14V8z M14 3v5h5 M9 12h6M9 16h5',
  edit: 'M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1z M14 6l4 4',
  delete: 'M3 6h18 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7',
  open: 'M14 3h7v7 M21 3 10 14 M10 5H4v15h15v-6',
  terminal: 'M4 5l7 7-7 7 M12 19h8', pause: 'M8 5v14 M16 5v14',
  copy: 'M9 9h12v12H9z M5 15H3V3h12v2', expand: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  collapse: 'M9 3v6H3m12-6v6h6m0 6h-6v6m-6 0v-6H3',
};
const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"><path d="${icons[name]}"/></svg>`;
for (const span of all('[data-i]')) span.innerHTML = icon(span.dataset.i);
const escape = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const labels = { running: '运行中', stopped: '已停止', starting: '启动中', stopping: '停止中', failed: '运行异常' };
const actions = { start: '启动', stop: '停止', restart: '重启', delete: '删除', edit: '编辑', log: '日志' };
const selected = new Set();
const busy = new Map();
let projects = [], visible = [], requestNumber = 0, editing = null, deleting = null;
let logId = '', cursor = 0, paused = false, logRequest = 0;
const projectById = (id) => projects.find((p) => p.id === id);

function toast(text, error = false) {
  const el = document.createElement('div');
  el.className = 'toast' + (error ? ' error' : '');
  el.innerHTML = `${icon(error ? 'alert' : 'ok')}<span>${escape(text)}</span><button aria-label="关闭提示">${icon('close')}</button>`;
  el.querySelector('button').onclick = () => el.remove();
  $('toasts').append(el);
  setTimeout(() => el.remove(), error ? 10000 : 3500);
}

async function api(path, method = 'GET', body, signal) {
  const response = await fetch('/admin/api' + path, {
    // 管理接口不允许跨源跳转；只向同源接口发送来源，不携带页面路径和参数。
    method, signal, mode: 'same-origin', credentials: 'same-origin', referrerPolicy: 'strict-origin',
    headers: { 'X-Altare': 'dashboard', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 401 && path !== '/login') {
    if ($('workspace').hidden) throw new Error('登录会话已过期或未生效，请重新验证。');
    // 过期时清除页面内存中的项目配置、日志和未提交的表单。
    location.reload();
  }
  let data;
  try { data = await response.json(); }
  catch { throw new Error(`服务响应异常（${response.status}），请稍后重试。`); }
  if (!response.ok) throw new Error(data.error || `请求失败（${response.status}）`);
  return data;
}

function uptime(project) {
  if (project.status !== 'running' || !project.startedAt) return '—';
  const total = Math.max(0, Math.floor((Date.now() - new Date(project.startedAt)) / 1000));
  const hours = Math.floor(total / 3600);
  return [hours, Math.floor(total / 60) % 60, total % 60].map((n) => String(n).padStart(2, '0')).join(':');
}

function projectRow(p) {
  const working = p.operation || busy.has(p.id);
  const running = p.status === 'running';
  const route = p.isDefault ? '/' : `/p/${p.id}/`;
  const url = running && (p.publicRoute || p.url || (p.activePort && route));
  const name = `<span class="ellipsis" title="${escape(p.name)}">${escape(p.name)}</span>`;
  const description = escape(p.description || p.cwd);
  const button = (key, compact = false) => {
    const title = `${actions[key]} · ${escape(p.name)}`;
    return `<button data-action="${key}" title="${title}" aria-label="${title}" class="${compact ? 'icon-btn' : ''}" ${working && key !== 'log' ? 'disabled' : ''}>${icon(key === 'start' ? 'play' : key)}${compact ? '' : actions[key]}</button>`;
  };
  return `<tr data-id="${p.id}" class="${selected.has(p.id) ? 'selected' : ''}">
    <td class="check"><input type="checkbox" aria-label="选择 ${escape(p.name)}" ${selected.has(p.id) ? 'checked' : ''}></td>
    <td><div class="project-cell"><span class="project-icon">${icon(p.publicRoute ? 'playCircle' : 'terminal')}</span>
      <div class="project-info"><div class="project-title">${url ? `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer">${name}${icon('open')}</a>` : name}${p.isDefault ? '<span class="tag">默认</span>' : ''}</div>
      <div class="description" title="${description}">${description}</div></div></div></td>
    <td><span class="badge ${p.status}"><i></i>${labels[p.status]}</span>${p.needsRestart ? '<div class="needs-restart">重启后生效</div>' : ''}</td>
    <td class="port">${p.activePort ?? p.port ?? '—'}</td><td><code title="${escape(p.command)}">${escape(p.command)}</code></td>
    <td class="uptime">${uptime(p)}</td><td><div class="actions">
      ${button(running || (p.status === 'failed' && p.pid) ? 'stop' : 'start')}${button('restart')}${button('log')}
      <span class="divider"></span>${button('edit', true)}${p.publicRoute ? '' : button('delete', true)}
    </div></td></tr>` + (p.status === 'failed' && p.lastError ? `<tr class="reason"><td colspan="7">${escape(p.lastError)}</td></tr>` : '');
}

function reflectSelection() {
  $('all').checked = visible.length > 0 && selected.size === visible.length;
  $('all').indeterminate = selected.size > 0 && selected.size !== visible.length;
  $('all').disabled = !visible.length;
  $('selection').textContent = selected.size ? `已选 ${selected.size} 项` : '';
  for (const btn of all('[data-batch]')) {
    btn.disabled = !selected.size || [...selected].some((id) => busy.has(id) || projectById(id)?.operation);
  }
}

function render() {
  const status = $('status').value;
  const query = $('query').value.trim().toLowerCase();
  visible = projects.filter((p) => (!status || p.status === status) &&
    [p.name, p.command, p.cwd, p.description, p.port, p.activePort].some((s) => String(s ?? '').toLowerCase().includes(query)));
  for (const id of selected) if (!visible.some((p) => p.id === id)) selected.delete(id);
  for (const btn of all('[data-filter]')) {
    const filter = btn.dataset.filter;
    btn.setAttribute('aria-pressed', filter === status);
    btn.querySelector('strong').textContent = projects.filter((p) => !filter || filter === p.status).length;
  }
  $('projects').innerHTML = visible.map(projectRow).join('');
  $('empty').hidden = !!visible.length;
  $('empty').textContent = projects.length ? '没有匹配的项目，请调整搜索或筛选条件。' : '将含 index.html 的项目文件夹放入 public，或点击“新增项目”手动添加。';
  reflectSelection();
}

function selectLog(id) {
  logId = id;
  $('log-project').value = id;
  $('logs').replaceChildren();
  $('log-hint').textContent = logId ? '正在读取日志…' : '暂无项目';
  cursor = 0;
  setPaused(false);
  updateLogs();
}

function setPaused(value) {
  paused = value;
  $('pause').classList.toggle('paused', paused);
  $('pause').setAttribute('aria-label', paused ? '恢复日志更新' : '暂停日志更新');
  $('pause').innerHTML = `<i></i><span class="wide">${paused ? '已暂停' : '实时更新'}</span>${icon(paused ? 'play' : 'pause')}`;
}

async function updateLogs() {
  if (!logId || paused) return;
  const current = ++logRequest;
  try {
    const data = await api(`/projects/${logId}/logs?after=${cursor}`);
    if (current !== logRequest || paused || !logId) return;
    if (cursor > data.cursor) return selectLog(logId);
    const pane = $('log-body');
    const follow = !cursor || pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 24;
    if (data.truncated) $('logs').replaceChildren();
    cursor = data.cursor;
    const lines = document.createDocumentFragment();
    for (const entry of data.entries) {
      const el = document.createElement('div');
      el.className = 'log ' + entry.stream;
      const time = new Date(entry.time);
      el.innerHTML = `<time title="${time.toLocaleString('zh-CN')}">${time.toLocaleTimeString('zh-CN', { hour12: false })}</time><span class="source">[${escape(entry.stream.toUpperCase())}]</span><span class="text">${escape(entry.message)}</span>`;
      lines.append(el);
    }
    $('logs').append(lines);
    while ($('logs').childElementCount > 500) $('logs').firstChild.remove();
    $('log-hint').textContent = data.error || (cursor ? '' : '暂无日志，启动项目后将在这里显示输出。');
    if (follow) pane.scrollTop = pane.scrollHeight;
  } catch (error) { if (current === logRequest) $('log-hint').textContent = error.message; }
}

async function refresh(signal) {
  const request = ++requestNumber;
  try {
    const result = await api('/projects', 'GET', undefined, signal);
    if (request !== requestNumber) return;
    if (!Array.isArray(result?.projects)) throw new Error('未能读取项目列表，请稍后重试。');
    let changed = !logId || JSON.stringify(result.projects) !== JSON.stringify(projects);
    projects = result.projects;
    // 一个批次内的慢项目不应锁住已经结束操作的其他行。
    for (const p of projects) {
      if (busy.get(p.id)?.batch && !p.operation) {
        busy.delete(p.id);
        changed = true;
      }
    }
    $('logout').hidden = false;
    $('problem').hidden = true;
    $('connection').innerHTML = '<i></i>服务在线';
    $('connection').className = 'online';
    if (changed) {
      render();
      $('log-project').replaceChildren(...projects.map((p) => new Option(p.name, p.id)));
      $('log-project').disabled = !projects.length;
      if (!projectById(logId)) return selectLog((projects.find((p) => p.isDefault) || projects[0])?.id || '');
      $('log-project').value = logId;
    }
    await updateLogs();
  } catch (error) {
    if (request !== requestNumber) return;
    if ($('workspace').hidden) throw error;
    $('connection').innerHTML = '<i></i>未连接';
    $('connection').className = 'offline';
    $('problem').hidden = false;
    $('problem').textContent = `刷新失败：${error.message}，正在自动重试。`;
  }
}

async function run(ids, action, batch = false) {
  const names = ids.map((id) => projectById(id)?.name ?? id);
  const operation = { batch };
  ids.forEach((id) => busy.set(id, operation));
  render();
  if (!batch && logId !== ids[0]) selectLog(ids[0]);
  try {
    if (batch) {
      const result = await api('/batch', 'POST', { ids, action });
      const failed = result.results.filter((r) => !r.ok);
      const messages = failed.map((r) => `${names[ids.indexOf(r.id)]}：${r.error}`);
      toast([`批量${actions[action]}：成功 ${result.succeeded} 项，失败 ${result.failed} 项`, ...messages].join('\n'), !!failed.length);
      if (failed.length && projectById(failed[0].id)) selectLog(failed[0].id);
    } else {
      await api(`/projects/${ids[0]}/${action}`, 'POST', {});
      toast(`${names[0]} 已${actions[action]}`);
    }
  } catch (error) { toast(`${actions[action]}失败：${error.message}`, true); }
  finally {
    for (const id of ids) if (busy.get(id) === operation) busy.delete(id);
    await refresh();
    render();
  }
}

const form = $('config');
const fields = form.elements;
async function edit(id) {
  try {
    const p = id ? (await api(`/projects/${id}`)).project : { command: 'npm start', startupTimeoutMs: 15000, isDefault: !projects.length, autoStart: true };
    editing = id ? p : null;
    $('form-title').textContent = id ? '编辑项目' : '新增项目';
    $('form-error').textContent = '';
    for (const name of ['name', 'description', 'cwd', 'command', 'port', 'url']) fields[name].value = p[name] ?? '';
    fields.cwd.readOnly = !!p.publicRoute;
    fields.port.required = !!p.publicRoute;
    fields.url.disabled = !!p.publicRoute;
    fields.timeout.value = p.startupTimeoutMs / 1000;
    fields.env.value = p.env && Object.keys(p.env).length ? JSON.stringify(p.env, null, 2) : '';
    fields.isDefault.checked = fields.isDefault.disabled = p.isDefault;
    fields.autoStart.checked = !!p.autoStart;
    $('editor').showModal();
    $('editor').scrollTop = 0;
    fields.name.focus();
  } catch (error) { toast(error.message, true); }
}

form.onsubmit = async (event) => {
  event.preventDefault();
  const submit = event.submitter;
  submit.disabled = true;
  try {
    const config = {};
    for (const name of ['name', 'description', 'cwd', 'command', 'url']) config[name] = fields[name].value.trim();
    config.port = Number(fields.port.value) || null;
    config.startupTimeoutMs = Math.round(Number(fields.timeout.value) * 1000);
    config.autoStart = fields.autoStart.checked;
    config.isDefault = fields.isDefault.checked;
    try { config.env = JSON.parse(fields.env.value.trim() || '{}'); }
    catch { throw new Error('环境变量格式有误，请使用 JSON 对象，例如 {"MODE":"prod"}'); }
    if (editing) config.updatedAt = editing.updatedAt;
    const { project } = await api(editing ? `/projects/${editing.id}` : '/projects', editing ? 'PUT' : 'POST', config);
    $('editor').close();
    if (!editing) { $('query').value = ''; $('status').value = ''; }
    toast(`${project.name} 已${editing ? '保存' : '添加'}${project.needsRestart ? '，重启项目后生效' : ''}`);
    await refresh();
    render();
  } catch (error) { $('form-error').textContent = error.message; }
  finally { submit.disabled = false; }
};

$('projects').onclick = (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  const { id } = button.closest('tr').dataset;
  const { action } = button.dataset;
  if (action === 'edit') return edit(id);
  if (action === 'log') {
    selectLog(id);
    $('console').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } else if (action === 'delete') {
    deleting = id;
    const p = projectById(id);
    $('confirm-message').textContent = `确定删除“${p.name}”吗？将停止项目并移除配置和日志，不会删除项目源文件。` +
      (p.isDefault && projects.length > 1 ? `\n“${projects.find((item) => item.id !== id).name}”将成为默认项目。` : '');
    $('confirm').showModal();
  } else run([id], action);
};
$('delete').onclick = async () => {
  $('delete').disabled = true;
  try { await api('/projects/' + deleting, 'DELETE'); toast('项目配置和日志已删除'); }
  catch (error) { toast(error.message, true); }
  finally { $('delete').disabled = false; $('confirm').close(); await refresh(); }
};
$('projects').onchange = (event) => {
  const row = event.target.closest('tr');
  const { id } = row.dataset;
  if (event.target.checked) selected.add(id); else selected.delete(id);
  row.classList.toggle('selected', event.target.checked);
  reflectSelection();
};
$('all').onchange = () => {
  selected.clear();
  if ($('all').checked) visible.forEach((p) => selected.add(p.id));
  render();
};
for (const btn of all('[data-batch]')) btn.onclick = () => run([...selected], btn.dataset.batch, true);
for (const btn of all('[data-filter]')) btn.onclick = () => { $('status').value = btn.dataset.filter; render(); };
for (const btn of all('[data-close]')) btn.onclick = () => btn.closest('dialog').close();
$('query').oninput = $('status').onchange = render;
$('add').onclick = () => edit(null);
$('help').onclick = () => $('guide').showModal();
$('refresh').onclick = async () => {
  $('refresh').disabled = true;
  await refresh();
  if ($('connection').classList.contains('online')) toast('状态已刷新');
  $('refresh').disabled = false;
};
$('log-project').onchange = (event) => selectLog(event.target.value);
$('pause').onclick = () => { setPaused(!paused); updateLogs(); };
$('copy').onclick = async () => {
  if (!$('logs').childElementCount) return toast('暂无可复制的日志');
  try { await navigator.clipboard.writeText($('logs').innerText); toast('日志已复制'); }
  catch { toast('无法访问剪贴板，请手动选择日志复制。', true); }
};
$('expand').onclick = () => {
  const expanded = $('console').classList.toggle('expanded');
  const title = expanded ? '收起日志' : '展开日志';
  $('expand').setAttribute('aria-label', title);
  $('expand').title = title;
  $('expand').innerHTML = icon(expanded ? 'collapse' : 'expand');
};
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && $('console').classList.contains('expanded')) $('expand').click();
});
// 按服务器的 30 秒时间段计算，不从打开页面时开始减秒。
const countdown = $('countdown');
const period = Number(countdown.dataset.period) || 30000;
const navigation = performance.getEntriesByType?.('navigation')[0];
const receivedAt = navigation?.responseStart && performance.timeOrigin
  ? Math.round(performance.timeOrigin + navigation.responseStart) : Date.now();
const clockOffset = (Number(countdown.dataset.serverTime) - receivedAt) || 0;
let tick;
function updateCountdown() {
  clearTimeout(tick);
  if ($('login').hidden || document.hidden) return;
  const remaining = period - (Date.now() + clockOffset) % period;
  countdown.textContent = `${Math.ceil(remaining / 1000)} 秒`;
  $('timer-ring').setAttribute('stroke-dashoffset', 1 - remaining / period);
  $('code-timer').classList.toggle('ending', remaining <= 5000);
  tick = setTimeout(updateCountdown, remaining % 1000 || 1000);
}
document.addEventListener('visibilitychange', updateCountdown);
updateCountdown();

// 保留一个原生输入框，便于移动端自动填充、粘贴、选中和回车提交。
const otp = $('otp');
const signIn = $('sign-in');
const slots = $('otp-slots').children;
function paintCode() {
  for (let i = 0; i < slots.length; i++) {
    slots[i].textContent = otp.value[i] || '';
    slots[i].classList.toggle('current', i === Math.min(otp.selectionStart, 5));
    slots[i].classList.toggle('selected', i >= otp.selectionStart && i < otp.selectionEnd);
  }
}
function loginError(message) {
  $('login-error').textContent = message;
  otp.setAttribute('aria-invalid', Boolean(message));
  if (message) { otp.focus(); otp.select(); }
  paintCode();
}
const digits = value => value.normalize('NFKC').replace(/\s/g, '');
otp.oninput = () => {
  const value = digits(otp.value).replace(/\D/g, '').slice(0, 6);
  if (value !== otp.value) otp.value = value;
  loginError('');
};
otp.onfocus = otp.onselect = otp.onkeyup = otp.onclick = paintCode;
otp.onpaste = event => {
  if (otp.readOnly || !event.clipboardData) return;
  event.preventDefault();
  const value = digits(event.clipboardData.getData('text'));
  otp.value = /^\d{6}$/.test(value) ? value : '';
  loginError(otp.value ? '' : '请粘贴 6 位数字验证码。');
};
paintCode();
$('auth').onsubmit = async (event) => {
  event.preventDefault();
  if (signIn.disabled || $('login').hidden) return;
  const code = digits(otp.value);
  if (!/^\d{6}$/.test(code)) return loginError('请输入 6 位数字验证码。');
  return enterDashboard(code);
};

async function enterDashboard(code) {
  loginError('');
  signIn.disabled = otp.readOnly = true;
  signIn.textContent = '正在验证…';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    if (code) {
      const result = await api('/login', 'POST', { code, session: 'cookie' }, controller.signal);
      if (!result?.ok) throw new Error('未收到登录会话，请稍后重试。');
    }
    signIn.textContent = '正在载入…';
    await refresh(controller.signal);
    otp.value = '';
    paintCode();
    clearTimeout(tick);
    $('login').hidden = true;
    $('topbar').hidden = $('workspace').hidden = false;
  } catch (error) {
    $('login').hidden = false;
    updateCountdown();
    loginError(controller.signal.aborted ? '登录超时，请重试。' :
      error.name === 'TypeError' ? '无法连接后台，请检查网络后重试。' : error.message);
  } finally {
    clearTimeout(timeout);
    signIn.disabled = otp.readOnly = false;
    signIn.textContent = '登录';
  }
}
// 后台验证 Cookie 后才会隐藏登录表单，仍须成功读取项目列表才能展示控制台。
if ($('login').hidden) enterDashboard();

$('logout').onclick = async () => {
  $('logout').disabled = true;
  try { await api('/logout', 'POST', {}); }
  catch (error) { toast(`退出失败：${error.message}`, true); $('logout').disabled = false; return; }
  location.reload();
};
setInterval(() => {
  for (const cell of all('.uptime')) cell.textContent = uptime(projectById(cell.closest('tr').dataset.id));
}, 1000);
async function poll() {
  if (!document.hidden && !$('workspace').hidden) await refresh();
  setTimeout(poll, 2000);
}
poll();
