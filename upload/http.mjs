import {randomBytes} from 'node:crypto';
import {readFile, open} from 'node:fs/promises';
import {pipeline} from 'node:stream/promises';
import {openAirdropStore} from '../lib/airdrop-store.mjs';
import {AppError} from '../lib/errors.mjs';

const assets=new Map([['/upload','index.html'],['/upload/','index.html'],['/upload/app.js','app.js'],['/upload/styles.css','styles.css']]);
const types={html:'text/html; charset=utf-8',js:'text/javascript; charset=utf-8',css:'text/css; charset=utf-8'};
const reject=(text,status=400)=>{throw new AppError(text,status);};
function send(req,res,status,data,type='application/json; charset=utf-8'){const bytes=Buffer.from(typeof data==='object'&&!Buffer.isBuffer(data)?JSON.stringify(data):data);res.writeHead(status,{'Content-Type':type,'Content-Length':bytes.length});res.end(req.method==='HEAD'?undefined:bytes);}
export async function openAirdrop({dataDir,now=Date.now,publicOrigin,options={}}){
  const store=await openAirdropStore(dataDir,{...options,now}),sessions=new Map(),buckets=new Map();
  const cookie=req=>/\baltare_airdrop=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie||'')?.[1];
  const expire=()=>{for(const [k,s]of sessions)if(s.expires<=now()||!store.exists(s.box))sessions.delete(k);for(const[k,b]of buckets)if(b.until<=now())buckets.delete(k);};
  function limit(req,kind,max){expire();const key=kind+':'+req.socket.remoteAddress;let bucket=buckets.get(key);if(!bucket){if(buckets.size>=10000)reject('请求繁忙，请稍后重试',429);bucket={count:0,until:now()+(kind==='create'?3600000:600000)};buckets.set(key,bucket);}if(bucket.count>=max){const e=new AppError('操作过于频繁，请稍后重试',429);e.retryAfter=Math.max(1,Math.ceil((bucket.until-now())/1000));throw e;}bucket.count++;}
  function setCookie(req,res,token){const secure=req.socket.encrypted||req.headers.origin?.startsWith('https://');res.setHeader('Set-Cookie','altare_airdrop='+token+'; Path=/upload; HttpOnly; SameSite=Strict; Max-Age='+(token?86400:0)+(secure?'; Secure':''));}
  function login(req,res,box){expire();if(sessions.size>=5000)reject('空投连接已满，请稍后重试',503);const old=cookie(req);if(old)sessions.delete(old);const token=randomBytes(32).toString('hex');sessions.set(token,{box,expires:now()+86400000});setCookie(req,res,token);}
  function requireBox(req,bind=false){expire();const session=sessions.get(cookie(req));if(!session)reject('请先输入空投码进入',401);const expected=req.headers['x-airdrop-box'];if((bind||expected)&&expected!==session.box)reject('空投箱已切换，请重新输入空投码',409);return session.box;}
  function origin(req){
    const h=req.headers;if(h['sec-fetch-site']&&!['same-origin','none'].includes(h['sec-fetch-site']))reject('请从本站页面操作',403);
    if(h['x-altare']!=='airdrop')reject('请求缺少空投标记',403);
    if(h.origin===undefined&&!publicOrigin)return;
    if(publicOrigin&&h.origin===publicOrigin)return;
    if(!publicOrigin&&(h.origin==='http://'+h.host||h.origin==='https://'+h.host))return;
    if(!publicOrigin&&h['sec-fetch-site']==='same-origin'&&h['sec-fetch-mode']==='same-origin'&&URL.parse(h.origin)?.origin===h.origin&&h.origin?.startsWith('https://')&&h.referer===h.origin+'/')return;
    reject('页面来源不匹配，请使用本站地址',403);
  }
  async function json(req){if(req.headers['content-type']?.split(';')[0]!=='application/json')reject('请求格式无效',415);let size=0;const chunks=[];for await(const part of req.iterator({destroyOnReturn:false})){size+=part.length;if(size>2048)reject('请求过大',413);chunks.push(part);}try{const value=JSON.parse(Buffer.concat(chunks).toString());if(!value||typeof value!=='object'||Array.isArray(value))throw Error();return value;}catch{reject('请求格式无效');}}
  return {
    async handle(req,res,url){
      if(url.pathname!=='/upload'&&!url.pathname.startsWith('/upload/'))return false;
      res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'");
      try{
        const asset=assets.get(url.pathname);
        if(asset){if(!['GET','HEAD'].includes(req.method))reject('不支持此操作',405);send(req,res,200,await readFile(new URL('./'+asset,import.meta.url)),types[asset.split('.').at(-1)]);return true;}
        const path=url.pathname.slice('/upload'.length),method=req.method;
        if(!['GET','HEAD'].includes(method))origin(req);
        if(path==='/api/boxes'&&method==='POST'){limit(req,'create',options.creationLimit??20);await json(req);const {id,code}=await store.createBox();login(req,res,id);send(req,res,201,{...store.state(id),code});return true;}
        if(path==='/api/join'&&method==='POST'){limit(req,'join',options.attemptLimit??20);const {code}=await json(req);const id=store.join(typeof code==='string'?code.replace(/\s/g,''):code);login(req,res,id);send(req,res,200,store.state(id));return true;}
        // 撤销服务端会话即可；迟到的退出响应不能清除后来登录的新 Cookie。
        if(path==='/api/logout'&&method==='POST'){if(sessions.has(cookie(req)))requireBox(req,true);sessions.delete(cookie(req));send(req,res,200,{ok:true});return true;}
        if(path==='/api/state'&&['GET','HEAD'].includes(method)){send(req,res,200,store.state(requireBox(req)));return true;}
        if(path==='/api/files'&&method==='POST'){
          const box=requireBox(req,true);if(req.headers['content-type']?.split(';')[0]!=='application/octet-stream')reject('请通过文件选择器上传',415);
          const length=req.headers['content-length'];const file=await store.upload(box,url.searchParams.get('name'),req,length===undefined?undefined:Number(length));send(req,res,201,file);return true;
        }
        const fileRoute=/^\/api\/files\/([a-f0-9-]{36})$/.exec(path);
        if(fileRoute&&['GET','HEAD','DELETE'].includes(method)){
          const box=requireBox(req,method==='DELETE'),id=fileRoute[1];
          if(method==='DELETE'){await store.remove(box,id);send(req,res,200,{ok:true});return true;}
          const file=store.file(box,id);let handle;
          try{handle=await open(file.path,'r');res.setHeader('Content-Disposition',"attachment; filename=\"download\"; filename*=UTF-8''"+encodeURIComponent(file.name).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16)));res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':file.size});if(method==='HEAD')res.end();else await pipeline(handle.createReadStream({autoClose:false}),res);}catch(error){if(error.code==='ENOENT')reject('文件不存在或已删除',404);throw error;}finally{await handle?.close();}return true;
        }
        if(path==='/api/box'&&method==='DELETE'){const box=requireBox(req,true);await store.removeBox(box);for(const[k,s]of sessions)if(s.box===box)sessions.delete(k);send(req,res,200,{ok:true});return true;}
        reject('页面或文件不存在',404);
      }catch(error){req.resume();if(res.headersSent){res.destroy();return true;}if(error.retryAfter)res.setHeader('Retry-After',error.retryAfter);send(req,res,error instanceof AppError?error.status:500,{error:error instanceof AppError?error.message:'文件服务处理失败，请重试'});return true;}
    },
    async close(){sessions.clear();buckets.clear();await store.close();},
  };
}
