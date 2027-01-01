import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import * as catalog from '../hub/catalog.js';
const script=(await readFile(new URL('../hub/app.js',import.meta.url),'utf8')).replace(/^import .*;\r?\n/,'');
const entries=[{id:'a',name:'Alpha',art:'raven',description:'第一款',href:'/a/',status:'running'},{id:'b',name:'Beta',art:'tabletop',description:'第二款',href:'/b/',status:'stopped'},{id:'c',name:'Gamma',description:'第三款',href:'/c/',status:'available'}];
async function page(){
  const nodes=new Map(),intervals=[],handlers={};
  function node(){const attrs={},classes=new Set();return {dataset:{},value:'',hidden:false,style:{},handlers:{},classList:{toggle(k,v){if(v)classes.add(k);else classes.delete(k);},contains:k=>classes.has(k)},setAttribute(k,v){attrs[k]=v;},getAttribute:k=>attrs[k],removeAttribute(k){delete attrs[k];},addEventListener(k,fn){this.handlers[k]=fn;},focus(){context.document.activeElement=this;},scrollIntoView(){},querySelectorAll(){return this.tiles||[];},set innerHTML(html){this.html=html;this.tiles=[...html.matchAll(/data-game="([^"]+)"/g)].map(m=>Object.assign(node(),{dataset:{game:m[1]}}));},get innerHTML(){return this.html;}};}
  const context={...catalog,URL,Intl,Date,matchMedia:()=>({matches:true}),setInterval(fn){intervals.push(fn);},document:{body:node(),hidden:false,querySelector:id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);},addEventListener(k,fn){handlers[k]=fn;}},fetch:async()=>Response.json({games:entries})};
  runInNewContext(script,context);await new Promise(r=>setImmediate(r));return {context,nodes,intervals,handlers};
}
test('大厅卡片使用默认手柄图标，名称转义与访问路径限制有效',()=>{
  const html=catalog.renderTiles([{id:'" onclick="x',name:'<img onerror=x>',art:'../../private',status:'failed'}]);
  assert.doesNotMatch(html,/<img| onclick="x|covers\//);assert.match(html,/&lt;img onerror=x&gt;/);
  assert.match(html,/<svg class="controller-icon"[^>]*aria-hidden="true"/);
  for(const path of ['//evil.example/','https://evil/','/a\\b/','/a/?x','/a/#x'])assert.equal(catalog.safeRoute(path),null);
  assert.equal(catalog.safeRoute('/%E6%B8%B8%E6%88%8F/'),'/%E6%B8%B8%E6%88%8F/');
});
test('大厅点击、键盘和触摸切换选择，停止游戏不能进入，搜索与刷新保留一致状态',async()=>{
  const {context,nodes,intervals}=await page(),rail=nodes.get('#games'),launch=nodes.get('#launch');
  const library=nodes.get('#library');assert.equal(library.getAttribute('aria-pressed'),'true');assert.equal(context.document.body.classList.contains('library'),true);assert.equal(nodes.get('#library-title').textContent,'全部游戏');
  assert.equal(launch.getAttribute('href'),'/a/');
  rail.handlers.click({target:{closest:()=>({dataset:{game:'b'}})}});assert.equal(launch.getAttribute('href'),undefined);assert.equal(launch.getAttribute('aria-disabled'),'true');
  rail.handlers.keydown({key:'ArrowRight',preventDefault(){}});assert.equal(launch.getAttribute('href'),'/c/');
  rail.handlers.touchstart({touches:[{clientX:100,clientY:50}]});rail.handlers.touchend({changedTouches:[{clientX:180,clientY:55}]});assert.equal(launch.getAttribute('aria-label'),'进入游戏：Gamma');
  library.handlers.click();assert.equal(library.getAttribute('aria-pressed'),'false');
  rail.handlers.touchstart({touches:[{clientX:100,clientY:50}]});rail.handlers.touchend({changedTouches:[{clientX:180,clientY:55}]});assert.equal(launch.getAttribute('aria-label'),'进入游戏：Beta');
  assert.ok(!nodes.has('#backdrop'));assert.ok(!nodes.has('#description'));assert.ok(!nodes.has('#all-games'));
  library.handlers.click();assert.equal(library.getAttribute('aria-pressed'),'true');
  const motion=nodes.get('#motion-toggle');motion.handlers.click();assert.equal(context.document.body.classList.contains('effects-paused'),true);assert.equal(motion.getAttribute('aria-label'),'播放背景动画');motion.handlers.click();assert.equal(motion.getAttribute('aria-pressed'),'false');
  const query=nodes.get('#query');query.value='Gamma';query.handlers.input();assert.equal(launch.getAttribute('href'),'/c/');
  context.fetch=async()=>Response.json({games:[]});await intervals[1]();await new Promise(r=>setImmediate(r));assert.equal(nodes.get('#game-actions').hidden,true);
});
