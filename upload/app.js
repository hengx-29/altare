const $=selector=>document.querySelector(selector);
let snapshot=null,generation=0,entryBusy=false,transferring=false,cancelled=false,currentXHR=null,lastFiles='';
const esc=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const size=value=>value>=1024**3?(value/1024**3).toFixed(1)+' GB':value>=1024**2?(value/1024**2).toFixed(1)+' MB':value>=1024?(value/1024).toFixed(1)+' KB':value+' B';
function notice(text=''){$('#notice').textContent=text;$('#notice').hidden=!text;}
function entryControls(busy){entryBusy=busy;$('#create').disabled=busy;$('#join').disabled=busy;$('#join-code').disabled=busy;}
async function request(path,options={}){
  const response=await fetch('/upload/api'+path,{credentials:'same-origin',mode:'same-origin',referrerPolicy:'strict-origin',signal:AbortSignal.timeout(30000),...options,headers:{'X-Altare':'airdrop',...(snapshot?{'X-Airdrop-Box':snapshot.box.id}:{}),...(options.body?{'Content-Type':'application/json'}:{})}});
  const data=await response.json();if(!response.ok){const error=new Error(data.error||'操作失败，请重试');error.status=response.status;throw error;}return data;
}
function renderData(data){
  snapshot=data;
  $('#limits').textContent='单文件上限 '+size(data.limits.maxFileBytes)+'，支持多选。';
  $('#usage').textContent=size(data.limits.usedBytes)+' / '+size(data.limits.maxTotalBytes)+' 全站';$('#file-count').textContent=String(data.files.length);
  const signature=JSON.stringify(data.files);if(signature===lastFiles)return;lastFiles=signature;
  $('#files').innerHTML=data.files.length?data.files.slice().reverse().map(f=>'<article class="file-row"><span class="file-symbol" aria-hidden="true">▤</span><div class="file-copy"><strong>'+esc(f.name)+'</strong><p>'+size(f.size)+' · '+esc(new Date(f.createdAt).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}))+'</p></div><div class="file-actions"><a href="/upload/api/files/'+encodeURIComponent(f.id)+'" download>下载</a><button type="button" data-remove="'+esc(f.id)+'">删除</button></div></article>').join(''):'<div class="empty"><span aria-hidden="true">▤</span>还没有文件，传一个试试。</div>';
}
function showBox(data,code){
  generation++;lastFiles='';$('#entry').hidden=true;$('#workspace').hidden=false;
  try{if(code)sessionStorage.setItem('altare-airdrop',JSON.stringify({id:data.box.id,code}));else{const saved=JSON.parse(sessionStorage.getItem('altare-airdrop')||'null');code=saved?.id===data.box.id?saved.code:null;}}catch{}
  $('#code').textContent=code?code.slice(0,4)+' '+code.slice(4):'已连接';$('#copy').hidden=!code;
  renderData(data);notice();
}
function clearBox(){generation++;snapshot=null;lastFiles='';$('#entry').hidden=false;$('#workspace').hidden=true;try{sessionStorage.removeItem('altare-airdrop');}catch{}}
async function enterBox(kind){
  if(entryBusy||transferring)return;const ticket=++generation,code=$('#join-code').value.replace(/\s/g,'');entryControls(true);notice();
  try{const data=await request(kind==='create'?'/boxes':'/join',{method:'POST',body:JSON.stringify(kind==='create'?{}:{code})});if(ticket===generation)showBox(data,data.code||code);}
  catch(error){if(ticket===generation)notice(error.message);}finally{entryControls(false);}
}
async function refresh(){
  const ticket=generation,box=snapshot?.box.id;
  try{const data=await request('/state');if(ticket!==generation)return;if(box&&box!==data.box.id){clearBox();notice('空投箱已在其他标签页切换，请重新输入空投码。');return;}if(snapshot)renderData(data);else showBox(data);}
  catch(error){if(ticket!==generation)return;if([401,409].includes(error.status)){const wasConnected=!!snapshot;clearBox();if(wasConnected)notice(error.message);}else notice('暂时无法刷新文件，请稍后重试。');}
}
function transferControls(active){transferring=active;$('#file-input').disabled=active;$('#delete-box').disabled=active;$('#cancel-upload').hidden=!active;$('#drop-zone').setAttribute('aria-disabled',String(active));}
function uploadOne(file,index){
  return new Promise((resolve,reject)=>{
    const xhr=new XMLHttpRequest();currentXHR=xhr;xhr.open('POST','/upload/api/files?name='+encodeURIComponent(file.name));xhr.setRequestHeader('X-Altare','airdrop');xhr.setRequestHeader('X-Airdrop-Box',snapshot.box.id);xhr.setRequestHeader('Content-Type','application/octet-stream');xhr.withCredentials=true;
    xhr.upload.onprogress=event=>{if(event.lengthComputable){$('#progress-'+index).value=Math.round(event.loaded/event.total*100);$('#result-'+index).textContent=Math.round(event.loaded/event.total*100)+'%';}};
    xhr.onload=()=>{let data;try{data=JSON.parse(xhr.responseText);}catch{data={error:'服务器未能接收文件，请重试'};}if(xhr.status===201)resolve(data);else{const error=new Error(data.error||'上传失败');error.status=xhr.status;reject(error);}};
    xhr.onerror=()=>reject(new Error('网络中断，请重新上传'));xhr.onabort=()=>{const error=new Error('已取消');error.cancelled=true;reject(error);};xhr.send(file);
  });
}
async function uploadFiles(selected){
  if(!snapshot||transferring||!selected.length)return;const ticket=generation,files=Array.from(selected);cancelled=false;transferControls(true);notice();
  $('#queue').innerHTML=files.map((f,i)=>'<li><span class="queue-name">'+esc(f.name)+'</span><div class="queue-meta"><progress id="progress-'+i+'" max="100" value="0" aria-label="上传进度"></progress><span id="result-'+i+'">等待上传</span></div></li>').join('');
  let index=0;
  try{for(;index<files.length;index++){
    if(cancelled||ticket!==generation)break;const file=files[index];$('#result-'+index).textContent='正在上传';
    try{if(file.size>snapshot.limits.maxFileBytes)throw new Error('超过单文件大小限制');await uploadOne(file,index);$('#progress-'+index).value=100;$('#result-'+index).textContent='已完成';}
    catch(error){$('#result-'+index).textContent=error.message;if(error.cancelled)break;if([401,409].includes(error.status)){cancelled=true;clearBox();notice('连接已失效或空投箱已切换，请重新输入空投码。');break;}}
    finally{currentXHR=null;}
    if(ticket===generation)await refresh();
  }}finally{
    for(let i=index+1;i<files.length;i++)$('#result-'+i).textContent='未上传';
    currentXHR=null;transferControls(false);$('#file-input').value='';if(ticket===generation)await refresh();
  }
}
function cancelUpload(){cancelled=true;currentXHR?.abort();}
async function leaveBox(){
  if(entryBusy)return;if(transferring&&!window.confirm('离开会取消正在上传的文件，已完成文件会保留。继续离开？'))return;
  cancelUpload();const pending=request('/logout',{method:'POST',body:'{}'});clearBox();entryControls(true);notice();
  try{await pending;}catch{notice('已离开本页面，服务器连接将在会话到期后失效。');}finally{entryControls(false);}
}
async function removeFile(id){
  const file=snapshot?.files.find(f=>f.id===id);if(!file||!window.confirm('删除“'+file.name+'”？同码设备将无法再下载。'))return;
  const ticket=generation;try{await request('/files/'+encodeURIComponent(id),{method:'DELETE'});if(ticket===generation){notice('文件已删除。');await refresh();}}catch(error){if(ticket===generation)notice(error.message);}
}
async function deleteBox(){
  if(!snapshot||transferring||!window.confirm('删除整个空投箱及全部文件？此操作无法撤销，空投码也会失效。'))return;
  const ticket=generation;try{await request('/box',{method:'DELETE'});if(ticket===generation){clearBox();notice('空投箱已删除。');}}catch(error){if(ticket===generation)notice(error.message);}
}
$('#create').addEventListener('click',()=>enterBox('create'));
$('#join-form').addEventListener('submit',event=>{event.preventDefault();void enterBox('join');});
$('#file-input').addEventListener('change',event=>void uploadFiles(event.target.files));
$('#drop-zone').addEventListener('keydown',event=>{if(!transferring&&['Enter',' '].includes(event.key)){event.preventDefault();$('#file-input').click();}});
for(const type of ['dragenter','dragover'])$('#drop-zone').addEventListener(type,event=>{event.preventDefault();if(!transferring)$('#drop-zone').classList.add('dragging');});
for(const type of ['dragleave','drop'])$('#drop-zone').addEventListener(type,event=>{event.preventDefault();$('#drop-zone').classList.remove('dragging');if(type==='drop')void uploadFiles(event.dataTransfer.files);});
document.addEventListener('dragover',event=>event.preventDefault());document.addEventListener('drop',event=>event.preventDefault());
$('#files').addEventListener('click',event=>{const button=event.target.closest('[data-remove]');if(button)void removeFile(button.dataset.remove);});
$('#refresh').addEventListener('click',()=>void refresh());$('#leave').addEventListener('click',()=>void leaveBox());$('#delete-box').addEventListener('click',()=>void deleteBox());$('#cancel-upload').addEventListener('click',cancelUpload);
$('#copy').addEventListener('click',async()=>{try{await navigator.clipboard.writeText($('#code').textContent.replace(/\s/g,''));notice('空投码已复制。');}catch{notice('请长按或选中上方空投码复制。');}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&snapshot)void refresh();});window.addEventListener('focus',()=>{if(snapshot)void refresh();});
setInterval(()=>{if(!document.hidden&&snapshot)void refresh();},10000);void refresh();
