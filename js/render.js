'use strict';
// =====================================================================
//  RENDERER — isometric 2.5D, procedural art (no external assets)
//  World coords (x,y in px, TILE per tile) project to iso screen space:
//     X = x - y,   Y = (x + y) / 2
// =====================================================================
const R = { cv: null, ctx: null, dpr: 1, w: 0, h: 0, cam: { x: 0, y: 0, z: 1 }, terrain: null, fog: null, fogImg: null, sprites: {}, markers: [], decor: [], parts: [], water: [], lastT: 0 };
const UNIT_SCALE = 1.5;
// max drawn height (px above ground) per building, used for picking + construction clip
const BH = { house: 54, mill: 66, camp: 42, farm: 6, barracks: 62, range: 56, stable: 50, forge: 64, tower: 112, workshop: 68, townhall: 116, keep: 140, market: 64, monastery: 110, university: 92, palisade: 30, wall: 40, gate: 54 };

function shade(hex, f) {
  let r, g, b;
  if (hex[0] === '#') { const n = parseInt(hex.slice(1), 16); r = n >> 16; g = (n >> 8) & 255; b = n & 255; }
  else { [r, g, b] = hex.match(/\d+/g).map(Number); }
  if (f < 0) { r *= 1 + f; g *= 1 + f; b *= 1 + f; } else { r += (255 - r) * f; g += (255 - g) * f; b += (255 - b) * f; }
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}
function mix(a, b, t) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const r = ((pa >> 16) * (1 - t) + (pb >> 16) * t) | 0, g = (((pa >> 8) & 255) * (1 - t) + ((pb >> 8) & 255) * t) | 0, bl = ((pa & 255) * (1 - t) + (pb & 255) * t) | 0;
  return '#' + ((1 << 24) + (r << 16) + (g << 8) + bl).toString(16).slice(1);
}
function mkCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

// ---------------------------------------------------------------- camera
function initRender(cv) {
  R.cv = cv; R.ctx = cv.getContext('2d');
  R.fog = mkCanvas(MAP_W, MAP_H); R.fogCtx = R.fog.getContext('2d'); R.fogImg = R.fogCtx.createImageData(MAP_W, MAP_H);
  buildSprites();
  resize();
}
function resize() {
  R.dpr = Math.min(window.devicePixelRatio || 1, 2);
  const r = R.cv.getBoundingClientRect();
  R.w = r.width || window.innerWidth; R.h = r.height || window.innerHeight;
  R.cv.width = Math.round(R.w * R.dpr); R.cv.height = Math.round(R.h * R.dpr);
  clampCam();
}
function clampCam() {
  const c = R.cam, vw = R.w / c.z, vh = R.h / c.z;
  const cx = Math.max(-MAP_H * TILE, Math.min(MAP_W * TILE, c.x + vw / 2));
  const cy = Math.max(0, Math.min((MAP_W + MAP_H) * TILE / 2 + 60, c.y + vh / 2));
  c.x = cx - vw / 2; c.y = cy - vh / 2;
}
// world -> screen (CSS px)
function w2s(x, y) { return [(x - y - R.cam.x) * R.cam.z, ((x + y) / 2 - R.cam.y) * R.cam.z]; }
// screen (CSS px) -> world ground point
function s2w(sx, sy) { const X = sx / R.cam.z + R.cam.x, Y = sy / R.cam.z + R.cam.y; return [Y + X / 2, Y - X / 2]; }
function zoomAt(sx, sy, z) {
  const X = sx / R.cam.z + R.cam.x, Y = sy / R.cam.z + R.cam.y;
  R.cam.z = Math.max(0.4, Math.min(2.2, z)); R.cam.x = X - sx / R.cam.z; R.cam.y = Y - sy / R.cam.z; clampCam();
}
function centerOn(x, y) {
  const side = document.getElementById('side'), open = side && !side.classList.contains('empty'), port = R.h > R.w;
  const top = 40, bot = port && open ? 200 : 0, left = !port && open ? side.offsetWidth : 0;
  R.cam.x = (x - y) - (left + (R.w - left) / 2) / R.cam.z; R.cam.y = (x + y) / 2 - (top + (R.h - top - bot) / 2) / R.cam.z; clampCam();
}
// minimap fraction (0..1) -> world
function miniToWorld(fx, fy) { const u = fx * 2 - 1, v = fy * 2; return [MAP_W * TILE * (u + v) / 2, MAP_H * TILE * (v - u) / 2]; }

// ---------------------------------------------------------------- picking (screen space, matches the art)
function pickScreen(sx, sy, tol = 12, noUnits = false) {
  const z = R.cam.z, S = UNIT_SCALE * z;
  let best = null, bd = 1e9;
  if (!noUnits) for (const u of G.units) {
    if (u.inside || (u.owner !== 0 && !vis[idx(Math.floor(u.x / TILE), Math.floor(u.y / TILE))])) continue;
    const [px, py] = w2s(u.x, u.y), T = UT[u.type];
    const tall = unitTall(u) * S, hw = T.r * 1.3 * S + tol;
    if (sx < px - hw || sx > px + hw || sy < py - tall - tol || sy > py + 6 * S + tol) continue;
    const d = Math.hypot(sx - px, (sy - (py - tall / 2)) * 0.7);
    if (d < bd) { bd = d; best = u; }
  }
  if (best) return best;
  let front = null, fd = -1e9;
  for (const b of G.buildings) {
    if (b.owner !== 0 && !G.explored[idx(b.tx, b.ty)]) continue;
    const s = b.size, H = (BH[b.type] || 50) * z;
    const [ax, ay] = w2s(b.tx * TILE, b.ty * TILE);
    const P = (u, v, h) => [ax + (u - v) * TILE * z, ay + (u + v) * TILE / 2 * z - h];
    const poly = [P(0, s, 0), P(0, s, H), P(0, 0, H), P(s, 0, H), P(s, 0, 0), P(s, s, 0)];
    if (inPoly(sx, sy, poly, tol * 0.5)) { const d = b.tx + b.ty + s; if (d > fd) { fd = d; front = b; } }
  }
  for (const r of G.resources) {
    if (!G.explored[idx(r.tx, r.ty)]) continue;
    const [px, py] = w2s(tcx(r.tx), tcx(r.ty));
    const tree = r.kind === 'tree', hw = (tree ? 16 : r.kind === 'relic' ? 12 : 22) * z + tol * 0.5, top = (tree ? 58 : r.kind === 'relic' ? 24 : 26) * z, bot = 10 * z;
    if (sx < px - hw || sx > px + hw || sy < py - top || sy > py + bot) continue;
    const d = r.tx + r.ty + 1 + (tree ? 0 : 0.5);
    if (d > fd || (front && front.k === 'r' && d > fd - 0.01)) { fd = d; front = r; }
  }
  return front;
}
function inPoly(x, y, pts, pad) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  if (inside || !pad) return inside;
  // near the outline counts too
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [ax, ay] = pts[j], [bx, by] = pts[i], dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l));
    if (Math.hypot(x - ax - dx * t, y - ay - dy * t) < pad) return true;
  }
  return false;
}

// ---------------------------------------------------------------- sprites
function outline(g, w = 1.2, c = 'rgba(20,14,8,.55)') { g.lineWidth = w; g.strokeStyle = c; g.stroke(); }
function blob(g, x, y, r, fill) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = fill; g.fill(); }
function buildSprites() {
  const S = R.sprites, K = 2; // draw at 2x for crispness
  const mk = (w, h, fn) => { const c = mkCanvas(w * K, h * K), g = c.getContext('2d'); g.scale(K, K); fn(g); c.dw = w; c.dh = h; return c; };
  const greens = [['#1f4d22', '#2d6a2c', '#3f8a37', '#62a84a'], ['#244f1f', '#356b27', '#4c8a33', '#77ab4d'], ['#1c4526', '#285f33', '#367a40', '#5a9b57']];
  for (let v = 0; v < 6; v++) {
    S['tree' + v] = mk(56, 76, g => {
      g.fillStyle = 'rgba(0,0,0,.28)'; g.beginPath(); g.ellipse(30, 68, 19, 7, 0, 0, 7); g.fill();
      if (v < 4) { // broadleaf
        const [d0, d1, d2, hi] = greens[v % 3];
        g.fillStyle = '#4b3020'; g.beginPath(); g.moveTo(25, 68); g.lineTo(26, 40); g.lineTo(32, 40); g.lineTo(33, 68); g.closePath(); g.fill(); outline(g, 1);
        const lobes = [[28, 40, 17], [17, 34, 12], [40, 34, 12], [22, 23, 12], [36, 22, 12], [29, 14, 11]];
        g.beginPath(); for (const [x, y, r] of lobes) { g.moveTo(x + r, y); g.arc(x, y, r, 0, 7); } g.fillStyle = d0; g.fill(); outline(g, 1.6);
        for (const [x, y, r] of lobes) blob(g, x - 1, y - 2, r * 0.86, d1);
        for (const [x, y, r] of lobes) blob(g, x - 3, y - 4, r * 0.55, d2);
        for (const [x, y, r] of lobes.slice(3)) blob(g, x - 5, y - 6, r * 0.3, hi);
        g.fillStyle = 'rgba(0,0,0,.12)'; g.beginPath(); g.arc(34, 44, 12, 0, 7); g.fill();
      } else { // pine
        const [d0, d1, d2, hi] = greens[2];
        g.fillStyle = '#4b3020'; g.fillRect(26, 54, 6, 14);
        for (let i = 0; i < 4; i++) {
          const y = 58 - i * 13, w = 22 - i * 4.2;
          g.beginPath(); g.moveTo(29, y - 22); g.lineTo(29 + w, y); g.quadraticCurveTo(29, y + 5, 29 - w, y); g.closePath();
          g.fillStyle = d1; g.fill(); outline(g, 1.4);
          g.beginPath(); g.moveTo(29, y - 22); g.lineTo(29 - w, y); g.quadraticCurveTo(29 - w * 0.4, y + 3, 29, y + 1); g.closePath(); g.fillStyle = d2; g.fill();
          g.beginPath(); g.moveTo(29, y - 20); g.lineTo(29 - w * 0.5, y - 6); g.lineTo(29 - w * 0.2, y - 6); g.closePath(); g.fillStyle = hi; g.fill();
        }
        void d0;
      }
    });
  }
  S.berry = mk(48, 40, g => {
    g.fillStyle = 'rgba(0,0,0,.28)'; g.beginPath(); g.ellipse(24, 32, 18, 6, 0, 0, 7); g.fill();
    const lobes = [[16, 24, 10], [30, 22, 11], [23, 16, 10], [24, 27, 10]];
    g.beginPath(); for (const [x, y, r] of lobes) { g.moveTo(x + r, y); g.arc(x, y, r, 0, 7); } g.fillStyle = '#24561f'; g.fill(); outline(g, 1.4);
    for (const [x, y, r] of lobes) blob(g, x - 1, y - 2, r * 0.8, '#37772d');
    for (const [x, y, r] of lobes) blob(g, x - 3, y - 4, r * 0.4, '#56983f');
    for (let i = 0; i < 13; i++) { const x = 11 + (i * 37) % 26, y = 12 + (i * 23) % 18; blob(g, x, y, 2.4, '#b51d33'); blob(g, x - 0.7, y - 0.8, 0.9, '#ff8a95'); }
  });
  const rocks = (base, hi, lo, nug, nugHi) => mk(56, 42, g => {
    g.fillStyle = 'rgba(0,0,0,.3)'; g.beginPath(); g.ellipse(28, 34, 24, 7, 0, 0, 7); g.fill();
    const stone = (x, y, w, h) => {
      g.beginPath(); g.moveTo(x - w, y); g.lineTo(x - w * 0.7, y - h * 0.7); g.lineTo(x - w * 0.1, y - h); g.lineTo(x + w * 0.6, y - h * 0.8); g.lineTo(x + w, y - h * 0.2); g.lineTo(x + w * 0.8, y + h * 0.15); g.lineTo(x - w * 0.6, y + h * 0.2); g.closePath();
      g.fillStyle = base; g.fill(); outline(g, 1.3);
      g.beginPath(); g.moveTo(x - w * 0.7, y - h * 0.7); g.lineTo(x - w * 0.1, y - h); g.lineTo(x + w * 0.1, y - h * 0.35); g.lineTo(x - w * 0.6, y - h * 0.15); g.closePath(); g.fillStyle = hi; g.fill();
      g.beginPath(); g.moveTo(x + w * 0.6, y - h * 0.8); g.lineTo(x + w, y - h * 0.2); g.lineTo(x + w * 0.8, y + h * 0.15); g.lineTo(x + w * 0.2, y); g.closePath(); g.fillStyle = lo; g.fill();
    };
    stone(20, 30, 14, 18); stone(37, 31, 13, 15); stone(28, 22, 12, 14);
    if (nug) for (let i = 0; i < 9; i++) { const x = 12 + (i * 29) % 30, y = 14 + (i * 17) % 16; g.fillStyle = nug; g.beginPath(); g.moveTo(x, y - 2.5); g.lineTo(x + 2.5, y); g.lineTo(x, y + 2.5); g.lineTo(x - 2.5, y); g.fill(); blob(g, x - 0.6, y - 0.6, 0.9, nugHi); }
  });
  S.gold = rocks('#7c6a4c', '#a08a62', '#5a4b34', '#ffcf3d', '#fff4b8');
  S.stone = rocks('#80838b', '#b3b6bd', '#5d6067', null);
}

// ---------------------------------------------------------------- terrain (smooth, painted)
function buildTerrain() {
  const SC = 0.5, W = Math.round(MAP_W * TILE * SC), H = Math.round(MAP_H * TILE * SC);
  R.terrain = mkCanvas(W, H);
  const g = R.terrain.getContext('2d'), img = g.createImageData(W, H), d = img.data;
  const rnd = mulberry32(G.seed ^ 0x5eed);
  const GN = 64, grid = new Float32Array(GN * GN); for (let i = 0; i < grid.length; i++) grid[i] = rnd();
  const sm = t => t * t * (3 - 2 * t);
  const noise = (x, y) => { const xi = Math.floor(x), yi = Math.floor(y), xf = sm(x - xi), yf = sm(y - yi), a = grid[((yi & 63) * GN) + (xi & 63)], b = grid[((yi & 63) * GN) + ((xi + 1) & 63)], c = grid[(((yi + 1) & 63) * GN) + (xi & 63)], e = grid[(((yi + 1) & 63) * GN) + ((xi + 1) & 63)]; return a + (b - a) * xf + (c - a) * yf + (a - b - c + e) * xf * yf; };
  const field = (kind) => { const f = new Float32Array(MAP_W * MAP_H); for (let i = 0; i < f.length; i++) f[i] = kind(G.terrain[i]) ? 1 : 0; return f; };
  const water = field(t => t === 1), sand = field(t => t >= 1);
  const samp = (f, x, y) => { // bilinear sample of tile field at tile coords (centers at .5)
    x -= 0.5; y -= 0.5; const xi = Math.max(0, Math.min(MAP_W - 2, Math.floor(x))), yi = Math.max(0, Math.min(MAP_H - 2, Math.floor(y)));
    const xf = Math.max(0, Math.min(1, x - xi)), yf = Math.max(0, Math.min(1, y - yi));
    const a = f[yi * MAP_W + xi], b = f[yi * MAP_W + xi + 1], c = f[(yi + 1) * MAP_W + xi], e = f[(yi + 1) * MAP_W + xi + 1];
    return a + (b - a) * xf + (c - a) * yf + (a - b - c + e) * xf * yf;
  };
  const ppt = TILE * SC; // pixels per tile
  for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
    const tx = px / ppt, ty = py / ppt;
    const n1 = noise(tx * 0.18, ty * 0.18), n2 = noise(tx * 0.6 + 17, ty * 0.6 + 9), n3 = noise(tx * 2.2 + 40, ty * 2.2 + 3);
    const wob = (n2 - 0.5) * 0.35;
    const wv = samp(water, tx, ty) + wob, sv = samp(sand, tx, ty) + wob * 0.8;
    const fine = (rnd() - 0.5) * 10;
    let r, gg, b;
    if (wv > 0.5) { // water: deeper toward the middle
      const deep = Math.min(1, (wv - 0.5) * 2.2);
      r = 62 - deep * 36; gg = 132 - deep * 52; b = 168 - deep * 34;
      const ripple = Math.sin(tx * 3.1 + ty * 1.3 + n3 * 4) * 5; r += ripple; gg += ripple; b += ripple;
    } else if (sv > 0.42) { // beach
      const wet = Math.max(0, (wv - 0.35) * 5);
      r = 214 - n2 * 18 - wet * 40; gg = 196 - n2 * 16 - wet * 30; b = 140 - n2 * 12 - wet * 10;
    } else { // grass with dirt patches
      const lush = n1, dirt = Math.max(0, (noise(tx * 0.35 + 50, ty * 0.35 + 50) - 0.7) * 3.3);
      r = 74 + lush * 34 + n3 * 14; gg = 126 + lush * 34 + n3 * 12; b = 46 + lush * 12;
      r = r * (1 - dirt) + (138 + n3 * 20) * dirt; gg = gg * (1 - dirt) + (112 + n3 * 14) * dirt; b = b * (1 - dirt) + (70 + n3 * 10) * dirt;
      const edgeDark = Math.max(0, sv - 0.25) * 0.4; r -= edgeDark * 30; gg -= edgeDark * 10;
    }
    const o = (py * W + px) * 4; d[o] = r + fine; d[o + 1] = gg + fine; d[o + 2] = b + fine * 0.6; d[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  // decor: tufts, flowers, pebbles (drawn upright each frame)
  R.decor = [];
  for (let i = 0; i < MAP_W * MAP_H * 0.5; i++) {
    const x = rnd() * MAP_W, y = rnd() * MAP_H, t = G.terrain[idx(Math.floor(x), Math.floor(y))];
    if (t === 1) continue;
    R.decor.push({ x: x * TILE, y: y * TILE, k: t === 2 ? 3 : (rnd() < 0.72 ? 0 : rnd() < 0.6 ? 1 : 2), c: Math.floor(rnd() * 4) });
  }
  R.water = [];
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) if (G.terrain[idx(x, y)] === 1 && rnd() < 0.55) R.water.push([(x + rnd()) * TILE, (y + rnd()) * TILE, rnd()]);
  // minimap base
  R.miniBase = mkCanvas(MAP_W, MAP_H);
  const mg = R.miniBase.getContext('2d');
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) { const t = G.terrain[idx(x, y)]; mg.fillStyle = t === 1 ? '#2d6aa0' : t === 2 ? '#c4b07a' : '#4f8a3a'; mg.fillRect(x, y, 1, 1); }
  G.terrainDirty = false;
}

// ---------------------------------------------------------------- frame
function render(now) {
  const g = R.ctx, c = R.cam, Z = c.z * R.dpr;
  if (!R.terrain) buildTerrain();
  const t = now / 1000;
  const fdt = Math.min(0.05, Math.max(0, t - (R.lastT || t))); R.lastT = t;
  for (let i = R.parts.length - 1; i >= 0; i--) { const q = R.parts[i]; q.life -= fdt * (UI.paused ? 0 : 1); q.x += q.vx * fdt; q.y += q.vy * fdt; q.z += q.vz * fdt; q.vz -= 160 * fdt; if (q.z < 0) { q.z = 0; q.vz *= -0.3; q.vx *= 0.5; q.vy *= 0.5; } if (q.life <= 0) R.parts.splice(i, 1); }
  const ground = () => g.setTransform(Z, Z / 2, -Z, Z / 2, -c.x * Z, -c.y * Z);
  const up = (x, y) => g.setTransform(Z, 0, 0, Z, (x - y - c.x) * Z, ((x + y) / 2 - c.y) * Z);
  R.up = up;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = '#07090b'; g.fillRect(0, 0, R.cv.width, R.cv.height);
  // ---- ground pass
  ground();
  g.imageSmoothingEnabled = true;
  g.drawImage(R.terrain, 0, 0, MAP_W * TILE, MAP_H * TILE);
  const onScreen = (x, y, mx = 90, myTop = 160, myBot = 40) => { const [sx, sy] = w2s(x, y); return sx > -mx && sx < R.w + mx && sy > -myBot && sy < R.h + myTop; };
  // water shimmer: drifting glints on water tiles
  for (const w of R.water) {
    if (!onScreen(w[0], w[1], 40, 40, 40)) continue;
    const k = (t * 0.35 + w[2]) % 1; g.globalAlpha = Math.sin(k * Math.PI) * 0.35;
    g.strokeStyle = '#d8f2ff'; g.lineWidth = 1.3; g.beginPath(); g.moveTo(w[0] - 6 + k * 6, w[1] + k * 6); g.lineTo(w[0] + 2 + k * 6, w[1] - 2 + k * 6); g.stroke();
  }
  g.globalAlpha = 1;
  // tree stumps
  for (const fx of G.fx) if (fx.t === 'stump' && onScreen(fx.x, fx.y)) { g.globalAlpha = Math.min(1, fx.life / 20); g.fillStyle = '#5a3d24'; g.beginPath(); g.arc(fx.x, fx.y, 5, 0, 7); g.fill(); g.fillStyle = '#c49a64'; g.beginPath(); g.arc(fx.x - 0.5, fx.y - 0.5, 3.2, 0, 7); g.fill(); g.globalAlpha = 1; }
  // scorch marks from siege
  for (const fx of G.fx) if (fx.t === 'boom' && onScreen(fx.x, fx.y)) { g.globalAlpha = 0.35; g.fillStyle = '#2a2016'; g.beginPath(); g.arc(fx.x, fx.y, fx.r * 0.7, 0, 7); g.fill(); g.globalAlpha = 1; }
  // farms, foundations, rubble, selection rings, markers (flat)
  for (const fx of G.fx) if (fx.t === 'rubble' && onScreen(fx.x, fx.y)) {
    g.globalAlpha = Math.min(1, fx.life / 2); g.fillStyle = '#4a3f35';
    for (let i = 0; i < 14; i++) g.fillRect(fx.x - fx.s * 14 + (i * 37) % (fx.s * 28), fx.y - fx.s * 14 + (i * 23) % (fx.s * 28), 7, 5);
    g.globalAlpha = 1;
  }
  for (const b of G.buildings) {
    const B = BT[b.type], s = b.size, x0 = b.tx * TILE, y0 = b.ty * TILE;
    if ((b.owner !== 0 && !G.explored[idx(b.tx, b.ty)]) || !onScreen(x0 + s * 16, y0 + s * 16, 200, 260, 80)) continue;
    if (B.farm) drawFarmGround(g, b, t);
    else { g.fillStyle = 'rgba(92,72,48,.55)'; g.fillRect(x0 + 2, y0 + 2, s * TILE - 4, s * TILE - 4); }
    if (UI.selSet.has(b.id)) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.setLineDash([6, 4]); g.strokeRect(x0 - 2, y0 - 2, s * TILE + 4, s * TILE + 4); g.setLineDash([]); }
  }
  for (const u of G.units) if (UI.selSet.has(u.id)) { g.strokeStyle = u.owner === 0 ? '#fff' : '#ff6b5a'; g.lineWidth = 1.6; g.beginPath(); g.arc(u.x, u.y, UT[u.type].r * 1.4 + 3, 0, 7); g.stroke(); }
  for (const r of G.resources) if (UI.selSet.has(r.id)) { g.strokeStyle = '#fff'; g.lineWidth = 1.6; g.strokeRect(r.tx * TILE + 2, r.ty * TILE + 2, TILE - 4, TILE - 4); }
  for (let i = R.markers.length - 1; i >= 0; i--) {
    const m = R.markers[i]; const a = (m.t - now) / 600; if (a <= 0) { R.markers.splice(i, 1); continue; }
    g.strokeStyle = m.c; g.globalAlpha = a; g.lineWidth = 2.5; g.beginPath(); g.arc(m.x, m.y, 16 * (1.5 - a * 0.7), 0, 7); g.stroke(); g.globalAlpha = 1;
  }
  if (UI.place && UI.place.tx !== undefined) {
    const s = BT[UI.place.type].size, tiles = BT[UI.place.type].wall ? wallTiles() : [[UI.place.tx, UI.place.ty]];
    for (const [x, y] of tiles) {
      const ok = canPlace(0, UI.place.type, x, y);
      g.fillStyle = ok ? 'rgba(80,255,120,.28)' : 'rgba(255,60,60,.38)'; g.strokeStyle = ok ? '#7f7' : '#f66'; g.lineWidth = 2;
      g.fillRect(x * TILE, y * TILE, s * TILE, s * TILE); g.strokeRect(x * TILE, y * TILE, s * TILE, s * TILE);
    }
  }
  // ---- upright pass: decor
  for (const d of R.decor) {
    if (!onScreen(d.x, d.y, 10, 20, 10) || !G.explored[idx(Math.floor(d.x / TILE), Math.floor(d.y / TILE))]) continue;
    up(d.x, d.y);
    if (d.k === 0) { g.strokeStyle = ['#2f5f22', '#4d8a33', '#6fa64a', '#3a6d2a'][d.c]; g.lineWidth = 1.2; g.beginPath(); g.moveTo(-3, 0); g.lineTo(-4, -5); g.moveTo(0, 0); g.lineTo(0, -7); g.moveTo(3, 0); g.lineTo(4, -5); g.stroke(); }
    else if (d.k === 1) { g.fillStyle = ['#f1e7a6', '#e7a6d0', '#ffffff', '#a6c8ff'][d.c]; g.fillRect(-1, -3, 2.4, 2.4); g.fillRect(2, -1, 2, 2); }
    else if (d.k === 2) { g.fillStyle = '#8d8a80'; g.beginPath(); g.ellipse(0, 0, 3, 2, 0, 0, 7); g.fill(); g.fillStyle = '#b5b2a8'; g.fillRect(-1.5, -1.5, 2, 1); }
    else { g.fillStyle = 'rgba(140,110,70,.6)'; g.fillRect(-1, -1, 2, 1.5); }
  }
  // corpses
  for (const fx of G.fx) if (fx.t === 'corpse' && onScreen(fx.x, fx.y)) {
    const age = 10 - fx.life;
    up(fx.x, fx.y); g.globalAlpha = Math.min(0.9, fx.life / 3);
    if (age < 0.45) { // topple over
      g.save(); g.scale(UNIT_SCALE * (fx.face || 1), UNIT_SCALE); g.rotate(Math.min(1, age / 0.45) * 1.45);
      (UNIT_ART[fx.type] || UNIT_ART.inf)(g, G.players[fx.owner].color, 0, { state: 'dead', walk: 0 }, t, 0); g.restore(); g.globalAlpha = 1; continue;
    }
    g.fillStyle = 'rgba(90,30,25,.7)'; g.beginPath(); g.ellipse(0, 1, 12, 4, 0, 0, 7); g.fill();
    g.save(); g.scale(UNIT_SCALE * (fx.face || 1) * 0.9, UNIT_SCALE * 0.9); g.rotate(1.45); g.translate(0, 2);
    (UNIT_ART[fx.type] || UNIT_ART.inf)(g, shade(G.players[fx.owner].color, -0.25), 0, { state: 'dead', walk: 0 }, t, 0); g.restore();
    g.globalAlpha = 1;
  }
  // ---- depth-sorted sprites
  const list = [];
  for (const r of G.resources) { const x = tcx(r.tx), y = tcx(r.ty); if (G.explored[idx(r.tx, r.ty)] && onScreen(x, y)) list.push([x + y, 0, r]); }
  for (const b of G.buildings) { if (BT[b.type].farm) continue; const s = b.size, x = (b.tx + s / 2) * TILE, y = (b.ty + s / 2) * TILE; if ((b.owner === 0 || G.explored[idx(b.tx, b.ty)]) && onScreen(x, y, 220, 320, 120)) list.push([x + y, 1, b]); }
  for (const u of G.units) if (!u.inside && (u.owner === 0 || vis[idx(Math.floor(u.x / TILE), Math.floor(u.y / TILE))]) && onScreen(u.x, u.y)) list.push([u.x + u.y, 2, u]);
  if (UI.place && UI.place.tx !== undefined) { const s = BT[UI.place.type].size; if (!BT[UI.place.type].wall) list.push([(UI.place.tx + UI.place.ty + s) * TILE, 3, null]); }
  for (const pt of R.parts) list.push([pt.x + pt.y + 2, 4, pt]);
  list.sort((a, b) => a[0] - b[0]);
  const sel = UI.selSet;
  for (const [, k, e] of list) {
    if (k === 0) drawResource(g, e, up);
    else if (k === 1) drawBuilding(g, e, t, up, sel.has(e.id));
    else if (k === 2) drawUnit(g, e, t, up, sel.has(e.id));
    else if (k === 3) { const B = BT[UI.place.type]; g.globalAlpha = 0.6; drawBuilding(g, { type: UI.place.type, owner: 0, tx: UI.place.tx, ty: UI.place.ty, size: B.size, built: true, prog: 1, hp: B.hp, queue: [], amt: FARM_FOOD, ghost: true }, t, up, false); g.globalAlpha = 1; }
    else drawPart(g, e, up);
  }
  // projectiles
  for (const p of G.proj) {
    if (!onScreen(p.x, p.y)) continue;
    const tot = Math.hypot(p.tx - p.sx, p.ty - p.sy) || 1, done = Math.hypot(p.x - p.sx, p.y - p.sy);
    const arc = Math.sin(Math.min(1, done / tot) * Math.PI) * Math.min(40, tot * 0.25) + 14;
    const [ax, ay] = w2s(p.x, p.y), [bx, by] = w2s(p.tx, p.ty);
    if (p.kind === 'rock' || p.kind === 'boulder') {
      const big = p.kind === 'boulder', h = Math.sin(Math.min(1, done / tot) * Math.PI) * Math.min(big ? 140 : 90, tot * 0.5) + 14;
      up(p.x, p.y); g.fillStyle = 'rgba(0,0,0,.25)'; g.beginPath(); g.ellipse(0, 0, 5, 2, 0, 0, 7); g.fill();
      g.translate(0, -h); g.rotate(t * 8); g.fillStyle = big ? '#7b7468' : '#8d867a'; g.beginPath(); g.moveTo(-5, -3); g.lineTo(1, -6); g.lineTo(6, -1); g.lineTo(3, 5); g.lineTo(-4, 4); g.closePath(); g.fill(); outline(g, 1);
      continue;
    }
    const jav = p.kind === 'jav';
    up(p.x, p.y); g.translate(0, -arc); g.rotate(Math.atan2(by - ay, bx - ax) + (done / tot - 0.5) * 0.6);
    g.strokeStyle = jav ? '#8b6b3f' : '#2a1c10'; g.lineWidth = jav ? 2.2 : 1.6; g.beginPath(); g.moveTo(-9, 0); g.lineTo(6, 0); g.stroke();
    g.fillStyle = '#ddd'; g.beginPath(); g.moveTo(9, 0); g.lineTo(5, -2.4); g.lineTo(5, 2.4); g.fill();
    if (!jav) { g.fillStyle = '#eee'; g.fillRect(-10, -2, 3, 1.4); g.fillRect(-10, 0.6, 3, 1.4); }
  }
  // impact dust
  for (const fx of G.fx) if (fx.t === 'boom' && onScreen(fx.x, fx.y)) {
    const k = 1 - fx.life / 0.8; if (k < 0 || k > 1) continue;
    up(fx.x, fx.y); g.globalAlpha = 1 - k;
    for (let i = 0; i < 6; i++) { const a = i * 1.05, d = fx.r * (0.3 + k * 0.8); g.fillStyle = i % 2 ? '#a08e74' : '#6e604e'; g.beginPath(); g.arc(Math.cos(a) * d, Math.sin(a) * d * 0.5 - k * 14, 5 + k * 6, 0, 7); g.fill(); }
    g.globalAlpha = 1;
  }
  // cloud shadows drifting over the land
  ground();
  for (let i = 0; i < 5; i++) {
    const cx = ((t * 9 + i * 640) % (MAP_W * TILE + 600)) - 300, cy = ((i * 977) % (MAP_H * TILE)) + Math.sin(t * 0.05 + i) * 60;
    const gr = g.createRadialGradient(cx, cy, 10, cx, cy, 220); gr.addColorStop(0, 'rgba(10,20,30,.13)'); gr.addColorStop(1, 'rgba(10,20,30,0)');
    g.fillStyle = gr; g.beginPath(); g.ellipse(cx, cy, 220, 150, 0.4, 0, 7); g.fill();
  }
  // rally point
  if (UI.sel.length === 1 && UI.sel[0].k === 'b' && UI.sel[0].rally && UI.sel[0].owner === 0) { const [rx, ry] = UI.sel[0].rally; up(rx, ry); drawFlag(g, 0, 0, G.players[0].color, t); }
  // ---- fog
  ground(); drawFog(g);
  // ---- HUD-ish overlays in screen space
  g.setTransform(R.dpr, 0, 0, R.dpr, 0, 0);
  if (UI.box) {
    const { x0, y0, x1, y1 } = UI.box;
    g.fillStyle = 'rgba(255,255,255,.12)'; g.strokeStyle = '#fff'; g.lineWidth = 1;
    g.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); g.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
  }
}

function drawFog(g) {
  const d = R.fogImg.data;
  for (let i = 0; i < MAP_W * MAP_H; i++) d[i * 4 + 3] = vis[i] ? 0 : (G.explored[i] ? 115 : 255);
  R.fogCtx.putImageData(R.fogImg, 0, 0);
  g.imageSmoothingEnabled = true;
  g.drawImage(R.fog, -0.5 * TILE, -0.5 * TILE, (MAP_W + 1) * TILE, (MAP_H + 1) * TILE);
  g.fillStyle = '#07090b'; const m = 6000;
  g.fillRect(-m, -m, MAP_W * TILE + 2 * m, m); g.fillRect(-m, MAP_H * TILE, MAP_W * TILE + 2 * m, m);
  g.fillRect(-m, 0, m, MAP_H * TILE); g.fillRect(MAP_W * TILE, 0, m, MAP_H * TILE);
}

function drawResource(g, r, up) {
  up(tcx(r.tx), tcx(r.ty));
  if (r.kind === 'relic') { drawRelic(g, 0, 0); return; }
  if (r.kind === 'carcass') { drawCarcass(g, r); return; }
  if (r.shake > 0) { r.shake -= 1 / 60; if (r.kind === 'tree') { g.translate(Math.sin(performance.now() / 30) * 0.9, 0); } }
  let sp, sc = 1;
  if (r.kind === 'tree') sp = R.sprites['tree' + (r.v + (r.tx * 7 + r.ty * 3) % 2 * 4) % 6];
  else if (r.kind === 'berry') sp = R.sprites.berry;
  else { sp = R.sprites[r.kind]; sc = 0.72 + 0.28 * Math.min(1, r.amt / RES_START[r.kind]); }
  const w = sp.dw * sc, h = sp.dh * sc;
  g.drawImage(sp, -w / 2 - (r.kind === 'tree' ? 1 : 0), -h + (r.kind === 'tree' ? 8 : 8), w, h);
}

function drawFarmGround(g, b, t) {
  const x = b.tx * TILE, y = b.ty * TILE, s = b.size * TILE;
  g.fillStyle = b.built || b.ghost ? '#6e4f2c' : '#86704f'; g.fillRect(x + 2, y + 2, s - 4, s - 4);
  g.strokeStyle = '#563c20'; g.lineWidth = 2.2;
  for (let i = 7; i < s - 4; i += 6) { g.beginPath(); g.moveTo(x + 4, y + i); g.lineTo(x + s - 4, y + i); g.stroke(); }
  g.strokeStyle = shade(G.players[b.owner].color, -0.2); g.lineWidth = 1.5; g.strokeRect(x + 2, y + 2, s - 4, s - 4);
}
function drawFarmCrops(g, b, up) {
  if (!b.built) return;
  const f = Math.max(0.12, b.amt / FARM_FOOD), col = mix('#d8c45a', '#5fae3c', f);
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
    if (((i * 7 + j * 3) % 10) / 10 > f + 0.05) continue;
    up(b.tx * TILE + 6 + j * 7.4, b.ty * TILE + 7 + i * 6);
    g.strokeStyle = col; g.lineWidth = 1.3; g.beginPath(); g.moveTo(-2, 0); g.lineTo(-3, -6); g.moveTo(0, 0); g.lineTo(0, -8); g.moveTo(2, 0); g.lineTo(3, -6); g.stroke();
  }
}
function drawFlag(g, x, y, col, t) {
  g.strokeStyle = '#2a1d12'; g.lineWidth = 2; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - 30); g.stroke();
  g.fillStyle = col; g.beginPath(); g.moveTo(x, y - 30); g.quadraticCurveTo(x + 9, y - 30 + Math.sin(t * 5) * 2.5, x + 16, y - 25); g.lineTo(x, y - 19); g.closePath(); g.fill(); outline(g, 1);
}
function hpBar(g, cx, y, w, f) {
  g.fillStyle = 'rgba(0,0,0,.65)'; g.fillRect(cx - w / 2 - 1, y - 1, w + 2, 5);
  g.fillStyle = f > 0.5 ? '#4cd964' : f > 0.25 ? '#ffcc00' : '#ff3b30'; g.fillRect(cx - w / 2, y, w * Math.max(0, f), 3);
}

// ---------------------------------------------------------------- iso building kit
function isoKit(g) {
  const T = TILE;
  const P = (u, v, h = 0) => [(u - v) * T, (u + v) * T / 2 - h];
  const poly = (pts, fill, stroke = 'rgba(25,18,10,.5)', lw = 1) => { g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]); g.closePath(); if (fill) { g.fillStyle = fill; g.fill(); } if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); } };
  const line = (a, b, c = 'rgba(25,18,10,.35)', w = 1) => { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke(); };
  const K = {
    P, poly, line,
    box(u0, v0, u1, v1, h0, h1, col, top) {
      poly([P(u0, v1, h0), P(u1, v1, h0), P(u1, v1, h1), P(u0, v1, h1)], col);                       // front-left face
      poly([P(u1, v0, h0), P(u1, v1, h0), P(u1, v1, h1), P(u1, v0, h1)], shade(col, -0.3));         // front-right face
      if (top !== false) poly([P(u0, v0, h1), P(u1, v0, h1), P(u1, v1, h1), P(u0, v1, h1)], top || shade(col, 0.18));
    },
    courses(u0, v0, u1, v1, h0, h1, step = 7) { // stone courses on both visible faces
      let row = 0;
      for (let h = h0 + step; h < h1; h += step, row++) {
        line(P(u0, v1, h), P(u1, v1, h), 'rgba(40,35,30,.28)'); line(P(u1, v0, h), P(u1, v1, h), 'rgba(20,18,15,.3)');
        for (let a = (row % 2 ? 0.25 : 0.5); a < 1; a += 0.5) {
          const uu = u0 + (u1 - u0) * a, vv = v0 + (v1 - v0) * a;
          line(P(uu, v1, h), P(uu, v1, h - step), 'rgba(40,35,30,.22)'); line(P(u1, vv, h), P(u1, vv, h - step), 'rgba(20,18,15,.25)');
        }
      }
    },
    timber(u0, v0, u1, v1, h0, h1) {
      const c = 'rgba(70,45,25,.85)';
      line(P(u0, v1, h1 - 2), P(u1, v1, h1 - 2), c, 2); line(P(u1, v0, h1 - 2), P(u1, v1, h1 - 2), c, 2);
      for (const a of [0.02, 0.5, 0.98]) { line(P(u0 + (u1 - u0) * a, v1, h0), P(u0 + (u1 - u0) * a, v1, h1), c, 2); line(P(u1, v0 + (v1 - v0) * a, h0), P(u1, v0 + (v1 - v0) * a, h1), c, 2); }
      line(P(u0, v1, h0), P(u0 + (u1 - u0) * 0.5, v1, h1), c, 1.5); line(P(u1, v0 + (v1 - v0) * 0.5, h0), P(u1, v1, h1), c, 1.5);
    },
    gable(u0, v0, u1, v1, h, rh, col, wall) { // ridge along u
      const vm = (v0 + v1) / 2;
      poly([P(u0, v0, h), P(u1, v0, h), P(u1, vm, h + rh), P(u0, vm, h + rh)], shade(col, 0.12));
      poly([P(u1, v0, h), P(u1, v1, h), P(u1, vm, h + rh)], shade(wall, -0.3));
      poly([P(u0, v1, h), P(u1, v1, h), P(u1, vm, h + rh), P(u0, vm, h + rh)], col);
      for (let a = 0.15; a < 1; a += 0.15) line(P(u0 + (u1 - u0) * a, v1, h), P(u0 + (u1 - u0) * a, vm, h + rh), 'rgba(0,0,0,.16)');
      line(P(u0, vm, h + rh), P(u1, vm, h + rh), 'rgba(255,255,255,.25)', 1.5);
    },
    gableV(u0, v0, u1, v1, h, rh, col, wall) { // ridge along v (gable faces front-left)
      const um = (u0 + u1) / 2;
      poly([P(u0, v0, h), P(u0, v1, h), P(um, v1, h + rh), P(um, v0, h + rh)], shade(col, 0.12));
      poly([P(u0, v1, h), P(u1, v1, h), P(um, v1, h + rh)], wall);
      poly([P(u1, v0, h), P(u1, v1, h), P(um, v1, h + rh), P(um, v0, h + rh)], shade(col, -0.18));
      for (let a = 0.15; a < 1; a += 0.15) line(P(u1, v0 + (v1 - v0) * a, h), P(um, v0 + (v1 - v0) * a, h + rh), 'rgba(0,0,0,.16)');
      line(P(um, v0, h + rh), P(um, v1, h + rh), 'rgba(255,255,255,.25)', 1.5);
    },
    pyramid(u0, v0, u1, v1, h, rh, col) {
      const c = P((u0 + u1) / 2, (v0 + v1) / 2, h + rh);
      poly([P(u0, v0, h), P(u1, v0, h), c], shade(col, 0.2)); poly([P(u0, v0, h), P(u0, v1, h), c], shade(col, 0.12));
      poly([P(u0, v1, h), P(u1, v1, h), c], col); poly([P(u1, v0, h), P(u1, v1, h), c], shade(col, -0.25));
    },
    onL(u0, u1, v, h0, h1, fill) { poly([P(u0, v, h0), P(u1, v, h0), P(u1, v, h1), P(u0, v, h1)], fill); },
    onR(u, v0, v1, h0, h1, fill) { poly([P(u, v0, h0), P(u, v1, h0), P(u, v1, h1), P(u, v0, h1)], fill); },
    door(u0, u1, v, h, fill = '#3a2414') { // arched door on front-left face
      const a = P(u0, v, 0), b = P(u1, v, 0), mid = P((u0 + u1) / 2, v, h);
      g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(a[0], a[1] - h * 0.7); g.quadraticCurveTo(mid[0] - (b[0] - a[0]) * 0.1, mid[1] - 2, b[0], b[1] - h * 0.7); g.lineTo(b[0], b[1]); g.closePath();
      g.fillStyle = fill; g.fill(); g.strokeStyle = 'rgba(0,0,0,.5)'; g.lineWidth = 1; g.stroke();
    },
    crenels(u0, v0, u1, v1, h, col, n = 0.34) {
      const sz = n;
      for (let u = u0; u < u1 - 0.01; u += sz * 2) K.box(u, v0, Math.min(u + sz, u1), v0 + sz * 0.8, h, h + 6, col);
      for (let v = v0 + sz * 2; v < v1 - 0.01; v += sz * 2) K.box(u0, v, u0 + sz * 0.8, Math.min(v + sz, v1), h, h + 6, col);
      for (let u = u0; u < u1 - 0.01; u += sz * 2) K.box(u, v1 - sz * 0.8, Math.min(u + sz, u1), v1, h, h + 6, col);
      for (let v = v0; v < v1 - 0.01; v += sz * 2) K.box(u1 - sz * 0.8, v, u1, Math.min(v + sz, v1), h, h + 6, col);
    },
    flag(u, v, h, col, t, len = 22) {
      const [x, y] = P(u, v, h);
      g.strokeStyle = '#2a1d12'; g.lineWidth = 1.8; g.beginPath(); g.moveTo(x, y); g.lineTo(x, y - len); g.stroke();
      g.fillStyle = col; g.beginPath(); g.moveTo(x, y - len); g.quadraticCurveTo(x + 8, y - len + Math.sin(t * 4 + x) * 2.5, x + 15, y - len + 4); g.lineTo(x, y - len + 10); g.closePath(); g.fill(); outline(g, 1);
    },
  };
  return K;
}
const STONE = '#a7a296', STONE_D = '#8d887d', PLASTER = '#e8dbbb', WOOD = '#a77a4c', WOOD_D = '#7d5634';
const roofOf = col => mix(col, '#3a2a22', 0.25);

const BLD_ART = {
  house(K, col, t) {
    K.box(0.3, 0.3, 1.7, 1.7, 0, 26, PLASTER, false); K.timber(0.3, 0.3, 1.7, 1.7, 0, 26);
    K.door(0.75, 1.15, 1.7, 15); K.onR(1.7, 0.6, 0.95, 10, 18, '#3b5570');
    K.gableV(0.18, 0.18, 1.82, 1.82, 26, 24, roofOf(col), PLASTER);
    K.box(1.15, 0.45, 1.4, 0.7, 34, 52, '#8a7f74');
  },
  mill(K, col, t, g) {
    K.box(0.45, 0.45, 1.55, 1.55, 0, 38, PLASTER, false); K.timber(0.45, 0.45, 1.55, 1.55, 0, 38); K.door(0.8, 1.15, 1.55, 15);
    K.pyramid(0.35, 0.35, 1.65, 1.65, 38, 24, roofOf(col));
    const [cx, cy] = K.P(1.0, 1.65, 34);
    for (let i = 0; i < 4; i++) { const a = t * 1.3 + i * Math.PI / 2; g.save(); g.translate(cx, cy); g.rotate(a); K.poly([[2, -3], [30, -5], [30, 5], [2, 3]], '#efe6cf'); K.line([2, 0], [30, 0], 'rgba(80,60,40,.6)'); g.restore(); }
    g.fillStyle = '#5a4030'; g.beginPath(); g.arc(cx, cy, 3.5, 0, 7); g.fill();
  },
  camp(K, col, t, g) {
    for (const [u, v] of [[0.35, 0.35], [1.65, 0.35], [0.35, 1.4], [1.65, 1.4]]) K.box(u - 0.07, v - 0.07, u + 0.07, v + 0.07, 0, 26, WOOD_D);
    K.box(0.45, 0.45, 1.55, 1.3, 0, 14, '#8a6a42');
    K.gable(0.2, 0.2, 1.8, 1.55, 26, 12, roofOf(col), WOOD);
    K.box(0.4, 1.55, 0.8, 1.9, 0, 9, '#b08850'); K.box(0.9, 1.6, 1.2, 1.9, 0, 7, '#9a7240');
    for (let i = 0; i < 3; i++) { const [x, y] = K.P(1.45 + i * 0.12, 1.75, 4 + (i % 2) * 4); g.fillStyle = '#7a5530'; g.beginPath(); g.ellipse(x, y, 4, 3.4, 0, 0, 7); g.fill(); outline(g, 1); g.fillStyle = '#c9a070'; g.beginPath(); g.arc(x, y, 2, 0, 7); g.fill(); }
    let [x, y] = K.P(1.8, 1.2, 3); g.fillStyle = '#9aa0a8'; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); outline(g, 1);
    [x, y] = K.P(1.85, 0.8, 3); g.fillStyle = '#f2c84b'; g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill(); outline(g, 1);
  },
  barracks(K, col, t, g) {
    K.box(0.2, 0.2, 2.8, 1.9, 0, 8, STONE_D); K.box(0.25, 0.25, 2.75, 1.85, 8, 32, WOOD, false); K.timber(0.25, 0.25, 2.75, 1.85, 8, 32);
    K.door(1.25, 1.75, 1.85, 20); K.onR(2.75, 0.7, 1.1, 18, 26, '#2e3d4d'); K.onR(2.75, 1.3, 1.6, 18, 26, '#2e3d4d');
    K.gable(0.1, 0.1, 2.9, 2.0, 32, 26, roofOf(col), WOOD);
    // yard: rack + dummy
    K.box(0.4, 2.35, 1.3, 2.45, 0, 12, WOOD_D);
    for (let i = 0; i < 4; i++) { const [x, y] = K.P(0.5 + i * 0.25, 2.4, 10); K.line([x, y], [x - 2, y - 16], '#cfcfcf', 1.5); }
    const [dx, dy] = K.P(2.2, 2.5, 0); K.line([dx, dy], [dx, dy - 20], '#6b4a2a', 2.5); K.line([dx - 7, dy - 14], [dx + 7, dy - 14], '#6b4a2a', 2.5); g.fillStyle = '#d8c48a'; g.beginPath(); g.arc(dx, dy - 22, 4, 0, 7); g.fill(); outline(g, 1);
    K.flag(2.9, 0.1, 58, col, t);
  },
  range(K, col, t, g) {
    K.box(0.2, 0.2, 2.8, 1.55, 0, 28, '#b08d5e', false); K.timber(0.2, 0.2, 2.8, 1.55, 0, 28); K.door(0.5, 0.95, 1.55, 18);
    K.gable(0.1, 0.1, 2.9, 1.65, 28, 22, roofOf(col), '#b08d5e');
    for (const u of [1.4, 2.35]) {
      const [x, y] = K.P(u, 2.4, 0); K.line([x - 4, y], [x, y - 14], '#6b4a2a', 2); K.line([x + 4, y], [x, y - 14], '#6b4a2a', 2);
      for (const [r, c] of [[9, '#e8dfc4'], [6.5, '#c33'], [4, '#e8dfc4'], [2, '#c33']]) { g.fillStyle = c; g.beginPath(); g.ellipse(x, y - 18, r * 0.8, r, 0, 0, 7); g.fill(); }
      g.beginPath(); g.ellipse(x, y - 18, 7.2, 9, 0, 0, 7); outline(g, 1);
    }
    K.flag(0.1, 0.1, 50, col, t);
  },
  stable(K, col, t, g) {
    K.box(0.2, 0.3, 2.8, 2.3, 0, 24, '#9a6b42', false); K.timber(0.2, 0.3, 2.8, 2.3, 0, 24);
    for (let i = 0; i < 4; i++) { const u = 0.38 + i * 0.6; K.onL(u, u + 0.42, 2.3, 0, 17, '#3a2414'); K.onL(u, u + 0.42, 2.3, 8, 9.5, '#c9a060'); }
    K.gable(0.1, 0.2, 2.9, 2.4, 24, 22, roofOf(col), '#9a6b42');
    K.box(2.3, 2.55, 2.7, 2.85, 0, 8, '#e3c66a'); K.box(1.85, 2.6, 2.2, 2.85, 0, 7, '#d9b95a');
    K.flag(0.1, 0.2, 46, col, t);
  },
  forge(K, col, t, g) {
    K.box(0.3, 0.3, 1.7, 1.7, 0, 30, STONE); K.courses(0.3, 0.3, 1.7, 1.7, 0, 30);
    K.door(0.65, 1.2, 1.7, 18, '#ff8a2a'); K.onL(0.75, 1.1, 1.7, 0, 9, '#ffd36a');
    K.gableV(0.2, 0.2, 1.8, 1.8, 30, 20, roofOf(col), STONE);
    K.box(1.2, 0.35, 1.5, 0.65, 30, 62, STONE_D); K.courses(1.2, 0.35, 1.5, 0.65, 30, 62, 6);
    const [x, y] = K.P(1.35, 0.5, 62);
    for (let i = 0; i < 4; i++) { const k = ((t * 0.6 + i * 0.25) % 1); g.fillStyle = `rgba(110,110,110,${0.45 * (1 - k)})`; g.beginPath(); g.arc(x + k * 10, y - k * 30, 4 + k * 7, 0, 7); g.fill(); }
  },
  tower(K, col, t, g) {
    K.box(0.12, 0.12, 0.88, 0.88, 0, 84, STONE); K.courses(0.12, 0.12, 0.88, 0.88, 0, 84);
    K.onL(0.42, 0.58, 0.88, 50, 64, '#1c1c22'); K.onR(0.88, 0.42, 0.58, 50, 64, '#121216'); K.door(0.35, 0.65, 0.88, 16);
    K.box(0.05, 0.05, 0.95, 0.95, 84, 88, STONE_D);
    K.pyramid(0.02, 0.02, 0.98, 0.98, 88, 24, roofOf(col));
    K.flag(0.5, 0.5, 112, col, t, 18);
  },
  workshop(K, col, t, g) {
    K.box(0.2, 0.2, 2.8, 2.5, 0, 36, '#8a6a48', false); K.timber(0.2, 0.2, 2.8, 2.5, 0, 36);
    K.onL(0.9, 2.1, 2.5, 0, 26, '#2e1c10'); K.line(K.P(1.5, 2.5, 0), K.P(1.5, 2.5, 26), 'rgba(160,120,80,.6)', 1.5);
    K.gable(0.1, 0.1, 2.9, 2.6, 36, 30, roofOf(col), '#8a6a48');
    const [x, y] = K.P(2.95, 2.3, 12); g.strokeStyle = '#5a3d22'; g.lineWidth = 3; g.beginPath(); g.ellipse(x, y, 7, 11, 0.4, 0, 7); g.stroke(); K.line([x - 5, y - 8], [x + 5, y + 8], '#5a3d22', 2); K.line([x + 5, y - 8], [x - 5, y + 8], '#5a3d22', 2);
    K.flag(2.9, 0.1, 66, col, t);
  },
  townhall(K, col, t, g) {
    K.box(0.1, 0.1, 2.9, 2.9, 0, 8, STONE_D); K.courses(0.1, 0.1, 2.9, 2.9, 0, 8, 4);
    K.box(0.35, 0.35, 2.65, 2.65, 8, 44, '#d8ccb0'); K.courses(0.35, 0.35, 2.65, 2.65, 8, 44, 9);
    K.door(1.2, 1.8, 2.65, 30); for (const u of [0.6, 2.2]) K.onL(u, u + 0.2, 2.65, 24, 36, '#2e3d4d'); for (const v of [0.8, 1.9]) K.onR(2.65, v, v + 0.2, 24, 36, '#1f2a36');
    K.pyramid(0.25, 0.25, 2.75, 2.75, 44, 26, roofOf(col));
    K.box(1.05, 1.05, 1.95, 1.95, 54, 92, STONE); K.courses(1.05, 1.05, 1.95, 1.95, 54, 92);
    K.onL(1.35, 1.65, 1.95, 70, 82, '#1c1c22'); K.onR(1.95, 1.35, 1.65, 70, 82, '#121216');
    K.pyramid(0.95, 0.95, 2.05, 2.05, 92, 24, roofOf(col));
    K.flag(1.5, 1.5, 116, col, t, 20); K.flag(0.35, 2.65, 44, col, t, 18); K.flag(2.65, 0.35, 44, col, t, 18);
  },
  keep(K, col, t, g) {
    const W = STONE, h = 34;
    const tower = (u, v) => { K.box(u - 0.45, v - 0.45, u + 0.45, v + 0.45, 0, 54, STONE_D); K.courses(u - 0.45, v - 0.45, u + 0.45, v + 0.45, 0, 54); K.crenels(u - 0.45, v - 0.45, u + 0.45, v + 0.45, 54, STONE_D, 0.22); };
    tower(0.45, 0.45);
    K.box(0.6, 0.1, 3.4, 0.6, 0, h, W); K.crenels(0.6, 0.1, 3.4, 0.6, h, W, 0.25);
    K.box(0.1, 0.6, 0.6, 3.4, 0, h, W); K.crenels(0.1, 0.6, 0.6, 3.4, h, W, 0.25);
    tower(3.55, 0.45); tower(0.45, 3.55);
    K.box(1.2, 1.2, 2.8, 2.8, 0, 100, STONE); K.courses(1.2, 1.2, 2.8, 2.8, 0, 100, 9);
    for (const hh of [56, 80]) { K.onL(1.85, 2.15, 2.8, hh, hh + 12, '#1c1c22'); K.onR(2.8, 1.85, 2.15, hh, hh + 12, '#121216'); }
    K.crenels(1.2, 1.2, 2.8, 2.8, 100, STONE, 0.3);
    K.flag(2.0, 2.0, 106, col, t, 30);
    K.box(0.6, 3.4, 3.4, 3.9, 0, h, W); K.courses(0.6, 3.4, 3.4, 3.9, 0, h); K.crenels(0.6, 3.4, 3.4, 3.9, h, W, 0.25);
    K.box(3.4, 0.6, 3.9, 3.4, 0, h, W); K.courses(3.4, 0.6, 3.9, 3.4, 0, h); K.crenels(3.4, 0.6, 3.9, 3.4, h, W, 0.25);
    K.door(1.6, 2.4, 3.9, 26, '#2a1a0e');
    tower(3.55, 3.55);
    K.flag(0.45, 3.55, 60, col, t, 16); K.flag(3.55, 0.45, 60, col, t, 16);
  },
  generic(K, col) { K.box(0.2, 0.2, 1.8, 1.8, 0, 30, WOOD); K.gable(0.1, 0.1, 1.9, 1.9, 30, 20, roofOf(col), WOOD); },
};

function drawBuilding(g, b, t, up, selected) {
  const B = BT[b.type], col = G.players[b.owner].color, s = b.size, H = BH[b.type] || 50;
  up(b.tx * TILE, b.ty * TILE);
  const K = isoKit(g);
  // shadow toward lower-right
  g.fillStyle = 'rgba(0,0,0,.22)'; K.poly([K.P(s, 0), K.P(s + 0.5 * H / 40, 0.2), K.P(s + 0.5 * H / 40, s + 0.2), K.P(s, s)], 'rgba(0,0,0,.2)', null);
  if (B.farm) { up(0, 0); drawFarmCrops(g, b, up); return; }
  g.save();
  if (!b.built) {
    // scaffolding poles + clip art to progress
    const p = Math.max(0.05, b.prog);
    for (const [u, v] of [[0.15, 0.15], [s - 0.15, 0.15], [0.15, s - 0.15], [s - 0.15, s - 0.15]]) K.line(K.P(u, v, 0), K.P(u, v, H * 0.8), '#c9a46a', 2.5);
    K.line(K.P(0.15, s - 0.15, H * 0.4), K.P(s - 0.15, s - 0.15, H * 0.4), '#c9a46a', 2); K.line(K.P(s - 0.15, 0.15, H * 0.4), K.P(s - 0.15, s - 0.15, H * 0.4), '#c9a46a', 2);
    const bottom = s * TILE, top = -H - 10;
    g.beginPath(); g.rect(-s * TILE - 20, bottom - (bottom - top) * p, s * TILE * 2 + 40, (bottom - top) * p + 10); g.clip();
  }
  (BLD_ART[b.type] || BLD_ART.generic)(K, col, t, g, b);
  g.restore();
  if (b.hit > 0) { g.globalAlpha = 0.25; K.poly([K.P(0, s), K.P(0, s, H), K.P(0, 0, H), K.P(s, 0, H), K.P(s, 0), K.P(s, s)], '#ff5030', null); g.globalAlpha = 1; }
  if (b.ghost) return;
  // chimney smoke for homes & town halls
  if (b.built && (b.type === 'house' || b.type === 'townhall') && b.owner !== GAIA) {
    const [x, y] = b.type === 'house' ? K.P(1.27, 0.57, 54) : K.P(0.8, 0.8, 60);
    for (let i = 0; i < 4; i++) { const k = (t * 0.4 + i * 0.25 + b.id * 0.13) % 1; g.fillStyle = `rgba(200,200,200,${0.3 * (1 - k)})`; g.beginPath(); g.arc(x + k * 12 + Math.sin(t + i) * 2, y - k * 34, 3 + k * 6, 0, 7); g.fill(); }
  }
  // fire when damaged
  const MH = bMaxHp(b);
  if (b.built && b.hp < MH * 0.5) for (let i = 0; i < (b.hp < MH * 0.25 ? 3 : 1); i++) {
    const [fx, fy] = K.P(s * (0.3 + 0.25 * i), s * (0.6 - 0.2 * i), H * 0.55), fl = Math.sin(t * 12 + i * 2) * 3;
    g.fillStyle = 'rgba(255,140,30,.9)'; g.beginPath(); g.moveTo(fx - 6, fy); g.quadraticCurveTo(fx, fy - 20 - fl, fx + 6, fy); g.fill();
    g.fillStyle = 'rgba(255,230,120,.9)'; g.beginPath(); g.moveTo(fx - 3, fy); g.quadraticCurveTo(fx, fy - 10 - fl, fx + 3, fy); g.fill();
    g.fillStyle = 'rgba(70,70,70,.35)'; g.beginPath(); g.arc(fx + 3, fy - 26 - (t * 22 + i * 9) % 22, 7, 0, 7); g.fill();
  }
  const [, topY] = K.P(s / 2, s / 2, H * 0.9 + 4);
  if (selected || b.hp < MH * 0.999 || !b.built) hpBar(g, 0, topY - 4, Math.max(40, s * 24), b.hp / MH);
  if (GARRISON[b.type] && b.owner === 0) { const n = garrisonCount(b); if (n) { g.fillStyle = 'rgba(0,0,0,.7)'; g.beginPath(); const [, by] = K.P(s / 2, s / 2, H * 0.45); g.roundRect(-18, by - 9, 36, 17, 8); g.fill(); g.fillStyle = '#ffd76a'; g.font = 'bold 12px sans-serif'; g.textAlign = 'center'; g.fillText('🏠' + n, 0, by + 4); } }
  if (b.type === 'townhall' && G.bell && G.bell[b.owner] !== undefined && G.time - G.bell[b.owner] < 4) { g.strokeStyle = `rgba(255,215,106,${1 - ((t * 1.5) % 1)})`; g.lineWidth = 2; g.beginPath(); g.arc(0, topY + 10, 10 + ((t * 1.5) % 1) * 40, 0, 7); g.stroke(); }
  if (b.relics) for (let i = 0; i < b.relics; i++) { const [rx, ry] = K.P(s + 0.1, 0.4 + i * 0.4, 0); drawRelic(g, rx, ry, 0.7); }
  if (!b.built) { g.fillStyle = '#ffd76a'; g.fillRect(-s * 12, topY + 2, s * 24 * b.prog, 3); }
  if (b.built && b.queue && b.queue.length && b.owner === 0) { g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(-s * 12 - 1, topY + 1, s * 24 + 2, 5); g.fillStyle = '#ffd76a'; g.fillRect(-s * 12, topY + 2, s * 24 * (b.qt / b.queue[0].time), 3); }
}

// ---------------------------------------------------------------- units
function drawUnit(g, u, t, up, selected) {
  const T = UT[u.type], col = G.players[u.owner].color;
  const moving = u.moving > 0;
  const bob = moving ? Math.abs(Math.sin(u.walk * 10)) * 1.6 : 0;
  up(u.x, u.y);
  g.fillStyle = 'rgba(0,0,0,.3)'; g.beginPath(); g.ellipse(0, 0, T.r * 1.5, T.r * 0.6, 0, 0, 7); g.fill();
  if (T.cls !== 'animal' && T.tier) { g.strokeStyle = shade(col, 0.2); g.globalAlpha = 0.5; g.lineWidth = 1; g.beginPath(); g.ellipse(0, 0, T.r * 1.5, T.r * 0.6, 0, 0, 7); g.stroke(); g.globalAlpha = 1; }
  g.save(); g.scale(UNIT_SCALE, UNIT_SCALE); g.translate(0, -bob);
  if (u.face < 0) g.scale(-1, 1);
  const swing = u.atkAnim > 0 ? Math.sin((0.3 - u.atkAnim) / 0.3 * Math.PI) : 0;
  const leg = moving ? Math.sin(u.walk * 10) * 2 : 0;
  (UNIT_ART[u.type] || UNIT_ART.inf)(g, col, swing, u, t, leg);
  g.restore();
  if (u.hit > 0) { g.fillStyle = 'rgba(255,60,40,.35)'; g.beginPath(); g.arc(0, -12 * UNIT_SCALE, T.r * 1.6, 0, 7); g.fill(); }
  if (u.relic) drawRelic(g, 0, -unitTall(u) * UNIT_SCALE - 2, 0.6);
  if (u.healed > 0) { u.healed -= 1 / 60; g.fillStyle = 'rgba(140,255,170,.8)'; for (let i = 0; i < 3; i++) { const k = (t * 1.5 + i / 3) % 1; g.fillRect(-6 + i * 6, -10 - k * 26, 2, 5); g.fillRect(-7.5 + i * 6, -8.5 - k * 26, 5, 2); } }
  if (u.state === 'heal' && u.working > 0) { g.strokeStyle = 'rgba(255,240,170,.6)'; g.lineWidth = 1; g.beginPath(); g.arc(0, -16 * UNIT_SCALE, 9 + Math.sin(t * 6) * 2, 0, 7); g.stroke(); }
  if (u.working > 0) workFx(u, t);
  const m = maxHp(u), tall = unitTall(u) * UNIT_SCALE;
  if (selected || u.hp < m) hpBar(g, 0, -tall - 4, Math.max(20, T.r * 3), u.hp / m);
}
const SKIN = '#e3b58c';
function unitTall(u) { const T = UT[u.type]; if (u.type === 'trebuchet') return 44; if (T.cls === 'animal') return u.type === 'deer' ? 22 : 14; return T.cls === 'cav' ? 34 : T.cls === 'siege' ? 28 : 26; }
function person(g, col, o = {}, leg = 0) {
  // legs
  g.lineCap = 'round';
  g.strokeStyle = '#3d2b1b'; g.lineWidth = 2.6; g.beginPath(); g.moveTo(-1.8, -6); g.lineTo(-2 - leg * 0.6, 0); g.moveTo(1.8, -6); g.lineTo(2 + leg * 0.6, 0); g.stroke();
  // body / tunic
  g.beginPath(); g.moveTo(-5, -5); g.lineTo(-4.2, -14); g.quadraticCurveTo(0, -16, 4.2, -14); g.lineTo(5, -5); g.closePath();
  g.fillStyle = o.tunic || col; g.fill(); outline(g, 1);
  g.fillStyle = 'rgba(255,255,255,.18)'; g.fillRect(-4, -13.5, 2.4, 8);
  if (o.mail) { g.fillStyle = 'rgba(200,205,215,.85)'; g.fillRect(-4.2, -14, 8.4, 4.5); }
  g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(-5, -7.5, 10, 1.6); // belt
  // head
  g.beginPath(); g.arc(0, -18.2, 3.7, 0, 7); g.fillStyle = SKIN; g.fill(); outline(g, 1);
  g.fillStyle = '#1b120a'; g.fillRect(1.4, -18.8, 1.2, 1.2);
  if (o.helm) { g.beginPath(); g.arc(0, -19, 4.1, Math.PI, 0); g.lineTo(4.3, -18); g.lineTo(-4.3, -18); g.closePath(); g.fillStyle = o.helm; g.fill(); outline(g, 0.8); }
  if (o.hood) { g.beginPath(); g.arc(-0.4, -19, 4.3, Math.PI * 0.75, Math.PI * 2.05); g.lineTo(-4.4, -15); g.closePath(); g.fillStyle = o.hood; g.fill(); outline(g, 0.8); }
  if (o.hat) { g.beginPath(); g.ellipse(0, -21, 6, 1.8, 0, 0, 7); g.fillStyle = o.hat; g.fill(); outline(g, 0.8); g.beginPath(); g.arc(0, -21.5, 3, Math.PI, 0); g.fill(); }
}
function horse(g, coat, col, leg) {
  g.lineCap = 'round';
  g.strokeStyle = shade(coat, -0.35); g.lineWidth = 2.4;
  g.beginPath(); for (const [x, ph] of [[-9, 0], [-5, 1], [5, 1], [9, 0]]) { const l = (ph ? leg : -leg) * 0.8; g.moveTo(x, -8); g.lineTo(x + l, 0); } g.stroke();
  g.beginPath(); g.ellipse(0, -10.5, 12, 5.8, 0, 0, 7); g.fillStyle = coat; g.fill(); outline(g, 1);
  g.beginPath(); g.moveTo(8, -13); g.lineTo(13, -21); g.lineTo(18.5, -18.5); g.lineTo(17.5, -16); g.lineTo(13, -15.5); g.lineTo(11, -9); g.closePath(); g.fillStyle = coat; g.fill(); outline(g, 1);
  g.fillStyle = '#2a1d12'; g.beginPath(); g.moveTo(-11.5, -12); g.quadraticCurveTo(-16, -9, -14, -3); g.lineTo(-12, -9); g.fill();
  g.fillRect(11.5, -21, 3, 6); // mane
  g.fillStyle = col; g.fillRect(-5, -15.5, 10, 6); g.fillStyle = 'rgba(255,255,255,.3)'; g.fillRect(-5, -15.5, 10, 1.2);
}
function weapon(g, sw, c, len, w) { g.save(); g.translate(4.5, -11); g.rotate(-0.5 + sw * 1.8); g.lineCap = 'round'; g.strokeStyle = '#111'; g.lineWidth = w + 1.4; g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -len); g.stroke(); g.strokeStyle = c; g.lineWidth = w; g.stroke(); g.fillStyle = '#6a4a2a'; g.fillRect(-2.5, -1.5, 5, 2); g.restore(); }
function shield(g, col, x = -5, y = -10) { g.beginPath(); g.moveTo(x - 3.5, y - 5); g.lineTo(x + 3.5, y - 5); g.lineTo(x + 3, y + 2); g.lineTo(x, y + 5); g.lineTo(x - 3, y + 2); g.closePath(); g.fillStyle = col; g.fill(); outline(g, 1); g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(x - 0.6, y - 4.5, 1.2, 8); }
function bow(g, sw, r = 8, wood = '#6b4a2a') {
  g.lineCap = 'round'; g.strokeStyle = wood; g.lineWidth = 1.8; g.beginPath(); g.arc(4, -12, r, -1.25, 1.25); g.stroke();
  g.strokeStyle = '#eee'; g.lineWidth = 0.7; g.beginPath(); g.moveTo(4 + r * Math.cos(-1.25), -12 + r * Math.sin(-1.25)); g.lineTo(4 - sw * 5, -12); g.lineTo(4 + r * Math.cos(1.25), -12 + r * Math.sin(1.25)); g.stroke();
}
const UNIT_ART = {
  worker(g, col, sw, u, t, leg) {
    person(g, col, { tunic: shade(col, 0.3), hat: '#b59a5e' }, leg);
    g.save(); g.translate(4, -11); g.rotate(-0.7 + sw * 1.4 + (u.working > 0 ? Math.sin(G.time * 11) * 0.7 : 0));
    g.strokeStyle = '#6b4a2a'; g.lineWidth = 1.8; g.beginPath(); g.moveTo(0, 2); g.lineTo(0, -10); g.stroke();
    const tool = u.resKind === 'tree' ? 'axe' : (u.resKind === 'gold' || u.resKind === 'stone') ? 'pick' : u.state === 'build' ? 'hammer' : 'basket';
    g.fillStyle = '#b8b8b8';
    if (tool === 'axe') { g.beginPath(); g.moveTo(0, -10); g.lineTo(4.5, -12); g.lineTo(4.5, -6.5); g.closePath(); g.fill(); }
    else if (tool === 'pick') { g.strokeStyle = '#b8b8b8'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(-4, -8); g.quadraticCurveTo(0, -12, 4, -8); g.stroke(); }
    else if (tool === 'hammer') g.fillRect(-2.5, -12, 5, 3);
    g.restore();
    if (u.carry > 1) { g.fillStyle = { food: '#c2263a', wood: '#8b5a2b', gold: '#f2c84b', stone: '#b0b0b0' }[u.carryType] || '#fff'; g.beginPath(); g.arc(-6, -11, 3, 0, 7); g.fill(); outline(g, 0.8); }
  },
  militia(g, col, sw, u, t, leg) { person(g, col, { helm: '#7d7d82' }, leg); shield(g, shade(col, -0.15)); weapon(g, sw, '#c9c9c9', 9, 1.8); },
  spear(g, col, sw, u, t, leg) {
    person(g, col, { helm: '#8f9095' }, leg);
    g.save(); g.translate(3, -11); g.rotate(-0.25 + sw * 0.9); g.lineCap = 'round'; g.strokeStyle = '#6e4f2e'; g.lineWidth = 1.8; g.beginPath(); g.moveTo(-6, 8); g.lineTo(11, -17); g.stroke();
    g.fillStyle = '#e4e4e4'; g.beginPath(); g.moveTo(11, -17); g.lineTo(14.5, -23); g.lineTo(9, -19); g.closePath(); g.fill(); outline(g, 0.7); g.restore();
  },
  sword(g, col, sw, u, t, leg) { person(g, col, { helm: '#b4b8c4', mail: true }, leg); shield(g, col, -5.5, -10); weapon(g, sw, '#f0f0f0', 12, 2); },
  archer(g, col, sw, u, t, leg) { person(g, col, { hood: shade(col, -0.35) }, leg); bow(g, sw); g.fillStyle = '#6b4a2a'; g.fillRect(-6, -16, 2.5, 8); },
  longbow(g, col, sw, u, t, leg) { person(g, col, { hood: '#3d5a2a' }, leg); bow(g, sw, 12, '#5a3a1a'); g.fillStyle = '#6b4a2a'; g.fillRect(-6, -16, 2.5, 9); },
  skirm(g, col, sw, u, t, leg) {
    person(g, col, { tunic: shade(col, 0.15) }, leg); shield(g, '#8a6a3e', -5, -10);
    g.save(); g.translate(3, -14); g.rotate(-1 + sw); g.lineCap = 'round'; g.strokeStyle = '#8b6b3f'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(-4, 5); g.lineTo(9, -9); g.stroke(); g.restore();
  },
  scout(g, col, sw, u, t, leg) { horse(g, '#a87a4a', col, leg); g.translate(-1, -11); person(g, col, { tunic: shade(col, 0.2) }, 0); weapon(g, sw, '#cfcfcf', 9, 1.6); },
  knight(g, col, sw, u, t, leg) {
    horse(g, '#ece4d4', col, leg); g.fillStyle = col; g.fillRect(-12, -12.5, 24, 4.5); outline(g, 0.8);
    g.translate(-1, -11); person(g, col, { helm: '#c8ccd6', mail: true }, 0); g.fillStyle = '#c8ccd6'; g.fillRect(-3.8, -18.5, 7.6, 2);
    shield(g, col, -5.5, -10);
    g.save(); g.translate(3, -10); g.rotate(-1.25 + sw * 0.8); g.lineCap = 'round'; g.strokeStyle = '#3a2a1a'; g.lineWidth = 3.2; g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -24); g.stroke(); g.strokeStyle = '#e1cf9a'; g.lineWidth = 2; g.stroke(); g.restore();
  },
  horsearcher(g, col, sw, u, t, leg) { horse(g, '#6b4a2a', col, leg); g.translate(-1, -11); person(g, col, { hat: '#8a5a2a' }, 0); bow(g, sw, 7, '#4a2a10'); },
  ram(g, col, sw, u, t, leg) {
    for (const wx of [-11, 11]) { g.beginPath(); g.arc(wx, -3, 4.5, 0, 7); g.fillStyle = '#3a2a1a'; g.fill(); g.strokeStyle = '#7a5a35'; g.lineWidth = 1; g.stroke(); }
    g.beginPath(); g.rect(-16, -15, 32, 12); g.fillStyle = '#7a5a35'; g.fill(); outline(g, 1.2);
    for (let x = -12; x < 16; x += 6) { g.strokeStyle = 'rgba(0,0,0,.25)'; g.beginPath(); g.moveTo(x, -15); g.lineTo(x, -3); g.stroke(); }
    g.beginPath(); g.moveTo(-18, -15); g.lineTo(0, -27); g.lineTo(18, -15); g.closePath(); g.fillStyle = roofOf(col); g.fill(); outline(g, 1.2);
    g.fillStyle = '#5a4030'; g.fillRect(12 + sw * 6, -11, 9, 5); g.fillStyle = '#777'; g.fillRect(19 + sw * 6, -12.5, 3.5, 8);
  },
  inf(g, col, sw, u, t, leg) { person(g, col, {}, leg); weapon(g, sw, '#ccc', 9, 1.6); },
};

// ---------------------------------------------------------------- minimap (diamond)
function renderMini(mc) {
  const g = mc.getContext('2d'), W = mc.width, H = mc.height;
  g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#120e09'; g.fillRect(0, 0, W, H);
  g.setTransform(W / (2 * MAP_W), H / (2 * MAP_H), -W / (2 * MAP_W), H / (2 * MAP_H), W / 2, 0);
  g.imageSmoothingEnabled = false;
  g.drawImage(R.miniBase, 0, 0);
  for (const r of G.resources) if (G.explored[idx(r.tx, r.ty)]) { if (r.kind === 'relic') { g.fillStyle = '#fff2a0'; g.fillRect(r.tx - 0.5, r.ty - 0.5, 2, 2); continue; } g.fillStyle = r.kind === 'tree' ? '#1f4a1c' : r.kind === 'gold' ? '#f2c84b' : r.kind === 'stone' ? '#ddd' : '#d24b5a'; g.fillRect(r.tx, r.ty, 1, 1); }
  for (const b of G.buildings) if (b.owner === 0 || G.explored[idx(b.tx, b.ty)]) { g.fillStyle = G.players[b.owner].color; g.fillRect(b.tx, b.ty, b.size, b.size); }
  for (const u of G.units) { if (u.inside) continue; const tx = Math.floor(u.x / TILE), ty = Math.floor(u.y / TILE); if (u.owner === 0 || vis[idx(tx, ty)]) { g.fillStyle = isAnimal(u) && u.owner === GAIA ? '#c8b898' : shade(G.players[u.owner].color, 0.4); g.fillRect(u.x / TILE - 0.6, u.y / TILE - 0.6, 1.6, 1.6); } }
  g.imageSmoothingEnabled = true;
  g.drawImage(R.fog, 0, 0);
  // camera footprint
  const pts = [[0, 0], [R.w, 0], [R.w, R.h], [0, R.h]].map(([x, y]) => s2w(x, y).map(v => v / TILE));
  g.strokeStyle = '#fff'; g.lineWidth = 0.6; g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.stroke();
  if (G.aiState.ping && G.time - G.aiState.ping.t < 4) { const p = G.aiState.ping; g.strokeStyle = '#f33'; g.lineWidth = 1; g.beginPath(); g.arc(p.x / TILE, p.y / TILE, 2 + (G.time * 6) % 4, 0, 7); g.stroke(); }
}


// ---------------------------------------------------------------- particles & work effects
const PART_COL = { tree: ['#c9a064', '#8b5a2b', '#6a8f3a'], gold: ['#ffe27a', '#f2c84b', '#fff6c8'], stone: ['#c8c8c8', '#9a9a9a', '#e8e8e8'], farm: ['#9a7a4a', '#c8b060', '#6e5030'], berry: ['#c2263a', '#5a983f'], carcass: ['#a83a2a', '#e8d0b0'], build: ['#e8c890', '#b08850', '#ffe9a0'] };
function workFx(u, t) {
  if (R.parts.length > 220 || UI.paused) return;
  u._pt = (u._pt || Math.random() * 0.3) - 1 / 60;
  if (u._pt > 0) return;
  const kind = u.state === 'build' ? 'build' : u.state === 'gather' ? u.resKind : null;
  if (!kind || !PART_COL[kind]) return;
  u._pt = kind === 'farm' ? 0.6 : 0.42;
  const cols = PART_COL[kind], n = kind === 'build' ? 2 : 3, fx = u.face || 1;
  for (let i = 0; i < n; i++) R.parts.push({ x: u.x + fx * 6, y: u.y - fx * 6, z: 10 + Math.random() * 6, vx: (Math.random() - 0.5) * 30 + fx * 14, vy: (Math.random() - 0.5) * 30 - fx * 14, vz: 50 + Math.random() * 50, life: 0.5 + Math.random() * 0.3, c: cols[i % cols.length], s: kind === 'gold' ? 1.6 : 2.2 });
}
function drawPart(g, q, up) {
  up(q.x, q.y); g.globalAlpha = Math.min(1, q.life * 3); g.fillStyle = q.c; g.fillRect(-q.s / 2, -q.z - q.s / 2, q.s, q.s); g.globalAlpha = 1;
}
function drawRelic(g, x, y, sc = 1) {
  g.save(); g.translate(x, y); g.scale(sc, sc);
  const tt = performance.now() / 1000, glow = 0.35 + Math.sin(tt * 3) * 0.15;
  const gr = g.createRadialGradient(0, -10, 2, 0, -10, 18); gr.addColorStop(0, `rgba(255,240,170,${glow})`); gr.addColorStop(1, 'rgba(255,240,170,0)');
  g.fillStyle = gr; g.beginPath(); g.arc(0, -10, 18, 0, 7); g.fill();
  g.fillStyle = 'rgba(0,0,0,.3)'; g.beginPath(); g.ellipse(0, 0, 9, 3.5, 0, 0, 7); g.fill();
  // little ornate chest
  g.fillStyle = '#7a4a22'; g.fillRect(-8, -11, 16, 10); outline(g, 1);
  g.strokeStyle = 'rgba(25,18,10,.6)'; g.lineWidth = 1; g.strokeRect(-8, -11, 16, 10);
  g.beginPath(); g.moveTo(-8, -11); g.quadraticCurveTo(0, -19, 8, -11); g.closePath(); g.fillStyle = '#93602f'; g.fill(); g.stroke();
  g.fillStyle = '#f2c84b'; g.fillRect(-8, -8, 16, 1.6); g.fillRect(-1.2, -16, 2.4, 15); g.fillRect(-3, -13, 6, 1.6);
  g.fillStyle = '#fff6c8'; g.fillRect(-0.6, -15, 1.2, 1.2);
  g.restore();
}
function drawCarcass(g, r) {
  const f = Math.max(0.25, r.amt / (UT[r.animal] ? UT[r.animal].food : 150));
  g.fillStyle = 'rgba(110,30,25,.55)'; g.beginPath(); g.ellipse(0, 2, 13 * f + 4, 5, 0, 0, 7); g.fill();
  g.save(); g.scale(UNIT_SCALE * (r.face || 1), UNIT_SCALE); g.translate(0, 3); g.rotate(Math.PI); g.scale(-1, 1); g.translate(0, 8);
  const A = UNIT_ART[r.animal]; if (A) { g.scale(1, 0.8); A(g, '#999', 0, { state: 'dead', walk: 0, dead: true }, 0, 0); }
  g.restore();
  g.fillStyle = '#f1e6d8'; for (let i = 0; i < 3 * f; i++) g.fillRect(-5 + i * 4, -6, 1.6, 4);
}

// ---------------------------------------------------------------- more unit art
function helm(g, c, crest) { g.beginPath(); g.arc(0, -19, 4.3, Math.PI, 0); g.lineTo(4.5, -17.4); g.lineTo(-4.5, -17.4); g.closePath(); g.fillStyle = c; g.fill(); outline(g, 0.8); if (crest) { g.fillStyle = crest; g.beginPath(); g.moveTo(-1, -23); g.quadraticCurveTo(-7, -26, -9, -20); g.lineTo(-2, -21.5); g.closePath(); g.fill(); } }
function visor(g) { g.fillStyle = '#1a1a1e'; g.fillRect(0.6, -19.4, 3.6, 1.1); }
function cape(g, col, sw) { g.beginPath(); g.moveTo(-3.5, -14.5); g.quadraticCurveTo(-8 - Math.sin(performance.now() / 200) * 1.2, -9, -7, -3); g.lineTo(-3, -5); g.closePath(); g.fillStyle = shade(col, -0.35); g.fill(); outline(g, 0.8); }
function polearm(g, sw, len, head) {
  g.save(); g.translate(3, -11); g.rotate(-0.25 + sw * 0.9); g.lineCap = 'round'; g.strokeStyle = '#6e4f2e'; g.lineWidth = 1.8; g.beginPath(); g.moveTo(-6, 8); g.lineTo(len * 0.6, -len); g.stroke();
  const hx = len * 0.6, hy = -len; g.fillStyle = '#e4e4e4';
  if (head === 'halberd') { g.beginPath(); g.moveTo(hx, hy); g.lineTo(hx + 4, hy - 7); g.lineTo(hx - 1, hy - 2); g.closePath(); g.fill(); g.beginPath(); g.moveTo(hx - 1, hy + 1); g.quadraticCurveTo(hx - 8, hy, hx - 6, hy + 7); g.lineTo(hx + 1, hy + 4); g.closePath(); g.fill(); outline(g, 0.7); }
  else { g.beginPath(); g.moveTo(hx, hy); g.lineTo(hx + 3.5, hy - 6); g.lineTo(hx - 2, hy - 2); g.closePath(); g.fill(); outline(g, 0.7); }
  g.restore();
}
function catapultArt(g, col, sw, u, heavy) {
  const k = heavy ? 1.15 : 1;
  for (const wx of [-10 * k, 10 * k]) { g.beginPath(); g.arc(wx, -3, 4 * k, 0, 7); g.fillStyle = '#3a2a1a'; g.fill(); g.strokeStyle = '#7a5a35'; g.lineWidth = 1; g.stroke(); }
  g.fillStyle = '#7a5a35'; g.fillRect(-15 * k, -9, 30 * k, 5); outline(g, 1);
  g.fillStyle = '#5a4026'; g.fillRect(-4, -20, 3, 12); g.fillRect(2, -20, 3, 12);
  const arm = u.atkAnim > 0 ? -1.4 + sw * 0.2 : (u.cd > 1 ? -0.2 : -0.2);
  g.save(); g.translate(0, -16); g.rotate(arm + 1.2); g.strokeStyle = '#6b4a2a'; g.lineWidth = 2.6; g.beginPath(); g.moveTo(0, 0); g.lineTo(-18 * k, 0); g.stroke();
  g.fillStyle = '#4a3020'; g.beginPath(); g.arc(-18 * k, 0, 3.4, 0, 7); g.fill(); if (!(u.atkAnim > 0) && u.cd < 2.5) { g.fillStyle = '#8d867a'; g.beginPath(); g.arc(-18 * k, -2, 2.8, 0, 7); g.fill(); }
  g.restore();
  if (heavy) { g.fillStyle = col; g.fillRect(-14, -9, 6, 3); g.fillStyle = '#aaa'; g.fillRect(8, -9, 6, 2); }
  else { g.fillStyle = col; g.fillRect(-13, -8.5, 5, 3); }
}
function sheepArt(g, col, sw, u, t, leg, wool = '#f2eee4') {
  g.lineCap = 'round'; g.strokeStyle = '#3a3028'; g.lineWidth = 1.8;
  g.beginPath(); for (const [x, ph] of [[-5, 0], [-2, 1], [3, 1], [6, 0]]) { const l = (ph ? leg : -leg) * 0.6; g.moveTo(x, -4); g.lineTo(x + l, 0); } g.stroke();
  for (const [x, y, r] of [[-4, -7, 4], [0, -8.5, 4.4], [4, -7, 4], [0, -5.5, 4], [-2, -9.5, 3]]) { g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = wool; g.fill(); }
  g.beginPath(); g.ellipse(0, -7, 8.2, 4.8, 0, 0, 7); outline(g, 0.9);
  const graze = u.state === 'idle' && !u.dead && Math.sin(t * 0.7 + u.id) > 0.3;
  g.beginPath(); g.ellipse(9, graze ? -3 : -9, 2.8, 2.2, graze ? 0.6 : 0.2, 0, 7); g.fillStyle = '#3a3028'; g.fill();
  if (u.owner !== undefined && u.owner !== GAIA && !u.dead) { g.fillStyle = col; g.fillRect(5.5, graze ? -6 : -10, 2.4, 3); }
}
Object.assign(UNIT_ART, {
  worker(g, col, sw, u, t, leg) {
    const busy = u.working > 0, tt = performance.now() / 1000;
    const kind = u.state === 'build' ? 'build' : u.resKind;
    const kneel = busy && (kind === 'berry' || kind === 'carcass');
    if (kneel) g.translate(0, 2.5);
    person(g, col, { tunic: shade(col, 0.3), hat: '#b59a5e' }, kneel ? 0 : leg);
    let tool = kind === 'tree' ? 'axe' : (kind === 'gold' || kind === 'stone') ? 'pick' : kind === 'build' ? 'hammer' : kind === 'farm' ? 'hoe' : kind === 'carcass' ? 'knife' : (u.state === 'hunt' ? 'spear' : 'basket');
    if (u.state === 'attack') tool = 'axe';
    let rot = -0.7 + sw * 1.4;
    if (busy) {
      if (tool === 'axe') rot = -1.6 + Math.max(0, Math.sin(tt * 7)) * 2.0;        // big horizontal chops
      else if (tool === 'pick') rot = -2.2 + Math.abs(Math.sin(tt * 5)) * 2.4;      // overhead strikes
      else if (tool === 'hammer') rot = -1.2 + Math.abs(Math.sin(tt * 10)) * 1.4;   // quick taps
      else if (tool === 'hoe') rot = -0.9 + Math.abs(Math.sin(tt * 3.2)) * 1.6;     // slow hoeing
      else if (tool === 'knife') rot = 0.6 + Math.sin(tt * 9) * 0.5;
      else rot = 0.3 + Math.sin(tt * 4) * 0.4;                                      // picking berries
    }
    g.save(); g.translate(4, -11); g.rotate(rot);
    g.strokeStyle = '#6b4a2a'; g.lineWidth = 1.8; g.lineCap = 'round';
    if (tool !== 'basket' && tool !== 'knife') { g.beginPath(); g.moveTo(0, 2); g.lineTo(0, tool === 'hoe' || tool === 'spear' ? -14 : -10); g.stroke(); }
    g.fillStyle = '#b8b8b8';
    if (tool === 'axe') { g.beginPath(); g.moveTo(0, -10); g.lineTo(4.5, -12); g.lineTo(4.5, -6.5); g.closePath(); g.fill(); outline(g, 0.6); }
    else if (tool === 'pick') { g.strokeStyle = '#b8b8b8'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(-4.5, -7.5); g.quadraticCurveTo(0, -12, 4.5, -7.5); g.stroke(); }
    else if (tool === 'hammer') { g.fillRect(-2.5, -12, 5, 3); }
    else if (tool === 'hoe') { g.fillRect(0, -14.5, 4.5, 1.8); }
    else if (tool === 'spear') { g.beginPath(); g.moveTo(0, -14); g.lineTo(1.5, -18); g.lineTo(-1.5, -18); g.closePath(); g.fill(); g.beginPath(); g.moveTo(-1.6, -16); g.lineTo(0, -20); g.lineTo(1.6, -16); g.fill(); }
    else if (tool === 'knife') { g.fillRect(-0.6, -6, 1.4, 6); }
    g.restore();
    if (tool === 'basket' || (u.carryType === 'food' && u.carry > 1)) { g.fillStyle = '#a77a4c'; g.beginPath(); g.moveTo(-9, -10); g.lineTo(-3, -10); g.lineTo(-4, -5); g.lineTo(-8, -5); g.closePath(); g.fill(); outline(g, 0.7); if (u.carry > 1) { g.fillStyle = '#c2263a'; g.beginPath(); g.arc(-6, -10.5, 2.2, 0, 7); g.fill(); } }
    else if (u.carry > 1) {
      const c = u.carryType;
      if (c === 'wood') { g.fillStyle = '#8b5a2b'; for (let i = 0; i < Math.min(3, u.carry / 3); i++) { g.fillRect(-10, -14 + i * 2.6, 9, 2.2); } }
      else { g.fillStyle = c === 'gold' ? '#f2c84b' : '#b0b0b0'; g.beginPath(); g.arc(-6, -11, 3.2, 0, 7); g.fill(); outline(g, 0.8); }
    }
  },
  militia(g, col, sw, u, t, leg) { person(g, col, { helm: '#7d7d82' }, leg); shield(g, shade(col, -0.15)); weapon(g, sw, '#c9c9c9', 9, 1.8); },
  footman(g, col, sw, u, t, leg) { person(g, col, { mail: true }, leg); helm(g, '#8f939c'); shield(g, col, -5.5, -10); weapon(g, sw, '#e0e0e0', 10, 1.9); },
  swordsman(g, col, sw, u, t, leg) { person(g, col, { mail: true }, leg); helm(g, '#b4b8c4'); visor(g); shield(g, col, -5.5, -10); g.fillStyle = '#f2c84b'; g.fillRect(-6.1, -11, 1.2, 2); weapon(g, sw, '#f4f4f4', 12, 2.1); },
  blademaster(g, col, sw, u, t, leg) { cape(g, col, sw); person(g, col, { mail: true }, leg); helm(g, '#d2d6df', shade(col, 0.1)); visor(g); shield(g, col, -5.8, -10); g.fillStyle = '#f2c84b'; g.fillRect(-6.4, -12, 1.4, 4); weapon(g, sw, '#ffffff', 14, 2.4); },
  spear(g, col, sw, u, t, leg) { person(g, col, { helm: '#8f9095' }, leg); polearm(g, sw, 22, 'spear'); },
  pikeman(g, col, sw, u, t, leg) { person(g, col, { mail: true }, leg); helm(g, '#a0a4ae'); polearm(g, sw, 27, 'spear'); },
  halberd(g, col, sw, u, t, leg) { person(g, col, { mail: true }, leg); helm(g, '#c0c4ce', shade(col, 0.1)); visor(g); polearm(g, sw, 27, 'halberd'); },
  archer(g, col, sw, u, t, leg) { person(g, col, { hood: shade(col, -0.35) }, leg); bow(g, sw); g.fillStyle = '#6b4a2a'; g.fillRect(-6, -16, 2.5, 8); },
  crossbow(g, col, sw, u, t, leg) {
    person(g, col, { hat: '#6b4a2a' }, leg); g.fillStyle = '#6b4a2a'; g.fillRect(-6, -16, 2.5, 8);
    g.save(); g.translate(4, -12); g.rotate(-0.1 - sw * 0.2); g.fillStyle = '#7a5530'; g.fillRect(-2, -1, 11, 2.2); g.strokeStyle = '#4a3020'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(7, -5); g.quadraticCurveTo(9, 0, 7, 5); g.stroke(); g.restore();
  },
  marksman(g, col, sw, u, t, leg) {
    person(g, col, { mail: true }, leg); helm(g, '#9aa0aa'); g.fillStyle = '#6b4a2a'; g.fillRect(-6, -16, 2.5, 9);
    g.save(); g.translate(4, -12); g.rotate(-0.1 - sw * 0.2); g.fillStyle = '#5a3a1a'; g.fillRect(-2, -1, 12, 2.4); g.strokeStyle = '#b8b8b8'; g.lineWidth = 1.8; g.beginPath(); g.moveTo(8, -6); g.quadraticCurveTo(10.5, 0, 8, 6); g.stroke(); g.restore();
  },
  skirm(g, col, sw, u, t, leg) {
    person(g, col, { tunic: shade(col, 0.15) }, leg); shield(g, '#8a6a3e', -5, -10);
    g.save(); g.translate(3, -14); g.rotate(-1 + sw); g.lineCap = 'round'; g.strokeStyle = '#8b6b3f'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(-4, 5); g.lineTo(9, -9); g.stroke(); g.restore();
  },
  javelin(g, col, sw, u, t, leg) {
    person(g, col, { tunic: shade(col, 0.15), mail: true }, leg); helm(g, '#8a8e96'); shield(g, '#a07a46', -5.5, -10);
    g.fillStyle = '#8b6b3f'; for (let i = 0; i < 3; i++) g.fillRect(-9 + i, -20, 1, 10);
    g.save(); g.translate(3, -14); g.rotate(-1 + sw); g.lineCap = 'round'; g.strokeStyle = '#8b6b3f'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(-4, 5); g.lineTo(10, -10); g.stroke(); g.fillStyle = '#ddd'; g.fillRect(9, -12, 2.5, 2.5); g.restore();
  },
  scout(g, col, sw, u, t, leg) { horse(g, '#a87a4a', col, leg); g.translate(-1, -11); person(g, col, { tunic: shade(col, 0.2) }, 0); weapon(g, sw, '#cfcfcf', 9, 1.6); },
  lightrider(g, col, sw, u, t, leg) { horse(g, '#8a5a32', col, leg); g.translate(-1, -11); cape(g, col, sw); person(g, col, { tunic: shade(col, 0.2), mail: true }, 0); helm(g, '#9ca0aa'); weapon(g, sw, '#e8e8e8', 11, 1.8); },
  lancer(g, col, sw, u, t, leg) {
    horse(g, '#5a3a22', col, leg); g.translate(-1, -11); cape(g, col, sw); person(g, col, { mail: true }, 0); helm(g, '#c0c4ce', shade(col, 0.15));
    g.save(); g.translate(3, -10); g.rotate(-1.15 + sw * 0.8); g.lineCap = 'round'; g.strokeStyle = '#3a2a1a'; g.lineWidth = 2.4; g.beginPath(); g.moveTo(0, 2); g.lineTo(0, -24); g.stroke(); g.fillStyle = col; g.fillRect(0, -22, 5, 3); g.restore();
  },
  knight(g, col, sw, u, t, leg) {
    horse(g, '#ece4d4', col, leg); g.fillStyle = col; g.fillRect(-12, -12.5, 24, 4.5); outline(g, 0.8);
    g.translate(-1, -11); person(g, col, { helm: '#c8ccd6', mail: true }, 0); g.fillStyle = '#c8ccd6'; g.fillRect(-3.8, -18.5, 7.6, 2);
    shield(g, col, -5.5, -10);
    g.save(); g.translate(3, -10); g.rotate(-1.25 + sw * 0.8); g.lineCap = 'round'; g.strokeStyle = '#3a2a1a'; g.lineWidth = 3.2; g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -24); g.stroke(); g.strokeStyle = '#e1cf9a'; g.lineWidth = 2; g.stroke(); g.restore();
  },
  heavyknight(g, col, sw, u, t, leg) {
    horse(g, '#d9dde4', col, leg); g.fillStyle = col; g.fillRect(-13, -13, 26, 6); outline(g, 0.8); g.fillStyle = '#f2c84b'; g.fillRect(-13, -8, 26, 1.2);
    g.fillStyle = '#c0c4ce'; g.fillRect(12, -21, 5, 4);
    g.translate(-1, -11); cape(g, col, sw); person(g, col, { mail: true }, 0); helm(g, '#e0e4ec', '#f2c84b'); visor(g);
    shield(g, col, -5.5, -10); g.fillStyle = '#f2c84b'; g.fillRect(-6.1, -12, 1.2, 4);
    g.save(); g.translate(3, -10); g.rotate(-1.25 + sw * 0.8); g.lineCap = 'round'; g.strokeStyle = '#3a2a1a'; g.lineWidth = 3.6; g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -27); g.stroke(); g.strokeStyle = '#f0e0a8'; g.lineWidth = 2.2; g.stroke(); g.restore();
  },
  horsearcher(g, col, sw, u, t, leg) { horse(g, '#6b4a2a', col, leg); g.translate(-1, -11); person(g, col, { hat: '#8a5a2a' }, 0); bow(g, sw, 7, '#4a2a10'); },
  horsearcherElite(g, col, sw, u, t, leg) { horse(g, '#3a2a1e', col, leg); g.fillStyle = '#f2c84b'; g.fillRect(-5, -9.5, 10, 1.2); g.translate(-1, -11); cape(g, col, sw); person(g, col, { mail: true }, 0); helm(g, '#b8a070', '#c33'); bow(g, sw, 8, '#2a1a08'); },
  longbow(g, col, sw, u, t, leg) { person(g, col, { hood: '#3d5a2a' }, leg); bow(g, sw, 12, '#5a3a1a'); g.fillStyle = '#6b4a2a'; g.fillRect(-6, -16, 2.5, 9); },
  longbowElite(g, col, sw, u, t, leg) { cape(g, '#3d5a2a', sw); person(g, col, { hood: '#2d4a1e', mail: true }, leg); bow(g, sw, 13, '#3a2210'); g.fillStyle = '#6b4a2a'; g.fillRect(-6, -17, 2.5, 10); g.fillStyle = '#f2c84b'; g.fillRect(-5, -6.5, 10, 1); },
  ram(g, col, sw, u, t, leg) {
    for (const wx of [-11, 11]) { g.beginPath(); g.arc(wx, -3, 4.5, 0, 7); g.fillStyle = '#3a2a1a'; g.fill(); g.strokeStyle = '#7a5a35'; g.lineWidth = 1; g.stroke(); }
    g.beginPath(); g.rect(-16, -15, 32, 12); g.fillStyle = '#7a5a35'; g.fill(); outline(g, 1.2);
    for (let x = -12; x < 16; x += 6) { g.strokeStyle = 'rgba(0,0,0,.25)'; g.beginPath(); g.moveTo(x, -15); g.lineTo(x, -3); g.stroke(); }
    g.beginPath(); g.moveTo(-18, -15); g.lineTo(0, -27); g.lineTo(18, -15); g.closePath(); g.fillStyle = roofOf(col); g.fill(); outline(g, 1.2);
    g.fillStyle = '#5a4030'; g.fillRect(12 + sw * 6, -11, 9, 5); g.fillStyle = '#777'; g.fillRect(19 + sw * 6, -12.5, 3.5, 8);
  },
  ironram(g, col, sw, u, t, leg) {
    UNIT_ART.ram(g, col, sw, u, t, leg);
    g.fillStyle = 'rgba(150,155,165,.9)'; g.beginPath(); g.moveTo(-18, -15); g.lineTo(0, -27); g.lineTo(18, -15); g.lineTo(14, -15); g.lineTo(0, -24); g.lineTo(-14, -15); g.closePath(); g.fill();
    g.fillStyle = '#9aa0aa'; g.fillRect(-16, -9, 32, 2); g.fillStyle = '#444'; g.beginPath(); g.moveTo(22.5 + sw * 6, -14); g.lineTo(26 + sw * 6, -8.5); g.lineTo(22.5 + sw * 6, -3); g.fill();
  },
  catapult(g, col, sw, u) { catapultArt(g, col, sw, u, false); },
  heavycat(g, col, sw, u) { catapultArt(g, col, sw, u, true); },
  trebuchet(g, col, sw, u, t) {
    g.fillStyle = '#6b4a2a'; g.fillRect(-18, -6, 36, 4); outline(g, 1);
    g.strokeStyle = '#5a4026'; g.lineWidth = 3; g.beginPath(); g.moveTo(-10, -4); g.lineTo(0, -34); g.lineTo(10, -4); g.stroke();
    const firing = u.atkAnim > 0, a = firing ? -0.9 + (1 - u.atkAnim / 0.3) * 2.2 : (u.cd > 2 ? 1.1 : -0.9);
    g.save(); g.translate(0, -32); g.rotate(a); g.strokeStyle = '#7a5a35'; g.lineWidth = 2.8; g.beginPath(); g.moveTo(-10, 0); g.lineTo(24, 0); g.stroke();
    g.fillStyle = '#555'; g.fillRect(-15, -1, 8, 9); outline(g, 1); g.strokeStyle = '#ccc'; g.lineWidth = 0.8; g.beginPath(); g.moveTo(24, 0); g.lineTo(24, 8); g.stroke(); g.restore();
    g.fillStyle = col; g.fillRect(-16, -8, 6, 3); for (const wx of [-14, 14]) { g.beginPath(); g.arc(wx, -2, 3, 0, 7); g.fillStyle = '#3a2a1a'; g.fill(); }
  },
  monk(g, col, sw, u, t, leg) {
    g.lineCap = 'round'; g.strokeStyle = '#3d2b1b'; g.lineWidth = 2.4; g.beginPath(); g.moveTo(-1.5, -4); g.lineTo(-1.8 - leg * 0.5, 0); g.moveTo(1.5, -4); g.lineTo(1.8 + leg * 0.5, 0); g.stroke();
    g.beginPath(); g.moveTo(-5.5, -2); g.lineTo(-4, -15); g.quadraticCurveTo(0, -17, 4, -15); g.lineTo(5.5, -2); g.closePath(); g.fillStyle = '#c9b48a'; g.fill(); outline(g, 1);
    g.fillStyle = col; g.fillRect(-0.8, -15, 1.6, 12); g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(-5, -8, 10, 1.4);
    g.beginPath(); g.arc(0, -18.4, 3.6, 0, 7); g.fillStyle = SKIN; g.fill(); outline(g, 1);
    g.beginPath(); g.arc(-0.4, -19, 4.4, Math.PI * 0.7, Math.PI * 2.1); g.lineTo(-4.6, -14.6); g.closePath(); g.fillStyle = '#a8946a'; g.fill(); outline(g, 0.8);
    g.strokeStyle = '#6b4a2a'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(6, -2); g.lineTo(6, -24); g.stroke();
    g.fillStyle = '#f2c84b'; g.fillRect(4.5, -26, 3, 3);
  },
  sheep: sheepArt,
  deer(g, col, sw, u, t, leg) {
    g.lineCap = 'round'; g.strokeStyle = '#5a3a22'; g.lineWidth = 1.5;
    g.beginPath(); for (const [x, ph] of [[-6, 0], [-3, 1], [4, 1], [7, 0]]) { const l = (ph ? leg : -leg) * 1.0; g.moveTo(x, -8); g.lineTo(x + l, 0); } g.stroke();
    g.beginPath(); g.ellipse(0, -10, 9, 4, 0, 0, 7); g.fillStyle = '#a8703e'; g.fill(); outline(g, 0.9);
    g.fillStyle = '#f2e6d0'; g.beginPath(); g.ellipse(-8, -11, 2, 2.4, 0, 0, 7); g.fill();
    g.beginPath(); g.moveTo(6, -12); g.lineTo(10, -19); g.lineTo(13.5, -18); g.lineTo(11, -14); g.closePath(); g.fillStyle = '#a8703e'; g.fill(); outline(g, 0.8);
    g.strokeStyle = '#6a4a2a'; g.lineWidth = 1; g.beginPath(); g.moveTo(10, -19); g.lineTo(8, -25); g.moveTo(9, -22.5); g.lineTo(6.5, -24); g.moveTo(11, -19); g.lineTo(12, -25); g.stroke();
    g.fillStyle = '#e8d8c0'; for (let i = 0; i < 4; i++) g.fillRect(-4 + i * 2.6, -12.5 + (i % 2), 1, 1);
  },
  boar(g, col, sw, u, t, leg) {
    g.lineCap = 'round'; g.strokeStyle = '#2a1e16'; g.lineWidth = 2.2;
    g.beginPath(); for (const [x, ph] of [[-6, 0], [-3, 1], [3, 1], [6, 0]]) { const l = (ph ? leg : -leg) * 0.7; g.moveTo(x, -4); g.lineTo(x + l, 0); } g.stroke();
    g.beginPath(); g.ellipse(-1, -8, 10, 5.5, 0, 0, 7); g.fillStyle = '#4a3628'; g.fill(); outline(g, 1);
    g.fillStyle = '#2e2018'; g.beginPath(); g.moveTo(-8, -12); for (let i = 0; i < 6; i++) g.lineTo(-7 + i * 2.6, -14 - (i % 2) * 2); g.lineTo(6, -11); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(7, -11); g.lineTo(13, -7); g.lineTo(13, -4); g.lineTo(7, -4); g.closePath(); g.fillStyle = '#4a3628'; g.fill(); outline(g, 0.8);
    g.strokeStyle = '#f2ead8'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(11.5, -5); g.quadraticCurveTo(13, -9, 11, -10); g.stroke();
    if (u.hit > 0 || u.state === 'attack') { g.fillStyle = '#ff4a2a'; g.fillRect(9, -9.5, 1.3, 1.3); }
  },
  wolf(g, col, sw, u, t, leg) {
    g.lineCap = 'round'; g.strokeStyle = '#3a3a40'; g.lineWidth = 1.8;
    g.beginPath(); for (const [x, ph] of [[-6, 0], [-3, 1], [4, 1], [7, 0]]) { const l = (ph ? leg : -leg) * 1.0; g.moveTo(x, -6); g.lineTo(x + l, 0); } g.stroke();
    g.beginPath(); g.ellipse(0, -8, 9, 4, 0, 0, 7); g.fillStyle = '#6e6e76'; g.fill(); outline(g, 0.9);
    g.beginPath(); g.moveTo(-8, -9); g.quadraticCurveTo(-14, -10, -15, -5); g.lineTo(-9, -7); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(6, -10); g.lineTo(10, -14); g.lineTo(15, -11); g.lineTo(15, -9); g.lineTo(9, -7); g.closePath(); g.fillStyle = '#7a7a82'; g.fill(); outline(g, 0.8);
    g.fillStyle = '#5a5a62'; g.beginPath(); g.moveTo(9, -13); g.lineTo(9.5, -17); g.lineTo(11.5, -14); g.fill();
    g.fillStyle = '#ffd34a'; g.fillRect(11.5, -12, 1.2, 1.2);
  },
});
UNIT_ART.sword = UNIT_ART.swordsman;

// ---------------------------------------------------------------- more buildings
function wallLinks(b) { // neighbouring wall/gate segments of the same owner
  const at = (x, y) => { if (!inMap(x, y)) return false; const e = ent(tileEnt[idx(x, y)]); return e && e.k === 'b' && e.owner === b.owner && (BT[e.type].wall || BT[e.type].gate || e.type === 'tower'); };
  return { e: at(b.tx + 1, b.ty), w: at(b.tx - 1, b.ty), s: at(b.tx, b.ty + 1), n: at(b.tx, b.ty - 1) };
}
Object.assign(BLD_ART, {
  palisade(K, col, t, g, b) {
    const L = b && b.tx !== undefined && entById.has(b.id) ? wallLinks(b) : {};
    const stake = (u, v) => { K.box(u - 0.09, v - 0.09, u + 0.09, v + 0.09, 0, 24, '#8a6238'); const [x, y] = K.P(u, v, 24); K.poly([[x - 3, y + 1], [x, y - 6], [x + 3, y + 1]], '#a8794a'); };
    const pts = [[0.5, 0.5]];
    if (L.n) pts.unshift([0.5, 0.15]); if (L.w) pts.unshift([0.15, 0.5]);
    if (L.e) pts.push([0.85, 0.5]); if (L.s) pts.push([0.5, 0.85]);
    pts.sort((a, b2) => (a[0] + a[1]) - (b2[0] + b2[1]));
    for (const [u, v] of pts) stake(u, v);
    K.line(K.P(0.2, 0.5, 14), K.P(0.8, 0.5, 14), '#5a3a1e', 1.5);
    void col; void t; void g;
  },
  wall(K, col, t, g, b) {
    const L = b && entById.has(b.id) ? wallLinks(b) : {}, h = 30, S2 = '#b2ad9f';
    const u0 = L.w ? 0 : 0.22, u1 = L.e ? 1 : 0.78, v0 = L.n ? 0 : 0.22, v1 = L.s ? 1 : 0.78;
    if (L.w || L.e) { K.box(u0, 0.25, u1, 0.75, 0, h, S2); K.courses(u0, 0.25, u1, 0.75, 0, h, 7); K.crenels(u0, 0.25, u1, 0.75, h, S2, 0.17); }
    if (L.n || L.s) { K.box(0.25, v0, 0.75, v1, 0, h, S2); K.courses(0.25, v0, 0.75, v1, 0, h, 7); K.crenels(0.25, v0, 0.75, v1, h, S2, 0.17); }
    if (!(L.w || L.e || L.n || L.s) || ((L.w || L.e) && (L.n || L.s))) { K.box(0.18, 0.18, 0.82, 0.82, 0, h + 6, STONE); K.courses(0.18, 0.18, 0.82, 0.82, 0, h + 6, 7); K.crenels(0.18, 0.18, 0.82, 0.82, h + 6, STONE, 0.16); }
    void col; void t; void g;
  },
  gate(K, col, t, g, b) {
    const L = b && entById.has(b.id) ? wallLinks(b) : {}, alongV = (L.n || L.s) && !(L.w || L.e);
    if (alongV) { K.box(0.2, 0, 0.8, 0.22, 0, 44, STONE); K.box(0.2, 0.78, 0.8, 1, 0, 44, STONE); K.box(0.22, 0.22, 0.78, 0.78, 30, 40, STONE_D); K.onR(0.78, 0.25, 0.75, 0, 30, '#5a3a1e'); K.crenels(0.2, 0, 0.8, 1, 44, STONE, 0.18); }
    else { K.box(0, 0.2, 0.22, 0.8, 0, 44, STONE); K.box(0.78, 0.2, 1, 0.8, 0, 44, STONE); K.box(0.22, 0.22, 0.78, 0.78, 30, 40, STONE_D); K.onL(0.25, 0.75, 0.78, 0, 30, '#5a3a1e'); K.crenels(0, 0.2, 1, 0.8, 44, STONE, 0.18); }
    K.flag(0.5, 0.5, 46, col, t, 14);
  },
  market(K, col, t, g) {
    K.box(0.2, 0.2, 2.8, 1.4, 0, 30, PLASTER, false); K.timber(0.2, 0.2, 2.8, 1.4, 0, 30); K.door(1.3, 1.7, 1.4, 18);
    K.gable(0.1, 0.1, 2.9, 1.5, 30, 20, roofOf(col), PLASTER);
    // stalls with striped awnings
    for (const [u, c] of [[0.35, '#c33'], [1.35, '#e8c23a'], [2.3, '#3a7ac3']]) {
      K.box(u, 1.9, u + 0.6, 2.5, 0, 9, '#8a6238');
      for (let i = 0; i < 4; i++) K.poly([K.P(u + i * 0.15, 1.85, 18), K.P(u + (i + 1) * 0.15, 1.85, 18), K.P(u + (i + 1) * 0.15, 2.6, 13), K.P(u + i * 0.15, 2.6, 13)], i % 2 ? '#f4ecd8' : c);
      K.line(K.P(u, 2.6, 0), K.P(u, 2.6, 13), '#5a3a1e', 1.5); K.line(K.P(u + 0.6, 2.6, 0), K.P(u + 0.6, 2.6, 13), '#5a3a1e', 1.5);
      const [x, y] = K.P(u + 0.3, 2.2, 10); for (let k = 0; k < 3; k++) { g.fillStyle = ['#e05a3a', '#f2c84b', '#7ab83a'][(k + Math.round(u)) % 3]; g.beginPath(); g.arc(x - 4 + k * 4, y, 2.2, 0, 7); g.fill(); }
    }
    K.flag(2.9, 0.1, 54, col, t);
  },
  monastery(K, col, t, g) {
    K.box(0.15, 0.6, 2.4, 2.85, 0, 34, PLASTER); K.courses(0.15, 0.6, 2.4, 2.85, 0, 34, 11);
    for (const u of [0.5, 1.1, 1.7]) { K.onL(u, u + 0.25, 2.85, 14, 28, '#3b5570'); }
    K.door(1.0, 1.55, 2.85, 22, '#4a2a14');
    K.gable(0.05, 0.5, 2.5, 2.95, 34, 24, roofOf(col), PLASTER);
    // bell tower
    K.box(2.3, 0.2, 2.95, 0.85, 0, 74, PLASTER); K.courses(2.3, 0.2, 2.95, 0.85, 0, 74, 11);
    K.onL(2.45, 2.8, 0.85, 52, 66, '#1c1c22'); K.onR(2.95, 0.35, 0.7, 52, 66, '#121216');
    const [bx, by] = K.P(2.62, 0.85, 60); g.fillStyle = '#d0a83a'; g.beginPath(); g.arc(bx, by + Math.sin(t * 2) * 0.8, 3, Math.PI, 0); g.lineTo(bx + 3.4, by + 3); g.lineTo(bx - 3.4, by + 3); g.fill();
    K.pyramid(2.25, 0.15, 3.0, 0.9, 74, 22, roofOf(col));
    const [cx, cy] = K.P(2.62, 0.52, 98); g.strokeStyle = '#f2c84b'; g.lineWidth = 2; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx, cy - 12); g.moveTo(cx - 4, cy - 8); g.lineTo(cx + 4, cy - 8); g.stroke();
    // garden
    for (let i = 0; i < 3; i++) { const [x, y] = K.P(0.45 + i * 0.5, 0.35, 0); g.fillStyle = '#3f7a2e'; g.beginPath(); g.arc(x, y - 4, 4, 0, 7); g.fill(); outline(g, 0.8); }
  },
  university(K, col, t, g) {
    K.box(0.2, 0.2, 2.8, 2.8, 0, 8, STONE_D);
    K.box(0.35, 0.35, 2.65, 2.65, 8, 40, '#d8ccb0'); K.courses(0.35, 0.35, 2.65, 2.65, 8, 40, 8);
    for (let i = 0; i < 5; i++) { const u = 0.5 + i * 0.45; K.box(u, 2.62, u + 0.12, 2.75, 8, 40, '#efe6d0'); }
    K.door(1.3, 1.7, 2.65, 22, '#3a2414'); for (const v of [0.7, 1.3, 1.9]) K.onR(2.65, v, v + 0.22, 20, 32, '#2e3d4d');
    K.box(0.3, 0.3, 2.7, 2.7, 40, 44, STONE);
    K.pyramid(0.3, 0.3, 2.7, 2.7, 44, 16, roofOf(col));
    // dome
    const [dx, dy] = K.P(1.5, 1.5, 58); g.fillStyle = shade(roofOf(col), 0.15); g.beginPath(); g.ellipse(dx, dy, 22, 6, 0, 0, Math.PI); g.lineTo(dx - 22, dy); g.arc(dx, dy, 22, Math.PI, 0); g.fill(); outline(g, 1);
    g.fillStyle = 'rgba(255,255,255,.2)'; g.beginPath(); g.arc(dx - 6, dy - 10, 7, 0, 7); g.fill();
    g.fillStyle = '#f2c84b'; g.fillRect(dx - 1.5, dy - 30, 3, 8);
  },
});
