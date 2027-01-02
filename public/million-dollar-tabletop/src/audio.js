// 播报只能读取公开状态，不得读取 tokens/myTokens 或秘密选牌内容。
export function planAudio(previous, next) {
  if (!previous || !next) return []; // 初次加载及重连不补播历史
  const a = previous.game ?? previous, b = next.game ?? next;
  if (previous.code && next.code && previous.code !== next.code) return [];
  const events = [];
  {
    for (const m of next.members ?? []) {
      const old = previous.members?.find(p => p.id === m.id);
      if (!old) events.push({ sound: 'deal', text: m.name + '已入座' });
      else if (m.ready !== old.ready) events.push({ sound: 'tap', text: m.name + (m.ready ? '已准备' : '取消准备') });
      else if (m.connected !== old.connected) events.push({ sound: 'notice', text: m.name + (m.connected ? '已重新连接' : '暂时离线，等待重连') });
    }
    for (const m of previous.members ?? []) if (!(next.members ?? []).some(p => p.id === m.id)) events.push({ sound: 'tap', text: m.name + '已离开牌桌' });
  }
  if (!b.players) {
    if (a.players) events.push({ sound: 'flip', text: '已返回大厅，可以准备下一局' });
    return events;
  }
  if (!a.players) return [...events, { sound: 'deal', text: '全员就位，第一轮开始，请秘密派遣角色' }];
  const reset = (b.log?.at(-1)?.id ?? 0) < (a.log?.at(-1)?.id ?? 0) || b.round < a.round;
  const last = reset ? 0 : a.log?.at(-1)?.id ?? 0;
  const logs = (b.log ?? []).filter(e => e.id > last);
  for (const offer of next.offers ?? []) {
    const old = previous.offers?.find(o => o.id === offer.id);
    if (!old && offer.status === 'pending') events.push({ sound: 'tap', text: b.players[offer.from].name + '向' + b.players[offer.to].name + '出价' + offer.amount * 100 + '万，请求退出' });
    else if (old && offer.status !== old.status) events.push({ sound: 'tap', text: ({ accepted: '退出交易已接受', rejected: '退出交易已拒绝', expired: '退出交易已失效' })[offer.status] ?? '交易状态已更新' });
  }
  for (const p of b.players) {
    if (!reset && p.committed && !a.players[p.id]?.committed && a.phase === 'plan')
      events.push({ sound: 'deal', text: p.name + '已秘密派遣' });
    if (a.phase === 'vote' && p.id in (b.votes ?? {}) && !(p.id in (a.votes ?? {})))
      events.push({ sound: 'vote', text: p.name + (b.votes[p.id] ? '赞成开抢' : '选择继续谈判') });
  }
  const kinds = { money: 'cash', round: 'flip', claim: 'tap', offer: 'tap', vote: 'vote', win: 'payout', pending: 'notice', ability: 'role' };
  for (const e of logs) events.push({ sound: kinds[e.kind] ?? (b.phase === 'heist' ? 'role' : 'tap'), text: e.text });
  if (!logs.length && b.players.some((p, i) => p.money !== a.players[i]?.money)) events.push({ sound: 'cash', text: '现金已结算' });
  if (b.phase !== a.phase && !logs.length) events.push({ sound: 'flip', text: ({ plan: '新一轮开始，请秘密派遣', declarations: '开始轮流宣称身份', negotiation: '开始自由谈判', vote: '请全体玩家投票', heist: '开始抢劫，按角色顺序行动', payout: '准备分赃', summary: '本轮结算完成', gameover: '本局结束' })[b.phase] ?? '进入下一阶段' });
  else if (b.phase === 'heist' && b.heistStep !== a.heistStep && !logs.length) events.push({ sound: 'role', text: '当前角色行动完成，下一位' });
  return events;
}

const KEY = 'million-dollar-audio-v1';
export function createTableAudio(env = globalThis) {
  let settings = { effects: true, voice: true, volume: .7 };
  try { const saved = JSON.parse(env.localStorage?.getItem(KEY) ?? 'null'); if (saved) settings = { ...settings, ...saved }; } catch {}
  settings = { effects: settings.effects !== false, voice: settings.voice !== false, volume: Number.isFinite(settings.volume) ? Math.max(0, Math.min(1, settings.volume)) : .7 };
  let context, enabled = false, pending = [], speaking = false, timer, finish, waiters = [], request, generation = 0;
  let voiceStatus = "播报员：晓晓（神经网络 · 在线），需要联网合成。";
  const sources = new Set();
  const voiceAvailable = () => !!(env.fetch && (env.AudioContext || env.webkitAudioContext));
  const endpoint = () => env.location?.href ? new URL("./api/speech", env.location.href).href : "./api/speech";
  const status = text => { voiceStatus = text; const el = env.document?.querySelector('#voice-status'); if (el) el.textContent = text; };
  const caption = text => { const el = env.document?.querySelector('#audio-caption'); if (el) el.textContent = text; };
  function settle() { if (!speaking && !pending.length) { waiters.forEach(done => done()); waiters = []; } }
  function cancel() {
    generation++;
    pending = []; clearTimeout(timer);
    request?.abort(); request = null;
    const done = finish; finish = null; speaking = false;
    for (const source of sources) { try { source.stop(); } catch {} }
    sources.clear(); done?.(); settle();
  }
  function effect(kind) {
    if (!context || context.state !== 'running' || !settings.effects || !settings.volume) return;
    // 短噪声包络模拟纸张摩擦、发牌滑动与敲击，不含音乐。
    const patterns = { cash: [7, .085, .07, 1250], deal: [3, .07, .065, 2200], flip: [2, .1, .12, 1700], vote: [1, .06, .055, 650], role: [3, .09, .08, 450], payout: [9, .075, .065, 1400], notice: [2, .16, .09, 700], tap: [1, .04, .045, 1100] };
    const [count, gap, duration, frequency] = patterns[kind] ?? patterns.tap;
    try {
      for (let i = 0; i < count; i++) {
        const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * duration), context.sampleRate), data = buffer.getChannelData(0);
        for (let j = 0; j < data.length; j++) data[j] = (Math.random() * 2 - 1) * Math.sin(Math.PI * j / data.length);
        const source = context.createBufferSource(), filter = context.createBiquadFilter(), gain = context.createGain();
        source.buffer = buffer; filter.type = 'bandpass'; filter.frequency.value = frequency + i * 45; filter.Q.value = .6;
        const start = context.currentTime + i * gap;
        gain.gain.setValueAtTime(settings.volume * .23, start); gain.gain.exponentialRampToValueAtTime(.001, start + duration);
        source.connect(filter); filter.connect(gain); gain.connect(context.destination);
        sources.add(source); source.onended = () => { sources.delete(source); source.disconnect(); filter.disconnect(); gain.disconnect(); }; source.start(start);
      }
    } catch {} // 音频设备不可用不能影响对局
  }
  function drain() {
    if (speaking || !pending.length) return settle();
    const item = pending.shift(); caption(item.text); effect(item.sound);
    if (!enabled || !settings.voice || !settings.volume || !voiceAvailable() || context?.state !== 'running' || !context.decodeAudioData) return drain();
    speaking = true;
    const ticket = generation, controller = new AbortController();
    request = controller;
    let completed = false, source, gain;
    const done = () => {
      if (completed) return;
      completed = true; clearTimeout(timer);
      if (request === controller) request = null;
      if (source) { sources.delete(source); source.disconnect(); gain.disconnect(); }
      speaking = false; finish = null; drain();
    };
    const failed = () => {
      if (completed || ticket !== generation) return;
      status("晓晓在线语音暂不可用，请稍后试听；字幕和动作音效仍可使用。");
      caption(item.text + "（晓晓语音暂不可用）"); done();
    };
    finish = done;
    timer = setTimeout(() => { controller.abort(); failed(); }, 25000);
    void (async () => {
      try {
        const response = await env.fetch(endpoint(), { method: "POST", mode: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: item.text.slice(0, 220) }), signal: controller.signal });
        if (!response.ok || !response.headers.get("content-type")?.startsWith("audio/mpeg")) throw Error("speech unavailable");
        const bytes = await response.arrayBuffer();
        if (completed || ticket !== generation) return;
        const buffer = await context.decodeAudioData(bytes);
        if (completed || ticket !== generation) return;
        source = context.createBufferSource(); gain = context.createGain();
        source.buffer = buffer; gain.gain.value = settings.volume;
        source.connect(gain); gain.connect(context.destination);
        sources.add(source); source.onended = done;
        clearTimeout(timer);
        timer = setTimeout(() => { try { source.stop(); } catch {} done(); }, Math.min(120000, buffer.duration * 1000 + 2000));
        status("当前播报员：晓晓（神经网络 · 在线）。");
        source.start();
      } catch { failed(); }
    })();
  }
  async function unlock() {
    enabled = true;
    try { const Audio = env.AudioContext ?? env.webkitAudioContext; if (!context && Audio) context = new Audio(); if (context?.state === 'suspended') await context.resume(); } catch {}
  }
  function play(event, { replace = false } = {}) {
    if (replace) cancel();
    if (!enabled || env.document?.hidden) { caption(event.text); return Promise.resolve(); }
    if (pending.length >= 6) pending = pending.slice(-3);
    pending.push(event); drain(); return idle();
  }
  function idle() { return !speaking && !pending.length ? Promise.resolve() : new Promise(done => waiters.push(done)); }
  function transition(before, after, options = {}) {
    const events = planAudio(before, after); if (!events.length) return idle();
    return play({ sound: events.some(e => e.sound === 'cash') ? 'cash' : events.at(-1).sound, text: events.map(e => e.text).join('。').slice(0, 220) }, options);
  }
  function configure(patch) {
    settings = { ...settings, ...patch, volume: Math.max(0, Math.min(1, Number(patch.volume ?? settings.volume) || 0)) }; cancel();
    try { env.localStorage?.setItem(KEY, JSON.stringify(settings)); } catch {}
  }
  return { unlock, play, transition, idle, cancel, configure, get settings() { return { ...settings }; }, get voiceAvailable() { return voiceAvailable(); }, get voiceStatus() { return voiceStatus; } };
}

export function installAudioControls(audio, openPanel, env = globalThis) {
  const doc = env.document;
  function panel() {
    const s = audio.settings;
    openPanel('牌桌声音', '<div class="sound-settings"><p>播报员：晓晓（神经网络）。在线语音与动作音效可分别设置，保存在此浏览器。</p><label><input type="checkbox" data-audio="effects" ' + (s.effects ? 'checked' : '') + '> 动作音效（数钞、发牌、投票等）</label><label><input type="checkbox" data-audio="voice" ' + (s.voice ? 'checked' : '') + '> 晓晓在线语音播报</label><label>音量 <input type="range" min="0" max="1" step="0.05" value="' + s.volume + '" data-audio="volume" aria-label="声音音量"></label><p id="voice-status" role="status">' + (audio.voiceAvailable ? audio.voiceStatus : '当前浏览器不支持语音播放；字幕仍可使用。') + '</p><p>需要联网，公开动作文字会发送至微软 Edge 在线语音服务；秘密底牌不会发送或读出。</p><button class="secondary-btn" data-audio="test">试听晓晓和数钞</button></div>');
  }
  doc.addEventListener('pointerdown', () => { void audio.unlock(); }, { capture: true });
  doc.addEventListener('keydown', () => { void audio.unlock(); }, { capture: true });
  doc.addEventListener('click', e => {
    const control = e.target.closest('[data-audio]'); if (!control) return;
    void audio.unlock();
    if (control.dataset.audio === 'open') panel();
    if (control.dataset.audio === 'test') void audio.play({ sound: 'cash', text: '现金到账，祝你今晚满载而归。' }, { replace: true });
  });
  doc.addEventListener('change', e => { const key = e.target.dataset?.audio; if (['effects', 'voice', 'volume'].includes(key)) audio.configure({ [key]: key === 'volume' ? Number(e.target.value) : e.target.checked }); });
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) audio.cancel(); });
  env.addEventListener?.('beforeunload', () => audio.cancel());
}
