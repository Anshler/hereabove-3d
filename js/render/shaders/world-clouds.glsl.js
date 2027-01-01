/**
 * GLSL for the sea of clouds of the giant planets (render/world-clouds.js): real shapes, marched once into a map that goes round the eye, tile by tile, and then only looked up.
 * Kilometres in local axes, the eye at 0. Seen from kilometres off a cloud is solid: a look ends within some tens of metres of it, so here it ends at the surface, and only
 * the outline is soft, by a texel or the cloud's own fuzz. Light goes in deeper: the Sun's through the air (astro/world-air.js) and on through the cloud, scattered many times
 * over in the manner of Wrenninge's octaves; the sky's by the way the surface faces and how far it is hemmed in; and between the cloud and the eye the same air again.
 */
import { AIR_CHUNK, LOOK_CHUNK } from './world-sky.glsl.js';
import { INFINITY_VERT_CHUNK } from './sky.glsl.js';
import { FINITE_CHUNK } from './common.glsl.js';

/** One layer of a cube of noise that repeats: soft heaps (r), heaps on heaps (g), billows with round heads (b), smooth (a). */
export const HEAPS_FRAG = /* glsl */`
precision highp float;
precision highp int;
varying vec2 vUv;
uniform float uLayer;
uvec3 h3(ivec3 p) { uvec3 v = uvec3(p) * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v; }
vec3 r3(ivec3 p, int n, int s) { ivec3 q = ((p % n) + n) % n; return vec3(h3(q + s * 61) >> 8u) * (1.0 / 16777216.0); }
float heap(vec3 x, int n, int s, float round_) {
    x *= float(n);
    ivec3 i = ivec3(floor(x));
    vec3 f = x - vec3(i);
    float d = 9.0;
    for (int k = -1; k <= 1; k++) for (int j = -1; j <= 1; j++) for (int l = -1; l <= 1; l++) { ivec3 o = ivec3(l, j, k); vec3 r = vec3(o) + r3(i + o, n, s) - f; d = min(d, dot(r, r)); }
    return 1.0 - min(mix(sqrt(max(d, 0.0)), d, round_), 1.0);
}
float soft(vec3 x, int n, int s) {
    x *= float(n);
    ivec3 i = ivec3(floor(x));
    vec3 f = x - vec3(i), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    float v[8];
    for (int k = 0; k < 8; k++) { ivec3 o = ivec3(k & 1, (k >> 1) & 1, k >> 2); v[k] = dot(r3(i + o, n, s) * 2.0 - 1.0, f - vec3(o)); }
    return mix(mix(mix(v[0], v[1], u.x), mix(v[2], v[3], u.x), u.y), mix(mix(v[4], v[5], u.x), mix(v[6], v[7], u.x), u.y), u.z);
}
void main() {
    vec3 p = vec3(vUv, uLayer);
    float s = 0.5 + 0.95 * (soft(p, 4, 1) + 0.5 * soft(p, 8, 2) + 0.25 * soft(p, 16, 3));
    float a = 0.60 * heap(p, 4, 4, 0.0) + 0.27 * heap(p, 8, 5, 0.0) + 0.13 * heap(p, 16, 6, 0.0), b = 0.66 * heap(p, 8, 7, 1.0) + 0.25 * heap(p, 16, 8, 1.0) + 0.09 * heap(p, 32, 9, 1.0);
    gl_FragColor = vec4(clamp(mix(s, a, 0.45), 0.0, 1.0), a, b, clamp(0.5 + 0.9 * (soft(p, 8, 10) + 0.5 * soft(p, 16, 11)), 0.0, 1.0));
}
`;

/** v of the map ↔ altitude: finest at the horizon. */
export const BAND_CHUNK = /* glsl */`
const float AT = 0.60, LOW = 90.0, HIGH = 50.0;
float bend(float x) { return x * (0.34 + 0.66 * x); }
float unbend(float y) { return (-0.34 + sqrt(max(0.1156 + 2.64 * y, 0.1156))) / 1.32; }
float altOf(float v) { return v < AT ? -LOW * bend((AT - v) / AT) : HIGH * bend((v - AT) / (1.0 - AT)); }
float bandOf(float alt) { return alt < 0.0 ? AT - AT * unbend(-alt / LOW) : AT + (1.0 - AT) * unbend(alt / HIGH); }
`;

export const TILE_VERT = /* glsl */`
uniform vec4 uTile;           // from u, v, how wide, how high
varying vec2 vAt;
void main() {
    vAt = uTile.xy + uv * uTile.zw;
    gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const CLOUD_FRAG = /* glsl */`
precision highp float;
precision highp sampler3D;
varying vec2 vAt;
uniform sampler3D uHeaps;
uniform vec3 uSun;
uniform vec4 uDeck;           // the clouds' top (km), how far it goes up and down, the heaps' size and how far they stand out
uniform vec4 uTower;          // how many towers, how high (km), how near; how deep the gaps are
uniform vec4 uForm;           // how drawn out along the wind, how wide its fuzz is (km), how dense it is to the light in it (1/km), the finest heaps' size (km)
uniform int uMany;            // large: a loop with this in its bound is not unrolled
uniform vec4 uVeil;           // the high sheets: how high (km), how much, how long their threads, how many
uniform vec3 uWhite;          // what the cloud gives back
uniform vec3 uDeep;           // the glow from below, through the gaps
uniform vec3 uSkyUp;          // the sky's light from above
uniform vec3 uGlow;           // … and from the bright horizon under which the Sun stands
uniform vec3 uHazeK;          // how much the air takes a kilometre
uniform vec3 uClear;          // which way the Earth stood when one came, and how high the clouds may reach there (slope)
uniform vec2 uShift;          // where in the endless sea one hangs
${AIR_CHUNK}${LOOK_CHUNK}${BAND_CHUNK}
vec4 heaps(vec3 p) { return textureLod(uHeaps, p, 0.0); }
// How high the clouds stand under (or over) a spot.
float topAt(vec2 q) {
    vec2 p = q + uShift, w = vec2(p.x * uForm.x, p.y);
    vec4 a = heaps(vec3(w / 74.0, 0.17)), b = heaps(vec3(w.yx / 27.0 + 0.31, 0.63)), c = heaps(vec3(w / 190.0 + 0.57, 0.41));
    float n = 0.46 * a.r + 0.30 * b.r + 0.24 * c.a, near = length(q);
    float gap = (1.0 - smoothstep(0.30, 0.50, 0.55 * c.r + 0.45 * b.a)) * smoothstep(2.0, 9.0, near);
    float tower = smoothstep(1.0 - uTower.x, 1.12 - uTower.x, 0.62 * a.g + 0.50 * c.a + 0.10 * b.g) * smoothstep(uTower.z, uTower.z * 2.4, near);
    float h = uDeck.x + uDeck.y * (n - 0.5) * 2.0 * mix(0.45, 1.0, smoothstep(1.0, 12.0, near)) - uTower.w * gap + uTower.y * tower * (0.55 + 0.9 * b.r);
    // The way home stays open: no tower before where the Earth stands.
    float way = smoothstep(0.955, 0.988, dot(q, uClear.xy) / max(near, 1e-3)), low = max(near * uClear.z - uDeck.w, uDeck.x);
    return h > low ? mix(h, low + 0.15 * (h - low), way) : h;
}
// How deep inside the cloud a point lies (km; negative: outside, about how far from it).
// (stride: how long the steps are there, km; what is finer than they can hold is left out.)
float bodyAt(vec3 p, float fine, float stride, out float top) {
    float z = p.z + dot(p.xy, p.xy) / (2.0 * uR);
    vec3 q = vec3(p.xy + uShift, z);
    // (Heaps lean over and swell: the outline moves sideways, too.)
    vec4 s = heaps(q / uDeck.z + vec3(0.0, 0.0, 0.2));
    top = topAt(p.xy + uDeck.w * 1.4 * (vec2(s.a, s.r) - 0.5));
    float d = top - z + (s.g - 0.42) * uDeck.w * 2.0;
    if (fine > 0.0 && abs(d) < 1.3 * uDeck.w) {
        // (Billows on billows, each about as high as half its width.)
        float a = 1.0 - smoothstep(0.05, 0.16, stride / uForm.w), b = 1.0 - smoothstep(0.05, 0.16, stride / (uForm.w * 0.29));
        d += fine * (heaps(q / (uForm.w * 3.1) + 0.11).b - 0.68) * 0.95 * uDeck.w;
        if (a > 0.0) d += fine * a * (heaps(q / uForm.w + 0.37).b - 0.68) * 0.30 * uDeck.w;
        if (b > 0.0) d += fine * b * (heaps(q / (uForm.w * 0.29)).b - 0.68) * 0.10 * uDeck.w;
        if (stride < 0.026 * uForm.w) d += fine * (1.0 - smoothstep(0.008, 0.026, stride / uForm.w)) * (heaps(q / (uForm.w * 0.083) + 0.7).b - 0.68) * 0.032 * uDeck.w;
    }
    return d;
}
// The high sheets: combed out along the wind, torn across it; blur (km): how coarse a look sees them, the far ones only as their mean.
float veilAt(vec2 q, float blur) {
    vec2 p = (q + uShift * 1.7) / uVeil.z;
    float a = heaps(vec3(p * vec2(0.10, 0.23), 0.13)).a, b = heaps(vec3(p * vec2(0.27, 0.52) + 0.3, 0.47)).a, w = heaps(vec3(p * vec2(0.20, 0.34) + 0.6, 0.81)).a - 0.5;
    float fine = 1.0 - smoothstep(0.02, 0.12, blur / uVeil.z), far = 1.0 - smoothstep(0.10, 0.50, blur / uVeil.z);
    float patch_ = smoothstep(0.64 - 0.5 * uVeil.w, 1.00 - 0.5 * uVeil.w, mix(0.5, 0.60 * a + 0.40 * b, 0.25 + 0.75 * far));
    float comb = heaps(vec3(p.x * 0.30 + 0.10 * w, p.y * 1.7 + 0.24 * w, 0.23)).a, hair = heaps(vec3(p.x * 0.62 + 0.2 * w, p.y * 5.2 + 0.55 * w, 0.71)).a;
    comb = mix(0.5, comb, far);
    hair = mix(0.5, hair, fine);
    return uVeil.y * patch_ * (0.25 + 1.5 * smoothstep(0.25, 0.85, comb)) * (0.55 + 0.9 * hair);
}
vec3 sunAt(vec3 p) {
    float z = p.z + dot(p.xy, p.xy) / (2.0 * uR), mu = clamp(uSun.z + dot(p.xy, uSun.xy) / uR, -1.0, 1.0);
    return exp(-min(depthTo(max(z, -6.0), mu), vec3(60.0)));
}
/** What a spot of the surface sends to the eye, before the air takes its share: n outward, P the Sun's light by its angle. */
vec3 shine(vec3 p, float k, float least, vec3 P) {
    // Which way it faces: how the depth grows along each axis, over half a kilometre: what light does within a cloud takes the edge off anything smaller.
    float e = max(0.07 * uForm.w, 1.4 * least), tp, depth = 0.0, shut = 0.0;
    vec3 n = vec3(0.0);
    for (int i = 0; i < min(6, uMany); i++) { vec3 o = vec3(i % 3 == 0, i % 3 == 1, i % 3 == 2) * (i < 3 ? 1.0 : -1.0); n -= o * bodyAt(p + o * e, 0.8, e * 0.3, tp); }
    n = normalize(n + vec3(0.0, 0.0, 1e-5));
    // How far it is hemmed in: how much nearer than free air would have it other cloud is, out along the normal. Then on toward the Sun through the cloud.
    // (One loop for both, as elsewhere here: each call pasted in takes Direct3D's compiler a fifth of a second.)
    vec3 q = p + n * 0.5 * e, out_ = n * 0.8 + vec3(0.0, 0.0, 0.2);
    float l = 0.035 * uDeck.z;
    for (int i = 0; i < min(4 + SUNWARD, uMany); i++) {
        bool hem = i < 4;
        float far = 0.45 * exp2(1.25 * float(i));
        if (!hem) q += uSun * l;
        float b = bodyAt(hem ? p + out_ * far : q, hem || i > 5 ? 0.0 : 0.6, hem ? far : max(least, 0.3 * l), tp);
        if (hem) shut += clamp(1.0 + b / far, 0.0, 1.5) * (i == 0 ? 0.20 : 0.27);
        else { depth += clamp(b * 2.5, 0.0, 1.0) * uForm.z * l; l *= 1.85; }
    }
    float open = exp(-1.35 * shut);
    vec3 T = sunAt(p);
    if (uVeil.y > 0.0 && uSun.z > 0.04) T *= exp(-1.1 * veilAt(p.xy + uSun.xy * (uVeil.x - p.z) / uSun.z, 2.0));
    vec3 many = uWhite * (P.x * exp(-depth) + uWhite * (P.y * exp(-0.40 * depth) + uWhite * uWhite * (P.z * exp(-0.13 * depth))));
    float to = dot(n, uSun), side = 0.5 + 0.5 * dot(n.xy, normalize(uSun.xy + 1e-5));
    return T * many * 0.40 * (0.22 + 0.78 * smoothstep(-0.35, 0.75, to)) * (0.35 + 0.65 * open)
        + uSkyUp * uWhite * (0.34 + 0.66 * (0.5 + 0.5 * n.z)) * 1.16 * open + uGlow * uWhite * (0.20 + 0.80 * exp(-0.55 * depth)) * (0.12 + 2.3 * side * side) * (0.35 + 0.65 * open);
}
void main() {
    float az = vAt.x * 6.28318531, alt = radians(altOf(vAt.y));
    vec3 d = vec3(cos(az) * cos(alt), sin(az) * cos(alt), sin(alt)), sum = vec3(0.0);
    float left = 1.0, cs = clamp(dot(d, uSun), -1.0, 1.0);
    // What the air gives on the way: the sky's own light about the horizon that way.
    vec3 air = airLight(normalize(vec3(d.xy, max(d.z, 0.012))), uSun);
    float flat_ = max(length(d.xy), 1e-3), floor_ = uDeck.x - uDeck.y - uDeck.w - uTower.w - 3.0, roof = uDeck.x + uDeck.y + uDeck.w * 1.5 + uTower.y * 1.5;
    float t = max(0.25, d.z < -0.02 ? (uDeck.x + uDeck.y + uDeck.w * 1.6) / d.z * 0.55 : 0.25), far = min(520.0, 0.0 < d.z ? roof / d.z : 520.0), meanT = 0.0, meanW = 0.0;
    // Light thrown forward and a little back, thrice over: each time with less of its direction and less lost on the way.
    vec3 P = vec3(0.0);
    for (int k = 0; k < 3; k++) { float g = k == 0 ? 0.78 : k == 1 ? 0.45 : 0.18; P[k] = (0.72 * hg(g, cs) + 0.28 * hg(-0.35 * g, cs)) * (k == 0 ? 1.0 : k == 1 ? 0.62 : 0.42); }
    float was = -9.0, step_ = 0.0, lo = 0.0, hi = 0.0, texel = max(abs(dFdx(az)) * cos(alt), abs(dFdy(alt)));
    int seek = 0;
    for (int i = 0; i < STEPS; i++) {
        if (t > far || left < 0.01) break;
        vec3 p = d * t;
        float top, least = (0.0075 * t + 0.022) * COARSE, k = bodyAt(p, 1.0, least, top), fuzz = max(0.75 * texel * t, uForm.y);
        if (seek > 0) {
            if (k > 0.0) hi = t; else lo = t;
            seek--;
            t = seek > 0 ? 0.5 * (lo + hi) : hi;
            if (seek > 0) continue;
            p = d * t;
            k = fuzz;
        } else if (p.z < floor_) {
            // Down through a gap: the warm dark below.
            sum += left * uDeep * sunAt(p) * max(uSun.z + 0.15, 0.06);
            meanT += left * t; meanW += left;
            left = 0.0;
            break;
        }
        // (k says how far below one the cloud stands; a tower's wall is four times nearer than that. Strides that pass through a spur here and not there would fray it.)
        if (k <= -fuzz) { was = k; step_ = max(min((-k - fuzz) * 0.24, 0.25 + 0.05 * t), max(least, 0.011 * COARSE * t)); t += step_; continue; }
        // Come in from outside: back to where the surface is, half the way each time, or the steps would show on it.
        if (was < -fuzz && k > 0.0 && k != fuzz) { lo = t - step_; hi = t; seek = 6; t = 0.5 * (lo + hi); was = 0.0; continue; }
        was = k;
        float here = left - 1.0 + smoothstep(-fuzz, fuzz, k);
        if (here > 0.03) { sum += here * shine(p, k, least, P); meanT += here * t; meanW += here; left -= here; }
        t += max(0.5 * fuzz, 0.6 * least);
    }
    // (Past the last of the tops, or out of steps along them: what is left is far off in the haze. It comes in over a third of a degree, or it would begin with a line.)
    if (d.z < 0.0) { float e = left * (1.0 - smoothstep(-0.006, 0.0, d.z)); sum += e * air; meanT += e * 400.0; meanW += e; left -= e; }
    float a = 1.0 - left;
    vec3 D = exp(-uHazeK * (meanW > 0.0 ? meanT / meanW : 0.0));
    sum = sum * D + air * (1.0 - D) * a;
    // The sheets above, behind all of it.
    if (uVeil.y > 0.0 && d.z > 0.004 && left > 0.01) {
        float b = uR * d.z, tv = -b + sqrt(max(b * b + 2.0 * uR * uVeil.x + uVeil.x * uVeil.x, 0.0)), v = veilAt(d.xy * tv, tv * 0.0016 / max(d.z, 0.01)) * (1.0 - 0.7 * smoothstep(400.0, 1600.0, tv));
        float e = 1.0 - exp(-v * (0.55 + 0.45 * min(1.0 / max(d.z, 0.12), 4.0)));
        // (Most of the haze lies under it: near the horizon it is all one sees. Out of the Sun it does not stand dark before the glow.)
        vec3 Dv = exp(-min(depthTo(0.0, d.z), vec3(40.0))), c = sunAt(vec3(d.xy * tv, uVeil.x)) * (0.17 * hg(0.66, cs) + 0.40) * 0.5 + uSkyUp * 0.6, sky = airLight(d, uSun);
        c = c * Dv + sky * (1.0 - Dv);
        e *= clamp(1.3 * dot(c, vec3(0.3, 0.5, 0.2)) / max(dot(sky, vec3(0.3, 0.5, 0.2)), 1e-9) - 0.3, 0.0, 1.0);
        sum += left * e * c;
        left *= 1.0 - e;
    }
    gl_FragColor = vec4(sum, 1.0 - left);
}
`;

export const SEA_VERT = /* glsl */`
varying vec3 vDir;
uniform vec3 uEast;
uniform vec3 uNorth;
uniform vec3 uUp;
${INFINITY_VERT_CHUNK}
void main() {
    vDir = position;
    gl_Position = infinityClip(normalize(uEast * position.x + uNorth * position.y + uUp * position.z));
}
`;
/** The map looked up, over the sky and all that stands in it. */
export const SEA_FRAG = /* glsl */`
varying vec3 vDir;
uniform sampler2D uSea;
uniform sampler2D uWas;       // the map before this one, as long as it still shows
uniform vec2 uMix;            // how far the new one is in; is there any
uniform float uLight;
uniform vec3 uTint;
uniform float uFade;
uniform vec3 uSun;
${FINITE_CHUNK}${BAND_CHUNK}${LOOK_CHUNK}
void main() {
    vec3 d = normalize(vDir);
    float alt = degrees(atan(d.z, max(length(d.xy), 1e-5)));
    vec2 uv = vec2(fract(atan(d.y, d.x) / 6.28318531), bandOf(alt));
    if (alt > HIGH - 0.05) discard;
    vec4 c = textureLod(uSea, uv, 0.0);
    if (uMix.x < 1.0) c = mix(textureLod(uWas, uv, 0.0), c, uMix.x);
    // (Before the first map: the haze below.)
    if (uMix.y < 1.0) c = alt < 0.0 ? vec4(airLight(normalize(vec3(d.xy, 0.01)), uSun), 1.0) * (1.0 - smoothstep(-0.6, 0.0, alt)) : vec4(0.0);
    c *= alt > HIGH * 0.72 ? 1.0 - smoothstep(HIGH * 0.72, HIGH - 0.1, alt) : 1.0;
    // (The map holds light times how much of it is there. The eye's curve takes the light alone, or on the direct path, which mixes what has been through it, every outline would glow.)
    vec3 l = c.rgb / max(c.a, 1e-3) * uLight * uTint;
    float b = dot(l, vec3(0.2126, 0.7152, 0.0722));
    l = b > 0.6 ? l * ((0.6 + (b - 0.6) / (1.0 + (b - 0.6) / 0.9)) / b) : l;
    gl_FragColor = vec4(pcFinite(l), c.a * uFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    gl_FragColor.rgb *= gl_FragColor.a;
}
`;
