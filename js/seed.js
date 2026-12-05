// Plate seeds. Everything random on the sheet (orb shapes, dust, filament
// phase, paper fibres, ink order) is drawn from one integer, so ?plate=0427
// prints the same composition every time.

export const PLATE_MAX = 99_999_999;

export function parsePlate(value) {
  if (value == null || value === '') return null;
  if (!/^\d{1,8}$/.test(String(value).trim())) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 && n <= PLATE_MAX ? n : null;
}

export function randomPlate() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return 1 + (a[0] % 9999);
}

export const formatPlate = (n) => String(n).padStart(4, '0');

// Small, fast, good enough for art: mulberry32.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Derive an independent stream for one purpose: rngFor(plate, 'orb', 3).
export function rngFor(plate, ...keys) {
  let h = 2166136261 ^ plate;
  for (const k of keys.join('|')) h = Math.imul(h ^ k.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  return rng(h ^ (h >>> 15));
}

// Fisher-Yates with a seeded stream.
export function shuffled(list, random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
