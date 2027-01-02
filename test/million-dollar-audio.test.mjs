import assert from 'node:assert/strict';
import test from 'node:test';
import { planAudio, createTableAudio } from '../public/million-dollar-tabletop/src/audio.js';

const state = () => ({ round: 1, phase: 'plan', players: [{ id: 0, name: '甲', money: 10, committed: false }], log: [], votes: {} });
test('秘密提交只播报中性动作，金额变化使用数钞声，重复状态不播报', () => {
  const before = state(), after = structuredClone(before);
  after.players[0].committed = true;
  after.players[0].money = 8;
  after.myTokens = [{ role: 'secret-role' }];
  after.log.push({ id: 1, kind: 'money', text: '甲 −200万 · 保证金' });
  const events = planAudio(before, after);
  assert.ok(events.some(e => e.sound === 'cash'));
  assert.match(events.map(e => e.text).join(''), /秘密派遣/);
  assert.doesNotMatch(JSON.stringify(events), /secret-role/);
  assert.deepEqual(planAudio(after, structuredClone(after)), []);
  assert.deepEqual(planAudio(null, after), []);
});
test('逐票播报，不依赖引擎是否写入日志；新一局允许重新编号', () => {
  const before = { ...state(), phase: 'vote' }, after = structuredClone(before);
  after.votes = { 0: true };
  assert.equal(planAudio(before, after)[0].sound, 'vote');
  assert.match(planAudio(before, after)[0].text, /甲.*赞成/);
  before.log = [{ id: 99, text: '上一局结束' }];
  before.phase = 'gameover';
  const next = state();
  next.log = [{ id: 1, kind: 'round', text: '新一轮开始' }];
  assert.match(planAudio(before, next).map(e => e.text).join(''), /新一轮/);
});
test('联机出价、拒绝与离线状态即使不增加引擎日志也会播报', () => {
  const previous = { game: state(), members: [{id: 0, name: '甲', connected: true}], offers: [] };
  const next = structuredClone(previous);
  next.members[0].connected = false;
  next.offers.push({id:'offer-1',from:0,to:0,amount:3,status:'pending'});
  const events = planAudio(previous,next);
  assert.match(events.map(e=>e.text).join(''),/暂时离线.*出价300万/);
  const rejected = structuredClone(next); rejected.offers[0].status = 'rejected';
  assert.match(planAudio(next,rejected).map(e=>e.text).join(''),/拒绝/);
  assert.deepEqual(planAudio(rejected,structuredClone(rejected)),[]);
});
test('数钞使用连续纸张噪声，关闭音效后不再创建声音', async () => {
  let started = 0;
  class AudioContext {
    state = 'running'; sampleRate = 1000; currentTime = 0;
    createBuffer(_channels,length) { return {getChannelData:()=>new Float32Array(length)}; }
    createBufferSource() { return {connect() {},disconnect() {},stop() {},start(){started++;}}; }
    createBiquadFilter() { return {frequency:{},Q:{},connect(){}}; }
    createGain() { return {gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){}}; }
  }
  const sound=createTableAudio({AudioContext});
  await sound.unlock();
  await sound.play({sound:'cash',text:'现金到账'});
  assert.equal(started,7);
  sound.configure({effects:false});
  await sound.play({sound:'cash',text:'现金到账'});
  assert.equal(started,7);
});
test('存储及音频接口不可用不会阻碍动作完成', async () => {
  const sound = createTableAudio({ get localStorage() { throw Error('denied'); } });
  await sound.unlock();
  await sound.play({ sound: 'cash', text: '资金到账' });
  await sound.idle();
  sound.configure({ voice: false, effects: false, volume: 0 });
  sound.cancel();
});
function onlineAudio(href = 'http://localhost/million-dollar-tabletop/play.html') {
  const requests = [], played = [];
  class AudioContext {
    state = 'running';
    destination = {};
    async decodeAudioData() { return { duration: 1 }; }
    createBufferSource() {
      return { connect() {}, disconnect() {}, start() { played.push(this); }, stop() { this.stopped = true; this.onended?.(); } };
    }
    createGain() { return { gain: {}, connect() {}, disconnect() {} }; }
  }
  const env = {
    AudioContext, location: { href },
    speechSynthesis: { speak() { throw Error('不应回退至其他设备声音'); } },
    async fetch(url, options) { requests.push({url, options}); return new Response(new Uint8Array([1,2,3]), { headers: {'Content-Type': 'audio/mpeg'} }); },
  };
  const sound = createTableAudio(env);
  sound.configure({ effects: false });
  return { sound, env, requests, played };
}
const flushAudio = () => new Promise(resolve => setImmediate(resolve));

test('统一通过晓晓在线接口播报，静音立即停止，快速模式替换旧语音', async () => {
  const {sound,requests,played} = onlineAudio();
  await sound.unlock();
  void sound.play({ sound: 'vote', text: '甲赞成' }); await flushAudio();
  assert.equal(JSON.parse(requests[0].options.body).text, '甲赞成');
  assert.equal(played.length, 1);
  assert.match(sound.voiceStatus, /晓晓.*神经网络/);
  void sound.play({ sound: 'vote', text: '乙赞成' }, { replace: true }); await flushAudio();
  assert.equal(played[0].stopped, true);
  assert.equal(JSON.parse(requests.at(-1).options.body).text, '乙赞成');
  sound.configure({ voice: false });
  assert.equal(played.at(-1).stopped, true);
  await sound.idle();
  await sound.play({sound:'vote', text:'静音后'});
  assert.equal(requests.length, 2);
});

test('晓晓接口保留根路径、项目代理路径及嵌套部署路径', async () => {
  for (const path of ['/', '/million-dollar-tabletop/play.html', '/p/million-dollar-tabletop/index.html']) {
    const {sound, requests} = onlineAudio('https://games.example' + path);
    await sound.unlock(); void sound.play({text:'现金到账'}); await flushAudio();
    assert.equal(requests[0].url, new URL('./api/speech', 'https://games.example' + path).href);
    assert.equal(requests[0].options.mode, 'same-origin'); sound.cancel(); await sound.idle();
  }
});

test('取消会终止合成请求，迟到的响应不播放，后续语音正常', async () => {
  const {sound,env,played,requests} = onlineAudio();
  let respond;
  const fetchAudio = env.fetch;
  env.fetch = (url, options) => { requests.push({url,options}); return new Promise(resolve => { respond = resolve; }); };
  await sound.unlock(); const old = sound.play({text:'旧事件'});
  sound.cancel(); await old;
  assert.equal(requests[0].options.signal.aborted, true);
  respond(new Response(new Uint8Array([1]), {headers:{'Content-Type':'audio/mpeg'}})); await flushAudio();
  assert.equal(played.length, 0);
  env.fetch = fetchAudio; void sound.play({text:'新事件'}); await flushAudio();
  assert.equal(played.length, 1); sound.cancel(); await sound.idle();
});

test('在线语音失败保留字幕，完成等待且不替换成设备音色，可稍后重试', async () => {
  const {sound,env,played} = onlineAudio();
  const fetchAudio = env.fetch;
  env.fetch = async () => new Response('unavailable', {status:503});
  await sound.unlock(); await sound.play({text:'现金到账'}); await sound.idle();
  assert.equal(played.length, 0); assert.match(sound.voiceStatus, /暂不可用/);
  env.fetch = fetchAudio; void sound.play({text:'再试一次'}); await flushAudio();
  assert.equal(played.length, 1); sound.cancel();
});

test('正常模式按队列完整播报，idle在最后一段播放结束后完成', async () => {
  const {sound,requests,played} = onlineAudio();
  await sound.unlock();
  let finished = false;
  void sound.play({text:'第一段'}); void sound.play({text:'第二段'});
  void sound.idle().then(() => {finished=true;}); await flushAudio();
  assert.equal(requests.length, 1); assert.equal(finished, false);
  played[0].onended(); await flushAudio();
  assert.equal(requests.length, 2); assert.equal(finished, false);
  played[1].onended(); await sound.idle(); assert.equal(finished, true);
});
