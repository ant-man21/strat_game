'use strict';
// =====================================================================
//  AI — economy, build order, army, attack waves
// =====================================================================
function aiUpdate(dt) {
  for (const p of G.players) {
    if (!p.ai || p.defeated) continue;
    const st = G.aiState[p.id] || (G.aiState[p.id] = { t: Math.random(), lastWave: -999, attacking: false, waveN: 0 });
    st.t -= dt;
    if (st.t <= 0) { st.t = 1; aiThink(p, st); }
  }
}

function aiSpot(p, type, ax, ay, opts = {}) {
  const B = BT[type], s = B.size, margin = B.farm ? 0 : 1;
  for (let r = opts.minR || 0; r < 22; r++) {
    const cands = [];
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const tx = Math.round(ax - s / 2 + dx), ty = Math.round(ay - s / 2 + dy);
      if (!canPlace(p.id, type, tx, ty, true)) continue;
      let ok = true;
      if (margin) for (let y = ty - 1; y <= ty + s && ok; y++) for (let x = tx - 1; x <= tx + s && ok; x++) {
        if (!inMap(x, y)) { ok = false; break; }
        const e = ent(tileEnt[idx(x, y)]);
        if (e && e.k === 'b' && !(opts.hug && BT[e.type].farm === undefined && false)) ok = false;
      }
      if (ok) cands.push([tx, ty]);
    }
    if (cands.length) return cands[Math.floor(Math.random() * cands.length)];
  }
  return null;
}

function aiThink(p, st) {
  const D = DIFFS[G.diff];
  const mine = G.units.filter(u => u.owner === p.id);
  const blds = G.buildings.filter(b => b.owner === p.id);
  const workers = mine.filter(u => u.type === 'worker');
  const army = mine.filter(u => u.type !== 'worker');
  const th = blds.find(b => b.type === 'townhall' && b.built) || blds.find(b => b.type === 'townhall');
  const home = th ? entCenter(th) : (blds[0] ? entCenter(blds[0]) : (workers[0] ? [workers[0].x, workers[0].y] : null));
  if (!home) return;
  const hx = home[0] / TILE, hy = home[1] / TILE;
  const count = t => blds.filter(b => b.type === t).length;
  const building = t => blds.some(b => b.type === t && !b.built);
  const eraTarget = p.era < 4 ? 'era' + (p.era + 1) : null;
  const ageing = ['era2', 'era3', 'era4'].some(k => p.techs[k] === 1);

  // -------- builders helper
  const pickBuilder = (nx, ny) => {
    let best = null, bd = 1e18;
    for (const w of workers) {
      if (w.state === 'build') continue;
      const pri = w.state === 'idle' ? 0 : (w.resKind === 'tree' ? 1 : 2);
      const d = pri * 1e6 + (w.x - nx * TILE) ** 2 + (w.y - ny * TILE) ** 2;
      if (d < bd) { bd = d; best = w; }
    }
    return best;
  };
  const tryBuild = (type, ax, ay, n = 1, opts) => {
    if (!canAfford(p, BT[type].cost) || buildingAvailable(p, type)) return false;
    const spot = aiSpot(p, type, ax, ay, opts); if (!spot) return false;
    const ws = []; for (let i = 0; i < n; i++) { const w = pickBuilder(spot[0], spot[1]); if (w && !ws.includes(w)) { ws.push(w); w.state = 'build'; } }
    if (!ws.length) return false;
    const b = startBuild(p.id, type, spot[0], spot[1], ws);
    if (!b) { for (const w of ws) cmdStop(w); return false; }
    return true;
  };

  // -------- rebuild town hall
  if (!th && workers.length && canAfford(p, BT.townhall.cost)) { const era = p.era; p.era = Math.max(2, p.era); tryBuild('townhall', hx, hy, 3); p.era = era; }

  // -------- villagers
  if (th && th.built) {
    const qWorkers = th.queue.filter(q => q.what === 'worker').length;
    if (workers.length + qWorkers < D.workers && th.queue.length < 2 && p.pop < p.popCap) queueTrain(th, 'worker');
    if (eraTarget && !ageing && !techAvailable(p, eraTarget)) {
      const need = { era2: 10, era3: 16, era4: 22 }[eraTarget];
      const late = { era2: 0, era3: 0, era4: G.diff === 'easy' ? 1e9 : 1500 }[eraTarget];
      if (workers.length >= Math.min(need, D.workers - 2) && G.time > late && canAfford(p, TECH[eraTarget].cost)) queueTrain(th, eraTarget);
    }
    if (!p.techs.loom && workers.length > 12 && p.res.gold > 120) queueTrain(th, 'loom');
    if (!p.techs.carts && p.era >= 2 && workers.length > 18 && p.res.food > 400 && p.res.wood > 250) queueTrain(th, 'carts');
  }
  const saving = eraTarget && !ageing && workers.length >= 10 && TECH[eraTarget] && !techAvailable(p, eraTarget) ? TECH[eraTarget].cost : null;
  const spare = (cost) => { if (!canAfford(p, cost)) return false; if (!saving) return true; for (const r in cost) if (saving[r] && p.res[r] - cost[r] < saving[r]) return false; return true; };

  // -------- buildings
  const houseRoom = p.popCap - p.pop;
  const prodB = count('barracks') + count('range') + count('stable');
  if (p.popCap < POP_MAX && houseRoom <= 3 + prodB && !building('house')) tryBuild('house', hx + (Math.random() - 0.5) * 10, hy + (Math.random() - 0.5) * 10);
  // mill near berries
  if (!count('mill') && workers.length >= 4) {
    const r = findRes({ x: home[0], y: home[1], owner: p.id, type: 'worker' }, 'berry', 14);
    if (r) tryBuild('mill', r.tx, r.ty, 1); else if (workers.length > 8) tryBuild('mill', hx + 4, hy);
  }
  // storehouses near wood / gold (high priority: saves long walks)
  let needCamp = false;
  if (workers.length >= 4 && !building('camp')) {
    for (const kind of ['tree', 'gold', 'stone']) {
      if (kind === 'stone' && p.era < 2) continue;
      const r = findRes({ x: home[0], y: home[1], owner: p.id, type: 'worker' }, kind, 30);
      if (!r) continue;
      const d = nearestDrop({ x: tcx(r.tx), y: tcx(r.ty), owner: p.id }, RES_KIND_TYPE[kind]);
      const dd = d ? edgeDist({ x: tcx(r.tx), y: tcx(r.ty), type: 'worker' }, d) / TILE : 99;
      if (dd > 5) { if (!tryBuild('camp', r.tx, r.ty, 1)) needCamp = true; break; }
    }
  }
  if (workers.length >= 9 && !count('barracks') && !needCamp) tryBuild('barracks', hx, hy, 1, { minR: 4 });
  if (p.era >= 2) {
    if (!count('range')) tryBuild('range', hx, hy, 1, { minR: 4 });
    else if (!count('stable')) tryBuild('stable', hx, hy, 1, { minR: 4 });
    else if (!count('forge') && workers.length > 16) tryBuild('forge', hx, hy, 1, { minR: 3 });
    else if (count('barracks') + count('range') + count('stable') < (G.diff === 'hard' ? 5 : 4) && workers.length >= D.workers - 2 && spare(BT.range.cost)) tryBuild(Math.random() < 0.5 ? 'range' : 'stable', hx, hy, 1, { minR: 5 });
  }
  if (p.era >= 3) {
    if (!count('workshop') && spare(BT.workshop.cost)) tryBuild('workshop', hx, hy, 1, { minR: 5 });
    if (!count('keep') && G.diff !== 'easy' && p.res.stone >= 650) tryBuild('keep', hx, hy, 3, { minR: 4 });
  }
  // farms when berries run out
  const berriesLeft = G.resources.filter(r => r.kind === 'berry' && Math.hypot(r.tx - hx, r.ty - hy) < 15).length;
  const farms = blds.filter(b => b.type === 'farm').length;
  const wantFood = Math.ceil(workers.length * (p.era === 1 ? 0.5 : 0.4));
  if (count('mill') && berriesLeft < 3 && farms < wantFood && p.res.food < 500 && p.res.wood >= (needCamp ? 160 : 60) && blds.filter(b => b.type === 'farm' && !b.built).length < 2) {
    const anchor = blds.find(b => b.type === 'mill' && b.built) || th;
    if (anchor) { const [ax, ay] = entCenter(anchor); tryBuild('farm', ax / TILE, ay / TILE, 1, { minR: 2 }); }
  }

  // -------- finish abandoned construction
  for (const b of blds) {
    if (b.built) continue;
    if (!workers.some(w => w.state === 'build' && w.tgt === b.id)) { const w = pickBuilder(b.tx, b.ty); if (w) cmdBuild(w, b); }
  }

  // -------- economy assignment
  const ratios = p.era === 1 ? { food: 0.5, wood: 0.45, gold: 0.05, stone: 0 } : p.era === 2 ? { food: 0.4, wood: 0.36, gold: 0.2, stone: 0.04 } : { food: 0.36, wood: 0.3, gold: 0.28, stone: 0.06 };
  { // adapt to stockpiles: starve -> more workers, hoard -> fewer
    let tot = 0;
    for (const r of RES) { const v = p.res[r]; ratios[r] *= v < 80 ? 1.7 : v < 200 ? 1.25 : v > 900 ? 0.35 : v > 500 ? 0.65 : 1; tot += ratios[r]; }
    for (const r of RES) ratios[r] /= tot;
  }
  const cnt = { food: 0, wood: 0, gold: 0, stone: 0 };
  for (const w of workers) if (w.state === 'gather') cnt[RES_KIND_TYPE[w.resKind]]++;
  // rebalance: move a couple of workers from over- to under-staffed resources
  for (let k = 0; k < 2; k++) {
    let over = null, under = null, om = 1.5, um = 1.5;
    for (const r of RES) { const d = cnt[r] - ratios[r] * workers.length; if (d > om) { om = d; over = r; } if (-d > um) { um = -d; under = r; } }
    if (!over || !under) break;
    const w = workers.find(w => w.state === 'gather' && RES_KIND_TYPE[w.resKind] === over && w.sub !== 'drop' && w.carry < 3 && (w.resKind !== 'farm' || p.res.food > 400));
    if (w && w.resKind === 'farm') { const f = ent(w.tgt); if (f) f.farmer = 0; }
    if (!w) break;
    cmdStop(w); cnt[over]--;
  }
  for (const w of workers) {
    if (w.state !== 'idle') continue;
    let bestT = 'wood', bestDef = -1e9;
    for (const r of RES) { const def = ratios[r] * workers.length - cnt[r]; if (def > bestDef) { bestDef = def; bestT = r; } }
    let target = null;
    if (bestT === 'food') target = findRes(w, 'farm', 30) || findRes(w, 'berry', 18);
    else target = findRes(w, { wood: 'tree', gold: 'gold', stone: 'stone' }[bestT], 60);
    if (!target) target = findRes(w, 'tree', 60) || findRes(w, 'gold', 60);
    if (target) { cmdGather(w, target); cnt[bestT]++; }
  }

  // -------- techs
  const forge = blds.find(b => b.type === 'forge' && b.built);
  if (forge && !forge.queue.length) for (const t of ['blades', 'fletch', 'mail']) if (!techAvailable(p, t) && spare(TECH[t].cost)) { queueTrain(forge, t); break; }
  const camp = blds.find(b => b.type === 'camp' && b.built);
  if (camp && !camp.queue.length) for (const t of ['saws', 'picks']) if (!techAvailable(p, t) && spare(TECH[t].cost)) { queueTrain(camp, t); break; }
  const mill = blds.find(b => b.type === 'mill' && b.built);
  if (mill && !mill.queue.length && farms > 4 && !techAvailable(p, 'plough') && spare(TECH.plough.cost)) queueTrain(mill, 'plough');
  const keep = blds.find(b => b.type === 'keep' && b.built);
  if (keep && !techAvailable(p, 'elite') && spare(TECH.elite.cost) && army.length > 10) queueTrain(keep, 'elite');

  // -------- army production (counters what the enemy fields)
  const foe = { inf: 0, arch: 0, cav: 0, siege: 0 };
  for (const u of G.units) if (u.owner !== p.id && foe[UT[u.type].cls] !== undefined) foe[UT[u.type].cls]++;
  const civ = p.civ;
  const prefs = (bt) => {
    const opts = BT[bt].trains.map(t => t === '@unique' ? uniqueOf(p) : t).filter(t => !unitAvailable(p, t));
    if (!opts.length) return null;
    const score = t => {
      const T = UT[t]; let s = 1 + Math.random() * 0.6 + T.era * 0.3;
      if (T.bonus) for (const c in T.bonus) s += (foe[c] || 0) * 0.15;
      if (T.cls === 'cav' && civ === 'steppe') s += 0.6;
      if (T.cls === 'arch' && civ === 'vale') s += 0.6;
      if (t === 'ram') s = army.filter(u => u.type === 'ram').length < 2 ? 1.6 : 0;
      if (t === 'militia' && p.era > 2) s *= 0.3;
      if (t === 'scout' && p.era >= 3) s *= 0.5;
      return s;
    };
    opts.sort((a, b) => score(b) - score(a));
    return opts[0];
  };
  for (const b of blds) {
    if (!b.built || !BT[b.type].trains || b.type === 'townhall' || b.queue.length >= 2) continue;
    const t = prefs(b.type); if (!t) continue;
    if (p.pop + 1 > p.popCap) break;
    if (p.era === 1 && army.length >= 4 && G.time < D.firstAttack * 0.7) continue; // focus economy early
    if (spare(UT[t].cost)) queueTrain(b, t);
  }

  // -------- defense
  const threat = G.units.find(u => u.owner !== p.id && Math.hypot(u.x / TILE - hx, u.y / TILE - hy) < 16);
  if (threat) {
    for (const u of army) if (u.state === 'idle' || (u.state === 'move' && !st.attacking) || (!st.attacking && u.state !== 'attack')) { cmdMove(u, threat.x, threat.y, true); }
    if (!army.length) { // villagers fight back against light raids
      const raiders = G.units.filter(u => u.owner !== p.id && Math.hypot(u.x / TILE - hx, u.y / TILE - hy) < 10).length;
      if (raiders <= 3) for (const w of workers.slice(0, raiders * 3)) if (w.underAttack > 0) cmdAttack(w, threat);
    }
  }

  // -------- attack waves
  const ready = army.filter(u => u.state !== 'attack').length;
  if (!st.attacking && G.time > D.firstAttack && army.length >= D.armyMin + st.waveN * 2 && G.time - st.lastWave > D.wave && !threat) {
    st.attacking = true; st.lastWave = G.time; st.waveN++;
    if (p.id !== 0 || true) emit('msg', st.waveN === 1 ? 'Enemy army spotted marching toward you!' : 'Another enemy attack wave is coming!', 'alert');
  }
  if (st.attacking) {
    const target = aiPickTarget(p, home);
    if (!target || army.length < 3) { st.attacking = false; for (const u of army) cmdMove(u, home[0] + (Math.random() - 0.5) * 128, home[1] + (Math.random() - 0.5) * 128); }
    else {
      const [tx, ty] = entCenter(target);
      for (const u of army) if (u.state === 'idle' || (u.state === 'move' && !u.amove)) {
        if (UT[u.type].onlyBuildings) cmdAttack(u, target); else cmdMove(u, tx + (Math.random() - 0.5) * 64, ty + (Math.random() - 0.5) * 64, true);
      }
    }
  }
  void ready;
}

function aiPickTarget(p, home) {
  let best = null, bd = 1e18;
  for (const b of G.buildings) {
    if (b.owner === p.id || G.players[b.owner].defeated) continue;
    const [cx, cy] = entCenter(b);
    let d = (cx - home[0]) ** 2 + (cy - home[1]) ** 2;
    if (b.type === 'townhall') d *= 0.6;
    if (BT[b.type].farm) d *= 1.3;
    if (d < bd) { bd = d; best = b; }
  }
  if (!best) for (const u of G.units) { if (u.owner === p.id) continue; const d = (u.x - home[0]) ** 2 + (u.y - home[1]) ** 2; if (d < bd) { bd = d; best = u; } }
  return best;
}
