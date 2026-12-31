import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const script = (await readFile(new URL('../public/million-dollar-tabletop/src/online.js', import.meta.url), 'utf8'))
  .replace(/^import [^\n]+\n/gm, '');

// 运行真实联机客户端，替换浏览器边界，不加载渲染和对局引擎。
async function page(href) {
  const calls = [];
  const soundEvents = [];
  const nodes = Object.fromEntries(['#online-app', '#online-modal', '#toast'].map(id => [id, {
    innerHTML: '', open: false, classList: { add() {}, remove() {} },
    showModal() { this.open = true; }, close() { this.open = false; },
  }]));
  const context = {
    URL, URLSearchParams, AbortController, AbortSignal, TextDecoder,
    location: new URL(href),
    document: { querySelector: id => nodes[id] || null, addEventListener() {} },
    window: { addEventListener() {} }, sessionStorage: { getItem() { return null; } },
    setTimeout() {}, clearTimeout() {}, esc: String, icon: () => '',
    header: () => '', homeView: () => '', lobbyView: () => '', tableView: () => '',
    createTableAudio: () => ({ transition(before,after) { soundEvents.push({before,after}); }, cancel() {}, play() {}, idle: async () => {} }), installAudioControls() {},
    fetch: async (input, options = {}) => {
      const url = new URL(input, href);
      calls.push({ url, options });
      if (url.pathname.endsWith('/events')) {
        return { ok: true, body: { getReader: () => ({
          read: async () => {
            context.disconnect();
            return { done: true };
          },
        }) } };
      }
      return Response.json({ addresses: ['http://10.0.0.5:3999/play.html'], revision: 1 });
    },
  };
  runInNewContext(script, context);
  await new Promise(resolve => setImmediate(resolve));
  return { context, calls, nodes, soundEvents };
}

for (const prefix of ['/', '/million-dollar-tabletop/', '/p/million-dollar-tabletop/']) {
  test(`联机客户端在 ${prefix} 下向当前项目发送接口请求`, async () => {
    const { context, calls } = await page(`https://games.example${prefix}play.html`);
    await context.api('/api/rooms', { body: { name: '玩家' }, session: 'seat' });
    assert.deepEqual(calls.map(call => call.url.href), [
      `https://games.example${prefix}api/info`, `https://games.example${prefix}api/rooms`,
    ]);
    assert.equal(calls[1].options.headers.Authorization, 'Bearer seat');
    assert.equal(calls[1].options.mode, 'same-origin');
    assert.equal(calls[1].options.referrerPolicy, 'strict-origin');
  });
}

test('实时推送与心跳沿用项目子路径，不会请求默认游戏的接口', async () => {
  const { context, calls } = await page('https://games.example/million-dollar-tabletop/');
  runInNewContext('mode = "room"; credential = { code: "123456", session: "seat" };', context);
  await context.watch();
  assert.ok(calls.some(call => call.url.pathname === '/million-dollar-tabletop/api/rooms/123456/events'));
  assert.ok(calls.some(call => call.url.pathname === '/million-dollar-tabletop/api/rooms/123456/presence'));
});

test('自动重建实时连接时第一份快照静默，之后的新动作正常播报', async () => {
  const { context, soundEvents } = await page('https://games.example/million-dollar-tabletop/');
  const old = {code:'123456',revision:1,self:0,game:{phase:'plan',round:1,players:[{id:0,money:10,committed:false}]}};
  context.saved = old;
  runInNewContext('mode="room"; credential={code:"123456",session:"seat"}; snapshot=saved; ui.connected=true;',context);
  let index=0;
  context.fetch=async input => {
    if (!String(input).endsWith('/events')) return Response.json({revision:1});
    return {ok:true,body:{getReader:()=>({read:async()=>{
      if (++index > 2) { context.disconnect(); return {done:true}; }
      const next={...old,revision:index+1};
      return {done:false,value:new TextEncoder().encode('data: '+JSON.stringify(next)+'\n\n')};
    }})}};
  };
  await context.watch();
  assert.equal(soundEvents.length,1);
  assert.equal(soundEvents[0].before.revision,2);
  assert.equal(soundEvents[0].after.revision,3);
});

test('邀请链接使用玩家当前访问的域名与项目路径，不泄露内部服务地址', async () => {
  const { context, nodes } = await page('https://games.example/million-dollar-tabletop/play.html');
  runInNewContext('snapshot = { code: "123456" }; invite();', context);
  assert.match(nodes['#online-modal'].innerHTML, /href="https:\/\/games\.example\/million-dollar-tabletop\/play\.html\?room=123456"/);
  assert.doesNotMatch(nodes['#online-modal'].innerHTML, /10\.0\.0\.5|3999/);
});

test('本机邀请跨设备玩家时使用局域网地址，但保留后台对外端口和项目路径', async () => {
  const { context, nodes } = await page('http://127.0.0.1:3000/million-dollar-tabletop/');
  runInNewContext('snapshot = { code: "123456" }; invite();', context);
  assert.match(nodes['#online-modal'].innerHTML, /href="http:\/\/10\.0\.0\.5:3000\/million-dollar-tabletop\/play\.html\?room=123456"/);
  assert.doesNotMatch(nodes['#online-modal'].innerHTML, /3999/);
});
