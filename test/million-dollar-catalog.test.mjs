import assert from 'node:assert/strict';
import test from 'node:test';

test('公开图鉴分类、金额与来源准确，缺失资料不冒充完整牌库',async()=>{
  const {CARD_CATALOG,catalogView,cardDetail}=await import('../public/million-dollar-tabletop/src/card-catalog.js');
  assert.deepEqual([...new Set(CARD_CATALOG.map(c=>c.category))],['roles','loot','cash','aids']);
  assert.equal(CARD_CATALOG.filter(c=>c.category==='roles').length,6);
  const strad=CARD_CATALOG.find(c=>c.id==='stradivarius');assert.equal(strad.amount,10);assert.deepEqual(strad.bonuses,{driver:3,fraud:3});assert.equal(strad.edition,'Grail Games 第二版');
  const gold=CARD_CATALOG.find(c=>c.id==='us-bullion');assert.equal(gold.amount,17);assert.deepEqual(gold.bonuses,{fraud:5});
  assert.equal(CARD_CATALOG.find(c=>c.id==='russian-clock').complete,false);
  const page=catalogView('loot');assert.match(page,/赃物|行动目标/);assert.match(page,/未完整|不完整/);assert.match(page,/data-category="loot"/);
  assert.match(cardDetail('stradivarius'),/1,000万/);assert.match(cardDetail('stradivarius'),/300万/);
  assert.doesNotMatch(cardDetail('<img onerror=x>'),/<img onerror/);
  assert.match(catalogView('invalid'),/技术员/);
  const {DEFAULT_DECK}=await import('../public/million-dollar-tabletop/src/data.js');assert.ok(DEFAULT_DECK.every(c=>c.amount===15));
});
