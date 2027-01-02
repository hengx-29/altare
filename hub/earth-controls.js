// 四元数轨迹球：拖动方向不受经纬度限制，也不会在两极翻转时卡住。
export function multiplyRotation(a, b) {
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  const q = [aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz];
  const length = Math.hypot(...q);
  return q.map(value => value / length);
}

export function rotationMatrix([x, y, z, w]) {
  return new Float32Array([
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w),
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w),
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y),
  ]);
}

export function globePoint(clientX, clientY, rect) {
  const x = (2 * (clientX - rect.left) / rect.width - 1) / 0.91;
  const y = (1 - 2 * (clientY - rect.top) / rect.height) / 0.91;
  const radius = Math.hypot(x, y);
  return radius > 1 ? [x / radius, y / radius, 0] : [x, y, Math.sqrt(1 - radius * radius)];
}

export function dragRotation(from, to) {
  // 逆向映射：屏幕上的地表跟随手指，而采样坐标向相反方向转。
  const [ax, ay, az] = to, [bx, by, bz] = from;
  const q = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx,
    1 + ax * bx + ay * by + az * bz];
  const length = Math.hypot(...q);
  if (length < 0.000001) {
    const axis = Math.abs(ax) < 0.9 ? [0, az, -ay] : [-az, 0, ax];
    const size = Math.hypot(...axis);
    return [...axis.map(value => value / size), 0];
  }
  return q.map(value => value / length);
}

export function bindEarthDrag(canvas, { getRotation, setRotation, onDragging }) {
  let gesture = null;
  canvas.addEventListener('pointerdown', event => {
    if (gesture || !event.isPrimary || event.button !== 0) return;
    const rect = canvas.getBoundingClientRect();
    gesture = { id: event.pointerId, point: globePoint(event.clientX, event.clientY, rect), rotation: [...getRotation()], rect };
    canvas.setPointerCapture(event.pointerId);
    canvas.classList.add('is-dragging');
    onDragging(true);
    event.preventDefault();
  });
  canvas.addEventListener('pointermove', event => {
    if (!gesture || gesture.id !== event.pointerId) return;
    const point = globePoint(event.clientX, event.clientY, gesture.rect);
    setRotation(multiplyRotation(gesture.rotation, dragRotation(gesture.point, point)));
    event.preventDefault();
  });
  function finish(event) {
    if (!gesture || gesture.id !== event.pointerId) return;
    gesture = null;
    canvas.classList.remove('is-dragging');
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    onDragging(false);
  }
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(name, finish);
}
