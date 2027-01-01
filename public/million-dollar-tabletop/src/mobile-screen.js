// 浏览器原生全屏与方向锁：只在游戏中的用户手势下申请，失败不影响对局。
export function createMobileScreen(env = globalThis, {isActive = () => false} = {}) {
  const doc = env.document, root = doc?.documentElement;
  let entered = false, attempted = false, generation = 0, pending = null;
  let ownsFullscreen = false, locked = false, notice = '';
  const mobile = () => env.matchMedia ? env.matchMedia('(pointer: coarse)').matches : env.navigator?.maxTouchPoints > 0;
  const portrait = () => !!env.matchMedia?.('(orientation: portrait)').matches;
  const active = () => entered && isActive();
  function show(text = '') {
    notice = text;
    const hint = doc?.querySelector?.('#screen-hint');
    if (!hint) return;
    hint.hidden = !text;
    const message = hint.querySelector('[data-screen-message]');
    if (message) message.textContent = text;
  }
  function unlock() {
    if (locked) {try {env.screen?.orientation?.unlock?.();} catch {} locked = false;}
  }
  async function releaseFullscreen() {
    if (!ownsFullscreen) return;
    ownsFullscreen = false;
    if (doc?.fullscreenElement === root) {try {await doc.exitFullscreen?.();} catch {}}
  }
  function request() {
    if (!active() || !mobile()) return Promise.resolve();
    if (pending) return pending;
    attempted = true;
    const ticket = generation;
    const valid = () => active() && generation === ticket;
    // requestFullscreen 必须在点击的同步调用链内发起。
    pending = (async () => {
      try {
        if (doc.fullscreenElement !== root) {
          if (!root?.requestFullscreen) throw Error('fullscreen unavailable');
          await root.requestFullscreen();
          ownsFullscreen = true;
        }
        if (!valid() || doc.fullscreenElement !== root) {await releaseFullscreen();return;}
        if (!env.screen?.orientation?.lock) throw Error('orientation unavailable');
        await env.screen.orientation.lock('landscape');
        locked = true;
        if (!valid() || doc.fullscreenElement !== root) {unlock();await releaseFullscreen();return;}
        show();
      } catch {
        if (valid()) show(portrait() ? '浏览器未允许自动横屏，请将手机横过来；也可继续竖屏游玩。' : '已保留横屏布局，可随时重试全屏。');
      }
    })().finally(() => {pending = null;});
    return pending;
  }
  function enter() {
    if (entered || !mobile()) return pending || Promise.resolve();
    entered = true;attempted = false;generation++;
    if (env.navigator?.userActivation?.isActive) return request();
    if (portrait()) show('点击牌桌可尝试全屏横屏，也可将手机横过来。');
    return Promise.resolve();
  }
  async function leave() {
    entered = false;attempted = false;generation++;show();unlock();
    await releaseFullscreen();
  }
  doc?.addEventListener?.('click', event => {
    const control = event.target?.closest?.('[data-screen]');
    if (control?.dataset.screen === 'dismiss') return show();
    if (control?.dataset.screen === 'retry') return request();
    if (active() && !attempted) return request();
  }, {capture: true});
  doc?.addEventListener?.('fullscreenchange', () => {
    if (doc.fullscreenElement !== root) {ownsFullscreen = false;unlock();}
  });
  return {enter, request, leave, dismiss: () => show(), status: () => ({notice, entered, attempted, locked})};
}
