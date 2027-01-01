export const escapeHTML=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const isPlayable=game=>['running','available'].includes(game.status);
export const safeRoute=route=>typeof route==='string' && /^\/(?!\/)[^\\\s]*\/$/.test(route) && !/[?#]/.test(route) ? route : null;
const controllerIcon='<svg class="controller-icon" viewBox="0 0 96 64" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M29 13h38c9 0 15 7 17 16l5 20c2 10-9 14-15 7L63 44H33L22 56c-6 7-17 3-15-7l5-20c2-9 8-16 17-16Z"/><path d="M29 24v16m-8-8h16M40 13l3-6h10l3 6M44 34h8"/><circle cx="68" cy="25" r="2.3"/><circle cx="76" cy="33" r="2.3"/></svg>';
export function renderTiles(games,selected) {
  return games.map(game=>`<button class="game-tile ${game.id===selected?'selected':''}" type="button" data-game="${escapeHTML(game.id)}" aria-pressed="${game.id===selected}" aria-label="${escapeHTML(game.name)}"><span class="cover">${controllerIcon}<b>${escapeHTML(shortTitle(game))}</b>${isPlayable(game)?'':'<i class="offline-dot" aria-hidden="true"></i>'}</span><span class="tile-title">${escapeHTML(game.name)}</span></button>`).join('');
}
export function shortTitle(game) {return ({sonic:'飓风音速',tabletop:'百万美金',raven:'RAVEN\n357',cats:'几猫'})[game.art] || game.name;}
