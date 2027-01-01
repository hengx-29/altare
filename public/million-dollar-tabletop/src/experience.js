import { cash } from "./ui.js";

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
