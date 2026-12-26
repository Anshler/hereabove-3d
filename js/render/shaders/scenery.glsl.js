/**
 * GLSL for the sky view's real surroundings (render/scenery.js, geo/scenery.js): terrain, extruded
 * buildings and street lamps in metres about the viewer (x east, y north, z up).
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
uniform float uEyeM;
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
    vec3 q = vec3(p.xy, p.z - uEyeM);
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
${PROJECT_CHUNK}
void main() {
    vP = position;
    vN = aNormal.xyz;
    vSeen = aNormal.w;                                   // the share of the sky the hills leave (geo/scenery.js hillMap)
    vTone = aTone;
    gl_Position = sceneryClip(position);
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
    vWall = aWall * 0.1;
    vTone = aTone;
    vFace = aFace;
    gl_Position = sceneryClip(position);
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
uniform vec4 uGlow;        // xy: toward the twilight glow; z: its strength
uniform vec3 uGlowCol;
uniform float uNightK;     // 0 by day … 1 when the lamps are on
uniform float uReveal;     // 0 … 1 as the place appears out of the mist
uniform float uEnter;      // 0 … 1 on the way down from the globe
uniform vec4 uRect;        // the ground the vector tiles cover: west, south, east, north (m)
uniform float uWet;        // 0 dry … 1 after rain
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
uniform sampler2D uGroundN; // the bare ground's height over the near map
uniform sampler2D uGiR;    // the light probes (render/irradiance.js), one texture a colour: mean, then the slope along x, y, z
uniform sampler2D uGiG;
uniform sampler2D uGiB;
uniform float uGiOn;
const int GI_N = 80, GI_LAYERS = 6;
const float GI_BOX = 240.0;
varying vec3 vP;
const vec3 LAMP = vec3(1.0, 0.66, 0.35);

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
// How much of a soft light along L reaches p, past the buildings and hills on the maps.
float reach(vec3 p, vec3 L, float hard) {
    float vis = 1.0;
#if SHADOW_STEPS > 0
    float lh = max(length(L.xy), 1e-3);
    vec2 dir = L.xy / lh;
    float slope = L.z / lh;
    float grow = exp(6.477 / float(SHADOW_STEPS));   // to 650 m
    float t = mix(1.0, grow, fract(ign(gl_FragCoord.xy) + uSeed));   // the steps' bands dissolve into fine grain
    for (int i = 0; i < SHADOW_STEPS; i++) {
        vec2 q = p.xy + dir * t;
        float z = p.z + slope * t;
        if (z > uTopM || max(abs(q.x), abs(q.y)) > 0.49 * uMapM.z) break;
        vis = min(vis, 0.5 + hard * (z - reliefAt(q, t * (grow - 1.0) * 0.6).x) / (t + 3.0));
        if (vis <= 0.0) break;
        t *= grow;
    }
#endif
    return smoothstep(0.0, 1.0, vis);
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
// The shadow atlas: a look round for casters tells how far the nearest stand, their distance how soft the edge is.
float castShade(vec3 p, vec3 n) {
    vec3 q = vec3(dot(p, uCastX), dot(p, uCastY), dot(p, uCastS));
    float far = max(abs(q.x), abs(q.y));
    int i = far < uCastE.x * 0.93 ? 0 : far < uCastE.y * 0.95 ? 1 : far < uCastE.z * 0.95 ? 2 : 3;
    float E = uCastE[i], tx = 2.0 * E / uCastPx;
    if (far > E * 0.97) return 1.0;
    // Off the surface by a texel or two, or every wall would shade itself in stripes.
    float lean = 1.0 - clamp(dot(n, uCastS), 0.0, 1.0);
    vec3 o = n * tx * (0.6 + 1.9 * lean);
    q += vec3(dot(o, uCastX), dot(o, uCastY), dot(o, uCastS));
    vec2 mid = vec2(i & 1, i >> 1) * 0.5 + 0.25, c = q.xy / E * 0.25 + mid;
    float k = 0.25 / E, z = 0.5 - (q.z + tx * 0.35 + 0.012) / 6000.0, edge = 0.2485;
#if SUN_TAPS > 1
    float turn = 6.2831853 * fract(ign(gl_FragCoord.xy) + uSeed), sum = 0.0, hits = 0.0, wide = min(max(uSunSoft * 90.0, 2.0 * tx), E * 0.05);
    for (int j = 0; j < SUN_TAPS / 2 + 1; j++) {
        float a = turn + 2.3999632 * float(j), r = sqrt(max((float(j) + 0.5) / float(SUN_TAPS / 2 + 1), 0.0)) * wide * k;
        float h = textureLod(uCastH, mid + clamp(c - mid + vec2(cos(a), sin(a)) * r, -edge, edge), 0.0).r - 3000.0 - q.z;
        if (h > 0.4) { sum += h; hits += 1.0; }
    }
    float soft = hits > 0.0 ? sum / hits * uSunSoft : 0.0, s = 0.0;
    float rad = clamp(soft, tx * 0.75, max(wide, tx * 0.75)) * k;
    for (int j = 0; j < SUN_TAPS; j++) {
        float a = turn + 2.3999632 * float(j), r = sqrt(max((float(j) + 0.5) / float(SUN_TAPS), 0.0)) * rad;
        s += textureGrad(uCastMap, vec3(mid + clamp(c - mid + vec2(cos(a), sin(a)) * r, -edge, edge), z), vec2(0.0), vec2(0.0));
    }
    return s / float(SUN_TAPS);
#else
    return textureGrad(uCastMap, vec3(c, z), vec2(0.0), vec2(0.0));   // (Direct3D has no other way to compare without derivatives)
#endif
}
float sunAt(vec3 p, vec3 n) {
    if (dot(uKeyCol + uKeyHigh, vec3(1.0)) < 1e-4) return 0.0;
    float s = hillShade(p);
    if (s <= 0.0 || dot(n, uKeyDir) <= 0.0) return 0.0;
    return s * castShade(p, n) * cloudShade(p.xy);
}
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
#ifdef GI_PASS
vec3 indirect(vec3 p, vec3 n) { return uGiOn > 0.0 ? probesAt(p, n) : uAmbient * (0.62 + 0.38 * n.z); }
#else
vec3 indirect(vec3 p, vec3 n) {
#ifdef GI
    vec2 far = abs(p.xy) / GI_BOX;
    float in01 = uGiOn * (1.0 - smoothstep(0.80, 0.97, max(far.x, far.y)));
    vec3 near = in01 > 0.0 ? probesAt(p, n) + skyglowGround() * 3.0 : vec3(0.0), least = uAmbient * 0.20 + 1e-4;
    // (Never quite dark: at the bottom of the deepest street the eye still makes out a fifth of the sky's light.)
    if (in01 >= 1.0) return near + least * least / (near + least);
#endif
    float ao = streetAo(reliefAt(p.xy + n.xy * 2.2, 3.0).y, max(p.z, 0.0));
    float glow = max(dot(n.xy, uGlow.xy) * 0.7 + 0.3, 0.0) * uGlow.z;
    float up = max(p.z - reliefAt(p.xy, 0.0).x, 0.0);
    vec3 c = uAmbient * (0.62 + 0.38 * n.z) * ao + uGlowCol * glow * ao + uBounce * (1.0 - 0.6 * n.z) * (0.35 + 0.65 * ao)
        + skyglowGround() * 4.0 * ao + LAMP * coverAt(p.xy + n.xy * 1.5).a * uNightK * 1.2 * exp(-up / 5.5);
#ifdef GI
    c = mix(c, near + least * least / (near + least), in01);
#endif
    return c;
}
#endif
vec3 shade(vec3 albedo, vec3 p, vec3 n) { return albedo * (uKeyCol * max(dot(n, uKeyDir), 0.0) * sunAt(p, n) + indirect(p, n)); }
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
// Lamplight hanging in the mist between the eye and the surface.
vec3 lampAir(vec3 e, float r) {
#if AIR_STEPS > 0
    if (uNightK <= 0.0) return vec3(0.0);
    float far = min(r, 380.0), sum = 0.0, a = 0.0;
    float j = fract(ign(gl_FragCoord.xy) + uSeed);
    for (int i = 0; i < AIR_STEPS; i++) {
        float b = far * pow(max((float(i) + 0.35 + 0.65 * j) / float(AIR_STEPS), 0.0), 1.6);
        vec3 q = vec3(0.0, 0.0, uEyeM) + e * b;
        // Read as coarse as the step is long: a sharper read turns the jitter into a hatch.
        float w = 0.45 * (b - a);
        float l = nearK(q.xy) > 0.5 ? textureLod(uCoverN, q.xy / uMapM.x + 0.5, max(log2(max(w / uMapM.y, 1.0)), 3.5)).a
            : textureLod(uCoverF, q.xy / uMapM.z + 0.5, max(log2(max(w / uMapM.w, 1.0)), 0.8)).a;
        sum += l * exp(-max(q.z - 2.0, 0.0) / 7.0 - uMist.x * b) * (b - a);
        a = b;
    }
    return LAMP * sum * min(uMist.x, 0.006) * 5.0 * uNightK;
#else
    return vec3(0.0);
#endif
}
// What the air does to a surface r metres away: haze first, then the mist that pools on the ground and
// thins with height (LAND_LIGHT_CHUNK's throughAir and mistLight, the sky's own).
vec4 finish(vec3 c, vec3 dW, vec3 e, float r, float mirrorK) {
    float H = uMist.y, a = uEyeM / H, b = max(vP.z, -40.0) / H;
    float k = abs(b - a) < 1e-3 ? exp(-a) : (exp(-a) - exp(-b)) / (b - a);
    float low = uMist.x * k * r + (1.0 - uReveal) * (0.6 + 5.0 * smoothstep(5.0, 400.0, r)), haze = uMist.z * r;
    c = mix(throughAir(c, dW, haze), mistLight(dW), 1.0 - exp(-low));
    float A = uCover * smoothstep(0.0, 0.35, uReveal) * uEnter;
    vec3 o = (c + lampAir(e, r)) * A * uDisplay;
    return vec4(o, uOpaque > 0.5 ? 1.0 - clamp(mirrorK * exp(-low - haze), 0.0, 0.98) : A);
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
${SHADE_CHUNK}
`;

/** View direction and distance; sets landLight's globals. */
export const VIEW_CHUNK = /* glsl */`
    vec3 v = vec3(vP.xy, vP.z - uEyeM);
    float r = length(v);
    vec3 e = v / max(r, 1e-3);
    vec3 dW = uEast * e.x + uNorth * e.y + uUp * e.z;
    landLight(dW, clamp(e.z, -1.0, 0.0));
`;

export const TERRAIN_FRAG = /* glsl */`
varying vec3 vN;
varying vec4 vTone;
varying float vSeen;
uniform vec3 uKeyGlint;
uniform vec3 uKeyDisc;     // the most a ripple can mirror of it: no reflection outshines the Sun itself
uniform sampler2D uDetail;
uniform vec4 uPave;
uniform float uStraw;      // how dry the grass is (render/flora.js)
uniform vec3 uWave;        // how far the ripples have run (xy, in tiles), how rough the wind makes them (z)
${FRAG_HEAD}
void main() {
    vec4 tone = clamp(vTone, 0.0, 1.0);                      // (see plaster)
${VIEW_CHUNK}
    vec3 n = normalize(vN);
    // Streets, water and lawns are known only as far as the vector tiles reach.
    vec2 inset = min(vP.xy - uRect.xy, uRect.zw - vP.xy);
    float onMap = (1.0 - smoothstep(0.44, 0.49, max(abs(vP.x), abs(vP.y)) / uMapM.z)) * smoothstep(0.0, 60.0, min(inset.x, inset.y));
    vec4 cover = onMap > 0.0 ? coverAt(vP.xy) * onMap : vec4(0.0);
    vec2 relief = onMap > 0.0 ? reliefAt(vP.xy, 0.0) : vec2(0.0);
    float px = max(length(dFdx(vP.xy)), length(dFdy(vP.xy)));
    float fine = 1.0 - smoothstep(0.012, 0.05, px), close = 1.0 - smoothstep(0.15, 0.9, px);
    // The painted edges are ramps about 2 m wide: sharpened to a kerb as fine as the pixels allow.
    float w = clamp(px * 0.45, 0.05, 0.5);
    float road = smoothstep(0.5 - w, 0.5 + w, cover.r), lawn = smoothstep(0.5 - w, 0.5 + w, cover.g);
    float water = max(smoothstep(0.5 - w, 0.5 + w, cover.b), smoothstep(0.62, 0.92, tone.a) * (1.0 - onMap));
    float kerb = smoothstep(0.36, 0.46, cover.r) * (1.0 - road) * close;
    // Beyond the maps the satellite colour. In town: pale paving, worn asphalt, grass; out of town the bare earth.
    float green = max(tone.g - max(tone.r, tone.b), 0.0), town = clamp(tone.a * 2.55, 0.0, 1.0);
    vec3 far = hush(tone.rgb, mix(0.5, 0.82, onMap));
    far = far * 1.7 / (1.0 + 1.3 * far.g * onMap) + 0.015;
    // The street's own texture (geo/detail.js), at a few scales so its repeat never shows.
    vec4 d1 = texture(uDetail, vP.xy / 2.6), d2 = texture(uDetail, vP.xy.yx / 9.7 + 0.37), d3 = texture(uDetail, vP.xy / 61.0 + 0.71);
    float grit = (d1.r - 0.45) * fine, stain = d2.g * 0.6 + d3.g * 0.8 - 0.70;
    vec3 pave = mix(vec3(0.268, 0.240, 0.202), vec3(0.216, 0.217, 0.216), d3.g);
    // The region's paving (uPave: a stone's length and width, how the tones spread, the shift of every other row),
    // each cut from another stone, moss and dirt in the joints; a course of dark stones every few metres.
    vec2 sq = vP.xy / uPave.xy;
    sq.x += uPave.w * mod(floor(sq.y), 2.0);
    vec2 inSlab = abs(fract(sq) - 0.5), wide = 0.5 - (0.012 + px * 0.5) / uPave.xy, course = abs(fract(vP.xy / 6.0 + vec2(0.31, 0.17)) - 0.5) * 6.0;
    float joint = max(smoothstep(wide.x, 0.5, inSlab.x), smoothstep(wide.y, 0.5, inSlab.y)) * (1.0 - smoothstep(0.03, 0.15, px / uPave.y));
    pave *= 1.0 + (hash1(vec3(floor(sq), 3.0)) - 0.5) * uPave.z * (1.0 - smoothstep(0.08, 0.40, px / uPave.y));
    pave *= 1.0 - 0.20 * smoothstep(2.88 - px, 2.88 + px, max(course.x, course.y)) * (1.0 - smoothstep(0.1, 0.5, px));
    pave = mix(pave * (1.0 + 0.45 * grit + 0.75 * stain), vec3(0.082, 0.090, 0.060), joint * (0.45 + 0.4 * d2.g));
    // Trodden earth: stones, damp hollows, a skin of dry grass where nobody walks.
    vec3 earth = mix(far, vec3(0.225, 0.188, 0.140) * (0.55 + 1.6 * dot(far, vec3(0.33))), smoothstep(-0.02, 0.03, green - 0.01) * onMap);     // (green there is what grows beside the path)
    earth *= (0.74 + 0.50 * d2.g + 1.3 * grit) * mix(vec3(1.08, 0.98, 0.84), vec3(1.0), town);
    earth = mix(earth, vec3(0.150, 0.146, 0.070) * (0.75 + 0.6 * d1.r), 0.55 * smoothstep(0.44, 0.66, d3.g * 0.5 + d2.g * 0.5) * smoothstep(0.0, 0.04, green + 0.02) * onMap);
    vec3 base = mix(earth, pave, 0.92 * onMap * town);
    vec3 grass = mix(vec3(0.080, 0.120, 0.044), vec3(0.150, 0.184, 0.072), clamp(d2.g * 0.9 + d3.g * 0.7 - 0.35, 0.0, 1.0)) * (0.82 + 0.5 * d1.r * fine);
    grass = mix(grass, vec3(0.235, 0.190, 0.092) * (0.7 + 0.5 * d2.g), 0.8 * uStraw);
    base = mix(base, grass, lawn);
    // Asphalt: grit, old repairs a shade darker, open cracks, a polished track where the wheels run.
    vec3 tar = mix(vec3(0.150, 0.150, 0.157), vec3(0.200, 0.194, 0.185), clamp(d3.g * 1.5 - 0.28, 0.0, 1.0));
    float mended = smoothstep(0.45, 0.55, texture(uDetail, vP.xy / 38.0 + 0.13).a) * close, crack = (1.0 - d2.b) * smoothstep(0.42, 0.62, d3.g) * close;
    tar *= (1.0 + 0.75 * grit + 0.7 * stain) * (1.0 - 0.07 * mended) * (1.0 - 0.50 * crack);
    base = mix(base, tar, road);
    // The kerb stone: a pale top, its face lit or in shade by where the light stands.
    vec2 toRoad = vec2(dFdx(cover.r), dFdy(cover.r));
    vec2 gx = vec2(dFdx(vP.x), dFdy(vP.x)), gy = vec2(dFdx(vP.y), dFdy(vP.y));
    float det = gx.x * gy.y - gx.y * gy.x;
    vec2 down = abs(det) > 1e-9 ? vec2(toRoad.x * gy.y - toRoad.y * gy.x, toRoad.y * gx.x - toRoad.x * gx.y) / det : vec2(0.0);
    float lit01 = dot(down / max(length(down), 1e-4), uKeyDir.xy), edge = 1.0 - lawn;
    base *= 1.0 + kerb * edge * 0.34;
    base *= 1.0 + smoothstep(0.46, 0.50, cover.r) * (1.0 - smoothstep(0.50, 0.56, cover.r)) * close * edge * (0.45 * lit01 - 0.30);
    float ao = streetAo(relief.y, 0.0);
    // Wet streets darken and shine; puddles gather in the low spots of the asphalt.
    float puddle = uWet <= 0.0 ? 0.0 : uWet * road * smoothstep(0.62 - 0.30 * uWet, 0.78 - 0.24 * uWet, grain(vP.xy * 0.31) * 0.7 + grain(vP.xy * 1.3) * 0.3) * close;
    float damp = uWet * (0.55 * road + 0.25 * (1.0 - road) * (1.0 - lawn)) * (1.0 - water);
    base *= 1.0 - 0.45 * max(damp, puddle);
    float snow = uSnow <= 0.0 ? 0.0 : uSnow * (1.0 - water) * smoothstep(0.55, 0.85, n.z) * (1.0 - 0.66 * road * smoothstep(0.42, 0.54, grain(vP.xy * 0.45) * 0.50 + d2.g * 0.32 + d1.g * 0.18));
    // A wood is dark under its snow: far off, where the satellite saw trees, crowns and trunks show through it.
    if (snow > 0.0 && r > 120.0) snow *= 1.0 - (0.74 - 0.5 * smoothstep(0.35, 0.65, grain(vP.xy * 0.07) * 0.6 + d3.g * 0.4)) * smoothstep(120.0, 500.0, r) * (1.0 - onMap * town)
        * smoothstep(0.035, 0.11, (2.0 * tone.g - tone.r - tone.b) / (tone.r + tone.g + tone.b + 0.004)) * (1.0 - smoothstep(0.27, 0.45, (tone.r + tone.g + tone.b) / 3.0));
    base = mix(base, vec3(0.60, 0.64, 0.71), snow);
    float shadow = sunAt(vP, n), spark = 0.0;
    vec3 ns = n;
    if (snow > 0.05 && px < 0.6) {
        // Drifts and hollows, and here and there a crystal that throws the Sun back as one moves the eye.
        ns = normalize(n + vec3((vec2(grain(vP.xy * 0.55), grain(vP.yx * 0.55 + 9.0)) - 0.5) * 0.55 + (vec2(grain(vP.xy * 2.3), grain(vP.yx * 2.3 + 5.0)) - 0.5) * 0.22 + (vec2(d1.r, d1.g) - 0.45) * 0.20 * fine, 0.0) * snow * close);
        float cell = exp2(ceil(log2(max(px * 2.2, 0.004)))), h1 = hash1(vec3(floor(vP.xy / cell), 9.0));
        spark = step(0.9975, h1) * smoothstep(0.6, 1.0, sin(h1 * 9e4 + 60.0 * dot(e, uKeyDir))) * snow * close;
    }
    vec3 c = base * (mix(uKeyCol, uKeyHigh, smoothstep(200.0, 2000.0, vP.z)) * max(dot(ns, uKeyDir), 0.0) * shadow + indirect(vP, n) * clamp(vSeen, 0.0, 1.0) * (1.0 + 0.7 * dot(ns - n, vec3(uGlow.xy * 0.6, 1.0)))) + uKeyCol * shadow * spark * 1.6;
    c += base / (1.0 + 3.0 * snow) * LAMP * cover.a * uNightK * 2.3;   // the eye settles on snow's own brightness
    c += LAMP * cover.a * uNightK * 0.22 * max(damp, puddle) * (0.5 + d1.r);     // (wet, it takes a gleam from every lamp)
    // A dry street has only a dull sheen toward the light at grazing angles.
    vec3 hv = normalize(uKeyDir - e);
    c += uKeyCol * shadow * ao * (0.035 * road + 0.30 * max(damp, puddle)) * pow(max(dot(hv, n), 0.0), mix(24.0, 160.0, uWet));
    float mirrorK = 0.0;
    if (water > 0.01 || uWet > 0.0) {
        float k = max(water, max(puddle, damp * 0.42) * (1.0 - snow));
        // Ripples: two trains of the texture's soft waves crossing downwind, finer ones on top close by. Far out
        // they are smaller than a pixel: there the mean tilt lengthens reflections instead.
        vec2 wind = vec2(uWave.x, uWave.y);
        vec2 w1 = texture(uDetail, vP.xy / 13.0 + wind).gr - 0.45, w2 = texture(uDetail, vP.yx / 8.3 - wind.yx * 1.3 + 0.4).gr - 0.45;
        vec2 w3 = texture(uDetail, vP.xy / 2.9 + wind * 2.6).rg - 0.45;
        float calm = water * uWave.z;
        vec2 tilt = (vec2(w1.x, w2.x) * 0.10 + vec2(w3.y, w3.x) * 0.055 * (1.0 - smoothstep(0.05, 0.5, px))) * calm;
        vec3 m = normalize(vec3(tilt + (1.0 - water) * (vec2(d1.r, d1.b) - 0.5) * 0.006, 1.0));
        vec3 R = reflect(e, m);
        R.z = abs(R.z) + 0.004;
        float open = reach(vP + vec3(0.0, 0.0, 0.3), R, 34.0);
        vec3 h = normalize(uKeyDir - e);
        float g = max(dot(h, m), 0.0);
        // The light's path: sparks where a ripple tilts just right, and a soft column under them.
        float glint = pow(max(g, 0.0), 2400.0) * 5.0 + pow(max(g, 0.0), mix(420.0, 90.0, calm)) * 0.22;
        vec3 sky = skyToward(R) + min(uKeyGlint * shadow * glint, uKeyDisc);
        float f = clamp(0.02 + 0.98 * pow(max(1.0 + min(dot(e, m), 0.0), 0.0), 5.0) + 0.03, 0.0, 1.0);
        // Looking down one sees into it: green-blue, lighter over the shallows at the edge.
        float shore = 1.0 - smoothstep(0.55, 0.98, cover.b * onMap + (1.0 - onMap));
        vec3 body = mix(vec3(0.010, 0.030, 0.036), vec3(0.055, 0.085, 0.070), shore * 0.8) * (indirect(vP, vec3(0.0, 0.0, 1.0)) * 1.5 + uKeyCol * max(uKeyDir.z, 0.0) * shadow * 0.5);
        vec3 deep = mix(c, body, water);
        c = mix(c, mix(deep, sky * open + (1.0 - open) * uAmbient * 0.05, f), k);
        c *= 1.0 - 0.35 * smoothstep(0.30, 0.45, cover.b) * (1.0 - smoothstep(0.45, 0.62, cover.b)) * onMap;   // the wet line along the bank
        mirrorK = k * f * (1.0 - open);
    }
    // Past the mapped streets a bright town goes on as far as its own light in the sky says: steady points, one at
    // most to a cell of a polar grid, each a pixel or so wide however far.
    float city = uNightK * smoothstep(6.0, 60.0, uSgLpZen) * smoothstep(1500.0, 2600.0, r) * (1.0 - smoothstep(0.02, 0.07, green)) * (1.0 - water) * smoothstep(0.97, 0.995, n.z);
    if (city > 0.0) {
        vec2 g = vec2(atan(vP.x, vP.y) * 230.0, log2(max(length(vP.xy), 1.0)) * 34.0), id = floor(g), w1 = max(fwidth(g), vec2(1e-4));
        float h1 = hash1(vec3(id, 3.0)), h2 = hash1(vec3(id.yx, 7.0));
        vec2 at = (g - id - vec2(0.2 + 0.6 * h1, 0.2 + 0.6 * h2)) / w1;
        c += mix(vec3(1.0, 0.60, 0.26), vec3(0.85, 0.94, 1.0), step(0.62, h1)) * city * step(h2, 0.55) * (0.25 + 1.2 * h1 * h1) * exp(-dot(at, at) * 0.8) * (1.0 - smoothstep(0.5, 1.5, max(w1.x, w1.y)));
    }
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
uniform sampler2D uGrain;  // smooth noise, 128 cells a tile (render/town.js); its mips fade it to the mean
float rough(vec2 p) { return texture(uGrain, p * 0.0078125).r; }
float skinOf(int skin, vec2 p, float px, float seed, out vec2 tilt) {
    // Rain runs down, dust stays: long upright stains over broad patches.
    float worn = rough(vec2(p.x * 1.3 + seed * 3.0, p.y * 0.09)) * 0.55 + rough(p * 0.21 + seed) * 0.45;
    float c = 0.86 + 0.28 * worn;
    vec4 s = vec4(0.0);                                // course: length, height, joint, spread of tones
    float bond = 0.5;
    tilt = vec2(0.0);
    if (skin == 5) {
        float k = 1.0 - smoothstep(0.025, 0.07, px), a = p.x * 39.27;   // corrugated sheet, 16 cm
        tilt = vec2(cos(a) * 0.40 * k, 0.0);
        c *= 1.0 + 0.07 * sin(a) * k;
    } else if (skin == 1) { s = vec4(0.235, 0.085, 0.010, 0.13); bond = 0.0; }
    else if (skin == 2) s = vec4(0.25, 0.083, 0.011, 0.30);
    else if (skin == 3) { s = vec4(1.8, 0.9, 0.014, 0.05); bond = 0.0; }
    else if (skin == 4) { s = vec4(3.7, 0.185, 0.012, 0.08); }
    else if (skin == 6) s = vec4(0.92, 0.44, 0.012, 0.09);
    c *= 1.0 + (rough(p * 31.0) - 0.5) * 0.07 * (1.0 - smoothstep(0.008, 0.04, px));
    if (s.x > 0.0) {
        float k = 1.0 - smoothstep(0.22 * s.y, 0.62 * s.y, px), row = floor(p.y / s.y);
        vec2 q = vec2(p.x / s.x + bond * mod(row, 2.0), p.y / s.y), f = fract(q), d = min(f, 1.0 - f) * s.xy;
        c *= 1.0 + (hash1(vec3(floor(q), 5.0 + seed)) - 0.5) * s.w * k;
        float j = 1.0 - smoothstep(s.z, s.z + max(px, 0.004), min(d.x, d.y));
        c *= 1.0 - (skin == 1 || skin == 6 ? 0.11 : 0.20) * j * k;
        if (skin == 4) { tilt.y = -0.28 * k; c *= 1.0 - 0.30 * exp(-(1.0 - f.y) * 9.0) * k; }      // each board overhangs the one below
        else tilt = (vec2(f.x < 0.5 ? -1.0 : 1.0, f.y < 0.5 ? -1.0 : 1.0) * (1.0 - smoothstep(s.z, s.z * 2.6, d))) * 0.35 * k;
        if (skin == 3) {                               // the holes the shuttering ties left
            vec2 h = abs(fract(p / vec2(0.6, 0.45) + 0.5) - 0.5) * vec2(0.6, 0.45);
            c *= 1.0 - 0.35 * (1.0 - smoothstep(0.018, 0.026 + px, length(h))) * (1.0 - smoothstep(0.01, 0.04, px));
        }
    }
    return c;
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
${FRAG_HEAD}
${SKIN_CHUNK}
// 1 inside |x| < w, b < y < t, with edges a wide.
float within(vec2 p, float w, float b, float t, vec2 a) {
    vec2 k = smoothstep(-a, a, vec2(w - abs(p.x), min(p.y - b, t - p.y)));
    return k.x * k.y;
}
float bar(float d, float half_, float a) { return 1.0 - smoothstep(half_, half_ + a, abs(d)); }
void main() {
${VIEW_CHUNK}
    bool roof = vWall.z < 0.0;
    vec3 n = roof ? vec3(0.0, 0.0, 1.0) : normalize(cross(dFdx(vP), dFdy(vP)));
    if (dot(n, e) > 0.0) n = -n;
    // (Whole decimetres again: rounding must not move a window.)
    float seed = floor(vTone.a * 255.0 + 0.5), H = floor(vWall.z * 10.0 + 0.5) * 0.1, L = floor(vWall.w * 10.0 + 0.5) * 0.1, up = max(vWall.y, 0.0);
    int bits = int(vFace.z + 0.5), kind = bits & 7, skinV = int(vFace.w + 0.5), skin = skinV & 7;
    vec2 grid = max(vec2(length(vec2(dFdx(vWall.x), dFdy(vWall.x))), length(vec2(dFdx(vWall.y), dFdy(vWall.y)))), 1e-4);
    float px = max(grid.x, grid.y);
    vec3 wall = plaster(vTone.rgb) * 0.62, T = vec3(-n.y, n.x, 0.0), nb = n;
    vec3 glass = vec3(0.0), glowing = vec3(0.0);
    float pane = 0.0, ao = 1.0, sun = 1.0;
    // The light and the view in the wall's own axes: along, up, out of it (l) or into it (d).
    vec3 l = vec3(dot(uKeyDir, T), uKeyDir.z, dot(uKeyDir, n)), d = vec3(dot(e, T), e.z, max(-dot(e, n), 0.03));
    vec3 sky = indirect(vP, n);
    float key = sunAt(vP, n);
    if (roof) {
        // Gravel, sheet or painted screed, patched and stained where water stands.
        float k = hash1(vec3(seed, 5.0, 2.0)), rx = max(length(dFdx(vP.xy)), length(dFdy(vP.xy)));
        vec3 deck = k < 0.35 ? vec3(0.27, 0.32, 0.29) : k < 0.7 ? vec3(0.33, 0.325, 0.31) : vec3(0.40, 0.39, 0.37);
        wall = mix(deck, wall * 0.6, 0.25) * (0.80 + 0.36 * rough(vP.xy * 0.35 + seed)) * (1.0 + (rough(vP.xy * 9.0) - 0.5) * 0.14 * (1.0 - smoothstep(0.05, 0.3, rx)));
        vec2 j = abs(fract(vP.xy / 3.1 + seed) - 0.5) * 3.1;
        wall *= 1.0 - 0.13 * smoothstep(1.55 - max(0.03, rx), 1.55, max(j.x, j.y)) * (1.0 - smoothstep(0.1, 0.8, rx));
        wall *= 1.0 - 0.35 * uWet;
        wall = mix(wall, vec3(0.60, 0.64, 0.71), uSnow);
    } else {
        bool tall = (bits & 8) != 0, shop = (bits & 16) != 0, built = (bits & 32) != 0, painted = (bits & 64) != 0 && kind == 2, pitched = (bits & 128) != 0;
        vec2 tilt;
        wall *= skinOf(skin, vec2(vWall.x, up), px, seed, tilt);
        nb = normalize(n + T * tilt.x + vec3(0.0, 0.0, tilt.y));
        float cap = pitched ? 0.25 : clamp(0.05 * H, 0.35, 0.9) + 0.25, top = H - up;
        wall *= 1.0 - 0.18 * exp(-up / 0.5) * rough(vec2(vWall.x * 2.0, seed));     // splashes at the foot
        if (pitched) { ao *= 0.62 + 0.38 * smoothstep(0.0, 1.3, top); sun *= smoothstep(-0.03 - grid.y, 0.03 + grid.y, top * l.z / max(l.y, 0.04) - 0.5); }
        else {
            // The parapet's band, and the streaks that run from its coping.
            wall *= 1.0 + 0.07 * (1.0 - smoothstep(cap - 0.27, cap - 0.23 + grid.y, top));
            wall *= 1.0 - 0.20 * smoothstep(0.45, 0.85, rough(vec2(vWall.x * 2.6 + seed, 3.0))) * exp(-top / 2.6) * (1.0 - smoothstep(0.1, 0.5, px));
        }
        float bays = vFace.x, g = tall ? 1.3 : 1.0, fh = (H - cap) / (vFace.y - 1.0 + g);
        if (bays > 0.5 && top > cap - 0.05) {
            float fl = up < g * fh ? 0.0 : floor(up / fh - g) + 1.0, base = fl < 0.5 ? 0.0 : (fl - 1.0 + g) * fh, hh = fl < 0.5 ? g * fh : fh;
            float bw = L / bays, bay = clamp(floor(vWall.x / bw), 0.0, bays - 1.0);
            vec2 c = vec2(vWall.x - (bay + 0.5) * bw, up - base), q = grid / vec2(bw, hh);
            float one = hash1(vec3(bay, fl, seed)), two = hash1(vec3(fl + 3.0, bay, seed + 9.0)), col = hash1(vec3(bay, seed, 4.0)), own = hash1(vec3(seed, 3.1, 1.7));
            // The opening: half width, sill, head; how deep the glass lies; upright divisions.
            float w = 0.8, b = 0.85, t = min(2.1, hh - 0.35), deep = 0.10, split = 2.0, frame = 0.045;
            vec3 metal = own < 0.4 ? vec3(0.055, 0.050, 0.046) : own < 0.75 ? vec3(0.42, 0.43, 0.44) : vec3(0.60, 0.60, 0.58);
            bool front = fl < 0.5 && shop, homes = kind == 1 || kind == 2 || kind == 5, door = false;
            if (front) { w = bw * 0.5 - 0.09; b = own < 0.5 ? 0.30 : 0.05; t = min(hh - 0.85, 3.05); deep = 0.16; split = max(floor(bw / 1.3), 1.0); }
            else if (kind == 1) {
                if (col < 0.32) { w = 0.36; b = 1.15; split = 1.0; } else { w = min(0.88, bw * 0.34); if (fl < 0.5 && col > 0.62) { w = min(1.2, bw * 0.38); b = 0.08; } }
                if (one > 0.9) w = -1.0;
                if ((bits & 64) != 0 && fl < 0.5 && abs(bay - floor(bays * 0.5)) < 0.5) { door = true; w = 0.48; b = 0.0; t = 2.08; split = 1.0; deep = 0.14; }
            } else if (kind == 2) {
                if (built || painted) { w = min(bw * 0.38, 1.3); b = 0.06; } else if (col < 0.4) { w = 0.34; b = 1.1; split = 1.0; } else { w = min(bw * 0.30, 0.85); }
            } else if (kind == 3) { w = bw * 0.5 - (own < 0.5 ? 0.03 : 0.22); b = 0.85; t = hh - 0.5; split = 3.0; deep = 0.14; }
            else if (kind == 4) { w = bw * 0.5 - 0.035; b = 0.0; t = hh; split = 2.0; deep = 0.05; frame = 0.03; }
            else if (kind == 5) { w = min(0.58, bw * 0.3); b = 0.42; t = min(2.75, hh - 0.5); deep = 0.26; metal = vec3(0.62, 0.60, 0.55); }
            else if (kind == 6) { w = bw * 0.5 - 0.30; b = 0.75; t = hh - 0.32; deep = 0.38; }
            t = max(t, b + 0.3);
            float fine = 1.0 - smoothstep(0.15, 0.45, max(q.x, q.y)), mean = w > 0.0 ? 2.0 * w * (t - b) / (bw * hh) : 0.0;
            vec2 a = grid * 0.7;
            // Slabs overhead: their shade on the wall, sharp from the Sun and soft from the sky.
            if ((built || painted) && !front) {
                float hang = built ? 1.22 : 0.9;
                sun *= fl > vFace.y - 1.5 ? 1.0 : mix(1.0, smoothstep(-0.04 - grid.y, 0.04 + grid.y, (hh - c.y) * l.z / max(l.y, 0.04) - hang), fine);
                ao *= mix(0.72, 0.50 + 0.50 * smoothstep(0.0, 2.4, hh - c.y), fine);
            }
            float hole = within(c, w, b, t, a) * step(0.0, w);
            float dk = deep * fine;
            vec2 p1 = c + d.xy * dk / d.z, s1 = p1 + l.xy * dk / max(l.z, 0.05);
            float seen = within(p1, w, b, t, a), sunIn = within(s1, w, b, t, a + 0.01) * step(0.0, l.z) * sun;
            pane = mix(mean, hole * seen, fine);
            // The sides of the opening.
            vec3 rn = p1.y < b ? vec3(0.0, 0.0, 1.0) : p1.y > t ? vec3(0.0, 0.0, -1.0) : T * -sign(p1.x);
            vec3 side = wall * (uKeyCol * max(dot(rn, uKeyDir), 0.0) * key * sunIn + sky * (p1.y > t ? 0.45 : 0.72));
            // Glass: never quite flat, so every pane catches another piece of the sky.
            vec3 gn = normalize(n + vec3(one - 0.5, two - 0.5, 0.7 * (col - 0.5)) * (kind == 4 ? 0.030 : 0.055)), R = reflect(e, gn);
            float F = 0.05 + 0.95 * pow(max(1.0 - abs(dot(e, gn)), 0.0), 5.0), open = openSky(reliefAt(vP.xy + n.xy * 2.2, 3.0).y, up + max(R.z, 0.0) * 30.0);
            vec3 street = sky * 0.30 + uKeyCol * 0.035;
            vec3 refl = mix(street, skyToward(R), smoothstep(-0.08, 0.10, R.z) * (0.30 + 0.70 * open));
            float mir = clamp(F * 1.4 + (kind == 4 ? 0.34 : kind == 3 ? 0.20 : 0.11), 0.0, 1.0);
            // Who is in: more windows early in the evening, a few after midnight.
            float some = front ? uLit.z : homes ? uLit.x * (0.55 + 0.9 * own) : uLit.y * (own < 0.25 ? 0.25 : 1.0);
            float lit1 = step(hash1(vec3(bay, fl * 1.7 + 0.5, seed + 21.0)), some) * smoothstep(0.0, 0.30, uNightK - 0.5 * two);
            vec3 bulb = homes ? mix(vec3(1.0, 0.56, 0.22), vec3(1.0, 0.78, 0.50), one) : mix(vec3(1.0, 0.84, 0.62), vec3(0.80, 0.92, 1.0), step(0.55, own));
            if (homes && two > 0.93) bulb = vec3(0.35, 0.60, 1.0);                         // someone's screen
            vec3 behind = sky * 0.10;
            if (fine > 0.0) {
                vec3 indoors = bulb * (front ? 0.85 : 0.55 + 0.5 * two);
                float work = front ? max(0.18 * uLit.z, lit1) : max(lit1, homes ? 0.0 : 0.05 * step(two, 0.7));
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
                    paper = mix(paper * 0.8, thing, 0.8 * k2 * step(f2.y, 0.25 + 0.55 * h2) * step(0.10, f2.x) * step(hash1(vec3(seed, bay, 77.0)), 0.65));
                }
                vec3 bulbAt = vec3(0.0, hr - 0.25, D * 0.45), v2 = at - bulbAt;
                float lum = 0.34 + 1.5 / (1.0 + 1.1 * dot(v2, v2)), day = exp(-at.z / (homes ? 1.5 : 2.6));
                behind = paper * (sky * (0.09 + 0.42 * day) + uKeyCol * sunIn * key * 0.10 * day + indoors * lum * work);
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
            vec3 lum2 = bulb * (homes ? 0.62 : 0.72) * (0.55 + 0.9 * two);
            glass = behind * (1.0 - mir * 0.9) + refl * mir + uKeyCol * key * sunIn * min(pow(max(dot(R, uKeyDir), 0.0), 900.0) * 26.0, 2.6) * (0.12 + 0.88 * fine);      // (a sparkle, not a second Sun)
            if (fine > 0.0) {
                // Frame, mullions, a transom in tall windows.
                float ix = p1.x + w, step_ = 2.0 * w / split, m = abs(fract(ix / step_ + 0.5) - 0.5) * step_;
                float bars = max(bar(m, frame * 0.5, a.x), 1.0 - within(p1, w - frame, b + frame, t - frame, a));
                if (t - b > 1.9 && split > 1.5) bars = max(bars, bar(p1.y - (t - 0.5), frame * 0.45, a.y));
                vec3 rail = metal * (uKeyCol * max(l.z, 0.0) * key * sunIn + sky * 0.75);
                if (kind == 4) {                                       // blind glass in front of the floors
                    float sp = 1.0 - smoothstep(0.95 - a.y, 0.95 + a.y, c.y);
                    glass = mix(glass, plaster(vTone.rgb) * 0.16 * (sky + uKeyCol * max(l.z, 0.0) * key * 0.5) + refl * mir, sp);
                }
                glass = mix(glass, rail, bars * (1.0 - smoothstep(0.02, 0.10, px)));
                if (door) glass = (own < 0.5 ? vec3(0.12, 0.075, 0.045) : metal * 0.5) * (0.85 + 0.15 * step(0.1, abs(p1.x))) * (uKeyCol * max(l.z, 0.0) * key * sunIn + sky * 0.8);
                if (front && hash1(vec3(bay, seed, 31.0)) > uLit.z) {      // closed: a rolled-down shutter
                    float rib = fract(p1.y * 11.0), k = 1.0 - smoothstep(0.012, 0.05, grid.y);
                    glass = vec3(0.38, 0.39, 0.39) * (0.9 + 0.2 * own) * (1.0 + (0.28 * rib - 0.14) * k) * (uKeyCol * max(l.z, 0.0) * key * sunIn + sky * 0.9);
                }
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
            } else {
                // The board over a shop: flat colours and plain shapes, lit from within at night.
                float y0 = t + 0.14, y1 = min(hh - 0.10, t + 1.05), run = floor(vWall.x / max(bw * 2.0, 5.0)), hue = hash1(vec3(run, seed, 41.0));
                float board = within(vec2(0.0, c.y), 1.0, y0, y1, a);
                vec3 ink = hue < 0.2 ? vec3(0.42, 0.10, 0.08) : hue < 0.4 ? vec3(0.08, 0.15, 0.25) : hue < 0.55 ? vec3(0.10, 0.21, 0.15) : hue < 0.75 ? vec3(0.70, 0.66, 0.56) : vec3(0.075, 0.07, 0.07);
                float sx = vWall.x * 1.9, cellX = floor(sx), hx = hash1(vec3(cellX, seed, 6.0));
                float mark = within(vec2(fract(sx) - 0.5, (c.y - y0) / max(y1 - y0, 0.1)), 0.16 + 0.26 * hx, 0.28, 0.42 + 0.34 * hash1(vec3(cellX, 2.0, seed)), vec2(grid.x * 1.9, grid.y * 1.6)) * step(0.35, hx) * step(0.25, fract(cellX * 0.13 + hue));
                vec3 face = mix(ink, dot(ink, vec3(0.33)) > 0.3 ? vec3(0.16, 0.12, 0.10) : vec3(0.78, 0.74, 0.64), mark * (1.0 - smoothstep(0.1, 0.4, px)));
                wall = mix(wall, face, board);
                nb = mix(nb, n, board);
                float openS = step(hash1(vec3(run, seed, 32.0)), uLit.z);
                glowing += face * board * uNightK * openS * vec3(1.5, 1.4, 1.25) / (0.8 + face.g);
                ao *= 1.0 - 0.35 * exp(-max(y0 - c.y, 0.0) / 0.35) * step(c.y, y0);
            }
        }
    }
    vec3 c = wall * (uKeyCol * max(dot(nb, uKeyDir), 0.0) * step(0.0, l.z + (roof ? 1.0 : 0.0)) * key * sun + sky * ao * (1.0 + 0.35 * dot(nb - n, vec3(0.0, 0.0, 1.0))));
    c = mix(c, glass, pane) + glowing;
#if SHADOW_STEPS > 16
    // Edges turned toward a bright sky take a little of it: light wraps round them.
    float rim = pow(max(1.0 - abs(dot(n, e)), 0.0), 4.0);
    c += skyAt(dW, 3.0) * rim * 0.16 * ao * (1.0 - pane);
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
    vP = position * 150000.0 + vec3(0.0, 0.0, uEyeM);
    gl_Position = sceneryClip(vP);
}
`;
export const GLOW_FRAG = /* glsl */`
${FRAG_HEAD}
void main() {
    vec3 e = normalize(vec3(vP.xy, vP.z - uEyeM));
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
varying float vGain;
${PROJECT_CHUNK}
void main() {
    float r = length(vec3(aLamp.xy, aLamp.z - uEyeM));
    gl_Position = sceneryClip(aLamp.xyz);
    float H = uMist.y, a = uEyeM / H, b = aLamp.z / H;
    float k = abs(b - a) < 1e-3 ? exp(-a) : (exp(-a) - exp(-b)) / (b - a);
    float px = uPxPerRad * 6.5 / r;
    gl_PointSize = clamp(px, 3.0, 420.0);
    vGain = uNightK * smoothstep(0.6, 1.0, uReveal) * uEnter * uCover * uDisplay * exp(-uMist.x * k * r * 0.6) * min(1.0, px / 3.0 + 0.12)
        * step(aLamp.w * 0.5, uNightK) * smoothstep(1.5, 6.0, r);
}
`;
export const LAMP_FRAG = /* glsl */`
varying float vGain;
void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    // The lamp, its bloom in the mist, and the air a long way round it.
    float core = exp(-d * d * 420.0), halo = exp(-d * d * 26.0), air = pow(max(1.0 - d, 0.0), 3.0);
    gl_FragColor = vec4((vec3(1.0, 0.80, 0.52) * core * 2.4 + vec3(1.0, 0.58, 0.24) * (0.20 * halo + 0.075 * air)) * vGain, 0.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;
