import test from "node:test";
import assert from "node:assert/strict";
import { createDemo, stepDemo } from "../src/demo.js";
import { playerView } from "../src/player-view.js";
import { RoomStore } from "../server/rooms.mjs";

test("无人演示在3–9人配置都完整到达胜负，默认首轮账目复现视频", () => {
  for (let n = 3; n <= 9; n++) {
    let demo = createDemo(n),
      first = null,
      steps = 0,
      sawCollision = false;
    while (demo.game.phase !== "gameover" && steps++ < 500) {
      demo = stepDemo(demo);
      if (demo.game.tokens.some((t) => t.reason === "撞角色"))
        sawCollision = true;
      if (demo.game.phase === "summary" && demo.game.round === 1)
        first = demo.game;
    }
    assert.equal(demo.game.phase, "gameover", `${n}人不得等待真人`);
    assert.ok(demo.game.players.every((p) => p.money >= 0));
    if (n === 6) {
      assert.equal(sawCollision, true, "默认演示也应展示撞角色淘汰");
      assert.deepEqual(
        first.players.map((p) => p.money),
        [13, 17, 15, 13, 13, 10],
      );
    }
    assert.equal(stepDemo(demo).step, demo.step);
  }
});

function table(count = 3) {
  const store = new RoomStore(),
    a = store.create("甲"),
    members = [a];
  for (let i = 1; i < count; i++)
    members.push(
      store.join(
        a.code,
        ["乙", "丙", "丁", "戊", "己", "庚", "辛", "壬"][i - 1],
      ),
    );
  const send = (
    m,
    action,
    id = crypto.randomUUID(),
    revision = store.room(m.code).revision,
  ) => store.act(m.code, m.session, { action, requestId: id, revision });
  return { store, members, send, code: a.code };
}
function start(t) {
  for (const m of t.members) t.send(m, { type: "READY", ready: true });
  t.send(t.members[0], { type: "START", leader: 0 });
}

test("开局必须至少3人且全员准备，按实际人数自动配置", () => {
  const t = table(2);
  assert.throws(() => t.send(t.members[0], { type: "START" }), /3|准备/);
  t.members.push(t.store.join(t.code, "丙"));
  assert.throws(() => t.send(t.members[0], { type: "START" }), /准备/);
  start(t);
  const v = t.store.snapshot(t.code, t.members[0].session);
  assert.equal(v.game.players.length, 3);
  assert.equal(v.game.slotsPerPlayer, 2);
  assert.throws(() => t.store.join(t.code, "迟到者"), /开局/);
});

test("每席只收到自己真实派遣，公共匿名牌没有token映射，房主也看不到", () => {
  const t = table(3);
  start(t);
  t.members.forEach((m, i) =>
    t.send(m, {
      type: "COMMIT",
      roles: [
        ["thief", "driver"],
        ["brute", "fraud"],
        ["technician", "thief"],
      ][i],
    }),
  );
  const s = t.store.room(t.code).game;
  for (let i = 0; i < 3; i++) {
    const v = t.store.snapshot(t.code, t.members[i].session).game;
    assert.equal(v.myTokens.length, 2);
    assert.ok(v.myTokens.every((x) => x.owner === i));
    assert.ok(
      v.tokens.filter((x) => x.owner !== i).every((x) => x.role === null),
    );
    assert.equal(v.cards.filter((c) => c.role === null).length, 1);
    assert.ok(v.cards.every((c) => !("id" in c) && !("owner" in c)));
    assert.ok(
      !("hiddenToken" in v) &&
        !("cardOrder" in v) &&
        !("deck" in v) &&
        !("rng" in v),
    );
  }
  s.ruling = {
    kind: "insufficient-stake",
    player: 0,
    required: 4,
    action: { type: "COMMIT", roles: ["thief", "driver"] },
    message: "待确认",
  };
  assert.ok(!("action" in playerView(s, 1).ruling));
});

test("服务器拒绝冒用角色、越权发牌和发起投票", () => {
  const t = table(3);
  start(t);
  t.send(t.members[0], {
    type: "COMMIT",
    player: 1,
    roles: ["thief", "driver"],
  });
  assert.equal(t.store.room(t.code).game.players[0].committed, true);
  assert.equal(t.store.room(t.code).game.players[1].committed, false);
  assert.throws(
    () => t.send(t.members[1], { type: "RULE", choice: 1, note: "伪造" }),
    /房主/,
  );
  assert.throws(() => t.store.snapshot(t.code, "forged-session"), /凭据|会话/);
});

test("动作请求幂等；过期版本不能覆盖其他人的更新", () => {
  const t = table(3),
    m = t.members[0],
    rev = t.store.room(t.code).revision;
  t.send(m, { type: "READY", ready: true }, "same-id", rev);
  const after = t.store.room(t.code).revision;
  t.send(m, { type: "READY", ready: true }, "same-id", rev);
  assert.equal(t.store.room(t.code).revision, after);
  assert.throws(
    () => t.send(t.members[1], { type: "READY", ready: true }, "stale", rev),
    /更新|版本/,
  );
});

test("退出交易需对方接受，付款只发生一次，其他玩家不能代接受", () => {
  const t = table(4);
  start(t);
  const assignments = ["thief", "thief", "brute", "driver"];
  assignments.forEach((role, i) =>
    t.send(t.members[i], { type: "COMMIT", roles: [role] }),
  );
  while (t.store.room(t.code).game.phase === "declarations") {
    const s = t.store.room(t.code).game,
      x = s.tokens.find((x) => x.id === s.declarationOrder[s.declarationIndex]);
    t.send(t.members[x.owner], { type: "CLAIM", role: x.role });
  }
  const target = t.store
    .snapshot(t.code, t.members[0].session)
    .game.tokens.find((x) => x.owner === 1).id;
  t.send(t.members[0], { type: "OFFER", token: target, amount: 3 });
  assert.equal(t.store.room(t.code).game.players[0].money, 8);
  const offer = t.store.room(t.code).offers[0];
  assert.throws(
    () => t.send(t.members[2], { type: "ACCEPT", offer: offer.id }),
    /本人|收款/,
  );
  t.send(t.members[1], { type: "ACCEPT", offer: offer.id }, "accept-once");
  const s = t.store.room(t.code).game;
  assert.equal(s.players[0].money, 5);
  assert.equal(s.players[1].money, 13);
  assert.equal(s.pool, s.loot.amount + 4 * 2 - 2);
  t.send(t.members[1], { type: "ACCEPT", offer: offer.id }, "accept-once");
  assert.equal(t.store.room(t.code).game.players[0].money, 5);
});

test("断线固定席位并暂停动作，凭据恢复后保持同一局和版本", () => {
  const t = table(3);
  start(t);
  t.store.setConnected(t.code, t.members[1].session, false);
  assert.equal(t.store.snapshot(t.code, t.members[0].session).paused, true);
  assert.throws(
    () => t.send(t.members[0], { type: "COMMIT", roles: ["thief", "driver"] }),
    /离线|断线/,
  );
  t.store.setConnected(t.code, t.members[1].session, true);
  const v = t.store.snapshot(t.code, t.members[1].session);
  assert.equal(v.self, 1);
  assert.equal(v.paused, false);
  assert.equal(v.game.players.length, 3);
});

test("房间真实走完五轮后可由房主重回大厅，所有席位须重新准备", () => {
  const t = table(3);
  start(t);
  let safety = 0;
  while (t.store.room(t.code).game.phase !== "gameover" && safety++ < 500) {
    const s = t.store.room(t.code).game;
    if (s.ruling) {
      const r = s.ruling,
        a = { type: "RULE", note: "测试桌明确同意本次处理" };
      if (r.kind === "leader-tie" || r.kind === "simultaneous-win")
        a.choice = r.choices[0];
      else if (r.kind === "no-survivors") a.choice = "discard";
      else if (r.kind === "ability-order") {
        a.order = r.choices;
        a.choice = r.choices[0];
      } else a.balance = r.required;
      t.send(t.members[0], a);
    } else if (s.phase === "plan") {
      const i = s.players.findIndex((p) => !p.committed);
      t.send(t.members[i], {
        type: "COMMIT",
        roles: [
          s.enabledRoles[(i + s.round) % s.enabledRoles.length],
          s.enabledRoles[(i + s.round + 1) % s.enabledRoles.length],
        ],
      });
    } else if (s.phase === "declarations") {
      const tok = s.tokens.find(
        (t) => t.id === s.declarationOrder[s.declarationIndex],
      );
      t.send(t.members[tok.owner], { type: "CLAIM", role: tok.role });
    } else if (s.phase === "negotiation")
      t.send(t.members[s.leader], { type: "PROPOSE" });
    else if (s.phase === "vote") {
      const i = s.players.findIndex((p) => !(p.id in s.votes));
      t.send(t.members[i], { type: "VOTE", yes: true });
    } else if (s.phase === "heist") {
      const v = playerView(s, 0),
        prompt = s.tokens.filter(
          (t) =>
            !t.withdrawn &&
            t.role ===
              ["technician", "thief", "brute", "fraud", "mastermind", "driver"][
                s.heistStep
              ],
        );
      const who =
        prompt.length === 1 && !prompt[0].eliminated ? prompt[0].owner : 0;
      const own = playerView(s, who),
        ability = own.ability;
      t.send(t.members[ability?.owner ?? 0], {
        type: "RESOLVE",
        ...(ability?.type === "role"
          ? { targetRole: ability.choices[0] }
          : ability
            ? { targetToken: ability.choices[0] }
            : {}),
      });
    } else if (s.phase === "payout") t.send(t.members[0], { type: "SETTLE" });
    else if (s.phase === "summary") t.send(t.members[0], { type: "NEXT" });
  }
  assert.equal(t.store.room(t.code).game.phase, "gameover");
  assert.throws(() => t.send(t.members[1], { type: "REMATCH" }), /房主/);
  t.send(t.members[0], { type: "REMATCH" });
  const v = t.store.snapshot(t.code, t.members[0].session);
  assert.equal(v.game, null);
  assert.equal(v.members.length, 3);
  assert.ok(v.members.every((m) => !m.ready));
});
