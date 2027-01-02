import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createDemo, stepDemo } from '../public/million-dollar-tabletop/src/demo.js';
import { playerView } from '../public/million-dollar-tabletop/src/player-view.js';
import { tableView, header, handView, moreView } from '../public/million-dollar-tabletop/src/online-view.js';
import { planAudio } from '../public/million-dollar-tabletop/src/audio.js';
import * as engine from '../public/million-dollar-tabletop/src/engine.js';
import * as data from '../public/million-dollar-tabletop/src/data.js';
import * as ai from '../public/million-dollar-tabletop/src/ai.js';
import * as view from '../public/million-dollar-tabletop/src/ui.js';
import * as experience from '../public/million-dollar-tabletop/src/experience.js';
import { RELEASE } from '../public/million-dollar-tabletop/src/release.js';
import { createMobileScreen } from '../public/million-dollar-tabletop/src/mobile-screen.js';
import { catalogView, cardDetail } from '../public/million-dollar-tabletop/src/card-catalog.js';

const soloScript = (await readFile(new URL('../public/million-dollar-tabletop/src/app.js', import.meta.url), 'utf8')).replace(/import\s+[\s\S]*?from\s+"[^"]+";/g, '');
function soloPage(saved = null) {
  const handlers = {};
  const nodes = Object.fromEntries(['#app','#modal','#handoff','#toast'].map(id => [id, {
    innerHTML: '', open: false, addEventListener() {}, classList: { add() {}, remove() {}, toggle() {} },
    showModal() { this.open = true; }, close() { this.open = false; },
  }]));
  const context = { ...engine, ...data, ...ai, ...view, ...experience, catalogView, cardDetail, createMobileScreen, playerView, RELEASE, structuredClone, console,
    FormData: class { constructor(form) {this.values=form.values;} get(name){return this.values[name];} },
    localStorage: { getItem() { return saved; }, setItem() {} },
    document: { querySelector: id => nodes[id], querySelectorAll: () => [], addEventListener(type,handler) {handlers[type]=handler;} },
    window: { addEventListener() {} }, location: {assign(href){this.href=href;}}, setTimeout() {}, clearTimeout() {},
    createTableAudio: () => ({ transition() {}, cancel() {}, play() {}, idle: async () => {} }), installAudioControls() {},
  };
  runInNewContext(soloScript, context);
  return { context, nodes, handlers };
}

test('单机抢劫图标按需显示详情，终局胜利仍自动弹出，金额不依赖图鉴',()=>{
  const {context,nodes,handlers}=soloPage();
  let d=createDemo(6);
  for(let i=0;i<100 && d.game.phase!=='heist';i++)d=stepDemo(d);
  context.nextGame=d.game;
  runInNewContext('game=nextGame;render();',context);
  assert.equal(nodes['#modal'].open,false);
  assert.match(nodes['#app'].innerHTML,/class="heist-event-icons"/);
  const click=(action,extra={})=>handlers.click({target:{closest:()=>({dataset:{action,...extra}})}});
  click('heist-event',{event:'driver'});
  assert.match(nodes['#modal'].innerHTML,/<h3>6. 司机</);
  assert.match(nodes['#modal'].innerHTML,/100万/);
  runInNewContext('render();',context);
  assert.match(nodes['#modal'].innerHTML,/<h3>6. 司机</);
  click('close');runInNewContext('render();',context);assert.equal(nodes['#modal'].open,false);
  runInNewContext('game.phase="gameover";game.winner=0;game.players[0].money=50;render();',context);
  assert.equal(nodes['#modal'].open,true);assert.match(nodes['#modal'].innerHTML,/本局获胜者/);
  assert.match(nodes['#modal'].innerHTML,/5,000/);
  click('close');runInNewContext('render();',context);assert.equal(nodes['#modal'].open,false);
  click('victory');assert.match(nodes['#modal'].innerHTML,/本局获胜者/);
  click('close');click('loot');assert.match(nodes['#modal'].innerHTML,/基础赃款/);
});

test('恢复旧存档的并列最低裁定时自动选择座位中第一位',()=>{
  const game=engine.createGame({names:['甲','乙','丙'],leader:2});
  game.phase='summary';game.ruling={kind:'leader-tie',choices:[0,1,2]};game.players.forEach(p=>{p.money=10;});
  const {context}=soloPage(JSON.stringify({game,config:{mode:'solo',human:0,tutorial:false}}));
  assert.equal(runInNewContext('game.ruling',context),null);
  assert.equal(runInNewContext('game.nextLeader',context),0);
});

test('单机标题栏有联机，更多中的所有卡片可切换分类并查看详情',()=>{
  const {nodes,handlers}=soloPage();
  assert.match(nodes['#app'].innerHTML,/data-action="multiplayer"/);
  const click=dataset=>handlers.click({target:{closest:()=>({dataset})}});
  click({action:'more'});assert.match(nodes['#modal'].innerHTML,/所有卡片/);
  click({action:'cards',category:'cash'});assert.match(nodes['#modal'].innerHTML,/500万正面/);
  click({action:'card-detail',card:'us-bullion'});assert.match(nodes['#modal'].innerHTML,/1,700万/);
  click({action:'cards',category:'aids'});assert.match(nodes['#modal'].innerHTML,/参与牌/);assert.match(nodes['#modal'].innerHTML,/退出牌/);
});

test('单机切换联机需确认，取消不导航，确认后进入联机表单',()=>{
  const {context,handlers}=soloPage();
  const click=action=>handlers.click({target:{closest:()=>({dataset:{action}})}});
  click('multiplayer');assert.equal(runInNewContext('ui.pendingAction.action.type',context),'ONLINE');
  assert.equal(context.location.href,undefined);click('close');assert.equal(context.location.href,undefined);
  click('multiplayer');click('confirm-action');assert.equal(context.location.href,'./play.html?panel=online');
});

for (let count = 3; count <= 9; count++) test(count + ' 人完整对局各阶段保留操作，单机与联机模板均可渲染', () => {
  let demo = createDemo(count), iterations = 0;
  const { context, nodes } = soloPage();
  const seen = new Set();
  while (true) {
    assert.ok(iterations++ < 600, '完整演示应在有限步骤内结束');
    const game = demo.game, self = game.phase === 'declarations' ? game.tokens.find(t => t.id === game.declarationOrder[game.declarationIndex]).owner : Math.min(4, count - 1), projected = playerView(game,self);
    const snapshot = { code: '123456', revision: demo.step, game: projected, self, host: self, members: [], offers: [] };
    const html = tableView(snapshot, { demo: false, selected: [], delta: {}, busy: false });
    assert.equal((html.match(/class="seat /g) ?? []).length, count);
    assert.equal((html.match(/class="action-column"/g) ?? []).length, 1);
    assert.match(html, /aria-label="当前操作"/);
    assert.match(header('room',true,projected), /data-do="more"/);
    assert.match(moreView(snapshot,{demo:false}), /data-do="history"/);
    assert.doesNotMatch(html, /undefined|NaN/);
    // 两端使用同一公开牌桌；三人六牌、九人九牌均保持完整匿名人员行。
    const assertBoard = markup => {
      const board=markup.slice(markup.indexOf('data-region="table"'),markup.indexOf('data-region="message"'));
      assert.match(board,/aria-label="上方玩家"/);
      assert.match(board,/aria-label="下方玩家"/);
      assert.ok(board.indexOf('aria-label="抢劫人员"')<board.indexOf('aria-label="赃款与行动目标"'));
      const crew=board.split('class="dispatch-row ')[1].split('</section>')[0];
      assert.equal((crew.match(/class="(?:role-card |table-back|empty-card)/g)||[]).length,count===3?6:count);
      if(game.phase==='plan') assert.equal(crew.includes('assets/characters/'),false);
      assert.match(board,new RegExp('class="pot-value">'+view.cash(game.pool)+'<small>万'));
      assert.doesNotMatch(board,/class="loot-summary"|class="spoils-info"/);
      assert.equal((board.match(/data-action="heist-event"/g)||[]).length,game.phase==='heist'?7:0);
      if(game.phase==='heist') {
        assert.ok(board.indexOf('class="heist-events"')>board.indexOf('class="spoils-row"'));
        const events=board.split('class="heist-event-icons">')[1].split('</ol>')[0];
        let last=-1;
        for(const event of [...data.ROLE_ORDER,'payout']) {const pos=events.indexOf('data-event="'+event+'"');assert.ok(pos>last);last=pos;}
        assert.equal(events.replace(/<[^>]+>/g,'').trim(),'','事件行只显示图标');
      }
    };
    assertBoard(html);
    const demoHtml = tableView(snapshot, { demo: true, playing: true, step: demo.step, narration: demo.narration, selected: [], delta: {} });
    assert.match(demoHtml, /class="demo-event"/);
    assertBoard(demoHtml);
    assert.match(demoHtml, /data-do="hand"/);
    assert.match(header('demo',true,projected,{playing:true}), /data-do="more"/);
    assert.match(moreView(snapshot,{demo:true}), /data-do="demo-settings"/);
    assert.doesNotMatch(demoHtml, /class="hand-cards"|class="result-table"|id="demo-speed"|id="demo-perspective"/);
    assert.match(handView(snapshot, { demo: true, selected: [] }), /class="hand-cards"/);
    seen.add(game.phase);
    context.nextGame = game; context.nextSelf = self;
    runInNewContext('game = nextGame; config.human = nextSelf; render();', context);
    assert.match(nodes['#app'].innerHTML, /class="stage-layout"/);
    assert.equal((nodes['#app'].innerHTML.match(/class="seat /g) ?? []).length,count);
    assertBoard(nodes['#app'].innerHTML);
    if (!game.ruling) {
      const controls = { plan: 'hand', declarations: 'decision', negotiation: 'propose', vote: 'yes', heist: 'resolve', payout: 'settle', summary: 'next', gameover: 'rematch' };
      // 非本人能力回合只显示等待，允许无推进按钮。
      if (!(game.phase === 'heist' && projected.ability)) assert.ok(html.includes('data-do="' + controls[game.phase] + '"'),game.phase + ' 应有操作按钮');
    }
    if (game.phase === 'gameover') break;
    const next = stepDemo(demo);
    const cues = planAudio(playerView(game,self),playerView(next.game,self));
    assert.ok(cues.length, '每个成功演示动作均应有声音事件：' + next.history.at(-1).type);
    demo = next;
  }
  for (const phase of ['plan','declarations','negotiation','vote','heist','payout','summary','gameover']) assert.ok(seen.has(phase),phase);
});

test('单机与同屏也按五层阅读顺序，交接时个人栏不显示上位玩家信息',()=>{
  const {context,nodes}=soloPage();
  const assertOrder=html=>{
    let previous=-1;
    for(const region of ['steps','player','table','message','operations']){
      const position=html.indexOf('data-region="'+region+'"');
      assert.ok(position>previous,region);previous=position;
    }
  };
  assertOrder(nodes['#app'].innerHTML);
  const head=nodes['#app'].innerHTML.split('</header>')[0];
  assert.ok(head.includes("<span>更多</span>"));
  assert.doesNotMatch(head,/version-badge|brand-en/);
  runInNewContext('config.mode="hotseat"; ui.viewer=-1; render();',context);
  const html=nodes['#app'].innerHTML;
  assertOrder(html);
  const personal=html.slice(html.indexOf('data-region="player"'),html.indexOf('data-region="table"'));
  assert.match(personal,/私密交接中/);
  assert.doesNotMatch(personal,/data-action="hand"|1,000万|小美/);
});

test('单机手牌展开后选牌保留，私密交接关闭已展开的手牌', () => {
  const { context, nodes } = soloPage();
  runInNewContext('config.tutorial = false; config.mode = "solo"; config.human = 4; ui.busy = false; ui.selected = ["thief"]; openHand(); render();', context);
  assert.equal(nodes['#modal'].open, true);
  assert.match(nodes['#modal'].innerHTML, /aria-pressed="true"/);
  assert.match(nodes['#modal'].innerHTML, /data-action="commit"/);
  assert.doesNotMatch(nodes['#app'].innerHTML, /class="hand-cards"/);
  runInNewContext('closeModal(); openHand();', context);
  assert.match(nodes['#modal'].innerHTML, /aria-pressed="true"/);
  runInNewContext('config.mode = "hotseat"; ui.viewer = -1; render();', context);
  assert.equal(nodes['#modal'].open, false);
  assert.equal(nodes['#handoff'].open, true);
});

test('两个入口均加载共享视口样式与声音控制，私密交接仍存在', async () => {
  for (const name of ['index.html','play.html']) {
    const html = await readFile(new URL('../public/million-dollar-tabletop/' + name, import.meta.url),'utf8');
    assert.match(html,/src\/experience.css/);
    assert.match(html,/id="audio-caption"/);
  }
  assert.match(header('room', true), /data-do="more"/);
  const { context, nodes } = soloPage();
  runInNewContext('config.mode = "hotseat"; ui.viewer = -1; render();',context);
  assert.equal(nodes['#handoff'].open,true);
  assert.match(nodes['#handoff'].innerHTML,/其他玩家请暂时移开视线/);
});

test('三人同屏从抽屉选择两张牌并提交，自动收起并进入下一人交接', () => {
  const {context,nodes,handlers}=soloPage();
  runInNewContext('game=createGame({names:["甲","乙","丙"],leader:0}); config={mode:"hotseat",human:0,tutorial:false}; ui.viewer=0; ui.busy=false; render();',context);
  const click=(action,extra={})=>handlers.click({target:{closest:()=>({dataset:{action,...extra}})}});
  click('hand');click('select-role',{role:'thief'});click('select-role',{role:'driver'});
  assert.equal((nodes['#modal'].innerHTML.match(/aria-pressed="true"/g)||[]).length,2);
  click('close');click('hand');
  assert.equal((nodes['#modal'].innerHTML.match(/aria-pressed="true"/g)||[]).length,2);
  click('commit');
  assert.equal(runInNewContext('game.players[0].committed',context),true);
  assert.equal(nodes['#modal'].open,false);
  assert.equal(nodes['#handoff'].open,true);
  assert.match(nodes['#handoff'].innerHTML,/乙/);
});

test('单机转账确认展示确切金额，确认前不改变资产', () => {
  const {context,nodes,handlers}=soloPage();
  runInNewContext('ui.busy=false;',context);
  handlers.submit({preventDefault(){},target:{matches:()=>true,id:'transfer-form',values:{to:'0',amount:'3'}}});
  assert.match(nodes['#modal'].innerHTML,/300万/);
  assert.equal(runInNewContext('game.players[0].money',context),10);
  assert.equal(runInNewContext('ui.pendingAction.action.type',context),'TRANSFER');
});

test('单机更多面板可访问记录与设置，收起后仍可选牌',()=>{
  const {context,nodes,handlers}=soloPage();
  assert.match(nodes['#app'].innerHTML,/data-action="more"/);
  handlers.click({target:{closest:()=>({dataset:{action:'more'}})}});
  assert.equal(nodes['#modal'].open,true);
  assert.match(nodes['#modal'].innerHTML,/data-action="history"/);
  assert.match(nodes['#modal'].innerHTML,/data-screen="retry"/);
  runInNewContext('closeModal(); openHand();',context);
  assert.match(nodes['#modal'].innerHTML,/class="hand-cards"/);
});
