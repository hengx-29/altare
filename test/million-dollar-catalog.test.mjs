import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createGame, rolesForCount } from '../public/million-dollar-tabletop/src/engine.js';
import { LOOT_CARDS, lootProvenance } from '../public/million-dollar-tabletop/src/data.js';
import { participationCards, lootCard } from '../public/million-dollar-tabletop/src/ui.js';

test('整套46个牌面、28张赃物与字段来源准确，原创补全不冒充原版',async()=>{
  const {CARD_CATALOG,catalogView,cardDetail}=await import('../public/million-dollar-tabletop/src/card-catalog.js');
  assert.deepEqual([...new Set(CARD_CATALOG.map(c=>c.category))],['roles','loot','cash','aids','backs']);
  assert.equal(CARD_CATALOG.length,46);
  assert.equal(CARD_CATALOG.filter(c=>c.category==='roles').length,6);
  const strad=CARD_CATALOG.find(c=>c.id==='stradivarius');assert.equal(strad.amount,10);assert.deepEqual(strad.bonuses,{driver:3,fraud:3});assert.equal(strad.edition,'Grail Games 第二版');
  const gold=CARD_CATALOG.find(c=>c.id==='us-bullion');assert.equal(gold.amount,17);assert.deepEqual(gold.bonuses,{fraud:5});
  assert.equal(CARD_CATALOG.find(c=>c.id==='russian-clock').status,'partial-custom');
  assert.match(lootProvenance(LOOT_CARDS.find(c=>c.id==='russian-clock')).bonuses,/原创补全/);
  const page=catalogView('loot');assert.match(page,/赃物|行动目标/);assert.match(page,/原创补全/);assert.match(page,/data-category="loot"/);
  assert.equal(CARD_CATALOG.filter(c=>c.category==='loot').length,28);
  assert.match(cardDetail('stradivarius'),/1,000万/);assert.match(cardDetail('stradivarius'),/300万/);
  assert.doesNotMatch(cardDetail('<img onerror=x>'),/<img onerror/);
  assert.match(catalogView('invalid'),/技术员/);
  const {DEFAULT_DECK}=await import('../public/million-dollar-tabletop/src/data.js');assert.ok(DEFAULT_DECK.every(c=>c.amount===15));
  assert.match(lootCard(DEFAULT_DECK[0]),/资料确认/);
  const manifest=JSON.parse(await readFile(new URL('../public/million-dollar-tabletop/assets/cards/manifest.json',import.meta.url)));
  assert.equal(manifest.faces.length,46);
  const files=new Set(manifest.faces.map(c=>c.file));
  for(const card of CARD_CATALOG){
    assert.ok(files.has('cards/'+card.image),card.id);
    const art=await readFile(new URL('../public/million-dollar-tabletop/assets/cards/'+card.image,import.meta.url),'utf8');
    assert.match(art,/<svg/);
    assert.doesNotMatch(art,/<script|<image|https?:[/][/](?!www.w3.org)/);
    if(card.category==='loot'){assert.ok(art.includes(String(card.amount*100)+'万'));assert.ok(art.includes('L'+card.number));}
  }
});

test('3–9人按启用角色筛牌并抽五张不同目标，同一随机种子可重放',()=>{
  const expected={3:20,4:8,5:13,6:20,7:28,8:28,9:28};
  for(let n=3;n<=9;n++){
    const names=Array.from({length:n},(_,i)=>'玩家'+i),roles=rolesForCount(n);
    assert.equal(LOOT_CARDS.filter(c=>Object.keys(c.bonuses).every(r=>roles.includes(r))).length,expected[n]);
    const signatures=new Set();
    for(let seed=1;seed<=15;seed++){
      const game=createGame({names,seed});
      assert.equal(game.deckType,'designed-v1');assert.equal(game.deck.length,5);assert.equal(new Set(game.deck.map(c=>c.id)).size,5);
      assert.deepEqual(game.deck,createGame({names,seed}).deck);
      assert.ok(game.deck.every(c=>Object.keys(c.bonuses).every(r=>roles.includes(r))));
      signatures.add(game.deck.map(c=>c.id).join(','));
      game.deck[0].amount=999;assert.ok(LOOT_CARDS.every(c=>c.amount<=17));
    }
    assert.ok(signatures.size>1);
  }
  const practice=createGame({seed:2,practice:true});
  assert.equal(practice.deckType,'verified-practice');assert.ok(practice.deck.every(c=>c.amount===15));
});

test('三人进出牌逐角色显示；未知导入目标不套用已核实名称和奖励',()=>{
  const states=participationCards([true,false]);
  assert.match(states,/aids[/]out.svg/);assert.match(states,/aids[/]in.svg/);assert.doesNotMatch(states,/characters|card-back/);
  const custom=lootCard({name:'自定目标<img>',amount:21,bonuses:{driver:2}});
  assert.match(custom,/2,100/);assert.ok(custom.includes("+2M"));assert.match(custom,/CUSTOM HEIST/);assert.doesNotMatch(custom,/<img>/);
});
