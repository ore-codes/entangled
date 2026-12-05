import * as THREE from 'three';
import { INKS, PAPER } from './inks.js';
import {
  orbVertex, orbFragment,
  bridgeVertex, bridgeFragment,
  paperVertex, paperFragment,
} from './shaders.js';
import { Voice } from './voice.js';

/* ------------------------------------------------------------------------ */
/* Shared space                                                              */
/* World units are screen pixels; world y is screen y flipped. Every window   */
/* renders the same desktop-sized scene through a camera cut to its own rect. */
/* ------------------------------------------------------------------------ */

const PERIOD_MS = 600_000;
const sharedClock = () => ((performance.timeOrigin + performance.now()) % PERIOD_MS) / 1000;
const CHANNEL = 'entangled:plate:v2';
const HEARTBEAT_MS = 900;
const TIMEOUT_MS = 3200;

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const $ = (id) => document.getElementById(id);

// Offset of the page viewport inside the browser frame. Estimated first,
// then measured exactly from the first pointer event.
const chrome = { x: null, y: null };
function viewRect() {
  const border = Math.max(0, (window.outerWidth - window.innerWidth) / 2);
  const cx = chrome.x ?? border;
  const cy = chrome.y ?? Math.max(0, window.outerHeight - window.innerHeight - border);
  return { x: window.screenX + cx, y: window.screenY + cy, w: window.innerWidth, h: window.innerHeight };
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
  ink: -1,
  rect: viewRect(),
  r: 0,
  alive: true,
  presence: 1,
  cx: 0, cy: 0,
};
self.r = orbRadius(self.rect);

const peers = new Map();
const pointer = { x: 0, y: 0, s: 0, target: 0, last: 0 };
let channel = null;
let lastSent = 0;
let lastSentKey = '';

const isOlder = (a, b) => (a.born === b.born ? a.id < b.id : a.born < b.born);

/* ------------------------------------------------------------------------ */
/* Renderer                                                                  */
/* ------------------------------------------------------------------------ */

const canvas = $('field');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
const dpr = Math.min(window.devicePixelRatio || 1, 2);
renderer.setPixelRatio(dpr);
renderer.setSize(window.innerWidth, window.innerHeight, false);

const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera(0, 1, 0, -1, 1, 4000);
camera.position.set(0, 0, 2000);

const multiply = {
  transparent: true,
  depthTest: false,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.DstColorFactor,
  blendDst: THREE.ZeroFactor,
};

const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const shared = {
  uTime: { value: 0 },
  uMotion: { value: reducedMotion.matches ? 0 : 1 },
  uDpr: { value: dpr },
  uPalette: { value: Array.from({ length: 8 }, () => v3(INKS[0].rgb)) },
  uPrevPalette: { value: Array.from({ length: 8 }, () => v3(INKS[0].rgb)) },
  uCount: { value: 1 },
  uPrevCount: { value: 1 },
  uPaletteMix: { value: 1 },
  uPointer: { value: new THREE.Vector3(-1e5, -1e5, 0) },
};

// Paper
const paperMat = new THREE.ShaderMaterial({
  vertexShader: paperVertex,
  fragmentShader: paperFragment,
  uniforms: { uPaper: { value: v3(PAPER) }, uView: { value: new THREE.Vector4() } },
  depthTest: false,
  depthWrite: false,
});
const paper = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), paperMat);
paper.renderOrder = -10;
paper.frustumCulled = false;
scene.add(paper);

// Orb geometry, shared by every orb in the scene.
function gauss() {
  return Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
}
function unit() {
  const z = Math.random() * 2 - 1;
  const a = Math.random() * Math.PI * 2;
  const s = Math.sqrt(1 - z * z);
  return [s * Math.cos(a), z, s * Math.sin(a)];
}
function buildOrbGeometry() {
  const NUCLEUS = 3000, RING = 2200, SHELL = 900, DUST = 380;
  const count = NUCLEUS + RING + SHELL + DUST;
  const RINGS = 17;
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count * 4);
  const layer = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let p, l;
    if (i < NUCLEUS) {
      const r = 0.42 * Math.pow(Math.random(), 0.8);
      p = unit().map((c) => c * r);
      l = 0;
    } else if (i < NUCLEUS + RING) {
      // Latitude lines, like the engraved meridians on an old globe plate.
      const k = i % RINGS;
      const latAng = -Math.PI / 2 + ((k + 0.5) / RINGS) * Math.PI;
      const a = Math.random() * Math.PI * 2;
      const r = 1 + gauss() * 0.01;
      p = [Math.cos(latAng) * Math.cos(a) * r, Math.sin(latAng) * r, Math.cos(latAng) * Math.sin(a) * r];
      l = 1;
    } else if (i < NUCLEUS + RING + SHELL) {
      const r = 0.55 + 0.45 * Math.pow(Math.random(), 0.7);
      p = unit().map((c) => c * r);
      l = 2;
    } else {
      const r = 1.12 + 0.75 * Math.pow(Math.random(), 2);
      p = unit().map((c) => c * r);
      l = 3;
    }
    pos.set(p, i * 3);
    seed.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
    layer[i] = l;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  g.setAttribute('aLayer', new THREE.BufferAttribute(layer, 1));
  return g;
}

function buildBridgeGeometry() {
  const STRAND = 1100, DUST = 500;
  const count = STRAND * 2 + DUST;
  const pos = new Float32Array(count * 3); // unused by the shader, required by three
  const t = new Float32Array(count);
  const strand = new Float32Array(count);
  const seed = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    t[i] = Math.random();
    strand[i] = i < STRAND ? 0 : i < STRAND * 2 ? 1 : 2;
    seed.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aT', new THREE.BufferAttribute(t, 1));
  g.setAttribute('aStrand', new THREE.BufferAttribute(strand, 1));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  return g;
}

const orbGeometry = buildOrbGeometry();
const bridgeGeometry = buildBridgeGeometry();

function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967295;
}

const orbs = new Map(); // id -> { points, mat, build }
function ensureOrb(rec) {
  let o = orbs.get(rec.id);
  if (o) return o;
  const h = hashString(rec.id);
  const mat = new THREE.ShaderMaterial({
    vertexShader: orbVertex,
    fragmentShader: orbFragment,
    uniforms: {
      ...shared,
      uSize: { value: 2.6 },
      uCenter: { value: new THREE.Vector3() },
      uRadius: { value: rec.r },
      uBuild: { value: 0 },
      uInk: { value: v3(INKS[Math.max(0, rec.ink)].rgb) },
      uTilt: { value: new THREE.Vector2(0.38 + h * 0.2, (h - 0.5) * 0.5) },
      uPhase: { value: h * Math.PI * 2 },
    },
    ...multiply,
  });
  const points = new THREE.Points(orbGeometry, mat);
  points.frustumCulled = false;
  scene.add(points);
  o = { points, mat };
  orbs.set(rec.id, o);
  return o;
}
function dropOrb(id) {
  const o = orbs.get(id);
  if (!o) return;
  scene.remove(o.points);
  o.mat.dispose();
  orbs.delete(id);
}

const bridges = new Map(); // key -> { points, mat, reach, a, b }
function makeBridgeMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader: bridgeVertex,
    fragmentShader: bridgeFragment,
    uniforms: {
      uTime: shared.uTime,
      uMotion: shared.uMotion,
      uDpr: shared.uDpr,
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
    },
    ...multiply,
  });
}
function addPoints(mat, geometry) {
  const points = new THREE.Points(geometry, mat);
  points.frustumCulled = false;
  scene.add(points);
  return points;
}

// Feelers: while alone, the orb reaches out for a partner that is not there.
const feelers = [0, 1].map((i) => {
  const mat = makeBridgeMaterial();
  mat.uniforms.uAlpha.value = 0.7;
  mat.uniforms.uBend.value = i ? -0.08 : 0.08;
  return { mat, points: addPoints(mat, bridgeGeometry), reach: 0, offset: i * Math.PI + 0.6 };
});

/* ------------------------------------------------------------------------ */
/* Messaging                                                                 */
/* ------------------------------------------------------------------------ */

function payload() {
  const p = pointer.s > 0.01 ? [Math.round(pointer.x), Math.round(pointer.y), +pointer.s.toFixed(2)] : null;
  return { id: self.id, born: self.born, ink: self.ink, rect: self.rect, r: self.r, p };
}
function send(type) {
  if (!channel) return;
  try {
    channel.postMessage({ type, ...payload() });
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
    p = { id: msg.id, presence: 0, cx: 0, cy: 0 };
    peers.set(msg.id, p);
  }
  p.born = msg.born;
  p.ink = msg.ink;
  p.rect = msg.rect;
  p.r = msg.r;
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
  if (joining) topologyChanged();
  else if (p.lastInk !== p.ink) topologyChanged();
  p.lastInk = p.ink;
}

function markGone(id) {
  const p = peers.get(id);
  if (p && p.alive) {
    p.alive = false;
    topologyChanged();
  }
}

function setupChannel() {
  if (!('BroadcastChannel' in window)) return false;
  channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = ({ data }) => {
    if (document.hidden || !data || data.id === self.id) return;
    if (data.type === 'hello') {
      upsertPeer(data);
      send('state');
    } else if (data.type === 'state') {
      upsertPeer(data);
    } else if (data.type === 'bye') {
      markGone(data.id);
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

function alivePlate() {
  const list = [self, ...[...peers.values()].filter((p) => p.alive)];
  return list.filter((r) => r.ink >= 0).sort((a, b) => (isOlder(a, b) ? -1 : 1));
}

function topologyChanged() {
  if (resolveInk()) send('state');
  const plate = alivePlate();
  const inks = plate.map((r) => r.ink);
  const key = inks.join(',');
  if (key !== paletteKey && inks.length) {
    const cur = shared.uPalette.value;
    shared.uPrevPalette.value.forEach((v, i) => v.copy(cur[i]));
    shared.uPrevCount.value = paletteKey ? shared.uCount.value : inks.length;
    inks.slice(0, 8).forEach((ink, i) => cur[i].set(...INKS[ink].rgb));
    shared.uCount.value = Math.min(8, inks.length);
    shared.uPaletteMix.value = paletteKey ? 0 : 1;
    if (!paletteKey) shared.uPrevPalette.value.forEach((v, i) => v.copy(cur[i]));
    paletteKey = key;
  }
  if (self.ink >= 0) {
    const o = orbs.get(self.id);
    if (o) o.mat.uniforms.uInk.value.set(...INKS[self.ink].rgb);
    voice.setNote(INKS[self.ink].note);
  }
  voice.setPartners(plate.length - 1);
  renderHud(plate);
}

/* ------------------------------------------------------------------------ */
/* HUD                                                                       */
/* ------------------------------------------------------------------------ */

const hud = {
  caption: $('caption'),
  inks: $('inks'),
  plateNo: $('plateNo'),
  plateTotal: $('plateTotal'),
  serial: $('serial'),
  reg: $('reg'),
  status: $('status'),
};
const pad = (n) => String(n).padStart(2, '0');
const listFmt = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });
let lastCaption = '';
let channelOk = true;

function swatch(ink) {
  return `<i class="swatch" style="--swatch:${INKS[ink].hex}" aria-hidden="true"></i>`;
}

function renderHud(plate) {
  hud.serial.textContent = self.id.slice(-4).toUpperCase();
  if (self.ink < 0) return;
  const me = INKS[self.ink];
  document.documentElement.style.setProperty('--ink-self', me.hex);

  const index = plate.findIndex((r) => r.id === self.id) + 1;
  const others = plate.filter((r) => r.id !== self.id);
  hud.plateNo.textContent = pad(index);
  hud.plateTotal.textContent = pad(plate.length);
  hud.status.textContent = others.length ? `Entangled · ${others.length}` : 'Unpaired';
  hud.status.dataset.state = others.length ? 'on' : 'off';

  let html;
  if (!channelOk) {
    html = `<span class="fig">Fig. ${index}</span> ${swatch(self.ink)}${me.name}, alone. This browser cannot share a plate between windows.`;
  } else if (others.length === 0) {
    html = `<span class="fig">Fig. ${index}</span> ${swatch(self.ink)}${me.name}, alone on the plate. Open another window and set it beside this one.`;
  } else {
    const names = others.map((r) => `${swatch(r.ink)}${INKS[r.ink].name.toLowerCase()}`);
    html = `<span class="fig">Fig. ${index}</span> ${swatch(self.ink)}${me.name}, entangled with ${listFmt.format(names)}.`;
  }
  if (html !== lastCaption) {
    lastCaption = html;
    hud.caption.classList.remove('is-in');
    void hud.caption.offsetWidth;
    hud.caption.innerHTML = html;
    hud.caption.classList.add('is-in');
  }

  hud.inks.innerHTML = plate
    .map((r) => `<li${r.id === self.id ? ' aria-current="true"' : ''}>${swatch(r.ink)}<span>${INKS[r.ink].name}</span></li>`)
    .join('');

  // Registration target: one ring per ink on the plate, each slightly off register.
  hud.reg.innerHTML = plate
    .map((r) => {
      const ink = INKS[r.ink];
      const [dx, dy] = ink.misreg;
      return `<g transform="translate(${(dx * 1.4).toFixed(2)} ${(dy * 1.4).toFixed(2)})" stroke="${ink.hex}">
        <circle cx="20" cy="20" r="8.5"/><circle cx="20" cy="20" r="3" fill="${ink.hex}" stroke="none"/>
        <path d="M20 1v38M1 20h38"/></g>`;
    })
    .join('');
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
  window.open(location.href, '_blank', `popup=yes,width=${w},height=${h},left=${Math.round(left)},top=${Math.round(top)}`);
}

const soundBtn = $('sound');
const notesBtn = $('notes');
function setSound(on) {
  voice.setEnabled(on);
  soundBtn.setAttribute('aria-pressed', String(on));
  soundBtn.querySelector('[data-label]').textContent = on ? 'on' : 'off';
}
function setNotes(on) {
  document.body.classList.toggle('notes-hidden', !on);
  notesBtn.setAttribute('aria-pressed', String(on));
}

$('open').addEventListener('click', openWindow);
soundBtn.addEventListener('click', () => setSound(!voice.enabled));
notesBtn.addEventListener('click', () => setNotes(document.body.classList.contains('notes-hidden')));
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.('input, textarea')) return;
  const k = e.key.toLowerCase();
  if (k === 'n') openWindow();
  else if (k === 'h') setNotes(document.body.classList.contains('notes-hidden'));
  else if (k === 's') setSound(!voice.enabled);
});

/* ------------------------------------------------------------------------ */
/* Pointer                                                                   */
/* ------------------------------------------------------------------------ */

window.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse' || e.pointerType === 'pen' || e.pointerType === 'touch') {
    const ox = e.screenX - e.clientX - window.screenX;
    const oy = e.screenY - e.clientY - window.screenY;
    if (Number.isFinite(ox) && Number.isFinite(oy) && Math.abs(ox) < 400 && Math.abs(oy) < 400) {
      chrome.x = ox;
      chrome.y = oy;
    }
  }
  pointer.x = self.rect.x + e.clientX;
  pointer.y = self.rect.y + e.clientY;
  pointer.target = 1;
  pointer.last = performance.now();
}, { passive: true });
document.documentElement.addEventListener('pointerleave', () => { pointer.target = 0; });

/* ------------------------------------------------------------------------ */
/* Lifecycle                                                                 */
/* ------------------------------------------------------------------------ */

function detangle() {
  send('bye');
  for (const p of peers.values()) p.alive = false;
  voice.suspend();
  topologyChanged();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) detangle();
  else {
    voice.resume();
    send('hello');
  }
});
window.addEventListener('pagehide', () => send('bye'));

reducedMotion.addEventListener?.('change', () => {
  document.body.classList.toggle('reduced', reducedMotion.matches);
});
document.body.classList.toggle('reduced', reducedMotion.matches);

/* ------------------------------------------------------------------------ */
/* Frame                                                                     */
/* ------------------------------------------------------------------------ */

let build = reducedMotion.matches ? 1 : 0;
let buildStarted = false;
let prevNow = performance.now();
let width = window.innerWidth;
let height = window.innerHeight;

const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - prevNow) / 1000);
  prevNow = now;

  // Viewport
  if (window.innerWidth !== width || window.innerHeight !== height) {
    width = window.innerWidth;
    height = window.innerHeight;
    renderer.setSize(width, height, false);
  }
  const rect = viewRect();
  self.rect = rect;
  self.r = orbRadius(rect);
  self.cx = rect.x + rect.w / 2;
  self.cy = rect.y + rect.h / 2;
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

  // Talk
  const key = `${rect.x},${rect.y},${rect.w},${rect.h},${self.ink},${pointer.s > 0.01 ? Math.round(pointer.x) + ':' + Math.round(pointer.y) : ''}`;
  if (!document.hidden && (now - lastSent > HEARTBEAT_MS || (key !== lastSentKey && now - lastSent > 30))) {
    lastSentKey = key;
    send('state');
  }

  // Peers
  for (const p of peers.values()) {
    if (p.alive && now - p.lastSeen > TIMEOUT_MS) markGone(p.id);
    const tx = p.rect.x + p.rect.w / 2;
    const ty = p.rect.y + p.rect.h / 2;
    p.cx = damp(p.cx, tx, 16, dt);
    p.cy = damp(p.cy, ty, 16, dt);
    p.presence = damp(p.presence, p.alive && p.ink >= 0 ? 1 : 0, p.alive ? 1.6 : 2.4, dt);
    if (!p.alive && p.presence < 0.004) {
      peers.delete(p.id);
      dropOrb(p.id);
    }
  }

  // Shared uniforms
  shared.uTime.value = sharedClock();
  shared.uMotion.value = damp(shared.uMotion.value, reducedMotion.matches ? 0 : 1, 3, dt);
  shared.uPaletteMix.value = Math.min(1, shared.uPaletteMix.value + dt / 1.8);

  let ptr = null;
  if (pointer.s > 0.01) ptr = [pointer.x, pointer.y, pointer.s];
  for (const p of peers.values()) {
    if (p.alive && p.pointer && now - p.pointerAt < 1500 && (!ptr || p.pointer[2] > ptr[2])) ptr = p.pointer;
  }
  const pv = shared.uPointer.value;
  if (ptr) pv.set(ptr[0], -ptr[1], damp(pv.z, reducedMotion.matches ? 0 : ptr[2], 8, dt));
  else pv.z = damp(pv.z, 0, 3, dt);

  // Self orb
  if (self.ink >= 0) {
    if (!buildStarted) buildStarted = true;
    build = Math.min(1, build + dt / 2.4);
    const o = ensureOrb(self);
    const u = o.mat.uniforms;
    u.uCenter.value.set(self.cx + INKS[self.ink].misreg[0], -self.cy + INKS[self.ink].misreg[1], 0);
    u.uRadius.value = self.r;
    u.uBuild.value = build;
    u.uSize.value = sizeFor(self.r);
  }

  // Peer orbs
  for (const p of peers.values()) {
    if (p.ink < 0 || p.presence < 0.004) continue;
    const o = ensureOrb(p);
    const u = o.mat.uniforms;
    const ink = INKS[p.ink];
    u.uInk.value.set(...ink.rgb);
    u.uCenter.value.set(p.cx + ink.misreg[0], -p.cy + ink.misreg[1], 0);
    u.uRadius.value = p.r;
    u.uBuild.value = easeInOut(p.presence);
    u.uSize.value = sizeFor(p.r);
  }

  // Bridges between every pair on the plate, including pairs that only pass
  // through this window.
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
        br = { mat, points: addPoints(mat, bridgeGeometry), reach: 0 };
        bridges.set(k, br);
      }
      br.target = target;
      br.reach = damp(br.reach, target, target ? 1.3 : 2.8, dt);
      const u = br.mat.uniforms;
      const ra = a === self ? self.r : a.r;
      const rb = b === self ? self.r : b.r;
      u.uA.value.set(a.cx, -a.cy, 0);
      u.uB.value.set(b.cx, -b.cy, 0);
      u.uRA.value = ra;
      u.uRB.value = rb;
      u.uInkA.value.set(...INKS[a.ink].rgb);
      u.uInkB.value.set(...INKS[b.ink].rgb);
      const reach = Math.min(0.56, br.reach * 0.56);
      u.uReachA.value = reach;
      u.uReachB.value = reach;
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
      br.mat.dispose();
      bridges.delete(k);
    }
  }

  // Feelers
  const alone = self.ink >= 0 && ![...peers.values()].some((p) => p.alive);
  const t = shared.uTime.value;
  for (const f of feelers) {
    f.reach = damp(f.reach, alone && build > 0.6 ? 1 : 0, alone ? 0.7 : 3, dt);
    f.points.visible = f.reach > 0.003 && self.ink >= 0;
    if (!f.points.visible) continue;
    const u = f.mat.uniforms;
    const ang = t * 0.010471975512 * 5 + f.offset + Math.sin(t * 0.010471975512 * 11 + f.offset) * 0.35;
    const L = self.r * 4.2;
    u.uA.value.set(self.cx, -self.cy, 0);
    u.uB.value.set(self.cx + Math.cos(ang) * L, -self.cy + Math.sin(ang) * L, 0);
    u.uRA.value = self.r;
    u.uRB.value = self.r * 0.12;
    u.uInkA.value.set(...INKS[self.ink].rgb);
    u.uInkB.value.set(...INKS[self.ink].rgb);
    u.uReachA.value = f.reach * (0.34 + 0.06 * Math.sin(t * 0.010471975512 * 17 + f.offset));
    u.uReachB.value = 0;
    u.uSize.value = sizeFor(self.r) * 0.9;
  }

  renderer.render(scene, camera);
}

const sizeFor = (r) => 2.1 + (r / 240) * 1.7;
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

/* ------------------------------------------------------------------------ */
/* Start                                                                     */
/* ------------------------------------------------------------------------ */

channelOk = setupChannel();
hud.serial.textContent = self.id.slice(-4).toUpperCase();
if (channelOk) send('hello');
// Give older windows a moment to answer before choosing an ink.
setTimeout(() => {
  topologyChanged();
  document.body.classList.add('is-ready');
}, channelOk ? 320 : 0);
requestAnimationFrame(frame);

// Exposed for inspection in devtools.
window.__entangled = { self, peers, bridges, orbs };
