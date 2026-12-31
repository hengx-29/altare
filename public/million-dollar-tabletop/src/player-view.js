import { getPublicView, getAbilityPrompt } from "./engine.js";
import { ROLE_ORDER } from "./data.js";

// 服务端/演示共用的白名单投影。绝不spread原始state或ruling.action。
export function playerView(s, self) {
  const pub = getPublicView(s);
  const called = s.phase === "heist" ? ROLE_ORDER[s.heistStep] : null;
  const publicRole = (t) => t.revealed || (!t.withdrawn && t.role === called);
  const tokens = s.tokens.map((t) => ({
    id: t.id,
    owner: t.owner,
    slot: t.slot,
    claim: t.claim,
    withdrawn: t.withdrawn,
    role: publicRole(t) ? t.role : null,
    eliminated: publicRole(t) ? t.eliminated : false,
    reason: publicRole(t) ? t.reason : null,
  }));
  const current =
    s.phase === "declarations"
      ? s.tokens.find((t) => t.id === s.declarationOrder[s.declarationIndex])
      : null;
  const prompt = getAbilityPrompt(s);
  let ruling = null;
  if (s.ruling) {
    const r = s.ruling;
    ruling = {
      kind: r.kind,
      message: r.message,
      choices: r.choices ? [...r.choices] : undefined,
      player: r.player,
      required: r.required,
    };
  }
  return {
    ...pub,
    self,
    slotsPerPlayer: s.slotsPerPlayer,
    deckType: s.deckType,
    players: pub.players.map((p) => ({
      ...p,
      revealed: tokens
        .filter((t) => t.owner === p.id && t.role && !t.withdrawn)
        .map((t) => ({ role: t.role, eliminated: t.eliminated })),
    })),
    tokens,
    myTokens: s.tokens.filter((t) => t.owner === self).map((t) => ({ ...t })),
    declaration: current
      ? {
          owner: current.owner,
          token: current.id,
          index: s.declarationIndex,
          total: s.tokens.length,
        }
      : null,
    ability: prompt
      ? {
          type: prompt.type,
          owner: prompt.owner,
          message: prompt.message,
          choices: prompt.owner === self ? [...prompt.choices] : [],
        }
      : null,
    ruling,
    summary: s.summary
      ? { ...s.summary, survivors: [...s.summary.survivors] }
      : null,
    roundStart: [...s.roundStart],
    winner: s.winner,
    nextLeader: s.nextLeader,
    log: s.log.map((e) => ({ ...e })),
    cards: pub.cards.map((c) => ({
      ...c,
      role:
        c.role === null &&
        s.tokens.find((t) => t.id === s.hiddenToken)?.role === called
          ? called
          : c.role,
    })),
  };
}
