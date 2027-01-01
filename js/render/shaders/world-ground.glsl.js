/**
 * GLSL for the ground of other worlds (render/world-ground.js; the shapes: geo/world-land.js).
 *
 * The ground is a map that goes round the eye as the picture does (geo/world-land.js LAY): the card draws it once from the land's laws (LAND, then
 * every crater over it), and then the Sun's light on it (MARCH) whenever the Sun has moved. A frame only looks both up. What is finer than the map is added as
 * it is looked at. Local metres everywhere: x east, y north, z up from one's feet; the planet's roundness is in the heights.
 */
import { FINITE_CHUNK } from './common.glsl.js';
import { MARS_SKY_CHUNK } from './mars.glsl.js';
import { VENUS_CHUNK } from './world-sky.glsl.js';
import { LAY, EYE_M, FAR_MOST } from '../../geo/world-land.js';

const f = (x) => (Number.isInteger(x) ? `${x}.0` : String(x));
/** The map's own way of counting: u turns from east through north, v the distance. */
const LAY_CHUNK = /* glsl */`
const float TURN = 6.28318531, EYE = ${f(EYE_M)};
// The mesh is three or four times as coarse as the map: what it takes its heights from is as smooth as it can follow, or every ledge would have teeth.
const float SMOOTH = 1.7;
float layV(float r) { return ${f(LAY.near)} * atan(r / EYE) + ${f(LAY.far)} * log(max(1.0 + r / ${f(LAY.b)}, 1.0)); }
// How much v changes over a metre there.
float layDv(float r) { return ${f(LAY.near)} * EYE / (EYE * EYE + r * r) + ${f(LAY.far)} / (r + ${f(LAY.b)}); }
vec2 layOf(vec2 p) { return vec2(dot(p, p) > 0.0 ? atan(p.y, p.x) / TURN : 0.0, layV(length(p))); }
`;
/** Smooth noise whose numbers come out the same on every card. */
const NOISE_CHUNK = /* glsl */`
uint hash2(ivec2 p, uint s) { uvec2 q = uvec2(p) * uvec2(1597334673u, 3812015801u); uint n = (q.x ^ q.y ^ (s * 2654435761u)) * 1597334673u; return n ^ (n >> 15u); }
float rnd(ivec2 p, uint s) { return float(hash2(p, s) >> 8u) * (1.0 / 16777216.0); }
vec2 rnd2(ivec2 p, uint s) { uint h = hash2(p, s) * 2246822519u; return vec2(h & 0xffffu, h >> 16u) * (1.0 / 65535.0); }
// Value (−1…1) and slope.
vec3 wave(vec2 x, uint s) {
    ivec2 i = ivec2(floor(x));
    vec2 f = x - vec2(i), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0), du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
    vec2 a = rnd2(i, s) * 2.0 - 1.0, b = rnd2(i + ivec2(1, 0), s) * 2.0 - 1.0, c = rnd2(i + ivec2(0, 1), s) * 2.0 - 1.0, d = rnd2(i + ivec2(1, 1), s) * 2.0 - 1.0;
    float va = dot(a, f), vb = dot(b, f - vec2(1.0, 0.0)), vc = dot(c, f - vec2(0.0, 1.0)), vd = dot(d, f - vec2(1.0, 1.0));
    return 1.4 * vec3(va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * (va - vb - vc + vd),
        a + u.x * (b - a) + u.y * (c - a) + u.x * u.y * (a - b - c + d) + du * (u.yx * (va - vb - vc + vd) + vec2(vb, vc) - va));
}
const mat2 SPIN = mat2(0.8, 0.6, -0.6, 0.8);
`;

/** Full-screen passes over a strip of the map. */
export const LAY_VERT = /* glsl */`
uniform vec2 uStrip;          // from u, how wide
varying vec2 vLay;
void main() {
    vLay = vec2(uStrip.x + uStrip.y * uv.x, uv.y);
    gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;
/** v → metres; only where the map is made. */
const UNLAY_CHUNK = /* glsl */`
float layR(float v) {
    float lo = 0.0, hi = 11.2;
    for (int i = 0; i < 26; i++) { float m = 0.5 * (lo + hi); if (layV(exp(m) - 1.0) < v) lo = m; else hi = m; }
    float r = exp(0.5 * (lo + hi)) - 1.0;
    return max(r - (layV(r) - v) / layDv(r), 0.0);
}
`;

/** Into how many programs the land of each WORLD is cut (LAND_FRAG, PART). */
export const LAND_PARTS = Object.freeze([2, 4, 3]);
/**
 * The land itself: height (m), its slopes, and what lies there (`A`: bare rock 1, sand −1; on airless worlds how bright).
 *
 * It is a sum, and each PART of it a program and a pass of its own, added to the last: 0 the far hills, 1 the soil, 2 bedrock or plates, 3 sand. In one
 * piece Direct3D's compiler took 4 s over Mars, which pastes every call in and unrolls every loop it can count; so, side by side, it takes 0.4 s.
 */
export const LAND_FRAG = /* glsl */`
precision highp float;
precision highp int;
varying vec2 vLay;
uniform vec2 uCell;           // the map's texel
uniform uint uSeed;
uniform int uThree;           // 3: how often a loop goes round that is not to be unrolled
uniform float uRound;         // the planet's radius (m)
uniform float uRough;
uniform vec4 uFar[${FAR_MOST}];   // x, y, half width toward one, across
uniform vec4 uFarB[${FAR_MOST}];  // turn, height, layered, ring radius
uniform int uFars;
uniform vec4 uMix;            // bare rock, sand, how dark that, the wind's way (rad)
${LAY_CHUNK}${NOISE_CHUNK}${UNLAY_CHUNK}
float gPx;                    // the texel here (m)
float gStuff;
float octaves(vec2 p, float lam, float least, float k, float pow_, uint s) {
    float h = 0.0;
    vec2 q = p;
    for (int i = 0; i < 20; i++) {
        float w = smoothstep(2.2 * gPx, 5.5 * gPx, lam);
        if (w <= 0.0 || lam < least) break;
        h += w * k * pow(max(lam, 1e-6), pow_) * wave(q / lam, s + uint(i)).x;
        lam *= 0.5;
        q = SPIN * q + 17.0;
    }
    return h;
}
// The nearest and second nearest of scattered points: distance to the edge between their cells, and a number of the cell.
vec3 cells(vec2 x, uint s) {
    ivec2 i = ivec2(floor(x));
    vec2 f = x - vec2(i), best = vec2(0.0);
    ivec2 at = ivec2(0);
    float d = 9.0;
    for (int b = -1; b <= 1; b++) for (int a = -1; a <= 1; a++) { ivec2 o = ivec2(a, b); vec2 r = vec2(o) + rnd2(i + o, s) * 0.86 + 0.07 - f; float e = dot(r, r); if (e < d) { d = e; best = r; at = o; } }
    float edge = 9.0;
    for (int b = -2; b <= 2; b++) for (int a = -2; a <= 2; a++) { ivec2 o = at + ivec2(a, b); vec2 r = vec2(o) + rnd2(i + o, s) * 0.86 + 0.07 - f; vec2 m = r - best; if (dot(m, m) > 1e-5) edge = min(edge, dot(0.5 * (r + best), normalize(m))); }
    return vec3(edge, rnd2(i + at, s + 9u));
}
float farLand(vec2 p) {
    float sum = 0.0;
    for (int i = 0; i < uFars; i++) {
        vec4 a = uFar[i], b = uFarB[i];
        vec2 d = p - a.xy;
        float q, wide = a.z;
        if (b.w > 0.0) q = (length(d) - b.w) / a.z;
        else { float c = cos(b.x), s = sin(b.x); q = length(vec2(d.x * c + d.y * s, d.y * c - d.x * s) / a.zw); wide = min(a.z, a.w); }
        if (abs(q) > 2.0) continue;
        // Worn outlines; spurs and valleys the deeper the steeper it is; beds of harder rock that stand out as steps.
        float n = octaves(p, wide * 1.2, wide * 0.012, 0.34 / wide, 1.0, uSeed + 31u + uint(i) * 7u);
        q = sqrt(max(q * q + 0.03, 0.03)) - 0.12 + n * (0.5 + 0.7 * b.z);
        float k = max(1.0 - q * q * 0.42, 0.0), slope_ = smoothstep(0.0, 0.5, q) * smoothstep(0.0, 0.25, k), cut = 0.0, a_ = 1.0, l = wide * 0.42;
        vec2 g = p + wide * 0.10 * vec2(wave(p / (wide * 0.3), uSeed + 75u).x, wave(p / (wide * 0.3), uSeed + 76u).x);
        for (int j = 0; j < 5; j++) { float w = smoothstep(1.6 * gPx, 3.6 * gPx, l); if (w <= 0.0) break; cut += a_ * w * (1.0 - min(abs(wave(g / l, uSeed + 77u + uint(j)).x) * 2.2, 1.0)); a_ *= 0.55; l *= 0.47; }
        float h = b.y * k * k * (1.0 - (0.07 + 0.20 * b.z) * slope_ * cut);
        if (b.z > 0.0) { float bed = b.y * mix(0.05, 0.085, b.z), t = h / max(bed, 1.0) + 0.5 * n, s = floor(t) + smoothstep(0.35, 0.92, fract(t)); h = mix(h, (s - 0.5 * n) * bed, 0.72 * b.z * smoothstep(0.0, 0.10, k)); }
        sum += max(h, 0.0);
    }
    return sum;
}
float land(vec2 p) {
    float h = 0.0;
    gStuff = 0.0;
#if PART == 0
    h = farLand(p) - dot(p, p) / (2.0 * uRound);
#elif WORLD == 0
    // The Moon, Mercury: gardened by impacts for four billion years, soft at every size.
    h = uRough * octaves(p, 1500.0, 0.0, 0.0078, 0.94, uSeed);
    float clod = octaves(p, 0.42, 0.0, 0.024, 1.0, uSeed + 90u), lump = wave(p / 0.9, uSeed + 95u).x;
    // (A coarse map holds only their largest, which alone would look like leather.)
    clod *= mix(0.4, 1.0, 1.0 - smoothstep(0.007, 0.022, gPx));
    h += uRough * clod * (0.55 + 0.75 * smoothstep(-0.5, 0.6, lump));
    gStuff = 0.10 * wave(p / 61.0, uSeed + 80u).x + 0.09 * wave(p / 7.3, uSeed + 81u).x + 0.06 * wave(p / 830.0, uSeed + 82u).x;
#elif WORLD == 1
    // Mars: a plain of soil, bedrock broken into plates that looks out of it, and sand the wind has put in ripples.
#if PART == 1
    h = uRough * octaves(p, 1100.0, 0.0, 0.0052, 0.95, uSeed) + 0.5 * uRough * octaves(p, 0.5, 0.0, 0.016, 1.0, uSeed + 90u);
#else
    float where = wave(p / 47.0, uSeed + 40u).x + 0.45 * wave(p / 13.0, uSeed + 41u).x + 0.20 * wave(p / 3.1, uSeed + 42u).x;
    float rock = smoothstep(0.02, 0.10, where + uMix.x * 1.5 - 0.72), sandy = smoothstep(-0.05, 0.25, -where * 0.8 + 0.5 * wave(p / 90.0, uSeed + 43u).x + uMix.y * 1.3 - 0.72) * (1.0 - rock);
#if PART == 2
    if (rock > 0.0 && gPx < 3.0) {
        // (Cracks open and closed again, plates sunk here and there; where one lies low the dust has it.)
        vec2 q = p + 0.55 * vec2(wave(p / 1.9, uSeed + 44u).x, wave(p / 1.9, uSeed + 45u).x) + 0.10 * vec2(wave(p / 0.33, uSeed + 56u).x, wave(p / 0.33, uSeed + 57u).x);
        vec3 c = cells(q / vec2(2.6, 1.5), uSeed + 46u), c2 = cells(q / 0.61 + 9.0, uSeed + 47u);
        float gap = 0.004 + 0.030 * smoothstep(-0.2, 0.6, wave(p / 1.1, uSeed + 58u).x), wide = max(0.020, 2.6 * gPx), plate = smoothstep(gap - 0.55 * (wide - 0.020), gap + 0.45 * wide + 0.011, c.x) * (1.0 - 0.45 * (1.0 - smoothstep(0.004, 0.010 + wide, c2.x)) * step(c.y, 0.55) * (1.0 - smoothstep(0.007, 0.016, gPx)));
        float top = 0.012 + 0.085 * c.y * c.y + 0.040 * dot(c.yz - 0.5, fract(q / vec2(2.6, 1.5)) - 0.5) + 0.014 * wave(p / 0.45, uSeed + 48u).x + 0.006 * wave(p / 0.13, uSeed + 49u).x + 0.0025 * wave(p / 0.05, uSeed + 59u).x;
        float soil = 0.030 + 0.045 * wave(p / 2.3, uSeed + 60u).x + 0.016 * wave(p / 0.7, uSeed + 61u).x, up = plate * top * 1.4 - soil;
        h = rock * max(up, 0.0);
        gStuff = rock * smoothstep(-0.002, 0.008 + 0.2 * gPx, up);
    }
#else
    if (sandy > 0.0) {
        vec2 w = vec2(cos(uMix.w), sin(uMix.w)), q = p + w * (1.6 * wave(p / 11.0, uSeed + 50u).x);
        float big = dot(q, w) / 2.7 + 0.9 * wave(p / 9.0, uSeed + 51u).x, t = fract(big), crest = t < 0.66 ? t / 0.66 : (1.0 - t) / 0.34;
        float patch_ = smoothstep(0.1, 0.55, wave(p / 31.0, uSeed + 52u).x + 0.25) * smoothstep(0.1, 0.45, 2.7 / max(gPx * 4.0, 1e-3));
        h = sandy * patch_ * 0.16 * crest * crest * (3.0 - 2.0 * crest);
        float l = 0.115, w2 = smoothstep(2.0 * gPx, 4.5 * gPx, l);
        if (w2 > 0.0) { float a = dot(p, w) / l + 1.4 * wave(p / 0.8, uSeed + 53u).x + 0.5 * wave(p / 0.27, uSeed + 54u).x, u = fract(a), c = u < 0.62 ? u / 0.62 : (1.0 - u) / 0.38; h += sandy * w2 * 0.0085 * c * (0.6 + 0.4 * wave(p / 1.9, uSeed + 55u).x); }
        gStuff = -sandy;
    }
#endif
#endif
#else
    // Venus: thin plates of basalt side by side, split along their beds, dark grit in the joints between them (Venera 9, 13, 14).
#if PART == 1
    h = uRough * octaves(p, 900.0, 0.4, 0.0050, 0.95, uSeed);
#else
    vec2 q = p + 0.16 * vec2(wave(p / 0.8, uSeed + 44u).x, wave(p / 0.8, uSeed + 45u).x) + 0.05 * vec2(wave(p / 0.21, uSeed + 46u).x, wave(p / 0.21, uSeed + 47u).x);
    float soil = 0.020 + 0.050 * wave(p / 3.3, uSeed + 41u).x + 0.030 * wave(p / 0.9, uSeed + 42u).x + octaves(p, 0.16, 0.0, 0.05, 1.0, uSeed + 43u);
    float plates = -1.0;
    for (int i = 0; i < 2; i++) {
        vec2 z = i == 0 ? q / vec2(1.25, 0.86) : SPIN * q / vec2(0.62, 0.52) + 5.0;
        vec3 c = cells(z, uSeed + 60u + uint(i));
        float e = c.x * (i == 0 ? 0.9 : 0.5), lift = (i == 0 ? 0.052 : 0.020) + (i == 0 ? 0.060 : 0.045) * (c.y - 0.5) + 0.05 * dot(c.yz - 0.5, fract(z) - 0.5);
        // Its edge: the beds lie back one behind the other, a finger thick each.
        float wide = max(0.016, 2.4 * gPx), edge = smoothstep(0.004 - 0.55 * (wide - 0.016), 0.012 + 0.45 * wide, e), back = smoothstep(0.03, 0.030 + wide, e + 0.02 * wave(p / 0.17, uSeed + 64u).x) * step(0.35, c.z);
        plates = max(plates, mix(-0.05, lift - 0.016 + 0.016 * back, edge));
    }
    plates += 0.0045 * wave(p / 0.23, uSeed + 70u).x + octaves(p, 0.07, 0.0, 0.035, 1.0, uSeed + 71u);
    gStuff = smoothstep(-0.004 - 0.12 * gPx, 0.006 + 0.12 * gPx, plates - soil);
    h = mix(soil, plates, gStuff);
#endif
#endif
    return h;
}
void main() {
    float r = layR(vLay.y), a = vLay.x * TURN, dr = uCell.y / layDv(r);
    vec2 d = vec2(cos(a), sin(a)), p = d * r;
    gPx = max(max(r * uCell.x * TURN, 0.55 * dr), 0.0006);
    float e = 0.7 * gPx, stuff = 0.0;
    vec3 h = vec3(0.0);                 // here, a little east, a little north
    for (int k = 0; k < uThree; k++) {
        float z = land(p + e * vec2(k == 1, k == 2));
        if (k == 0) { h.x = z; stuff = gStuff; } else if (k == 1) h.y = z; else h.z = z;
    }
    gl_FragColor = vec4(h.x, (h.yz - h.x) / e, stuff);
}
`;

/** One crater, laid over the land by adding to it: a quad as large as its blanket in the map's own way of counting. */
export const CRATER_VERT = /* glsl */`
attribute vec3 aAt;           // x, y, radius
attribute vec2 aHow;          // how fresh, a number of its own
uniform vec2 uStrip;
varying vec2 vLay;
flat varying vec3 vAt;
flat varying vec2 vHow;
${LAY_CHUNK}
void main() {
    float r = length(aAt.xy), R = aAt.z * 2.7, a = atan(aAt.y, aAt.x) / TURN, half_ = r > R * 1.001 ? asin(clamp(R / r, 0.0, 1.0)) / TURN : 0.5;
    vLay = vec2(a + position.x * half_, mix(layV(max(r - R, 0.0)), layV(r + R), position.y * 0.5 + 0.5));
    // (Round the seam: the copy that lies in this strip.)
    float mid = uStrip.x + 0.5 * uStrip.y;
    float u = vLay.x + floor(mid - a + 0.5);
    vAt = aAt;
    vHow = aHow;
    gl_Position = vec4((u - uStrip.x) / uStrip.y * 2.0 - 1.0, vLay.y * 2.0 - 1.0, 0.0, 1.0);
}
`;
export const CRATER_FRAG = /* glsl */`
precision highp float;
precision highp int;
varying vec2 vLay;
flat varying vec3 vAt;
flat varying vec2 vHow;
uniform vec2 uCell;
uniform float uBright;
${LAY_CHUNK}${NOISE_CHUNK}${UNLAY_CHUNK}
float bowl(vec2 p, out float blanket) {
    vec2 d = p - vAt.xy;
    float R = vAt.z, l = length(d), fresh = vHow.x;
    uint s = uint(vHow.y * 64.0);
    // Not quite round, its rim worn.
    vec2 q = d / R;
    float x = l / (R * (1.0 + 0.075 * wave(q * 1.3 + 9.0, s).x + 0.05 * wave(q * 3.4, s + 1u).x));
    float deep = R * 2.0 * mix(0.030, 0.185, fresh), rim = R * 2.0 * mix(0.010, 0.040, fresh), soft = mix(0.42, 0.10, fresh);
    float in_ = (deep + rim) * (x * x - 1.0) + rim, out_ = rim * pow(max(x, 0.5), -3.4);
    blanket = fresh * (1.0 - smoothstep(0.9, 2.5, x + 0.5 * wave(q * 2.2, s + 2u).x)) * 0.8;
    // (The two sides run into one another over the width of the worn crest.)
    float k = clamp(0.5 + 0.5 * (out_ - in_) / (soft * (deep + rim) + 1e-6), 0.0, 1.0);
    float h = mix(out_, in_, k) - soft * (deep + rim) * k * (1.0 - k);
    return h * (1.0 - smoothstep(1.7, 2.6, x));
}
void main() {
    float r = layR(vLay.y), a = vLay.x * TURN;
    vec2 p = vec2(cos(a), sin(a)) * r;
    float px = max(max(r * uCell.x * TURN, 0.55 * uCell.y / layDv(r)), 0.0006), seen = smoothstep(1.2 * px, 3.0 * px, vAt.z);
    if (seen <= 0.0 || length(p - vAt.xy) > 2.65 * vAt.z) discard;
    float e = 0.7 * px, b, c, h = bowl(p, b), hx = bowl(p + vec2(e, 0.0), c), hy = bowl(p + vec2(0.0, e), c);
    gl_FragColor = vec4(h, (hx - h) / e, (hy - h) / e, b * uBright) * seen;
}
`;

/**
 * Where the Sun falls: from every spot of the map along the way to it. How near the ground comes to that way, against how wide the Sun's disc is,
 * gives the half-shade. OPEN: how much of the sky each spot sees instead, once.
 */
export const MARCH_FRAG = /* glsl */`
precision highp float;
varying vec2 vLay;
uniform sampler2D uMap;
uniform vec2 uCell;
uniform vec3 uSun;
uniform float uSunR;          // the Sun's half width (rad)
uniform float uTop;           // the highest ground there is (m)
${LAY_CHUNK}${UNLAY_CHUNK}
float heightAt(vec2 p, float wide) {
    vec2 l = layOf(p);
    float r = length(p), lod = log2(max(wide * 0.35 / max(r * uCell.x * TURN, 1e-4), 1.0));
    return textureLod(uMap, l, min(lod, 6.0)).r;
}
void main() {
    float r = layR(vLay.y), a = vLay.x * TURN, px = max(r * uCell.x * TURN, 0.5 * uCell.y / layDv(r));
    vec2 p = vec2(cos(a), sin(a)) * r;
    vec4 here = textureLod(uMap, vLay, 0.0);
    float h = here.r;
#ifdef OPEN
    float open = 0.0;
    for (int k = 0; k < 8; k++) {
        float b = (float(k) + 0.5) * 0.785398, most = 0.0, t = px * 2.0;
        vec2 d = vec2(cos(b), sin(b));
        for (int i = 0; i < 7; i++) { most = max(most, (heightAt(p + d * t, t) - h) / t); t *= 2.1; }
        open += 1.0 - most / sqrt(max(1.0 + most * most, 1.0));
    }
    gl_FragColor = vec4(vec3(clamp(open / 8.0, 0.0, 1.0)), 1.0);
#else
    float flat_ = length(uSun.xy), tan_ = uSun.z / max(flat_, 1e-4), t = px * 1.3, least = 1.0, lift = 0.10 * px;
    vec2 d = uSun.xy / max(flat_, 1e-4);
    if (uSun.z < -uSunR * 1.2) least = 0.0;
    else for (int i = 0; i < STEPS; i++) {
        float way = h + lift + t * tan_, near = heightAt(p + d * t, t * 0.16);
        least = min(least, (way - near) / (t * 2.0 * uSunR) + 0.5);
        if (least <= 0.0 || way > uTop || t > 60000.0) break;
        t *= GROW;
    }
    gl_FragColor = vec4(vec3(clamp(least, 0.0, 1.0)), 1.0);
#endif
}
`;

/** Local metres → clip space: the view's rotation alone, a near plane of its own in the front of the depth range (as shaders/scenery.glsl.js PROJECT_CHUNK has it). */
const CLIP_CHUNK = /* glsl */`
uniform vec3 uEast;
uniform vec3 uNorth;
uniform vec3 uUp;
#ifdef CAST
uniform mat4 uCast;
uniform vec3 uCastS;
varying float vCastH;
vec4 clipOf(vec3 p) { vCastH = dot(p, uCastS) + 400.0; return uCast * vec4(p, 1.0); }
#else
vec4 clipOf(vec3 p) {
    vec3 q = p - vec3(0.0, 0.0, EYE);
    vec4 c = projectionMatrix * vec4(mat3(viewMatrix) * (uEast * q.x + uNorth * q.y + uUp * q.z), 1.0);
    const float N = 0.15, F = 160000.0;
    float zn = ((F + N) * c.w - 2.0 * F * N) / (F - N);
    return vec4(c.xy, 0.45 * zn - 0.55 * c.w, c.w);
}
#endif
`;

export const GROUND_VERT = /* glsl */`
attribute float aSector;
uniform sampler2D uMap;
uniform float uSectors;
varying vec3 vP;
varying vec2 vLay;
${LAY_CHUNK}${CLIP_CHUNK}
void main() {
    // (position.x: across the sector 0…1; y: the distance; z: its v.)
    vLay = vec2((aSector + position.x) / uSectors, position.z);
    float a = vLay.x * TURN;
    float h = textureLod(uMap, vLay, SMOOTH).r - textureLod(uMap, vec2(0.5, 0.0), SMOOTH).r * exp(-position.y * 0.5);
    vP = vec3(cos(a) * position.y, sin(a) * position.y, h);
    gl_Position = clipOf(vP);
}
`;

/** What falls on a surface and what of it comes back to the eye. */
const LIGHT_CHUNK = /* glsl */`
uniform vec3 uSun;            // local
uniform vec3 uKey;            // what throws the shadows: the Sun, or by night on the Moon the Earth (uByHome 1)
uniform float uByHome;
uniform vec3 uSunE;           // the Sun's light here, as the eye has got used to it
uniform vec3 uSkyE;           // the sky's from above, and from about the horizon
uniform vec3 uRimE;
uniform vec3 uHome;           // toward the Earth, and its light
uniform vec3 uHomeE;
uniform vec3 uFog;            // how much the air takes a metre
uniform float uPx;            // a pixel (rad)
#ifdef SHADOWS
uniform highp sampler2DShadow uCastMap;
uniform sampler2D uCastH;
uniform vec3 uCastX;
uniform vec3 uCastY;
uniform vec3 uCastS;
uniform vec4 uCastE;          // the squares' half widths (m)
uniform float uCastPx;        // texels a square
uniform float uSunR;
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float stoneShade(vec3 p, vec3 n) {
    vec2 q = vec2(dot(p, uCastX), dot(p, uCastY));
    float far = max(abs(q.x), abs(q.y));
    if (far > uCastE.w * 0.96) return 1.0;
    int i = far < uCastE.x * 0.94 ? 0 : far < uCastE.y * 0.94 ? 1 : far < uCastE.z * 0.94 ? 2 : 3;
    float E = uCastE[i], tx = 2.0 * E / uCastPx;
    vec2 at = (q / E * 0.25 + 0.25) + vec2(i & 1, i >> 1) * 0.5;
    float z = dot(p, uCastS) + tx * (0.8 + 1.2 * clamp(1.0 - dot(n, uCastS), 0.0, 1.0)), h = z + 400.0;
    // Who stands in the way, and how far off: that far the Sun's width has blurred the edge.
    float s = 0.5 / uCastPx, wide = 0.0, hit = 0.0, turn = ign(gl_FragCoord.xy) * 6.2831853;
    for (int k = 0; k < 6; k++) { float a = turn + float(k) * 2.39996, r = sqrt(max((float(k) + 0.5) / 6.0, 0.0)) * 3.0; float c = textureLod(uCastH, at + vec2(cos(a), sin(a)) * r * s, 0.0).r; if (c > h + tx) { wide += c - h; hit += 1.0; } }
    if (hit > 0.0) wide /= hit;
    float blur = clamp(wide * uSunR * 2.0 / tx, 0.75, 7.0) * s, lit = 0.0, ref = 0.5 - z / 800.0;
    for (int k = 0; k < SUN_TAPS; k++) { float a = turn + float(k) * 2.39996, r = sqrt(max((float(k) + 0.5) / float(SUN_TAPS), 0.0)); lit += textureGrad(uCastMap, vec3(at + vec2(cos(a), sin(a)) * r * blur, ref), vec2(0.0), vec2(0.0)); }
    return mix(lit / float(SUN_TAPS), 1.0, smoothstep(0.85, 0.96, far / uCastE.w));
}
#else
float stoneShade(vec3 p, vec3 n) { return 1.0; }
#endif
#if WORLD == 0
// Dust that throws light back where it came from: the Moon's own law as McEwen (1991) fitted it, between Lommel and Seeliger's for a full disc and Lambert's for a
// half one, and a glow about one's own shadow where every grain hides its own (the opposition surge: Hapke 1993, Helfenstein & Veverka 1987).
float dust(float m0, float m, float c) {
    if (m0 <= 0.0) return 0.0;
    float g = degrees(acos(clamp(c, -1.0, 1.0))), L = clamp(1.0 - g * (0.019 - g * (0.242e-3 - g * 1.46e-6)), 0.05, 1.0);
    float B = 1.0 / (1.0 + tan(min(radians(0.5 * g), 1.5)) / 0.055), p = mix(1.1, 0.72, smoothstep(0.0, 110.0, g));
    // (So rough a ground is never seen quite along itself: m has a floor.)
    return (L * 2.0 * m0 / (m0 + max(m, 0.10)) + (1.0 - L) * m0) * p * (1.0 + 0.55 * B);
}
vec3 lightOn(vec3 n, vec3 v, vec3 tone, float lit, float open) {
    float m = dot(n, v);
    vec3 c = uSunE * (dust(dot(n, uSun), m, dot(uSun, v)) * mix(lit, 0.0, uByHome));
    // By night the Earth stands for the Sun; into the shade falls what the ground about it throws on.
    c += uHomeE * (dust(dot(n, uHome), m, dot(uHome, v)) * mix(1.0, lit, uByHome)) + uSkyE * (0.35 + 0.65 * open) * (0.75 + 0.25 * n.z);
    return c * tone;
}
#else
vec3 lightOn(vec3 n, vec3 v, vec3 tone, float lit, float open) {
    float up = 0.5 + 0.5 * n.z, m0 = max(dot(n, uSun), 0.0), c = dot(uSun, v);
    // (Rough ground: flatter than Lambert, a little brighter with the Sun behind one.)
    return tone * (uSunE * (m0 * lit * (0.92 + 0.16 * max(c, 0.0))) + mix(uRimE, uSkyE, up) * open * (0.55 + 0.45 * open) + uHomeE * max(dot(n, uHome), 0.0));
}
#endif
#if WORLD == 1
${MARS_SKY_CHUNK}
#elif WORLD == 2
${VENUS_CHUNK}
#endif
// The air between: it takes some of what comes and gives of its own, which is the sky's about the horizon.
vec3 throughAir(vec3 c, vec3 p) {
#if WORLD > 0
    vec3 e = p - vec3(0.0, 0.0, EYE);
    float r = length(e);
    vec3 T = exp(-uFog * r);
    e /= max(r, 1e-3);
    #if WORLD == 1
    c = mix(marsSky(normalize(uEast * e.x + uNorth * e.y + uUp * max(e.z, 0.004))), c, T);
    #else
    c = mix(venusSky(vec3(e.xy, max(e.z, 0.0))), c, T);
    #endif
#endif
    return c;
}
`;

/**
 * Finer than the map: what one sees of the grain underfoot and of far slopes. Gives slopes, and the grain's height. Crumbs: little lumps on the ground, each with the light on
 * one side and its own small shadow on the other.
 */
const GRAIN_CHUNK = /* glsl */`
// Slopes of the lump one is on (xy), how high it is there (z, of the cell); w: 1 on a lump.
vec4 lump(vec2 x, float share, uint s) {
    ivec2 i = ivec2(floor(x));
    vec2 f = x - vec2(i);
    vec4 best = vec4(0.0);
    for (int b = -1; b <= 1; b++) for (int a = -1; a <= 1; a++) {
        ivec2 o = ivec2(a, b);
        uint h = hash2(i + o, s);
        float k = float(h & 1023u) / 1023.0;
        if (k > share) continue;
        vec2 c = vec2(o) + vec2(float((h >> 10u) & 1023u), float((h >> 20u) & 1023u)) / 1023.0 - f;
        // (Few are large; each is drawn out some way, and sits half in the dust.)
        float big = fract(k * 57.0), way = k * 191.0, R = 0.10 + 0.38 * big * big * big;
        vec2 t = vec2(cos(way), sin(way));
        float l = dot(c, t) * (0.9 * fract(k * 23.0)), d2 = (dot(c, c) + 2.0 * l * l) / (R * R), e = 1.0 - d2, H = R * (0.30 + 0.30 * fract(k * 91.0));
        if (d2 < 1.0 && H * e > best.z) best = vec4((c + 2.0 * l * t) * (2.0 * H / (R * R)) * smoothstep(0.0, 0.35, e), H * e, smoothstep(0.0, 0.5, e));
    }
    return best;
}
// The same with its shadow: how much of the Sun is left there (z).
vec4 crumbs(vec2 p, float lam, float share, float foot, uint s) {
    float w = 1.0 - smoothstep(0.10, 0.34, foot / lam);
    if (w <= 0.0) return vec4(0.0, 0.0, 1.0, 0.0);
    vec2 x = p / lam;
    x += 0.11 * vec2(sin(x.y * 5.1 + 1.7 * sin(x.x * 3.3)), sin(x.x * 4.7 + 1.9 * sin(x.y * 3.9)));
    vec4 here = lump(x, share, s);
    float flat_ = length(uKey.xy), lit = 1.0;
#if GRAINS > 3
    if (uKey.z > 0.0) for (int i = 0; i < 2; i++) {
        float t = i == 0 ? 0.13 : 0.34;
        lit = min(lit, 1.0 - smoothstep(0.0, 0.04, lump(x + uKey.xy / max(flat_, 1e-3) * t, share, s).z - here.z - t * uKey.z / max(flat_, 1e-3)));
    }
#endif
    return vec4(here.xy * w, mix(1.0, lit, w), here.w * w);
}
vec3 finer(vec2 p, float cell, float foot, float steep, uint s) {
    vec3 sum = vec3(0.0);
    float k0 = floor(log2(max(cell * 3.6, 1e-6)));
    for (int i = 0; i < GRAINS; i++) {
        float lam = exp2(k0 - float(i)), w = (1.0 - smoothstep(1.6 * cell, 3.6 * cell, lam)) * smoothstep(1.6 * foot, 3.6 * foot, lam);
        if (lam < 1.6 * foot) break;
        if (w > 0.0) { vec3 n = wave(p / lam + 31.0 * float(i), s + uint(int(k0) - i + 64)); sum += w * steep * vec3(n.x, n.yz * 0.62); }
    }
    return sum;
}
`;

export const GROUND_FRAG = /* glsl */`
precision highp float;
precision highp int;
precision highp sampler2DShadow;
varying vec3 vP;
varying vec2 vLay;
uniform sampler2D uMap;
uniform sampler2D uLit;
uniform sampler2D uOpen;
uniform vec2 uCell;
uniform uint uSeed;
uniform vec3 uTone;           // what it is made of: dust or soil; bare rock; sand
uniform vec3 uRock;
uniform vec3 uSand;
uniform float uShow;
uniform vec3 uUp;
uniform vec3 uEast;
uniform vec3 uNorth;
${FINITE_CHUNK}${LAY_CHUNK}${NOISE_CHUNK}${LIGHT_CHUNK}${GRAIN_CHUNK}
void main() {
    vec4 m = texture2D(uMap, vLay);
    vec3 e = vP - vec3(0.0, 0.0, EYE);
    float r = length(e), flat_ = length(vP.xy);
    e /= r;
    vec3 n = normalize(vec3(-m.yz, 1.0));
    float cell = max(flat_ * uCell.x * TURN, 0.55 * uCell.y / layDv(flat_)), foot = r * uPx / max(-dot(e, n), 0.10);
    float lit = texture2D(uLit, vLay).r, open = texture2D(uOpen, vLay).r;
    vec3 tone;
#if WORLD == 0
    vec3 g = finer(vP.xy, cell, foot, mix(0.20, 0.10, smoothstep(3.0, 600.0, r)), uSeed);
    float swarm = wave(vP.xy / 0.43, 3u).x + 0.5 * wave(vP.xy / 1.7, 4u).x;
    vec4 k1 = crumbs(vP.xy, 0.052, 0.34 + 0.40 * swarm, foot, 21u), k2 = crumbs(vP.xy * SPIN + 3.7, 0.019, 0.55 + 0.35 * swarm, foot, 22u), k3 = crumbs(vP.xy + 9.1, 0.0078, 0.7, foot, 23u);
    n = normalize(vec3(-m.yz - g.yz - k1.xy - k2.xy - 0.8 * k3.xy, 1.0));
    lit *= k1.z * k2.z * k3.z;
    tone = uTone * (1.0 + m.a + 0.10 * g.x + 0.06 * k1.w + 0.05 * k2.w);
#elif WORLD == 1
    float rock = clamp(m.a, 0.0, 1.0), sandy = clamp(-m.a, 0.0, 1.0);
    vec3 g = finer(vP.xy, cell, foot, mix(mix(0.30, 0.16, sandy), 0.20, rock) * mix(1.0, 0.7, smoothstep(30.0, 900.0, r)), uSeed);
    n = normalize(vec3(-m.yz - g.yz, 1.0));
    // Dust settles on what lies flat; far hills show their beds.
    float far_ = smoothstep(500.0, 2500.0, r), beds = far_ * (wave(vec2(vP.z / 41.0 + 0.5 * wave(vP.xy / 1900.0, 5u).x, 3.0), 6u).x + 0.7 * wave(vec2(vP.z / 15.0 + 0.5 * wave(vP.xy / 1300.0, 9u).x, 9.0), 10u).x);
    tone = mix(mix(uTone, uSand, sandy * 0.85), mix(uRock, uTone, 0.35 + 0.35 * smoothstep(0.90, 1.0, n.z)), rock);
    vec4 k1 = crumbs(vP.xy, 0.046, 0.16 + 0.30 * wave(vP.xy / 0.9, 3u).x, foot, 21u), k2 = crumbs(vP.xy * SPIN + 3.7, 0.017, 0.30 - 0.25 * sandy, foot, 22u);
    n = normalize(vec3(-m.yz - g.yz - k1.xy - 0.8 * k2.xy, 1.0));
    lit *= k1.z * k2.z;
    // (Steep slopes shed their dust: the beds of the far hills stand out dark and light.)
    tone = mix(tone, uRock * 1.5, 0.75 * far_ * smoothstep(0.03, 0.16, 1.0 - normalize(vec3(-m.yz, 1.0)).z));
    tone = mix(tone, uRock * (0.8 + 0.5 * fract(k1.z * 7.0)), 0.6 * max(k1.w, k2.w));
    tone *= 1.0 + 0.10 * wave(vP.xy / 17.0, 7u).x + 0.10 * wave(vP.xy / 210.0, 8u).x + 0.30 * g.x + 0.20 * beds;
#else
    float rock = clamp(m.a, 0.0, 1.0);
    vec3 g = finer(vP.xy, cell, foot, mix(0.42, 0.17, rock), uSeed);
    n = normalize(vec3(-m.yz - g.yz, 1.0));
    vec4 k1 = crumbs(vP.xy, 0.060, 0.55 - 0.42 * rock + 0.25 * wave(vP.xy / 0.7, 3u).x, foot, 21u), k2 = crumbs(vP.xy * SPIN + 3.7, 0.022, 0.75 - 0.60 * rock, foot, 22u);
    n = normalize(vec3(-m.yz - g.yz - k1.xy - 0.8 * k2.xy, 1.0));
    tone = mix(uTone * (1.0 + 0.9 * g.x), uRock * (1.0 + 0.30 * g.x + 0.13 * wave(vP.xy / 0.6, 7u).x + 0.16 * wave(vP.xy / 2.1, 8u).x + 0.10 * wave(vP.xy / 0.11, 9u).x), rock);
    tone = mix(tone, uRock * 0.82, (1.0 - rock) * max(k1.w, 0.8 * k2.w));
    open *= mix(1.0, smoothstep(-0.05, 0.30, n.z), 0.6);
#endif
    lit *= lit > 0.0 ? stoneShade(vP, n) : 1.0;
    vec3 c = throughAir(lightOn(n, -e, tone, lit, open), vP);
    gl_FragColor = vec4(pcFinite(c * uShow), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

export const STONE_VERT = /* glsl */`
attribute vec4 aAt;           // x, y, width, turn
attribute vec3 aHow;          // how deep it sits, its tone, how far it leans
uniform sampler2D uMap;
uniform sampler2D uLit;
varying vec3 vP;
varying vec3 vN;
varying vec3 vQ;              // on the stone itself (widths)
flat varying vec3 vOwn;       // its width, its tone, a number of its own
varying vec2 vGround;         // how high over the ground (widths), how much Sun there is at its foot
${LAY_CHUNK}${CLIP_CHUNK}
void main() {
    vec4 m = textureLod(uMap, layOf(aAt.xy), SMOOTH);
    float h = m.r - textureLod(uMap, vec2(0.5, 0.0), SMOOTH).r * exp(-length(aAt.xy) * 0.5), c = cos(aAt.w), s = sin(aAt.w), cl = cos(aHow.z), sl = sin(aHow.z);
    vec3 q = position, n = normal;
    q = vec3(q.x * cl + q.z * sl, q.y, q.z * cl - q.x * sl);
    n = vec3(n.x * cl + n.z * sl, n.y, n.z * cl - n.x * sl);
    q = vec3(q.x * c - q.y * s, q.x * s + q.y * c, q.z);
    vN = vec3(n.x * c - n.y * s, n.x * s + n.y * c, n.z);
    vQ = position;
    float lift = FLAT * (0.5 - aHow.x);
    vGround = vec2(q.z + lift, textureLod(uLit, layOf(aAt.xy), 1.0).r);
    vOwn = vec3(aAt.z, aHow.y, fract(aAt.w * 7.31) * 50.0);
    vP = vec3(aAt.xy, h) + aAt.z * (q + vec3(0.0, 0.0, lift)) + vec3(0.0, 0.0, dot(m.yz, q.xy) * aAt.z * 0.8);
    gl_Position = clipOf(vP);
}
`;
export const STONE_FRAG = /* glsl */`
precision highp float;
precision highp int;
precision highp sampler2DShadow;
varying vec3 vP;
varying vec3 vN;
varying vec3 vQ;
flat varying vec3 vOwn;
varying vec2 vGround;
uniform vec3 uTone;
uniform vec3 uRock;
uniform float uShow;
uniform vec3 uUp;
uniform vec3 uEast;
uniform vec3 uNorth;
uniform vec4 uSkin;           // how much dust lies on top, how pitted, how layered, how much the tones differ
${FINITE_CHUNK}${LAY_CHUNK}${NOISE_CHUNK}${LIGHT_CHUNK}
// Noise in space on the stone's skin: two planes through it, blended by where the surface looks.
vec3 skin(vec3 q, vec3 n, float k, uint s) {
    vec3 a = wave(q.xy * k + vOwn.z, s), b = wave(q.yz * k + vOwn.z, s + 1u), c = wave(q.zx * k + vOwn.z, s + 2u), w = n * n;
    return vec3(a.yz * w.z, 0.0) + vec3(0.0, b.yz * w.x) + vec3(c.z * w.y, 0.0, c.y * w.y);
}
void main() {
    vec3 e = vP - vec3(0.0, 0.0, EYE);
    float r = length(e), foot = r * uPx / vOwn.x;
    e /= r;
    vec3 n = normalize(vN), q = vQ;
    float shade = 0.0;
#if GRAINS > 2
    float k = 5.0;
    for (int i = 0; i < GRAINS; i++) {
        float w = 1.0 - smoothstep(0.18, 0.45, foot * k);
        if (w <= 0.0) break;
        n -= w * 0.115 * skin(q * vec3(1.0, 1.0, 1.0 + 1.6 * uSkin.z), n, k, 11u + uint(i) * 3u);
        shade += w * 0.10 * wave(q.xy * k + q.z * k * 0.7 + vOwn.z, 40u + uint(i)).x;
        k *= 2.3;
    }
    n = normalize(n);
#endif
    float top = smoothstep(0.55, 0.95, n.z) * uSkin.x, low = 1.0 - smoothstep(0.0, 0.16, vGround.x);
    vec3 tone = mix(uRock * (1.0 + uSkin.w * vOwn.y + shade), uTone, clamp(top + 0.55 * low * uSkin.x, 0.0, 1.0));
    float lit = vGround.y > 0.0 ? min(vGround.y * 1.4, 1.0) * stoneShade(vP, normalize(vN)) : 0.0;
    vec3 c = throughAir(lightOn(n, -e, tone, lit, mix(0.35, 1.0, smoothstep(-0.02, 0.35, vGround.x))), vP);
    gl_FragColor = vec4(pcFinite(c * uShow), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;
export const CAST_FRAG = /* glsl */`
varying float vCastH;
void main() {
    gl_FragColor = vec4(vCastH, 0.0, 0.0, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;
/** The dark close round a stone's foot, where it keeps the sky off: drawn over the ground, multiplied with it. */
export const FOOT_VERT = /* glsl */`
attribute vec4 aAt;
uniform sampler2D uMap;
varying vec2 vUv;
varying float vFar;
${LAY_CHUNK}${CLIP_CHUNK}
void main() {
    vec2 p = aAt.xy + position.xy * aAt.z * 0.95, l = layOf(p);
    vUv = position.xy;
    vFar = length(aAt.xy) / aAt.z;
    float h = textureLod(uMap, l, SMOOTH).r - textureLod(uMap, vec2(0.5, 0.0), SMOOTH).r * exp(-length(p) * 0.5);
    gl_Position = clipOf(vec3(p, h + 0.004 + 0.0006 * length(p)));
}
`;
export const FOOT_FRAG = /* glsl */`
varying vec2 vUv;
varying float vFar;
uniform float uFoot;
void main() {
    float d = length(vUv), k = 1.0 - smoothstep(0.35, 1.0, d);
    gl_FragColor = vec4(vec3(1.0 - uFoot * k * k * (1.0 - smoothstep(60.0, 150.0, vFar))), 1.0);
}
`;
