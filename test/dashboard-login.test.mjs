import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const script = await readFile(new URL('../dashboard/app.js', import.meta.url), 'utf8');

// 运行真实页面脚本，替换页面节点、时钟和请求，保持 npm test 无外部依赖。
function page(fetch) {
  let now = 1234000, reloads = 0;
  const timers = new Map(), nodes = {};
  const element = () => ({
    value: '', textContent: '', classList: { toggle() {} }, dataset: {},
    replaceChildren() {}, setAttribute() {}, focus() {}, select() {},
  });
  const get = id => nodes[id] ??= element();
  get('workspace').hidden = true;
  get('countdown').dataset = { serverTime: '59000', period: '30000' };
  get('otp-slots').children = Array.from({ length: 6 }, element);
  runInNewContext(script, {
    document: { getElementById: get, querySelectorAll: () => [], addEventListener() {} },
    location: { reload: () => reloads++ }, fetch, AbortController,
    Date: { now: () => now }, performance: {},
    setInterval() {}, setTimeout(fn, delay) { timers.set(fn, delay); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  });
  return {
    nodes, reloads: () => reloads,
    submit(code) {
      nodes.otp.value = code;
      return nodes.auth.onsubmit({ preventDefault() {} });
    },
    advance(ms) {
      now += ms;
      for (const [fn, delay] of [...timers]) if (delay <= ms) { timers.delete(fn); fn(); }
    },
  };
}

test('倒计时按服务器时间从 1 秒跳到 30 秒，页面挂起后按实际时间恢复', () => {
  const { nodes, advance } = page();
  assert.equal(nodes.countdown.textContent, '1 秒');
  advance(1000);
  assert.equal(nodes.countdown.textContent, '30 秒');
  advance(56000);
  assert.equal(nodes.countdown.textContent, '4 秒');
});

test('空白或不完整验证码有即时反馈，不请求服务器；有效码保留前导零，只提交一次', async () => {
  const calls = [];
  const { nodes, submit } = page(async (path, options) => {
    calls.push({ path, options });
    return Response.json(path.endsWith('/login') ? { token: 'session' } : { projects: [] });
  });
  for (const input of ['', '123', '12345a']) {
    await submit(input);
    assert.match(nodes['login-error'].textContent, /6 位/);
  }
  assert.equal(calls.length, 0);
  const first = submit('001234');
  assert.equal(nodes['sign-in'].disabled, true);
  await Promise.all([first, submit('001234')]);
  assert.deepEqual(calls.map(c => c.path), ['/admin/api/login', '/admin/api/projects']);
  for (const { options } of calls) {
    assert.equal(options.mode, 'same-origin');
    assert.equal(options.referrerPolicy, 'strict-origin');
    assert.equal(options.headers['X-Altare'], 'dashboard');
  }
  assert.equal(JSON.parse(calls[0].options.body).code, '001234');
  assert.equal(calls[1].options.headers.Authorization, 'Bearer session');
  assert.equal(nodes.workspace.hidden, false);
  assert.equal(nodes.login.hidden, true);
});

test('登录后的首次会话校验失败时不刷新或露出后台，可以直接重试', async () => {
  const { nodes, submit, reloads } = page(async path => path.endsWith('/login')
    ? Response.json({ token: 'session' }) : Response.json({ error: '未登录' }, { status: 401 }));
  await submit('123456');
  assert.equal(reloads(), 0);
  assert.match(nodes['login-error'].textContent, /会话/);
  assert.equal(nodes.workspace.hidden, true);
  assert.equal(nodes['sign-in'].disabled, false);
});

test('登录请求超时后显示错误并恢复按钮', async () => {
  const { nodes, submit, advance } = page((path, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
  }));
  const pending = submit('123456');
  advance(10000);
  await pending;
  assert.match(nodes['login-error'].textContent, /超时/);
  assert.equal(nodes['sign-in'].disabled, false);
});

test('粘贴分组数字会填满六格，粘贴内容无效时不会误提交旧验证码', async () => {
  let calls = 0;
  const { nodes, submit } = page(async () => { calls++; });
  const paste = value => nodes.otp.onpaste({ preventDefault() {}, clipboardData: { getData: () => value } });
  paste('０８１ ８０４');
  assert.equal(nodes.otp.value, '081804');
  assert.equal(nodes['otp-slots'].children.map(el => el.textContent).join(''), '081804');
  paste('not-a-code');
  assert.equal(nodes.otp.value, '');
  assert.match(nodes['login-error'].textContent, /6 位/);
  await submit(nodes.otp.value);
  assert.equal(calls, 0);
});

test('验证码不正确、返回非 JSON、网络断开时按钮都能恢复，重新输入清除错误', async () => {
  const responses = [Response.json({ error: '验证码错误' }, { status: 401 }), new Response('Bad Gateway', { status: 502 })];
  const { nodes, submit, reloads } = page(async () => {
    if (!responses.length) throw new TypeError('Failed to fetch');
    return responses.shift();
  });
  for (const expected of [/验证码错误/, /502/, /网络/]) {
    await submit('123456');
    assert.match(nodes['login-error'].textContent, expected);
    assert.equal(nodes['sign-in'].disabled, false);
    assert.equal(nodes.otp.readOnly, false);
    nodes.otp.oninput();
    assert.equal(nodes['login-error'].textContent, '');
  }
  assert.equal(reloads(), 0);
});
