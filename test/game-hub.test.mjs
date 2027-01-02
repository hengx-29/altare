import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { mkdtemp, mkdir, writeFile, readFile, rm, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';

test('两个首页保持一致且移除游戏标签、背景与介绍区',async()=>{
  const page=await readFile(new URL('../hub/index.html',import.meta.url),'utf8');
  assert.equal(await readFile(new URL('../public/index.html',import.meta.url),'utf8'),page);
  assert.doesNotMatch(page,/id="(?:all-games|backdrop|feature|game-kind|game-title|description)"/);
  assert.match(page,/id="library"/);assert.match(page,/id="launch"/);
  assert.match(page,/<body class="library">/);assert.match(page,/id="library"[^>]*aria-pressed="true"/);
  assert.ok(!page.includes('motion-toggle'));
  assert.doesNotMatch(page,/class="avatar"/);
  assert.match(page,/id="search-toggle"/);assert.ok(page.includes('href="/admin"'));assert.match(page,/id="clock"/);
  assert.match(page,/aria-label="hengx 游戏大厅"/);assert.match(page,/class="wordmark"/);
  assert.doesNotMatch(page,/Altare/);
  const wordmark=page.match(/<svg class="wordmark"[\s\S]*?<\/svg>/)[0];
  assert.match(wordmark,/width="198" height="82"/);assert.doesNotMatch(wordmark,/wordmark-swash/);
  const admin=await readFile(new URL('../dashboard/index.html',import.meta.url),'utf8');
  const links=[...admin.matchAll(/<a class="brand"[^>]*>[\s\S]*?<\/a>/g)];assert.equal(links.length,2);
  for(const [link] of links){assert.match(link,/href="\/"/);assert.ok(link.includes(wordmark));}
});

test('公开目录只含游戏展示字段，排除手工服务，路径来自扫描目录', async () => {
  const { publicGames } = await import('../lib/game-catalog.mjs');
  const games = publicGames([{id:'demo',name:'<游戏>',publicTitle:'标题',cwd:'public/中文 空格',description:'private',status:'running',command:'secret',env:{TOKEN:'secret'},port:9999,url:'https://evil.example',isDefault:true},{id:'service',name:'service',url:'https://internal.example'}]);
  assert.equal(games.length,1);
  assert.deepEqual(Object.keys(games[0]).sort(),['art','description','href','id','name','status'].sort());
  assert.equal(games[0].href,'/%E4%B8%AD%E6%96%87%20%E7%A9%BA%E6%A0%BC/');
  assert.equal(games[0].name,'<游戏>');
  assert.doesNotMatch(JSON.stringify(games),/secret|9999|evil|private|internal/);
  assert.equal(publicGames([{id:'reserved',name:'x',publicTitle:'x',cwd:'public/_altare',status:'stopped'}])[0].href,'/p/reserved/');
  assert.equal(publicGames([{id:'upload-game',name:'x',publicTitle:'x',cwd:'public/upload',status:'stopped'}])[0].href,'/upload/');
});

test('静态目录动态发现新增与删除游戏，隐藏目录和嵌套目录不出现',async t=>{
  const { staticGames }=await import('../lib/game-catalog.mjs');
  const root=await mkdtemp(join(tmpdir(),'altare-hub-scan-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await mkdir(join(root,'public','demo'),{recursive:true});
  await writeFile(join(root,'public','demo','index.html'),'<title>新游戏 &amp; 朋友</title>');
  assert.equal((await staticGames(root))[0].name,'新游戏 & 朋友');
  await mkdir(join(root,'public','.hidden'));
  await writeFile(join(root,'public','.hidden','index.html'),'<title>秘密</title>');
  await mkdir(join(root,'public','demo','nested'));
  await writeFile(join(root,'public','demo','nested','index.html'),'嵌套');
  assert.equal((await staticGames(root)).length,1);
  await rm(join(root,'public','demo','index.html'));
  assert.deepEqual(await staticGames(root),[]);
});

test('独立静态服务的大厅资源和游戏目录可用，游戏独立启动方式不变',async t=>{
  const root=await mkdtemp(join(tmpdir(),'altare-hub-site-'));
  let child;
  t.after(async()=>{if(child?.exitCode===null){const done=once(child,'exit');child.kill();await done;}await rm(root,{recursive:true,force:true});});
  const source=resolve(import.meta.dirname,'..');
  for(const file of ['server.mjs','hub','lib'])await cp(join(source,file),join(root,file),{recursive:true});
  await mkdir(join(root,'public','demo'),{recursive:true});
  await cp(join(source,'public','index.html'),join(root,'public','index.html'));
  await writeFile(join(root,'public','demo','index.html'),'<title>示例游戏</title>');
  await mkdir(join(root,'public','_altare'));
  await writeFile(join(root,'public','_altare','index.html'),'<title>保留名称游戏</title>');
  await writeFile(join(root,'public','_altare','asset.txt'),'game asset');
  await mkdir(join(root,'public','upload'));
  await writeFile(join(root,'public','upload','index.html'),'<title>同名上传游戏</title>');
  child=spawn(process.execPath,['server.mjs'],{cwd:root,env:{...process.env,HOST:'127.0.0.1',PORT:'0'},stdio:['ignore','pipe','pipe'],windowsHide:true});
  const base=await new Promise((done,fail)=>{let out='';child.stdout.on('data',b=>{out+=b;const m=out.match(/http:[/][/]127[.]0[.]0[.]1:[0-9]+/);if(m)done(m[0]);});child.once('error',fail);child.once('exit',()=>fail(Error('服务提前结束')));});
  assert.match(await(await fetch(base+'/')).text(),/hengx.*游戏大厅/);
  assert.doesNotMatch(await(await fetch(base+'/')).text(),/href=["']\/upload(?:["'/])/);
  const games=await(await fetch(base+'/_altare/games.json')).json();
  assert.equal(games.games.find(g=>g.name==='示例游戏').status,'available');
  const reserved=games.games.find(g=>g.name==='保留名称游戏');assert.ok(reserved);
  assert.equal(await(await fetch(base+reserved.href)).text(),'<title>保留名称游戏</title>');
  assert.equal(await(await fetch(base+reserved.href+'asset.txt')).text(),'game asset');
  assert.equal((await fetch(base+reserved.href+'%2eenv')).status,403);
  const uploaded=games.games.find(g=>g.name==='同名上传游戏');assert.equal(uploaded.href,'/upload/');
  assert.equal(await(await fetch(base+uploaded.href)).text(),'<title>同名上传游戏</title>');
  for(const path of ['/_altare/app.js','/_altare/earth.js','/_altare/earth-controls.js','/_altare/styles.css','/_altare/catalog.js','/_altare/covers/generic.svg'])assert.equal((await fetch(base+path)).status,200,path);
  for(const [path,type,signature] of [['earth-blue-marble.jpg','image/jpeg',[255,216,255]],['earth-clouds.png','image/png',[137,80,78,71]],['earth-nightlights.png','image/png',[137,80,78,71]]]){
    const asset=await fetch(base+'/_altare/'+path);assert.equal(asset.status,200,path);
    assert.equal(asset.headers.get('content-type'),type);
    const bytes=Buffer.from(await asset.arrayBuffer());assert.deepEqual([...bytes.subarray(0,signature.length)],signature);
    const head=await fetch(base+'/_altare/'+path,{method:'HEAD'});assert.equal(head.status,200);assert.equal(await head.text(),'');
    assert.equal(Number(head.headers.get('content-length')),bytes.length);
  }
  const earth=await fetch(base+'/_altare/earth.svg');assert.equal(earth.status,200);
  assert.match(earth.headers.get('content-type'),/^image\/svg\+xml/);
  const artwork=await earth.text();assert.match(artwork,/<svg[^>]*viewBox="0 0 1000 1000"/);
  assert.doesNotMatch(artwork,/<script|<foreignObject|(?:href|url)\s*[=(]\s*["']?(?:https?:|\/\/)/i);
  const earthHead=await fetch(base+'/_altare/earth.svg',{method:'HEAD'});
  assert.equal(earthHead.status,200);assert.equal(await earthHead.text(),'');
  assert.equal(Number(earthHead.headers.get('content-length')),Buffer.byteLength(artwork));
  assert.equal((await fetch(base+'/_altare/earth.svg',{method:'POST'})).status,405);
  assert.equal((await fetch(base+'/_altare/games.json',{method:'POST'})).status,405);
  assert.equal((await fetch(base+'/_altare/http.mjs')).status,404);
  assert.equal(await(await fetch(base+'/demo/')).text(),'<title>示例游戏</title>');
});
