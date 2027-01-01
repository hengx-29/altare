import { ROLES, ROLE_ORDER, VERIFIED_LOOT } from './data.js';
import { esc, cash, roleCard, icon } from './ui.js';
const edition='Grail Games 第二版';
const publisher='Grail Games 官方规则与组件照片（2024 第二版）';
export const CARD_CATALOG = [
  ...ROLE_ORDER.map(role=>({id:'role-'+role,category:'roles',name:ROLES[role].name,role,description:ROLES[role].description,edition:'当前练习规则',source:'用户提供教学资料；第二版规则核对角色对应',complete:true})),
  {...VERIFIED_LOOT,id:'video-supermarket',category:'loot',edition:'用户提供教学版',description:'当前练习牌堆重复使用的行动目标。',complete:true},
  {id:'stradivarius',category:'loot',name:'斯特拉迪瓦里小提琴',en:'Stradivarius',amount:10,bonuses:{driver:3,fraud:3},edition,source:publisher+' · Setup / 近照 (1)',complete:true,description:'第二版照片可完整辨认金额与两项加成，仅供图鉴查阅。'},
  {id:'us-bullion',category:'loot',name:'美国金库',en:'U.S. Bullion Depository · Fort Knox',amount:17,bonuses:{fraud:5},edition,source:publisher+' · 赃物近照 (2)',complete:true,description:'第二版照片可完整辨认金额与欺诈师加成，仅供图鉴查阅。'},
  {id:'russian-clock',category:'loot',name:'俄罗斯钟表彩蛋',en:'Russian Clock Egg · Fabergé Museum',amount:13,bonuses:null,edition,source:publisher+' · 赃物近照 (2)',complete:false,description:'金额可辨认；右侧加成被前方卡片遮挡，未补写。'},
  {id:'sports-car',category:'loot',name:'跑车（原名待核）',amount:13,bonuses:{driver:5},edition,source:publisher+' · 赃物近照 (2)',complete:false,description:'可见1300万与司机追加500万，原名及完整卡面被遮挡。'},
  ...[1,5].map(amount=>({id:'cash-'+amount,category:'cash',name:cash(amount)+'万美金',amount,edition,source:publisher+' · Setup / 近照 (2)',complete:true,description:'现金纸钞，用于资产、保证金、交易和分赃。实体纸钞张数未核实；程序只记录金额。'})),
  {id:'in-out',category:'aids',name:'参与／退出牌',edition,source:publisher,complete:true,description:'标记角色是否继续参与本轮。退出取回保证金，并失去该角色本轮抢劫与分赃资格。'},
  {id:'leader',category:'aids',name:'首领牌',edition,source:publisher,complete:true,description:'标记当前首领，用于宣称顺序、发起表决与首领交接。'},
];
const categories=[['roles','角色','cards'],['loot','赃物','briefcase'],['cash','现金','cash'],['aids','辅助','crown']];
const button=(action,id,label,attribute,field)=>`<button class="catalog-card" ${attribute}="${action}" data-${field}="${esc(id)}">${label}</button>`;
function preview(card){
  if(card.role)return roleCard(card.role,{mini:true});
  if(card.category==='loot')return `<div class="catalog-loot"><span>${card.amount ? cash(card.amount)+'万' : '待核'}</span><b>${esc(card.name)}</b><small>${card.complete?'已核实数据':'部分资料'}</small></div>`;
  return `<div class="catalog-symbol">${icon(card.category==='cash'?'cash':'crown',40)}<b>${esc(card.name)}</b></div>`;
}
export function catalogView(category='roles',attribute='data-do'){
  if(!categories.some(([id])=>id===category))category='roles';
  return `<section class="card-catalog"><nav class="catalog-tabs" aria-label="卡片分类">${categories.map(([id,label,glyph])=>`<button class="secondary-btn ${id===category?'active':''}" ${attribute}="cards" data-category="${id}" aria-pressed="${id===category}">${icon(glyph,16)}${label}</button>`).join('')}</nav><p class="catalog-note">资料尚未完整：已核实卡片按来源展示，不同版本分开标注。实体卡片数量与完整赃物牌库仍待核实；第二版图鉴不会自动混入当前练习牌堆。</p><div class="catalog-grid">${CARD_CATALOG.filter(c=>c.category===category).map(c=>button('card-detail',c.id,preview(c)+`<span>${esc(c.name)}</span><small>${esc(c.edition)}</small>`,attribute,'card')).join('')}</div></section>`;
}
export function cardDetail(id,attribute='data-do'){
  const c=CARD_CATALOG.find(c=>c.id===id);if(!c)return '<p>未找到这张卡片。</p>';
  const bonuses=c.bonuses ? Object.entries(c.bonuses).map(([r,n])=>`<li>${esc(ROLES[r].name)}：向中央追加${cash(n)}万</li>`).join('') : '';
  return `<article class="catalog-detail">${button('cards',c.category,'← 返回分类',attribute,'category')}<h3>${esc(c.name)}</h3>${c.en?`<p>${esc(c.en)}</p>`:''}${c.role?roleCard(c.role):preview(c)}${c.amount?`<p>${c.category==='cash'?'面额':'基础金额'}：${cash(c.amount)}万美金</p>`:''}${bonuses?`<ul>${bonuses}</ul>`:''}<p>${esc(c.description)}</p><p class="catalog-note">版本：${esc(c.edition)}<br>来源：${esc(c.source)}<br>${c.complete?'本条可读数据已核实，实体张数未确认。':'本条资料不完整，不可用作完整牌库数据。'}</p></article>`;
}
