/**
 * The aurora from the ground (render/aurora-sky.js; docs/ASTRONOMY.md "Aurora from the ground"). Three passes:
 *  - FOOT: the curtains from above, out to 1900 km: how far each point of the 110 km shell is from the oval's three arcs and
 *    along them, and how bright they are. The arcs are the globe's (aurora.glsl.js), with folds too fine for space added.
 *  - SKY: a ray climbs from 95 to 330 km; carried down along the magnetic field, its way is a line across that map. Between
 *    two steps the distance to a curtain runs evenly, so what the ray gathers in it has a closed form: a sheet two
 *    kilometres thin costs no more steps than a broad glow and never flickers.
 *  - DOME: that sky, added to the night behind the stars.
 * In the place's own axes (east, north, up); kilometres, but heights in Earth radii.
 */
import { COMMON } from './common.glsl.js';
import { AURORA_CHUNK } from './aurora.glsl.js';
import { SKYGLOW_CHUNK } from './skyglow.glsl.js';
import { INFINITY_VERT_CHUNK } from './sky.glsl.js';

/** The foot map: distances up to REACH (as the sine of an angle at the Earth's centre), finest about the place. */
const FOOT_CHUNK = /* glsl */`
const float REACH = 0.30, NEAR = 0.0235, FULL = 1.0 + NEAR / REACH;
const float KM = 6371.0;
`;

export const PASS_VERT = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/** Left half: signed distance (km) from the three arcs, distance along them (km); right half: their strength, the diffuse glow. */
export const FOOT_FRAG = /* glsl */`
uniform vec3 uSunL;       // the Sun
uniform vec4 uHere;       // the place's turn of magnetic time from midnight, km to a turn there, how wild the curtains are, seconds of life
varying vec2 vUv;
${COMMON}
${AURORA_CHUNK}
${FOOT_CHUNK}
// Two smooth noises (−0.5…0.5), n cells to a turn along the oval.
vec2 wob(float x, float y, float n, float seed) {
    vec2 p = vec2(fract(x) * n, y), i = floor(p), f = p - i;
    f = f * f * (3.0 - 2.0 * f);
    float x1 = mod(i.x + 1.0, n);
    float a = hash12(i + seed), b = hash12(vec2(x1, i.y) + seed), c = hash12(vec2(i.x, i.y + 1.0) + seed), d = hash12(vec2(x1, i.y + 1.0) + seed);
    return mix(mix(vec2(a, fract(a * 57.0)), vec2(b, fract(b * 57.0)), f.x), mix(vec2(c, fract(c * 57.0)), vec2(d, fract(d * 57.0)), f.x), f.y) - 0.5;
}
void main() {
    float side = step(0.5, vUv.x);
    vec2 v = vec2(vUv.x * 2.0 - side, vUv.y) * 2.0 - 1.0, q = v * (NEAR / (FULL - min(length(v), 1.0)));
    vec3 n = vec3(q, sqrt(max(1.0 - dot(q, q), 0.0)));
    vec4 P = aurPlace(n);
    float wide = max(P.w - P.z, 1.0), u = (P.x - P.z) / wide, x = P.y / 24.0, ph = uAur.y, y = P.x * 111.2;
    // Folds: whole laps to the cycle, one against the other, so that they not only pass but change.
    float calm = 0.25 + 0.75 * aurNoise(x + 2.0 * ph, 41.0, 30.0);
    vec2 off = wob(x + 5.0 * ph, y / 130.0, 142.0, 3.0) * vec2(46.0, 40.0) * calm + wob(x - 9.0 * ph, y / 45.0 + 3.0 * ph, 411.0, 11.0) * vec2(24.0, 26.0) * calm
        + wob(x + 21.0 * ph, y / 16.0, 1117.0, 17.0) * vec2(5.5, 7.0) * uAur.x;
    off *= uHere.z;
    u += off.x / (wide * 111.2);
    x = fract(x + off.y / uHere.y);
    float fold = aurFold(x);
    vec3 a0 = aurArc(0.0, x, fold), a1 = aurArc(1.0, x, fold), a2 = aurArc(2.0, x, fold);
    float turn = fract(x - uHere.x + 0.5) - 0.5;
    float sect = aurSect(P.y), lit = (0.18 + 0.82 * sect * sect) * (1.0 - smoothstep(-0.12, 0.04, dot(n, uSunL)));
    // They breathe: some seconds up, some down, each for itself.
    float t = uHere.w / 6.5, km = turn * uHere.y;
    vec3 breath = 1.0 + uHere.z * 0.9 * (vec3(wob(km / 6000.0 + 0.5, t, 20.0, 5.0), wob(km / 6000.0 + 0.5, t, 20.0, 9.0).x));
    vec3 amp = vec3(a0.z, a1.z, a2.z) * (aurBand(u) * aurPatch(x) * lit) * breath;
    float glow = (aurBand(u) * aurPatch(x) * 0.012 + 0.16 * aurDiffuse(u)) * lit;
    gl_FragColor = side < 0.5 ? vec4((u - vec3(a0.x, a1.x, a2.x)) * wide * 111.2, turn * uHere.y) : vec4(amp, glow);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

export const SKY_FRAG = /* glsl */`
uniform sampler2D uFoot;
uniform vec2 uTilt;       // how far a field line runs east and north for its height
uniform vec4 uRun;        // km along the arcs: where the place lies, how far the rays have run, the finer ones the other way; -
uniform vec4 uLook;       // how wild, how much of a storm, the brightness of 1 (in natural night skies), the twilight's (the same)
uniform vec4 uWide;       // an arc's light across it (km), the second's and the third's; radians to a texel
uniform vec2 uShow;       // display gain, share of the evening's dark
varying vec2 vUv;
#define PI 3.141592653589793
${SKYGLOW_CHUNK}
${FOOT_CHUNK}
float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}
float noise(float x, float seed) {
    float i = floor(x), f = x - i;
    return mix(hash12(vec2(mod(i, 4096.0), seed)), hash12(vec2(mod(i + 1.0, 4096.0), seed)), f * f * (3.0 - 2.0 * f));
}
vec4 foot(vec2 q, float side) {
    vec2 v = q * (FULL / (length(q) + NEAR));
    v *= min(1.0, 0.995 / max(length(v), 1e-4));
    return textureLod(uFoot, vec2((v.x * 0.5 + 0.5) * 0.4980 + 0.0010 + 0.5 * side, v.y * 0.5 + 0.5), 0.0);
}
// A sheet's cross section (1 + s²)^(−3/2) over a step, s running evenly from a to b: its mean, and where in the step the middle
// of its light lies (0…1). Both exact, so that no step shows.
vec2 sheet(float a, float b) {
    float d = b - a, m = 0.5 * (a + b), i = inversesqrt(max(1.0 + m * m, 1.0)), ia = inversesqrt(max(1.0 + a * a, 1.0)), ib = inversesqrt(max(1.0 + b * b, 1.0)), all = b * ib - a * ia;
    if (abs(d) < 0.08) return vec2(i * i * i, 0.5);
    return vec2(all / d, clamp(((ia - ib) / (abs(all) < 1e-6 ? 1e-6 : all) - a) / d, 0.0, 1.0));
}
vec3 light = vec3(0.0);       // green, red, violet
/**
 * One arc over one stretch of the ray: a, b its distance (km) at either end; full: its light across (km); s: the heights of the ends
 * and the length (Earth radii); x: km along the arc at either end; wide: how much a texel spans there (km).
 */
void stretch(float a, float b, float amp, float full, float seed, vec3 s, vec2 x, float wide) {
    // The red of the heights is slow to glow (two minutes): it knows no rays and lies broad over them.
    float hr = (0.5 * (s.x + s.y) - 0.0385) / 0.0100;
    light.y += amp * full / 44.0 * sheet(a / 22.0, b / 22.0).x * exp(-hr * hr) / 0.0177 * s.z;
    vec2 X2 = x + uRun.x;
    for (int j = 0; j < SHEETS; j++) {
        // Beside the main curtain others run along with it, part from it, and end. (Each end of the step asks for itself: the
        // next one goes on where this one stops.)
        float sd = seed + float(j) * 2.3;
        vec2 o = j == 0 ? vec2(0.0) : (j == 1 ? 1.0 : -1.0) * (17.0 + 11.0 * sin(X2 / 83.0 + sd) + 5.0 * sin(X2 / 29.0 + sd * 1.7));
        vec2 w = mix(5.5, 2.1, uLook.x) * (1.0 + 0.45 * sin(X2 / 47.0 + sd * 3.0)), e = (vec2(a, b) - o) / w;
        if (min(abs(e.x), abs(e.y)) > 14.0 && e.x * e.y > 0.0) continue;
        // Where in the step it is met, and at which height.
        vec2 on = sheet(e.x, e.y);
        float h = mix(s.x, s.y, on.y), X = mix(X2.x, X2.y, on.y), d1 = e.y - e.x;
        float share = j == 0 ? 0.62 : 0.52 * smoothstep(-0.25, 0.75, sin(X / 141.0 + sd * 2.1) + 0.5 * sin(X / 57.0 + sd));
        float span = max(wide, abs(x.y - x.x) * min(1.0, 1.5 / (abs(d1) + 0.05)));
        float r1 = mix(0.5, noise((X + uRun.y) / 4.3, sd), 1.0 - smoothstep(1.5, 4.5, span)), r2 = mix(0.5, noise((X - uRun.z) / 1.7, sd + 5.0), 1.0 - smoothstep(0.6, 1.8, span));
        float ray = smoothstep(0.18, 0.92, 0.62 * r1 + 0.38 * r2), torn = uLook.x * (0.68 + 0.32 * sin(X / 61.0 + sd * 1.3));
        float p = amp * full * share / (w.x + w.y) * on.x * mix(1.0, 0.22 + 1.75 * ray * ray, torn) * s.z;
        // Up from the foot: most of the green within 15 km, a tail that the rays draw out.
        float up = h - 0.01555 - 0.00045 * (1.0 + sin(X / 26.0 + sd)), tall = mix(0.0042, 0.0042 + 0.0105 * ray, torn);
        float g = smoothstep(0.0, 0.00055, up) * (0.62 * exp(-max(up, 0.0) / 0.0023) + 0.38 * exp(-max(up, 0.0) / tall)) / (0.62 * 0.0023 + 0.38 * tall);
        light.x += p * g;
        float hem = (up - 0.0001) / 0.0005;
        light.z += p * exp(-hem * hem) / 0.00089 * (0.08 + 0.70 * ray * ray) * amp * uLook.y;
    }
}
/**
 * … over one step, in parts that meet where it crosses the curtain (and, with steps to spare, in the middle of the longer one):
 * a fold is shorter than a step. On: 1 for this arc, 0 for the others.
 */
void arc(vec3 on, vec4 A, vec4 B, float amp, float full, float seed, vec3 s, vec2 q0, vec2 q1, float wide) {
    float a = dot(A.xyz, on), b = dot(B.xyz, on), from = 0.0;
    if (amp < 0.004 || min(abs(a), abs(b)) > 70.0 && a * b > 0.0) return;
    float f = a * b < 0.0 ? clamp(a / (a - b), 0.08, 0.92) : 0.5, g = f < 0.5 ? 0.5 + 0.5 * f : 0.5 * f;
    vec4 L = A;
    for (int k = 1; k <= PARTS; k++) {
        float to = k == PARTS ? 1.0 : (PARTS == 2 ? f : (k == 1 ? min(f, g) : max(f, g)));
        vec4 M = B;
        if (k < PARTS) M = foot(mix(q0, q1, to), 0.0);
        stretch(dot(L.xyz, on), dot(M.xyz, on), amp, full, seed, vec3(mix(s.x, s.y, from), mix(s.x, s.y, to), s.z * (to - from)), vec2(L.w, M.w), wide);
        L = M;
        from = to;
    }
}
void main() {
    vec2 p = (vUv * 2.0 - 1.0) * 1.06;
    float r2 = dot(p, p);
    gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
    if (r2 < 1.13) {
        vec3 d = vec3(2.0 * p, 1.0 - r2) / (1.0 + r2);
        const float LOW = 0.0149, HIGH = 0.0520;
        float h0 = LOW, t0 = -d.z + sqrt(max(d.z * d.z + h0 * (2.0 + h0), 0.0));
        vec2 q0 = d.xy * (t0 / (1.0 + h0));
        q0 -= uTilt * (h0 - 0.0173);
        vec4 a = foot(q0, 0.0);
        float wide0 = uWide.w / (1.0 + r2);
        for (int i = 1; i <= STEPS; i++) {
            float f = float(i) / float(STEPS), h = LOW + (HIGH - LOW) * f * mix(0.25, 1.0, f);
            float t = -d.z + sqrt(max(d.z * d.z + h * (2.0 + h), 0.0));
            vec2 q = d.xy * (t / (1.0 + h)) - uTilt * (h - 0.0173);
            vec4 b = foot(q, 0.0), amp = foot(0.5 * (q + q0), 1.0);
            vec3 s = vec3(h0, h, t - t0);
            float wide = wide0 * t * KM;
            if (max(amp.x, max(amp.y, amp.z)) > 0.004) {
                arc(vec3(1.0, 0.0, 0.0), a, b, amp.x, uWide.x, 1.0, s, q0, q, wide);
                arc(vec3(0.0, 1.0, 0.0), a, b, amp.y, uWide.y, 14.0, s, q0, q, wide);
                arc(vec3(0.0, 0.0, 1.0), a, b, amp.z, uWide.z, 27.0, s, q0, q, wide);
            }
            // The glow between and before them, soft and without any form.
            float hd = (0.5 * (h + h0) - 0.0195) / 0.0036;
            light.x += amp.w * exp(-hd * hd) / 0.00638 * s.z;
            a = b; t0 = t; h0 = h; q0 = q;
        }
        // Red belongs to the storms: from a quiet oval it is there, and too faint for the eye.
        light *= vec3(1.0, 0.05 + 0.30 * uLook.y, 0.11);
        light.y /= 1.0 + 0.8 * light.y;
        // Through the air on the way down: most of the violet and the blue is lost low over the horizon.
        float z = max(d.z, 0.0), X = 1.0 / (z + 0.025 * exp(-11.0 * z)) - 1.0;
        light *= exp(-X * vec3(0.105, 0.075, 0.22));
        // An eye sees it against the sky that is there: the night's own light, the Moon's, the town's, the evening's.
        vec3 W = uSgEast * d.x + uSgNorth * d.y + uSgUp * d.z;
        float A = uLook.z * (light.x + light.y + light.z), R = sgSky(W) + uLook.w;
        float shown = uShow.x * uShow.y * (exp(0.6 * log(max(R + A, 1e-3))) - exp(0.6 * log(max(R, 1e-3)))) / max(light.x + light.y + light.z, 1e-6);
        vec3 c = light.x * vec3(0.21, 1.0, 0.44) + light.y * vec3(1.15, 0.10, 0.22) + light.z * vec3(0.95, 0.16, 1.05);
        gl_FragColor.rgb = c * shown * (1.0 - smoothstep(1.05, 1.13, r2));
    }
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

export const DOME_VERT = /* glsl */`
varying vec3 vDir;
${INFINITY_VERT_CHUNK}
void main() {
    vDir = position;
    gl_Position = infinityClip(mat3(modelMatrix) * normalize(position));
}
`;
export const DOME_FRAG = /* glsl */`
uniform sampler2D uSky;
uniform float uGain;
varying vec3 vDir;
// Cubic B-spline out of four taps: a narrow field shows no facets.
vec3 soft(vec2 uv) {
    vec2 size = vec2(textureSize(uSky, 0)), p = uv * size - 0.5, i = floor(p), f = p - i, f2 = f * f, f3 = f2 * f;
    vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0, w3 = f3 / 6.0, w2 = 1.0 - w0 - w1 - w3;
    vec2 g0 = w0 + w1, g1 = w2 + w3, a = (i - 0.5 + w1 / g0) / size, b = (i + 1.5 + w3 / g1) / size;
    return (textureLod(uSky, a, 0.0).rgb * g0.x + textureLod(uSky, vec2(b.x, a.y), 0.0).rgb * g1.x) * g0.y
         + (textureLod(uSky, vec2(a.x, b.y), 0.0).rgb * g0.x + textureLod(uSky, b, 0.0).rgb * g1.x) * g1.y;
}
void main() {
    vec3 d = normalize(vDir);
    gl_FragColor = vec4(soft(d.xy / (max(1.0 + d.z, 0.2) * 2.12) + 0.5) * uGain, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;
