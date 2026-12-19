import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { makeMaze, bfs, lineClear, DIRS } from './maze.js';
import { buildWorld, T, H, ITEMS } from './world.js';
import { makeFigure } from './figure.js';
import * as SND from './audio.js';
import { Net, support as netSupport } from './net.js';

const Q = new URLSearchParams(location.search);
const $ = s => document.querySelector(s);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

// ---------------- save ----------------
const SAVE_KEY = 'hallwayescape.v1';
const NOSAVE = Q.has('nosave');
let save = { best: {}, set: { master: 0.9, music: 0.7, sfx: 1, sens: 1, gfx: 2, lock: 0 } };
try { const s = JSON.parse(localStorage.getItem(SAVE_KEY)); if (s) save = { ...save, ...s, set: { ...save.set, ...(s.set || {}) } }; } catch { }
const persist = () => { if (!NOSAVE) try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch { } };

const DIFF = {
  easy: { N: 9, giveUp: 4.5, dmg: 40, hear: 14, firstAt: 30, cool: 40, supplies: 1.4 },
  normal: { N: 13, giveUp: 7, dmg: 55, hear: 20, firstAt: 25, cool: 30, supplies: 1 },
  hard: { N: 17, giveUp: 10, dmg: 80, hear: 28, firstAt: 18, cool: 22, supplies: 0.8 },
};
const WALK = 2.4, SPRINT = 5.6, FIG_SPEED = SPRINT; // the figure runs exactly as fast as you sprint
const EYE = 1.64, PR = 0.32;

// ---------------- renderer ----------------
const canvas = $('#c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.05, 80);
let scene, composer, bloom, fxPass;

const FX = {
  uniforms: { tDiffuse: { value: null }, time: { value: 0 }, fear: { value: 0 }, hurt: { value: 0 }, vign: { value: 1 }, dark: { value: 0 }, glitch: { value: 0 }, blur: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float time, fear, hurt, vign, dark, glitch, blur; varying vec2 vUv;
    float rnd(vec2 c){ return fract(sin(dot(c, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 c = vUv - .5; float r2 = dot(c,c);
      vec2 uv = .5 + c * (1. - .045 * r2);
      float wob = max(0., fear - .75) * .004 * sin(time * 23. + vUv.y * 40.);
      uv.x += wob;
      // tearing: horizontal slices jump sideways while it is close / in view
      float band = floor(vUv.y * 34. + floor(time * 17.) * 3.1);
      float bt = rnd(vec2(band, floor(time * 23.)));
      if (bt > 1. - glitch * .55) uv.x += (rnd(vec2(band, time)) - .5) * glitch * .09;
      float ca2 = glitch * .012 * step(.6, rnd(vec2(floor(time * 19.), 2.)));
      float ca = (.0016 + fear * .006 + hurt * .01) * (r2 * 4. + .2);
      vec3 col = vec3(texture2D(tDiffuse, uv + c * ca + vec2(ca2, 0.)).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - c * ca - vec2(ca2, 0.)).b);
      if (abs(blur) > .0005) { // turning fast smears the picture sideways, like a real camera/eye
        vec3 acc = col; for (int i = 1; i <= 6; i++) { float o = blur * (float(i) / 6. - .5) * 2.; acc += texture2D(tDiffuse, uv + vec2(o, 0.)).rgb; } col = acc / 7.;
      }
      float g = rnd(floor(vUv * vec2(1600., 1000.)) + fract(time * 7.3)) - .5;
      col += g * (.05 + fear * .05 + glitch * .12);
      col *= 1. - vign * smoothstep(.08, .62, r2 * 1.7);
      float l = dot(col, vec3(.299,.587,.114));
      col = mix(col, vec3(l) * vec3(1.05,.98,.92), .28);  // drained, sickly colour
      col = mix(col, col * vec3(1.35,.55,.5), hurt * .6);
      col *= 1. - dark;
      gl_FragColor = vec4(col, 1.);
    }`,
};

function setupComposer() {
  const g = save.set.gfx;
  renderer.setPixelRatio(Math.min(devicePixelRatio, [0.75, 1, 1.5, 2][g]));
  renderer.setSize(innerWidth, innerHeight, false);
  if (composer) composer.dispose?.();
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  // ambient occlusion: corners, seams and the bases of walls go properly dark
  if (g >= 2 && !Q.has('noao')) {
    const ao = new GTAOPass(scene, camera, innerWidth, innerHeight);
    ao.output = GTAOPass.OUTPUT.Default; ao.blendIntensity = 1;
    ao.updateGtaoMaterial({ radius: 0.55, distanceExponent: 1.4, thickness: 1.2, scale: 1.1, samples: 12, distanceFallOff: 1, screenSpaceRadius: false });
    ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
    composer.addPass(ao);
  }
  bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.55, 0.5, 0.82);
  if (g > 0) composer.addPass(bloom);
  composer.addPass(new OutputPass());
  fxPass = new ShaderPass(FX); composer.addPass(fxPass);
}
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); if (composer) { renderer.setSize(innerWidth, innerHeight, false); composer.setSize(innerWidth, innerHeight); } });

// ---------------- game state ----------------
let G = null; // current run
const keys = {};
let yaw = 0, pitch = 0, dragging = false;

function newRun(diffKey, seed, mp = false) {
  const D = DIFF[diffKey];
  seed = seed ?? (Q.has('seed') ? +Q.get('seed') : (Math.random() * 1e9) | 0);
  if (scene) disposeScene(scene);
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  scene.fog = new THREE.FogExp2(0x101214, 0.06);
  const m = makeMaze(D.N, seed);
  const world = buildWorld(scene, m, { aniso: renderer.capabilities.getMaxAnisotropy() });
  scene.add(new THREE.HemisphereLight(0x8090a0, 0x201810, 0.06));

  // light pool for the ceiling fixtures (fixed count: adding lights later would recompile every shader)
  const pool = [];
  for (let i = 0; i < 9; i++) { const l = new THREE.PointLight(0xdde8ff, 0, 7.5, 1.6); l.position.set(0, -50, 0); scene.add(l); pool.push({ l, f: null, cur: 0 }); }
  // flashlight
  const flash = new THREE.SpotLight(0xfff1dd, 0, 34, 0.46, 0.55, 1.2);
  flash.castShadow = save.set.gfx > 0;
  flash.shadow.mapSize.set(save.set.gfx >= 2 ? 1024 : 512, save.set.gfx >= 2 ? 1024 : 512);
  flash.shadow.camera.near = 0.2; flash.shadow.bias = -0.0004; flash.shadow.radius = 2;
  scene.add(flash); scene.add(flash.target);
  if (flash.castShadow) flash.map = flashCookie(); // a real torch's beam: hot spot, rings, a dim outer halo
  const dust = makeDust(); scene.add(dust);
  scene.add(camera); const hand = makeHandLight(); camera.add(hand);
  const breath = makeBreath(); breath.forEach(b => scene.add(b.s));
  // a soft fill so the floor at your feet is never pure black when the flashlight is on
  const fill = new THREE.PointLight(0xffe8d0, 0, 3.2, 2); scene.add(fill);
  // flare light (reused)
  const flareL = new THREE.PointLight(0xff2a10, 0, 11, 1.4); flareL.position.set(0, -50, 0); scene.add(flareL);
  const flareMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.24, 10), new THREE.MeshStandardMaterial({ color: 0x700000, emissive: 0xff3010, emissiveIntensity: 3 }));
  flareMesh.rotation.z = Math.PI / 2; flareMesh.visible = false; scene.add(flareMesh);

  const fig = makeFigure(); fig.root.visible = false; scene.add(fig.root);
  // online: a flashlight for each other player (fixed count, made now so no shader has to recompile mid-game)
  const spots = [];
  if (mp) for (let i = 0; i < 3; i++) { const l = new THREE.SpotLight(0xfff1dd, 0, 26, 0.44, 0.5, 1.2); l.position.set(0, -50, 0); scene.add(l); scene.add(l.target); spots.push({ l, used: null }); }
  // cold light behind the figure so it stands out as a black silhouette at the end of the hall
  const figLight = new THREE.PointLight(0xc8d8ff, 0, 9, 1.5); figLight.position.set(0, -50, 0); scene.add(figLight);

  const start = tileCenter(m.sx, m.sy);
  // face down the longest hallway from the start
  let bestD = 0, by = 0;
  for (let d = 0; d < 4; d++) { let k = 0; while (m.open(m.sx + DIRS[d][0] * (k + 1), m.sy + DIRS[d][1] * (k + 1))) k++; if (k > bestD) { bestD = k; by = d; } }
  yaw = Math.atan2(-DIRS[by][0], -DIRS[by][1]); pitch = 0;

  G = {
    D, diffKey, seed, m, world, pool, flash, fill, dust, hand, breath, breathT: 2, flareL, flareMesh, fig, figLight,
    pos: new THREE.Vector3(start.x, 0, start.z), vel: new THREE.Vector3(),
    hp: 100, sta: 100, exhausted: false, bat: 100, flashOn: true, boost: 0,
    inv: [null, null, null, null, null],
    t: 0, alive: true, won: false, paused: false, bob: 0, lastStepPhase: 0,
    figS: 'none', figT: 0, figSeen: 0, lastFig: -1e9, lastQuad: -1, lastTile: -1, sense: 0, figTarget: null, figField: null, figFieldT: 0, figStepT: 0,
    flare: 0, flarePos: new THREE.Vector3(), fear: 0, hurt: 0, beatT: 0, ambT: 8 + Math.random() * 10, pantT: 0, lightT: 0, msgT: 0,
    stepSide: 0, figYaw: 0, figHits: 0, dist: 0, shake: 0,
    mp, isHost: mp ? NET.isHost : true, peers: new Map(), spots, netT: 0, figNetT: 0,
  };
  if (Q.has('give')) for (const k of Q.get('give').split(',')) addItem(k);
  if (Q.has('cam')) { const [x, z, yw, p] = Q.get('cam').split(',').map(Number); G.pos.set(x, 0, z); yaw = yw || 0; pitch = p || 0; }
  setupComposer();
  renderInv(); renderHP();
  G.flash.intensity = 0;
  return G;
}
function flashCookie() {
  const S = 256, cv = document.createElement('canvas'); cv.width = cv.height = S; const x = cv.getContext('2d');
  x.fillStyle = '#000'; x.fillRect(0, 0, S, S);
  const g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, '#fff'); g.addColorStop(0.16, '#f4f4f4'); g.addColorStop(0.22, '#9a9a9a'); g.addColorStop(0.28, '#c8c8c8'); g.addColorStop(0.36, '#6e6e6e');
  g.addColorStop(0.5, '#555'); g.addColorStop(0.62, '#3a3a3a'); g.addColorStop(0.66, '#4a4a4a'); g.addColorStop(0.85, '#1a1a1a'); g.addColorStop(1, '#000');
  x.fillStyle = g; x.fillRect(0, 0, S, S);
  // smudges on the lens
  for (let i = 0; i < 40; i++) { x.fillStyle = `rgba(0,0,0,${Math.random() * 0.12})`; x.beginPath(); x.arc(S / 2 + (Math.random() - 0.5) * S * 0.6, S / 2 + (Math.random() - 0.5) * S * 0.6, 4 + Math.random() * 22, 0, 7); x.fill(); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}
// dust hanging in the air: only shows where light falls on it (flashlight cone, near lit fixtures)
function makeDust() {
  const N = 900, P = new Float32Array(N * 3), S = new Float32Array(N);
  for (let i = 0; i < N; i++) { P[i * 3] = Math.random() * 12; P[i * 3 + 1] = Math.random() * 2.85; P[i * 3 + 2] = Math.random() * 12; S[i] = Math.random(); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('seed', new THREE.BufferAttribute(S, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { time: { value: 0 }, cam: { value: new THREE.Vector3() }, dir: { value: new THREE.Vector3(0, 0, -1) }, on: { value: 1 }, px: { value: 1 } },
    vertexShader: `attribute float seed; uniform float time, px; uniform vec3 cam, dir; varying float vA;
      void main(){
        vec3 p = position + vec3(sin(time * .13 + seed * 40.) * .4, sin(time * .07 + seed * 17.) * .25 - time * .015 * (seed + .3), cos(time * .11 + seed * 23.) * .4);
        p.xz = cam.xz + mod(p.xz - cam.xz + 6., 12.) - 6.; p.y = mod(p.y, 2.85);
        vec3 d = p - cam; float L = length(d);
        float cone = smoothstep(.86, .97, dot(d / L, dir));
        vA = cone * smoothstep(9., 1.5, L) * smoothstep(.15, .5, L) * (.35 + .65 * fract(seed * 7.13));
        vec4 mv = modelViewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * mv;
        gl_PointSize = px * (1.2 + seed * 2.2) * (3. / -mv.z);
      }`,
    fragmentShader: `uniform float on; varying float vA; void main(){ vec2 c = gl_PointCoord - .5; float a = smoothstep(.5, 0., length(c)); gl_FragColor = vec4(vec3(1., .96, .88) * a * vA * on * .55, 1.); }`,
  });
  const pts = new THREE.Points(g, mat); pts.frustumCulled = false; pts.renderOrder = 5;
  return pts;
}
// the flashlight in your right hand, in a worn work glove
function makeHandLight() {
  const g = new THREE.Group();
  const body = new THREE.MeshStandardMaterial({ color: 0x1b1b1c, metalness: 0.8, roughness: 0.38 });
  const glove = new THREE.MeshStandardMaterial({ color: 0x0b0a08, metalness: 0, roughness: 0.95 });
  const sleeve = new THREE.MeshStandardMaterial({ color: 0x0d1012, metalness: 0, roughness: 0.97 });
  const add = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = false; m.receiveShadow = false; g.add(m); return m; };
  add(new THREE.CylinderGeometry(0.017, 0.017, 0.2, 18).rotateX(Math.PI / 2), body, 0, 0, 0.02);
  for (let i = 0; i < 6; i++) add(new THREE.TorusGeometry(0.0172, 0.0016, 4, 18), body, 0, 0, 0.05 + i * 0.012);
  add(new THREE.CylinderGeometry(0.027, 0.018, 0.06, 22).rotateX(-Math.PI / 2), body, 0, 0, -0.105);
  add(new THREE.TorusGeometry(0.026, 0.003, 6, 24), body, 0, 0, -0.135);
  const lensMat = new THREE.MeshBasicMaterial({ color: 0xfff3dd });
  const lens = add(new THREE.CircleGeometry(0.0235, 24).rotateY(Math.PI), lensMat, 0, 0, -0.1352);
  add(new THREE.BoxGeometry(0.008, 0.006, 0.014), new THREE.MeshStandardMaterial({ color: 0x5a1010, roughness: 0.5 }), 0, 0.018, -0.02); // switch
  const fist = add(new THREE.SphereGeometry(1, 18, 12), glove, 0.004, -0.006, 0.045); fist.scale.set(0.034, 0.032, 0.062);
  const thumb = add(new THREE.CapsuleGeometry(0.009, 0.035, 4, 8).rotateX(Math.PI / 2), glove, -0.018, 0.016, 0.02); thumb.rotation.y = 0.25;
  for (let i = 0; i < 4; i++) { const k = add(new THREE.SphereGeometry(0.0105, 10, 8), glove, -0.02, -0.012 - i * 0.002, 0.012 + i * 0.019); k.scale.set(1, 1.2, 1); }
  const arm = add(new THREE.CylinderGeometry(0.036, 0.046, 0.42, 14).rotateX(Math.PI / 2), sleeve, 0.02, -0.03, 0.29); arm.rotation.y = -0.12;
  add(new THREE.CylinderGeometry(0.037, 0.037, 0.03, 14).rotateX(Math.PI / 2), glove, 0.006, -0.012, 0.1);
  g.position.set(0.2, -0.19, -0.36); g.rotation.set(0.05, 0.09, 0);
  g.userData = { lens, lensMat, sx: 0, sy: 0 };
  return g;
}
function softTex() { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); const g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.5, 'rgba(255,255,255,.35)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); }
// your breath fogging in the cold air
function makeBreath() {
  const tex = softTex(); const out = [];
  for (let i = 0; i < 5; i++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0, color: 0xdfe4ea })); s.visible = false; out.push({ s, t: 9, v: new THREE.Vector3() }); }
  return out;
}
function disposeScene(s) {
  s.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) { const ms = Array.isArray(o.material) ? o.material : [o.material]; for (const mm of ms) { for (const k in mm) if (mm[k] && mm[k].isTexture) mm[k].dispose(); mm.dispose(); } } });
}
const tileCenter = (x, y) => ({ x: (x + 0.5) * T, z: (y + 0.5) * T });
const tileOf = (x, z) => [Math.floor(x / T), Math.floor(z / T)];

// ---------------- collision ----------------
function collide(p, r) {
  const m = G.m;
  const [tx, ty] = tileOf(p.x, p.z);
  for (let y = ty - 1; y <= ty + 1; y++) for (let x = tx - 1; x <= tx + 1; x++) {
    if (m.open(x, y)) continue;
    const minx = x * T, maxx = minx + T, minz = y * T, maxz = minz + T;
    const cx = clamp(p.x, minx, maxx), cz = clamp(p.z, minz, maxz);
    const dx = p.x - cx, dz = p.z - cz, d2 = dx * dx + dz * dz;
    if (d2 < r * r) {
      const d = Math.sqrt(d2) || 1e-4;
      if (d2 === 0) { p.x += r; continue; }
      p.x += dx / d * (r - d); p.z += dz / d * (r - d);
    }
  }
  for (const s of G.world.solids) {
    const dx = p.x - s.x, dz = p.z - s.z, d = Math.hypot(dx, dz), rr = s.r * 0.6 + r;
    if (d < rr && d > 1e-4) { p.x += dx / d * (rr - d); p.z += dz / d * (rr - d); }
  }
  // closed exit door
  const dp = G.world.doorPos;
  if (!G.doorOpen && Math.hypot(p.x - dp.x, p.z - dp.z) < r + 0.25) {
    const ed = G.m.exitDir; const along = (p.x - dp.x) * ed[0] + (p.z - dp.z) * ed[1];
    if (along > -(r + 0.12)) { p.x -= ed[0] * (along + r + 0.12); p.z -= ed[1] * (along + r + 0.12); }
  }
}

// ---------------- input ----------------
addEventListener('keydown', e => {
  keys[e.code] = true;
  if (!G || !G.alive || G.won) return;
  if (e.code === 'Escape') { togglePause(); return; }
  if (G.paused) return;
  if (e.code === 'KeyF') { G.flashOn = !G.flashOn; SND.uiBeep(G.flashOn ? 1200 : 900, 0.03, 0.08, 'square'); }
  if (e.code === 'KeyE') interact();
  if (e.code === 'KeyQ') dropSelected();
  if (/^Digit[1-5]$/.test(e.code)) useItem(+e.code.slice(5) - 1);
  if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
});
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; dragging = false; });
canvas.addEventListener('mousedown', e => {
  SND.resume();
  if (!G || G.paused) return;
  if (save.set.lock && !document.pointerLockElement) { canvas.requestPointerLock?.(); return; }
  dragging = true;
});
addEventListener('mouseup', () => { dragging = false; });
addEventListener('mousemove', e => {
  if (!G || G.paused || !G.alive || G.won) return;
  if (!(dragging || document.pointerLockElement === canvas)) return;
  const s = 0.0024 * save.set.sens;
  yaw -= e.movementX * s; pitch = clamp(pitch - e.movementY * s, -1.35, 1.35);
});
canvas.addEventListener('contextmenu', e => e.preventDefault());
// touch drag to look (iPad)
let tId = null, tx = 0, ty = 0;
canvas.addEventListener('touchstart', e => { SND.resume(); if (tId !== null) return; const t = e.changedTouches[0]; tId = t.identifier; tx = t.clientX; ty = t.clientY; }, { passive: true });
canvas.addEventListener('touchmove', e => {
  for (const t of e.changedTouches) if (t.identifier === tId) {
    if (G && !G.paused && G.alive && !G.won) { const s = 0.004 * save.set.sens; yaw -= (t.clientX - tx) * s; pitch = clamp(pitch - (t.clientY - ty) * s, -1.35, 1.35); }
    tx = t.clientX; ty = t.clientY;
  }
  e.preventDefault();
}, { passive: false });
const tEnd = e => { for (const t of e.changedTouches) if (t.identifier === tId) tId = null; };
canvas.addEventListener('touchend', tEnd); canvas.addEventListener('touchcancel', tEnd);
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && G && G.alive && !G.won && !G.paused && save.set.lock) togglePause(true); });

// ---------------- inventory ----------------
function renderInv() {
  const el = $('#inv'); el.innerHTML = '';
  G.inv.forEach((k, i) => {
    const d = document.createElement('div'); d.className = 'slot' + (k ? ' full' : '');
    d.innerHTML = `<span class="n">${i + 1}</span>${k ? ITEMS[k].icon + `<span class="nm">${ITEMS[k].name}</span>` : ''}`;
    d.title = k ? `${ITEMS[k].name}: ${ITEMS[k].desc}` : '';
    d.onclick = () => useItem(i);
    el.appendChild(d);
  });
}
function flashSlot(i) { const s = $('#inv').children[i]; if (s) { s.classList.remove('flash'); void s.offsetWidth; s.classList.add('flash'); } }
function addItem(k) { const i = G.inv.indexOf(null); if (i < 0) return -1; G.inv[i] = k; renderInv(); flashSlot(i); return i; }
let selected = 0;
function useItem(i) {
  if (!G || !G.alive || G.paused) return;
  const k = G.inv[i]; selected = i;
  if (!k) return;
  const done = () => { G.inv[i] = null; renderInv(); };
  if (k === 'bandage') { if (G.hp >= 100) return msg('You are not hurt.'); G.hp = Math.min(100, G.hp + 25); done(); SND.sample('creak', { vol: 0.15, rate: 2 }); msg('+25 HP'); }
  else if (k === 'medkit') { if (G.hp >= 100) return msg('You are not hurt.'); G.hp = Math.min(100, G.hp + 60); done(); SND.uiBeep(520, 0.1, 0.06, 'sine'); msg('+60 HP'); }
  else if (k === 'drink') { G.sta = 100; G.exhausted = false; G.boost = 8; done(); SND.sample('metal_hit', { vol: 0.25, rate: 2.2 }); msg('Endless sprint for 8 seconds'); }
  else if (k === 'battery') { if (G.bat > 95) return msg('Flashlight is already full.'); G.bat = 100; G.flashOn = true; done(); SND.uiBeep(1500, 0.05, 0.06); msg('Flashlight recharged'); }
  else if (k === 'flare') {
    done(); G.flare = 20;
    const f = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)).multiplyScalar(0.7).add(G.pos);
    collide(f, 0.15); lightFlare(f.x, f.z);
    if (G.mp) NET.send({ t: 'flare', x: +f.x.toFixed(2), z: +f.z.toFixed(2) });
    msg('The flare holds it back for 20 seconds');
  }
  else if (k === 'keycard') { msg('Swipe it at the EXIT door.'); }
  renderHP();
}
function lightFlare(x, z) {
  G.flare = 20; G.flarePos.set(x, 0.03, z);
  G.flareMesh.position.copy(G.flarePos); G.flareMesh.visible = true;
  G.flareL.position.set(x, 0.35, z);
  SND.flareHiss(G.flarePos.clone(), 20);
}
function dropSelected() {
  const i = G.inv[selected] ? selected : G.inv.findIndex(Boolean);
  if (i < 0) return;
  const k = G.inv[i]; G.inv[i] = null; renderInv();
  const p = G.world.pickups.find(p => p.kind === k && p.taken) || null;
  if (p) { p.taken = false; p.mesh.visible = true; p.mesh.position.set(G.pos.x - Math.sin(yaw) * 0.6, 0, G.pos.z - Math.cos(yaw) * 0.6); if (G.mp) NET.send({ t: 'drop', i: G.world.pickups.indexOf(p), x: +p.mesh.position.x.toFixed(2), z: +p.mesh.position.z.toFixed(2) }); }
}
function nearestPickup() {
  let best = null, bd = 1.7;
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  for (const p of G.world.pickups) {
    if (p.taken) continue;
    const dx = p.mesh.position.x - G.pos.x, dz = p.mesh.position.z - G.pos.z, d = Math.hypot(dx, dz);
    if (d < bd && (d < 0.7 || (dx * fx + dz * fz) / d > 0.35)) { bd = d; best = p; }
  }
  return best;
}
function nearDoor() { const dp = G.world.doorPos; return !G.doorOpen && Math.hypot(G.pos.x - dp.x, G.pos.z - dp.z) < 1.7; }
function interact() {
  if (nearDoor()) {
    if (G.inv.includes('keycard')) { openDoor(); }
    else { SND.uiBeep(180, 0.25, 0.12, 'square'); msg('Locked. The reader wants a keycard.'); }
    return;
  }
  const p = nearestPickup();
  if (!p) return;
  if (addItem(p.kind) < 0) { msg('Inventory full (Q drops an item)'); return; }
  p.taken = true; p.mesh.visible = false;
  if (G.mp) NET.send({ t: 'take', i: G.world.pickups.indexOf(p), k: p.kind });
  SND.sample('metal_hit', { vol: 0.12, rate: 2.5 });
  msg(p.kind === 'keycard' ? 'Keycard. Now find the EXIT door.' : `${ITEMS[p.kind].name}: ${ITEMS[p.kind].desc}`);
}
function openDoor() {
  if (G.mp) NET.send({ t: 'door' });
  G.doorOpen = true; G.won = true;
  const i = G.inv.indexOf('keycard'); if (i >= 0) { G.inv[i] = null; renderInv(); }
  G.world.readerLed.material.emissive.setHex(0x20ff40);
  SND.uiBeep(1320, 0.12, 0.1, 'sine'); setTimeout(() => SND.uiBeep(1760, 0.18, 0.1, 'sine'), 130);
  SND.sample('door_bang', { vol: 0.6, rate: 0.7, pos: G.world.doorPos });
  SND.setLoop('chase', 0, 2); SND.setLoop('ten', 0, 1); SND.setLoop('amb', 0, 3); SND.setLoop('esc', 0.9, 2);
  G.winT = 0;
}

// ---------------- messages / HUD ----------------
function msg(t, secs = 3) { const el = $('#msg'); el.textContent = t; el.style.opacity = 1; G && (G.msgT = secs); }
function renderHP() {
  const p = Math.max(0, G.hp);
  $('#hpfill').style.width = p + '%'; $('#hplag').style.width = p + '%'; $('#hptxt').textContent = Math.ceil(p);
}
function fmt(s) { const m = Math.floor(s / 60), r = Math.floor(s % 60); return `${m}:${String(r).padStart(2, '0')}`; }

// ---------------- the figure ----------------
// who the figure can go after: you, and (online) the other players
const ME = { id: 0, local: true, name: 'You', get pos() { return G.pos; }, get yaw() { return yaw; }, get sprint() { return G.speedNow > WALK + 0.5; } };
function huntable() {
  const o = []; if (G.alive && !G.won) o.push(ME);
  if (G.peers) for (const r of G.peers.values()) if (r.alive && !r.esc && r.seen) o.push(r);
  return o;
}
const validTarget = w => w && (w.local ? (G.alive && !G.won) : (G.peers && G.peers.get(w.id) === w && w.alive && !w.esc));
function chaseTarget(P) {
  let best = null, bd = 1e9;
  for (const w of huntable()) { const d = Math.hypot(w.pos.x - P.x, w.pos.z - P.z); const sc = d - (lineClear(G.m, P.x / T, P.z / T, w.pos.x / T, w.pos.z / T) ? 100 : 0); if (sc < bd) { bd = sc; best = w; } }
  return best;
}
// sounds the figure makes: the host plays them and tells everyone else
function figSfx(k, pos, o = {}) { playSfx(k, pos, o); if (G.mp && G.isHost) NET.send({ t: 'sfx', k, x: pos ? +pos.x.toFixed(2) : null, y: pos ? +pos.y.toFixed(2) : 0, z: pos ? +pos.z.toFixed(2) : 0, o }); }
function playSfx(k, pos, o = {}) {
  const p = pos && pos.x != null ? new THREE.Vector3(pos.x, pos.y, pos.z) : null;
  if (k === 'bone') SND.sample('hit_bone', { vol: 1.3, rate: o.r || 0.85, pos: p });
  else if (k === 'croak') SND.croak(p, o.v || 1, o.s || 1);
  else if (k === 'yell') SND.sample('z_yell', { vol: 1.6, rate: 0.62, pos: p, dist: 0.5 });
  else if (k === 'sting') SND.sting(0.8);
  else if (k === 'creak') SND.sample('creak', { vol: 0.5, rate: 0.6, muffle: 0.7, pos: p });
}
function quadOf(y) { // which grid direction the camera faces
  const fx = -Math.sin(y), fz = -Math.cos(y);
  if (Math.abs(fx) > Math.abs(fz)) return fx > 0 ? 0 : 2;
  return fz > 0 ? 1 : 3;
}
function trySpawn(force, cap = 6, who = ME) {
  const m = G.m, D = G.D;
  if (!validTarget(who)) return;
  if (!force) {
    if (G.t < D.firstAt || G.t - G.lastFig < D.cool || G.figS !== 'none' || G.behind) return;
    const p = clamp(0.12 + (G.t - G.lastFig - D.cool) / 90, 0.12, 0.55);
    if (Math.random() > p) return;
    const r = Math.random();
    if (who.local) {
      if (r < 0.22 && spawnWatcher()) return;
      if (r >= 0.22 && r < 0.34 && startBehind()) return;
    } else if (r < 0.34) { NET.send({ t: 'scare', k: r < 0.22 ? 'watch' : 'behind' }, who.id); G.lastFig = G.t; return; } // their own private scare
  }
  const [tx, ty] = tileOf(who.pos.x, who.pos.z);
  const q = quadOf(who.yaw);
  const [dx, dy] = DIRS[q];
  let k = 0; while (m.open(tx + dx * (k + 1), ty + dy * (k + 1))) k++;
  if (k < 5 && !force) return;
  if (k < 2) return;
  k = Math.min(k, cap);
  const fx = tx + dx * k, fy = ty + dy * k;
  if (fx === m.ex && fy === m.ey) return;
  const c = tileCenter(fx, fy);
  const F = G.fig;
  F.root.position.set(c.x, 0, c.z);
  G.figYaw = Math.atan2(dx, dy); // facing away from you
  F.root.rotation.y = G.figYaw; F.headYaw = 0; F.jitter = 0;
  F.root.visible = true;
  // backlight: one tile further along (or above it if that's a wall)
  const bx = m.open(fx + dx, fy + dy) ? c.x + dx * T * 0.9 : c.x + dx * 0.6, bz = m.open(fx + dx, fy + dy) ? c.z + dy * T * 0.9 : c.z + dy * 0.6;
  G.figLight.position.set(bx, H - 0.5, bz); G.figLightOn = 1;
  G.figS = 'stand'; G.figT = 0; G.figSeen = 0; G.lastFig = G.t; G.figTwists = 0; F.stretch = 1; F.tilt = 0; G.figTgt = who;
  SND.setLoop('ten', 0.7, 3);
}
// a watcher: it stands at the far end FACING you, head cocked, perfectly still. Look too long, or get close, and the lights go out.
function spawnWatcher() {
  const m = G.m;
  const [tx, ty] = tileOf(G.pos.x, G.pos.z);
  const [dx, dy] = DIRS[quadOf(yaw)];
  let k = 0; while (m.open(tx + dx * (k + 1), ty + dy * (k + 1))) k++;
  if (k < 5) return false;
  k = Math.min(k, 5);
  const c = tileCenter(tx + dx * k, ty + dy * k), F = G.fig;
  F.root.position.set(c.x, 0, c.z); G.figYaw = Math.atan2(-dx, -dy); F.root.rotation.y = G.figYaw;
  F.headYaw = 0; F.jitter = 0; F.stretch = 1.35; F.tilt = 0.75 * (Math.random() < 0.5 ? -1 : 1);
  F.root.visible = true;
  G.figLight.position.set(c.x + dx * 0.8, H - 0.5, c.z + dy * 0.8);
  G.figS = 'watch'; G.figT = 0; G.figSeen = 0; G.lastFig = G.t;
  SND.croak(F.root.position.clone().setY(2), 0.9, 1.6);
  return true;
}
// it is right behind you. you hear it breathe first.
function startBehind() {
  const m = G.m, back = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  const p = G.pos.clone().addScaledVector(back, 1.7);
  const [bx, by] = tileOf(p.x, p.z);
  if (!m.open(bx, by) || !lineClear(m, G.pos.x / T, G.pos.z / T, p.x / T, p.z / T)) return false;
  G.behind = { t: 0, yaw0: yaw, pos: p, shown: false };
  SND.breath(p.clone().setY(1.9), 1.1);
  G.lastFig = G.t;
  return true;
}
function vanish(lightsOut) {
  G.figLocal = false;
  G.fig.root.visible = false; G.figS = 'none'; G.lastKnown = null; G.fig.stretch = 1; G.fig.tilt = 0;
  if (lightsOut) G.blackout = 0.22;
  SND.setLoop('ten', 0, 1.5);
}
function figVisible(who = ME) { // can that player see it (in view + line of sight)?
  const F = G.fig.root.position, Pp = who.pos;
  if (!lineClear(G.m, Pp.x / T, Pp.z / T, F.x / T, F.z / T)) return false;
  const dx = F.x - Pp.x, dz = F.z - Pp.z, d = Math.hypot(dx, dz);
  const fx = -Math.sin(who.yaw), fz = -Math.cos(who.yaw);
  return (dx * fx + dz * fz) / d > Math.cos(0.6);
}
function updateFigure(dt) {
  const F = G.fig, P = F.root.position;
  if (G.figS === 'chase') { const P0 = G.fig.root.position; const bx = Math.sin(G.figYaw) * 0.9, bz = Math.cos(G.figYaw) * 0.9; G.figLight.position.set(P0.x + bx, H - 0.4, P0.z + bz); }
  const fl0 = (G.figS === 'stand' || G.figS === 'twist' || G.figS === 'turn' || G.figS === 'watch') ? 9 * (Math.random() < 0.06 ? 0.1 : 1) : G.figS === 'chase' ? 8 * (Math.random() < 0.1 ? 0.15 : 1) : 0;
  G.figLight.intensity = lerp(G.figLight.intensity, fl0, Math.min(1, dt * 4));
  if (G.figS === 'none') return;
  // who is it after? (online: whoever is nearest / in sight once it runs)
  let who = G.figTgt && G.figS !== 'watch' ? G.figTgt : ME;
  if (G.figS === 'chase' && G.mp) who = chaseTarget(P) || who;
  if (G.figS !== 'watch' && G.figS !== 'lunge' && !validTarget(who)) { figGone(true); return; }
  G.figTgt = who;
  const TP = who.pos;
  const toP = new THREE.Vector3(TP.x - P.x, 0, TP.z - P.z);
  const dist = toP.length();
  G.figDist = Math.hypot(G.pos.x - P.x, G.pos.z - P.z);
  G.figT += dt;
  const los = lineClear(G.m, P.x / T, P.z / T, TP.x / T, TP.z / T);
  G.figMoving = false;
  if (G.figS === 'stand') {
    F.pose(G.t, dt, 'idle', 0);
    if (figVisible(who)) G.figSeen += dt;
    if (G.figSeen > 0.5 || G.figT > 4 || dist < 7) { G.figS = 'twist'; G.figT = 0; figSfx('sting'); }
  } else if (G.figS === 'twist') {
    F.pose(G.t, dt, 'idle', 0);
    // head turns around to face you in jerky, cracking steps
    const steps = [0.25, 0.6, 0.95, 1.3];
    const k = steps.filter(s => G.figT > s).length;
    if (k > G.figTwists) { G.figTwists = k; figSfx('bone', P.clone().setY(2), { r: +(0.75 + Math.random() * 0.2).toFixed(2) }); F.jitter = 0.3; G.glitchKick = 0.5; }
    const target = Math.PI * (k / 4);
    F.headYaw += (target - F.headYaw) * Math.min(1, dt * 30);
    F.stretch = 1 + 0.45 * clamp(G.figT / 1.4, 0, 1);       // the neck pulls out longer as it turns
    if (G.figT > 1.55) { F.jitter = 0; F.tilt += (0.7 - F.tilt) * Math.min(1, dt * 8); } // then the head cocks sideways
    if (G.figT > 1.6 && !G.figCroaked) { G.figCroaked = true; figSfx('croak', P.clone().setY(2.2), { v: 1.1, s: 1.0 }); }
    if (G.figT > 2.4) { G.figCroaked = false; G.figS = 'turn'; G.figT = 0; G.turnFrom = G.figYaw; G.turnTo = Math.atan2(toP.x, toP.z); }
  } else if (G.figS === 'turn') {
    F.pose(G.t, dt, 'idle', 0);
    const t = clamp(G.figT / 0.3, 0, 1);
    let dy = G.turnTo - G.turnFrom; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    G.figYaw = G.turnFrom + dy * t; F.root.rotation.y = G.figYaw;
    F.headYaw = Math.PI - (Math.PI + 0) * t; // keep looking at you while the body comes round
    F.headYaw = Math.atan2(Math.sin(G.turnFrom + Math.PI - G.figYaw), Math.cos(G.turnFrom + Math.PI - G.figYaw));
    F.stretch = lerp(1.45, 1.1, t); F.tilt = lerp(0.7, 0.25, t);
    if (t >= 1) {
      F.headYaw = 0; F.tilt = 0.25; G.figS = 'chase'; G.glitchKick = 1; G.croakT = 1.5; G.figT = 0; G.sense = 0;
      figSfx('yell', P.clone().setY(2));
      SND.setLoop('ten', 0, 0.5); SND.setLoop('chase', 1, 0.3); SND.setLoop('amb', 0.15, 1);
    }
  } else if (G.figS === 'chase') {
    // does it know where you are? sight, or hearing you run
    const sprinting = who.sprint;
    const pathD = G.figField ? G.figField[tileOf(P.x, P.z)[1] * G.m.W + tileOf(P.x, P.z)[0]] * T : dist;
    const heard = sprinting ? pathD < G.D.hear : pathD < 4.5;
    if (los || heard) { G.sense = 0; G.lastKnown = TP.clone(); } else G.sense += dt;
    if (G.sense > G.D.giveUp && !los) { figGone(); return; }
    // movement: straight at you when it sees you, else along the maze toward where it last knew you were
    G.figFieldT -= dt;
    const tgt = G.lastKnown || TP;
    if (G.figFieldT <= 0) { const [ttx, tty] = tileOf(tgt.x, tgt.z); G.figField = bfs(G.m.g, G.m.W, ttx, tty); G.figFieldT = 0.25; }
    let dir = new THREE.Vector3();
    if (los && dist < 30) dir.copy(toP);
    else {
      const [fx, fy] = tileOf(P.x, P.z), W = G.m.W, f = G.figField;
      let best = null, bd = f[fy * W + fx];
      for (const [dx, dy] of DIRS) { const v = f[(fy + dy) * W + fx + dx]; if (v >= 0 && v < bd) { bd = v; best = [dx, dy]; } }
      const c = best ? tileCenter(fx + best[0], fy + best[1]) : (() => { const t = tgt; return { x: t.x, z: t.z }; })();
      // stay near the hallway's middle when turning corners
      const here = tileCenter(fx, fy);
      dir.set(c.x - P.x, 0, c.z - P.z);
      if (best) { const side = best[0] ? (here.z - P.z) : (here.x - P.x); if (best[0]) dir.z += side * 2; else dir.x += side * 2; }
    }
    const dl = dir.length();
    // jerky, wrong movement: lurches and freezes, but on average exactly your sprint speed
    const stut = 1 + 0.75 * Math.sin(G.t * 10.5) * (Math.sin(G.t * 2.3) > -0.3 ? 1 : 0.2);
    let speed = FIG_SPEED * stut;
    if (Math.random() < dt * 0.5) F.spasm = 0.35;
    G.croakT -= dt; if (G.croakT <= 0) { G.croakT = 2.2 + Math.random() * 2.5; figSfx('croak', P.clone().setY(2), { v: 1.2, s: 0.9 }); }
    if (dl > 1e-3) {
      dir.multiplyScalar(1 / dl);
      const np = P.clone().addScaledVector(dir, speed * dt);
      // a burning flare: it will not come any closer to it
      if (G.flare > 0) { const fd0 = Math.hypot(P.x - G.flarePos.x, P.z - G.flarePos.z), fd1 = Math.hypot(np.x - G.flarePos.x, np.z - G.flarePos.z); if (fd1 < 3.4 && fd1 < fd0) { np.copy(P); speed = 0; } }
      collide(np, 0.28); P.copy(np);
      if (speed > 0) { const want = Math.atan2(dir.x, dir.z); let d = want - G.figYaw; d = Math.atan2(Math.sin(d), Math.cos(d)); G.figYaw += d * Math.min(1, dt * 10); F.root.rotation.y = G.figYaw; }
    }
    F.jitter = 0.18; F.stretch = 1.1; F.tilt = 0.25 + Math.sin(G.t * 1.7) * 0.2;
    F.pose(G.t, dt, speed > 0 ? 'run' : 'lunge', FIG_SPEED); G.figMoving = speed > 0;
    // its footsteps: heavy, fast, ringing steel
    G.figStepT -= dt * (speed > 0 ? 1 : 0);
    if (G.figStepT <= 0 && speed > 0) { G.figStepT = 0.2; SND.step({ vol: 1.5, pos: P.clone().setY(0.2), heavy: 1, run: 1 }); }
    if (dist < 0.95) { if (who.local) { if (G.alive) caught(); } else catchRemote(who); }
  } else if (G.figS === 'lunge') {
    F.pose(G.t, dt, 'lunge', 0);
  } else if (G.figS === 'watch') {
    F.pose(G.t, dt, 'idle', 0);
    F.headYaw = 0; F.jitter = Math.random() < 0.04 ? 0.5 : 0;
    // it slowly turns its head to keep staring at you
    const want = Math.atan2(toP.x, toP.z); let d = want - G.figYaw; d = Math.atan2(Math.sin(d), Math.cos(d)); F.headYaw = clamp(d, -1, 1);
    if (figVisible(ME)) G.figSeen += dt;
    if (G.figSeen > 1.4 || dist < 4.2 || G.figT > 9 || !los) { vanish(true); SND.glitchHit(0.8); G.lastFig = G.t; }
  }
}
function figGone(quiet) {
  const was = G.figS;
  G.fig.stretch = 1; G.fig.tilt = 0;
  G.fig.root.visible = false; G.figS = 'none'; G.lastFig = G.t; G.lastKnown = null;
  SND.setLoop('chase', 0, 3); SND.setLoop('ten', 0, 2); SND.setLoop('amb', 0.8, 4);
  if (!quiet) { figSfx('creak', G.fig.root.position.clone()); if (was === 'chase') msg(G.mp ? 'It lost you all...' : 'It lost you...', 2.5); }
}
// online: it caught someone else. their own page plays the jump scare; here it is simply gone
function catchRemote(who) {
  NET.send({ t: 'caught' }, who.id);
  G.fig.root.visible = false; G.figS = 'none'; G.lastFig = G.t + 10; G.lastKnown = null; G.fig.stretch = 1; G.fig.tilt = 0;
  SND.setLoop('chase', 0, 2); SND.setLoop('ten', 0, 1); SND.setLoop('amb', 0.8, 4);
  SND.sample('v_scream_m', { vol: 0.8, pos: who.pos.clone().setY(1.6) });
  msg(`It got ${who.name}!`, 3);
}
function caught() {
  G.figS = 'lunge'; G.scare = 0; G.scare2 = false;
  SND.screech(1);
  G.shake = 1;
}
function afterScare() {
  G.figLocal = false;
  G.hp -= G.D.dmg; G.hurt = 1; G.figHits++;
  G.fig.eyes.forEach(e => e.scale.setScalar(1)); G.figLight.intensity = 0;
  SND.sample('v_scream_m', { vol: 0.9 });
  renderHP();
  if (G.hp <= 0) { G.hp = 0; renderHP(); die(); return; }
  // you survive: it drops you and is gone
  SND.sample('bodyfall', { vol: 0.8 });
  G.fig.root.visible = false; G.figS = 'none'; G.lastFig = G.t + 10; G.lastKnown = null;
  SND.setLoop('chase', 0, 2); SND.setLoop('amb', 0.8, 4);
  G.knock = 2.2;
  msg('Get up. Keep moving.', 3);
}
function die() {
  G.figLocal = false;
  G.alive = false;
  if (G.mp) NET.send({ t: 'p', ...myState() });
  SND.sample('bodyfall', { vol: 1 });
  SND.setLoop('chase', 0, 0.5); SND.setLoop('ten', 0, 0.5); SND.setLoop('amb', 0.4, 3);
  $('#black').style.transition = 'opacity 1.5s'; $('#black').style.opacity = 1;
  setTimeout(() => {
    $('#deadstat').innerHTML = `You lasted ${fmt(G.t)} in the hallways.<br>Walked ${Math.round(G.dist)} m · hit ${G.figHits} time${G.figHits === 1 ? '' : 's'}`;
    mpEndScreens();
    show('dead'); $('#hud').classList.add('hide');
  }, 1600);
}
function win() {
  const best = save.best[G.diffKey];
  const nb = !best || G.t < best;
  if (nb) { save.best[G.diffKey] = G.t; persist(); }
  $('#winstat').innerHTML = `Time: ${fmt(G.t)}${nb ? ' · NEW BEST' : ` · best ${fmt(best)}`}<br>Walked ${Math.round(G.dist)} m · caught ${G.figHits} time${G.figHits === 1 ? '' : 's'}`;
  show('win'); $('#hud').classList.add('hide');
  mpEndScreens();
}

// ---------------- per-frame update ----------------
const tmpV = new THREE.Vector3();
let smoothDir = new THREE.Vector3(0, 0, -1);
function update(dt) {
  const m = G.m;
  G.t += dt;
  if (G.msgT > 0) { G.msgT -= dt; if (G.msgT <= 0) $('#msg').style.opacity = 0; }

  // --- jump scare playing ---
  if (G.figS === 'lunge' && G.alive) {
    G.scare += dt;
    const F = G.fig;
    // it is right in your face
    const fwd = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    const want = Math.atan2(F.root.position.x - G.pos.x, F.root.position.z - G.pos.z);
    // turn you toward it
    let tgtYaw = Math.atan2(-(F.root.position.x - G.pos.x), -(F.root.position.z - G.pos.z));
    let d = tgtYaw - yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); yaw += d * Math.min(1, dt * 14);
    pitch += (0.08 - pitch) * Math.min(1, dt * 10);
    const lz = clamp(G.scare / 0.18, 0, 1); let dd = lerp(2.2, 1.0, lz);
    if (G.scare > 0.55) dd = lerp(1.0, 0.86, clamp((G.scare - 0.55) / 0.08, 0, 1)); // second lurch, even closer
    if (G.scare > 0.55 && !G.scare2) { G.scare2 = true; SND.glitchHit(1.2); SND.croak(null, 1.2, 0.7); }
    G.glitchKick = Math.max(G.glitchKick || 0, G.scare < 0.12 || (G.scare > 0.55 && G.scare < 0.65) ? 1 : 0.15);
    $('#hurt').style.opacity = 0.35 + Math.random() * 0.4; F.root.position.set(G.pos.x + fwd.x * dd, -0.28, G.pos.z + fwd.z * dd);
    G.figLight.position.set(G.pos.x - fwd.x * 0.3, H - 0.3, G.pos.z - fwd.z * 0.3); G.figLight.intensity = 0.6 + Math.random() * 0.8;
    F.eyes.forEach(e => e.scale.setScalar(0.32)); 
    F.root.rotation.y = Math.atan2(-fwd.x, -fwd.z);
    F.headYaw = Math.sin(G.scare * 47) * 0.12; F.jitter = 0.9; F.stretch = 1.2; F.tilt = 0.4 * Math.sin(G.scare * 31); F.pose(G.t, dt, 'lunge', 0);
    G.shake = 1;
    // keep its face level with your eyes, whatever its height
    F.root.updateMatrixWorld(true); F.head.getWorldPosition(tmpV); F.root.position.y += camera.position.y - 0.13 - tmpV.y;
    fxPass.uniforms.glitch.value = G.glitchKick * 0.6; fxPass.uniforms.fear.value = 1;
    if (G.scare > 1.25) afterScare();
    return;
  }
  if (G.mp && G.doorOpen && !G.won) {
    G.world.doorPivot.rotation.y = lerp(G.world.doorPivot.rotation.y, 1.7, Math.min(1, dt * 2));
    if (G.alive && Math.hypot(G.pos.x - G.world.doorPos.x, G.pos.z - G.world.doorPos.z) < 1.6) { G.won = true; G.winT = 0.5; SND.setLoop('chase', 0, 2); SND.setLoop('ten', 0, 1); SND.setLoop('amb', 0, 3); SND.setLoop('esc', 0.9, 2); }
  }
  if (G.won) { G.winT += dt; const a = clamp(G.winT / 1.2, 0, 1); G.world.doorPivot.rotation.y = Math.max(G.world.doorPivot.rotation.y, a * 1.7); G.flash.intensity *= 0.97; $('#white').style.opacity = clamp((G.winT - 0.8) / 2, 0, 1); if (G.winT > 3.2 && !G.winShown) { G.winShown = true; win(); } }

  // --- move ---
  const knock = G.knock > 0; if (knock) G.knock -= dt;
  let ix = 0, iz = 0;
  if (G.alive && !G.won && !knock && !G.paused) {
    if (keys.KeyW) iz -= 1; if (keys.KeyS) iz += 1; if (keys.KeyA) ix -= 1; if (keys.KeyD) ix += 1;
    if (keys.ArrowLeft) yaw += 2.2 * dt; if (keys.ArrowRight) yaw -= 2.2 * dt;
    if (keys.ArrowUp) iz -= 1; if (keys.ArrowDown) iz += 1;
  }
  const moving = ix || iz;
  const wantSprint = (keys.ShiftLeft || keys.ShiftRight) && iz < 0 && !G.exhausted;
  if (G.boost > 0) G.boost -= dt;
  const sprint = moving && wantSprint && (G.sta > 0 || G.boost > 0);
  const hurtSlow = G.hp < 25 ? 0.85 : 1;
  const spd = (sprint ? SPRINT : WALK) * hurtSlow * (iz > 0 && !ix ? 0.75 : 1);
  if (sprint && G.boost <= 0) { G.sta -= 9 * dt; if (G.sta <= 0) { G.sta = 0; G.exhausted = true; SND.sample('v_pant', { vol: 0.7 }); } }
  else G.sta = Math.min(100, G.sta + (moving ? 11 : 20) * dt);
  if (G.exhausted && G.sta > 30) G.exhausted = false;
  const fwd = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)), right = new THREE.Vector3(-fwd.z, 0, fwd.x);
  const want = new THREE.Vector3().addScaledVector(fwd, -iz).addScaledVector(right, ix);
  if (want.lengthSq() > 0) want.normalize().multiplyScalar(spd);
  G.vel.lerp(want, Math.min(1, dt * (moving ? 9 : 12)));
  const before = G.pos.clone();
  G.pos.addScaledVector(G.vel, dt);
  collide(G.pos, PR);
  const moved = before.distanceTo(G.pos);
  G.dist += moved; G.speedNow = moved / Math.max(dt, 1e-4);

  // --- head bob + footsteps ---
  const sp = G.speedNow;
  if (sp > 0.3) {
    G.bob += dt * (sp > 4 ? 11.5 : 7.6);
    const ph = Math.floor(G.bob / Math.PI);
    if (ph !== G.lastStepPhase) { G.lastStepPhase = ph; const wet = G.world.puddles.some(p => Math.hypot(p.x - G.pos.x, p.z - G.pos.z) < 0.85); if (wet) SND.splash(sp > 4 ? 1 : 0.6); SND.step({ vol: (sp > 4 ? 0.85 : 0.45) * (wet ? 0.6 : 1), run: sp > 4 ? 1 : 0 }); }
  } else G.bob += (Math.round(G.bob / Math.PI) * Math.PI - G.bob) * Math.min(1, dt * 6);
  const bobAmt = sp > 4 ? 0.055 : 0.03;
  const by = Math.abs(Math.sin(G.bob)) * bobAmt * Math.min(1, sp / 2), bx = Math.cos(G.bob) * bobAmt * 0.6 * Math.min(1, sp / 2);
  G.shake = Math.max(0, G.shake - dt * 1.5);
  const sh = G.shake * 0.03;
  const kneel = knock ? Math.sin(clamp(G.knock / 2.2, 0, 1) * Math.PI) * 1.0 : 0;
  camera.position.set(G.pos.x + right.x * bx + (Math.random() - 0.5) * sh, EYE + by - 0.03 - kneel + (Math.random() - 0.5) * sh, G.pos.z + right.z * bx + (Math.random() - 0.5) * sh);
  camera.rotation.set(0, 0, 0); camera.rotation.order = 'YXZ';
  const breathe = Math.sin(G.t * (1.4 + G.fear * 1.6)) * (0.004 + G.fear * 0.004);
  camera.rotation.y = yaw + Math.sin(G.t * 0.37) * 0.003; camera.rotation.x = pitch + breathe + (knock ? kneel * 0.4 : 0); camera.rotation.z = -bx * 0.25 + (knock ? kneel * 0.3 : 0);
  camera.fov = lerp(camera.fov, 72 + (sp > 4 ? 6 : 0) + G.fear * 4, Math.min(1, dt * 3)); camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  SND.listener(camera);

  // --- turning into a hallway may bring it ---
  const [tx, ty] = tileOf(G.pos.x, G.pos.z);
  const quad = quadOf(yaw), tile = ty * m.W + tx;
  if (!G.mp || G.isHost) { if (G.lastQuad >= 0 && (quad !== G.lastQuad)) trySpawn(false); updateFigure(dt); }
  else if (G.figLocal) updateFigure(dt);   // my own private scare (watcher / jump scare)
  else applyFigSnap(dt);                    // the shared figure, as the host sees it
  G.lastQuad = quad; G.lastTile = tile;

  // --- the hand: lags behind fast turns, bobs with your steps, drops a little when sprinting ---
  const hd = G.hand.userData, yvel = (yaw - (G.handYaw ?? yaw)) / Math.max(dt, 1e-3), pvel = (pitch - (G.handPitch ?? pitch)) / Math.max(dt, 1e-3); G.handYaw = yaw; G.handPitch = pitch;
  hd.sx = lerp(hd.sx, clamp(yvel * 0.012, -0.05, 0.05), Math.min(1, dt * 10)); hd.sy = lerp(hd.sy, clamp(-pvel * 0.01, -0.04, 0.04), Math.min(1, dt * 10));
  const run = sp > 4 ? 1 : 0; G.handRun = lerp(G.handRun || 0, run, Math.min(1, dt * 6));
  G.hand.position.set(0.2 + hd.sx + bx * 0.35, -0.19 + hd.sy - by * 0.5 - G.handRun * 0.035 - kneel * 0.1, -0.36 + G.handRun * 0.02);
  G.hand.rotation.set(0.05 - G.handRun * 0.12 + by * 0.6, 0.09 + hd.sx * 2, -hd.sx * 1.5 + G.handRun * 0.1);
  G.hand.visible = G.alive && !G.won;
  // --- flashlight (comes out of the torch in your hand, lags a little behind your view) ---
  const cdir = new THREE.Vector3(); camera.getWorldDirection(cdir);
  smoothDir.lerp(cdir, Math.min(1, dt * 14)).normalize();
  const fl = G.flash;
  G.hand.updateMatrixWorld(true); hd.lens.getWorldPosition(fl.position); fl.position.addScaledVector(cdir, 0.02);
  fl.target.position.copy(fl.position).addScaledVector(smoothDir, 6);
  fl.target.updateMatrixWorld();
  if (G.flashOn && G.bat > 0) G.bat = Math.max(0, G.bat - dt * 100 / 330);
  let fI = (G.flashOn && G.bat > 0) ? (fl.map ? 44 : 32) : 0;
  if (G.bat < 20 && Math.random() < 0.04) fI *= 0.2;
  if (G.bat < 10) fI *= 0.5;
  if (G.figS !== 'none' && G.figDist < 14 && Math.random() < 0.18) fI *= Math.random() * 0.4;
  if (G.won) fI = 0;
  fl.intensity = lerp(fl.intensity, fI, 0.5);
  hd.lensMat.color.setScalar(0.08 + 0.92 * clamp(fl.intensity / 40, 0, 1)).multiply(tmpV.set(1, 0.95, 0.87));
  // breath: a puff every few seconds, faster when you are out of breath; only shows in the light
  G.breathT -= dt;
  if (G.breathT <= 0 && G.alive) {
    G.breathT = G.sta < 40 || sp > 4 ? 0.9 + Math.random() * 0.4 : 2.8 + Math.random() * 1.5;
    const b = G.breath.find(b => b.t > 1.6); if (b) { b.t = 0; b.s.visible = true; b.s.position.copy(camera.position).addScaledVector(cdir, 0.22).add(tmpV.set(0, -0.09, 0)); b.v.copy(cdir).multiplyScalar(0.32 + sp * 0.05).add(tmpV.set(0, 0.06, 0)).add(G.vel.clone().multiplyScalar(0.9)); }
  }
  for (const b of G.breath) { if (b.t > 1.6) { b.s.visible = false; continue; } b.t += dt; b.s.position.addScaledVector(b.v, dt); b.v.multiplyScalar(1 - dt * 1.2); const k = b.t / 1.6; b.s.scale.setScalar(0.1 + k * 0.55); b.s.material.opacity = Math.sin(Math.PI * Math.min(1, k * 1.4)) * 0.075 * (0.25 + 0.75 * clamp(fl.intensity / 40, 0, 1)); }
  G.fill.position.copy(camera.position).addScaledVector(fwd, 0.6).setY(0.9); G.fill.intensity = fl.intensity * 0.012;
  { const u = G.dust.material.uniforms; u.time.value = G.t; u.cam.value.copy(fl.position); u.dir.value.copy(smoothDir); u.on.value = fl.intensity / 40; u.px.value = renderer.getPixelRatio() * innerHeight / 400; }
  // water dripping into the puddles
  G.dripT = (G.dripT ?? 2) - dt;
  if (G.dripT <= 0) {
    G.dripT = 0.6 + Math.random() * 2.2;
    let best = null, bd = 18; for (const p of G.world.puddles) { const d = Math.hypot(p.x - G.pos.x, p.z - G.pos.z); if (d < bd && Math.random() < 0.6) { bd = d; best = p; } }
    if (best) SND.drip(tmpV.set(best.x, 0.1, best.z).clone(), clamp(1.2 - bd / 18, 0.15, 1));
  }
  if (G.bat <= 0 && G.flashOn && !G.batMsg) { G.batMsg = true; msg('The flashlight died. Find a battery.'); }
  if (G.bat > 0) G.batMsg = false;

  // --- ceiling lights ---
  updateLights(dt);

  // --- flare ---
  if (G.flare > 0) {
    G.flare -= dt;
    G.flareL.intensity = (8 + Math.random() * 5) * clamp(G.flare / 2, 0, 1);
    G.flareMesh.material.emissiveIntensity = 2 + Math.random() * 2;
    if (G.flare <= 0) { G.flareL.intensity = 0; G.flareMesh.material.emissiveIntensity = 0.1; }
  }

  // --- pickups glint + prompt ---
  for (const p of G.world.pickups) if (!p.taken) { const gl = p.mesh.children.find(c => c.userData.glint); if (gl) gl.scale.setScalar(0.6 + Math.max(0, Math.sin(G.t * 3 + p.mesh.position.x)) * 1.2); }
  let pr = '';
  if (G.alive && !G.won) {
    if (nearDoor()) pr = G.inv.includes('keycard') ? '<b>E</b> Swipe keycard' : 'EXIT — locked (needs a keycard)';
    else if (G.doorOpen && Math.hypot(G.pos.x - G.world.doorPos.x, G.pos.z - G.world.doorPos.z) < 4) pr = 'The EXIT is open — go through!';
    else { const p = nearestPickup(); if (p) pr = `<b>E</b> Pick up ${ITEMS[p.kind].name}`; }
  }
  const pe = $('#prompt'); if (pe.innerHTML !== pr) pe.innerHTML = pr;

  // --- fear / audio mix ---
  let fear = 0;
  if (G.figS === 'stand' || G.figS === 'twist' || G.figS === 'turn') fear = 0.55;
  if (G.figS === 'chase') fear = clamp(1 - G.figDist / 30, 0.35, 1);
  if (G.figS === 'watch') fear = 0.6;
  // "behind you": you heard it breathe. if you turn round in time, it is there.
  if (G.behind) {
    const B = G.behind; B.t += dt;
    let dy = yaw - B.yaw0; dy = Math.abs(Math.atan2(Math.sin(dy), Math.cos(dy)));
    if (!B.shown && dy > 2.1 && B.t < 3.2 && (G.figS === 'none' || (G.mp && !G.isHost && !G.fig.root.visible))) {
      B.shown = true; B.st = 0; const F = G.fig;
      F.root.position.set(B.pos.x, 0, B.pos.z); G.figYaw = Math.atan2(G.pos.x - B.pos.x, G.pos.z - B.pos.z); F.root.rotation.y = G.figYaw;
      F.headYaw = 0; F.stretch = 1.3; F.tilt = -0.8; F.jitter = 0.4; F.root.visible = true; G.figS = 'behind'; G.figLocal = !!G.mp;
      G.figLight.position.set(G.pos.x, H - 0.3, G.pos.z); G.figLight.intensity = 3;
      SND.glitchHit(1); G.glitchKick = 0.55; G.shake = 0.6;
    }
    if (B.shown) {
      B.st += dt; G.fig.pose(G.t, dt, 'loom', 0); fear = 0.9;
      if (B.st > 0.45) { vanish(true); G.behind = null; G.lastFig = G.t; }
    } else if (B.t > 3.2) G.behind = null;
  }
  if (G.blackout > 0) G.blackout -= dt;
  G.fear = lerp(G.fear, fear, Math.min(1, dt * 2));
  G.beatT -= dt;
  if (G.fear > 0.15 && G.beatT <= 0) { G.beatT = 60 / (70 + G.fear * 90); SND.heartbeat(0.25 + G.fear * 0.6); }
  SND.setLoop('wind', sp > 4 ? 0.03 : 0, 0.3);
  if (G.sta < 35 && G.alive) { G.pantT -= dt; if (G.pantT <= 0) { G.pantT = 1.8 + Math.random(); SND.sample('v_pant', { vol: 0.35 + (35 - G.sta) / 70 }); } }
  // ambient scares
  G.ambT -= dt;
  if (G.ambT <= 0 && !G.won) {
    G.ambT = 12 + Math.random() * 22;
    const a = Math.random() * 6.28, r = 10 + Math.random() * 18;
    const pos = new THREE.Vector3(G.pos.x + Math.cos(a) * r, 1.5, G.pos.z + Math.sin(a) * r);
    const pick = Math.random();
    if (pick < 0.35) SND.sample('metal_fall', { vol: 0.5, rate: 0.7 + Math.random() * 0.3, pos, muffle: 0.7 });
    else if (pick < 0.6) SND.sample('door_bang', { vol: 0.6, rate: 0.6, pos, muffle: 0.8 });
    else if (pick < 0.75) SND.sample('creak', { vol: 0.5, rate: 0.5 + Math.random() * 0.3, pos, muffle: 0.5 });
    else if (pick < 0.85) SND.sample('v_scream_m', { vol: 0.18, rate: 0.8, pos, muffle: 0.9 });
    else { for (let i = 0; i < 4; i++) setTimeout(() => G && G.alive && SND.step({ vol: 0.35, pos, heavy: 0.6 }), i * 330); }
  }

  // --- HUD bars ---
  $('#sta i').style.width = G.sta + '%';
  $('#sta i').style.background = G.exhausted ? '#a33' : G.boost > 0 ? '#5cf' : '#cfc8b8';
  $('#bat i').style.width = G.bat + '%';
  G.hurt = Math.max(0, G.hurt - dt * 0.5);
  const lowHp = G.hp < 30 ? (0.25 + 0.15 * Math.sin(G.t * 4)) : 0;
  $('#hurt').style.opacity = Math.max(G.hurt, lowHp);

  // --- post fx ---
  fxPass.uniforms.time.value = G.t;
  fxPass.uniforms.fear.value = G.fear;
  fxPass.uniforms.hurt.value = G.hurt;
  // glitch: spikes on its tricks, plus a steady tear while you can see it close
  G.glitchKick = Math.max(0, (G.glitchKick || 0) - dt * 2.5);
  let gl = G.glitchKick;
  if (G.fig.root.visible && G.figS !== 'none' && G.figDist !== undefined) { const fd = Math.hypot(G.fig.root.position.x - G.pos.x, G.fig.root.position.z - G.pos.z); if (figVisible()) gl = Math.max(gl, clamp(1 - fd / 14, 0, 1) * 0.45 + (Math.random() < 0.05 ? 0.4 : 0)); }
  fxPass.uniforms.glitch.value = gl;
  fxPass.uniforms.dark.value = G.blackout > 0 ? 1 : 0;
  const yv = (yaw - (G.lastYaw ?? yaw)) / Math.max(dt, 1e-3); G.lastYaw = yaw;
  G.blurV = lerp(G.blurV || 0, clamp(yv * 0.0022, -0.018, 0.018), Math.min(1, dt * 18));
  fxPass.uniforms.blur.value = Math.abs(G.blurV) > 0.0012 ? G.blurV : 0;
}

// ceiling lights: give the light pool to the fixtures you can actually see
const visFix = [];
function updateLights(dt) {
  const t = G.t, tm = G.world.tubeMats;
  // flicker patterns
  const fl = k => {
    const s = Math.sin(t * (k === 'f0' ? 31 : k === 'f1' ? 17 : 47) + Math.sin(t * 3.1)) ;
    if (k === 'f0') return Math.random() < 0.08 ? 0.05 : 1;
    if (k === 'f1') return (Math.sin(t * 0.7) > 0.6 && Math.random() < 0.5) ? 0.05 : 1;
    return s > 0.2 ? 1 : (Math.random() < 0.3 ? 0.6 : 0.02);
  };
  const lv = { on: 1, off: 0, f0: fl('f0'), f1: fl('f1'), f2: fl('f2') };
  // near the figure every light stutters
  const figNear = G.figS !== 'none' && G.fig.root.visible;
  for (const k of ['f0', 'f1', 'f2']) tm[k].emissiveIntensity = 2.6 * lv[k];
  tm.on.emissiveIntensity = figNear && G.figDist < 10 && Math.random() < 0.15 ? 0.6 : 2.6;
  const hz = G.world.hazeMats; if (hz) { for (const k of ['f0', 'f1', 'f2']) if (hz[k]) hz[k].uniforms.k.value = lv[k]; if (hz.on) hz.on.uniforms.k.value = tm.on.emissiveIntensity / 2.6; }
  G.lightT -= dt;
  if (G.lightT <= 0) {
    G.lightT = 0.15;
    visFix.length = 0;
    const px = G.pos.x / T, pz = G.pos.z / T;
    for (const f of G.world.fixtures) {
      if (f.state === 'off') continue;
      const d = Math.hypot(f.wx - G.pos.x, f.wz - G.pos.z);
      if (d > 24) continue;
      if (d > 3 && !lineClear(G.m, px, pz, f.x + 0.5, f.y + 0.5)) continue;
      visFix.push([d, f]);
    }
    visFix.sort((a, b) => a[0] - b[0]);
    const want = visFix.slice(0, G.pool.length).map(v => v[1]);
    // keep lights on the same fixture if still wanted, hand the rest out
    const free = [];
    for (const p of G.pool) { if (p.f && want.includes(p.f)) want.splice(want.indexOf(p.f), 1); else free.push(p); }
    for (const p of free) { const f = want.shift(); if (f && p.f !== f) { p.f = f; p.cur = 0; p.l.position.set(f.wx, H - 0.45, f.wz); } else if (!f) p.f = null; }
  }
  for (const p of G.pool) {
    let target = 0;
    if (p.f) {
      target = 5.5 * lv[p.f.state];
      if (figNear && Math.hypot(p.f.wx - G.fig.root.position.x, p.f.wz - G.fig.root.position.z) < 8) target *= Math.random() < 0.4 ? 0.05 : 1;
      if (p.f.state === 'on' && tm.on.emissiveIntensity < 1) target *= 0.25;
    }
    p.cur = lerp(p.cur, target, Math.min(1, dt * (target < p.cur ? 25 : 10)));
    p.l.intensity = p.cur;
  }
  // buzz loudness from the nearest live fixture
  const nd = visFix.length ? visFix[0][0] : 99;
  SND.setLoop('buzz', clamp(1 - nd / 6, 0, 1) * 0.035, 0.3);
}

// ---------------- screens ----------------
const screens = ['title', 'how', 'settings', 'pause', 'dead', 'win', 'loading', 'online'];
let lastScreen = 'title';
function show(id) { for (const s of screens) $('#' + s).classList.toggle('hide', s !== id); if (id !== 'settings') lastScreen = id === 'how' ? 'title' : id; }
function hideAll() { for (const s of screens) $('#' + s).classList.add('hide'); }
function showBest() { for (const el of document.querySelectorAll('[data-best]')) { const b = save.best[el.dataset.best]; el.textContent = b ? `Best escape: ${fmt(b)}` : 'Not escaped yet'; } }
document.addEventListener('click', e => {
  const md = e.target.closest('[data-mpdiff]');
  if (md && NET && NET.isHost) { SND.resume(); SND.uiBeep(220, 0.05, 0.05, 'triangle'); hostStart(md.dataset.mpdiff); return; }
  const b = e.target.closest('[data-go],[data-diff]');
  if (!b) return;
  SND.resume(); SND.uiBeep(220, 0.05, 0.05, 'triangle');
  if (b.dataset.diff) { startGame(b.dataset.diff); return; }
  const go = b.dataset.go;
  if (go === 'diff') { $('#mainmenu').classList.add('hide'); $('#diffmenu').classList.remove('hide'); showBest(); }
  else if (go === 'title') { show('title'); $('#mainmenu').classList.remove('hide'); $('#diffmenu').classList.add('hide'); }
  else if (go === 'how') show('how');
  else if (go === 'settings') { const from = lastScreen; show('settings'); lastScreen = from; loadSettingsUI(); }
  else if (go === 'back') show(lastScreen === 'pause' ? 'pause' : 'title');
  else if (go === 'resume') togglePause(false);
  else if (go === 'quit') toTitle();
  else if (go === 'retry') { if (G && G.mp) { if (NET && NET.isHost) hostStart(G.diffKey); else msgScreen('Waiting for the host to start the next maze…'); } else startGame(G ? G.diffKey : 'normal'); }
  else if (go === 'online') openOnline();
  else if (go === 'mp-create') mpCreate();
  else if (go === 'mp-join') mpJoin();
  else if (go === 'mp-leave') { if (NET) { NET.leave(); NET = null; } show('title'); $('#mainmenu').classList.remove('hide'); $('#diffmenu').classList.add('hide'); }
});
function loadSettingsUI() {
  for (const el of document.querySelectorAll('[data-set]')) el.value = save.set[el.dataset.set];
}
document.addEventListener('input', e => {
  const k = e.target.dataset?.set; if (!k) return;
  const v = +e.target.value; save.set[k] = v; persist();
  SND.A.vol.master = save.set.master; SND.A.vol.music = save.set.music; SND.A.vol.sfx = save.set.sfx; SND.setVolumes();
  if (k === 'gfx' && G) { setupComposer(); G.flash.castShadow = v > 0; }
});
function togglePause(on) {
  if (!G || !G.alive || G.won) return;
  G.paused = on ?? !G.paused;
  if (G.paused) { show('pause'); if (document.pointerLockElement) document.exitPointerLock(); }
  else { hideAll(); }
}
function toTitle() {
  if (document.pointerLockElement) document.exitPointerLock();
  if (NET) { NET.leave(); NET = null; }
  G = null; $('#hud').classList.add('hide');
  $('#black').style.transition = 'none'; $('#black').style.opacity = 0; $('#white').style.opacity = 0;
  show('title'); $('#mainmenu').classList.remove('hide'); $('#diffmenu').classList.add('hide');
  SND.setLoop('chase', 0, 0.5); SND.setLoop('ten', 0, 0.5); SND.setLoop('esc', 0, 1); SND.setLoop('amb', 0.6, 2); SND.setLoop('buzz', 0, 0.3); SND.setLoop('wind', 0, 0.3); SND.setLoop('vent', 0, 1);
  buildTitleScene();
}
function startGame(diff, seed, mp = false, sync = null) {
  hideAll(); $('#loading').classList.remove('hide'); $('#loading').textContent = 'LOADING';
  setTimeout(() => {
    newRun(diff, seed, mp);
    if (mp) mpBegin(sync);
    $('#loading').classList.add('hide'); $('#hud').classList.remove('hide');
    $('#black').style.transition = 'none'; $('#black').style.opacity = 1; $('#white').style.opacity = 0;
    requestAnimationFrame(() => { $('#black').style.transition = 'opacity 3s'; $('#black').style.opacity = 0; });
    SND.setLoop('amb', 0.8, 3); SND.setLoop('chase', 0, 0.2); SND.setLoop('esc', 0, 0.2); SND.setLoop('ten', 0, 0.2); SND.setLoop('vent', 0.06, 3);
    msg('You wake up on cold steel. Find the keycard. Find the way out.', 6);
    if (Q.has('spawn')) setTimeout(() => { G.lastFig = -1e9; trySpawn(true); }, +Q.get('spawn') * 1000 || 1000);
  }, 30);
}

// title background: a slow drift down a real hallway with the figure at the end
let titleCam = null;
function buildTitleScene() {
  newRun('easy', 4242);
  G.title = true; G.alive = true;
  // find the longest straight run and stand at one end of it
  const m = G.m; let best = null;
  for (let y = 0; y < m.W; y++) for (let x = 0; x < m.W; x++) { if (!m.open(x, y)) continue; for (const d of [0, 1]) { if (m.open(x - DIRS[d][0], y - DIRS[d][1])) continue; let k = 0; while (m.open(x + DIRS[d][0] * (k + 1), y + DIRS[d][1] * (k + 1))) k++; if (!best || k > best.k) best = { x, y, d, k }; } }
  const c = tileCenter(best.x, best.y);
  G.pos.set(c.x, 0, c.z); yaw = Math.atan2(-DIRS[best.d][0], -DIRS[best.d][1]); pitch = 0;
  const f = tileCenter(best.x + DIRS[best.d][0] * best.k, best.y + DIRS[best.d][1] * best.k);
  G.fig.root.position.set(f.x, 0, f.z); G.fig.root.rotation.y = Math.atan2(DIRS[best.d][0], DIRS[best.d][1]); G.fig.root.visible = true;
  titleCam = { t: 0, d: best.d }; G.hand.visible = false;
}
function titleUpdate(dt) {
  titleCam.t += dt;
  const fwd = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
  G.pos.addScaledVector(fwd, dt * 0.25);
  G.t += dt;
  camera.position.set(G.pos.x, EYE + Math.sin(titleCam.t * 0.8) * 0.01, G.pos.z);
  camera.rotation.order = 'YXZ'; camera.rotation.set(0, yaw + Math.sin(titleCam.t * 0.2) * 0.03, 0);
  camera.updateMatrixWorld();
  // the head on the title screen slowly creaks round, then snaps back
  const F = G.fig; const k = (titleCam.t % 14);
  F.headYaw = k > 9 ? Math.min(Math.PI, (k - 9) * 1.2) : 0;
  F.pose(G.t, dt, 'idle', 0);
  const cdir = new THREE.Vector3(); camera.getWorldDirection(cdir);
  G.flash.position.copy(camera.position).add(tmpV.set(0.15, -0.2, 0)); G.flash.target.position.copy(camera.position).addScaledVector(cdir, 6); G.flash.target.updateMatrixWorld();
  G.flash.intensity = 40 * (Math.random() < 0.03 ? 0.3 : 1);
  updateLights(dt);
  fxPass.uniforms.time.value = G.t; fxPass.uniforms.fear.value = 0.1;
}

// ---------------- online (2-4 players, peer to peer) ----------------
let NET = null;
const NAMES_KEY = 'hallwayescape.name';
function openOnline() {
  show('online');
  $('#onl-start').classList.toggle('hide', !!(NET && NET.code)); $('#onl-lobby').classList.toggle('hide', !(NET && NET.code));
  $('#onl-name').value = (() => { try { return localStorage.getItem(NAMES_KEY) || ''; } catch { return ''; } })();
  const sup = netSupport();
  $('#onl-status').textContent = sup.ok ? '' : sup.reason;
}
function myName() { const n = ($('#onl-name').value || '').trim() || 'Player'; if (!NOSAVE) try { localStorage.setItem(NAMES_KEY, n); } catch { } return n; }
function wireNet() {
  NET.on.players = list => renderLobby(list);
  NET.on.start = d => startGame(d.diff, d.seed, true, d.sync);
  NET.on.msg = (d, from) => onNetMsg(d, from);
  NET.on.left = (id, why) => { const r = G && G.peers && G.peers.get(id); if (r) { if (G.mp) msg(`${r.name} ${why === 'left' ? 'left' : 'lost connection'}.`, 3); removePeer(id); } };
  NET.on.host = id => {
    renderLobby(NET.players);
    if (G && G.mp) { const was = G.isHost; G.isHost = NET.isHost; if (G.isHost && !was) { G.figS = 'none'; G.fig.root.visible = false; G.lastFig = G.t; G.figLocal = false; msg('The host left. You run the figure now.', 3); } }
  };
  NET.on.error = m => { $('#onl-status').textContent = m; };
}
async function mpCreate() {
  const sup = netSupport(); if (!sup.ok) { $('#onl-status').textContent = sup.reason; return; }
  $('#onl-status').textContent = 'Creating a room…';
  NET = new Net(); wireNet();
  try { await NET.host(myName(), {}); $('#onl-status').textContent = ''; openOnline(); renderLobby(NET.players); }
  catch (e) { $('#onl-status').textContent = e.message || 'Could not create a room.'; NET = null; }
}
async function mpJoin(code) {
  const sup = netSupport(); if (!sup.ok) { $('#onl-status').textContent = sup.reason; return; }
  code = (code || $('#onl-code').value || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (code.length !== 5) { $('#onl-status').textContent = 'Room codes are 5 letters.'; return; }
  $('#onl-status').textContent = `Looking for room ${code}…`;
  NET = new Net(); wireNet();
  try { await NET.join(code, myName(), {}); $('#onl-status').textContent = ''; openOnline(); renderLobby(NET.players); }
  catch (e) { $('#onl-status').textContent = e.message || 'Could not join.'; NET = null; }
}
function renderLobby(list) {
  if (!NET) return;
  $('#onl-roomcode').textContent = NET.code || '-----';
  $('#onl-players').innerHTML = (list || []).map(p => `<div class="${p.me ? 'me' : ''}">${escapeHtml(p.name)}${p.id === NET.room?.hostId ? ' — host' : ''}${p.me ? ' (you)' : ''}</div>`).join('');
  $('#onl-hostctl').classList.toggle('hide', !NET.isHost); $('#onl-wait').classList.toggle('hide', NET.isHost);
  // somebody joined while a game is running: the host sends them into the same maze
  if (G && G.mp && NET.isHost && !G.title) for (const p of list || []) if (!p.me && !G.peers.has(p.id) && !G.sentStart?.has(p.id)) { (G.sentStart ||= new Set()).add(p.id); NET.send({ t: 'start', diff: G.diffKey, seed: G.seed, sync: mpSync() }, p.id); }
}
const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function hostStart(diff) {
  const seed = (Math.random() * 1e9) | 0;
  NET.send({ t: 'start', diff, seed });
  startGame(diff, seed, true);
}
function mpSync() { return { taken: G.world.pickups.map((p, i) => p.taken ? i : -1).filter(i => i >= 0), door: !!G.doorOpen }; }
function msgScreen(t) { for (const el of document.querySelectorAll('.mpstat')) el.textContent = t; }
function mpBegin(sync) {
  G.isHost = NET.isHost; G.sentStart = new Set(NET.players.map(p => p.id));
  for (const p of NET.players) if (!p.me) addPeer(p.id, p.name);
  if (sync) { for (const i of sync.taken || []) { const pk = G.world.pickups[i]; if (pk) { pk.taken = true; pk.mesh.visible = false; } } if (sync.door) remoteDoor(null); }
  renderTeam();
}
function myState() { return { x: +G.pos.x.toFixed(2), z: +G.pos.z.toFixed(2), y: +yaw.toFixed(3), p: +pitch.toFixed(3), f: G.flashOn && G.bat > 0 ? 1 : 0, s: +(G.speedNow || 0).toFixed(2), h: Math.round(G.hp), a: G.alive ? 1 : 0, e: G.won ? 1 : 0 }; }
function addPeer(id, name) {
  if (G.peers.has(id)) return G.peers.get(id);
  const n = (G.peers.size % 3);
  const av = makePerson(['#232b33', '#33261f', '#212b24'][n], name);
  av.root.visible = false; scene.add(av.root);
  const spot = G.spots.find(s => !s.used); if (spot) spot.used = id;
  const r = { id, name, pos: new THREE.Vector3(), tpos: new THREE.Vector3(), yaw: 0, tyaw: 0, pitch: 0, fl: 1, sp: 0, hp: 100, alive: true, esc: false, seen: false, av, spot, lastQuad: -1, phase: 0, get sprint() { return this.sp > WALK + 0.5; } };
  G.peers.set(id, r);
  renderTeam();
  return r;
}
function removePeer(id) {
  const r = G.peers.get(id); if (!r) return;
  scene.remove(r.av.root); if (r.spot) { r.spot.used = null; r.spot.l.intensity = 0; r.spot.l.position.set(0, -50, 0); }
  G.peers.delete(id); renderTeam();
}
function renderTeam() {
  const el = $('#team'); if (!el) return;
  if (!G || !G.mp) { el.innerHTML = ''; return; }
  el.innerHTML = [...G.peers.values()].map(r => `<div class="t ${!r.alive ? 'dead' : r.esc ? 'esc' : ''}">${escapeHtml(r.name)}${r.esc ? ' — escaped' : !r.alive ? ' — dead' : ''}<b><i style="width:${Math.max(0, r.hp)}%"></i></b></div>`).join('');
}
function mpEndScreens() {
  if (!G || !G.mp) { msgScreen(''); return; }
  const rows = [...G.peers.values()].map(r => `${escapeHtml(r.name)}: ${r.esc ? 'escaped' : !r.alive ? 'dead' : 'still inside'}`);
  for (const el of document.querySelectorAll('.mpstat')) el.innerHTML = rows.join(' · ') + (NET && NET.isHost ? '' : '<br>The host starts the next maze.');
}
function remoteDoor(name) {
  G.doorOpen = true; G.world.readerLed.material.emissive.setHex(0x20ff40);
  SND.sample('door_bang', { vol: 0.6, rate: 0.7, pos: G.world.doorPos });
  if (name) msg(`${name} opened the EXIT! Get to the red door.`, 5);
}
function onNetMsg(d, from) {
  if (!G || !G.mp || G.title) return;
  let r = G.peers.get(from);
  if (!r && d.t === 'p') { const p = NET.players.find(q => q.id === from); r = addPeer(from, p ? p.name : 'Player'); }
  switch (d.t) {
    case 'p': {
      r.tpos.set(d.x, 0, d.z); if (!r.seen) { r.pos.copy(r.tpos); r.seen = true; r.av.root.visible = true; }
      r.tyaw = d.y; r.pitch = d.p; r.fl = d.f; r.sp = d.s;
      const wasAlive = r.alive, wasEsc = r.esc; r.alive = !!d.a; r.esc = !!d.e; const hpCh = r.hp !== d.h; r.hp = d.h;
      if (wasAlive && !r.alive) { msg(`${r.name} is dead.`, 3); }
      if (!wasEsc && r.esc) msg(`${r.name} escaped!`, 3);
      if (wasAlive !== r.alive || wasEsc !== r.esc || hpCh) renderTeam();
      break;
    }
    case 'f': if (!G.isHost) G.figSnap = d; break;
    case 'sfx': if (!G.isHost) playSfx(d.k, d.x != null ? d : null, d.o || {}); break;
    case 'take': { const pk = G.world.pickups[d.i]; if (pk && !pk.taken) { pk.taken = true; pk.mesh.visible = false; } if (d.k === 'keycard') msg(`${r ? r.name : 'Someone'} found the keycard.`, 3); break; }
    case 'drop': { const pk = G.world.pickups[d.i]; if (pk) { pk.taken = false; pk.mesh.visible = true; pk.mesh.position.set(d.x, 0, d.z); } break; }
    case 'flare': lightFlare(d.x, d.z); break;
    case 'door': if (!G.doorOpen) remoteDoor(r ? r.name : 'Someone'); break;
    case 'scare': if (G.alive && !G.won && G.figS === 'none' && !G.fig.root.visible) { if (d.k === 'watch') { G.figLocal = true; if (!spawnWatcher()) G.figLocal = false; } else startBehind(); } break;
    case 'caught': if (G.alive && !G.won && G.figS !== 'lunge') { G.figLocal = true; G.fig.root.visible = true; caught(); } break;
  }
}
// the shared figure as the host sees it
const FIG_MODE = { chase: 'run', lunge: 'lunge', behind: 'loom' };
function figSnapshot() {
  const F = G.fig, P = F.root.position, hide = G.figS === 'watch' || G.figS === 'behind' || G.figS === 'none' || !F.root.visible;
  return { t: 'f', s: hide ? 'none' : G.figS, v: hide ? 0 : 1, x: +P.x.toFixed(2), z: +P.z.toFixed(2), y: +G.figYaw.toFixed(3), hy: +F.headYaw.toFixed(3), st: +F.stretch.toFixed(2), ti: +F.tilt.toFixed(2), j: +F.jitter.toFixed(2),
    m: G.figS === 'chase' ? (G.figMoving ? 'run' : 'lunge') : FIG_MODE[G.figS] || 'idle', lx: +G.figLight.position.x.toFixed(2), ly: +G.figLight.position.y.toFixed(2), lz: +G.figLight.position.z.toFixed(2), li: +G.figLight.intensity.toFixed(1) };
}
function applyFigSnap(dt) {
  const s = G.figSnap, F = G.fig; if (!s) return;
  const prev = G.figS; G.figS = s.s;
  if (s.v) {
    if (!F.root.visible) F.root.position.set(s.x, 0, s.z); else F.root.position.lerp(tmpV.set(s.x, 0, s.z), Math.min(1, dt * 14));
    let dy = s.y - G.figYaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); G.figYaw += dy * Math.min(1, dt * 14); F.root.rotation.y = G.figYaw;
    F.headYaw = s.hy; F.stretch = s.st; F.tilt = s.ti; F.jitter = s.j; F.root.visible = true;
    F.pose(G.t, dt, s.m, FIG_SPEED);
    if (s.m === 'run') { G.figStepT -= dt; if (G.figStepT <= 0) { G.figStepT = 0.2; SND.step({ vol: 1.5, pos: F.root.position.clone().setY(0.2), heavy: 1, run: 1 }); } }
  } else F.root.visible = false;
  G.figLight.position.set(s.lx, s.ly, s.lz); G.figLight.intensity = lerp(G.figLight.intensity, s.li, Math.min(1, dt * 8));
  G.figDist = Math.hypot(G.pos.x - F.root.position.x, G.pos.z - F.root.position.z);
  if (prev !== G.figS) {
    if (G.figS === 'stand') SND.setLoop('ten', 0.7, 3);
    else if (G.figS === 'chase') { SND.setLoop('ten', 0, 0.5); SND.setLoop('chase', 1, 0.3); SND.setLoop('amb', 0.15, 1); G.glitchKick = 1; }
    else if (G.figS === 'none') { SND.setLoop('chase', 0, 3); SND.setLoop('ten', 0, 2); SND.setLoop('amb', 0.8, 4); }
    if (G.figS === 'twist') G.figTwists = 0;
  }
}
function mpTick(dt) {
  if (!NET) return;
  // my state, 12 times a second
  G.netT -= dt; if (G.netT <= 0) { G.netT = 1 / 12; NET.send({ t: 'p', ...myState() }); }
  if (G.isHost) {
    // the figure can come for any of us when we turn into a hallway
    for (const r of G.peers.values()) { if (!r.seen || !r.alive || r.esc) continue; const q = quadOf(r.yaw); if (r.lastQuad >= 0 && q !== r.lastQuad) trySpawn(false, 6, r); r.lastQuad = q; }
    // dead host: the world still has to run for the others
    if (!G.alive && G.figS !== 'lunge') { G.t += dt; updateFigure(dt); }
    G.figNetT -= dt; if (G.figNetT <= 0) { G.figNetT = 1 / 15; NET.send(figSnapshot()); }
  }
  // the other players: smooth movement, walk cycle, their flashlights
  for (const r of G.peers.values()) {
    if (!r.seen) continue;
    r.pos.lerp(r.tpos, Math.min(1, dt * 10));
    let dy = r.tyaw - r.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); r.yaw += dy * Math.min(1, dt * 12);
    const vis = r.alive && !r.esc; r.av.root.visible = vis;
    r.av.root.position.copy(r.pos); r.av.root.rotation.y = r.yaw + Math.PI;
    r.phase += dt * (r.sp > 4 ? 11.5 : 7.6) * Math.min(1, r.sp / 1.5);
    r.av.pose(r.phase, r.sp, r.pitch);
    if (r.spot) {
      const l = r.spot.l, on = vis && r.fl;
      r.av.lamp.getWorldPosition(l.position);
      const dir = new THREE.Vector3(-Math.sin(r.yaw) * Math.cos(r.pitch), Math.sin(r.pitch), -Math.cos(r.yaw) * Math.cos(r.pitch));
      l.target.position.copy(l.position).addScaledVector(dir, 6); l.target.updateMatrixWorld();
      l.intensity = lerp(l.intensity, on ? 30 : 0, 0.4);
      r.av.lens.color.setScalar(on ? 1 : 0.06);
    }
    // their footsteps on the steel
    if (vis && r.sp > 0.5) { const ph = Math.floor(r.phase / Math.PI); if (ph !== r.stepPh) { r.stepPh = ph; SND.step({ vol: r.sp > 4 ? 0.7 : 0.4, pos: r.pos.clone().setY(0.1), run: r.sp > 4 ? 1 : 0 }); } }
    r.av.tag.visible = vis && r.pos.distanceTo(G.pos) < 16;
  }
}
// another survivor: work clothes, a head torch in hand, a name over their head
function makePerson(color, name) {
  const root = new THREE.Group();
  const cloth = new THREE.MeshStandardMaterial({ color, roughness: 0.92 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x161616, roughness: 0.9 });
  const skin = new THREE.MeshStandardMaterial({ color: 0x7a5a48, roughness: 0.75 });
  const J = (p, x, y, z) => { const g = new THREE.Group(); g.position.set(x, y, z); p.add(g); return g; };
  const M = (p, geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; p.add(m); return m; };
  const hips = J(root, 0, 0.92, 0);
  const torso = M(hips, new THREE.CapsuleGeometry(0.17, 0.42, 6, 12), cloth, 0, 0.33, 0); torso.scale.set(1, 1, 0.68);
  const neck = J(hips, 0, 0.7, 0);
  M(neck, new THREE.CylinderGeometry(0.05, 0.055, 0.1, 10), skin, 0, 0.04, 0);
  const head = M(neck, new THREE.SphereGeometry(0.105, 16, 12), skin, 0, 0.17, 0.01); head.scale.set(0.9, 1.08, 1);
  M(neck, new THREE.SphereGeometry(0.11, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), dark, 0, 0.19, -0.005).scale.set(0.95, 1.05, 1.05); // hair
  const legs = [], arms = [];
  for (const s of [-1, 1]) {
    const hip = J(hips, s * 0.1, 0, 0); M(hip, new THREE.CapsuleGeometry(0.065, 0.36, 4, 10), cloth, 0, -0.22, 0);
    const kn = J(hip, 0, -0.45, 0); M(kn, new THREE.CapsuleGeometry(0.055, 0.36, 4, 10), cloth, 0, -0.2, 0); M(kn, new THREE.BoxGeometry(0.1, 0.07, 0.24), dark, 0, -0.43, 0.05);
    legs.push({ hip, kn, s });
    const sh = J(hips, s * 0.22, 0.6, 0); M(sh, new THREE.CapsuleGeometry(0.05, 0.26, 4, 10), cloth, 0, -0.16, 0);
    const el = J(sh, 0, -0.32, 0); M(el, new THREE.CapsuleGeometry(0.045, 0.24, 4, 10), cloth, 0, -0.14, 0); M(el, new THREE.SphereGeometry(0.045, 8, 6), dark, 0, -0.3, 0);
    arms.push({ sh, el, s });
  }
  // the flashlight in the right hand
  const tor = J(arms[1].el, 0, -0.3, 0);
  M(tor, new THREE.CylinderGeometry(0.018, 0.018, 0.2, 10).rotateX(Math.PI / 2), dark, 0, 0, 0.05);
  const lens = new THREE.MeshBasicMaterial({ color: 0xfff3dd }); M(tor, new THREE.CircleGeometry(0.022, 14), lens, 0, 0, 0.152);
  const lamp = J(tor, 0, 0, 0.16);
  // name tag
  const c = document.createElement('canvas'); c.width = 256; c.height = 64; const x = c.getContext('2d');
  x.font = '34px Oswald, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = 'rgba(0,0,0,.55)'; x.fillRect(0, 8, 256, 48); x.fillStyle = '#e8e0d4'; x.fillText(name.slice(0, 16), 128, 33);
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: true, transparent: true, fog: false })); tag.scale.set(0.8, 0.2, 1); tag.position.y = 2.05; root.add(tag);
  const pose = (ph, sp, pitch) => {
    const a = Math.min(1, sp / 2.4), run = sp > 4;
    hips.position.y = 0.92 + Math.abs(Math.sin(ph)) * 0.04 * a;
    for (const L of legs) { const q = ph + (L.s > 0 ? 0 : Math.PI); L.hip.rotation.x = Math.sin(q) * (run ? 0.8 : 0.5) * a; L.kn.rotation.x = -Math.max(0, -Math.cos(q)) * (run ? 1.2 : 0.7) * a; }
    arms[0].sh.rotation.x = -Math.sin(ph) * 0.5 * a; arms[0].el.rotation.x = -0.3 - (run ? 0.8 : 0) * a;
    arms[1].sh.rotation.x = -1.2 - pitch * 0.8; arms[1].el.rotation.x = -0.25; // torch held out in front, follows where they look
    tor.rotation.x = -pitch - arms[1].sh.rotation.x - arms[1].el.rotation.x;
    torso.rotation.x = run ? 0.18 : 0.04; neck.rotation.x = -pitch * 0.6;
  };
  return { root, pose, lamp, lens, tag };
}

// ---------------- loop ----------------
let last = performance.now(), fpsAcc = 0, fpsN = 0;
window.__he = { get G() { return G; }, get NET() { return NET; }, openDoor, trySpawn, spawnWatcher, startBehind, newRun, get yaw() { return yaw; }, set yaw(v) { yaw = v; }, get pitch() { return pitch; }, set pitch(v) { pitch = v; }, keys, fps: 0, step: (n = 1, dt = 1 / 60) => { for (let i = 0; i < n; i++) frame(dt); } };
function frame(dt) {
  if (!G) return;
  if (G.title) titleUpdate(dt);
  else if ((!G.paused || G.mp) && (G.alive || G.figS === 'lunge')) update(dt);
  if (G.mp && !G.title) mpTick(dt);
  else if (!G.alive) { fxPass.uniforms.time.value += dt; }
  composer.render();
}
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  fpsAcc += dt; fpsN++; if (fpsAcc > 1) { window.__he.fps = Math.round(fpsN / fpsAcc); fpsAcc = 0; fpsN = 0; }
  if (Q.has('manual')) return;
  frame(dt);
}

// ---------------- boot ----------------
(async () => {
  SND.A.vol.master = save.set.master; SND.A.vol.music = save.set.music; SND.A.vol.sfx = save.set.sfx;
  await document.fonts.ready.catch(() => { });
  const au = SND.initAudio(Q.has('mute'));
  buildTitleScene();
  composer.render();
  await au;
  $('#loading').classList.add('hide');
  // browsers start audio only after a click
  const kick = () => { SND.resume(); removeEventListener('pointerdown', kick); removeEventListener('keydown', kick); };
  addEventListener('pointerdown', kick); addEventListener('keydown', kick);
  SND.setLoop('amb', 0.6, 2);
  if (Q.has('go')) startGame(Q.get('diff') || 'normal'); else show('title');
  if (Q.has('mphost') || Q.has('mpjoin')) {
    openOnline(); $('#onl-name').value = Q.get('mpname') || 'Tester';
    if (Q.has('mphost')) { NET = new Net(); wireNet(); NET.host(myName(), {}, Q.get('mphost')).then(() => { openOnline(); renderLobby(NET.players); }, e => console.log('host fail', e.message)); }
    else setTimeout(() => mpJoin(Q.get('mpjoin')), 1500);
    if (Q.has('mpauto')) { const iv = setInterval(() => { if (NET && NET.isHost && NET.players.length >= 2) { clearInterval(iv); hostStart(Q.get('mpauto')); } }, 500); }
  }
  requestAnimationFrame(loop);
})();
