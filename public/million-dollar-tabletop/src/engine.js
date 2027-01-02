import { DEFAULT_DECK, LOOT_CARDS, ROLES, ROLE_ORDER, validateDeck } from "./data.js";

// 金额以“百万美金”为整数单位；UI转换为“万”。
// tokens是每次派遣的角色实体，三人局的两个角色共享owner的现金账户。
const requireRule = (v, msg) => {
  if (!v) throw new Error(msg);
};
const money = (n) => `${n * 100}万`;
const live = (t) => !t.withdrawn && !t.eliminated;
export function rolesForCount(n) {
  requireRule(Number.isInteger(n) && n >= 3 && n <= 9, "支持3–9人。");
  return ROLE_ORDER.filter((r) => r !== "technician" || n === 3 || n >= 6)
    .filter((r) => r !== "fraud" || n !== 4)
    .filter((r) => r !== "mastermind" || n >= 7);
}
function log(s, text, kind = "info", extra = {}) {
  s.log.push({
    id: s.log.length + 1,
    round: s.round,
    phase: s.phase,
    text,
    kind,
    ...extra,
  });
}
function random(s) {
  s.rng = (Math.imul(1664525, s.rng) + 1013904223) >>> 0;
  return s.rng / 4294967296;
}
function shuffle(s, a) {
  const out = [...a];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random(s) * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
function player(s, id) {
  requireRule(Number.isInteger(id) && !!s.players[id], "玩家不存在。");
  return s.players[id];
}
function token(s, id) {
  const t = s.tokens.find((t) => t.id === id);
  requireRule(t, "角色不存在。");
  return t;
}
function phase(s, ...allowed) {
  requireRule(allowed.includes(s.phase), "当前阶段不能执行这个操作。");
}
function win(s, id) {
  s.winner = id;
  s.phase = "gameover";
  log(s, `${s.players[id].name}达到5000万，立即获胜！`, "win");
}
function credit(s, id, n, reason, immediate = true) {
  s.players[id].money += n;
  if (n)
    log(
      s,
      `${s.players[id].name} ${n > 0 ? "+" : "−"}${money(Math.abs(n))} · ${reason}`,
      "money",
      { player: id, amount: n },
    );
  if (immediate && s.players[id].money >= 50) win(s, id);
}
function fromPool(s, id, n, reason) {
  const actual = Math.min(s.pool, n);
  s.pool -= actual;
  credit(s, id, actual, reason + (actual < n ? "（现金不足，只拿剩余）" : ""));
}
function beginRound(s) {
  s.phase = "plan";
  s.loot = structuredClone(s.deck[s.round - 1]);
  s.pool = s.loot.amount;
  s.reserveFlow += s.loot.amount;
  s.tokens = [];
  s.cardOrder = [];
  s.hiddenToken = null;
  s.players.forEach((p) => {
    p.committed = false;
  });
  s.declarationOrder = [];
  s.declarationIndex = 0;
  s.votes = {};
  s.heistStep = 0;
  s.summary = null;
  s.ruling = null;
  s.bruteOrder = null;
  s.noSurvivorDisposition = null;
  s.roundStart = s.players.map((p) => p.money);
  s.nextLeader = null;
  log(
    s,
    `第${s.round}票 · 翻开「${s.loot.name}」，从储备现金加入${money(s.loot.amount)}。`,
    "round",
  );
}
export function createGame(options = {}) {
  const names = options.names || ["小美", "老王", "大伟", "丽丽", "你", "阿杰"];
  const enabledRoles = rolesForCount(names.length);
  requireRule(
    names.every(
      (n) => typeof n === "string" && n.trim().length >= 1 && n.length <= 12,
    ),
    "姓名须为1–12字。",
  );
  const leader = options.leader ?? Math.min(4, names.length - 1);
  requireRule(
    Number.isInteger(leader) && leader >= 0 && leader < names.length,
    "首领不正确。",
  );
  const s = {
    version: 1,
    round: 1,
    leader,
    nextLeader: null,
    players: names.map((name, id) => ({
      id,
      name: name.trim(),
      money: 10,
      committed: false,
    })),
    enabledRoles,
    slotsPerPlayer: names.length === 3 ? 2 : 1,
    deck: options.deck ? validateDeck(options.deck) : [],
    deckType: options.deck ? "imported" : options.practice ? "verified-practice" : "designed-v1",
    rng: (options.seed ?? Date.now()) >>> 0,
    log: [],
    reserveFlow: names.length * 10,
    winner: null,
  };
  if (!options.deck) {
    const eligible = LOOT_CARDS.filter(card => Object.keys(card.bonuses).every(role => enabledRoles.includes(role)));
    s.deck = options.practice ? structuredClone(DEFAULT_DECK) : structuredClone(shuffle(s, eligible).slice(0, 5));
  }
  beginRound(s);
  return s;
}
function withdraw(s, t) {
  requireRule(!t.withdrawn, "这个角色已经退出。");
  t.withdrawn = true;
  s.pool -= 2;
  credit(s, t.owner, 2, "角色退出，取回保证金");
  log(
    s,
    `${s.players[t.owner].name}的第${t.slot + 1}个角色退出本轮，仍保留发言权和投票权。`,
  );
}
function personalRuling(s, kind, id, required, action, message) {
  s.ruling = { kind, player: id, required, action, message };
  log(s, `待确认：${message}（暂停，未自动扣款）`, "pending");
}
export function getAbilityPrompt(s) {
  // 在执行动作前生成需选择的目标，不改变状态；暗牌站出后才可用其归属。
  if (s.phase !== "heist") return null;
  const role = ROLE_ORDER[s.heistStep],
    group = s.tokens.filter((t) => !t.withdrawn && t.role === role);
  const active = group.length === 1 && !group[0].eliminated ? group[0] : null;
  if (!active) return null;
  if (role === "technician")
    return {
      type: "role",
      owner: active.owner,
      token: active.id,
      choices: [
        ...new Set(
          s.cardOrder
            .filter(
              (id) =>
                id !== s.hiddenToken ||
                token(s, id).revealed ||
                id === active.id,
            )
            .map((id) => token(s, id).role),
        ),
      ],
      message: "技术员：选择一种已翻开的角色全部淘汰。",
    };
  if (role === "fraud") {
    const targets = s.tokens.filter(
      (t) =>
        live(t) &&
        ["technician", "thief", "brute"].includes(t.role) &&
        t.owner !== active.owner,
    );
    if (targets.length)
      return {
        type: "token",
        owner: active.owner,
        token: active.id,
        choices: targets.map((t) => t.id),
        message: "欺诈师：选择未淘汰的技术员、怪盗或暴徒，偷取200万。",
      };
  }
  return null;
}
function finishLeader(s) {
  if (s.round >= 5 || s.phase === "gameover") return;
  const min = Math.min(...s.players.map((p) => p.money)),
    choices = s.players.filter((p) => p.money === min).map((p) => p.id);
  if (choices.length > 1)
    s.ruling = {
      kind: "leader-tie",
      choices,
      message:
        "多人资产并列最低。视频未说明新首领的选定方式，请由本桌主持指定。",
    };
  else s.nextLeader = choices[0];
}
function resolve(s, a) {
  phase(s, "heist");
  const role = ROLE_ORDER[s.heistStep],
    prompt = getAbilityPrompt(s);
  if (prompt?.type === "role")
    requireRule(
      prompt.choices.includes(a.targetRole),
      "请选择一种已翻开的角色。",
    );
  if (prompt?.type === "token")
    requireRule(
      prompt.choices.includes(a.targetToken),
      "请选择有效的欺诈目标。",
    );
  let group = s.tokens.filter((t) => !t.withdrawn && t.role === role);
  if (
    role === "brute" &&
    group.length > 1 &&
    s.pool > 0 &&
    s.pool < group.length * 2 &&
    !s.bruteOrder
  ) {
    s.ruling = {
      kind: "ability-order",
      choices: group.map((t) => t.id),
      action: a,
      message:
        "多名暴徒同时行动，现金不足以支付全体。视频未说明同角色内部顺序，请主持指定行动顺序。",
    };
    return;
  }
  if (prompt?.type === "token") {
    const target = token(s, a.targetToken);
    if (s.players[target.owner].money < 2) {
      personalRuling(
        s,
        "insufficient-theft",
        target.owner,
        2,
        a,
        "欺诈目标的现金不足200万，视频未说明处理方法。",
      );
      return;
    }
  }
  group.forEach((t) => {
    t.revealed = true;
  });
  log(
    s,
    `${s.heistStep + 1} / 6 · ${ROLES[role].name}行动${group.length ? `，${group.length}个角色站出。` : "，无人站出。"}`,
    "ability",
  );
  if (group.length > 1) {
    group.forEach((t) => {
      t.eliminated = true;
      t.reason = "撞角色";
    });
    log(
      s,
      `${group.length}个${ROLES[role].name}撞角色，全部淘汰${role === "brute" ? "；暴徒仍可取钱。" : "。"}`,
      "eliminate",
    );
  }
  const actor = group.find(live);
  if (role === "technician" && actor) {
    s.tokens
      .filter((t) => !t.withdrawn && t.role === a.targetRole)
      .forEach((t) => {
        t.eliminated = true;
        t.reason = "技术员指定";
      });
    log(
      s,
      `技术员选择${ROLES[a.targetRole].name}，该种角色全部淘汰。`,
      "eliminate",
    );
  } else if (role === "thief" && actor) fromPool(s, actor.owner, 5, "怪盗先取");
  else if (role === "brute") {
    if (s.bruteOrder)
      group.sort(
        (x, y) => s.bruteOrder.indexOf(x.id) - s.bruteOrder.indexOf(y.id),
      );
    for (const t of group) {
      fromPool(s, t.owner, 2, "暴徒取钱（淘汰也有效）");
      if (s.phase === "gameover") return;
    }
  } else if (role === "fraud" && actor && prompt) {
    const target = token(s, a.targetToken);
    credit(s, target.owner, -2, "被欺诈师偷取");
    credit(s, actor.owner, 2, "欺诈师所得");
  } else if (role === "mastermind" && actor) {
    s.pool += s.loot.amount;
    s.reserveFlow += s.loot.amount;
    log(s, `智囊从储备现金追加${money(s.loot.amount)}到中央。`, "money");
  } else if (role === "driver" && actor) {
    const count = s.tokens.filter(live).length;
    fromPool(s, actor.owner, count, `司机按${count}个幸存角色取钱`);
  }
  if (s.phase === "gameover") return;
  s.heistStep++;
  if (s.heistStep >= 6) s.phase = "payout";
}
function settle(s, a) {
  phase(s, "payout");
  const survivors = s.tokens.filter(live),
    alone = survivors.length === 1 && survivors[0].role === "technician";
  if (!survivors.length && s.noSurvivorDisposition !== "discard") {
    s.ruling = {
      kind: "no-survivors",
      action: a,
      message:
        "本轮没有任何幸存角色。视频未说明无人分赃时赃款如何处置，请本桌主持明确裁定。",
    };
    return;
  }
  if (alone && s.players[survivors[0].owner].money < 5) {
    personalRuling(
      s,
      "insufficient-penalty",
      survivors[0].owner,
      5,
      a,
      "独存技术员不足500万，视频未说明处理方法。",
    );
    return;
  }
  const summary = {
    before: [...s.roundStart],
    survivors: survivors.map((t) => t.id),
    technicianAlone: alone,
    bonus: 0,
    poolBeforeSplit: s.pool,
    perShare: 0,
    reserveTopUp: 0,
  };
  if (alone) {
    credit(s, survivors[0].owner, -5, "技术员独存惩罚");
    log(s, `只剩技术员，全部赃款${money(s.pool)}丢弃。`);
  } else if (survivors.length) {
    for (const t of survivors) {
      const bonus = s.loot.bonuses[t.role] || 0;
      if (bonus) {
        s.pool += bonus;
        s.reserveFlow += bonus;
        summary.bonus += bonus;
        log(
          s,
          `幸存${ROLES[t.role].name}触发赃物牌追加${money(bonus)}到中央。`,
          "money",
        );
      }
    }
    summary.poolBeforeSplit = s.pool;
    summary.perShare = Math.ceil(s.pool / survivors.length);
    summary.reserveTopUp = summary.perShare * survivors.length - s.pool;
    s.reserveFlow += summary.reserveTopUp;
    log(
      s,
      `${money(s.pool)}分给${survivors.length}个角色，向上凑整，每角色${money(summary.perShare)}；储备补足${money(summary.reserveTopUp)}。`,
      "split",
    );
    const credits = new Map();
    survivors.forEach((t) =>
      credits.set(t.owner, (credits.get(t.owner) || 0) + summary.perShare),
    );
    for (const [id, n] of credits) credit(s, id, n, "本轮平分", false);
  } else log(s, "没有幸存角色，无人分赃，中央现金丢弃。");
  s.pool = 0;
  s.summary = summary;
  s.phase = "summary";
  summary.after = s.players.map((p) => p.money);
  const reached = s.players.filter((p) => p.money >= 50).map((p) => p.id);
  if (reached.length === 1) win(s, reached[0]);
  else if (reached.length > 1)
    s.ruling = {
      kind: "simultaneous-win",
      choices: reached,
      message:
        "同一次分赃有多人同时达到5000万，视频未明确胜负处理，请主持裁定。",
    };
  else finishLeader(s);
}
export function dispatch(previous, a) {
  // 纯状态转换：所有校验及资金变化均发生在副本，非法操作不会破坏原存档。
  requireRule(
    previous?.version === 1 && a && typeof a.type === "string",
    "操作或存档无效。",
  );
  requireRule(previous.phase !== "gameover", "对局已经结束。");
  requireRule(!previous.ruling || a.type === "RULE", "请先完成主持裁定。");
  const s = structuredClone(previous);
  switch (a.type) {
    case "COMMIT": {
      phase(s, "plan");
      const p = player(s, a.player);
      requireRule(!p.committed, "已派遣，不可重选。");
      requireRule(
        Array.isArray(a.roles) &&
          a.roles.length === s.slotsPerPlayer &&
          new Set(a.roles).size === a.roles.length &&
          a.roles.every((r) => s.enabledRoles.includes(r)),
        `请选择${s.slotsPerPlayer}种不同的可用角色。`,
      );
      const stake = s.slotsPerPlayer * 2;
      if (p.money < stake) {
        personalRuling(
          s,
          "insufficient-stake",
          p.id,
          stake,
          a,
          "玩家现金不足保证金，视频未说明处理方法。",
        );
        break;
      }
      credit(s, p.id, -stake, "派遣保证金");
      s.pool += stake;
      p.committed = true;
      a.roles.forEach((role, slot) =>
        s.tokens.push({
          id: `r${s.round}-p${p.id}-${slot}`,
          owner: p.id,
          role,
          slot,
          claim: null,
          withdrawn: false,
          eliminated: false,
          revealed: false,
          reason: null,
        }),
      );
      if (s.players.every((p) => p.committed)) {
        s.cardOrder = shuffle(
          s,
          [...s.tokens]
            .sort((a, b) => a.owner - b.owner || a.slot - b.slot)
            .map((t) => t.id),
        );
        s.hiddenToken = s.cardOrder[0];
        for (let i = 0; i < s.players.length; i++) {
          const owner = (s.leader + i) % s.players.length;
          s.declarationOrder.push(
            ...s.tokens.filter((t) => t.owner === owner).map((t) => t.id),
          );
        }
        s.phase = "declarations";
        log(
          s,
          `派遣牌已洗混，${s.tokens.length - 1}张公开，1张暗置；从${s.players[s.leader].name}开始顺时针宣称角色。`,
        );
      }
      break;
    }
    case "CLAIM": {
      phase(s, "declarations");
      requireRule(
        s.declarationOrder[s.declarationIndex] === a.token,
        "请按首领起顺时针发言。",
      );
      requireRule(s.enabledRoles.includes(a.role), "宣称角色不在本局中。");
      const t = token(s, a.token);
      t.claim = a.role;
      log(
        s,
        `${s.players[t.owner].name}宣称「我是${ROLES[a.role].name}」。`,
        "claim",
      );
      s.declarationIndex++;
      if (s.declarationIndex === s.declarationOrder.length)
        s.phase = "negotiation";
      break;
    }
    case "SAY":
      phase(s, "negotiation");
      player(s, a.player);
      requireRule(
        typeof a.text === "string" &&
          a.text.trim().length > 0 &&
          a.text.length <= 100,
        "发言须为1–100字。",
      );
      log(s, `${s.players[a.player].name}：${a.text.trim()}`, "claim");
      break;
    case "WITHDRAW":
      phase(s, "negotiation");
      withdraw(s, token(s, a.token));
      break;
    case "BRIBE": {
      phase(s, "negotiation");
      const p = player(s, a.from),
        t = token(s, a.token);
      requireRule(
        !t.withdrawn && t.owner !== a.from,
        "请选择尚未退出的对手角色。",
      );
      requireRule(
        Number.isInteger(a.amount) && a.amount >= 0 && a.amount <= p.money,
        "金额须为余额内的整百万。",
      );
      credit(s, p.id, -a.amount, "支付退出交易");
      credit(s, t.owner, a.amount, "收取退出交易");
      if (s.phase !== "gameover") withdraw(s, t);
      break;
    }
    case "TRANSFER": {
      phase(s, "negotiation");
      const p = player(s, a.from);
      player(s, a.to);
      requireRule(
        a.from !== a.to &&
          Number.isInteger(a.amount) &&
          a.amount > 0 &&
          a.amount <= p.money,
        "转账须为余额内的正整百万，收款人须不同。",
      );
      credit(s, a.from, -a.amount, "当场转账");
      credit(s, a.to, a.amount, "收到当场转账");
      break;
    }
    case "PROPOSE":
      phase(s, "negotiation");
      requireRule(a.player === s.leader, "只有首领可以发起投票。");
      s.phase = "vote";
      s.votes = {};
      log(s, "首领提议开始抢劫，全体玩家投票（包括退出者）。");
      break;
    case "VOTE": {
      phase(s, "vote");
      player(s, a.player);
      requireRule(
        typeof a.yes === "boolean" && !(a.player in s.votes),
        "每人每次只能投一票。",
      );
      s.votes[a.player] = a.yes;
      const yes = Object.values(s.votes).filter(Boolean).length;
      if (
        yes >= Math.ceil(s.players.length / 2) ||
        Object.keys(s.votes).length === s.players.length
      ) {
        log(
          s,
          `投票：${yes}/${s.players.length}人赞成，通过门槛${Math.ceil(s.players.length / 2)}人。`,
          "vote",
        );
        s.phase =
          yes >= Math.ceil(s.players.length / 2) ? "heist" : "negotiation";
      }
      break;
    }
    case "RESOLVE":
      resolve(s, a);
      break;
    case "SETTLE":
      settle(s, a);
      break;
    case "NEXT": {
      phase(s, "summary");
      if (s.round >= 5) {
        const max = Math.max(...s.players.map((p) => p.money)),
          tied = s.players.filter((p) => p.money === max).map((p) => p.id),
          n = s.players.length;
        s.winner = tied.sort(
          (x, y) => ((x - s.leader + n) % n) - ((y - s.leader + n) % n),
        )[0];
        s.phase = "gameover";
        log(
          s,
          `${s.players[s.winner].name}以${money(max)}赢得五轮对局${tied.length > 1 ? "（平手按首领起顺时针判定）" : ""}。`,
          "win",
        );
      } else {
        requireRule(s.nextLeader !== null, "请先确定下一轮首领。");
        s.leader = s.nextLeader;
        s.round++;
        beginRound(s);
      }
      break;
    }
    case "RULE": {
      const r = s.ruling;
      requireRule(r, "目前没有待裁定事项。");
      requireRule(
        typeof a.note === "string" &&
          a.note.trim().length > 0 &&
          a.note.length <= 150,
        "请记录本桌裁定依据（1–150字）。",
      );
      s.ruling = null;
      if (r.kind === "leader-tie" || r.kind === "simultaneous-win") {
        requireRule(r.choices.includes(a.choice), "须从列出的玩家中选择。");
        if (r.kind === "leader-tie") s.nextLeader = a.choice;
        else win(s, a.choice);
      } else if (r.kind === "no-survivors") {
        requireRule(a.choice === "discard", "请选择本桌明确同意的处置方式。");
        s.noSurvivorDisposition = "discard";
      } else if (r.kind === "ability-order") {
        requireRule(r.choices.includes(a.choice), "请选择先行动的暴徒。");
        s.bruteOrder = [a.choice, ...r.choices.filter((id) => id !== a.choice)];
        if (s.pool > 2 && r.choices.length > 2) {
          requireRule(
            Array.isArray(a.order) &&
              a.order.length === r.choices.length &&
              new Set(a.order).size === a.order.length &&
              a.order.every((id) => r.choices.includes(id)),
            "请指定全部暴徒的完整顺序。",
          );
          s.bruteOrder = a.order;
        }
      } else {
        requireRule(
          Number.isInteger(a.balance) &&
            a.balance >= r.required &&
            a.balance <= 1000,
          `裁定后余额须至少为${money(r.required)}。`,
        );
        const diff = a.balance - s.players[r.player].money;
        s.reserveFlow += diff;
        credit(s, r.player, diff, "主持裁定的人工余额调整");
      }
      log(s, `主持裁定（视频未确认）：${a.note.trim()}`, "pending");
      if (r.action && s.phase !== "gameover") return dispatch(s, r.action);
      break;
    }
    default:
      throw new Error("未知操作。");
  }
  return s;
}
export function getPublicView(s) {
  // 公开牌仅保留洗牌后的位置与牌面，不能把token或owner透传给界面/陪练策略。
  return {
    round: s.round,
    phase: s.phase,
    leader: s.leader,
    pool: s.pool,
    enabledRoles: [...s.enabledRoles],
    loot: structuredClone(s.loot),
    players: s.players.map((p) => ({
      id: p.id,
      name: p.name,
      money: p.money,
      committed: p.committed,
      withdrawn: s.tokens.filter((t) => t.owner === p.id && t.withdrawn).length,
      claims: s.tokens
        .filter((t) => t.owner === p.id && t.claim)
        .map((t) => ({ slot: t.slot, claim: t.claim, withdrawn: t.withdrawn })),
      revealed: s.tokens
        .filter((t) => t.owner === p.id && t.revealed && !t.withdrawn)
        .map((t) => ({ role: t.role, eliminated: t.eliminated })),
    })),
    cards: s.cardOrder.map((id, slot) => {
      const t = token(s, id);
      return {
        slot,
        role: id === s.hiddenToken && !t.revealed ? null : t.role,
      };
    }),
    votes: { ...s.votes },
    heistStep: s.heistStep,
  };
}
