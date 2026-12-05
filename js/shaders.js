// All motion lives on the GPU. Time is a clock shared by every window
// (wall-clock seconds, looped every 600 s) so a filament that crosses from one
// window into the next lines up on both sides. Frequencies are whole multiples
// of W = 2π / 600 so the loop has no visible seam.

const common = /* glsl */ `
  const float W = 0.010471975512;
  const float TAU = 6.283185307;
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
`;

// Printed dot: crisp-ish edge, a little tooth from the paper. On day paper
// the dot is multiplied onto whatever is below it (blend: dst * src). On night
// paper it is screened on (blend: src + dst * (1 - src)), so pale inks lift the
// dark stock without ever glowing past white.
const dotFragment = /* glsl */ `
  ${common}
  uniform float uNight;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vSeed;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float r = length(c);
    if (r > 0.5) discard;
    float edge = 1.0 - smoothstep(0.28, 0.5, r);
    float tooth = hash12(floor(gl_FragCoord.xy) + vSeed * 97.0);
    float a = clamp(vAlpha * edge * (0.72 + 0.28 * tooth), 0.0, 1.0);
    gl_FragColor = uNight > 0.5 ? vec4(vColor * a, 1.0) : vec4(mix(vec3(1.0), vColor, a), 1.0);
  }
`;

export const orbVertex = /* glsl */ `
  ${common}
  uniform float uTime;
  uniform float uMotion;
  uniform float uDpr;
  uniform float uSize;
  uniform vec3 uCenter;
  uniform float uRadius;
  uniform float uBuild;
  uniform vec3 uInk;
  uniform vec3 uPalette[8];
  uniform vec3 uPrevPalette[8];
  uniform float uCount;
  uniform float uPrevCount;
  uniform float uPaletteMix;
  uniform vec2 uTilt;
  uniform float uPhase;
  uniform vec3 uPointer;
  uniform float uNucleus;
  uniform float uFade;
  uniform float uWeight;
  uniform float uNight;

  attribute vec4 aSeed;
  attribute float aLayer;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vSeed;

  vec3 rotY(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }
  vec3 rotX(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z); }
  vec3 rotZ(vec3 p, float a) { float c = cos(a), s = sin(a); return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z); }

  int bandIndex(float band, float jitter, float count) {
    float b = band * count + (jitter - 0.5) * 0.9;
    return int(clamp(floor(b), 0.0, count - 1.0));
  }

  void main() {
    float t = uTime * uMotion;
    vec3 p = position;
    float len = max(length(p), 1e-4);
    float lat = abs(p.y / len);

    // Differential rotation: the nucleus turns against the shell, the shell's
    // equator outruns its poles, loose dust drifts slowest.
    float spin;
    if (aLayer < 0.5)      spin = -W * 8.0;
    else if (aLayer < 1.5) spin =  W * (12.0 + 9.0 * (1.0 - lat));
    else if (aLayer < 2.5) spin =  W * 10.0;
    else                   spin =  W * 4.0;
    p = rotY(p, t * spin + uPhase);

    float n = aSeed.x * TAU;
    vec3 wob = vec3(
      sin(p.y * 4.0 + t * W * 41.0 + n),
      sin(p.z * 4.0 + t * W * 33.0 + n * 1.3),
      sin(p.x * 4.0 + t * W * 37.0 + n * 0.7)
    );
    float amp = aLayer < 0.5 ? 0.03 : (aLayer < 1.5 ? 0.008 : (aLayer < 2.5 ? 0.02 : 0.06));
    p += wob * amp;
    p *= 1.0 + 0.02 * sin(t * W * 7.0 + uPhase);

    p = rotX(p, uTilt.x + 0.05 * sin(t * W * 3.0 + uPhase));
    p = rotZ(p, uTilt.y);

    // Build-up: dots fall onto the sheet from a loose cloud, inner ones last.
    float k = clamp(uBuild * 1.7 - aSeed.w * 0.7, 0.0, 1.0);
    float e = 1.0 - pow(1.0 - k, 4.0);
    vec3 from = p * (2.2 + aSeed.y * 2.0) + vec3(aSeed.z - 0.5, aSeed.x - 0.5, 0.0) * 0.8;
    p = mix(from, p, e);

    vec3 wp = uCenter + p * uRadius;

    // Observation disturbs the system: the pointer parts the dots.
    vec2 d = wp.xy - uPointer.xy;
    float dl = length(d) + 1e-3;
    float f = exp(-(dl * dl) / (2.0 * 120.0 * 120.0)) * uPointer.z;
    wp.xy += (d / dl) * f * 30.0 * (0.35 + aSeed.z);

    float depth = clamp(p.z * 0.5 + 0.5, 0.0, 1.0);

    vec3 col = uInk;
    float baseA;
    if (aLayer < 0.5) {
      // The nucleus is inked like a split fountain: every ink on the plate
      // gets its own latitude band, with a dithered seam into the next. It is
      // printed with darken / lighten rather than multiply / screen (see
      // main.js), so overlapping dots never compound into mud or glare; the
      // bands keep each ink readable as a colour of its own.
      float band = clamp(position.y / uNucleus * 0.5 + 0.5, 0.0, 1.0);
      int ni = bandIndex(band, aSeed.y, uCount);
      int pi = bandIndex(band, aSeed.y, uPrevCount);
      col = mix(uPrevPalette[pi], uPalette[ni], step(aSeed.z, uPaletteMix));
      // No compounding here, so the gradient is drawn by alpha, not by stacking.
      baseA = mix(1.0, 0.4, smoothstep(0.0, 1.0, length(position) / uNucleus));
    } else if (aLayer < 1.5) {
      baseA = 0.85;
    } else if (aLayer < 2.5) {
      baseA = 0.5;
    } else {
      baseA = 0.6;
    }

    vColor = col;
    vSeed = aSeed.x;
    vAlpha = baseA * (0.35 + 0.65 * depth) * e * uFade * uWeight;
    // Night: screened shell dots are eased off; the lightened core is lifted,
    // since under lighten a pale ink only shows as bright as its strongest dot.
    if (uNight > 0.5) vAlpha *= aLayer < 0.5 ? 1.45 : 0.9;
    float sz = uSize * (0.6 + 0.75 * depth) * (0.75 + 0.5 * aSeed.z);
    if (aLayer > 2.5) sz *= 0.85;
    gl_PointSize = sz * uDpr;
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }
`;

export const orbFragment = dotFragment;

export const bridgeVertex = /* glsl */ `
  ${common}
  uniform float uTime;
  uniform float uMotion;
  uniform float uDpr;
  uniform float uSize;
  uniform vec3 uA;
  uniform vec3 uB;
  uniform float uRA;
  uniform float uRB;
  uniform vec3 uInkA;
  uniform vec3 uInkB;
  uniform float uReachA;
  uniform float uReachB;
  uniform float uAlpha;
  uniform float uBend;
  uniform float uPhase;
  uniform float uWeight;
  uniform float uNight;

  attribute float aT;
  attribute float aStrand;
  attribute vec4 aSeed;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vSeed;

  void main() {
    float t0 = uTime * uMotion;
    bool strandB = aStrand > 0.5 && aStrand < 1.5;
    bool dust = aStrand > 1.5;

    // Strand A carries ink from A to B, strand B carries it back: an exchange.
    float dir = strandB ? -1.0 : 1.0;
    float flow = dust ? 0.02 : 0.05;
    float t = fract(aT + uPhase * 0.1591549 + dir * t0 * flow);

    vec2 A = uA.xy;
    vec2 B = uB.xy;
    vec2 ab = B - A;
    float L = max(length(ab), 1.0);
    vec2 u = ab / L;
    vec2 n = vec2(-u.y, u.x);
    vec2 P0 = A + u * uRA * 0.45;
    vec2 P2 = B - u * uRB * 0.45;
    vec2 C = 0.5 * (P0 + P2) + n * L * uBend;

    float it = 1.0 - t;
    vec2 pos = it * it * P0 + 2.0 * it * t * C + t * t * P2;
    vec2 tg = normalize(2.0 * it * (C - P0) + 2.0 * t * (P2 - C) + 1e-4);
    vec2 nn = vec2(-tg.y, tg.x);

    float R = mix(uRA, uRB, t);
    float pinch = pow(abs(2.0 * t - 1.0), 2.2);
    float w = R * (0.05 + 0.36 * pinch) + 3.0;

    float turns = max(1.5, floor(L / 150.0) + 0.5);
    float ang = t * turns * TAU - t0 * W * 48.0 + uPhase + (strandB ? 3.14159265 : 0.0);
    float lateral = cos(ang) * w;
    float zz = sin(ang) * w;
    float g1 = (aSeed.x + aSeed.y - 1.0);
    float g2 = (aSeed.z + aSeed.w - 1.0);
    float thick = w * 0.22 + 1.5;
    float depth = sin(ang) * 0.5 + 0.5;

    if (dust) {
      float da = aSeed.x * TAU + t0 * W * 6.0 * (aSeed.y > 0.5 ? 1.0 : -1.0);
      float dr = w * (1.1 + aSeed.y * 2.4) + 4.0;
      lateral = cos(da) * dr;
      zz = sin(da) * dr;
      thick = 0.0;
      depth = sin(da) * 0.5 + 0.5;
    }

    vec3 wp = vec3(pos + nn * (lateral + g1 * thick), zz + g2 * thick);

    float mA = 1.0 - smoothstep(uReachA - 0.05, uReachA, t);
    float mB = smoothstep(1.0 - uReachB, 1.0 - uReachB + 0.05, t);
    float m = max(mA, mB);
    float ends = smoothstep(0.0, 0.09, t) * smoothstep(1.0, 0.91, t);
    // Two windows stacked on top of each other have nothing to bridge.
    float apart = smoothstep(0.3, 0.9, length(uB.xy - uA.xy) / (uRA + uRB));

    vec3 col = strandB ? uInkB : uInkA;
    if (dust) col = aSeed.z > 0.5 ? uInkA : uInkB;

    float baseA = dust ? 0.45 : 0.75;
    vColor = col;
    vSeed = aSeed.w;
    vAlpha = baseA * (0.3 + 0.7 * depth) * m * ends * apart * uAlpha * uWeight * (uNight > 0.5 ? 0.85 : 1.0);
    gl_PointSize = uSize * (0.6 + 0.7 * depth) * (0.8 + 0.4 * aSeed.w) * uDpr;
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }
`;

export const bridgeFragment = dotFragment;

// The sheet. Its fibres are computed in shared screen space, so two
// overlapping windows show the same patch of paper: one sheet, many lenses.
export const paperVertex = /* glsl */ `
  varying vec2 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xy;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

export const paperFragment = /* glsl */ `
  ${common}
  uniform vec3 uPaper;
  uniform vec4 uView;
  uniform vec2 uSeed;
  uniform float uNight;
  varying vec2 vWorld;

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 s = f * f * (3.0 - 2.0 * f);
    float a = hash12(i);
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, s.x), mix(c, d, s.x), s.y);
  }

  void main() {
    // The plate seed moves the noise field, so every plate is cut from a
    // different part of the same roll of paper.
    vec2 p = vWorld + uSeed;
    float cloud = vnoise(p / 260.0) * 0.6 + vnoise(p / 90.0) * 0.4;
    float fibre = vnoise(vec2(p.x / 7.0 + p.y / 31.0, p.y / 140.0));
    float tooth = hash12(floor(p)) - 0.5;
    vec3 col;
    if (uNight > 0.5) {
      // Dark card: fibres catch the light rather than shade it.
      col = uPaper * (1.0 + 0.16 * cloud + 0.06 * fibre) + tooth * 0.012;
    } else {
      col = uPaper * (1.0 - 0.045 * cloud - 0.008 * fibre) + tooth * 0.018;
    }
    vec2 uv = (vWorld - uView.xy) / uView.zw;
    float v = length((uv - 0.5) * vec2(1.0, 0.85));
    col *= mix(1.0, uNight > 0.5 ? 0.86 : 0.93, smoothstep(0.35, 0.85, v));
    gl_FragColor = vec4(col, 1.0);
  }
`;
