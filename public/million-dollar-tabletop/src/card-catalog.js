import { ROLES, ROLE_ORDER, LOOT_CARDS, LOOT_EDITION, provenanceLabel, lootProvenance } from "./data.js";
import { esc, cash, icon } from "./ui.js";
const face=(id,category,name,image,extra={})=>({id,category,name,image,complete:true,...extra});
export const CARD_CATALOG = [
  ...ROLE_ORDER.map(role=>face("role-"+role,"roles",ROLES[role].name,`roles/${role}.svg`,{role,description:ROLES[role].description,edition:"当前六角色规则",source:"角色规则与资料保留；人物沿用替换前的原创SVG设计"})),
  ...LOOT_CARDS.map(c=>face(c.id,"loot",c.name,`loot/${c.id}.svg`,{...c,edition:c.status==="confirmed"&&c.id!=="mint"?"Grail Games 第二版":LOOT_EDITION,description:c.illustration,source:provenanceLabel(c.status),originalComplete:c.status==="confirmed"||c.status==="reference"})),
  ...[1,5].flatMap(amount=>[false,true].map(back=>face(`cash-${amount}${back?"-back":""}`,"cash",`${cash(amount)}万${back?"背面":"正面"}`,`cash/${amount}-${back?"back":"front"}.svg`,{amount,edition:"原创钞票设计",description:"游戏筹码，用于资产、保证金、交易与分赃。数字金额由对局记录；图片张数不代表实际现金总额。",source:"面额采用参考资料；券面为原创设计"}))),
  ...[["in","参与牌"],["out","退出牌"],["leader-front","首领牌"],["leader-back","首领交接"],["reference-front","一轮四步"],["reference-back","六角色速查"]].map(([id,name])=>face(id,"aids",name,`aids/${id}.svg`,{edition:"当前规则 · 原创设计",description:id==="out"?"每退出一个角色退200万保证金，该角色不发动能力、不分赃；玩家仍可谈判与投票。":id==="in"?"该角色继续参与抢劫与分赃；进出牌不代表秘密身份。":id.startsWith("leader")?"首领标记不属于可派遣角色，不占分赃份额。最低资产并列按座位顺序选第一位，终局资产平手按首领起顺时针处理。":"按技术员、怪盗、暴徒、欺诈师、智囊、司机顺序行动；赃物奖励追加公共池。",source:"用户教学资料；原创排版与图案"})),
  ...[["role-back","角色牌背","role"],["loot-back","赃物牌背","loot"]].map(([id,name,kind])=>face(id,"backs",name,`backs/${kind}.svg`,{edition:"共用牌背",description:"所有同类卡牌共用相同牌背，不含身份、金额、奖励或牌号信息。",source:"按用户参考重新设计"})),
];
const categories=[["roles","角色","cards"],["loot","赃物","briefcase"],["cash","现金","cash"],["aids","辅助","crown"],["backs","牌背","lock"]];
const button=(action,id,label,attribute,field)=>`<button type="button" class="catalog-card" ${attribute}="${action}" data-${field}="${esc(id)}">${label}</button>`;
function preview(c){return `<img class="catalog-face ${c.category==="cash"?"note-face":""}" src="./assets/cards/${c.image}" alt="${esc(c.name)}完整牌面" width="${c.category==="cash"?1320:630}" height="${c.category==="cash"?620:880}" loading="lazy" draggable="false">`;}
export function catalogView(category="roles",attribute="data-do"){
  if(!categories.some(([id])=>id===category))category="roles";
  return `<section class="card-catalog"><nav class="catalog-tabs" aria-label="卡片分类">${categories.map(([id,label,glyph])=>`<button class="secondary-btn ${id===category?"active":""}" ${attribute}="cards" data-category="${id}" aria-pressed="${id===category}">${icon(glyph,16)}${label}</button>`).join("")}</nav><p class="catalog-note">46个独立牌面 · 28张赃物。参考资料＋原创补全，不是原版完整牌库复原。点击查看能力与逐项来源；虚线菱形表示原创内容。<a href="./cards.html" target="_blank" rel="noopener">打开整套预览</a></p><div class="catalog-grid">${CARD_CATALOG.filter(c=>c.category===category).map(c=>button("card-detail",c.id,preview(c)+`<span>${esc(c.name)}</span><small>${esc(c.status?provenanceLabel(c.status):c.edition)}</small>`,attribute,"card")).join("")}</div></section>`;
}
export function cardDetail(id,attribute="data-do"){
  id=({"video-supermarket":"mint","in-out":"in",leader:"leader-front"})[id]||id;
  const c=CARD_CATALOG.find(c=>c.id===id);if(!c)return "<p>未找到这张卡片。</p>";
  const bonuses=c.bonuses?Object.entries(c.bonuses).map(([r,n])=>`<li>${esc(ROLES[r].name)}幸存：向公共池追加${cash(n)}万</li>`).join(""):"";
  const origins=c.category==="loot"?lootProvenance(c):null;
  return `<article class="catalog-detail">${button("cards",c.category,"← 返回分类",attribute,"category")}<h3>${esc(c.name)}</h3>${preview(c)}${c.en?`<p>${esc(c.en)}</p>`:""}${c.amount?`<p>${c.category==="cash"?"面额":"基础金额"}：${cash(c.amount)}万美金</p>`:""}${bonuses?`<ul>${bonuses}</ul><p>以上奖励进入公共池，再由全部幸存角色分配。</p>`:""}<p>${esc(c.description)}</p>${c.role?`<p class="catalog-note">行动顺序：${ROLE_ORDER.indexOf(c.role)+1}／6；所有角色能力均以未退出为前提。公共池不足时，只拿剩余；现有未明确边界由主持裁定。</p>`:""}${origins?`<dl class="card-provenance"><dt>名称</dt><dd>${esc(origins.name)}</dd><dt>基础金额</dt><dd>${esc(origins.amount)}</dd><dt>奖励</dt><dd>${esc(origins.bonuses)}</dd><dt>画面</dt><dd>按用户参考重新绘制的原创矢量插画，无照片裁切。</dd></dl>`:`<p class="catalog-note">来源：${esc(c.source)}</p>`}<p class="catalog-note">${esc(c.edition)}${c.status==="partial-custom"?" · 原版奖励资料不完整，本牌奖励已原创补全。":c.status==="custom"?" · 名称、金额与奖励为原创设计，平衡性仍需试玩。":""}</p></article>`;
}
