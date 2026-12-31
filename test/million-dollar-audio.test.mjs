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
test('语音使用中文，静音取消播报，快速模式替换过时队列', async () => {
  const spoken = []; let cancelled = 0;
  const synth = { getVoices: () => [{ lang: 'zh-CN', name: '中文' }], speak: utter => spoken.push(utter), cancel: () => cancelled++ };
  const env = { speechSynthesis: synth, SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } } };
  const sound = createTableAudio(env);
  await sound.unlock();
  void sound.play({ sound: 'vote', text: '甲赞成' });
  assert.equal(spoken[0].lang, 'zh-CN');
  void sound.play({ sound: 'vote', text: '乙赞成' }, { replace: true });
  assert.equal(spoken.at(-1).text, '乙赞成');
  sound.configure({ voice: false });
  assert.ok(cancelled >= 2);
  await sound.idle();
});
