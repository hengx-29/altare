import { RELEASE } from "./release.js";
import { actionOwners, turnInfo, roundRecap, phaseLesson, PHASE_NAMES } from "./experience.js";
import { ROLES, ROLE_ORDER, PHASES } from "./data.js";
import {
  esc,
  cash,
  icon,
  roleCard,
  lootCard,
  cashStack,
  emptyCard,
} from "./ui.js";

const iconButton = (act, glyph, label, disabled = false) =>
  btn(act, icon(glyph, 18), disabled, "icon-btn", `aria-label="${label}" title="${label}"`);
const btn = (act, label, disabled = false, kind = "primary-btn", attrs = "") =>
  `<button class="${kind}" data-do="${act}" ${disabled ? "disabled" : ""} ${attrs}>${label}</button>`;
export const phaseIndex = (s) =>
  s.phase === "plan"
    ? 0
    : ["declarations", "negotiation", "vote"].includes(s.phase)
      ? 1
      : s.phase === "heist"
        ? 2
        : 3;
export function header(mode, connected, s = null, u = {}) {
  const stage = s ? `<div class="table-status"><span class="table-round">第 ${s.round} / 5 轮</span><div class="compact-phases">${PHASES.map((p,i) => `<span class="${i === phaseIndex(s) ? "active" : ""}">${p.name}</span>`).join("")}</div></div>` : '<span class="header-caption">邀好友入座，或先看一场演示</span>';
  const nav = s ? `${mode === "demo" ? iconButton("toggle-demo",u.playing ? "pause" : "play",u.playing ? "暂停演示" : "继续演示",s.phase === "gameover") : ""}${iconButton("more","more","更多功能")}` : `${iconButton("home", "home", "联机大厅")}${iconButton("start-demo", "play", "开始新的自动演示")}<a class="icon-btn" href="./index.html" aria-label="单机练习" title="单机练习">${icon("cards",18)}</a><button class="icon-btn" data-audio="open" aria-label="声音设置" title="声音设置">${icon("sound",18)}</button>${iconButton("help", "book", "玩法与连接")}`;
  return `<header class="site-header compact-header"><a class="brand brand-link" href="./play.html"><div class="brand-emblem">♠</div><div><div class="brand-name">百万美金</div><span class="brand-en">MILLIONS OF DOLLARS</span></div></a><button class="version-badge" data-do="release" aria-label="版本 ${RELEASE.version} 与更新说明">v${RELEASE.version}</button>${stage}<nav class="top-nav" aria-label="主要功能">${nav}</nav><span class="connection-light ${connected ? "connected" : ""}" title="${mode === "demo" ? "本地演示" : connected ? "已连接" : "大厅"}"></span></header>`;
}
export function homeView(info) {
  return `<main class="app-shell online-shell"><div class="intro"><div><div class="eyebrow">A SEAT AT THE TABLE</div><h1>朋友入座，好戏开场。</h1><p class="intro-caption">一人一屏，底牌归自己。让谈判决定谁能分到这一票。</p></div><span class="session-tag">${icon("users", 14)} 3–9 人 · 第一人称对战</span></div><section class="entry-layout"><article class="demo-entry"><div class="eyebrow">WATCH THE WHOLE JOB</div><h2>不用出手，<br>先看一场完整的局。</h2><p>从秘密派遣到最后分赃，自动走完整场对局。<br>六人模式第一轮逐项复现参考视频。</p><div class="entry-cards">${["thief", "driver", "technician"].map((r) => roleCard(r)).join("")}</div><div class="entry-bottom"><label class="field"><span>演示人数</span><select id="demo-count">${[3, 4, 5, 6, 7, 8, 9].map((n) => `<option value="${n}" ${n === 6 ? "selected" : ""}>${n}人${n === 3 ? " · 每人双角色" : ""}</option>`).join("")}</select></label>${btn("start-demo", "一键自动演示 " + icon("play", 14))}</div></article><div class="room-forms"><form id="create-room" class="entry-form"><div class="section-label">01 · CREATE A ROOM</div><h2>我来开桌</h2><p>朋友打开同一个游戏地址，用房间码入座。</p><label class="field"><span>你的名字</span><input name="name" maxlength="12" placeholder="给自己起个牌桌名字" required autocomplete="nickname"></label><button class="primary-btn" type="submit">创建联机房间 ${icon("plus", 14)}</button></form><form id="join-room" class="entry-form"><div class="section-label">02 · JOIN YOUR FRIENDS</div><h2>朋友在等我</h2><div class="modal-grid"><label class="field"><span>你的名字</span><input name="name" maxlength="12" required placeholder="你的名字" autocomplete="nickname"></label><label class="field"><span>六位房间码</span><input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required placeholder="000000" value="${esc(new URLSearchParams(location.search).get("room") || "")}"></label></div><button class="secondary-btn" type="submit">加入房间 ${icon("arrow", 14)}</button></form></div></section><div class="connection-card"><div>${icon("info", 17)}<b>朋友打开下方游戏地址，再输入房间码。</b></div><p>${info?.addresses?.length ? info.addresses.map((url) => `<code>${esc(url)}</code>`).join(" ") : "使用当前游戏地址邀请朋友。本机跨设备游玩时，请使用朋友能够访问的局域网地址。"}</p><small>默认牌堆仍为视频唯一确认牌重复5份。真人对局遇到未明确规则会暂停，由房主记录裁定。不会自动把演示约定当成原版规则。</small></div></main>`;
}
export function lobbyView(s) {
  const n = s.members.length,
    host = s.self === s.host,
    ready = s.members.every((m) => m.ready && m.connected) && n >= 3;
  const me = s.members[s.self];
  return `<main class="app-shell online-shell"><div class="intro"><div><div class="eyebrow">THE CREW IS GETTING TOGETHER</div><h1>牌桌已铺好，等人入局。</h1><p class="intro-caption">房间 ${s.code} · 当前${n}人 · 至少3人，全员准备后开局</p></div><div class="room-code"><small>房间码</small><strong>${s.code}</strong></div></div><div class="lobby-grid"><section class="lobby-crew"><div class="lobby-top"><h2>${icon("users", 18)} 今晚的合伙人</h2><span>${n} / 9 席</span></div><div class="crew-grid">${Array.from(
    { length: 9 },
    (_, i) => {
      const m = s.members[i];
      return m
        ? `<div class="crew-seat ${i === s.self ? "self" : ""}"><img src="./assets/card-back.svg" alt="席位"><div><b>${esc(m.name)} ${i === s.host ? "♛" : ""} ${i === s.self ? "<small>我</small>" : ""}</b><p>${!m.connected ? "暂时离线" : m.ready ? "已准备 · 等开局" : "等待准备"}</p></div><span class="seat-light ${m.ready && m.connected ? "ready" : ""}"></span></div>`
        : `<div class="crew-seat vacant"><span>+</span><p>等朋友入座</p></div>`;
    },
  ).join(
    "",
  )}</div><div class="lobby-buttons">${btn("ready", me.ready ? "取消准备" : "我已阅读练习说明，准备", false, me.ready ? "secondary-btn" : "primary-btn")}${btn("leave", "离开大厅", false, "text-btn")}</div></section><aside class="lobby-options"><div class="section-label">THIS TABLE’S RULES</div><h2>人数到位，规则就位。</h2><div class="rule-count" id="lobby-rule-config"><b>${n < 3 ? "等待至少3人" : `${n}人 · ${n === 3 ? "每人派2种角色" : "每人派1个角色"}`}</b><p>${n < 3 ? "人数够后自动确定角色配置" : n === 4 ? "怪盗 / 暴徒 / 司机" : n === 5 ? "怪盗 / 暴徒 / 欺诈师 / 司机" : n === 3 || n === 6 ? "技术员 / 怪盗 / 暴徒 / 欺诈师 / 司机" : "六种角色全部启用"}</p></div><p class="lobby-copy">每人初始1000万，每角色保证金200万。任意时刻达到5000万即胜，否则最多五轮比较资产。</p><label class="field"><span>首领 · 最近看过劫案电影的人</span><select id="start-leader" ${host ? "" : "disabled"}>${s.members.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join("")}</select></label><div class="notice">使用视频已确认1500万牌 × 5练习牌堆。完整牌库及边界裁定仍标为待确认。准备表示接受这个练习配置。</div>${host ? btn("start-room", "全员准备，开始行动 " + icon("arrow", 14), !ready) : '<p class="form-help">等全员准备后，由房主开局。</p>'}<button class="side-button" data-do="invite">${icon("users", 14)} 查看邀请地址 / 复制房间码</button><p class="form-help">开局后固定人数和席位。断线会暂停全桌，刷新或重新连接可回到原座位。</p></aside></div></main>`;
}
function positions(n, self) {
  const top = n < 5 ? n - 1 : n === 9 ? 5 : n - 3,
    bottom = n - top;
  const xs = (k) =>
    Array.from({ length: k }, (_, i) =>
      k === 1 ? 50 : 12 + (i * 76) / (k - 1),
    );
  const lower =
    bottom === 1 ? [50] : bottom === 3 ? [88, 50, 12] : [88, 50, 30, 10];
  const slots = [...xs(top).map((x) => [x, 17]), ...lower.map((x) => [x, 79])],
    anchor = top + (bottom === 1 ? 0 : 1);
  return Array.from(
    { length: n },
    (_, i) => slots[(i - self + anchor + n) % n],
  );
}
function renderBoard(s, delta, feedback) {
  const pos = positions(s.players.length, s.self),
    step = phaseIndex(s);
  const seats = s.players
    .map((p) => {
      const ts = s.tokens.filter((t) => t.owner === p.id),
        out = ts.length && ts.every((t) => t.withdrawn);
      const claims = ts
        .filter((t) => t.claim)
        .map(
          (t) =>
            `<span class="claim-pill" style="--role:${ROLES[t.role || t.claim].color}"><em></em>${t.withdrawn ? "已退出" : t.role ? ROLES[t.role].name + (t.eliminated ? " ×" : "") : "称" + ROLES[t.claim].name}</span>`,
        )
        .join(" ");
      return `<div class="seat ${p.id === s.self ? "you" : ""} ${actionOwners(s).includes(p.id) ? "acting" : ""} ${feedback?.players.includes(p.id) ? "recent" : ""}" style="--x:${pos[p.id][0]}%;--y:${pos[p.id][1]}%"><div class="seat-back ${out ? "out" : ""}"><img src="./assets/card-back.svg" alt="${out ? "退出牌" : "进出牌"}"></div><div><div class="seat-name" title="${esc(p.name)}">${esc(p.name)}${p.id === s.leader ? icon("crown", 12) : ""}${p.id === s.self ? '<span class="you-label">我</span>' : ""}</div><div class="seat-money">${cash(p.money)}<small>万</small></div><div class="seat-status">${s.phase === "plan" ? (p.committed ? "已秘密派遣" : "等待派遣") : out ? "退出本轮" : p.revealed.some((t) => t.eliminated) ? "有角色淘汰" : "参与行动"}</div></div>${claims ? `<div class="seat-role">${claims}</div>` : ""}${delta[p.id] ? `<span class="money-delta ${delta[p.id] < 0 ? "negative" : ""}">${delta[p.id] > 0 ? "+" : ""}${cash(delta[p.id])}</span>` : ""}</div>`;
    })
    .join("");
  const cards = s.cards.length
    ? s.cards
        .map((c) =>
          c.role
            ? roleCard(c.role, { mini: true })
            : '<div class="table-back"><img src="./assets/card-back.svg" alt="匿名暗牌"><span>?</span></div>',
        )
        .join("")
    : Array.from(
        { length: s.players.length * s.slotsPerPlayer },
        emptyCard,
      ).join("");
  return `<div class="felt-table network-table ${s.players.length >= 7 ? "dense" : ""}"><div class="table-room">YOUR SEAT · ${esc(s.players[s.self].name)}</div>${seats}<div class="table-deck">${lootCard(s.loot)}<div class="deck-caption">练习赃物牌 ${s.round} / 5</div></div><div class="dispatch-zone"><div class="zone-caption">${s.cards.length ? "ANONYMOUS CREW" : "KEEP YOUR CARDS CLOSE"}</div><div class="dispatch-row">${cards}</div><div class="zone-note">${s.phase === "plan" ? "派遣身份保密，只有你能看自己的牌" : s.phase === "heist" ? `轮到${ROLES[ROLE_ORDER[s.heistStep]].name} · 现在必须说实话` : "牌面匿名展示，不公开是谁派遣"}</div></div><div class="table-cash">${cashStack()}<div class="pot-label">桌子中央</div><div class="pot-value">${cash(s.pool)}<small>万</small></div><div class="pot-divider"></div><div class="pot-note">公共现金池</div></div><div class="table-serial">EVERY PLAYER HAS THEIR OWN VIEW</div></div>`;
}
export function resultTable(s) {
  return `<table class="result-table"><thead><tr><th>玩家</th><th>本轮变化</th><th>当前资产</th></tr></thead><tbody>${[
    ...s.players,
  ]
    .sort((a, b) => b.money - a.money)
    .map(
      (p) =>
        `<tr class="${p.id === s.self ? "you" : ""}"><td>${esc(p.name)}${p.id === s.winner ? " ♛" : ""}</td><td>${p.money - s.roundStart[p.id] > 0 ? "+" : ""}${cash(p.money - s.roundStart[p.id])}万</td><td>${cash(p.money)}万</td></tr>`,
    )
    .join("")}</tbody></table>`;
}
const panel = (label, title, body) =>
  `<section class="public-panel"><div class="panel-eyebrow">${label}</div><h2>${title}</h2>${body}</section>`;
function hand(s, selected) {
  const picking = s.phase === "plan" && !s.players[s.self].committed;
  const label = picking ? `已选 ${selected.length} / ${s.slotsPerPlayer} 张` : `私有手牌 · ${s.myTokens.length} 张`;
  return `<section class="hand-panel hand-fold"><button class="hand-toggle" data-do="hand" aria-haspopup="dialog" aria-controls="online-modal"><span>${icon("cards",18)}<b>我的手牌</b><small>${label}</small></span><span>展开 ${icon("plus",14)}</span></button></section>`;
}
export function handView(snapshot, u) {
  const s = snapshot.game, selected = u.selected || [];
  const can = !u.busy && !snapshot.paused && !u.demo;
  const cards = `<section class="hand-panel"><div class="hand-heading"><div><h2>${icon("lock", 14)} 我的私有手牌</h2><p>${s.phase === "plan" ? `选择${s.slotsPerPlayer}种不同角色，每个交200万保证金。` : "真实派遣只有你自己可见，谈判时可以说谎。"}</p></div><span class="private-label">${icon("eye", 12)} 服务器仅发送本人的秘密信息</span></div><div class="hand-cards">${(s.myTokens.length ? s.myTokens.map((t) => t.role) : s.enabledRoles).map((r) => `<div class="hand-card-wrap">${roleCard(r, { button: s.phase === "plan" && !s.players[s.self].committed, selected: selected.includes(r), disabled: s.phase === "plan" && !s.players[s.self].committed && !can })}<div class="card-detail">${ROLES[r].short}</div></div>`).join("")}</div></section>`;

  const picking = s.phase === "plan" && !s.players[s.self].committed && !u.demo;
  return `<div class="expanded-hand">${cards}${picking ? `<div class="hand-confirm">${btn("commit", "秘密派遣", !can || selected.length !== s.slotsPerPlayer)}<small>已选 ${selected.length} / ${s.slotsPerPlayer} 张 · 关闭面板保留选择</small></div>` : ""}</div>`;
}
export function demoSettings(s, u) {
  return `<div class="demo-settings"><p>展开面板时暂停演示，关闭后恢复原来的播放状态。</p><label class="field"><span>观看方式</span><select id="demo-mode"><option value="teaching" ${u.teaching !== false ? "selected" : ""}>教学 · 首次阶段说明，等播报结束</option><option value="fast" ${u.teaching === false ? "selected" : ""}>快速 · 连续观看</option></select></label><label class="field"><span>演示速度</span><select id="demo-speed">${[[1600,"慢速"],[850,"正常"],[300,"快速"],[50,"极速"]].map(([n,label]) => `<option value="${n}" ${u.speed === n ? "selected" : ""}>${label}</option>`).join("")}</select></label><label class="field"><span>观看视角</span><select id="demo-perspective">${s.players.map(p => `<option value="${p.id}" ${p.id === s.self ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>${btn("restart-demo", "重新演示本局", false, "secondary-btn")}</div>`;
}
function recapText(s) {
  const recap = roundRecap(s);
  return `本轮变化 ${recap.delta} · 当前资产 ${recap.assets}${s.phase === "gameover" ? "" : ` · 下一轮首领：${recap.leader}`}`;
}
export function eventDetailView(s, u) {
  return `<h3>当前动作 · ${PHASE_NAMES[s.phase]}</h3><p>${esc(u.narration || "演示即将开始。")}</p>${u.feedback?.text ? `<p class="cash-feedback">${esc(u.feedback.text)}</p>` : ""}<h3>这一阶段做什么</h3><p>${esc(phaseLesson(s.phase))}</p>${["summary","gameover"].includes(s.phase) ? `<p>${esc(recapText(s))}</p>` : ""}`;
}
export function moreView(snapshot, u) {
  return `<div class="more-tools">${u.demo ? btn("demo-settings",icon("settings")+"演示方式、速度与视角",false,"secondary-btn") : btn("invite",icon("users")+"邀请朋友",false,"secondary-btn")}${btn("standings",icon("chart")+"资产明细",false,"secondary-btn")}${btn("history",icon("clock")+"对局记录",false,"secondary-btn")}<button class="secondary-btn" data-audio="open">${icon("sound")}声音设置</button>${btn("help",icon("book")+"规则与连接",false,"secondary-btn")}<button class="secondary-btn" data-screen="retry">${icon("expand")}全屏横屏</button>${btn("home",icon("home")+"返回大厅",false,"secondary-btn")}</div>`;
}
function demoEvent(s, u) {
  const names = {plan:"秘密派遣",declarations:"宣称身份",negotiation:"自由谈判",vote:"全员表决",heist:"角色行动",payout:"分赃结算",summary:"本轮完成",gameover:"全局结束"};
  const title = s.phase === "gameover" ? `${esc(s.players[s.winner].name)}获胜` : names[s.phase];
  return `<section class="demo-event"><div class="event-heading"><h2>${title}</h2><span>${u.teaching !== false ? "教学" : "快速"} · 第 ${u.step || 0} 步 · ${u.playing ? "播放中" : "已暂停"}</span></div>${u.lesson ? `<p class="phase-lesson">${esc(u.lesson)}</p>` : ""}<button class="event-copy" data-do="event-detail" aria-label="查看完整动作说明" title="点击查看完整动作说明">${esc(u.feedback?.text || u.narration || "演示即将开始。")}</button>${["summary","gameover"].includes(s.phase) ? `<p class="demo-recap">${esc(recapText(s))}</p>` : ""}<div class="event-context"><span>观看 ${esc(s.players[s.self].name)}</span><b>中央 ${cash(s.pool)}万</b></div></section>`;
}
export function actionDetails(snapshot, u) {
  const s = snapshot.game,
    host = snapshot.host === snapshot.self,
    me = s.self,
    can = !u.busy && !snapshot.paused && !u.demo;
  const action = (type, label, condition = true, attrs = "") =>
    btn(type, label, !can || !condition, "primary-btn", attrs);
  if (u.demo) return demoEvent(s, u);
  if (s.ruling)
    return panel(
      "RULE CHECK · 待确认",
      "先把这一条商定。",
      `<p>${esc(s.ruling.message)}</p><div class="notice">${u.demo ? "演示将按预先公示约定自动记录并继续。" : "规则未明确，此刻已暂停。房主可以记录本桌裁定，其他玩家会同步看到。"}</div>${action("ruling", "房主记录本桌裁定", host)}`,
    );
  if (s.phase === "plan")
    return (
      hand(s, u.selected, can) +
      `<div class="action-bar"><div><div class="action-title">${s.players[me].committed ? "你的派遣已保密提交" : "选好角色后秘密提交"}</div><div class="action-description">已提交 ${s.players.filter((p) => p.committed).length} / ${s.players.length} 人 · 保证金 ${cash(s.slotsPerPlayer * 2)}万</div></div>${action("commit", "秘密派遣 " + icon("lock", 13), !s.players[me].committed && u.selected.length === s.slotsPerPlayer)}</div>`
    );
  if (s.phase === "declarations")
    return (
      panel(
        "THE CLAIM · 顺时针宣称",
        `${esc(s.players[s.declaration.owner].name)}，你派了谁？`,
        `<p>从首领开始，轮流说出自己派遣的角色；这一步允许说谎。</p>${s.declaration.owner === me ? `<span class="private-truth">本人真实角色：${ROLES[s.myTokens.find((t) => t.id === s.declaration.token).role].name}</span><div class="claim-choices">${s.enabledRoles.map((r) => btn("claim", `我是${ROLES[r].name}`, !can, "choice", `data-role="${r}"`)).join("")}</div>` : "<p>等待对方发言。你的底牌不会发送给对方。</p>"}`,
      ) + hand(s, [], false)
    );
  if (s.phase === "negotiation") {
    const offers = snapshot.offers.filter((o) => o.status === "pending");
    return (
      panel(
        "THE DEAL · 大家谈谈价钱",
        "真假话，都可以在这里说。",
        `<form id="chat-form" class="chat-form"><input name="text" maxlength="100" required placeholder="公开发言、谈退出价码或表达你的立场" ${can ? "" : "disabled"}><button class="secondary-btn" ${can ? "" : "disabled"}>发言</button></form><div class="negotiation-tools">${btn("offer", "请人退出", !can, "tool-btn")}${btn("transfer", "当场转账", !can, "tool-btn")}${btn("withdraw", "主动退出", !can || s.myTokens.every((t) => t.withdrawn), "tool-btn")}</div>${offers.map((o) => `<div class="offer-row"><span>${esc(s.players[o.from].name)}给${esc(s.players[o.to].name)} <b>${cash(o.amount)}万</b>，请第${o.slot + 1}个角色退出。</span>${o.to === me ? `<div class="button-row">${action("accept", "接受并退出", true, `data-offer="${o.id}"`)}${btn("reject", "拒绝", !can, "secondary-btn", `data-offer="${o.id}"`)}</div>` : "<small>等待对方确认，尚未扣款</small>"}</div>`).join("")}<div class="action-bar"><div><div class="action-title">当前首领：${esc(s.players[s.leader].name)}</div><div class="action-description">至少${Math.ceil(s.players.length / 2)}票赞成就开抢，退出者仍能投票。</div></div>${action("propose", s.leader === me ? "提议开始抢劫" : "等待首领提议", s.leader === me)}</div>`,
      ) + hand(s, [], false)
    );
  }
  if (s.phase === "vote")
    return panel(
      "THE VOTE · 每人一票",
      "现在开始抢劫吗？",
      `<p>至少${Math.ceil(s.players.length / 2)} / ${s.players.length}人同意即通过。</p><div class="vote-grid">${s.players.map((p) => `<span class="vote-chip ${p.id in s.votes ? (s.votes[p.id] ? "yes" : "no") : ""}">${esc(p.name)} · ${p.id in s.votes ? (s.votes[p.id] ? "同意" : "继续谈") : "待投票"}</span>`).join("")}</div><div class="button-row" style="margin-top:16px">${action("yes", "赞成开抢", !(me in s.votes))}${btn("no", "继续谈判", !can || me in s.votes, "secondary-btn")}</div>`,
    );
  if (s.phase === "heist") {
    const r = ROLE_ORDER[s.heistStep],
      p = s.ability;
    let controls = "";
    if (p?.owner === me) {
      controls = `<div class="claim-choices">${p.choices
        .map((value) => {
          const t = s.tokens.find((t) => t.id === value);
          return action(
            "ability",
            p.type === "role"
              ? `淘汰${ROLES[value].name}`
              : `偷取${esc(s.players[t.owner].name)}的${ROLES[t.role].name}`,
            true,
            `data-target="${value}"`,
          );
        })
        .join("")}</div>`;
    } else if (p)
      controls = `<p>等待${esc(s.players[p.owner].name)}选择目标。</p>`;
    else
      controls = `<div style="margin-top:16px">${action("resolve", "房主推进此角色行动", host)}</div>`;
    return panel(
      "THE HEIST · 按顺序结算",
      `${ROLES[r].symbol} ${ROLES[r].name}行动`,
      `<p>${ROLES[r].description}</p><div class="ability-track">${ROLE_ORDER.map((r, i) => `<span class="${i === s.heistStep ? "current" : ""}">${ROLES[r].name}</span>`).join("")}</div>${controls}`,
    );
  }
  if (s.phase === "payout") {
    const survivors = s.tokens.filter((t) => !t.withdrawn && !t.eliminated),
      bonus = survivors.reduce((n, t) => n + (s.loot.bonuses[t.role] || 0), 0);
    return panel(
      "THE SPLIT · 分账之前",
      "每个幸存角色，都有一份。",
      `<p>先检查技术员独存，再追加奖励并向上凑整到百万。3人局按角色计份。</p><div class="summary-stats"><div class="stat-box"><span>桌子中央</span><b>${cash(s.pool)}<small>万</small></b></div><div class="stat-box"><span>幸存角色奖励入池</span><b>+${cash(bonus)}<small>万</small></b></div><div class="stat-box"><span>幸存角色</span><b>${survivors.length}<small>个</small></b></div></div><div style="margin-top:20px">${action("settle", "房主结算本轮分赃", host)}</div>`,
    );
  }
  return panel(
    s.phase === "gameover"
      ? "THE WINNER · 全局结束"
      : "JOB COMPLETE · 本轮完成",
    s.phase === "gameover"
      ? `${esc(s.players[s.winner].name)}，漂亮收工。`
      : "这票钱，分好了。",
    `${s.summary ? `<p>本轮公共池${cash(s.summary.poolBeforeSplit)}万，${s.summary.survivors.length}个角色参与平分，每角色${cash(s.summary.perShare)}万，储备补足${cash(s.summary.reserveTopUp)}万。</p>` : ""}${iconButton("standings", "chart", "查看资产明细")}<div class="button-row" style="margin-top:20px">${s.phase === "gameover" ? (u.demo ? btn("restart-demo", "再演示一局") : action("rematch", "房主带大家返回大厅", host)) : u.demo ? "<p>将自动交接首领并开始下一轮。</p>" : action("next", s.round === 5 ? "房主揭晓最终赢家" : "房主开始下一轮", host)}${btn("export", "导出公开对局记录", false, "secondary-btn")}</div>`,
  );
}
function actionPanel(snapshot, u) {
  const s = snapshot.game, me = s.players[s.self], can = !u.busy && !snapshot.paused;
  if (u.demo) return demoEvent(s, u);
  const info = turnInfo(s, {host:snapshot.host});
  const button = (act,label,enabled = true,kind = "primary-btn") => btn(act,label,!can || !enabled,kind);
  let title = info.title, body = "", controls = "";
  if (s.ruling) {body = `<p>${esc(s.ruling.message)}</p>`;controls = button("ruling","记录本桌裁定",snapshot.host === s.self);}
  else if (s.phase === "plan") {
    body = `<p>已提交 ${s.players.filter(p => p.committed).length} / ${s.players.length} 人 · 每角色 200 万保证金</p>`;
    controls = me.committed ? button("hand","查看我的派遣",true,"secondary-btn") : u.selected.length === s.slotsPerPlayer ? button("commit","确认派遣") : button("hand","选择手牌");
  } else if (s.phase === "declarations") {
    title = `${esc(s.players[s.declaration.owner].name)}宣称身份`;
    controls = button("decision",s.declaration.owner === s.self ? "选择宣称" : "查看当前宣称",s.declaration.owner === s.self);
  } else if (s.phase === "negotiation") {
    const count = snapshot.offers.filter(o => o.status === "pending" && o.to === s.self).length;
    body = `<div class="deal-tools">${iconButton("negotiation","chat",`谈判消息 · 待处理交易 ${count}`)}${count ? `<span class="deal-badge">${count}</span>` : ""}${iconButton("offer","users","提出退出交易",!can)}${iconButton("transfer","arrow","当场转账",!can)}${iconButton("withdraw","close","退出角色",!can || s.myTokens.every(t => t.withdrawn))}</div>${u.feedback?.text ? `<button class="event-copy recent-action" data-do="event-detail" title="查看最近的公开动作">${esc(u.feedback.text)}</button>` : `<p>${count ? `你有 ${count} 笔待处理交易` : "发言、交易与转账从图标打开"}</p>`}`;
    controls = button("propose",s.leader === s.self ? "提议开始抢劫" : "等待首领发起投票",s.leader === s.self);
  } else if (s.phase === "vote") {
    body = `<div class="vote-progress"><b>${Object.values(s.votes).filter(Boolean).length}</b> / ${Math.ceil(s.players.length/2)} 票赞成即可开抢</div>`;
    controls = `<div class="button-row">${button("yes","赞成开抢",!(s.self in s.votes))}${button("no","继续谈判",!(s.self in s.votes),"secondary-btn")}</div>`;
  } else if (s.phase === "heist") {
    title = `${ROLES[ROLE_ORDER[s.heistStep]].name}行动`;
    body = `<p>${esc(ROLES[ROLE_ORDER[s.heistStep]].short)}</p>`;
    controls = s.ability ? button("decision",s.ability.owner === s.self ? "选择能力目标" : "等待对方选择",s.ability.owner === s.self) : button("resolve","推进角色行动",snapshot.host === s.self);
  } else if (s.phase === "payout") {
    body = `<div class="compact-stats"><span>公共池<b>${cash(s.pool)}万</b></span><span>幸存角色<b>${s.tokens.filter(t => !t.withdrawn && !t.eliminated).length} 个</b></span></div>`;
    controls = button("settle","结算本轮分赃",snapshot.host === s.self);
  } else {
    const recap = roundRecap(s);
    title = s.phase === "gameover" ? `${esc(s.players[s.winner].name)}获胜` : "这票，分好了";
    body = `<div class="compact-stats"><span>本轮变化<b>${recap.delta}</b></span><span>当前资产<b>${recap.assets}</b></span></div><p>${s.phase === "gameover" ? "完整排名与记录从底部图标查看" : `下一轮首领：${esc(recap.leader)}`}</p>`;
    controls = s.phase === "gameover" ? button("rematch","返回大厅再开一局",snapshot.host === s.self) : button("next",s.round === 5 ? "揭晓最终赢家" : "开始下一轮",snapshot.host === s.self);
  }
  return `<section class="current-task"><div class="task-label">${info.mine ? "轮到你行动" : "当前进度"}</div><h2>${title}</h2><p class="next-instruction">${esc(info.next)}</p>${body}</section><div class="action-bar">${controls}</div>`;
}
export function tableView(snapshot, u) {
  const s = snapshot.game, me = s.players[s.self];
  const incoming = snapshot.offers.filter(o => o.status === "pending" && o.to === s.self).length;
  const controls = u.demo ? `${iconButton("toggle-demo",u.playing ? "pause" : "play",u.playing ? "暂停演示" : "继续演示",s.phase === "gameover")}${iconButton("step-demo","step","下一步",u.playing || s.phase === "gameover")}` : s.phase === "negotiation" ? `<span class="dock-deals">${iconButton("negotiation","chat",`谈判与交易 · 待处理 ${incoming} 笔`)}${incoming ? `<b class="deal-badge">${incoming}</b>` : ""}</span>` : "";
  return `<main class="play-screen ${u.demo ? "demo-screen" : "room-screen"}"><div class="stage-layout"><section class="table-column" aria-label="公开牌桌">${renderBoard(s, u.delta || {}, u.feedback)}<div class="table-caption"><span>${snapshot.paused ? "有玩家离线，等待重连" : `${snapshot.code === "DEMO" ? "自动演示" : `房间 ${snapshot.code}`} · ${s.players.length} 人`}</span><span>首领 ${esc(s.players[s.leader].name)} · 5000 万即胜</span></div></section><aside class="action-column" aria-label="当前操作">${actionPanel(snapshot, u)}</aside></div><footer class="table-dock"><div class="dock-player"><span title="${esc(me.name)}">${esc(me.name)}</span><b>${cash(me.money)}万</b></div>${hand(s,u.selected || [])}<div class="dock-tools">${controls}${iconButton("more","more","更多功能")}</div></footer></main>`;
}
