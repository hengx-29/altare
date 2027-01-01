import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer, request} from 'node:http';
import {once} from 'node:events';
import {mkdtemp, rm, readdir, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';

async function fixture(t,options={}) {
  const {openAirdrop}=await import('../upload/http.mjs');
  const dir=await mkdtemp(join(tmpdir(),'altare-airdrop-'));
  let service,server,base,delayed;
  const start=async()=>{service=await openAirdrop({dataDir:dir,options});server=createServer(async(req,res)=>{
    if(delayed&&req.method===delayed.method&&req.url===delayed.path){
      const ready=delayed.ready;delayed=undefined;
      const writeHead=res.writeHead,end=res.end;let head,released=false;
      res.writeHead=(...args)=>{head=args;return res;};
      res.end=(...args)=>{ready(()=>{if(released)return;released=true;res.writeHead=writeHead;res.end=end;if(head)res.writeHead(...head);res.end(...args);});return res;};
    }
    if(!await service.handle(req,res,new URL(req.url,'http://local'))) {res.writeHead(404);res.end();}
  });server.listen(0,'127.0.0.1');await once(server,'listening');base='http://127.0.0.1:'+server.address().port;};
  const stop=async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await service.close();};
  await start();t.after(async()=>{await stop();await rm(dir,{recursive:true,force:true});});
  function device(){let cookie='',box='';return {async call(path='',method='GET',body,extra={}) {const raw=body instanceof Uint8Array || typeof body==='string';const response=await fetch(base+'/upload'+path,{method,headers:{Cookie:cookie,'X-Altare':'airdrop',...(box?{'X-Airdrop-Box':box}:{}),...(body!==undefined?{'Content-Type':raw?'application/octet-stream':'application/json'}:{}),...extra},body:body===undefined?undefined:raw?body:JSON.stringify(body)});const set=response.headers.get('set-cookie');if(set)cookie=set.split(';')[0];if(response.ok&&['/api/boxes','/api/join'].includes(path))box=(await response.clone().json()).box.id;return response;},get cookie(){return cookie;},get box(){return box;}};}
  return {dir,device,get base(){return base;},delayNext(method,path){return new Promise(ready=>{delayed={method,path:'/upload'+path,ready};});},async restart(){await stop();await start();}};
}

test('空投码跨设备传输、同名中文文件、隔离、附件下载和手动删除',async t=>{
  const f=await fixture(t);const a=f.device(),b=f.device(),outsider=f.device();
  assert.equal((await a.call()).status,200);assert.equal((await a.call('/api/state')).status,401);
  const made=await(await a.call('/api/boxes','POST',{})).json();assert.match(made.code,/^[0-9]{8}$/);
  assert.doesNotMatch(JSON.stringify(made),/codeHash|session|dataDir/);
  assert.equal((await b.call('/api/join','POST',{code:'000'})).status,400);
  assert.equal((await b.call('/api/join','POST',{code:made.code})).status,200);
  const content=Buffer.from('<script>alert("hi")</script>中文');
  const files=[];
  for(let i=0;i<2;i++){const response=await a.call('/api/files?name='+encodeURIComponent('中文 文件.html'),'POST',content);assert.equal(response.status,201);files.push(await response.json());}
  assert.notEqual(files[0].id,files[1].id);
  const list=await(await b.call('/api/state')).json();assert.equal(list.files.length,2);assert.equal(list.files[0].size,content.length);
  const path='/api/files/'+files[0].id;
  assert.equal((await outsider.call(path)).status,401);
  await outsider.call('/api/boxes','POST',{});assert.equal((await outsider.call(path)).status,404);assert.equal((await outsider.call(path,'DELETE')).status,404);
  const dl=await b.call(path);assert.equal(dl.status,200);assert.match(dl.headers.get('content-disposition'),/^attachment;.*filename[*]=/);assert.equal(dl.headers.get('x-content-type-options'),'nosniff');assert.deepEqual(Buffer.from(await dl.arrayBuffer()),content);
  const head=await b.call(path,'HEAD');assert.equal(head.headers.get('content-length'),String(content.length));assert.equal(await head.text(),'');
  assert.equal((await(await b.call('/api/state')).json()).files.length,2);
  assert.equal((await b.call(path,'DELETE')).status,200);assert.equal((await a.call(path)).status,404);
  await a.call('/api/logout','POST',{});assert.equal((await a.call('/api/state')).status,401);assert.equal((await b.call('/api/state')).status,200);
  assert.equal((await b.call('/api/box','DELETE')).status,200);assert.equal((await b.call('/api/state')).status,401);
  assert.equal((await a.call('/api/join','POST',{code:made.code})).status,401);
});

test('文件与码摘要重启保留，未完成上传清理，不覆盖损坏索引',async t=>{
  const f=await fixture(t);let a=f.device();const {code}=await(await a.call('/api/boxes','POST',{})).json();
  await a.call('/api/files?name=zero.txt','POST',Buffer.alloc(0));
  const stored=await readFile(join(f.dir,'airdrop','index.json'),'utf8');assert.ok(!stored.includes(code));
  await writeFile(join(f.dir,'airdrop','incoming','orphan.part'),'unfinished');
  await f.restart();a=f.device();assert.equal((await a.call('/api/join','POST',{code})).status,200);assert.equal((await(await a.call('/api/state')).json()).files.length,1);
  assert.deepEqual(await readdir(join(f.dir,'airdrop','incoming')),[]);
  const {openAirdropStore}=await import('../lib/airdrop-store.mjs');
  const bad=await mkdtemp(join(tmpdir(),'airdrop-bad-'));t.after(()=>rm(bad,{recursive:true,force:true}));
  const store=await openAirdropStore(bad);await writeFile(join(bad,'airdrop','index.json'),'{bad');
  await assert.rejects(openAirdropStore(bad),/索引/);assert.equal(await readFile(join(bad,'airdrop','index.json'),'utf8'),'{bad');await store.close();
});

test('实际字节限额、全站容量、并发预留及失败后配额释放',async t=>{
  const f=await fixture(t,{maxFileBytes:8,maxTotalBytes:10});const a=f.device();await a.call('/api/boxes','POST',{});
  assert.equal((await a.call('/api/files?name=big','POST','123456789')).status,413);
  const results=await Promise.all([a.call('/api/files?name=a','POST','123456'),a.call('/api/files?name=b','POST','123456')]);
  assert.deepEqual(results.map(r=>r.status).sort(),[201,413]);
  let state=await(await a.call('/api/state')).json();assert.equal(state.files.length,1);assert.equal(state.limits.usedBytes,6);
  const b=f.device();await b.call('/api/boxes','POST',{});assert.equal((await b.call('/api/files?name=b','POST','12345')).status,413);
  await a.call('/api/files/'+state.files[0].id,'DELETE');assert.equal((await b.call('/api/files?name=b','POST','12345678')).status,201);
  assert.deepEqual(await readdir(join(f.dir,'airdrop','incoming')),[]);
});

test('流式上传中断清理临时文件，上传期间不能删除箱',async t=>{
  const f=await fixture(t,{maxFileBytes:20,maxTotalBytes:20});const a=f.device();await a.call('/api/boxes','POST',{});
  const req=request(f.base+'/upload/api/files?name=partial',{method:'POST',headers:{Cookie:a.cookie,'X-Altare':'airdrop','X-Airdrop-Box':a.box,'Content-Type':'application/octet-stream'}});req.on('error',()=>{});req.write('123');
  for(let i=0;i<100;i++){if((await readdir(join(f.dir,'airdrop','incoming'))).length)break;await new Promise(r=>setTimeout(r,5));}
  assert.equal((await a.call('/api/box','DELETE')).status,409);req.destroy();
  for(let i=0;i<100;i++){if(!(await readdir(join(f.dir,'airdrop','incoming'))).length)break;await new Promise(r=>setTimeout(r,5));}
  assert.deepEqual(await readdir(join(f.dir,'airdrop','incoming')),[]);assert.equal((await(await a.call('/api/state')).json()).limits.usedBytes,0);
  assert.equal((await a.call('/api/files?name=ok','POST','12345678901234567890')).status,201);
});

test('来源、匿名限流、文件名和资产边界保持独立',async t=>{
  const f=await fixture(t,{creationLimit:2,attemptLimit:2});const a=f.device();
  assert.equal((await a.call('/api/boxes','POST',{}, {Origin:'https://elsewhere.invalid'})).status,403);
  assert.equal((await a.call('/api/boxes','POST',{}, {'X-Altare':''})).status,403);
  assert.equal((await a.call('/api/boxes','POST',{})).status,201);
  assert.equal((await a.call('/api/files?name=..%2Fsecret','POST','x')).status,400);
  assert.equal((await a.call('/api/files?name=%00','POST','x')).status,400);
  for(const path of ['/http.mjs','/api/files/../../index.json','/assets/../index.json'])assert.equal((await a.call(path)).status,404,path);
  assert.equal((await a.call('/api/boxes','POST',{})).status,201);assert.equal((await a.call('/api/boxes','POST',{})).status,429);
  for(let i=0;i<2;i++)assert.equal((await a.call('/api/join','POST',{code:'not-a-code'})).status,400);
  assert.equal((await a.call('/api/join','POST',{code:'12345678'})).status,429);
});

test('索引提交失败不发布半个文件，重试仍可使用完整配额',async t=>{
  const {openAirdropStore}=await import('../lib/airdrop-store.mjs');
  const {mkdir}=await import('node:fs/promises');
  const dir=await mkdtemp(join(tmpdir(),'airdrop-save-'));const store=await openAirdropStore(dir,{maxFileBytes:5,maxTotalBytes:5});
  t.after(async()=>{await store.close();await rm(dir,{recursive:true,force:true});});
  const box=await store.createBox();const path=join(dir,'airdrop','index.json'),saved=await readFile(path);
  await rm(path);await mkdir(path);
  await assert.rejects(store.upload(box.id,'one',Readable.from([Buffer.from('12345')]),5));
  assert.equal(store.state(box.id).limits.usedBytes,0);assert.deepEqual(await readdir(join(dir,'airdrop','objects')),[]);
  await rm(path,{recursive:true});await writeFile(path,saved);
  assert.equal((await store.upload(box.id,'two',Readable.from([Buffer.from('12345')]),5)).size,5);
});

test('删除箱从请求开始隔离新上传，箱数和文件数限额可释放',async t=>{
  const {openAirdropStore}=await import('../lib/airdrop-store.mjs');
  const dir=await mkdtemp(join(tmpdir(),'airdrop-delete-'));const store=await openAirdropStore(dir,{maxBoxes:1,maxFiles:1});
  t.after(async()=>{await store.close();await rm(dir,{recursive:true,force:true});});
  const box=await store.createBox();await assert.rejects(store.createBox(),/数量/);
  const file=await store.upload(box.id,'a',Readable.from([]),0);await assert.rejects(store.upload(box.id,'b',Readable.from([]),0),/数量/);
  await store.remove(box.id,file.id);
  const removing=store.removeBox(box.id);
  // 同一事件循环中的迟到上传也不能复活正在删除的空投箱。
  const uploading=store.upload(box.id,'late',Readable.from([]),0);
  const settled=await Promise.allSettled([removing,uploading]);
  assert.equal(settled[0].status,'fulfilled');assert.equal(settled[1].status,'rejected');
  assert.equal(store.exists(box.id),false);assert.ok((await store.createBox()).id);
});

test('其他标签页切换 Cookie 后，旧页面不能把文件传错箱或删除新箱',async t=>{
  const f=await fixture(t);const a=f.device(),b=f.device();await a.call('/api/boxes','POST',{});await b.call('/api/boxes','POST',{});
  const changed={Cookie:b.cookie};
  assert.equal((await a.call('/api/files?name=wrong','POST','secret',changed)).status,409);
  assert.equal((await a.call('/api/box','DELETE',undefined,changed)).status,409);
  assert.equal((await a.call('/api/logout','POST',{},changed)).status,409);
  assert.equal((await b.call('/api/state')).status,200);assert.equal((await(await b.call('/api/state')).json()).files.length,0);
});

for(const [path,method] of [['/api/box','DELETE'],['/api/logout','POST']])test('迟到的'+path+'响应不能退出后来创建的新箱',async t=>{
  const f=await fixture(t);const a=f.device();await a.call('/api/boxes','POST',{});
  const oldCookie=a.cookie,oldBox=a.box;
  const waiting=f.delayNext(method,path);
  const pending=a.call(path,method,method==='POST'?{}:undefined);
  const release=await waiting;t.after(release);
  assert.equal((await a.call('/api/state', 'GET',undefined,{Cookie:oldCookie,'X-Airdrop-Box':oldBox})).status,401);
  if(method==='DELETE')await a.call('/api/logout','POST',{});
  await a.call('/api/boxes','POST',{});
  assert.equal((await a.call('/api/state')).status,200);
  release();const response=await pending;assert.equal(response.status,200);
  assert.equal((await a.call('/api/state')).status,200,'旧响应到达后，新箱仍保持连接');
  assert.equal(response.headers.get('set-cookie'),null);
});
