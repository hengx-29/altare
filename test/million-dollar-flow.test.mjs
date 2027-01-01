import assert from "node:assert/strict";
import test from "node:test";
import { actionOwners, turnInfo, roundRecap, demoDelay } from "../public/million-dollar-tabletop/src/experience.js";
import { createDemo, stepDemo } from "../public/million-dollar-tabletop/src/demo.js";
import { playerView } from "../public/million-dollar-tabletop/src/player-view.js";
import { tableView, header } from "../public/million-dollar-tabletop/src/online-view.js";
import * as experience from "../public/million-dollar-tabletop/src/experience.js";

test("退出交易资金提示区分实际付款与退还保证金，仅用公开投影",()=>{
  assert.equal(typeof experience.actionFeedback,"function");
  let d=createDemo(6);while(d.history.at(-1)?.type!=="BRIBE") {const old=d;d=stepDemo(d);if(d.history.at(-1)?.type==="BRIBE"){
    const feedback=experience.actionFeedback(playerView(old.game,2),playerView(d.game,2));
    assert.deepEqual([...feedback.players].sort(),[0,4]);
    assert.match(feedback.text,/你 → 小美 300万/);
    assert.match(feedback.text,/200万/);
    assert.doesNotMatch(feedback.text,/→ 小美 500万/);
  }}
});
test("秘密派遣高亮实际提交人，动作提示不读取私有角色",()=>{
  assert.equal(typeof experience.actionFeedback,"function");
  const d=createDemo(6),next=stepDemo(d);
  const before=playerView(d.game,5),after=playerView(next.game,5);
  Object.defineProperty(after,"myTokens",{get(){throw Error("不得读取私有角色");}});
  const feedback=experience.actionFeedback(before,after);
  assert.deepEqual(feedback.players,[0]);
  assert.doesNotMatch(feedback.text,/技术员|怪盗|暴徒|欺诈师|智囊|司机/);
});
test("教学在首次阶段追加停留，已介绍阶段及快速模式不重复等待",()=>{
  assert.equal(typeof experience.teachingDelay,"function");
  assert.equal(typeof experience.phaseLesson,"function");
  const before=createDemo(6).game,next={...before,phase:"declarations"};
  const fresh=experience.teachingDelay(before,next,850,new Set(["plan"]));
  const known=experience.teachingDelay(before,next,850,new Set(["plan","declarations"]));
  assert.ok(fresh>=known+1500);
  assert.equal(experience.teachingDelay(before,next,50,new Set()),50);
  assert.match(experience.phaseLesson("declarations"),/宣称|说谎/);
});
test("演示动作详情和更多工具可访问，结算主画面显示个人收益",()=>{
  let d=createDemo(3);while(d.game.phase!=="summary")d=stepDemo(d);
  const s=playerView(d.game,0),page=tableView({game:s,self:0,host:0,code:"DEMO",offers:[]},{demo:true,playing:false,selected:[],delta:{},narration:"本轮结算",teaching:true});
  assert.match(page,/class="felt-table /);
  assert.match(page,/data-do="event-detail"/);
  assert.match(page,/data-do="more"/);
  assert.match(page,/本轮变化/);
  assert.doesNotMatch(page,/class="result-table"/);
});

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
  assert.match(header("room",true,s),/v2.2/);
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
