import { scanPublic, publicRoute } from './public-projects.mjs';

const details = {
  'million-dollar-tabletop': ['选择你的角色，结成短暂的同盟。在承诺与试探之间，争取属于你的那一份。', 'tabletop'],
  'RAVEN-357': ['驾驶战机穿过弹幕，以连续火力突破重围。下一次出击，从这里开始。', 'raven'],
  'Hurricane-Sonic-3D': ['转动视角，近看车身的每一处细节。点燃引擎，感受飓风音速。', 'sonic'],
  'jimao': ['进入几猫的世界，探索属于你的轻松时刻。', 'cats'],
};

export function publicGames(projects) {
  return projects.filter(p => p.publicTitle && /^public\/[^/\\]+$/.test(p.cwd || '')).map(p => {
    const folder=p.cwd.slice(7), meta=details[folder];
    return { id:p.id, name:p.name || folder, description:meta?.[0] || '新的游戏，新的世界。选择进入，开始探索。',
      href:publicRoute(p), status:p.status || 'stopped', art:meta?.[1] || 'generic' };
  });
}

export async function staticGames(rootDir) {
  const found=await scanPublic(rootDir,new Map());
  return [...found].map(([cwd,p],i)=>({...publicGames([{id:'static-'+i,name:p.title,publicTitle:p.title,cwd,status:'available'}])[0],href:(['_altare','upload'].includes(p.folder)?'/_altare/public/':'/')+encodeURIComponent(p.folder)+'/'}));
}
