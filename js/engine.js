'use strict';
// =====================================================================
//  ENGINE — state, map, pathfinding, simulation
// =====================================================================
let G = null;                // game state (serializable)
let entById = new Map();     // id -> entity
let tileEnt = null;          // Int32Array: entity id occupying a tile (resource / building)
let blocked = null;          // Uint8Array: 1 = impassable
let vis = null;              // Uint8Array: visible to player 0 now
const listeners = { kill: [], msg: [] };

function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
let rand = Math.random;
const idx = (x, y) => y * MAP_W + x;
const inMap = (x, y) => x >= 0 && y >= 0 && x < MAP_W && y < MAP_H;
const tcx = tx => tx * TILE + TILE / 2;
const ent = id => entById.get(id);
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
function emit(ev, ...a) { for (const f of listeners[ev]) f(...a); }

// ---------------------------------------------------------------- players
function makePlayer(id, civ, ai) {
  const c = CIVS[civ];
  const p = { id, civ, ai, color: PLAYER_COLORS[id], res: { ...START_RES }, era: 1, techs: {}, pop: 0, popCap: 0, defeated: false,
    up: { melee: 0, ranged: 0, rangeBonus: 0, armor: 0, parmor: 0, hpMul: 1, milHpMul: 1, wHp: 0, wArmor: 0, carry: 10, wSpeed: 1, gatherAll: 1,
      gather: { tree: 1, berry: 1, gold: 1, stone: 1, farm: 1 } }, stats: { killed: 0, lost: 0, gathered: 0 } };
  if (c.mods.startBonus) for (const r in c.mods.startBonus) p.res[r] += c.mods.startBonus[r];
  if (c.mods.gather) for (const k in c.mods.gather) p.up.gather[k] *= c.mods.gather[k];
  return p;
}
function applyTech(p, id) {
  const u = p.up;
  p.techs[id] = 2;
  switch (id) {
    case 'era2': p.era = 2; break;
    case 'era3': p.era = 3; break;
    case 'era4': p.era = 4; u.hpMul *= 1.15; u.gatherAll *= 1.15; break;
    case 'loom': u.wHp += 15; u.wArmor += 1; break;
    case 'carts': u.carry *= 1.4; u.wSpeed *= 1.1; break;
    case 'plough': u.gather.farm *= 1.25; break;
    case 'saws': u.gather.tree *= 1.2; break;
    case 'picks': u.gather.gold *= 1.2; u.gather.stone *= 1.2; break;
    case 'blades': u.melee += 1; break;
    case 'fletch': u.ranged += 1; u.rangeBonus += 1; break;
    case 'mail': u.armor += 1; u.parmor += 1; break;
    case 'elite': u.milHpMul *= 1.2; u.melee += 1; u.ranged += 1; break;
  }
  if (G) for (const e of G.units) if (e.owner === p.id) { const m = maxHp(e); if (e.hp > 0) e.hp = Math.min(m, e.hp * (m / (e._lastMax || m))); e._lastMax = m; }
}
const plr = id => G.players[id];
function canAfford(p, cost) { for (const r in cost) if ((p.res[r] || 0) < cost[r]) return false; return true; }
function pay(p, cost) { for (const r in cost) p.res[r] -= cost[r]; }
function refund(p, cost) { for (const r in cost) p.res[r] += cost[r]; }
function uniqueOf(p) { return CIVS[p.civ].unique; }

// ---------------------------------------------------------------- stats
function maxHp(u) {
  const T = UT[u.type], p = plr(u.owner), m = CIVS[p.civ].mods;
  let hp = T.hp * p.up.hpMul;
  if (T.cls === 'worker') hp += p.up.wHp; else hp *= p.up.milHpMul;
  if (T.cls === 'cav' && m.cavHp) hp *= m.cavHp;
  return Math.round(hp);
}
function uSpeed(u) {
  const T = UT[u.type], p = plr(u.owner), m = CIVS[p.civ].mods;
  let s = T.speed;
  if (T.cls === 'worker') s *= p.up.wSpeed;
  if (T.cls === 'cav' && m.cavSpeed) s *= m.cavSpeed;
  return s * TILE;
}
function uRange(u) {
  const T = UT[u.type], p = plr(u.owner);
  if (!T.proj) return T.range;
  return T.range + p.up.rangeBonus + (T.cls === 'arch' && CIVS[p.civ].mods.archRange ? CIVS[p.civ].mods.archRange : 0);
}
function attackStats(e) {
  const p = plr(e.owner);
  if (e.k === 'b') { const B = BT[e.type]; return { atk: B.atk + p.up.ranged, bonus: null, ranged: true }; }
  const T = UT[e.type];
  let atk = T.atk;
  if (T.proj) atk += p.up.ranged; else if (T.cls === 'inf' || T.cls === 'cav') atk += p.up.melee;
  return { atk, bonus: T.bonus || null, ranged: !!T.proj };
}
function armorOf(t) {
  if (t.k === 'b') { const B = BT[t.type]; return [B.armor || 0, B.parmor || 0, 'bld']; }
  const T = UT[t.type], p = plr(t.owner);
  let a = T.armor, pa = T.parmor;
  if (T.cls === 'inf' || T.cls === 'cav') { a += p.up.armor; pa += p.up.parmor; }
  if (T.cls === 'worker') { a += p.up.wArmor; pa += p.up.wArmor; }
  return [a, pa, T.cls];
}
function calcDamage(st, t) {
  const [a, pa, cls] = armorOf(t);
  let d = Math.max(1, st.atk - (st.ranged ? pa : a));
  if (st.bonus && st.bonus[cls]) d += st.bonus[cls];
  return d;
}

// ---------------------------------------------------------------- entities
function addEnt(e) { e.id = G.nextId++; entById.set(e.id, e); return e; }
function spawnUnit(owner, type, x, y) {
  const u = addEnt({ k: 'u', type, owner, x, y, hp: 1, state: 'idle', path: null, pi: 0, tgt: 0, dest: null, cd: 0,
    carry: 0, carryType: null, resKind: null, sub: null, face: 1, repath: 0, amove: false, scan: Math.random() * 0.5, walk: 0 });
  u.hp = maxHp(u); u._lastMax = u.hp;
  G.units.push(u);
  return u;
}
function addResource(kind, tx, ty, amt) {
  if (!inMap(tx, ty) || tileEnt[idx(tx, ty)] || G.terrain[idx(tx, ty)] === 1) return null;
  const r = addEnt({ k: 'r', kind, tx, ty, amt: amt ?? RES_START[kind], v: Math.floor(rand() * 4) });
  G.resources.push(r);
  tileEnt[idx(tx, ty)] = r.id; blocked[idx(tx, ty)] = 1;
  return r;
}
function placeBuilding(owner, type, tx, ty, complete) {
  const B = BT[type];
  const b = addEnt({ k: 'b', type, owner, tx, ty, size: B.size, hp: complete ? B.hp : 1, built: !!complete, prog: complete ? 1 : 0,
    queue: [], qt: 0, rally: null, cd: 0, amt: B.farm ? FARM_FOOD : 0, farmer: 0 });
  G.buildings.push(b);
  for (let y = ty; y < ty + B.size; y++) for (let x = tx; x < tx + B.size; x++) {
    tileEnt[idx(x, y)] = b.id; if (!B.farm) blocked[idx(x, y)] = 1;
  }
  // push units out of the footprint
  if (!B.farm) for (const u of G.units) {
    const ux = Math.floor(u.x / TILE), uy = Math.floor(u.y / TILE);
    if (ux >= tx && ux < tx + B.size && uy >= ty && uy < ty + B.size) {
      const f = nearestFree(ux, uy); if (f) { u.x = tcx(f[0]); u.y = tcx(f[1]); u.path = null; }
    }
  }
  return b;
}
function freeTiles(e) {
  const s = e.k === 'b' ? e.size : 1;
  for (let y = e.ty; y < e.ty + s; y++) for (let x = e.tx; x < e.tx + s; x++) {
    const i = idx(x, y); if (tileEnt[i] === e.id) { tileEnt[i] = 0; blocked[i] = G.terrain[i] === 1 ? 1 : 0; }
  }
}
function removeEnt(e) {
  if (!entById.has(e.id)) return;
  entById.delete(e.id);
  if (e.k === 'u') { G.units.splice(G.units.indexOf(e), 1); }
  else if (e.k === 'b') { freeTiles(e); G.buildings.splice(G.buildings.indexOf(e), 1); if (G.ready) G.fx.push({ t: 'rubble', x: (e.tx + e.size / 2) * TILE, y: (e.ty + e.size / 2) * TILE, s: e.size, life: 6 }); }
  else if (e.k === 'r') { freeTiles(e); G.resources.splice(G.resources.indexOf(e), 1); G.terrainDirty = true; }
  emit('kill', e);
}
function canPlace(owner, type, tx, ty, ignoreFog) {
  const B = BT[type];
  if (tx < 0 || ty < 0 || tx + B.size > MAP_W || ty + B.size > MAP_H) return false;
  for (let y = ty; y < ty + B.size; y++) for (let x = tx; x < tx + B.size; x++) {
    const i = idx(x, y);
    if (blocked[i] || tileEnt[i] || G.terrain[i] === 1) return false;
    if (!ignoreFog && owner === 0 && !G.explored[i]) return false;
  }
  return true;
}
function hasBuilding(owner, type, built = true) { return G.buildings.some(b => b.owner === owner && b.type === type && (!built || b.built)); }
function buildingAvailable(p, type) {
  const B = BT[type];
  if (p.era < B.era) return `Requires ${ERA_NAMES[B.era]}`;
  if (B.needs && !hasBuilding(p.id, B.needs)) return `Requires ${BT[B.needs].name}`;
  return null;
}
function unitAvailable(p, type) {
  const T = UT[type];
  if (p.era < T.era) return `Requires ${ERA_NAMES[T.era]}`;
  if (T.civ && T.civ !== p.civ) return 'Other civ';
  return null;
}
function techAvailable(p, id) {
  const t = TECH[id];
  if (p.techs[id]) return p.techs[id] === 2 ? 'Researched' : 'Researching';
  if (t.maxEra && p.era > t.maxEra) return 'Done';
  if (p.era < t.era) return `Requires ${ERA_NAMES[t.era]}`;
  if (t.maxEra) { // age-ups: one at a time
    for (const k of ['era2', 'era3', 'era4']) if (p.techs[k] === 1) return 'Researching';
  }
  return null;
}

// ---------------------------------------------------------------- map gen
function genMap(seed) {
  rand = mulberry32(seed);
  const N = MAP_W * MAP_H;
  G.terrain = new Array(N).fill(0);
  tileEnt = new Int32Array(N); blocked = new Uint8Array(N);
  // value-noise for forests
  const noise = makeNoise(8);
  const starts = rand() < 0.5 ? [[11, 11], [MAP_W - 14, MAP_H - 14]] : [[11, MAP_H - 14], [MAP_W - 14, 11]];
  G.starts = starts;
  const nearStart = (x, y, d) => starts.some(([sx, sy]) => Math.hypot(x - sx - 1, y - sy - 1) < d);
  // lakes
  for (let l = 0; l < 4; l++) {
    let cx, cy, tries = 0;
    do { cx = 8 + rand() * (MAP_W - 16); cy = 8 + rand() * (MAP_H - 16); } while (nearStart(cx, cy, 20) && ++tries < 50);
    if (tries >= 50) continue;
    const rr = 2.5 + rand() * 3;
    for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
      const d = Math.hypot((x - cx) * 1, (y - cy) * 1.3) + (noise(x * 0.3, y * 0.3) - 0.5) * 3;
      if (d < rr) G.terrain[idx(x, y)] = 1;
    }
  }
  for (let i = 0; i < N; i++) if (G.terrain[i] === 1) blocked[i] = 1;
  // shore sand
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
    if (G.terrain[idx(x, y)] !== 0) continue;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (inMap(x + dx, y + dy) && G.terrain[idx(x + dx, y + dy)] === 1) G.terrain[idx(x, y)] = 2;
  }
  // forests
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
    if (nearStart(x, y, 8)) continue;
    const edge = Math.min(x, y, MAP_W - 1 - x, MAP_H - 1 - y);
    const n = noise(x * 0.12, y * 0.12) + (edge < 3 ? 0.35 : 0);
    if (n > 0.68 && G.terrain[idx(x, y)] === 0) addResource('tree', x, y);
  }
  // per-player start kit
  const clusters = [];
  for (const [sx, sy] of starts) {
    // clear around TC
    for (let y = sy - 6; y <= sy + 8; y++) for (let x = sx - 6; x <= sx + 8; x++) if (inMap(x, y)) { const e = ent(tileEnt[idx(x, y)]); if (e && e.k === 'r') removeEnt(e); }
    const ang = rand() * Math.PI * 2;
    const at = (a, d) => [Math.round(sx + 1 + Math.cos(ang + a) * d), Math.round(sy + 1 + Math.sin(ang + a) * d)];
    clusters.push(['berry', ...at(0, 6), 6]);
    clusters.push(['gold', ...at(1.6, 8), 6]);
    clusters.push(['stone', ...at(3.0, 8), 5]);
    clusters.push(['gold', ...at(4.2, 15), 5]);
    // home forest
    const [fx, fy] = at(4.6, 9);
    for (let y = fy - 3; y <= fy + 3; y++) for (let x = fx - 4; x <= fx + 4; x++) if (Math.hypot(x - fx, (y - fy) * 1.4) < 4 + rand()) addResource('tree', x, y);
  }
  // neutral middle resources
  for (let i = 0; i < 4; i++) {
    let x, y, tries = 0;
    do { x = 6 + Math.floor(rand() * (MAP_W - 12)); y = 6 + Math.floor(rand() * (MAP_H - 12)); } while (nearStart(x, y, 18) && ++tries < 60);
    clusters.push([i % 2 ? 'stone' : 'gold', x, y, 5]);
  }
  for (let i = 0; i < 3; i++) {
    let x, y, tries = 0;
    do { x = 6 + Math.floor(rand() * (MAP_W - 12)); y = 6 + Math.floor(rand() * (MAP_H - 12)); } while (nearStart(x, y, 16) && ++tries < 60);
    clusters.push(['berry', x, y, 5]);
  }
  for (const [kind, cx, cy, n] of clusters) placeCluster(kind, cx, cy, n);
  G.explored = new Array(N).fill(0);
}
function placeCluster(kind, cx, cy, n) {
  let placed = 0;
  const q = [[cx, cy]], seen = new Set();
  while (q.length && placed < n) {
    const k = Math.floor(rand() * Math.min(q.length, 3));
    const [x, y] = q.splice(k, 1)[0];
    const key = x + ',' + y; if (seen.has(key)) continue; seen.add(key);
    if (!inMap(x, y) || x < 1 || y < 1 || x >= MAP_W - 1 || y >= MAP_H - 1) continue;
    const e = ent(tileEnt[idx(x, y)]); if (e && e.k === 'r' && e.kind === 'tree') removeEnt(e);
    if (addResource(kind, x, y)) placed++;
    q.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
}
function makeNoise(gs) {
  const g = []; for (let i = 0; i < (gs + 2) * (gs + 2) * 4; i++) g.push(rand());
  const W = gs * 4 + 2;
  const v = (x, y) => g[(y % W) * W + (x % W)] ?? 0;
  const sm = t => t * t * (3 - 2 * t);
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = sm(x - xi), yf = sm(y - yi);
    const a = v(xi, yi), b = v(xi + 1, yi), c = v(xi, yi + 1), d = v(xi + 1, yi + 1);
    return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
  };
}

// ---------------------------------------------------------------- new game / save
function newGame(opts) {
  const seed = opts.seed ?? Math.floor(Math.random() * 1e9);
  G = { v: 1, seed, time: 0, nextId: 1, units: [], buildings: [], resources: [], proj: [], fx: [], diff: opts.diff, players: [], over: null, aiState: {} };
  entById = new Map();
  G.players.push(makePlayer(0, opts.civ, !!opts.p0ai));
  G.players.push(makePlayer(1, opts.civ === 'vale' ? 'steppe' : 'vale', true));
  genMap(seed);
  rand = Math.random;
  G.starts.forEach(([sx, sy], pid) => {
    placeBuilding(pid, 'townhall', sx, sy, true);
    for (let i = 0; i < 3; i++) { const f = nearestFree(sx + 1 + (i - 1) * 2, sy + 4); if (f) spawnUnit(pid, 'worker', tcx(f[0]), tcx(f[1])); }
    const f = nearestFree(sx - 2, sy + 1); if (f) spawnUnit(pid, 'scout', tcx(f[0]), tcx(f[1]));
  });
  // AI-only bonus
  const D = DIFFS[G.diff];
  plr(1).up.gatherAll *= D.gather;
  vis = new Uint8Array(MAP_W * MAP_H);
  updatePop(); updateFog();
  G.ready = true;
  G.terrainDirty = true;
}
function serialize() {
  const s = { ...G, tileEnt: undefined, explored: G.explored };
  return JSON.stringify(s);
}
function deserialize(str) {
  const s = JSON.parse(str);
  G = s; entById = new Map();
  const N = MAP_W * MAP_H;
  tileEnt = new Int32Array(N); blocked = new Uint8Array(N); vis = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (G.terrain[i] === 1) blocked[i] = 1;
  for (const r of G.resources) { entById.set(r.id, r); tileEnt[idx(r.tx, r.ty)] = r.id; blocked[idx(r.tx, r.ty)] = 1; }
  for (const b of G.buildings) {
    entById.set(b.id, b);
    for (let y = b.ty; y < b.ty + b.size; y++) for (let x = b.tx; x < b.tx + b.size; x++) { tileEnt[idx(x, y)] = b.id; if (!BT[b.type].farm) blocked[idx(x, y)] = 1; }
  }
  for (const u of G.units) entById.set(u.id, u);
  updatePop(); updateFog();
  G.terrainDirty = true;
}

// ---------------------------------------------------------------- pathfinding (A*)
function nearestFree(x, y, maxR = 12) {
  x = Math.max(0, Math.min(MAP_W - 1, x)); y = Math.max(0, Math.min(MAP_H - 1, y));
  if (!blocked[idx(x, y)]) return [x, y];
  for (let r = 1; r <= maxR; r++) {
    let best = null, bd = 1e9;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const nx = x + dx, ny = y + dy;
      if (inMap(nx, ny) && !blocked[idx(nx, ny)]) { const d = dx * dx + dy * dy; if (d < bd) { bd = d; best = [nx, ny]; } }
    }
    if (best) return best;
  }
  return null;
}
const _g = new Float32Array(MAP_W * MAP_H), _from = new Int32Array(MAP_W * MAP_H), _stamp = new Int32Array(MAP_W * MAP_H), _closed = new Int32Array(MAP_W * MAP_H);
let _st = 0;
const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];
// goal: {x0,y0,x1,y1} rect in tiles (inclusive) — reach tile inside rect (if walkable) or adjacent to it
function findPath(sx, sy, goal, maxExp = 5000) {
  _st++;
  const gx = (goal.x0 + goal.x1) / 2, gy = (goal.y0 + goal.y1) / 2;
  const isGoal = (x, y) => {
    if (goal.inside) return x >= goal.x0 && x <= goal.x1 && y >= goal.y0 && y <= goal.y1;
    return x >= goal.x0 - 1 && x <= goal.x1 + 1 && y >= goal.y0 - 1 && y <= goal.y1 + 1;
  };
  const h = (x, y) => { const dx = Math.max(goal.x0 - x, 0, x - goal.x1), dy = Math.max(goal.y0 - y, 0, y - goal.y1); return Math.max(dx, dy) + 0.414 * Math.min(dx, dy); };
  const heap = []; // [f, i]
  const push = (f, i) => { heap.push([f, i]); let c = heap.length - 1; while (c > 0) { const p = (c - 1) >> 1; if (heap[p][0] <= heap[c][0]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let c = 0; for (;;) { const l = 2 * c + 1, r = l + 1; let m = c; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === c) break; [heap[m], heap[c]] = [heap[c], heap[m]]; c = m; } } return top; };
  const s = idx(sx, sy);
  _stamp[s] = _st; _g[s] = 0; _from[s] = -1; push(h(sx, sy), s);
  let best = s, bestH = h(sx, sy), exp = 0, found = -1;
  while (heap.length) {
    const [, cur] = pop();
    if (_closed[cur] === _st) continue; _closed[cur] = _st;
    const cx = cur % MAP_W, cy = (cur / MAP_W) | 0;
    if (isGoal(cx, cy) && (cur === s || !blocked[cur])) { found = cur; break; }
    const ch = h(cx, cy); if (ch < bestH) { bestH = ch; best = cur; }
    if (++exp > maxExp) break;
    for (const [dx, dy, c] of DIRS) {
      const nx = cx + dx, ny = cy + dy; if (!inMap(nx, ny)) continue;
      const ni = idx(nx, ny); if (blocked[ni]) continue;
      if (dx && dy && (blocked[idx(cx + dx, cy)] || blocked[idx(cx, cy + dy)])) continue;
      const ng = _g[cur] + c;
      if (_stamp[ni] !== _st || ng < _g[ni]) { _stamp[ni] = _st; _g[ni] = ng; _from[ni] = cur; _closed[ni] = 0; push(ng + h(nx, ny) * 1.001, ni); }
    }
  }
  let end = found >= 0 ? found : best;
  const path = [];
  while (end !== -1 && end !== s) { path.push(end); end = _from[end]; }
  path.reverse();
  return { path, ok: found >= 0 };
}
function lineClear(ax, ay, bx, by) {
  const d = dist(ax, ay, bx, by), n = Math.ceil(d / (TILE / 3));
  for (let i = 1; i <= n; i++) { const x = Math.floor((ax + (bx - ax) * i / n) / TILE), y = Math.floor((ay + (by - ay) * i / n) / TILE); if (!inMap(x, y) || blocked[idx(x, y)]) return false; }
  return true;
}
function entRect(e) {
  if (e.k === 'b') return { x0: e.tx, y0: e.ty, x1: e.tx + e.size - 1, y1: e.ty + e.size - 1, inside: !!BT[e.type].farm };
  if (e.k === 'r') return { x0: e.tx, y0: e.ty, x1: e.tx, y1: e.ty };
  const x = Math.floor(e.x / TILE), y = Math.floor(e.y / TILE); return { x0: x, y0: y, x1: x, y1: y, inside: true };
}
function pathTo(u, goal, fx, fy) {
  const sx = Math.floor(u.x / TILE), sy = Math.floor(u.y / TILE);
  const r = findPath(sx, sy, goal);
  u.path = r.path; u.pi = 0; u.final = (fx !== undefined && r.ok) ? [fx, fy] : null;
  u.repath = 0;
  return r.ok;
}
function pathToEnt(u, t) { return pathTo(u, entRect(t)); }
// distance (px) from unit center to target edge
function edgeDist(u, t) {
  if (t.k === 'u') return dist(u.x, u.y, t.x, t.y) - UT[t.type].r;
  const s = t.k === 'b' ? t.size : 1, x0 = t.tx * TILE, y0 = t.ty * TILE, x1 = x0 + s * TILE, y1 = y0 + s * TILE;
  const dx = Math.max(x0 - u.x, 0, u.x - x1), dy = Math.max(y0 - u.y, 0, u.y - y1);
  return Math.hypot(dx, dy);
}
function entCenter(t) { if (t.k === 'u') return [t.x, t.y]; const s = t.k === 'b' ? t.size : 1; return [(t.tx + s / 2) * TILE, (t.ty + s / 2) * TILE]; }
function inReach(u, t, rangeTiles) { return edgeDist(u, t) <= UT[u.type].r + rangeTiles * TILE + (t.k === 'u' ? 4 : TILE * 0.45); }
// follow path; returns true when finished
function stepPath(u, dt) {
  const sp = uSpeed(u) * dt;
  let tx, ty;
  if (u.path && u.pi < u.path.length) {
    const i = u.path[u.pi];
    if (blocked[i]) { u.path = null; return true; } // something was built on our path
    tx = tcx(i % MAP_W); ty = tcx((i / MAP_W) | 0);
    if (u.pi === u.path.length - 1 && u.final) { tx = u.final[0]; ty = u.final[1]; }
  } else if (u.final) { tx = u.final[0]; ty = u.final[1]; }
  else return true;
  const dx = tx - u.x, dy = ty - u.y, d = Math.hypot(dx, dy);
  if (d <= sp + 0.5) {
    u.x = tx; u.y = ty;
    if (u.path && u.pi < u.path.length) u.pi++;
    if (!u.path || u.pi >= u.path.length) { u.final = null; return true; }
  } else { u.x += dx / d * sp; u.y += dy / d * sp; if (Math.abs(dx - dy) > 1) u.face = dx - dy > 0 ? 1 : -1; }
  u.walk += dt;
  return false;
}
function moveDirect(u, x, y, dt) {
  const sp = uSpeed(u) * dt, dx = x - u.x, dy = y - u.y, d = Math.hypot(dx, dy);
  if (d < 0.5) return;
  const k = Math.min(1, sp / d);
  const nx = u.x + dx * k, ny = u.y + dy * k;
  if (!blocked[idx(Math.floor(nx / TILE), Math.floor(ny / TILE))]) { u.x = nx; u.y = ny; }
  if (Math.abs(dx - dy) > 1) u.face = dx - dy > 0 ? 1 : -1;
  u.walk += dt;
}

// ---------------------------------------------------------------- commands
function cmdStop(u) { u.retry = 0; u.state = 'idle'; u.path = null; u.final = null; u.tgt = 0; u.amove = false; }
function cmdMove(u, x, y, amove = false) {
  const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
  if (!inMap(tx, ty)) return;
  u.state = 'move'; u.tgt = 0; u.amove = amove; u.dest = [x, y]; if (!amove || u.state !== 'move') u.retry = u.retry || 0;
  if (blocked[idx(tx, ty)]) pathTo(u, { x0: tx, y0: ty, x1: tx, y1: ty }); else pathTo(u, { x0: tx, y0: ty, x1: tx, y1: ty, inside: true }, x, y);
}
function cmdAttack(u, t) {
  if (UT[u.type].onlyBuildings && t.k !== 'b') return;
  u.state = 'attack'; u.tgt = t.id; u.path = null; u.repath = 0;
}
function cmdGather(u, r) {
  if (u.type !== 'worker') return;
  const kind = r.k === 'r' ? r.kind : 'farm';
  if (kind === 'farm') {
    if (!r.built) return cmdBuild(u, r);
    if (r.farmer && r.farmer !== u.id && ent(r.farmer) && ent(r.farmer).tgt === r.id) { const f = findRes(u, 'farm', 12, r); if (f) r = f; else return; }
    r.farmer = u.id;
  }
  u.retry = 0; u.state = 'gather'; u.resKind = kind; u.tgt = r.id; u.sub = 'go'; pathToEnt(u, r);
}
function cmdBuild(u, b) {
  if (u.type !== 'worker') return;
  u.retry = 0; u.state = 'build'; u.tgt = b.id; pathToEnt(u, b);
}
function cmdDrop(u) {
  const d = nearestDrop(u, u.carryType);
  if (!d) return false;
  u.sub = 'drop'; u.dropId = d.id; pathToEnt(u, d); return true;
}
function nearestDrop(u, type) {
  let best = null, bd = 1e18;
  for (const b of G.buildings) {
    if (b.owner !== u.owner || !b.built) continue;
    const D = BT[b.type].drop; if (!D || !D.includes(type)) continue;
    const [cx, cy] = entCenter(b), d = (cx - u.x) ** 2 + (cy - u.y) ** 2;
    if (d < bd) { bd = d; best = b; }
  }
  return best;
}
function findRes(u, kind, maxTiles, exclude) {
  let best = null, bd = (maxTiles * TILE) ** 2;
  if (kind === 'farm') {
    for (const b of G.buildings) {
      if (b === exclude || b.owner !== u.owner || !BT[b.type].farm || !b.built) continue;
      const f = b.farmer && ent(b.farmer); if (f && f !== u && f.tgt === b.id && f.state === 'gather') continue;
      const [cx, cy] = entCenter(b), d = (cx - u.x) ** 2 + (cy - u.y) ** 2; if (d < bd) { bd = d; best = b; }
    }
    return best;
  }
  for (const r of G.resources) {
    if (r.kind !== kind || r === exclude || r.amt <= 0) continue;
    const d = (tcx(r.tx) - u.x) ** 2 + (tcx(r.ty) - u.y) ** 2;
    if (d < bd) { bd = d; best = r; }
  }
  return best;
}
function startBuild(owner, type, tx, ty, workers) {
  const p = plr(owner), B = BT[type];
  if (buildingAvailable(p, type)) return null;
  if (!canAfford(p, B.cost) || !canPlace(owner, type, tx, ty, owner !== 0)) return null;
  pay(p, B.cost);
  const b = placeBuilding(owner, type, tx, ty, false);
  for (const w of workers) cmdBuild(w, b);
  return b;
}
function queueTrain(b, what) {
  const p = plr(b.owner);
  if (!b.built || b.queue.length >= 5) return 'Queue full';
  let cost, time;
  if (UT[what]) { const r = unitAvailable(p, what); if (r) return r; cost = UT[what].cost; time = UT[what].time; }
  else if (TECH[what]) { const r = techAvailable(p, what); if (r) return r; if (b.queue.some(q => TECH[q.what])) return 'Busy'; cost = TECH[what].cost; time = TECH[what].time; }
  else return 'Unknown';
  if (!canAfford(p, cost)) return 'Not enough ' + RES.find(r => (p.res[r] || 0) < (cost[r] || 0));
  pay(p, cost);
  if (TECH[what]) p.techs[what] = 1;
  b.queue.push({ what, time });
  return null;
}
function cancelQueue(b, i) {
  const q = b.queue[i]; if (!q) return;
  const p = plr(b.owner);
  refund(p, UT[q.what] ? UT[q.what].cost : TECH[q.what].cost);
  if (TECH[q.what]) delete p.techs[q.what];
  b.queue.splice(i, 1); if (i === 0) b.qt = 0;
}

// ---------------------------------------------------------------- damage
function hurt(t, dmg, src) {
  if (!entById.has(t.id)) return;
  t.hp -= dmg;
  t.hit = 0.25;
  if (t.hp <= 0) {
    if (src) plr(src.owner ?? src).stats.killed++;
    plr(t.owner).stats.lost++;
    if (t.k === 'u') G.fx.push({ t: 'corpse', x: t.x, y: t.y, owner: t.owner, type: t.type, face: t.face, life: 8 });
    removeEnt(t);
    return;
  }
  // retaliation
  if (t.k === 'u' && src && src.k === 'u' && entById.has(src.id)) {
    const T = UT[t.type];
    if (T.cls !== 'worker' && (t.state === 'idle' || (t.state === 'move' && t.amove)) && !(T.onlyBuildings)) cmdAttack(t, src);
    if (T.cls === 'worker' && t.state !== 'attack' && UT[src.type].cls !== 'siege') { t.underAttack = 3; }
  }
  if (t.owner === 0 && G.time - (G.lastAlarm || -99) > 12) { G.lastAlarm = G.time; emit('msg', t.k === 'b' ? 'Your building is under attack!' : 'Your units are under attack!', 'alert', t); }
  G.aiState['hurt' + t.owner] = { time: G.time, x: entCenter(t)[0], y: entCenter(t)[1], src: src && src.id };
}
function fire(att, t, fromX, fromY) {
  const st = attackStats(att);
  const [tx, ty] = entCenter(t);
  G.proj.push({ x: fromX, y: fromY, sx: fromX, sy: fromY, tid: t.id, tx, ty, atk: st.atk, bonus: st.bonus, owner: att.owner, srcId: att.id,
    jav: att.type === 'skirm', life: 3 });
}
function doAttack(u, t) {
  const T = UT[u.type];
  u.cd = T.cd; u.atkAnim = 0.3;
  { const [cx, cy] = entCenter(t); u.face = (cx - u.x) - (cy - u.y) > 0 ? 1 : -1; }
  if (T.proj) fire(u, t, u.x, u.y - 8);
  else hurt(t, calcDamage(attackStats(u), t), u);
}

// ---------------------------------------------------------------- scanning
function visibleTo(owner, e) {
  if (owner !== 0) return true; // AI sees all (classic AI omniscience)
  if (e.k === 'u') return !!vis[idx(Math.floor(e.x / TILE), Math.floor(e.y / TILE))];
  const s = e.k === 'b' ? e.size : 1;
  for (let y = e.ty; y < e.ty + s; y++) for (let x = e.tx; x < e.tx + s; x++) if (vis[idx(x, y)]) return true;
  return false;
}
function findEnemy(u, radiusTiles, includeBld) {
  const R = radiusTiles * TILE; let best = null, bd = R * R, bestB = null, bdB = R * R;
  const onlyB = UT[u.type] && UT[u.type].onlyBuildings;
  if (!onlyB) for (const o of G.units) {
    if (o.owner === u.owner) continue;
    const d = (o.x - u.x) ** 2 + (o.y - u.y) ** 2;
    if (d < bd && visibleTo(u.owner, o)) { bd = d; best = o; }
  }
  if (best) return best;
  if (includeBld || onlyB) for (const b of G.buildings) {
    if (b.owner === u.owner) continue;
    const d = edgeDist(u, b) ** 2; if (d < bdB && visibleTo(u.owner, b)) { bdB = d; bestB = b; }
  }
  return bestB;
}

// ---------------------------------------------------------------- unit update
function updUnit(u, dt) {
  const T = UT[u.type];
  if (u.cd > 0) u.cd -= dt;
  if (u.atkAnim > 0) u.atkAnim -= dt;
  if (u.hit > 0) u.hit -= dt;
  if (u.underAttack > 0) u.underAttack -= dt;
  switch (u.state) {
    case 'idle': {
      u.scan -= dt;
      if (u.scan <= 0) {
        u.scan = 0.5;
        if (T.cls !== 'worker' && !T.onlyBuildings) { const e = findEnemy(u, T.los); if (e) { cmdAttack(u, e); u.amove = true; u.dest = [u.x, u.y]; u.returnIdle = true; } }
      }
      break;
    }
    case 'move': {
      if (u.amove) {
        u.scan -= dt;
        if (u.scan <= 0) { u.scan = 0.4; const e = findEnemy(u, Math.max(T.los, uRange(u) + 1), true); if (e) { cmdAttack(u, e); u.amove = true; break; } }
      }
      if (stepPath(u, dt)) {
        const [dx, dy] = u.dest || [u.x, u.y];
        if (u.path === null && dist(u.x, u.y, dx, dy) > TILE * 1.5 && (u.retry = (u.retry || 0) + 1) < 4) cmdMove(u, dx, dy, u.amove);
        else { u.retry = 0; u.state = 'idle'; u.path = null; u.amove = false; }
      }
      break;
    }
    case 'attack': {
      const t = ent(u.tgt);
      if (!t || (t.owner === u.owner) || !visibleTo(u.owner, t)) {
        if (u.amove && u.dest) { if (u.returnIdle) { u.returnIdle = false; cmdMove(u, u.dest[0], u.dest[1], true); u.state = 'move'; } else cmdMove(u, u.dest[0], u.dest[1], true); }
        else cmdStop(u);
        u.scan = 0; break;
      }
      const range = uRange(u);
      if (inReach(u, t, range)) {
        u.path = null;
        if (u.cd <= 0) doAttack(u, t);
      } else {
        // leash: auto-acquired units don't chase forever
        if (u.returnIdle && u.dest && dist(u.x, u.y, u.dest[0], u.dest[1]) > TILE * 10) { u.returnIdle = false; cmdMove(u, u.dest[0], u.dest[1]); break; }
        const [cx, cy] = entCenter(t);
        if (t.k === 'u' && dist(u.x, u.y, cx, cy) < TILE * 3 && lineClear(u.x, u.y, cx, cy)) { moveDirect(u, cx, cy, dt); u.path = null; }
        else {
          u.repath -= dt;
          if (!u.path || u.repath <= 0 || u.pi >= u.path.length) { pathToEnt(u, t); u.repath = t.k === 'u' ? 0.7 : 3; }
          stepPath(u, dt);
        }
        // swap to closer enemy units if we're auto-fighting
        if (u.amove) { u.scan -= dt; if (u.scan <= 0) { u.scan = 0.6; const e = findEnemy(u, range + 1.2); if (e && e !== t && e.k === 'u') u.tgt = e.id; } }
      }
      break;
    }
    case 'build': {
      const b = ent(u.tgt);
      if (!b || b.owner !== u.owner) { cmdStop(u); break; }
      if (b.built && b.hp >= BT[b.type].hp) { afterBuild(u, b); break; }
      if (b.built && inReach(u, b, 0.3)) { u.path = null; u.atkAnim = 0.3 * ((G.time * 3 | 0) % 2); b.hp = Math.min(BT[b.type].hp, b.hp + BT[b.type].hp * dt / (BT[b.type].time * 3)); break; }
      if (inReach(u, b, 0.3)) {
        u.path = null; u.retry = 0; u.atkAnim = 0.3 * ((G.time * 3 | 0) % 2);
        const B = BT[b.type], dp = dt / B.time;
        b.prog = Math.min(1, b.prog + dp); b.hp = Math.min(B.hp, b.hp + B.hp * dp);
        if (b.prog >= 1) { b.built = true; b.hp = Math.max(b.hp, 1); updatePop(); if (b.owner === 0) emit('msg', `${B.name} complete`, 'info'); afterBuild(u, b); }
      } else if (stepPath(u, dt)) { if (!inReach(u, b, 0.3)) { if ((u.retry = (u.retry || 0) + 1) > 3) { u.retry = 0; cmdStop(u); } else pathToEnt(u, b); } }
      break;
    }
    case 'gather': updGather(u, dt); break;
  }
}
function afterBuild(u, b) {
  const B = BT[b.type];
  if (B.farm) { if (!b.farmer || !ent(b.farmer) || ent(b.farmer).tgt !== b.id) { cmdGather(u, b); return; } }
  // help another unfinished building nearby
  for (const o of G.buildings) if (o.owner === u.owner && !o.built && edgeDist(u, o) < TILE * 8) { cmdBuild(u, o); return; }
  if (B.drop) {
    const kinds = B.drop.includes('wood') ? ['tree', 'gold', 'stone'] : ['berry', 'farm'];
    let best = null, bd = 1e18;
    for (const k of kinds) { const r = findRes(u, k, 8); if (r) { const [cx, cy] = entCenter(r), d = dist(cx, cy, u.x, u.y); if (d < bd) { bd = d; best = r; } } }
    if (best) { cmdGather(u, best); return; }
  }
  if (u.lastGather) { const r = findRes(u, u.lastGather, 12); if (r) { cmdGather(u, r); return; } }
  cmdStop(u);
}
function updGather(u, dt) {
  const p = plr(u.owner);
  if (u.sub === 'drop') {
    let d = ent(u.dropId);
    if (!d || d.owner !== u.owner) { if (!cmdDrop(u)) { cmdStop(u); return; } d = ent(u.dropId); }
    if (inReach(u, d, 0.3)) {
      u.retry = 0;
      if (u.carry > 0) { p.res[u.carryType] += u.carry; p.stats.gathered += u.carry; }
      u.carry = 0;
      let r = ent(u.tgt);
      if (!r || (r.k === 'r' && r.amt <= 0)) r = findRes(u, u.resKind, 14);
      if (!r) { cmdStop(u); return; }
      if (u.resKind === 'farm') r.farmer = u.id;
      u.tgt = r.id; u.sub = 'go'; pathToEnt(u, r);
    } else if (stepPath(u, dt) && !inReach(u, d, 0.3)) { u.retry = (u.retry || 0) + 1; if (u.retry > 4) { u.retry = 0; cmdStop(u); } else pathToEnt(u, d); }
    return;
  }
  let r = ent(u.tgt);
  const isFarm = u.resKind === 'farm';
  if (!r || (isFarm && (r.owner !== u.owner || !r.built)) || (!isFarm && r.amt <= 0) || (isFarm && r.farmer && r.farmer !== u.id && ent(r.farmer) && ent(r.farmer).tgt === r.id && ent(r.farmer).state === 'gather')) {
    r = findRes(u, u.resKind, 10, r);
    if (!r) { if (u.carry > 0 && cmdDrop(u)) return; cmdStop(u); return; }
    if (isFarm) r.farmer = u.id;
    u.tgt = r.id; pathToEnt(u, r);
  }
  if (inReach(u, r, isFarm ? -0.2 : 0.3) || (isFarm && edgeDist(u, r) < 1)) {
    u.path = null; u.retry = 0;
    const typ = RES_KIND_TYPE[u.resKind];
    if (u.carryType !== typ && u.carry >= 2 && cmdDrop(u)) return; // deliver what we hold first
    if (u.carryType !== typ) { u.carry = 0; u.carryType = typ; }
    u.lastGather = u.resKind;
    const rate = GATHER_RATE[u.resKind] * p.up.gather[u.resKind] * p.up.gatherAll;
    const amt = Math.min(rate * dt, r.amt);
    r.amt -= amt; u.carry += amt; u.working = 0.2;
    { const [cx, cy] = entCenter(r); u.face = (cx - u.x) - (cy - u.y) > 0 ? 1 : -1; }
    if (r.amt <= 0) {
      if (isFarm) {
        if (p.res.wood >= 60) { p.res.wood -= 60; r.amt = FARM_FOOD; }
        else { removeEnt(r); if (u.owner === 0) emit('msg', 'A farm was exhausted (need 60 wood to re-seed)', 'info'); }
      } else removeEnt(r);
    }
    if (u.carry >= p.up.carry || !entById.has(r.id)) {
      if (u.carry > 0) { u.carry = Math.min(u.carry, p.up.carry); if (!cmdDrop(u)) { cmdStop(u); } }
    }
  } else if (stepPath(u, dt)) {
    if (!(inReach(u, r, isFarm ? -0.2 : 0.3) || (isFarm && edgeDist(u, r) < 1))) {
      u.retry = (u.retry || 0) + 1;
      if (u.retry > 3) { // can't reach — try a different node
        u.retry = 0; const alt = findRes(u, u.resKind, 10, r);
        if (alt) { u.tgt = alt.id; pathToEnt(u, alt); } else cmdStop(u);
      } else pathToEnt(u, r);
    }
  }
}

// ---------------------------------------------------------------- building update
function updBuilding(b, dt) {
  const B = BT[b.type], p = plr(b.owner);
  if (b.hit > 0) b.hit -= dt;
  if (!b.built) return;
  if (b.queue.length) {
    const q = b.queue[0];
    if (UT[q.what] && p.pop >= p.popCap) { b.housed = true; }
    else {
      b.housed = false;
      b.qt += dt;
      if (b.qt >= q.time) {
        b.qt = 0; b.queue.shift();
        if (UT[q.what]) {
          const ex = b.rally ? Math.floor(b.rally[0] / TILE) : b.tx + b.size, ey = b.rally ? Math.floor(b.rally[1] / TILE) : b.ty + b.size;
          let best = null, bd = 1e9;
          for (let y = b.ty - 1; y <= b.ty + b.size; y++) for (let x = b.tx - 1; x <= b.tx + b.size; x++) {
            if (!inMap(x, y) || blocked[idx(x, y)]) continue;
            if (x >= b.tx && x < b.tx + b.size && y >= b.ty && y < b.ty + b.size) continue;
            const d = (x - ex) ** 2 + (y - ey) ** 2; if (d < bd) { bd = d; best = [x, y]; }
          }
          if (!best) best = nearestFree(b.tx + b.size, b.ty + b.size);
          if (best) {
            const u = spawnUnit(b.owner, q.what, tcx(best[0]) + (Math.random() - 0.5) * 8, tcx(best[1]) + (Math.random() - 0.5) * 8);
            updatePop();
            if (b.rally) {
              const re = b.rallyEnt && ent(b.rallyEnt);
              if (re && u.type === 'worker' && (re.k === 'r' || (re.k === 'b' && BT[re.type].farm && re.owner === u.owner))) cmdGather(u, re);
              else if (re && u.type === 'worker' && re.k === 'b' && !re.built && re.owner === u.owner) cmdBuild(u, re);
              else cmdMove(u, b.rally[0], b.rally[1]);
            }
            if (b.owner === 0 && G.ready) emit('msg', `${UT[q.what].name} ready`, 'unit');
          }
        } else {
          applyTech(p, q.what);
          if (b.owner === 0) emit('msg', `${TECH[q.what].name} complete!`, q.what.startsWith('era') ? 'era' : 'info');
          else if (q.what.startsWith('era')) emit('msg', `The enemy has reached the ${ERA_NAMES[p.era]}`, 'alert');
        }
      }
    }
  }
  if (B.atk) {
    if (b.cd > 0) b.cd -= dt;
    if (b.cd <= 0) {
      const [cx, cy] = entCenter(b);
      const R = (B.arange + p.up.rangeBonus) * TILE + b.size * TILE / 2;
      let best = null, bd = R * R;
      for (const o of G.units) { if (o.owner === b.owner) continue; const d = (o.x - cx) ** 2 + (o.y - cy) ** 2; if (d < bd) { bd = d; best = o; } }
      if (best) { b.cd = B.acd; fire(b, best, cx, cy - b.size * TILE * 0.4); }
    }
  }
}

// ---------------------------------------------------------------- separation
function separate() {
  const buckets = new Map();
  for (const u of G.units) { const k = (Math.floor(u.x / TILE)) + (Math.floor(u.y / TILE)) * MAP_W; let a = buckets.get(k); if (!a) buckets.set(k, a = []); a.push(u); }
  for (const u of G.units) {
    const tx = Math.floor(u.x / TILE), ty = Math.floor(u.y / TILE), ru = UT[u.type].r;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const a = buckets.get(tx + dx + (ty + dy) * MAP_W); if (!a) continue;
      for (const o of a) {
        if (o.id <= u.id) continue;
        const rr = (ru + UT[o.type].r) * 0.85, ddx = o.x - u.x, ddy = o.y - u.y, d2 = ddx * ddx + ddy * ddy;
        if (d2 >= rr * rr) continue;
        let d = Math.sqrt(d2); let nx, ny;
        if (d < 0.01) { const a2 = Math.random() * 6.28; nx = Math.cos(a2); ny = Math.sin(a2); d = 0; } else { nx = ddx / d; ny = ddy / d; }
        const push = (rr - d) * 0.5;
        const wu = (u.state === 'idle' || u.working > 0) ? 1 : 0.5, wo = (o.state === 'idle' || o.working > 0) ? 1 : 0.5;
        nudge(u, -nx * push * wu, -ny * push * wu); nudge(o, nx * push * wo, ny * push * wo);
      }
    }
    if (u.working > 0) u.working -= 1 / 30;
  }
}
function nudge(u, dx, dy) {
  const nx = u.x + dx, ny = u.y + dy;
  const tx = Math.floor(nx / TILE), ty = Math.floor(ny / TILE);
  if (inMap(tx, ty) && !blocked[idx(tx, ty)]) { u.x = nx; u.y = ny; }
  else {
    if (inMap(Math.floor(nx / TILE), Math.floor(u.y / TILE)) && !blocked[idx(Math.floor(nx / TILE), Math.floor(u.y / TILE))]) u.x = nx;
    else if (inMap(Math.floor(u.x / TILE), Math.floor(ny / TILE)) && !blocked[idx(Math.floor(u.x / TILE), Math.floor(ny / TILE))]) u.y = ny;
  }
}

// ---------------------------------------------------------------- pop / fog / victory
function updatePop() {
  for (const p of G.players) { p.pop = 0; p.popCap = 0; }
  for (const u of G.units) G.players[u.owner].pop++;
  for (const b of G.buildings) if (b.built && BT[b.type].pop) G.players[b.owner].popCap += BT[b.type].pop;
  for (const p of G.players) p.popCap = Math.min(POP_MAX, p.popCap);
}
function updateFog() {
  vis.fill(0);
  const mark = (cx, cy, r) => {
    const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(MAP_W - 1, Math.ceil(cx + r)), y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(MAP_H - 1, Math.ceil(cy + r));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r * r) { const i = idx(x, y); vis[i] = 1; G.explored[i] = 1; }
  };
  for (const u of G.units) if (u.owner === 0) mark(u.x / TILE, u.y / TILE, UT[u.type].los);
  for (const b of G.buildings) if (b.owner === 0) mark(b.tx + b.size / 2, b.ty + b.size / 2, (BT[b.type].los || 3) + (b.built ? 0 : -1) + b.size / 2);
  if (G.revealAll) { vis.fill(1); G.explored.fill(1); }
}
function checkVictory() {
  for (const p of G.players) {
    if (p.defeated) continue;
    const hasCore = G.buildings.some(b => b.owner === p.id && (b.type === 'townhall' || b.type === 'keep'));
    const hasWorker = G.units.some(u => u.owner === p.id && u.type === 'worker');
    const anyUnit = G.units.some(u => u.owner === p.id);
    const anyBld = G.buildings.some(b => b.owner === p.id && !BT[b.type].farm);
    if ((!hasCore && !hasWorker) || (!anyUnit && !anyBld)) {
      p.defeated = true;
      for (const u of G.units.filter(u => u.owner === p.id)) removeEnt(u);
    }
  }
  if (!G.over) {
    if (G.players[0].defeated) G.over = 'lose';
    else if (G.players.slice(1).every(p => p.defeated)) G.over = 'win';
  }
}

// ---------------------------------------------------------------- tick
let fogT = 0, vicT = 0;
function update(dt) {
  if (!G || G.over) return;
  G.time += dt;
  for (let i = G.units.length - 1; i >= 0; i--) { const u = G.units[i]; if (u) updUnit(u, dt); }
  for (let i = G.buildings.length - 1; i >= 0; i--) { const b = G.buildings[i]; if (b) updBuilding(b, dt); }
  // projectiles
  for (let i = G.proj.length - 1; i >= 0; i--) {
    const pr = G.proj[i]; pr.life -= dt;
    const t = ent(pr.tid);
    if (t) { const c = entCenter(t); pr.tx = c[0]; pr.ty = c[1] - (t.k === 'u' ? 4 : 0); }
    const dx = pr.tx - pr.x, dy = pr.ty - pr.y, d = Math.hypot(dx, dy), sp = 9 * TILE * dt;
    if (d <= sp || pr.life <= 0) {
      if (t && pr.life > 0) { const src = ent(pr.srcId) || { owner: pr.owner }; hurt(t, calcDamage({ atk: pr.atk, bonus: pr.bonus, ranged: true }, t), src.k ? src : null); }
      G.proj.splice(i, 1);
    } else { pr.x += dx / d * sp; pr.y += dy / d * sp; }
  }
  for (let i = G.fx.length - 1; i >= 0; i--) { G.fx[i].life -= dt; if (G.fx[i].life <= 0) G.fx.splice(i, 1); }
  separate();
  fogT -= dt; if (fogT <= 0) { fogT = 0.2; updateFog(); }
  vicT -= dt; if (vicT <= 0) { vicT = 1; updatePop(); checkVictory(); }
  if (typeof aiUpdate === 'function') aiUpdate(dt);
}
