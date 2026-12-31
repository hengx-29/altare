import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createDemo, stepDemo } from '../public/million-dollar-tabletop/src/demo.js';
import { playerView } from '../public/million-dollar-tabletop/src/player-view.js';
import { tableView, header, handView } from '../public/million-dollar-tabletop/src/online-view.js';
import { planAudio } from '../public/million-dollar-tabletop/src/audio.js';
import * as engine from '../public/million-dollar-tabletop/src/engine.js';
import * as data from '../public/million-dollar-tabletop/src/data.js';
import * as ai from '../public/million-dollar-tabletop/src/ai.js';
import * as view from '../public/million-dollar-tabletop/src/ui.js';

const soloScript = (await readFile(new URL('../public/million-dollar-tabletop/src/app.js', import.meta.url), 'utf8')).replace(/import\s+[\s\S]*?from\s+"[^"]+";/g, '');
function soloPage() {
  const nodes = Object.fromEntries(['#app','#modal','#handoff','#toast'].map(id => [id, {
    innerHTML: '', open: false, addEventListener() {}, classList: { add() {}, remove() {} },
    showModal() { this.open = true; }, close() { this.open = false; },
  }]));
  const context = { ...engine, ...data, ...ai, ...view, structuredClone, console,
    localStorage: { getItem() { return null; }, setItem() {} },
    document: { querySelector: id => nodes[id], querySelectorAll: () => [], addEventListener() {} },
    window: { addEventListener() {} }, setTimeout() {}, clearTimeout() {},
    createTableAudio: () => ({ transition() {}, cancel() {}, play() {}, idle: async () => {} }), installAudioControls() {},
  };
  runInNewContext(soloScript, context);
  return { context, nodes };
}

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
    assert.match(html, /data-do="history"/);
    assert.doesNotMatch(html, /undefined|NaN/);
    const demoHtml = tableView(snapshot, { demo: true, playing: true, step: demo.step, narration: demo.narration, selected: [], delta: {} });
    assert.match(demoHtml, /class="demo-event"/);
    assert.match(demoHtml, /data-do="hand"/);
    assert.match(demoHtml, /data-do="demo-settings"/);
    assert.doesNotMatch(demoHtml, /class="hand-cards"|class="result-table"|id="demo-speed"|id="demo-perspective"/);
    assert.match(handView(snapshot, { demo: true, selected: [] }), /class="hand-cards"/);
    seen.add(game.phase);
    context.nextGame = game; context.nextSelf = self;
    runInNewContext('game = nextGame; config.human = nextSelf; render();', context);
    assert.match(nodes['#app'].innerHTML, /class="stage-layout"/);
    assert.equal((nodes['#app'].innerHTML.match(/class="seat /g) ?? []).length,count);
    if (!game.ruling) {
      const controls = { plan: 'commit', declarations: 'claim', negotiation: 'propose', vote: 'yes', heist: 'resolve', payout: 'settle', summary: 'next', gameover: 'rematch' };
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
  assert.match(header('room', true), /data-audio="open"/);
  const { context, nodes } = soloPage();
  runInNewContext('config.mode = "hotseat"; ui.viewer = -1; render();',context);
  assert.equal(nodes['#handoff'].open,true);
  assert.match(nodes['#handoff'].innerHTML,/其他玩家请暂时移开视线/);
});
