// The ink set. Each window prints in one ink. On day paper inks overprint by
// multiplying; on night paper (dark stock) lighter versions of the same inks
// are screened on, the way pale and opaque inks behave on black card.
// Values are sRGB 0-1 and are written to the framebuffer untouched.

const hex = (h) => [
  parseInt(h.slice(1, 3), 16) / 255,
  parseInt(h.slice(3, 5), 16) / 255,
  parseInt(h.slice(5, 7), 16) / 255,
];
const toHex = (rgb) => '#' + rgb.map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join('');

/* sRGB <-> OKLCH, enough to derive the night inks from the day inks. */
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function rgbToOklch([r, g, b]) {
  [r, g, b] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), Math.atan2(B, A)];
}

function oklchToRgb([L, C, H]) {
  const A = C * Math.cos(H);
  const B = C * Math.sin(H);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

// Pale, slightly chalky version of an ink: lifted to one lightness band,
// chroma eased off until it fits inside sRGB.
function nightInk(rgb) {
  const [L, C, H] = rgbToOklch(rgb);
  const L2 = 0.76 + (L - 0.6) * 0.18;
  let C2 = Math.min(C * 0.78, 0.15);
  let out;
  for (let i = 0; i < 24; i++) {
    out = oklchToRgb([L2, C2, H]);
    if (out.every((c) => c >= -0.001 && c <= 1.001)) break;
    C2 *= 0.92;
  }
  return out.map((c) => gam(Math.min(1, Math.max(0, c))));
}

export const INKS = [
  { name: 'Ultramarine', hex: '#2c5bd4', note: 146.83 },
  { name: 'Vermilion',   hex: '#ec4a2f', note: 220.0 },
  { name: 'Viridian',    hex: '#0e8a6a', note: 185.0 },
  { name: 'Marigold',    hex: '#f0b10a', note: 293.66 },
  { name: 'Rhodamine',   hex: '#e2408c', note: 246.94 },
  { name: 'Teal',        hex: '#138fa1', note: 329.63 },
  { name: 'Violet',      hex: '#6a4db0', note: 369.99 },
  { name: 'Tangerine',   hex: '#fb7a2c', note: 440.0 },
].map((ink, i) => {
  const rgb = hex(ink.hex);
  const night = nightInk(rgb);
  return {
    ...ink,
    index: i,
    rgb,
    night,
    nightHex: toHex(night),
    // Each ink drum sits a hair off register, as on a real duplicator.
    misreg: [Math.cos(i * 2.39996) * 1.1, Math.sin(i * 2.39996) * 1.1],
  };
});

// Day stock: warm uncoated cream. Night stock: warm charcoal card.
export const PAPER = { day: hex('#efe9dc'), night: hex('#1d1b19') };
