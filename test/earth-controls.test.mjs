import assert from 'node:assert/strict';
import test from 'node:test';
import { bindEarthDrag, dragRotation, globePoint, multiplyRotation, rotationMatrix } from '../hub/earth-controls.js';

const identity = [0, 0, 0, 1];
const close = (actual, expected) => {
  assert.equal(actual.length, expected.length);
  actual.forEach((value, i) => assert.ok(Math.abs(value - expected[i]) < 0.00001, `${value} ≠ ${expected[i]}`));
};
function transform(q, vector) {
  const m = rotationMatrix(q);
  return [0, 1, 2].map(row => m[row] * vector[0] + m[row + 3] * vector[1] + m[row + 6] * vector[2]);
}

test('轨迹球拖动让地表跟随手指，横竖和对跖点均可旋转，反向拖回恢复原姿态', () => {
  const center = [0, 0, 1];
  for (const end of [[0.6, 0, 0.8], [0, 0.8, 0.6], [0.6, 0.8, 0], [0, 0, -1]]) {
    const drag = dragRotation(center, end);
    close(transform(drag, end), center);
    close(transform(multiplyRotation(drag, dragRotation(end, center)), center), center);
  }
  const rect = { left: 10, top: 20, width: 200, height: 200 };
  close(globePoint(110, 120, rect), center);
  assert.ok(Math.abs(Math.hypot(...globePoint(500, -500, rect)) - 1) < 0.00001);
});

test('持续拖动累计姿态后保持正交，不会拉伸地球', () => {
  let q = identity;
  const step = dragRotation([0, 0, 1], [0.3, 0.4, Math.sqrt(0.75)]);
  for (let i = 0; i < 10000; i++) q = multiplyRotation(q, step);
  assert.ok(Math.abs(Math.hypot(...q) - 1) < 0.00001);
  const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(axis => transform(q, axis));
  for (const axis of axes) assert.ok(Math.abs(Math.hypot(...axis) - 1) < 0.00001);
  assert.ok(Math.abs(axes[0].reduce((sum, value, i) => sum + value * axes[1][i], 0)) < 0.00001);
});

test('触摸取消或丢失捕获会结束旋转手势，忽略第二根手指及右键，之后可重新拖动', () => {
  const handlers = new Map(), classes = new Set(), captures = new Set(), changes = [];
  let q = identity, updates = 0;
  const canvas = {
    addEventListener: (name, callback) => handlers.set(name, callback),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }),
    classList: { add: value => classes.add(value), remove: value => classes.delete(value) },
    setPointerCapture: id => captures.add(id), hasPointerCapture: id => captures.has(id), releasePointerCapture: id => captures.delete(id),
  };
  bindEarthDrag(canvas, { getRotation: () => q, setRotation(value) { q = value; updates++; }, onDragging: value => changes.push(value) });
  const event = (extra = {}) => ({ pointerId: 1, isPrimary: true, button: 0, clientX: 100, clientY: 100, preventDefault() {}, ...extra });
  handlers.get('pointerdown')(event({ button: 2 }));
  assert.equal(changes.length, 0);
  handlers.get('pointerdown')(event());
  close(q, identity);
  handlers.get('pointermove')(event({ pointerId: 2, clientX: 140 }));
  assert.equal(updates, 0);
  handlers.get('pointermove')(event({ clientX: 140, clientY: 130 }));
  assert.equal(updates, 1);
  handlers.get('pointercancel')(event());
  assert.deepEqual(changes, [true, false]);
  assert.equal(captures.size, 0);assert.equal(classes.size, 0);
  handlers.get('pointermove')(event({ clientX: 160 }));assert.equal(updates, 1);
  handlers.get('pointerdown')(event());handlers.get('lostpointercapture')(event());
  assert.deepEqual(changes, [true, false, true, false]);
  handlers.get('pointerdown')(event());handlers.get('pointerup')(event());
  assert.deepEqual(changes, [true, false, true, false, true, false]);
});
