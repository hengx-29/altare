import { lootDetailView } from "../public/million-dollar-tabletop/src/ui.js";
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { createDemo, stepDemo } from '../public/million-dollar-tabletop/src/demo.js';
import { playerView } from '../public/million-dollar-tabletop/src/player-view.js';
import { handView, demoSettings, resultTable, actionDetails, moreView, eventDetailView } from '../public/million-dollar-tabletop/src/online-view.js';
import { demoDelay } from '../public/million-dollar-tabletop/src/experience.js';
import { RELEASE } from '../public/million-dollar-tabletop/src/release.js';
import { createMobileScreen } from '../public/million-dollar-tabletop/src/mobile-screen.js';
import { roomForms } from '../public/million-dollar-tabletop/src/online-view.js';
import { catalogView, cardDetail } from '../public/million-dollar-tabletop/src/card-catalog.js';
import * as experience from '../public/million-dollar-tabletop/src/experience.js';

const script = (await readFile(new URL('../public/million-dollar-tabletop/src/online.js', import.meta.url), 'utf8'))
  .replace(/^import [^\n]+\n/gm, '');

// 运行真实联机客户端，替换浏览器边界，不加载渲染和对局引擎。
async function page(href) {
  const calls = [];
  const soundEvents = [];
  const handlers = {};
  const timers = new Map();
  let timerId = 0;
  const nodes = Object.fromEntries(['#online-app', '#online-modal', '#toast'].map(id => [id, {
    innerHTML: '', open: false, classList: { add() {}, remove() {}, toggle() {} },
    listeners: {}, addEventListener(type, listener) { this.listeners[type] = listener; },
    showModal() { this.open = true; }, close() { this.open = false; this.listeners.close?.(); },
  }]));
  const panelFeedback={textContent:'',hidden:true};nodes['#online-modal'].querySelector=()=>panelFeedback;
  const context = {
    URL, URLSearchParams, AbortController, AbortSignal, TextDecoder,
    FormData: class { constructor(form) { this.values = form.values; } get(name) { return this.values[name]; } },
    location: new URL(href),
    document: { querySelector: id => nodes[id] || null, addEventListener(type, handler) { handlers[type] = handler; } },
    window: { addEventListener() {} }, sessionStorage: { getItem() { return null; } },
    setTimeout(callback) { timers.set(++timerId, callback); return timerId; }, clearTimeout(id) { timers.delete(id); }, esc: String, icon: () => '',
    ...experience, lootDetailView, roomForms, catalogView, cardDetail, moreView, eventDetailView, createMobileScreen, createDemo, stepDemo, playerView, handView, demoSettings, resultTable, actionDetails, demoDelay, RELEASE, cash: n => (n*100).toLocaleString("zh-CN"),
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
  return { context, calls, nodes, soundEvents, handlers, timers, panelFeedback };
}

test('抢劫开始不弹窗，点击事件图标才暂停演示并显示对应详情',async()=>{
  const {context,nodes,handlers}=await page('https://games.example/million-dollar-tabletop/');
  context.startDemo(6);
  for(let i=0;i<100 && runInNewContext('demo.game.phase',context)!=='heist';i++) context.advanceDemo();
  assert.equal(runInNewContext('demo.game.phase',context),'heist');
  assert.equal(nodes['#online-modal'].open,false);
  assert.equal(runInNewContext('ui.playing',context),true);
  await clickAction(handlers,'heist-event',{event:'thief'});
  assert.match(nodes['#online-modal'].innerHTML,/<h3>2. 怪盗</);
  assert.match(nodes['#online-modal'].innerHTML,/500万/);
  assert.equal(runInNewContext('ui.playing',context),false);
  await clickAction(handlers,'close');
  assert.equal(runInNewContext('ui.playing',context),true);
  context.render();assert.equal(nodes['#online-modal'].open,false);
  await clickAction(handlers,'heist-event',{event:'mastermind'});
  assert.match(nodes['#online-modal'].innerHTML,/本局未启用此角色/);
  await clickAction(handlers,'close');
  await clickAction(handlers,'heist-event',{event:'payout'});
  assert.match(nodes['#online-modal'].innerHTML,/<h3>7. 分赃</);
  assert.match(nodes['#online-modal'].innerHTML,/向上凑整/);
  await clickAction(handlers,'close');
});

test('联机抢劫快照不自动弹提示，结束自动弹获胜者，关闭可重新查看',async()=>{
  const {context,nodes,handlers}=await page('https://games.example/million-dollar-tabletop/');
  let d=createDemo(4);
  for(let i=0;i<100 && d.game.phase!=='heist';i++)d=stepDemo(d);
  const projected=playerView(d.game,0);
  context.next={code:'123456',revision:1,self:0,host:0,game:projected,members:[],offers:[]};
  runInNewContext('mode="room";receive(next);',context);
  assert.equal(nodes['#online-modal'].open,false);
  runInNewContext('receive(next);',context);
  assert.equal(nodes['#online-modal'].open,false);
  const won=structuredClone(projected);won.phase='gameover';won.winner=0;won.players[0].money=50;won.players[0].name='<获胜者>';
  context.next={...context.next,revision:2,game:won};runInNewContext('receive(next);',context);
  assert.equal(nodes['#online-modal'].open,true);
  assert.match(nodes['#online-modal'].innerHTML,/&lt;获胜者&gt;/);
  assert.match(nodes['#online-modal'].innerHTML,/5,000/);
  await clickAction(handlers,'close');runInNewContext('receive(next);',context);
  assert.equal(nodes['#online-modal'].open,false);
  await clickAction(handlers,'victory');assert.match(nodes['#online-modal'].innerHTML,/本局获胜者/);
  context.receive({...context.next,revision:3,game:null});
  assert.equal(nodes['#online-modal'].open,false,'远端房主重开后关闭旧胜利弹窗');
});

test('联机投票面板在进入抢劫时收起，事件详情点击打开且随步骤更新',async()=>{
  const {context,nodes,handlers}=await page('https://games.example/million-dollar-tabletop/');
  let d=createDemo(4);
  while(d.game.phase!=='vote') d=stepDemo(d);
  context.next={code:'123456',revision:1,self:0,host:0,game:playerView(d.game,0),members:[],offers:[]};
  runInNewContext('mode="room";receive(next);ui.panelKey=decisionKey(next.game);openModal("当前选择","投票","decision");',context);
  while(d.game.phase!=='heist') d=stepDemo(d);
  context.receive({...context.next,revision:2,game:playerView(d.game,0)});
  assert.equal(nodes['#online-modal'].open,false);
  await clickAction(handlers,'heist-event',{event:'thief'});
  assert.match(nodes['#online-modal'].innerHTML,/<h3>2. 怪盗</);
  context.receive({...context.next,revision:3,game:{...playerView(d.game,0),heistStep:2}});
  assert.match(nodes['#online-modal'].innerHTML,/本步骤已完成/);
  context.receive({...context.next,revision:4,game:{...playerView(d.game,0),phase:'payout'}});
  assert.equal(nodes['#online-modal'].open,false);
});

test('赃物详情取当前牌实际金额与奖励，包含用户导入牌',async()=>{
  const {context,nodes,handlers}=await page('https://games.example/million-dollar-tabletop/');
  context.startDemo(6);
  runInNewContext('demo.game.loot={id:"custom",name:"自订目标",amount:21,bonuses:{thief:4}};',context);
  await clickAction(handlers,'loot');
  assert.match(nodes['#online-modal'].innerHTML,/自订目标/);
  assert.match(nodes['#online-modal'].innerHTML,/2,100万美金/);
  assert.match(nodes['#online-modal'].innerHTML,/400万/);
  runInNewContext('demo.game.loot={id:"next",name:"下一轮目标",amount:18,bonuses:{driver:3}};render();',context);
  assert.match(nodes['#online-modal'].innerHTML,/下一轮目标/);
  assert.match(nodes['#online-modal'].innerHTML,/1,800万美金/);
  assert.doesNotMatch(nodes['#online-modal'].innerHTML,/自订目标/);
});

test('联机表单按需打开，邀请自动打开，图鉴分类与详情不改变对局',async()=>{
  const {context,nodes,handlers}=await page('https://games.example/million-dollar-tabletop/?panel=online&room=123456');
  const click=dataset=>handlers.click({target:{closest:s=>s==='[data-do]'?{dataset}:null}});
  assert.equal(nodes['#online-modal'].open,true);assert.match(nodes['#online-modal'].innerHTML,/create-room/);
  await click({do:'close'});assert.equal(nodes['#online-modal'].open,false);
  await click({do:'multiplayer'});assert.match(nodes['#online-modal'].innerHTML,/join-room/);
  await click({do:'cards',category:'loot'});assert.match(nodes['#online-modal'].innerHTML,/斯特拉迪瓦里/);
  await click({do:'card-detail',card:'us-bullion'});assert.match(nodes['#online-modal'].innerHTML,/1,700万/);
  assert.equal(runInNewContext('mode',context),'home');
  context.next={code:'123456',revision:1,self:0,members:[{id:0,name:'我'}]};
  runInNewContext('mode="room"; snapshot=next;',context);
  await click({do:'multiplayer'});assert.match(nodes['#online-modal'].innerHTML,/123456/);assert.doesNotMatch(nodes['#online-modal'].innerHTML,/create-room/);
});

test('创建失败保留表单与输入，成功连接后关闭联机面板',async()=>{
  const {context,nodes,handlers,panelFeedback}=await page('https://games.example/million-dollar-tabletop/?panel=online');
  const modal=nodes['#online-modal'];const form={id:'create-room',values:{name:'玩家'},matches:()=>true,querySelector:()=>({disabled:false})};
  const before=modal.innerHTML;
  context.fetch=async()=>Response.json({error:'房间已满'},{status:409});
  await handlers.submit({target:form,preventDefault(){}});assert.equal(modal.open,true);assert.equal(modal.innerHTML,before);
  assert.equal(panelFeedback.hidden,false);assert.equal(panelFeedback.textContent,'房间已满');
  context.fetch=async input=>String(input).endsWith('/state')?Response.json({code:'123456',revision:1,self:0,members:[{id:0,name:'玩家'}]}):String(input).endsWith('/events')?{ok:true,body:{getReader:()=>({read:async()=>{context.disconnect();return {done:true};}})}}:Response.json({code:'123456',session:'seat'});
  await handlers.submit({target:form,preventDefault(){}});assert.equal(modal.open,false);assert.equal(runInNewContext('mode',context),'room');
});

test('演示进入联机先确认，取消恢复原进度，确认仅打开表单',async()=>{
  const {context,nodes,handlers}=await page('https://games.example/million-dollar-tabletop/');
  context.startDemo(6);context.advanceDemo();
  await clickAction(handlers,'multiplayer');
  assert.equal(runInNewContext('ui.pendingAction.action.type',context),'ONLINE');
  assert.equal(runInNewContext('demo.step',context),1);
  await clickAction(handlers,'close');
  assert.equal(runInNewContext('ui.playing',context),true);
  assert.equal(runInNewContext('demo.step',context),1);
  await clickAction(handlers,'multiplayer');await clickAction(handlers,'confirm-action');
  assert.match(nodes['#online-modal'].innerHTML,/create-room/);
  assert.equal(runInNewContext('mode',context),'demo');
  assert.equal(runInNewContext('ui.playing',context),false);
  await clickAction(handlers,'close');
  assert.equal(runInNewContext('ui.playing',context),true);
  assert.equal(runInNewContext('demo.step',context),1);
});

test('创建或加入等待期间不能关闭、切换演示或重复提交，结束后释放保护',async()=>{
  for(const id of ['create-room','join-room']) {
    const {context,nodes,handlers}=await page('https://games.example/million-dollar-tabletop/?panel=online');
    let resolveEntry,requests=0;
    const delayed=new Promise(resolve=>{resolveEntry=resolve;});
    context.fetch=async input=>{
      if(String(input).endsWith('/state'))return Response.json({code:'123456',revision:1,self:0,members:[{id:0,name:'玩家'}]});
      if(String(input).endsWith('/events'))return {ok:true,body:{getReader:()=>({read:async()=>{context.disconnect();return {done:true};}})}};
      if(String(input).endsWith('/presence'))return Response.json({revision:1});
      requests++;return delayed;
    };
    const form={id,values:{name:'玩家',code:'123456'},matches:()=>true,querySelector:()=>({disabled:false})};
    const submit=()=>handlers.submit({target:form,preventDefault(){}});
    const pending=submit();
    try {
      assert.equal(requests,1);
      await clickAction(handlers,'close');assert.equal(nodes['#online-modal'].open,true);
      let prevented=false;nodes['#online-modal'].listeners.cancel?.({preventDefault(){prevented=true;}});assert.equal(prevented,true);
      await clickAction(handlers,'start-demo');context.startDemo(6);
      assert.equal(runInNewContext('mode',context),'home');
      await clickAction(handlers,'multiplayer');await submit();assert.equal(requests,1);
    } finally {resolveEntry(Response.json({code:'123456',session:'seat'}));await pending;}
    assert.equal(runInNewContext('mode',context),'room');assert.equal(nodes['#online-modal'].open,false);
    context.startDemo(6);assert.equal(runInNewContext('mode',context),'demo');
  }
});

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

test('同一动作的响应和实时重复快照保留动作提示及金额高亮', async () => {
  const {context}=await page('https://games.example/million-dollar-tabletop/');
  const game=playerView(createDemo(6).game,4);
  context.next={code:'123456',revision:1,self:4,game,offers:[]};
  runInNewContext('mode="room"; snapshot=next; ui.connected=true;',context);
  const changed={...context.next,revision:2,game:{...game,
    players:game.players.map((p,i)=>i===0?{...p,money:p.money-2,committed:true}:p),
    log:[...game.log,{id:(game.log.at(-1)?.id||0)+1,text:'玩家完成派遣',player:0,amount:-2}],
  }};
  context.receive(changed);
  assert.equal(runInNewContext('ui.feedback.text',context),'玩家完成派遣');
  assert.equal(runInNewContext('ui.delta[0]',context),-2);
  for(const options of [{},{silent:true}]){
    context.receive(structuredClone(changed),options);
    assert.equal(runInNewContext('ui.feedback.text',context),'玩家完成派遣');
    assert.equal(runInNewContext('ui.delta[0]',context),-2);
  }
  context.receive({...changed,revision:3});
  assert.equal(runInNewContext('ui.feedback.text',context),'');
  assert.equal(runInNewContext('Object.keys(ui.delta).length',context),0);
});

test('首页设置可查看版本和规则，不启动演示；对局消息能展开当前任务',async()=>{
  const {context,nodes,handlers}=await page('https://games.example/million-dollar-tabletop/');
  await handlers.click({target:{closest:selector=>selector==='[data-do]'?{dataset:{do:'more'}}:null}});
  assert.equal(nodes['#online-modal'].open,true);
  assert.match(nodes['#online-modal'].innerHTML,/data-do="release"/);
  assert.match(nodes['#online-modal'].innerHTML,/data-do="help"/);
  assert.match(nodes['#online-modal'].innerHTML,/data-audio="open"/);
  assert.equal(runInNewContext('mode',context),'home');
  await handlers.click({target:{closest:selector=>selector==='[data-do]'?{dataset:{do:'release'}}:null}});
  assert.match(nodes['#online-modal'].innerHTML,new RegExp('v'+RELEASE.version));
  context.next={code:'123456',revision:1,self:4,host:4,game:playerView(createDemo(6).game,4),offers:[]};
  runInNewContext('closeModal(); mode="room"; snapshot=next; ui.connected=true;',context);
  await handlers.click({target:{closest:selector=>selector==='[data-do]'?{dataset:{do:'event-detail'}}:null}});
  assert.match(nodes['#online-modal'].innerHTML,/选择手牌/);
  assert.match(nodes['#online-modal'].innerHTML,/秘密派遣/);
  context.receive({...context.next,revision:2,game:{...context.next.game,ruling:{message:'请先确认保证金不足时的本桌处理'}}});
  await handlers.click({target:{closest:selector=>selector==='[data-do]'?{dataset:{do:'event-detail'}}:null}});
  assert.match(nodes['#online-modal'].innerHTML,/保证金不足/);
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

test('演示弹窗暂停旧定时器，关闭恢复播放，手动暂停后关闭仍暂停', async () => {
  const { context, nodes, timers } = await page('https://games.example/million-dollar-tabletop/');
  context.startDemo(9);
  const pending = [...timers.values()].at(-1);
  context.openHand();
  assert.equal(runInNewContext('ui.playing', context), false);
  assert.equal(nodes['#online-modal'].open, true);
  assert.match(nodes['#online-modal'].innerHTML, /class="hand-cards"/);
  await pending();
  assert.equal(runInNewContext('demo.step', context), 0);
  context.closeModal();
  assert.equal(runInNewContext('ui.playing', context), true);
  runInNewContext('ui.playing = false; scheduleDemo();', context);
  context.openHand();
  // Escape 关闭走原生 close 事件，也必须保留手动暂停状态。
  nodes['#online-modal'].close();
  assert.equal(runInNewContext('ui.playing', context), false);
});

test('联机手牌选择在面板重绘和收起后保留，提交关闭面板并发送所选角色', async () => {
  const { context, nodes, handlers, calls } = await page('https://games.example/million-dollar-tabletop/');
  context.next = { code: '123456', revision: 1, self: 4, game: playerView(createDemo(6).game, 4), offers: [] };
  runInNewContext('mode = "room"; snapshot = next; credential = {code:"123456",session:"seat"}; ui.connected = true; openHand();', context);
  await handlers.click({ target: { closest: selector => selector.includes('select-role') ? { dataset: {role: 'thief'}, disabled: false } : null } });
  assert.match(nodes['#online-modal'].innerHTML, /aria-pressed="true"/);
  context.closeModal();
  context.openHand();
  assert.match(nodes['#online-modal'].innerHTML, /aria-pressed="true"/);
  await handlers.click({ target: { closest: selector => selector === '[data-do]' ? { dataset: {do: 'commit'}, disabled: false } : null } });
  assert.equal(nodes['#online-modal'].open, false);
  const request = calls.find(call => call.url.pathname.endsWith('/action'));
  assert.deepEqual(JSON.parse(request.options.body).action, {type: 'COMMIT', roles: ['thief']});
});

test('演示设置改速和切换视角后，关闭弹窗恢复演示且手牌来自新视角', async () => {
  const { context, nodes, handlers } = await page('https://games.example/million-dollar-tabletop/');
  context.startDemo(6);
  await handlers.click({ target: { closest: selector => selector === '[data-do]' ? {dataset:{do:'demo-settings'}} : null } });
  assert.match(nodes['#online-modal'].innerHTML, /id="demo-speed"/);
  assert.equal(runInNewContext('ui.playing', context), false);
  handlers.change({target:{id:'demo-speed',value:'50'}});
  handlers.change({target:{id:'demo-perspective',value:'0'}});
  assert.equal(runInNewContext('ui.speed', context), 50);
  context.closeModal();
  assert.equal(runInNewContext('ui.playing', context), true);
  assert.equal(context.currentTable().game.self, 0);
  context.openHand();
  assert.equal(context.currentTable().game.self, 0);
  assert.equal(runInNewContext('ui.playing', context), false);
});

const clickAction = (handlers, action, extra = {}) => handlers.click({target:{closest:selector => selector === '[data-do]' ? {dataset:{do:action,...extra}} : null}});
test('教学与快速切换、单步及动作详情保持当前演示与暂停状态',async()=>{
  const {context,handlers,nodes,timers}=await page('https://games.example/million-dollar-tabletop/');
  context.startDemo(6);
  assert.match(runInNewContext('ui.lesson',context),/保证金|派遣/);
  await clickAction(handlers,'more');
  assert.equal(runInNewContext('ui.playing',context),false);
  assert.match(nodes['#online-modal'].innerHTML,/demo-settings/);
  await clickAction(handlers,'demo-settings');
  handlers.change({target:{id:'demo-mode',value:'fast'}});
  assert.equal(runInNewContext('ui.teaching',context),false);
  assert.equal(runInNewContext('ui.speed',context),300);
  context.closeModal();
  assert.equal(runInNewContext('ui.playing',context),true);
  await clickAction(handlers,'toggle-demo');
  const before=runInNewContext('demo.step',context);
  await clickAction(handlers,'step-demo');
  assert.equal(runInNewContext('demo.step',context),before+1);
  await clickAction(handlers,'event-detail');
  assert.match(nodes['#online-modal'].innerHTML,/当前动作|秘密派遣/);
  context.closeModal();assert.equal(runInNewContext('ui.playing',context),false);
  assert.equal(timers.size,0);
});
test('谈判面板随快照更新，过期交易按钮消失，阶段变化自动收起', async () => {
  const {context,nodes,handlers}=await page('https://games.example/million-dollar-tabletop/');
  let d=createDemo(6);while(d.game.phase!=='negotiation')d=stepDemo(d);
  context.next={code:'123456',revision:1,self:4,host:4,game:playerView(d.game,4),offers:[{id:'offer-1',from:0,to:4,amount:3,slot:0,status:'pending'}]};
  runInNewContext('mode="room"; snapshot=next; ui.connected=true;',context);
  await clickAction(handlers,'negotiation');
  assert.match(nodes['#online-modal'].innerHTML,/data-offer="offer-1"/);
  context.receive({...context.next,revision:2,offers:[]});
  assert.doesNotMatch(nodes['#online-modal'].innerHTML,/data-offer="offer-1"/);
  context.receive({...context.next,revision:3,game:{...context.next.game,phase:'vote'},offers:[]});
  assert.equal(nodes['#online-modal'].open,false);
});

test('转账先显示金额和收款人，状态过期后不能确认旧操作', async () => {
  const {context,nodes,handlers,calls}=await page('https://games.example/million-dollar-tabletop/');
  context.next={code:'123456',revision:1,self:4,host:4,game:playerView(createDemo(6).game,4),offers:[]};
  runInNewContext('mode="room"; snapshot=next; credential={code:"123456",session:"seat"}; ui.connected=true;',context);
  await handlers.submit({preventDefault(){},target:{matches:()=>true,id:'online-transfer',values:{to:'0',amount:'3'}}});
  assert.match(nodes['#online-modal'].innerHTML,/300万/);
  assert.match(nodes['#online-modal'].innerHTML,/小美/);
  assert.equal(calls.some(c=>c.url.pathname.endsWith('/action')),false);
  context.receive({...context.next,revision:2});
  await clickAction(handlers,'confirm-action');
  assert.equal(calls.some(c=>c.url.pathname.endsWith('/action')),false);
  assert.equal(nodes['#online-modal'].open,false);
});

test('演示重开需要确认，取消保留进度，确认后只启动新一局', async () => {
  const {context,nodes,handlers}=await page('https://games.example/million-dollar-tabletop/');
  context.startDemo(3);context.advanceDemo();
  await clickAction(handlers,'restart-demo');
  assert.equal(runInNewContext('demo.step',context),1);
  assert.equal(runInNewContext('ui.playing',context),false);
  context.closeModal();
  assert.equal(runInNewContext('ui.playing',context),true);
  assert.equal(runInNewContext('demo.step',context),1);
  await clickAction(handlers,'restart-demo');
  await clickAction(handlers,'confirm-action');
  assert.equal(runInNewContext('demo.step',context),0);
  assert.equal(runInNewContext('demo.game.players.length',context),3);
  assert.equal(runInNewContext('ui.playing',context),true);
  assert.equal(nodes['#online-modal'].open,false);
});
