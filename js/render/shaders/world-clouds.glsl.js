/**
 * GLSL for the sea of clouds of the giant planets (render/world-clouds.js): marched once into a map that goes round the eye, tile by tile, and then only looked up.
 * Kilometres in local axes, the eye at 0. A cloud is a body known by how deep a point lies in it (bodyAt), gnawed at its skin by heads on heads, each size a third of the last, as the
 * Earth's own clouds are (cloudscape.glsl.js). A look goes up to it in strides, feels for the skin and then on into it by fractions of what it can see through, until nothing behind can show:
 * soft at the edge, and shut a few hundred metres in. At the steps within, light comes from the Sun through the air (astro/world-air.js) and on through the cloud, straight and after
 * many scatterings; from the sky, by how open it lies; and from the glow at the horizon. Between the cloud and the eye is the same air again.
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
uniform int uMany;            // large: a loop with this in its bound is not unrolled
uvec3 h3(ivec3 p) { uvec3 v = uvec3(p) * 1664525u + 1013904223u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v; }
vec3 r3(ivec3 p, int n, int s) { ivec3 q = ((p % n) + n) % n; return vec3(h3(q + s * 61) >> 8u) * (1.0 / 16777216.0); }
float heap(vec3 x, int n, int s, float round_) {
    x *= float(n);
    ivec3 i = ivec3(floor(x));
    vec3 f = x - vec3(i);
    float d = 9.0;
    for (int k = 0; k < min(27, uMany); k++) { ivec3 o = ivec3(k % 3, (k / 3) % 3, k / 9) - 1; vec3 r = vec3(o) + r3(i + o, n, s) - f; d = min(d, dot(r, r)); }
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
uniform vec4 uDeck;           // the sea's mean top (km), how high its heaps stand, how wide they are, how far the whole swells
uniform vec4 uTower;          // how many towers, how high (km), how near, how wide
uniform vec4 uForm;           // how drawn out along the wind, how soft its skin is (km), how dense it is (1/km), how knobbly (1: cauliflower, 0: a sheet of fog)
uniform int uMany;            // large: a loop with this in its bound is not unrolled
uniform ivec2 uSteps;         // at most so many along a look, so many on toward the Sun
uniform vec4 uVeil;           // the high sheets: how high (km), how much, how long their threads, how many
uniform vec3 uWhite;          // what the cloud gives back
uniform vec3 uDeep;           // the glow from below, through the gaps
uniform vec3 uSkyUp;          // the sky's light from above
uniform vec3 uGlow;           // … and from the bright horizon under which the Sun stands
uniform vec3 uHazeK;          // how much the air takes a kilometre
uniform vec3 uClear;          // which way the Earth stood when one came, and how high the clouds may reach there (slope)
uniform vec2 uShift;          // where in the endless sea one hangs
uniform float uGain;          // how much brighter the map is kept than the light is: a night would drown in the last bits of half a float
${AIR_CHUNK}${LOOK_CHUNK}${BAND_CHUNK}
vec4 heaps(vec3 p) { return textureLod(uHeaps, p, 0.0); }
// What changes only over tens of kilometres: looked up once for all that lies close by.
void wide(vec2 p, out vec4 c, out vec4 b) {
    vec2 w = (p + uShift) * vec2(uForm.x, 1.0) / uDeck.z;
    c = heaps(vec3(w / 41.0 + 0.57, 0.41));
    b = heaps(vec3(w.yx / 19.0 + 0.31, 0.63));
}
// How deep inside the cloud a point lies (km; negative: outside). foot: what is smaller than that is left out.
// crease: how deep in the folds between its heads (0 … 1); how soft the skin is there.
// c, b: what wide() says of the place.
float bodyAt(vec3 p, float foot, vec4 c, vec4 b, out vec2 crease) {
    float z = p.z + dot(p.xy, p.xy) / (2.0 * uR), W = uDeck.z, near = length(p.xy);
    vec3 q = vec3(p.xy + uShift, z);
    vec2 w = vec2(q.x * uForm.x, q.y);
    crease = vec2(0.0);
    vec4 s = heaps(q / (W * 3.7) + 0.19);
    // The sea: round heads side by side, two sizes of them, over a broad swell that also bends their rows; where it lies low it opens into lanes.
    w += W * 1.9 * (vec2(c.a, b.a) - 0.5) * 2.0 + uDeck.y * 1.2 * (vec2(s.a, s.r) - 0.5);
    vec4 a = heaps(vec3(w / (W * 8.0), 0.17));
    float calm = smoothstep(0.38, 0.62, c.r), lane = 1.0 - smoothstep(0.30, 0.50, 0.6 * b.r + 0.4 * c.a);
    crease.y = calm;
    float top = uDeck.x + uDeck.y * ((a.b - 0.62) * mix(2.3, 0.9, calm) + (b.b - 0.62) * 1.6 - 1.8 * lane) + uDeck.w * (c.a - 0.5) * 2.0;
    // The way home stays open: nothing high before where the Earth stands.
    float way = smoothstep(0.86, 0.99, dot(normalize(p.xy / max(near, 1e-3) + 0.34 * (vec2(c.a, b.r) - 0.5)), uClear.xy));
    float d = (min(top, mix(99.0, max(near * uClear.z - 1.5, uDeck.x), way)) - z) * 0.75;
    // The towers: a field read as the distance to their flanks, a dome over it, grown together with the sea at their feet.
    vec4 e = heaps(vec3((q.xy + 2.2 * (s.xy - 0.5)) / (uTower.w * 8.0), 0.83));
    float k = (0.62 * e.b + 0.38 * c.a - 0.66 + uTower.x) * uTower.w - 0.35 * uTower.w * way - 0.3 * uTower.w * (1.0 - smoothstep(uTower.z * 0.6, uTower.z * 1.4, near));
    float climbs = 0.0;
    if (k > -3.0) {
        float up = z - uDeck.x, H = uTower.y * (0.45 + 1.1 * b.a), g = clamp(k / (0.17 * uTower.w), 0.004, 1.0), dome = (H * sqrt(max(g * (2.0 - g), 0.0)) - up) * inversesqrt(max(1.2 + 0.43 * H * H / (uTower.w * (g + 0.08)), 1.2));
        float t = min(k * (k > 0.0 ? 2.0 : 1.1), dome * (dome > 0.0 ? 1.15 : 1.0));
        float m = max(1.4 - abs(d - t), 0.0);
        d = max(d, t) + m * m * 0.18;
        climbs = smoothstep(-1.2, 0.6, t - d + 0.6) * smoothstep(0.2, 1.4, up);
        crease.y *= 1.0 - climbs;
    }
    // (Too far out to matter, or deeper in than any head is carved: a surface left uncarved would stand there as a wall.)
    if (d < -2.6 || d > 7.0) return d;
    // Heads on heads on heads, each a third of the last: cauliflower where the cloud climbs.
    float S = min(0.50 * W, 3.2), amp = 0.66 * mix(uForm.w, 1.0, climbs);
    q.x *= sqrt(max(uForm.x, 0.0));
    vec3 o = vec3(0.11, 0.37, 0.71), bend = (s.xyz - 0.5) * 0.5 * S;
    // (A tower's own great heads, before those the sea has too.)
    if (climbs > 0.0) { float big = 1.0 - heaps((q + 2.0 * bend) / (18.0 * S) + 0.43).b; d -= climbs * big * 1.15 * S * (0.35 + 0.65 * smoothstep(0.0, 2.5, d)); crease.x += 0.35 * climbs * big; }
    for (int i = 0; i < min(5, uMany); i++) {
        float f = 1.0 - smoothstep(0.30, 0.95, foot / S);
        if (f <= 0.0 || d < -0.9 * amp * S - 0.15) break;
        vec4 n = heaps((q + bend) / (8.0 * S) + o);
        float in_ = 1.0 - n.b;
        d -= f * amp * S * in_ * (i > 0 ? 0.70 + 0.30 * climbs - 0.30 * crease.y : 1.0);
        crease.x += f * in_ * uForm.w * (i == 0 ? 0.55 : i == 1 ? 0.45 : 0.06);
        bend = bend * 0.5 + (n.xyz - 0.5) * 0.35 * S;
        o = o.yzx + 0.23;
        S *= 0.33;
        amp *= mix(0.80, i == 0 ? 0.95 : 0.66, climbs);
    }
    crease.y = 0.6 + 3.4 * crease.y - 0.6 * climbs;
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
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main() {
    float az = vAt.x * 6.28318531, alt = radians(altOf(vAt.y));
    vec3 d = vec3(cos(az) * cos(alt), sin(az) * cos(alt), sin(alt)), sum = vec3(0.0);
    float left = 1.0, cs = clamp(dot(d, uSun), -1.0, 1.0);
    // What the air gives on the way: the sky's own light about the horizon that way.
    vec3 air = airLight(normalize(vec3(d.xy, max(d.z, 0.0))), uSun);
    float high = uDeck.x + 1.8 * uDeck.y + uDeck.w, roof = high + uTower.y * 1.5, floor_ = uDeck.x - 4.5 * uDeck.y - uDeck.w - 4.0;
    // (Nothing stands before the sea's tops, nor before the nearest tower.)
    float t = max(0.25, min(min(0.0, high) / min(d.z, -1e-4) * 0.9, uTower.z * 0.4)), far = min(520.0, 0.0 < d.z ? roof / d.z : 520.0), meanT = 0.0, meanW = 0.0;
    vec2 crease, none;
    vec3 P = vec3(0.0), S = (0.6 * uSkyUp + 0.4 * uGlow) * uWhite;
    vec4 c, b, c1, b1;
    float texel = max(abs(dFdx(az)) * cos(alt), abs(dFdy(alt))), n = ign(gl_FragCoord.xy), was = 0.0, careful = 0.0, out1 = 0.0;
    int in_ = 0;                // steps since one came in
    bool felt = false;
    // Light thrown forward through thin edges, and the light that has gone from drop to drop: each time with less of its direction, and less lost.
    for (int k = 0; k < 3; k++) { float g = k == 0 ? 0.80 : k == 1 ? 0.36 : 0.06; P[k] = 0.74 * hg(g, cs) + 0.26 * hg(k == 0 ? -0.5 : k == 1 ? -0.36 : -0.14, cs); }
    P.x = min(P.x, 9.0);
    for (int i = 0; i < uSteps.x; i++) {
        if (t > far || left < 0.04) break;
        // (Along the tops at a flat angle the steps run short: the last ones are long ones.)
        float hurry = float(i) / float(uSteps.x);
        vec3 p = d * t;
        wide(p.xy, c, b);
        float foot = texel * t, least = max(0.30 / uForm.z, 0.8 * foot), k = bodyAt(p, foot, c, b, crease), w = max(uForm.y * (1.0 + crease.y), foot);
        if (felt) { k = max(k, 0.002); was = 0.0; felt = false; }
        if (k <= 0.0) {
            if (p.z + dot(p.xy, p.xy) / (2.0 * uR) < floor_) { sum += left * uDeep * sunAt(p) * max(uSun.z + 0.15, 0.06); meanT += left * t; meanW += left; left = 0.0; break; }
            was = careful > 0.0 ? max(-k * (0.3 + 0.4 * hurry), least * (0.5 + 3.0 * hurry)) : max(-k * 0.55, 0.02 + t * 0.006) * (1.0 + 5.0 * hurry * hurry);
            careful -= 1.0;
            out1 = k;
            in_ = 0;
            t += was;
            continue;
        }
        // Came in with a stride: go back and feel for the skin, then to just where it lies.
        if (was > 0.0) {
            felt = was <= least || careful > 0.0;
            t -= felt ? was * 0.9 * k / max(k - out1, 1e-4) : was;
            if (!felt) { was = 0.0; careful = 16.0 - 10.0 * hurry; }
            continue;
        }
        float dt = least * (0.9 + 0.2 * n) * (1.0 + 2.0 * (1.0 - left)), a = 1.0 - exp(-uForm.z * smoothstep(0.0, w, k) * dt);
        // The light at the skin step by step, further in at every second one.
        if (in_ < 2 || (in_ & 1) == 1) {
            // Toward the Sun through the cloud, in growing strides; then up and out, how open it lies to the sky. (One loop for both: each call pasted in takes Direct3D's compiler a while.)
            float tau = 0.0, g = 0.022, from = 0.0, shut = 0.0, by = 0.0;
            for (int j = 0; j < uSteps.y + 3; j++) {
                bool sky = j >= uSteps.y;
                float r = sky ? 0.10 * exp2(1.9 * float(j - uSteps.y)) : g, m = sky ? r : from + 0.5 * g;
                vec3 o = p + (sky ? vec3(-0.25 * d.xy, 1.0) * r : uSun * m);
                if (m > 3.0) wide(o.xy, c1, b1); else { c1 = c; b1 = b; }
                float f = clamp(bodyAt(o, max(foot, 0.4 * r), c1, b1, none) / (w + 0.6 * r) + 0.08, 0.0, 1.0);
                if (sky) shut += f * (j == uSteps.y ? 0.5 : 0.8);
                else { tau += f * g; if (from < 0.8) by = tau; from += g; g *= 2.15; }
            }
            tau *= uForm.z;
            by *= uForm.z;
            // (In the folds between two heads the light has lost its way: that is what gives them their round form.)
            float fold = clamp(crease.x, 0.0, 1.0), open = exp(-1.1 * shut) * (1.0 - 0.45 * fold);
            vec3 T = sunAt(p);
            if (uVeil.y > 0.0 && uSun.z > 0.04) T *= exp(-1.1 * veilAt(p.xy + uSun.xy * (uVeil.x - p.z) / uSun.z, 2.0));
            vec3 many = uWhite * (0.11 * P.x * exp(-tau) + (1.0 - 0.58 * fold) * uWhite * (0.30 * P.y * exp(-0.32 * tau) + uWhite * uWhite * 0.48 * P.z * exp(-0.11 * tau)));
            S = T * many + uSkyUp * uWhite * (0.08 + 0.92 * open) * 0.85 + uGlow * uWhite * (0.06 + 0.94 * exp(-0.22 * by)) * (0.25 + 0.75 * open);
        }
        in_++;
        float here = left * a;
        sum += here * S;
        meanT += here * t; meanW += here;
        left -= here;
        t += dt;
    }
    // (Out of steps within the sea, along a crest: the rest is like what was seen last.)
    if (left > 0.04 && t < far && d.z < -0.006) { sum += left * S; meanT += left * t; meanW += left; left = 0.0; }
    // (So deep in that nothing behind can show: what is missing is like what was seen.)
    if (left < 0.04) { sum /= 1.0 - left; left = 0.0; }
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
    gl_FragColor = vec4(min(sum * uGain, vec3(6e4)), 1.0 - left);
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
uniform vec2 uDim;            // what each of the two is kept brighter by, undone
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
    vec4 c = textureLod(uSea, uv, 0.0) * vec4(vec3(uDim.x), 1.0);
    if (uMix.x < 1.0) c = mix(textureLod(uWas, uv, 0.0) * vec4(vec3(uDim.y), 1.0), c, uMix.x);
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
