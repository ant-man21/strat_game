'use strict';
// =====================================================================
//  ENGINE — state, map, pathfinding, simulation
// =====================================================================
let G = null;                // game state (serializable)
let entById = new Map();     // id -> entity
let tileEnt = null;          // Int32Array: entity id occupying a tile (resource / building)
let blocked = null;          // Uint8Array: 1 = impassable
let gateOwner = null;        // Uint8Array: owner+1 of a finished gate on this tile
let vis = null;              // Uint8Array: visible to player 0 now
const listeners = { kill: [], msg: [] };

function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
let rand = Math.random;
const idx = (x, y) => y * MAP_W + x;
const inMap = (x, y) => x >= 0 && y >= 0 && x < MAP_W && y < MAP_H;
const tcx = tx => tx * TILE + TILE / 2;
const ent = id => entById.get(id);
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const pass = (i, owner) => !blocked[i] || (owner >= 0 && gateOwner[i] === owner + 1);
const isAnimal = u => u.k === 'u' && UT[u.type].cls === 'animal';
const isMil = cls => cls === 'inf' || cls === 'arch' || cls === 'cav' || cls === 'siege';
function emit(ev, ...a) { for (const f of listeners[ev]) f(...a); }

// ---------------------------------------------------------------- players
function makePlayer(id, civ, ai) {
  const c = CIVS[civ];
  const p = { id, civ, ai, color: PLAYER_COLORS[id], res: { ...START_RES }, era: 1, techs: {}, line: {}, pop: 0, popCap: 0, defeated: false, gaia: id === GAIA,
    up: { atk: { melee: 0, ranged: 0, bld: 0, siege: 0 }, arm: {}, hp: {}, hpAdd: {}, spd: {}, rof: {}, rng: { ranged: 0, bld: 0, siege: 0 },
      gather: { tree: 1, berry: 1, gold: 1, stone: 1, farm: 1, carcass: 1 }, gatherAll: 1, carry: 10, los: 0, build: 1, heal: 1, farm: 0, fee: MARKET_FEE },
    stats: { killed: 0, lost: 0, gathered: 0 } };
  if (c.mods.startBonus) for (const r in c.mods.startBonus) p.res[r] += c.mods.startBonus[r];
  if (c.mods.gather) for (const k in c.mods.gather) p.up.gather[k] *= c.mods.gather[k];
  return p;
}
const plr = id => G.players[id];
function canAfford(p, cost) { for (const r in cost) if ((p.res[r] || 0) < cost[r]) return false; return true; }
function pay(p, cost) { for (const r in cost) p.res[r] -= cost[r]; }
function refund(p, cost) { for (const r in cost) p.res[r] += cost[r]; }
function uniqueOf(p) { return CIVS[p.civ].unique; }
// current upgraded type for a base unit (e.g. militia -> swordsman)
function curType(p, base) { if (base === '@unique') base = uniqueOf(p); return p.line[base] || base; }
function lineOf(type) { for (const k in LINES) if (LINES[k].includes(type)) return k; return null; }

function applyTech(p, id) {
  const t = TECH[id], u = p.up;
  p.techs[id] = 2;
  if (t.toEra) p.era = t.toEra;
  for (const [k, a, b, c] of t.eff) {
    switch (k) {
      case 'atk': u.atk[a] = (u.atk[a] || 0) + b; break;
      case 'arm': { const v = u.arm[a] || (u.arm[a] = [0, 0]); v[0] += b; v[1] += c; break; }
      case 'hp': u.hp[a] = (u.hp[a] || 1) * b; break;
      case 'hpAdd': u.hpAdd[a] = (u.hpAdd[a] || 0) + b; break;
      case 'spd': u.spd[a] = (u.spd[a] || 1) * b; break;
      case 'rof': u.rof[a] = (u.rof[a] || 1) * b; break;
      case 'rng': u.rng[a] = (u.rng[a] || 0) + b; break;
      case 'gather': if (a === 'all') u.gatherAll *= b; else u.gather[a] *= b; break;
      case 'carry': u.carry *= a; break;
      case 'los': u.los += a; break;
      case 'build': u.build *= a; break;
      case 'heal': u.heal *= a; break;
      case 'farm': u.farm += a; break;
      case 'fee': u.fee = Math.max(0.05, u.fee + a); break;
    }
  }
  if (t.upg) { // unit line upgrade: convert existing units
    const ln = lineOf(t.upg); const L = LINES[ln];
    p.line[ln] = t.upg;
    if (G) for (const e of G.units) if (e.owner === p.id && L.includes(e.type) && L.indexOf(e.type) < L.indexOf(t.upg)) { const f = e.hp / maxHp(e); e.type = t.upg; e.hp = Math.max(1, f * maxHp(e)); }
  }
  if (G) {
    for (const e of G.units) if (e.owner === p.id) { const m = maxHp(e); if (e._lastMax && m !== e._lastMax) e.hp = Math.min(m, e.hp * m / e._lastMax); e._lastMax = m; }
    for (const b of G.buildings) if (b.owner === p.id) { const m = bMaxHp(b); if (b._lastMax && m !== b._lastMax && b.built) b.hp = Math.min(m, b.hp * m / b._lastMax); b._lastMax = m; }
  }
}

// ---------------------------------------------------------------- stats
function maxHp(u) {
  const T = UT[u.type];
  if (T.cls === 'animal') return T.hp;
  const p = plr(u.owner), up = p.up, m = CIVS[p.civ].mods;
  let hp = T.hp * (up.hp[T.cls] || 1) * (isMil(T.cls) ? (up.hp.mil || 1) : 1) + (up.hpAdd[T.cls] || 0);
  if (T.cls === 'cav' && m.cavHp) hp *= m.cavHp;
  return Math.round(hp);
}
function bMaxHp(b) { return Math.round(BT[b.type].hp * (plr(b.owner).up.hp.bld || 1)); }
function uSpeed(u) {
  const T = UT[u.type];
  let s = T.speed;
  if (T.cls !== 'animal') { const p = plr(u.owner), m = CIVS[p.civ].mods; s *= (p.up.spd[T.cls] || 1); if (T.cls === 'cav' && m.cavSpeed) s *= m.cavSpeed; }
  s *= TILE;
  return u.gs ? Math.min(s, u.gs) : s;
}
function uRange(u) {
  const T = UT[u.type];
  if (!T.proj || T.cls === 'animal') return T.range;
  const p = plr(u.owner);
  return T.range + (T.cls === 'siege' ? p.up.rng.siege : p.up.rng.ranged) + (T.cls === 'arch' && CIVS[p.civ].mods.archRange ? CIVS[p.civ].mods.archRange : 0);
}
function uCd(u) { const T = UT[u.type]; return T.cls === 'animal' ? T.cd : T.cd * (plr(u.owner).up.rof[T.cls] || 1); }
function attackStats(e) {
  const p = plr(e.owner);
  if (e.k === 'b') { const B = BT[e.type]; return { atk: B.atk + p.up.atk.bld, bonus: null, ranged: true }; }
  const T = UT[e.type];
  let atk = T.atk;
  if (T.cls === 'siege') atk += p.up.atk.siege; else if (T.proj) atk += p.up.atk.ranged; else if (T.cls === 'inf' || T.cls === 'cav') atk += p.up.atk.melee;
  return { atk, bonus: T.bonus || null, ranged: !!T.proj };
}
function armorOf(t) {
  if (t.k === 'b') { const B = BT[t.type], a = plr(t.owner).up.arm.bld || [0, 0]; return [(B.armor || 0) + a[0], (B.parmor || 0) + a[1], 'bld']; }
  const T = UT[t.type];
  if (T.cls === 'animal') return [T.armor, T.parmor, 'animal'];
  const a = plr(t.owner).up.arm[T.cls] || [0, 0];
  return [T.armor + a[0], T.parmor + a[1], T.cls];
}
function calcDamage(st, t) {
  const [a, pa, cls] = armorOf(t);
  let d = Math.max(1, st.atk - (st.ranged ? pa : a));
  if (st.bonus && st.bonus[cls]) d += st.bonus[cls];
  return d;
}
function bldRange(b) { const B = BT[b.type]; return B.arange + plr(b.owner).up.rng.bld; }

// ---------------------------------------------------------------- entities
function addEnt(e) { e.id = G.nextId++; entById.set(e.id, e); return e; }
function spawnUnit(owner, type, x, y) {
  const u = addEnt({ k: 'u', type, owner, x, y, hp: 1, state: 'idle', path: null, pi: 0, tgt: 0, dest: null, cd: 0,
    carry: 0, carryType: null, resKind: null, sub: null, face: 1, repath: 0, amove: false, scan: Math.random() * 0.5, walk: 0, home: [x, y] });
  u.hp = maxHp(u); u._lastMax = u.hp;
  G.units.push(u);
  return u;
}
const NONBLOCK_RES = { carcass: 1, relic: 1 };
function addResource(kind, tx, ty, amt) {
  if (!inMap(tx, ty) || tileEnt[idx(tx, ty)] || G.terrain[idx(tx, ty)] === 1) return null;
  if (NONBLOCK_RES[kind] && blocked[idx(tx, ty)]) return null;
  const r = addEnt({ k: 'r', kind, tx, ty, amt: amt ?? RES_START[kind] ?? 0, v: Math.floor(rand() * 4) });
  G.resources.push(r);
  tileEnt[idx(tx, ty)] = r.id; if (!NONBLOCK_RES[kind]) blocked[idx(tx, ty)] = 1;
  return r;
}
// place a non-blocking resource (carcass/relic) on the nearest suitable tile
function dropResource(kind, x, y, amt) {
  const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
  for (let r = 0; r < 8; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
    const nx = tx + dx, ny = ty + dy;
    if (inMap(nx, ny) && !blocked[idx(nx, ny)] && !tileEnt[idx(nx, ny)]) return addResource(kind, nx, ny, amt);
  }
  return null;
}
function placeBuilding(owner, type, tx, ty, complete) {
  const B = BT[type];
  const b = addEnt({ k: 'b', type, owner, tx, ty, size: B.size, hp: 1, built: !!complete, prog: complete ? 1 : 0,
    queue: [], qt: 0, rally: null, cd: 0, amt: B.farm ? FARM_FOOD + plr(owner).up.farm : 0, farmer: 0, relics: 0 });
  b.hp = complete ? bMaxHp(b) : 1; b._lastMax = bMaxHp(b);
  G.buildings.push(b);
  for (let y = ty; y < ty + B.size; y++) for (let x = tx; x < tx + B.size; x++) {
    tileEnt[idx(x, y)] = b.id; if (!B.farm) blocked[idx(x, y)] = 1;
    if (B.gate && complete) gateOwner[idx(x, y)] = owner + 1;
  }
  if (!B.farm) for (const u of G.units) { // push units out of the footprint
    const ux = Math.floor(u.x / TILE), uy = Math.floor(u.y / TILE);
    if (ux >= tx && ux < tx + B.size && uy >= ty && uy < ty + B.size) { const f = nearestFree(ux, uy); if (f) { u.x = tcx(f[0]); u.y = tcx(f[1]); u.path = null; } }
  }
  return b;
}
function freeTiles(e) {
  const s = e.k === 'b' ? e.size : 1;
  for (let y = e.ty; y < e.ty + s; y++) for (let x = e.tx; x < e.tx + s; x++) {
    const i = idx(x, y); if (tileEnt[i] === e.id) { tileEnt[i] = 0; blocked[i] = G.terrain[i] === 1 ? 1 : 0; gateOwner[i] = 0; }
  }
}
function removeEnt(e) {
  if (!entById.has(e.id)) return;
  entById.delete(e.id);
  if (e.k === 'u') {
    G.units.splice(G.units.indexOf(e), 1);
    if (e.relic) { e.relic = false; dropResource('relic', e.x, e.y); }
  } else if (e.k === 'b') {
    if (GARRISON[e.type]) ungarrison(e, false);
    freeTiles(e); G.buildings.splice(G.buildings.indexOf(e), 1);
    if (G.ready) G.fx.push({ t: 'rubble', x: (e.tx + e.size / 2) * TILE, y: (e.ty + e.size / 2) * TILE, s: e.size, life: 8, burst: 1, bt: e.type, owner: e.owner, tx: e.tx, ty: e.ty });
    for (let i = 0; i < (e.relics || 0); i++) dropResource('relic', (e.tx + e.size / 2) * TILE, (e.ty + e.size + 0.5) * TILE);
  } else if (e.k === 'r') {
    freeTiles(e); G.resources.splice(G.resources.indexOf(e), 1);
    if (e.kind === 'tree' && G.ready) G.fx.push({ t: 'stump', x: tcx(e.tx), y: tcx(e.ty), life: 240 });
  }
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
  if (!B.farm && !B.wall && !B.gate) for (const u of G.units) { // can't drop a building on enemies/animals
    if (u.owner === owner) continue;
    const ux = Math.floor(u.x / TILE), uy = Math.floor(u.y / TILE);
    if (ux >= tx && ux < tx + B.size && uy >= ty && uy < ty + B.size) return false;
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
  if (t.civ && t.civ !== p.civ) return 'Other civ';
  if (p.techs[id]) return p.techs[id] === 2 ? 'Researched' : 'Researching';
  if (t.maxEra && p.era > t.maxEra) return 'Done';
  if (p.era < t.era) return `Requires ${ERA_NAMES[t.era]}`;
  if (t.req && p.techs[t.req] !== 2) return `Requires ${TECH[t.req].name}`;
  if (t.upg) { const ln = lineOf(t.upg), L = LINES[ln]; if (L.indexOf(curType(p, ln)) >= L.indexOf(t.upg)) return 'Researched'; }
  if (t.maxEra) for (const k of ['era2', 'era3', 'era4']) if (p.techs[k] === 1) return 'Researching';
  return null;
}

// ---------------------------------------------------------------- map gen
function genMap(seed) {
  rand = mulberry32(seed);
  const N = MAP_W * MAP_H;
  G.terrain = new Array(N).fill(0);
  tileEnt = new Int32Array(N); blocked = new Uint8Array(N); gateOwner = new Uint8Array(N);
  const noise = makeNoise(8);
  const m = 12, far = MAP_W - 15;
  const starts = rand() < 0.5 ? [[m, m], [far, far]] : [[m, far], [far, m]];
  G.starts = starts;
  const nearStart = (x, y, d) => starts.some(([sx, sy]) => Math.hypot(x - sx - 1, y - sy - 1) < d);
  for (let l = 0; l < 5; l++) { // lakes
    let cx, cy, tries = 0;
    do { cx = 8 + rand() * (MAP_W - 16); cy = 8 + rand() * (MAP_H - 16); } while (nearStart(cx, cy, 20) && ++tries < 60);
    if (tries >= 60) continue;
    const rr = 2.5 + rand() * 3.2;
    for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
      const d = Math.hypot(x - cx, (y - cy) * 1.3) + (noise(x * 0.3, y * 0.3) - 0.5) * 3;
      if (d < rr) G.terrain[idx(x, y)] = 1;
    }
  }
  for (let i = 0; i < N; i++) if (G.terrain[i] === 1) blocked[i] = 1;
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) { // shores
    if (G.terrain[idx(x, y)] !== 0) continue;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (inMap(x + dx, y + dy) && G.terrain[idx(x + dx, y + dy)] === 1) G.terrain[idx(x, y)] = 2;
  }
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) { // forests
    if (nearStart(x, y, 8)) continue;
    const edge = Math.min(x, y, MAP_W - 1 - x, MAP_H - 1 - y);
    const n = noise(x * 0.12, y * 0.12) + (edge < 3 ? 0.35 : 0);
    if (n > 0.68 && G.terrain[idx(x, y)] === 0) addResource('tree', x, y);
  }
  const clusters = [];
  G.homeSpots = [];
  for (const [sx, sy] of starts) {
    for (let y = sy - 6; y <= sy + 8; y++) for (let x = sx - 6; x <= sx + 8; x++) if (inMap(x, y)) { const e = ent(tileEnt[idx(x, y)]); if (e && e.k === 'r') removeEnt(e); }
    const ang = rand() * Math.PI * 2;
    const at = (a, d) => [Math.round(sx + 1 + Math.cos(ang + a) * d), Math.round(sy + 1 + Math.sin(ang + a) * d)];
    G.homeSpots.push({ at });
    clusters.push(['berry', ...at(0, 6), 6]);
    clusters.push(['gold', ...at(1.6, 8), 7]);
    clusters.push(['stone', ...at(3.0, 8), 5]);
    clusters.push(['gold', ...at(4.2, 15), 5]);
    clusters.push(['stone', ...at(5.4, 16), 4]);
    const [fx, fy] = at(4.6, 9);
    for (let y = fy - 3; y <= fy + 3; y++) for (let x = fx - 4; x <= fx + 4; x++) if (Math.hypot(x - fx, (y - fy) * 1.4) < 4 + rand()) addResource('tree', x, y);
  }
  for (let i = 0; i < 5; i++) {
    let x, y, tries = 0;
    do { x = 6 + Math.floor(rand() * (MAP_W - 12)); y = 6 + Math.floor(rand() * (MAP_H - 12)); } while (nearStart(x, y, 18) && ++tries < 60);
    clusters.push([i % 2 ? 'stone' : 'gold', x, y, 6]);
  }
  for (let i = 0; i < 3; i++) {
    let x, y, tries = 0;
    do { x = 6 + Math.floor(rand() * (MAP_W - 12)); y = 6 + Math.floor(rand() * (MAP_H - 12)); } while (nearStart(x, y, 16) && ++tries < 60);
    clusters.push(['berry', x, y, 5]);
  }
  for (const [kind, cx, cy, n] of clusters) placeCluster(kind, cx, cy, n);
  // relics: scattered away from both bases
  let relics = 0, tries = 0;
  while (relics < 5 && tries++ < 400) {
    const x = 4 + Math.floor(rand() * (MAP_W - 8)), y = 4 + Math.floor(rand() * (MAP_H - 8));
    if (nearStart(x, y, 15) || blocked[idx(x, y)] || tileEnt[idx(x, y)]) continue;
    if (G.resources.some(r => r.kind === 'relic' && Math.hypot(r.tx - x, r.ty - y) < 12)) continue;
    if (addResource('relic', x, y, 0)) relics++;
  }
  G.explored = new Array(N).fill(0);
}
function spawnAnimals() {
  const free = (x, y) => inMap(x, y) && !blocked[idx(x, y)];
  const put = (owner, type, x, y) => { const f = nearestFree(Math.round(x), Math.round(y), 4); if (f) return spawnUnit(owner, type, tcx(f[0]) + (rand() - 0.5) * 10, tcx(f[1]) + (rand() - 0.5) * 10); };
  const ring = (sx, sy, r0, r1) => { for (let k = 0; k < 40; k++) { const a = rand() * 6.283, d = r0 + rand() * (r1 - r0), x = sx + Math.cos(a) * d, y = sy + Math.sin(a) * d; if (free(Math.round(x), Math.round(y))) return [x, y]; } return [sx + r0, sy]; };
  G.starts.forEach(([sx, sy], pid) => {
    const cx = sx + 1, cy = sy + 1;
    for (let i = 0; i < 4; i++) { const [x, y] = ring(cx, cy, 3.5, 5); put(pid, 'sheep', x, y); }
    for (let i = 0; i < 2; i++) { const [x, y] = ring(cx, cy, 11, 17); put(GAIA, 'sheep', x, y); put(GAIA, 'sheep', x + 1, y); }
    for (let i = 0; i < 2; i++) { const [x, y] = ring(cx, cy, 12, 18); for (let k = 0; k < 3; k++) put(GAIA, 'deer', x + k * 0.8, y + (k % 2)); }
    { const [x, y] = ring(cx, cy, 9, 13); put(GAIA, 'boar', x, y); }
  });
  for (let i = 0; i < 4; i++) { // wolves away from bases
    let x, y, t = 0; do { x = 6 + rand() * (MAP_W - 12); y = 6 + rand() * (MAP_H - 12); } while ((G.starts.some(([sx, sy]) => Math.hypot(x - sx, y - sy) < 24) || !free(Math.round(x), Math.round(y))) && ++t < 80);
    if (t < 80) { put(GAIA, 'wolf', x, y); put(GAIA, 'wolf', x + 1, y + 0.5); }
  }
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
  G = { v: 2, seed, time: 0, nextId: 1, units: [], buildings: [], resources: [], proj: [], fx: [], diff: opts.diff, players: [], over: null, aiState: {},
    market: { food: 100, wood: 100, stone: 100 } };
  entById = new Map();
  G.players.push(makePlayer(0, opts.civ, !!opts.p0ai));
  G.players.push(makePlayer(1, opts.civ === 'vale' ? 'steppe' : 'vale', true));
  G.players.push(makePlayer(GAIA, 'vale', false));
  genMap(seed);
  G.starts.forEach(([sx, sy], pid) => {
    placeBuilding(pid, 'townhall', sx, sy, true);
    for (let i = 0; i < 3; i++) { const f = nearestFree(sx + 1 + (i - 1) * 2, sy + 4); if (f) spawnUnit(pid, 'worker', tcx(f[0]), tcx(f[1])); }
    const f = nearestFree(sx - 2, sy + 1); if (f) spawnUnit(pid, 'scout', tcx(f[0]), tcx(f[1]));
  });
  spawnAnimals();
  rand = Math.random;
  plr(1).up.gatherAll *= DIFFS[G.diff].gather;
  vis = new Uint8Array(MAP_W * MAP_H);
  updatePop(); updateFog();
  G.ready = true;
}
function serialize() { return JSON.stringify(G); }
function deserialize(str) {
  const s = JSON.parse(str);
  if (!s.v || s.v < 2 || !s.players[GAIA]) throw new Error('old save');
  G = s; entById = new Map();
  const N = MAP_W * MAP_H;
  tileEnt = new Int32Array(N); blocked = new Uint8Array(N); gateOwner = new Uint8Array(N); vis = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (G.terrain[i] === 1) blocked[i] = 1;
  for (const r of G.resources) { entById.set(r.id, r); tileEnt[idx(r.tx, r.ty)] = r.id; if (!NONBLOCK_RES[r.kind]) blocked[idx(r.tx, r.ty)] = 1; }
  for (const b of G.buildings) {
    entById.set(b.id, b);
    for (let y = b.ty; y < b.ty + b.size; y++) for (let x = b.tx; x < b.tx + b.size; x++) { tileEnt[idx(x, y)] = b.id; if (!BT[b.type].farm) blocked[idx(x, y)] = 1; if (BT[b.type].gate && b.built) gateOwner[idx(x, y)] = b.owner + 1; }
  }
  for (const u of G.units) entById.set(u.id, u);
  updatePop(); updateFog();
}

// ---------------------------------------------------------------- pathfinding (A*)
function nearestFree(x, y, maxR = 14) {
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
const NN = MAP_W * MAP_H;
const _g = new Float32Array(NN), _from = new Int32Array(NN), _stamp = new Int32Array(NN), _closed = new Int32Array(NN);
let _st = 0;
const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];
// goal rect in tiles (inclusive): reach a tile inside it (goal.inside) or adjacent to it
function findPath(sx, sy, goal, owner = -1, maxExp = NN) {
  _st++;
  const isGoal = (x, y) => goal.inside ? (x >= goal.x0 && x <= goal.x1 && y >= goal.y0 && y <= goal.y1) : (x >= goal.x0 - 1 && x <= goal.x1 + 1 && y >= goal.y0 - 1 && y <= goal.y1 + 1);
  const h = (x, y) => { const dx = Math.max(goal.x0 - x, 0, x - goal.x1), dy = Math.max(goal.y0 - y, 0, y - goal.y1); return Math.max(dx, dy) + 0.414 * Math.min(dx, dy); };
  const heap = [];
  const push = (f, i) => { heap.push([f, i]); let c = heap.length - 1; while (c > 0) { const p = (c - 1) >> 1; if (heap[p][0] <= heap[c][0]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let c = 0; for (;;) { const l = 2 * c + 1, r = l + 1; let m = c; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === c) break; [heap[m], heap[c]] = [heap[c], heap[m]]; c = m; } } return top; };
  sx = Math.max(0, Math.min(MAP_W - 1, sx)); sy = Math.max(0, Math.min(MAP_H - 1, sy));
  const s = idx(sx, sy);
  _stamp[s] = _st; _g[s] = 0; _from[s] = -1; push(h(sx, sy), s);
  let best = s, bestH = h(sx, sy), exp = 0, found = -1;
  while (heap.length) {
    const [, cur] = pop();
    if (_closed[cur] === _st) continue; _closed[cur] = _st;
    const cx = cur % MAP_W, cy = (cur / MAP_W) | 0;
    if (isGoal(cx, cy) && (cur === s || pass(cur, owner))) { found = cur; break; }
    const ch = h(cx, cy); if (ch < bestH) { bestH = ch; best = cur; }
    if (++exp > maxExp) break;
    for (const [dx, dy, c] of DIRS) {
      const nx = cx + dx, ny = cy + dy; if (!inMap(nx, ny)) continue;
      const ni = idx(nx, ny); if (!pass(ni, owner)) continue;
      if (dx && dy && (!pass(idx(cx + dx, cy), owner) || !pass(idx(cx, cy + dy), owner))) continue;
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
function lineClear(ax, ay, bx, by, owner = -1) {
  const d = dist(ax, ay, bx, by), n = Math.ceil(d / (TILE / 4));
  for (let i = 1; i <= n; i++) {
    const x = Math.floor((ax + (bx - ax) * i / n) / TILE), y = Math.floor((ay + (by - ay) * i / n) / TILE);
    if (!inMap(x, y) || !pass(idx(x, y), owner)) return false;
  }
  return true;
}
function entRect(e) {
  if (e.k === 'b') return { x0: e.tx, y0: e.ty, x1: e.tx + e.size - 1, y1: e.ty + e.size - 1, inside: !!BT[e.type].farm };
  if (e.k === 'r') return { x0: e.tx, y0: e.ty, x1: e.tx, y1: e.ty, inside: !!NONBLOCK_RES[e.kind] };
  const x = Math.floor(e.x / TILE), y = Math.floor(e.y / TILE); return { x0: x, y0: y, x1: x, y1: y, inside: true };
}
function pathTo(u, goal, fx, fy) {
  const r = findPath(Math.floor(u.x / TILE), Math.floor(u.y / TILE), goal, u.owner);
  u.path = r.path; u.pi = 0; u.final = (fx !== undefined && r.ok) ? [fx, fy] : null;
  u.repath = 0;
  return r.ok;
}
function pathToEnt(u, t) { return pathTo(u, entRect(t)); }
function edgeDist(u, t) {
  if (t.k === 'u') return dist(u.x, u.y, t.x, t.y) - UT[t.type].r;
  const s = t.k === 'b' ? t.size : 1, x0 = t.tx * TILE, y0 = t.ty * TILE, x1 = x0 + s * TILE, y1 = y0 + s * TILE;
  return Math.hypot(Math.max(x0 - u.x, 0, u.x - x1), Math.max(y0 - u.y, 0, u.y - y1));
}
function entCenter(t) { if (t.k === 'u') return [t.x, t.y]; const s = t.k === 'b' ? t.size : 1; return [(t.tx + s / 2) * TILE, (t.ty + s / 2) * TILE]; }
function inReach(u, t, rangeTiles) { return edgeDist(u, t) <= UT[u.type].r + rangeTiles * TILE + (t.k === 'u' ? 4 : TILE * 0.45); }
// follow path; returns true when finished
function stepPath(u, dt) {
  const sp = uSpeed(u) * dt;
  let tx, ty;
  if (u.path && u.pi < u.path.length) {
    // smoothing: skip a waypoint when the next one is in a straight clear line
    if (u.pi + 1 < u.path.length) { const n = u.path[u.pi + 1]; if (lineClear(u.x, u.y, tcx(n % MAP_W), tcx((n / MAP_W) | 0), u.owner)) u.pi++; }
    const i = u.path[u.pi];
    if (!pass(i, u.owner)) { u.path = null; return true; }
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
  u.walk += dt; u.moving = 0.15;
  return false;
}
function moveDirect(u, x, y, dt) {
  const sp = uSpeed(u) * dt, dx = x - u.x, dy = y - u.y, d = Math.hypot(dx, dy);
  if (d < 0.5) return;
  const k = Math.min(1, sp / d), nx = u.x + dx * k, ny = u.y + dy * k;
  if (pass(idx(Math.floor(nx / TILE), Math.floor(ny / TILE)), u.owner)) { u.x = nx; u.y = ny; }
  if (Math.abs(dx - dy) > 1) u.face = dx - dy > 0 ? 1 : -1;
  u.walk += dt; u.moving = 0.15;
}
function faceTo(u, t) { const [cx, cy] = entCenter(t); u.face = (cx - u.x) - (cy - u.y) > 0 ? 1 : -1; }

// ---------------------------------------------------------------- commands
function clearOrders(u) { u.retry = 0; u.gs = 0; u.returnIdle = false; u.stuck = 0; }
function cmdStop(u) { clearOrders(u); u.state = 'idle'; u.path = null; u.final = null; u.tgt = 0; u.amove = false; }
function cmdMove(u, x, y, amove = false, keepGs) {
  let tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
  if (!inMap(tx, ty)) { tx = Math.max(0, Math.min(MAP_W - 1, tx)); ty = Math.max(0, Math.min(MAP_H - 1, ty)); x = tcx(tx); y = tcx(ty); }
  const gs = keepGs ? u.gs : 0;
  if (u.state !== 'move') u.retry = 0;
  u.state = 'move'; u.tgt = 0; u.amove = amove; u.gs = gs; u.dest = [x, y];
  if (!pass(idx(tx, ty), u.owner)) { // into water / a building: go to the nearest reachable free tile
    const f = nearestFree(tx, ty); if (f) { tx = f[0]; ty = f[1]; x = tcx(tx); y = tcx(ty); u.dest = [x, y]; }
  }
  pathTo(u, { x0: tx, y0: ty, x1: tx, y1: ty, inside: true }, x, y);
}
function cmdAttack(u, t) {
  const T = UT[u.type];
  if (T.onlyBuildings && t.k !== 'b') return;
  if (T.cls === 'monk') return;
  clearOrders(u);
  u.state = 'attack'; u.tgt = t.id; u.path = null; u.repath = 0;
}
function cmdGather(u, r) {
  const T = UT[u.type];
  if (T.cls === 'monk') { if (r.k === 'r' && r.kind === 'relic') { clearOrders(u); u.state = 'relic'; u.tgt = r.id; pathToEnt(u, r); } return; }
  if (u.type !== 'worker') return;
  if (r.k === 'u') { // hunting
    if (!isAnimal(r) || r.type === 'wolf') return cmdAttack(u, r);
    if (r.owner === GAIA && UT[r.type].herd) r.owner = u.owner;
    clearOrders(u); u.state = 'hunt'; u.tgt = r.id; u.path = null; u.job = { kind: 'carcass', tgt: r.id }; return;
  }
  if (r.k === 'r' && r.kind === 'relic') return;
  const kind = r.k === 'r' ? r.kind : 'farm';
  if (kind === 'farm') {
    if (!r.built) return cmdBuild(u, r);
    if (r.farmer && r.farmer !== u.id && ent(r.farmer) && ent(r.farmer).tgt === r.id) { const f = findRes(u, 'farm', 12, r); if (f) r = f; else return; }
    r.farmer = u.id;
  }
  clearOrders(u); u.state = 'gather'; u.resKind = kind; u.tgt = r.id; u.sub = 'go'; pathToEnt(u, r);
  u.job = { kind, tgt: r.id };
}
function cmdBuild(u, b) { if (u.type !== 'worker') return; clearOrders(u); u.state = 'build'; u.tgt = b.id; pathToEnt(u, b); if (!b.built) u.job = { kind: 'build', tgt: b.id }; }
// ---- garrison / town bell
const GARRISON = { townhall: 15, tower: 5, keep: 20 };
function garrisonCount(b) { let n = 0; for (const u of G.units) if (u.inside === b.id) n++; return n; }
function cmdGarrison(u, b) { if (!GARRISON[b.type] || !b.built || b.owner !== u.owner) return; clearOrders(u); u.state = 'garrison'; u.tgt = b.id; pathToEnt(u, b); }
function ungarrison(b, work = true) {
  for (const u of G.units) {
    if (u.inside !== b.id) continue;
    u.inside = 0; u.state = 'idle';
    let best = null, bd = 1e9;
    for (let y = b.ty - 1; y <= b.ty + b.size; y++) for (let x = b.tx - 1; x <= b.tx + b.size; x++) {
      if (!inMap(x, y) || blocked[idx(x, y)]) continue;
      const d = (x - b.tx - b.size) ** 2 + (y - b.ty - b.size) ** 2 + Math.random() * 6; if (d < bd) { bd = d; best = [x, y]; }
    }
    if (!best) best = nearestFree(b.tx, b.ty) || [b.tx, b.ty];
    u.x = tcx(best[0]) + (Math.random() - 0.5) * 10; u.y = tcx(best[1]) + (Math.random() - 0.5) * 10;
    if (work) backToWork(u);
  }
}
// villagers of `owner` run to the nearest shelter
function ringBell(owner) {
  G.bell = G.bell || {}; G.bell[owner] = G.time;
  const shelters = G.buildings.filter(b => b.owner === owner && b.built && GARRISON[b.type]);
  const room = new Map(shelters.map(b => [b.id, GARRISON[b.type] - garrisonCount(b)]));
  for (const u of G.units) {
    if (u.owner !== owner || u.type !== 'worker' || u.inside) continue;
    let best = null, bd = 1e18;
    for (const b of shelters) { if (room.get(b.id) <= 0) continue; const d = edgeDist(u, b); if (d < bd) { bd = d; best = b; } }
    if (!best) continue;
    room.set(best.id, room.get(best.id) - 1); cmdGarrison(u, best);
  }
}
function allClear(owner) {
  if (G.bell) delete G.bell[owner];
  for (const b of G.buildings) if (b.owner === owner && GARRISON[b.type]) ungarrison(b, true);
  for (const u of G.units) if (u.owner === owner && u.state === 'garrison') backToWork(u);
}
// resume the last job (or the nearest work of the same kind)
function backToWork(u) {
  if (u.type !== 'worker') return false;
  const j = u.job;
  if (j) {
    const t = ent(j.tgt);
    if (j.kind === 'build') { if (t && t.k === 'b' && !t.built && t.owner === u.owner) { cmdBuild(u, t); return true; } }
    else if (t && (t.k === 'r' ? t.amt > 0 : t.k === 'u' ? true : t.owner === u.owner)) { cmdGather(u, t); return true; }
    else { const r = findRes(u, j.kind, 20); if (r) { cmdGather(u, r); return true; } }
  }
  const kind = u.lastGather || (j && j.kind !== 'build' ? j.kind : null);
  if (kind) { const r = findRes(u, kind, 30); if (r) { cmdGather(u, r); return true; } return autoJob(u, RES_KIND_TYPE[kind]); }
  cmdStop(u); return false;
}
function cmdHeal(u, t) { if (UT[u.type].cls !== 'monk') return; clearOrders(u); u.state = 'heal'; u.tgt = t.id; u.path = null; }
function cmdDeposit(u, b) { clearOrders(u); u.state = 'relic'; u.sub = 'store'; u.tgt = b.id; pathToEnt(u, b); }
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
// kind: tree|berry|gold|stone|farm|carcass|hunt (live animals)
function findRes(u, kind, maxTiles, exclude) {
  let best = null, bd = (maxTiles * TILE) ** 2;
  if (kind === 'farm') {
    for (const b of G.buildings) {
      if (b === exclude || b.owner !== u.owner || !BT[b.type].farm || !b.built) continue;
      const f = b.farmer && ent(b.farmer); if (f && f.id !== u.id && f.tgt === b.id && f.state === 'gather') continue;
      const [cx, cy] = entCenter(b), d = (cx - u.x) ** 2 + (cy - u.y) ** 2; if (d < bd) { bd = d; best = b; }
    }
    return best;
  }
  if (kind === 'hunt') {
    for (const a of G.units) {
      if (a === exclude || !isAnimal(a) || a.type === 'wolf' || (a.owner !== GAIA && a.owner !== u.owner)) continue;
      if (a.type === 'boar' && u.noBoar) continue;
      if (a.type === 'boar' && u.owner !== 0 && G.units.filter(w => w.owner === u.owner && w.state === 'hunt' && w.tgt === a.id).length >= 3) continue;
      const d = (a.x - u.x) ** 2 + (a.y - u.y) ** 2; if (d < bd) { bd = d; best = a; }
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
  if (UT[what] || what === '@unique') { what = curType(p, what); const r = unitAvailable(p, what); if (r) return r; cost = UT[what].cost; time = UT[what].time; }
  else if (TECH[what]) { const r = techAvailable(p, what); if (r) return r; if (b.queue.some(q => TECH[q.what])) return 'Already researching here'; cost = TECH[what].cost; time = TECH[what].time; }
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
// ---- market: trade in lots of 100
function marketTrade(p, r, buy) {
  if (!G.buildings.some(b => b.owner === p.id && b.built && BT[b.type].market)) return 'Need a Market';
  const price = Math.round(G.market[r]);
  if (buy) { if (p.res.gold < price) return 'Not enough gold'; p.res.gold -= price; p.res[r] += 100; G.market[r] = Math.min(400, G.market[r] + 6); }
  else { if (p.res[r] < 100) return `Need 100 ${r}`; p.res[r] -= 100; p.res.gold += Math.floor(price * (1 - p.up.fee)); G.market[r] = Math.max(25, G.market[r] - 6); }
  return null;
}

// ---------------------------------------------------------------- damage
function hurt(t, dmg, src) {
  if (!entById.has(t.id)) return;
  t.hp -= dmg;
  t.hit = 0.25;
  const srcU = src && src.k === 'u' && entById.has(src.id) ? src : null;
  if (t.hp <= 0) {
    if (src && src.owner !== undefined && src.owner !== GAIA) plr(src.owner).stats.killed++;
    if (t.owner !== GAIA) plr(t.owner).stats.lost++;
    if (t.k === 'u') {
      const T = UT[t.type];
      if (T.cls === 'animal' && T.food) {
        const c = dropResource('carcass', t.x, t.y, T.food);
        if (c) { c.animal = t.type; c.face = t.face; for (const w of G.units) if (w.state === 'hunt' && w.tgt === t.id) cmdGather(w, c); }
      } else G.fx.push({ t: 'corpse', x: t.x, y: t.y, owner: t.owner, type: t.type, face: t.face, life: 10 });
    }
    removeEnt(t);
    return;
  }
  if (t.k === 'u') {
    const T = UT[t.type];
    if (T.cls === 'animal') {
      if (T.flee && srcU) { const a = Math.atan2(t.y - srcU.y, t.x - srcU.x) + (Math.random() - 0.5); cmdMove(t, t.x + Math.cos(a) * TILE * 3.5, t.y + Math.sin(a) * TILE * 3.5); }
      else if ((T.fights || T.hostile) && srcU && t.state !== 'attack') cmdAttack(t, srcU);
      return;
    }
    if (srcU) {
      if (isMil(T.cls) && !T.onlyBuildings && (t.state === 'idle' || (t.state === 'move' && t.amove))) { cmdAttack(t, srcU); t.amove = true; t.dest = t.dest || [t.x, t.y]; }
      if (T.cls === 'worker' && t.state !== 'attack') t.underAttack = 3;
      // nearby idle soldiers come to help
      const key = 'assist' + t.owner;
      if (t.owner !== GAIA && (!G[key] || G.time - G[key] > 0.5)) {
        G[key] = G.time;
        for (const o of G.units) {
          if (o.owner !== t.owner || o.state !== 'idle' || !isMil(UT[o.type].cls) || UT[o.type].onlyBuildings) continue;
          if ((o.x - t.x) ** 2 + (o.y - t.y) ** 2 > (7 * TILE) ** 2) continue;
          cmdAttack(o, srcU); o.amove = true; o.dest = [o.x, o.y]; o.returnIdle = true;
        }
      }
    }
  }
  if (t.owner === 0 && !(srcU && isAnimal(srcU) && !UT[srcU.type].hostile) && G.time - (G.lastAlarm || -99) > 12) { G.lastAlarm = G.time; emit('msg', t.k === 'b' ? 'Your building is under attack!' : 'Your units are under attack!', 'alert', t); }
  if (t.owner !== GAIA) G.aiState['hurt' + t.owner] = { time: G.time, x: entCenter(t)[0], y: entCenter(t)[1], src: src && src.id };
}
function fire(att, t, fromX, fromY) {
  const st = attackStats(att);
  const [tx, ty] = entCenter(t);
  const T = att.k === 'u' ? UT[att.type] : null;
  G.proj.push({ x: fromX, y: fromY, sx: fromX, sy: fromY, tid: t.id, tx, ty, atk: st.atk, bonus: st.bonus, owner: att.owner, srcId: att.id,
    kind: !T ? 'arrow' : att.type === 'skirm' || att.type === 'javelin' ? 'jav' : T.splash ? 'rock' : att.type === 'trebuchet' ? 'boulder' : 'arrow',
    splash: T && T.splash ? T.splash * TILE : 0, fixed: !!(T && T.cls === 'siege'), spd: T && T.cls === 'siege' ? 6 : 10, life: 4 });
}
function doAttack(u, t) {
  const T = UT[u.type];
  u.cd = uCd(u); u.atkAnim = 0.3;
  faceTo(u, t);
  if (T.proj) fire(u, t, u.x, u.y - 8);
  else hurt(t, calcDamage(attackStats(u), t), u);
}

// ---------------------------------------------------------------- scanning
function visibleTo(owner, e) {
  if (owner !== 0) return true; // AI and nature see everything
  if (e.k === 'u') return !!vis[idx(Math.floor(e.x / TILE), Math.floor(e.y / TILE))];
  const s = e.k === 'b' ? e.size : 1;
  for (let y = e.ty; y < e.ty + s; y++) for (let x = e.tx; x < e.tx + s; x++) if (vis[idx(x, y)]) return true;
  return false;
}
// is o a valid auto-target for u?
function hostileTo(u, o) {
  if (o.owner === u.owner || o.inside) return false;
  if (isAnimal(o)) return UT[o.type].hostile && !isAnimal(u);
  if (u.owner === GAIA) return true; // wolves/boar vs anyone
  return o.owner !== GAIA;
}
function findEnemy(u, radiusTiles, includeBld) {
  const R = radiusTiles * TILE; let best = null, bd = R * R, bestB = null, bdB = R * R;
  const T = UT[u.type], onlyB = T.onlyBuildings;
  if (!onlyB) for (const o of G.units) {
    if (!hostileTo(u, o)) continue;
    let d = (o.x - u.x) ** 2 + (o.y - u.y) ** 2;
    if (T.minRange && d < (T.minRange * TILE) ** 2) continue;
    if (UT[o.type].cls === 'worker') d *= 1.4; // prefer soldiers
    if (d < bd && visibleTo(u.owner, o)) { bd = d; best = o; }
  }
  if (best) return best;
  if ((includeBld || onlyB) && u.owner !== GAIA) for (const b of G.buildings) {
    if (b.owner === u.owner) continue;
    let d = edgeDist(u, b) ** 2; if (BT[b.type].wall) d *= 4;
    if (d < bdB && visibleTo(u.owner, b)) { bdB = d; bestB = b; }
  }
  return bestB;
}

// ---------------------------------------------------------------- unit update
function updUnit(u, dt) {
  const T = UT[u.type];
  if (u.inside) { if (u.hp < maxHp(u)) u.hp = Math.min(maxHp(u), u.hp + dt * 0.5); if (!entById.has(u.inside)) { u.inside = 0; u.state = 'idle'; } return; }
  if (u.cd > 0) u.cd -= dt;
  if (u.atkAnim > 0) u.atkAnim -= dt;
  if (u.hit > 0) u.hit -= dt;
  if (u.underAttack > 0) u.underAttack -= dt;
  if (u.moving > 0) u.moving -= dt;
  if (u.ghost > 0) u.ghost -= dt;
  const ox = u.x, oy = u.y;
  if (T.cls === 'animal') animalThink(u, dt);
  switch (u.state) {
    case 'idle': {
      u.scan -= dt;
      if (u.scan <= 0) {
        u.scan = 0.5;
        if (T.cls === 'monk') { const w = findWounded(u); if (w) cmdHeal(u, w); }
        else if (isMil(T.cls) && !T.onlyBuildings) {
          const e = findEnemy(u, T.los);
          if (e) { cmdAttack(u, e); u.amove = true; u.dest = [u.x, u.y]; u.returnIdle = true; }
        }
      }
      break;
    }
    case 'move': {
      if (u.amove) {
        u.scan -= dt;
        if (u.scan <= 0) { u.scan = 0.4; const e = findEnemy(u, Math.max(T.los, uRange(u) + 1), true); if (e) { const d = u.dest; cmdAttack(u, e); u.amove = true; u.dest = d; break; } }
      }
      if (stepPath(u, dt)) {
        const [dx, dy] = u.dest || [u.x, u.y];
        if (dist(u.x, u.y, dx, dy) > TILE * 1.2 && (u.retry = (u.retry || 0) + 1) < 4) cmdMove(u, dx, dy, u.amove, true);
        else { u.retry = 0; u.state = 'idle'; u.path = null; u.amove = false; u.gs = 0; }
      }
      break;
    }
    case 'attack': updAttack(u, dt, T); break;
    case 'build': {
      const b = ent(u.tgt);
      if (!b || b.owner !== u.owner) { cmdStop(u); break; }
      const mh = bMaxHp(b);
      if (b.built && b.hp >= mh) { afterBuild(u, b); break; }
      if (inReach(u, b, 0.3)) {
        u.path = null; u.retry = 0; u.working = 0.25; faceTo(u, b);
        if (b.built) { b.hp = Math.min(mh, b.hp + mh * dt / (BT[b.type].time * 3)); break; }
        const dp = dt / BT[b.type].time * plr(u.owner).up.build;
        b.prog = Math.min(1, b.prog + dp); b.hp = Math.min(mh, b.hp + mh * dp);
        if (b.prog >= 1) completeBuilding(b, u);
      } else if (stepPath(u, dt)) { if (!inReach(u, b, 0.3)) { if ((u.retry = (u.retry || 0) + 1) > 4) cmdStop(u); else pathToEnt(u, b); } }
      break;
    }
    case 'gather': updGather(u, dt); break;
    case 'hunt': {
      const a = ent(u.tgt);
      if (!a) { const c = findRes(u, 'carcass', 3); if (c) cmdGather(u, c); else { const n = findRes(u, 'hunt', 8); if (n) cmdGather(u, n); else cmdStop(u); } break; }
      if (a.owner === GAIA && UT[a.type].herd) a.owner = u.owner;
      chase(u, a, 0.3, dt, () => { if (u.cd <= 0) doAttack(u, a); });
      break;
    }
    case 'heal': {
      const t = ent(u.tgt);
      if (!t || t.owner !== u.owner || t.hp >= maxHp(t)) { cmdStop(u); u.scan = 0.1; break; }
      chase(u, t, UT[u.type].range, dt, () => { u.working = 0.2; t.hp = Math.min(maxHp(t), t.hp + T.heal * plr(u.owner).up.heal * dt); t.healed = 0.3; });
      break;
    }
    case 'relic': updRelic(u, dt); break;
    case 'garrison': {
      const b = ent(u.tgt);
      if (!b || b.owner !== u.owner || !b.built) { cmdStop(u); break; }
      if (inReach(u, b, 0.3)) {
        if (garrisonCount(b) >= GARRISON[b.type]) { cmdStop(u); break; }
        if (u.carry > 0 && BT[b.type].drop && BT[b.type].drop.includes(u.carryType)) { plr(u.owner).res[u.carryType] += u.carry; u.carry = 0; }
        u.inside = b.id; u.state = 'inside'; u.path = null; const [cx, cy] = entCenter(b); u.x = cx; u.y = cy;
      } else if (stepPath(u, dt)) { if ((u.retry = (u.retry || 0) + 1) > 4) cmdStop(u); else pathToEnt(u, b); }
      break;
    }
    case 'inside': { const b = ent(u.inside); if (!b) { u.inside = 0; u.state = 'idle'; } else { const [cx, cy] = entCenter(b); u.x = cx; u.y = cy; } break; }
  }
  // stuck detection: wanting to move but not making progress
  if (u.path && u.pi < u.path.length) {
    const moved = Math.hypot(u.x - ox, u.y - oy);
    if (moved < uSpeed(u) * dt * 0.25) { u.stuck = (u.stuck || 0) + dt; if (u.stuck > 1.0) { u.stuck = 0; u.ghost = 1.2; u.path = null; } }
    else u.stuck = 0;
  }
}
// move toward a target until in range, then act()
function chase(u, t, range, dt, act) {
  if (inReach(u, t, range)) { u.path = null; act(); return; }
  const [cx, cy] = entCenter(t);
  if (t.k === 'u' && dist(u.x, u.y, cx, cy) < TILE * 3 && lineClear(u.x, u.y, cx, cy, u.owner)) { moveDirect(u, cx, cy, dt); u.path = null; return; }
  u.repath -= dt;
  if (!u.path || u.repath <= 0 || u.pi >= u.path.length) { pathToEnt(u, t); u.repath = t.k === 'u' ? 0.7 : 3; }
  stepPath(u, dt);
}
function updAttack(u, dt, T) {
  const t = ent(u.tgt);
  if (!t || (t.owner === u.owner) || !visibleTo(u.owner, t)) {
    if (u.amove && u.dest) { const ri = u.returnIdle; cmdMove(u, u.dest[0], u.dest[1], !ri); if (ri) u.amove = false; }
    else cmdStop(u);
    u.scan = 0; return;
  }
  const range = uRange(u);
  if (inReach(u, t, range)) {
    u.path = null;
    if (T.minRange && edgeDist(u, t) < T.minRange * TILE) { // too close for siege: back off
      const [cx, cy] = entCenter(t), a = Math.atan2(u.y - cy, u.x - cx);
      moveDirect(u, u.x + Math.cos(a) * TILE, u.y + Math.sin(a) * TILE, dt); return;
    }
    if (u.cd <= 0) doAttack(u, t);
  } else {
    if (u.returnIdle && u.dest && dist(u.x, u.y, u.dest[0], u.dest[1]) > TILE * 10) { cmdMove(u, u.dest[0], u.dest[1]); u.returnIdle = false; return; }
    if (T.cls === 'animal' && u.home && dist(u.x, u.y, u.home[0], u.home[1]) > TILE * 9) { cmdMove(u, u.home[0], u.home[1]); return; }
    chase(u, t, range, dt, () => {});
    if (u.amove && t.k === 'u') { u.scan -= dt; if (u.scan <= 0) { u.scan = 0.6; const e = findEnemy(u, range + 1.2); if (e && e !== t && e.k === 'u') u.tgt = e.id; } }
  }
}
function completeBuilding(b, u) {
  const B = BT[b.type];
  b.built = true; b.hp = Math.max(b.hp, 1);
  if (B.gate) for (let y = b.ty; y < b.ty + b.size; y++) for (let x = b.tx; x < b.tx + b.size; x++) gateOwner[idx(x, y)] = b.owner + 1;
  if (B.farm) b.amt = FARM_FOOD + plr(b.owner).up.farm;
  updatePop();
  if (b.owner === 0 && !B.wall) emit('msg', `${B.name} complete`, 'info');
  if (u) afterBuild(u, b);
}
function afterBuild(u, b) {
  const B = BT[b.type];
  if (B.farm) { if (!b.farmer || !ent(b.farmer) || ent(b.farmer).tgt !== b.id) { cmdGather(u, b); return; } }
  let nb = null, nd = TILE * 8;
  for (const o of G.buildings) if (o.owner === u.owner && !o.built) { const d = edgeDist(u, o); if (d < nd) { nd = d; nb = o; } }
  if (nb) { cmdBuild(u, nb); return; }
  if (B.drop) {
    const kinds = B.drop.includes('wood') ? ['tree', 'gold', 'stone'] : ['carcass', 'berry', 'farm'];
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
      if (!r && u.resKind === 'carcass') r = findRes(u, 'hunt', 10);
      if (!r) { cmdStop(u); return; }
      if (r.k === 'u') { cmdGather(u, r); return; }
      if (u.resKind === 'farm') r.farmer = u.id;
      u.tgt = r.id; u.sub = 'go'; pathToEnt(u, r);
    } else if (stepPath(u, dt) && !inReach(u, d, 0.3)) { u.retry = (u.retry || 0) + 1; if (u.retry > 4) cmdStop(u); else pathToEnt(u, d); }
    return;
  }
  let r = ent(u.tgt);
  const isFarm = u.resKind === 'farm';
  if (!r || (isFarm && (r.owner !== u.owner || !r.built)) || (!isFarm && r.amt <= 0) || (isFarm && r.farmer && r.farmer !== u.id && ent(r.farmer) && ent(r.farmer).tgt === r.id && ent(r.farmer).state === 'gather')) {
    r = findRes(u, u.resKind, 10, r);
    if (!r && u.resKind === 'carcass') { const a = findRes(u, 'hunt', 10); if (a) { if (u.carry >= 2) cmdDrop(u); else cmdGather(u, a); return; } }
    if (!r) { if (u.carry > 0 && cmdDrop(u)) return; cmdStop(u); return; }
    if (isFarm) r.farmer = u.id;
    u.tgt = r.id; pathToEnt(u, r);
  }
  const reach = isFarm ? (edgeDist(u, r) < 1) : inReach(u, r, 0.3);
  if (reach) {
    u.path = null; u.retry = 0;
    const typ = RES_KIND_TYPE[u.resKind];
    if (u.carryType !== typ && u.carry >= 2 && cmdDrop(u)) return;
    if (u.carryType !== typ) { u.carry = 0; u.carryType = typ; }
    u.lastGather = u.resKind;
    const rate = GATHER_RATE[u.resKind] * p.up.gather[u.resKind] * p.up.gatherAll;
    const amt = Math.min(rate * dt, r.amt);
    r.amt -= amt; u.carry += amt; u.working = 0.25; r.shake = 0.2;
    if (!isFarm) faceTo(u, r);
    if (r.amt <= 0) {
      if (isFarm) {
        if (p.res.wood >= 60) { p.res.wood -= 60; r.amt = FARM_FOOD + p.up.farm; }
        else { removeEnt(r); if (u.owner === 0) emit('msg', 'A farm was exhausted (need 60 wood to re-seed)', 'info'); }
      } else removeEnt(r);
    }
    if (u.carry >= p.up.carry || !entById.has(r.id)) { if (u.carry > 0) { u.carry = Math.min(u.carry, p.up.carry); if (!cmdDrop(u)) cmdStop(u); } }
  } else if (stepPath(u, dt)) {
    if (!(isFarm ? edgeDist(u, r) < 1 : inReach(u, r, 0.3))) {
      u.retry = (u.retry || 0) + 1;
      if (u.retry > 3) { u.retry = 0; const alt = findRes(u, u.resKind, 10, r); if (alt) { u.tgt = alt.id; pathToEnt(u, alt); } else cmdStop(u); }
      else pathToEnt(u, r);
    }
  }
}
function updRelic(u, dt) {
  if (u.sub === 'store' || u.relic) {
    let m = ent(u.tgt);
    if (!m || m.k !== 'b' || !BT[m.type].relics || !m.built || m.owner !== u.owner) {
      m = null; let bd = 1e18;
      for (const b of G.buildings) if (b.owner === u.owner && b.built && BT[b.type].relics) { const d = edgeDist(u, b); if (d < bd) { bd = d; m = b; } }
      if (!m) { cmdStop(u); return; }
      u.tgt = m.id; u.sub = 'store'; pathToEnt(u, m);
    }
    if (inReach(u, m, 0.3)) {
      if (u.relic) { u.relic = false; m.relics = (m.relics || 0) + 1; if (u.owner === 0) emit('msg', `Relic stored! +${RELIC_GOLD} gold/sec`, 'era'); }
      cmdStop(u);
    } else if (stepPath(u, dt)) pathToEnt(u, m);
    return;
  }
  const r = ent(u.tgt);
  if (!r || r.k !== 'r' || r.kind !== 'relic') { cmdStop(u); return; }
  if (inReach(u, r, 0.3) || edgeDist(u, r) < 2) {
    removeEnt(r); u.relic = true; u.sub = 'store'; u.tgt = 0;
    if (u.owner === 0) emit('msg', 'Relic picked up — bring it to a Monastery', 'info');
  } else if (stepPath(u, dt)) { if ((u.retry = (u.retry || 0) + 1) > 4) cmdStop(u); else pathToEnt(u, r); }
}
function findWounded(u) {
  const R = UT[u.type].los * TILE; let best = null, bf = 0.98;
  for (const o of G.units) {
    if (o.owner !== u.owner || o === u || o.inside || isAnimal(o) || UT[o.type].cls === 'siege') continue;
    if ((o.x - u.x) ** 2 + (o.y - u.y) ** 2 > R * R) continue;
    const f = o.hp / maxHp(o); if (f < bf) { bf = f; best = o; }
  }
  return best;
}
function animalThink(u, dt) {
  const T = UT[u.type];
  u.think = (u.think || Math.random()) - dt;
  if (u.think > 0) return;
  u.think = 0.6;
  if (T.herd) { // sheep change owner by proximity
    let mine = false, other = null, od = (2.5 * TILE) ** 2;
    for (const o of G.units) {
      if (isAnimal(o) || o.owner === GAIA) continue;
      const d = (o.x - u.x) ** 2 + (o.y - u.y) ** 2;
      if (o.owner === u.owner && d < (3 * TILE) ** 2) mine = true;
      else if (o.owner !== u.owner && d < od) { od = d; other = o; }
    }
    if (other && !mine) { u.owner = other.owner; if (u.state === 'move') cmdStop(u); }
  }
  if (T.hostile && u.state === 'idle') { const e = findEnemy(u, T.los); if (e) cmdAttack(u, e); }
  if (u.owner === GAIA && u.state === 'idle' && Math.random() < 0.12) { // wander near home
    const [hx, hy] = u.home || [u.x, u.y], a = Math.random() * 6.283, d = Math.random() * TILE * 2;
    cmdMove(u, hx + Math.cos(a) * d, hy + Math.sin(a) * d);
  }
}

// ---------------------------------------------------------------- building update
function updBuilding(b, dt) {
  const B = BT[b.type], p = plr(b.owner);
  if (b.hit > 0) b.hit -= dt;
  if (!b.built) return;
  if (b.relics) { const g = b.relics * RELIC_GOLD * dt; p.res.gold += g; p.stats.gathered += g; }
  if (b.queue.length) {
    const q = b.queue[0];
    if (UT[q.what] && p.pop >= p.popCap) { b.housed = true; }
    else {
      b.housed = false;
      b.qt += dt;
      if (b.qt >= q.time) {
        b.qt = 0; b.queue.shift();
        if (UT[q.what]) spawnFrom(b, curType(p, lineOf(q.what) || q.what));
        else {
          applyTech(p, q.what);
          if (q.what.startsWith('era')) G.fx.push({ t: 'era', x: (b.tx + b.size / 2) * TILE, y: (b.ty + b.size / 2) * TILE, owner: b.owner, life: 3 });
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
      const R = bldRange(b) * TILE + b.size * TILE / 2;
      let best = null, bd = R * R;
      for (const o of G.units) { if (!hostileTo(b, o)) continue; const d = (o.x - cx) ** 2 + (o.y - cy) ** 2; if (d < bd) { bd = d; best = o; } }
      if (best) {
        b.cd = B.acd; fire(b, best, cx, cy - b.size * TILE * 0.4);
        const extra = Math.floor(garrisonCount(b) / 3); // every 3 sheltered villagers add an arrow
        for (let i = 0; i < extra; i++) { let tgt = best; if (i % 2) for (const o of G.units) if (hostileTo(b, o) && o !== best && (o.x - cx) ** 2 + (o.y - cy) ** 2 < R * R) { tgt = o; break; } fire(b, tgt, cx + (Math.random() - 0.5) * 20, cy - b.size * TILE * 0.4); }
      }
    }
  }
}
function spawnFrom(b, type) {
  const ex = b.rally ? Math.floor(b.rally[0] / TILE) : b.tx + b.size, ey = b.rally ? Math.floor(b.rally[1] / TILE) : b.ty + b.size;
  let best = null, bd = 1e9;
  for (let y = b.ty - 1; y <= b.ty + b.size; y++) for (let x = b.tx - 1; x <= b.tx + b.size; x++) {
    if (!inMap(x, y) || blocked[idx(x, y)]) continue;
    if (x >= b.tx && x < b.tx + b.size && y >= b.ty && y < b.ty + b.size) continue;
    const d = (x - ex) ** 2 + (y - ey) ** 2; if (d < bd) { bd = d; best = [x, y]; }
  }
  if (!best) best = nearestFree(b.tx + b.size, b.ty + b.size);
  if (!best) return;
  const u = spawnUnit(b.owner, type, tcx(best[0]) + (Math.random() - 0.5) * 8, tcx(best[1]) + (Math.random() - 0.5) * 8);
  updatePop();
  if (b.rally) {
    const re = b.rallyEnt && ent(b.rallyEnt);
    if (re && u.type === 'worker' && (re.k === 'r' || (re.k === 'b' && BT[re.type].farm && re.owner === u.owner) || (isAnimal(re)))) cmdGather(u, re);
    else if (re && u.type === 'worker' && re.k === 'b' && !re.built && re.owner === u.owner) cmdBuild(u, re);
    else if (b.rallyJob && u.type === 'worker') autoJob(u, b.rallyJob);
    else cmdMove(u, b.rally[0], b.rally[1]);
  } else if (b.rallyJob && u.type === 'worker') autoJob(u, b.rallyJob);
  if (b.owner === 0 && G.ready) emit('msg', `${UT[type].name} ready`, 'unit');
}
// send a villager to the nearest source of a resource type
function autoJob(u, res, near) {
  const kinds = { food: ['carcass', 'hunt', 'berry', 'farm'], wood: ['tree'], gold: ['gold'], stone: ['stone'] }[res];
  const from = near ? { x: near[0], y: near[1], owner: u.owner, type: 'worker', id: u.id, noBoar: true } : Object.assign(Object.create(u), { noBoar: true });
  let best = null, bd = 1e18;
  for (const k of kinds) {
    const r = findRes(from, k, 60); if (!r) continue;
    const [cx, cy] = entCenter(r); let d = dist(cx, cy, from.x, from.y);
    if (k === 'hunt') d *= 1.4;
    if (k === 'farm') d *= 0.6; // prefer an idle farm
    if (d < bd) { bd = d; best = r; }
  }
  if (best) { cmdGather(u, best); return true; }
  return false;
}

// ---------------------------------------------------------------- separation
function anchored(u) { return u.working > 0 || ((u.state === 'attack' || u.state === 'heal' || u.state === 'build' || u.state === 'gather' || u.state === 'hunt') && !u.path); }
function separate() {
  const buckets = new Map();
  for (const u of G.units) { if (u.inside) continue; const k = (Math.floor(u.x / TILE)) + (Math.floor(u.y / TILE)) * MAP_W; let a = buckets.get(k); if (!a) buckets.set(k, a = []); a.push(u); }
  for (const u of G.units) {
    if (u.inside) continue;
    const tx = Math.floor(u.x / TILE), ty = Math.floor(u.y / TILE), ru = UT[u.type].r;
    const au = anchored(u);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const a = buckets.get(tx + dx + (ty + dy) * MAP_W); if (!a) continue;
      for (const o of a) {
        if (o.id <= u.id) continue;
        const ao = anchored(o);
        if (au && ao) continue;                 // two workers on one tree: let them share
        if (u.ghost > 0 || o.ghost > 0) continue; // unsticking: pass through friends
        const rr = (ru + UT[o.type].r) * 0.8, ddx = o.x - u.x, ddy = o.y - u.y, d2 = ddx * ddx + ddy * ddy;
        if (d2 >= rr * rr) continue;
        let d = Math.sqrt(d2), nx, ny;
        if (d < 0.01) { const a2 = Math.random() * 6.283; nx = Math.cos(a2); ny = Math.sin(a2); d = 0; } else { nx = ddx / d; ny = ddy / d; }
        const push = (rr - d) * 0.5;
        const wu = au ? 0.05 : u.state === 'idle' ? 1 : 0.6, wo = ao ? 0.05 : o.state === 'idle' ? 1 : 0.6;
        nudge(u, -nx * push * wu, -ny * push * wu); nudge(o, nx * push * wo, ny * push * wo);
      }
    }
    if (u.working > 0) u.working -= 1 / 30;
  }
}
function nudge(u, dx, dy) {
  const nx = u.x + dx, ny = u.y + dy;
  const ok = (x, y) => { const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE); return inMap(tx, ty) && pass(idx(tx, ty), u.owner); };
  if (ok(nx, ny)) { u.x = nx; u.y = ny; } else if (ok(nx, u.y)) u.x = nx; else if (ok(u.x, ny)) u.y = ny;
}

// ---------------------------------------------------------------- pop / fog / victory
function updatePop() {
  for (const p of G.players) { p.pop = 0; p.popCap = 0; }
  for (const u of G.units) if (!isAnimal(u)) G.players[u.owner].pop++;
  for (const b of G.buildings) if (b.built && BT[b.type].pop) G.players[b.owner].popCap += BT[b.type].pop;
  for (const p of G.players) p.popCap = Math.min(POP_MAX, p.popCap);
}
function updateFog() {
  vis.fill(0);
  const mark = (cx, cy, r) => {
    const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(MAP_W - 1, Math.ceil(cx + r)), y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(MAP_H - 1, Math.ceil(cy + r));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r * r) { const i = idx(x, y); vis[i] = 1; G.explored[i] = 1; }
  };
  const bl = plr(0).up.los;
  for (const u of G.units) if (u.owner === 0) mark(u.x / TILE, u.y / TILE, isAnimal(u) ? 2 : UT[u.type].los);
  for (const b of G.buildings) if (b.owner === 0) mark(b.tx + b.size / 2, b.ty + b.size / 2, (BT[b.type].los || 3) + (b.built ? bl : -1) + b.size / 2);
  if (G.revealAll) { vis.fill(1); G.explored.fill(1); }
}
function checkVictory() {
  for (const p of G.players) {
    if (p.defeated || p.gaia) continue;
    const hasCore = G.buildings.some(b => b.owner === p.id && (b.type === 'townhall' || b.type === 'keep'));
    const hasWorker = G.units.some(u => u.owner === p.id && u.type === 'worker');
    const anyUnit = G.units.some(u => u.owner === p.id && !isAnimal(u));
    const anyBld = G.buildings.some(b => b.owner === p.id && !BT[b.type].farm && !BT[b.type].wall);
    if ((!hasCore && !hasWorker) || (!anyUnit && !anyBld)) {
      p.defeated = true;
      for (const u of G.units.filter(u => u.owner === p.id)) { if (isAnimal(u)) u.owner = GAIA; else removeEnt(u); }
    }
  }
  if (!G.over) {
    if (G.players[0].defeated) G.over = 'lose';
    else if (G.players.every(p => p.id === 0 || p.gaia || p.defeated)) G.over = 'win';
  }
}

// ---------------------------------------------------------------- tick
let fogT = 0, vicT = 0;
function update(dt) {
  if (!G || G.over) return;
  G.time += dt;
  for (let i = G.units.length - 1; i >= 0; i--) { const u = G.units[i]; if (u) updUnit(u, dt); }
  for (let i = G.buildings.length - 1; i >= 0; i--) { const b = G.buildings[i]; if (b) updBuilding(b, dt); }
  for (let i = G.proj.length - 1; i >= 0; i--) {
    const pr = G.proj[i]; pr.life -= dt;
    const t = ent(pr.tid);
    if (t && !pr.fixed) { const c = entCenter(t); pr.tx = c[0]; pr.ty = c[1] - (t.k === 'u' ? 4 : 0); }
    const dx = pr.tx - pr.x, dy = pr.ty - pr.y, d = Math.hypot(dx, dy), sp = pr.spd * TILE * dt;
    if (d <= sp || pr.life <= 0) {
      if (pr.life > 0) impact(pr, t);
      G.proj.splice(i, 1);
    } else { pr.x += dx / d * sp; pr.y += dy / d * sp; }
  }
  for (const k in G.market) G.market[k] += (100 - G.market[k]) * 0.002 * dt * 30 * (1 / 30);
  for (let i = G.fx.length - 1; i >= 0; i--) { G.fx[i].life -= dt; if (G.fx[i].life <= 0) G.fx.splice(i, 1); }
  separate();
  fogT -= dt; if (fogT <= 0) { fogT = 0.2; updateFog(); }
  vicT -= dt; if (vicT <= 0) { vicT = 1; updatePop(); checkVictory(); }
  if (typeof aiUpdate === 'function') aiUpdate(dt);
}
function impact(pr, t) {
  const src = ent(pr.srcId) || { owner: pr.owner };
  const st = { atk: pr.atk, bonus: pr.bonus, ranged: true };
  if (pr.splash) {
    G.fx.push({ t: 'boom', x: pr.tx, y: pr.ty, life: 0.6, r: pr.splash });
    for (const o of G.units) {
      if (o.owner === pr.owner || o.inside || (isAnimal(o) && !UT[o.type].hostile)) continue;
      const d = Math.hypot(o.x - pr.tx, o.y - pr.ty); if (d > pr.splash + UT[o.type].r) continue;
      hurt(o, calcDamage(st, o) * (d < pr.splash * 0.5 ? 1 : 0.6), src.k ? src : null);
    }
    if (t && t.k === 'b' && edgeDist({ x: pr.tx, y: pr.ty, type: 'worker' }, t) < pr.splash) hurt(t, calcDamage(st, t), src.k ? src : null);
    return;
  }
  if (!t) return;
  if (pr.fixed && edgeDist({ x: pr.tx, y: pr.ty, type: 'worker' }, t) > TILE) return; // target moved away
  if (pr.kind === 'boulder') G.fx.push({ t: 'boom', x: pr.tx, y: pr.ty, life: 0.8, r: TILE });
  hurt(t, calcDamage(st, t), src.k ? src : null);
}

// ---------------------------------------------------------------- group movement
// Spread units into a grid around (wx,wy). groupSpeed: everyone marches at the slowest unit's pace.
function formation(us, wx, wy, amove = false, groupSpeed = us.length > 1) {
  us = us.filter(u => !isAnimal(u) || u.owner !== GAIA);
  if (!us.length) return;
  // sort so the front line (melee) leads, ranged/siege behind relative to the march direction
  const ax = us.reduce((s, u) => s + u.x, 0) / us.length, ay = us.reduce((s, u) => s + u.y, 0) / us.length;
  const dx = wx - ax, dy = wy - ay, dl = Math.hypot(dx, dy) || 1, fx = dx / dl, fy = dy / dl;
  const rank = u => { const c = UT[u.type].cls; return c === 'siege' ? 3 : c === 'monk' ? 2.5 : UT[u.type].proj ? 2 : c === 'cav' ? 0 : 1; };
  us = [...us].sort((a, b) => rank(a) - rank(b));
  const n = us.length, cols = Math.max(1, Math.ceil(Math.sqrt(n * 1.6))), rows = Math.ceil(n / cols), sp = 22;
  let slow = 1e9; if (groupSpeed && dl > TILE * 4) for (const u of us) { const s0 = u.gs; u.gs = 0; slow = Math.min(slow, uSpeed(u)); u.gs = s0; }
  us.forEach((u, i) => {
    const c = (i % cols) - (cols - 1) / 2, r = (rows - 1) / 2 - Math.floor(i / cols); // r>0 = front
    const ox = -fy * c * sp + fx * r * sp, oy = fx * c * sp + fy * r * sp;
    cmdMove(u, wx + ox, wy + oy, amove);
    if (slow < 1e9 && isMil(UT[u.type].cls)) u.gs = slow;
  });
}
