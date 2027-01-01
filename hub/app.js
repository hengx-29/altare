import {renderTiles,isPlayable,safeRoute} from './catalog.js';
const $=s=>document.querySelector(s);
const rail=$('#games'),actions=$('#game-actions'),message=$('#catalog-message'),query=$('#query');
let games=[],selected=null,busy=false;
const visible=()=>games.filter(g=>g.name.toLocaleLowerCase().includes(query.value.trim().toLocaleLowerCase()));
const status={running:'正在运行',available:'随时开始',starting:'正在启动',stopping:'正在停止',stopped:'暂未运行',failed:'暂不可用'};
function select(id,{focus=false}={}) {
  const list=visible(),game=list.find(g=>g.id===id);if(!game)return;selected=id;
  for(const tile of rail.querySelectorAll('[data-game]')){const active=tile.dataset.game===id;tile.classList.toggle('selected',active);tile.setAttribute('aria-pressed',String(active));if(active){tile.scrollIntoView({block:'nearest',inline:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});if(focus)tile.focus({preventScroll:true});}}
  actions.hidden=false;$('#game-status').textContent=status[game.status]||'暂不可用';
  $('#launch').setAttribute('aria-label','进入游戏：'+game.name);
  const launch=$('#launch'),href=safeRoute(game.href),enabled=isPlayable(game)&&!!href;launch.classList.toggle('disabled',!enabled);launch.setAttribute('aria-disabled',String(!enabled));launch.tabIndex=enabled?0:-1;
  if(enabled)launch.setAttribute('href',href);else launch.removeAttribute('href');
}
function render() {
  const list=visible(),focusId=document.activeElement?.dataset.game;
  if(!list.some(g=>g.id===selected))selected=list[0]?.id;
  rail.innerHTML=renderTiles(list,selected);rail.setAttribute('aria-busy','false');$('#game-count').textContent=games.length+' 款游戏';
  message.hidden=!!list.length;message.textContent=games.length?'没有找到这款游戏':'游戏库暂时为空';actions.hidden=!list.length;
  if(list.length)select(selected,{focus:!!focusId});
}
async function load() {
  if(busy)return;busy=true;try{const response=await fetch('/_altare/games.json',{cache:'no-store'});if(!response.ok)throw Error();const data=await response.json();if(!Array.isArray(data.games))throw Error();games=data.games;render();$('#retry').hidden=true;}
  catch{if(!games.length){message.hidden=false;message.textContent='暂时无法载入游戏';rail.setAttribute('aria-busy','false');}$('#retry').hidden=false;}finally{busy=false;}
}
rail.addEventListener('click',event=>{const tile=event.target.closest('[data-game]');if(tile)select(tile.dataset.game);});
let touch=null;
rail.addEventListener('touchstart',event=>{const point=event.touches[0];touch=point?{x:point.clientX,y:point.clientY}:null;},{passive:true});
rail.addEventListener('touchend',event=>{
  const point=event.changedTouches[0],start=touch;touch=null;if(!point||!start||document.body.classList.contains('library'))return;
  const dx=point.clientX-start.x,dy=point.clientY-start.y,list=visible();
  if(Math.abs(dx)<40||Math.abs(dx)<=Math.abs(dy)||!list.length)return;
  const index=list.findIndex(g=>g.id===selected),next=Math.max(0,Math.min(list.length-1,index+(dx<0?1:-1)));
  select(list[next].id);
},{passive:true});
rail.addEventListener('touchcancel',()=>{touch=null;},{passive:true});
rail.addEventListener('keydown',event=>{const list=visible(),i=list.findIndex(g=>g.id===selected);let next;if(event.key==='ArrowRight')next=(i+1)%list.length;if(event.key==='ArrowLeft')next=(i-1+list.length)%list.length;if(event.key==='Home')next=0;if(event.key==='End')next=list.length-1;if(next!==undefined&&list.length){event.preventDefault();select(list[next].id,{focus:true});}});
$('#launch').addEventListener('click',event=>{if(event.currentTarget.getAttribute('aria-disabled')==='true')event.preventDefault();});
function showSearch(show){$('#search-row').hidden=!show;if(show)query.focus();else{query.value='';render();$('#search-toggle').focus();}}
$('#search-toggle').addEventListener('click',()=>showSearch($('#search-row').hidden));$('#search-close').addEventListener('click',()=>showSearch(false));query.addEventListener('input',render);query.addEventListener('keydown',e=>{if(e.key==='Escape')showSearch(false);});
function setLibrary(value){document.body.classList.toggle('library',value);$('#library').classList.toggle('active',value);$('#library').setAttribute('aria-pressed',String(value));$('#library-title').textContent=value?'全部游戏':'你的游戏';}
$('#library').addEventListener('click',()=>setLibrary(!document.body.classList.contains('library')));$('#retry').addEventListener('click',load);
setLibrary(true);
$('#motion-toggle').addEventListener('click',()=>{
  const paused=!document.body.classList.contains('effects-paused');document.body.classList.toggle('effects-paused',paused);
  const control=$('#motion-toggle'),label=paused?'播放背景动画':'暂停背景动画';control.setAttribute('aria-pressed',String(paused));control.setAttribute('aria-label',label);control.setAttribute('title',label);
});
function clock(){$('#clock').textContent=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date());}clock();setInterval(clock,30000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void load();});setInterval(()=>{if(!document.hidden)void load();},20000);void load();
