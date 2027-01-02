import { RELEASE } from "./release.js";
import { catalogView, cardDetail } from "./card-catalog.js";
import { createMobileScreen } from "./mobile-screen.js";
import { actionOwners, turnInfo, roundRecap, actionFeedback, phaseLesson, PHASE_NAMES, stageNotice, heistOrderView, winnerView } from "./experience.js";
import { playerView } from "./player-view.js";
import {
  createGame,
  dispatch,
  getPublicView,
  getAbilityPrompt,
} from "./engine.js";
import {
  ROLES,
  ROLE_ORDER,
  PHASES,
  UNCERTAINTIES,
  DEFAULT_NAMES,
  VIDEO_ROLES,
  validateDeck,
} from "./data.js";
import {
  chooseRoles,
  chooseClaim,
  acceptsBribe,
  choosesYes,
  chooseAbility,
} from "./ai.js";
import {
  esc,
  cash,
  icon,
  roleCard,
  tableSurface,
  lootDetailView,
  participationCards,
  emptyCard,
  tableLayout,
} from "./ui.js";
import { createTableAudio, installAudioControls } from "./audio.js";

const sound = createTableAudio();

const $ = (s) => document.querySelector(s),
  STORE = "million-dollar-table-v1",
  BACKUP = STORE + "-previous";
const app = $("#app"),
  modal = $("#modal"),
  handoff = $("#handoff");
let config = { mode: "solo", human: 4, tutorial: false },
  game = createGame(),
  epoch = 0;
const ui = {
  selected: [],
  claim: null,
  target: null,
  viewer: 4,
  busy: false,
  modal: null,
  deltas: {},
  pendingDeck: null,
  feedback: null,
  notices: new Set(),
};
let recovered = false;
const mobileScreen = createMobileScreen(globalThis, {isActive: () => true});
function validSave(raw) {
  const v = JSON.parse(raw);
  if (
    v?.game?.version !== 1 ||
    !v.config ||
    !["solo", "hotseat"].includes(v.config.mode)
  )
    throw new Error("存档格式不正确");
  const s = v.game;
  if (
    !Array.isArray(s.players) ||
    s.players.length < 3 ||
    s.players.length > 9 ||
    !s.players.every(
      (p) =>
        typeof p.name === "string" &&
        p.name.length <= 12 &&
        Number.isSafeInteger(p.money),
    ) ||
    !Array.isArray(s.tokens) ||
    !Array.isArray(s.cardOrder) ||
    !Array.isArray(s.log) ||
    !Array.isArray(s.enabledRoles) ||
    !Number.isInteger(s.round) ||
    s.round < 1 ||
    s.round > 5 ||
    !Number.isSafeInteger(s.pool) ||
    s.pool < 0 ||
    ![
      "plan",
      "declarations",
      "negotiation",
      "vote",
      "heist",
      "payout",
      "summary",
      "gameover",
    ].includes(s.phase)
  )
    throw new Error("存档数据不完整");
  validateDeck(s.deck);
  // 恢复旧存档中尚在等待的首领并列裁定，应用本桌已确定的新规则。
  if (s.ruling?.kind === "leader-tie") {
    const minimum = Math.min(...s.players.map(p => p.money));
    s.nextLeader = s.players.find(p => p.money === minimum).id;
    s.ruling = null;
  }
  if (
    s.tokens.some((t) => !ROLES[t.role] || !s.players[t.owner]) ||
    s.cardOrder.some((id) => !s.tokens.some((t) => t.id === id))
  )
    throw new Error("派遣数据不完整");
  if (!Number.isInteger(v.config.human) || !s.players[v.config.human])
    throw new Error("操作者数据不正确");
  return v;
}
try {
  const saved = localStorage.getItem(STORE);
  if (saved) {
    const v = validSave(saved);
    game = v.game;
    config = v.config;
    recovered = true;
  }
} catch {
  recovered = false;
}
ui.viewer = config.mode === "hotseat" ? -1 : config.human;
function save() {
  try {
    localStorage.setItem(STORE, JSON.stringify({ game, config }));
  } catch {
    toast("浏览器未能保存进度。请保留此页面，或允许本地存储。");
  }
}
function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.add("toast-visible");
  clearTimeout(ui.toastTimer);
  ui.toastTimer = setTimeout(() => el.classList.remove("toast-visible"), 3200);
}
const isHuman = (id) => config.mode === "hotseat" || id === config.human;
const clockwise = () =>
  Array.from(
    { length: game.players.length },
    (_, i) => (game.leader + i) % game.players.length,
  );
function requiredActor() {
  if (game.phase === "plan")
    return clockwise().find((id) => !game.players[id].committed);
  if (game.phase === "declarations")
    return game.tokens.find(
      (t) => t.id === game.declarationOrder[game.declarationIndex],
    )?.owner;
  if (game.phase === "vote")
    return clockwise().find((id) => !(id in game.votes));
  if (game.phase === "heist") return getAbilityPrompt(game)?.owner ?? null;
  return null;
}
function viewer() {
  return config.mode === "solo" ? config.human : ui.viewer;
}
function ownTokens(id = viewer()) {
  return game.tokens.filter((t) => t.owner === id);
}
function phaseIndex() {
  return game.phase === "plan"
    ? 0
    : ["declarations", "negotiation", "vote"].includes(game.phase)
      ? 1
      : game.phase === "heist"
        ? 2
        : 3;
}
function ensurePrivacy() {
  if (config.mode !== "hotseat" || game.phase === "gameover") {
    if (handoff.open) handoff.close();
    return;
  }
  const actor = requiredActor();
  if (
    (actor !== null && actor !== undefined && actor !== ui.viewer) ||
    ui.viewer < 0
  ) {
    if (modal.open) closeModal();
    const target = actor ?? game.leader;
    handoff.innerHTML = `<div class="handoff-content"><div class="lock-disc">${icon("lock", 28)}</div><div class="eyebrow" style="justify-content:center">PRIVATE HANDOFF</div><h2 style="margin-top:13px">请把屏幕交给${esc(game.players[target].name)}</h2><p>其他玩家请暂时移开视线。<br>确认后，只会显示你的私密操作。</p><button class="primary-btn" data-action="unlock" data-player="${target}">${icon("eye", 16)} 我是${esc(game.players[target].name)}，查看牌桌</button></div>`;
    if (!handoff.open) handoff.showModal();
  }
}
function apply(action, { pump = true } = {}) {
  if (ui.busy) return;
  try {
    const before = game.players.map((p) => p.money);
    const previous = game;
    game = dispatch(game, action);
    ui.feedback = actionFeedback(playerView(previous,Math.max(0,viewer())),playerView(game,Math.max(0,viewer())));
    if (["COMMIT","CLAIM","RESOLVE"].includes(action.type) && ["hand","decision"].includes(ui.modal)) closeModal();
    void sound.transition(previous, game);
    ui.selected = [];
    ui.claim = null;
    ui.target = null;
    ui.deltas = {};
    game.players.forEach((p, i) => {
      if (p.money !== before[i]) ui.deltas[i] = p.money - before[i];
    });
    save();
    render();
    clearTimeout(ui.deltaTimer);
    ui.deltaTimer = setTimeout(() => {
      ui.deltas = {};
      document.querySelectorAll(".money-delta").forEach((e) => e.remove());
    }, 1900);
    if (pump) void pumpBots();
  } catch (e) {
    toast(e.message);
  }
}
async function pumpBots() {
  if (ui.busy || game.ruling || game.phase === "gameover") return;
  const run = epoch;
  for (let guard = 0; guard < 30; guard++) {
    const actor = requiredActor();
    if (
      actor === null ||
      actor === undefined ||
      isHuman(actor) ||
      !["plan", "declarations", "vote"].includes(game.phase)
    )
      break;
    ui.busy = true;
    render();
    await new Promise((resolve) => setTimeout(resolve, 200));
    await sound.idle();
    if (run !== epoch) {
      ui.busy = false;
      return;
    }
    const view = getPublicView(game);
    let action;
    if (game.phase === "plan")
      action = {
        type: "COMMIT",
        player: actor,
        roles:
          config.tutorial && game.round === 1
            ? [VIDEO_ROLES[actor]]
            : chooseRoles(game.enabledRoles, game.slotsPerPlayer),
      };
    if (game.phase === "declarations") {
      const t = game.tokens.find(
        (t) => t.id === game.declarationOrder[game.declarationIndex],
      );
      action = {
        type: "CLAIM",
        token: t.id,
        role:
          config.tutorial && game.round === 1
            ? actor === 3
              ? "driver"
              : t.role
            : chooseClaim(view, t.role),
      };
    }
    if (game.phase === "vote")
      action = {
        type: "VOTE",
        player: actor,
        yes:
          config.tutorial && game.round === 1
            ? [0, 1, 2, 4].includes(actor)
            : choosesYes(view, ownTokens(actor)),
      };
    try {
      const previous = game;
      game = dispatch(game, action);
      ui.feedback = actionFeedback(playerView(previous,Math.max(0,viewer())),playerView(game,Math.max(0,viewer())));
      if (["COMMIT","CLAIM","RESOLVE"].includes(action.type) && ["hand","decision"].includes(ui.modal)) closeModal();
      void sound.transition(previous, game);
    } catch (e) {
      toast(e.message);
      break;
    }
    save();
    if (game.ruling) break;
  }
  ui.busy = false;
  render();
}
function seatPositions(n) {
  const top = Math.ceil(n / 2),
    bottom = n - top;
  const xs = (count) =>
    Array.from({ length: count }, (_, i) =>
      count === 1
        ? 50
        : n >= 7
          ? 12 + (i * 76) / (count - 1)
          : count === 2
            ? 30 + i * 40
            : 20 + (i * 60) / (count - 1),
    );
  return [
    ...xs(top).map((x) => [x, 16]),
    ...xs(bottom)
      .reverse()
      .map((x) => [x, 79]),
  ];
}
function renderSeats(pub) {
  const positions = seatPositions(game.players.length),
    actor = requiredActor();
  return pub.players
    .map((p, i) => {
      const all = game.slotsPerPlayer,
        exited = p.withdrawn === all && p.committed;
      let status =
        game.phase === "plan"
          ? p.committed
            ? "已秘密派遣"
            : "等待派遣"
          : exited
            ? "退出本轮"
            : p.revealed.length
              ? p.revealed
                  .map((t) => (t.eliminated ? "已淘汰" : "参与分赃"))
                  .filter((x, i, a) => a.indexOf(x) === i)
                  .join(" / ")
              : "参与行动";
      const claims = p.claims.length
        ? p.claims
            .map(
              (c) =>
                `<span class="claim-pill" style="--role:${ROLES[c.claim].color}"><em></em>${c.withdrawn ? "已退出" : `我是${ROLES[c.claim].name}`}</span>`,
            )
            .join(" ")
        : "";
      const reveals = p.revealed
        .map(
          (t) =>
            `<span class="claim-pill" style="--role:${ROLES[t.role].color}"><em></em>${ROLES[t.role].name}${t.eliminated ? " ×" : ""}</span>`,
        )
        .join(" ");
      const isYou =
        config.mode === "solo" ? i === config.human : i === ui.viewer;
      const delta = ui.deltas[i];
      return {x:positions[i][0], y:positions[i][1], html:`<div class="seat ${isYou ? "you" : ""} ${i === actor ? "actor" : ""} ${ui.feedback?.players.includes(i) ? "recent" : ""}" style="--x:${positions[i][0]}%;--y:${positions[i][1]}%">${participationCards(Array.from({length:all},(_,slot)=>slot < p.withdrawn))}<div><div class="seat-name">${esc(p.name)}${i === game.leader ? icon("crown", 12) : ""}${isYou ? '<span class="you-label">我</span>' : ""}</div><div class="seat-money">${cash(p.money)}<small>万</small></div><div class="seat-status">${status}</div></div>${game.phase !== "plan" && (reveals || claims) ? `<div class="seat-role">${reveals || claims}</div>` : ""}${delta ? `<span class="money-delta ${delta < 0 ? "negative" : ""}">${delta > 0 ? "+" : "−"}${cash(Math.abs(delta))}</span>` : ""}</div>`};
    });
}
function renderBoard(pub) {
  const hasCards = pub.cards.length > 0;
  const resolvedRoles = ROLE_ORDER.slice(0, game.heistStep);
  const boardCards = hasCards
    ? pub.cards
        .map((c) => {
          if (!c.role)
            return '<div class="table-back"><img src="./assets/card-back.svg" alt="保留的匿名暗牌"><span>?</span></div>';
          const publicActors = pub.players
            .flatMap((p) => p.revealed)
            .filter((t) => t.role === c.role);
          const eliminated =
            resolvedRoles.includes(c.role) &&
            publicActors.length > 0 &&
            publicActors.every((t) => t.eliminated);
          return roleCard(c.role, {
            mini: true,
            stamp: eliminated ? "淘汰" : "",
          });
        })
        .join("")
    : Array.from(
        { length: game.players.length * game.slotsPerPlayer },
        emptyCard,
      ).join("");
  const info =
    game.phase === "plan"
      ? "各自派遣，不要让对手看见你的选择"
      : game.phase === "declarations"
        ? "牌面已打乱 · 只知道有哪些角色，不知道是谁"
        : game.phase === "negotiation"
          ? "说真话，或者让他们相信你说的是真的"
          : game.phase === "vote"
            ? "全员投票 · 退出者也有一票"
            : game.phase === "heist"
              ? "按角色顺序行动 · 此时必须如实亮牌"
              : game.phase === "payout"
                ? "幸存角色平分 · 不足整百万，由储备现金补足"
                : game.phase === "gameover"
                  ? "本桌行动结束，赢家已诞生"
                  : "本轮结算完成 · 角色牌全部收回后再开始下一轮";
  return tableSurface({seats:renderSeats(pub), cards:boardCards, loot:game.loot, pool:game.pool, round:game.round, practice:game.deckType === "verified-practice", note:info,
    dealing:hasCards && game.phase === "declarations" && game.declarationIndex === 0,
    callout:game.phase === "heist" ? `<div class="table-callout"><span class="coin">${ROLES[ROLE_ORDER[game.heistStep]].symbol}</span>${ROLES[ROLE_ORDER[game.heistStep]].name}，请站出来</div>` : "",
    ribbon:["heist", "payout", "summary"].includes(game.phase) ? `<div class="ability-ribbon">${ROLE_ORDER.map((r, i) => `<span class="ability-dot ${i === game.heistStep ? "current" : ""} ${i < game.heistStep ? "past" : ""}" title="${ROLES[r].name}" style="--role:${ROLES[r].color}">${ROLES[r].symbol}</span>`).join("")}</div>` : ""});
}
function actionBar(title, description, buttons, number = phaseIndex() + 1) {
  return `<div class="action-bar"><div class="action-status"><span class="action-number">${number}</span><div><div class="action-title">${title}</div><div class="action-description">${description}</div></div></div>${buttons}</div>`;
}
function mainButton(action, label, disabled = false) {
  return `<button class="primary-btn" data-action="${action}" ${disabled ? "disabled" : ""}>${label}${icon("arrow", 15)}</button>`;
}
function choiceButtons(choices, action, selected) {
  return `<div class="claim-choices">${choices.map((r) => `<button class="choice ${r === selected ? "selected" : ""}" style="--role:${ROLES[r].color}" data-action="${action}" data-role="${r}"><span class="coin">${ROLES[r].symbol}</span>${ROLES[r].name}</button>`).join("")}</div>`;
}
function resultsTable() {
  return `<table class="result-table"><thead><tr><th>玩家</th><th>本轮变化</th><th>当前资产</th></tr></thead><tbody>${[
    ...game.players,
  ]
    .sort((a, b) => b.money - a.money)
    .map((p) => {
      const diff = p.money - (game.roundStart[p.id] ?? 10);
      return `<tr class="${p.id === viewer() ? "you" : ""}"><td>${esc(p.name)}${p.id === game.winner ? " ♛" : ""}</td><td class="${diff >= 0 ? "positive" : "negative"}">${diff > 0 ? "+" : ""}${cash(diff)}万</td><td>${cash(p.money)}万</td></tr>`;
    })
    .join("")}</tbody></table>`;
}
function renderHandFold() {
  const text = game.phase === "plan" && !game.players[viewer()]?.committed ? `已选 ${ui.selected.length} / ${game.slotsPerPlayer} 张` : `私有手牌 · ${ownTokens().length} 张`;
  return `<section class="hand-panel hand-fold"><button class="hand-toggle" data-action="hand" aria-haspopup="dialog" aria-controls="modal"><span>${icon("cards",18)}<b>我的手牌</b><small>${text}</small></span><span>展开 ${icon("plus",14)}</span></button></section>`;
}
function renderHand() {
  const id = viewer(), p = game.players[id], actor = requiredActor();
  const usable = !ui.busy && (config.mode === "solo" || ui.viewer >= 0);
  const locked = game.phase !== "plan" || !usable || p?.committed || actor !== id;
  return `<div class="expanded-hand"><section class="hand-panel"><div class="hand-heading"><div><h2>${icon("lock", 14)}${esc(p?.name || "当前玩家")}的手牌 <span style="color:#74876b;font-size:10px">/ ${game.phase === "plan" ? "选择" + game.slotsPerPlayer + "张" : "仅自己可见"}</span></h2><p>每派遣一个角色，交200万保证金。撞角色会一起淘汰。</p></div><span class="private-label">${icon("eye", 12)} 仅你可见</span></div><div class="hand-cards">${(game.phase === "plan" ? ROLE_ORDER : ownTokens().map(t => t.role)).map(
      (r) => {
        const enabled = game.enabledRoles.includes(r),
          tutorialLock = config.tutorial && game.round === 1 && r !== "thief";
        return `<div class="hand-card-wrap">${roleCard(r, { button: true, selected: ui.selected.includes(r), disabled: locked || !enabled || tutorialLock })}<div class="card-detail ${enabled ? "" : "disabled"}">${!enabled ? (r === "mastermind" ? "7人及以上启用" : "本人数不启用") : ROLES[r].short}</div></div>`;
      },
    ).join(
      "",
    )}</div></section>${game.phase === "plan" && !p?.committed ? `<div class="hand-confirm">${mainButton("commit", "秘密派遣", locked || ui.selected.length !== game.slotsPerPlayer)}<small>已选 ${ui.selected.length} / ${game.slotsPerPlayer} 张 · 关闭面板保留选择</small></div>` : ""}</div>`;
}
function openHand() {
  if (viewer() < 0) return;
  ui.modal = "hand";
  modalShell("我的私有手牌 · 关闭即收起", `<div class="modal-body">${renderHand()}</div>`);
}
function renderActionDetails() {
  const id = viewer(),
    p = game.players[id],
    actor = requiredActor(),
    usable = !ui.busy && (config.mode === "solo" || ui.viewer >= 0);
  if (game.ruling)
    return `<section class="public-panel"><div class="panel-eyebrow">RULE CHECK · 待确认</div><h2>先把规则说清楚。</h2><p>${esc(game.ruling.message)}</p><div class="notice">此处已暂停，没有自动补款、借款或选择赢家。只有本桌明确商定的补充规则，才会写入记录。</div></section>${actionBar("等待本桌主持裁定", "所有裁定会单独标记为“视频未确认”。", mainButton("ruling", "记录主持裁定"))}`;
  if (game.phase === "plan") {
    const ready = p?.committed,
      locked = !usable || ready || actor !== id;
    return `${renderHandFold()}${actionBar(ready ? "你的派遣已保密提交" : ui.selected.length ? ui.selected.map((r) => ROLES[r].name).join(" ＋ ") : "选好你的角色，别急着告诉他们", ui.busy ? "其他玩家正在秘密派遣……" : ready ? "等待其他玩家完成派遣。" : config.tutorial && game.round === 1 ? "视频示例中，你派遣怪盗。其他玩家将按视频示例派遣。" : `本轮保证金 ${cash(game.slotsPerPlayer * 2)}万 · 当前资产 ${cash(p?.money || 0)}万`, mainButton("commit", `秘密派遣 · −${cash(game.slotsPerPlayer * 2)}万`, locked || ui.selected.length !== game.slotsPerPlayer))}`;
  }
  if (game.phase === "declarations") {
    const t = game.tokens.find(
        (t) => t.id === game.declarationOrder[game.declarationIndex],
      ),
      mine = t?.owner === id;
    return `<section class="public-panel"><div class="panel-eyebrow">${game.declarationIndex + 1} / ${game.tokens.length} · 顺时针宣称</div><h2>${esc(game.players[t.owner].name)}，你派了谁？</h2><p>宣称可以说真话，也可以说谎。此刻不要公开角色归属。</p>${mine ? `<span class="private-truth">${icon("lock", 12)} 你的真实派遣：${ROLES[t.role].name}${game.slotsPerPlayer === 2 ? `（第${t.slot + 1}个角色）` : ""}</span>${choiceButtons(game.enabledRoles, "choose-claim", ui.claim)}` : "<p>对手正在组织措辞……</p>"}</section>${actionBar("从首领开始，每个角色轮流发言", "发言结束后进入自由谈判。", mainButton("claim", ui.claim ? `宣称“我是${ROLES[ui.claim].name}”` : "选择要宣称的角色", !mine || !ui.claim || !usable))}`;
  }
  if (game.phase === "negotiation") {
    const remaining = ownTokens().filter((t) => !t.withdrawn),
      allOut = !remaining.length;
    return `<section class="public-panel"><div class="panel-eyebrow">THE DEAL · 自由谈判</div><h2>${config.tutorial && game.round === 1 ? "300万，买一次退出。" : "现在，谈谈你的价码。"}</h2><p>${config.tutorial && game.round === 1 ? "视频中，你和小美都宣称怪盗。用300万请小美退出，她还能拿回200万保证金。" : "可以协商、当场给钱，或让某个角色退出。答应以后给的钱可以反悔；已退出的人仍能发言和投票。"}</p><div class="negotiation-tools"><button class="tool-btn" data-action="bribe">${icon("users", 20)}<span>请人退出<small>双方同意，当场交易</small></span></button><button class="tool-btn" data-action="transfer">${icon("arrow", 20)}<span>当场转账<small>用现金表达诚意</small></span></button><button class="tool-btn" data-action="withdraw" ${allOut ? "disabled" : ""}>${icon("close", 20)}<span>主动退出<small>每角色退回200万</small></span></button></div><div class="button-row" style="margin-top:12px"><button class="text-btn" data-action="say">${icon("plus", 13)} 说点什么</button>${config.mode === "hotseat" ? `<button class="text-btn" data-action="switch">${icon("lock", 13)} 切换操作者</button>` : ""}${config.tutorial && game.round === 1 && !game.tokens.find((t) => t.owner === 0)?.withdrawn ? '<button class="text-btn" data-action="video-bribe">按视频出价300万</button>' : ""}</div></section>${actionBar(`首领：${esc(game.players[game.leader].name)}`, `全体${game.players.length}人投票，至少${Math.ceil(game.players.length / 2)}人同意即开抢。`, mainButton("propose", game.leader === id ? "提议开始抢劫" : config.mode === "solo" ? "请首领发起投票" : "切换到首领发起投票", !usable))}`;
  }
  if (game.phase === "vote") {
    const mine = actor === id;
    return `<section class="public-panel"><div class="panel-eyebrow">THE VOTE · 全员表决</div><h2>${esc(game.players[actor]?.name || "大家")}，开始行动吗？</h2><p>至少一半同意，谈判立即结束；没有通过就接着谈。退出的玩家照样投票。</p><div class="vote-grid">${game.players.map((p) => `<span class="vote-chip ${p.id in game.votes ? (game.votes[p.id] ? "yes" : "no") : ""}">${esc(p.name)} · ${p.id in game.votes ? (game.votes[p.id] ? "赞成" : "继续谈") : "待投票"}</span>`).join("")}</div></section>${actionBar(`通过门槛 ${Math.ceil(game.players.length / 2)} / ${game.players.length}`, "请按当前玩家依次投票。", `<div class="button-row"><button class="secondary-btn" data-action="vote-no" ${!mine || !usable ? "disabled" : ""}>继续谈判</button>${mainButton("vote-yes", "同意开抢", !mine || !usable)}</div>`)}`;
  }
  if (game.phase === "heist") {
    const r = ROLE_ORDER[game.heistStep],
      prompt = getAbilityPrompt(game),
      humanChoice = prompt && isHuman(prompt.owner),
      myChoice = humanChoice && prompt.owner === id;
    const group = game.tokens.filter((t) => !t.withdrawn && t.role === r);
    let options = "";
    if (myChoice && prompt.type === "role")
      options = choiceButtons(prompt.choices, "choose-target-role", ui.target);
    if (myChoice && prompt.type === "token")
      options = `<div class="claim-choices">${prompt.choices
        .map((tid) => {
          const t = game.tokens.find((t) => t.id === tid);
          return `<button class="choice ${ui.target === tid ? "selected" : ""}" data-action="choose-target-token" data-token="${tid}"><span class="coin" style="--role:${ROLES[t.role].color}">${ROLES[t.role].symbol}</span>${esc(game.players[t.owner].name)} · ${ROLES[t.role].name}</button>`;
        })
        .join("")}</div>`;
    return `<section class="public-panel"><div class="panel-eyebrow">${game.heistStep + 1} / 6 · 按角色顺序结算</div><h2><span style="color:${ROLES[r].color}">${ROLES[r].symbol}</span> ${ROLES[r].name}行动</h2><p>${ROLES[r].description}</p>${group.length > 1 ? '<div class="notice warning">该角色有两个或更多参与者，将全部淘汰。暴徒仍可发动取钱能力。</div>' : ""}${prompt ? `<p>${esc(game.players[prompt.owner].name)}${humanChoice ? "，请作出选择。" : "将按陪练策略作出选择。"}</p>` : ""}${options}</section>${actionBar(prompt ? prompt.message : group.length ? "公开身份，核对冲突并结算能力" : "本轮无人参与该角色，继续下一位", "技术员 → 怪盗 → 暴徒 → 欺诈师 → 智囊 → 司机", mainButton("resolve", myChoice && !ui.target ? "请选择目标" : "亮牌并结算", !usable || (humanChoice && (!myChoice || !ui.target))))}`;
  }
  if (game.phase === "payout") {
    const survivors = game.tokens.filter((t) => !t.withdrawn && !t.eliminated),
      bonus = survivors.reduce(
        (n, t) => n + (game.loot.bonuses[t.role] || 0),
        0,
      ),
      alone = survivors.length === 1 && survivors[0].role === "technician";
    return `<section class="public-panel"><div class="panel-eyebrow">THE SPLIT · 最后一笔账</div><h2>${alone ? "只剩技术员，行动失败。" : "人还在，钱就有你一份。"}</h2><p>${alone ? "按视频规则：技术员失去500万，中央赃款全部丢弃。" : "先按赃物牌为幸存角色追加现金，再按角色数平分；不足整百万，向上凑整，由储备现金补足。"}</p><div class="summary-stats"><div class="stat-box"><span>当前中央现金</span><b>${cash(game.pool)}<small>万</small></b></div><div class="stat-box"><span>幸存角色追加</span><b>+${cash(alone ? 0 : bonus)}<small>万</small></b></div><div class="stat-box"><span>参与平分</span><b>${survivors.length}<small>个角色</small></b></div></div></section>${actionBar("按角色分赃，不按玩家人数", "三人局同时留有两个角色的玩家，可以拿两份。", mainButton("settle", "结算本轮分赃"))}`;
  }
  if (game.phase === "summary" || game.phase === "gameover") {
    const summary = game.summary;
    return `<section class="public-panel">${game.phase === "gameover" ? `<div class="winner-banner">${icon("crown", 31)}<div class="panel-eyebrow" style="margin-top:10px">THE MONEY IS YOURS</div><h2>${esc(game.players[game.winner].name)}，漂亮收工。</h2><p>最终资产 ${cash(game.players[game.winner].money)}万 · ${game.players[game.winner].money >= 50 ? "达到5000万立即获胜" : "五轮资产最高，平手按首领顺时针判断"}</p></div>` : `<div class="panel-eyebrow">JOB ${String(game.round).padStart(2, "0")} · 行动结算</div><h2>${summary?.technicianAlone ? "技术员独存，赃款丢弃。" : "这票，分好了。"}</h2>${summary ? `<p>${summary.survivors.length ? `${cash(summary.poolBeforeSplit)}万 ÷ ${summary.survivors.length}个角色${summary.technicianAlone ? "，技术员另付500万" : `，向上凑整后每份${cash(summary.perShare)}万，储备现金补${cash(summary.reserveTopUp)}万`}` : "没有幸存角色；已按本桌明确裁定处置赃款，详见对局记录"}。</p>` : ""}`}<button class="icon-btn" data-action="standings" aria-label="查看资产明细" title="查看资产明细">${icon("chart",18)}</button></section>${actionBar(game.phase === "gameover" ? "这桌故事，记在账上。" : game.round === 5 ? "第五票结束，揭晓最终赢家" : `下一任首领：${esc(game.players[game.nextLeader]?.name || "待确认")}`, game.phase === "gameover" ? "可以导出记录，或另开一桌。" : config.tutorial && game.round === 1 ? "视频示例已复现，下一轮可自由选择角色。" : "角色牌全部收回，进出牌翻回参与面。", game.phase === "gameover" ? `<div class="button-row"><button class="secondary-btn" data-action="export">${icon("download", 14)} 导出记录</button>${mainButton("new", "再开一桌")}</div>` : mainButton("next", game.round === 5 ? "揭晓最终赢家" : "开始下一票"))}`;
  }
  return "";
}
function renderActions() {
  const id = viewer();
  if (id < 0) return {message:'<section class="current-task"><h2>私密交接中</h2><p>请当前玩家确认后继续。</p></section>',operations:'<span class="operation-status">等待交接确认</span>'};
  const projected = playerView(game,id), info = turnInfo(projected,{host:id});
  const usable = !ui.busy && (config.mode === "solo" || ui.viewer >= 0);
  const button = (action,label,enabled = true) => mainButton(action,label,!usable || !enabled);
  let title = info.title, body = "", controls = "", tools = "";
  if (game.ruling) {body = `<p>${esc(game.ruling.message)}</p>`;controls = button("ruling","记录主持裁定");}
  else if (game.phase === "plan") {
    const ready = game.players[id].committed;
    body = `<p>已提交 ${game.players.filter(p => p.committed).length} / ${game.players.length} 人 · 每角色 200 万保证金</p>`;
    controls = ready ? button("hand","查看我的派遣") : ui.selected.length === game.slotsPerPlayer ? button("commit","确认派遣",requiredActor() === id) : button("hand","选择手牌");
  } else if (game.phase === "declarations") {
    title = `${esc(game.players[projected.declaration.owner].name)}宣称身份`;
    controls = button("decision",projected.declaration.owner === id ? "选择宣称" : "等待对方宣称",projected.declaration.owner === id);
  } else if (game.phase === "negotiation") {
    const tool = (act,glyph,label,disabled = false) => `<button class="icon-btn" data-action="${act}" aria-label="${label}" title="${label}" ${disabled ? "disabled" : ""}>${icon(glyph,18)}</button>`;
    tools = `<div class="deal-tools">${tool("negotiation","chat","谈判与发言")}${tool("bribe","users","提出退出交易")}${tool("transfer","arrow","当场转账")}${tool("withdraw","close","退出角色",ownTokens().every(t => t.withdrawn))}${config.mode === "hotseat" ? tool("switch","lock","切换操作者") : ""}</div>`;
    controls = button("propose",game.leader === id ? "提议开始抢劫" : config.mode === "solo" ? "请首领发起投票" : "切换到首领发起投票");
  } else if (game.phase === "vote") {
    body = `<div class="vote-progress"><b>${Object.values(game.votes).filter(Boolean).length}</b> / ${Math.ceil(game.players.length/2)} 票赞成即可开抢</div>`;
    controls = `<div class="button-row">${button("vote-yes","赞成开抢",requiredActor() === id)}${button("vote-no","继续谈判",requiredActor() === id)}</div>`;
  } else if (game.phase === "heist") {
    const prompt = getAbilityPrompt(game), humanChoice = prompt && isHuman(prompt.owner);
    title = `${ROLES[ROLE_ORDER[game.heistStep]].name}行动`;
    body = `<p>${esc(ROLES[ROLE_ORDER[game.heistStep]].short)}</p>`;
    controls = humanChoice ? button("decision",prompt.owner === id ? "选择能力目标" : "等待对方选择",prompt.owner === id) : button("resolve","亮牌并结算");
  } else if (game.phase === "payout") {
    body = `<div class="compact-stats"><span>公共池<b>${cash(game.pool)}万</b></span><span>幸存角色<b>${game.tokens.filter(t => !t.withdrawn && !t.eliminated).length} 个</b></span></div>`;
    controls = button("settle","结算本轮分赃");
  } else {
    const recap = roundRecap(game,id);
    title = game.phase === "gameover" ? `${esc(game.players[game.winner].name)}获胜` : "这票，分好了";
    body = `<div class="compact-stats"><span>本轮变化<b>${recap.delta}</b></span><span>当前资产<b>${recap.assets}</b></span></div><p>${game.phase === "gameover" ? "完整排名与记录从“更多”查看" : `下一轮首领：${esc(recap.leader)}`}</p>`;
    controls = game.phase === "gameover" ? button("victory","查看获胜者",true,"secondary-btn")+button("new","再开一桌") : button("next",game.round === 5 ? "揭晓最终赢家" : "开始下一轮");
  }
  const recap = ["summary","gameover"].includes(game.phase) ? roundRecap(game,id) : null;
  const message = game.ruling?.message || (recap ? `本轮变化 ${recap.delta} · 当前资产 ${recap.assets}${game.phase === "gameover" ? "" : ` · 下一轮首领：${recap.leader}`}` : ui.feedback?.text || info.next);
  return {
    message: `<section class="current-task"><h2>${title}</h2><button class="event-copy next-instruction" data-action="event-detail" aria-label="查看完整消息">${esc(message)}</button><div class="task-detail">${body}</div></section>`,
    operations: `<div class="action-bar">${tools}${controls}</div>`,
  };
}
function renderSidebar() {
  const index = phaseIndex(),
    tips = [
      [
        "藏好底牌，留好退路。",
        "相同角色会一起淘汰。即使派的是怪盗，也未必需要承认。",
      ],
      [
        "嘴上可以吹，现金当场给。",
        "保证金已经在中央。给出一个比留下来更划算的退出价码，也许能避免两败俱伤。",
      ],
      [
        "出手有先后，现金有上限。",
        "角色被叫到时必须说实话。中央的钱不够拿时，有多少拿多少。",
      ],
      [
        "向上凑整，按角色分钱。",
        "先看独存技术员，再追加赃物奖励，最后向上凑整平分。",
      ],
    ][index];
  return `<aside class="sidebar"><section class="side-section"><div class="section-label">${icon("book", 14)} 本轮行动档案</div><div class="side-round">JOB ${String(game.round).padStart(2, "0")} / 05</div><h2 class="side-loot-title">${esc(game.loot.name)}</h2><div class="side-loot-value"><strong>${cash(game.loot.amount)}</strong><small>万美金 · 基础赃款</small></div><div class="side-bonuses">${Object.entries(
    game.loot.bonuses,
  )
    .map(
      ([r, n]) =>
        `<span class="bonus-tag"><span class="coin" style="--role:${ROLES[r].color}">${ROLES[r].symbol}</span>${ROLES[r].name}<b>+${cash(n)}万</b></span>`,
    )
    .join(
      "",
    )}</div><p class="body-copy">追加金额加入中央现金池，<br>由所有幸存角色一起平分。</p></section><section class="side-section"><div class="section-label">${icon("info", 14)} 行动须知</div><div class="mini-flow"><div class="mini-flow-item"><span class="flow-num">01</span><div><b>每角色交200万</b><p>退出时可以取回；<br>被淘汰则不退。</p></div></div><div class="mini-flow-item"><span class="flow-num">02</span><div><b>同角色全部淘汰</b><p>暗牌也不例外；<br>暴徒仍能拿200万。</p></div></div><div class="mini-flow-item"><span class="flow-num">03</span><div><b>5000万立即获胜</b><p>任何时候达到都算，<br>包括谈判转账。</p></div></div></div><div class="side-note">${game.deckType === "verified-practice" ? "当前为教学复现：已确认1500万牌×5。" : game.deckType === "designed-v1" ? "参考资料＋原创补全牌库：按人数随机抽取五个不同目标，来源见图鉴。" : "当前牌堆由用户补充导入。"} <button data-action="pending">查看说明</button></div></section><section class="side-section"><div class="section-label">${icon("eye", 14)} 牌桌小抄</div><h3 class="tip-title">${tips[0]}</h3><p class="body-copy">${tips[1]}</p><button class="side-button" data-action="video">${icon("play", 12)} 复现视频中的六人示例</button></section><section class="side-section"><button class="side-link" data-action="history"><span>最近发生</span>${icon("arrow", 13)}</button><div class="activity-list">${game.log
    .slice(-3)
    .reverse()
    .map((e) => `<div class="activity-item ${e.kind}">${esc(e.text)}</div>`)
    .join("")}</div></section></aside>`;
}
function openMore() {
  ui.modal = "more";
  const tools = [["heist-order","book","抢劫事件顺序"],["cards","cards","所有卡片"],["standings","chart","资产明细"],["history","clock","对局记录"],["briefing","info","本轮档案"],["rules","book","规则"],["new","plus","新对局"],["release","info","版本 v"+RELEASE.version]];
  modalShell("更多功能", `<div class="modal-body"><div class="more-tools">${tools.map(([action,glyph,label]) => `<button class="secondary-btn" data-action="${action}">${icon(glyph)}${label}</button>`).join("")}<button class="secondary-btn" data-audio="open">${icon("sound")}声音设置</button><button class="secondary-btn" data-screen="retry">${icon("expand")}全屏竖屏</button><a class="secondary-btn" href="./play.html">${icon("home")}联机大厅</a><a class="secondary-btn" href="./play.html?mode=demo">${icon("play")}自动演示</a></div></div>`);
}
function render() {
  document.body?.classList.toggle("table-active",true);
  void mobileScreen.enter();
  const pub = getPublicView(game), id = viewer(), panel = renderActions();
  const player = `<div class="dock-player"><span>${id >= 0 ? esc(game.players[id].name) : "私密交接中"}</span><b>${id >= 0 ? cash(game.players[id].money)+"万" : "—"}</b></div>${id >= 0 ? renderHandFold() : ""}<span class="table-context">${config.mode === "hotseat" ? "同屏" : "单机"} · ${game.players.length}人</span>`;
  const head = `<header class="site-header compact-header"><a class="brand brand-link" href="./play.html"><span class="brand-name">百万美金</span></a><nav class="top-nav" aria-label="主要功能"><button class="nav-btn" data-action="multiplayer" aria-label="联机">${icon("users",16)}<span>联机</span></button><button class="nav-btn" data-action="more" aria-label="更多功能">${icon("more",16)}<span>更多</span></button></nav></header>`;
  app.innerHTML = head + tableLayout({mode:"solo",round:game.round,index:phaseIndex(),player,board:renderBoard(pub),message:panel.message,operations:panel.operations});
  ensurePrivacy();
  const notice = stageNotice(game,ui.notices);
  if (notice) {
    ui.modal = notice.kind;
    modalShell(notice.title, '<div class="modal-body">'+notice.body+'</div>');
  } else if (modal.open && ui.modal === "heist-order") {
    if (game.phase === "heist") modalShell("抢劫事件顺序", '<div class="modal-body">'+heistOrderView(game)+'</div>');
    else closeModal();
  } else if (modal.open && ui.modal === "loot") {
    modalShell("本轮赃物牌", '<div class="modal-body">'+lootDetailView(game.loot)+'</div>');
  }
  if (modal.open && ["hand","decision","negotiation"].includes(ui.modal)) {
    const focusedRole = document.activeElement?.dataset?.role;
    if (ui.modal === "hand") openHand();
    else if (ui.panelPhase === game.phase) modalShell(ui.modal === "decision" ? "当前选择" : "谈判与发言", `<div class="modal-body">${renderActionDetails()}</div>`);
    else closeModal();
    if (focusedRole) modal.querySelector?.(`[data-role="${focusedRole}"]`)?.focus();
  }
}
function modalShell(title, body, footer = "") {
  modal.classList.toggle("hand-drawer", ui.modal === "hand");
  modal.innerHTML = `<div class="modal-head"><h2>${title}</h2><button class="icon-btn" data-action="close" aria-label="关闭面板">${icon("close", 16)}</button></div>${body}${footer}`;
  if (!modal.open) modal.showModal();
}
function closeModal() {
  if (modal.open) modal.close();
  ui.modal = null;
  ui.pendingAction = null;
}
function confirmSoloAction(action, description) {
  ui.modal = "confirm";
  modalShell("请确认操作", `<div class="modal-body"><p>${esc(description)}</p></div><div class="modal-foot"><button class="secondary-btn" data-action="close">取消</button><button class="primary-btn" data-action="confirm-action">确认执行</button></div>`);
  ui.pendingAction = {action, game};
}
function openRules() {
  ui.modal = "rules";
  modalShell(
    "行动手册",
    `<div class="modal-body"><p>依据桌游鼠王的<a href="https://www.bilibili.com/video/BV1Uwxk6wE8u/" target="_blank" rel="noopener noreferrer">《百万美金规则》视频</a>制作。下列时间可对应原视频核对。金额以“万美金”显示。</p><h3>先准备一张桌子</h3><div class="rules-row"><span class="rules-time">00:32</span><b>3–9人。</b>4人用怪盗、暴徒、司机；5人再加欺诈师；3人或6人再加技术员；7–9人六种全用。</div><div class="rules-row"><span class="rules-time">00:40</span>每人完整角色手牌、进出牌、初始1000万；随机抽5张赃物牌。最近看过劫案电影的人拿首领牌，本项目由开局界面指定。</div><h3>一轮四步</h3>${[
      [
        "01:14",
        "谋划",
        "翻开一张赃物牌，加入基础赃款。每人派一张角色并交200万；3人局每人派两种角色、交400万。洗混后留一张暗牌，其余公开但不标归属。",
      ],
      [
        "02:06",
        "谈判",
        "从首领起顺时针宣称角色，可以说谎。随后自由谈判；可以当场转账或达成退出交易。退出的每个角色取回200万保证金，不再抢劫，仍可发言和投票。",
      ],
      [
        "03:16",
        "投票及抢劫",
        "首领提议，全体投票，至少一半赞成就开抢，否则继续谈。按角色顺序站出并说实话；同角色有两个或更多，全部淘汰，保证金不退。",
      ],
      [
        "04:52",
        "分赃",
        "只剩技术员时，他失去500万、赃款丢弃。否则按幸存角色给中央追加赃物牌奖励，再按角色平分，向上凑整到百万，储备现金补差。",
      ],
    ]
      .map(
        ([time, title, body]) =>
          `<div class="rules-row"><span class="rules-time">${time}</span><b>${title}</b><p style="margin:6px 0 0 44px">${body}</p></div>`,
      )
      .join(
        "",
      )}<h3>出手顺序与能力</h3>${ROLE_ORDER.map((r, i) => `<div class="rules-role">${roleCard(r, { mini: true })}<div><strong>${i + 1}. ${ROLES[r].name} <span class="rules-time" style="margin-left:6px">${ROLES[r].time}</span></strong><p>${ROLES[r].description}</p></div></div>`).join("")}<h3>收工与胜负</h3><div class="rules-row"><span class="rules-time">05:26</span>任意时候有人达到5000万立即获胜；否则首领交给钱最少的人，手牌收回，进出牌复位。本桌补充：最低资产并列时，按原始座位顺序取第一位。</div><div class="rules-row"><span class="rules-time">05:40</span>最多5轮，资产最高者赢。终局资产平手，按当前首领起顺时针最近者胜。</div><div class="rules-row"><span class="rules-time">05:50</span>交易只需参与者同意；答应以后给的钱可以反悔。中央钱不足时，有多少拿多少。</div><div class="rules-row"><span class="rules-time">06:16</span>3人局每人两个角色，分开退出、分开分赃；司机也按幸存角色收钱。</div><div class="notice">普通局从28张参考资料＋原创补全牌库中，按人数筛选后随机抽五张。教学复现仍保留已确认牌×5。电脑决策和页面布局是数字化实现选择，原视频展示的是实体桌游教学。</div></div>`,
    `<div class="modal-foot"><button class="secondary-btn" data-action="pending">查看待确认事项</button><button class="primary-btn" data-action="close">回到牌桌</button></div>`,
  );
}
function openPending() {
  ui.modal = "pending";
  modalShell(
    "这些细节，等待确认",
    `<div class="modal-body"><p>已经确认的规则正常执行。以下项目在视频中没有被充分说明，程序不会把练习设置当作原版规则。</p>${UNCERTAINTIES.map((item, i) => `<article class="pending-item"><h3>0${i + 1} · ${item.title}</h3><p>${item.detail}</p></article>`).join("")}<h3>视觉与交互的还原范围</h3><p>保留深绿桌面、卡牌上下分区、匿名公共牌、左侧赃物牌、右侧现金及阶段顺序。人物、目标与纸钞为统一绘制的原创SVG卡牌，图鉴可查看完整牌面及来源；翻牌、选牌、金额浮动与页面适配为数字化交互，非视频中的原生游戏画面。不包含视频音轨。</p></div>`,
    `<div class="modal-foot"><button class="primary-btn" data-action="close">知道了，回到牌桌</button></div>`,
  );
}
function openHistory() {
  ui.modal = "history";
  modalShell(
    "牌桌有记忆",
    `<div class="modal-body"><p>当前第${game.round}票 · 记录只包含已发生的公开操作，不导出尚未亮明的秘密派遣。</p>${game.log.map((e) => `<div class="log-item ${e.kind}"><small>${String(e.id).padStart(3, "0")}</small><span>${esc(e.text)}</span></div>`).join("")}</div>`,
    `<div class="modal-foot"><button class="secondary-btn" data-action="export">${icon("download", 14)} 导出公开记录</button><button class="primary-btn" data-action="close">回到牌桌</button></div>`,
  );
}
function nameFields(n, human = 4) {
  return `<div class="names-grid">${Array.from({ length: n }, (_, i) => `<label class="field"><span>座位 ${i + 1}</span><input name="name-${i}" maxlength="12" required value="${esc(game.players.length === n ? game.players[i].name : i === Math.min(human, n - 1) ? "你" : DEFAULT_NAMES[i] === "你" ? "小林" : DEFAULT_NAMES[i])}"></label>`).join("")}</div>`;
}
function openNew() {
  ui.modal = "new";
  ui.pendingDeck = null;
  modalShell(
    "开一桌新的故事",
    `<form id="new-form"><div class="modal-body"><p>3–9人，同一台设备即可开桌。新对局会替换自动存档，上一桌会保留一份备份。</p><div class="modal-grid"><label class="field"><span>参与人数</span><select name="count" id="player-count">${[3, 4, 5, 6, 7, 8, 9].map((n) => `<option value="${n}" ${n === game.players.length ? "selected" : ""}>${n}人${n === 3 ? " · 每人派两个角色" : ""}</option>`).join("")}</select></label><label class="field"><span>操作方式</span><select name="mode"><option value="solo" ${config.mode === "solo" ? "selected" : ""}>电脑陪练 · 你与电脑对手</option><option value="hotseat" ${config.mode === "hotseat" ? "selected" : ""}>同屏轮流 · 全部真人操作</option></select></label></div><div class="modal-grid"><label class="field"><span>你的座位（电脑陪练模式）</span><select name="human" id="human-select">${game.players.map((p) => `<option value="${p.id}" ${p.id === config.human ? "selected" : ""}>座位${p.id + 1}</option>`).join("")}</select></label><label class="field"><span>最近看过劫案电影的玩家 / 首领</span><select name="leader" id="leader-select">${game.players.map((p) => `<option value="${p.id}" ${p.id === game.leader ? "selected" : ""}>座位${p.id + 1}</option>`).join("")}</select></label></div><div id="name-fields">${nameFields(game.players.length)}</div><div class="notice">新设计牌库：28张目标按人数筛选，随机抽取5张不同赃物。可确认数值优先采用参考资料，其余为原创补全，图鉴可查来源。</div><label class="field"><span>可选：导入已补充的5张赃物牌（JSON）</span><input type="file" id="deck-file" accept=".json,application/json"><div class="form-help" id="deck-status">不导入则使用上述新设计牌库。<a href="./data/loot-example.json" download>下载格式示例</a>；导入内容会标为用户补充。</div></label><p class="form-help">陪练角色选择、出价接受与投票是程序策略，不属于视频规则。同屏模式有私密交接屏，适合真实口头谈判。</p></div><div class="modal-foot">${localStorage.getItem(BACKUP) ? '<button type="button" class="secondary-btn" data-action="restore">恢复上一桌</button>' : ""}<button type="button" class="secondary-btn" data-action="close">取消</button><button class="primary-btn" type="submit">铺好牌桌 ${icon("arrow", 14)}</button></div></form>`,
  );
}
function replaceGame(next, nextConfig) {
  epoch++;
  sound.cancel();
  void sound.play({ sound: "deal", text: "新牌桌已铺好，请秘密选择角色" });
  ui.busy = false;
  try {
    localStorage.setItem(BACKUP, JSON.stringify({ game, config }));
  } catch {}
  ui.notices.clear();
  game = next;
  config = nextConfig;
  ui.viewer = config.mode === "hotseat" ? -1 : config.human;
  ui.selected = [];
  ui.claim = null;
  ui.target = null;
  ui.deltas = {};
  ui.feedback = null;
  closeModal();
  save();
  render();
  void pumpBots();
}
function openVideo() {
  ui.modal = "video";
  modalShell(
    "把视频中的那一票，再干一遍",
    `<div class="modal-body"><p>载入六人示例：小美、老王、大伟、丽丽、你、阿杰。你担任首领，派遣怪盗；丽丽会宣称自己是司机。</p><div class="notice">跟随操作：派遣怪盗 → 宣称怪盗 → 用300万请小美退出 → 提议开抢 → 逐角色结算。电脑按视频中的派遣和目标行动，结算结果可与视频逐项核对。</div><p>本轮结束后可继续自由练习。示例会替换当前自动存档；上一桌会保留备份。</p></div>`,
    `<div class="modal-foot"><button class="secondary-btn" data-action="close">取消</button><button class="primary-btn" data-action="load-video">载入六人示例 ${icon("play", 14)}</button></div>`,
  );
}
function openBribe(prefill = false) {
  if (game.phase !== "negotiation") return;
  const id = viewer();
  const targets = game.tokens.filter((t) => !t.withdrawn && t.owner !== id);
  if (!targets.length) return toast("已经没有可协商退出的对手角色。");
  ui.modal = "bribe";
  modalShell(
    "给一个让人心动的价码",
    `<form id="bribe-form"><div class="modal-body"><p>支付给对方玩家，指定其一个角色退出。对方还会从中央拿回200万保证金。</p><label class="field"><span>请谁的哪个角色退出（只显示其宣称）</span><select name="token">${targets.map((t) => `<option value="${t.id}" ${prefill && t.owner === 0 ? "selected" : ""}>${esc(game.players[t.owner].name)} · 第${t.slot + 1}个角色 · 宣称${ROLES[t.claim].name}</option>`).join("")}</select></label><label class="field"><span>当场支付（单位：百万美金，1 = 100万）</span><input type="number" name="amount" min="0" max="${game.players[id].money}" step="1" value="${prefill ? 3 : 1}" required></label><p class="form-help">你当前有${cash(game.players[id].money)}万。${config.mode === "hotseat" ? "请先口头询问对方；确认即表示双方已同意。" : "电脑依据公开信息和自身角色评估是否接受，可能拒绝。"}<br>如果对方因此达到5000万，会立即获胜。</p></div><div class="modal-foot"><button type="button" class="secondary-btn" data-action="close">取消</button><button class="primary-btn" type="submit">${config.mode === "hotseat" ? "双方已同意，完成交易" : "提出退出交易"}</button></div></form>`,
  );
}
function openTransfer() {
  ui.modal = "transfer";
  modalShell(
    "现金，当场给",
    `<form id="transfer-form"><div class="modal-body"><p>这是一笔即时转账，不会使任何角色自动退出。关于“以后再给”的口头承诺不自动扣款。</p><label class="field"><span>收款人</span><select name="to">${game.players
      .filter((p) => p.id !== viewer())
      .map((p) => `<option value="${p.id}">${esc(p.name)}</option>`)
      .join(
        "",
      )}</select></label><label class="field"><span>转账金额（百万美金）</span><input type="number" name="amount" min="1" max="${game.players[viewer()].money}" value="1" required></label></div><div class="modal-foot"><button type="button" class="secondary-btn" data-action="close">取消</button><button class="primary-btn" type="submit">当场转账</button></div></form>`,
  );
}
function openWithdraw() {
  const ts = ownTokens().filter((t) => !t.withdrawn);
  if (!ts.length) return;
  ui.modal = "withdraw";
  modalShell(
    "这一票，我先撤",
    `<form id="withdraw-form"><div class="modal-body"><p>退出的角色取回200万保证金，不再参加本轮抢劫，也不能参与分赃；你仍能参与谈判和投票。</p><label class="field"><span>选择退出的角色（真实身份仅供本人查看）</span><select name="token">${ts.map((t) => `<option value="${t.id}">第${t.slot + 1}个角色 · ${ROLES[t.role].name}</option>`).join("")}</select></label></div><div class="modal-foot"><button type="button" class="secondary-btn" data-action="close">再想想</button><button class="danger-btn" type="submit">退出并取回200万</button></div></form>`,
  );
}
function openSwitch() {
  ui.modal = "switch";
  modalShell(
    "切换当前操作者",
    `<div class="modal-body"><p>选择玩家后会先进入私密交接屏；其他玩家请移开视线。</p><div class="claim-choices">${game.players.map((p) => `<button class="choice" data-action="switch-to" data-player="${p.id}">${esc(p.name)}${p.id === game.leader ? " · 首领" : ""}</button>`).join("")}</div></div>`,
  );
}
function openRuling() {
  const r = game.ruling;
  if (!r) return;
  ui.modal = "ruling";
  let fields = "";
  if (r.kind === "leader-tie" || r.kind === "simultaneous-win")
    fields = `<label class="field"><span>${r.kind === "leader-tie" ? "下一轮首领" : "获胜者"}</span><select name="choice">${r.choices.map((id) => `<option value="${id}">${esc(game.players[id].name)}</option>`).join("")}</select></label>`;
  else if (r.kind === "no-survivors")
    fields = `<div class="notice warning">只有本桌一致同意采用丢弃本轮赃款这一补充处理时，才确认此项。这不是视频已确认的规则；未达成一致时请保持暂停。</div><label class="field"><span>本桌同意的处置</span><select name="choice"><option value="discard">丢弃本轮赃款，进入本轮结束</option></select></label>`;
  else if (r.kind === "ability-order")
    fields = `<p class="form-help">依次选择所有暴徒的行动顺序，不得重复。</p>${r.choices
      .map(
        (_, i) =>
          `<label class="field"><span>第${i + 1}个行动</span><select name="order-${i}">${r.choices
            .map((tid, j) => {
              const t = game.tokens.find((t) => t.id === tid);
              return `<option value="${tid}" ${i === j ? "selected" : ""}>${esc(game.players[t.owner].name)} · 第${t.slot + 1}个角色</option>`;
            })
            .join("")}</select></label>`,
      )
      .join("")}`;
  else
    fields = `<div class="notice warning">这里提供的是人工余额调整工具。只有本桌明确采用补齐现金这一补充处理时，才使用此项；它不是原视频规则。若不接受，可以保留暂停状态或重开对局。</div><label class="field"><span>${esc(game.players[r.player].name)}裁定后的余额（百万，至少${r.required}）</span><input type="number" name="balance" min="${r.required}" max="1000" step="1" value="${r.required}" required></label>`;
  modalShell(
    "主持裁定 · 视频未明确",
    `<form id="ruling-form"><div class="modal-body"><p>${esc(r.message)}</p>${fields}<label class="field"><span>本桌商定的裁定说明（写入对局记录）</span><textarea name="note" maxlength="150" required placeholder="记录本桌商定的处理方式与原因"></textarea></label></div><div class="modal-foot"><button type="button" class="secondary-btn" data-action="close">保持暂停</button><button class="primary-btn" type="submit">记录裁定并继续</button></div></form>`,
  );
}
function exportLog() {
  const data = {
    title: "百万美金公开对局记录",
    source: "https://www.bilibili.com/video/BV1Uwxk6wE8u/",
    deck:
      game.deckType === "verified-practice"
        ? "教学复现：已确认牌×5"
        : game.deckType === "designed-v1" ? "参考资料＋原创补全牌库 v1" : "用户补充牌堆",
    round: game.round,
    phase: game.phase,
    winner: game.winner === null ? null : game.players[game.winner].name,
    players: game.players.map((p) => ({
      name: p.name,
      moneyInMillions: p.money,
    })),
    events: game.log,
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json;charset=utf-8",
    }),
    url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = `百万美金-第${game.round}票-公开记录.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast("公开记录已导出，不含尚未亮明的派遣。");
}

document.addEventListener("click", (event) => {
  const el = event.target.closest("[data-action]");
  if (!el || el.disabled) return;
  const action = el.dataset.action;
  if (action === "multiplayer") return confirmSoloAction({type:"ONLINE"},"将离开当前单机牌桌进入联机，单机对局会保留在此浏览器。是否继续？");
  if (action === "close") return closeModal();
  if (action === "cards") {ui.modal="cards";return modalShell("所有卡片",`<div class="modal-body">${catalogView(el.dataset.category,"data-action")}</div>`);}
  if (action === "card-detail") {ui.modal="cards";return modalShell("卡片详情",`<div class="modal-body">${cardDetail(el.dataset.card,"data-action")}</div>`);}
  if (action === "confirm-action") {
    const pending = ui.pendingAction;
    if (!pending) return;
    if (pending.game !== game) {closeModal();return toast("牌桌已更新，请重新核对操作。");}
    if (pending.action.type === "ONLINE") {save();epoch++;return location.assign("./play.html?panel=online");}
    closeModal();
    return apply(pending.action);
  }
  if (action === "unlock") {
    ui.viewer = Number(el.dataset.player);
    ui.selected = [];
    ui.claim = null;
    ui.target = null;
    handoff.close();
    render();
    return;
  }
  if (action === "release") return modalShell("版本与更新", `<div class="modal-body"><p>v${RELEASE.version} · ${RELEASE.title}</p><p>全新游戏大厅、原创分赃封面、联机弹窗与分类卡片图鉴。上一版本标签：${RELEASE.previous}。需要回退时告诉维护者目标版本。</p></div>`);
  if (action === "decision" || action === "negotiation") {
    ui.modal = action;
    ui.panelPhase = game.phase;
    return modalShell(action === "decision" ? "当前选择" : "谈判与发言", `<div class="modal-body">${renderActionDetails()}</div>`);
  }
  if (action === "hand") return openHand();
  if (action === "loot") {ui.modal="loot";return modalShell("本轮赃物牌", '<div class="modal-body">'+lootDetailView(game.loot)+'</div>');}
  if (action === "heist-order") {ui.modal="heist-order";return modalShell("抢劫事件顺序", '<div class="modal-body">'+heistOrderView(game)+'</div>');}
  if (action === "victory") {ui.modal="victory";return modalShell("本局获胜者", '<div class="modal-body">'+winnerView(game)+'</div>');}
  if (action === "more") return openMore();
  if (action === "event-detail") {
    ui.modal = "message";
    const id = viewer(), instruction = id >= 0 ? turnInfo(playerView(game,id),{host:id}).next : "请当前玩家确认交接后继续。";
    return modalShell("完整消息",`<div class="modal-body"><h3>${PHASE_NAMES[game.phase]}</h3><p>${esc(instruction)}</p><p>${esc(game.ruling?.message || phaseLesson(game.phase))}</p><p>${esc(ui.feedback?.text || game.log.at(-1)?.text || "尚无动作")}</p>${["summary","gameover"].includes(game.phase) ? resultsTable() : ""}</div>`);
  }
  if (action === "standings") return modalShell("资产明细", `<div class="modal-body">${resultsTable()}</div>`);
  if (action === "rules") return openRules();
  if (action === "pending") return openPending();
  if (action === "history") return openHistory();
  if (action === "new") return openNew();
  if (action === "video") return openVideo();
  if (action === "export") return exportLog();
  if (action === "table") {
    closeModal();
    window.scrollTo({
      top: 0,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
    return;
  }
  if (action === "load-video")
    return replaceGame(createGame({ seed: 2, leader: 4, practice: true }), {
      mode: "solo",
      human: 4,
      tutorial: true,
    });
  if (action === "restore") {
    try {
      const v = validSave(localStorage.getItem(BACKUP));
      replaceGame(v.game, v.config);
      toast("已恢复上一桌。");
    } catch {
      toast("上一桌备份无效，当前对局保持不变。");
    }
    return;
  }
  if (action === "briefing") return modalShell("本轮档案", `<div class="modal-body">${renderSidebar()}</div>`);
  if (action === "switch") return openSwitch();
  if (action === "switch-to") {
    const id = Number(el.dataset.player);
    ui.viewer = -1;
    closeModal();
    render();
    const target = id;
    handoff.innerHTML = `<div class="handoff-content"><div class="lock-disc">${icon("lock", 28)}</div><h2>请把屏幕交给${esc(game.players[target].name)}</h2><p>其他玩家请移开视线。</p><button class="primary-btn" data-action="unlock" data-player="${target}">我是${esc(game.players[target].name)}，继续</button></div>`;
    if (!handoff.open) handoff.showModal();
    return;
  }
  if (ui.busy) return toast("请等其他玩家完成当前操作。");
  if (action === "select-role") {
    const r = el.dataset.role;
    if (ui.selected.includes(r))
      ui.selected = ui.selected.filter((x) => x !== r);
    else if (game.slotsPerPlayer === 1) ui.selected = [r];
    else if (ui.selected.length < game.slotsPerPlayer) ui.selected.push(r);
    else return toast("三人局最多派遣两个不同角色。");
    void sound.play({ sound: "deal", text: "秘密选牌已更新" }, { replace: true });
    render();
    return;
  }
  if (action === "commit")
    return apply({ type: "COMMIT", player: viewer(), roles: [...ui.selected] });
  if (action === "choose-claim") {
    ui.claim = el.dataset.role;
    void sound.play({ sound: "tap", text: "已选择宣称，请确认发言" }, { replace: true });
    render();
    return;
  }
  if (action === "claim")
    return apply({
      type: "CLAIM",
      token: game.declarationOrder[game.declarationIndex],
      role: ui.claim,
    });
  if (action === "bribe") return openBribe();
  if (action === "video-bribe") return openBribe(true);
  if (action === "transfer") return openTransfer();
  if (action === "withdraw") return openWithdraw();
  if (action === "ruling") return openRuling();
  if (action === "say") {
    ui.modal = "say";
    modalShell(
      "说给全桌听",
      `<form id="say-form"><div class="modal-body"><p>发言是公开信息，不能更改已秘密派遣的角色。</p><label class="field"><span>${esc(game.players[viewer()].name)}的发言</span><textarea name="text" maxlength="100" required placeholder="你可以说实话，也可以吹牛。"></textarea></label></div><div class="modal-foot"><button class="primary-btn" type="submit">公开发言</button></div></form>`,
    );
    return;
  }
  if (action === "propose") {
    if (config.mode === "hotseat" && viewer() !== game.leader) {
      ui.viewer = -1;
      render();
      return;
    }
    return apply({ type: "PROPOSE", player: game.leader });
  }
  if (action === "vote-yes" || action === "vote-no")
    return apply({
      type: "VOTE",
      player: viewer(),
      yes: action === "vote-yes",
    });
  if (action === "choose-target-role") {
    ui.target = el.dataset.role;
    render();
    return;
  }
  if (action === "choose-target-token") {
    ui.target = el.dataset.token;
    render();
    return;
  }
  if (action === "resolve") {
    const prompt = getAbilityPrompt(game);
    let choice = {};
    if (prompt) {
      if (isHuman(prompt.owner))
        choice =
          prompt.type === "role"
            ? { targetRole: ui.target }
            : { targetToken: ui.target };
      else if (config.tutorial && game.round === 1)
        choice =
          prompt.type === "role"
            ? { targetRole: "brute" }
            : { targetToken: game.tokens.find((t) => t.owner === 4).id };
      else choice = chooseAbility(prompt, getPublicView(game));
    }
    return apply({ type: "RESOLVE", ...choice });
  }
  if (action === "settle") return apply({ type: "SETTLE" });
  if (action === "next") return apply({ type: "NEXT" });
});
document.addEventListener("submit", (event) => {
  if (!event.target.matches("form")) return;
  event.preventDefault();
  const form = event.target,
    data = new FormData(form);
  try {
    if (form.id === "new-form") {
      const n = Number(data.get("count")),
        names = Array.from({ length: n }, (_, i) =>
          String(data.get(`name-${i}`) || "").trim(),
        ),
        mode = String(data.get("mode")),
        human = Number(data.get("human")),
        leader = Number(data.get("leader"));
      const next = createGame({
        names,
        leader,
        ...(ui.pendingDeck ? { deck: ui.pendingDeck } : {}),
      });
      replaceGame(next, { mode, human, tutorial: false });
      return;
    }
    if (form.id === "bribe-form") {
      const t = game.tokens.find((t) => t.id === data.get("token")),
        amount = Number(data.get("amount"));
      if (
        !Number.isInteger(amount) ||
        amount < 0 ||
        amount > game.players[viewer()].money
      )
        throw new Error("金额必须在你的现有余额内。");
      const accepted =
        isHuman(t.owner) ||
        (config.tutorial && game.round === 1 && t.owner === 0
          ? amount >= 3
          : acceptsBribe(getPublicView(game), ownTokens(t.owner), amount));
      if (!accepted) {
        closeModal();
        toast(`${game.players[t.owner].name}拒绝了这次出价，资金未发生变化。`);
        return;
      }
      closeModal();
      apply({ type: "BRIBE", from: viewer(), token: t.id, amount });
      toast("交易达成，对方收钱并退出该角色。");
      return;
    }
    if (form.id === "transfer-form") {
      const a = {
        type: "TRANSFER",
        from: viewer(),
        to: Number(data.get("to")),
        amount: Number(data.get("amount")),
      };
      return confirmSoloAction(a, `立即转给${game.players[a.to].name} ${cash(a.amount)}万，款项即时到账，不会让角色退出。${game.players[a.to].money + a.amount >= 50 ? "对方到账后将立即获胜。" : ""}`);
    }
    if (form.id === "withdraw-form") {
      const a = { type: "WITHDRAW", token: String(data.get("token")) };
      return confirmSoloAction(a, "该角色退出本轮并退回200万保证金，此后不参与本轮抢劫分赃，仍可投票。");
    }
    if (form.id === "say-form") {
      const a = {
        type: "SAY",
        player: viewer(),
        text: String(data.get("text")),
      };
      closeModal();
      apply(a);
      return;
    }
    if (form.id === "ruling-form") {
      const r = game.ruling,
        a = { type: "RULE", note: String(data.get("note")) };
      if (r.kind === "leader-tie" || r.kind === "simultaneous-win")
        a.choice = Number(data.get("choice"));
      else if (r.kind === "no-survivors") a.choice = "discard";
      else if (r.kind === "ability-order") {
        a.order = r.choices.map((_, i) => String(data.get(`order-${i}`)));
        a.choice = a.order[0];
      } else a.balance = Number(data.get("balance"));
      const next = dispatch(game, a);
      void sound.transition(game, next);
      closeModal();
      game = next;
      save();
      render();
      void pumpBots();
      return;
    }
  } catch (e) {
    toast(e.message);
  }
});
document.addEventListener("change", async (event) => {
  if (event.target.id === "player-count") {
    const n = Number(event.target.value),
      human = Math.min(config.human, n - 1);
    $("#name-fields").innerHTML = nameFields(n, human);
    for (const [selector, current] of [
      ["#human-select", human],
      ["#leader-select", human],
    ])
      $(selector).innerHTML = Array.from(
        { length: n },
        (_, i) =>
          `<option value="${i}" ${i === current ? "selected" : ""}>座位${i + 1}</option>`,
      ).join("");
  }
  if (event.target.id === "deck-file") {
    const f = event.target.files[0];
    ui.pendingDeck = null;
    if (!f) return;
    try {
      if (f.size > 100000)
        throw new Error("牌库文件过大，请使用小于100KB的JSON。");
      ui.pendingDeck = validateDeck(JSON.parse(await f.text()));
      $("#deck-status").textContent =
        `已校验${ui.pendingDeck.length}张牌，开局时使用，标记为用户补充。`;
    } catch (e) {
      event.target.value = "";
      $("#deck-status").textContent = e.message;
      toast(e.message);
    }
  }
});
modal.addEventListener("close", () => {
  ui.modal = null;
});
handoff.addEventListener("cancel", (event) => event.preventDefault());
window.addEventListener("error", () =>
  toast("页面遇到异常，当前已保存的进度可在刷新后恢复。"),
);
installAudioControls(sound, (title, body) => modalShell(title, '<div class="modal-body">' + body + '</div>'));
render();
if (recovered)
  toast(
    config.mode === "hotseat"
      ? "已恢复对局，请先完成私密交接。"
      : "已恢复上次的牌桌。",
  );
void pumpBots();
