/**
 * GLSL for the sky view's real surroundings (render/scenery.js, geo/scenery.js): terrain, extruded
 * buildings and street lamps in the place's own metres (x east, y north, z up from the ground at its middle, where one stands
 * but for the moments of a step: uEye).
 *
 * The look is deliberately quiet: faded plaster and dark glass, a low mist that pools on the ground,
 * holds the lamps' light and swallows the distance, long soft shadows from the real Sun or Moon,
 * streets that shine only after real rain, still water, and at night a few lit windows. The façades
 * and the lamps are decoration; shapes, places and weather are data. What the air does to the land it
 * does to the sky behind it too (GROUND_FRAG's veil), so a hill in fog has nothing to stand out against.
 *
 * Fragments end with the tonemapping/colorspace includes (SPEC R6) and output premultiplied colour
 * like the plain ground, which stays behind them (GROUND_FRAG).
 */
import { SMOOTH_FALL_CHUNK } from './sky.glsl.js';
import { SKYGLOW_CHUNK } from './skyglow.glsl.js';
import { ECLIPSE_RING_CHUNK, LAND_LIGHT_CHUNK } from './ground.glsl.js';
import { CLOUD_SHADE_CHUNK } from './cloudscape.glsl.js';
import { RINGS_CHUNK } from './rain.glsl.js';
import { WINTER_CHUNK } from './winter.glsl.js';
import { CODE, CONTOUR, RISE, ROW, WAY, WAYS } from '../../geo/land.js';
import { MATTER_CHUNK } from './matter.glsl.js';

/**
 * Local metres → clip space. Only the view's rotation applies (the globe's camera sits kilometres up);
 * depth has its own near plane and fills the front of the depth range, so it hides whatever the sky
 * wrote there. z is linear in w, so polygons interpolate exactly. Compiled with CAST it draws into the Sun's
 * shadow atlas instead (render/sunshadow.js).
 */
export const PROJECT_CHUNK = /* glsl */`
uniform vec3 uEast;
uniform vec3 uNorth;
uniform vec3 uUp;
uniform vec4 uEye;         // where the eye is (local m); w: how high the ground lies there
const float S_NEAR = 0.25, S_FAR = 160000.0;
invariant gl_Position;                                   // the depth pass and the picture must agree to the last bit
#ifdef CAST
uniform mat4 uCast;
uniform vec3 uCastS;
varying float vCastH;
vec4 sceneryClip(vec3 p) {
    vCastH = dot(p, uCastS) + 3000.0;
    return uCast * vec4(p, 1.0);
}
#else
vec4 sceneryClip(vec3 p) {
    vec3 q = p - uEye.xyz;
    vec4 c = projectionMatrix * vec4(mat3(viewMatrix) * (uEast * q.x + uNorth * q.y + uUp * q.z), 1.0);
    float zn = ((S_FAR + S_NEAR) * c.w - 2.0 * S_FAR * S_NEAR) / (S_FAR - S_NEAR);
    return vec4(c.xy, 0.45 * zn - 0.55 * c.w, c.w);
}
#endif
`;

export const TERRAIN_VERT = /* glsl */`
attribute vec4 aNormal;
attribute vec4 aTone;
varying vec3 vP;
varying vec3 vN;
varying vec4 vTone;
varying float vSeen;
flat varying vec2 vWide;
attribute vec2 aSink;                                    // (geo/sunk.js) 1: this sheet shows the carriageways, 2: calm water, 3: the same under a bridge; how far under the ground it lies here
varying vec2 vSink;
uniform vec3 uSunk;
#ifdef AHEAD
attribute float aLow;
#endif
${PROJECT_CHUNK}
void main() {
    vSink = aSink;
    vWide = vec2(projectionMatrix[0][0], projectionMatrix[1][1]);
    vP = position;
    vN = aNormal.xyz;
    vSeen = aNormal.w;                                   // the share of the sky the hills leave (geo/scenery.js hillMap)
    vTone = aTone;
#ifdef AHEAD
    // (Ahead of the picture goes only its depth: below what is sunk here, or it would hide it; geo/sunk.js lowOver.)
    gl_Position = sceneryClip(position - vec3(0.0, 0.0, mix(min(uSunk.z, 0.25), uSunk.z, aLow)));
#else
    gl_Position = sceneryClip(position);
#endif
}
`;

export const BUILDING_VERT = /* glsl */`
attribute vec4 aWall;
attribute vec4 aTone;
attribute vec4 aFace;
varying vec3 vP;
varying vec4 vWall;
varying vec4 vTone;
flat varying vec4 vFace;
${PROJECT_CHUNK}
void main() {
    vP = position;
    vWall = aWall * 3276.7;                                  // (decimetres; normalized: render/scenery.js speck)
    vTone = aTone;
    vFace = aFace * 255.0;
    gl_Position = sceneryClip(position);
}
`;

/** The light probes (render/irradiance.js), and the lamps' colour. */
export const PROBES_CHUNK = /* glsl */`
const vec3 LAMP = vec3(1.0, 0.66, 0.35);
const int GI_N = 80, GI_LAYERS = 6;
const float GI_BOX = 240.0;
float groundAt(vec2 p) { return textureLod(uGroundN, p / uMapM.x + 0.5, 0.0).r; }
vec3 probesAt(vec3 p, vec3 n) {
    vec3 q = p + n * vec3(2.2, 2.2, 0.8);
    float f = clamp(log2(max((q.z - groundAt(q.xy) + 2.0) / 3.0, 1.0)), 0.0, float(GI_LAYERS) - 1.001), l = floor(f), k = f - l;
    float inset = 0.5 / float(GI_N);
    vec2 uv = clamp(q.xy / (2.0 * GI_BOX) + 0.5, inset, 1.0 - inset);
    vec2 a = vec2((uv.x + l) / float(GI_LAYERS), uv.y), b = a + vec2(1.0 / float(GI_LAYERS), 0.0);
    vec4 r = mix(textureLod(uGiR, a, 0.0), textureLod(uGiR, b, 0.0), k), g = mix(textureLod(uGiG, a, 0.0), textureLod(uGiG, b, 0.0), k), h = mix(textureLod(uGiB, a, 0.0), textureLod(uGiB, b, 0.0), k);
    // (Four numbers a colour cannot follow a strong light from one side: away from it they would dip under 0.)
    vec3 mean = vec3(r.x, g.x, h.x);
    return max(mean + 0.6667 * vec3(dot(r.yzw, n), dot(g.yzw, n), dot(h.yzw, n)), mean * 0.32);
}
`;
/**
 * How much of a pixel is soft light, not the Sun's, its own or the mist's (render/ambient.js). What mirrors nothing says so in its alpha, a little
 * above 1; what mirrors, and leaves, whose alpha adds up, are judged by their brightness.
 */
export const SOFT_CHUNK = /* glsl */`
float softAlpha(float s) { return 1.13 - 0.12 * s; }
float softOf(float a, vec3 c, float air) {
    if (a > 1.004 && a < 1.15) return clamp((1.13 - a) / 0.12, 0.0, 1.0);
    return exp(-air) * (1.0 - 0.75 * smoothstep(0.10, 0.60, dot(c, vec3(0.2126, 0.7152, 0.0722)))) * (a < 1.0 ? 1.0 : 0.6);
}
`;

/**
 * Shared shading: ground maps, soft shadows, sky visibility, the air. SHADOW_STEPS (per tier, 0 = none)
 * and AIR_STEPS (lamplight in the mist). The fragment's alpha is 1 − its mirror strength: the
 * screen-space pass (render/air.js) reads it and adds what the mirrored ray meets.
 */
const SHADE_CHUNK = /* glsl */`
uniform vec3 uKeyDir;      // the Sun or the Moon in local axes
uniform vec3 uKeyCol;      // its light on a surface facing it
uniform vec3 uKeyHigh;     // … and on the peaks, where a low Sun has less air to cross
uniform vec3 uAmbient;     // sky light on open, level ground
uniform vec3 uBounce;      // light coming back from the ground and the walls
uniform float uSettle;     // how much farther open the eye still is for the shade than it will be here (1: as far)
uniform vec4 uGlow;        // xy: toward the twilight glow; z: its strength
uniform vec3 uGlowCol;
uniform float uNightK;     // 0 by day … 1 when the lamps are on
uniform float uReveal;     // 0 … 1 as the place appears out of the mist
uniform float uEnter;      // 0 … 1 on the way down from the globe
uniform vec4 uRect;        // the ground the vector tiles cover: west, south, east, north (m)
uniform float uWet;        // the film on everything that rain reaches: 0 dry … 1 dark and glossy
uniform float uPool;       // the water standing in the low spots, 0…1
uniform float uSnow;       // snow lying, 0…1
uniform float uSeed;       // other noise for every frame that is averaged
uniform float uOpaque;     // 1 once revealed: alpha carries the mirror strength
uniform sampler2D uCoverN;
uniform sampler2D uCoverF;
uniform sampler2D uReliefN;
uniform sampler2D uReliefF;
uniform vec4 uMapM;        // extent (m) and cell (m) of the near and the far ground map
uniform float uTopM;       // no building stands higher
uniform highp sampler2DShadow uCastMap;   // the Sun's shadow atlas (render/sunshadow.js): depth …
uniform highp sampler2D uCastH;           // … and how high the caster stands toward the light, + 3000 m
uniform vec3 uCastX;
uniform vec3 uCastY;
uniform vec3 uCastS;       // the light's direction when the atlas was drawn
uniform vec4 uCastE;       // half widths of its four squares (m)
uniform float uCastPx;     // texels along a square
uniform float uSunSoft;    // how fast a shadow's edge widens with the caster's distance
uniform highp sampler3D uHills;           // geo/scenery.js hillMap
uniform vec2 uKeyAzAlt;    // the light's azimuth (turns) and altitude (degrees)
uniform float uHilly;      // 0: it stands above every hill, wherever one looks from
uniform sampler2D uGroundN; // over the near map: the bare ground's height, and how leafy the air is above it
uniform sampler2D uGiR;    // the light probes (render/irradiance.js), one texture a colour: mean, then the slope along x, y, z
uniform sampler2D uGiG;
uniform sampler2D uGiB;
uniform float uGiOn;
uniform float uNoon;       // how far the day's own colours are in (render/scenery.js)
uniform vec2 uGold;        // a low Sun in fair weather: how much of it; how much of that is morning (render/moods.js goldAt)
uniform vec3 uGoldCol;     // the light of the burning half of the sky on what faces it
uniform float uOver;       // an overcast day, 0…1
uniform vec3 uFlashL;      // where the lightning is (local axes); its light: uFlash (ground.glsl.js)
uniform vec4 uEye;         // where the eye is (local m); w: how high the ground lies there, for all that counts from the street
uniform vec2 uCastO;       // the middle of the shadow atlas, along uCastX and uCastY (m)
varying vec3 vP;

float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float hash1(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float grain(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash1(vec3(i, 1.0)), hash1(vec3(i + vec2(1.0, 0.0), 1.0)), f.x),
        mix(hash1(vec3(i + vec2(0.0, 1.0), 1.0)), hash1(vec3(i + 1.0, 1.0)), f.x), f.y);
}
float nearK(vec2 p) {
    vec2 a = abs(p);
    return 1.0 - smoothstep(0.42, 0.49, max(a.x, a.y) / uMapM.x);
}
#ifdef GI_PASS
vec4 coverAt(vec2 p) { return textureLod(uCoverN, p / uMapM.x + 0.5, 0.0); }
#else
vec4 coverAt(vec2 p) {
    vec4 f = texture(uCoverF, p / uMapM.z + 0.5);
    float k = nearK(p);
    return k > 0.0 ? mix(f, texture(uCoverN, p / uMapM.x + 0.5), k) : f;
}
#endif
// Highest surface (x) and canyon depth (y, geo/scenery.js canyonDepth), read s metres coarse.
#ifdef GI_PASS
vec2 reliefAt(vec2 p, float s) { return textureLod(uReliefN, p / uMapM.x + 0.5, log2(max(s / uMapM.y, 1.0))).xy; }   // the probes stay on the near map
#else
vec2 reliefAt(vec2 p, float s) {
    vec2 h;
    if (nearK(p) > 0.5) h = textureLod(uReliefN, p / uMapM.x + 0.5, log2(max(s / uMapM.y, 1.0))).xy;
    else h = textureLod(uReliefF, p / uMapM.z + 0.5, log2(max(s / uMapM.w, 1.0))).xy;
    return h;
}
#endif
// How much of a soft light along L reaches p, past the buildings and hills on the maps. (from: nothing stands nearer than that; it looks 650 times as far.)
float reach(vec3 p, vec3 L, float hard, float from) {
    float vis = 1.0;
#if SHADOW_STEPS > 0
    float lh = max(length(L.xy), 1e-3);
    vec2 dir = L.xy / lh;
    float slope = L.z / lh;
    float grow = exp(6.477 / float(SHADOW_STEPS)), gap0 = 1.0, t0 = 0.0;
    float t = from * mix(1.0, grow, fract(ign(gl_FragCoord.xy) + uSeed));   // the steps' bands dissolve into fine grain
    for (int i = 0; i < SHADOW_STEPS; i++) {
        vec2 q = p.xy + dir * t;
        float z = p.z + slope * t;
        if (p.z + slope * t0 > uTopM || max(abs(q.x), abs(q.y)) > 0.49 * uMapM.z) break;
        float gap = z - reliefAt(q, t * (grow - 1.0) * 0.6).x;
        // (Hills go on where the look ends: they fade out over the last 40 m, by how high the ray meets them, or their mirror would end in a dotted line.)
        vis = min(vis, max(0.5 + hard * gap / (t + 3.0), 1.0 - 0.025 * (uTopM - z + slope * (t - t0) * clamp(-gap / max(gap0 - gap, 1e-3), 0.0, 1.0))));
        if (vis <= 0.0) break;
        gap0 = gap; t0 = t;
        t *= grow;
    }
#endif
    return smoothstep(0.0, 1.0, vis);
}
// Whether something stands within a few metres of a spot, toward where a ray that climbs by up a metre goes.
bool footed(vec3 p, vec2 to, float up) {
    vec2 dir = to / max(length(to), 1e-3);
    float j = 0.75 + 0.5 * fract(ign(gl_FragCoord.xy) + uSeed);
    for (int i = 0; i < 3; i++) { float t = (i == 0 ? 0.35 : i == 1 ? 1.1 : 2.4) * j; if (reliefAt(p.xy + dir * t, 0.0).x > p.z + up * t + 0.1) return true; }
    return false;
}
// The sky seen from height z above the street of a canyon this deep. Only a light touch of it shades
// surfaces (streetAo); the soft shade where surfaces meet is the air pass's (render/air.js), on both alike.
float openSky(float depth, float z) { return 1.0 / (1.0 + 0.075 * max(depth - z, 0.0)); }
float streetAo(float depth, float z) { return 0.70 + 0.30 * openSky(depth, z); }

vec3 lit(vec3 albedo, vec3 n, float ao, float shadow) {
    float glow = max(dot(n.xy, uGlow.xy) * 0.7 + 0.3, 0.0) * uGlow.z;
    float skyw = 0.62 + 0.38 * n.z;
    return albedo * (uKeyCol * max(dot(n, uKeyDir), 0.0) * shadow
        + uAmbient * skyw * ao + uGlowCol * glow * ao
        + uBounce * (1.0 - 0.6 * n.z) * (0.35 + 0.65 * ao));
}
// The one place surfaces get their light from. sunAt: how much of the key light (Sun or Moon) reaches p on a
// surface facing n. indirect: the light arriving there from the sky, the lit ground and walls, and (night)
// the lamps, already over pi: colour = albedo * (uKeyCol * N.L * sunAt + indirect).
// The hills' shadow: is the light above the terrain's horizon as seen from here? Half a degree soft. Higher
// ground looks farther round the Earth, so a peak keeps the Sun when the valley has lost it.
float hillShade(vec3 p) {
    float v = log2(max(1.0 + length(p.xy) / 40.0, 1.0)) / 11.358;
    float h = textureLod(uHills, vec3(atan(p.x, p.y + 1e-5) / 6.2831853, v, uKeyAzAlt.x), 0.0).r;
    h = h * h * 60.0;
    return smoothstep(h - 0.45, h + 0.35, uKeyAzAlt.y + 0.032 * sqrt(max(p.z, 0.0)));
}
// Light and shade alone are two colours, and a picture of two colours is flat. Where light ends it runs on into the shade, red the farthest: a rim of rose, violet behind it, and only far in
// the deep blue. gRim: how much of what lies within a hand's breadth is sunny; gNear: within some paces. (Worked out with the shadow, castShade; High and Max.)
#ifndef RIM_TAPS
#define RIM_TAPS 0
#endif
float gRim = 0.0, gVeil = 1.0, gLace = 0.0;             // (gVeil: what clouds and hills let through, which take light away everywhere and have no edge here; gLace: how much of the shade is a tree's)
#ifdef LEAFY
float gNear = 0.5;
#else
float gNear = 0.0;                                     // (what turns its back to the Sun never asks: far in, or it would blush the moment the Sun has passed it)
#endif
#if RIM_TAPS > 0
vec3 rimOf(vec3 n, float s) {
    float k = max(uNoon, 0.7 * uGold.x) * gVeil, nl = max(dot(n, uKeyDir), 0.0);
    s = min(s / max(gVeil, 1e-3), 1.0);                      // what stands near by leaves of the light: under a cloud all the ground round a railing would be a rim
    // (In the half shade itself the three colours end one after the other; on the sunny side of it the light is already a little of peach.)
    vec3 ends = vec3(pow(max(s, 1e-4), 0.62), pow(max(s, 1e-4), 1.45), pow(max(s, 1e-4), 1.05)) - s, peach = -vec3(0.0, 0.10, 0.17) * s * (1.0 - gRim);
    return uKeyCol * nl * k * (0.6 * ends * (1.0 - gRim * gRim) + peach + vec3(0.175, 0.058, 0.098) * (1.0 - 0.8 * gLace) * gRim * (1.0 - s) * (1.0 - smoothstep(0.7, 1.0, gRim)));
}
#else
vec3 rimOf(vec3 n, float s) { return vec3(0.0); }
#endif
// The shadow atlas: a look round for casters tells how far the nearest stand, their distance how soft the edge is.
float castShade(vec3 p, vec3 n) {
    vec3 q = vec3(dot(p, uCastX) - uCastO.x, dot(p, uCastY) - uCastO.y, dot(p, uCastS));
    float far = max(abs(q.x), abs(q.y));
    int i = far < uCastE.x * 0.93 ? 0 : far < uCastE.y * 0.95 ? 1 : far < uCastE.z * 0.95 ? 2 : 3;
    float E = uCastE[i], tx = 2.0 * E / uCastPx;
    gRim = gNear = 1.0;
    if (far > E * 0.97) return 1.0;
    // Off the surface by a texel or two, or every wall would shade itself in stripes.
    float lean = 1.0 - clamp(dot(n, uCastS), 0.0, 1.0);
    vec3 o = n * tx * (0.6 + 1.9 * lean);
    q += vec3(dot(o, uCastX), dot(o, uCastY), dot(o, uCastS));
    vec2 mid = vec2(i & 1, i >> 1) * 0.5 + 0.25, c = q.xy / E * 0.25 + mid;
    float k = 0.25 / E, z = 0.5 - (q.z + tx * 0.35 + 0.012) / 6000.0, edge = 0.2485;
#if SUN_TAPS > 1
    // (All looks turned by one angle: a sine and a cosine for each cost more than the looks.)
    float turn = 6.2831853 * fract(ign(gl_FragCoord.xy) + uSeed), ct = cos(turn), st = sin(turn), sum = 0.0, hits = 0.0, wide = min(max(uSunSoft * 90.0, 2.0 * tx), E * 0.05);
    for (int j = 0; j < SUN_TAPS / 2 + 1; j++) {
        float a = 2.3999632 * float(j), r = sqrt(max((float(j) + 0.5) / float(SUN_TAPS / 2 + 1), 0.0)) * wide * k;
        float h = textureLod(uCastH, mid + clamp(c - mid + mat2(ct, st, -st, ct) * vec2(cos(a), sin(a)) * r, -edge, edge), 0.0).r - 3000.0 - q.z;
        if (h > 0.4) { sum += h; hits += 1.0; }
    }
    float soft = hits > 0.0 ? sum / hits * uSunSoft : 0.0, s = 0.0;
    float rad = clamp(soft, tx * (RIM_TAPS > 0 ? 1.6 : 0.75), max(wide, tx * 1.6)) * k;      // (never finer than the atlas, or its texels show as teeth)
    for (int j = 0; j < SUN_TAPS; j++) {
        float a = 2.3999632 * float(j), r = sqrt(max((float(j) + 0.5) / float(SUN_TAPS), 0.0)) * rad;
        s += textureGrad(uCastMap, vec3(mid + clamp(c - mid + mat2(ct, st, -st, ct) * vec2(cos(a), sin(a)) * r, -edge, edge), z), vec2(0.0), vec2(0.0));
    }
#if RIM_TAPS > 0
    // (Beyond some eighty metres a rim is finer than a pixel.)
    float a0 = 0.0, a1 = 0.0;
    if (i > 1) { gRim = gNear = s / float(SUN_TAPS); return gRim; }
    for (int j = 0; j < RIM_TAPS; j++) {
        float a = 2.3999632 * float(j) + 1.0, r = sqrt((float(j) + 0.5) / float(RIM_TAPS));
        vec2 d = mat2(ct, st, -st, ct) * vec2(cos(a), sin(a)) * r * k;
        a0 += textureGrad(uCastMap, vec3(mid + clamp(c - mid + d * 0.42, -edge, edge), z), vec2(0.0), vec2(0.0));
        a1 += textureGrad(uCastMap, vec3(mid + clamp(c - mid + d * 3.2, -edge, edge), z), vec2(0.0), vec2(0.0));
    }
    gRim = a0 / float(RIM_TAPS); gNear = a1 / float(RIM_TAPS);
#ifndef LEAFY
    // (Under a tree all is edge. A rim round every fleck of light would be a pink shade.)
    if (gRim > 0.0 && gRim < 1.0) gLace = textureLod(uGroundN, (p.xy + uCastS.xy / max(uCastS.z, 0.3) * 5.0) / uMapM.x + 0.5, 0.0).g;
#endif
#endif
    return s / float(SUN_TAPS);
#else
    return textureGrad(uCastMap, vec3(c, z), vec2(0.0), vec2(0.0));   // (Direct3D has no other way to compare without derivatives)
#endif
}
// (free: nothing stands that could throw a shadow there.)
float sunOn(vec3 p, vec3 n, bool free) {
    if (dot(uKeyCol + uKeyHigh, vec3(1.0)) < 1e-4) return 0.0;
    float s = uHilly > 0.0 ? hillShade(p) : 1.0;
    if (s <= 0.0 || dot(n, uKeyDir) <= 0.0) return 0.0;
    // (A Sun this low shines in under the clouds.)
    gVeil = s * mix(cloudShade(p.xy - uEye.xy), 1.0, 0.7 * uGold.x);
    return gVeil * (free ? 1.0 : castShade(p, n));
}
float sunAt(vec3 p, vec3 n) { return sunOn(p, n, false); }
// How much of the light the hills and the clouds let through to p, whatever stands near by.
float sunOver(vec3 p) { return dot(uKeyCol + uKeyHigh, vec3(1.0)) < 1e-4 ? 0.0 : (uHilly > 0.0 ? hillShade(p) : 1.0) * mix(cloudShade(p.xy - uEye.xy), 1.0, 0.7 * uGold.x); }
// How open the low sky toward dir is over the roofs, seen from p: 0 behind houses … 1. (Up to the medium tier the street's depth must do.)
float overRoofs(vec3 p, vec2 dir) {
#ifdef OPEN_SKY
    return OPEN_SKY;                                         // (leaves, which lie many deep, where that would cost too much)
#elif SHADOW_STEPS > 16
    float steep = 0.0;
    for (float t = 5.0; t < 60.0; t *= 3.0) steep = max(steep, (reliefAt(p.xy + dir * t, t * 0.35).x - p.z) / t);
    return 1.0 - smoothstep(0.02, 0.75, steep);
#else
    float open = openSky(reliefAt(p.xy, 3.0).y, max(p.z - uEye.w, 0.0));
    return open * open;
#endif
}
// A low Sun's sky is a lamp of its own: the burning side of it lights what looks that way over the roofs across the street, so a
// wall in the shade of others still glows, the more the higher up; what is turned away has the rose of the other horizon.
// (open: how open the low sky is there, for what faces n.)
vec3 gild(vec3 n, float open) {
    float to = dot(n.xy, uGlow.xy), face = max(0.36 + 0.64 * to, 0.0);
    return (uGoldCol * face * face + dot(uGoldCol, vec3(0.3)) * mix(vec3(0.58, 0.27, 0.44), vec3(0.17, 0.25, 0.50), RIM_TAPS > 0 ? uNoon : 0.0) * smoothstep(0.45, 1.0, -to)) * (0.10 + 0.90 * open);
}
float gildOpen(vec3 p, vec3 n) { return overRoofs(p + vec3(n.xy * 1.6, 0.0), dot(n.xy, uGlow.xy) > -0.45 ? uGlow.xy : n.xy); }
vec3 gilded(vec3 p, vec3 n) {
    if (uGold.x <= 0.0) return vec3(0.0);
    return gild(n, gildOpen(p, n));
}
${PROBES_CHUNK}#ifndef GI_PASS
// By day what the Sun does not reach is blue and violet, whatever the walls across the street send back.
vec3 cool() { return mix(vec3(1.0), RIM_TAPS > 0 ? vec3(0.98, 1.10, 1.46) : vec3(1.26, 1.33, 1.50), uNoon); }
// But noon's shade is full of thrown light. Where the Sun lies on the ground before a wall, that ground lights the wall from
// below: cream from paving, green from a lawn, blue from the road; and under and beside leaves the shade itself is green. So a wall
// in shade goes from warm at its foot to cool at its top.
vec3 thrown(vec3 p, vec3 n) {
    vec3 c = vec3(0.0);
    // (A house's breadth off nobody tells what lights a wall in shade; it fades out there.)
    float near = 1.0 - smoothstep(0.55, 1.0, length(p.xy - uEye.xy) / THROWN_M);
    if (uNoon > 0.0 && near > 0.0) {
        vec2 g0 = textureLod(uGroundN, (p.xy + n.xy * 2.0) / uMapM.x + 0.5, 0.0).rg;
        float up = max(p.z - g0.x, 0.0), turned = 1.0 - max(n.z, 0.0);
#if SUN_TAPS > 1 && !defined(LEAFY)
        if (turned > 0.05 && up < 30.0) {
            // Looks along the ground, the farther out the higher on the wall one stands; scattered, or every edge of
            // the shade out there would show as a line on the wall.
            float turn = fract(ign(gl_FragCoord.xy + 5.0) + uSeed);
            for (int i = 0; i < THROWN; i++) {
                float k = (float(i) + turn) / float(THROWN), w = (0.5 + 9.0 * k * k) * (1.0 + 0.10 * up), side = (fract(turn * 7.0 + float(i) * 0.618) - 0.5) * (2.0 + 1.4 * w);
                vec2 at = p.xy + n.xy * w + vec2(-n.y, n.x) * side;
                vec3 q = vec3(at, groundAt(at) + 0.15), o = vec3(dot(q, uCastX) - uCastO.x, dot(q, uCastY) - uCastO.y, dot(q, uCastS));
                float far = max(abs(o.x), abs(o.y));
                int j = far < uCastE.x * 0.95 ? 0 : far < uCastE.y * 0.95 ? 1 : far < uCastE.z * 0.95 ? 2 : 3;
                float E = uCastE[j], sun = far > E * 0.97 ? 1.0 : textureGrad(uCastMap, vec3(o.xy / E * 0.25 + vec2(j & 1, j >> 1) * 0.5 + 0.25, 0.5 - o.z / 6000.0), vec2(0.0), vec2(0.0));
                vec4 on = textureLod(uCoverN, at / uMapM.x + 0.5, 1.0);
                c += sun * mix(mix(vec3(0.46, 0.37, 0.25), vec3(0.17, 0.20, 0.27), smoothstep(0.3, 0.7, on.r)), vec3(0.22, 0.36, 0.06), smoothstep(0.3, 0.7, on.g));
            }
            c *= turned * exp(-up / 7.5) / float(THROWN) * cloudShade(p.xy - uEye.xy + n.xy * 4.0);
        }
#else
        c = vec3(0.16, 0.13, 0.09) * turned * exp(-up / 7.5) * smoothstep(0.0, 0.2, uKeyDir.z);
#endif
        // Light that has come through leaves, or off them: it hangs about the crowns and fills what they shade.
        c += vec3(0.085, 0.175, 0.020) * g0.y * exp(-up / 9.0) * (0.7 + 0.3 * n.z);
    }
    return uKeyCol * uKeyDir.z * c * (uNoon * near);
}
#endif
#ifdef GI_PASS
vec3 indirect(vec3 p, vec3 n) { return (uGiOn > 0.0 ? probesAt(p, n) : uAmbient * (0.62 + 0.38 * n.z)) + gilded(p, n); }
#else
vec3 indirect(vec3 p, vec3 n) {
    vec3 c = vec3(0.0);
    float in01 = 0.0;
#ifdef GI
    vec2 far = abs(p.xy) / GI_BOX;
    in01 = uGiOn * (1.0 - smoothstep(0.80, 0.97, max(far.x, far.y)));
#endif
    if (in01 < 1.0) {
        float ao = streetAo(reliefAt(p.xy + n.xy * 2.2, 3.0).y, max(p.z - uEye.w, 0.0));
        float glow = max(dot(n.xy, uGlow.xy) * 0.7 + 0.3, 0.0) * uGlow.z;
        float up = max(p.z - reliefAt(p.xy, 0.0).x, 0.0);
        c = uAmbient * (0.62 + 0.38 * n.z) * ao + uGlowCol * glow * ao + uBounce * (1.0 - 0.6 * n.z) * (0.35 + 0.65 * ao)
            + skyglowGround() * 4.0 * ao + LAMP * coverAt(p.xy + n.xy * 1.5).a * uNightK * 1.2 * exp(-up / 5.5);
    }
#ifdef GI
    if (in01 > 0.0) {
        // (Never quite dark: at the bottom of the deepest street the eye still makes out a fifth of the sky's light.)
        vec3 near = probesAt(p, n) + skyglowGround() * 3.0, least = uAmbient * 0.20 + 1e-4;
        c = mix(c, near + least * least / (near + least), in01);
    }
#endif
    c *= uSettle;
    // Under a deck the light falls from above, three times what comes from the sides, and leans to where the Sun hides: warm from
    // there, cold from the other side.
    if (uOver > 0.0) c *= mix(vec3(1.0), (0.96 + 0.22 * n.z + 0.20 * dot(n.xy, uGlow.xy)) * mix(vec3(0.93, 0.99, 1.08), vec3(1.08, 1.01, 0.90), 0.5 + 0.5 * dot(n.xy, uGlow.xy)), uOver);
    c = c * cool() + thrown(p, n);
#if RIM_TAPS > 0
    // The shade has colours of its own: violet beside the light, navy far in, and slow turns to teal and to plum, or a large one would be one flat sheet.
    if (uNoon > 0.0) {
        float turns = grain((p.xy + uWalk) * 0.13 + p.z * 0.21);
        c *= mix(vec3(1.0), mix(mix(vec3(0.70, 0.92, 1.26), vec3(1.07, 0.92, 1.19), smoothstep(0.0, 0.40, gNear)) * mix(vec3(0.88, 1.07, 1.06), vec3(1.12, 0.94, 1.02), smoothstep(0.25, 0.75, turns)), vec3(1.0), smoothstep(0.45, 0.95, gNear)), uNoon * 0.9);
    }
#endif
#ifndef GILD_LATER
    c += gilded(p, n);
#endif
    // Out of the whole cloud, most from where it strikes: hardly a shadow, but the depth of a street.
    if (uFlash.r > 0.0) c += uFlash.rgb * (0.17 + 0.05 * n.z + 0.20 * max(dot(n, uFlashL), 0.0)) * streetAo(reliefAt(p.xy + n.xy * 2.2, 3.0).y, max(p.z - uEye.w, 0.0));
    return c;
}
#endif
// By day nothing is a neutral grey: what has no colour of its own leans to cream or to blue, each thing its own way.
vec3 tinge(vec3 c, float lean) {
    float most = max(c.r, max(c.g, c.b)), least = min(c.r, min(c.g, c.b));
    return c * mix(vec3(1.0), mix(vec3(0.90, 0.99, 1.14), vec3(1.07, 1.00, 0.88), lean), uNoon * (1.0 - smoothstep(0.08, 0.34, (most - least) / max(most, 1e-3))));
}
// Water in the pores lets light in and not out: what drinks it turns dark and deep in colour, never grey. k: how wet; keep: what is left, soaked.
vec3 soaked(vec3 c, float k, float keep) {
    if (k <= 0.0) return c;
    float l = max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
    return c * mix(vec3(1.0), keep * (0.24 + 0.76 * sqrt(clamp(c / l, 0.0, 8.0))), k);
}
// How much white frost is left where so much Sun falls.
float hoarLeft(float sun) { return 1.0 - 0.9 * sun * smoothstep(0.03, 0.14, uKeyDir.z) * (1.0 - uNightK); }
vec3 shade(vec3 albedo, vec3 p, vec3 n) { float s = sunAt(p, n); return albedo * (uKeyCol * max(dot(n, uKeyDir), 0.0) * s + indirect(p, n)); }      // (the Sun first: indirect() goes by what it found)
// Seen edge-on, a multisampled triangle's colours are extrapolated far past its corners: under 0 the power is NaN, over 1 it
// can overflow a half float, and the bloom makes a false sun of that one sample.
vec3 plaster(vec3 srgb) { return pow(clamp(srgb, 1e-4, 1.0), vec3(2.2)); }
// Quiet colours for the land: most of the hue goes, the rest leans to dusk.
vec3 hush(vec3 srgb, float keep) {
    vec3 c = plaster(srgb);
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    return mix(vec3(l) * vec3(0.95, 0.99, 1.09), c, keep);
}
// The sky a mirror or a window sees toward R (local axes): the one drawn overhead, with its clouds.
vec3 skyToward(vec3 R) { return skyAt(uEast * R.x + uNorth * R.y + uUp * R.z, 0.8); }
// Lamplight hanging in the mist between the eye and the surface. (Only while the place appears: after that the air pass lays it over everything at once, render/air.js.)
vec3 lampAir(vec3 e, float r) {
#if AIR_STEPS > 0
    if (uNightK <= 0.0 || uFogL.a >= 1.0 || uBeams > 0.5) return vec3(0.0);        // (in deep fog a lamp's own glow and the banks do this)
    float far = min(r, 380.0), sum = 0.0, a = 0.0;
    float j = fract(ign(gl_FragCoord.xy) + uSeed);
    for (int i = 0; i < AIR_STEPS; i++) {
        float b = far * pow(max((float(i) + 0.35 + 0.65 * j) / float(AIR_STEPS), 0.0), 1.6);
        vec3 q = uEye.xyz + e * b;
        // Read as coarse as the step is long: a sharper read turns the jitter into a hatch.
        float w = 0.45 * (b - a);
        float l = nearK(q.xy) > 0.5 ? textureLod(uCoverN, q.xy / uMapM.x + 0.5, max(log2(max(w / uMapM.y, 1.0)), 3.5)).a
            : textureLod(uCoverF, q.xy / uMapM.z + 0.5, max(log2(max(w / uMapM.w, 1.0)), 0.8)).a;
        sum += l * exp(-max(q.z - uEye.w - 2.0, 0.0) / 7.0 - uMist.x * b) * (b - a);
        a = b;
    }
    return LAMP * sum * min(uMist.x, 0.006) * 5.0 * uNightK * (1.0 - uFogL.a);
#else
    return vec3(0.0);
#endif
}
// By day the distance stands in planes, one behind the other: from a hundred metres on each is paler and bluer than
// the one before it, and all of them are a step under the sky they stand against. The air that does it lies low:
// peaks rise out of it, and high places have less of it. (After mistLight, which read that sky.)
// What rises high stands against a deeper sky than the horizon's, with all of its air before it: no tower is paler than that.
vec3 planes(vec3 c, float r, vec3 d) {
    if (r < 100.0) return c;
    const vec3 Y = vec3(0.2126, 0.7152, 0.0722);
    float up = smoothstep(0.03, 0.22, dot(d, uUp));
    if (up > 0.0) {
        vec3 there = skyAt(d, 3.4);
        mistBack = mix(mistBack, there * min(1.0, dot(mistBack, Y) / max(dot(there, Y), 1e-4)), up);
    }
    vec3 back = mix(mistBack, dot(mistBack, Y) * vec3(0.62, 0.98, 1.56), 0.5);
    float h = max(vP.z, 1.0) / 350.0, thick = uMist.z * 19.0 * (1.0 - exp(-h)) / h;
    vec3 far = RIM_TAPS > 0 ? mix(vec3(0.80, 0.87, 0.95), vec3(0.95, 0.97, 0.98), smoothstep(600.0, 12000.0, r)) : mix(vec3(0.58, 0.72, 0.86), vec3(0.94, 0.96, 0.98), smoothstep(1000.0, 24000.0, r));
    return mix(c, back * far, uNoon * 0.68 * (1.0 - exp((100.0 - r) * thick)));
}
float soft = 1.0;
// (hard: what of its colour c is no soft light.)
void harden(vec3 hard, vec3 c) { soft = 1.0 - clamp(dot(hard, vec3(0.2126, 0.7152, 0.0722)) / max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-4), 0.0, 1.0); }
${SOFT_CHUNK}// What the air does to a surface r metres away: haze first, then the mist that pools on the ground and
// thins with height (LAND_LIGHT_CHUNK's throughAir and mistLight, the sky's own).
vec4 finish(vec3 c, vec3 dW, vec3 e, float r, float mirrorK) {
    float H = uMist.y, a = uEyeM / H, b = max(vP.z - uEye.w, -40.0) / H;
    float k = abs(b - a) < 1e-3 ? exp(-a) : (exp(-a) - exp(-b)) / (b - a);
    float low = uMist.x * k * r, haze = uMist.z * r;
    if (uBlow.w > 0.0 && r < 400.0) low += driven(vP.xy, nearK(vP.xy) > 0.5 ? vP.z - groundAt(vP.xy) : 0.0, -e.z, r) * (1.0 - smoothstep(200.0, 400.0, r));
    vec3 mist = mistLight(dW);
    c = mix(c, vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), 0.55 * uFogL.a);      // (in fog only the lamps have a colour)
    c = mix(planes(throughAir(c, dW, haze), r, dW), mist, 1.0 - exp(-low));
    // A place comes out of the mist at first; what stands high in it comes out of the sky it stands against, or a tower would shine white before the blue.
    float clear = exp(-low - haze);
    if (uReveal < 1.0) {
        float up = smoothstep(0.02, 0.16, dot(dW, uUp));
        float come = exp((uReveal - 1.0) * (0.6 + 5.0 * smoothstep(5.0, 400.0, r)));
        c = mix(up > 0.0 ? mix(mist, skyAt(dW, 1.0), up) : mist, c, come);
        clear *= come;                                       // (nor does water mirror through that mist)
    }
    float A = uCover * smoothstep(0.0, 0.35, uReveal) * uEnter;
    vec3 o = (c + lampAir(e, r)) * A * uDisplay;
    return vec4(o, uOpaque <= 0.5 ? A : mirrorK > 0.004 ? 1.0 - clamp(mirrorK * clear, 0.0, 0.98) : softAlpha(soft * clear));
}
`;

/** The grid of light probes (render/irradiance.js): probes across, layers up, half its width (m). */
export const GI_N = 80, GI_LAYERS = 6, GI_BOX = 240;

/** Everything a surface of the surroundings needs: the light, the air, the maps. */
export const FRAG_HEAD = /* glsl */`
${SMOOTH_FALL_CHUNK}
${ECLIPSE_RING_CHUNK}
${SKYGLOW_CHUNK}
${LAND_LIGHT_CHUNK}
${CLOUD_SHADE_CHUNK}
${WINTER_CHUNK}
${SHADE_CHUNK}
`;

/**
 * sceneryClip(), and all of FRAG_HEAD's light for a vertex shader: leaves and twigs are smaller than anything in the light from all sides, the hills' or the
 * clouds' shade, and many lie one behind the other in a pixel. Their corners look those up (indirect, sunOver), their pixels only what is near (castShade).
 * What a corner works out reaches the pixels as `centroid varying`: a sample at the edge of a twig thinner than a pixel would else carry it on far past the
 * corners, to black and white dots. The low Sun's gold is too sharp for a corner (on a far tree it would lie on both sides or on none): the pixels add it (gild).
 * (No pixel here to turn the looks by, nor a new turn with every frame, or whole tufts would flicker; and no other level of a texture. `own`: the uniforms the shader names for its shadow pass, which has none of this.)
 */
export const litVert = (own) => /* glsl */`
#ifdef CAST
${own}
varying vec3 vP;
${PROJECT_CHUNK}
#else
#define GILD_LATER
${FRAG_HEAD.replace('fract(ign(gl_FragCoord.xy) + uSeed), ct', '0.37, ct').replace(/gl_FragCoord\.(xy|yx)/g, 'vec2(0.0)').replace('a * 0.12, 0.3)', 'a * 0.12)')}
${PROJECT_CHUNK.replace(/^uniform (vec3 (uEast|uNorth|uUp)|vec4 uEye);.*\n/gm, '')}
#endif
`;

/** View direction and distance; sets landLight's globals, which only skyAt() without a light probe asks for here (80 lines a pixel for nothing else). */
export const VIEW_CHUNK = /* glsl */`
    vec3 v = vP - uEye.xyz;
    float r = length(v);
    vec3 e = v / max(r, 1e-3);
    vec3 dW = uEast * e.x + uNorth * e.y + uUp * e.z;
    if (uProbe < 0.5) landLight(dW, clamp(e.z, -1.0, 0.0));
`;

/** Lamps in view that a wet street throws back, at most (the tier's own number: LAMPS). */
export const STREAKS = 24;
/** What water on the street does with light: all of it behind uWet. */
export const WET_CHUNK = /* glsl */`
uniform vec4 uStreak[LAMPS];   // place (m); how far its light runs toward the viewer before a house stops it
uniform int uStreaks;
uniform sampler2D uSoak;       // geo/scenery.js soakMap
uniform float uLeafy;          // how much of their leaves the trees have
uniform float uPxPerRad;
// Light from L off a wet surface (GGX over its 1/pi). m: the normal; a: how rough, and half as rough again along the look.
float thrownBack(vec3 m, vec3 e, vec2 along, vec3 L, float a) {
    vec3 h = L - e;
    h.xy -= along * dot(h.xy - m.xy * h.z, along) * 0.38;
    h = normalize(h);
    float nh = max(dot(m, h), 0.0), nl = max(dot(m, L), 0.0), nv = max(-dot(m, e), 0.02), a2 = a * a, q = 1.0 - nh * nh * (1.0 - a2), f = 1.0 - max(dot(L, h), 0.0), f2 = f * f;
    return a2 / max(q * q, 1e-9) * (0.02 + 0.98 * f2 * f2 * f) * 0.5 * nl / max(nl * (nv * (1.0 - a) + a) + nv * (nl * (1.0 - a) + a), 1e-3);
}
// Every lamp leaves a long streak, no brighter than its own glass; in standing water (still) it is the lamp itself, upside down.
float streaks(vec3 p, vec3 e, vec2 along, vec3 m, float a, float still) {
    float sum = 0.0;
    for (int i = 0; i < uStreaks; i++) {
        vec3 v = uStreak[i].xyz - p;
        float d2 = max(dot(v, v), 1.0), d = inversesqrt(max(d2, 1.0));
        vec3 L = v * d;
        // (Too far to the side of this one for any grain: most lamps, most places.)
        if (abs(L.x * along.y - L.y * along.x) > (0.10 + 6.0 * a) * (L.z - e.z) || length(v.xy) > uStreak[i].w) continue;
        float l = 30.0 / d2 * thrownBack(m, e, along, L, a);
        l /= 1.0 + 0.7 * l;
        if (still > 0.01) {
            float off = max(1.0 - dot(reflect(e, m), L), 0.0) * 2.0, f = 1.0 - max(L.z, 0.0), f2 = f * f;
            l = mix(l, 5.0 * (0.03 + 0.97 * f2 * f2 * f) * exp(-off / (0.00012 + 0.09 / d2)), still);
        }
        sum += l;
    }
    return sum;
}
// Made of points: a grain that leans right shows the whole lamp, the others nothing. (n: the grain's own number, 0…1.)
float glitter(float l, float n) {
    float p = l / (l + 0.55);
    return l * (0.28 + 0.90 * smoothstep(0.80 - 0.62 * p, 0.98 - 0.45 * p, n) / (0.16 + p));
}
`;

/** Open water under the wind (the sea itself: sea.glsl.js). */
export const SEA_CHUNK = /* glsl */`
// Mean square slope of water in a wind of U m/s: the sea's after Cox and Munk (1954); sheltered water, which no swell comes to and which mostly has
// a film on it, a fifth of that, and nearly a mirror until some 1.5 m/s. fetch: how far the wind has blown over it, 0 a pond or a canal … 1 open water.
float seaSlope(float U, float fetch, float sea) { return 0.0002 + mix(0.0005 + 0.0010 * max(U - 1.4, 0.0), 0.003 + 0.00512 * U, sea) * mix(0.05, 1.0, fetch * fetch); }
// White water: where a crest runs through it lights up in patches that stay where they are, and is gone behind it. As much of the water is white as Monahan (1971) counted, 1 % at 10 m/s, 3 % at 14.
// (t: where the noise is cut for that; farther off than a crest is wide, the mean.)
float whitecaps(vec2 p, vec2 gx, vec2 gy, float U, float px) {
    float W = 3.84e-6 * pow(max(U, 0.0), 3.41), t = 0.515 - 0.055 * log(max(W, 1e-4));
    vec2 q = downwind(p), f = vec2(7.0, 17.0);
    float n = textureLod(uDetail, vec2(q.x - uBlow.z, q.y) / vec2(55.0, 170.0), 3.0).g + 0.7 * (textureGrad(uDetail, q / f, turned(gx) / f, turned(gy) / f).g - 0.48);
    // (Lace, not paint.)
    float cap = 0.0;
    if (n > t) cap = smoothstep(t, t + 0.12, n) * smoothstep(0.30, 0.56, textureLod(uDetail, (p + uWalk) / 1.7, max(log2(max(px * 301.0, 1.0)) - 1.5, 0.0)).g + 0.6 * (n - t));
    return mix(cap, 1.5 * W, smoothstep(0.8, 5.0, px));
}
// The water at p in the wind (wave: how far the ripples have run, in tiles; m/s): its slope (xy), the mean square of that (z) and white crests (w).
// Two trains of the texture's soft waves run before the wind, one a little beside it, finer ones on top close by, longer ones farther out, all of it in
// gusts. Bent and turned against each other, and each leaning both ways, or the tile would stand in rows like a net.
// Far out they are smaller than a pixel, but as steep: they widen the Sun's path and break what is mirrored. (gx, gy: how p runs over the picture.)
vec4 wavesAt(vec2 p, vec2 gx, vec2 gy, float px, vec3 wave, float fetch, float sea) {
    float v = seaSlope(wave.z, fetch, sea), close = 1.0 - smoothstep(0.05, 0.5, px), far = smoothstep(0.2, 0.7, px), U = wave.z - 2.5 * (1.0 - sea);
    vec4 o = vec4(0.0, 0.0, v, U > 5.5 ? whitecaps(p, gx, gy, U, px) * fetch : 0.0);
    if (px > 8.0) return o;
    const mat2 A = mat2(0.799, 0.602, -0.602, 0.799), B = mat2(0.326, -0.946, 0.946, 0.326);
    p += uWalk;
    float g = textureLod(uDetail, p / 410.0, 2.0).g;
    vec2 w = wave.xy, n = vec2(0.0), q = p + vec2(26.0, 21.0) * (g - 0.48);
    if (far < 1.0) n = (vec2(textureGrad(uDetail, q / 13.0 + w, gx / 13.0, gy / 13.0).g, textureGrad(uDetail, A * (q / 8.3 + 1.3 * w + 0.4 * vec2(w.y, -w.x)) + 0.4, A * gx / 8.3, A * gy / 8.3).g) - 0.48) * mix(2.0, 2.9, sea) * (1.0 - far);
    if (far > 0.0) n += (vec2(textureGrad(uDetail, B * (q / 47.0 + 0.4 * w), B * gx / 47.0, B * gy / 47.0).g, textureGrad(uDetail, A * (q / 71.0 + 0.3 * w) + 0.7, A * gx / 71.0, A * gy / 71.0).g) - 0.48) * mix(1.6, 2.2, sea) * far;
    vec2 tilt = vec2(n.x + n.y, n.x - n.y);
    if (close > 0.0) { vec2 f = A * (p / 2.9 + 2.6 * w); tilt += (textureGrad(uDetail, f, A * gx / 2.9, A * gy / 2.9).gr - vec2(0.48, 0.45)) * mix(1.5, 2.2, sea) * close; }
    o.xy = tilt * sqrt(max(v, 0.0)) * (0.1 + 1.8 * g) * (1.0 - smoothstep(1.0, 8.0, px));
    return o;
}
// The Sun or the Moon (h: halfway between it and the eye) in such ripples: a path as wide as they are steep, in sparks a pixel wide, each there for a moment.
float sparks(vec3 p, vec3 e, vec3 h, vec3 wave, float px, float t) {
    vec2 d = h.xy / max(h.z, 0.05) - wave.xy, cell = vec2(atan(p.x - uEye.x, p.y - uEye.y + 1e-5), -e.z) * exp2(floor(log2(max(uPxPerRad, 1.0)) + 0.4)) / 128.0;
    float v = wave.z * mix(0.4, 1.0, smoothstep(0.1, 2.0, px)) + 3e-5, l = 0.006 * exp(-dot(d, d) / v) / (v * max(-e.z, 0.05));
    if (l > 0.002) l = glitter(l, fract(GRAIN_AT(cell, 0.0).r * 3.0 + floor(t * 6.0 + GRAIN_AT(cell * 0.37, 0.0).r * 9.0) * 0.618034));
    return l;
}
`;

/** A tilled field's ground, read off the ground map (geo/land.js till): its rows run true with it and lie on the map. */
const FIELD_CHUNK = /* glsl */`
uniform vec4 uCrop[${ROW.length}];      // from afar: a crop's colour, how much of the ground it hides; + 2: the field stands under water
const float ROW[${ROW.length}] = float[${ROW.length}](${ROW.map((v) => v.toFixed(2)).join(', ')});
/** Its colour and how much of it there is (w); − 1 − the water that shows between the rows, where it is flooded. The cover becomes a lawn's. */
vec4 field(inout vec4 cover, float px, vec3 e, vec3 n) {
    bool near = nearK(vP.xy) > 0.5;
    vec2 q = vP.xy / (near ? uMapM.x : uMapM.z) + 0.5;
    vec2 it = (near ? texelFetch(uCoverN, ivec2(q * vec2(textureSize(uCoverN, 0))), 0) : texelFetch(uCoverF, ivec2(q * vec2(textureSize(uCoverF, 0))), 0)).rg * 255.0;
    float w = clamp(px * 0.45, 0.06, 0.3), much = smoothstep(0.30 - w, 0.30 + w, cover.r + cover.g - 1.0);
    cover.rg = vec2(0.0, 1.0);
    if (it.x < ${CODE - 1}.0 || it.y < ${WAY - 1}.0) return vec4(0.0);      // (the rim)
    int k = int(it.x - ${CODE}.0 + 0.5) / 4;
    vec4 c = uCrop[k];
    float gap = ROW[k], share = c.w > 1.5 ? c.w - 2.0 : c.w, a = (it.y - ${WAY}.0) * ${(Math.PI / WAYS).toFixed(8)}, phase, wide;
    if (it.y > ${CONTOUR - 1}.0) {                              // along the slope: a terrace, or a hedge, to every so many metres of height
        gap = k < 2 ? ${RISE.rice.toFixed(2)} : ${RISE.tea.toFixed(2)};
        phase = (vP.z + dot(vP.xy, vP.xy) / 1.2742e7 - uFrost.w) / gap;
        wide = px * length(n.xy) / gap;
    } else {
        phase = dot(vP.xy * uMapO.z + uMapO.xy, floor(vec2(-sin(a), cos(a)) * 500.0 / gap + 0.5) / 500.0);
        wide = px / gap;
    }
    float off = abs(fract(phase + 0.5) - 0.5), seen = 1.0 - smoothstep(0.18, 0.55, wide), leaf = share;
    if (it.y > ${CONTOUR - 1}.0 && k < 2) {                      // a rice terrace: its bank, grown with grass, and the level field behind it
        float bank = smoothstep(0.34, 0.40, off) * seen;
        if (c.w > 1.5) return vec4(mix(c.rgb * share + vec3(0.06, 0.05, 0.03) * (1.0 - share), vec3(0.085, 0.130, 0.045), bank), 1.0) * vec4(1.0, 1.0, 1.0, bank > 0.5 ? much : -1.0 - much * (1.0 - share));
        return vec4(mix(c.rgb, vec3(0.085, 0.130, 0.045), bank), much);
    }
    if (gap > 5.0) {
        float m = off * gap;                                 // wheat and rape: two bare tracks every eighteen metres; hay: swathes, one light and one dark
        if (k == 5) c.rgb *= 1.0 + 0.10 * (step(0.25, off) * 2.0 - 1.0) * seen;
        else leaf = share * (1.0 - 0.75 * (1.0 - smoothstep(0.18, 0.34, abs(m - 0.9))) * (1.0 - smoothstep(0.12, 0.5, px)));
    } else {
        // (Seen along the ground, what stands in rows hides what is between them.)
        float shut = share > 0.3 ? mix(share, 1.0, 0.65 * pow(max(1.0 - abs(e.z), 0.0), 5.0)) : share;
        leaf = mix(shut, 1.0 - smoothstep(shut * 0.5 - 0.09, shut * 0.5 + 0.09, off + 0.10 * (textureLod(uDetail, (vP.xy * uMapO.z + uMapO.xy) * 0.41, log2(max(px * 105.0, 1.0))).r - 0.45)), seen);
        if (share >= 0.99) leaf = 1.0 - 0.35 * smoothstep(0.30, 0.5, off) * seen;
    }
    vec3 soil = vec3(0.150, 0.112, 0.072) * (k == 10 ? 1.0 - 0.45 * seen * smoothstep(0.10, 0.36, off) : 1.0);
    if (k == 7 || k == 9) soil = mix(vec3(0.200, 0.165, 0.110), vec3(0.120, 0.150, 0.060), 0.45);
    if (c.w > 1.5) return vec4(mix(vec3(0.055, 0.050, 0.034), c.rgb, leaf), -1.0 - much * (1.0 - leaf));
    return vec4(mix(soil, c.rgb, clamp(leaf, 0.0, 1.0)), much);
}
`;
export const TERRAIN_FRAG = /* glsl */`
varying vec3 vN;
varying vec4 vTone;
varying float vSeen;
flat varying vec2 vWide;   // how the picture is projected
uniform vec3 uKeyGlint;
uniform vec3 uKeyDisc;     // the most a ripple can mirror of it: no reflection outshines the Sun itself
uniform vec4 uPave;
uniform float uStraw;      // how dry the grass is (render/flora.js)
uniform vec2 uRain;        // how hard it rains, 0…1, and the time (s)
${RINGS_CHUNK}uniform vec3 uWave;        // how far the ripples have run (xy, in tiles), the wind (z, m/s)
varying vec2 vSink;
uniform vec3 uSunk;        // whether streets have kerbs; how far off (m) calm water is drawn as low as it lies; so low at most (geo/sunk.js)
uniform vec4 uWells[6];    // stairs that go down from the pavement: where, and which way they open (geo/fixtures.js WELL)
uniform int uWellN;
uniform vec2 uOpenSea;     // 1: the ground draws a shore that waves come to (geo/surf.js); the far map's level of 1200 m to a texel
${FRAG_HEAD}
${WET_CHUNK}${SEA_CHUNK}${FIELD_CHUNK}${MATTER_CHUNK}
// Of what the way at p is (geo/lines.js SOIL): of the four cells about it the one that says it loudest.
float sortAt(vec2 p) {
    float best = 0.0;
    bool near = nearK(p) > 0.5;
    ivec2 i = ivec2(floor((p / (near ? uMapM.x : uMapM.z) + 0.5) * vec2(near ? textureSize(uCoverN, 0) : textureSize(uCoverF, 0)) - 0.5));
    for (int k = 0; k < 4; k++) {
        ivec2 q = i + ivec2(k & 1, k >> 1);
        vec2 c = near ? texelFetch(uCoverN, q, 0).rb : texelFetch(uCoverF, q, 0).rb;
        if (c.y < c.x && c.x > 0.1) best = max(best, c.y / c.x);
    }
    return clamp(floor((best - 0.82) / 0.03 + 0.5), 1.0, 5.0);
}
void main() {
    vec4 tone = clamp(vTone, 0.0, 1.0);                      // (see plaster)
${VIEW_CHUNK}
    for (int i = 0; i < uWellN; i++) { vec2 d = vP.xy - uWells[i].xy, w = uWells[i].zw; if (abs(dot(d, w)) < 2.24 && abs(d.x * w.y - d.y * w.x) < 0.89) discard; }
    // The ground ends at a kerb and at a quay: what is lower there the sheet below shows, and nothing else (geo/sunk.js; it reaches a little under the stones).
    float kerbed = 0.0, deep = vSink.x > 0.5 ? vSink.y : 0.0;
    if (uSunk.x + uSunk.y > 0.0) {
        float off = length(vP.xy);
        // (The sheet goes on a little under the ground where that begins again: seen flat there would be a slit.)
        vec2 on = vec2(0.0);
        if (off < max(uSunk.y + (vSink.x > 1.5 ? 10.0 : 0.0), 64.0)) {
            float k = nearK(vP.xy);
            if (k > 0.0) on = textureLod(uCoverN, vP.xy / uMapM.x + 0.5, 0.0).rb;
            if (k < 1.0) on = mix(textureLod(uCoverF, vP.xy / uMapM.z + 0.5, 0.0).rb, on, k);
        }
        if (uSunk.x > 0.0 && off < 64.0 && on.x > 0.2) kerbed = textureLod(uSoak, vP.xy / 128.0 + 0.5, 0.0).b;
        float way = min(on.x, kerbed);
        if (vSink.x < 0.5 ? way > 0.47 || (off < uSunk.y && on.y > max(0.47, on.x)) : vSink.x < 1.5 ? way < 0.38 : vSink.x < 2.5 ? on.y < max(0.35, on.x) : on.y >= max(0.35, on.x)) discard;      // (less water than way: no water, see below)
        kerbed = smoothstep(0.3, 0.5, kerbed) * (1.0 - smoothstep(50.0, 58.0, off));
    }
    vec3 n = normalize(vN);
    // (Light first, while little else has to be kept: worked out in the middle of all that follows it cost a slow chip a millisecond more.)
    float shadow = sunAt(vP, n), spark = 0.0;
    float rimS = shadow;
    vec3 round = indirect(vP, n);
    // Streets, water and lawns are known only as far as the vector tiles reach.
    vec2 inset = min(vP.xy - uRect.xy, uRect.zw - vP.xy);
    float onMap = (1.0 - smoothstep(0.44, 0.49, max(abs(vP.x), abs(vP.y)) / uMapM.z)) * smoothstep(0.0, 60.0, min(inset.x, inset.y));
    vec4 cover = onMap > 0.0 ? (nearK(vP.xy) >= 1.0 ? texture(uCoverN, vP.xy / uMapM.x + 0.5) : coverAt(vP.xy)) * onMap : vec4(0.0);      // (near by the far map says nothing: its look, slanting, is a dear one)
    if (vSink.x > 1.5) cover = mix(cover, vec4(0.0, 0.0, onMap, 0.0), smoothstep(2.0, 2.2, vSink.x));      // (the river goes on under a bridge, and has no shore at its edge)
    vec2 relief = onMap > 0.0 ? reliefAt(vP.xy, 0.0) : vec2(0.0);
    // (The light map has the rivers as low as they lie, brooks not; and over what flows under a bridge the bridge.)
    if (vSink.x > 1.5) deep = vSink.x > 2.5 ? 0.0 : max(relief.x - vP.z, 0.0);
    float px = max(length(dFdx(vP.xy)), length(dFdy(vP.xy)));
    float fine = 1.0 - smoothstep(0.012, 0.05, px), close = 1.0 - smoothstep(0.15, 0.9, px);
    vec4 crop = vec4(0.0);
    if (cover.r + cover.g > 1.1) crop = field(cover, px, e, n);      // (paved and green at once: a tilled field, geo/land.js)
    // A way that is not of tar is paved and under water at once, which nothing is: the share of the one in the other says of what (geo/lines.js SOIL).
    float laid = 0.0, sort = 0.0, bare = 0.0, other = 0.0;
    if (cover.b > 0.08 && cover.b < cover.r) {
        other = smoothstep(0.40, 0.72, cover.b / cover.r);
        laid = smoothstep(1.02, 1.12, (cover.r + cover.b) / max(onMap, 0.001)) * other;
        sort = sortAt(vP.xy);
        bare = laid * (1.0 - step(2.5, sort));
        // (Trodden and driven on, not laid: its edge wanders.)
        cover.r -= 0.25 * cover.b * (1.0 - smoothstep(0.6, 0.9, cover.r)) - bare * close * (1.0 - cover.r) * 0.9 * (GRAIN_AT((vP.xy * uMapO.z + uMapO.xy) * 0.016, log2(max(px * 2.0, 1.0))).r + 0.6 * GRAIN_AT((vP.xy * uMapO.z + uMapO.xy) * 0.064, log2(max(px * 8.0, 1.0))).r - 0.86);
        cover.b = 0.0;
    }
    // The painted edges are ramps about 2 m wide: sharpened to a kerb as fine as the pixels allow.
    float w = clamp(px * 0.45, 0.05, 0.5) + 0.22 * bare * close;
    float road = smoothstep(0.5 - w, 0.5 + w, cover.r), lawn = smoothstep(0.5 - w, 0.5 + w, cover.g);
    float water = mix(smoothstep(0.62, 0.92, tone.a), smoothstep(0.5 - w, 0.5 + w, cover.b / max(onMap, 0.001)), onMap) * smoothstep(0.72, 0.88, n.z);      // (a cliff's foot is no water)
    if (vSink.x > 1.5) water = max(water, onMap);            // (to its very edge: under a bridge no stones hide that)
    float kerb = smoothstep(0.36, 0.46, cover.r) * (1.0 - road) * close * (1.0 - kerbed) * (1.0 - other);
    float sea = water <= 0.0 ? 0.0 : 1.0 - smoothstep(0.8, 2.5, vP.z + r * r / 1.2742e7 - uFrost.w), frozen = water * mix(uFrost.y, uFrost.z, sea);
    water -= frozen;
    if (crop.w < 0.0) { water = max(water, min(-crop.w - 1.0, 1.0)); crop.w = 1.0; }
    float green = max(tone.g - max(tone.r, tone.b), 0.0), town = clamp(tone.a * 2.55, 0.0, 1.0);
    // The street's own texture (geo/detail.js), at a few scales so its repeat never shows.
    // (Laid on the map: 193, 52, 8 and 13 tiles to its 500 m, 83 courses, a whole number of slabs.)
    vec2 map = vP.xy * uMapO.z + uMapO.xy, walk = vP.xy + uWalk;
    vec4 d1 = texture(uDetail, map * 0.386), d2 = texture(uDetail, map.yx * 0.104 + 0.37), d3 = texture(uDetail, map * 0.016 + 0.71);
    float grit = (d1.r - 0.45) * fine, stain = d2.g * 0.6 + d3.g * 0.8 - 0.70, slow = clamp(d3.g * 1.9 - 0.42, 0.0, 1.0);
    float old = texture(uDetail, map * 0.026 + 0.13).a, joint = 0.0, mended = 0.0, crack = 0.0;
    vec2 sq = map / uPave.xy;
    sq.x += uPave.w * mod(floor(sq.y), 2.0);
    vec2 slab = mod(floor(sq), floor(500.0 / uPave.xy + 0.5));      // (its own number, the same from every place)
    vec3 base = vec3(0.0);
#ifdef MATTER
    // The photographed ground (render/matter.js): to some hundred metres, laid on the map like all that is drawn here.
    vec2 mX = dFdx(vP.xy), mY = dFdy(vP.xy), gTilt = vec2(0.0);
    float mk = uMatterK * onMap * (1.0 - smoothstep(0.25, 0.9, px)), gRough = 0.92;
    #define LAY(f, l, q) f(l, (q) * M_WIDE[l] * floor(500.0 / M_WIDE[l] + 0.5) / 500.0, mX, mY)
#else
    const float mk = 0.0;
#endif
    // (Each kind of ground only where there is some of it.)
    if (road < 1.0) {
        // Beyond the maps the satellite colour. In town: pale paving, worn asphalt, grass; out of town the bare earth.
        vec3 far = hush(tone.rgb, mix(0.5, 0.82, onMap));
        far = far * 1.7 / (1.0 + 1.3 * far.g * onMap) + 0.015;
        // Trodden earth: stones, damp hollows, a skin of dry grass where nobody walks.
        base = mix(far, vec3(0.225, 0.188, 0.140) * (0.55 + 1.6 * dot(far, vec3(0.33))), smoothstep(-0.02, 0.03, green - 0.01) * onMap);     // (green there is what grows beside the path)
        float dune = onMap * (1.0 - town) * smoothstep(0.03, 0.09, tone.r - tone.b) * smoothstep(0.42, 0.55, tone.r);      // (pale sand: finer than any stones)
        base *= (0.74 + 0.50 * d2.g + mix(1.3, 0.25, dune) * grit) * mix(vec3(1.08, 0.98, 0.84), vec3(1.0), town);
        base = mix(base, vec3(0.150, 0.146, 0.070) * (0.75 + 0.6 * d1.r), 0.55 * smoothstep(0.44, 0.66, d3.g * 0.5 + d2.g * 0.5) * smoothstep(0.0, 0.04, green + 0.02) * onMap);
#ifdef MATTER
        if (mk > 0.0 && town < 0.98) {
            vec3 t = mix(LAY(matterWild, M_soil, map), LAY(matter, M_gravel, map), smoothstep(0.52, 0.72, d3.g * 0.6 + d2.g * 0.4) * 0.8);
            base *= mix(vec3(1.0), t, mk * (1.0 - dune));
            gTilt = mTilt; gRough = mRough;
        }
#endif
        if (onMap * town > 0.0) {
            // The region's paving (uPave: a stone's length and width, how the tones spread, the shift of every other row),
            // each cut from another stone, moss and dirt in the joints; a course of dark stones every few metres.
            vec3 pave = mix(vec3(0.268, 0.240, 0.202), vec3(0.216, 0.217, 0.216), d3.g);
            vec2 inSlab = abs(fract(sq) - 0.5), wide = 0.5 - (0.012 + px * 0.5) / uPave.xy, course = abs(fract(map * 0.166 + vec2(0.31, 0.17)) - 0.5) * 6.024;
            joint = max(smoothstep(wide.x, 0.5, inSlab.x), smoothstep(wide.y, 0.5, inSlab.y)) * (1.0 - smoothstep(0.03, 0.15, px / uPave.y));
            pave *= 1.0 + (hash1(vec3(slab, 3.0)) - 0.5) * uPave.z * (1.0 - smoothstep(0.08, 0.40, px / uPave.y));
            pave *= 1.0 - 0.20 * smoothstep(2.88 - px, 2.88 + px, max(course.x, course.y)) * (1.0 - smoothstep(0.1, 0.5, px));
#ifdef MATTER
            if (mk > 0.0) {
                // Each slab is cut from a stone of its own; where stones are small they are setts, with their own joints.
                float setts = step(uPave.x, 0.27);
                vec3 t = setts > 0.5 ? LAY(matter, M_setts, map * 0.72) : matter(fract(slab.x * 0.37 + slab.y * 0.61) < 0.5 ? M_limestone : M_concrete, fract(sq) * uPave.xy + rnd2(slab + 1.0) * 3.1, mX, mY);
                vec2 lean = setts > 0.5 ? vec2(0.0) : (rnd2(slab + 7.0) - 0.5) * 0.05 + sign(fract(sq) - 0.5) * smoothstep(wide - 0.035 / uPave.xy, wide, inSlab) * 0.35 * (1.0 - smoothstep(0.004, 0.02, px));
                pave *= mix(vec3(1.0), t, mk);
                joint *= 1.0 - setts * mk;
                stain *= 1.0 - 0.4 * mk;
                gTilt = mix(gTilt, mTilt + lean, town); gRough = mix(gRough, mRough, town);
            }
#endif
            base = mix(base, mix(pave * (1.0 + 0.45 * grit * (1.0 - mk) + 0.75 * stain), vec3(0.082, 0.090, 0.060), joint * (0.45 + 0.4 * d2.g)), 0.92 * onMap * town);
        }
        if (lawn > 0.0) {
            vec3 grass = mix(vec3(0.080, 0.120, 0.044), vec3(0.150, 0.184, 0.072), clamp(d2.g * 0.9 + d3.g * 0.7 - 0.35, 0.0, 1.0)) * (0.82 + 0.5 * d1.r * fine);
            grass = mix(grass, vec3(0.235, 0.190, 0.092) * (0.7 + 0.5 * d2.g), 0.8 * uStraw);
#ifdef MATTER
            if (mk > 0.0) { grass *= mix(vec3(1.0), LAY(matterWild, M_grass, map), mk); gTilt = mix(gTilt, mTilt, lawn); gRough = mix(gRough, 0.95, lawn); }
#endif
            base = mix(base, grass, lawn);
        }
        base = mix(base, crop.rgb * (0.80 + 0.5 * d1.r * fine) * (0.82 + 0.36 * d2.g), crop.w);
    }
    if (road > 0.0 && other < 1.0) {
        // Asphalt: grit, old repairs a shade darker, open cracks, a polished track where the wheels run.
        vec3 tar = mix(vec3(0.150, 0.150, 0.157), vec3(0.200, 0.194, 0.185), clamp(d3.g * 1.5 - 0.28, 0.0, 1.0));
        mended = smoothstep(0.45, 0.55, old) * close;
        crack = (1.0 - d2.b) * smoothstep(0.42, 0.62, d3.g) * close;
        // (By day the road is what most pictures are made of: warm grey where the Sun lies on it, and what blue it has comes from the shade.)
        // (Medium and Low, whose shade has no colours: the road itself is blue and violet, in slow turns.)
        tar = mix(tar, (RIM_TAPS > 0 ? mix(vec3(0.098, 0.099, 0.104), vec3(0.152, 0.146, 0.138), slow) : mix(vec3(0.082, 0.105, 0.140), vec3(0.130, 0.135, 0.150), slow)) * (0.92 + 0.18 * d3.g), uNoon);
#ifdef MATTER
        if (mk > 0.0) {
            // Coarse where it is new or mended, split and patched where it is old.
            float aged = smoothstep(0.40, 0.62, d3.g * 0.7 + old * 0.3) * (1.0 - 0.8 * mended);
            vec3 t = LAY(matterWild, M_asphalt, map);
            vec2 a = mTilt; float ra = mRough;
            if (aged > 0.02) { t = mix(t, LAY(matter, M_asphaltOld, map), aged); a = mix(a, mTilt, aged); ra = mix(ra, mRough, aged); }
            tar *= mix(vec3(1.0), t, mk);
            stain *= 1.0 - 0.35 * mk;
            // What years leave on it: tracks the wheels have polished, drips between them, patches of new tar with a sealed rim, cracks run full of bitumen, and spots where cars stood.
            vec2 worn = abs(vP.x) < 63.0 && abs(vP.y) < 63.0 ? textureLod(uSoak, vP.xy / 128.0 + 0.5, 0.0).gb : vec2(0.0);
            float rim = smoothstep(0.40, 0.47, old) * (1.0 - smoothstep(0.49, 0.56, old)) * close, seal = smoothstep(0.35, 0.8, crack) * (1.0 - smoothstep(0.01, 0.06, px));
            float drip = smoothstep(0.70, 0.84, 0.6 * GRAIN_AT(map * 0.006, 0.0).r + 0.4 * d2.g), spot = smoothstep(0.80, 0.90, GRAIN_AT(map * 0.012 + 0.37, 0.0).r);
            tar *= 1.0 - mk * (0.13 * worn.x + 0.20 * mended + 0.34 * rim + 0.30 * seal + 0.24 * spot + 0.12 * drip);
            tar *= mix(vec3(1.0), vec3(1.10, 1.07, 1.01), mk * smoothstep(0.55, 0.85, d3.g) * (1.0 - mended));      // (dust, where nobody drives)
            ra = clamp(ra - 0.22 * worn.x - 0.45 * max(seal, rim) - 0.25 * spot, 0.25, 1.0);
            gTilt = mix(gTilt, a, road); gRough = mix(gRough, ra, road);
        }
#endif
        base = mix(base, tar * (1.0 + (0.75 - 0.35 * uNoon) * grit * (1.0 - 0.8 * mk) + 0.7 * stain) * (1.0 - 0.07 * mended) * (1.0 - (0.50 - 0.25 * mk) * crack), road * (1.0 - other));
    }
    float mud = road * bare, ruts = 0.0;
    if (road * laid > 0.0) {
        vec3 way = vec3(0.0);
        float on = road * laid;
        if (sort < 2.5) {
            // Earth and gravel of the place's own colour, without what grows on it: two tracks the wheels have packed, loose stones and a little grass between and beside them.
            vec3 own = hush(tone.rgb, 0.8) + 0.02;
            own.g = min(own.g, 0.86 * own.r + 0.02 * own.b); own.b = min(own.b, 0.80 * own.g);
            own *= clamp(dot(own, vec3(0.333)), 0.10, 0.22) / max(dot(own, vec3(0.333)), 0.01);
            way = (sort < 1.5 ? mix(vec3(0.225, 0.165, 0.108), own, 0.6) : mix(vec3(0.215, 0.200, 0.176), own, 0.25)) * (0.80 + 0.28 * d2.g + 0.22 * d3.g);
            if (abs(vP.x) < 63.0 && abs(vP.y) < 63.0) ruts = textureLod(uSoak, vP.xy / 128.0 + 0.5, 0.0).g;
#ifdef MATTER
            if (mk > 0.0) {
                float stony = clamp((sort < 1.5 ? 0.02 : 0.70) + 0.8 * (d3.g * 0.6 + d2.g * 0.4 - 0.5) + 0.22 * (1.0 - ruts), 0.0, 1.0);
                vec3 t = LAY(matterWild, M_soil, map);
                vec2 a = mTilt; float ra = mRough;
                if (stony > 0.02) { t = mix(t, LAY(matter, M_gravel, map), stony); a = mix(a, mTilt, stony); ra = mix(ra, mRough, stony); }
                way *= mix(vec3(1.0), t, mk * (1.0 - 0.35 * ruts));
                gTilt = mix(gTilt, a * (1.0 - 0.6 * ruts), on); gRough = mix(gRough, ra, on);
            }
#endif
            way *= (1.0 + 0.5 * grit * (1.0 - 0.8 * mk)) * mix(0.88, 1.14, ruts);
            float tuft = (1.0 - ruts) * smoothstep(0.50, 0.72, d1.g * 0.35 + d2.g * 0.65 + 0.35 * (1.0 - smoothstep(0.5, 0.95, cover.r))) * smoothstep(-0.03, 0.03, green - 0.004) * onMap;
            way = mix(way, mix(vec3(0.095, 0.118, 0.045), vec3(0.200, 0.165, 0.085), uStraw) * (0.7 + 0.6 * d1.r), 0.55 * tuft);
        } else if (sort < 3.5) {
            // Ballast: broken stone, brown with the rust of brakes along the middle.
            way = mix(vec3(0.205, 0.195, 0.182), vec3(0.150, 0.118, 0.094), 0.35 + 0.65 * smoothstep(0.7, 1.0, cover.r)) * (0.75 + 0.5 * d2.g);
#ifdef MATTER
            if (mk > 0.0) { way *= mix(vec3(1.0), LAY(matter, M_gravel, map), mk); gTilt = mix(gTilt, 1.4 * mTilt, on); gRough = mix(gRough, 0.95, on); }
#endif
            way *= 1.0 + grit * (1.0 - 0.7 * mk);
        } else {
            // Concrete in bays with tarred joints; setts, stone by stone.
            bool stones = sort > 4.5;
            vec2 bay = map / 6.25, at = abs(fract(bay) - 0.5) * 6.25;
            float seam = stones ? 0.0 : (1.0 - smoothstep(0.02, 0.035 + px, 3.125 - max(at.x, at.y))) * min(1.0, 0.07 / px);
            way = (stones ? mix(vec3(0.190, 0.186, 0.182), vec3(0.235, 0.215, 0.190), d3.g) : mix(vec3(0.226, 0.219, 0.204), vec3(0.268, 0.260, 0.243), d3.g) * (0.94 + 0.12 * hash1(vec3(mod(floor(bay), 80.0), 5.0)))) * (1.0 + 0.6 * stain);
#ifdef MATTER
            if (mk > 0.0) { way *= mix(vec3(1.0), stones ? LAY(matter, M_setts, map) : LAY(matter, M_concreteOld, map), mk); gTilt = mix(gTilt, mTilt, on); gRough = mix(gRough, mRough, on); }
#endif
            way *= (1.0 + 0.4 * grit * (1.0 - mk)) * (1.0 - 0.6 * seam);
        }
        base = mix(base, way, on);
        // (From here on bare ground is no street: no sheen of tar, no paving's cream.)
        if (sort < 3.5) { road *= 1.0 - laid; town *= 1.0 - on; }
    }
    // The kerb stone: a pale top, its face lit or in shade by where the light stands.
    vec2 toRoad = vec2(dFdx(cover.r), dFdy(cover.r)), down = vec2(0.0);
    vec2 gx = vec2(dFdx(vP.x), dFdy(vP.x)), gy = vec2(dFdx(vP.y), dFdy(vP.y));
    if (cover.r * (1.0 - cover.r) * close > 0.0) {
        float det = gx.x * gy.y - gx.y * gy.x, edge = (1.0 - lawn) * (1.0 - other);
        if (abs(det) > 1e-9) down = vec2(toRoad.x * gy.y - toRoad.y * gy.x, toRoad.y * gx.x - toRoad.x * gx.y) / det;
        base *= 1.0 + kerb * edge * 0.34;
        base *= 1.0 + smoothstep(0.46, 0.50, cover.r) * (1.0 - smoothstep(0.50, 0.56, cover.r)) * close * edge * (1.0 - kerbed) * (0.45 * dot(down / max(length(down), 1e-4), uKeyDir.xy) - 0.30);
        base *= 1.0 - 0.34 * kerbed * (1.0 - smoothstep(0.50, 0.62, cover.r));      // (a real one: dirt, and less sky, at its foot)
    }
    // (Looked down on, a rough street hides its own light: deep underfoot, paler the farther it runs.)
    float street = uNoon * (1.0 - lawn) * max(road, onMap * town);
    base = mix(base, dot(base, vec3(0.42)) * mix(vec3(1.03, 1.00, 0.96), vec3(1.10, 1.00, 0.86), slow), 0.8 * street * (1.0 - road));      // (paving: cream)
    base *= 1.0 - 0.26 * street * smoothstep(0.05, 0.50, -e.z);
    // Rain: a film on all it reaches. It dries in patches, high and open spots first, joints, cracks and gutters last. Water stands only
    // from uPool on: along the kerb, in wheel tracks, sunken slabs, old repairs.
    float film = 0.0, stand = 0.0, brim = 0.0, paved = (1.0 - road) * onMap * town, hard = max(max(road, 0.9 * mud), (1.0 - lawn) * mix(0.35, 1.0, town * onMap));
    if (uWet > 0.0) {
        // Kept dry: under awnings and balconies, under crowns for a while, in the lee of a wall.
        vec2 lee = vP.xy - uBlow.xy * 0.45, soak = max(abs(lee.x), abs(lee.y)) < 63.5 ? textureLod(uSoak, lee / 128.0 + 0.5, 0.0).rg : vec2(0.0);
        float crown = nearK(vP.xy) > 0.5 ? textureLod(uGroundN, vP.xy / uMapM.x + 0.5, 0.0).g * uLeafy * (1.0 - smoothstep(0.35, 0.7, uRain.x)) * (1.0 - smoothstep(0.1, 0.4, uPool)) : 0.0;
        float under = max(0.85 * soak.r, 0.72 * crown), foot = (1.0 - 0.7 * smoothstep(0.35, 0.9, uRain.x)) * smoothstep(0.8, 6.5, reliefAt(vP.xy - uBlow.xy * 0.6, 1.0).x - vP.z);      // (at a wall it is only lighter)
        float low = d3.g * 0.6 + d2.g * 0.4 + close * (0.15 * smoothstep(0.50, 0.53, cover.r) * (1.0 - smoothstep(0.58, 0.95, cover.r)) + 0.05 * road * soak.g)
            + paved * (0.045 * joint + 0.05 * (hash1(vec3(slab, 8.0)) - 0.5) * fine) + road * (0.022 * mended + 0.03 * crack) + mud * (0.10 * ruts - 0.02);
        float dries = 0.62 * (1.0 - clamp(0.5 + 2.7 * (low - 0.48), 0.0, 1.0)), at = low - 0.03 * grit, soft = max(0.05 * px, 0.0025);
        film = smoothstep(dries, dries + 0.16, uWet) * (1.0 - water) * (1.0 - frozen) * (1.0 - smoothstep(0.30, 0.62, under + 0.35 * (d2.g - 0.48) + 0.10 * grit)) * (1.0 - 0.55 * foot);
        float lip = 0.69 - 0.19 * smoothstep(0.0, 1.0, uPool) + 0.5 * (1.0 - smoothstep(0.05, 0.2, uPool));
        stand = smoothstep(lip - soft, lip + soft, at) * film * close * hard * smoothstep(0.985, 0.998, n.z);
        brim = max(stand, smoothstep(lip - 0.045, lip, at) * film * hard);
        // In a frost the road dries but for patches, and a puddle has a dull grey lid.
        if (uHoar.z > 0.0) {
            film *= 1.0 - uHoar.z * (1.0 - 0.7 * smoothstep(0.48, 0.60, d2.g * 0.5 + d3.g * 0.5));
            base = mix(base, vec3(0.31, 0.34, 0.37) * (0.70 + 0.55 * d2.g + 0.5 * grit) * (1.0 + 0.5 * cracks(walk, 3.1, px, 0.0)), 0.9 * stand * uHoar.z);
            stand *= 1.0 - uHoar.z; brim *= 1.0 - uHoar.z;
        }
        base = soaked(base, film, mix(mix(mix(0.42, 0.78, smoothstep(0.0, 0.05, green) * (1.0 - onMap * town)), 0.80, lawn), 0.45, road) * (1.0 - 0.30 * brim) + 0.12 * mud);
    }
    // An overcast day is damp: the stone and the tar dark, in patches, and with the sky's sheen on them.
    float moist = 0.0;
    if (uOver > 0.0) {
        // (Patches only where they are larger than a pixel or two, or the tiles they come from show; far hills are not damp stone.)
        moist = uOver * mix(0.35 + 0.65 * smoothstep(0.34, 0.66, d3.g * 0.55 + d2.g * 0.45), 0.675, smoothstep(0.35, 2.0, px)) * (1.0 - water) * (1.0 - 0.7 * lawn) * (1.0 - 0.7 * smoothstep(600.0, 2400.0, r)) * (1.0 - film);
        base *= (1.0 - 0.42 * moist) * (1.0 + 0.45 * grit * moist);
    }
    float ao = streetAo(relief.y, 0.0);
    float damp = 0.7 * uFogL.a * smoothstep(0.9, 1.2, uFogL.b / max(uFogL.r, 1e-4)) * (1.0 - 0.6 * lawn) * (1.0 - water) * (1.0 - film);      // (fog settles on stone, and it shines a little toward the lamps; dust does not)
    base *= 1.0 - 0.45 * damp;
    // Higher up it lies while the valley is green, from a ragged line on.
    float up = vP.z + r * r / 1.2742e7 - uHoar.y, lies = uSnow;
    if (uHoar.y < 9e4 && up > -260.0) lies = max(lies, smoothstep(-150.0, 170.0, up + 220.0 * (grain(walk * 0.0031) + 0.5 * grain(walk * 0.013) - 0.75)));
    float snow = lies <= 0.0 ? 0.0 : lies * (1.0 - water) * smoothstep(0.55, 0.85, n.z) * (1.0 - 0.66 * (1.0 - uFrost.x) * road * smoothstep(0.42, 0.54, grain(walk * 0.45) * 0.50 + d2.g * 0.32 + d1.g * 0.18));
    // A wood is dark under its snow: far off, where the satellite saw trees, crowns and trunks show through it.
    if (snow > 0.0 && r > 120.0) snow *= 1.0 - (0.74 - 0.5 * smoothstep(0.35, 0.65, grain(walk * 0.07) * 0.6 + d3.g * 0.4)) * smoothstep(120.0, 500.0, r) * (1.0 - onMap * town)
        * smoothstep(0.035, 0.11, (2.0 * tone.g - tone.r - tone.b) / (tone.r + tone.g + tone.b + 0.004)) * (1.0 - smoothstep(0.27, 0.45, (tone.r + tone.g + tone.b) / 3.0));
    vec3 lying = mix(vec3(0.60, 0.64, 0.71), vec3(0.67, 0.655, 0.63), uNoon), ns = n;
    if (frozen > 0.0) {
        // The snow on it keeps to long tongues, and to the shore.
        vec2 q = downwind(vP.xy);
        base = mix(base, iceBody(vP.xy, e, px), frozen);
        snow *= mix(1.0, 0.96 * smoothstep(0.49, 0.56, texture(uDetail, q / vec2(210.0, 38.0) + 0.2).g * 0.62 + texture(uDetail, q / vec2(47.0, 9.0)).g * 0.38
            + 0.10 * (1.0 - smoothstep(0.5, 1.0, cover.b)) + 0.10 * (d2.g - 0.5) * close + 0.05 * grit), frozen);
    }
    if (uFrost.x > 0.0 && snow > 0.0) {
        vec3 h = carved(vP.xy, px);
        float seen = uFrost.x * (1.0 - smoothstep(0.6, 3.0, px));
        ns = normalize(n - vec3((h.xy * snow * (1.0 - 0.6 * frozen) - down * 0.48 * cover.r * (1.0 - cover.r) * close) * seen, 0.0));      // (the kerb: a soft step)
        lying = mix(lying, packed(mix(0.6, h.z, seen)) * (1.0 + 0.22 * grit), uFrost.x);
    }
    base = mix(base, lying, snow);
    // White frost: thick on grass, thin on stone.
    if (uHoar.x > 0.0) base = mix(base, vec3(0.50, 0.56, 0.61), uHoar.x * hoarLeft(shadow) * (1.0 - snow) * (1.0 - water) * (1.0 - frozen) * mix(mix(0.42, 0.20, paved), 0.60, lawn) * (1.0 - 0.65 * road) * (0.70 + 0.6 * d2.g + 0.5 * grit));
    if (snow > 0.05 && px < 0.6) {
        // Drifts and hollows, and here and there a crystal that throws the Sun back as one moves the eye.
        if (uFrost.x < 1.0) ns = normalize(ns + (1.0 - uFrost.x) * vec3((vec2(grain(walk * 0.55), grain(walk.yx * 0.55 + 9.0)) - 0.5) * 0.55 + (vec2(grain(walk * 2.3), grain(walk.yx * 2.3 + 5.0)) - 0.5) * 0.22 + (vec2(d1.r, d1.g) - 0.45) * 0.20 * fine, 0.0) * snow * close);
        float cell = exp2(ceil(log2(max(px * 2.2, 0.004)))), h1 = hash1(vec3(floor(walk / cell), 9.0));
        spark = step(0.9975, h1) * smoothstep(0.6, 1.0, sin(h1 * 9e4 + 60.0 * dot(e, uKeyDir))) * snow * close;
    }
#ifdef MATTER
    float mSeen = mk * (1.0 - snow) * (1.0 - water) * (1.0 - frozen) * (1.0 - film * mix(0.5, 1.0, stand));
    ns = normalize(ns + vec3(gTilt * mSeen * 0.9, 0.0));
#endif
#if RIM_TAPS > 0
    round *= mix(vec3(1.0), vec3(0.70, 1.04, 1.36), snow * uNoon);      // (the shade on snow is blue and nothing else)
#endif
    vec3 sunny = mix(uKeyCol, uKeyHigh, smoothstep(200.0, 2000.0, vP.z)) * max(dot(ns, uKeyDir), 0.0) * shadow, c = base * (sunny + round * clamp(vSeen, 0.0, 1.0) * max(1.0 + (0.7 + 0.5 * uFrost.x) * dot(ns - n, vec3(uGlow.xy * 0.6, 1.0)), 0.45)) + uKeyCol * shadow * spark * 1.6;
    c += base * rimOf(ns, rimS) * (1.0 - water) * (1.0 - snow);
    c += base / (1.0 + 3.0 * snow) * LAMP * (uFrost.x > 0.0 ? pow(max(cover.a, 0.0), 1.0 + 0.9 * uFrost.x) : cover.a) * uNightK * 2.3;   // the eye settles on snow's own brightness
    c += LAMP * cover.a * uNightK * 0.22 * damp * (0.5 + d1.r);     // (damp, it takes a gleam from every lamp)
    // A dry street has only a dull sheen toward the light at grazing angles.
    vec3 hv = normalize(uKeyDir - e);
    c += uKeyCol * shadow * ao * (0.035 * road * (1.0 - film) * (1.0 - mk) + 0.30 * damp) * pow(max(dot(hv, n), 0.0), 24.0);
#ifdef MATTER
    if (mSeen > 0.0) c += sheen(vP, ns, e, gRough, shadow, aroundAt(vP, reflect(e, ns), gRough, gRough, round)) * ao * mSeen * (1.0 - film);
#endif
    // Seen along it a dry street takes on the sky it leads to: dark and cool underfoot, falling away to light.
    float skim = street * (0.24 + 0.26 * road) * (1.0 - water) * (1.0 - snow) * (1.0 - film) * pow(clamp(1.0 + e.z, 0.0, 1.0), 13.0) * (0.55 + 0.45 * shadow);
    if (skim > 0.004) c = mix(c, skyAt(dW + uUp * 0.16, 1.6) * vec3(0.84, 0.88, 0.92) + uKeyCol * shadow * 0.05, skim);
    // With the Sun low a street that runs toward it shines like metal, far into the picture.
    if (uGold.x + moist > 0.0) {
        float to = max(dot(e.xy, uGlow.xy), 0.0), sheen = max(uGold.x * (0.34 + 0.66 * to * to), moist * (0.75 + 0.5 * grit)) * (0.55 + 0.35 * road) * (1.0 - lawn) * (1.0 - water) * (1.0 - snow) * pow(clamp(1.0 + e.z, 0.0, 1.0), 9.0);
        if (sheen > 0.01) c = mix(c, skyAt(dW + uUp * (0.10 + 0.20 * moist), 1.4) * (0.85 + 0.5 * d1.r) * (1.0 - 0.25 * moist) + uKeyCol * shadow * 0.10 * to, sheen *
#if SHADOW_STEPS > 16
            overRoofs(vP, normalize(e.xy + 1e-4)));
#else
            (0.35 + 0.65 * openSky(relief.y, 0.0)));
#endif
    }
    float mirrorK = 0.0;
    if (frozen > 0.01) {
        // A dull mirror, and no glitter: a broad cold sheen toward the light.
        vec3 R = vec3(e.xy, abs(e.z) + 0.004);
        float open = reach(vP + vec3(0.0, 0.0, 0.3 + deep), R, 20.0, 1.0), f = (0.03 + 0.80 * pow(max(1.0 + min(e.z, 0.0), 0.0), 4.0)) * frozen * (1.0 - snow);
        c = mix(c, skyAt(uEast * R.x + uNorth * R.y + uUp * R.z, 2.2) * mix(0.25, 0.92, open) + uKeyCol * shadow * pow(max(hv.z, 0.0), 220.0) * 0.5, f);
        mirrorK = f * (1.0 - open) * 0.6;
    }
    if (water > 0.01 || uWet > 0.0 || uFogL.a > 0.0) {
        float still = max(water, stand * (1.0 - snow)), k = max(still, max(damp * 0.42, film * hard * mix(mix(0.42, 0.62, road), 0.80, max(brim, uRain.x))) * (1.0 - snow));
        vec4 waves = vec4(0.0);                              // the slope; its mean square, drawn or not; white crests
        // (The ocean's slopes only where waves come in or water lies far round: a river at the sea's height is no ocean.)
        if (water > 0.0) waves = water * wavesAt(vP.xy, vec2(gx.x, gy.x), vec2(gx.y, gy.y), px, uWave, mix(1.0, smoothstep(0.10, 0.95, textureLod(uCoverF, vP.xy / uMapM.z + 0.5, uOpenSea.y - 2.0).b), onMap),
            sea <= 0.0 || uOpenSea.x > 0.0 ? uOpenSea.x : sea * mix(1.0, smoothstep(0.75, 0.98, textureLod(uCoverF, vP.xy / uMapM.z + 0.5, uOpenSea.y).b), onMap));
        vec2 tilt = waves.xy;
        float drop = 0.0, ring = 1.0, blunt = waves.z * mix(0.45, 1.0, smoothstep(0.1, 2.0, px)) + 0.004 * water * uRain.x * smoothstep(0.004, 0.03, px);      // (what is too fine to be drawn; the drops' rings farther out)
        float rough = sqrt(max(blunt, 0.0)), clean = exp(-blunt / 0.0064);      // (how much of a mirror is left)
        if (uRain.x > 0.0 && px < mix(0.05, 0.08, water)) {
            vec3 g = rings(walk, uRain.x, uRain.y) * mix(vec3(vec2(1.0 - smoothstep(0.010, 0.030, px)), 1.0 - smoothstep(0.02, 0.05, px)), vec3(1.0 - smoothstep(0.02, 0.08, px)), water);
            tilt += g.xy * mix(0.16, 0.32, water);
            tilt *= still;                                   // (a film shows no rings, only the splash)
            drop = g.z;
            ring -= 0.7 * water * clamp(dot(g.xy, normalize(e.xy + 1e-4)), -1.0, 1.0);
        }
        // The film smooths the stone, not flat: every grain and slab leans its own way. Farther out the cells of a grid about the viewer,
        // as fine as the pixels (K a radian), stand for the grains.
        vec2 slope = vec2(0.0);
        float matte = 0.02, grains = 0.5;
        if (film > 0.0) {
            float K = exp2(floor(log2(max(uPxPerRad, 1.0)) + 0.4));
            vec2 cell = vec2(atan(v.x, v.y + 1e-5), -e.z) * K;
            grains = GRAIN_AT(r > 0.011 * K ? cell / 128.0 : walk / 0.93, 0.0).r * 0.85 + 0.15 * GRAIN_AT(cell * vec2(0.0013, 0.0035), 0.0).r;
            slope = (vec2(d1.r - 0.515, grains - 0.5) * mix(0.10, 0.20, road) * fine + (rnd2(slab + 3.0) - 0.5) * 0.07 * paved * fine) * (1.0 - 0.6 * brim) * (1.0 - still);
            matte = mix(mix(0.085, 0.13, road), 0.028, max(still, 0.5 * brim));
            k *= mix(0.55 + 0.90 * grains, 1.0, still);
        }
        // (Seen flat, waves show their near sides.)
        vec3 m = normalize(vec3(tilt - normalize(e.xy + 1e-4) * rough * (1.0 - clean) * (1.0 - smoothstep(0.0, 0.5, -e.z)) + (1.0 - water) * (vec2(d1.r, d1.b) - 0.5) * 0.006 + 0.5 * slope, 1.0));
        vec3 R = reflect(e, m);
        // (Ripples too fine to be drawn scatter it.)
        if (water > 0.0) R.xy += (fract(vec2(ign(gl_FragCoord.xy + 7.0), ign(gl_FragCoord.yx + 3.0)) + uSeed * vec2(1.0, 1.618)) - 0.5) * 1.5 * rough;
        R.z = abs(R.z) + 0.004;
        // (Damp stone in deep fog has nothing far off to mirror: not worth the way there.)
        float keeps = max(clean, 0.4 + 0.4 * uNightK);                       // (however rough: what is mirrored is drawn out long, render/air.js, and stays)
#if SHADOW_STEPS > 0
        float shown = 0.0, soaking = smoothstep(0.0, 0.4, uWet);
        if (uWet > 0.0) {
            // (All that the picture itself shows, its sky too, is the air pass's to mirror: render/air.js. On a river that comes and goes slowly with the film, never at once.)
            vec3 V = mat3(viewMatrix) * (uEast * R.x + uNorth * R.y + uUp * R.z);
            vec2 at = 0.5 - 0.5 * abs(V.xy * vWide) / max(-V.z, 1e-3), edge = smoothstep(vec2(0.0), vec2(0.07, 0.10), at);
            shown = V.z < -0.05 ? edge.x * edge.y * uOpaque * mix(1.0, keeps * soaking, water) : 0.0;
        }
        // (A rough sea by day looks up, over what stands behind it: not worth the way there either. Else it is asked along the still water's ray: ripple by ripple the far shore would lie on it in flecks.)
        float open = 1.0 - shown, far1 = uNightK > 0.0 ? 1.0 : max(smoothstep(0.02, 0.1, clean), soaking);
        if (uFogL.a >= 1.0 && water < 0.01) open = 0.3;
        // (A wall that stands in the water begins right at it: nearer than that way takes its first look.)
        else if (water > 0.5 && shown < 0.999 && nearK(vP.xy) >= 1.0 && footed(vec3(vP.xy, (vSink.x > 2.5 ? vP.z : max(vP.z, relief.x)) + 0.12), R.xy, 0.02 - e.z)) open = 0.0;
        else if (shown < 0.999 && far1 > 0.0) open *= mix(1.0, reach(vP + vec3(0.0, 0.0, 0.3 + deep), vec3(R.xy, mix(R.z, 0.02 - e.z, water)), mix(34.0, 1.0 / (0.03 + 1.5 * rough), water), 1.0 + 2.6 * water), far1);
#else
        float open = uWet > 0.0 ? mix(1.0, openSky(relief.y, 0.0) * openSky(relief.y, 0.0), 1.0 - water) : 1.0;
#endif
        vec3 h = normalize(uKeyDir - e);
        float g = max(dot(h, m), 0.0);
        // The light's path: sparks where a ripple tilts just right, and a soft column under them.
        float glint = (pow(max(g, 0.0), 2400.0) * 5.0 + pow(max(g, 0.0), 420.0) * 0.22) * (1.0 - film);
        if (water * shadow > 0.0) glint = mix(glint, sparks(vP, e, h, waves.xyz + vec3(0.0, 0.0, 0.003), px, uRain.y), water);      // (on the stillest lake too a low Sun leaves more than a dot)
        vec3 sky = open <= 0.0 ? vec3(0.0) : skyAt(uEast * R.x + uNorth * R.y + uUp * R.z, 0.8 + 2.4 * (1.0 - clean)) + min(uKeyGlint * shadow * glint, uKeyDisc);
        float f = clamp(0.02 + 0.98 * pow(max(1.0 + min(dot(e, m), 0.0) - 0.07 * film * (1.0 - still), 0.0), 5.0) + 0.03 + (RIM_TAPS > 0 ? 0.09 * film * uNightK : 0.0), 0.0, 1.0);      // (by night the eye takes in more of what a wet street shows)
        // Looking down one sees into it: green-blue, lighter over the shallows at the edge.
        float shore = 1.0 - smoothstep(0.55, 0.98, cover.b * onMap + (1.0 - onMap));
        vec3 body = water <= 0.0 ? vec3(0.0) : mix(vec3(0.010, 0.030, 0.036), vec3(0.055, 0.085, 0.070), shore * 0.8) * (round * 1.5 + uKeyCol * max(uKeyDir.z, 0.0) * shadow * 0.5);
        vec3 deep = mix(c, body * ring, water);
        float seen = mix(open, 1.0, 0.8 * uFogL.a);            // (what would stand in the mirror is lost in the fog itself)
        c = mix(c, mix(deep, sky * seen + (1.0 - seen) * uAmbient * mix(0.30, 0.05, clean), f), k);
        c = mix(c, 0.42 * (round + uKeyCol * max(uKeyDir.z, 0.0) * shadow), min(waves.w, 1.0));
        c += (uAmbient * 0.24 + LAMP * cover.a * uNightK * 1.1) * drop * 0.55;      // the splash
        c *= 1.0 - 0.35 * smoothstep(0.30, 0.45, cover.b) * (1.0 - smoothstep(0.45, 0.62, cover.b)) * onMap;   // the wet line along the bank
        mirrorK = max(mirrorK, k * f * (1.0 - open) * (1.0 - 0.4 * uFogL.a) * mix(1.0, keeps, water) * (1.0 - min(waves.w, 1.0)));
        // (Under a bridge the ray meets its underside, which no picture shows; but where it comes out beside it.)
        if (vSink.x > 2.5) { vec2 q = vP.xy + R.xy / max(R.z, 0.02) * max(relief.x - vP.z - 0.8, 0.1); if (textureLod(uCoverN, q / uMapM.x + 0.5, 0.0).b < 0.5) mirrorK = 0.0; }
        if (film > 0.0) {
            vec3 M = normalize(vec3(tilt + slope, 1.0));
            // (Grass, soil and rock scatter the light; far off no grain is as large as a pixel.)
            float on = film * (1.0 - snow) * max(smoothstep(0.35, 0.9, hard), still) * (1.0 - smoothstep(150.0, 600.0, r)), single = 1.0 - smoothstep(35.0, 80.0, r);
            vec2 along = normalize(e.xy + 1e-4);
            float lamps = uNightK > 0.0 ? streaks(vP, e, along, M, matte, still) * on : 0.0, key = shadow > 0.0 ? thrownBack(M, e, along, uKeyDir, max(matte, 0.04)) * on : 0.0;
            c += vec3(1.0, 0.70, 0.39) * uNightK * mix(lamps, glitter(lamps, grains), (1.0 - still) * single) + min(uKeyCol * mix(key, glitter(key, grains), (1.0 - still) * single), uKeyDisc) * shadow;
            c += uKeyCol * shadow * 0.02 * film * lawn * (1.0 - snow) * pow(max(dot(hv, n), 0.0), 8.0);      // (wet grass: a dull sheen)
        }
    }
    // Past the mapped streets a bright town goes on as far as its own light in the sky says: steady points, one at
    // most to a cell of a polar grid, each a pixel or so wide however far.
    float city = uNightK * smoothstep(6.0, 60.0, uSgLpZen) * smoothstep(1500.0, 2600.0, r) * (1.0 - smoothstep(0.02, 0.07, green)) * (1.0 - water) * smoothstep(0.97, 0.995, n.z);
    if (city > 0.0) {
        // (How fast the grid runs, from how fast the ground does: a derivative in here would be taken everywhere.)
        float l2 = max(dot(v.xy, v.xy), 1.0);
        vec2 g = vec2(atan(v.x, v.y) * 230.0, log2(max(l2, 1.0)) * 17.0), id = floor(g);
        vec2 w1 = max(vec2(230.0, 49.05) / l2 * (abs(vec2(gx.x * v.y - gy.x * v.x, gx.x * v.x + gy.x * v.y)) + abs(vec2(gx.y * v.y - gy.y * v.x, gx.y * v.x + gy.y * v.y))), vec2(1e-4));
        float h1 = hash1(vec3(id, 3.0)), h2 = hash1(vec3(id.yx, 7.0));
        vec2 at = (g - id - vec2(0.2 + 0.6 * h1, 0.2 + 0.6 * h2)) / w1;
        c += mix(vec3(1.0, 0.60, 0.26), vec3(0.85, 0.94, 1.0), step(0.62, h1)) * city * step(h2, 0.55) * (0.25 + 1.2 * h1 * h1) * exp(-dot(at, at) * 0.8) * (1.0 - smoothstep(0.5, 1.5, max(w1.x, w1.y)));
    }
    harden(base * sunny, c);
    gl_FragColor = finish(c, dW, e, r, mirrorK);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

/**
 * The skins of walls (geo/town.js SKIN), shared with the town's small parts (town.glsl.js).
 * skinOf: a factor on the wall's colour at p (metres along and up it) and the tilt of its surface (along, up).
 * px: metres a pixel spans there; whatever is finer than a pixel fades into its mean.
 */
export const SKIN_CHUNK = /* glsl */`
${MATTER_CHUNK}
float rough(vec2 p) { return GRAIN(p * 0.0078125).r; }
// (In a branch the card cannot tell how wide a pixel is: k, what p was multiplied by.)
float grain(vec2 p, float px, float k) { return GRAIN_AT(p * k * 0.0078125, log2(max(px * k, 1.0))).r; }
// relief: how far (m) an edge stands out (bumped: its slope); lumps: the slope of what is only uneven.
float relief = 0.0;
#if WALLS > 0
float lump(vec2 p, float px, float k) {
    vec2 q = p * k - 0.5, i = floor(q), f = q - i;
    return GRAIN_AT((i + f * f * (3.0 - 2.0 * f) + 0.5) * 0.0078125, log2(max(px * k * 1.6, 1.0))).r;
}
vec2 lumps(vec2 p, float px, float k, float high) {
    float e = max(0.35 / k, px), h = lump(p, px, k);
    return (h - vec2(lump(p + vec2(e, 0.0), px, k), lump(p + vec2(0.0, e), px, k))) * high / e;
}
vec3 bumped(vec3 n, vec3 nb) {
    vec3 X = dFdx(vP), Y = dFdy(vP), a = cross(Y, n), b = cross(n, X);
    float k = dot(X, a);
    vec3 g = (dFdx(relief) * a + dFdy(relief) * b) / (k + 1e-9);
    return normalize(nb - g * min(1.0, 0.7 / max(length(g), 1e-4)));
}
#endif
#ifdef MATTER
vec2 mDx = vec2(0.0), mDy = vec2(0.0);                 // how far a pixel reaches on the wall (m): said before skinOf is asked
/** The photographed surface of a skin, and how its courses are fitted to ours (along, up). */
int scanOf(int skin, float seed, out vec2 fit) {
    fit = vec2(1.0);
    if (skin == 0 || skin == 8) return seed < 100.0 ? M_plaster : seed < 200.0 ? M_render : M_plasterOld;
    if (skin == 2 || skin == 16) { fit = vec2(1.07, 1.80); return M_brick; }
    if (skin == 3 || skin == 7) return seed < 128.0 ? M_concrete : M_concreteOld;
    if (skin == 4 || skin == 9) { fit = vec2(1.0, skin == 4 ? 1.283 : 1.76); return seed < 128.0 ? M_boards : M_boardsDark; }
    if (skin == 18) return M_boards;
    if (skin == 6) return M_limestone;
    if (skin == 10) return M_rubble;
    if (skin == 11) return M_plasterOld;               // (where it has flaked off is drawn: a photograph of that repeats, and reads as camouflage)
    if (skin == 14) return M_rust;
    if (skin == 15) return M_soil;
    if (skin == 12 || skin == 17) return M_concreteOld;
    return skin == 1 ? M_render : M_stains;
}
#endif
vec3 room = vec3(3.0, 2.9, 0.0);                       // of what is built storey by storey: a bay, a storey, how high the first floor lies above one (m)
float skinOf(int skin, vec2 p, float px, float seed, out vec2 tilt, inout vec3 base) {
    // Rain runs down, dust stays: long upright stains over broad patches.
    float worn = rough(vec2(p.x * 1.3 + seed * 3.0, p.y * 0.09)) * 0.55 + rough(p * 0.21 + seed) * 0.45;
    float c = 0.80 + 0.40 * worn;
    vec4 s = vec4(0.0);                                // course: length, height, joint, spread of tones
    float drawn = 1.0;                                 // (what a photograph brings along need not be drawn: bricks, rubble)
#ifdef MATTER
    drawn = skin == 2 || skin == 10 ? 1.0 - uMatterK * (1.0 - smoothstep(0.03, 0.12, px)) : 1.0;
    c = mix(c, 0.90 + 0.20 * worn, uMatterK);
#endif
    float bond = 0.5;
    tilt = vec2(0.0);
    if (skin == 5) {
        float k = 1.0 - smoothstep(0.025, 0.07, px), a = p.x * 39.27;   // corrugated sheet, 16 cm
        tilt = vec2(cos(a) * 0.40 * k, 0.0);
        c *= 1.0 + 0.07 * sin(a) * k;
    } else if (skin == 1) { s = vec4(0.235, 0.085, 0.010, 0.13); bond = 0.0; }
    else if (skin == 2) s = vec4(0.25, 0.083, 0.011, 0.30);
    else if (skin == 3) { s = vec4(1.8, 0.9, 0.014, 0.12); bond = 0.0; }
    else if (skin == 4) { s = vec4(3.7, 0.185, 0.012, 0.08); }
    else if (skin == 6) s = vec4(0.92, 0.44, 0.012, 0.09);
    vec2 lay = p, cell = vec2(p.x / room.x, (p.y - room.z) / room.y);
    float show = drawn;
    if (skin == 8) {                                   // timber: posts, rails and here and there a brace, and limewash between them
        vec2 g = vec2(cell.x * 2.0, cell.y), f = fract(g), q = vec2(0.5 * room.x, room.y), at = (f - 0.5) * q;
        float h = hash1(vec3(floor(g), seed)), a = max(px, 0.008);
        float d = min(0.5 * q.x - abs(at.x) - 0.09, min(0.5 * q.y - abs(at.y) - 0.10, abs(at.y + 0.12 * q.y) - 0.07));
        if (h < 0.45) d = min(d, abs(at.x * (h < 0.22 ? 1.0 : -1.0) * q.y - at.y * q.x) / length(q) - 0.07);
        float wood = (1.0 - smoothstep(-a, a, d)) * step(0.35, p.y);
        base = mix(base, mix(vec3(0.060, 0.042, 0.032), vec3(0.115, 0.075, 0.050), h) * (0.75 + 0.5 * grain(p, px, 9.0)), wood);
        tilt = vec2(0.0);
        c = mix(c, 1.0, 0.5 * wood);
#if WALLS > 0
        relief = 0.022 * smoothstep(-0.012 - 1.5 * px, 0.006 + 1.5 * px, d) * step(0.35, p.y) * (1.0 - smoothstep(0.015, 0.04, px));      // the beams stand proud
        c *= 1.0 - 0.38 * (1.0 - wood) * smoothstep(-0.05, -0.004, d) * step(0.35, p.y) * (1.0 - smoothstep(0.01, 0.05, px));
#endif
    } else if (skin == 9) s = vec4(0.17, 0.135, 0.007, 0.46);
    else if (skin == 10) {                             // rubble: no two stones alike
        lay += 0.20 * (vec2(grain(p, px, 4.7), grain(p.yx + 3.0, px, 4.7)) - 0.5);
        s = vec4(0.47, 0.25, 0.020, 0.50);
    } else if (skin == 11 || skin == 16) {
        float open = 0.0;
        if (skin == 11) {                              // limewash that comes off, and the bricks under it
            float m = 0.52 * grain(p + seed * 7.0, px, 0.9) + (px < 0.12 ? 0.30 * grain(p, px, 3.7) + 0.18 * grain(p.yx, px, 11.0) : 0.24) + 0.16 * exp(-p.y * 0.8);
            open = smoothstep(0.615, 0.632 + px, m) * drawn;
            c *= 1.0 - 0.16 * smoothstep(0.53, 0.61, m) * (1.0 - open);
        } else {                                       // a frame of concrete filled in with bricks
            vec2 e = (0.5 - abs(fract(cell) - 0.5)) * room.xy;
            open = smoothstep(0.0, 0.03 + px, min(e.x - 0.15, e.y - 0.16));
            base = mix(vec3(0.255, 0.245, 0.225), base, open);
        }
        s = skin == 11 ? vec4(0.25, 0.083, 0.011, 0.30) : vec4(0.34, 0.20, 0.016, 0.30);
        if (skin == 11) base = mix(base, mix(base * 0.55, vec3(0.27, 0.165, 0.120), 0.6), open);
        show = open;
#if WALLS > 0
        relief = (skin == 11 ? -0.012 : -0.020) * open * (1.0 - smoothstep(0.015, 0.04, px));
#endif
    } else if (skin == 12) { s = vec4(2.4, 0.115, 0.004, 0.17); bond = 0.37; }      // the grain of the boards it was cast in
    else if (skin == 13) {                             // glazed tiles, two by two a flower
        s = vec4(0.15, 0.15, 0.004, 0.06); bond = 0.0;
        vec2 f = abs(fract(p / 0.30) - 0.5);
        float d = length(f), ink = max(1.0 - smoothstep(0.035, 0.045 + px * 3.0, abs(d - 0.33)), 1.0 - smoothstep(0.13, 0.15 + px * 3.0, abs(f.x - f.y) + 0.45 * d));
        base = mix(base, seed < 90.0 ? vec3(0.075, 0.15, 0.33) : seed < 170.0 ? vec3(0.10, 0.23, 0.17) : vec3(0.36, 0.22, 0.07), mix(0.17, ink * 0.48, 1.0 - smoothstep(0.015, 0.055, px)));
    } else if (skin == 14) {                           // sheets that rust from their edges down
        float a = p.x * 39.27, k = 1.0 - smoothstep(0.025, 0.07, px), m = 0.55 * grain(vec2(p.x * 1.7, p.y * 0.45) + seed, px, 1.0) + 0.45 * grain(p, px, 4.3) + 0.16 * (1.0 - fract(p.y / 2.2));
        tilt = vec2(cos(a) * 0.40 * k, 0.0);
        c *= 1.0 + 0.07 * sin(a) * k;
        base = mix(base, mix(vec3(0.105, 0.045, 0.025), vec3(0.23, 0.105, 0.045), grain(p, px, 9.0)), 0.88 * smoothstep(0.52, 0.72, m));
    } else if (skin == 15) {                           // earth, by hand
        c *= 0.78 + 0.44 * grain(p, px, 1.3);
        tilt = (vec2(grain(p, px, 3.1), grain(p.yx + 4.0, px, 3.1)) - 0.5) * 0.5 * (1.0 - smoothstep(0.05, 0.3, px));
        c *= 1.0 - 0.22 * exp(-p.y * 1.6);
    } else if (skin == 17) {                           // whole rooms' walls, cast, hung up and sealed with tar
        vec2 e = (0.5 - abs(fract(cell) - 0.5)) * room.xy;
        c *= (1.0 + 0.14 * (hash1(vec3(floor(cell), seed)) - 0.5)) * (1.0 - 0.50 * (1.0 - smoothstep(0.022, 0.030 + px, min(e.x, e.y))) * min(1.0, 0.06 / px));
        c *= 1.0 - 0.10 * (1.0 - smoothstep(0.0, 0.5, e.y)) * grain(p, px, 2.0);
    } else if (skin == 18) { s = vec4(6.0, 0.25, 0.014, 0.16); tilt.y = 0.0; }
    c *= 1.0 + (rough(p * 31.0) - 0.5) * 0.10 * (1.0 - smoothstep(0.008, 0.04, px));
#if WALLS > 0
    vec2 uneven = vec2(0.0);
    if (px < 0.15 && skin != 5 && skin != 14) {
        float soft = skin == 0 || skin == 8 || skin == 11 || skin == 15 ? 1.0 : skin == 1 || skin == 7 || skin == 13 || skin == 17 ? 0.15 : 0.7;
        uneven = (lumps(p + seed, px, 3.7, 0.010) + lumps(p.yx, px, 16.0, 0.0022).yx + lumps(p + 3.0, px, 71.0, 0.0008)) * soft;
    }
#else
    // The hand of whoever laid it on: a soft unevenness that a low or a dull light finds.
    float hand = max(uGold.x, uOver) * (1.0 - smoothstep(0.02, 0.09, px));
    vec2 uneven = hand > 0.0 ? (vec2(rough(p * 11.0 + 0.3), rough(p.yx * 11.0 + 5.7)) - 0.5) * 0.14 * hand : vec2(0.0);
#endif
    if (s.x > 0.0) {
        float k = 1.0 - smoothstep(0.22 * s.y, 0.62 * s.y, px), row = floor(lay.y / s.y);
        k *= show;
        vec2 q = vec2(lay.x / s.x + bond * mod(row, 2.0), lay.y / s.y), f = fract(q), d = min(f, 1.0 - f) * s.xy;
        c *= 1.0 + (hash1(vec3(floor(q), 5.0 + seed)) - 0.5) * s.w * k;
        float j = 1.0 - smoothstep(s.z, s.z + max(px, 0.004), min(d.x, d.y));
        c *= 1.0 - (skin == 1 || skin == 6 || skin == 13 ? 0.11 : 0.20) * j * k;
        if (skin == 4) { tilt.y = -0.28 * k; c *= 1.0 - 0.30 * exp(-(1.0 - f.y) * 9.0) * k; }      // each board overhangs the one below
        else if (skin == 9) c *= 1.0 - 0.34 * exp(-(1.0 - f.y) * 6.0) * k;
        else if (skin == 18) { tilt.y = (f.y - 0.5) * 1.5 * k; c *= 1.0 - 0.45 * exp(-min(f.y, 1.0 - f.y) * 16.0) * k; }
#if WALLS > 0
        else {
            // b: a stone's round edge, how steep; how far it may lean; how rough it is
            vec4 b = skin == 10 ? vec4(0.050, 0.30, 0.26, 0.022) : skin == 6 ? vec4(0.020, 0.50, 0.05, 0.004) : skin == 2 || skin == 11 || skin == 16 ? vec4(0.008, 0.30, 0.16, 0.0) : vec4(0.005, 0.35, 0.03, 0.0);
            float id = hash1(vec3(floor(q), 9.0 + seed));
            vec2 round_ = 1.0 - smoothstep(vec2(s.z * 0.5), vec2(s.z + b.x + px), d);
            tilt = (sign(f - 0.5) * round_ * b.y * min(1.0, b.x / px) + vec2(id - 0.5, fract(id * 7.0) - 0.5) * b.z) * k;
            if (b.w > 0.0) tilt += lumps(p + id * 9.0, px, 9.0, b.w) * k;
            c *= 1.0 - 0.12 * max(round_.x, round_.y) * k;
        }
#else
        else tilt = (vec2(f.x < 0.5 ? -1.0 : 1.0, f.y < 0.5 ? -1.0 : 1.0) * (1.0 - smoothstep(s.z, s.z * 2.6, d))) * 0.35 * k;
#endif
        if (skin == 3) {                               // the holes the shuttering ties left
            vec2 h = abs(fract(p / vec2(0.6, 0.45) + 0.5) - 0.5) * vec2(0.6, 0.45);
            c *= 1.0 - 0.35 * (1.0 - smoothstep(0.018, 0.026 + px, length(h))) * (1.0 - smoothstep(0.01, 0.04, px));
        }
    }
    tilt += uneven;
#ifdef MATTER
    vec2 fit;
    int l = scanOf(skin, seed, fit);
    vec2 from = vec2(seed * 0.37, seed * 0.11);        // (no house begins where its neighbour does)
    vec3 t = matter(l, p * fit + from, mDx * fit, mDy * fit);
    // (Rust is orange on the whole: against that its bare iron would be violet, its flakes yellow. It lends its light and dark, and brown where it is dark.)
    if (skin == 14) { float y = dot(t, vec3(0.2126, 0.7152, 0.0722)); t = y * mix(vec3(1.22, 0.92, 0.72), vec3(1.0), smoothstep(0.7, 1.25, y)); }
    base *= mix(vec3(1.0), t, uMatterK);
    tilt = mix(tilt, tilt * 0.5 + mTilt * (skin == 5 || skin == 14 ? 0.3 : 0.9), uMatterK);
    mRough = mix(0.95, mRough, uMatterK);
#endif
    return c;
}
`;

/**
 * What is written on signs: strokes that look like writing and say nothing, in the kind of script of the region (uScript.x: 0 upright letters, 1 characters in squares, 2 a line with
 * strokes over it, 3 strokes under a line). After FRAG_HEAD.
 */
export const SCRIPT_CHUNK = /* glsl */`
uniform vec2 uScript;
float stroke(vec2 p, vec2 a, vec2 b) { return length(max(max(a - p, p - b), 0.0)); }
// How far p is from the nearest stroke of a sign: in heights of it, which stands on 0, its middle at x = 0.
float letter(vec2 p, vec3 id) {
#ifdef UNREAD
    return 9.0;                                         // (a place's first programs, render/lean.js: blank signs)
#else
    float a = hash1(id), b = hash1(id + 17.0), c = hash1(id + 31.0), d = 9.0, w = 0.24;
    if (uScript.x < 0.5 && a < 0.24) {                 // round, closed or open to the right
        d = b > 0.5 && p.x > 0.10 && abs(p.y - 0.5) < 0.17 ? 0.3 : abs(length(vec2(p.x * 1.72, p.y - 0.5)) - 0.43) * 0.8;
    } else if (uScript.x < 0.5 && a < 0.40) {          // slanted, with a bar or without
        d = max(abs(abs(p.x) - 0.29 * (b < 0.6 ? 1.0 - p.y : p.y)) * 0.96, max(-p.y, p.y - 1.0));
        if (b < 0.6) d = min(d, stroke(p, vec2(-0.17, 0.32), vec2(0.17, 0.32)));
    } else if (uScript.x < 0.5) {                      // stems and arms
        bool one = c > 0.84, two = !one && b > 0.60;
        float arm = fract(a * 13.0), x = one ? 0.0 : -w;
        d = stroke(p, vec2(x, 0.07), vec2(x, 0.93));
        if (two) d = min(d, stroke(p, vec2(w, 0.07), vec2(w, 0.93)));
        if (one ? arm > 0.4 : two ? arm > 0.7 : arm > 0.3) d = min(d, stroke(p, vec2(-w, 0.93), vec2(w, 0.93)));
        if (!one && (two ? arm < 0.4 : fract(b * 13.0) > 0.4)) d = min(d, stroke(p, vec2(-w, 0.52), vec2(two ? w : w * 0.7, 0.52)));
        if (!one && (two ? arm > 0.4 && arm < 0.7 : arm < 0.6)) d = min(d, stroke(p, vec2(-w, 0.07), vec2(w, 0.07)));
    } else if (uScript.x < 1.5) {
        for (int i = 0; i < 3; i++) {
            float u = hash1(id + float(i) * 7.0 + 3.0), v = hash1(id + float(i) * 5.0 + 41.0), y = 0.10 + 0.36 * float(i) + 0.14 * (u - 0.5), x = i < 1 ? 0.0 : (i < 2 ? -0.24 : 0.22) + 0.14 * (u - 0.5);
            if (v > 0.16) d = min(d, stroke(p, vec2(-0.16 - 0.28 * v, y), vec2(0.44 - 0.30 * fract(v * 9.0), y)));
            if (u > 0.30) d = min(d, stroke(p, vec2(x, 0.04 + 0.34 * fract(u * 7.0)), vec2(x, 0.98 - 0.24 * fract(v * 5.0))));
        }
        if (c > 0.7) d = min(d, abs(max(abs(p.x), abs(p.y - 0.42)) - 0.34));
    } else {
        bool over = uScript.x < 2.5;
        float line = over ? 0.28 : 0.86, tip = over ? 0.45 + 0.5 * a : 0.62 - 0.5 * a, x = 0.3 * (c - 0.5);
        d = stroke(p, vec2(-0.5, line), vec2(0.5, line));
        if (b > 0.2) d = min(d, stroke(p, vec2(x, min(line, tip)), vec2(x, max(line, tip))));
        if (c > 0.5) d = min(d, abs(length(p - vec2(0.12, over ? 0.24 : 0.46)) - 0.14));
        if (fract(b * 9.0) > 0.55) d = min(d, length(p - vec2(-0.12, over ? 0.72 - 0.75 * step(0.5, fract(c * 7.0)) : 1.04)));
    }
    return d;
#endif
}
// A name in the middle of a board W metres wide, h high, p from its middle: how much of it is there; one pixel is px metres.
float nameAt(vec2 p, float W, float h, float id, float px) {
    float square = step(0.5, uScript.x) * step(uScript.x, 1.5), wide = h * (uScript.x < 0.5 ? 0.76 : square > 0.5 ? 1.12 : 0.60), lot = hash1(vec3(id, 5.0, 11.0));
    float n = clamp(floor(mix(4.0, 11.0, lot) * (1.0 - 0.45 * square)), 1.0, max(floor(0.84 * W / wide), 1.0)), x = p.x / wide + 0.5 * n, k = floor(x);
    bool there = k >= 0.0 && k < n && abs(p.y) < 0.66 * h && !(n > 6.5 && square < 0.5 && k == floor(n * (0.35 + 0.3 * fract(lot * 7.0))));      // (a gap between two words)
    float a = 0.7 * px / h, t = square > 0.5 ? 0.048 : 0.075, d = letter(vec2((x - k - 0.5) * wide / h, p.y / h + 0.5), vec3(k, id, 3.0));
    return there ? mix(1.0 - smoothstep(t - a, t + a, d), 0.34, smoothstep(0.10, 0.34, a)) : 0.0;
}
`;

/**
 * Buildings: real outlines and heights, invented faces, laid out wall by wall in geo/town.js (wallOf: bays,
 * floors, the façade's kind, what the wall carries), so balconies and doors built there meet the windows
 * here. A window is a hole: its glass lies back in the wall, the Sun draws the lintel's edge on it, behind
 * it hang curtains and stands a room (interior mapping). Far away everything finer than a pixel turns into
 * its mean, and by night the lit windows into a few steady points of light.
 */
export const BUILDING_FRAG = /* glsl */`
varying vec4 vWall;        // along the wall, above its foot, the wall's height (−1: roof), its length (m)
varying vec4 vTone;
flat varying vec4 vFace;   // bays, floors, kind and flags, skin and variant
uniform vec3 uLit;         // share of windows lit at this hour: homes, offices, shops
uniform float uSignal;     // the town's clock (render/town.js)
uniform vec2 uRain;
${FRAG_HEAD}
${SKIN_CHUNK}
${SCRIPT_CHUNK}
// 1 inside |x| < w, b < y < t, with edges a wide.
float within(vec2 p, float w, float b, float t, vec2 a) {
    vec2 k = smoothstep(-a, a, vec2(w - abs(p.x), min(p.y - b, t - p.y)));
    return k.x * k.y;
}
float bar(float d, float half_, float a) { return 1.0 - smoothstep(half_, half_ + a, abs(d)); }
#if WALLS > 0
// A window's wood. o: half width, sill, head, how broad; cut: panes across and down, a bar over the doors
float sash(vec2 p, vec4 o, vec3 cut, vec2 a) {
    vec2 h = vec2(2.0 * o.x, o.z - o.y) / cut.xy, m = abs(fract(vec2(p.x + o.x, o.z - p.y) / h + 0.5) - 0.5) * h;
    return max(max(bar(m.x, o.w * 0.62, a.x), 1.0 - within(p, o.x - o.w, o.y + o.w, o.z - o.w, a)), max(step(1.5, cut.y) * bar(m.y, 0.013, a.y), cut.z * bar(p.y - o.z + 0.5, o.w * 0.45, a.y)));
}
#endif
#if WALLS > 1
uniform sampler2D uWalls;
// The other side of the street in a pane; a: how much of it stands before the sky.
vec4 facing(vec3 p, vec3 R, vec3 n, vec3 T, vec3 sky) {
    vec3 D = R / max(length(R.xy), 0.05), o = p;
    float dt = 0.7, t = 1.4 + dt * (uSeed > 0.0 ? fract(ign(gl_FragCoord.yx) + uSeed) : 0.5), most = -1.0;      // (other steps for every pixel only where many frames make one picture: in a single one they stand as a hatch on the pane)
    for (int i = 0; i < 30 && most <= 0.0; i++) { o = p + D * t; most = max(most, (reliefAt(o.xy, 0.8 * dt).x - o.z) / t); dt *= 1.07; t += dt; }
    if (most < -0.03) return vec4(0.0);
    for (int i = 0; i < 4 && most > 0.0; i++) { dt *= 0.5; o += D * (reliefAt(o.xy, dt).x > o.z ? -dt : dt); }
    vec4 house = textureLod(uWalls, (o.xy + D.xy * 1.6) / uMapM.x + 0.5, 0.0);
    o -= D * 0.7;
    vec3 s = vec3(dot(o, uCastX) - uCastO.x, dot(o, uCastY) - uCastO.y, dot(o, uCastS)) / vec3(uCastE.yy, 6000.0);
    float wall = smoothstep(0.2, 0.3, house.a * nearK(o.xy)) * smoothstep(-0.3, 0.4, o.z - groundAt(o.xy)), blur = 0.02 + 0.003 * t;      // (or the ground before it)
    float sun = mix(uKeyDir.z, max(-dot(n, uKeyDir), 0.0), wall) * (max(abs(s.x), abs(s.y)) > 0.95 ? 1.0 : textureGrad(uCastMap, vec3(s.xy * 0.25 + vec2(0.75, 0.25), 0.5 - s.z), vec2(0.0), vec2(0.0)));
    vec2 g = vec2(dot(o.xy, T.xy) / 2.9, (o.z - uEye.w) / 3.1), k = 1.0 - smoothstep(-blur, blur, abs(fract(g) - 0.5) - vec2(0.18, 0.25));
    vec3 c = mix(vec3(0.08), plaster(house.rgb / clamp(2.0 * house.a, 0.4, 1.0)) * 0.62, wall) * (sky * 1.4 + uKeyCol * sun);
    c = mix(c, skyToward(normalize(vec3(-D.xy, abs(D.z) + 0.25))) * 0.35 + LAMP * uNightK * 0.5 * step(hash1(vec3(floor(g), 3.0)), 0.8 * uLit.x), k.x * k.y * 0.75 * wall);
    return vec4(c, smoothstep(-0.03, 0.0, most));
}
#endif
void main() {
${VIEW_CHUNK}
    bool roof = vWall.z < 0.0;
    vec3 n = roof ? vec3(0.0, 0.0, 1.0) : normalize(cross(dFdx(vP), dFdy(vP)));
    if (dot(n, e) > 0.0) n = -n;
    // (Whole decimetres again: rounding must not move a window.)
    float seed = floor(vTone.a * 255.0 + 0.5), H = floor(vWall.z * 10.0 + 0.5) * 0.1, L = floor(vWall.w * 10.0 + 0.5) * 0.1, up = max(vWall.y, 0.0);
    int bits = int(vFace.z + 0.5), kind = bits & 7, skinV = int(vFace.w + 0.5), skin = (skinV & 7) | ((skinV >> 1) & 24);
    float wear = float(skinV >> 6);
    vec2 grid = max(vec2(length(vec2(dFdx(vWall.x), dFdy(vWall.x))), length(vec2(dFdx(vWall.y), dFdy(vWall.y)))), 1e-4);
    float px = max(grid.x, grid.y);
#ifdef MATTER
    mDx = dFdx(vWall.xy); mDy = dFdy(vWall.xy);
    if (roof) { mDx = dFdx(vP.xy); mDy = dFdy(vP.xy); }
#endif
    vec3 wall = tinge(plaster(vTone.rgb) * 0.62, hash1(vec3(vTone.a * 91.0, 2.0, 8.0))), T = vec3(-n.y, n.x, 0.0), nb = n;
    vec3 glass = vec3(0.0), glowing = vec3(0.0);
    float pane = 0.0, ao = 1.0, sun = 1.0, drench = 0.0;
    // The light and the view in the wall's own axes: along, up, out of it (l) or into it (d).
    vec3 l = vec3(dot(uKeyDir, T), uKeyDir.z, dot(uKeyDir, n)), d = vec3(dot(e, T), e.z, max(-dot(e, n), 0.03));
    float key = sunAt(vP, n), rimG = gRim;
    vec3 sky = indirect(vP, n);
    if (roof) {
        // Gravel, sheet or painted screed, patched and stained where water stands.
        float k = hash1(vec3(seed, 5.0, 2.0)), rx = max(length(dFdx(vP.xy)), length(dFdy(vP.xy)));
        vec2 at = vP.xy + uWalk;
        vec3 deck = k < 0.35 ? vec3(0.27, 0.32, 0.29) : k < 0.7 ? vec3(0.33, 0.325, 0.31) : vec3(0.40, 0.39, 0.37);
        wall = mix(deck, wall * 0.6, 0.25) * (0.80 + 0.36 * rough(at * 0.35 + seed)) * (1.0 + (rough(at * 9.0) - 0.5) * 0.14 * (1.0 - smoothstep(0.05, 0.3, rx)));
        if (bits > 0) {                                // bitumen in lanes, clay pavers, sedum, whitewash, earth
            float a = grain(at, rx, 0.5), b = grain(at, rx, 3.0);
            wall = bits == 1 ? vec3(0.115, 0.120, 0.125) * (0.7 + 0.35 * a + 0.25 * b) : bits == 2 ? vec3(0.40, 0.215, 0.145) * (0.7 + 0.5 * a) : bits == 3 ? mix(vec3(0.095, 0.135, 0.050), vec3(0.20, 0.13, 0.065), smoothstep(0.45, 0.7, a)) * (0.55 + 0.9 * b)
                : bits == 4 ? vec3(0.40, 0.395, 0.37) * (0.80 + 0.30 * a) : vec3(0.33, 0.245, 0.165) * (0.72 + 0.5 * a);
            vec2 g = bits == 1 ? vec2(1.0, 8.0) : vec2(0.33), f = abs(fract(at / g) - 0.5) * g;
            if (bits < 3) wall *= 1.0 - (bits == 1 ? 0.30 : 0.22) * smoothstep(-0.012 - rx, 0.0, max(f.x - 0.5 * g.x + 0.012, f.y - 0.5 * g.y + 0.012)) * (1.0 - smoothstep(0.03, 0.4 * g.x, rx));
        }
        vec2 j = abs(fract(at / 3.1 + seed) - 0.5) * 3.1;
        if (bits == 0) wall *= 1.0 - 0.13 * smoothstep(1.55 - max(0.03, rx), 1.55, max(j.x, j.y)) * (1.0 - smoothstep(0.1, 0.8, rx));
        drench = uWet;
        wall = mix(wall, vec3(0.60, 0.64, 0.71), max(uSnow, 0.5 * uHoar.x * hoarLeft(key)));
        if (uFrost.x > 0.0) { vec3 h = carved(vP.xy, rx); wall = mix(wall, packed(h.z), uFrost.x); nb = normalize(n - vec3(h.xy * 0.7 * uFrost.x * (1.0 - smoothstep(0.6, 3.0, rx)), 0.0)); }
    } else {
        bool tall = (bits & 8) != 0, shop = (bits & 16) != 0, built = (bits & 32) != 0, painted = (bits & 64) != 0 && kind == 2, pitched = (bits & 128) != 0;
        // (Bars before the windows, an empty house: the eighth bits of its bays and floors.)
        bool caged = vFace.x > 127.5, dead = kind != 4 && vFace.y > 127.5;
        float bays = caged ? vFace.x - 128.0 : vFace.x, floors = dead ? vFace.y - 128.0 : vFace.y;
        float cap = pitched ? 0.25 : clamp(0.05 * H, 0.35, 0.9) + 0.25, top = H - up, g = tall ? 1.3 : 1.0, fh = (H - cap) / (floors - 1.0 + g);
        room = vec3(bays > 0.5 ? L / bays : 3.0, fh, (g - 1.0) * fh);
        // Under its floor a house on a slope stands on a base (geo/town.js setSills): of stone or of plain render, unless it is of brick or stone itself; what splashes and climbs there goes by the pavement, not by the floor.
        float y = vWall.y, rise = up;
        if (y < 0.0) {
            rise = max(vP.z - groundAt(vP.xy + n.xy * 0.6), 0.0);
            if (skin != 2 && skin != 6 && skin != 10) skin = hash1(vec3(seed, 3.0, 17.0)) < 0.5 ? 6 : 0;
            wall = mix(wall * 0.80, vec3(0.225, 0.215, 0.197), 0.42);
        }
        vec2 tilt;
        float laid = skinOf(skin, vec2(vWall.x, y), px, seed, tilt, wall);
        wall *= laid;
        if (y < 0.0) wall *= y > -0.10 ? 1.18 : 1.0 - 0.36 * exp((y + 0.10) / 0.07) * (1.0 - smoothstep(0.03, 0.2, px));      // (a ledge at the floor, and its shade)
        nb = normalize(n + T * tilt.x + vec3(0.0, 0.0, tilt.y));
#if WALLS > 0
        if (kind != 4 && px < 0.08) {                  // a corner is worn round and chipped
            float rub = 1.0 - smoothstep(0.0, 0.010 + 0.055 * pow(max(lump(vec2(seed, y), px, 6.0), 0.0), 3.0) + px, min(vWall.x, L - vWall.x));
            relief -= 0.012 * rub * (1.0 - smoothstep(0.01, 0.03, px));
            wall *= 1.0 + 0.20 * rub * (1.0 - px / 0.08);
        }
#endif
        if (kind == 0 && (bits & 64) != 0) {
            // What was once advertised on the bare side of the house: a field of paint, a disc, bands, tall strokes nobody can read any more.
            float h1 = hash1(vec3(seed, 1.0, 44.0)), foot = max(H * 0.34, 2.6);
            vec2 f = vec2((vWall.x - 0.5 * L) / (0.40 * L), 2.0 * (up - foot) / max(H - cap - 0.5 - foot, 1.0) - 1.0), a = grid / vec2(0.40 * L, 0.5 * H);
            float in1 = within(f, 1.0, -1.0, 1.0, a), id = floor((f.x + 1.0) * 4.0), stroke = within(vec2(fract((f.x + 1.0) * 4.0) - 0.5, f.y), 0.18 + 0.16 * hash1(vec3(id, seed, 1.0)), -0.62, -0.12 + 0.18 * hash1(vec3(id, seed, 2.0)), a * vec2(4.0, 1.0));
            float ink = max(max(stroke * step(0.15, hash1(vec3(id, seed, 3.0))), within(f, 0.92, -0.86, -0.76, a)), within(vec2(f.x, f.y), 0.92, 0.82, 0.9, a));
            ink = max(ink, 1.0 - smoothstep(0.30, 0.32 + a.y, length(vec2((f.x - 0.55 * (h1 - 0.5)) * 0.8 * L / max(H - foot, 1.0), f.y - 0.46))));
            vec3 field = h1 < 0.3 ? vec3(0.10, 0.17, 0.27) : h1 < 0.55 ? vec3(0.42, 0.28, 0.10) : h1 < 0.8 ? vec3(0.34, 0.10, 0.07) : vec3(0.10, 0.20, 0.15);
            wall = mix(wall, mix(field, vec3(0.60, 0.56, 0.46), ink) * (0.7 + 0.6 * wall / max(max(wall.r, wall.g), 1e-3)), in1 * (0.25 + 0.45 * smoothstep(0.32, 0.62, grain(vec2(vWall.x, up), px, 0.9))));
        }
        wall *= 1.0 - 0.18 * exp(-rise / 0.5) * rough(vec2(vWall.x * 2.0, seed));     // splashes at the foot
        // What years of weather do: damp climbs from the foot, and rain drags the roof's dirt down the wall in runs that part and thin out.
#if SHADOW_STEPS > 16
        float runs = px > 0.5 ? 0.0 : smoothstep(0.50, 0.80, rough(vec2(vWall.x * 5.5 + seed, y * 0.35)) * 0.6 + rough(vec2(vWall.x * 1.1, seed + 7.0)) * 0.4), stale = exp(-rise / 0.9);
        if (stale > 0.02) stale *= smoothstep(0.30, 0.62, rough(vec2(vWall.x * 1.7 + seed, y * 0.8)));
#else
        float runs = 0.7 * smoothstep(1.00, 1.14, laid), stale = exp(-rise / 0.9) * smoothstep(0.92, 1.06, laid);
#endif
        float under = max(top - (pitched ? 0.0 : cap), 0.0);
        wall *= mix(vec3(1.0), vec3(0.66, 0.68, 0.64), clamp((runs * (0.16 + 0.50 * exp(-under / 2.2)) * (1.0 - smoothstep(0.1, 0.5, px)) + 0.75 * stale) * (0.35 + 0.65 * wear), 0.0, 1.0));
        // (Damp blackens the top of what nobody paints.)
#if SHADOW_STEPS > 16
        if (wear > 2.5 && px < 0.4) wall *= mix(vec3(1.0), vec3(0.50, 0.53, 0.46), smoothstep(0.40, 0.75, grain(vec2(vWall.x + seed, y * 0.7), px, 0.8)) * (0.25 + 0.75 * exp(-under / 1.6)));
#else
        if (wear > 2.5) wall *= mix(vec3(1.0), vec3(0.50, 0.53, 0.46), smoothstep(0.98, 1.16, laid) * (0.25 + 0.75 * exp(-under / 1.6)));
#endif
        if (pitched) { ao *= 0.62 + 0.38 * smoothstep(0.0, 1.3, top); sun *= smoothstep(-0.03 - grid.y, 0.03 + grid.y, top * l.z / max(l.y, 0.04) - 0.5); }
        else {
            // The parapet's band, and the streaks that run from its coping.
            wall *= 1.0 + 0.07 * (1.0 - smoothstep(cap - 0.27, cap - 0.23 + grid.y, top));
            wall *= 1.0 - 0.20 * smoothstep(0.45, 0.85, rough(vec2(vWall.x * 2.6 + seed, 3.0))) * exp(-top / 2.6) * (1.0 - smoothstep(0.1, 0.5, px));
        }
        if (uWet > 0.0) {
            // Rain: dark from the foot as high as it splashes, in runs under the coping, in patches where the wind drives it; dry under eaves.
            float to = max(-dot(n.xy, uBlow.xy), 0.0), broad = GRAIN_AT(vec2(vWall.x * 0.9 + seed, y * 0.45) / 128.0, log2(max(px, 1.0))).r, slim = GRAIN_AT(vec2(vWall.x * 7.0 + seed, y * 0.16) / 128.0, log2(max(px * 7.0, 1.0))).r;
            float high = (0.22 + 0.85 * broad) * (0.8 + 0.5 * uRain.x + 0.4 * to), foot = 1.0 - smoothstep(0.65 * high, 1.15 * high, rise + 0.18 * (slim - 0.5));
            float hit = to * (0.62 + 0.55 * uRain.x), face = smoothstep(0.95 - hit, 1.20 - hit, 0.55 * broad + 0.45 * slim + 0.12) * smoothstep(0.75, 0.95, uWet);
            float run = smoothstep(0.52, 0.72, slim) * exp(-under / (1.2 + 3.5 * to)) * (1.0 - smoothstep(0.2, 0.7, px));
            drench = uWet * max(foot, max(max(face, 0.85 * run), smoothstep(0.75, 0.95, uWet) * (0.18 + 0.62 * broad)) * (pitched ? smoothstep(0.3, 1.5, top) : smoothstep(0.0, 0.25, under)));
        }
        if (uFrost.x > 0.0) wall = rimed(wall, n, min(rise, top * 1.6), vec2(vWall.x, y) + seed);
        if (bays > 0.5 && top > cap - 0.05 && y > -0.001) {
            float fl = up < g * fh ? 0.0 : floor(up / fh - g) + 1.0, base = fl < 0.5 ? 0.0 : (fl - 1.0 + g) * fh, hh = fl < 0.5 ? g * fh : fh;
            float bw = L / bays, bay = clamp(floor(vWall.x / bw), 0.0, bays - 1.0);
            vec2 c = vec2(vWall.x - (bay + 0.5) * bw, up - base), q = grid / vec2(bw, hh);
            float one = hash1(vec3(bay, fl, seed)), two = hash1(vec3(fl + 3.0, bay, seed + 9.0)), col = hash1(vec3(bay, seed, 4.0)), own = hash1(vec3(seed, 3.1, 1.7));
            // The opening: half width, sill, head; how deep the glass lies; upright divisions.
            float w = 0.8, b = 0.85, t = min(2.1, hh - 0.35), deep = 0.10, split = 2.0, frame = 0.045;
            bool front = fl < 0.5 && shop, homes = kind == 1 || kind == 2 || kind == 5 || kind == 7, door = false, lodge = false;
            if (front) { w = bw * 0.5 - 0.09; b = own < 0.5 ? 0.30 : 0.05; t = min(hh - 0.85, 3.05); deep = 0.16; split = max(floor(bw / 1.3), 1.0); }
            else if (kind == 1) {
                if (col < 0.32) { w = 0.36; b = 1.15; split = 1.0; } else { w = min(0.88, bw * 0.34); if (fl < 0.5 && col > 0.62) { w = min(1.2, bw * 0.38); b = 0.08; } }
                if (one > 0.9) w = -1.0;
                if ((bits & 64) != 0 && fl < 0.5 && abs(bay - floor(bays * 0.5)) < 0.5) { door = true; w = 0.48; b = 0.0; t = 2.08; split = 1.0; deep = 0.14; }
            } else if (kind == 2) {
                if (built || painted) { w = min(bw * 0.38, 1.3); b = 0.06; } else if (col < 0.4) { w = 0.34; b = 1.1; split = 1.0; } else { w = min(bw * 0.30, 0.85); }
            } else if (kind == 3) { w = bw * 0.5 - (own < 0.5 ? 0.03 : 0.22); b = 0.85; t = hh - 0.5; split = 3.0; deep = 0.14; }
            else if (kind == 4) { w = bw * 0.5 - 0.035; b = 0.0; t = hh; split = 2.0; deep = 0.05; frame = 0.03; }
            else if (kind == 5) { w = min(0.58, bw * 0.3); b = 0.42; t = min(2.75, hh - 0.5); deep = 0.26; }
            else if (kind == 6) { w = bw * 0.5 - 0.30; b = 0.75; t = hh - 0.32; deep = 0.38; }
            else if (kind == 7) {                      // cast room by room: broad low windows, every few bays a loggia, all the way up
                lodge = fl > 0.5 && mod(bay + floor(own * 4.0), 4.0) < 0.5 && bays > 3.5;
                if (lodge) { w = bw * 0.5 - 0.14; b = 1.02; t = hh - 0.16; deep = 0.95; } else if (col < 0.25) { w = 0.42; b = 0.95; split = 1.0; } else w = min(0.98, bw * 0.36);
                t = lodge ? t : 2.25;
            }
            t = max(t, b + 0.3);
#if WALLS > 0
            bool old = homes && (kind == 5 || skin == 2 || skin == 6 || skin == 15 || (skin > 7 && skin < 12));
            if (!lodge && kind != 4) deep = kind == 6 ? 0.42 : kind == 3 ? 0.20 : front ? 0.24 : door ? 0.22 : old ? 0.27 : 0.18;
#endif
            float fine = 1.0 - smoothstep(0.15, 0.45, max(q.x, q.y)), mean = w > 0.0 ? 2.0 * w * (t - b) / (bw * hh) : 0.0;
            vec2 a = grid * 0.7;
            // Slabs overhead: their shade on the wall, sharp from the Sun and soft from the sky.
            if ((built || painted) && !front) {
                float hang = built ? 1.22 : 0.9;
                sun *= fl > floors - 1.5 ? 1.0 : mix(1.0, smoothstep(-0.04 - grid.y, 0.04 + grid.y, (hh - c.y) * l.z / max(l.y, 0.04) - hang), fine);
                ao *= mix(0.72, 0.50 + 0.50 * smoothstep(0.0, 2.4, hh - c.y), fine);
                drench *= mix(0.5, 0.15 + 0.85 * smoothstep(1.2, 2.6, hh - c.y), fine);
            }
            float hole = within(c, w, b, t, a) * step(0.0, w);
            float dk = deep * fine;
            vec2 p1 = c + d.xy * dk / d.z, s1 = p1 + l.xy * dk / max(l.z, 0.05);
            float seen = within(p1, w, b, t, a), sunIn = within(s1, w, b, t, a + 0.01) * step(0.0, l.z) * sun;
            pane = mix(mean, hole * seen, fine);
            // Glass: never quite flat, so every pane catches another piece of the sky.
            vec3 gn = normalize(n + vec3(one - 0.5, two - 0.5, 0.7 * (col - 0.5)) * (kind == 4 ? 0.030 : 0.055)), R = reflect(e, gn);
            float F = 0.05 + 0.95 * pow(max(1.0 - abs(dot(e, gn)), 0.0), 5.0), across = reliefAt(vP.xy + n.xy * 2.2, 3.0).y, open = openSky(across, up + max(R.z, 0.0) * 30.0);
            vec3 street = sky * 0.30 + uKeyCol * 0.035, above = skyToward(R);
            vec3 refl = mix(street, above, smoothstep(-0.08, 0.10, R.z) * (0.30 + 0.70 * open));
            float mir = clamp(F * 1.4 + (kind == 4 ? 0.34 : kind == 3 ? 0.20 : 0.11), 0.0, 1.0);
            float glaze = max(uNoon, max(uGold.x * (1.0 - 0.8 * uNightK), 0.8 * uOver));
            if (glaze > 0.0) {
                above *= 1.0 + 1.1 * uGold.x * max(dot(R.xy, uGlow.xy), 0.0);      // (… and with the Sun low, of its fire)
                // By day a window is a piece of the sky: over the roofs across the street its blue and its clouds, brighter
                // toward the top, under them only their walls, one darker, one lighter.
                float there = hash1(vec3(floor((vWall.x + dot(R, T) / max(dot(R, n), 0.08) * 15.0) / 7.5), seed, 12.0)), soft = mix(0.30, 0.03, fine);
                float over = (across - up) / 15.0 + 0.5 * there - 0.25, high = smoothstep(over - soft, over + soft, R.z / max(length(R.xy), 0.05));
                vec3 day = mix(mix(sky * vec3(0.18, 0.23, 0.29), sky * 0.30 + uKeyCol * 0.034, there), above * (0.86 + 0.30 * smoothstep(b, t, c.y)), smoothstep(-0.05, 0.05, R.z) * high);
                refl = mix(refl, day, glaze);
                mir = mix(mir, clamp(F + (kind == 4 ? 0.66 : kind == 3 ? 0.58 : front ? 0.34 : 0.46) * (0.50 + 0.50 * high), 0.0, 1.0), glaze);
            }
#if WALLS > 1
            if (fine > 0.0) {
                vec3 R2 = reflect(e, normalize(gn + (T * (lump(p1 + one * 9.0, px, 1.7) - 0.5) + vec3(0.0, 0.0, lump(p1.yx + two * 9.0, px, 1.7) - 0.5)) * (old ? 0.014 : 0.006)));
                vec4 over = facing(vP + n, R2, n, T, sky);
                refl = mix(refl, mix(skyToward(R2) * (1.0 + 1.1 * uGold.x * max(dot(R2.xy, uGlow.xy), 0.0)), over.rgb, over.a * (kind == 4 ? 0.65 : 1.0)), fine);
                mir = mix(mir, min(F + (kind == 4 ? 0.66 : kind == 3 ? 0.55 : 0.42) * (1.0 - 0.35 * over.a), 1.0), fine * glaze);
            }
#endif
            // Who is in: more windows early in the evening, a few after midnight.
            float some = front ? uLit.z : homes ? uLit.x * (0.55 + 0.9 * own) : uLit.y * (own < 0.25 ? 0.25 : 1.0);
            if (dead) some = 0.0;
            if (!front) some *= 1.0 - 0.95 * uFogL.a;                                      // (in fog the fronts are dead)
            float lit1 = step(hash1(vec3(bay, fl * 1.7 + 0.5, seed + 21.0)), some) * smoothstep(0.0, 0.30, uNightK - 0.5 * two);
            if (uFogL.a > 0.0 && !front && fl > 1.5) {
                // But high up in one of them somebody has a light on. Now and then it is out.
                float who = hash1(vec3(seed, H, 57.0));
                lit1 = max(lit1, uFogL.a * step(who, 0.36) * step(abs(bay - floor(who * 2.77 * bays)), 0.5) * step(abs(fl - floors + 1.0 + step(0.18, who)), 0.5) * step(0.22, fract(floor(uSignal) / 41.0 + who * 9.0)));
            }
            vec3 bulb = homes ? mix(vec3(1.0, 0.56, 0.22), vec3(1.0, 0.78, 0.50), one) : mix(vec3(1.0, 0.84, 0.62), vec3(0.80, 0.92, 1.0), step(0.55, own));
            if (homes && two > 0.93) bulb = vec3(0.35, 0.60, 1.0);                         // someone's screen
            if (front) bulb = mix(bulb, vec3(1.0, 0.68, 0.36), 0.7 * uGold.x);                 // (a lit shop in a blue street)
            bulb = mix(bulb, vec3(1.0, 0.40, 0.09), 0.9 * uFrost.x);
            vec3 behind = sky * 0.10;
            if (fine > 0.0) {
                vec3 indoors = bulb * (front ? 0.85 : 0.55 + 0.5 * two);
                float work = front ? max((0.42 + 0.51 * uGold.x) * uLit.z, lit1) : max(lit1, homes ? 0.0 : 0.05 * step(two, 0.7));
#if SHADOW_STEPS > 16
                // The room: a box behind the glass, its walls, a lamp, and what stands at the back.
                float D = homes ? 3.6 : 6.5, hr = hh - 0.22;
                vec2 dd = vec2(abs(d.x) < 1e-3 ? 1e-3 : d.x, abs(d.y) < 1e-3 ? 1e-3 : d.y), side2 = max((vec2(dd.x > 0.0 ? bw * 0.5 : -bw * 0.5, dd.y > 0.0 ? hr : 0.0) - p1) / dd, 0.0);
                float k = min(min(side2.x, side2.y), D / d.z);
                vec3 at = vec3(p1 + d.xy * k, d.z * k);
                bool back = D / d.z <= min(side2.x, side2.y), lev = !back && side2.y < side2.x;
                vec3 paper = mix(vec3(0.56, 0.52, 0.46), vec3(0.60, 0.62, 0.62), two) * (lev ? (d.y > 0.0 ? 1.15 : 0.45) : 1.0);
                if (back) {
                    float m = floor(at.x / 0.55 + 9.0), rise = 0.7 + 1.3 * hash1(vec3(m, one, 3.0));
                    paper *= mix(1.0, 0.30 + 0.5 * hash1(vec3(m, two, 1.0)), step(at.y, rise) * step(0.35, hash1(vec3(m, 7.0, one))));
                }
                if (front && !lev && at.y < 2.1) {                     // shelves full of small bright things
                    vec2 g = vec2((back ? at.x : at.z) * 8.0, at.y * 2.8), f2 = fract(g);
                    float h2 = hash1(vec3(floor(g), seed)), k2 = 1.0 - smoothstep(0.02, 0.10, px);
                    vec3 thing = mix(vec3(0.55, 0.50, 0.44), 0.42 + 0.38 * cos(6.2832 * (h2 + vec3(0.0, 0.25, 0.55))), 0.34) * (0.55 + 0.6 * hash1(vec3(floor(g.yx), seed)));
#if WALLS > 0
                    paper = mix(paper, vec3(0.36, 0.30, 0.23), 0.8 * (1.0 - smoothstep(0.06, 0.08 + px * 3.0, f2.y)) * step(at.y, 2.0));
#endif
                    paper = mix(paper * 0.8, thing, 0.8 * k2 * step(f2.y, 0.25 + 0.55 * h2) * step(0.10, f2.x) * step(hash1(vec3(seed, bay, 77.0)), 0.65));
                }
                vec3 bulbAt = vec3(0.0, hr - 0.25, D * 0.45), v2 = at - bulbAt;
                float lum = 0.34 + 1.5 / (1.0 + 1.1 * dot(v2, v2)), day = exp(-at.z / (homes ? 1.5 : 2.6));
                behind = paper * (sky * (0.09 + 0.42 * day) + uKeyCol * sunIn * key * 0.10 * day + indoors * lum * work);
#ifdef MATTER
                if (uMatterK > 0.0) {
                    // A photographed room on the walls of a box: a shop's as wide as its board, a home's a bay. By day its lamps are on, and what comes in at the window lights its front.
                    float W0 = front ? max(bw * 2.0, 5.0) : bw, run = floor(vWall.x / W0), W1 = front ? min(W0, L - run * W0) : W0, x0 = front ? vWall.x - (run + 0.5) * W0 + 0.5 * (W0 - W1) + p1.x - c.x : p1.x;
                    float D1 = front ? 7.0 : homes ? 4.2 : 8.0, H1 = max(hr, 2.7), lot = hash1(vec3(front ? run : bay + fl * 13.0, seed, 71.0)), turn = floor(fract(lot * 57.0) * 4.0) * 1.5708 + 0.3 * (fract(lot * 91.0) - 0.5);
                    vec2 s2 = max((vec2(dd.x > 0.0 ? W1 * 0.5 : -W1 * 0.5, dd.y > 0.0 ? H1 : 0.0) - vec2(x0, p1.y)) / dd, 0.0);
                    float k1 = min(min(s2.x, s2.y), D1 / d.z), ct = cos(turn), st = sin(turn);
                    vec3 on = vec3(vec2(x0, p1.y) + d.xy * k1, d.z * k1), v = on - vec3(0.0, 1.5, 0.45 * D1);
                    v.xz = vec2(ct * v.x - st * v.z, st * v.x + ct * v.z);
                    vec3 photo = roomSeen(roomOf(front ? 0 : homes ? 1 : 2, lot), v, log2(max(px * (1.0 + k1 / max(r, 1.0)) / (0.0025 * max(length(v), 0.1)), 1.0)));
                    float day1 = exp(-on.z / 2.2), lamps = front ? max(1.15 * uLit.z, lit1) : max(lit1, homes ? 0.0 : 0.35 * step(two, 0.6));
                    photo *= sky * (0.30 + 0.55 * day1) + uKeyCol * sunIn * key * 0.20 * day1 + mix(vec3(1.0), bulb, 0.45) * lamps * mix(0.62, 1.05, uNightK);
                    photo /= 1.0 + 0.45 * dot(photo, vec3(0.2126, 0.7152, 0.0722));      // (a lamp in there is no second Sun)
                    behind = mix(behind, photo, uMatterK);
                }
#endif
                if (lev && d.y > 0.0) behind += indoors * lit1 * 1.7 * (homes ? bar(length((at - bulbAt).xz), 0.2, 0.05 + px) : bar(abs(at.x) - bw * 0.22, 0.07, px + 0.02) * step(0.25, fract(at.z * 0.45)));
#else
                behind = sky * (0.07 + 0.08 * two) + indoors * work * (0.30 + 0.35 * smoothstep(b, t, p1.y));
#endif
                // Curtains or blinds just behind the glass.
                float cs = hash1(vec3(bay, fl, seed + 11.0)), drawn = front ? 0.0 : homes ? (cs < 0.30 ? 0.0 : cs < 0.62 ? 0.42 : cs < 0.75 ? 0.75 : 1.0) : (cs < 0.45 ? 0.0 : cs * 0.8);
                float cloth = drawn <= 0.0 ? 0.0 : homes ? 1.0 - bar(p1.x, w * (1.0 - drawn), 0.02 + grid.x) : smoothstep(-grid.y, grid.y, p1.y - (t - (t - b) * drawn));
                float fold = 1.0, near = 1.1;
#if SHADOW_STEPS > 16
                fold = homes ? 0.88 + 0.12 * sin(p1.x * 38.0 + 5.0 * one + 2.2 * sin(p1.x * 9.0 + two * 6.0)) * (1.0 - smoothstep(0.02, 0.07, px)) : 0.85 + 0.15 * step(0.4, fract(p1.y * 18.0)) * (1.0 - smoothstep(0.01, 0.03, px));
                near = 0.40 + 1.15 * exp(-dot(p1 - vec2((two - 0.5) * w, 1.75), p1 - vec2((two - 0.5) * w, 1.75)) * 1.3);
#endif
                vec3 dye = homes ? mix(vec3(0.66, 0.64, 0.58), one < 0.5 ? vec3(0.50, 0.44, 0.34) : vec3(0.42, 0.50, 0.52), step(0.6, two)) : vec3(0.58, 0.58, 0.55);
                behind = mix(behind, dye * fold * (sky * 0.62 + uKeyCol * max(l.z, 0.0) * sunIn * key * 0.75 + indoors * lit1 * near), cloth * 0.92);
            }
#ifdef MATTER
            // Clear glass: looked straight at, one sees through it; along it, it is a mirror. Only offices and towers have theirs coated.
            if (kind != 4) mir = mix(mir, clamp(F * 1.05 + (kind == 3 && !front ? 0.26 : 0.045), 0.0, 1.0), uMatterK * fine);
            behind *= 1.0 - (0.45 - 0.45 * uMatterK * fine) * uNoon;
#else
            behind *= 1.0 - 0.45 * uNoon;
#endif
            //                                                    // (from the bright street rooms are dark)
            vec3 lum2 = bulb * (homes ? 0.62 : 0.72) * (0.55 + 0.9 * two);
            glass = behind * (1.0 - mir * 0.9) + refl * mir + uKeyCol * key * sunIn * min(pow(max(dot(R, uKeyDir), 0.0), 900.0) * 26.0, 2.6) * (0.12 + 0.88 * fine);      // (a sparkle, not a second Sun)
            if (fine > 0.0) {
                // Frame, mullions, a transom in tall windows.
#if WALLS > 0
                vec3 cut = vec3(split, old && !front && own < 0.75 && !lodge ? max(floor((t - b) / 0.46 + 0.5), 1.0) : 1.0, step(1.9, t - b) * step(1.5, split));
                vec2 p0 = c + d.xy * max(dk - 0.05, 0.0) / d.z;
                vec4 hung = vec4(w, b, t, max(frame, homes && !front ? 0.055 : 0.0));
                float bars = sash(p1, hung, cut, a), bar0 = sash(p0, hung, cut, a), solid = 1.0 - smoothstep(0.02, 0.10, px);
                if (front && abs(bay - floor(own * bays)) < 0.5) bar0 = max(bar0, max(within(p0, 0.56, 0.0, 2.25, a) - within(p0, 0.47, 0.32, 2.15, a), within(p0 - vec2(0.36, 0.0), 0.016, 0.85, 1.30, a)));
                bar0 *= within(p0, w, b, t, a);
                glass *= 1.0 - 0.40 * exp(-max(min(w - abs(p1.x), t - p1.y), 0.0) / 0.06) * (1.0 - lit1);
#else
                float ix = p1.x + w, step_ = 2.0 * w / split, m = abs(fract(ix / step_ + 0.5) - 0.5) * step_;
                float bars = max(bar(m, frame * 0.5, a.x), 1.0 - within(p1, w - frame, b + frame, t - frame, a));
                if (t - b > 1.9 && split > 1.5) bars = max(bars, bar(p1.y - (t - 0.5), frame * 0.45, a.y));
#endif
                vec3 metal = kind == 5 && !front ? vec3(0.62, 0.60, 0.55) : own < 0.4 ? vec3(0.055, 0.050, 0.046) : own < 0.75 ? vec3(0.42, 0.43, 0.44) : vec3(0.60, 0.60, 0.58), rail = metal * (uKeyCol * max(l.z, 0.0) * key * sunIn + sky * 0.75);
                if (kind == 4) {                                       // blind glass in front of the floors
                    float sp = 1.0 - smoothstep(0.95 - a.y, 0.95 + a.y, c.y);
                    glass = mix(glass, plaster(vTone.rgb) * 0.16 * (sky + uKeyCol * max(l.z, 0.0) * key * 0.5) + refl * mir, sp);
                }
#if WALLS > 0
                if (old && !front) rail *= vec3(0.58, 0.57, 0.53) / metal;
                glass = mix(mix(glass, rail * 0.55, bars * solid), rail, bar0 * solid);
#else
                glass = mix(glass, rail, bars * (1.0 - smoothstep(0.02, 0.10, px)));
#endif
                if (door) glass = (own < 0.5 ? vec3(0.12, 0.075, 0.045) : metal * 0.5) * (0.85 + 0.15 * step(0.1, abs(p1.x))) * (uKeyCol * max(l.z, 0.0) * key * sunIn + sky * 0.8);
                if ((skinV & 8) != 0 && homes && kind != 5 && !front && !door && !lodge) {
                    // Rolled shutters, some way down.
                    float way = hash1(vec3(bay, fl, seed + 41.0)), down = t - (t - b) * clamp((way - 0.35) * 1.9, 0.0, 1.0);
                    glass = mix(glass, (own < 0.5 ? vec3(0.46, 0.45, 0.41) : vec3(0.27, 0.19, 0.12)) * (1.0 - 0.30 * step(0.72, fract(p1.y * 19.0)) * (1.0 - smoothstep(0.01, 0.03, px))) * (uKeyCol * max(l.z, 0.0) * key * sunIn + sky * 0.8), smoothstep(-a.y, a.y, p1.y - down) * step(0.36, way));
                }
                if (caged && !front && !door) {        // bars before the glass
                    float bars2 = max(bar(abs(fract(c.x / 0.13) - 0.5) * 0.13 - 0.065, 0.007, a.x), bar(abs(fract((c.y - b) / 0.45) - 0.5) * 0.45, 0.010, a.y)) * (1.0 - smoothstep(0.02, 0.06, px));
                    glass = mix(glass, (hash1(vec3(seed, 8.0, 8.0)) < 0.5 ? vec3(0.50) : vec3(0.07)) * (uKeyCol * max(l.z, 0.0) * key * sun + sky * 0.8), bars2);
                }
                if ((front && hash1(vec3(bay, seed, 31.0)) > uLit.z) || (dead && !door && one < 0.6)) {      // closed: a rolled-down shutter
                    float rib = fract(p1.y * 11.0), k = 1.0 - smoothstep(0.012, 0.05, grid.y);
                    glass = vec3(0.38, 0.39, 0.39) * (0.9 + 0.2 * own) * (1.0 + (0.28 * rib - 0.14) * k) * (uKeyCol * max(l.z, 0.0) * key * sunIn + sky * 0.9);
                }
                if (uFrost.x > 0.0 && !door) {
                    // Frost grows from the edges of the pane, in ferns; a room's light is a glow in it.
                    float in1 = min(min(w - abs(p1.x), p1.y - b), t - p1.y), fern = crumb(p1 * vec2(5.3, 3.5) + seed);
                    glass = mix(glass, dot(glass, vec3(0.33)) * vec3(0.52, 0.86, 1.10), 0.75 * uFrost.x * (1.0 - lit1));
                    glass = mix(glass, vec3(0.50, 0.66, 0.76) * (sky * 0.8 + uKeyCol * max(l.z, 0.0) * key * sunIn) + (front ? vec3(0.0) : bulb * lit1 * 0.34), uFrost.x * (0.18 + 0.72 * (1.0 - smoothstep(-0.12, 0.10, in1 - 0.55 * one * (0.4 + fern) - 0.5 * (fern - 0.5)))));
                }
                // The sides of the opening.
#if WALLS > 0
                // Where the look meets one, how deep in, and whether the Sun does; the foot is of stone.
                vec2 e2 = d.xy + 2e-3 * step(abs(d.xy), vec2(1e-3)), to = (vec2(w * sign(e2.x), e2.y > 0.0 ? t : b) - c) * d.z / e2;
                bool level = to.y < to.x, foot = level && e2.y < 0.0;
                float zk = clamp(min(to.x, to.y), 0.0, dk), on1 = within(c + d.xy * zk / d.z + l.xy * zk / max(l.z, 0.05), w + 0.01, b - 0.01, t + 0.01, a + 0.01) * step(0.0, l.z) * key * sun;
                vec3 rn = level ? vec3(0.0, 0.0, foot ? 1.0 : -1.0) : T * -sign(e2.x);
                vec3 side = (foot && !front ? mix(wall, vec3(0.42, 0.40, 0.37), 0.55) : wall * 1.08) * (uKeyCol * max(dot(rn, uKeyDir), 0.0) * on1
                    + sky * (1.0 - 0.42 * exp((zk - dk) / 0.05)) * (1.0 - 0.26 * zk / max(dk, 0.01)) * (foot ? 1.20 : level ? 0.55 : 0.86));
                seen = max(seen, bar0);
#else
                vec3 rn = p1.y < b ? vec3(0.0, 0.0, 1.0) : p1.y > t ? vec3(0.0, 0.0, -1.0) : T * -sign(p1.x);
                vec3 side = wall * (uKeyCol * max(dot(rn, uKeyDir), 0.0) * key * sunIn + sky * (p1.y > t ? 0.45 : 0.72));
#endif
                glass = mix(side, glass, seen);
                pane = hole;
                if (fine < 1.0) { glass = mix(refl * mir + sky * 0.09 * (1.0 - mir), glass, fine); pane = mix(mean, hole, fine); }
            }
            // Far off by night: groups of windows as steady points, as many as are lit.
            if (uNightK > 0.0 && fine < 1.0 && w > 0.0) {
                float lod = exp2(max(ceil(log2(max(max(q.x, q.y) / 0.30, 1.0))), 0.0));
                vec2 cell = vec2(vWall.x / bw, up / fh) / lod, id = floor(cell), f = (fract(cell) - 0.5) * 2.0;
                float share = clamp(some * mix(1.0, 0.75, step(4.0, lod)), 0.0, 1.0), on = step(hash1(vec3(id, seed + lod)), share);
                glowing = lum2 * on * exp(-dot(f, f) * 2.6) * mean * 2.1 * smoothstep(0.0, 0.4, uNightK) * (1.0 - fine) * (0.4 + 1.2 * hash1(vec3(id.yx, seed + 2.0)));
            }
            // The painted balcony's front hides the window's foot.
            if (painted && fl > 0.5) {
                float fr = (1.0 - smoothstep(1.05 - a.y, 1.05 + a.y, c.y)) * within(vec2(vWall.x - L * 0.5, 1.0), L * 0.5 - 0.1, 0.0, 2.0, a);
                pane *= 1.0 - fr * fine;
                wall = mix(wall, plaster(vTone.rgb) * (0.70 - 0.16 * bar(c.y - 0.02, 0.06, a.y)), fr * fine);
                ao = mix(ao, 1.0, fr * fine); sun = mix(sun, 1.0, fr * fine);
            }
            if (!front) {
                // A sill's line; the stone round old windows and along the floors; shutters folded back.
                float sill = bar(c.y - b + 0.04, 0.045, a.y) * bar(c.x, w + 0.08, a.x) * step(0.2, b) * step(0.0, w) * fine;
                wall *= 1.0 + 0.22 * sill;
                if (uFrost.x > 0.0) { float heap = bar(c.y - b - 0.02, 0.06, a.y) * bar(c.x, w + 0.06, a.x) * step(0.2, b) * step(0.0, w) * fine * uFrost.x; wall = mix(wall, vec3(0.80, 0.90, 0.96), heap); pane *= 1.0 - heap; }
                if (kind == 5) {
                    float ring = within(c, w + 0.15, b - 0.1, t + 0.18, a) * fine;
                    wall *= 1.0 + 0.10 * ring + 0.10 * bar(c.y - 0.06, 0.07, a.y) * fine;
                    ao *= 1.0 - 0.25 * exp(-max(hh - c.y, 0.0) / 0.10) * fine;
                    if ((skinV & 8) != 0) {
                        vec2 z = vec2(abs(c.x) - w - 0.30, c.y);
                        float leaf = within(z, 0.27, b, t, a) * fine;
                        vec3 paint = own < 0.3 ? vec3(0.21, 0.26, 0.23) : own < 0.5 ? vec3(0.27, 0.31, 0.34) : vec3(0.44, 0.43, 0.39);
                        wall = mix(wall, paint * (1.0 - 0.30 * step(0.5, fract(c.y * 11.0)) * (1.0 - smoothstep(0.012, 0.05, grid.y))), leaf);
                    }
                }
                wall *= 1.0 - 0.16 * exp(-max(b - c.y, 0.0) / 0.5) * step(c.y, b) * bar(c.x, w, 0.05) * step(0.3, b) * rough(vec2(vWall.x * 5.0, seed)) * fine;
#if SHADOW_STEPS > 16
                // (Most of it runs off at the sill's two ends.)
                float ends = exp(-max(b - c.y, 0.0) / (0.35 + 0.7 * two)) * step(c.y, b) * step(0.3, b) * step(0.0, w) * fine;
                wall *= 1.0 - 0.34 * ends * bar(abs(c.x) - w - 0.02, 0.015, 0.05 + a.x);
                drench = max(drench, 0.9 * uWet * ends * bar(abs(c.x) - w - 0.02, 0.03 + 0.05 * one, 0.10 + a.x));
#endif
            } else {
                // The board over a shop: flat colours and plain shapes, lit from within at night.
                float y0 = t + 0.14, y1 = min(hh - 0.10, t + 1.05), W0 = max(bw * 2.0, 5.0), run = floor(vWall.x / W0), W = min(W0, L - run * W0), hue = hash1(vec3(run, seed, 41.0));
                float board = within(vec2(0.0, c.y), 1.0, y0, y1, a);
                vec3 ink = hue < 0.2 ? vec3(0.42, 0.10, 0.08) : hue < 0.4 ? vec3(0.08, 0.15, 0.25) : hue < 0.55 ? vec3(0.10, 0.21, 0.15) : hue < 0.75 ? vec3(0.70, 0.66, 0.56) : vec3(0.075, 0.07, 0.07);
                float mark = 0.0, lot = hash1(vec3(run, seed, 17.0)), high = y1 - y0, id = run * 7.0 + seed;
                if (board > 0.0 && high > 0.25 && W > 1.4) {
                    // The shop's name, now and then with a small line under it, or a disc at its end.
                    vec2 q0 = vec2(vWall.x - run * W0 - 0.5 * W, c.y - 0.5 * (y0 + y1));
                    float under = step(0.6, lot), badge = step(lot, 0.22) * step(3.0, W);
                    mark = nameAt(q0 - vec2(0.0, 0.13 * high * under), W - 2.2 * high * badge, high * (0.42 + 0.14 * fract(lot * 5.0)), id, px);
                    if (under > 0.5) mark = max(mark, nameAt(q0 + vec2(0.0, 0.29 * high), W * 0.8, 0.14 * high, id + 3.0, px));
                    if (badge > 0.5) { float o = length(q0 - vec2(0.5 * W - 0.6 * high, 0.0)) / high; mark = max(mark, 1.0 - smoothstep(0.33 - px, 0.33 + px, o)); mark *= smoothstep(0.17 - px, 0.17 + px, abs(o - 0.05)); }
                }
                vec3 face = mix(ink, dot(ink, vec3(0.33)) > 0.3 ? vec3(0.16, 0.12, 0.10) : vec3(0.60, 0.57, 0.49), mark);
                wall = mix(wall, mix(face, dot(face, vec3(0.4)) * vec3(0.62, 0.92, 1.12), 0.6 * uFrost.x), board);
                nb = mix(nb, n, board);
                float openS = step(hash1(vec3(run, seed, 32.0)), uLit.z);
                glowing += face * board * uNightK * openS * vec3(1.5, 1.4, 1.25) / (0.8 + face.g);
                ao *= 1.0 - 0.35 * exp(-max(y0 - c.y, 0.0) / 0.35) * step(c.y, y0);
            }
        }
    }
    if (uWet > 0.0) wall = soaked(wall, drench * (1.0 - (roof ? uSnow : 0.0)), skin == 5 || skin == 1 ? 0.88 : 0.58);
    float leans = 1.0 + 0.35 * (nb.z - n.z);
#if WALLS > 0
    if (!roof) { nb = bumped(n, nb); leans = max(1.0 + dot(nb - n, vec3(uGlow.xy * 0.7, 1.0)), 0.3); }
#endif
    vec3 sunny = wall * uKeyCol * max(dot(nb, uKeyDir), 0.0) * step(0.0, l.z + (roof ? 1.0 : 0.0)) * key * sun, c = sunny + wall * (sky * ao * leans);
    gRim = rimG;
    c += wall * rimOf(nb, key) * sun * step(0.0, l.z + (roof ? 1.0 : 0.0));
    if (roof && uWet > 0.0) {
        // Water stands on flat roofs too.
        float lies = smoothstep(0.60 - 0.16 * uPool, 0.63 - 0.16 * uPool, GRAIN_AT(((vP.xy + uWalk) * 0.35 + seed) / 128.0, 0.0).r) * smoothstep(0.05, 0.25, uPool), dull = pow(max(1.0 + e.z, 0.0), 5.0);
        c = mix(c, skyToward(vec3(e.xy, max(-e.z, 0.004))), (0.03 + 0.90 * dull) * uWet * (1.0 - uSnow) * mix(0.45, 1.0, lies));
    }
#ifdef MATTER
    if (uMatterK > 0.0) {
        float gleam = mix(mRough, 0.35, drench);
        c += sheen(vP, nb, e, gleam, key * sun * step(0.0, l.z + (roof ? 1.0 : 0.0)), aroundAt(vP, reflect(e, nb), mRough, gleam, sky)) * ao * uMatterK;
    }
#endif
    c = mix(c, glass, pane) + glowing;
    harden(mix(sunny, glass * 0.7, pane) + glowing, c);           // (a window has its depth painted on)
#if SHADOW_STEPS > 16
    // Edges turned toward a bright sky take a little of it: light wraps round them.
    float rim = pow(max(1.0 - abs(dot(n, e)), 0.0), 4.0);
    c += skyAt(dW, 3.0) * rim * (0.16 + 0.5 * uGold.x * max(dot(e.xy, uGlow.xy), 0.0)) * ao * (1.0 - pane);
#endif
    gl_FragColor = finish(c, dW, e, r, 0.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

/** Depth alone, drawn first: what stands in front then hides the sky, and every wall behind it, before they cost anything. */
export const DEPTH_FRAG = /* glsl */`
void main() {
    gl_FragColor = vec4(0.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

/** The same lamplit mist in front of the open sky, so a wall does not stand out against it: a far dome, added. */
export const GLOW_VERT = /* glsl */`
varying vec3 vP;
${PROJECT_CHUNK}
void main() {
    vP = position * 150000.0 + uEye.xyz;
    gl_Position = sceneryClip(vP);
}
`;
export const GLOW_FRAG = /* glsl */`
${FRAG_HEAD}
void main() {
    vec3 e = normalize(vP - uEye.xyz);
    gl_FragColor = vec4(lampAir(e, 380.0) * uCover * smoothstep(0.0, 0.35, uReveal) * uEnter * uDisplay, 0.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

/** Street lamps: small additive glows whose halo widens in the mist. */
export const LAMP_VERT = /* glsl */`
attribute vec4 aLamp;
uniform float uPxPerRad;
uniform float uNightK;
uniform float uReveal;
uniform float uEnter;
uniform float uCover;
uniform float uDisplay;
uniform vec3 uMist;
uniform vec4 uFogL;
varying float vGain;
varying vec2 vFog;         // how much fog the lamp stands in; how wide its glow is drawn (m)
${PROJECT_CHUNK}
void main() {
    float r = length(aLamp.xyz - uEye.xyz);
    gl_Position = sceneryClip(aLamp.xyz);
    float H = uMist.y, a = (uEye.z - uEye.w) / H, b = (aLamp.z - uEye.w) / H;
    float k = abs(b - a) < 1e-3 ? exp(-a) : (exp(-a) - exp(-b)) / (b - a);
    float px = uPxPerRad * 6.5 / r;
    gl_PointSize = clamp(px * (1.0 + 1.6 * uFogL.a), 3.0, 420.0 + 480.0 * uFogL.a);
    vFog = vec2(uFogL.a, 0.5 * gl_PointSize * r / uPxPerRad);
    vGain = uNightK * smoothstep(0.6, 1.0, uReveal) * uEnter * uCover * uDisplay * exp(-uMist.x * k * r * 0.6) * min(1.0, px / 3.0 + 0.12)
        * step(aLamp.w * 0.5, uNightK) * smoothstep(1.5, 6.0, r);
}
`;
export const LAMP_FRAG = /* glsl */`
varying float vGain;
varying vec2 vFog;
void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    // The lamp, its bloom in the mist, and the air a long way round it.
    float core = exp(-d * d * 420.0), halo = exp(-d * d * 26.0), air = pow(max(1.0 - d, 0.0), 3.0);
    vec3 c = vec3(1.0, 0.80, 0.52) * core * 2.4 + vec3(1.0, 0.58, 0.24) * (0.20 * halo + 0.075 * air);
    if (vFog.x > 0.0) {
        // Drowned in fog: shells of light one in the other, each fainter and redder, and all of it gone a few metres off.
        float m = d * vFog.y;
        c = mix(c, (vec3(1.0, 0.82, 0.56) * (2.4 * exp(-m * m * 26.0) + 0.75 * exp(-m * 3.4)) + vec3(1.0, 0.62, 0.27) * 0.36 * exp(-m * m * 0.55) + vec3(1.0, 0.52, 0.20) * 0.165 * exp(-m * m * 0.060)) * (1.0 - smoothstep(0.55, 1.0, d)), vFog.x);
    }
    gl_FragColor = vec4(c * vGain, 0.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;
