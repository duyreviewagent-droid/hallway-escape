// Builds the steel maze: walls, diamond-plate floor, corrugated ceiling, beams, ribs, pipes,
// fluorescent fixtures, exit signs, blood, props, the exit door and the pickups.
import * as THREE from 'three';
import { DIRS } from './maze.js';

export const T = 2.3;   // tile size (m)
export const H = 2.85;  // ceiling height (m)

const loader = new THREE.TextureLoader();
function tex(name, rep, srgb, aniso) {
  const t = loader.load('tex/' + name + '.jpg');
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rep, rep);
  t.anisotropy = aniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function pbr(n, rep, aniso, extra = {}) {
  const m = new THREE.MeshStandardMaterial({
    map: tex(n + '_Color', rep, true, aniso), normalMap: tex(n + '_NormalGL', rep, false, aniso),
    roughnessMap: tex(n + '_Roughness', rep, false, aniso), metalnessMap: tex(n + '_Metalness', rep, false, aniso),
    metalness: 1, roughness: 1, ...extra,
  });
  if (['wall', 'floor', 'ceil'].includes(n)) { m.aoMap = tex(n + '_AmbientOcclusion', rep, false, aniso); m.aoMapIntensity = 1; }
  return m;
}

// ---------- simple geometry builder (merged quads) ----------
class Quads {
  constructor() { this.p = []; this.n = []; this.u = []; this.i = []; }
  // quad from origin o, along a (u axis) and b (v axis); uvs given
  add(o, a, b, n, u0, v0, u1, v1) {
    const k = this.p.length / 3;
    const P = [o, [o[0] + a[0], o[1] + a[1], o[2] + a[2]], [o[0] + a[0] + b[0], o[1] + a[1] + b[1], o[2] + a[2] + b[2]], [o[0] + b[0], o[1] + b[1], o[2] + b[2]]];
    const U = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    for (let j = 0; j < 4; j++) { this.p.push(...P[j]); this.n.push(...n); this.u.push(...U[j]); }
    // winding so the face points along n
    const cr = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    if (cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] >= 0) this.i.push(k, k + 1, k + 2, k, k + 2, k + 3);
    else this.i.push(k, k + 2, k + 1, k, k + 3, k + 2);
  }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setIndex(this.i);
    return g;
  }
}
function mergeBoxes(list) { // list of {w,h,d,x,y,z,ry}
  const parts = list.map(b => { const g = new THREE.BoxGeometry(b.w, b.h, b.d); if (b.ry) g.rotateY(b.ry); g.translate(b.x, b.y, b.z); return g; });
  return merge(parts);
}
export function merge(parts) {
  if (!parts.length) return new THREE.BufferGeometry();
  let np = 0, ni = 0;
  for (const g of parts) { np += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
  const P = new Float32Array(np * 3), N = new Float32Array(np * 3), U = new Float32Array(np * 2), I = new Uint32Array(ni);
  let op = 0, oi = 0;
  for (const g of parts) {
    const c = g.attributes.position.count;
    P.set(g.attributes.position.array, op * 3); N.set(g.attributes.normal.array, op * 3);
    if (g.attributes.uv) U.set(g.attributes.uv.array, op * 2);
    if (g.index) { const a = g.index.array; for (let j = 0; j < a.length; j++) I[oi + j] = a[j] + op; oi += a.length; }
    else { for (let j = 0; j < c; j++) I[oi + j] = op + j; oi += c; }
    op += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(P, 3)); out.setAttribute('normal', new THREE.BufferAttribute(N, 3)); out.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  out.setIndex(new THREE.BufferAttribute(I, 1));
  return out;
}

// ---------- blood atlas (procedural, 4x4 cells) ----------
function bloodAtlas(R) {
  const S = 2048, C = 512;
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const x = cv.getContext('2d');
  const red = (a) => { const r = 55 + R() * 55 | 0, g = R() * 6 | 0, b = R() * 4 | 0; return `rgba(${r},${g + 2},${b},${a})`; };
  const blob = (cx, cy, r, a) => {
    const gr = x.createRadialGradient(cx, cy, 0, cx, cy, r);
    gr.addColorStop(0, red(a)); gr.addColorStop(0.7, red(a * 0.95)); gr.addColorStop(1, 'rgba(40,0,0,0)');
    x.fillStyle = gr; x.beginPath();
    const k = 14 + (R() * 8 | 0);
    for (let i = 0; i <= k; i++) { const t = i / k * Math.PI * 2, rr = r * (0.75 + R() * 0.35); x.lineTo(cx + Math.cos(t) * rr, cy + Math.sin(t) * rr); }
    x.fill();
  };
  const drip = (px, py, len, w) => {
    x.strokeStyle = red(0.95); x.lineCap = 'round'; x.lineWidth = w;
    x.beginPath(); x.moveTo(px, py);
    let yy = py, xx = px;
    while (yy < py + len) { yy += 6; xx += (R() - 0.5) * 1.2; x.lineTo(xx, yy); }
    x.stroke(); x.fillStyle = red(1); x.beginPath(); x.arc(xx, yy, w * 0.9, 0, 7); x.fill();
  };
  const cell = (i, fn) => { const cx = (i % 4) * C, cy = ((i / 4) | 0) * C; x.save(); x.beginPath(); x.rect(cx, cy, C, C); x.clip(); x.translate(cx, cy); fn(); x.restore(); };
  // 0-3: wall splatters with drips
  for (let i = 0; i < 4; i++) cell(i, () => {
    const cx = 256 + (R() - 0.5) * 60, cy = 190 + (R() - 0.5) * 40;
    blob(cx, cy, 60 + R() * 50, 0.95);
    for (let k = 0; k < 40; k++) { const a = R() * 7, d = 40 + R() * 170 * R(); blob(cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.8, 3 + R() * 14, 0.9); }
    for (let k = 0; k < 3 + R() * 6; k++) drip(cx + (R() - 0.5) * 120, cy + (R() - 0.2) * 40, 80 + R() * 220, 3 + R() * 6);
  });
  // 4-5: hand prints, smeared downwards
  for (let i = 4; i < 6; i++) cell(i, () => {
    for (let h = 0; h < 2 + (R() * 2 | 0); h++) {
      const hx = 140 + R() * 230, hy = 120 + R() * 200, rot = (R() - 0.5) * 0.8;
      x.save(); x.translate(hx, hy); x.rotate(rot); x.fillStyle = red(0.9);
      x.beginPath(); x.ellipse(0, 30, 34, 40, 0, 0, 7); x.fill();
      for (let f = 0; f < 4; f++) { x.beginPath(); x.ellipse(-27 + f * 18, -28 - (f === 1 || f === 2 ? 14 : 4), 8, 28, (f - 1.5) * 0.08, 0, 7); x.fill(); }
      x.beginPath(); x.ellipse(42, 18, 8, 22, -0.8, 0, 7); x.fill();
      // smear
      x.globalAlpha = 0.5; x.fillRect(-30, 50, 60, 80 + R() * 120); x.globalAlpha = 1;
      x.restore();
    }
  });
  // 6-7: long horizontal smears (someone dragged along the wall)
  for (let i = 6; i < 8; i++) cell(i, () => {
    for (let s = 0; s < 5; s++) {
      x.strokeStyle = red(0.35 + R() * 0.5); x.lineWidth = 10 + R() * 30; x.lineCap = 'round';
      x.beginPath(); const y0 = 200 + (R() - 0.5) * 90; x.moveTo(20, y0);
      x.bezierCurveTo(170, y0 + (R() - 0.5) * 60, 340, y0 + (R() - 0.5) * 60, 490, y0 + (R() - 0.5) * 80); x.stroke();
    }
    for (let k = 0; k < 6; k++) drip(40 + R() * 430, 220 + R() * 30, 60 + R() * 160, 3 + R() * 4);
  });
  // 8-10: floor pools
  for (let i = 8; i < 11; i++) cell(i, () => {
    blob(256, 256, 120 + R() * 60, 0.97);
    for (let k = 0; k < 8; k++) blob(256 + (R() - 0.5) * 260, 256 + (R() - 0.5) * 260, 20 + R() * 60, 0.95);
    for (let k = 0; k < 50; k++) blob(256 + (R() - 0.5) * 460, 256 + (R() - 0.5) * 460, 2 + R() * 7, 0.9);
  });
  // 11-12: drag trails (vertical in the cell = along the floor)
  for (let i = 11; i < 13; i++) cell(i, () => {
    for (let s = 0; s < 6; s++) {
      x.strokeStyle = red(0.25 + R() * 0.6); x.lineWidth = 8 + R() * 40; x.lineCap = 'butt';
      const x0 = 256 + (R() - 0.5) * 120; x.beginPath(); x.moveTo(x0, 0); x.bezierCurveTo(x0 + (R() - 0.5) * 80, 170, x0 + (R() - 0.5) * 80, 340, x0 + (R() - 0.5) * 60, 512); x.stroke();
    }
  });
  // 13: footprints
  cell(13, () => {
    for (let s = 0; s < 6; s++) {
      const fx = 220 + (s % 2) * 70, fy = 470 - s * 80;
      x.fillStyle = red(0.8 - s * 0.11); x.beginPath(); x.ellipse(fx, fy, 18, 34, 0, 0, 7); x.fill(); x.beginPath(); x.ellipse(fx, fy + 44, 14, 16, 0, 0, 7); x.fill();
    }
  });
  // 14-15: dense splatter
  for (let i = 14; i < 16; i++) cell(i, () => { for (let k = 0; k < 140; k++) { const a = R() * 7, d = R() * R() * 240; blob(256 + Math.cos(a) * d, 256 + Math.sin(a) * d, 2 + R() * 16, 0.9); } });
  // dried edges: darken everything a bit unevenly
  const id = x.getImageData(0, 0, S, S), d = id.data;
  // wet/dry: thick blood stays wet and glossy, thin blood dries matte and brown-black
  const rc = document.createElement('canvas'); rc.width = rc.height = S / 2; const rx = rc.getContext('2d'); const rd = rx.createImageData(S / 2, S / 2);
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3] / 255;
    if (a > 0) { const k = 0.45 + 0.55 * a; d[i] *= k; d[i + 1] = d[i + 1] * k + (1 - a) * 10; d[i + 2] = d[i + 2] * k + (1 - a) * 4; }
    const px = (i / 4) % S, py = (i / 4 / S) | 0;
    if (!(px & 1) && !(py & 1)) { const j = ((py >> 1) * (S / 2) + (px >> 1)) * 4; const wet = a * a; rd.data[j] = rd.data[j + 2] = 255 * wet; rd.data[j + 1] = 255 * (0.85 - 0.8 * wet); rd.data[j + 3] = 255; }
  }
  x.putImageData(id, 0, 0); rx.putImageData(rd, 0, 0);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  t.userData.rough = new THREE.CanvasTexture(rc); // G = roughness, R = thickness (bump)
  return t;
}

function textCanvas(lines, w, h, draw) { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; draw(cv.getContext('2d'), w, h); const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t; }

function bloodWriting(word, R) {
  return textCanvas(null, 1024, 384, (x, w, h) => {
    x.font = `bold ${word.length > 10 ? 120 : 170}px "Special Elite", "Courier New", monospace`;
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillStyle = 'rgba(110,4,4,0.92)';
    x.save(); x.translate(w / 2, h * 0.42); x.rotate((R() - 0.5) * 0.08); x.scale(1, 1.25); x.fillText(word, 0, 0); x.restore();
    // drips from the letters
    x.strokeStyle = 'rgba(95,3,3,0.9)'; x.lineCap = 'round';
    for (let i = 0; i < 26; i++) { const px = w * 0.12 + R() * w * 0.76, py = h * 0.5 + R() * 30; x.lineWidth = 2 + R() * 5; x.beginPath(); x.moveTo(px, py); x.lineTo(px + (R() - 0.5) * 3, py + 30 + R() * 150); x.stroke(); }
  });
}

function signTex(kind) {
  return textCanvas(null, 512, 170, (x, w, h) => {
    x.fillStyle = kind === 'red' ? '#5a0606' : '#08361a'; x.fillRect(0, 0, w, h);
    x.fillStyle = kind === 'red' ? '#ff4636' : '#3dff86';
    x.font = 'bold 104px "Oswald", Arial, sans-serif'; x.textBaseline = 'middle';
    const arrow = { left: '←', right: '→', up: '↑', red: '' }[kind];
    if (kind === 'left') { x.textAlign = 'left'; x.fillText(arrow + ' EXIT', 30, h / 2 + 4); }
    else if (kind === 'right' || kind === 'up') { x.textAlign = 'right'; x.fillText('EXIT ' + arrow, w - 30, h / 2 + 4); }
    else { x.textAlign = 'center'; x.fillText('EXIT', w / 2, h / 2 + 4); }
    x.strokeStyle = 'rgba(255,255,255,0.15)'; x.lineWidth = 8; x.strokeRect(6, 6, w - 12, h - 12);
  });
}

// --------------------------------------------------------------------------------------------
export function buildWorld(scene, m, opts) {
  const R = m.R;
  const aniso = opts.aniso || 8;
  const tc = (x, y) => [(x + 0.5) * T, (y + 0.5) * T];
  const W = m.W;

  const wallMat = pbr('wall', 1, aniso, { envMapIntensity: 0.4 });
  const floorMat = pbr('floor', 1, aniso);
  const ceilMat = pbr('ceil', 1, aniso);
  const rustMat = pbr('rust', 1, aniso);
  for (const t of [wallMat, floorMat, ceilMat, rustMat]) { t.roughness = 1.0; }
  floorMat.color.setRGB(0.75, 0.75, 0.75);
  ceilMat.color.setRGB(0.16, 0.16, 0.16); ceilMat.roughnessMap = null; ceilMat.roughness = 0.75;
  wallMat.color.setRGB(0.85, 0.85, 0.85);

  const floor = new Quads(), ceil = new Quads(), wall = new Quads(), kick = new Quads();
  const ribs = [], beams = [], pipes = [], fixtures = [], signs = [], walls = [], props = [];
  const hash = (x, y, k = 0) => { let h = (x * 374761393 + y * 668265263 + k * 1442695041) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    if (!m.open(x, y)) continue;
    const x0 = x * T, z0 = y * T;
    floor.add([x0, 0, z0], [T, 0, 0], [0, 0, T], [0, 1, 0], x, y, x + 1, y + 1);
    ceil.add([x0, H, z0], [T, 0, 0], [0, 0, T], [0, -1, 0], x, y, x + 1, y + 1);
    for (let d = 0; d < 4; d++) {
      const [dx, dy] = DIRS[d];
      const nx = x + dx, ny = y + dy;
      if (m.open(nx, ny)) continue;
      if (x === m.ex && y === m.ey && dx === m.exitDir[0] && dy === m.exitDir[1]) continue; // the exit door goes here
      // wall plane at the shared edge, facing back into this tile
      const n = [-dx, 0, -dy];
      let o, a;
      if (dx === 1) { o = [x0 + T, 0, z0]; a = [0, 0, T]; }
      else if (dx === -1) { o = [x0, 0, z0]; a = [0, 0, T]; }
      else if (dy === 1) { o = [x0, 0, z0 + T]; a = [T, 0, 0]; }
      else { o = [x0, 0, z0]; a = [T, 0, 0]; }
      const along = dx !== 0 ? y : x;
      wall.add(o, a, [0, H, 0], n, along, 0, along + 1, H / T);
      const ko = [o[0] + n[0] * 0.012, 0, o[2] + n[2] * 0.012];
      kick.add(ko, a, [0, 0.34, 0], n, along, 0, along + 1, 0.34 / T);
      walls.push({ x, y, d, o, a, n });
      // pipes along this wall (they line up across tiles, so runs look continuous)
      if (hash(x, y, d) < 0.55 && (d === 0 || d === 1)) {
        for (const [r, off, hy] of [[0.07, 0.16, H - 0.38], [0.045, 0.32, H - 0.24]]) {
          const g = new THREE.CylinderGeometry(r, r, T, 10, 1, true);
          if (dx !== 0) g.rotateX(Math.PI / 2); else g.rotateZ(Math.PI / 2);
          g.translate(o[0] + a[0] / 2 + n[0] * off, hy, o[2] + a[2] / 2 + n[2] * off);
          pipes.push(g);
        }
      }
    }
    // structural ribs/beams at every tile seam along a corridor
    for (let d = 0; d < 2; d++) {
      const [dx, dy] = DIRS[d];
      if (!m.open(x + dx, y + dy)) continue;
      // seam between this tile and the next one
      const sx = dx ? x0 + T : x0 + T / 2, sz = dy ? z0 + T : z0 + T / 2;
      beams.push({ w: dx ? 0.16 : T, h: 0.2, d: dy ? 0.16 : T, x: sx, y: H - 0.1, z: sz });
      // ribs on the side walls at that seam
      for (const s of [-1, 1]) {
        const px = dx ? 0 : s, pz = dy ? 0 : s;
        const ax = x + px, ay = y + pz, bx = x + dx + px, by = y + dy + pz;
        if (!m.open(ax, ay) && !m.open(bx, by)) {
          ribs.push({ w: dx ? 0.22 : 0.1, h: H, d: dy ? 0.22 : 0.1, x: sx + px * (T / 2 - 0.05), y: H / 2, z: sz + pz * (T / 2 - 0.05) });
        }
      }
    }
    // fluorescent fixtures every other tile
    const nOpen = DIRS.filter(([dx, dy]) => m.open(x + dx, y + dy)).length;
    const axisX = m.open(x + 1, y) || m.open(x - 1, y);
    if ((x + y) % 2 === 0) {
      const r = hash(x, y, 7);
      const state = r < 0.56 ? 'on' : r < 0.78 ? 'off' : r < 0.86 ? 'f0' : r < 0.93 ? 'f1' : 'f2';
      fixtures.push({ x, y, wx: x0 + T / 2, wz: z0 + T / 2, rotY: axisX ? 0 : Math.PI / 2, state, tile: y * W + x });
    }
    // exit signs at junctions, arrows point along the shortest way out
    if (nOpen >= 3 && hash(x, y, 9) < 0.6) {
      let best = null, bd = 1e9;
      for (const [dx, dy] of DIRS) { if (!m.open(x + dx, y + dy)) continue; const v = m.dExit[(y + dy) * W + x + dx]; if (v >= 0 && v < bd) { bd = v; best = [dx, dy]; } }
      if (best) for (const [ax, ay] of DIRS) {
        if (!m.open(x + ax, y + ay) || (ax === best[0] && ay === best[1])) continue;
        // viewer arrives from (ax,ay) looking at v = -a
        const vx = -ax, vz = -ay; const rx = -vz, rz = vx;
        const dot = best[0] * rx + best[1] * rz;
        const kind = (best[0] === vx && best[1] === vz) ? 'up' : dot > 0 ? 'right' : 'left';
        signs.push({ kind, wx: x0 + T / 2 + ax * T * 0.42, wz: z0 + T / 2 + ay * T * 0.42, ry: Math.atan2(ax, ay), dead: hash(x, y, ax * 3 + ay + 20) < 0.12 });
      }
    }
  }

  const add = (geo, mat, opt = {}) => { const me = new THREE.Mesh(geo, mat); me.receiveShadow = true; me.castShadow = !!opt.cast; me.matrixAutoUpdate = false; me.updateMatrix(); scene.add(me); return me; };
  add(floor.geo(), floorMat); add(ceil.geo(), ceilMat); add(wall.geo(), wallMat);
  const kickMat = rustMat.clone(); kickMat.color.setRGB(0.6, 0.55, 0.5);
  add(kick.geo(), kickMat);
  const beamMat = new THREE.MeshStandardMaterial({ color: 0x2c2f31, metalness: 0.55, roughness: 0.62, normalMap: rustMat.normalMap, roughnessMap: rustMat.roughnessMap, normalScale: new THREE.Vector2(0.6, 0.6) });
  add(mergeBoxes(beams), beamMat); add(mergeBoxes(ribs), beamMat);
  const pipeMat = new THREE.MeshStandardMaterial({ color: 0x3a3632, metalness: 0.85, roughness: 0.45, map: rustMat.map, roughnessMap: rustMat.roughnessMap });
  if (pipes.length) add(merge(pipes), pipeMat);

  // ---- fixtures (instanced) ----
  const housingGeo = new THREE.BoxGeometry(1.25, 0.09, 0.22); housingGeo.translate(0, H - 0.25, 0);
  const tubeGeo = new THREE.CylinderGeometry(0.022, 0.022, 1.14, 8); tubeGeo.rotateZ(Math.PI / 2);
  const tubes2 = merge([tubeGeo.clone().translate(0, H - 0.32, 0.05), tubeGeo.clone().translate(0, H - 0.32, -0.05)]);
  const rodGeo = merge([new THREE.CylinderGeometry(0.008, 0.008, 0.2, 4).translate(-0.5, H - 0.1, 0), new THREE.CylinderGeometry(0.008, 0.008, 0.2, 4).translate(0.5, H - 0.1, 0)]);
  const housing = new THREE.InstancedMesh(merge([housingGeo, rodGeo]), new THREE.MeshStandardMaterial({ color: 0x2b2b2b, metalness: 0.7, roughness: 0.5 }), fixtures.length);
  const tubeMats = {
    on: new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xd9ecff, emissiveIntensity: 2.6 }),
    off: new THREE.MeshStandardMaterial({ color: 0x5a5d60, roughness: 0.3, metalness: 0.2 }),
    f0: new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xd9ecff, emissiveIntensity: 2.6 }),
    f1: new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xd9ecff, emissiveIntensity: 2.6 }),
    f2: new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xd9ecff, emissiveIntensity: 2.6 }),
  };
  const dummy = new THREE.Object3D();
  const byState = {};
  fixtures.forEach((f, i) => {
    dummy.position.set(f.wx, 0, f.wz); dummy.rotation.set(0, f.rotY, 0); dummy.updateMatrix();
    housing.setMatrixAt(i, dummy.matrix);
    (byState[f.state] = byState[f.state] || []).push(dummy.matrix.clone());
  });
  scene.add(housing);
  const tubeMeshes = {};
  for (const s in byState) {
    const im = new THREE.InstancedMesh(tubes2, tubeMats[s], byState[s].length);
    byState[s].forEach((mm, i) => im.setMatrixAt(i, mm));
    scene.add(im); tubeMeshes[s] = im;
  }

  // ---- exit signs ----
  const signTexs = { left: signTex('left'), right: signTex('right'), up: signTex('up') };
  const signGeo = new THREE.PlaneGeometry(0.72, 0.24);
  const signBox = new THREE.BoxGeometry(0.76, 0.28, 0.06);
  const signBoxMat = new THREE.MeshStandardMaterial({ color: 0x202020, metalness: 0.5, roughness: 0.6 });
  const signMats = {}, deadSignMats = {};
  for (const k in signTexs) {
    signMats[k] = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: signTexs[k], emissiveIntensity: 1.6, map: signTexs[k] });
    deadSignMats[k] = new THREE.MeshStandardMaterial({ map: signTexs[k], color: 0x333333, roughness: 0.4 });
  }
  const signGroup = new THREE.Group(); scene.add(signGroup);
  for (const s of signs) {
    const g = new THREE.Group(); g.position.set(s.wx, H - 0.5, s.wz); g.rotation.y = s.ry;
    const b = new THREE.Mesh(signBox, signBoxMat); g.add(b);
    const f = new THREE.Mesh(signGeo, s.dead ? deadSignMats[s.kind] : signMats[s.kind]); f.position.z = 0.032; g.add(f);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.36, 4), signBoxMat); rod.position.y = 0.32; g.add(rod);
    signGroup.add(g);
  }

  // ---- blood ----
  const atlas = bloodAtlas(R);
  const bloodMat = new THREE.MeshStandardMaterial({ map: atlas, roughnessMap: atlas.userData.rough, bumpMap: atlas.userData.rough, bumpScale: 1.5, transparent: true, roughness: 1, metalness: 0.0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const decals = [];
  const decalQuad = (cx, cy, cz, ax, ay, az, bx, by, bz, n, cell, flip) => {
    const q = new Quads();
    const u0 = (cell % 4) / 4, v1 = 1 - ((cell / 4) | 0) / 4, u1 = u0 + 0.25, v0 = v1 - 0.25;
    q.add([cx - ax / 2 - bx / 2, cy - ay / 2 - by / 2, cz - az / 2 - bz / 2], [ax, ay, az], [bx, by, bz], n, flip ? u1 : u0, v0, flip ? u0 : u1, v1);
    decals.push(q.geo());
  };
  const near = (x, y, r) => Math.abs(x - m.sx) + Math.abs(y - m.sy) < r;
  for (const w of walls) {
    if (near(w.x, w.y, 2)) continue;
    const r = hash(w.x, w.y, w.d + 40);
    if (r > 0.3) continue;
    const cell = r < 0.15 ? (r * 27 | 0) % 4 : r < 0.21 ? 4 + (r * 100 | 0) % 2 : r < 0.26 ? 6 + (r * 100 | 0) % 2 : 14 + (r * 100 | 0) % 2;
    const s = 0.9 + hash(w.x, w.y, w.d + 41) * 1.1;
    const t = 0.25 + hash(w.x, w.y, w.d + 42) * 0.5;
    const hgt = cell >= 6 && cell < 8 ? 0.9 + hash(w.x, w.y, 3) * 0.5 : 0.6 + hash(w.x, w.y, w.d + 43) * 1.2;
    const cx = w.o[0] + w.a[0] * t + w.n[0] * 0.006, cz = w.o[2] + w.a[2] * t + w.n[2] * 0.006;
    const al = Math.hypot(w.a[0], w.a[2]);
    decalQuad(cx, Math.min(hgt, H - s / 2), cz, w.a[0] / al * s, 0, w.a[2] / al * s, 0, s, 0, w.n, cell, hash(w.x, w.y, 44) < 0.5);
  }
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    if (!m.open(x, y) || near(x, y, 2)) continue;
    const r = hash(x, y, 50);
    if (r > 0.17) continue;
    const cell = r < 0.07 ? 8 + (r * 300 | 0) % 3 : r < 0.12 ? 11 + (r * 300 | 0) % 2 : r < 0.145 ? 13 : 14;
    const s = 1 + hash(x, y, 51) * 1.3;
    const [wx, wz] = tc(x, y);
    const ang = hash(x, y, 52) * Math.PI * 2;
    const ax = Math.cos(ang) * s, az = Math.sin(ang) * s, bx = -Math.sin(ang) * s, bz = Math.cos(ang) * s;
    decalQuad(wx + (hash(x, y, 53) - 0.5) * 0.8, 0.004, wz + (hash(x, y, 54) - 0.5) * 0.8, ax, 0, az, bx, 0, bz, [0, 1, 0], cell, false);
  }
  if (decals.length) { const me = add(merge(decals), bloodMat); me.renderOrder = 2; me.castShadow = false; }

  // ---- standing water: dark glossy puddles that mirror the lights ----
  const pc = document.createElement('canvas'); pc.width = pc.height = 256; const px = pc.getContext('2d');
  px.fillStyle = '#000'; px.fillRect(0, 0, 256, 256);
  for (let k = 0; k < 9; k++) { const cx = 128 + (R() - 0.5) * 80, cy = 128 + (R() - 0.5) * 80, r = 14 + R() * 36; const g = px.createRadialGradient(cx, cy, r * 0.5, cx, cy, r); g.addColorStop(0, '#fff'); g.addColorStop(1, 'rgba(255,255,255,0)'); px.fillStyle = g; px.beginPath(); px.arc(cx, cy, r, 0, 7); px.fill(); }
  const puddleTex = new THREE.CanvasTexture(pc);
  const puddleMat = new THREE.MeshStandardMaterial({ color: 0x050607, roughness: 0.1, metalness: 0.0, alphaMap: puddleTex, transparent: true, opacity: 0.92, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  // what the water reflects: a dark corridor with rows of fluorescent tubes overhead
  {
    const ec = document.createElement('canvas'); ec.width = 512; ec.height = 256; const ex = ec.getContext('2d');
    const bg = ex.createLinearGradient(0, 0, 0, 256); bg.addColorStop(0, '#0d0e10'); bg.addColorStop(0.5, '#050506'); bg.addColorStop(1, '#020202'); ex.fillStyle = bg; ex.fillRect(0, 0, 512, 256);
    // soft, blurred glow of the lit corridor around the horizon, no hard shapes
    const hz = ex.createLinearGradient(0, 40, 0, 150); hz.addColorStop(0, 'rgba(70,76,86,0)'); hz.addColorStop(0.75, 'rgba(70,76,86,.55)'); hz.addColorStop(1, 'rgba(70,76,86,0)'); ex.fillStyle = hz; ex.fillRect(0, 40, 512, 110);
    const et = new THREE.CanvasTexture(ec); et.mapping = THREE.EquirectangularReflectionMapping; et.colorSpace = THREE.SRGBColorSpace;
    puddleMat.envMap = et; puddleMat.envMapIntensity = 1.4;
    bloodMat.envMap = et; bloodMat.envMapIntensity = 0.6;
  }
  const puddleGeos = [], puddles = [];
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
    if (!m.open(x, y) || near(x, y, 1) || hash(x, y, 77) > 0.07) continue;
    const [wx, wz] = tc(x, y); const sz = 1.6 + hash(x, y, 78) * 1.2;
    const g = new THREE.PlaneGeometry(sz, sz * (0.7 + hash(x, y, 79) * 0.5)); g.rotateX(-Math.PI / 2); g.rotateY(hash(x, y, 80) * 6.28);
    g.translate(wx + (hash(x, y, 81) - 0.5) * 0.6, 0.004, wz + (hash(x, y, 82) - 0.5) * 0.6);
    puddleGeos.push(g); puddles.push(new THREE.Vector3(wx, 0, wz));
  }
  if (puddleGeos.length) { const me = add(merge(puddleGeos), puddleMat); me.renderOrder = 1; }

  // ---- dressing: stencilled section codes, hazard stripes, vents, junction boxes, cables ----
  const stc = document.createElement('canvas'); stc.width = 1024; stc.height = 512; const sx = stc.getContext('2d');
  const STEN = ['B-07', 'SECTOR 4', 'NO ENTRY', 'C-12', 'HIGH VOLTAGE', 'D-03', 'AUTHORIZED ONLY', 'LEVEL -3', 'A-19', 'KEEP CLEAR', 'E-11', 'SUBLEVEL 3', 'F-05', 'DECON', '', ''];
  for (let i = 0; i < 16; i++) {
    const cx = (i % 4) * 256, cy = ((i / 4) | 0) * 128;
    sx.save(); sx.beginPath(); sx.rect(cx, cy, 256, 128); sx.clip(); sx.translate(cx, cy);
    if (i >= 14) { // hazard stripes
      sx.fillStyle = 'rgba(200,160,30,.85)'; sx.fillRect(0, 34, 256, 60); sx.fillStyle = 'rgba(15,15,15,.9)';
      for (let k = -2; k < 12; k++) { sx.beginPath(); sx.moveTo(k * 32, 94); sx.lineTo(k * 32 + 16, 94); sx.lineTo(k * 32 + 46, 34); sx.lineTo(k * 32 + 30, 34); sx.fill(); }
    } else {
      const yellow = i % 3 === 1; sx.fillStyle = yellow ? 'rgba(205,170,50,.85)' : 'rgba(215,212,200,.78)';
      sx.font = `${STEN[i].length > 9 ? 34 : 64}px "Bebas Neue", Impact, sans-serif`; sx.textAlign = 'center'; sx.textBaseline = 'middle';
      sx.fillText(STEN[i], 128, 66);
      // stencil bridges
      sx.globalCompositeOperation = 'destination-out'; sx.fillStyle = '#000';
      for (let k = 0; k < 6; k++) sx.fillRect(30 + k * 38 + R() * 10, 0, 3, 128);
    }
    // worn paint: chips, scratches, a run of rust
    sx.globalCompositeOperation = 'destination-out';
    for (let k = 0; k < 260; k++) { sx.fillStyle = `rgba(0,0,0,${0.3 + R() * 0.7})`; sx.beginPath(); sx.arc(R() * 256, R() * 128, R() * R() * 7, 0, 7); sx.fill(); }
    for (let k = 0; k < 6; k++) { sx.fillStyle = 'rgba(0,0,0,.6)'; sx.fillRect(R() * 256, R() * 128, 40 + R() * 80, 1 + R() * 2); }
    sx.restore();
  }
  const stTex = new THREE.CanvasTexture(stc); stTex.colorSpace = THREE.SRGBColorSpace; stTex.anisotropy = 8;
  const stMat = new THREE.MeshStandardMaterial({ map: stTex, transparent: true, roughness: 0.85, metalness: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const stGeos = [];
  // vents: slatted grilles
  const vc = document.createElement('canvas'); vc.width = 128; vc.height = 128; const vx = vc.getContext('2d');
  vx.fillStyle = '#6a6c6e'; vx.fillRect(0, 0, 128, 128); vx.fillStyle = '#0a0a0a'; for (let k = 0; k < 9; k++) vx.fillRect(10, 10 + k * 12.5, 108, 7);
  vx.strokeStyle = '#3a3c3e'; vx.lineWidth = 6; vx.strokeRect(3, 3, 122, 122);
  for (let k = 0; k < 400; k++) { vx.fillStyle = `rgba(${90 + R() * 60 | 0},${40 + R() * 20 | 0},10,${R() * 0.25})`; vx.fillRect(R() * 128, R() * 128, 2, 2 + R() * 6); }
  const ventTex = new THREE.CanvasTexture(vc); ventTex.colorSpace = THREE.SRGBColorSpace;
  const ventMat = new THREE.MeshStandardMaterial({ map: ventTex, metalness: 0.6, roughness: 0.6 });
  const boxMat = new THREE.MeshStandardMaterial({ color: 0x4a5249, metalness: 0.5, roughness: 0.55, normalMap: rustMat.normalMap, roughnessMap: rustMat.roughnessMap });
  const cableMat = new THREE.MeshStandardMaterial({ color: 0x101010, roughness: 0.55, metalness: 0.1 });
  const ventGeos = [], boxGeos = [], cableGeos = [];
  const onWall = (g, w, t, y, out) => { // place geometry (made facing +z) on wall w at fraction t, height y
    const ang = Math.atan2(w.n[0], w.n[2]); g.rotateY(ang);
    g.translate(w.o[0] + w.a[0] * t + w.n[0] * out, y, w.o[2] + w.a[2] * t + w.n[2] * out); return g;
  };
  for (const w of walls) {
    const h1 = hash(w.x, w.y, w.d + 90), h2 = hash(w.x, w.y, w.d + 91);
    if (h1 < 0.13) { // stencil
      const cell = h1 < 0.02 ? 14 + (h2 * 2 | 0) : (h2 * 14 | 0);
      const g = new THREE.PlaneGeometry(cell >= 14 ? 1.2 : 0.95, cell >= 14 ? 0.6 : 0.47);
      const u = g.attributes.uv; const u0 = (cell % 4) / 4, v0 = 1 - (((cell / 4) | 0) + 1) / 4;
      for (let i = 0; i < u.count; i++) u.setXY(i, u0 + u.getX(i) / 4, v0 + u.getY(i) / 4);
      stGeos.push(onWall(g, w, 0.3 + h2 * 0.4, cell >= 14 ? 0.55 : 1.55 + h2 * 0.35, 0.008));
    } else if (h1 < 0.18) { // vent
      ventGeos.push(onWall(new THREE.BoxGeometry(0.55, 0.34, 0.05), w, 0.25 + h2 * 0.5, h2 < 0.5 ? 0.62 : 2.3, 0.025));
    } else if (h1 < 0.22) { // junction box + conduit up to the ceiling
      const t = 0.2 + h2 * 0.6, y = 1.35 + h2 * 0.2;
      boxGeos.push(onWall(new THREE.BoxGeometry(0.32, 0.42, 0.13), w, t, y, 0.065));
      boxGeos.push(onWall(new THREE.BoxGeometry(0.06, 0.04, 0.05).translate(0, -0.12, 0.08), w, t, y, 0.065));
      const c = new THREE.CylinderGeometry(0.018, 0.018, H - y - 0.21, 8); c.translate(0, (H - y - 0.21) / 2, 0);
      cableGeos.push(onWall(c, w, t, y + 0.21, 0.04));
    }
  }
  // cables sagging between the ceiling beams
  for (const b of beams) {
    if (hash(Math.round(b.x * 10), Math.round(b.z * 10), 120) > 0.28) continue;
    const alongZ = b.w > b.d; // beam spans x, so the corridor runs along z
    const off = (hash(Math.round(b.x * 10), Math.round(b.z * 10), 121) - 0.5) * 1.2;
    const a0 = new THREE.Vector3(b.x + (alongZ ? off : 0), H - 0.2, b.z + (alongZ ? 0 : off));
    const a1 = a0.clone().add(new THREE.Vector3(alongZ ? 0 : T, 0, alongZ ? T : 0));
    const tx = Math.floor((a0.x + a1.x) / 2 / T), ty = Math.floor((a0.z + a1.z) / 2 / T);
    if (!m.open(tx, ty)) continue;
    const sag = 0.18 + hash(tx, ty, 122) * 0.35, pts = [];
    for (let i = 0; i <= 10; i++) { const t = i / 10; pts.push(a0.clone().lerp(a1, t).add(new THREE.Vector3(0, -sag * 4 * t * (1 - t), 0))); }
    cableGeos.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, 0.011, 5, false));
  }
  if (stGeos.length) { const me = add(merge(stGeos), stMat); me.renderOrder = 2; }
  if (ventGeos.length) add(merge(ventGeos), ventMat, { cast: false });
  if (boxGeos.length) add(merge(boxGeos), boxMat, { cast: true });
  if (cableGeos.length) add(merge(cableGeos), cableMat, { cast: true });

  // ---- light haze: a faint cone of lit air under every working tube ----
  const hazeMats = {};
  const hazeGeos = { on: [], f0: [], f1: [], f2: [] };
  for (const k in hazeGeos) hazeMats[k] = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { k: { value: 1 } },
    vertexShader: `varying vec3 vN, vV; varying float vH, vD;
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vH = uv.y; vD = -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float k; varying vec3 vN, vV; varying float vH, vD;
      void main(){ float f = pow(abs(dot(normalize(vN), normalize(vV))), 2.5); float a = f * pow(vH, 1.6) * k * exp(-vD * .07) * smoothstep(.3, 1.5, vD);
        gl_FragColor = vec4(vec3(.78, .86, 1.) * a * .055, 1.); }`,
  });
  for (const f of fixtures) {
    if (f.state === 'off') continue;
    const hgt = H - 0.34;
    const g = new THREE.CylinderGeometry(0.3, 1.15, hgt, 18, 1, true); g.scale(1, 1, 0.55); g.rotateY(f.rotY); g.translate(f.wx, hgt / 2, f.wz);
    hazeGeos[f.state].push(g);
  }
  for (const k in hazeGeos) if (hazeGeos[k].length) { const me = new THREE.Mesh(merge(hazeGeos[k]), hazeMats[k]); me.renderOrder = 4; me.frustumCulled = false; scene.add(me); }

  // ---- blood writing on some long walls ----
  const words = ['IT TURNS AROUND', "DON'T LOOK BACK", 'RUN', 'NO WAY OUT', 'HE IS FASTER', 'KEEP WALKING', 'IT HEARS YOU RUN', 'WE ARE STILL HERE', 'HELP', 'TURN BACK'];
  let wi = 0;
  for (const w of walls) {
    if (wi >= Math.min(words.length, 4 + (W / 6 | 0))) break;
    if (near(w.x, w.y, 3) || hash(w.x, w.y, w.d + 70) > 0.035) continue;
    const t = bloodWriting(words[wi++], R);
    const mat = new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
    const p = new THREE.Mesh(new THREE.PlaneGeometry(T * 0.98, T * 0.98 * 0.375), mat);
    p.position.set(w.o[0] + w.a[0] / 2 + w.n[0] * 0.008, 1.55, w.o[2] + w.a[2] / 2 + w.n[2] * 0.008);
    p.rotation.y = Math.atan2(w.n[0], w.n[2]); p.renderOrder = 3; p.receiveShadow = true;
    scene.add(p);
  }
  // first wall you see is the warning
  {
    const sTile = [m.sx, m.sy];
    const w = walls.find(w => w.x === sTile[0] && w.y === sTile[1]);
    if (w) {
      const t = bloodWriting('FIND THE KEYCARD', R);
      const mat = new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
      const p = new THREE.Mesh(new THREE.PlaneGeometry(T * 0.98, T * 0.98 * 0.375), mat);
      p.position.set(w.o[0] + w.a[0] / 2 + w.n[0] * 0.008, 1.5, w.o[2] + w.a[2] / 2 + w.n[2] * 0.008);
      p.rotation.y = Math.atan2(w.n[0], w.n[2]); p.renderOrder = 3; scene.add(p);
    }
  }

  // ---- props in dead ends: crates, barrels, fallen grates ----
  const crateBoxes = [], barrels = [];
  const solids = []; // extra round/box colliders {x,z,r}
  for (let y = 1; y < W; y += 2) for (let x = 1; x < W; x += 2) {
    if (!m.open(x, y) || near(x, y, 3) || (x === m.ex && y === m.ey)) continue;
    const nOpen = DIRS.filter(([dx, dy]) => m.open(x + dx, y + dy)).length;
    if (nOpen !== 1 || hash(x, y, 80) > 0.55) continue;
    const [wx, wz] = tc(x, y);
    const [dx, dy] = DIRS.find(([dx, dy]) => m.open(x + dx, y + dy));
    const bx = wx - dx * 0.55, bz = wz - dy * 0.55; // back of the dead end
    if (hash(x, y, 81) < 0.5) {
      const s = 0.7 + hash(x, y, 82) * 0.25;
      crateBoxes.push({ w: s, h: s, d: s, x: bx + (hash(x, y, 83) - 0.5) * 0.6, y: s / 2, z: bz + (hash(x, y, 84) - 0.5) * 0.6, ry: hash(x, y, 85) * 0.6 });
      if (hash(x, y, 86) < 0.5) crateBoxes.push({ w: s * 0.8, h: s * 0.8, d: s * 0.8, x: bx, y: s + s * 0.4, z: bz, ry: hash(x, y, 87) });
      solids.push({ x: bx, z: bz, r: s * 0.75 });
    } else {
      for (let k = 0; k < 2; k++) {
        const g = new THREE.CylinderGeometry(0.29, 0.29, 0.88, 18); g.translate(bx + (k - 0.5) * 0.7 * (dy ? 1 : 0), 0.44, bz + (k - 0.5) * 0.7 * (dx ? 1 : 0)); barrels.push(g);
      }
      solids.push({ x: bx, z: bz, r: 0.75 });
    }
  }
  const crateMat = rustMat.clone(); crateMat.color.setRGB(0.55, 0.5, 0.42);
  if (crateBoxes.length) add(mergeBoxes(crateBoxes), crateMat, { cast: true });
  const barrelMat = rustMat.clone(); barrelMat.color.setRGB(0.5, 0.18, 0.12);
  if (barrels.length) add(merge(barrels), barrelMat, { cast: true });

  // ---- exit door ----
  const [exw, exz] = tc(m.ex, m.ey);
  const ed = m.exitDir;
  const doorPos = new THREE.Vector3(exw + ed[0] * T / 2, 0, exz + ed[1] * T / 2);
  const doorGroup = new THREE.Group(); doorGroup.position.copy(doorPos); doorGroup.rotation.y = Math.atan2(-ed[0], -ed[1]);
  scene.add(doorGroup);
  // frame wall around the door
  const frameMat = wallMat;
  const fw = (T - 1.2) / 2;
  // local +z points back into the maze (toward the player)
  for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.BoxGeometry(fw, H, 0.2), frameMat); p.position.set(s * (0.6 + fw / 2), H / 2, -0.1); p.receiveShadow = true; doorGroup.add(p); }
  { const p = new THREE.Mesh(new THREE.BoxGeometry(1.2, H - 2.2, 0.2), frameMat); p.position.set(0, 2.2 + (H - 2.2) / 2, -0.1); doorGroup.add(p); }
  const doorMat = rustMat.clone(); doorMat.color.setRGB(0.22, 0.23, 0.25);
  const doorPivot = new THREE.Group(); doorPivot.position.set(-0.58, 0, -0.08); doorGroup.add(doorPivot);
  const door = new THREE.Mesh(new THREE.BoxGeometry(1.16, 2.18, 0.08), doorMat); door.position.set(0.58, 1.09, 0); door.receiveShadow = true; doorPivot.add(door);
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.06, 0.08), new THREE.MeshStandardMaterial({ color: 0x5a5d60, metalness: 1, roughness: 0.35 })); bar.position.set(0.58, 1.05, 0.07); doorPivot.add(bar);
  const reader = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.18, 0.04), new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.4 })); reader.position.set(0.85, 1.3, 0.02); doorGroup.add(reader);
  const readerLed = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.01), new THREE.MeshStandardMaterial({ color: 0, emissive: 0xff2010, emissiveIntensity: 4 })); readerLed.position.set(0.85, 1.35, 0.045); doorGroup.add(readerLed);
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.025), new THREE.MeshBasicMaterial({ color: 0xfff4dc })); glow.position.set(0, 0.013, -0.03); doorGroup.add(glow);
  const exitSign = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.24), new THREE.MeshStandardMaterial({ color: 0, emissive: 0xffffff, emissiveMap: signTex('red'), emissiveIntensity: 2 }));
  exitSign.position.set(0, 2.48, 0.01); doorGroup.add(exitSign);
  // behind the door: blinding daylight (only seen once it opens)
  const day = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false })); day.position.set(0, 1.5, -1.0); doorGroup.add(day);
  const exitLight = new THREE.PointLight(0xff3020, 2.5, 6, 2); exitLight.position.set(exw + ed[0] * 0.6, 2.3, exz + ed[1] * 0.6); scene.add(exitLight);

  // ---- pickups ----
  const pickups = makePickups(scene, m, tc, hash, near);

  return { hazeMats, puddles, tubeMats, fixtures, tubeMeshes, signGroup, doorPivot, readerLed, doorPos, exitLight, solids, pickups, mats: { wallMat, floorMat, ceilMat } };
}

// ---------- items you can pick up ----------
export const ITEMS = {
  bandage: { name: 'Bandage', desc: '+25 HP', icon: '🩹' },
  medkit: { name: 'Medkit', desc: '+60 HP', icon: '✚' },
  drink: { name: 'Energy Drink', desc: 'Full stamina, 8 s endless sprint', icon: '⚡' },
  battery: { name: 'Battery', desc: 'Recharges the flashlight', icon: '🔋' },
  flare: { name: 'Flare', desc: 'Drop it: the figure will not pass it for 20 s', icon: '🔥' },
  keycard: { name: 'Keycard', desc: 'Opens the exit door', icon: '🪪' },
};
function itemMesh(kind) {
  const g = new THREE.Group();
  const M = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.5, ...o });
  if (kind === 'bandage') { const r = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.07, 16), M(0xe8e1d0, { roughness: 0.9 })); r.rotation.z = Math.PI / 2; r.position.y = 0.05; g.add(r); }
  else if (kind === 'medkit') { const b = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.2), M(0xd8d8d8, { metalness: 0.3 })); b.position.y = 0.06; g.add(b); for (const [w, d] of [[0.14, 0.04], [0.04, 0.14]]) { const c = new THREE.Mesh(new THREE.BoxGeometry(w, 0.005, d), M(0xc01010)); c.position.y = 0.123; g.add(c); } }
  else if (kind === 'drink') { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.033, 0.16, 16), M(0x18a0d8, { metalness: 0.8, roughness: 0.25 })); c.position.y = 0.08; g.add(c); }
  else if (kind === 'battery') { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.017, 0.06, 12), M(0xd9a400, { metalness: 0.6 })); c.rotation.z = Math.PI / 2; c.position.y = 0.017; g.add(c); const c2 = c.clone(); c2.position.z = 0.04; g.add(c2); }
  else if (kind === 'flare') { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.24, 12), M(0xd82010)); c.rotation.z = Math.PI / 2; c.position.y = 0.02; g.add(c); }
  else if (kind === 'keycard') { const c = new THREE.Mesh(new THREE.BoxGeometry(0.086, 0.004, 0.054), M(0xe0e0e0, { emissive: 0x2050ff, emissiveIntensity: 0.25 })); c.position.y = 0.003; g.add(c); const s = new THREE.Mesh(new THREE.BoxGeometry(0.086, 0.0045, 0.01), M(0x101010)); s.position.set(0, 0.004, 0.015); g.add(s); }
  // small glint so you can spot it
  const glint = new THREE.Mesh(new THREE.SphereGeometry(0.012, 6, 6), new THREE.MeshBasicMaterial({ color: 0xfff0c0 }));
  glint.position.y = 0.12; glint.userData.glint = true; g.add(glint);
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  return g;
}
function makePickups(scene, m, tc, hash, near) {
  const cells = [];
  for (let y = 1; y < m.W; y += 2) for (let x = 1; x < m.W; x += 2) if (m.open(x, y) && !near(x, y, 2) && !(x === m.ex && y === m.ey)) cells.push([x, y]);
  // shuffle
  for (let i = cells.length - 1; i > 0; i--) { const j = Math.floor(m.R() * (i + 1)); [cells[i], cells[j]] = [cells[j], cells[i]]; }
  // keycard: far from both the start and the exit
  let kc = cells[0], kb = -1;
  for (const c of cells) { const i = c[1] * m.W + c[0]; const s = Math.min(m.dStart[i], m.dExit[i] * 0.8); if (s > kb) { kb = s; kc = c; } }
  const list = [['keycard', kc]];
  const n = Math.round(cells.length * 0.16);
  const pool = ['bandage', 'bandage', 'bandage', 'medkit', 'drink', 'drink', 'battery', 'battery', 'battery', 'flare', 'flare'];
  let k = 0;
  for (const c of cells) { if (c === kc) continue; if (k >= n) break; list.push([pool[k % pool.length], c]); k++; }
  return list.map(([kind, [x, y]]) => {
    const [wx, wz] = tc(x, y);
    const g = itemMesh(kind);
    g.position.set(wx + (hash(x, y, 90) - 0.5) * 0.9, 0, wz + (hash(x, y, 91) - 0.5) * 0.9);
    g.rotation.y = hash(x, y, 92) * 6.28;
    scene.add(g);
    return { kind, mesh: g, taken: false };
  });
}
