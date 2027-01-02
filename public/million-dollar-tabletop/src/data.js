export { LOOT_CARDS, LOOT_EDITION, provenanceLabel, lootProvenance } from './loot-data.js';
export const ROLE_ORDER = [
  "technician",
  "thief",
  "brute",
  "fraud",
  "mastermind",
  "driver",
];
export const ROLES = {
  technician: {
    name: "技术员",
    en: "THE TECH",
    color: "#d28561",
    symbol: "⌘",
    short: "指定淘汰",
    description:
      "选择桌上一种已翻开的角色，将该种角色全部淘汰。若分赃时只剩自己，失去500万，赃款全部丢弃。",
    time: "03:42",
  },
  thief: {
    name: "怪盗",
    en: "THE ACROBAT",
    color: "#df6881",
    symbol: "♠",
    short: "先取500万",
    description: "从桌子中央先拿走500万。仍可参与最后的平分。",
    time: "04:08",
  },
  brute: {
    name: "暴徒",
    en: "THE BRUTE",
    color: "#d6b647",
    symbol: "✊",
    short: "淘汰也取200万",
    description:
      "从桌子中央拿200万，即使因撞角色或技术员而被淘汰也照拿；已退出的角色不发动能力。",
    time: "04:14",
  },
  fraud: {
    name: "欺诈师",
    en: "THE MENTALIST",
    color: "#6eabc4",
    symbol: "◉",
    short: "向对手偷200万",
    description:
      "从未被淘汰的暴徒、技术员或怪盗中选一个角色，偷走其玩家200万。",
    time: "04:22",
  },
  mastermind: {
    name: "智囊",
    en: "THE BRAIN",
    color: "#85ac69",
    symbol: "✦",
    short: "追加整笔赃款",
    description:
      "按照本轮赃物牌左上角的金额，从储备现金再向中央加入一份。7人及以上使用。",
    time: "04:34",
  },
  driver: {
    name: "司机",
    en: "THE DRIVER",
    color: "#9c83c6",
    symbol: "⊕",
    short: "按幸存角色收钱",
    description:
      "每有一个尚未被淘汰且未退出的角色，从桌子中央拿100万。3人局也按角色数计算。",
    time: "04:44",
  },
};
export const VERIFIED_LOOT = {
  id: "video-supermarket",
  name: "美国铸币局",
  en: "United States Mint",
  artwork: "mint",
  amount: 15,
  bonuses: { thief: 3, brute: 3 },
  source: "视频01:18、05:06–05:12",
  verified: true,
};
export const DEFAULT_DECK = Array.from({ length: 5 }, (_, i) => ({
  ...VERIFIED_LOOT,
  id: `practice-${i + 1}`,
  bonuses: { ...VERIFIED_LOOT.bonuses },
}));
export const UNCERTAINTIES = [
  {
    title: "本轮没有幸存角色",
    detail:
      "视频未说明全员退出或全部淘汰、无人分赃时赃款如何处理。程序暂停，只有本桌明确同意“丢弃本轮赃款”后才继续；也可以保持暂停。",
  },
  {
    title: "完整赃物牌库",
    detail:
      "当前普通局使用28张参考资料＋原创补全牌库，按人数筛选后随机抽五张，不代表原版完整牌库。教学复现保留已确认1500万牌×5；图鉴逐字段标注来源与原创内容。",
  },
  {
    title: "个人现金不足",
    detail:
      "保证金不足、欺诈目标不足200万、独存技术员不足500万的处理未明确。程序暂停等待主持裁定，不自动借款或免除。主动转账不允许超过现有余额。",
  },
  {
    title: "首领交接遇到并列最低",
    detail:
      "视频说明把首领交给钱最少的人，但未说明此处多人并列。程序请主持在并列者中指定；五轮结束的资产平手则明确按当前首领起顺时针判定。",
  },
  {
    title: "同类暴徒争取最后现金",
    detail:
      "多个暴徒都能取钱，但中央现金不足以支付全体时，视频未说明同类内部顺序。程序要求主持指定先后顺序。",
  },
  {
    title: "储备现金总量及同时达标",
    detail:
      "视频未明确储备现金总额和耗尽处理。练习只记录与储备现金的流向，不对其设置上限；同一次平分有多人同时达到5000万时，暂停请主持确定。",
  },
];
export const PHASES = [
  { id: "plan", name: "谋划", en: "PLAN" },
  { id: "negotiation", name: "谈判", en: "NEGOTIATE" },
  { id: "heist", name: "抢劫", en: "HEIST" },
  { id: "payout", name: "分赃", en: "SPLIT" },
];
export const VIDEO_ROLES = [
  "thief",
  "driver",
  "fraud",
  "technician",
  "thief",
  "brute",
];
export const DEFAULT_NAMES = [
  "小美",
  "老王",
  "大伟",
  "丽丽",
  "你",
  "阿杰",
  "阿南",
  "小周",
  "阿青",
];
export function validateDeck(input) {
  if (!Array.isArray(input) || input.length !== 5)
    throw new Error("牌库必须恰好包含5张赃物牌。");
  return input.map((card, i) => {
    if (
      !card ||
      typeof card.name !== "string" ||
      !card.name.trim() ||
      card.name.length > 30
    )
      throw new Error(`第${i + 1}张牌名称须为1–30个字。`);
    if (
      !Number.isSafeInteger(card.amount) ||
      card.amount < 1 ||
      card.amount > 1000
    )
      throw new Error(`第${i + 1}张牌的amount须为1–1000的整数，单位为百万。`);
    const bonuses = card.bonuses || {};
    for (const [r, n] of Object.entries(bonuses))
      if (!ROLES[r] || !Number.isSafeInteger(n) || n < 0 || n > 1000)
        throw new Error(`第${i + 1}张牌的追加金额不正确。`);
    return {
      id: `imported-${i}`,
      name: card.name.trim(),
      amount: card.amount,
      bonuses,
      source: String(card.source || "用户补充，未经视频核实").slice(0, 150),
      verified: false,
    };
  });
}
