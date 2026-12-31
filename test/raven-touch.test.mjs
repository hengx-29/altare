import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const html = await readFile(new URL('../public/RAVEN-357/index.html', import.meta.url), 'utf8');
const script = /<script\b[^>]*>([\s\S]*?)<\/script>/i.exec(html)[1];
function section(start, end) {
  const from = script.indexOf(start);
  const to = script.indexOf(end, from);
  assert.ok(from >= 0 && to > from, 'Missing game section: ' + start);
  return script.slice(from, to);
}

// 运行单文件中的真实手势、体感、转轮与游戏状态，省去渲染和内嵌音频。
const logic = [
  section('var fp=', 'function rl('),
  section('function rl(', 'var ps='),
  section('var So=', 'var $n='),
  section('var $n=', 'var ul='),
  section('var EM=', 'var Bf='),
  section('var ce=', ',ii=') + ';',
  section('var ks=', 'wt("primary").onclick='),
  section('function sp()', 'function Gc('),
].join('\n');

function game({ prepared = true } = {}) {
  let now = 5000;
  const root = new EventTarget();
  const element = () => ({
    contains(target) { return target === this; },
    setPointerCapture() {},
    classList: { add() {}, remove() {} },
  });
  const canvas = { ...element(), parentElement: root };
  const spot = element();
  const wheel = element();
  const guide = { open: false };
  const hint = { querySelector: () => ({ innerHTML: '' }) };
  const context = {
    performance: { now: () => now },
    innerWidth: 900, innerHeight: 450,
    window: new EventTarget(), document: { hidden: false }, canvas, spot, wheel, mn: wheel,
    wt: id => id === 'guide' ? guide : hint,
    setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {},
    Ce() {}, Qf() {}, Mn: { unlock() {} }, actions: [],
  };
  runInNewContext([
    logic,
    'var Nt = { touch: { heldX: 0, heldZoom: 1, pitch: 0 }, hit: () => false };',
    'var ue = null, oi = true, pn = { dataset: {} }, Ti = null, Xc = null, vo;',
    'var ls = () => !!ue;',
    'var Vs = false, $s = false, xo = false, Xs = -1e4, si, Hc, Yf;',
    'var wi = () => innerWidth > innerHeight;',
    'var Mt = new mo(action => actions.push(action), () => .99);',
    'var ri = new go(Mt), bi = new Qs, Me = new er, mn = wheel;',
    'var fn = { x: 100, y: 100, r: 40 };',
    "Mt.send('take', 0); Mt.send('load', 1000);",
    prepared ? "Mt.send('cock', 3000);" : '',
    'var De = canvas, ip = spot, tp = () => {};',
    'var ' + section('Js=rl(', '),kf=') + ');',
    'globalThis.state = { gun: Mt, detector: bi, wheel: Me, gestures: Js, model: Nt };',
    'globalThis.orientation = $M;',
  ].join('\n'), context);
  function pointer(type, { id = 1, x = 300, y = 200, target = canvas } = {}) {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, { pointerId: id, clientX: x, clientY: y, button: 0, pointerType: 'touch' });
    Object.defineProperty(event, 'target', { value: target });
    root.dispatchEvent(event);
  }
  function sample(time, angle = 0) {
    now = time;
    context.orientation({ beta: -angle, gamma: 90 });
  }
  function steady(start = 5000) {
    for (const offset of [0, 50, 100, 150]) sample(start + offset);
  }
  function flick(start = 5190) {
    for (const [offset, angle] of [[0, 3], [40, 7], [80, 13]]) sample(start + offset, angle);
  }
  return { ...context.state, actions: context.actions, pointer, sample, steady, flick, wheelTarget: wheel };
}

test('体感基线：握稳后上挑只击发一次', () => {
  const page = game();
  page.steady();
  page.flick();
  assert.equal(page.gun.attempts, 1);
  assert.equal(page.gun.ready, false);
  assert.equal(page.actions.at(-1).type, 'dry');
  page.flick(5300);
  assert.equal(page.gun.attempts, 1);
});

test('单指静止按住画面时，仍能握稳并上挑击发', () => {
  const page = game();
  page.pointer('pointerdown');
  page.steady();
  page.flick();
  assert.equal(page.gun.attempts, 1);
});

test('握稳后再按住屏幕，不会打断已就绪的体感击发', () => {
  const page = game();
  page.steady();
  assert.equal(page.detector.armed, true);
  page.pointer('pointerdown');
  page.flick();
  assert.equal(page.gun.attempts, 1);
});

test('静止按住时轻微手指抖动不会阻断上挑击发', () => {
  const page = game();
  page.steady();
  page.pointer('pointerdown');
  page.pointer('pointermove', { x: 302, y: 202 });
  page.flick();
  assert.equal(page.gun.attempts, 1);
});

test('待击发时按住并移动手指，仍可上挑击发且保留视角拖动', () => {
  const page = game();
  page.steady();
  page.pointer('pointerdown');
  page.pointer('pointermove', { y: 230 });
  assert.notEqual(page.model.touch.heldX, 0);
  page.flick();
  assert.equal(page.gun.attempts, 1);
});

test('上挑过程中手指横向滑动超过阈值，不会丢失已经积累的体感动作', () => {
  const page = game();
  page.steady();
  page.pointer('pointerdown');
  page.sample(5190, 3);
  page.pointer('pointermove', { x: 312 });
  page.sample(5230, 7);
  page.sample(5270, 13);
  assert.equal(page.gun.attempts, 1);
});

test('先按住并拖动再握稳手机，也能在不松手的情况下上挑击发', () => {
  const page = game();
  page.pointer('pointerdown');
  page.pointer('pointermove', { y: 230 });
  page.steady();
  page.flick();
  assert.equal(page.gun.attempts, 1);
});

test('单纯长按或拖动画面，手机没有上挑时不会击发', () => {
  const page = game();
  page.pointer('pointerdown');
  page.steady();
  page.sample(8000);
  page.pointer('pointermove', { y: 230 });
  page.steady(8100);
  page.sample(12000);
  assert.equal(page.gun.attempts, 0);
  assert.equal(page.gun.ready, true);
});

test('未待击发时拖动仍中断体感，避免视角操作触发装填或收枪', () => {
  const page = game({ prepared: false });
  page.pointer('pointerdown');
  page.pointer('pointermove', { y: 230 });
  assert.equal(page.gestures.active(), true);
  page.steady();
  page.flick();
  assert.equal(page.gun.attempts, 0);
});

test('双指缩放期间暂停体感，全部松手后可重新上挑击发', () => {
  const page = game();
  page.steady();
  page.pointer('pointerdown');
  page.pointer('pointerdown', { id: 2, x: 400 });
  page.pointer('pointermove', { id: 2, x: 450 });
  assert.ok(page.model.touch.heldZoom > 1);
  assert.equal(page.detector.armed, false);
  page.flick();
  assert.equal(page.gun.attempts, 0);
  page.pointer('pointerup', { id: 2, x: 450 });
  page.pointer('pointerup');
  page.steady(6000);
  page.flick(6190);
  assert.equal(page.gun.attempts, 1);
});

for (const type of ['pointercancel', 'lostpointercapture']) {
  test(type + ' 清理拖动状态，不会永久阻断体感', () => {
    const page = game();
    page.pointer('pointerdown');
    page.pointer('pointermove', { y: 230 });
    page.pointer(type, { y: 230 });
    page.steady();
    page.flick();
    assert.equal(page.gun.attempts, 1);
  });
}

test('按住转轮仍然中断体感识别，拨轮不会触发射击', () => {
  const page = game({ prepared: false });
  page.steady();
  page.pointer('pointerdown', { x: 140, y: 100, target: page.wheelTarget });
  assert.ok(page.wheel.drag);
  assert.equal(page.gestures.active(), true);
  page.flick();
  assert.equal(page.gun.attempts, 0);
  page.pointer('pointerup', { x: 140, y: 100, target: page.wheelTarget });
  assert.equal(page.wheel.drag, null);
});
