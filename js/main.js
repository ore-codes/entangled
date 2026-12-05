import * as THREE from 'three';
import { INKS, PAPER } from './inks.js';
import {
  orbVertex, orbFragment,
  bridgeVertex, bridgeFragment,
  paperVertex, paperFragment,
} from './shaders.js';
import { Voice } from './voice.js';
import { parsePlate, randomPlate, formatPlate, rngFor, shuffled } from './seed.js';

/* ------------------------------------------------------------------------ */
/* Parameters                                                                */
/*   ?plate=NNNN  seed for the whole composition (shareable)                 */
/*   ?t=SECONDS   freeze the shared clock (deterministic stills)              */
/*   ?clean       hide every piece of interface (for capture)                 */
/*   ?print=day|night  start on this paper for this window only               */
/* ------------------------------------------------------------------------ */

const params = new URLSearchParams(location.search);
const PERIOD_S = 600;
const frozenT = params.has('t') && Number.isFinite(parseFloat(params.get('t')))
  ? ((parseFloat(params.get('t')) % PERIOD_S) + PERIOD_S) % PERIOD_S
  : null;
const clean = params.has('clean') && params.get('clean') !== '0';
const sharedClock = () => frozenT ?? ((performance.timeOrigin + performance.now()) % (PERIOD_S * 1000)) / 1000;

const LOBBY = 'entangled:v3:lobby';
const plateChannel = (n) => `entangled:v3:plate:${n}`;
const HEARTBEAT_MS = 900;
const TIMEOUT_MS = 3200; // a visible window that stops answering has crashed or frozen
const PAUSED_TIMEOUT_MS = 75_000; // hidden windows may be throttled to one timer a minute
const PAUSED_FADE = 0.36;

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const darkScheme = matchMedia('(prefers-color-scheme: dark)');
const $ = (id) => document.getElementById(id);

if (clean) document.documentElement.classList.add('is-clean');

/* ------------------------------------------------------------------------ */
/* Where is this window?                                                     */
/* World units are screen pixels at 100% zoom (DIPs); world y is screen y     */
/* flipped. Every window renders the same desktop-sized sheet through a      */
/* camera cut to its own viewport.                                            */
/*                                                                            */
/* screenX/Y and outerWidth/Height are polled every frame (and on a timer     */
/* while hidden). The viewport's offset inside the browser frame is           */
/* estimated from outer minus inner size, then measured exactly whenever the  */
/* pointer moves. Page zoom is estimated from outer / inner width (Chromium   */
/* reports outer sizes in DIPs and inner sizes in zoomed CSS pixels) and      */
/* confirmed by pointer movement.                                             */
/* ------------------------------------------------------------------------ */

const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
const frameMetrics = {
  zoom: 1,
  zoomFrom: 'estimate', // 'estimate' | 'pointer'
  dprAtZoom: window.devicePixelRatio || 1,
  cal: null, // { ox, oy, sig } measured offset of the viewport inside the frame
  lastPtr: null,
};

function chromeSize(z) {
  return {
    hx: window.outerWidth - window.innerWidth * z,
    hy: window.outerHeight - window.innerHeight * z,
  };
}
const plausible = ({ hx, hy }) => hx >= -2 && hx <= 24 && hy >= -2 && hy <= 220;

function estimateZoom(previous) {
  if (!window.outerWidth || !window.innerWidth) return 1;
  if (plausible(chromeSize(previous))) return previous;
  if (plausible(chromeSize(1))) return 1;
  for (const z of ZOOMS) if (plausible(chromeSize(z))) return z;
  // Docked developer tools or an unusual frame: nothing fits, keep what we had.
  return previous;
}

function updateZoom() {
  const dpr = window.devicePixelRatio || 1;
  if (frameMetrics.zoomFrom === 'pointer' && Math.abs(dpr - frameMetrics.dprAtZoom) < 1e-3) return;
  if (Math.abs(dpr - frameMetrics.dprAtZoom) > 1e-3) {
    // Zoom (or the monitor) changed. The old measurements no longer hold.
    frameMetrics.zoomFrom = 'estimate';
    frameMetrics.cal = null;
    frameMetrics.lastPtr = null;
    frameMetrics.dprAtZoom = dpr;
  }
  frameMetrics.zoom = estimateZoom(frameMetrics.zoom);
}

const signature = (z) => {
  const { hx, hy } = chromeSize(z);
  return `${Math.round(hx)}:${Math.round(hy)}:${z}`;
};

function viewRect() {
  updateZoom();
  const z = frameMetrics.zoom;
  const { hx, hy } = chromeSize(z);
  const border = hx >= 0 && hx <= 24 ? hx / 2 : 0;
  let ox = border;
  let oy = Math.max(0, hy - border);
  const cal = frameMetrics.cal;
  if (cal) {
    if (cal.sig === signature(z)) {
      ox = cal.ox;
      oy = cal.oy;
    } else {
      // The frame changed (toolbar, bookmarks bar, fullscreen). Keep the
      // correction the last measurement made to the estimate until the
      // pointer measures again.
      ox += cal.ox - cal.estX;
      oy += cal.oy - cal.estY;
    }
  }
  return {
    x: window.screenX + ox,
    y: window.screenY + oy,
    w: window.innerWidth * z,
    h: window.innerHeight * z,
  };
}

function calibrate(e) {
  if (!Number.isFinite(e.screenX) || !Number.isFinite(e.clientX)) return;
  // Pointer zoom: screen distance over client distance between two samples.
  const last = frameMetrics.lastPtr;
  frameMetrics.lastPtr = { sx: e.screenX, sy: e.screenY, cx: e.clientX, cy: e.clientY };
  if (last) {
    const dcx = e.clientX - last.cx;
    const dcy = e.clientY - last.cy;
    const dc = Math.hypot(dcx, dcy);
    if (dc > 60) {
      const measured = Math.hypot(e.screenX - last.sx, e.screenY - last.sy) / dc;
      const snap = ZOOMS.reduce((a, b) => (Math.abs(b - measured) < Math.abs(a - measured) ? b : a), 1);
      if (Math.abs(snap - measured) / snap < 0.03) {
        frameMetrics.zoom = snap;
        frameMetrics.zoomFrom = 'pointer';
        frameMetrics.dprAtZoom = window.devicePixelRatio || 1;
      }
    }
  }
  const z = frameMetrics.zoom;
  const ox = e.screenX - e.clientX * z - window.screenX;
  const oy = e.screenY - e.clientY * z - window.screenY;
  if (Math.abs(ox) > 400 || Math.abs(oy) > 400) return;
  const { hx, hy } = chromeSize(z);
  const border = hx >= 0 && hx <= 24 ? hx / 2 : 0;
  frameMetrics.cal = { ox, oy, estX: border, estY: Math.max(0, hy - border), sig: signature(z) };
}

const orbRadius = (r) => {
  const short = Math.min(r.w, r.h);
  return Math.round(Math.max(84, Math.min(260, short * (short < 520 ? 0.32 : 0.25))));
};

/* ------------------------------------------------------------------------ */
/* State                                                                     */
/* ------------------------------------------------------------------------ */

const self = {
  id: (crypto.randomUUID?.() ?? Math.random().toString(16).slice(2) + Date.now().toString(16)).replace(/-/g, ''),
  born: Date.now() + Math.random(),
  ink: -1, // slot on the plate; the actual ink is plate.order[slot]
  rect: viewRect(),
  r: 0,
  alive: true,
  paused: false,
  presence: 1,
  fade: 1,
  cx: 0, cy: 0,
};
self.r = orbRadius(self.rect);

const plate = { n: 0, order: INKS.map((_, i) => i), explicit: false };
const inkOf = (slot) => INKS[plate.order[slot % INKS.length]];

const peers = new Map();
const pointer = { x: 0, y: 0, s: 0, target: 0, last: 0 };
let channel = null;
let lobby = null;
let lastSent = 0;
let lastSentKey = '';
let started = false;
let leaving = false; // set on pagehide; nothing may be sent after the goodbye

const isOlder = (a, b) => (a.born === b.born ? a.id < b.id : a.born < b.born);

/* ------------------------------------------------------------------------ */
/* Print: day paper or night paper                                           */
/* ------------------------------------------------------------------------ */

const PRINT_KEY = 'entangled:print';
const print = { night: false, chosen: false };
const storage = {
  get() { try { return localStorage.getItem(PRINT_KEY); } catch { return null; } },
  set(v) { try { localStorage.setItem(PRINT_KEY, v); } catch { /* private mode */ } },
};
{
  const fromParam = params.get('print');
  const stored = storage.get();
  if (fromParam === 'night' || fromParam === 'day') {
    print.night = fromParam === 'night';
    print.chosen = true;
  } else if (stored === 'night' || stored === 'day') {
    print.night = stored === 'night';
    print.chosen = true;
  } else {
    print.night = darkScheme.matches;
  }
  document.documentElement.dataset.print = print.night ? 'night' : 'day';
}
const inkRGB = (ink) => (print.night ? ink.night : ink.rgb);
const inkHex = (ink) => (print.night ? ink.nightHex : ink.hex);

/* ------------------------------------------------------------------------ */
/* Renderer                                                                  */
/* ------------------------------------------------------------------------ */

const canvas = $('field');
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: false,
  alpha: false,
  powerPreference: 'high-performance',
  preserveDrawingBuffer: params.has('preserve'),
});
let dpr = Math.min(window.devicePixelRatio || 1, 2);
renderer.setPixelRatio(dpr);
renderer.setSize(window.innerWidth, window.innerHeight, false);

const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(0, 1, 0, -1, 1, 4000);
camera.position.set(0, 0, 2000);

// Day: multiply (dst * src). Night: screen (src + dst * (1 - src)).
const blendDay = { blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor };
const blendNight = { blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor };
// The nucleus, where every ink on the plate meets, is printed with darken
// (min) on day paper and lighten (max) on night paper. Overprints there can
// never get darker, or brighter, than the strongest single ink, so a core
// shared by eight windows stays as clear as a core with one.
const coreDay = { blendEquation: THREE.MinEquation };
const coreNight = { blendEquation: THREE.MaxEquation };
const inkMaterials = new Set();
const blendFor = (core, night) => (core
  ? (night ? coreNight : coreDay)
  : { blendEquation: THREE.AddEquation, ...(night ? blendNight : blendDay) });
const inkBlend = (core = false) => ({
  transparent: true,
  depthTest: false,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.ZeroFactor,
  ...blendFor(core, print.night),
});

const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const shared = {
  uTime: { value: 0 },
  uMotion: { value: reducedMotion.matches ? 0 : 1 },
  uDpr: { value: dpr },
  uPalette: { value: Array.from({ length: 8 }, () => new THREE.Vector3()) },
  uPrevPalette: { value: Array.from({ length: 8 }, () => new THREE.Vector3()) },
  uCount: { value: 1 },
  uPrevCount: { value: 1 },
  uPaletteMix: { value: 1 },
  uPointer: { value: new THREE.Vector3(-1e5, -1e5, 0) },
  uWeight: { value: 1 },
  uNight: { value: print.night ? 1 : 0 },
};

// Paper
const paperMat = new THREE.ShaderMaterial({
  vertexShader: paperVertex,
  fragmentShader: paperFragment,
  uniforms: {
    uPaper: { value: v3(print.night ? PAPER.night : PAPER.day) },
    uView: { value: new THREE.Vector4() },
    uSeed: { value: new THREE.Vector2() },
    uNight: shared.uNight,
  },
  depthTest: false,
  depthWrite: false,
});
const paper = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), paperMat);
paper.renderOrder = -10;
paper.frustumCulled = false;
scene.add(paper);

/* ------------------------------------------------------------------------ */
/* Geometry, drawn from the plate seed                                       */
/* ------------------------------------------------------------------------ */

let orbGeometry = null; // { core, shell }
let bridgeGeometry = null;
let nucleusR = 0.42;

function buildOrbGeometry(random) {
  const gauss = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const unit = () => {
    const z = random() * 2 - 1;
    const a = random() * Math.PI * 2;
    const s = Math.sqrt(1 - z * z);
    return [s * Math.cos(a), z, s * Math.sin(a)];
  };
  const NUCLEUS = 3000, RING = 2200, SHELL = 900, DUST = 380;
  const count = NUCLEUS + RING + SHELL + DUST;
  // Each plate engraves its own globe: number of meridian rings, core size.
  const RINGS = 13 + Math.floor(random() * 9);
  nucleusR = 0.38 + random() * 0.08;
  const shellPow = 0.55 + random() * 0.3;
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count * 4);
  const layer = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let p, l;
    if (i < NUCLEUS) {
      const r = nucleusR * Math.pow(random(), 0.8);
      p = unit().map((c) => c * r);
      l = 0;
    } else if (i < NUCLEUS + RING) {
      // Latitude lines, like the engraved meridians on an old globe plate.
      const k = i % RINGS;
      const latAng = -Math.PI / 2 + ((k + 0.5) / RINGS) * Math.PI;
      const a = random() * Math.PI * 2;
      const r = 1 + gauss() * 0.01;
      p = [Math.cos(latAng) * Math.cos(a) * r, Math.sin(latAng) * r, Math.cos(latAng) * Math.sin(a) * r];
      l = 1;
    } else if (i < NUCLEUS + RING + SHELL) {
      const r = 0.55 + 0.45 * Math.pow(random(), shellPow);
      p = unit().map((c) => c * r);
      l = 2;
    } else {
      const r = 1.12 + 0.75 * Math.pow(random(), 2);
      p = unit().map((c) => c * r);
      l = 3;
    }
    pos.set(p, i * 3);
    seed.set([random(), random(), random(), random()], i * 4);
    layer[i] = l;
  }
  // The nucleus is printed as its own pass (see coreBlend), so it gets its own geometry.
  const part = (from, to) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos.slice(from * 3, to * 3), 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed.slice(from * 4, to * 4), 4));
    g.setAttribute('aLayer', new THREE.BufferAttribute(layer.slice(from, to), 1));
    return g;
  };
  return { core: part(0, NUCLEUS), shell: part(NUCLEUS, count) };
}

function buildBridgeGeometry(random) {
  const STRAND = 1100, DUST = 500;
  const count = STRAND * 2 + DUST;
  const pos = new Float32Array(count * 3); // unused by the shader, required by three
  const t = new Float32Array(count);
  const strand = new Float32Array(count);
  const seed = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    t[i] = random();
    strand[i] = i < STRAND ? 0 : i < STRAND * 2 ? 1 : 2;
    seed.set([random(), random(), random(), random()], i * 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aT', new THREE.BufferAttribute(t, 1));
  g.setAttribute('aStrand', new THREE.BufferAttribute(strand, 1));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  return g;
}

function trackInk(mat) {
  inkMaterials.add(mat);
  return mat;
}
function releaseInk(mat) {
  inkMaterials.delete(mat);
  mat.dispose();
}

const orbs = new Map(); // id -> { parts, mat (uniform owner), slot }
function ensureOrb(rec) {
  let o = orbs.get(rec.id);
  if (o) return o;
  // One set of uniforms, two passes: shell (multiply / screen), core (darken / lighten).
  const uniforms = {
    ...shared,
    uSize: { value: 2.6 },
    uCenter: { value: new THREE.Vector3() },
    uRadius: { value: rec.r },
    uBuild: { value: 0 },
    uInk: { value: new THREE.Vector3() },
    uTilt: { value: new THREE.Vector2() },
    uPhase: { value: 0 },
    uNucleus: { value: nucleusR },
    uFade: { value: 1 },
  };
  const parts = ['shell', 'core'].map((kind) => {
    const mat = trackInk(new THREE.ShaderMaterial({
      vertexShader: orbVertex,
      fragmentShader: orbFragment,
      uniforms,
      ...inkBlend(kind === 'core'),
    }));
    mat.userData.core = kind === 'core';
    const points = new THREE.Points(orbGeometry[kind], mat);
    points.frustumCulled = false;
    points.renderOrder = kind === 'core' ? 1 : 0;
    scene.add(points);
    return { points, mat };
  });
  o = { parts, mat: parts[0].mat, slot: -1 };
  orbs.set(rec.id, o);
  return o;
}
// Tilt and phase belong to the ink slot on this plate, not to the window, so
// a plate reprints the same way whichever windows hold it.
function styleOrb(o, slot) {
  if (o.slot === slot) return;
  o.slot = slot;
  const r = rngFor(plate.n, 'orb', slot);
  o.mat.uniforms.uTilt.value.set(0.34 + r() * 0.3, (r() - 0.5) * 0.6);
  o.mat.uniforms.uPhase.value = r() * Math.PI * 2;
}
function dropOrb(id) {
  const o = orbs.get(id);
  if (!o) return;
  for (const part of o.parts) {
    scene.remove(part.points);
    releaseInk(part.mat);
  }
  orbs.delete(id);
}

const bridges = new Map(); // key -> { points, mat, reach, target }
function makeBridgeMaterial() {
  return trackInk(new THREE.ShaderMaterial({
    vertexShader: bridgeVertex,
    fragmentShader: bridgeFragment,
    uniforms: {
      uTime: shared.uTime,
      uMotion: shared.uMotion,
      uDpr: shared.uDpr,
      uWeight: shared.uWeight,
      uNight: shared.uNight,
      uSize: { value: 2.4 },
      uA: { value: new THREE.Vector3() },
      uB: { value: new THREE.Vector3() },
      uRA: { value: 100 },
      uRB: { value: 100 },
      uInkA: { value: new THREE.Vector3() },
      uInkB: { value: new THREE.Vector3() },
      uReachA: { value: 0 },
      uReachB: { value: 0 },
      uAlpha: { value: 1 },
      uBend: { value: 0.1 },
      uPhase: { value: 0 },
    },
    ...inkBlend(),
  }));
}
function addPoints(mat, geometry) {
  const points = new THREE.Points(geometry, mat);
  points.frustumCulled = false;
  scene.add(points);
  return points;
}

let feelers = [];

/* ------------------------------------------------------------------------ */
/* Messaging                                                                 */
/* Windows first meet in a lobby channel to agree on a plate: a window opened */
/* without ?plate adopts the plate of the oldest window it hears from. Each   */
/* plate then has its own channel, so windows on different plates never mix. */
/* ------------------------------------------------------------------------ */

function payload() {
  const p = pointer.s > 0.01 ? [Math.round(pointer.x), Math.round(pointer.y), +pointer.s.toFixed(2)] : null;
  return {
    id: self.id, born: self.born, ink: self.ink, rect: self.rect, r: self.r, p,
    paused: document.hidden,
  };
}
function send(type, extra) {
  if (!channel || (leaving && type !== 'bye')) return;
  try {
    channel.postMessage({ type, ...payload(), ...extra });
    lastSent = performance.now();
  } catch (err) {
    console.warn('Entangled: could not reach other windows.', err);
  }
}

function upsertPeer(msg) {
  if (msg.id === self.id) return;
  let p = peers.get(msg.id);
  const joining = !p || !p.alive;
  if (!p) {
    p = { id: msg.id, presence: 0, fade: 1, cx: 0, cy: 0 };
    peers.set(msg.id, p);
  }
  p.born = msg.born;
  p.ink = msg.ink;
  p.rect = msg.rect;
  p.r = msg.r;
  p.paused = !!msg.paused;
  p.lastSeen = performance.now();
  p.pointer = msg.p;
  p.pointerAt = performance.now();
  if (joining) {
    p.alive = true;
    if (p.presence < 0.01) {
      p.cx = msg.rect.x + msg.rect.w / 2;
      p.cy = msg.rect.y + msg.rect.h / 2;
    }
  }
  if (joining || p.lastInk !== p.ink || p.lastPaused !== p.paused) topologyChanged();
  p.lastInk = p.ink;
  p.lastPaused = p.paused;
}

function markGone(id) {
  const p = peers.get(id);
  if (p && p.alive) {
    p.alive = false;
    topologyChanged();
  }
}

function openLobby() {
  if (!('BroadcastChannel' in window)) return;
  lobby = new BroadcastChannel(LOBBY);
  lobby.onmessage = ({ data }) => {
    if (!data || data.id === self.id || !started) return;
    if (data.type === 'who') lobby.postMessage({ type: 'here', id: self.id, born: self.born, plate: plate.n });
  };
}

// Ask the lobby which plate is already open. Resolves to null if nobody answers.
function askLobby(ms = 260) {
  if (!lobby) return Promise.resolve(null);
  return new Promise((resolve) => {
    let oldest = null;
    const listen = ({ data }) => {
      if (data?.type !== 'here' || parsePlate(data.plate) == null) return;
      if (!oldest || data.born < oldest.born) oldest = data;
    };
    lobby.addEventListener('message', listen);
    lobby.postMessage({ type: 'who', id: self.id });
    setTimeout(() => {
      lobby.removeEventListener('message', listen);
      resolve(oldest ? parsePlate(oldest.plate) : null);
    }, ms);
  });
}

function openPlateChannel() {
  if (!('BroadcastChannel' in window)) return false;
  channel = new BroadcastChannel(plateChannel(plate.n));
  channel.onmessage = ({ data }) => {
    if (!data || data.id === self.id) return;
    if (data.type === 'hello') {
      upsertPeer(data);
      send('state');
    } else if (data.type === 'state') {
      upsertPeer(data);
    } else if (data.type === 'bye') {
      markGone(data.id);
    } else if (data.type === 'print') {
      setPrint(data.mode === 'night', { broadcast: false, remember: false });
    }
  };
  return true;
}

function resolveInk() {
  const older = [...peers.values()].filter((p) => p.alive && p.ink >= 0 && isOlder(p, self));
  const used = new Set(older.map((p) => p.ink));
  if (self.ink >= 0 && !used.has(self.ink)) return false;
  let i = 0;
  while (used.has(i) && i < INKS.length) i++;
  const next = i < INKS.length ? i : older.length % INKS.length;
  if (next === self.ink) return false;
  self.ink = next;
  return true;
}

/* ------------------------------------------------------------------------ */
/* Topology: palette, HUD, sound                                             */
/* ------------------------------------------------------------------------ */

const voice = new Voice();
let paletteKey = '';
const palette = { cur: [0], prev: [0] };

function alivePlate() {
  const list = [self, ...[...peers.values()].filter((p) => p.alive)];
  return list.filter((r) => r.ink >= 0).sort((a, b) => (isOlder(a, b) ? -1 : 1));
}

function writePalette() {
  palette.cur.forEach((slot, i) => shared.uPalette.value[i].set(...inkRGB(inkOf(slot))));
  palette.prev.forEach((slot, i) => shared.uPrevPalette.value[i].set(...inkRGB(inkOf(slot))));
}

function topologyChanged() {
  if (!started) return;
  if (resolveInk()) send('state');
  const members = alivePlate();
  const slots = members.map((r) => r.ink).slice(0, 8);
  const key = slots.join(',');
  if (key !== paletteKey && slots.length) {
    const first = !paletteKey;
    palette.prev = first ? slots : palette.cur;
    shared.uPrevCount.value = first ? slots.length : shared.uCount.value;
    palette.cur = slots;
    shared.uCount.value = slots.length;
    shared.uPaletteMix.value = first ? 1 : 0;
    paletteKey = key;
    writePalette();
  }
  if (self.ink >= 0) voice.setNote(inkOf(self.ink).note);
  voice.setPartners(members.length - 1);
  renderHud(members);
}

/* ------------------------------------------------------------------------ */
/* HUD                                                                       */
/* ------------------------------------------------------------------------ */

const hud = {
  caption: $('caption'),
  inks: $('inks'),
  plateNo: $('plateNo'),
  winNo: $('winNo'),
  winTotal: $('winTotal'),
  reg: $('reg'),
  status: $('status'),
};
const pad = (n) => String(n).padStart(2, '0');
const listFmt = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
let lastCaption = '';
let channelOk = true;
let lastMembers = [];

function swatch(ink) {
  return `<i class="swatch" style="--swatch:${inkHex(ink)}" aria-hidden="true"></i>`;
}

function renderHud(members = lastMembers) {
  lastMembers = members;
  hud.plateNo.textContent = formatPlate(plate.n);
  if (self.ink < 0) return;
  const me = inkOf(self.ink);
  document.documentElement.style.setProperty('--ink-self', inkHex(me));
  document.documentElement.style.setProperty('--ink-self-day', me.hex);

  const index = members.findIndex((r) => r.id === self.id) + 1;
  const others = members.filter((r) => r.id !== self.id);
  const paused = others.filter((r) => r.paused).length;
  hud.winNo.textContent = pad(index);
  hud.winTotal.textContent = pad(members.length);
  if (!recorder.active) {
    hud.status.textContent = others.length
      ? `Entangled · ${others.length}${paused ? ` (${paused} resting)` : ''}`
      : 'Unpaired';
  }
  hud.status.dataset.state = others.length ? 'on' : 'off';

  let html;
  if (!channelOk) {
    html = `<span class="fig">Fig. ${index}</span> ${swatch(me)}${me.name}, alone. This browser cannot share a plate between windows.`;
  } else if (others.length === 0) {
    html = `<span class="fig">Fig. ${index}</span> ${swatch(me)}${me.name}, alone on the plate. Open another window and set it beside this one.`;
  } else {
    const names = others.map((r) => `${swatch(inkOf(r.ink))}${inkOf(r.ink).name.toLowerCase()}${r.paused ? ' (resting)' : ''}`);
    html = `<span class="fig">Fig. ${index}</span> ${swatch(me)}${me.name}, entangled with ${listFmt.format(names)}.`;
  }
  if (html !== lastCaption) {
    const sameText = lastCaption.replace(/--swatch:[^"]+/g, '') === html.replace(/--swatch:[^"]+/g, '');
    lastCaption = html;
    hud.caption.innerHTML = html;
    if (!sameText) {
      hud.caption.classList.remove('is-in');
      void hud.caption.offsetWidth;
      hud.caption.classList.add('is-in');
    }
  }

  hud.inks.innerHTML = members
    .map((r) => `<li${r.id === self.id ? ' aria-current="true"' : ''}${r.paused ? ' data-resting' : ''}>${swatch(inkOf(r.ink))}<span>${inkOf(r.ink).name}</span></li>`)
    .join('');

  // Registration target: one ring per ink on the plate, each slightly off register.
  hud.reg.innerHTML = members
    .map((r) => {
      const ink = inkOf(r.ink);
      const [dx, dy] = ink.misreg;
      const c = inkHex(ink);
      return `<g transform="translate(${(dx * 1.4).toFixed(2)} ${(dy * 1.4).toFixed(2)})" stroke="${c}">
        <circle cx="20" cy="20" r="8.5"/><circle cx="20" cy="20" r="3" fill="${c}" stroke="none"/>
        <path d="M20 1v38M1 20h38"/></g>`;
    })
    .join('');
}

/* ------------------------------------------------------------------------ */
/* Plate seed                                                                */
/* ------------------------------------------------------------------------ */

function plateURL() {
  const url = new URL(location.href);
  url.searchParams.set('plate', formatPlate(plate.n));
  return url;
}

function applyPlate(n) {
  plate.n = n;
  plate.order = shuffled(INKS.map((_, i) => i), rngFor(n, 'inks'));
  orbGeometry = buildOrbGeometry(rngFor(n, 'orb-geometry'));
  bridgeGeometry = buildBridgeGeometry(rngFor(n, 'bridge-geometry'));
  const pr = rngFor(n, 'paper');
  paperMat.uniforms.uSeed.value.set(Math.floor(pr() * 20000) - 10000, Math.floor(pr() * 20000) - 10000);
  const fr = rngFor(n, 'feelers');
  const f0 = fr() * Math.PI * 2;
  feelers = [0, 1].map((i) => {
    const mat = makeBridgeMaterial();
    mat.uniforms.uAlpha.value = 0.7;
    mat.uniforms.uBend.value = (i ? -1 : 1) * (0.05 + fr() * 0.06);
    mat.uniforms.uPhase.value = fr() * Math.PI * 2;
    return { mat, points: addPoints(mat, bridgeGeometry), reach: 0, offset: f0 + i * Math.PI };
  });
  try {
    history.replaceState(history.state, '', plateURL());
  } catch { /* file:// or sandboxed */ }
  hud.plateNo.textContent = formatPlate(n);
  document.title = `Entangled · Plate ${formatPlate(n)} — ore.codes`;
}

const bridgePhase = (a, b) => rngFor(plate.n, 'bridge', Math.min(a, b), Math.max(a, b))() * Math.PI * 2;

/* ------------------------------------------------------------------------ */
/* Night print                                                               */
/* ------------------------------------------------------------------------ */

let printSwap = 0;
function setPrint(night, { broadcast = true, remember = true } = {}) {
  if (remember) {
    print.chosen = true;
    storage.set(night ? 'night' : 'day');
  }
  if (broadcast && channel) send('print', { mode: night ? 'night' : 'day' });
  if (night === print.night) return;
  print.night = night;
  printBtn.setAttribute('aria-pressed', String(night));
  printBtn.querySelector('[data-label]').textContent = night ? 'on' : 'off';

  // The sheet dips out, the stock changes, the inks come back.
  const swap = () => {
    document.documentElement.dataset.print = night ? 'night' : 'day';
    shared.uNight.value = night ? 1 : 0;
    paperMat.uniforms.uPaper.value.set(...(night ? PAPER.night : PAPER.day));
    for (const m of inkMaterials) Object.assign(m, blendFor(!!m.userData.core, night));
    writePalette();
    lastCaption = '';
    renderHud();
    document.querySelector('meta[name="theme-color"]').content = night ? '#1d1b19' : '#efe9dc';
  };
  clearTimeout(printSwap);
  if (reducedMotion.matches || !document.body.classList.contains('is-ready')) {
    swap();
    return;
  }
  document.body.classList.add('is-swapping');
  printSwap = setTimeout(() => {
    swap();
    requestAnimationFrame(() => document.body.classList.remove('is-swapping'));
  }, 200);
}

/* ------------------------------------------------------------------------ */
/* Recording                                                                 */
/* A clip is the canvas only, captured with MediaRecorder. For a loop, the    */
/* last part of the clip cross-fades into the sheet as it was S seconds ago,  */
/* so the final frame is the first frame again.                               */
/* ------------------------------------------------------------------------ */

const recorder = { active: false, warming: false, start: 0, seconds: 10, fade: 2, loop: true, timer: 0, tick: 0 };

function pickMime(prefer) {
  if (!('MediaRecorder' in window)) return null;
  const list = [
    prefer,
    'video/mp4;codecs=avc1.640028',
    'video/mp4;codecs=avc1.42E01E',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ].filter(Boolean);
  return list.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
}

// The first encoder a page starts can be slow to deliver frames (the first
// clip comes out too long or nearly empty). A short throwaway clip warms it.
let warm = null;
function warmUp(mime) {
  warm ??= new Promise((resolve) => {
    const stream = canvas.captureStream(30);
    let rec;
    try {
      rec = new MediaRecorder(stream, mime ? { mimeType: mime } : {});
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      return resolve();
    }
    let got = false;
    const done = () => { stream.getTracks().forEach((t) => t.stop()); resolve(); };
    rec.ondataavailable = (e) => { if (e.data?.size && !got) { got = true; setTimeout(() => rec.state !== 'inactive' && rec.stop(), 200); } };
    rec.onstop = done;
    rec.onerror = done;
    rec.start(100);
    setTimeout(() => rec.state !== 'inactive' && rec.stop(), 6000); // give up waiting
  });
  return warm;
}

async function record(options = {}) {
  if (recorder.active || recorder.warming) throw new Error('Entangled: already recording.');
  if (!canvas.captureStream || !('MediaRecorder' in window)) {
    throw new Error('Entangled: this browser cannot record the canvas.');
  }
  recorder.warming = true;
  recordLabel.textContent = 'Preparing…';
  recordBtn.setAttribute('aria-pressed', 'true');
  try {
    await warmUp(pickMime(options.mimeType));
  } finally {
    recorder.warming = false;
  }
  return recordClip(options);
}

function recordClip({ seconds = 10, fps = 60, loop = true, download = false, mimeType, bitrate = 16_000_000 } = {}) {
  const mime = pickMime(mimeType);
  const S = Math.max(1, Math.min(120, Number(seconds) || 10));
  const stream = canvas.captureStream(fps);
  let rec;
  try {
    rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: bitrate });
  } catch (err) {
    stream.getTracks().forEach((t) => t.stop());
    recordBtn.setAttribute('aria-pressed', 'false');
    recordLabel.textContent = 'Record a clip';
    return Promise.reject(err);
  }
  const chunks = [];
  recorder.active = true;
  recorder.seconds = S;
  recorder.loop = loop && frozenT == null;
  recorder.fade = Math.min(2.5, S * 0.25);
  recorder.start = 0;
  document.documentElement.classList.add('is-recording');
  recordBtn.setAttribute('aria-pressed', 'true');

  return new Promise((resolve, reject) => {
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onerror = (e) => finish(e.error || new Error('Entangled: recording failed.'));
    rec.onstop = () => finish(null);
    // Never stop an encoder that has not reported 'start' yet: it may not
    // have produced a single frame. A slow start makes the clip a little long.
    let encoderUp = false;
    let due = false;
    const stop = () => { if (rec.state !== 'inactive') rec.stop(); };
    rec.onstart = () => {
      encoderUp = true;
      if (due) setTimeout(stop, 300);
    };
    let done = false;
    function finish(err) {
      if (done) return;
      done = true;
      clearTimeout(recorder.timer);
      clearInterval(recorder.tick);
      stream.getTracks().forEach((t) => t.stop());
      recorder.active = false;
      document.documentElement.classList.remove('is-recording');
      recordBtn.setAttribute('aria-pressed', 'false');
      recordLabel.textContent = 'Record a clip';
      document.title = `Entangled · Plate ${formatPlate(plate.n)} — ore.codes`;
      renderHud();
      if (err) return reject(err);
      const type = (rec.mimeType || mime || 'video/webm').split(';')[0];
      const blob = new Blob(chunks, { type });
      if (download) saveBlob(blob);
      resolve(blob);
    }
    // Frames are captured from the start() call, even when the encoder takes
    // a while to report 'start', so the loop clock starts here too.
    rec.start(500);
    recorder.start = performance.now();
    recorder.timer = setTimeout(() => {
      due = true;
      if (encoderUp) stop();
    }, S * 1000);
    updateRecordLabel();
    recorder.tick = setInterval(updateRecordLabel, 250);
  });
}

function updateRecordLabel() {
  if (!recorder.active || !recorder.start) return;
  const left = Math.max(0, Math.ceil(recorder.seconds - (performance.now() - recorder.start) / 1000));
  recordLabel.textContent = `Recording 0:${pad(left)}`;
  hud.status.textContent = 'Recording';
  document.title = `● ${left}s · Entangled`;
}

function saveBlob(blob) {
  const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
  const ink = self.ink >= 0 ? inkOf(self.ink).name.toLowerCase() : 'plate';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `entangled-plate-${formatPlate(plate.n)}-${ink}${print.night ? '-night' : ''}.${ext}`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* ------------------------------------------------------------------------ */
/* Controls                                                                  */
/* ------------------------------------------------------------------------ */

function openWindow() {
  const sw = screen.availWidth || 1440;
  const sh = screen.availHeight || 900;
  const sl = screen.availLeft ?? 0;
  const st = screen.availTop ?? 0;
  const w = Math.round(Math.min(Math.max(window.outerWidth * 0.8, 520), sw * 0.5, 900));
  const h = Math.round(Math.min(Math.max(window.outerHeight * 0.8, 420), sh * 0.7, 760));
  let left = window.screenX + window.outerWidth * 0.62;
  if (left + w > sl + sw) left = window.screenX - w * 0.62;
  left = Math.max(sl, Math.min(left, sl + sw - w));
  const top = Math.max(st, Math.min(window.screenY + 60, st + sh - h));
  // The URL carries ?plate (and ?clean / ?t), so the new window prints the same plate.
  return window.open(plateURL().href, '_blank', `popup=yes,width=${w},height=${h},left=${Math.round(left)},top=${Math.round(top)}`);
}

const soundBtn = $('sound');
const notesBtn = $('notes');
const printBtn = $('print');
const recordBtn = $('record');
const recordLabel = recordBtn.querySelector('.ctl__label');
const copyBtn = $('copy');

function setSound(on) {
  voice.setEnabled(on);
  soundBtn.setAttribute('aria-pressed', String(on));
  soundBtn.querySelector('[data-label]').textContent = on ? 'on' : 'off';
}
function setNotes(on) {
  document.body.classList.toggle('notes-hidden', !on);
  notesBtn.setAttribute('aria-pressed', String(on));
}
function recordFromUI() {
  record({ download: true }).catch((err) => {
    console.warn(err);
    recordLabel.textContent = 'Recording unavailable';
    setTimeout(() => { if (!recorder.active) recordLabel.textContent = 'Record a clip'; }, 2400);
  });
}

let copyTimer = 0;
async function copyLink() {
  const href = plateURL().href;
  let ok = false;
  try {
    await navigator.clipboard.writeText(href);
    ok = true;
  } catch {
    // Older browsers: select a hidden field and copy.
    const field = document.createElement('textarea');
    field.value = href;
    field.setAttribute('readonly', '');
    field.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.append(field);
    field.select();
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    field.remove();
  }
  copyBtn.textContent = ok ? 'Copied' : 'Copy failed';
  copyBtn.dataset.state = ok ? 'done' : 'fail';
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => {
    copyBtn.textContent = 'Copy link';
    delete copyBtn.dataset.state;
  }, 1800);
}

const canRecord = !!(canvas.captureStream && 'MediaRecorder' in window);
if (!canRecord) {
  recordBtn.disabled = true;
  recordBtn.title = 'This browser cannot record the canvas';
  recordLabel.textContent = 'Recording unavailable';
}
printBtn.setAttribute('aria-pressed', String(print.night));
printBtn.querySelector('[data-label]').textContent = print.night ? 'on' : 'off';

$('open').addEventListener('click', openWindow);
soundBtn.addEventListener('click', () => setSound(!voice.enabled));
notesBtn.addEventListener('click', () => setNotes(document.body.classList.contains('notes-hidden')));
printBtn.addEventListener('click', () => setPrint(!print.night));
recordBtn.addEventListener('click', () => { if (!recorder.active && !recorder.warming) recordFromUI(); });
copyBtn.addEventListener('click', copyLink);
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.target.closest?.('input, textarea')) return;
  const k = e.key.toLowerCase();
  if (k === 'n') openWindow();
  else if (k === 'h') setNotes(document.body.classList.contains('notes-hidden'));
  else if (k === 's') setSound(!voice.enabled);
  else if (k === 'd') setPrint(!print.night);
  else if (k === 'r' && canRecord && !recorder.active && !recorder.warming) recordFromUI();
});
darkScheme.addEventListener?.('change', () => {
  if (!print.chosen) setPrint(darkScheme.matches, { broadcast: false, remember: false });
});

/* ------------------------------------------------------------------------ */
/* Pointer                                                                   */
/* ------------------------------------------------------------------------ */

function onPointer(e) {
  calibrate(e);
  const z = frameMetrics.zoom;
  const rect = viewRect();
  pointer.x = rect.x + e.clientX * z;
  pointer.y = rect.y + e.clientY * z;
  pointer.target = 1;
  pointer.last = performance.now();
}
window.addEventListener('pointermove', onPointer, { passive: true });
window.addEventListener('pointerdown', (e) => calibrate(e), { passive: true });
document.documentElement.addEventListener('pointerleave', () => { pointer.target = 0; });

/* ------------------------------------------------------------------------ */
/* Lifecycle                                                                 */
/* Closing a window says goodbye (pagehide) and detangles it. Hiding one      */
/* (minimised, another tab in front, or fully covered, which Chrome also      */
/* reports as hidden) only rests it: it stays on the plate, printed faintly,  */
/* and keeps a slow heartbeat so the others know it is still there.           */
/* ------------------------------------------------------------------------ */

document.addEventListener('visibilitychange', () => {
  if (!started) return;
  if (document.hidden) {
    voice.suspend();
    send('state');
  } else {
    voice.resume();
    prevNow = performance.now();
    send('hello');
  }
});
// Unloading fires pagehide before the last visibilitychange, so the goodbye
// must also silence everything after it, or the window comes back as resting.
window.addEventListener('pagehide', () => {
  send('bye');
  leaving = true;
});
window.addEventListener('pageshow', (e) => {
  if (!e.persisted || !started) return;
  leaving = false;
  send('hello');
});
document.addEventListener('resume', () => { if (started) send('hello'); });

reducedMotion.addEventListener?.('change', () => {
  document.body.classList.toggle('reduced', reducedMotion.matches);
});
document.body.classList.toggle('reduced', reducedMotion.matches);

/* ------------------------------------------------------------------------ */
/* Housekeeping: runs every frame, and on a timer while the window is hidden  */
/* (when animation frames stop).                                              */
/* ------------------------------------------------------------------------ */

let lastTick = 0;
function tick(now) {
  lastTick = now;
  const rect = viewRect();
  self.rect = rect;
  self.r = orbRadius(rect);
  self.cx = rect.x + rect.w / 2;
  self.cy = rect.y + rect.h / 2;
  self.paused = document.hidden;

  const key = `${rect.x},${rect.y},${rect.w},${rect.h},${self.ink},${document.hidden},${pointer.s > 0.01 ? Math.round(pointer.x) + ':' + Math.round(pointer.y) : ''}`;
  if (now - lastSent > HEARTBEAT_MS || (key !== lastSentKey && now - lastSent > 30)) {
    lastSentKey = key;
    send('state');
  }
  for (const p of peers.values()) {
    const limit = p.paused ? PAUSED_TIMEOUT_MS : TIMEOUT_MS;
    if (p.alive && now - p.lastSeen > limit) markGone(p.id);
  }
}
setInterval(() => {
  const now = performance.now();
  if (started && now - lastTick > 400) tick(now);
}, 500);

/* ------------------------------------------------------------------------ */
/* Frame                                                                     */
/* ------------------------------------------------------------------------ */

let build = reducedMotion.matches ? 1 : 0;
let prevNow = performance.now();
let width = window.innerWidth;
let height = window.innerHeight;

const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
const sizeFor = (r) => 2.1 + (r / 240) * 1.7;
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

function frame(now) {
  requestAnimationFrame(frame);
  // With a frozen clock (?t=) every transition settles at once, so a still is
  // identical however long the page took to load.
  const dt = frozenT != null ? 10 : Math.min(0.05, (now - prevNow) / 1000);
  prevNow = now;
  tick(now);
  const rect = self.rect;

  // Viewport
  const d = Math.min(window.devicePixelRatio || 1, 2);
  if (window.innerWidth !== width || window.innerHeight !== height || d !== dpr) {
    width = window.innerWidth;
    height = window.innerHeight;
    dpr = d;
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height, false);
  }
  // Device pixels per world unit: keeps dots the same size on screen at any zoom.
  shared.uDpr.value = (width * dpr) / rect.w;
  camera.left = rect.x;
  camera.right = rect.x + rect.w;
  camera.top = -rect.y;
  camera.bottom = -(rect.y + rect.h);
  camera.updateProjectionMatrix();
  paper.position.set(rect.x + rect.w / 2, -(rect.y + rect.h / 2), -1000);
  paper.scale.set(rect.w + 2, rect.h + 2, 1);
  paperMat.uniforms.uView.value.set(rect.x, -(rect.y + rect.h), rect.w, rect.h);

  // Pointer
  if (now - pointer.last > 1400) pointer.target = 0;
  pointer.s = damp(pointer.s, pointer.target, pointer.target > pointer.s ? 6 : 1.6, dt);

  // Peers
  for (const p of peers.values()) {
    const tx = p.rect.x + p.rect.w / 2;
    const ty = p.rect.y + p.rect.h / 2;
    p.cx = damp(p.cx, tx, 24, dt);
    p.cy = damp(p.cy, ty, 24, dt);
    p.presence = damp(p.presence, p.alive && p.ink >= 0 ? 1 : 0, p.alive ? 1.6 : 2.4, dt);
    p.fade = damp(p.fade, p.paused ? PAUSED_FADE : 1, p.paused ? 1.2 : 3, dt);
    if (!p.alive && p.presence < 0.004) {
      peers.delete(p.id);
      dropOrb(p.id);
    }
  }

  // Shared uniforms
  const clock = sharedClock();
  shared.uTime.value = clock;
  shared.uMotion.value = damp(shared.uMotion.value, reducedMotion.matches ? 0 : 1, 3, dt);
  shared.uPaletteMix.value = Math.min(1, shared.uPaletteMix.value + dt / 1.8);

  let ptr = null;
  if (pointer.s > 0.01) ptr = [pointer.x, pointer.y, pointer.s];
  for (const p of peers.values()) {
    if (p.alive && !p.paused && p.pointer && now - p.pointerAt < 1500 && (!ptr || p.pointer[2] > ptr[2])) ptr = p.pointer;
  }
  const pv = shared.uPointer.value;
  if (ptr) pv.set(ptr[0], -ptr[1], damp(pv.z, reducedMotion.matches ? 0 : ptr[2], 8, dt));
  else pv.z = damp(pv.z, 0, 3, dt);

  // Self orb
  if (self.ink >= 0) {
    build = Math.min(1, build + dt / 2.4);
    const o = ensureOrb(self);
    styleOrb(o, self.ink);
    const ink = inkOf(self.ink);
    const u = o.mat.uniforms;
    u.uInk.value.set(...inkRGB(ink));
    u.uCenter.value.set(self.cx + ink.misreg[0], -self.cy + ink.misreg[1], 0);
    u.uRadius.value = self.r;
    u.uBuild.value = build;
    u.uSize.value = sizeFor(self.r);
  }

  // Peer orbs
  for (const p of peers.values()) {
    if (p.ink < 0 || p.presence < 0.004) continue;
    const o = ensureOrb(p);
    styleOrb(o, p.ink);
    const u = o.mat.uniforms;
    const ink = inkOf(p.ink);
    u.uInk.value.set(...inkRGB(ink));
    u.uCenter.value.set(p.cx + ink.misreg[0], -p.cy + ink.misreg[1], 0);
    u.uRadius.value = p.r;
    u.uBuild.value = easeInOut(p.presence);
    u.uSize.value = sizeFor(p.r);
    u.uFade.value = p.fade;
  }

  // Bridges between every pair on the plate, including pairs that only pass
  // through this window. A resting window keeps its filaments, printed faint.
  const members = [self, ...peers.values()].filter((r) => r.ink >= 0 && (r === self || r.presence > 0.004));
  const seen = new Set();
  for (let i = 0; i < members.length; i++) {
    for (let j = i + 1; j < members.length; j++) {
      let a = members[i];
      let b = members[j];
      if (!isOlder(a, b)) [a, b] = [b, a];
      const k = `${a.id}|${b.id}`;
      seen.add(k);
      let br = bridges.get(k);
      const target = a.alive && b.alive && (a === self || a.presence > 0.6) && (b === self || b.presence > 0.6) ? 1 : 0;
      if (!br) {
        if (!target) continue;
        const mat = makeBridgeMaterial();
        br = { mat, points: addPoints(mat, bridgeGeometry), reach: 0, inks: '' };
        bridges.set(k, br);
      }
      br.target = target;
      br.reach = damp(br.reach, target, target ? 1.3 : 2.8, dt);
      const u = br.mat.uniforms;
      const inks = `${a.ink}|${b.ink}`;
      if (br.inks !== inks) {
        br.inks = inks;
        u.uPhase.value = bridgePhase(plate.order[a.ink], plate.order[b.ink]);
      }
      const ra = a === self ? self.r : a.r;
      const rb = b === self ? self.r : b.r;
      u.uA.value.set(a.cx, -a.cy, 0);
      u.uB.value.set(b.cx, -b.cy, 0);
      u.uRA.value = ra;
      u.uRB.value = rb;
      u.uInkA.value.set(...inkRGB(inkOf(a.ink)));
      u.uInkB.value.set(...inkRGB(inkOf(b.ink)));
      const reach = Math.min(0.56, br.reach * 0.56);
      u.uReachA.value = reach;
      u.uReachB.value = reach;
      u.uAlpha.value = Math.min(a === self ? 1 : a.fade, b === self ? 1 : b.fade);
      u.uSize.value = sizeFor((ra + rb) / 2) * 0.95;
    }
  }
  for (const [k, br] of bridges) {
    if (!seen.has(k)) {
      br.target = 0;
      br.reach = damp(br.reach, 0, 2.8, dt);
    }
    if (br.target === 0 && br.reach < 0.003) {
      scene.remove(br.points);
      releaseInk(br.mat);
      bridges.delete(k);
    }
  }

  // Feelers
  const alone = self.ink >= 0 && ![...peers.values()].some((p) => p.alive);
  for (const f of feelers) {
    f.reach = damp(f.reach, alone && build > 0.6 ? 1 : 0, alone ? 0.7 : 3, dt);
    f.points.visible = f.reach > 0.003 && self.ink >= 0;
    if (!f.points.visible) continue;
    const u = f.mat.uniforms;
    const L = self.r * 4.2;
    f.L = L;
    u.uA.value.set(self.cx, -self.cy, 0);
    u.uRA.value = self.r;
    u.uRB.value = self.r * 0.12;
    u.uInkA.value.set(...inkRGB(inkOf(self.ink)));
    u.uInkB.value.set(...inkRGB(inkOf(self.ink)));
    u.uReachB.value = 0;
    u.uSize.value = sizeFor(self.r) * 0.9;
  }
  const aimFeelers = (t) => {
    for (const f of feelers) {
      if (!f.points.visible) continue;
      const u = f.mat.uniforms;
      const ang = t * 0.010471975512 * 5 + f.offset + Math.sin(t * 0.010471975512 * 11 + f.offset) * 0.35;
      u.uB.value.set(self.cx + Math.cos(ang) * f.L, -self.cy + Math.sin(ang) * f.L, 0);
      u.uReachA.value = f.reach * (0.34 + 0.06 * Math.sin(t * 0.010471975512 * 17 + f.offset));
    }
  };

  // Render. While a looping clip is recorded, the last stretch is printed
  // twice: once at the current time, once S seconds earlier, cross-faded so
  // the clip ends on its own first frame.
  const loopW = loopWeight(now);
  shared.uWeight.value = 1 - loopW;
  aimFeelers(clock);
  renderer.autoClear = true;
  if (loopW < 1) renderer.render(scene, camera);
  if (loopW > 0) {
    const back = clock - recorder.seconds;
    shared.uTime.value = back;
    shared.uWeight.value = loopW;
    aimFeelers(back);
    paper.visible = loopW < 1 ? false : true;
    renderer.autoClear = loopW >= 1;
    renderer.render(scene, camera);
    paper.visible = true;
    renderer.autoClear = true;
    shared.uTime.value = clock;
    shared.uWeight.value = 1;
  }
}

function loopWeight(now) {
  if (!recorder.active || !recorder.loop || !recorder.start) return 0;
  const tau = (now - recorder.start) / 1000;
  const S = recorder.seconds;
  const F = recorder.fade;
  if (tau <= S - F) return 0;
  if (tau >= S) return 1;
  const x = (tau - (S - F)) / F;
  return x * x * (3 - 2 * x);
}

/* ------------------------------------------------------------------------ */
/* Start                                                                     */
/* ------------------------------------------------------------------------ */

async function start() {
  openLobby();
  const explicit = parsePlate(params.get('plate'));
  let n = explicit;
  if (n == null) n = await askLobby();
  if (n == null) n = randomPlate();
  plate.explicit = explicit != null;
  applyPlate(n);

  channelOk = openPlateChannel();
  started = true;
  tick(performance.now());
  if (channelOk) send('hello');
  // Give older windows a moment to answer before choosing an ink.
  setTimeout(() => {
    topologyChanged();
    document.body.classList.add('is-ready');
  }, channelOk ? 320 : 0);
  prevNow = performance.now();
  requestAnimationFrame(frame);
}

start();

/* ------------------------------------------------------------------------ */
/* Public handle                                                             */
/*   await entangled.record({ seconds: 10 })  -> Blob (mp4 or webm)           */
/* ------------------------------------------------------------------------ */

window.entangled = {
  record,
  get plate() { return plate.n; },
  get url() { return plateURL().href; },
  get print() { return print.night ? 'night' : 'day'; },
  setPrint: (mode) => setPrint(mode === 'night'),
  get metrics() { return { ...frameMetrics, rect: { ...self.rect } }; },
};
// Exposed for inspection in devtools.
window.__entangled = { self, peers, bridges, orbs, plate, frameMetrics, recorder };
