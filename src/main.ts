import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import './style.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import terrainUrl from '../data/sites/nishiwaki_basin/terrain.bin?url';
import imageryUrl from '../data/sites/nishiwaki_basin/imagery.jpg?url';
import terrainMeta from '../data/sites/nishiwaki_basin/terrain.json';
import scene0 from '../data/sites/nishiwaki_basin/scene.json';
import layoutA from '../data/sites/nishiwaki_basin/layouts/layout_a_straight_hairpin.json';
import layoutB from '../data/sites/nishiwaki_basin/layouts/layout_b_elevation_sweep.json';
import layoutC from '../data/sites/nishiwaki_basin/layouts/layout_c_arena.json';
import version1 from '../data/sites/nishiwaki_basin/layouts/edits/version-1.json';
import { inLane } from './core/pits.ts';
import { depthOf, seatHeight } from './core/stands.ts';
import { runoffFigures } from './core/runoff.ts';
import { Terrain } from './core/terrain.ts';
import { buildTrack, type Corner, type Layout, type Track } from './core/track.ts';
import { KART_TRACK, RAVINE, TERRACES, fromControlPoints } from './core/layouts.ts';
import { KART_LIMITS, RULE_SETS, checkKart, ruleSet, type RuleSet } from './core/rules.ts';
import type { Kind } from './core/vehicle.ts';
import { decodeLayout, encodeLayout, snap } from './core/share.ts';
import { feelOf, talk, type Feel } from './core/feel.ts';
import { Rumble, appCopy, canRumble, inApp } from './rumble.ts';
import { axis, pedals, reach } from './core/stick.ts';
import { Car, autopilot, type Controls } from './core/car.ts';
import { Carver, GroundMesh } from './world/ground.ts';
import { buildPitGround, buildRoad, buildRunoff, lineAid } from './world/road.ts';
import { Props } from './world/props.ts';
import { buildCar } from './world/carModel.ts';
import { buildKart } from './world/kartModel.ts';
import { buildSky, SUN } from './world/sky.ts';
import { Sound } from './audio.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const mod = (i: number, n: number) => ((i % n) + n) % n;
const copy = (l: Layout): Layout => structuredClone(l);
const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
// Each venue type keeps its own saved layout, so working on one never touches the other.
const SAVE: Record<Kind, string> = { car: 'track-lab:layout', kart: 'track-lab:kart' }, LAST = 'track-lab:venue';

const PRESETS: Layout[] = [TERRACES, RAVINE, fromControlPoints('Straight and hairpin', layoutA), fromControlPoints('Elevation sweep', layoutB), fromControlPoints('Arena', layoutC), fromControlPoints('Version 1', version1), KART_TRACK];

// ---------- scene ----------
const canvas = $<HTMLCanvasElement>('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
let ratio = Math.min(devicePixelRatio, 1.75);
const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xb4c8cf, 0.00023);
const camera = new THREE.PerspectiveCamera(50, 1, 5, 9000);
let W = innerWidth, H = innerHeight, framed = false;
const orbit = new OrbitControls(camera, canvas);
orbit.enableDamping = true; orbit.maxPolarAngle = 1.45; orbit.minDistance = 60; orbit.maxDistance = 4200;
const sky = buildSky(); scene.add(sky);
scene.add(new THREE.HemisphereLight(0xc9dde8, 0x5b6240, 1.25));
const sun = new THREE.DirectionalLight(0xfff0d8, 3.3);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.06;
scene.add(sun, sun.target);
{
  const pm = new THREE.PMREMGenerator(renderer), s = new THREE.Scene(); s.add(buildSky());
  scene.environment = pm.fromScene(s, 0, 1, 9000).texture; scene.environmentIntensity = 0.3;
}

let terrain: Terrain, ground: GroundMesh, props: Props, track: Track, road: THREE.Mesh | undefined, apron: THREE.Group | undefined, car: Car;
const models = { car: buildCar(scene.environment), kart: buildKart(scene.environment) }; scene.add(models.car.root, models.kart.root);
let model = models.car;
const sound = new Sound();
let mode: 'home' | 'design' | 'drive' = 'home';

function shadowAround(p: THREE.Vector3, size: number) {
  const c = sun.shadow.camera;
  if (Math.abs(c.right / size - 1) > 0.08) { c.left = c.bottom = -size; c.right = c.top = size; c.near = 1; c.far = size * 4 + 600; c.updateProjectionMatrix(); }
  const snap = (c.right * 2) / 2048;
  sun.target.position.set(Math.round(p.x / snap) * snap, p.y, Math.round(p.z / snap) * snap);
  sun.position.copy(sun.target.position).addScaledVector(SUN, size * 2 + 200);
}

// ---------- layout state ----------
let layout: Layout = copy(TERRACES);
let undoStack: Layout[] = [], redoStack: Layout[] = [];
let selected = -1, lapChange = 0;
let best: { time: number; at: Float32Array } | null = null;

const kindOf = (l: Layout): Kind => l.kind ?? 'car', karting = () => layout.kind === 'kart';
// The other venue type's layout, as you left it.
const parked: Partial<Record<Kind, Layout>> = {};
const stored = (k: Kind) => { try { return decodeLayout(localStorage.getItem(SAVE[k]) ?? '', terrain); } catch { return null; } };
const roomy = (x: number, y: number) => terrain.inside(x, y, 45);
function rebuild(previous?: number) {
  clearTimeout(settle);
  track = buildTrack(layout, (x, y) => terrain.sample(x, y), false, roomy);
  lapChange = previous ? track.lapTime - previous : 0;
  best = null;
  const carver = new Carver(track, terrain);
  ground.update(carver);
  if (road) { scene.remove(road); road.geometry.dispose(); }
  road = buildRoad(track); scene.add(road);
  if (apron) { scene.remove(apron); apron.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); }
  apron = buildRunoff(track); apron.add(buildPitGround(track)); scene.add(apron);
  props.update(track, carver, layout.stands); stand = -1; drawFence(track);
  car = new Car(track); car.place(track.length - runUp());
  const k = kindOf(layout); model = models[k]; models.car.root.visible = k === 'car'; models.kart.root.visible = k === 'kart'; sound.kart = k === 'kart'; orbit.minDistance = k === 'kart' ? 25 : 60;
  drawRibbon(track); placeHandles(track); refreshUi(); drawMap(true);
  $('warn').textContent = track.crossing ? 'The track crosses itself. Bridges aren’t built yet, so move a corner to separate the two sections.'
    : track.profileOk ? '' : `Too steep: ${track.maxGrade.toFixed(0)}% in places. Allow deeper digging, or move the track to gentler ground.`;
}
// Where a drive starts, metres before the line.
const runUp = () => (karting() ? 60 : 230);
function commit(before: Layout) {
  undoStack.push(before); if (undoStack.length > 80) undoStack.shift();
  redoStack = [];
  snap(layout); // what you see is exactly what a link carries
  if (!layout.name.endsWith('(edited)')) layout.name += ' (edited)';
  save(); const was = track.lapTime; rebuild(was);
}
function save() { try { localStorage.setItem(SAVE[kindOf(layout)], encodeLayout(layout)); localStorage.setItem(LAST, kindOf(layout)); } catch { /* private mode */ } }
function travel(from: Layout[], to: Layout[]) {
  const l = from.pop(); if (!l) return;
  const same = kindOf(l) === kindOf(layout); if (!same) parked[kindOf(layout)] = layout;
  to.push(layout); layout = l; if (selected >= layout.corners.length || !same) selected = -1; save(); rebuild(same ? track.lapTime : undefined); if (!same) overview();
}
// Opens another layout. What was on screen stays in Undo, and is kept for when you change venue back.
function open(next: Layout) {
  undoStack.push(layout); redoStack = []; if (kindOf(next) !== kindOf(layout)) parked[kindOf(layout)] = layout;
  layout = next; selected = -1; save(); rebuild(); overview();
}
const other = (): Kind => (karting() ? 'car' : 'kart');
const otherLayout = () => parked[other()] ?? stored(other());

// ---------- design overlay: ribbon and corner handles ----------
const overlay = new THREE.Group(); scene.add(overlay);
const ribbonMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, depthTest: false, side: THREE.DoubleSide, fog: false, toneMapped: false });
const ribbon = new THREE.Mesh(new THREE.BufferGeometry(), ribbonMat); ribbon.renderOrder = 5; ribbon.frustumCulled = false; overlay.add(ribbon);
const CUT = new THREE.Color(0xf07a35), FILL = new THREE.Color(0x4aa3e0), LEVEL = new THREE.Color(0xffffff), SEEN = new THREE.Color(0xffd21f), UNSEEN = new THREE.Color(0x3b4446);
function drawRibbon(t: Track) {
  const w = t.half * 0.35, m = Math.floor(t.n / 2), pos = new Float32Array((m + 1) * 6), col = new Float32Array((m + 1) * 6), idx: number[] = [], c = new THREE.Color();
  for (let r = 0; r <= m; r++) {
    const i = (r % m) * 2, d = t.z[i] - t.terrain[i];
    const g = stand >= 0 ? props.stands[stand] : null;
    if (g) c.copy(g.sees[Math.min(g.sees.length - 1, Math.floor((i / t.n) * g.sees.length))] ? SEEN : UNSEEN); else c.copy(LEVEL).lerp(d < 0 ? CUT : FILL, clamp((Math.abs(d) - 1) / 5, 0, 1));
    for (const [q, s] of [[0, 1], [1, -1]]) { pos.set([t.x[i] - t.ty[i] * w * s, t.z[i] + 0.5, -(t.y[i] + t.tx[i] * w * s)], r * 6 + q * 3); col.set([c.r, c.g, c.b], r * 6 + q * 3); }
    if (r < m) idx.push(r * 2, r * 2 + 1, r * 2 + 2, r * 2 + 1, r * 2 + 3, r * 2 + 2);
  }
  ribbon.geometry.dispose(); const g = (ribbon.geometry = new THREE.BufferGeometry());
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setIndex(idx);
}
const textures = new Map<string, THREE.Texture>();
function badge(label: string, on: boolean) {
  const key = label + on; let t = textures.get(key);
  if (!t) {
    const c = document.createElement('canvas'); c.width = c.height = 96; const g = c.getContext('2d')!;
    g.beginPath(); g.arc(48, 48, label === '+' ? 26 : 42, 0, 7); g.fillStyle = on ? '#c92a1c' : label === '+' ? '#f3f0e6b0' : '#f3f0e6'; g.fill(); g.lineWidth = 5; g.strokeStyle = on ? '#fff' : '#1b2222'; if (label !== '+') g.stroke();
    g.fillStyle = on ? '#fff' : '#1b2222'; g.font = '700 50px "Barlow Condensed", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(label, 48, 51);
    t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; textures.set(key, t);
  }
  return t;
}
type Handle = THREE.Sprite & { userData: { corner: number; add: boolean } };
let standMarks: THREE.Sprite[] = [];
let handles: Handle[] = [];
const cornerNumber = (i: number) => track.corners.findIndex((c) => c.index === i) + 1;
function standBadge(on: boolean) {
  const key = `stand${on}`; let t = textures.get(key);
  if (!t) {
    const c = document.createElement('canvas'); c.width = c.height = 96; const g = c.getContext('2d')!;
    g.fillStyle = on ? '#ffd21f' : '#1b2222'; g.beginPath(); g.roundRect(8, 8, 80, 80, 14); g.fill(); g.lineWidth = 5; g.strokeStyle = on ? '#1b2222' : '#f3f0e6'; g.stroke();
    g.fillStyle = on ? '#1b2222' : '#f3f0e6'; g.beginPath(); g.moveTo(22, 72); for (const [x, y] of [[22, 58], [38, 58], [38, 45], [54, 45], [54, 32], [74, 32], [74, 72]]) g.lineTo(x, y); g.fill();
    t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; textures.set(key, t);
  }
  return t;
}
// Handles keep the same size on every screen. Sprites would otherwise shrink with the height of the window.
function sizeHandles() {
  const px = (2 * Math.tan((50 * Math.PI) / 360)) / H, touch = matchMedia('(pointer: coarse)').matches, n = layout.corners.length;
  handles.forEach((h, i) => h.scale.setScalar((i >= n ? (touch ? 26 : 23) : short() ? (H <= 400 ? 23 : 27) : 31) * px)); standMarks.forEach((s) => s.scale.setScalar((short() ? 21 : 27) * px));
}
// Numbers come first, then grandstands, then +. A + too close to either can't be tapped reliably, so it waits until you zoom in.
function declutter() {
  const n = layout.corners.length, v = new THREE.Vector3();
  const at = (p: THREE.Vector3) => { v.copy(p).project(camera); return { x: (v.x * 0.5 + 0.5) * W, y: (0.5 - v.y * 0.5) * H }; };
  const gap = (q: { x: number; y: number }, all: { x: number; y: number }[]) => all.reduce((m, a) => Math.min(m, Math.hypot(a.x - q.x, a.y - q.y)), Infinity);
  const nums = handles.slice(0, n).map((h) => at(h.position)), marks: { x: number; y: number }[] = [];
  standMarks.forEach((s, i) => { const q = at(s.position); s.visible = i === stand || gap(q, nums) >= 20; if (s.visible) marks.push(q); });
  for (let i = n; i < handles.length; i++) { const q = at(handles[i].position); handles[i].visible = drag?.corner === i - n || (gap(q, nums) > (H <= 400 ? 21 : 24) && gap(q, marks) > 22); }
}
function placeStandMarks() {
  if (standMarks.length !== props.stands.length) { standMarks.forEach((s) => { overlay.remove(s); s.material.dispose(); }); standMarks = props.stands.map(() => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false, sizeAttenuation: false, fog: false, toneMapped: false })); s.renderOrder = 7; overlay.add(s); return s; }); }
  props.stands.forEach((g, i) => { const s = standMarks[i]; s.position.set(g.x - Math.cos(g.face) * 7, g.h + 14, -(g.y - Math.sin(g.face) * 7)); s.material.map = standBadge(i === stand); s.material.needsUpdate = true; });
}
function placeHandles(t: Track) {
  if (t === track) placeStandMarks();
  const n = layout.corners.length;
  const spot = (s: number) => { const i = mod(Math.round(s / t.ds), t.n); return new THREE.Vector3(t.x[i], t.z[i] + 1, -t.y[i]); };
  if (handles.length !== n * 2) {
    handles.forEach((h) => { overlay.remove(h); h.material.dispose(); });
    handles = Array.from({ length: n * 2 }, (_, i) => {
      const h = new THREE.Sprite(new THREE.SpriteMaterial({ depthTest: false, sizeAttenuation: false, fog: false, toneMapped: false })) as Handle;
      h.userData = { corner: i % n, add: i >= n }; h.renderOrder = i >= n ? 6 : 7; overlay.add(h); return h;
    });
  }
  const order = t.vertexS.map((s, i) => ({ s, i })).sort((a, b) => a.s - b.s);
  for (let i = 0; i < n; i++) {
    const num = order.findIndex((o) => o.i === i) + 1;
    handles[i].position.copy(spot(t.vertexS[i])); handles[i].material.map = badge(String(num), i === selected); handles[i].material.needsUpdate = true;
    const next = t.vertexS[(i + 1) % n];
    handles[n + i].position.copy(spot(t.vertexS[i] + mod(next - t.vertexS[i], t.length) / 2)); handles[n + i].material.map = badge('+', false);
  }
  sizeHandles();
}

// Barrier line, coloured by how hard a car would reach it. Shown live while you edit.
const fenceLine = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, opacity: 0.95, fog: false, toneMapped: false }));
fenceLine.renderOrder = 6; fenceLine.frustumCulled = false; overlay.add(fenceLine);
const SAFE = new THREE.Color(0xf3f0e6), HARD = new THREE.Color(0xff3b22);
function drawFence(t: Track) {
  const pos: number[] = [], col: number[] = []; if (!t.runoff) return;
  for (const [r, side] of [[t.runoff.left, 1], [t.runoff.right, -1]] as const) for (let i = 0; i < t.n; i += 3) {
    let hard = 0; for (let d = -8; d <= 8; d++) hard = Math.max(hard, r.hit[mod(i + d, t.n)]);
    const c = hard > runoffFigures(t).absorb * 1.1 ? HARD : SAFE;
    for (const j of [i, (i + 3) % t.n]) { const l = r.bar[j] * side; pos.push(t.x[j] - t.ty[j] * l, t.z[j] + 2, -(t.y[j] + t.tx[j] * l)); col.push(c.r, c.g, c.b); }
  }
  fenceLine.geometry.dispose(); const g = (fenceLine.geometry = new THREE.BufferGeometry());
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); fenceLine.visible = true;
}

// ---------- pointer editing ----------
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
let drag: { id: number; corner: number; before: Layout; sx: number; sy: number; moved: boolean; from: { x: number; y: number }; origin: Corner; pending: boolean; height: number } | null = null;
function pick(e: PointerEvent): Handle | null {
  let bestH: Handle | null = null, bd = e.pointerType === 'touch' ? 30 : 18;
  const v = new THREE.Vector3();
  for (const h of handles) {
    if (!h.visible) continue;
    v.copy(h.position).project(camera); if (v.z > 1) continue;
    const d = Math.hypot((v.x * 0.5 + 0.5) * W - e.clientX, (0.5 - v.y * 0.5) * H - e.clientY);
    if (d < bd) { bd = d; bestH = h; }
  }
  return bestH;
}
function pickMark(e: PointerEvent) {
  const v = new THREE.Vector3(); let b = -1, bd = e.pointerType === 'touch' ? 26 : 17;
  standMarks.forEach((s, i) => { v.copy(s.position).project(camera); if (!s.visible || v.z > 1) return; const d = Math.hypot((v.x * 0.5 + 0.5) * W - e.clientX, (0.5 - v.y * 0.5) * H - e.clientY); if (d < bd) { bd = d; b = i; } });
  return b;
}
function onPlane(e: PointerEvent, h: number) {
  ndc.set((e.clientX / W) * 2 - 1, 1 - (e.clientY / H) * 2); ray.setFromCamera(ndc, camera);
  const o = ray.ray.origin, d = ray.ray.direction; if (d.y > -0.02) return null;
  const u = (h - o.y) / d.y; return { x: o.x + d.x * u, y: -(o.z + d.z * u) };
}
canvas.addEventListener('pointerdown', (e) => {
  if (mode !== 'design' || drag || e.button !== 0) return;
  const h = pick(e); if (!h) { const m = pickMark(e); if (m >= 0) { pickStand(m); e.stopImmediatePropagation(); } return; }
  const before = copy(layout); let corner = h.userData.corner;
  const from = onPlane(e, h.position.y); if (!from) return;
  if (h.userData.add) {
    corner++; layout.corners.splice(corner, 0, { x: h.position.x, y: -h.position.z, r: karting() ? 12 : 70, bank: 0, dz: 0 });
  }
  select(corner, h.userData.add);
  drag = { id: e.pointerId, corner, before, sx: e.clientX, sy: e.clientY, moved: h.userData.add, from, origin: { ...layout.corners[corner] }, pending: false, height: h.position.y };
  orbit.enabled = false; canvas.setPointerCapture(e.pointerId); e.stopImmediatePropagation();
}, { capture: true });
canvas.addEventListener('pointermove', (e) => {
  if (!drag) { if (mode === 'design' && e.pointerType === 'mouse' && !e.buttons) canvas.style.cursor = pick(e) ? 'grab' : pickMark(e) >= 0 ? 'pointer' : ''; return; }
  if (e.pointerId !== drag.id) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 4) return;
  drag.moved = true;
  const p = onPlane(e, drag.height); if (!p) return;
  const c = layout.corners[drag.corner], m = 90;
  c.x = clamp(drag.origin.x + p.x - drag.from.x, terrain.minX + m, terrain.maxX - m);
  c.y = clamp(drag.origin.y + p.y - drag.from.y, terrain.minY + m, terrain.maxY - m);
  preview();
});
let previewing = false, settle = 0;
function preview() {
  if (previewing) return; previewing = true;
  requestAnimationFrame(() => { previewing = false; if (mode !== 'design') return; const t = buildTrack(layout, (x, y) => terrain.sample(x, y), true); drawRibbon(t); placeHandles(t); fenceLine.visible = false;
    // Pause mid-drag and the run-off is worked out for the shape as it stands.
    clearTimeout(settle); settle = window.setTimeout(() => { if (mode !== 'design') return; const full = buildTrack(layout, (x, y) => terrain.sample(x, y), false, roomy); drawFence(full); if (selected >= 0) runoffNote(full); drawChecks(full); }, 110); });
}
const drop = (e: PointerEvent) => {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag; drag = null; orbit.enabled = true;
  if (d.moved) commit(d.before);
};
canvas.addEventListener('pointerup', drop); canvas.addEventListener('pointercancel', drop);

function pickStand(i: number) { stand = i; selected = -1; drawRibbon(track); placeHandles(track); buildPanel(); drawChart(); }
function select(i: number, quiet = false) { selected = i; if (stand >= 0) { stand = -1; drawRibbon(track); } if (!quiet) placeHandles(track); buildPanel(); drawChart(); }
// Adds a corner halfway to the next one, for places too tight to grab a +.
function addAfter() {
  const b = copy(layout), h = handles[layout.corners.length + selected].position, at = selected + 1;
  layout.corners.splice(at, 0, { x: h.x, y: -h.z, r: karting() ? 12 : 70, bank: 0, dz: 0 }); selected = at; commit(b);
}
function removeSelected() {
  if (selected < 0 || layout.corners.length <= 4) return;
  const b = copy(layout); layout.corners.splice(selected, 1); selected = -1; commit(b);
}

// ---------- panels ----------
function slider(host: HTMLElement, label: string, value: number, min: number, max: number, step: number, show: (v: number) => string, set: (v: number) => void) {
  const l = document.createElement('label'), o = document.createElement('output'), i = document.createElement('input');
  l.append(label, o, i); i.type = 'range'; i.min = String(min); i.max = String(max); i.step = String(step); i.value = String(value); o.textContent = show(value);
  let before: Layout | null = null;
  i.addEventListener('input', () => { before ??= copy(layout); set(+i.value); o.textContent = show(+i.value); preview(); });
  i.addEventListener('change', () => { if (before) { const b = before; before = null; commit(b); } });
  host.append(l);
}
function button(host: HTMLElement, text: string, fn: () => void, cls = '') { const b = document.createElement('button'); b.textContent = text; b.className = cls; b.onclick = fn; host.append(b); return b; }
function runoffNote(t: Track) {
  const e = document.getElementById('runoff'), q = t.runoff?.corners.find((c) => c.index === selected); if (!e || !q) return;
  const kmh = (v: number) => `${Math.round(v * 3.6)} km/h`, side = q.left ? 'right' : 'left', who = karting() ? 'Karts' : 'Cars';
  e.className = q.ok ? '' : 'bad';
  e.textContent = q.want < runoffFigures(t).depthMin - 5 ? `Run-off: not needed. ${who} pass at ${kmh(q.approach)} without turning enough to run wide.`
    : `Run-off: ${Math.round(q.have)} m of ${q.surface} on the ${side}, for ${who.toLowerCase()} arriving at ${kmh(q.approach)}. ${q.hit > 3 ? `Worst case reaches the barrier at ${kmh(q.hit)}.` : `${who} stop before the barrier.`}${q.ok ? '' : q.want - q.have > 8 ? ' There isn’t room for more here: move the neighbouring track away, or slow the approach.' : ' That is too hard even with the deepest usual run-off: slow the approach, or try the other surface.'}`;
}
// Every rule for the chosen kart category: what was measured, what is asked, and who asks it. Failures come first.
function drawChecks(t: Track) {
  const box = document.getElementById('checks'); if (!box || !karting()) return;
  const all = checkKart(t, layout), bad = all.filter((c) => !c.ok).length, was = box.querySelector('details')?.open;
  const d = document.createElement('details'), s = document.createElement('summary'), list = document.createElement('ul'); d.open = was ?? showRules; d.ontoggle = () => { showRules = d.open; };
  s.textContent = bad ? `${bad} of ${all.length} checks failed` : `All ${all.length} checks passed`; s.className = bad ? 'bad' : 'good';
  for (const c of [...all].sort((a, b) => +a.ok - +b.ok)) {
    const li = document.createElement('li'), top = document.createElement('b'), need = document.createElement('span'), src = document.createElement(c.source?.url ? 'a' : 'span');
    top.textContent = `${c.ok ? '✓' : '✗'} ${c.label}: ${c.value}`; if (!c.ok) top.className = 'bad'; need.textContent = `${c.need}. ${c.note ?? ''}`;
    src.textContent = c.source ? `Regulation: ${c.source.name}` : 'Our assumption'; if (src instanceof HTMLAnchorElement) { src.href = c.source!.url!; src.target = '_blank'; src.rel = 'noopener'; }
    li.append(top, need, src); list.append(li);
  }
  const note = document.createElement('p'); note.textContent = 'A design aid, not a homologation check. The lap time is approximate: kart weight, grip, power and braking are our assumptions.';
  d.append(s, list, note); box.replaceChildren(d);
}
let showRules = false;
let stand = -1;
const standView = () => { const g = props.stands[stand]; enterDrive(true, mod(g.s - (karting() ? 120 : 420), track.length)); view = 3; fixedStand = stand; };
const span = (v: [number, number]) => v;
function buildPanel() {
  const p = $('panel'); p.replaceChildren(); document.body.classList.toggle('corner', selected >= 0 || stand >= 0);
  const h = document.createElement('h2'), d = document.createElement('p'), row = document.createElement('div'); row.className = 'row';
  p.append(h, d);
  const c = layout.corners[selected], kart = karting();
  if (c) {
    const info = track.corners.find((q) => q.index === selected);
    h.textContent = `Turn ${cornerNumber(selected) || ''}`;
    if (info) d.textContent = `${Math.round(info.speed * 3.6)} km/h at the slowest point`;
    const note = document.createElement('p'); note.id = 'runoff'; p.append(note); runoffNote(track);
    slider(p, 'Radius', c.r, ...span(kart ? KART_LIMITS.radius : [14, 320]), kart ? 1 : 2, (v) => `${v} m`, (v) => (c.r = v));
    slider(p, 'Raise or lower', c.dz, kart ? -6 : -25, kart ? 6 : 25, 1, (v) => `${v > 0 ? '+' : ''}${v} m`, (v) => (c.dz = v));
    slider(p, 'Banking', c.bank, 0, kart ? KART_LIMITS.bank : 14, 1, (v) => `${v}°`, (v) => (c.bank = v));
    const l = document.createElement('label'), s = document.createElement('select'); l.append('Run-off surface', s); l.className = 'pick';
    const auto = track.runoff!.corners.find((q) => q.index === selected)?.surface ?? 'gravel';
    s.add(new Option(c.surf ? 'Automatic' : `Automatic (${auto})`, '')); s.add(new Option('Gravel', 'gravel')); s.add(new Option('Asphalt', 'asphalt')); s.value = c.surf ?? '';
    s.onchange = () => { const b = copy(layout); if (s.value) c.surf = s.value as 'gravel' | 'asphalt'; else delete c.surf; commit(b); }; p.append(l);
    h.before(button(p, 'Add corner after', addAfter, 'add'));
    button(row, 'Drive from here', () => { const s = track.vertexS[selected]; enterDrive(false, mod(s - (kart ? 75 : 260), track.length)); }, 'primary');
    button(row, 'Delete', removeSelected).disabled = layout.corners.length <= 4;
    button(row, 'Done', () => select(-1));
  } else if (props.stands[stand]) {
    const g = props.stands[stand]; h.textContent = g.main ? 'Main grandstand' : `Turn ${g.turn} grandstand`;
    d.textContent = `Sees ${g.corners} of ${track.corners.length} corners and ${Math.round(g.share * 100)}% of the lap. The yellow stretches are in view.`;
    button(row, 'Watch from here', standView, 'primary'); button(row, 'Done', () => pickStand(-1));
  } else {
    h.textContent = 'Whole track'; d.textContent = 'Drag a number to move a corner, or a + to add one. Tap a grandstand to see its view.';
    const venue = document.createElement('label'), kind = document.createElement('select'); venue.append('Venue', kind); venue.className = 'pick';
    kind.add(new Option('Car circuit', 'car')); kind.add(new Option('Kart track', 'kart')); kind.value = kindOf(layout);
    kind.onchange = () => open(otherLayout() ?? copy(kart ? TERRACES : KART_TRACK)); p.append(venue);
    if (kart) {
      const l = document.createElement('label'), s = document.createElement('select'); l.append('Rules', s); l.className = 'pick';
      for (const r of RULE_SETS) s.add(new Option(r.name, r.id)); s.value = ruleSet(layout).id;
      s.onchange = () => { const b = copy(layout); layout.rules = s.value as RuleSet; commit(b); }; p.append(l);
      const box = document.createElement('div'); box.id = 'checks'; p.append(box); drawChecks(track);
    }
    slider(p, 'Track width', layout.width, ...span(kart ? KART_LIMITS.width : [10, 20]), 1, (v) => `${v} m`, (v) => (layout.width = v));
    slider(p, 'Deepest dig', layout.dig, 0, kart ? KART_LIMITS.dig[1] : 60, kart ? 1 : 2, (v) => `${v} m`, (v) => (layout.dig = v));
    slider(p, 'Steepest slope', layout.grade, ...span(kart ? KART_LIMITS.grade : [5, 20]), 1, (v) => `${v}%`, (v) => (layout.grade = v));
    slider(p, 'Grandstands', layout.stands, 0, kart ? KART_LIMITS.stands : 14, 1, (v) => String(v), (v) => (layout.stands = v));
    const l = document.createElement('label'), s = document.createElement('select'); l.append('Pits and paddock', s); l.className = 'pick';
    const side = track.pit ? (track.pit.side > 0 ? 'left' : 'right') : 'no room';
    s.add(new Option(layout.pit ? 'Automatic' : `Automatic (${side})`, '')); for (const [v, n] of [['left', 'Left side'], ['right', 'Right side'], ['none', 'None']]) s.add(new Option(n + (layout.pit === v && v !== 'none' && !track.pit ? ' (no room)' : ''), v)); s.value = layout.pit ?? '';
    s.onchange = () => { const b = copy(layout); if (s.value) layout.pit = s.value as Layout['pit']; else delete layout.pit; commit(b); }; if (!kart) p.append(l); // the pits are sized for cars
    button(row, 'Done', () => document.body.classList.remove('setup'), 'compact');
  }
  if (row.children.length) p.append(row);
}
function refreshUi() {
  const s = $('stats'); s.replaceChildren();
  const stat = (k: string, v: string, extra = '', cls = '') => { const w = document.createElement('div'), a = document.createElement('dt'), b = document.createElement('dd'); a.textContent = k; b.textContent = v; if (extra) { const e = document.createElement('small'); e.textContent = extra; e.className = cls; b.append(e); } w.append(a, b); s.append(w); };
  stat('Lap estimate', fmt(track.lapTime), Math.abs(lapChange) > 0.04 ? `${lapChange > 0 ? '+' : '−'}${Math.abs(lapChange).toFixed(1)}` : '', lapChange < 0 ? 'good' : 'bad');
  stat('Length', `${(track.length / 1000).toFixed(2)} km`);
  stat('Top speed', `${Math.round(track.topSpeed * 3.6)} km/h`);
  if (karting()) { const bad = checkKart(track, layout).filter((c) => !c.ok).length; stat('Width', `${layout.width} m`); stat('Rules', bad ? `${bad} failed` : 'All pass'); }
  const seats = props.stands, seen = seats.length ? seats.reduce((a, g) => a + g.corners, 0) / seats.length : 0;
  if (!karting()) stat('Corners in view', seats.length ? seen.toFixed(1) : '–');
  const short = track.runoff!.corners.filter((q) => !q.ok).length;
  stat('Run-off', short ? `${short} too short` : 'All clear');
  if (!karting()) stat('Earth moved', `${((track.cut + track.fill) / 1e6).toFixed(2)}M m³`);
  $<HTMLButtonElement>('undo').disabled = !undoStack.length; $<HTMLButtonElement>('redo').disabled = !redoStack.length;
  const names = PRESETS.map((p) => p.name), away = otherLayout();
  for (const id of ['layout', 'pick']) {
    const sel = $<HTMLSelectElement>(id); sel.replaceChildren(); if (!names.includes(layout.name)) sel.add(new Option(layout.name, 'current'));
    if (away && !names.includes(away.name)) sel.add(new Option(away.name, 'other'));
    PRESETS.forEach((p, i) => sel.add(new Option(p.name, String(i)))); sel.value = names.includes(layout.name) ? String(names.indexOf(layout.name)) : 'current';
  }
  $('facts').textContent = `${karting() ? `Kart track, ${layout.width} m wide: ` : ''}${(track.length / 1000).toFixed(2)} km, ${track.corners.length} corners, about ${fmt(track.lapTime)} a lap`;
  buildPanel(); drawChart();
}
function drawChart() {
  const c = $<HTMLCanvasElement>('chart'), w = c.clientWidth, h = c.clientHeight, r = Math.min(2, devicePixelRatio); if (!w || !track) return;
  c.width = w * r; c.height = h * r; const g = c.getContext('2d')!; g.scale(r, r);
  let lo = Infinity, hi = -Infinity; for (let i = 0; i < track.n; i++) { lo = Math.min(lo, track.z[i], track.terrain[i]); hi = Math.max(hi, track.z[i], track.terrain[i]); }
  hi = Math.max(hi, lo + 30); const X = (i: number) => (i / track.n) * w, Y = (z: number) => h - 17 - ((z - lo) / (hi - lo)) * (h - 32);
  g.fillStyle = '#dcd8c8'; g.beginPath(); g.moveTo(0, h - 14); for (let i = 0; i < track.n; i += 4) g.lineTo(X(i), Y(track.terrain[i])); g.lineTo(w, h - 14); g.fill();
  for (let i = 0; i < track.n - 4; i += 4) { const d = track.z[i] - track.terrain[i]; if (Math.abs(d) < 0.7) continue; g.fillStyle = d < 0 ? '#c4622d' : '#2f6f9f'; const a = Y(track.z[i]), b = Y(track.terrain[i]); g.fillRect(X(i), Math.min(a, b), (4 / track.n) * w + 0.6, Math.abs(a - b)); }
  g.strokeStyle = '#1b2222'; g.lineWidth = 2; g.beginPath(); for (let i = 0; i < track.n; i += 4) g.lineTo(X(i), Y(track.z[i])); g.stroke();
  g.font = '600 12px Barlow, sans-serif'; g.textAlign = 'center'; let lastX = -20;
  track.corners.forEach((q, n) => { const x = (q.s / track.length) * w, on = q.index === selected; if (!on && x - lastX < 15) return; lastX = x; g.fillStyle = on ? '#c92a1c' : '#5f6a67'; g.fillText(String(n + 1), clamp(x, 7, w - 7), h - 2); if (on) g.fillRect(x - 1, 0, 2, h - 14); });
  g.textAlign = 'left'; g.font = '500 12px Barlow, sans-serif';
  let x = 0; for (const [t, q] of [['Cut', '#a84c1c'], ['Fill', '#2f6f9f']]) { g.fillStyle = q; g.fillText(t, x, 10); x += g.measureText(t).width + 10; }
  g.fillStyle = '#5f6a67'; g.fillText(`${Math.round(track.climb)} m climb per lap`, x, 10);
}
$('chart').addEventListener('click', (e) => {
  const r = $('chart').getBoundingClientRect(), s = ((e.clientX - r.left) / r.width) * track.length;
  let bi = 0, bd = Infinity; track.corners.forEach((c) => { const d = Math.abs(c.s - s); if (d < bd) { bd = d; bi = c.index; } });
  select(bi); const i = Math.round(track.vertexS[bi] / track.ds) % track.n; framed = false; fly = new THREE.Vector3(track.x[i], track.z[i], -track.y[i]);
});
let fly: THREE.Vector3 | null = null;
orbit.addEventListener('start', () => { fly = null; framed = false; });

// ---------- driving ----------
const keys = new Set<string>();
const stick = { steer: 0, pedal: 0 }; // on-screen drag: left positive, up positive
let auto = false, view = 0, steerIn = 0, lapTime = 0, timing = false, valid = true, acc = 0, roll = 0;
let fixedStand = -1, seat = -1, seatHold = 0;
let rec = new Float32Array(1), lastS = 0, note = 0, shake = 0;
const look = { yaw: 0, x: 0, y: 0, pitch: 0 };
const chase = new THREE.Vector3();

function enterDrive(watch: boolean, s = track.length - runUp()) {
  if (track.crossing) { if (mode === 'home') goEdit(); $('warn').textContent = 'Separate the crossing sections before driving. Bridges aren’t built yet.'; return; }
  fixedStand = seat = -1; if (view === 3) view = 0;
  mode = 'drive'; sun.castShadow = true; document.body.dataset.mode = 'drive'; overlay.visible = false; orbit.enabled = false; canvas.style.cursor = '';
  setAuto(watch); car.place(s); timing = false; lapTime = 0; lastS = car.s; acc = 0; steerIn = 0;
  rec = new Float32Array(track.n).fill(NaN); camera.near = 0.2; viewShift(); camera.updateProjectionMatrix();
  sound.start(); drawMap(true);
  $('best').textContent = `Estimate ${fmt(track.lapTime)}`; $('delta').textContent = '';
  say(watch ? 'Autopilot is driving. Take over any time by steering or braking.' : document.body.classList.contains('thumbs') ? 'Drag left thumb to steer. Drag right thumb up to accelerate, down to brake.' : 'Drag with the mouse: sideways steers, up accelerates, down brakes. Or use arrow keys or WASD. C changes camera, P is autopilot, R puts you back on track, Esc opens the menu.');
  chase.set(0, 0, 0); (document.activeElement as HTMLElement)?.blur(); canvas.focus({ preventScroll: true });
}
function exitDrive() {
  freeSticks(); rumble.stop(gamepad()); mode = 'design'; document.body.dataset.mode = 'design'; overlay.visible = true; orbit.enabled = true; sound.stop();
  camera.near = 5; camera.fov = 50; camera.up.set(0, 1, 0); viewShift(); camera.updateProjectionMatrix();
  // The whole circuit, with the corner you just drove picked out and its settings open.
  let bi = -1, bd = karting() ? 50 : 140; track.corners.forEach((c) => { const d = Math.abs(mod(c.s - car.s + track.length / 2, track.length) - track.length / 2); if (d < bd) { bd = d; bi = c.index; } });
  select(bi); drawChart(); overview();
}
// The first screen, and where the Home buttons lead: the whole circuit with a few big choices.
function goHome() {
  if (mode === 'drive') exitDrive();
  select(-1); pickStand(-1); document.body.classList.remove('setup');
  mode = 'home'; document.body.dataset.mode = 'home'; overlay.visible = false; orbit.enabled = false; canvas.style.cursor = ''; overview();
}
function goEdit() { mode = 'design'; document.body.dataset.mode = 'design'; overlay.visible = true; orbit.enabled = true; drawChart(); overview(); }
// Opening the menu pauses the drive; closing it any way but Edit or Home carries on.
const menu = $<HTMLDialogElement>('menu');
function backOnTrack() { car.place(mod(car.s - (karting() ? 15 : 60), track.length), karting() ? 9 : 35); valid = false; lastS = car.s; }
function openMenu() { if (menu.open) return; keys.clear(); freeSticks(); sound.stop(); rumble.stop(gamepad()); $('buzz').hidden = !canRumble(gamepad()); menu.showModal(); }
menu.addEventListener('close', () => { if (mode === 'drive') { sound.level(); canvas.focus({ preventScroll: true }); } });
menu.addEventListener('click', (e) => { if (e.target === menu) menu.close(); }); // tap outside
function nextView() { view = (view + 1) % (props.stands.length ? 4 : 3); fixedStand = seat = -1; chase.set(0, 0, 0); }
function setAuto(on: boolean) { auto = on; $('auto').setAttribute('aria-pressed', String(on)); }
function say(t: string) { const e = $('tip'); e.textContent = t; e.classList.remove('off'); note = performance.now() + 6500; }

const gamepad = () => navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard');
const rumble = new Rumble();
function input(dt: number): Controls {
  const pad = gamepad();
  const L = keys.has('ArrowLeft') || keys.has('KeyA'), R = keys.has('ArrowRight') || keys.has('KeyD');
  let gas = +(keys.has('ArrowUp') || keys.has('KeyW')), brake = +(keys.has('ArrowDown') || keys.has('KeyS') || keys.has('Space'));
  let want = +L - +R;
  if (pad) {
    // Left stick steers. Right stick up is throttle, down is brake; the triggers work too.
    const a = axis(pad.axes[0] ?? 0, 0.07, 1.4), p = pedals(-axis(pad.axes[3] ?? 0, 0.12)); if (a) steerIn = want = -a;
    gas = Math.max(gas, p.gas, pad.buttons[7]?.value ?? 0); brake = Math.max(brake, p.brake, pad.buttons[6]?.value ?? 0);
  }
  if (stick.steer) want = stick.steer;
  const thumb = pedals(stick.pedal); gas = Math.max(gas, thumb.gas); brake = Math.max(brake, thumb.brake);
  if (auto) {
    if (Math.abs(want) > 0.3 || brake > 0.3 || thumb.gas > 0.3) { setAuto(false); say('You have the car.'); steerIn = clamp(steerIn, -1, 1); }
    else { const c = autopilot(car); steerIn = c.steer; return c; }
  }
  const rate = want === 0 ? 5.5 : Math.sign(want) !== Math.sign(steerIn) ? 7 : 2.9;
  if (stick.steer) steerIn += (want - steerIn) * (1 - Math.exp(-25 * dt)); // the thumb is already the smooth part
  else steerIn += clamp(want - steerIn, -rate * dt, rate * dt);
  return { steer: steerIn, throttle: gas, brake };
}

const F = new THREE.Vector3(), U = new THREE.Vector3(), Rt = new THREE.Vector3(), M = new THREE.Matrix4(), eye = new THREE.Vector3(), aim = new THREE.Vector3(), Q = new THREE.Quaternion(), E = new THREE.Euler();
function placeCar() {
  const t = track, i = car.i, ch = Math.cos(car.heading), sh = Math.sin(car.heading);
  const hx = t.grade[i] * t.tx[i] - t.camber[i] * t.ty[i], hy = t.grade[i] * t.ty[i] + t.camber[i] * t.tx[i];
  F.set(ch, hx * ch + hy * sh, -sh).normalize(); U.set(-hx, 1, hy).normalize(); Rt.crossVectors(F, U).normalize(); U.crossVectors(Rt, F);
  M.makeBasis(Rt, U, F.clone().negate());
  model.root.quaternion.setFromRotationMatrix(M); model.root.position.set(car.x, car.z, -car.y);
  model.body.rotation.z = car.ay * 0.00035; model.body.rotation.x = -car.ax * 0.0003;
  model.spin(roll, car.steer); model.wheel.rotation.z = clamp(car.steer * model.ratio, -1.7, 1.7); model.cockpit(mode === 'drive' && view === 0); model.braking(car.brake > 0.1); model.display(car.gear, car.vx * 3.6, car.rpm);
}
// From the seats: stay with one grandstand, or cut to whichever has the best view of the car.
const gaze = new THREE.Vector3();
function standCamera(dt: number) {
  const all = props.stands, bin = (g: (typeof all)[0]) => g.sees[Math.min(g.sees.length - 1, Math.floor((car.i / track.n) * g.sees.length))];
  const far = (g: (typeof all)[0]) => Math.hypot(g.x - car.x, g.y - car.y); seatHold -= dt;
  if (fixedStand >= 0) { if (seat !== fixedStand) { seat = fixedStand; gaze.copy(model.root.position); } }
  else if (seat < 0 || !all[seat] || (seatHold < 0 && (!bin(all[seat]) || far(all[seat]) > 330))) {
    let b = -1, bd = Infinity; all.forEach((g, i) => { const d = far(g) + (bin(g) ? 0 : 600); if (d < bd) { bd = d; b = i; } });
    if (b !== seat) { seat = b; seatHold = 2.5; gaze.copy(model.root.position); }
  }
  const g = all[seat], back = depthOf(g) * (g.small ? 0.95 : 0.55), up = seatHeight(g) + (g.main ? 4.6 : g.small ? 2.9 : 2); camera.up.set(0, 1, 0);
  camera.position.set(g.x - Math.cos(g.face) * back, g.h + up, -(g.y - Math.sin(g.face) * back));
  gaze.lerp(model.root.position, 1 - Math.exp(-14 * dt)); camera.lookAt(gaze);
  camera.fov += (clamp(1500 / Math.max(20, camera.position.distanceTo(gaze)), 9, 52) - camera.fov) * (1 - Math.exp(-5 * dt)); camera.updateProjectionMatrix();
}
// The driver's eyes. Framed like a sim's cockpit: about half a metre from the wheel, which starts just below
// the horizon and takes a quarter of a wide screen. Upright, the view is wider so both hands still fit.
const KARTER = { y: 0.86, z: 0.2, pitch: -0.2, fov: 66 }, KARTER_TALL = { ...KARTER, pitch: -0.14, fov: 84 }; // sitting up, looking over the wheel
const WIDE = { y: 0.8, z: 0.04, pitch: -0.09, fov: 58 }, TALL = { y: 0.82, z: 0.12, pitch: -0.1, fov: 75 };
function driveCamera(dt: number) {
  const t = track, kart = karting(), v = car.vx, ease = (r: number) => 1 - Math.exp(-r * dt);
  const f = car.s + (kart ? 4 : 12) + v * 0.55, j = mod(Math.round(f / t.ds), t.n);
  const rel = Math.atan2(t.y[j] - car.y, t.x[j] - car.x) - car.heading;
  look.yaw += (clamp(Math.atan2(Math.sin(rel), Math.cos(rel)) * 0.55, -0.42, 0.42) - look.yaw) * ease(5);
  const g = calm ? 0 : 1;
  look.x += (car.ay * 0.0011 * g - look.x) * ease(9); look.pitch += (-car.ax * 0.0005 * g - look.pitch) * ease(9); look.y += ((9.8 - car.az) * 0.0007 * g - look.y) * ease(9);
  const rough = car.surface === 'road' ? 0.12 : car.surface === 'asphalt' ? 0.3 : car.surface === 'kerb' ? 1 : 1.5;
  shake = Math.max(shake * Math.exp(-7 * dt), Math.min(1, car.hit / 12) * 3);
  const jit = g * (rough * Math.min(1, v / (kart ? 20 : 60)) + shake) * 0.006, now = performance.now() / 1000;
  const sx = Math.sin(now * 71) * jit, sy = Math.sin(now * 93 + 1) * jit;
  camera.up.set(0, 1, 0);
  if (view === 0) {
    const head = camera.aspect > 1 ? (kart ? KARTER : WIDE) : kart ? KARTER_TALL : TALL;
    eye.set(look.x + sx, head.y + look.y + sy, head.z).applyQuaternion(model.root.quaternion).add(model.root.position);
    camera.position.copy(eye); Q.setFromEuler(E.set(head.pitch + look.pitch, look.yaw, -look.yaw * 0.12, 'YXZ')); camera.quaternion.copy(model.root.quaternion).multiply(Q);
    camera.fov += (head.fov + v * 0.07 - camera.fov) * ease(4);
  } else {
    if (view === 3 && props.stands.length) { standCamera(dt); return; }
    const [back, up, fov] = view === 1 ? (kart ? [3.5, 1.5, 58] : [6.6, 2.05, 58]) : kart ? [13, 11, 48] : [30, 24, 48];
    aim.set(-Math.cos(car.heading + look.yaw * 0.5), 0, Math.sin(car.heading + look.yaw * 0.5)).multiplyScalar(back).add(model.root.position); aim.y += up - F.y * back * 0.7;
    if (chase.lengthSq() === 0 || chase.distanceTo(aim) > 60) chase.copy(aim);
    chase.lerp(aim, ease(view === 1 ? 16 : 6)); camera.position.copy(chase).x += sx * 2;
    camera.lookAt(aim.copy(model.root.position).addScaledVector(F, view === 1 ? 6 : 14).setY(model.root.position.y + F.y * 6 + 0.9));
    camera.fov += (fov + v * 0.1 - camera.fov) * ease(4);
  }
  camera.updateProjectionMatrix();
}
// The sticks show the grip you are using: pale, amber near the limit, red and shaking past it.
function showGrip(f: Feel) {
  const tint = (v: number) => (v < 1 ? `color-mix(in srgb, #ffa51f ${Math.round(talk(v) * 100)}%, #f3f0e6)` : '#ff4530');
  const steer = Math.max(f.front, f.rear), pedal = Math.max(f.lock, f.spin * 0.99) > 0.02 ? 0.5 + Math.max(f.lock * 0.75, f.spin * 0.49) : 0, kerb = f.kerbL || f.kerbR ? 1 : 0;
  const shake = (on: number) => (calm || !on ? '0px' : `${((Math.random() - 0.5) * 10 * on).toFixed(1)}px`), rough = Math.max(kerb * 0.8, f.rough);
  const set = (id: string, v: number) => { const e = $(id).firstElementChild as HTMLElement; e.style.background = tint(v); e.style.marginTop = `calc(-29px + ${shake(Math.max(rough, v >= 1 ? 0.8 : 0))})`; };
  set('stickL', steer); set('stickR', pedal); set('stickM', Math.max(steer, pedal));
  // The wheel in your hands goes heavy, then light and nervous, and kicks on kerbs.
  if (!calm) model.wheel.rotation.z += (Math.random() - 0.5) * (rough * 0.09 + (f.front > 1 ? 0.06 : 0) + f.hit * 0.3);
}
let pitted = false;
function drive(dt: number) {
  acc = Math.min(acc + dt, 0.1); const h = 1 / 240; let c: Controls = { steer: 0, throttle: 0, brake: 0 }, hit = 0;
  while (acc >= h) {
    acc -= h; c = input(h); car.step(c, h); hit = Math.max(hit, car.hit); roll += (car.vx / model.radius) * h;
    const s = car.s;
    if (lastS > track.length * 0.75 && s < track.length * 0.25) finishLap();
    else if (lastS < track.length * 0.25 && s > track.length * 0.75) timing = false;
    if (timing) { lapTime += h; if (Number.isNaN(rec[car.i])) rec[car.i] = lapTime; if (Math.abs(car.l) > track.half + car.spec.halfWidth + 1.2 && !inLane(track.pit, car.i, car.l)) valid = false; }
    lastS = s;
  }
  car.hit = hit;
  if (car.inPit !== pitted) { pitted = car.inPit; if (pitted) say('Pit limiter on: 80 km/h until the end of the wall.'); }
  placeCar(); driveCamera(dt); shadowAround(model.root.position, 75);
  const f = feelOf(car); sound.update(car.rpm, car.throttle, f); showGrip(f);
  if (!auto) rumble.update(f, gamepad(), document.body.classList.contains('thumbs'), car); else rumble.stop(gamepad());
  $('kmh').textContent = String(Math.round(car.vx * 3.6)); $('gear').textContent = car.spec.gears.length > 1 ? String(car.gear) : '';
  $('brk').style.setProperty('--v', String(car.brake)); $('thr').style.setProperty('--v', String(car.throttle));
  $('lap').textContent = fmt(lapTime);
  if (timing) {
    const ref = best ? best.at[car.i] : track.speedAt[car.i], d = lapTime - ref, e = $('delta');
    if (Number.isFinite(d) && lapTime > 1) { e.textContent = `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(1)}`; e.className = d > 0 ? 'bad' : 'good'; }
  }
  if (note && performance.now() > note) { $('tip').classList.add('off'); note = 0; }
  drawMap();
}
function finishLap() {
  if (timing && lapTime > 15) {
    const gained = !best || lapTime < best.time;
    if (!valid) say(`${fmt(lapTime)}, but you left the track, so it doesn’t count.`);
    else { if (gained) best = { time: lapTime, at: rec.slice() }; say(gained ? `${fmt(lapTime)}. Best lap so far.` : `${fmt(lapTime)}. ${(lapTime - best!.time).toFixed(1)} s off your best.`); $('best').textContent = `Best ${fmt(best!.time)} · estimate ${fmt(track.lapTime)}`; }
  }
  timing = true; valid = true; lapTime = 0; rec.fill(NaN);
}
let mapBase: HTMLCanvasElement | null = null, mapT = { s: 1, x: 0, y: 0 };
function drawMap(fresh = false) {
  const c = $<HTMLCanvasElement>('map'), g = c.getContext('2d')!, N = 320;
  if (fresh || !mapBase) {
    mapBase = document.createElement('canvas'); mapBase.width = mapBase.height = N; const b = mapBase.getContext('2d')!;
    const x0 = Math.min(...track.x), x1 = Math.max(...track.x), y0 = Math.min(...track.y), y1 = Math.max(...track.y), s = (N - 44) / Math.max(x1 - x0, y1 - y0);
    mapT = { s, x: N / 2 - ((x0 + x1) / 2) * s, y: N / 2 + ((y0 + y1) / 2) * s };
    for (const [w, col] of [[13, '#0009'], [6, '#fff']] as const) { b.lineWidth = w; b.strokeStyle = col; b.lineJoin = 'round'; b.beginPath(); for (let i = 0; i < track.n; i += 3) b.lineTo(track.x[i] * s + mapT.x, mapT.y - track.y[i] * s); b.closePath(); b.stroke(); }
    if (track.pit) { b.lineWidth = 3; b.strokeStyle = '#ffd21f'; b.beginPath(); for (let q = Math.ceil(track.pit.from / track.ds); q * track.ds < track.pit.to; q += 3) { const i = mod(q, track.n), l = track.pit.centre[i] * track.pit.side * 1.5; b.lineTo((track.x[i] - track.ty[i] * l) * s + mapT.x, mapT.y - (track.y[i] + track.tx[i] * l) * s); } b.stroke(); }
  }
  g.clearRect(0, 0, N, N); g.drawImage(mapBase, 0, 0); g.fillStyle = '#ff4530'; g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.arc(car.x * mapT.s + mapT.x, mapT.y - car.y * mapT.s, 10, 0, 7); g.fill(); g.stroke();
}

// ---------- events ----------
addEventListener('keydown', (e) => {
  const field = (e.target as HTMLElement).closest?.('input,select');
  if (mode === 'home' || menu.open) return;
  if (mode === 'design') {
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); if (e.shiftKey) travel(redoStack, undoStack); else travel(undoStack, redoStack); }
    else if (!field && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); removeSelected(); }
    else if (e.key === 'Escape') { if (stand >= 0) pickStand(-1); else select(-1); }
    return;
  }
  if (e.ctrlKey || e.metaKey) return;
  if (/^Arrow|^Space$/.test(e.code)) e.preventDefault();
  keys.add(e.code); if (e.repeat) return;
  if (e.code === 'Escape') { e.preventDefault(); openMenu(); }
  else if (e.code === 'KeyC') nextView();
  else if (e.code === 'KeyP') setAuto(!auto);
  else if (e.code === 'KeyR') backOnTrack();
});
addEventListener('keyup', (e) => keys.delete(e.code)); addEventListener('blur', () => { keys.clear(); freeSticks(); });
const press = (id: string, fn: () => void) => { $(id).addEventListener('click', () => { fn(); if (mode === 'drive') ($(id) as HTMLElement).blur(); }); };
press('drive', () => enterDrive(false)); press('watch', () => enterDrive(true)); press('open', openMenu);
press('hdrive', () => enterDrive(false)); press('hwatch', () => enterDrive(true)); press('hedit', goEdit); press('gohome', goHome);
press('reset', () => { backOnTrack(); menu.close(); });
press('buzz', () => { rumble.on = !rumble.on; if (!rumble.on) rumble.stop(gamepad()); $('buzz').textContent = `Rumble: ${rumble.on ? 'on' : 'off'}`; });
press('resume', () => menu.close()); press('medit', () => { exitDrive(); menu.close(); }); press('mhome', () => { goHome(); menu.close(); });
press('setup', () => { document.body.classList.toggle('setup'); if (selected >= 0) select(-1); });
press('undo', () => travel(undoStack, redoStack)); press('redo', () => travel(redoStack, undoStack));
press('auto', () => setAuto(!auto)); press('cam', () => { nextView(); });
press('aid', () => { lineAid.value = lineAid.value ? 0 : 1; $('aid').setAttribute('aria-pressed', String(!!lineAid.value)); });
press('mute', () => { sound.on = !sound.on; sound.level(); $('mute').setAttribute('aria-pressed', String(sound.on)); });
press('share', async () => {
  const url = `${inApp() ? 'https://track-lab-gamma.vercel.app/' : location.origin + location.pathname}#${encodeLayout(layout)}`, b = $('share');
  if (inApp()) { appCopy(url); b.textContent = 'Link copied'; }
  else try { await navigator.clipboard.writeText(url); b.textContent = 'Link copied'; } catch { history.replaceState(null, '', url); b.textContent = 'Link is in the address bar'; }
  setTimeout(() => (b.textContent = 'Copy link'), 2200);
});
for (const id of ['layout', 'pick']) $(id).addEventListener('change', () => {
  const v = $<HTMLSelectElement>(id).value, back = v === 'other' ? otherLayout() : null; if (v === 'current' || (v === 'other' && !back)) return;
  open(back ?? copy(PRESETS[+v]));
});
// Drag sticks. Left half of the screen steers, right half is throttle (up) and brake (down). The stick
// centres wherever the thumb lands. A mouse has one pointer, so its drag does both at once.
const RANGE = { touch: 64, mouse: 120 };
type Drag = { id: number; x: number; y: number; range: number };
const held: Partial<Record<'steer' | 'pedal' | 'both', Drag>> = {};
const zone = $('sticks'), pads = { steer: $('stickL'), pedal: $('stickR'), both: $('stickM') };
function moveStick(k: keyof typeof pads, e: PointerEvent) {
  const h = held[k]!, x = k === 'pedal' ? 0 : reach(h.x, e.clientX, W, h.range), y = k === 'steer' ? 0 : -reach(h.y, e.clientY, H, h.range);
  if (k !== 'pedal') stick.steer = -axis(x, 0.07, 1.4);
  if (k !== 'steer') stick.pedal = axis(y, 0.1);
  pads[k].style.setProperty('--dx', String(x)); pads[k].style.setProperty('--dy', String(-y));
}
function freeStick(k: keyof typeof pads) {
  delete held[k]; if (k !== 'pedal') stick.steer = 0; if (k !== 'steer') stick.pedal = 0;
  pads[k].classList.remove('on'); pads[k].removeAttribute('style');
}
function freeSticks() { for (const k of ['steer', 'pedal', 'both'] as const) freeStick(k); }
zone.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button) return;
  e.preventDefault(); const mouse = e.pointerType === 'mouse', k = mouse ? 'both' : e.clientX < W / 2 ? 'steer' : 'pedal';
  if (held[k]) return;
  if (!mouse) document.body.classList.add('thumbs');
  held[k] = { id: e.pointerId, x: e.clientX, y: e.clientY, range: mouse ? RANGE.mouse : RANGE.touch };
  zone.setPointerCapture(e.pointerId); const p = pads[k]; p.classList.add('on'); p.style.left = `${e.clientX}px`; p.style.top = `${e.clientY}px`; moveStick(k, e);
});
const holding = (e: PointerEvent) => (Object.keys(held) as (keyof typeof pads)[]).find((k) => held[k]!.id === e.pointerId);
zone.addEventListener('pointermove', (e) => { const k = holding(e); if (k) moveStick(k, e); });
for (const n of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) zone.addEventListener(n, (e) => { const k = holding(e); if (k) freeStick(k); });
zone.addEventListener('contextmenu', (e) => e.preventDefault());
if (matchMedia('(pointer: coarse)').matches) document.body.classList.add('thumbs');
let wide = W > H;
// The size the page really gives the canvas. Safari's toolbar and tab bar can leave innerHeight out of step with it,
// which would squash the picture and put every touch slightly off.
function resize() {
  W = canvas.clientWidth || innerWidth; H = canvas.clientHeight || innerHeight;
  renderer.setPixelRatio(ratio); renderer.setSize(W, H, false); camera.aspect = W / H; camera.updateProjectionMatrix(); viewShift();
  if (!track) return;
  sizeHandles(); drawChart(); const turned = wide !== W > H; wide = W > H;
  // Refit after turning the phone, and after any later change while the view is still the one we framed.
  if (mode === 'home' || (mode === 'design' && !drag && (turned || framed))) overview();
}
addEventListener('resize', resize); new ResizeObserver(() => { if (canvas.clientWidth !== W || canvas.clientHeight !== H) resize(); }).observe(canvas);
const short = () => H <= 520 && W > H, narrow = () => W <= 760 && !short();
function safeArea() {
  if (mode === 'home') { const c = $('card').getBoundingClientRect(); return narrow() && H > W ? { l: 24, r: W - 24, t: 30, b: c.top - 24 } : { l: c.right + 40, r: W - 40, t: 40, b: H - 50 }; }
  const foot = document.querySelector('footer')!.getBoundingClientRect(), panel = $('panel').getBoundingClientRect();
  if (short()) return { l: 34, r: W - 330, t: H <= 400 ? 62 : 70, b: foot.top - (H <= 400 ? 16 : 26) };
  return { l: 34, r: W - (narrow() ? 34 : 312), t: narrow() ? 108 : 84, b: (narrow() && panel.height ? Math.min(panel.top, foot.top) : foot.top) - 30 };
}
// Centre the view on the space the panels leave free.
function viewShift() {
  if (mode === 'drive') { camera.clearViewOffset(); return; }
  const a = safeArea(); camera.setViewOffset(W, H, W / 2 - (a.l + a.r) / 2, H / 2 - (a.t + a.b) / 2, W, H);
}
function overview() {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (let i = 0; i < track.n; i++) { x0 = Math.min(x0, track.x[i]); x1 = Math.max(x1, track.x[i]); y0 = Math.min(y0, track.y[i]); y1 = Math.max(y1, track.y[i]); }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, v = new THREE.Vector3();
  const safe = safeArea(); viewShift(); orbit.target.set(cx, karting() ? track.z[0] : 95, -cy); fly = null; framed = true;
  // Step back until the whole lap sits clear of the panels. A phone held sideways may look from the east
  // instead of the south, if that lays a tall circuit along the screen and shows it larger.
  const from = [[-0.1, 1.35, 0.85], [0.85, 1.35, 0.1]].slice(0, short() ? 2 : 1).map((q) => new THREE.Vector3(...q).normalize());
  search: for (let d = karting() ? 120 : 500; d < 4100; d *= 1.04) for (const dir of from) {
    camera.position.copy(orbit.target).addScaledVector(dir, d); camera.lookAt(orbit.target); camera.updateMatrixWorld();
    let ok = true;
    for (let i = 0; ok && i < track.n; i += 12) { v.set(track.x[i], track.z[i], -track.y[i]).project(camera); const px = (v.x * 0.5 + 0.5) * W, py = (0.5 - v.y * 0.5) * H; ok = px > safe.l && px < safe.r && py > safe.t && py < safe.b; }
    if (ok) break search;
  }
  orbit.update();
}

let last = 0, slow = 0, frames = 0;
function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000 || 0.016); last = now;
  if (mode === 'drive') { if (!menu.open) drive(dt); }
  else {
    if (fly) { const d = fly.clone().sub(orbit.target).multiplyScalar(1 - Math.exp(-6 * dt)); orbit.target.add(d); camera.position.add(d); if (camera.position.distanceTo(orbit.target) > 620) camera.position.lerp(orbit.target, 1 - Math.exp(-1.6 * dt)); else if (d.length() < 0.2) fly = null; }
    orbit.update(); if (mode === 'design') declutter();
    const floor = terrain.sample(camera.position.x, -camera.position.z) + 25; if (camera.position.y < floor) camera.position.y = floor;
    sun.castShadow = camera.position.distanceTo(orbit.target) < 1100; placeCar(); shadowAround(orbit.target, clamp(camera.position.distanceTo(orbit.target) * 0.55, 120, 900));
  }
  if (mode === 'drive') model.reach();
  sky.position.copy(camera.position);
  renderer.render(scene, camera);
  // Trade sharpness for frame rate on slower machines.
  frames++; slow = slow * 0.97 + dt * 0.03;
  if (frames > 150 && slow > 0.026 && ratio > 0.75) { ratio = Math.max(0.75, ratio * 0.82); frames = 0; resize(); }
}

async function init() {
  const [bin, image] = await Promise.all([fetch(terrainUrl).then((r) => { if (!r.ok) throw new Error('terrain'); return r.arrayBuffer(); }), new THREE.TextureLoader().loadAsync(imageryUrl), document.fonts.load('700 20px "Barlow Condensed"')]);
  terrain = new Terrain(new Float32Array(bin), terrainMeta, scene0.frame);
  const bbox = scene0.imagery.bbox;
  // How open the land is (fields and town against forest), read from the satellite image.
  const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d', { willReadFrequently: true })!; g.drawImage(image.image as CanvasImageSource, 0, 0, 512, 512); const px = g.getImageData(0, 0, 512, 512).data;
  const open = (x: number, y: number) => { const [lon, lat] = terrain.lonLat(x, y), u = clamp(Math.floor(((lon - bbox[0]) / (bbox[2] - bbox[0])) * 512), 0, 511), v = clamp(Math.floor(((bbox[3] - lat) / (bbox[3] - bbox[1])) * 512), 0, 511), o = (v * 512 + u) * 4; return clamp((px[o] * 0.3 + px[o + 1] * 0.6 + px[o + 2] * 0.1 - 46) / 32, 0, 1); };
  ground = new GroundMesh(terrain, image, bbox); scene.add(ground.group);
  props = new Props(terrain, open); scene.add(props.group);
  let last: Kind = 'car'; try { if (localStorage.getItem(LAST) === 'kart') last = 'kart'; } catch { /* private mode */ }
  layout = decodeLayout(location.hash.slice(1), terrain) ?? stored(last) ?? stored('car') ?? copy(TERRACES);
  document.body.dataset.mode = 'home';
  resize(); rebuild(); goHome(); requestAnimationFrame(frame);
}
init().catch((e) => { console.error(e); $('loading').innerHTML = '<p>The terrain didn’t load. Check your connection and refresh.</p>'; });
if (import.meta.env.DEV) Object.assign(window, { lab: { get stands() { return props.stands; }, stand: (i: number) => { pickStand(i); }, watch: () => standView(), view: (v: number) => { view = v; }, get camera() { return camera; }, get model() { return model; }, get car() { return car; }, get track() { return track; }, get renderer() { return renderer; }, frame: (dt: number) => drive(dt), place: (s: number) => { car.place(s); lastS = car.s; }, handles: () => handles.map((h) => { const v = h.position.clone().project(camera); return { add: h.userData.add, x: (v.x * 0.5 + 0.5) * W, y: (0.5 - v.y * 0.5) * H }; }) } });
