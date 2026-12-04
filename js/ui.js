'use strict';
// =====================================================================
//  UI — touch/mouse input, HUD, menus, main loop
// =====================================================================
const UI = { sel: [], selSet: new Set(), place: null, box: null, boxMode: false, amove: false, paused: true, speed: 1, lastTap: { t: 0, id: 0 }, idleIdx: 0 };
const $ = s => document.querySelector(s);
const SAVE_KEY = 'botr_save_v1';
let mini;

// ---------------------------------------------------------------- selection
function setSel(list) {
  UI.sel = list.filter(e => e && entById.has(e.id));
  UI.selSet = new Set(UI.sel.map(e => e.id));
  UI.panelSig = null;
  updatePanel(true);
}
function pruneSel() {
  if (UI.sel.some(e => !entById.has(e.id) || (e.k === 'u' && e.owner !== 0 && !vis[idx(Math.floor(e.x / TILE), Math.floor(e.y / TILE))]))) setSel(UI.sel.filter(e => entById.has(e.id) && !(e.k === 'u' && e.owner !== 0 && !vis[idx(Math.floor(e.x / TILE), Math.floor(e.y / TILE))])));
}
const myUnits = () => UI.sel.filter(e => e.k === 'u' && e.owner === 0);
const myBuilding = () => (UI.sel.length === 1 && UI.sel[0].k === 'b' && UI.sel[0].owner === 0) ? UI.sel[0] : null;

// picking happens in screen space so it matches what you see (see pickScreen in render.js)
function pick(sx, sy, tolPx = 12) { return pickScreen(sx, sy, tolPx); }

// ---------------------------------------------------------------- commands
function marker(x, y, c) { R.markers.push({ x, y, c, t: performance.now() + 600 }); }
function issueCommand(wx, wy, hit) {
  const us = myUnits();
  const b = myBuilding();
  if (!us.length && b) { // rally point
    if (BT[b.type].trains) {
      b.rally = [wx, wy]; b.rallyEnt = hit && (hit.k === 'r' || (hit.k === 'b' && hit.owner === 0) || (hit.k === 'u' && isAnimal(hit))) ? hit.id : 0; b.rallyJob = null;
      marker(wx, wy, '#ffd76a'); toast('Rally point set', 'info');
    }
    return;
  }
  if (!us.length) return;
  const ws = us.filter(u => u.type === 'worker'), monks = us.filter(u => UT[u.type].cls === 'monk');
  let rest = us.filter(u => u.type !== 'worker' && UT[u.type].cls !== 'monk');
  const at = e => { const [cx, cy] = entCenter(e); return [cx, cy]; };
  // animals: villagers hunt / butcher, soldiers attack (not sheep)
  if (hit && hit.k === 'u' && isAnimal(hit)) {
    const tame = UT[hit.type].herd;
    for (const w of ws) cmdGather(w, hit);
    if (tame) { if (!ws.length && rest.length) { hit.owner = 0; formationMove(rest, hit.x, hit.y); } else if (rest.length) formationMove(rest, wx, wy); }
    else for (const u of rest) cmdAttack(u, hit);
    if (monks.length) formationMove(monks, wx, wy);
    marker(...at(hit), ws.length ? '#ffd76a' : '#ff4b3a'); return;
  }
  if (hit && hit.owner !== undefined && hit.owner !== 0) {
    let n = 0; for (const u of [...rest, ...ws]) if (!(UT[u.type].onlyBuildings && hit.k !== 'b')) { cmdAttack(u, hit); n++; }
    if (monks.length) formationMove(monks, wx, wy);
    marker(...at(hit), '#ff4b3a'); if (!n && rest.length) toast('Siege engines like this only attack buildings', 'warn'); return;
  }
  if (hit && hit.k === 'r') {
    if (hit.kind === 'relic') {
      if (monks.length) { cmdGather(monks[0], hit); formationMove(monks.slice(1), wx, wy); }
      else toast('Only monks can carry relics', 'warn');
      formationMove([...ws, ...rest], wx, wy);
    } else {
      for (const w of ws) cmdGather(w, hit);
      formationMove([...rest, ...monks], wx, wy);
    }
    marker(tcx(hit.tx), tcx(hit.ty), '#ffd76a');
    return;
  }
  if (hit && hit.k === 'u' && hit.owner === 0 && monks.length && hit.hp < maxHp(hit)) { for (const m of monks) cmdHeal(m, hit); formationMove([...ws, ...rest], wx, wy); marker(hit.x, hit.y, '#9fe8ff'); return; }
  if (hit && hit.k === 'b' && hit.owner === 0) {
    const [cx, cy] = entCenter(hit);
    if (ws.length) {
      if (!hit.built || hit.hp < bMaxHp(hit)) for (const w of ws) cmdBuild(w, hit);
      else if (BT[hit.type].farm) { for (const w of ws) cmdGather(w, hit); }
      else if (BT[hit.type].drop) { for (const w of ws) { if (w.carry > 0 && BT[hit.type].drop.includes(w.carryType)) { w.state = 'gather'; w.sub = 'drop'; w.dropId = hit.id; pathToEnt(w, hit); if (!w.resKind) w.resKind = w.lastGather || 'tree'; } else formationMove([w], cx, cy); } }
      else formationMove(ws, cx, cy);
      marker(cx, cy, '#ffd76a');
    }
    for (const m of monks) { if (m.relic && BT[hit.type].relics) cmdDeposit(m, hit); else rest.push(m); }
    if (rest.length) formationMove(rest, wx, wy);
    return;
  }
  formationMove(us, wx, wy, UI.amove);
  marker(wx, wy, UI.amove ? '#ff4b3a' : '#6dff8a');
}
function formationMove(us, wx, wy, amove = false) { formation(us, wx, wy, amove); }

// ---------------------------------------------------------------- input
const ptrs = new Map();
function cpos(e) { const r = R.cv.getBoundingClientRect(); return [(e.clientX - r.left) * (R.w / (r.width || R.w)), (e.clientY - r.top) * (R.h / (r.height || R.h))]; }
let gesture = null; // {type:'pan'|'pinch'|'box', ...}
let longTimer = 0;
function onDown(e) {
  if (UI.paused) return;
  R.cv.setPointerCapture(e.pointerId);
  const [px0, py0] = cpos(e);
  ptrs.set(e.pointerId, { x: px0, y: py0, sx: px0, sy: py0, t: performance.now(), mouse: e.pointerType === 'mouse', btn: e.button, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey });
  UI.hover = null;
  clearTimeout(longTimer);
  if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()];
    const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    gesture = { type: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: R.cam.z, X: cx / R.cam.z + R.cam.x, Y: cy / R.cam.z + R.cam.y };
    UI.box = null;
    for (const p of ptrs.values()) p.moved = true;
    return;
  }
  gesture = null;
  const p = ptrs.get(e.pointerId);
  if (p.mouse && e.button === 2) { mouseCommand(px0, py0); p.moved = true; return; }
  if (p.mouse && e.button === 1) { gesture = { type: 'pan' }; p.moved = true; return; }
  if (!p.mouse && !UI.place) longTimer = setTimeout(() => { if (!p.moved && ptrs.size === 1) { p.moved = true; gesture = { type: 'box' }; UI.box = { x0: p.sx, y0: p.sy, x1: p.x, y1: p.y }; if (navigator.vibrate) navigator.vibrate(15); } }, 380);
}
function onMove(e) {
  const p = ptrs.get(e.pointerId);
  const [ex, ey] = cpos(e);
  if (!p) { if (e.pointerType === 'mouse') { hoverPlace(ex, ey); UI.hoverXY = [ex, ey]; updateHover(); } return; }
  const dx = ex - p.x, dy = ey - p.y;
  p.x = ex; p.y = ey;
  if (gesture && gesture.type === 'pinch') {
    if (ptrs.size < 2) return;
    const [a, b] = [...ptrs.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    R.cam.z = Math.max(0.4, Math.min(2.2, gesture.z * d / gesture.d));
    R.cam.x = gesture.X - cx / R.cam.z; R.cam.y = gesture.Y - cy / R.cam.z;
    clampCam();
    return;
  }
  if (gesture && gesture.type === 'box') { UI.box.x1 = p.x; UI.box.y1 = p.y; return; }
  if (gesture && gesture.type === 'pan') { R.cam.x -= dx / R.cam.z; R.cam.y -= dy / R.cam.z; clampCam(); return; }
  if (!p.moved && Math.hypot(p.x - p.sx, p.y - p.sy) > 9) {
    p.moved = true; clearTimeout(longTimer);
    if ((p.mouse && p.btn === 0 && !UI.place) || (!p.mouse && UI.boxMode && !UI.place)) { gesture = { type: 'box' }; UI.box = { x0: p.sx, y0: p.sy, x1: p.x, y1: p.y }; }
    else { gesture = { type: 'pan' }; R.cam.x -= (p.x - p.sx) / R.cam.z; R.cam.y -= (p.y - p.sy) / R.cam.z; clampCam(); }
  }
  if (p.mouse && UI.place) hoverPlace(p.x, p.y);
}
function onUp(e) {
  const p = ptrs.get(e.pointerId);
  clearTimeout(longTimer);
  if (!p) return;
  ptrs.delete(e.pointerId);
  if (gesture && gesture.type === 'box' && UI.box) { finishBox(p.shift || e.shiftKey); gesture = null; return; }
  if (gesture && gesture.type === 'pinch') { if (ptrs.size === 0) gesture = null; return; }
  if (!p.moved && !(gesture && gesture.type === 'pinch')) tap(p.x, p.y, p.mouse, p);
  if (ptrs.size === 0) gesture = null;
}
function finishBox(add) {
  const { x0, y0, x1, y1 } = UI.box; UI.box = null;
  const ax = Math.min(x0, x1), bx = Math.max(x0, x1), ay = Math.min(y0, y1), by = Math.max(y0, y1), pad = 10 * R.cam.z;
  let list = G.units.filter(u => { if (u.owner !== 0) return false; const [sx, sy] = w2s(u.x, u.y); return sx >= ax - pad && sx <= bx + pad && sy - 14 * R.cam.z >= ay - pad * 2 && sy - 14 * R.cam.z <= by + pad; });
  if (list.some(u => u.type !== 'worker') && list.some(u => u.type === 'worker') && list.filter(u => u.type !== 'worker').length >= list.length / 3) list = list.filter(u => u.type !== 'worker');
  if (add) list = UI.sel.filter(e => e.k === 'u' && e.owner === 0).concat(list.filter(u => !UI.selSet.has(u.id)));
  if (list.length) setSel(list);
  if (UI.boxMode) { UI.boxMode = false; $('#b-box').classList.remove('on'); }
}
function hoverPlace(sx, sy) {
  if (!UI.place) return;
  const [wx, wy] = s2w(sx, sy), s = BT[UI.place.type].size;
  UI.place.tx = Math.floor(wx / TILE - s / 2 + 0.5); UI.place.ty = Math.floor(wy / TILE - s / 2 + 0.5);
}
function mouseCommand(sx, sy) {
  if (UI.place) { cancelPlace(); return; }
  const [wx, wy] = s2w(sx, sy);
  issueCommand(wx, wy, pick(sx, sy, 4));
}
// mouse hover: a little label + cursor that says what a click would do
function updateHover() {
  if (!UI.hoverXY || UI.paused || !G || ptrs.size) { UI.hover = null; return; }
  const [x, y] = UI.hoverXY, h = UI.place ? null : pick(x, y, 4);
  UI.hover = h;
  const us = myUnits();
  let cur = 'default';
  if (UI.place) cur = 'copy';
  else if (h && h.owner !== 0 && h.owner !== GAIA && us.length) cur = 'crosshair';
  else if (h && (h.k === 'r' || (h.k === 'u' && isAnimal(h))) && us.some(u => u.type === 'worker')) cur = 'pointer';
  else if (h) cur = 'pointer';
  if (R.cv.style.cursor !== cur) R.cv.style.cursor = cur;
}
const RES_NAME = { tree: 'Tree', berry: 'Berry bush', gold: 'Gold mine', stone: 'Stone quarry', relic: 'Relic', carcass: 'Carcass' };
function hoverInfo(e) {
  if (!e || !entById.has(e.id)) return null;
  if (e.k === 'r') return { name: RES_NAME[e.kind] || e.kind, sub: e.kind === 'relic' ? 'Carry to a Monastery' : `${Math.ceil(e.amt)} ${e.kind === 'tree' ? 'wood' : e.kind === 'berry' || e.kind === 'carcass' ? 'food' : e.kind} left` };
  const own = e.owner === GAIA ? null : G.players[e.owner];
  const name = e.k === 'u' ? UT[e.type].name : BT[e.type].name, max = e.k === 'u' ? maxHp(e) : bMaxHp(e);
  return { name, col: own && own.color, who: own ? (e.owner === 0 ? 'You' : (CIVS[own.civ] && CIVS[own.civ].name) || 'Enemy') : '', hp: e.hp, max, sub: e.k === 'b' && !e.built ? `Building… ${Math.floor(e.prog * 100)}%` : e.k === 'u' && e.carry > 1 ? `Carrying ${Math.floor(e.carry)} ${e.carryType}` : '' };
}
function tap(sx, sy, mouse, mods = {}) {
  const [wx, wy] = s2w(sx, sy);
  if (UI.place) {
    const s = BT[UI.place.type].size, tx = Math.floor(wx / TILE - s / 2 + 0.5), ty = Math.floor(wy / TILE - s / 2 + 0.5);
    if (BT[UI.place.type].wall) { // walls: first tap = start, next taps = end, tap end again (or ✓) to build
      if (!UI.place.start) { UI.place.start = [tx, ty]; UI.place.tx = tx; UI.place.ty = ty; $('#placehint').textContent = 'Now tap where the wall ends'; return; }
      if (mouse || (UI.place.tx === tx && UI.place.ty === ty)) { confirmPlace(); return; }
      UI.place.tx = tx; UI.place.ty = ty; $('#placehint').textContent = `${wallTiles().length} segments — tap ✓ or the same spot again`; return;
    }
    if (mouse || (UI.place.tx === tx && UI.place.ty === ty)) { UI.place.tx = tx; UI.place.ty = ty; confirmPlace(); }
    else { UI.place.tx = tx; UI.place.ty = ty; }
    return;
  }
  const hit = pick(sx, sy, mouse ? 4 : 14);
  if (UI.amove) { issueCommand(wx, wy, hit); UI.amove = false; updatePanel(true); return; }
  if (mouse) { // desktop: left click = select; shift-click adds/removes, ctrl-click = all of that type on screen
    if (hit && hit.k === 'u' && hit.owner === 0 && mods.shift) {
      const mine = UI.sel.filter(e => e.k === 'u' && e.owner === 0);
      setSel(UI.selSet.has(hit.id) ? mine.filter(e => e.id !== hit.id) : mine.concat([hit])); return;
    }
    if (hit && hit.k === 'u' && hit.owner === 0 && mods.ctrl) { UI.lastTap = { t: performance.now(), id: hit.id }; selectHit(hit); return; }
    if (hit) selectHit(hit); else if (!mods.shift) setSel([]);
    return;
  }
  const us = myUnits();
  if (hit && hit.k === 'u' && hit.owner === 0 && hit.type === 'worker' && !UI.selSet.has(hit.id) && us.some(u => u.type === 'worker') && (hit.state === 'gather' || hit.state === 'build' || hit.state === 'hunt')) {
    const under = pickScreen(sx, sy, 6, true); // a busy villager in front of a tree/mine: you meant the tree
    if (under && (under.k === 'r' || (under.k === 'b' && under.owner === 0))) { issueCommand(wx, wy, under); return; }
  }
  if (hit && hit.owner === 0) {
    const wantsWork = us.some(u => u.type === 'worker') && hit.k === 'b' && (!hit.built || BT[hit.type].farm || hit.hp < bMaxHp(hit)) && !UI.selSet.has(hit.id);
    const relicDrop = us.some(u => u.relic) && hit.k === 'b' && BT[hit.type].relics;
    const sheep = hit.k === 'u' && isAnimal(hit) && us.some(u => u.type === 'worker');
    const heal = hit.k === 'u' && us.length && us.every(u => UT[u.type].cls === 'monk') && !UI.selSet.has(hit.id) && hit.hp < maxHp(hit);
    if (wantsWork || relicDrop || sheep || heal) { issueCommand(wx, wy, hit); return; }
    selectHit(hit); return;
  }
  if (us.length) { issueCommand(wx, wy, hit); return; }
  if (myBuilding() && BT[myBuilding().type].trains && (!hit || hit.k === 'r')) { issueCommand(wx, wy, hit); return; }
  if (hit) selectHit(hit); else setSel([]);
}
function selectHit(hit) {
  const now = performance.now();
  if (hit.k === 'u' && hit.owner === 0 && UI.lastTap.id === hit.id && now - UI.lastTap.t < 350) {
    // double-tap: all of type on screen
    setSel(G.units.filter(u => { if (u.owner !== 0 || u.type !== hit.type) return false; const [sx, sy] = w2s(u.x, u.y); return sx > 0 && sx < R.w && sy > 0 && sy < R.h; }));
  } else setSel([hit]);
  UI.lastTap = { t: now, id: hit.id };
}

// ---------------------------------------------------------------- placement
function beginPlace(type) {
  const p = plr(0), B = BT[type];
  const why = buildingAvailable(p, type);
  if (why) return toast(why, 'warn');
  if (!canAfford(p, B.cost)) return toast('Not enough ' + RES.find(r => (p.res[r] || 0) < (B.cost[r] || 0)), 'warn');
  const [cx, cy] = s2w(R.w / 2, R.h / 2 - 30);
  UI.place = { type, tx: Math.floor(cx / TILE - B.size / 2 + 0.5), ty: Math.floor(cy / TILE - B.size / 2 + 0.5) };
  if (B.wall) { UI.place.tx = undefined; }
  $('#placebar').hidden = false;
  $('#placehint').textContent = B.wall ? `${B.name}: tap where the wall starts` : `Placing ${B.name}: tap a spot, then ✓ (or tap the same spot again)`;
}
// tiles of a wall line from place.start to (tx,ty): straight / diagonal staircase
function wallTiles() {
  const P = UI.place; if (!P || !P.start || P.tx === undefined) return [];
  let [x, y] = P.start; const out = [[x, y]];
  while ((x !== P.tx || y !== P.ty) && out.length < 40) {
    const dx = Math.sign(P.tx - x), dy = Math.sign(P.ty - y);
    if (dx && dy) { if (Math.abs(P.tx - x) >= Math.abs(P.ty - y)) x += dx; else y += dy; } else { x += dx; y += dy; }
    out.push([x, y]);
  }
  return out;
}
function confirmPlace() {
  if (!UI.place) return;
  if (BT[UI.place.type].wall) {
    const tiles = wallTiles(); if (!tiles.length) { toast('Tap where the wall starts', 'warn'); return; }
    const ws = myUnits().filter(u => u.type === 'worker'); let n = 0, first = null;
    for (const [x, y] of tiles) {
      if (!canPlace(0, UI.place.type, x, y)) continue;
      const b = startBuild(0, UI.place.type, x, y, n ? [] : ws); if (!b) break;
      if (!first) first = b; n++;
    }
    if (!n) { toast('Can\'t build there', 'warn'); return; }
    if (n < tiles.length) toast(`Built ${n} of ${tiles.length} segments`, 'warn');
    marker(tcx(tiles[0][0]), tcx(tiles[0][1]), '#ffd76a');
    UI.place = { type: UI.place.type }; $('#placehint').textContent = 'Tap where the next wall starts'; return;
  }
  const ws = myUnits().filter(u => u.type === 'worker');
  if (!canPlace(0, UI.place.type, UI.place.tx, UI.place.ty)) { toast('Can\'t build there', 'warn'); return; }
  const b = startBuild(0, UI.place.type, UI.place.tx, UI.place.ty, ws);
  if (!b) { toast('Not enough resources', 'warn'); cancelPlace(); return; }
  marker((b.tx + b.size / 2) * TILE, (b.ty + b.size / 2) * TILE, '#ffd76a');
  const type = UI.place.type;
  if ((type === 'house' || type === 'farm') && canAfford(plr(0), BT[type].cost)) { UI.place = { type, tx: UI.place.tx, ty: UI.place.ty }; } // keep placing houses/farms
  else cancelPlace();
}
function cancelPlace() { UI.place = null; $('#placebar').hidden = true; updatePanel(true); }

// ---------------------------------------------------------------- panel
function costHtml(c) { return Object.entries(c).map(([r, v]) => `<i class="${canAfford(plr(0), { [r]: v }) ? '' : 'no'}">${RES_ICON[r]}${v}</i>`).join(''); }
function btn(act, icon, label, cost, dis, extra = '', lv = '') { return `<button class="cmd ${dis ? 'dis' : ''} ${extra}" data-act="${act}" data-tip="${label.replace(/"/g, '&quot;')}">${lv ? `<span class="lv">${lv}</span>` : ''}<span class="ic">${icon}</span><span class="cost">${cost ? costHtml(cost) : ''}</span></button>`; }
function updatePanel(force) {
  if (!G) return;
  const p = plr(0);
  // top bar
  for (const r of RES) $('#r-' + r).textContent = Math.floor(p.res[r]);
  $('#r-pop').textContent = `${p.pop}/${p.popCap}`; $('#r-pop').parentElement.classList.toggle('warn', p.pop >= p.popCap);
  $('#r-era').textContent = ERA_NAMES[p.era];
  const idle = G.units.filter(u => u.owner === 0 && u.type === 'worker' && u.state === 'idle').length;
  $('#idleN').textContent = idle || ''; $('#b-idle').classList.toggle('on', idle > 0);
  $('#clock').textContent = fmtTime(G.time);
  $('#b-bell').classList.toggle('on', !!(G.bell && G.bell[0] !== undefined));
  // commands
  let cmds = '';
  const us = myUnits(), b = myBuilding();
  const sec = t => `<div class="sec">${t}</div>`;
  if (us.length) {
    if (us.some(u => u.type === 'worker')) {
      const eco = ['house', 'mill', 'camp', 'farm', 'market', 'townhall'], mil = ['barracks', 'range', 'stable', 'forge', 'monastery', 'university', 'workshop', 'keep'], def = ['palisade', 'wall', 'gate', 'tower'];
      const bb = t => { const why = buildingAvailable(p, t); if (why && BT[t].era > p.era + 1) return ''; return btn('build:' + t, BT[t].icon, `${BT[t].name} — ${why || BT[t].desc}`, BT[t].cost, why || !canAfford(p, BT[t].cost)); };
      let x;
      cmds += sec('Work — nearest resource');
      for (const r of RES) cmds += btn('job:' + r, RES_ICON[r], `Go gather ${r} at the nearest source`, null, false);
      cmds += btn('work', '⛏️', 'Back to work: resume the last job', null, false);
      if ((x = eco.map(bb).join(''))) cmds += sec('Build: economy') + x;
      if ((x = mil.map(bb).join(''))) cmds += sec('Build: military') + x;
      if ((x = def.map(bb).join(''))) cmds += sec('Build: defense') + x;
      cmds += sec('Orders');
    }
    if (us.some(u => isMil(UT[u.type].cls))) cmds += btn('amove', '⚔️', 'Attack-move: tap a spot; units fight anything on the way', null, false, UI.amove ? 'on' : '');
    if (us.some(u => u.relic)) cmds += btn('relic', '⛪', 'Take the relic to the nearest Monastery', null, false);
    cmds += btn('stop', '✋', 'Stop', null, false);
    cmds += btn('desel', '✖️', 'Deselect', null, false);
  } else if (b && b.built) {
    const B = BT[b.type];
    if (B.trains) {
      cmds += sec('Train');
      for (const base of B.trains) {
        const t = curType(p, base);
        const why = unitAvailable(p, t); if (why === 'Other civ') continue;
        cmds += btn('train:' + t, UT[t].icon, `${UT[t].name} — ${why || UT[t].desc}`, UT[t].cost, why || !canAfford(p, UT[t].cost), '', UT[t].tier ? '★'.repeat(UT[t].tier) : '');
      }
    }
    if (GARRISON[b.type]) {
      const n = garrisonCount(b), ringing = G.bell && G.bell[0] !== undefined;
      cmds += sec(`Shelter ${n}/${GARRISON[b.type]}`);
      if (b.type === 'townhall') cmds += ringing ? btn('clear', '✅', 'All clear: villagers come out and go back to work', null, false, 'on') : btn('bell', '🔔', 'Ring the Town Bell: all villagers run inside the nearest Town Hall, Tower or Keep. Sheltered villagers add arrows.', null, false);
      if (n) cmds += btn('ungarrison', '🚪', 'Release the villagers inside (back to work)', null, false);
    }
    if (B.drop && b.owner === 0) {
      const idleN = G.units.filter(u => u.owner === 0 && u.type === 'worker' && u.state === 'idle').length;
      cmds += sec(`Send idle villager · ${idleN} idle`);
      for (const r of B.drop) { const n = G.units.filter(u => u.owner === 0 && (u.state === 'gather' || u.state === 'hunt') && RES_KIND_TYPE[u.state === 'hunt' ? 'carcass' : u.resKind] === r).length; cmds += btn('assign:' + r, RES_ICON[r], `Send the nearest idle villager to ${r} near this building (${n} on ${r})`, null, !idleN, '', String(n)); }
    }
    if (B.trains && B.trains.includes('worker')) {
      cmds += sec('New villagers go to');
      for (const r of RES) cmds += btn('rallyjob:' + r, RES_ICON[r] + '↪', `New villagers automatically gather ${r}`, null, false, b.rallyJob === r ? 'on' : '');
    }
    let tc = '';
    for (const t of (B.techs || [])) {
      const why = techAvailable(p, t); if (why === 'Done' || why === 'Researched' || why === 'Other civ') continue;
      if (TECH[t].maxEra && p.era < TECH[t].era) continue;
      if (TECH[t].era > p.era + 1) continue;
      tc += btn('tech:' + t, TECH[t].icon, `${TECH[t].name} — ${why || TECH[t].desc}`, TECH[t].cost, why || !canAfford(p, TECH[t].cost), TECH[t].upg ? 'upg' : '');
    }
    if (tc) cmds += sec('Research') + tc;
    if (B.market) {
      cmds += sec('Trade (100 at a time)');
      for (const r of ['food', 'wood', 'stone']) {
        const pr = Math.round(G.market[r]);
        cmds += btn('buy:' + r, RES_ICON[r] + '⬆', `Buy 100 ${r} for ${pr} gold`, { gold: pr }, p.res.gold < pr);
        cmds += btn('sell:' + r, RES_ICON[r] + '⬇', `Sell 100 ${r} for ${Math.floor(pr * (1 - p.up.fee))} gold`, { [r]: 100 }, p.res[r] < 100);
      }
    }
    if (B.trains) cmds += `<span class="hint">Tap map to set rally point</span>`;
    cmds += sec('');
    cmds += btn('delete', '🗑️', 'Demolish this building', null, false, 'danger');
    cmds += btn('desel', '✖️', 'Deselect', null, false);
  } else if (b) {
    cmds += btn('delete', '🗑️', 'Cancel construction (refund 50%)', null, false, 'danger');
    cmds += btn('desel', '✖️', 'Deselect', null, false);
  } else if (UI.sel.length) cmds += btn('desel', '✖️', 'Deselect', null, false);
  if (force || cmds !== UI.cmdHtml) { $('#cmds').innerHTML = cmds; UI.cmdHtml = cmds; }
  const open = UI.sel.length > 0 || !!UI.place;
  const side = $('#side');
  if (side.classList.contains('empty') === open) { side.classList.toggle('empty', !open); document.body.classList.toggle('selp', open); }
  // info
  let info = '';
  if (UI.sel.length === 1) {
    const e = UI.sel[0];
    if (e.k === 'u') {
      const T = UT[e.type], st = attackStats(e), [a, pa] = armorOf(e);
      const own = e.owner === 0 ? '' : e.owner === GAIA ? ' <small class="g">(wild)</small>' : ' <small>(enemy)</small>';
      info = `<div class="ttl">${T.icon} ${T.name}${own}</div>
        <div class="bar"><b style="width:${100 * e.hp / maxHp(e)}%"></b><span>${Math.ceil(e.hp)}/${maxHp(e)}</span></div>
        <div class="stats">${T.cls === 'monk' ? '✚' + T.heal : '⚔️' + st.atk} 🛡️${a}/${pa}${T.proj ? ' 🎯' + uRange(e).toFixed(0) : ''}${e.carry > 0.5 ? ` · ${RES_ICON[e.carryType]}${Math.floor(e.carry)}` : ''}${e.relic ? ' · ✨relic' : ''}</div>
        <div class="sub">${T.cls === 'animal' ? T.desc : stateText(e)}</div>`;
    } else if (e.k === 'b') {
      const B = BT[e.type], mh = bMaxHp(e);
      info = `<div class="ttl">${B.icon} ${B.name}${e.owner !== 0 ? ' <small>(enemy)</small>' : ''}</div>
        <div class="bar"><b style="width:${100 * e.hp / mh}%"></b><span>${Math.ceil(e.hp)}/${mh}</span></div>`;
      if (!e.built) info += `<div class="sub">Under construction ${Math.floor(e.prog * 100)}%</div>`;
      else if (B.farm) info += `<div class="sub">${RES_ICON.food} ${Math.floor(e.amt)} food left</div>`;
      else if (e.owner === 0 && e.queue.length) {
        info += `<div class="queue">` + e.queue.map((q, i) => `<button class="q" data-act="cancel:${i}" data-tip="Tap to cancel">${(UT[q.what] || TECH[q.what]).icon}${i === 0 ? `<b style="width:${100 * e.qt / q.time}%"></b>` : ''}</button>`).join('') + `</div>`;
        if (e.housed) info += `<div class="sub warn">Need more houses!</div>`;
      } else info += `<div class="sub">${B.desc}</div>`;
      if (B.relics && e.built) info += `<div class="sub">✨ Relics: ${e.relics || 0}${e.relics ? ` (+${(e.relics * RELIC_GOLD).toFixed(1)} gold/s)` : ''}</div>`;
    } else if (e.k === 'r') {
      if (e.kind === 'relic') info = `<div class="ttl">✨ Relic</div><div class="sub">A holy relic. Send a monk to carry it to your Monastery for gold.</div>`;
      else {
        const name = { tree: 'Tree', berry: 'Berry Bush', gold: 'Gold Mine', stone: 'Stone Quarry', carcass: 'Carcass' }[e.kind];
        info = `<div class="ttl">${RES_ICON[RES_KIND_TYPE[e.kind]]} ${name}</div><div class="sub">${Math.floor(e.amt)} ${RES_KIND_TYPE[e.kind]} left</div>`;
      }
    }
  } else if (UI.sel.length > 1) {
    const counts = {};
    for (const e of UI.sel) counts[e.type] = (counts[e.type] || 0) + 1;
    info = `<div class="ttl">${UI.sel.length} selected</div><div class="multi">` + Object.entries(counts).map(([t, n]) => `<button class="q" data-act="only:${t}" data-tip="Select only ${UT[t].name}s">${UT[t].icon}<small>${n}</small></button>`).join('') + '</div>';
  } else if (UI.place) {
    info = `<div class="ttl">${BT[UI.place.type].icon} ${BT[UI.place.type].name}</div><div class="sub">${BT[UI.place.type].desc}</div>`;
  }
  if (info !== UI.infoHtml) { $('#info').innerHTML = info; UI.infoHtml = info; }
}
function stateText(u) {
  if (u.owner !== 0) return '';
  switch (u.state) {
    case 'gather': return u.sub === 'drop' ? 'Delivering ' + u.carryType : 'Gathering ' + RES_KIND_TYPE[u.resKind];
    case 'build': return 'Building';
    case 'hunt': return 'Hunting';
    case 'garrison': return 'Taking shelter';
    case 'inside': return 'Sheltering';
    case 'heal': return 'Healing';
    case 'relic': return u.relic ? 'Carrying a relic' : 'Fetching a relic';
    case 'attack': return 'Attacking';
    case 'move': return u.amove ? 'Attack-moving' : 'Moving';
    default: return 'Idle';
  }
}
function fmtTime(t) { const m = Math.floor(t / 60), s = Math.floor(t % 60); return `${m}:${s < 10 ? '0' : ''}${s}`; }
function onCmd(e) {
  const el = e.target.closest('[data-act]'); if (!el) return;
  e.preventDefault(); e.stopPropagation();
  showTip(el);
  const [act, arg] = el.dataset.act.split(':');
  const p = plr(0), b = myBuilding();
  switch (act) {
    case 'build': beginPlace(arg); break;
    case 'train': case 'tech': { const err = queueTrain(b, arg); if (err) toast(err, 'warn'); else if (navigator.vibrate) navigator.vibrate(8); break; }
    case 'cancel': cancelQueue(b, +arg); break;
    case 'buy': case 'sell': { const err = marketTrade(p, arg, act === 'buy'); if (err) toast(err, 'warn'); break; }
    case 'relic': for (const u of myUnits()) if (u.relic) updRelicCmd(u); break;
    case 'job': { let n = 0; for (const u of myUnits()) if (u.type === 'worker' && autoJob(u, arg)) n++; if (!n) toast(`No ${arg} found nearby`, 'warn'); else if (navigator.vibrate) navigator.vibrate(8); break; }
    case 'work': { let n = 0; for (const u of myUnits()) if (backToWork(u)) n++; if (!n) toast('No previous job to return to', 'warn'); break; }
    case 'assign': {
      const [cx, cy] = entCenter(b);
      const idle = G.units.filter(u => u.owner === 0 && u.type === 'worker' && u.state === 'idle').sort((a, c) => dist(a.x, a.y, cx, cy) - dist(c.x, c.y, cx, cy));
      if (!idle.length) { toast('No idle villagers — train more or use the job buttons on a villager', 'warn'); break; }
      if (autoJob(idle[0], arg, [cx, cy])) { toast(`Villager sent to ${arg}`, 'info'); if (navigator.vibrate) navigator.vibrate(8); } else toast(`No ${arg} near here`, 'warn');
      break;
    }
    case 'rallyjob': b.rallyJob = b.rallyJob === arg ? null : arg; if (b.rallyJob) { b.rally = null; b.rallyEnt = 0; } break;
    case 'bell': ringBell(0); toast('🔔 Town Bell! Villagers take shelter', 'alert'); break;
    case 'clear': allClear(0); toast('All clear — back to work', 'info'); break;
    case 'ungarrison': ungarrison(b, true); break;
    case 'stop': for (const u of myUnits()) cmdStop(u); break;
    case 'amove': UI.amove = !UI.amove; break;
    case 'desel': setSel([]); break;
    case 'only': setSel(UI.sel.filter(x => x.type === arg)); break;
    case 'delete':
      if (!b) break;
      if (!b.built) refund(p, Object.fromEntries(Object.entries(BT[b.type].cost).map(([k, v]) => [k, Math.floor(v / 2)])));
      for (let i = b.queue.length - 1; i >= 0; i--) cancelQueue(b, i);
      removeEnt(b); updatePop(); setSel([]); break;
  }
  updatePanel(true);
}
let tipT = 0;
function showTip(el) {
  const tip = $('#tip'); tip.textContent = el.dataset.tip || ''; tip.hidden = !el.dataset.tip;
  clearTimeout(tipT); tipT = setTimeout(() => { tip.hidden = true; }, 2200);
}

// ---------------------------------------------------------------- toasts
function toast(msg, kind = 'info') {
  const box = $('#toasts');
  for (const o of box.children) if (o.dataset.m === msg) { o.dataset.n = (+o.dataset.n || 1) + 1; o.textContent = `${msg} ×${o.dataset.n}`; return; }
  const t = document.createElement('div'); t.className = 'toast ' + kind; t.textContent = msg; t.dataset.m = msg;
  box.appendChild(t);
  while (box.children.length > 4) box.firstChild.remove();
  setTimeout(() => t.classList.add('fade'), 2600); setTimeout(() => t.remove(), 3200);
}

// ---------------------------------------------------------------- top buttons
function idleWorker() {
  const idle = G.units.filter(u => u.owner === 0 && u.type === 'worker' && u.state === 'idle');
  if (!idle.length) return toast('No idle villagers', 'info');
  const u = idle[UI.idleIdx++ % idle.length]; setSel([u]); centerOn(u.x, u.y);
}
function selectArmy() {
  const a = G.units.filter(u => u.owner === 0 && (isMil(UT[u.type].cls) || UT[u.type].cls === 'monk'));
  if (!a.length) return toast('No military units', 'info');
  setSel(a);
}
function toggleBell() {
  if (!G) return;
  if (G.bell && G.bell[0] !== undefined) { allClear(0); toast('All clear — back to work', 'info'); }
  else { ringBell(0); toast('🔔 Town Bell! Villagers take shelter', 'alert'); }
  updatePanel(true);
}
// control groups: Ctrl/Cmd+1-9 saves the selection, Shift+n adds to it, n selects it (twice = jump there)
UI.groups = {};
function controlGroup(n, set, add) {
  const mine = UI.sel.filter(e => e.owner === 0).map(e => e.id);
  if (set || (add && !UI.groups[n])) { UI.groups[n] = mine; toast(mine.length ? `Group ${n} saved (${mine.length})` : `Group ${n} cleared`, 'info'); return; }
  if (add) { UI.groups[n] = [...new Set(UI.groups[n].concat(mine))]; toast(`Group ${n}: ${UI.groups[n].length}`, 'info'); return; }
  const list = (UI.groups[n] || []).map(id => entById.get(id)).filter(e => e && e.owner === 0 && !e.inside);
  if (!list.length) { toast(`Group ${n} is empty — Ctrl+${n} saves the selection`, 'warn'); return; }
  const now = performance.now();
  if (UI.lastGroup && UI.lastGroup.n === n && now - UI.lastGroup.t < 400) { const [x, y] = entCenter(list[0]); centerOn(x, y); }
  UI.lastGroup = { n, t: now };
  setSel(list);
}
function goHome() { const th = G.buildings.find(b => b.owner === 0 && b.type === 'townhall') || G.buildings.find(b => b.owner === 0); if (th) { const [x, y] = entCenter(th); centerOn(x, y); } }

// ---------------------------------------------------------------- menus
function showMenu(id) { for (const m of document.querySelectorAll('.overlay')) m.hidden = m.id !== id; }
function hideMenus() { for (const m of document.querySelectorAll('.overlay')) m.hidden = true; }
const setup = { civ: 'vale', diff: 'normal' };
function buildSetup() {
  $('#civs').innerHTML = Object.entries(CIVS).map(([k, c]) => `<button class="civ ${setup.civ === k ? 'on' : ''}" data-civ="${k}"><b style="color:${c.color}">⚑ ${c.name}</b><small>${c.blurb}</small></button>`).join('');
  $('#diffs').innerHTML = Object.entries(DIFFS).map(([k, d]) => `<button class="pill ${setup.diff === k ? 'on' : ''}" data-diff="${k}">${d.name}</button>`).join('');
  $('#b-continue').hidden = !localStorage.getItem(SAVE_KEY);
}
function startGame(load) {
  if (load) { try { deserialize(localStorage.getItem(SAVE_KEY)); } catch (err) { console.error(err); toast('Save was corrupted', 'warn'); localStorage.removeItem(SAVE_KEY); return; } }
  else newGame({ civ: setup.civ, diff: setup.diff });
  R.terrain = null; buildTerrain();
  UI.sel = []; UI.selSet = new Set(); UI.place = null; $('#placebar').hidden = true;
  R.cam.z = Math.min(1.1, Math.max(0.7, R.h / 480));
  if (!load) goHome(); else if (G.cam) { R.cam.x = G.cam[0]; R.cam.y = G.cam[1]; R.cam.z = G.cam[2]; clampCam(); } else goHome();
  hideMenus(); UI.paused = false;
  document.body.classList.add('ingame');
  tryFullscreen();
  updatePanel(true);
  if (!load) toast(`You lead ${CIVS[plr(0).civ].name}. Build up and destroy the enemy Town Hall!`, 'era');
}
function saveGame() {
  if (!G || G.over) return;
  G.cam = [R.cam.x, R.cam.y, R.cam.z];
  try { localStorage.setItem(SAVE_KEY, serialize()); } catch (e) { console.warn('save failed', e); }
}
function pause() { if (!G || G.over) return; UI.paused = true; saveGame(); $('#speed').textContent = `Speed: ${UI.speed}x`; showMenu('pause'); }
function resume() { UI.paused = false; hideMenus(); }
function endGame() {
  UI.paused = true; localStorage.removeItem(SAVE_KEY);
  const p = plr(0), e = plr(1);
  $('#endTitle').textContent = G.over === 'win' ? '🏆 Victory!' : '💀 Defeat';
  $('#endTitle').className = G.over;
  $('#endStats').innerHTML = `<table><tr><th></th><th>You</th><th>Enemy</th></tr>
    <tr><td>Time</td><td colspan=2>${fmtTime(G.time)}</td></tr>
    <tr><td>Age</td><td>${ERA_NAMES[p.era]}</td><td>${ERA_NAMES[e.era]}</td></tr>
    <tr><td>Resources gathered</td><td>${Math.floor(p.stats.gathered)}</td><td>${Math.floor(e.stats.gathered)}</td></tr>
    <tr><td>Kills</td><td>${p.stats.killed}</td><td>${e.stats.killed}</td></tr>
    <tr><td>Losses</td><td>${p.stats.lost}</td><td>${e.stats.lost}</td></tr></table>`;
  showMenu('end');
}
function tryFullscreen() {
  const d = document.documentElement;
  if (window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches) return;
  if (d.requestFullscreen && !document.fullscreenElement) d.requestFullscreen({ navigationUI: 'hide' }).then(() => screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape').catch(() => {})).catch(() => {});
}

// ---------------------------------------------------------------- main loop
let last = 0, acc = 0, panelT = 0, miniT = 0, saveT = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (!G) { last = now; return; }
  let dt = Math.min(0.25, (now - last) / 1000); last = now;
  if (!UI.paused && !G.over) {
    acc += dt * UI.speed;
    let steps = 0;
    while (acc >= 1 / 30 && steps < 8) { update(1 / 30); acc -= 1 / 30; steps++; }
    if (steps >= 8) acc = 0;
    // keyboard pan
    const k = keys, sp = 700 * dt / R.cam.z;
    if (k.ArrowLeft || k.a) R.cam.x -= sp; if (k.ArrowRight || k.d) R.cam.x += sp; if (k.ArrowUp || k.w) R.cam.y -= sp; if (k.ArrowDown || k.s) R.cam.y += sp;
    if (k.ArrowLeft || k.a || k.ArrowRight || k.d || k.ArrowUp || k.w || k.ArrowDown || k.s) clampCam();
    pruneSel();
    if (G.over) { setTimeout(endGame, 1500); }
    saveT += dt; if (saveT > 30) { saveT = 0; saveGame(); }
  }
  hoverT -= dt; if (hoverT <= 0) { hoverT = 0.12; updateHover(); }
  render(now);
  panelT -= dt; if (panelT <= 0) { panelT = 0.25; updatePanel(false); }
  miniT -= dt; if (miniT <= 0) { miniT = 0.3; renderMini(mini); }
}
const keys = {};
let hoverT = 0;

// ---------------------------------------------------------------- boot
function boot() {
  document.title = GAME_TITLE;
  $('#title').textContent = GAME_TITLE;
  const cv = $('#cv'); initRender(cv); mini = $('#mini');
  const onResize = () => { resize(); setTimeout(resize, 250); };
  window.addEventListener('resize', onResize); window.addEventListener('orientationchange', onResize);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);
  cv.addEventListener('pointerdown', onDown); cv.addEventListener('pointermove', onMove);
  cv.addEventListener('pointerup', onUp); cv.addEventListener('pointercancel', onUp);
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('wheel', e => {
    e.preventDefault(); if (UI.paused) return;
    const [x, y] = cpos(e), k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1, dx = e.deltaX * k, dy = e.deltaY * k;
    const wheelMouse = e.deltaMode !== 0 || (dx === 0 && ((e.wheelDeltaY && e.wheelDeltaY % 120 === 0) || (Number.isInteger(dy) && Math.abs(dy) >= 50)));
    if (e.ctrlKey) zoomAt(x, y, R.cam.z * Math.exp(-dy * 0.012));                 // trackpad pinch (and ctrl+wheel)
    else if (wheelMouse) zoomAt(x, y, R.cam.z * (dy < 0 ? 1.12 : 0.89));           // mouse wheel notch
    else { R.cam.x += dx / R.cam.z; R.cam.y += dy / R.cam.z; clampCam(); }       // two-finger trackpad scroll pans
  }, { passive: false });
  cv.addEventListener('pointerleave', () => { UI.hoverXY = null; UI.hover = null; });
  // minimap tap/drag
  const miniW = e => { const r = mini.getBoundingClientRect(); return miniToWorld((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); };
  const miniJump = e => { const [x, y] = miniW(e); centerOn(x, y); };
  mini.addEventListener('pointerdown', e => { e.preventDefault(); mini.setPointerCapture(e.pointerId); mini._down = true; if (myUnits().length && e.button === 2) return; miniJump(e); });
  mini.addEventListener('pointermove', e => { if (mini._down) miniJump(e); });
  mini.addEventListener('pointerup', () => { mini._down = false; });
  mini.addEventListener('contextmenu', e => { e.preventDefault(); const r = mini.getBoundingClientRect(); void r; const [x, y] = miniW(e); issueCommand(x, y, null); });
  $('#cmds').addEventListener('pointerdown', onCmd); $('#info').addEventListener('pointerdown', onCmd);
  $('#cmds').addEventListener('pointerover', e => { const el = e.target.closest('[data-tip]'); if (el && e.pointerType === 'mouse') showTip(el); });
  $('#b-bell').onclick = toggleBell;
  $('#b-idle').onclick = idleWorker; $('#b-army').onclick = selectArmy; $('#b-home').onclick = goHome;
  $('#b-box').onclick = () => { UI.boxMode = !UI.boxMode; $('#b-box').classList.toggle('on', UI.boxMode); if (UI.boxMode) toast('Drag on the map to box-select', 'info'); };
  $('#b-menu').onclick = pause;
  $('#pl-ok').onclick = confirmPlace; $('#pl-no').onclick = cancelPlace;
  // menus
  buildSetup();
  $('#civs').onclick = e => { const b = e.target.closest('[data-civ]'); if (b) { setup.civ = b.dataset.civ; buildSetup(); } };
  $('#diffs').onclick = e => { const b = e.target.closest('[data-diff]'); if (b) { setup.diff = b.dataset.diff; buildSetup(); } };
  $('#b-start').onclick = () => startGame(false);
  $('#b-continue').onclick = () => startGame(true);
  for (const b of document.querySelectorAll('[data-help]')) b.onclick = () => { UI.helpBack = b.dataset.help; showMenu('help'); };
  $('#b-helpback').onclick = () => showMenu(UI.helpBack || 'main');
  $('#b-resume').onclick = resume;
  $('#speed').onclick = () => { UI.speed = UI.speed === 1 ? 1.5 : UI.speed === 1.5 ? 2 : 1; $('#speed').textContent = `Speed: ${UI.speed}x`; };
  $('#b-quit').onclick = () => { saveGame(); G = null; document.body.classList.remove('ingame'); buildSetup(); showMenu('main'); };
  $('#b-restart').onclick = () => { localStorage.removeItem(SAVE_KEY); startGame(false); };
  $('#b-endmenu').onclick = () => { G = null; document.body.classList.remove('ingame'); buildSetup(); showMenu('main'); };
  document.addEventListener('visibilitychange', () => { if (document.hidden && G && !UI.paused) pause(); else if (document.hidden) saveGame(); });
  window.addEventListener('pagehide', saveGame);
  window.addEventListener('keydown', e => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    keys[e.key.length === 1 ? e.key.toLowerCase() : e.key] = true;
    if (!G || UI.paused) { if (e.key === 'Escape' && G && !G.over) resume(); return; }
    const dm = /^(Digit|Numpad)([1-9])$/.exec(e.code);
    if (dm) { e.preventDefault(); controlGroup(+dm[2], e.ctrlKey || e.metaKey, e.shiftKey); return; }
    if (e.key === '+' || e.key === '=') zoomAt(R.w / 2, R.h / 2, R.cam.z * 1.15);
    if (e.key === '-' || e.key === '_') zoomAt(R.w / 2, R.h / 2, R.cam.z / 1.15);
    if (e.key === ' ') { e.preventDefault(); if (UI.sel.length) { const [x, y] = entCenter(UI.sel[0]); centerOn(x, y); } else if (G.aiState.ping) centerOn(G.aiState.ping.x, G.aiState.ping.y); }
    if (e.key === 'Escape') { if (UI.place) cancelPlace(); else if (UI.sel.length) setSel([]); else pause(); }
    if (e.key === '.') idleWorker();
    if (e.key === 'h' || e.key === 'H') goHome();
    if (e.key === 'b' || e.key === 'B') toggleBell();
    if (e.key === 'Delete') onCmd({ target: { closest: () => ({ dataset: { act: 'delete' } }) }, preventDefault() {}, stopPropagation() {} });
  });
  window.addEventListener('keyup', e => { keys[e.key.length === 1 ? e.key.toLowerCase() : e.key] = false; });
  window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
  listeners.msg.push((m, kind, e) => { if (!G.ready) return; toast(m, kind); if (e && kind === 'alert') { const [x, y] = entCenter(e); G.aiState.ping = { x, y, t: G.time }; if (navigator.vibrate) navigator.vibrate([30, 40, 30]); } });
  listeners.kill.push(e => { if (UI.selSet.has(e.id)) setSel(UI.sel.filter(x => x.id !== e.id)); });
  showMenu('main');
  requestAnimationFrame(frame);
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  if (location.hash === '#autotest') window.__autotest = true;
}
window.addEventListener('DOMContentLoaded', boot);
