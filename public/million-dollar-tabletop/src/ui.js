import { ROLES, ROLE_ORDER, LOOT_CARDS, PHASES, provenanceLabel } from "./data.js";
export const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export const cash = (n) => (n * 100).toLocaleString("zh-CN");
// 两个客户端共用阅读顺序；桌面左右、手机上下由样式排布。
export function tableLayout({mode, round, index, player, board, message, operations}) {
  const steps = PHASES.map((phase,i) => `<li data-step="${i+1}" class="${i === index ? "active" : i < index ? "done" : ""}"${i === index ? ' aria-current="step"' : ""}><b>${i+1}</b><span>${phase.name}</span></li>`).join("");
  return `<main class="play-screen table-layout ${mode}-screen"><section class="round-steps" data-region="steps" aria-label="对局步骤"><ol>${steps}</ol><span class="round-label">第 ${round} / 5 轮</span></section><section class="table-dock player-strip" data-region="player" aria-label="资产与手牌">${player}</section><div class="stage-layout"><section class="table-column" data-region="table" aria-label="公开牌桌">${board}</section><aside class="action-column" data-region="message" aria-label="消息">${message}</aside><footer class="operation-panel" data-region="operations" aria-label="当前操作">${operations}</footer></div></main>`;
}
// 公开牌桌共用同一结构，角色匿名展示与个人席位保持分离。
export function heistEventIcons({phase, heistStep, enabledRoles}) {
  if (phase !== "heist") return "";
  const events = [...ROLE_ORDER, "payout"];
  return `<section class="heist-events" aria-label="抢劫事件顺序"><h2 class="zone-caption">事件顺序</h2><ol class="heist-event-icons">${events.map((event,i) => {
    const active = event === "payout" || enabledRoles.includes(event);
    const name = event === "payout" ? "分赃" : ROLES[event].name;
    const label = `${i+1}. ${name}${!active ? " · 本局未启用" : ""} · 点击查看详情`;
    return `<li><button type="button" class="heist-event-icon ${!active ? "inactive" : i === heistStep ? "current" : i < heistStep ? "past" : ""}" data-action="heist-event" data-do="heist-event" data-event="${event}" aria-label="${label}" title="${label}"${active && i === heistStep ? ' aria-current="step"' : ""} style="--role:${ROLES[event]?.color || "#d7bc82"}">${event === "payout" ? icon("cash",22) : roleIcon(event,22)}</button></li>`;
  }).join("")}</ol></section>`;
}
export function tableSurface({seats, cards, loot, pool, round, practice = false, note, callout = "", events = "", dealing = false}) {
  const row = (upper) => {
    const items = seats.filter(s => (s.y < 50) === upper).sort((a,b) => a.x - b.x);
    return `<div class="table-seats ${upper ? "upper-seats" : "lower-seats"}" style="--seat-count:${items.length}" aria-label="${upper ? "上方" : "下方"}玩家">${items.map(s => s.html).join("")}</div>`;
  };
  return `<div class="felt-table arranged-table ${seats.length >= 7 ? "dense" : ""}">${row(true)}<div class="heist-center"><section class="dispatch-zone" aria-label="抢劫人员"><h2 class="zone-caption">抢劫人员</h2><div class="dispatch-row ${dealing ? "dealing" : ""}">${cards}</div><div class="zone-note">${esc(note)}</div>${callout}</section><section class="spoils-zone" aria-label="赃款与行动目标"><h2 class="zone-caption">赃款</h2><div class="spoils-row"><button type="button" class="table-deck" data-action="loot" data-do="loot" aria-label="查看本轮赃物牌详情">${lootCard(loot)}<div class="deck-caption">${practice ? "教学赃物牌" : "行动目标"} ${round} / 5 · 点击放大</div></button><div class="table-cash">${cashStack()}<div class="pot-total"><div class="pot-label">公共现金池</div><div class="pot-value">${cash(pool)}<small>万</small></div></div></div></div></section>${events}</div>${row(false)}</div>`;
}
const paths = {
  cash: "M2 6h20v12H2zM8 12a4 4 0 1 0 8 0 4 4 0 0 0-8 0M5 9v6m14-6v6",
  briefcase: "M3 7h18v14H3zM8 7V3h8v4M3 13h18m-11-2v4h4v-4",
  more: "M4 11h2v2H4zM11 11h2v2h-2zM18 11h2v2h-2z",
  expand: "M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5",
  chat: "M3 3h18v13H9l-6 5V3zM7 7h10M7 11h7",
  home: "m3 10 9-7 9 7v11h-6v-7H9v7H3V10z",
  cards: "M7 3h14v17H7zM3 6v15h14",
  sound: "m3 9 5 0 5-5v16l-5-5H3V9zm14-2c3 3 3 7 0 10m3-13c5 5 5 11 0 16",
  settings: "M4 7h16M4 17h16M8 4v6m8 4v6",
  pause: "M8 4v16M16 4v16",
  step: "m5 4 11 8-11 8V4zm14 0v16",
  chart: "M4 20V10m8 10V4m8 16v-7M2 22h20",
  arrow: "M4 12h15m-6-6 6 6-6 6",
  book: "M12 5C8 2 4 3 2 4v15c4-2 7-1 10 1 3-2 6-3 10-1V4c-3-1-6-2-10 1zm0 0v15",
  clock: "M12 7v5l3 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
  plus: "M12 5v14M5 12h14",
  close: "m6 6 12 12M6 18 18 6",
  info: "M12 11v6m0-10v1M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
  crown: "m3 6 4 5 5-7 5 7 4-5-3 13H6L3 6z",
  lock: "M6 10h12v11H6zM8 10V6a4 4 0 0 1 8 0v4m-4 4v3",
  check: "m4 12 5 5L20 6",
  users:
    "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.8M13 3.1a4 4 0 0 1 0 7.8M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",
  shuffle: "m3 4 18 16m-5 0h5v-5M3 20 21 4m-5 0h5v5",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12m13 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  play: "m8 4 13 8-13 8V4z",
};
export function icon(name, size = 18) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name] || paths.info}"/></svg>`;
}
export function roleCard(
  role,
  {
    selected = false,
    disabled = false,
    mini = false,
    button = false,
    stamp = "",
    label = "",
  } = {},
) {
  const r = ROLES[role],
    tag = button ? "button" : "div";
  return `<${tag} class="role-card ${mini ? "mini" : ""} ${selected ? "selected" : ""} ${disabled ? "disabled" : ""}" style="--role:${r.color}" ${button ? `type="button" data-action="select-role" data-role="${role}" aria-pressed="${selected}" ${disabled ? "disabled" : ""} aria-label="${r.name}：${r.short}"` : ""} title="${esc(r.description)}"><div class="card-picture"><img src="./assets/characters/${role}.svg" alt="${r.name}原创插画" draggable="false"><span class="role-mark">${r.symbol}</span></div><div class="card-caption"><span>${r.name}</span><small>${mini ? esc(label) : r.en}</small></div>${selected ? `<span class="selected-tick">${icon("check", 12)}</span>` : ""}${stamp ? `<span class="card-stamp">${esc(stamp)}</span>` : ""}</${tag}>`;
}
export function cashStack() {
  return `<div class="cash-stack" aria-hidden="true"><img src="./assets/cards/cash/5-front.svg" alt=""><img src="./assets/cards/cash/1-front.svg" alt=""><img src="./assets/cards/cash/1-front.svg" alt=""></div>`;
}
const rolePaths = {technician:"M8 11V7a4 4 0 0 1 8 0v4M5 11h14v10H5zM12 14v4M2 6h3M19 6h3",thief:"M17 2v8c0 4-8 3-8 8a4 4 0 0 0 8 0M6 7l4-4m-2 8L3 9",brute:"M3 18l3-9 4 1-1 5 5-1 2-8 4 1 1 11-6 3-8-1zM6 9V5h4",fraud:"M2 12a4 4 0 1 0 8 0 4 4 0 0 0-8 0m12 0a4 4 0 1 0 8 0 4 4 0 0 0-8 0m-4 0h4M2 10 1 6m21 4 1-4",mastermind:"M8 21h8M6 18h12l-3-7 2-5-5-3-5 3 2 5zM4 3h1m14 0h1",driver:"M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20M3 9h18M12 13v8m-4-9a4 4 0 0 1 8 0z"};
export function roleIcon(role,size=20) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${rolePaths[role] || rolePaths.technician}"/></svg>`;
}
export function lootCard(loot) {
  const art=LOOT_CARDS.find(c=>c.id === (loot.artwork || loot.id)) || LOOT_CARDS.find(c=>c.name===loot.name) || {id:"mint",en:"CUSTOM HEIST"};
  return `<div class="loot-card illustrated-loot"><span class="loot-number">${cash(loot.amount)}<small>万美金</small></span><img src="./assets/loot/${art.id}.svg" alt="${esc(loot.name)}目标插画"><div class="loot-name">${esc(loot.name)}<small>${esc(loot.en || art.en)}</small></div><div class="loot-bonuses">${Object.entries(
    loot.bonuses || {},
  )
    .map(
      ([role, n]) =>
        `<span style="--role:${ROLES[role].color}" title="${esc(ROLES[role].name)}幸存时向公共池追加${cash(n)}万">${roleIcon(role,14)}<em>${ROLES[role].name}</em><b>+${n}M</b></span>`,
    )
    .join("")}</div><span class="loot-origin">${esc(provenanceLabel(loot.status || (loot.verified ? "confirmed" : null)))}</span></div>`;
}
export function participationCards(players) {
  return `<div class="seat-back ${players.length===2?"double":""}">${players.map(withdrawn=>`<img src="./assets/cards/aids/${withdrawn?"out":"in"}.svg" alt="${withdrawn?"退出牌":"参与牌"}">`).join("")}</div>`;
}
export function emptyCard() {
  return '<div class="empty-card"><span>?</span></div>';
}

export function lootDetailView(loot) {
  return `<article class="loot-detail-view"><div class="loot-detail-art">${lootCard(loot)}</div><div><h3>${esc(loot.name)}</h3><p>基础赃款 <b>${cash(loot.amount)}万美金</b></p><ul>${Object.entries(loot.bonuses || {}).map(([r,n]) => `<li>${ROLES[r].name}幸存：追加<b>${cash(n)}万</b>至公共池</li>`).join("") || "<li>无角色额外奖励</li>"}</ul><p>奖励先加入公共池，再由所有幸存角色平分。</p><p class="catalog-note">${esc(loot.source || provenanceLabel(loot.status || (loot.verified ? "confirmed" : null)))}</p></div></article>`;
}
