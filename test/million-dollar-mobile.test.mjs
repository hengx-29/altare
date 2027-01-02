import assert from 'node:assert/strict';
import test from 'node:test';

const module = await import('../public/million-dollar-tabletop/src/mobile-screen.js');
function device({mobile=true,portrait=true,activation=true,failFullscreen=false,failLock=false,canLock=true}={}) {
  const events={}, calls=[];
  const env={
    navigator:{userActivation:{isActive:activation}},
    matchMedia:query=>({matches:query.includes('coarse') ? mobile : query.includes('portrait') && portrait}),
    document:{fullscreenElement:null,addEventListener(type,fn){events[type]=fn;},querySelector(){return null;}},
    screen:{orientation:{unlock(){calls.push('unlock');}}},
  };
  const root={async requestFullscreen(){calls.push('fullscreen');if(failFullscreen)throw Error('blocked');env.document.fullscreenElement=root;}};
  env.document.documentElement=root;
  env.document.exitFullscreen=async()=>{calls.push('exit');env.document.fullscreenElement=null;};
  if(canLock)env.screen.orientation.lock=async value=>{calls.push(value);if(failLock)throw Error('unsupported');};
  return {env,events,calls,root};
}

// 抓住未等待用户手势、失败阻塞、重复申请及离开后异步锁屏等破坏。
test('手机开始游戏按顺序申请全屏和竖屏，重复点击不反复申请',async()=>{
  assert.equal(typeof module.createMobileScreen,'function');
  const {env,calls,events}=device();
  const screen=module.createMobileScreen(env,{isActive:()=>true});
  await screen.enter();
  assert.deepEqual(calls,['fullscreen','portrait']);
  assert.match(screen.status().notice,/建议竖屏游玩/);
  await events.click({target:{closest:()=>null}});
  await screen.enter();
  assert.deepEqual(calls,['fullscreen','portrait']);
  await screen.leave();
  assert.deepEqual(calls,['fullscreen','portrait','unlock','exit']);
});
test('手机横竖屏进入都建议竖屏，提示关闭后普通点击不重复显示',async()=>{
  for(const portrait of [true,false]) {
    const {env,events}=device({portrait,activation:false});
    const screen=module.createMobileScreen(env,{isActive:()=>true});
    await screen.enter();assert.match(screen.status().notice,/建议竖屏游玩/);
    env.navigator.userActivation.isActive=true;
    await events.click({target:{closest:()=>null}});
    assert.equal(screen.status().locked,true);
    screen.dismiss();
    await events.click({target:{closest:()=>null}});
    await screen.enter();assert.equal(screen.status().notice,'');
  }
});
test('直接访问没有手势时不申请，首次游戏点击再申请；桌面保持原状',async()=>{
  assert.equal(typeof module.createMobileScreen,'function');
  const {env,calls,events}=device({activation:false});
  const screen=module.createMobileScreen(env,{isActive:()=>true});
  await screen.enter();assert.deepEqual(calls,[]);
  env.navigator.userActivation.isActive=true;
  await events.click({target:{closest:()=>null}});
  assert.deepEqual(calls,['fullscreen','portrait']);
  const desktop=device({mobile:false});
  desktop.env.navigator.maxTouchPoints=10; // 触屏笔记本的主输入仍为鼠标。
  await module.createMobileScreen(desktop.env,{isActive:()=>true}).enter();
  assert.deepEqual(desktop.calls,[]);
});
test('全屏被拒绝或方向锁不支持时可继续，可关闭提示与重试',async()=>{
  assert.equal(typeof module.createMobileScreen,'function');
  for(const options of [{failFullscreen:true},{failLock:true},{canLock:false}]){
    const {env,calls}=device(options);
    const screen=module.createMobileScreen(env,{isActive:()=>true});
    await assert.doesNotReject(()=>screen.enter());
    assert.match(screen.status().notice,/竖屏/);
    screen.dismiss();assert.equal(screen.status().notice,'');
    await assert.doesNotReject(()=>screen.request());
    assert.ok(calls.includes('fullscreen'));
  }
});
test('全屏尚在申请时离开游戏，完成后退出且不再锁屏',async()=>{
  assert.equal(typeof module.createMobileScreen,'function');
  const {env,calls,root}=device();let complete;let active=true;
  root.requestFullscreen=()=>new Promise(resolve=>{complete=()=>{env.document.fullscreenElement=root;resolve();};});
  const screen=module.createMobileScreen(env,{isActive:()=>active});
  const pending=screen.enter();
  active=false;await screen.leave();complete();await pending;
  assert.deepEqual(calls,['exit']);
  assert.equal(screen.status().notice,'');
});
test('用户手动退出全屏后不抢占，离开再进入允许重新申请',async()=>{
  assert.equal(typeof module.createMobileScreen,'function');
  const {env,calls,events}=device();
  const screen=module.createMobileScreen(env,{isActive:()=>true});
  await screen.enter();env.document.fullscreenElement=null;events.fullscreenchange();
  await events.click({target:{closest:()=>null}});
  assert.deepEqual(calls,['fullscreen','portrait','unlock']);
  await screen.leave();await screen.enter();
  assert.deepEqual(calls.slice(-2),['fullscreen','portrait']);
});
test('用户在方向申请尚未完成时退出全屏，完成后解除方向锁',async()=>{
  assert.equal(typeof module.createMobileScreen,'function');
  const {env,calls,events}=device();let finish;
  env.screen.orientation.lock=()=>new Promise(resolve=>{finish=resolve;});
  const screen=module.createMobileScreen(env,{isActive:()=>true});
  const pending=screen.enter();await Promise.resolve();
  env.document.fullscreenElement=null;events.fullscreenchange();finish();await pending;
  assert.equal(screen.status().locked,false);
  assert.deepEqual(calls,['fullscreen','unlock']);
});
