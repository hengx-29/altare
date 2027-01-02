import { readFile } from 'node:fs/promises';
import { publicGames, staticGames } from '../lib/game-catalog.mjs';

const files=new Map([['/','index.html'],['/index.html','index.html'],['/_altare/app.js','app.js'],['/_altare/catalog.js','catalog.js'],['/_altare/earth.js','earth.js'],['/_altare/styles.css','styles.css'],['/_altare/earth.svg','earth.svg'],['/_altare/earth-blue-marble.jpg','earth-blue-marble.jpg'],['/_altare/earth-clouds.png','earth-clouds.png'],
  ...['generic','sonic','raven','cats','tabletop'].map(name=>['/_altare/covers/'+name+'.svg','covers/'+name+'.svg'])]);
const types={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',jpg:'image/jpeg',png:'image/png'};
files.set('/_altare/earth-controls.js','earth-controls.js');
files.set('/_altare/earth-nightlights.png','earth-nightlights.png');
function send(req,res,status,body,type='text/plain',cache='no-cache') {
  const bytes=Buffer.from(body);
  res.writeHead(status,{'Content-Type':type+(type.startsWith('image/')?'':'; charset=utf-8'),'Content-Length':bytes.length,'Cache-Control':cache});
  res.end(req.method==='HEAD' ? undefined : bytes);
}
export async function serveHub(req,res,url,{rootDir,manager,includeHome=true}) {
  const path=url.pathname;
  if (!path.startsWith('/_altare/') && !(includeHome && (path==='/' || path==='/index.html'))) return false;
  if (!['GET','HEAD'].includes(req.method)) {res.setHeader('Allow','GET, HEAD');req.resume();send(req,res,405,'Method Not Allowed');return true;}
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'");
  res.setHeader('Referrer-Policy','same-origin');
  if (path==='/_altare/games.json') {
    if(manager)await manager.refreshPublic();
    const games=manager ? publicGames(manager.list()) : await staticGames(rootDir);
    send(req,res,200,JSON.stringify({games}),'application/json','no-store');return true;
  }
  const file=files.get(path);
  if(!file) {send(req,res,404,'Not Found');return true;}
  send(req,res,200,await readFile(new URL('./'+file,import.meta.url)),types[file.split('.').at(-1)]);return true;
}
