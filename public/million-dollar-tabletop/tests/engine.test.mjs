import test from "node:test";
import assert from "node:assert/strict";
import {
  createGame as createBaseGame,
  dispatch,
  rolesForCount,
  getPublicView,
  getAbilityPrompt,
} from "../src/engine.js";

const names = ["小美", "老王", "大伟", "丽丽", "你", "阿杰"];
// 本文件核对既有视频账目；新随机牌库另有独立覆盖。
const createGame = (options={}) => createBaseGame({...options, practice:true});
const play = (s, type, payload = {}) => dispatch(s, { type, ...payload });
function planned(roles, opts = {}) {
  let s = createGame({
    names: names.slice(0, roles.length),
    leader: 4 % roles.length,
    seed: 42,
    ...opts,
  });
  roles.forEach((rs, player) => {
    s = play(s, "COMMIT", { player, roles: Array.isArray(rs) ? rs : [rs] });
  });
  return s;
}
function declared(s) {
  while (s.phase === "declarations") {
    const t = s.tokens.find(
      (t) => t.id === s.declarationOrder[s.declarationIndex],
    );
    s = play(s, "CLAIM", { token: t.id, role: t.role });
  }
  return s;
}
function raid(s) {
  s = declared(s);
  s = play(s, "PROPOSE", { player: s.leader });
  for (let i = 0; i < s.players.length && s.phase === "vote"; i++)
    s = play(s, "VOTE", { player: i, yes: true });
  return s;
}
function resolveAll(s, choices = {}) {
  for (let guard = 0; guard < 30 && s.phase === "heist"; guard++) {
    s = play(s, "RESOLVE", choices[s.heistStep] || {});
  }
  return s;
}

test("人数配置与视频片尾流程卡一致", () => {
  assert.deepEqual(rolesForCount(4), ["thief", "brute", "driver"]);
  assert.deepEqual(rolesForCount(5), ["thief", "brute", "fraud", "driver"]);
  assert.deepEqual(rolesForCount(6), [
    "technician",
    "thief",
    "brute",
    "fraud",
    "driver",
  ]);
  assert.equal(rolesForCount(3).length, 5);
  assert.equal(rolesForCount(9).length, 6);
  assert.throws(() => rolesForCount(2));
});

test("完整复现视频六人示例：2700→2500→2000→1800→1400→1700，四份各500万", () => {
  let s = planned(
    ["thief", "driver", "fraud", "technician", "thief", "brute"],
    { seed: 2 },
  );
  assert.equal(s.pool, 27);
  assert.deepEqual(
    s.players.map((p) => p.money),
    [8, 8, 8, 8, 8, 8],
  );
  s = declared(s);
  s = play(s, "BRIBE", { from: 4, token: s.tokens[0].id, amount: 3 });
  assert.equal(s.pool, 25);
  assert.equal(s.players[0].money, 13);
  assert.equal(s.players[4].money, 5);
  s = raid(s);
  s = play(s, "RESOLVE", { targetRole: "brute" });
  assert.equal(s.tokens.find((t) => t.owner === 5).eliminated, true);
  s = play(s, "RESOLVE");
  assert.equal(s.pool, 20);
  s = play(s, "RESOLVE");
  assert.equal(s.pool, 18);
  assert.equal(s.players[5].money, 10);
  s = play(s, "RESOLVE", {
    targetToken: s.tokens.find((t) => t.owner === 4).id,
  });
  assert.equal(s.players[4].money, 8);
  s = play(s, "RESOLVE");
  s = play(s, "RESOLVE");
  assert.equal(s.pool, 14);
  s = play(s, "SETTLE");
  assert.equal(s.summary.poolBeforeSplit, 17);
  assert.equal(s.summary.perShare, 5);
  assert.equal(s.summary.reserveTopUp, 3);
  assert.deepEqual(
    s.players.map((p) => p.money),
    [13, 17, 15, 13, 13, 10],
  );
  assert.equal(s.nextLeader, 5);
});

test("谋划只公开匿名牌面，保留一张暗牌且不泄露归属", () => {
  const s = planned([
    "thief",
    "driver",
    "fraud",
    "technician",
    "thief",
    "brute",
  ]);
  const pub = getPublicView(s);
  assert.equal(pub.cards.filter((c) => c.role === null).length, 1);
  assert.ok(pub.cards.every((c) => !("owner" in c) && !("tokenId" in c)));
  assert.ok(pub.players.every((p) => !("roles" in p)));
  assert.ok(!("tokens" in pub));
});

test("三人局每人派两个不同角色，各付400万；退出按单个角色退200万", () => {
  let s = planned([
    ["thief", "driver"],
    ["brute", "fraud"],
    ["technician", "thief"],
  ]);
  assert.equal(s.tokens.length, 6);
  assert.equal(s.players[0].money, 6);
  s = declared(s);
  const target = s.tokens.find((t) => t.owner === 0);
  s = play(s, "WITHDRAW", { token: target.id });
  assert.equal(s.players[0].money, 8);
  assert.equal(s.tokens.filter((t) => t.owner === 0 && !t.withdrawn).length, 1);
});

test("同一玩家不能派两张相同角色；非法输入不改变原状态", () => {
  const s = createGame({ names: ["甲", "乙", "丙"] });
  assert.throws(() =>
    play(s, "COMMIT", { player: 0, roles: ["thief", "thief"] }),
  );
  assert.equal(s.players[0].money, 10);
  assert.equal(s.tokens.length, 0);
  assert.throws(() => play(s, "WITHDRAW", { token: "missing" }));
});

test("退出者仍能投票，六人中三个赞成即通过", () => {
  let s = declared(
    planned(["thief", "driver", "fraud", "technician", "thief", "brute"]),
  );
  s = play(s, "WITHDRAW", { token: s.tokens[0].id });
  s = play(s, "PROPOSE", { player: s.leader });
  for (let i = 0; i < 6 && s.phase === "vote"; i++)
    s = play(s, "VOTE", { player: i, yes: i < 3 });
  assert.equal(s.phase, "heist");
  assert.equal(s.votes[0], true);
});

test("同角色全部淘汰；每个暴徒即使淘汰仍拿200万", () => {
  let s = raid(planned(["brute", "brute", "driver", "thief"]));
  s = resolveAll(s);
  const brutes = s.tokens.filter((t) => t.role === "brute");
  assert.ok(brutes.every((t) => t.eliminated));
  assert.equal(s.players[0].money, 10);
  assert.equal(s.players[1].money, 10);
});

test("资金池不足时能力只拿剩余金额，不出现负现金池", () => {
  let s = raid(planned(["thief", "brute", "driver", "driver"]));
  s.pool = 3;
  s = play(s, "RESOLVE");
  s = play(s, "RESOLVE");
  assert.equal(s.players[0].money, 11);
  assert.equal(s.pool, 0);
  s = play(s, "RESOLVE");
  assert.equal(s.players[1].money, 8);
});

test("只剩技术员时失去500万并丢弃赃款", () => {
  let s = declared(
    planned(["technician", "thief", "thief", "brute", "brute", "driver"]),
  );
  s = play(s, "WITHDRAW", {
    token: s.tokens.find((t) => t.role === "driver").id,
  });
  s = raid(s);
  s = resolveAll(s, { 0: { targetRole: "brute" } });
  s = play(s, "SETTLE");
  assert.equal(s.players[0].money, 3);
  assert.equal(s.summary.technicianAlone, true);
  assert.equal(s.pool, 0);
});

test("谈判转账达到5000万立即获胜，后续动作被拒绝", () => {
  let s = declared(
    planned(["thief", "driver", "fraud", "technician", "thief", "brute"]),
  );
  s.players[0].money = 49;
  s = play(s, "TRANSFER", { from: 4, to: 0, amount: 1 });
  assert.equal(s.phase, "gameover");
  assert.equal(s.winner, 0);
  assert.throws(() => play(s, "PROPOSE", { player: 4 }));
});

test("无明确规则的个人余额不足先暂停，不自动负债或补款", () => {
  let s = createGame({ names: names, leader: 4 });
  s.players[0].money = 1;
  s = play(s, "COMMIT", { player: 0, roles: ["thief"] });
  assert.equal(s.ruling.kind, "insufficient-stake");
  assert.equal(s.players[0].money, 1);
  assert.equal(s.tokens.length, 0);
});

test("最低资产并列时按座位顺序选择第一位，直接交接首领", () => {
  let s = resolveAll(raid(planned(["thief", "brute", "driver", "driver"])));
  s.players.forEach((p) => { p.money = 10; });
  s.pool = 0;
  s.loot.bonuses = {};
  s = play(s, "SETTLE");
  assert.equal(s.ruling, null);
  assert.equal(s.nextLeader, 0);
  s = play(s, "NEXT");
  assert.equal(s.leader, 0);
});

test("最低资产并列不包含首位时选择首个并列者，不按当前首领顺时针选", () => {
  let s = resolveAll(raid(planned(["thief", "brute", "driver", "driver"])));
  s.leader = 3;
  s.players.forEach((p,i) => { p.money = i === 0 ? 11 : 10; });
  s.pool = 0;
  s.loot.bonuses = {};
  s = play(s, "SETTLE");
  assert.equal(s.ruling, null);
  assert.equal(s.nextLeader, 1);
});

test("五轮结束最高资产相同，按当前首领顺时针最近者胜", () => {
  let s = createGame({ names: names, leader: 4 });
  s.round = 5;
  s.phase = "summary";
  s.players.forEach((p) => {
    p.money = 20;
  });
  s = play(s, "NEXT");
  assert.equal(s.phase, "gameover");
  assert.equal(s.winner, 4);
});

test("赞成票达到至少半数时立即开抢，无需等待其余玩家投票", () => {
  let s = declared(
    planned(["thief", "driver", "fraud", "technician", "thief", "brute"]),
  );
  s = play(s, "PROPOSE", { player: s.leader });
  for (const player of [0, 1]) s = play(s, "VOTE", { player, yes: true });
  assert.equal(s.phase, "vote");
  s = play(s, "VOTE", { player: 2, yes: true });
  assert.equal(s.phase, "heist");
  assert.equal(Object.keys(s.votes).length, 3);
});

test("无人幸存时暂停等待明确裁定，不能擅自丢弃整笔赃款", () => {
  let s = resolveAll(raid(planned(["thief", "thief", "driver", "driver"])));
  assert.equal(s.phase, "payout");
  s = play(s, "SETTLE");
  assert.equal(s.ruling?.kind, "no-survivors");
  assert.equal(s.pool, 23);
  s = play(s, "RULE", {
    choice: "discard",
    note: "本桌商定：此种情况丢弃赃款",
  });
  assert.equal(s.pool, 0);
  assert.equal(s.phase, "summary");
});

test("三人局两角色同属一人时仍拿两份，司机按角色数收费", () => {
  let s = raid(
    planned([
      ["thief", "driver"],
      ["brute", "fraud"],
      ["brute", "fraud"],
    ]),
  );
  s = resolveAll(s);
  assert.equal(s.players[0].money, 13);
  assert.equal(s.pool, 16);
  s = play(s, "SETTLE");
  assert.equal(s.summary.perShare, 10);
  assert.equal(s.players[0].money, 33);
});

test("智囊向现金池追加赃物基础金额，而非直接给本人", () => {
  let s = createGame({ names: [...names, "小周"], seed: 1 });
  const assignments = [
    "mastermind",
    "driver",
    "brute",
    "brute",
    "thief",
    "thief",
    "fraud",
  ];
  assignments.forEach((role, player) => {
    s = play(s, "COMMIT", { player, roles: [role] });
  });
  s = raid(s);
  for (let i = 0; i < 4; i++) s = play(s, "RESOLVE");
  const pool = s.pool;
  s = play(s, "RESOLVE");
  assert.equal(s.pool, pool + 15);
  assert.equal(s.players[0].money, 8);
});

test("新设计牌库的3–9人配置均可完成五轮或触发即时胜利，现金永不为负", () => {
  for (let n = 3; n <= 9; n++) {
    let s = createBaseGame({
      names: Array.from({ length: n }, (_, i) => `玩家${i}`),
      leader: 0,
      seed: 1,
    });
    let guard = 0;
    while (s.phase !== "gameover" && guard++ < 300) {
      if (s.ruling) {
        const r = s.ruling;
        if (r.kind === "leader-tie" || r.kind === "simultaneous-win")
          s = play(s, "RULE", {
            choice: r.choices[0],
            note: "测试桌明确指定候选人",
          });
        else if (r.kind === "no-survivors")
          s = play(s, "RULE", {
            choice: "discard",
            note: "测试桌明确商定丢弃",
          });
        else if (r.kind === "ability-order")
          s = play(s, "RULE", {
            choice: r.choices[0],
            order: r.choices,
            note: "测试桌指定完整顺序",
          });
        else
          s = play(s, "RULE", {
            balance: r.required,
            note: "测试桌商定人工补足",
          });
      } else if (s.phase === "plan") {
        for (let i = 0; i < n; i++) {
          if (s.players[i].committed) continue;
          const r = s.enabledRoles;
          const chosen = [r[(i + s.round) % r.length]];
          if (n === 3) chosen.push(r[(i + s.round + 1) % r.length]);
          s = play(s, "COMMIT", { player: i, roles: chosen });
          if (s.ruling) break;
        }
      } else if (s.phase === "declarations") s = declared(s);
      else if (s.phase === "negotiation")
        s = play(s, "PROPOSE", { player: s.leader });
      else if (s.phase === "vote") {
        for (let i = 0; i < n && s.phase === "vote"; i++)
          s = play(s, "VOTE", { player: i, yes: true });
      } else if (s.phase === "heist") {
        const prompt = getAbilityPrompt(s);
        s = play(
          s,
          "RESOLVE",
          prompt
            ? prompt.type === "role"
              ? { targetRole: prompt.choices[0] }
              : { targetToken: prompt.choices[0] }
            : {},
        );
      } else if (s.phase === "payout") s = play(s, "SETTLE");
      else if (s.phase === "summary") s = play(s, "NEXT");
      assert.ok(s.pool >= 0);
      assert.ok(s.players.every((p) => p.money >= 0));
    }
    assert.equal(s.phase, "gameover", `${n}人对局应能完成`);
  }
});
