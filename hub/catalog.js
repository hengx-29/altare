export const escapeHTML=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const isPlayable=game=>['running','available'].includes(game.status);
export const safeRoute=route=>typeof route==='string' && /^\/(?!\/)[^\\\s]*\/$/.test(route) && !/[?#]/.test(route) ? route : null;
export function renderTiles(games,selected) {
  return games.map(game=>`<button class="game-tile ${game.id===selected?'selected':''}" type="button" data-game="${escapeHTML(game.id)}" aria-pressed="${game.id===selected}" aria-label="${escapeHTML(game.name)}"><span class="cover"><b>${escapeHTML(shortTitle(game))}</b>${isPlayable(game)?'':'<i class="offline-dot" aria-hidden="true"></i>'}</span><span class="tile-title">${escapeHTML(game.name)}</span></button>`).join('');
}
export function shortTitle(game) {return ({sonic:'飓风音速',tabletop:'百万美金',raven:'RAVEN\n357',cats:'几猫'})[game.art] || game.name;}
