'use strict';
// =====================================================================
//  RENDERER — procedural canvas art (no external assets)
// =====================================================================
const R = { cv: null, ctx: null, dpr: 1, w: 0, h: 0, cam: { x: 0, y: 0, z: 1 }, terrain: null, fog: null, fogImg: null, sprites: {}, markers: [], ghost: null };

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16); let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  if (f < 0) { r *= 1 + f; g *= 1 + f; b *= 1 + f; } else { r += (255 - r) * f; g += (255 - g) * f; b += (255 - b) * f; }
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}
function mkCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

function initRender(cv) {
  R.cv = cv; R.ctx = cv.getContext('2d');
  R.fog = mkCanvas(MAP_W, MAP_H); R.fogCtx = R.fog.getContext('2d'); R.fogImg = R.fogCtx.createImageData(MAP_W, MAP_H);
  buildSprites();
  resize();
}
function resize() {
  R.dpr = Math.min(window.devicePixelRatio || 1, 2);
  R.w = R.cv.clientWidth; R.h = R.cv.clientHeight;
  R.cv.width = Math.round(R.w * R.dpr); R.cv.height = Math.round(R.h * R.dpr);
  clampCam();
}
function clampCam() {
  const c = R.cam, vw = R.w / c.z, vh = R.h / c.z;
  const ww = MAP_W * TILE, wh = MAP_H * TILE, pad = 120;
  c.x = Math.max(-pad, Math.min(ww - vw + pad, c.x)); c.y = Math.max(-pad, Math.min(wh - vh + pad + 100, c.y));
}
function centerOn(x, y) { const top = 40, bot = R.h > R.w ? 230 : 112; R.cam.x = x - R.w / R.cam.z / 2; R.cam.y = y - (top + (R.h - top - bot) / 2) / R.cam.z; clampCam(); }
const s2w = (sx, sy) => [sx / R.cam.z + R.cam.x, sy / R.cam.z + R.cam.y];

// ---------------------------------------------------------------- sprites
function buildSprites() {
  const S = R.sprites;
  for (let v = 0; v < 4; v++) {
    const c = mkCanvas(48, 56), g = c.getContext('2d');
    g.fillStyle = 'rgba(0,0,0,.25)'; g.beginPath(); g.ellipse(26, 46, 14, 6, 0, 0, 7); g.fill();
    g.fillStyle = '#5b3a1e'; g.fillRect(22, 34, 5, 12);
    if (v % 2 === 0) { // broadleaf
      const greens = ['#2e6b2a', '#3a7d32', '#4a9140'];
      [[24, 26, 13], [16, 22, 9], [32, 22, 9], [24, 15, 10]].forEach(([x, y, r], i) => { g.fillStyle = greens[i % 3]; g.beginPath(); g.arc(x + (v - 1), y, r, 0, 7); g.fill(); });
      g.fillStyle = 'rgba(255,255,255,.12)'; g.beginPath(); g.arc(20, 14, 5, 0, 7); g.fill();
    } else { // pine
      g.fillStyle = '#24502a'; g.beginPath(); g.moveTo(24, 2); g.lineTo(40, 38); g.lineTo(8, 38); g.fill();
      g.fillStyle = '#2f6535'; g.beginPath(); g.moveTo(24, 2); g.lineTo(34, 26); g.lineTo(14, 26); g.fill();
      g.fillStyle = 'rgba(255,255,255,.1)'; g.beginPath(); g.moveTo(24, 4); g.lineTo(18, 24); g.lineTo(24, 22); g.fill();
    }
    S['tree' + v] = c;
  }
  { const c = mkCanvas(36, 32), g = c.getContext('2d');
    g.fillStyle = 'rgba(0,0,0,.25)'; g.beginPath(); g.ellipse(18, 25, 13, 5, 0, 0, 7); g.fill();
    g.fillStyle = '#2f6b2c'; [[12, 18, 8], [22, 16, 9], [18, 22, 8]].forEach(([x, y, r]) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); });
    g.fillStyle = '#c2263a'; for (let i = 0; i < 9; i++) { g.beginPath(); g.arc(9 + (i * 7) % 18, 12 + (i * 5) % 13, 2.2, 0, 7); g.fill(); }
    S.berry = c; }
  const rock = (base, hi, fleck) => {
    const c = mkCanvas(36, 32), g = c.getContext('2d');
    g.fillStyle = 'rgba(0,0,0,.3)'; g.beginPath(); g.ellipse(18, 25, 15, 6, 0, 0, 7); g.fill();
    g.fillStyle = base; g.beginPath(); g.moveTo(4, 24); g.lineTo(9, 10); g.lineTo(18, 5); g.lineTo(28, 9); g.lineTo(33, 24); g.closePath(); g.fill();
    g.fillStyle = hi; g.beginPath(); g.moveTo(9, 10); g.lineTo(18, 5); g.lineTo(20, 15); g.lineTo(11, 18); g.closePath(); g.fill();
    g.fillStyle = fleck; for (let i = 0; i < 7; i++) { g.fillRect(8 + (i * 9) % 20, 12 + (i * 7) % 10, 3, 2); }
    return c;
  };
  S.gold = rock('#7a6a4a', '#9b8963', '#f2c84b');
  S.stone = rock('#7d7f86', '#a3a6ad', '#d8dade');
}

function buildTerrain() {
  const W = MAP_W * TILE, H = MAP_H * TILE;
  if (!R.terrain) R.terrain = mkCanvas(W, H);
  const g = R.terrain.getContext('2d');
  const rnd = mulberry32(G.seed ^ 0x5eed);
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
    const t = G.terrain[idx(x, y)];
    const n = rnd();
    if (t === 1) g.fillStyle = `rgb(${38 + n * 8},${92 + n * 10},${150 + n * 12})`;
    else if (t === 2) g.fillStyle = `rgb(${196 + n * 12},${178 + n * 12},${120 + n * 10})`;
    else g.fillStyle = `rgb(${82 + n * 14},${138 + n * 16},${58 + n * 10})`;
    g.fillRect(x * TILE, y * TILE, TILE, TILE);
  }
  // soft blotches for variation
  for (let i = 0; i < 1400; i++) {
    const x = rnd() * W, y = rnd() * H, tt = G.terrain[idx(Math.floor(x / TILE), Math.floor(y / TILE))];
    if (tt === 1) { g.fillStyle = 'rgba(255,255,255,.07)'; g.fillRect(x, y, 10 + rnd() * 10, 2); continue; }
    g.fillStyle = tt === 2 ? 'rgba(120,90,40,.12)' : (rnd() < 0.5 ? 'rgba(30,70,20,.13)' : 'rgba(170,200,90,.10)');
    g.beginPath(); g.arc(x, y, 6 + rnd() * 18, 0, 7); g.fill();
  }
  for (let i = 0; i < 5000; i++) { // grass tufts
    const x = rnd() * W, y = rnd() * H; if (G.terrain[idx(Math.floor(x / TILE), Math.floor(y / TILE))] !== 0) continue;
    g.strokeStyle = rnd() < 0.5 ? 'rgba(40,90,30,.5)' : 'rgba(150,190,80,.45)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x - 1.5, y - 4); g.moveTo(x + 2, y); g.lineTo(x + 2.5, y - 4); g.stroke();
  }
  for (let i = 0; i < 260; i++) { // flowers / pebbles
    const x = rnd() * W, y = rnd() * H; if (G.terrain[idx(Math.floor(x / TILE), Math.floor(y / TILE))] !== 0) continue;
    g.fillStyle = ['#e8e1a8', '#d9a3c7', '#f0f0f0', '#8a8a7a'][i % 4]; g.fillRect(x, y, 2, 2);
  }
  // minimap base
  R.miniBase = mkCanvas(MAP_W, MAP_H);
  const mg = R.miniBase.getContext('2d');
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) { const t = G.terrain[idx(x, y)]; mg.fillStyle = t === 1 ? '#2d6aa0' : t === 2 ? '#c4b07a' : '#4f8a3a'; mg.fillRect(x, y, 1, 1); }
  G.terrainDirty = false;
}

// ---------------------------------------------------------------- frame
function render(now) {
  const g = R.ctx, c = R.cam, z = c.z * R.dpr;
  if (G.terrainDirty && !R.terrain) buildTerrain();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = '#0b0d10'; g.fillRect(0, 0, R.cv.width, R.cv.height);
  g.setTransform(z, 0, 0, z, -c.x * z, -c.y * z);
  g.imageSmoothingEnabled = true;
  const vx0 = c.x, vy0 = c.y, vx1 = c.x + R.w / c.z, vy1 = c.y + R.h / c.z;
  const sx = Math.max(0, vx0), sy = Math.max(0, vy0), sw = Math.min(MAP_W * TILE, vx1) - sx, sh = Math.min(MAP_H * TILE, vy1) - sy;
  if (sw > 0 && sh > 0) g.drawImage(R.terrain, sx, sy, sw, sh, sx, sy, sw, sh);
  const onScreen = (x, y, m = 64) => x > vx0 - m && x < vx1 + m && y > vy0 - m && y < vy1 + m;
  const t = now / 1000;

  // ground layer: farms, foundations, rubble, corpses
  for (const fx of G.fx) if (onScreen(fx.x, fx.y)) {
    if (fx.t === 'rubble') { g.globalAlpha = Math.min(1, fx.life / 2); g.fillStyle = '#4a3f35'; for (let i = 0; i < 8; i++) { g.fillRect(fx.x - fx.s * 12 + (i * 37) % (fx.s * 24), fx.y - fx.s * 10 + (i * 23) % (fx.s * 20), 6, 4); } g.globalAlpha = 1; }
    else if (fx.t === 'corpse') { g.globalAlpha = Math.min(0.8, fx.life / 3); g.fillStyle = '#5a2a22'; g.beginPath(); g.ellipse(fx.x, fx.y + 3, 7, 3, 0, 0, 7); g.fill(); g.fillStyle = shade(G.players[fx.owner].color, -0.3); g.fillRect(fx.x - 5, fx.y, 10, 4); g.globalAlpha = 1; }
  }
  for (const b of G.buildings) if (BT[b.type].farm && onScreen((b.tx + 1) * TILE, (b.ty + 1) * TILE) && G.explored[idx(b.tx, b.ty)]) drawFarm(g, b);

  // depth-sorted sprites
  const list = [];
  for (const r of G.resources) { const x = tcx(r.tx), y = tcx(r.ty); if (onScreen(x, y) && G.explored[idx(r.tx, r.ty)]) list.push([y + 10, 0, r]); }
  for (const b of G.buildings) { if (BT[b.type].farm) continue; const x = (b.tx + b.size / 2) * TILE, y = (b.ty + b.size) * TILE; if (onScreen(x, y, 160) && (b.owner === 0 || G.explored[idx(b.tx, b.ty)])) list.push([y, 1, b]); }
  for (const u of G.units) if (onScreen(u.x, u.y) && (u.owner === 0 || vis[idx(Math.floor(u.x / TILE), Math.floor(u.y / TILE))])) list.push([u.y, 2, u]);
  list.sort((a, b) => a[0] - b[0]);
  const sel = UI.selSet;
  for (const [, k, e] of list) {
    if (k === 0) drawResource(g, e);
    else if (k === 1) drawBuilding(g, e, t, sel.has(e.id));
    else drawUnit(g, e, t, sel.has(e.id));
  }
  // projectiles
  for (const p of G.proj) {
    if (!onScreen(p.x, p.y)) continue;
    const a = Math.atan2(p.ty - p.y, p.tx - p.x);
    const tot = Math.hypot(p.tx - p.sx, p.ty - p.sy) || 1, done = Math.hypot(p.x - p.sx, p.y - p.sy);
    const arc = Math.sin(Math.min(1, done / tot) * Math.PI) * Math.min(24, tot * 0.15);
    g.save(); g.translate(p.x, p.y - arc); g.rotate(a);
    g.strokeStyle = p.jav ? '#8b6b3f' : '#3a2a1a'; g.lineWidth = p.jav ? 2 : 1.4; g.beginPath(); g.moveTo(-7, 0); g.lineTo(5, 0); g.stroke();
    g.fillStyle = '#ccc'; g.beginPath(); g.moveTo(7, 0); g.lineTo(4, -2); g.lineTo(4, 2); g.fill(); g.restore();
  }
  // rally point
  if (UI.sel.length === 1 && UI.sel[0].k === 'b' && UI.sel[0].rally && UI.sel[0].owner === 0) {
    const [rx, ry] = UI.sel[0].rally; drawFlag(g, rx, ry, G.players[0].color, t);
  }
  // markers
  for (let i = R.markers.length - 1; i >= 0; i--) {
    const m = R.markers[i]; const a = (m.t - now) / 600; if (a <= 0) { R.markers.splice(i, 1); continue; }
    g.strokeStyle = m.c; g.globalAlpha = a; g.lineWidth = 2; g.beginPath(); g.ellipse(m.x, m.y, 14 * (1.4 - a * 0.6), 7 * (1.4 - a * 0.6), 0, 0, 7); g.stroke(); g.globalAlpha = 1;
  }
  // fog
  drawFog(g);
  // placement ghost
  if (UI.place && UI.place.tx !== undefined) {
    const B = BT[UI.place.type], ok = canPlace(0, UI.place.type, UI.place.tx, UI.place.ty);
    g.globalAlpha = 0.55;
    drawBuilding(g, { type: UI.place.type, owner: 0, tx: UI.place.tx, ty: UI.place.ty, size: B.size, built: true, prog: 1, hp: 1, queue: [], amt: FARM_FOOD }, t, false);
    g.globalAlpha = 1;
    g.fillStyle = ok ? 'rgba(80,255,120,.25)' : 'rgba(255,60,60,.35)'; g.strokeStyle = ok ? '#6f6' : '#f55'; g.lineWidth = 2;
    g.fillRect(UI.place.tx * TILE, UI.place.ty * TILE, B.size * TILE, B.size * TILE); g.strokeRect(UI.place.tx * TILE, UI.place.ty * TILE, B.size * TILE, B.size * TILE);
  }
  // selection box (screen space)
  if (UI.box) {
    g.setTransform(R.dpr, 0, 0, R.dpr, 0, 0);
    const { x0, y0, x1, y1 } = UI.box;
    g.fillStyle = 'rgba(255,255,255,.12)'; g.strokeStyle = '#fff'; g.lineWidth = 1;
    g.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); g.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
  }
}

function drawFog(g) {
  const d = R.fogImg.data;
  for (let i = 0; i < MAP_W * MAP_H; i++) { d[i * 4 + 3] = vis[i] ? 0 : (G.explored[i] ? 120 : 255); }
  R.fogCtx.putImageData(R.fogImg, 0, 0);
  g.imageSmoothingEnabled = true;
  g.drawImage(R.fog, -0.5 * TILE, -0.5 * TILE, (MAP_W + 1) * TILE, (MAP_H + 1) * TILE);
  // hard edge beyond map
  g.fillStyle = '#000'; const m = 2000;
  g.fillRect(-m, -m, MAP_W * TILE + 2 * m, m); g.fillRect(-m, MAP_H * TILE, MAP_W * TILE + 2 * m, m);
  g.fillRect(-m, 0, m, MAP_H * TILE); g.fillRect(MAP_W * TILE, 0, m, MAP_H * TILE);
}

function drawResource(g, r) {
  const x = r.tx * TILE, y = r.ty * TILE;
  if (r.kind === 'tree') g.drawImage(R.sprites['tree' + r.v], x - 8, y - 28);
  else if (r.kind === 'berry') g.drawImage(R.sprites.berry, x - 2, y);
  else { const sc = 0.7 + 0.3 * Math.min(1, r.amt / RES_START[r.kind]); g.drawImage(R.sprites[r.kind], x + 16 - 18 * sc, y + 22 - 26 * sc, 36 * sc, 32 * sc); }
  if (UI.selSet.has(r.id)) { g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.beginPath(); g.ellipse(x + 16, y + 22, 15, 7, 0, 0, 7); g.stroke(); }
}

function drawFarm(g, b) {
  const x = b.tx * TILE, y = b.ty * TILE, s = b.size * TILE;
  g.fillStyle = b.built ? '#6e4f2c' : '#7d6446'; g.fillRect(x + 2, y + 2, s - 4, s - 4);
  g.strokeStyle = '#5a3f22'; g.lineWidth = 2;
  for (let i = 6; i < s - 4; i += 6) { g.beginPath(); g.moveTo(x + 4, y + i); g.lineTo(x + s - 4, y + i); g.stroke(); }
  if (b.built) {
    const f = Math.max(0.15, b.amt / FARM_FOOD);
    g.fillStyle = `rgb(${120 + 80 * (1 - f)},${170},${50})`;
    for (let i = 6; i < s - 4; i += 6) for (let j = 6; j < s - 4; j += 5) if (((i * 7 + j * 3) % 10) / 10 < f) g.fillRect(x + j, y + i - 3, 2, 3);
  } else drawScaffold(g, x, y, s, b.prog);
  g.strokeStyle = shade(G.players[b.owner].color, -0.2); g.lineWidth = 1.5; g.strokeRect(x + 2, y + 2, s - 4, s - 4);
  if (UI.selSet.has(b.id)) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.strokeRect(x, y, s, s); }
}
function drawScaffold(g, x, y, s, prog) {
  g.strokeStyle = '#c9a46a'; g.lineWidth = 2;
  g.strokeRect(x + 4, y + 4, s - 8, s - 8);
  g.beginPath(); for (let i = 0; i < s; i += 12) { g.moveTo(x + 4 + i, y + 4); g.lineTo(x + 4, y + 4 + i); } g.stroke();
}
function drawFlag(g, x, y, col, t) {
  g.strokeStyle = '#3a2a1a'; g.lineWidth = 2; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - 22); g.stroke();
  g.fillStyle = col; g.beginPath(); g.moveTo(x, y - 22); g.quadraticCurveTo(x + 7, y - 22 + Math.sin(t * 5) * 2, x + 13, y - 18); g.lineTo(x, y - 14); g.fill();
}

// ---- buildings
function drawBuilding(g, b, t, selected) {
  const B = BT[b.type];
  if (B.farm) { drawFarm(g, b); return; }
  const col = G.players[b.owner].color;
  const x = b.tx * TILE, y = b.ty * TILE, s = b.size * TILE;
  g.save();
  if (selected) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.ellipse(x + s / 2, y + s * 0.62, s * 0.62, s * 0.42, 0, 0, 7); g.stroke(); }
  // shadow
  g.fillStyle = 'rgba(0,0,0,.28)'; g.beginPath(); g.ellipse(x + s / 2 + 5, y + s - 6, s * 0.5, s * 0.18, 0, 0, 7); g.fill();
  if (!b.built) {
    g.fillStyle = '#8a7350'; g.fillRect(x + 3, y + s * 0.25, s - 6, s * 0.72);
    drawScaffold(g, x, y + s * 0.2, s, b.prog);
    g.beginPath(); g.rect(x - 20, y + s - (s + 40) * b.prog, s + 40, (s + 40) * b.prog); g.clip();
  }
  const draw = BLD_ART[b.type] || BLD_ART.generic;
  draw(g, x, y, s, col, t, b);
  g.restore();
  if (b.hit > 0) { g.fillStyle = 'rgba(255,80,40,.25)'; g.fillRect(x, y, s, s); }
  // hp bar
  if (selected || b.hp < B.hp * 0.999 || !b.built) hpBar(g, x + s / 2, y - 10, Math.max(30, s * 0.7), b.hp / B.hp, col);
  if (!b.built && b.prog !== undefined) { g.fillStyle = '#ffd76a'; g.fillRect(x + s / 2 - s * 0.35, y - 5, s * 0.7 * b.prog, 3); }
  // fire when damaged
  if (b.built && b.hp < B.hp * 0.5) for (let i = 0; i < (b.hp < B.hp * 0.25 ? 3 : 1); i++) {
    const fx = x + s * (0.3 + 0.2 * i), fy = y + s * 0.4, fl = Math.sin(t * 12 + i * 2) * 2;
    g.fillStyle = 'rgba(255,140,30,.85)'; g.beginPath(); g.moveTo(fx - 4, fy); g.quadraticCurveTo(fx, fy - 14 - fl, fx + 4, fy); g.fill();
    g.fillStyle = 'rgba(80,80,80,.35)'; g.beginPath(); g.arc(fx + 2, fy - 20 - (t * 20 + i * 9) % 18, 5, 0, 7); g.fill();
  }
  if (b.built && b.queue && b.queue.length && b.owner === 0) { g.fillStyle = '#ffd76a'; g.fillRect(x + s * 0.15, y + s + 2, s * 0.7 * (b.qt / b.queue[0].time), 3); }
}
function hpBar(g, cx, y, w, f, col) {
  g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(cx - w / 2 - 1, y - 1, w + 2, 5);
  g.fillStyle = f > 0.5 ? '#4cd964' : f > 0.25 ? '#ffcc00' : '#ff3b30'; g.fillRect(cx - w / 2, y, w * Math.max(0, f), 3);
}
function walls(g, x, y, w, h, c) { g.fillStyle = c; g.fillRect(x, y, w, h); g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(x + w * 0.62, y, w * 0.38, h); g.strokeStyle = 'rgba(0,0,0,.45)'; g.lineWidth = 1; g.strokeRect(x, y, w, h); }
function roof(g, x, y, w, h, c) {
  g.fillStyle = c; g.beginPath(); g.moveTo(x - 3, y + h); g.lineTo(x + w / 2, y); g.lineTo(x + w + 3, y + h); g.closePath(); g.fill();
  g.fillStyle = 'rgba(0,0,0,.2)'; g.beginPath(); g.moveTo(x + w / 2, y); g.lineTo(x + w + 3, y + h); g.lineTo(x + w / 2, y + h); g.closePath(); g.fill();
  g.strokeStyle = 'rgba(0,0,0,.4)'; g.lineWidth = 1; g.beginPath(); g.moveTo(x - 3, y + h); g.lineTo(x + w / 2, y); g.lineTo(x + w + 3, y + h); g.stroke();
}
function stoneWall(g, x, y, w, h) {
  walls(g, x, y, w, h, '#9c9a92');
  g.strokeStyle = 'rgba(60,60,60,.35)'; g.lineWidth = 1;
  for (let yy = y + 6; yy < y + h; yy += 6) { g.beginPath(); g.moveTo(x, yy); g.lineTo(x + w, yy); g.stroke(); for (let xx = x + ((yy / 6) % 2 ? 4 : 9); xx < x + w; xx += 10) { g.beginPath(); g.moveTo(xx, yy - 6); g.lineTo(xx, yy); g.stroke(); } }
}
function crenel(g, x, y, w) { g.fillStyle = '#8d8b84'; for (let xx = x; xx < x + w - 2; xx += 6) g.fillRect(xx, y - 4, 4, 4); }
function banner(g, x, y, col, t, h = 16) {
  g.strokeStyle = '#2a1d12'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - h); g.stroke();
  g.fillStyle = col; g.beginPath(); g.moveTo(x, y - h); g.quadraticCurveTo(x + 6, y - h + Math.sin(t * 4 + x) * 2, x + 11, y - h + 3); g.lineTo(x, y - h + 7); g.fill();
}
function door(g, x, y, w, h) { g.fillStyle = '#3b2716'; g.beginPath(); g.moveTo(x, y + h); g.lineTo(x, y + w / 2); g.arc(x + w / 2, y + w / 2, w / 2, Math.PI, 0); g.lineTo(x + w, y + h); g.fill(); }
const BLD_ART = {
  house(g, x, y, s, col, t) { walls(g, x + 8, y + s * 0.45, s - 16, s * 0.5, '#d8c49a'); roof(g, x + 8, y + s * 0.12, s - 16, s * 0.36, shade(col, -0.25)); door(g, x + s / 2 - 4, y + s * 0.68, 8, s * 0.27); g.fillStyle = '#4c6b8a'; g.fillRect(x + 14, y + s * 0.58, 6, 6); },
  mill(g, x, y, s, col, t) {
    walls(g, x + 12, y + s * 0.4, s - 24, s * 0.55, '#d3bd8a'); roof(g, x + 12, y + s * 0.18, s - 24, s * 0.25, shade(col, -0.25)); door(g, x + s / 2 - 4, y + s * 0.7, 8, s * 0.25);
    const cx = x + s / 2, cy = y + s * 0.35; g.strokeStyle = '#5a4030'; g.lineWidth = 2;
    for (let i = 0; i < 4; i++) { const a = t * 1.2 + i * Math.PI / 2; g.save(); g.translate(cx, cy); g.rotate(a); g.fillStyle = '#efe6cf'; g.fillRect(2, -3, 22, 6); g.strokeRect(2, -3, 22, 6); g.restore(); }
    g.fillStyle = '#5a4030'; g.beginPath(); g.arc(cx, cy, 3, 0, 7); g.fill();
  },
  camp(g, x, y, s, col, t) {
    g.fillStyle = '#7a5a35'; g.fillRect(x + 6, y + s * 0.3, s - 12, s * 0.12); // roof beam
    walls(g, x + 6, y + s * 0.42, s - 12, s * 0.5, '#9a7448'); roof(g, x + 4, y + s * 0.18, s - 8, s * 0.26, shade(col, -0.3));
    g.fillStyle = '#b08850'; g.fillRect(x + 10, y + s * 0.68, 12, 10); g.fillRect(x + 24, y + s * 0.72, 10, 8); g.strokeStyle = '#5a3f22'; g.strokeRect(x + 10, y + s * 0.68, 12, 10);
    g.fillStyle = '#7d7f86'; g.beginPath(); g.arc(x + s - 14, y + s * 0.8, 5, 0, 7); g.fill(); g.fillStyle = '#e2b93b'; g.beginPath(); g.arc(x + s - 22, y + s * 0.84, 3, 0, 7); g.fill();
  },
  barracks(g, x, y, s, col, t) {
    walls(g, x + 6, y + s * 0.38, s - 12, s * 0.56, '#b58e5c'); roof(g, x + 6, y + s * 0.1, s - 12, s * 0.3, shade(col, -0.3));
    door(g, x + s / 2 - 7, y + s * 0.62, 14, s * 0.32);
    g.strokeStyle = '#ddd'; g.lineWidth = 2.5; g.beginPath(); g.moveTo(x + 16, y + s * 0.48); g.lineTo(x + 30, y + s * 0.66); g.moveTo(x + 30, y + s * 0.48); g.lineTo(x + 16, y + s * 0.66); g.stroke();
    banner(g, x + s - 14, y + s * 0.2, col, t);
  },
  range(g, x, y, s, col, t) {
    walls(g, x + 6, y + s * 0.42, s - 12, s * 0.52, '#a8875a'); roof(g, x + 6, y + s * 0.18, s - 12, s * 0.26, shade(col, -0.3));
    g.fillStyle = '#eee'; g.beginPath(); g.arc(x + s * 0.72, y + s * 0.66, 9, 0, 7); g.fill(); g.fillStyle = '#c33'; g.beginPath(); g.arc(x + s * 0.72, y + s * 0.66, 6, 0, 7); g.fill(); g.fillStyle = '#eee'; g.beginPath(); g.arc(x + s * 0.72, y + s * 0.66, 3, 0, 7); g.fill();
    door(g, x + 14, y + s * 0.64, 12, s * 0.3); banner(g, x + 10, y + s * 0.3, col, t);
  },
  stable(g, x, y, s, col, t) {
    walls(g, x + 4, y + s * 0.42, s - 8, s * 0.52, '#94683f'); roof(g, x + 4, y + s * 0.16, s - 8, s * 0.28, shade(col, -0.3));
    for (let i = 0; i < 3; i++) { g.fillStyle = '#3b2716'; g.fillRect(x + 12 + i * 24, y + s * 0.6, 16, s * 0.34); g.fillStyle = '#d8b46a'; g.fillRect(x + 12 + i * 24, y + s * 0.6, 16, 3); }
    g.fillStyle = '#e8d27a'; g.fillRect(x + s - 16, y + s * 0.82, 10, 8); banner(g, x + 10, y + s * 0.3, col, t);
  },
  forge(g, x, y, s, col, t) {
    stoneWall(g, x + 8, y + s * 0.42, s - 16, s * 0.52); roof(g, x + 8, y + s * 0.2, s - 16, s * 0.24, shade(col, -0.35));
    g.fillStyle = '#555'; g.fillRect(x + s - 20, y + s * 0.08, 7, s * 0.3);
    for (let i = 0; i < 3; i++) { g.fillStyle = `rgba(90,90,90,${0.35 - i * 0.1})`; g.beginPath(); g.arc(x + s - 16 + i * 3, y + s * 0.05 - ((t * 14 + i * 8) % 22), 4 + i, 0, 7); g.fill(); }
    g.fillStyle = '#ff8a2a'; g.fillRect(x + 16, y + s * 0.66, 10, 8);
  },
  tower(g, x, y, s, col, t) {
    stoneWall(g, x + 4, y - s * 0.9, s - 8, s * 1.75); crenel(g, x + 3, y - s * 0.9, s - 6);
    g.fillStyle = '#222'; g.fillRect(x + s / 2 - 2, y - s * 0.4, 4, 8); door(g, x + s / 2 - 4, y + s * 0.5, 8, s * 0.35); banner(g, x + s / 2, y - s * 0.95, col, t, 14);
  },
  workshop(g, x, y, s, col, t) {
    walls(g, x + 4, y + s * 0.4, s - 8, s * 0.55, '#8a6a48'); roof(g, x + 4, y + s * 0.14, s - 8, s * 0.28, shade(col, -0.3));
    g.fillStyle = '#3b2716'; g.fillRect(x + s * 0.3, y + s * 0.58, s * 0.4, s * 0.37);
    g.strokeStyle = '#ccc'; g.lineWidth = 3; g.beginPath(); g.arc(x + s * 0.18, y + s * 0.7, 7, 0, 7); g.stroke();
    banner(g, x + s - 12, y + s * 0.26, col, t);
  },
  townhall(g, x, y, s, col, t) {
    stoneWall(g, x + 4, y + s * 0.36, s - 8, s * 0.6); crenel(g, x + 4, y + s * 0.36, s - 8);
    stoneWall(g, x + s * 0.3, y + s * 0.05, s * 0.4, s * 0.45); roof(g, x + s * 0.3, y - s * 0.16, s * 0.4, s * 0.22, shade(col, -0.2));
    door(g, x + s / 2 - 9, y + s * 0.66, 18, s * 0.3);
    g.fillStyle = '#334'; g.fillRect(x + s * 0.4, y + s * 0.18, 5, 9); g.fillRect(x + s * 0.55, y + s * 0.18, 5, 9);
    banner(g, x + 10, y + s * 0.36, col, t); banner(g, x + s - 10, y + s * 0.36, col, t);
  },
  keep(g, x, y, s, col, t) {
    stoneWall(g, x + 4, y + s * 0.3, s - 8, s * 0.66); crenel(g, x + 4, y + s * 0.3, s - 8);
    for (const tx of [x + 2, x + s - 24]) { stoneWall(g, tx, y + s * 0.02, 22, s * 0.94); crenel(g, tx, y + s * 0.02, 22); }
    stoneWall(g, x + s * 0.33, y - s * 0.12, s * 0.34, s * 0.5); crenel(g, x + s * 0.33, y - s * 0.12, s * 0.34);
    door(g, x + s / 2 - 12, y + s * 0.66, 24, s * 0.3); banner(g, x + s / 2, y - s * 0.12, col, t, 24);
    g.fillStyle = col; g.fillRect(x + s * 0.42, y + s * 0.08, s * 0.16, s * 0.2);
  },
  generic(g, x, y, s, col) { walls(g, x + 4, y + s * 0.4, s - 8, s * 0.55, '#a88'); roof(g, x + 4, y + s * 0.15, s - 8, s * 0.27, col); },
};

// ---- units
function drawUnit(g, u, t, selected) {
  const T = UT[u.type], col = G.players[u.owner].color, x = u.x, y = u.y;
  const moving = (u.state === 'move' || (u.path && u.pi < (u.path ? u.path.length : 0))) && u.walk > 0;
  const bob = moving ? Math.abs(Math.sin(u.walk * 10)) * 2 : 0;
  if (selected) { g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.beginPath(); g.ellipse(x, y + 2, T.r + 3, (T.r + 3) * 0.5, 0, 0, 7); g.stroke(); }
  g.fillStyle = 'rgba(0,0,0,.3)'; g.beginPath(); g.ellipse(x, y + 2, T.r, T.r * 0.45, 0, 0, 7); g.fill();
  g.save(); g.translate(x, y - bob); if (u.face < 0) g.scale(-1, 1);
  const swing = u.atkAnim > 0 ? Math.sin((0.3 - u.atkAnim) / 0.3 * Math.PI) : 0;
  const art = UNIT_ART[u.type] || UNIT_ART.inf;
  art(g, col, swing, u, t);
  g.restore();
  if (u.hit > 0) { g.fillStyle = 'rgba(255,60,40,.35)'; g.beginPath(); g.arc(x, y - 6, T.r + 2, 0, 7); g.fill(); }
  const m = maxHp(u);
  if (selected || u.hp < m) hpBar(g, x, y - T.r * 2 - 10, Math.max(16, T.r * 2.4), u.hp / m, col);
}
function person(g, col, opts = {}) {
  const skin = '#e0b48a';
  g.fillStyle = '#3a2a1a'; g.fillRect(-3, -4, 2.5, 5); g.fillRect(0.5, -4, 2.5, 5); // legs
  g.fillStyle = opts.tunic || col; g.beginPath(); g.moveTo(-5, -4); g.lineTo(-4, -13); g.lineTo(4, -13); g.lineTo(5, -4); g.closePath(); g.fill();
  g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 0.8; g.stroke();
  g.fillStyle = skin; g.beginPath(); g.arc(0, -16, 3.6, 0, 7); g.fill();
  if (opts.helm) { g.fillStyle = opts.helm; g.beginPath(); g.arc(0, -17, 3.9, Math.PI, 0); g.fill(); g.fillRect(-4, -17.5, 8, 1.5); }
  if (opts.hood) { g.fillStyle = opts.hood; g.beginPath(); g.arc(0, -17, 4, Math.PI * 0.9, Math.PI * 2.1); g.fill(); }
}
function horse(g, coat, col) {
  g.fillStyle = coat;
  g.beginPath(); g.ellipse(0, -8, 11, 5.5, 0, 0, 7); g.fill();
  g.fillRect(-9, -6, 2.5, 8); g.fillRect(-4, -6, 2.5, 8); g.fillRect(4, -6, 2.5, 8); g.fillRect(8, -6, 2.5, 8);
  g.beginPath(); g.moveTo(8, -11); g.lineTo(14, -18); g.lineTo(17, -15); g.lineTo(11, -8); g.fill(); // neck/head
  g.fillStyle = '#2a1d12'; g.beginPath(); g.moveTo(-11, -10); g.lineTo(-15, -4); g.lineTo(-12, -9); g.fill(); // tail
  g.fillStyle = col; g.fillRect(-5, -12, 9, 5); // saddle cloth
}
const UNIT_ART = {
  worker(g, col, sw, u) {
    person(g, col, { tunic: shade(col, 0.25), hood: '#8b6b3f' });
    g.save(); g.translate(4, -10); g.rotate(-0.6 + sw * 1.4 + (u.working > 0 ? Math.sin(G.time * 10) * 0.6 : 0));
    g.strokeStyle = '#6b4a2a'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -10); g.stroke();
    g.fillStyle = '#aaa'; g.fillRect(-1, -12, 5, 3); g.restore();
    if (u.carry > 1) { g.fillStyle = { food: '#c2263a', wood: '#8b5a2b', gold: '#f2c84b', stone: '#aaa' }[u.carryType] || '#fff'; g.fillRect(-8, -12, 4, 5); }
  },
  militia(g, col, sw) { person(g, col, { helm: '#777' }); weapon(g, sw, '#bbb', 9, 2); },
  spear(g, col, sw) {
    person(g, col, { helm: '#888' });
    g.save(); g.translate(3, -10); g.rotate(-0.2 + sw * 0.8); g.strokeStyle = '#7a5a35'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(-6, 6); g.lineTo(10, -14); g.stroke();
    g.fillStyle = '#ddd'; g.beginPath(); g.moveTo(10, -14); g.lineTo(13, -19); g.lineTo(8, -16); g.fill(); g.restore();
  },
  sword(g, col, sw) {
    person(g, col, { helm: '#aab' });
    g.fillStyle = shade(col, -0.2); g.beginPath(); g.ellipse(-4, -9, 3, 5, 0, 0, 7); g.fill(); g.strokeStyle = '#ddd'; g.lineWidth = 0.8; g.stroke();
    weapon(g, sw, '#e5e5e5', 12, 1.8);
  },
  archer(g, col, sw) {
    person(g, col, { hood: shade(col, -0.35) });
    g.strokeStyle = '#6b4a2a'; g.lineWidth = 1.5; g.beginPath(); g.arc(4, -10, 7, -1.2, 1.2); g.stroke();
    g.strokeStyle = '#ddd'; g.lineWidth = 0.6; g.beginPath(); g.moveTo(4 + 7 * Math.cos(-1.2), -10 + 7 * Math.sin(-1.2)); g.lineTo(4 - sw * 4, -10); g.lineTo(4 + 7 * Math.cos(1.2), -10 + 7 * Math.sin(1.2)); g.stroke();
  },
  longbow(g, col, sw) {
    person(g, col, { hood: '#3d5a2a' });
    g.strokeStyle = '#5a3a1a'; g.lineWidth = 1.7; g.beginPath(); g.arc(3, -11, 11, -1.3, 1.3); g.stroke();
    g.strokeStyle = '#eee'; g.lineWidth = 0.6; g.beginPath(); g.moveTo(3 + 11 * Math.cos(-1.3), -11 + 11 * Math.sin(-1.3)); g.lineTo(3 - sw * 5, -11); g.lineTo(3 + 11 * Math.cos(1.3), -11 + 11 * Math.sin(1.3)); g.stroke();
  },
  skirm(g, col, sw) {
    person(g, col, { tunic: shade(col, 0.15) });
    g.fillStyle = '#7a5a35'; g.beginPath(); g.ellipse(-4, -9, 3, 4.5, 0, 0, 7); g.fill();
    g.save(); g.translate(3, -12); g.rotate(-0.9 + sw); g.strokeStyle = '#8b6b3f'; g.lineWidth = 1.3; g.beginPath(); g.moveTo(-4, 4); g.lineTo(8, -8); g.stroke(); g.restore();
  },
  scout(g, col, sw) { horse(g, '#a0784a', col); g.translate(-1, -10); person(g, col, { tunic: shade(col, 0.2) }); weapon(g, sw, '#bbb', 8, 1.5); },
  knight(g, col, sw) {
    horse(g, '#e8e0d0', col); g.fillStyle = col; g.fillRect(-11, -11, 22, 4);
    g.translate(-1, -10); person(g, col, { helm: '#c8c8d0' }); g.fillStyle = '#c8c8d0'; g.fillRect(-3.5, -16, 7, 2);
    g.save(); g.translate(3, -9); g.rotate(-1.2 + sw * 0.7); g.strokeStyle = '#d8c090'; g.lineWidth = 2; g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -20); g.stroke(); g.restore();
  },
  horsearcher(g, col, sw) {
    horse(g, '#6b4a2a', col); g.translate(-1, -10); person(g, col, { helm: '#9a6b3a' });
    g.strokeStyle = '#4a2a10'; g.lineWidth = 1.5; g.beginPath(); g.arc(4, -10, 6, -1.3, 1.3); g.stroke();
    g.strokeStyle = '#ddd'; g.lineWidth = 0.6; g.beginPath(); g.moveTo(4 + 6 * Math.cos(-1.3), -10 + 6 * Math.sin(-1.3)); g.lineTo(4 - sw * 4, -10); g.lineTo(4 + 6 * Math.cos(1.3), -10 + 6 * Math.sin(1.3)); g.stroke();
  },
  ram(g, col, sw) {
    g.fillStyle = '#3a2a1a'; for (const wx of [-10, 10]) { g.beginPath(); g.arc(wx, -2, 4, 0, 7); g.fill(); }
    g.fillStyle = '#7a5a35'; g.fillRect(-15, -14, 30, 11); g.strokeStyle = '#4a3420'; g.lineWidth = 1; g.strokeRect(-15, -14, 30, 11);
    g.fillStyle = shade(col, -0.25); g.beginPath(); g.moveTo(-17, -14); g.lineTo(0, -24); g.lineTo(17, -14); g.fill();
    g.fillStyle = '#5a4030'; g.fillRect(12 + sw * 5, -10, 8, 4); g.fillStyle = '#666'; g.fillRect(18 + sw * 5, -11, 3, 6);
  },
  inf(g, col, sw) { person(g, col, {}); weapon(g, sw, '#ccc', 9, 1.5); },
};
function weapon(g, sw, c, len, w) { g.save(); g.translate(4, -10); g.rotate(-0.4 + sw * 1.6); g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -len); g.stroke(); g.fillStyle = '#5a4030'; g.fillRect(-2, -1, 4, 1.5); g.restore(); }

// ---------------------------------------------------------------- minimap
function renderMini(mc) {
  const g = mc.getContext('2d'), W = mc.width, H = mc.height, sx = W / MAP_W, sy = H / MAP_H;
  g.imageSmoothingEnabled = false;
  g.drawImage(R.miniBase, 0, 0, W, H);
  for (const r of G.resources) if (G.explored[idx(r.tx, r.ty)]) { g.fillStyle = r.kind === 'tree' ? '#1f4a1c' : r.kind === 'gold' ? '#f2c84b' : r.kind === 'stone' ? '#ccc' : '#d24b5a'; g.fillRect(r.tx * sx, r.ty * sy, Math.ceil(sx), Math.ceil(sy)); }
  for (const b of G.buildings) if (b.owner === 0 || G.explored[idx(b.tx, b.ty)]) { g.fillStyle = G.players[b.owner].color; g.fillRect(b.tx * sx, b.ty * sy, b.size * sx, b.size * sy); }
  for (const u of G.units) { const tx = Math.floor(u.x / TILE), ty = Math.floor(u.y / TILE); if (u.owner === 0 || vis[idx(tx, ty)]) { g.fillStyle = shade(G.players[u.owner].color, 0.35); g.fillRect(u.x / TILE * sx - 1, u.y / TILE * sy - 1, 2.5, 2.5); } }
  // fog
  g.drawImage(R.fog, 0, 0, W, H);
  g.strokeStyle = '#fff'; g.lineWidth = 1;
  g.strokeRect(R.cam.x / TILE * sx, R.cam.y / TILE * sy, R.w / R.cam.z / TILE * sx, R.h / R.cam.z / TILE * sy);
  if (G.aiState.ping && G.time - G.aiState.ping.t < 4) { const p = G.aiState.ping; g.strokeStyle = '#f33'; g.lineWidth = 2; g.beginPath(); g.arc(p.x / TILE * sx, p.y / TILE * sy, 4 + (G.time * 8) % 6, 0, 7); g.stroke(); }
}
