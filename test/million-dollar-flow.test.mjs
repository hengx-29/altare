import assert from "node:assert/strict";
import test from "node:test";
import { actionOwners, turnInfo, roundRecap, demoDelay } from "../public/million-dollar-tabletop/src/experience.js";
import { createDemo, stepDemo } from "../public/million-dollar-tabletop/src/demo.js";
import { playerView } from "../public/million-dollar-tabletop/src/player-view.js";
import { tableView, header, homeView, moreView } from "../public/million-dollar-tabletop/src/online-view.js";
import * as onlineViews from "../public/million-dollar-tabletop/src/online-view.js";
import * as experience from "../public/million-dollar-tabletop/src/experience.js";

test("四步完整显示，资产手牌在牌桌前，消息与操作分别在牌桌后",()=>{
  const s=playerView(createDemo(6).game,4);
  for(const demo of [false,true]){
    const page=tableView({game:s,self:4,host:4,offers:[],code:demo?'DEMO':'123456'},{demo,playing:false,selected:[],delta:{}});
    let previous=-1;
    for(const region of ['steps','player','table','message','operations']){
      const position=page.indexOf('data-region="'+region+'"');
      assert.ok(position>previous,region+' 应按阅读顺序出现');previous=position;
    }
    const steps=page.slice(page.indexOf('data-region="steps"'),page.indexOf('data-region="player"'));
    for(const [i,name] of ['谋划','谈判','抢劫','分赃'].entries()){
      assert.match(steps,new RegExp('data-step="'+(i+1)+'"'));
      assert.ok(steps.includes(name));
    }
    assert.equal((steps.match(/aria-current="step"/g)||[]).length,1);
    const personal=page.slice(page.indexOf('data-region="player"'),page.indexOf('data-region="table"'));
    assert.match(personal,/1,000万/);assert.match(personal,/data-do="hand"/);
    const operations=page.slice(page.indexOf('data-region="operations"'));
    assert.match(operations,demo?/data-do="step-demo"/:/data-do="hand"/);
  }
});

test("标题栏功能带图标和短字，首页简介简短且保留三种入口",()=>{
  const head=header('home',false);
  assert.doesNotMatch(head,/version-badge|brand-en|header-caption/);
  for(const label of ['演示','联机','单机','更多']) assert.match(head,new RegExp('</svg><span>'+label+'</span>'));
  const saved=globalThis.location;globalThis.location={search:'?room=123456'};
  try {
    const page=homeView({addresses:['http://private-host:1234']});
    assert.match(page,/class="game-intro"/);
    assert.match(page,/3–9人.*谈判.*虚张声势/);
    assert.match(page,/5000万/);
    assert.match(page,/assets[/]heist-cover.svg/);
    assert.doesNotMatch(page,/id="create-room"|id="join-room"|class="demo-entry"/);
    assert.equal(typeof onlineViews.roomForms,'function');
    const rooms=onlineViews.roomForms();
    assert.match(rooms,/id="create-room"/);assert.match(rooms,/id="join-room"/);assert.match(rooms,/value="123456"/);
    assert.doesNotMatch(page,/connection-card|private-host|视频唯一|WATCH THE WHOLE/);
  } finally {if(saved===undefined)delete globalThis.location;else globalThis.location=saved;}
  const tools=moreView(null,{home:true});
  assert.match(tools,/data-do="release"/);assert.match(tools,/data-do="help"/);assert.match(tools,/data-audio="open"/);assert.match(tools,/data-do="cards"/);
  assert.doesNotMatch(tools,/data-do="standings"|data-do="history"/);
});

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
  assert.match(header('demo',true,s,{playing:false}),/data-do="more"/);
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

test("牌桌主画面有独立个人栏和操作区域，选牌主操作可以直接展开", () => {
  const s=playerView(createDemo(6).game,4);
  const page=tableView({game:s,self:4,host:4,offers:[],code:"123456"},{selected:[],delta:{}});
  assert.match(header("room",true,s),/data-do="more"/);
  assert.match(page,/data-region="player"/);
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
