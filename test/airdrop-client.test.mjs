import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

async function page(){
  const script=await readFile(new URL('../upload/app.js',import.meta.url),'utf8');
  const nodes=new Map(),handlers={},requests=[],xhr=[],saved=new Map();
  const node=id=>{if(!nodes.has(id))nodes.set(id,{value:'',innerHTML:'',textContent:'',hidden:false,disabled:false,files:[],dataset:{},handlers:{},addEventListener(k,fn){this.handlers[k]=fn;},setAttribute(){},focus(){},click(){},classList:{add(){},remove(){},toggle(){}}});return nodes.get(id);};
  class XHR{constructor(){xhr.push(this);this.upload={};}open(method,path){this.path=path;}setRequestHeader(){}send(file){this.file=file;}abort(){this.onabort?.();}done(status=201){this.status=status;this.responseText=JSON.stringify(status===201?{id:'new'}:{error:'空间不足'});this.onload();}}
  const context={console,URL,Intl,Date,JSON,AbortSignal,XMLHttpRequest:XHR,sessionStorage:{getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v),removeItem:k=>saved.delete(k)},navigator:{clipboard:{writeText:async()=>{}}},window:{confirm:()=>true,addEventListener(){}},document:{hidden:false,querySelector:node,addEventListener(k,fn){handlers[k]=fn;}},setInterval(){},fetch:async(path,options={})=>{requests.push({path,options});return Response.json({error:'请输入空投码'},{status:401});}};
  runInNewContext(script,context);await new Promise(r=>setImmediate(r));return {context,nodes,node,handlers,requests,xhr};
}
const state={box:{id:'one',createdAt:1},files:[{id:'file-1',name:'<img onerror=bad>.txt',size:3,createdAt:1}],limits:{maxFileBytes:10,maxTotalBytes:20,usedBytes:3,maxFiles:500}};

test('脚本不可用时原生加入表单也不会通过网址提交空投码',async()=>{
  const html=await readFile(new URL('../upload/index.html',import.meta.url),'utf8');
  const form=html.match(/<form\b[^>]*\bid="join-form"[^>]*>/)?.[0];
  assert.ok(form);assert.match(form,/\bmethod="post"/i);
});

test('空投页面创建加入、文件名转义、下载附件链接与确认删除',async()=>{
  const {context,node,requests}=await page();
  context.fetch=async(path,options={})=>{requests.push({path,options});return Response.json(path.endsWith('/boxes')?{...state,code:'12345678'}:state);};
  await context.enterBox('create');assert.equal(node('#entry').hidden,true);assert.equal(node('#workspace').hidden,false);assert.equal(node('#code').textContent,'1234 5678');
  assert.match(node('#files').innerHTML,/&lt;img/);assert.doesNotMatch(node('#files').innerHTML,/<img onerror/);assert.match(node('#files').innerHTML,/upload\/api\/files\/file-1/);
  context.window.confirm=()=>false;await context.removeFile('file-1');assert.ok(!requests.some(r=>r.options.method==='DELETE'));
  context.window.confirm=()=>true;await context.removeFile('file-1');assert.ok(requests.some(r=>r.path==='/upload/api/files/file-1'&&r.options.method==='DELETE'));
});

test('多文件依次上传、进度和取消不清空已完成文件，刷新不改上传队列',async()=>{
  const {context,node,xhr}=await page();context.sample=state;runInNewContext('showBox(sample,"12345678")',context);
  context.fetch=async()=>Response.json(state);
  const uploading=context.uploadFiles([{name:'a',size:4},{name:'b',size:4}]);await new Promise(r=>setImmediate(r));assert.equal(xhr.length,1);
  xhr[0].upload.onprogress({lengthComputable:true,loaded:2,total:4});assert.equal(node('#progress-0').value,50);
  const queue=node('#queue').innerHTML;await context.refresh();assert.equal(node('#queue').innerHTML,queue);
  xhr[0].done();await new Promise(r=>setImmediate(r));assert.equal(xhr.length,2);
  context.cancelUpload();await uploading;assert.equal(node('#result-0').textContent,'已完成');assert.equal(node('#result-1').textContent,'已取消');
  assert.equal(node('#cancel-upload').hidden,true);
});

test('退出后忽略迟到列表响应，未授权刷新回到输入码页面',async()=>{
  const {context,node}=await page();context.sample=state;runInNewContext('showBox(sample,"12345678")',context);
  let finish;context.fetch=async path=>path.endsWith('/state')?new Promise(r=>{finish=r;}):Response.json({ok:true});
  const pending=context.refresh();await context.leaveBox();finish(Response.json(state));await pending;
  assert.equal(node('#workspace').hidden,true);assert.equal(node('#entry').hidden,false);
  runInNewContext('showBox(sample,"12345678")',context);context.fetch=async()=>Response.json({error:'请重新输入空投码'},{status:401});await context.refresh();assert.equal(node('#entry').hidden,false);
});

test('加入码去空格，等待期间不重复提交；上传失败后继续其他文件',async()=>{
  const {context,node,xhr,requests}=await page();let finish;
  context.fetch=async(path,options)=>{requests.push({path,options});return new Promise(r=>{finish=r;});};node('#join-code').value='1234 5678';
  const joining=context.enterBox('join');await context.enterBox('join');assert.equal(requests.filter(r=>r.path.endsWith('/join')).length,1);
  assert.equal(JSON.parse(requests.at(-1).options.body).code,'12345678');finish(Response.json(state));await joining;
  context.fetch=async()=>Response.json(state);
  const uploading=context.uploadFiles([{name:'fail',size:4},{name:'too-large',size:11},{name:'good',size:4}]);await new Promise(r=>setImmediate(r));
  xhr[0].done(413);await new Promise(r=>setImmediate(r));assert.equal(xhr.length,2);assert.equal(xhr[1].file.name,'good');xhr[1].done();await uploading;
  assert.equal(node('#result-0').textContent,'空间不足');assert.match(node('#result-1').textContent,/超过/);assert.equal(node('#result-2').textContent,'已完成');
});
