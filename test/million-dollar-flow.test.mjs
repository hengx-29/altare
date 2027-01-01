import assert from "node:assert/strict";
import test from "node:test";
import { actionOwners, turnInfo, roundRecap, demoDelay } from "../public/million-dollar-tabletop/src/experience.js";
import { createDemo, stepDemo } from "../public/million-dollar-tabletop/src/demo.js";
import { playerView } from "../public/million-dollar-tabletop/src/player-view.js";
import { tableView, header } from "../public/million-dollar-tabletop/src/online-view.js";

test("待派遣玩家、宣称人与能力操作者由公开状态判断", () => {
  const s=playerView(createDemo(3).game,0);
  s.players[1].committed=true;
  assert.deepEqual(actionOwners(s),[0,2]);
  assert.match(turnInfo(s,{host:0}).next,/选择手牌/);
  s.players[0].committed=true;
  assert.match(turnInfo(s,{host:0}).next,new RegExp(s.players[2].name));
  s.phase="declarations";s.declaration={owner:2};
  assert.deepEqual(actionOwners(s),[2]);
  s.phase="heist";s.ability={owner:1};
  assert.deepEqual(actionOwners(s),[1]);
});

test("结算按玩家实际变化展示，不把每角色份额当玩家收入", () => {
  const s=playerView(createDemo(3).game,0);
  s.players[0].money=21;s.roundStart[0]=10;s.nextLeader=2;
  const recap=roundRecap(s,0);
  assert.equal(recap.delta,"+1,100万");
  assert.equal(recap.assets,"2,100万");
  assert.equal(recap.leader,s.players[2].name);
});

test("演示阶段和金额变化延长停留，快速模式不被拖慢", () => {
  const before=createDemo(6).game;
  const same=structuredClone(before);
  assert.equal(demoDelay(before,same,850),850);
  same.phase="declarations";
  assert.ok(demoDelay(before,same,850)>850);
  same.phase=before.phase;same.players[0].money++;
  assert.ok(demoDelay(before,same,850)>850);
  assert.equal(demoDelay(before,same,50),50);
});

test("牌桌主画面为单行头部和固定底栏，选牌主操作可以直接展开", () => {
  const s=playerView(createDemo(6).game,4);
  const page=tableView({game:s,self:4,host:4,offers:[],code:"123456"},{selected:[],delta:{}});
  assert.match(header("room",true,s),/v2.1/);
  assert.match(page,/class="table-dock"/);
  assert.doesNotMatch(page,/class="session-bar"|class="live-strip"/);
  assert.match(page,/data-do="hand"[^>]*>选择手牌/);
  const selected=tableView({game:s,self:4,host:4,offers:[],code:"123456"},{selected:["thief"],delta:{}});
  assert.match(selected,/data-do="commit"[^>]*>确认派遣/);
});

test("谈判主画面不嵌入交易列表或聊天表单，图标提示待处理数量", () => {
  let d=createDemo(6);
  while(d.game.phase!=="negotiation")d=stepDemo(d);
  const s=playerView(d.game,4);
  const page=tableView({game:s,self:4,host:4,offers:[{id:"o1",from:0,to:4,status:"pending",amount:1,slot:0}],code:"123456"},{selected:[],delta:{}});
  assert.match(page,/data-do="negotiation"/);
  assert.match(page,/待处理交易 1/);
  assert.doesNotMatch(page,/id="chat-form"|class="offer-row"/);
});
