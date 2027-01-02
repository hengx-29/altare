import { createGame, dispatch, getAbilityPrompt } from "./engine.js";
import { DEFAULT_NAMES, VIDEO_ROLES } from "./data.js";

export const DEMO_CONVENTIONS =
  "演示约定（不是视频已确认规则）：最低资产并列、同时达标和同类暴徒按首领起顺时针；无人幸存丢弃赃款；个人现金不足由演示储备补至所需。真人联机不自动使用这些约定。";
export function createDemo(count = 6) {
  const names = Array.from({ length: count }, (_, i) => DEFAULT_NAMES[i]);
  const game = createGame({ names, leader: Math.min(4, count - 1), seed: 2, practice: true });
  game.log.push({
    id: game.log.length + 1,
    round: 1,
    phase: "plan",
    kind: "pending",
    text: DEMO_CONVENTIONS,
  });
  return {
    game,
    step: 0,
    narration:
      "自动演示已开场。使用视频已确认牌×5；未明确的边界采用已公示演示约定并记入记录。先翻开赃物牌，再秘密派遣。",
    negotiation: {},
    history: [],
  };
}
function autoRuling(s) {
  const r = s.ruling,
    n = s.players.length,
    order = (ids) =>
      [...ids].sort(
        (a, b) => ((a - s.leader + n) % n) - ((b - s.leader + n) % n),
      );
  const a = { type: "RULE", note: "演示约定，非视频已确认规则：" + r.message };
  if (r.kind === "leader-tie" || r.kind === "simultaneous-win")
    a.choice = order(r.choices)[0];
  else if (r.kind === "no-survivors") a.choice = "discard";
  else if (r.kind === "ability-order") {
    a.order = [...r.choices].sort((x, y) => {
      const a = s.tokens.find((t) => t.id === x).owner,
        b = s.tokens.find((t) => t.id === y).owner;
      return ((a - s.leader + n) % n) - ((b - s.leader + n) % n);
    });
    a.choice = a.order[0];
  } else a.balance = r.required;
  return a;
}
export function stepDemo(previous) {
  if (previous.game.phase === "gameover") return previous;
  const d = structuredClone(previous),
    s = d.game,
    n = s.players.length,
    video = n === 6 && s.round === 1;
  let a, narration;
  if (s.ruling) {
    a = autoRuling(s);
    narration = "遇到视频未明确的边界，演示按预先公示的约定记录裁定后继续。";
  } else if (s.phase === "plan") {
    const p = s.players.find((p) => !p.committed),
      roles = s.enabledRoles;
    const chosen = video
      ? [VIDEO_ROLES[p.id]]
      : [roles[(p.id + s.round - 1) % roles.length]];
    if (n === 3) chosen.push(roles[(p.id + s.round) % roles.length]);
    a = { type: "COMMIT", player: p.id, roles: chosen };
    narration = `${p.name}秘密派遣${chosen.length}个角色，每个交200万保证金。其他玩家看不到其选择。`;
  } else if (s.phase === "declarations") {
    const t = s.tokens.find(
      (t) => t.id === s.declarationOrder[s.declarationIndex],
    );
    const role = video && t.owner === 3 ? "driver" : t.role;
    a = { type: "CLAIM", token: t.id, role };
    narration = `轮到${s.players[t.owner].name}宣称身份。谈判时允许说谎，真实身份仍然保密。`;
  } else if (s.phase === "negotiation") {
    const step = d.negotiation[s.round] || 0;
    if (step === 0) {
      a = {
        type: "SAY",
        player: s.leader,
        text: video
          ? "同样是怪盗，不如我给你300万，你带着保证金退出？"
          : "撞角色会一起出局。我们先谈一个退出的价码。",
      };
      narration = "首领提出协商：通过公开发言和当场现金，让冲突角色退出。";
    } else if (step === 1) {
      if (video) {
        a = {
          type: "BRIBE",
          from: 4,
          token: s.tokens.find((t) => t.owner === 0).id,
          amount: 3,
        };
        narration =
          "双方同意：你付300万给小美，小美退出并从中央取回200万保证金。中央从2700万变为2500万。";
      } else if (s.round === 2) {
        a = {
          type: "SAY",
          player: (s.leader + 1) % n,
          text: "这个价我不接受。我留下，撞角色也不退。",
        };
        narration =
          "演示一次谈判失败：对方拒绝退出，接下来会展示相同角色全部淘汰的判定。";
      } else {
        const candidate = s.tokens.find(
          (t) =>
            !t.withdrawn &&
            t.owner !== s.leader &&
            s.tokens.some(
              (other) =>
                !other.withdrawn && other.id !== t.id && other.role === t.role,
            ),
        );
        if (candidate && s.players[s.leader].money >= 1) {
          a = { type: "BRIBE", from: s.leader, token: candidate.id, amount: 1 };
          narration =
            "演示双方达成100万退出交易。接受者取回这个角色的保证金，仍保留投票权。";
        } else {
          a = {
            type: "SAY",
            player: (s.leader + 1) % n,
            text: "这一票我留下。可以开始投票了。",
          };
          narration = "谈判达成阶段性共识，准备表决。";
        }
      }
    } else {
      a = { type: "PROPOSE", player: s.leader };
      narration = "首领发起表决，全体玩家都能投票，包括已经退出的玩家。";
    }
    d.negotiation[s.round] = step + 1;
  } else if (s.phase === "vote") {
    const p = s.players.find((p) => !(p.id in s.votes));
    a = {
      type: "VOTE",
      player: p.id,
      yes: video ? [0, 1, 2, 4].includes(p.id) : true,
    };
    narration = `${p.name}投票。至少${Math.ceil(n / 2)}人赞成即可开抢。`;
  } else if (s.phase === "heist") {
    const prompt = getAbilityPrompt(s);
    a = { type: "RESOLVE" };
    if (prompt?.type === "role")
      a.targetRole = prompt.choices.includes("brute")
        ? "brute"
        : prompt.choices.find((r) => r !== "technician") || prompt.choices[0];
    if (prompt?.type === "token")
      a.targetToken = video
        ? s.tokens.find((t) => t.owner === 4).id
        : prompt.choices[0];
    narration =
      "按角色顺序公开真实身份并执行能力；相同角色一起淘汰，暴徒例外仍能取钱。";
  } else if (s.phase === "payout") {
    a = { type: "SETTLE" };
    narration =
      "检查独存技术员，按赃物牌追加公共池奖励，再按幸存角色分赃，向上凑整到百万。";
  } else if (s.phase === "summary") {
    a = { type: "NEXT" };
    narration =
      s.round === 5
        ? "第五轮结束，比较资产并按首领起顺时针处理终局平手。"
        : "角色牌收回，首领交给最低资产玩家，自动进入下一轮。";
  }
  if (!a) throw new Error("演示遇到无法识别的阶段");
  d.game = dispatch(s, a);
  d.step++;
  d.narration = narration;
  d.history.push({
    step: d.step,
    round: s.round,
    phase: s.phase,
    type: a.type,
    narration,
  });
  if (d.game.phase === "gameover")
    d.narration = `完整对局演示结束，${d.game.players[d.game.winner].name}获胜。`;
  return d;
}
