import { createDemo, stepDemo, DEMO_CONVENTIONS } from "./demo.js";
import { playerView } from "./player-view.js";
import { ROLES, UNCERTAINTIES, ROLE_ORDER } from "./data.js";
import { esc, cash, icon, lootDetailView } from "./ui.js";
import { header, homeView, lobbyView, tableView, handView, demoSettings, resultTable, actionDetails, moreView, eventDetailView } from "./online-view.js";
import { createTableAudio, installAudioControls } from "./audio.js";
import { teachingDelay, phaseLesson, actionFeedback, turnInfo, stageNotice, heistOrderView, heistEventView, winnerView } from "./experience.js";
import { RELEASE } from "./release.js";
import { createMobileScreen } from "./mobile-screen.js";
import { roomForms } from "./online-view.js";
import { catalogView, cardDetail } from "./card-catalog.js";

const sound = createTableAudio();

const $ = (s) => document.querySelector(s),
  app = $("#online-app"),
  modal = $("#online-modal"),
  KEY = "million-dollar-lan-seat-v2";
const gameURL = (path) => new URL(path.replace(/^\/+/, ""), location.href).href;
let mode = "home",
  info = null,
  snapshot = null,
  credential = null,
  demo = null,
  demoTimer = null,
  demoGeneration = 0,
  streamController = null,
  streamGeneration = 0,
  pulseTimer = null,
  roomEntryPending = false;
const ui = {
  busy: false,
  connected: false,
  selected: [],
  delta: {},
  playing: false,
  speed: 850,
  perspective: 4,
  chat: "",
  error: null,
  panel: null,
  resumeAfterPanel: false,
  demoHold: 850,
  pendingAction: null,
  teaching: true,
  lesson: "",
  seenPhases: new Set(),
  feedback: null,
  notices: new Set(),
};
const mobileScreen = createMobileScreen(globalThis, {isActive: () => mode === "demo" || mode === "room"});
function toast(text) {
  const feedback = modal.open ? modal.querySelector("[data-panel-feedback]") : null;
  if (feedback) {feedback.hidden=false;feedback.textContent=text;return;}
  const el = $("#toast");
  el.textContent = text;
  el.classList.add("toast-visible");
  clearTimeout(ui.toast);
  ui.toast = setTimeout(() => el.classList.remove("toast-visible"), 4000);
}
function saveSeat() {
  try {
    if (credential) sessionStorage.setItem(KEY, JSON.stringify(credential));
    else sessionStorage.removeItem(KEY);
  } catch {
    toast("当前浏览器不能保存席位，刷新前请保持页面打开。");
  }
}
function receive(next, { silent = false } = {}) {
  if (
    snapshot &&
    next.code === snapshot.code &&
    next.revision < snapshot.revision
  )
    return;
  if (snapshot?.game && next.game && snapshot.code === next.code) {
    // 操作响应与实时推送可能携带同一版本，重复送达不清除当前动作。
    if (next.revision !== snapshot.revision) {
      ui.feedback = silent ? null : actionFeedback(snapshot.game,next.game);
      ui.delta = {};
      next.game.players.forEach((p, i) => {
        const before = snapshot.game.players[i]?.money;
        if (before !== undefined && p.money !== before)
          ui.delta[i] = p.money - before;
      });
    }
  } else {ui.feedback = null;ui.delta = {};}
  if (
    snapshot?.game?.phase !== next.game?.phase ||
    snapshot?.game?.round !== next.game?.round ||
    next.game?.players[next.self].committed
  )
    ui.selected = [];
  if (silent) sound.cancel();
  else void sound.transition(snapshot, next);
  if (!snapshot?.game || snapshot.code !== next.code || !next.game || next.game.round < snapshot.game.round || (snapshot.game.phase === "gameover" && next.game.phase === "plan")) ui.notices.clear();
  snapshot = next;
  ui.error = null;
  render();
}
function render() {
  document.body?.classList.toggle("home-active", mode === "home");
  document.body?.classList.toggle("table-active",mode === "demo" || (mode === "room" && !!snapshot?.game));
  if (mode === "demo" || mode === "room") void mobileScreen.enter();
  else if (mobileScreen.status().entered) void mobileScreen.leave();
  if (mode === "demo") {
    const s = playerView(demo.game, ui.perspective);
    snapshot = null;
    app.innerHTML =
      header("demo", true, s, ui) +
      tableView(
        {
          game: s,
          self: s.self,
          host: 0,
          code: "DEMO",
          revision: demo.step,
          paused: false,
          offers: [],
          members: [],
        },
        { ...ui, demo: true, step: demo.step, narration: demo.narration },
      );
  } else if (mode === "room" && snapshot) {
    app.innerHTML =
      header("room", ui.connected, snapshot.game) +
      (snapshot.game
        ? tableView(snapshot, { ...ui, demo: false })
        : lobbyView(snapshot));
  } else
    app.innerHTML =
      header("home", false) +
      homeView({ ...info, addresses: inviteURLs() }) +
      (credential
        ? `<div class="resume-bar">已保留房间 ${esc(credential.code)} 的原座位。<button class="secondary-btn" data-do="resume">重新连接原座位</button></div>`
        : "");
  if (ui.error) {
    const e = document.createElement("div");
    e.className = "connection-banner";
    e.textContent = ui.error;
    app.prepend(e);
  }
  const chat = $("#chat-form input");
  if (chat) chat.value = ui.chat;
  if (modal.open && ["hand", "decision", "negotiation"].includes(ui.panel)) {
    const current = currentTable();
    if (!current) closeModal();
    else {
      const focusedRole = document.activeElement?.dataset?.role;
      const focusedChat = document.activeElement?.name === "text";
      const caret = focusedChat ? document.activeElement.selectionStart : null;
      if (ui.panel === "hand") setModalContent("我的私有手牌 · 关闭即收起", handView(current, { ...ui, demo: mode === "demo" }));
      else if (ui.panel === "negotiation" && current.game.phase === "negotiation") setModalContent("谈判与待处理交易", actionDetails(current, ui));
      else if (ui.panel === "decision" && ui.panelKey === decisionKey(current.game)) setModalContent("当前选择", actionDetails(current, ui));
      else return closeModal();
      const input = modal.querySelector?.('#chat-form input');
      if (input) {
        input.value = ui.chat;
        if (focusedChat) { input.focus(); input.setSelectionRange(caret, caret); }
      }
      if (focusedRole) modal.querySelector?.(`[data-role="${focusedRole}"]`)?.focus();
    }
  }
  const current = currentTable();
  if (current) {
    const notice = stageNotice(current.game,ui.notices);
    if (notice) openModal(notice.title,notice.body,notice.kind);
    else if (modal.open && ui.panel === "heist-order") {
      if (current.game.phase === "heist") setModalContent("抢劫事件顺序",heistEventView(current.game,ui.heistEvent));
      else closeModal();
    }
    else if (modal.open && ui.panel === "victory" && current.game.phase !== "gameover") closeModal();
    else if (modal.open && ui.panel === "loot") setModalContent("本轮赃物牌",lootDetailView(current.game.loot));
  } else if (modal.open && ["heist-order","victory","loot"].includes(ui.panel)) closeModal();
}
function stopDemo() {
  ui.resumeAfterPanel = false;
  demoGeneration++;
  sound.cancel();
  clearTimeout(demoTimer);
  demoTimer = null;
  ui.playing = false;
}
function scheduleDemo() {
  const generation = ++demoGeneration;
  clearTimeout(demoTimer);
  if (!ui.playing || mode !== "demo" || demo.game.phase === "gameover") {
    if (demo?.game.phase === "gameover") ui.playing = false;
    return;
  }
  demoTimer = setTimeout(async () => {
    if (ui.speed >= 850) await sound.idle();
    if (generation !== demoGeneration || !ui.playing || mode !== "demo") return;
    advanceDemo();
    scheduleDemo();
  }, ui.speed >= 850 ? ui.demoHold : ui.speed);
}
function advanceDemo() {
  if (!demo || demo.game.phase === "gameover") return;
  const before = demo.game.players.map((p) => p.money);
  const previous = demo.game;
  try {
    demo = stepDemo(demo);
    const first = !ui.seenPhases.has(demo.game.phase);
    ui.lesson = ui.teaching && first ? phaseLesson(demo.game.phase) : "";
    ui.demoHold = teachingDelay(previous, demo.game, ui.speed, ui.teaching ? ui.seenPhases : new Set([demo.game.phase]));
    ui.seenPhases.add(demo.game.phase);
    ui.feedback = actionFeedback(playerView(previous,ui.perspective),playerView(demo.game,ui.perspective));
    void sound.transition(playerView(previous, ui.perspective), playerView(demo.game, ui.perspective), { replace: ui.speed < 850 });
    ui.delta = {};
    demo.game.players.forEach((p, i) => {
      if (p.money !== before[i]) ui.delta[i] = p.money - before[i];
    });
    if (demo.game.phase === "gameover") ui.playing = false;
    render();
  } catch (e) {
    stopDemo();
    toast("演示已暂停：" + e.message);
    render();
  }
}
function startDemo(count) {
  if (roomEntryPending) return toast("正在连接房间，请稍候。");
  const requested = Number(count || $("#demo-count")?.value || 6);
  const n =
    Number.isInteger(requested) && requested >= 3 && requested <= 9
      ? requested
      : 6;
  stopDemo();
  disconnect();
  mode = "demo";
  ui.notices.clear();
  demo = createDemo(n);
  ui.perspective = Math.min(4, n - 1);
  ui.playing = true;
  ui.delta = {};
  ui.selected = [];
  ui.busy = false;
  ui.error = null;
  ui.seenPhases = new Set([demo.game.phase]);
  ui.lesson = ui.teaching ? phaseLesson(demo.game.phase) : "";
  ui.feedback = null;
  ui.demoHold = ui.speed + (ui.teaching ? 1800 : 0);
  closeModal();
  render();
  void sound.play({ sound: "deal", text: "自动演示开始，藏好底牌，准备行动。" }, { replace: true });
  scheduleDemo();
}
function disconnect() {
  streamGeneration++;
  streamController?.abort();
  streamController = null;
  clearTimeout(pulseTimer);
  ui.connected = false;
}
async function pulse(generation) {
  if (mode !== "room" || !credential || generation !== streamGeneration) return;
  try {
    const result = await api(`/api/rooms/${credential.code}/presence`, {
      session: credential.session,
    });
    if (generation !== streamGeneration) return;
    const reconnected = !ui.connected;
    ui.connected = true;
    ui.error = null;
    if (reconnected) render();
    if (snapshot && result.revision > snapshot.revision)
      receive(
        await api(`/api/rooms/${credential.code}/state`, {
          session: credential.session,
        }),
        { silent: reconnected },
      );
  } catch {
    if (generation !== streamGeneration) return;
    ui.connected = false;
    ui.error = "网络暂时不可达，正在恢复原座位。";
    render();
  }
  if (generation === streamGeneration)
    pulseTimer = setTimeout(() => pulse(generation), 2500);
}
async function api(path, { body, session } = {}) {
  const res = await fetch(gameURL(path), {
    mode: "same-origin",
    referrerPolicy: "strict-origin",
    method: body ? "POST" : "GET",
    signal: AbortSignal.timeout(6000),
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(session ? { Authorization: `Bearer ${session}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json();
  if (!res.ok) {
    if (data.snapshot) receive(data.snapshot);
    const e = new Error(data.error || "请求失败");
    e.status = res.status;
    throw e;
  }
  return data;
}
async function connect() {
  if (!credential) return;
  stopDemo();
  disconnect();
  mode = "room";
  ui.busy = true;
  ui.error = null;
  try {
    const next = await api(`/api/rooms/${credential.code}/state`, {
      session: credential.session,
    });
    snapshot = null;
    receive(next);
    ui.busy = false;
    render();
    void watch();
    if (ui.panel === "online") closeModal(true);
  } catch (e) {
    ui.busy = false;
    ui.error = e.message;
    if (e.status === 401 || e.status === 404) {
      credential = null;
      saveSeat();
      snapshot = null;
      mode = "home";
    }
    render();
    toast(e.message);
  }
}
async function watch() {
  const generation = ++streamGeneration;
  let wait = 600;
  void pulse(generation);
  while (mode === "room" && credential && generation === streamGeneration) {
    streamController = new AbortController();
    try {
      const response = await fetch(gameURL(`/api/rooms/${credential.code}/events`), {
        mode: "same-origin",
        referrerPolicy: "strict-origin",
        headers: { Authorization: `Bearer ${credential.session}` },
        signal: streamController.signal,
      });
      if (!response.ok) {
        const data = await response.json();
        const e = new Error(data.error || "连接失败");
        e.status = response.status;
        throw e;
      }
      ui.connected = true;
      ui.error = null;
      wait = 600;
      render();
      const reader = response.body.getReader(),
        decoder = new TextDecoder();
      let buffer = "";
      let initialSnapshot = true;
      while (generation === streamGeneration) {
        const part = await reader.read();
        if (part.done) throw new Error("连接中断，正在恢复原座位");
        buffer += decoder.decode(part.value, { stream: true });
        let boundary;
        while ((boundary = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          const line = block.split("\n").find((l) => l.startsWith("data:"));
          if (line) {
            receive(JSON.parse(line.slice(5)), { silent: initialSnapshot });
            initialSnapshot = false;
            ui.connected = true;
          }
        }
      }
    } catch (e) {
      if (generation !== streamGeneration || e.name === "AbortError") return;
      ui.connected = false;
      if (e.status === 401 || e.status === 404) {
        ui.error = e.message;
        credential = null;
        saveSeat();
        snapshot = null;
        mode = "home";
        render();
        return;
      }
      ui.error = "连接已断开，正在自动重连原座位；请保留此标签页。";
      render();
    }
    await new Promise((r) => setTimeout(r, wait));
    wait = Math.min(wait * 1.5, 5000);
  }
}
async function send(action) {
  if (mode !== "room" || !credential || !snapshot || ui.busy) return;
  if (!ui.connected) {
    toast("请等待连接恢复，席位已经保留。");
    return;
  }
  ui.busy = true;
  render();
  const envelope = {
    action,
    revision: snapshot.revision,
    requestId:
      globalThis.crypto?.randomUUID?.() ||
      `${Date.now()}-${Math.random().toString(36).slice(2)}`,
  };
  try {
    const next = await api(`/api/rooms/${credential.code}/action`, {
      body: envelope,
      session: credential.session,
    });
    if (next.left) {
      disconnect();
      credential = null;
      saveSeat();
      snapshot = null;
      mode = "home";
    } else receive(next);
  } catch (e) {
    toast(e.message);
    if (!e.status) {
      ui.error = "操作结果暂未确认；请等待重连后检查最新状态，再决定下一步。";
    }
  } finally {
    ui.busy = false;
    render();
  }
}
function currentTable() {
  if (mode === "demo" && demo) return { game: playerView(demo.game, ui.perspective), paused: false };
  return mode === "room" && snapshot?.game ? snapshot : null;
}
function setModalContent(title, body) {
  modal.classList.toggle("hand-drawer", ui.panel === "hand");
  modal.innerHTML = `<div class="modal-head"><h2>${title}</h2><button class="icon-btn" data-do="close" aria-label="关闭面板">${icon("close", 16)}</button></div><div class="modal-body"><p class="panel-feedback" data-panel-feedback role="alert" hidden></p>${body}</div>`;
}
function openModal(title, body, panel = null) {
  ui.panel = panel;
  ui.pendingAction = null;
  if (!modal.open && mode === "demo") {
    ui.resumeAfterPanel = ui.playing;
    ui.playing = false;
    sound.cancel();
    scheduleDemo();
    render();
  }
  setModalContent(title, body);
  if (!modal.open) modal.showModal();
}
function finishPanel() {
  if (modal.open) return;
  const resume = ui.resumeAfterPanel;
  ui.resumeAfterPanel = false;
  ui.panel = null;
  ui.pendingAction = null;
  if (resume && mode === "demo" && demo?.game.phase !== "gameover") {
    ui.playing = true;
    scheduleDemo();
  }
  render();
}
function closeModal(force = false) {
  if (roomEntryPending && !force) return toast("正在连接房间，请稍候。");
  if (modal.open) modal.close();
  finishPanel();
}
function openHand() {
  const current = currentTable();
  if (!current) return;
  openModal("我的私有手牌 · 关闭即收起", handView(current, { ...ui, demo: mode === "demo" }), "hand");
}
function decisionKey(s) {
  return [s.round,s.phase,s.declaration?.token,s.heistStep,s.ability?.owner].join(":");
}
function confirmAction(action, description) {
  openModal("请确认操作", `<p>${esc(description)}</p><div class="button-row"><button class="secondary-btn" data-do="close">取消</button><button class="primary-btn" data-do="confirm-action">确认执行</button></div>`);
  ui.pendingAction = {action,revision:snapshot?.revision};
}
modal.addEventListener("close", finishPanel);
modal.addEventListener("cancel", event => {
  if (roomEntryPending) {event.preventDefault();toast("正在连接房间，请稍候。");}
});
function help() {
  openModal(
    "玩法、练习边界与连接",
    `<p>依据<a href="https://www.bilibili.com/video/BV1Uwxk6wE8u/" target="_blank" rel="noopener noreferrer">指定B站教学视频</a>与当前版本规则引擎实现。3–9人，1000万开局，任意时候5000万即胜，最多五轮比较资产。</p><h3>一轮怎么走</h3><p>谋划：每角色200万保证金，匿名洗牌留一暗牌。谈判：顺时针宣称，可以说谎、当场给钱、协商退出。首领发起投票，至少半数同意就开抢。抢劫：按下面顺序如实亮牌，同角色全部淘汰。分赃：奖励先入中央，再按角色向上凑整分配。</p><p>本桌补充规则：最低资产并列时，按原始座位顺序取第一位担任下一轮首领。</p>${ROLE_ORDER.map((r) => `<div class="rules-row"><b style="color:${ROLES[r].color}">${ROLES[r].symbol} ${ROLES[r].name}</b><p>${ROLES[r].description}</p></div>`).join("")}<h3>朋友怎么连</h3><p>所有玩家打开同一个游戏网址，用名字和房间码入座。线上游玩不要求同一Wi-Fi。本机跨设备游玩时，请使用朋友可以访问的局域网地址；127.0.0.1只指向各自设备，不能用于邀请朋友。</p><p>刷新会自动用当前标签页的凭据恢复座位。请保持原标签页，不要清除会话存储。服务器重启会清空在线房间，需重新建房。开局后掉线保留座位并暂停全桌，不减少人数或擅自接管。</p><h3>练习牌库与待确认规则</h3>${UNCERTAINTIES.map((x) => `<div class="pending-item"><h3>${x.title}</h3><p>${x.detail}</p></div>`).join("")}<h3>自动演示的处理约定</h3><div class="notice">${DEMO_CONVENTIONS}</div><p>自动演示使用确定性脚本，展示玩法与交互；没有把脚本描述为真人策略。联机的房间状态只在服务器内存中维护。</p>`,
  );
}
function inviteURLs() {
  const page = new URL(gameURL("play.html"));
  if (["localhost", "127.0.0.1", "[::1]"].includes(page.hostname) && info?.addresses?.length) {
    return info.addresses.map((address) => {
      const url = new URL(page);
      url.hostname = new URL(address).hostname;
      return url.href;
    });
  }
  return [page.href];
}
function invite() {
  const urls = inviteURLs();
  openModal(
    "把朋友叫到这张桌",
    `<p>房间码 <strong style="font-size:30px;letter-spacing:5px;color:var(--gold)">${snapshot.code}</strong></p><p>朋友打开以下游戏地址，再输入房间码：</p>${urls.map((url) => `<div class="notice"><a href="${esc(url)}?room=${snapshot.code}" target="_blank" rel="noopener">${esc(url)}?room=${snapshot.code}</a></div>`).join("")}<p>这些链接只含房间码，不含你的座位凭据。朋友要用自己的名字加入。</p><button class="secondary-btn" data-do="copy-code">复制房间码</button>`,
  );
}
function transaction(type) {
  const s = snapshot.game,
    self = s.self;
  if (type === "offer")
    openModal(
      "给对方一个退出价码",
      `<form id="offer-form"><p>交易发送后，对方必须在自己的设备上接受。未接受时不扣钱；接受时原子完成支付、退保证金和退出。</p><label class="field"><span>选择对方的一个角色（仅按其公开宣称）</span><select name="token">${s.tokens
        .filter((t) => t.owner !== self && !t.withdrawn)
        .map(
          (t) =>
            `<option value="${t.id}">${esc(s.players[t.owner].name)} · 第${t.slot + 1}角色 · 宣称${ROLES[t.claim]?.name || "未宣称"}</option>`,
        )
        .join(
          "",
        )}</select></label><label class="field"><span>出价（百万美金，1 = 100万）</span><input name="amount" type="number" min="0" max="${s.players[self].money}" step="1" value="1" required></label><button class="primary-btn" type="submit">发送退出交易</button></form>`,
    );
  if (type === "transfer")
    openModal(
      "当场转账",
      `<form id="online-transfer"><p>直接转入对方资产，不自动退出角色。对方达到5000万会立即获胜。</p><label class="field"><span>收款玩家</span><select name="to">${s.players
        .filter((p) => p.id !== self)
        .map((p) => `<option value="${p.id}">${esc(p.name)}</option>`)
        .join(
          "",
        )}</select></label><label class="field"><span>金额（百万美金）</span><input name="amount" type="number" min="1" max="${s.players[self].money}" step="1" value="1" required></label><button class="primary-btn" type="submit">立即转账</button></form>`,
    );
  if (type === "withdraw")
    openModal(
      "退出一个角色，取回保证金",
      `<form id="online-withdraw"><p>退出只影响选中的角色，取回200万保证金，不再参加本轮抢劫分赃。你仍然有投票权。</p><label class="field"><span>本人真实角色</span><select name="token">${s.myTokens
        .filter((t) => !t.withdrawn)
        .map(
          (t) =>
            `<option value="${t.id}">第${t.slot + 1}个角色 · ${ROLES[t.role].name}</option>`,
        )
        .join(
          "",
        )}</select></label><button class="danger-btn" type="submit">确认这个角色退出</button></form>`,
    );
}
function ruling() {
  const r = snapshot.game.ruling;
  if (!r) return;
  let fields = "";
  if (r.kind === "leader-tie" || r.kind === "simultaneous-win")
    fields = `<label class="field"><span>本桌选定玩家</span><select name="choice">${r.choices.map((i) => `<option value="${i}">${esc(snapshot.game.players[i].name)}</option>`).join("")}</select></label>`;
  else if (r.kind === "no-survivors")
    fields =
      '<div class="notice warning">仅当本桌明确同意“丢弃赃款”时确认；这是补充约定，不是视频已确认的规则。</div>';
  else if (r.kind === "ability-order")
    fields = r.choices
      .map(
        (_, i) =>
          `<label class="field"><span>第${i + 1}个行动的暴徒</span><select name="order-${i}">${r.choices
            .map((id, j) => {
              const t = snapshot.game.tokens.find((t) => t.id === id);
              return `<option value="${id}" ${i === j ? "selected" : ""}>${esc(snapshot.game.players[t.owner].name)} · 第${t.slot + 1}角色</option>`;
            })
            .join("")}</select></label>`,
      )
      .join("");
  else
    fields = `<div class="notice warning">仅在本桌明确同意补足余额后使用人工补齐工具。不接受补齐约定时请保持暂停。</div><label class="field"><span>裁定后余额（百万美金，至少${r.required}）</span><input type="number" name="balance" min="${r.required}" max="1000" value="${r.required}" step="1" required></label>`;
  openModal(
    "房主记录本桌裁定",
    `<form id="online-ruling"><p>${esc(r.message)}</p>${fields}<label class="field"><span>本桌明确同意的处理方式（所有人可见）</span><textarea name="note" maxlength="150" required placeholder="请记录本桌商定的补充规则"></textarea></label><button class="primary-btn" type="submit">公开记录裁定并继续</button></form>`,
  );
}
function publicLog() {
  return mode === "demo" ? demo.game.log : snapshot?.game?.log || [];
}
function exportLog() {
  const s = mode === "demo" ? demo.game : snapshot.game,
    data = {
      source: "BV1Uwxk6wE8u",
      mode,
      room: mode === "room" ? snapshot.code : null,
      round: s.round,
      phase: s.phase,
      players: s.players.map((p) => ({
        name: p.name,
        moneyInMillions: p.money,
      })),
      winner: s.winner,
      deck: s.deckType === "designed-v1" ? "参考资料＋原创补全牌库 v1" : s.deckType === "verified-practice" ? "教学复现：已确认练习牌×5" : "用户补充牌堆",
      events: publicLog(),
      notes: mode === "room" ? snapshot.notes : [],
      demoConventions: mode === "demo" ? DEMO_CONVENTIONS : undefined,
    },
    blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    }),
    url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = "百万美金-公开对局记录.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

document.addEventListener("click", async (e) => {
  if (roomEntryPending) return toast("正在连接房间，请稍候。");
  const card = e.target.closest('[data-action="select-role"]');
  if (card && !card.disabled && mode === "room") {
    const r = card.dataset.role;
    if (ui.selected.includes(r))
      ui.selected = ui.selected.filter((x) => x !== r);
    else if (snapshot.game.slotsPerPlayer === 1) ui.selected = [r];
    else if (ui.selected.length < 2) ui.selected.push(r);
    else return toast("三人局每人选两种不同角色。");
    void sound.play({ sound: "deal", text: "秘密选牌已更新" }, { replace: true });
    render();
    return;
  }
  const el = e.target.closest("[data-do]");
  if (!el || el.disabled) return;
  const action = el.dataset.do;
  if (action === "close") return closeModal();
  if (action === "multiplayer") {
    if (mode === "room" && snapshot) return invite();
    if (mode === "room" && credential) return connect();
    if (mode === "demo") return confirmAction({type:"ONLINE"},"将离开当前演示进入联机，当前演示进度不会保留。是否继续？");
    return openModal("联机 · 创建或加入",roomForms(),"online");
  }
  if (action === "cards") return openModal("所有卡片",catalogView(el.dataset.category),"cards");
  if (action === "card-detail") return openModal("卡片详情",cardDetail(el.dataset.card),"cards");
  if (action === "release") return openModal("版本与更新", `<p><b>v${RELEASE.version}</b> · ${RELEASE.title}</p><p>全新游戏大厅、原创分赃封面、联机弹窗与分类卡片图鉴。上一发布标签：${RELEASE.previous}。</p><p>需要回退时告诉维护者目标版本即可，Git 标签保存对应代码；重新部署会重建在线房间。</p>`);
  if (action === "confirm-action") {
    const pending = ui.pendingAction;
    if (!pending) return;
    ui.pendingAction = null;
    if (pending.action.type === "DEMO") return startDemo(pending.action.count);
    if (pending.action.type === "ONLINE") return openModal("联机 · 创建或加入",roomForms(),"online");
    if (!snapshot || pending.revision !== snapshot.revision) {
      closeModal();
      return toast("牌桌状态已更新，请重新核对操作。");
    }
    closeModal();
    return send(pending.action);
  }
  if (action === "help") return help();
  if (action === "hand") return openHand();
  if (action === "loot" && currentTable()) return openModal("本轮赃物牌",lootDetailView(currentTable().game.loot),"loot");
  if (action === "heist-event" && currentTable()?.game.phase === "heist") {ui.heistEvent=el.dataset.event;return openModal("抢劫事件顺序",heistEventView(currentTable().game,ui.heistEvent),"heist-order");}
  if (action === "heist-order" && currentTable()) {ui.heistEvent=null;return openModal("抢劫事件顺序",heistOrderView(currentTable().game),"heist-order");}
  if (action === "victory" && currentTable()) return openModal("本局获胜者",winnerView(currentTable().game),"victory");
  if (action === "more") {
    const current = currentTable();
    openModal(current ? "更多功能" : "设置",moreView(current,{...ui,demo:mode === "demo",home:!current}));
    return;
  }
  if (action === "event-detail") {
    if (mode === "demo") return openModal("完整动作说明",eventDetailView(currentTable().game,{...ui,narration:demo.narration}));
    if (snapshot?.game) openModal("完整消息",`<h3>${esc(turnInfo(snapshot.game,{host:snapshot.host}).title)}</h3><p>${esc(turnInfo(snapshot.game,{host:snapshot.host}).next)}</p><p>${esc(snapshot.game.ruling?.message || phaseLesson(snapshot.game.phase))}</p><p>${esc(ui.feedback?.text || snapshot.game.log.at(-1)?.text || "尚无动作")}</p>${["summary","gameover"].includes(snapshot.game.phase) ? resultTable(snapshot.game) : ""}`);
    return;
  }
  if (action === "negotiation" && snapshot?.game?.phase === "negotiation") return openModal("谈判与待处理交易", actionDetails(snapshot,ui),"negotiation");
  if (action === "decision" && snapshot?.game) {
    ui.panelKey = decisionKey(snapshot.game);
    return openModal("当前选择",actionDetails(snapshot,ui),"decision");
  }
  if (action === "standings") {
    const current = currentTable();
    if (current) openModal("资产明细", resultTable(current.game));
    return;
  }
  if (action === "demo-settings" && mode === "demo")
    return openModal("演示设置", demoSettings(currentTable().game, ui));
  if (action === "invite") return invite();
  if (action === "start-demo") {
    if (mode === "demo" || mode === "room") return confirmAction({type:"DEMO",count:6},"将离开当前画面并重新开始演示，当前演示进度不会保留。");
    return startDemo();
  }
  if (action === "toggle-demo") {
    ui.playing = !ui.playing;
    if (!ui.playing) sound.cancel();
    render();
    scheduleDemo();
    return;
  }
  if (action === "step-demo") {
    if (ui.playing) return;
    advanceDemo();
    return;
  }
  if (action === "restart-demo") return confirmAction({type:"DEMO",count:demo.game.players.length},"重新演示会清空当前演示进度，从第一轮开始。");
  if (action === "home") {
    stopDemo();
    disconnect();
    mode = "home";
    ui.error = null;
    closeModal();
    render();
    return;
  }
  if (action === "resume") return connect();
  if (action === "copy-code") {
    try {
      await navigator.clipboard.writeText(snapshot.code);
      toast("房间码已复制");
    } catch {
      toast("请手动复制上方房间码");
    }
    return;
  }
  if (action === "history") {
    openModal(
      "公开对局记录",
      `<p>不含未亮明角色的真实归属。</p>${publicLog()
        .map(
          (x) =>
            `<div class="log-item ${x.kind}"><small>${x.id}</small><span>${esc(x.text)}</span></div>`,
        )
        .join(
          "",
        )}<button class="secondary-btn" data-do="export">导出公开记录</button>`,
    );
    return;
  }
  if (action === "export") return exportLog();
  if (!snapshot || mode !== "room") return;
  if (action === "ready")
    return send({
      type: "READY",
      ready: !snapshot.members[snapshot.self].ready,
    });
  if (action === "leave") return send({ type: "LEAVE" });
  if (action === "start-room")
    return send({ type: "START", leader: Number($("#start-leader").value) });
  if (action === "commit") {
    closeModal();
    return send({ type: "COMMIT", roles: [...ui.selected] });
  }
  if (action === "claim") { closeModal(); return send({ type: "CLAIM", role: el.dataset.role }); }
  if (["offer", "transfer", "withdraw"].includes(action))
    return transaction(action);
  if (action === "accept") {
    const offer = snapshot.offers.find(o => o.id === el.dataset.offer && o.status === "pending");
    if (!offer || offer.to !== snapshot.self) return toast("这笔交易已更新，请查看最新状态。");
    return confirmAction({type:"ACCEPT",offer:offer.id},`接受后收取${cash(offer.amount)}万，并让第${offer.slot+1}个角色退出本轮；另退回200万保证金。`);
  }
  if (action === "reject")
    return send({
      type: action === "accept" ? "ACCEPT" : "REJECT",
      offer: el.dataset.offer,
    });
  if (action === "propose") return send({ type: "PROPOSE" });
  if (action === "yes" || action === "no")
    return send({ type: "VOTE", yes: action === "yes" });
  if (action === "resolve") return send({ type: "RESOLVE" });
  if (action === "ability") {
    closeModal();
    return send({
      type: "RESOLVE",
      ...(snapshot.game.ability.type === "role"
        ? { targetRole: el.dataset.target }
        : { targetToken: el.dataset.target }),
    });
  }
  if (action === "settle") return send({ type: "SETTLE" });
  if (action === "next") return send({ type: "NEXT" });
  if (action === "ruling") return ruling();
  if (action === "rematch") return send({ type: "REMATCH" });
});
document.addEventListener("submit", async (e) => {
  if (!e.target.matches("form")) return;
  e.preventDefault();
  if (roomEntryPending) return toast("正在连接房间，请稍候。");
  const form = e.target,
    data = new FormData(form);
  try {
    if (form.id === "create-room" || form.id === "join-room") {
      if (ui.busy) return;
      roomEntryPending = true;
      ui.busy = true;
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      try {
        credential = await api(
          form.id === "create-room"
            ? "/api/rooms"
            : `/api/rooms/${String(data.get("code")).trim()}/join`,
          { body: { name: String(data.get("name")) } },
        );
        saveSeat();
        await connect();
      } finally {
        roomEntryPending = false;
        ui.busy = false;
        button.disabled = false;
      }
      return;
    }
    if (form.id === "chat-form") {
      ui.chat = "";
      return send({ type: "SAY", text: String(data.get("text")) });
    }
    let a;
    if (form.id === "offer-form")
      a = {
        type: "OFFER",
        token: String(data.get("token")),
        amount: Number(data.get("amount")),
      };
    if (form.id === "online-transfer")
      a = {
        type: "TRANSFER",
        to: Number(data.get("to")),
        amount: Number(data.get("amount")),
      };
    if (form.id === "online-withdraw")
      a = { type: "WITHDRAW", token: String(data.get("token")) };
    if (form.id === "online-ruling") {
      const r = snapshot.game.ruling;
      if (!r) return closeModal();
      a = { type: "RULE", note: String(data.get("note")) };
      if (r.kind === "leader-tie" || r.kind === "simultaneous-win")
        a.choice = Number(data.get("choice"));
      else if (r.kind === "no-survivors") a.choice = "discard";
      else if (r.kind === "ability-order") {
        a.order = r.choices.map((_, i) => String(data.get(`order-${i}`)));
        a.choice = a.order[0];
      } else a.balance = Number(data.get("balance"));
    }
    if (a) {
      if (a.type === "TRANSFER") return confirmAction(a, `立即转给${snapshot.game.players[a.to].name} ${cash(a.amount)}万，款项即时到账，不会让角色退出。${snapshot.game.players[a.to].money + a.amount >= 50 ? "对方到账后将立即获胜。" : ""}`);
      if (a.type === "WITHDRAW") return confirmAction(a, "该角色退出本轮并退回200万保证金，此后不参与本轮抢劫分赃，仍可投票。");
      closeModal();
      return send(a);
    }
  } catch (err) {
    toast(err.message);
    ui.busy = false;
  }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "demo-mode" && mode === "demo") {
    ui.teaching = e.target.value !== "fast";
    ui.speed = ui.teaching ? 850 : 300;
    ui.lesson = ui.teaching ? phaseLesson(demo.game.phase) : "";
    ui.seenPhases.add(demo.game.phase);
    ui.demoHold = ui.speed + (ui.teaching ? 1800 : 0);
    sound.cancel();
    setModalContent("演示设置",demoSettings(currentTable().game,ui));
    scheduleDemo();
  }
  if (e.target.id === "demo-speed") {
    ui.speed = Number(e.target.value);
    ui.teaching = ui.speed >= 850;
    if (!ui.teaching) ui.lesson = "";
    ui.demoHold = ui.speed;
    sound.cancel();
    setModalContent("演示设置",demoSettings(currentTable().game,ui));
    scheduleDemo();
  }
  if (e.target.id === "demo-perspective") {
    ui.perspective = Number(e.target.value);
    void sound.play({ sound: "tap", text: "已切换观看视角" }, { replace: true });
    render();
  }
});
document.addEventListener("input", (e) => {
  if (e.target.matches("#chat-form input")) ui.chat = e.target.value;
});
window.addEventListener("beforeunload", () => {
  disconnect();
  stopDemo();
});
try {
  const raw = sessionStorage.getItem(KEY);
  if (raw) {
    const v = JSON.parse(raw);
    if (/^\d{6}$/.test(v.code) && typeof v.session === "string") credential = v;
  }
} catch {}
installAudioControls(sound, openModal);
render();
api("/api/info")
  .then((data) => {
    info = data;
    if (mode === "home") render();
  })
  .catch(() => {});
if (new URLSearchParams(location.search).get("mode") === "demo")
  startDemo(Number(new URLSearchParams(location.search).get("count")) || 6);
else if (credential) void connect();
else if (new URLSearchParams(location.search).get("panel") === "online" || new URLSearchParams(location.search).has("room"))
  openModal("联机 · 创建或加入",roomForms(),"online");
