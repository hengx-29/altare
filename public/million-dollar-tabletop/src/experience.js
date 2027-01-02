import { cash, esc, icon } from "./ui.js";
import { ROLES, ROLE_ORDER } from "./data.js";

export function heistOrderView(s) {
  return `<section class="heist-guide"><p>从上到下依次行动；轮到你时必须如实亮牌，同角色一起淘汰。</p><ol class="heist-order">${ROLE_ORDER.map((role,i) => `<li class="${!s.enabledRoles.includes(role) ? "inactive" : i === s.heistStep ? "current" : ""}"><b class="order-number">${i+1}</b><div><h3>${ROLES[role].name}${!s.enabledRoles.includes(role) ? " · 本局未启用" : ""}</h3><p>${ROLES[role].description}</p></div></li>`).join("")}</ol><p class="notice">角色行动结束后：检查技术员独存 → 幸存奖励入池 → 按幸存角色分赃，每份向上凑整至100万。</p></section>`;
}
export function heistEventView(s, event) {
  if (event === "payout") return `<section class="heist-guide"><h3>7. 分赃</h3><p>所有角色行动结束后，先检查是否只有技术员幸存；技术员独存时失去500万，中央赃款全部丢弃。</p><p>否则，按赃物牌为幸存角色追加奖励至公共池，再按幸存角色平分，每份向上凑整至100万，由储备现金补差。三人局每个幸存角色分别计一份。</p></section>`;
  if (!ROLE_ORDER.includes(event)) return heistOrderView(s);
  const index = ROLE_ORDER.indexOf(event), enabled = s.enabledRoles.includes(event);
  return `<section class="heist-guide"><h3>${index+1}. ${ROLES[event].name}</h3><p>${!enabled ? "本局未启用此角色。" : index === s.heistStep ? "当前行动。" : index < s.heistStep ? "本步骤已完成。" : "尚未轮到此步骤。"}</p><p>${ROLES[event].description}</p><p>轮到该角色时必须如实亮牌，同角色有两人或更多时全部淘汰；暴徒即使被淘汰仍可发动取钱能力。</p></section>`;
}
export function winnerView(s) {
  const winner = s.players[s.winner];
  if (!winner) return "";
  const ranking = [...s.players].sort((a,b) => b.money-a.money || (a.id === s.winner ? -1 : b.id === s.winner ? 1 : a.id-b.id));
  return `<section class="victory-panel">${icon("crown",40)}<p>本局获胜者</p><h3>${esc(winner.name)}</h3><strong>${cash(winner.money)}<small>万美金</small></strong><p>${winner.money >= 50 ? "率先达到5000万，立即获胜" : "五轮结束，按资产排名；平手按首领起顺时针判定"}</p><ol class="victory-ranking">${ranking.map((p,i) => `<li class="${p.id === s.winner ? "winner" : ""}"><span>${i+1}. ${esc(p.name)}</span><b>${cash(p.money)}万</b></li>`).join("")}</ol></section>`;
}
// 终局只自动弹一次；抢劫顺序由牌桌图标按需打开。
export function stageNotice(s, seen) {
  const kind = s.phase === "gameover" ? "victory" : null;
  if (!kind) return null;
  const key = kind + ":" + s.round;
  if (seen.has(key)) return null;
  seen.add(key);
  return {kind, title:"本局获胜者", body:winnerView(s)};
}

export const PHASE_NAMES = Object.freeze({plan:"秘密派遣",declarations:"宣称身份",negotiation:"自由谈判",vote:"全员表决",heist:"角色行动",payout:"分赃结算",summary:"本轮完成",gameover:"全局结束"});
export function actionOwners(s) {
  if (s.ruling) return [];
  if (s.phase === "plan") return s.players.filter(p => !p.committed).map(p => p.id);
  if (s.phase === "declarations") return s.declaration ? [s.declaration.owner] : [];
  if (s.phase === "vote") return s.players.filter(p => !(p.id in s.votes)).map(p => p.id);
  if (s.phase === "heist" && s.ability) return [s.ability.owner];
  if (s.phase === "negotiation") return [s.leader];
  return [];
}
export function turnInfo(s, {host = s.leader} = {}) {
  const ids = actionOwners(s), mine = ids.includes(s.self);
  const waiting = ids.slice(0,2).map(id => s.players[id].name).join("、") + (ids.length > 2 ? `等${ids.length}人` : "");
  let next;
  if (s.ruling) next = "等待主持记录本桌裁定";
  else if (s.phase === "plan") next = mine ? "选择手牌，确认后秘密派遣" : `等待${waiting || "其他玩家"}完成派遣`;
  else if (s.phase === "declarations") next = mine ? "轮到你宣称身份，可以说谎" : `等待${waiting}宣称身份`;
  else if (s.phase === "negotiation") next = s.self === s.leader ? "可谈判交易，达成共识后发起投票" : `可谈判交易，等待${s.players[s.leader].name}发起投票`;
  else if (s.phase === "vote") next = mine ? "请投下你的一票" : `等待${waiting || "其他玩家"}投票`;
  else if (s.phase === "heist") next = s.ability ? (mine ? "选择本次能力的目标" : `等待${waiting}选择目标`) : (s.self === host ? "推进当前角色的公开结算" : `等待${s.players[host].name}推进角色行动`);
  else if (s.phase === "payout") next = s.self === host ? "核对金额，结算本轮分赃" : `等待${s.players[host].name}结算分赃`;
  else if (s.phase === "summary") next = s.self === host ? "查看本轮结果，开始下一轮" : `等待${s.players[host].name}开始下一轮`;
  else next = "本局结束，可查看资产明细和对局记录";
  return {title:PHASE_NAMES[s.phase] || "当前行动", next, mine};
}
export function roundRecap(s, self = s.self) {
  const player = s.players[self], delta = player.money - s.roundStart[self];
  return {delta:(delta > 0 ? "+" : "") + cash(delta) + "万", assets:cash(player.money)+"万", leader:s.players[s.nextLeader]?.name || "待确认"};
}
export function demoDelay(before, next, speed = 850) {
  if (speed < 850 || !before || !next) return speed;
  const changedMoney = next.pool !== before.pool || next.players.some((p,i) => p.money !== before.players[i]?.money);
  return speed + (before.phase !== next.phase ? 900 : changedMoney ? 450 : 0);
}
const LESSONS = Object.freeze({
  plan: "秘密派遣角色，每个交200万保证金；底牌只对本人可见。",
  declarations: "轮流宣称身份，可以说谎；公开牌面没有玩家归属。",
  negotiation: "谈价格，减少撞角色；对方接受退出交易后才付款。",
  vote: "全员都能投票，至少半数赞成即可开始抢劫。",
  heist: "按角色顺序亮明身份；同角色一起淘汰，依规则执行能力。",
  payout: "奖励先加入公共池，再按幸存角色分赃。",
  summary: "核对本轮净收益，最低资产玩家接任下一轮首领。",
  gameover: "达到5000万立即获胜，否则五轮后比较资产。",
});
export const phaseLesson = phase => LESSONS[phase] || "";
export function teachingDelay(before, next, speed, seen) {
  const base = demoDelay(before,next,speed);
  return base + (speed >= 850 && !seen.has(next.phase) ? 1800 : 0);
}
// 输入必须来自公开／个人投影，只读公开动作、资产和公开状态变化。
export function actionFeedback(before, next) {
  if (!before?.players || !next?.players) return {players:[],text:""};
  const reset = next.round < before.round || (next.log?.at(-1)?.id ?? 0) < (before.log?.at(-1)?.id ?? 0);
  if (reset) return {players:[],text:""};
  const logs = (next.log || []).filter(e => e.id > (before.log?.at(-1)?.id || 0));
  const ids = new Set();
  next.players.forEach((p,i) => {
    if (p.money !== before.players[i]?.money || (p.committed && !before.players[i]?.committed)) ids.add(p.id);
    if (before.phase === "vote" && p.id in (next.votes || {}) && !(p.id in before.votes)) ids.add(p.id);
  });
  for (const t of next.tokens || []) {
    const old = before.tokens?.find(x => x.id === t.id);
    if (old && (old.claim !== t.claim || old.withdrawn !== t.withdrawn || old.eliminated !== t.eliminated || old.role !== t.role)) ids.add(t.owner);
  }
  let text = logs.at(-1)?.text || "";
  const outgoing = logs.find(e => e.amount < 0 && /支付退出交易|当场转账/.test(e.text));
  const incoming = outgoing && logs.find(e => e.amount === -outgoing.amount && e.player !== outgoing.player);
  if (incoming) {
    text = `${next.players[outgoing.player].name} → ${next.players[incoming.player].name} ${cash(incoming.amount)}万`;
    const refund = logs.find(e => e.player === incoming.player && e.amount > 0 && /保证金/.test(e.text));
    if (refund) text += ` · 另退保证金${cash(refund.amount)}万`;
  }
  // 逐票可能没有日志；不凭姓名或发言文本推断秘密归属。
  if (!text && before.phase === "vote") {
    const id = [...ids][0];
    if (id !== undefined) text = `${next.players[id].name}${next.votes[id] ? "赞成开抢" : "选择继续谈判"}`;
  }
  return {players:[...ids],text};
}
