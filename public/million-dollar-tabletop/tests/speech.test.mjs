import test from "node:test";
import assert from "node:assert/strict";
import { createSpeechService, SPEECH_VOICE } from "../server/speech.mjs";
import { createApplication } from "../server/http.mjs";

const flush = () => new Promise(resolve => setImmediate(resolve));
test("晓晓合成复用并发请求与缓存，缓存受容量限制", async () => {
  const calls = [];
  const service = createSpeechService({ maxCacheBytes: 6, synthesize: async text => { calls.push(text); return Buffer.from("mp3"); } });
  try {
    assert.deepEqual(await Promise.all([service.speak("第一段"), service.speak("第一段")]), [Buffer.from("mp3"),Buffer.from("mp3")]);
    await service.speak("第一段"); assert.equal(calls.length, 1);
    await service.speak("第二段"); await service.speak("第三段"); await service.speak("第一段");
    assert.equal(calls.length, 4);
  } finally {service.close();}
});

test("合成取消隔离同一句的其他听众，无人等待则终止旧请求", async () => {
  const jobs = [];
  const service = createSpeechService({ synthesize: (text, {signal}) => new Promise(resolve => jobs.push({text,signal,resolve})) });
  try {
    const one = new AbortController(), two = new AbortController();
    const first = service.speak("共享语音", {signal:one.signal}), second = service.speak("共享语音", {signal:two.signal});
    const firstRejected = assert.rejects(first); await flush(); one.abort(); await firstRejected;
    assert.equal(jobs[0].signal.aborted, false);
    jobs[0].resolve(Buffer.from("mp3")); assert.deepEqual(await second, Buffer.from("mp3"));
    const pending = service.speak("不再需要", {signal:two.signal}); const pendingRejected = assert.rejects(pending); await flush();
    two.abort(); await pendingRejected; assert.equal(jobs[1].signal.aborted, true);
  } finally {service.close();}
});

test("限制语音队列与输入，超时不阻塞下一段，服务错误不泄露本机信息", async () => {
  let count = 0;
  const service = createSpeechService({maxConcurrent:1,maxPending:2,timeoutMs:25,synthesize: async () => {
    count++; if (count===1) return new Promise(()=>{});
    return Buffer.from("mp3");
  }});
  try {
    for (const text of [null," ","a".repeat(221)]) await assert.rejects(service.speak(text), e=>e.status===400);
    const first = service.speak("超时"); const rejected = assert.rejects(first, /晓晓在线语音暂不可用/);
    const second = service.speak("下一段");
    await assert.rejects(service.speak("队列已满"), e=>e.status===429);
    await rejected; assert.deepEqual(await second, Buffer.from("mp3"));
  } finally {service.close();}
  await assert.rejects(service.speak("已关闭"));
});

test("语音HTTP返回固定晓晓MP3，拒绝跨站、长文本和方法误用", async () => {
  const texts = [];
  const speech = createSpeechService({synthesize:async text => {texts.push(text); return Buffer.from("mp3-test");}});
  const app = createApplication({speech});
  await new Promise(resolve => app.server.listen(0,"127.0.0.1",resolve));
  const base = "http://127.0.0.1:"+app.server.address().port;
  const post = (body,headers={}) => fetch(base+"/api/speech",{method:"POST",headers:{"Content-Type":"application/json",...headers},body:JSON.stringify(body)});
  try {
    const response = await post({text:"现金到账",voice:"other"});
    assert.equal(response.status,200); assert.equal(response.headers.get("content-type"),"audio/mpeg");
    assert.equal(response.headers.get("x-speech-voice"), SPEECH_VOICE); assert.equal(await response.text(),"mp3-test");
    assert.deepEqual(texts,["现金到账"]);
    assert.equal((await post({text:"跨站"},{Origin:"https://other.example"})).status,403);
    assert.equal((await post({text:"a".repeat(221)})).status,400);
    assert.equal((await post(null)).status,400);
    assert.equal((await fetch(base+"/api/speech")).status,404);
    assert.equal((await fetch(base+"/server/speech.py")).status,404);
  } finally {await app.close();}
});
