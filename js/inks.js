// The ink set. Each window prints in one ink; inks overprint (multiply) where
// they meet, so a shared nucleus literally mixes the colours of its partners.
// Values are sRGB 0-1 and are written to the framebuffer untouched.

const hex = (h) => [
  parseInt(h.slice(1, 3), 16) / 255,
  parseInt(h.slice(3, 5), 16) / 255,
  parseInt(h.slice(5, 7), 16) / 255,
];

export const INKS = [
  { name: 'Ultramarine', hex: '#2c5bd4', note: 146.83 },
  { name: 'Vermilion',   hex: '#ec4a2f', note: 220.0 },
  { name: 'Viridian',    hex: '#0e8a6a', note: 185.0 },
  { name: 'Marigold',    hex: '#f0b10a', note: 293.66 },
  { name: 'Rhodamine',   hex: '#e2408c', note: 246.94 },
  { name: 'Teal',        hex: '#138fa1', note: 329.63 },
  { name: 'Violet',      hex: '#6a4db0', note: 369.99 },
  { name: 'Tangerine',   hex: '#fb7a2c', note: 440.0 },
].map((ink, i) => ({
  ...ink,
  index: i,
  rgb: hex(ink.hex),
  // Each ink drum sits a hair off register, as on a real duplicator.
  misreg: [Math.cos(i * 2.39996) * 1.1, Math.sin(i * 2.39996) * 1.1],
}));

export const PAPER = hex('#efe9dc');
