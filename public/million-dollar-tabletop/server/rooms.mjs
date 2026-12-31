import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { createGame, dispatch, getAbilityPrompt } from "../src/engine.js";
import { playerView } from "../src/player-view.js";

export class RoomError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
const check = (value, message, status) => {
  if (!value) throw new RoomError(message, status);
};
function cleanName(name) {
  check(
    typeof name === "string" &&
      name.trim().length >= 1 &&
      name.trim().length <= 12,
    "姓名须为1–12字",
  );
  return name.trim();
}
export class RoomStore {
  constructor() {
    this.rooms = new Map();
    this.listeners = new Map();
  }
  room(code) {
    const room = this.rooms.get(String(code).toUpperCase());
    check(room, "房间不存在或服务器已重启，请重新建房", 404);
    return room;
  }
  member(room, session) {
    const m = room.members.find((m) => m.session === session);
    check(m, "座位凭据无效，无法恢复会话", 401);
    return m;
  }
  create(name) {
    name = cleanName(name);
    check(this.rooms.size < 200, "服务器房间已满，请稍后重试", 429);
    let code;
    do {
      code = String(randomInt(100000, 1000000));
    } while (this.rooms.has(code));
    const room = {
      code,
      members: [],
      host: null,
      revision: 0,
      game: null,
      offers: [],
      notes: [],
      created: Date.now(),
    };
    this.rooms.set(code, room);
    const credential = this.join(code, name);
    room.host = room.members[0].id;
    return credential;
  }
  join(code, name) {
    const room = this.room(code);
    check(!room.game, "房间已经开局，只能用原座位凭据重连", 409);
    check(room.members.length < 9, "房间最多9人", 409);
    const m = {
      id: randomUUID(),
      session: randomBytes(24).toString("base64url"),
      name: cleanName(name),
      ready: false,
      connected: true,
      seen: Date.now(),
      requests: new Map(),
    };
    room.members.push(m);
    room.members.forEach((p) => {
      p.ready = false;
    });
    if (!room.host) room.host = m.id;
    this.changed(room);
    return { code: room.code, session: m.session };
  }
  changed(room) {
    room.revision++;
    for (const listener of this.listeners.get(room.code) || []) listener();
  }
  subscribe(code, fn) {
    this.room(code);
    if (!this.listeners.has(code)) this.listeners.set(code, new Set());
    this.listeners.get(code).add(fn);
    return () => this.listeners.get(code)?.delete(fn);
  }
  setConnected(code, session, connected) {
    const room = this.room(code),
      m = this.member(room, session);
    m.seen = Date.now();
    if (m.connected !== connected) {
      m.connected = connected;
      this.changed(room);
    }
  }
  snapshot(code, session) {
    const room = this.room(code),
      m = this.member(room, session),
      self = room.members.indexOf(m);
    return {
      code: room.code,
      revision: room.revision,
      self,
      host: room.members.findIndex((p) => p.id === room.host),
      members: room.members.map((p, i) => ({
        id: i,
        name: p.name,
        ready: p.ready,
        connected: p.connected,
      })),
      paused:
        !!room.game &&
        room.game.phase !== "gameover" &&
        room.members.some((p) => !p.connected),
      game: room.game ? playerView(room.game, self) : null,
      offers: room.offers.map((o) => ({ ...o })),
      notes: room.notes.slice(-30).map((n) => ({ ...n })),
    };
  }
  act(code, session, envelope) {
    const room = this.room(code),
      m = this.member(room, session),
      seat = room.members.indexOf(m),
      host = m.id === room.host;
    const { action: a, requestId, revision } = envelope || {};
    check(
      a &&
        typeof a.type === "string" &&
        typeof requestId === "string" &&
        requestId.length > 0 &&
        requestId.length <= 100,
      "请求格式不正确",
    );
    const signature = JSON.stringify(a);
    if (m.requests.has(requestId)) {
      check(
        m.requests.get(requestId) === signature,
        "相同请求ID不能用于不同操作",
        409,
      );
      return this.snapshot(code, session);
    }
    check(
      revision === room.revision,
      "牌桌已有更新，已同步最新状态，请再次确认操作",
      409,
    );
    const needHost = () => check(host, "只有房主可以执行此操作", 403);
    if (a.type === "READY") {
      check(!room.game, "已开局，不能更改准备状态");
      check(typeof a.ready === "boolean", "准备状态无效");
      m.ready = a.ready;
    } else if (a.type === "LEAVE") {
      check(!room.game, "已开局，席位保留用于重连；不能在局中改变人数");
      room.members.splice(seat, 1);
      room.members.forEach((p) => {
        p.ready = false;
      });
      if (host) room.host = room.members[0]?.id ?? null;
      this.changed(room);
      if (!room.members.length) this.rooms.delete(code);
      return { left: true };
    } else if (a.type === "START") {
      needHost();
      check(!room.game, "已经开局");
      check(
        room.members.length >= 3 && room.members.length <= 9,
        "需要3–9人才能开局",
      );
      check(
        room.members.every((p) => p.ready && p.connected),
        "需要全员在线并准备后开局",
      );
      const leader = a.leader ?? 0;
      check(
        Number.isInteger(leader) && room.members[leader],
        "请选择房间中的首领",
      );
      room.game = createGame({
        names: room.members.map((p) => p.name),
        leader,
      });
    } else if (a.type === "REMATCH") {
      needHost();
      check(room.game?.phase === "gameover", "请先完成当前对局");
      room.game = null;
      room.offers = [];
      room.members.forEach((p) => {
        p.ready = false;
      });
    } else {
      if (a.type === "RULE") needHost();
      check(room.game, "请先准备并开局");
      check(room.game.phase !== "gameover", "本局已结束，可返回大厅再开一局");
      check(
        room.members.every((p) => p.connected),
        "有玩家断线/离线，已暂停推进，等待重连",
        409,
      );
      const s = room.game;
      let action;
      const ownToken = (id) => {
        const t = s.tokens.find((t) => t.id === id);
        check(t && t.owner === seat, "只能操作本人派遣的角色", 403);
        return t;
      };
      if (a.type === "COMMIT")
        action = { type: "COMMIT", player: seat, roles: a.roles };
      else if (a.type === "CLAIM") {
        const t = s.tokens.find(
          (t) => t.id === s.declarationOrder[s.declarationIndex],
        );
        check(t?.owner === seat, "请等待轮到本人宣称", 403);
        action = { type: "CLAIM", token: t.id, role: a.role };
      } else if (a.type === "SAY")
        action = { type: "SAY", player: seat, text: a.text };
      else if (a.type === "TRANSFER")
        action = { type: "TRANSFER", from: seat, to: a.to, amount: a.amount };
      else if (a.type === "WITHDRAW") {
        ownToken(a.token);
        action = { type: "WITHDRAW", token: a.token };
      } else if (a.type === "PROPOSE") {
        check(s.leader === seat, "只有本轮首领可以提议投票", 403);
        action = { type: "PROPOSE", player: seat };
      } else if (a.type === "VOTE")
        action = { type: "VOTE", player: seat, yes: a.yes };
      else if (a.type === "RESOLVE") {
        const prompt = getAbilityPrompt(s);
        if (prompt)
          check(prompt.owner === seat, "应由发动能力的本人选择目标", 403);
        else needHost();
        action = {
          type: "RESOLVE",
          targetRole: a.targetRole,
          targetToken: a.targetToken,
        };
      } else if (a.type === "SETTLE" || a.type === "NEXT") {
        needHost();
        action = { type: a.type };
      } else if (a.type === "RULE") {
        action = {
          type: "RULE",
          choice: a.choice,
          order: a.order,
          balance: a.balance,
          note: a.note,
        };
      } else if (a.type === "OFFER") {
        check(s.phase === "negotiation" && !s.ruling, "仅谈判阶段可提出交易");
        const t = s.tokens.find((t) => t.id === a.token);
        check(
          t && !t.withdrawn && t.owner !== seat,
          "请选择对手尚未退出的角色",
        );
        check(
          Number.isInteger(a.amount) &&
            a.amount >= 0 &&
            a.amount <= s.players[seat].money,
          "出价须为余额内的整百万",
        );
        check(
          room.offers.filter((o) => o.status === "pending").length < 30,
          "待回应交易过多，请先处理现有交易",
        );
        room.offers.push({
          id: randomUUID(),
          from: seat,
          to: t.owner,
          token: t.id,
          slot: t.slot,
          amount: a.amount,
          status: "pending",
          round: s.round,
        });
        room.notes.push({
          text: `${m.name}向${room.members[t.owner].name}提出${a.amount * 100}万退出交易。`,
          kind: "offer",
        });
      } else if (a.type === "ACCEPT" || a.type === "REJECT") {
        check(s.phase === "negotiation" && !s.ruling, "该交易已不在谈判阶段");
        const o = room.offers.find((o) => o.id === a.offer);
        check(
          o && o.status === "pending" && o.round === s.round,
          "交易已结束或已失效",
        );
        check(o.to === seat, "只有收款本人能接受或拒绝交易", 403);
        if (a.type === "ACCEPT")
          action = {
            type: "BRIBE",
            from: o.from,
            token: o.token,
            amount: o.amount,
          };
        // 先完成引擎校验，再修改交易，避免失败时产生部分提交。
        if (action) room.game = dispatch(s, action);
        o.status = a.type === "ACCEPT" ? "accepted" : "rejected";
        room.notes.push({
          text: `${m.name}${a.type === "ACCEPT" ? "接受" : "拒绝"}了退出交易。`,
          kind: "offer",
        });
        action = null;
      } else throw new RoomError("该联机操作不被允许");
      if (action) room.game = dispatch(room.game, action);
      room.offers.forEach((o) => {
        if (
          o.status === "pending" &&
          (room.game.phase !== "negotiation" ||
            room.game.tokens.find((t) => t.id === o.token)?.withdrawn ||
            room.game.players[o.from].money < o.amount)
        )
          o.status = "expired";
      });
    }
    m.requests.set(requestId, signature);
    if (m.requests.size > 200)
      m.requests.delete(m.requests.keys().next().value);
    this.changed(room);
    return this.snapshot(code, session);
  }
}
