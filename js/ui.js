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

function pick(wx, wy, tolPx = 16) {
  const tol = tolPx / R.cam.z;
  let best = null, bd = 1e9;
  for (const u of G.units) {
    if (u.owner !== 0 && !vis[idx(Math.floor(u.x / TILE), Math.floor(u.y / TILE))]) continue;
    const r = UT[u.type].r;
    const d = Math.hypot(u.x - wx, (u.y - 8) - wy) - r;
    if (d < tol && d < bd) { bd = d; best = u; }
  }
  if (best) return best;
  for (const b of G.buildings) {
    if (b.owner !== 0 && !G.explored[idx(b.tx, b.ty)]) continue;
    const x0 = b.tx * TILE, y0 = b.ty * TILE - (b.type === 'tower' ? TILE : 0), s = b.size * TILE;
    if (wx >= x0 - 2 && wx <= x0 + s + 2 && wy >= y0 - 4 && wy <= b.ty * TILE + s + 2) return b;
  }
  const tx = Math.floor(wx / TILE), ty = Math.floor(wy / TILE);
  let rb = null; bd = 1e9;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!inMap(tx + dx, ty + dy)) continue;
    const e = ent(tileEnt[idx(tx + dx, ty + dy)]);
    if (!e || e.k !== 'r' || !G.explored[idx(e.tx, e.ty)]) continue;
    const d = Math.hypot(tcx(e.tx) - wx, tcx(e.ty) - wy);
    if (d < TILE * 0.5 + tol && d < bd) { bd = d; rb = e; }
  }
  return rb;
}

// ---------------------------------------------------------------- commands
function marker(x, y, c) { R.markers.push({ x, y, c, t: performance.now() + 600 }); }
function issueCommand(wx, wy, hit) {
  const us = myUnits();
  const b = myBuilding();
  if (!us.length && b) { // rally point
    if (BT[b.type].trains) {
      b.rally = [wx, wy]; b.rallyEnt = hit && (hit.k === 'r' || (hit.k === 'b' && hit.owner === 0)) ? hit.id : 0;
      marker(wx, wy, '#ffd76a'); toast('Rally point set', 'info');
    }
    return;
  }
  if (!us.length) return;
  if (hit && hit.owner !== undefined && hit.owner !== 0) {
    let n = 0; for (const u of us) if (!(UT[u.type].onlyBuildings && hit.k !== 'b')) { cmdAttack(u, hit); n++; }
    const [cx, cy] = entCenter(hit); marker(cx, cy, '#ff4b3a'); if (!n) toast('Rams can only attack buildings', 'warn'); return;
  }
  if (hit && hit.k === 'r') {
    const ws = us.filter(u => u.type === 'worker'), rest = us.filter(u => u.type !== 'worker');
    for (const w of ws) cmdGather(w, hit);
    if (ws.length) marker(tcx(hit.tx), tcx(hit.ty), '#ffd76a');
    if (rest.length) formationMove(rest, wx, wy);
    return;
  }
  if (hit && hit.k === 'b' && hit.owner === 0) {
    const ws = us.filter(u => u.type === 'worker'), rest = us.filter(u => u.type !== 'worker');
    const [cx, cy] = entCenter(hit);
    if (ws.length) {
      if (!hit.built || hit.hp < BT[hit.type].hp) for (const w of ws) cmdBuild(w, hit);
      else if (BT[hit.type].farm) { for (const w of ws) cmdGather(w, hit); }
      else if (BT[hit.type].drop) { for (const w of ws) { if (w.carry > 0 && BT[hit.type].drop.includes(w.carryType)) { w.state = 'gather'; w.sub = 'drop'; w.dropId = hit.id; pathToEnt(w, hit); if (!w.resKind) w.resKind = w.lastGather || 'tree'; } else formationMove([w], cx, cy); } }
      else formationMove(ws, cx, cy);
      marker(cx, cy, '#ffd76a');
    }
    if (rest.length) formationMove(rest, wx, wy);
    return;
  }
  formationMove(us, wx, wy, UI.amove);
  marker(wx, wy, UI.amove ? '#ff4b3a' : '#6dff8a');
}
function formationMove(us, wx, wy, amove = false) {
  const n = us.length, cols = Math.ceil(Math.sqrt(n)), sp = 20;
  us.forEach((u, i) => {
    const cx = (i % cols) - (cols - 1) / 2, cy = Math.floor(i / cols) - (Math.ceil(n / cols) - 1) / 2;
    cmdMove(u, wx + cx * sp, wy + cy * sp, amove);
  });
}

// ---------------------------------------------------------------- input
const ptrs = new Map();
let gesture = null; // {type:'pan'|'pinch'|'box', ...}
let longTimer = 0;
function onDown(e) {
  if (UI.paused) return;
  R.cv.setPointerCapture(e.pointerId);
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), mouse: e.pointerType === 'mouse', btn: e.button });
  clearTimeout(longTimer);
  if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()];
    gesture = { type: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y), z: R.cam.z, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
    UI.box = null;
    for (const p of ptrs.values()) p.moved = true;
    return;
  }
  gesture = null;
  const p = ptrs.get(e.pointerId);
  if (p.mouse && e.button === 2) { mouseCommand(e.clientX, e.clientY); p.moved = true; return; }
  if (p.mouse && e.button === 1) { gesture = { type: 'pan' }; p.moved = true; return; }
  if (!p.mouse && !UI.place) longTimer = setTimeout(() => { if (!p.moved && ptrs.size === 1) { p.moved = true; gesture = { type: 'box' }; UI.box = { x0: p.sx, y0: p.sy, x1: p.x, y1: p.y }; if (navigator.vibrate) navigator.vibrate(15); } }, 380);
}
function onMove(e) {
  const p = ptrs.get(e.pointerId);
  if (!p) { if (e.pointerType === 'mouse') hoverPlace(e.clientX, e.clientY); return; }
  const dx = e.clientX - p.x, dy = e.clientY - p.y;
  p.x = e.clientX; p.y = e.clientY;
  if (gesture && gesture.type === 'pinch') {
    if (ptrs.size < 2) return;
    const [a, b] = [...ptrs.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    const [wx, wy] = s2w(gesture.cx, gesture.cy);
    R.cam.z = Math.max(0.45, Math.min(2.6, gesture.z * d / gesture.d));
    R.cam.x = wx - cx / R.cam.z; R.cam.y = wy - cy / R.cam.z;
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
  if (gesture && gesture.type === 'box' && UI.box) { finishBox(); gesture = null; return; }
  if (gesture && gesture.type === 'pinch') { if (ptrs.size === 0) gesture = null; return; }
  if (!p.moved && !(gesture && gesture.type === 'pinch')) tap(p.x, p.y, p.mouse);
  if (ptrs.size === 0) gesture = null;
}
function finishBox() {
  const { x0, y0, x1, y1 } = UI.box; UI.box = null;
  const [ax, ay] = s2w(Math.min(x0, x1), Math.min(y0, y1)), [bx, by] = s2w(Math.max(x0, x1), Math.max(y0, y1));
  let list = G.units.filter(u => u.owner === 0 && u.x >= ax && u.x <= bx && u.y - 8 >= ay - 8 && u.y - 8 <= by + 8);
  if (list.some(u => u.type !== 'worker') && list.some(u => u.type === 'worker') && list.filter(u => u.type !== 'worker').length >= list.length / 3) list = list.filter(u => u.type !== 'worker');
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
  issueCommand(wx, wy, pick(wx, wy, 6));
}
function tap(sx, sy, mouse) {
  const [wx, wy] = s2w(sx, sy);
  if (UI.place) {
    const s = BT[UI.place.type].size, tx = Math.floor(wx / TILE - s / 2 + 0.5), ty = Math.floor(wy / TILE - s / 2 + 0.5);
    if (mouse || (UI.place.tx === tx && UI.place.ty === ty)) { UI.place.tx = tx; UI.place.ty = ty; confirmPlace(); }
    else { UI.place.tx = tx; UI.place.ty = ty; }
    return;
  }
  const hit = pick(wx, wy, mouse ? 6 : 16);
  if (UI.amove) { issueCommand(wx, wy, hit); UI.amove = false; updatePanel(true); return; }
  if (mouse) { // desktop: left click = select
    if (hit) selectHit(hit); else setSel([]);
    return;
  }
  const us = myUnits();
  if (hit && hit.owner === 0) {
    const wantsWork = us.some(u => u.type === 'worker') && hit.k === 'b' && (!hit.built || BT[hit.type].farm || hit.hp < BT[hit.type].hp) && !UI.selSet.has(hit.id);
    if (wantsWork) { issueCommand(wx, wy, hit); return; }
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
    const [ax, ay] = s2w(0, 0), [bx, by] = s2w(R.w, R.h);
    setSel(G.units.filter(u => u.owner === 0 && u.type === hit.type && u.x > ax && u.x < bx && u.y > ay && u.y < by));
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
  $('#placebar').hidden = false;
  $('#placehint').textContent = `Placing ${B.name}: tap a spot, then ✓ (or tap the same spot again)`;
}
function confirmPlace() {
  if (!UI.place) return;
  const ws = myUnits().filter(u => u.type === 'worker');
  if (!canPlace(0, UI.place.type, UI.place.tx, UI.place.ty)) { toast('Can\'t build there', 'warn'); return; }
  const b = startBuild(0, UI.place.type, UI.place.tx, UI.place.ty, ws);
  if (!b) { toast('Not enough resources', 'warn'); cancelPlace(); return; }
  marker((b.tx + b.size / 2) * TILE, (b.ty + b.size / 2) * TILE, '#ffd76a');
  const type = UI.place.type;
  if ((type === 'house' || type === 'farm') && canAfford(plr(0), BT[type].cost)) { UI.place = { type, tx: UI.place.tx, ty: UI.place.ty }; } // keep placing houses/farms
  else cancelPlace();
}
function cancelPlace() { UI.place = null; $('#placebar').hidden = true; }

// ---------------------------------------------------------------- panel
function costHtml(c) { return Object.entries(c).map(([r, v]) => `<i class="${canAfford(plr(0), { [r]: v }) ? '' : 'no'}">${RES_ICON[r]}${v}</i>`).join(''); }
function btn(act, icon, label, cost, dis, extra = '') { return `<button class="cmd ${dis ? 'dis' : ''} ${extra}" data-act="${act}" data-tip="${label.replace(/"/g, '&quot;')}"><span class="ic">${icon}</span><span class="cost">${cost ? costHtml(cost) : ''}</span></button>`; }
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
  // commands
  let cmds = '';
  const us = myUnits(), b = myBuilding();
  if (us.length) {
    if (us.some(u => u.type === 'worker')) for (const t of BUILD_MENU) { const why = buildingAvailable(p, t); if (why && BT[t].era > p.era + 1) continue; cmds += btn('build:' + t, BT[t].icon, `${BT[t].name} — ${why || BT[t].desc}`, BT[t].cost, why || !canAfford(p, BT[t].cost)); }
    if (us.some(u => u.type !== 'worker')) cmds += btn('amove', '⚔️', 'Attack-move: tap a spot; units fight anything on the way', null, false, UI.amove ? 'on' : '');
    cmds += btn('stop', '✋', 'Stop', null, false);
    cmds += btn('desel', '✖️', 'Deselect', null, false);
  } else if (b && b.built) {
    const B = BT[b.type];
    for (let t of (B.trains || [])) {
      if (t === '@unique') t = uniqueOf(p);
      const why = unitAvailable(p, t); if (why === 'Other civ') continue;
      cmds += btn('train:' + t, UT[t].icon, `${UT[t].name} — ${why || UT[t].desc}`, UT[t].cost, why || !canAfford(p, UT[t].cost));
    }
    for (const t of (B.techs || [])) {
      const why = techAvailable(p, t); if (why === 'Done' || why === 'Researched') continue;
      if (TECH[t].maxEra && p.era < TECH[t].era) continue;
      cmds += btn('tech:' + t, TECH[t].icon, `${TECH[t].name} — ${why || TECH[t].desc}`, TECH[t].cost, why || !canAfford(p, TECH[t].cost));
    }
    if (B.trains) cmds += `<span class="hint">Tap map to set rally point</span>`;
    cmds += btn('delete', '🗑️', 'Demolish this building', null, false, 'danger');
    cmds += btn('desel', '✖️', 'Deselect', null, false);
  } else if (b) {
    cmds += btn('delete', '🗑️', 'Cancel construction (refund 50%)', null, false, 'danger');
    cmds += btn('desel', '✖️', 'Deselect', null, false);
  } else if (UI.sel.length) cmds += btn('desel', '✖️', 'Deselect', null, false);
  if (force || cmds !== UI.cmdHtml) { $('#cmds').innerHTML = cmds; UI.cmdHtml = cmds; }
  // info
  let info = '';
  if (UI.sel.length === 1) {
    const e = UI.sel[0];
    if (e.k === 'u') {
      const T = UT[e.type], st = attackStats(e), [a, pa] = armorOf(e);
      info = `<div class="ttl">${T.icon} ${T.name}${e.owner !== 0 ? ' <small>(enemy)</small>' : ''}</div>
        <div class="bar"><b style="width:${100 * e.hp / maxHp(e)}%"></b><span>${Math.ceil(e.hp)}/${maxHp(e)}</span></div>
        <div class="stats">⚔️${st.atk} 🛡️${a}/${pa}${T.proj ? ' 🎯' + uRange(e).toFixed(0) : ''}${e.carry > 0.5 ? ` · ${RES_ICON[e.carryType]}${Math.floor(e.carry)}` : ''}</div>
        <div class="sub">${stateText(e)}</div>`;
    } else if (e.k === 'b') {
      const B = BT[e.type];
      info = `<div class="ttl">${B.icon} ${B.name}${e.owner !== 0 ? ' <small>(enemy)</small>' : ''}</div>
        <div class="bar"><b style="width:${100 * e.hp / B.hp}%"></b><span>${Math.ceil(e.hp)}/${B.hp}</span></div>`;
      if (!e.built) info += `<div class="sub">Under construction ${Math.floor(e.prog * 100)}%</div>`;
      else if (B.farm) info += `<div class="sub">${RES_ICON.food} ${Math.floor(e.amt)} food left</div>`;
      else if (e.owner === 0 && e.queue.length) {
        info += `<div class="queue">` + e.queue.map((q, i) => `<button class="q" data-act="cancel:${i}" data-tip="Tap to cancel">${(UT[q.what] || TECH[q.what]).icon}${i === 0 ? `<b style="width:${100 * e.qt / q.time}%"></b>` : ''}</button>`).join('') + `</div>`;
        if (e.housed) info += `<div class="sub warn">Need more houses!</div>`;
      } else info += `<div class="sub">${B.desc}</div>`;
    } else if (e.k === 'r') {
      const name = { tree: 'Tree', berry: 'Berry Bush', gold: 'Gold Mine', stone: 'Stone Quarry' }[e.kind];
      info = `<div class="ttl">${RES_ICON[RES_KIND_TYPE[e.kind]]} ${name}</div><div class="sub">${Math.floor(e.amt)} ${RES_KIND_TYPE[e.kind]} left</div>`;
    }
  } else if (UI.sel.length > 1) {
    const counts = {};
    for (const e of UI.sel) counts[e.type] = (counts[e.type] || 0) + 1;
    info = `<div class="ttl">${UI.sel.length} selected</div><div class="multi">` + Object.entries(counts).map(([t, n]) => `<button class="q" data-act="only:${t}" data-tip="Select only ${UT[t].name}s">${UT[t].icon}<small>${n}</small></button>`).join('') + '</div>';
  } else {
    info = `<div class="ttl">${CIVS[p.civ].name}</div><div class="sub">${ERA_NAMES[p.era]} · ${idle ? idle + ' idle villager' + (idle > 1 ? 's' : '') : 'all villagers busy'}</div><div class="sub dim">Tap a unit to select · drag to pan · pinch to zoom · hold &amp; drag to box-select</div>`;
  }
  if (info !== UI.infoHtml) { $('#info').innerHTML = info; UI.infoHtml = info; }
}
function stateText(u) {
  if (u.owner !== 0) return '';
  switch (u.state) {
    case 'gather': return u.sub === 'drop' ? 'Delivering ' + u.carryType : 'Gathering ' + RES_KIND_TYPE[u.resKind];
    case 'build': return 'Building';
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
  const a = G.units.filter(u => u.owner === 0 && u.type !== 'worker');
  if (!a.length) return toast('No military units', 'info');
  setSel(a);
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
  R.cam.z = Math.min(1.3, Math.max(0.8, R.h / 420));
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
  render(now);
  panelT -= dt; if (panelT <= 0) { panelT = 0.25; updatePanel(false); }
  miniT -= dt; if (miniT <= 0) { miniT = 0.3; renderMini(mini); }
}
const keys = {};

// ---------------------------------------------------------------- boot
function boot() {
  document.title = GAME_TITLE;
  $('#title').textContent = GAME_TITLE;
  const cv = $('#cv'); initRender(cv); mini = $('#mini');
  window.addEventListener('resize', () => { resize(); });
  cv.addEventListener('pointerdown', onDown); cv.addEventListener('pointermove', onMove);
  cv.addEventListener('pointerup', onUp); cv.addEventListener('pointercancel', onUp);
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('wheel', e => { e.preventDefault(); const [wx, wy] = s2w(e.clientX, e.clientY); R.cam.z = Math.max(0.45, Math.min(2.6, R.cam.z * (e.deltaY < 0 ? 1.12 : 0.89))); R.cam.x = wx - e.clientX / R.cam.z; R.cam.y = wy - e.clientY / R.cam.z; clampCam(); }, { passive: false });
  // minimap tap/drag
  const miniJump = e => { const r = mini.getBoundingClientRect(); centerOn((e.clientX - r.left) / r.width * MAP_W * TILE, (e.clientY - r.top) / r.height * MAP_H * TILE); };
  mini.addEventListener('pointerdown', e => { e.preventDefault(); mini.setPointerCapture(e.pointerId); mini._down = true; if (myUnits().length && e.button === 2) return; miniJump(e); });
  mini.addEventListener('pointermove', e => { if (mini._down) miniJump(e); });
  mini.addEventListener('pointerup', () => { mini._down = false; });
  mini.addEventListener('contextmenu', e => { e.preventDefault(); const r = mini.getBoundingClientRect(); issueCommand((e.clientX - r.left) / r.width * MAP_W * TILE, (e.clientY - r.top) / r.height * MAP_H * TILE, null); });
  $('#cmds').addEventListener('pointerdown', onCmd); $('#info').addEventListener('pointerdown', onCmd);
  $('#cmds').addEventListener('pointerover', e => { const el = e.target.closest('[data-tip]'); if (el && e.pointerType === 'mouse') showTip(el); });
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
    keys[e.key] = true;
    if (!G || UI.paused) { if (e.key === 'Escape' && G && !G.over) resume(); return; }
    if (e.key === 'Escape') { if (UI.place) cancelPlace(); else if (UI.sel.length) setSel([]); else pause(); }
    if (e.key === '.') idleWorker();
    if (e.key === 'h' || e.key === 'H') goHome();
    if (e.key === 'Delete') onCmd({ target: { closest: () => ({ dataset: { act: 'delete' } }) }, preventDefault() {}, stopPropagation() {} });
  });
  window.addEventListener('keyup', e => { keys[e.key] = false; });
  listeners.msg.push((m, kind, e) => { if (!G.ready) return; toast(m, kind); if (e && kind === 'alert') { const [x, y] = entCenter(e); G.aiState.ping = { x, y, t: G.time }; if (navigator.vibrate) navigator.vibrate([30, 40, 30]); } });
  listeners.kill.push(e => { if (UI.selSet.has(e.id)) setSel(UI.sel.filter(x => x.id !== e.id)); });
  showMenu('main');
  requestAnimationFrame(frame);
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  if (location.hash === '#autotest') window.__autotest = true;
}
window.addEventListener('DOMContentLoaded', boot);
