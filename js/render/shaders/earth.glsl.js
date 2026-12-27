/**
 * Earth surface shader (SPEC §E.2). Linear HDR output; only the ocean glint, the
 * moonglint's core, city lights and a storm-level aurora are meant to exceed the 0.9
 * bloom threshold. The night side is moonlit by the Moon's phase (docs/ASTRONOMY.md §6b),
 * city lights are filtered for close zoom, and the face-on aurora (shaders/aurora.glsl.js)
 * is added over the haze.
 *
 * Lighting shares the atmosphere model (atmosphere.glsl.js): low sunlight is
 * tinted by the real transmittance of its path, and aerial perspective is
 * extinction plus in-scatter from the same constants as the limb, so the disc
 * edge meets the atmosphere's base without a seam and the terminator band
 * matches the sunset ring.
 *
 * Tier switches that only change which texture feeds a slot (ocean mask, cloud
 * source) are uniforms, so a texture and its interpretation swap together the
 * moment the texture arrives, with no recompile. Features that add texture
 * fetches (BUMP, CLOUD_SHADOWS) are #defines set once per tier.
 *
 * FIRST_LOOK is what a visit opens with on a globe seen from its usual distance: the same picture without what shows only later or
 * elsewhere (the seasons, whose map comes after the first pictures; the grains of a close look; the footprint; the clouds on the
 * way down). Direct3D compiles it in 0.8 s instead of 1.7, and the loader waits for the longest; the whole
 * program follows behind the first picture and takes its place (render/earth.js `complete`). The flat map is in it (0.07 s): somebody who
 * opens it at once sees its edges, its lines and its overhead points from the first frame.
 *
 * The sharpen-in (every variant): while a day or night map replaces its 512 px preview,
 * uSharpen runs from 0 to 1 and the shader mixes the two (render/earth.js); at 1 the preview is
 * not sampled.
 */
import { COMMON, SURFACE_FRAG } from './common.glsl.js';
import { ATMO_MODEL } from './atmosphere.glsl.js';
import { AURORA_CHUNK } from './aurora.glsl.js';
import { HALF_MIN, HALF_MAX, SHIFT_MAX } from '../../geo/seasons.js';

/**
 * Shared by the Earth and the cloud shell (both are spheres in the Earth group).
 *
 * The flat map (ROADMAP globe-to-map-morph, geo/mapview.js): with uMapK > 0 each vertex moves
 * toward its place on an equirectangular plane, from the sphere's own uv (three's SphereGeometry
 * duplicates the seam, so the map splits at the antimeridian). The plane is a fixed world frame
 * (uMapO centre, uMapR east, uMapU north, uMapN toward the camera; uMapLift lifts the cloud deck off
 * the ground): it is NOT multiplied by modelMatrix, which turns with the Earth (GAST, precession),
 * so the map holds still while time runs. vPosL, vPosW and vNw stay the sphere's, so day and night,
 * the terminator, clouds, the eclipse shadow and the sub-points are lit exactly as on the globe.
 */
export const SURFACE_VERTEX = /* glsl */ `
uniform float uMapK;
uniform vec3 uMapO;
uniform vec3 uMapR;
uniform vec3 uMapU;
uniform vec3 uMapN;
uniform float uMapLift;

varying vec3 vPosL;
varying vec3 vPosW;
varying vec3 vNw;
varying float vMapV;

void main() {
    vPosL = position;
    vec4 pw = modelMatrix * vec4(position, 1.0);
    vPosW = pw.xyz;
    vNw = mat3(modelMatrix) * normal;
    vMapV = uv.y;
    vec3 p = pw.xyz;
    if (uMapK > 0.0) {
        vec3 m = uMapO + uMapR * ((uv.x - 0.5) * 6.28318531) + uMapU * ((uv.y - 0.5) * 3.14159265) + uMapN * uMapLift;
        p = mix(p, m, uMapK);
    }
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

/**
 * The flat map's fragment helpers (both surface shaders): the view direction (on the map the
 * ground is seen face-on, along its own normal: no limb haze, the glint at the subsolar point)
 * and the pole rows, which a sphere's fans cannot lay flat (their apex triangles leave a saw edge),
 * clipped once the morph is under way: the map ends one row short of each pole.
 */
export const MAP_FRAG = /* glsl */ `
uniform float uMapK;
uniform float uMapClip;     // one sphere row in v (1 / height segments)
varying float vMapV;

vec3 mapView(vec3 V, vec3 Ng) {
    return uMapK > 0.0 ? normalize(mix(V, Ng, uMapK)) : V;
}
bool mapClipped() {
    return uMapK > 0.15 && (vMapV < uMapClip || vMapV > 1.0 - uMapClip);
}
`;

/**
 * Cloud density lookup shared by the surface and the cloud shell. Needs the
 * uniforms uCloudMode (0 none, 1 clouds2k or clouds8k: grey, 2 brc4k: blue channel) and
 * uCloudShift (eastward drift in u).
 *
 * clouds2k is brc4k's blue channel at half size (scripts/build-textures.mjs),
 * so both modes read the same cloud field through the same density curve and
 * every tier shows the same weather. At 2048 px around the globe (20 km
 * texels), magnified lookups use a 4-tap B-spline filter instead of bilinear
 * (no diamond/blocky texels up close). The smeared polar caps are tapered out.
 */
export const CLOUD_LOOKUP = /* glsl */ `
vec4 pcCubicW(float v) {
    vec4 n = vec4(1.0, 2.0, 3.0, 4.0) - v;
    vec4 s = n * n * n;
    float x = s.x;
    float y = s.y - 4.0 * s.x;
    float z = s.z - 4.0 * s.y + 6.0 * s.x;
    return vec4(x, y, z, 6.0 - x - y - z) * (1.0 / 6.0);
}

// Cubic B-spline sample of mip 0 from 4 bilinear taps.
vec4 pcTextureBSpline(sampler2D tex, vec2 uv) {
    vec2 size = vec2(textureSize(tex, 0));
    vec2 st = uv * size - 0.5;
    vec2 f = fract(st);
    st -= f;
    vec4 xc = pcCubicW(f.x), yc = pcCubicW(f.y);
    vec4 c = st.xxyy + vec2(-0.5, 1.5).xyxy;
    vec4 s = vec4(xc.xz + xc.yw, yc.xz + yc.yw);
    vec4 o = (c + vec4(xc.yw, yc.yw) / s) / size.xxyy;
    vec4 t0 = textureLod(tex, o.xz, 0.0), t1 = textureLod(tex, o.yz, 0.0);
    vec4 t2 = textureLod(tex, o.xw, 0.0), t3 = textureLod(tex, o.yw, 0.0);
    float sx = s.x / (s.x + s.y), sy = s.z / (s.z + s.w);
    return mix(mix(t3, t2, sx), mix(t1, t0, sx), sy);
}

// Cloud cover from the stored value (identical for both cloud maps).
float cloudDensity(float v) {
    return smoothstep(0.2, 1.0, v);
}

float cloudAt(sampler2D tex, vec2 uv) {
    if (uCloudMode < 0.5) return 0.0;
    vec2 st = vec2(uv.x - uCloudShift, uv.y);
    // The cloud field converges into radial streaks at the poles: taper it out.
    float polar = 1.0 - smoothstep(0.84, 0.95, abs(uv.y - 0.5) * 2.0);
    if (uCloudMode < 1.5) {
        vec2 sz = vec2(textureSize(tex, 0));
        vec2 dx = dFdx(st) * sz, dy = dFdy(st) * sz;
        float lod = 0.5 * log2(max(max(dot(dx, dx), dot(dy, dy)), 1e-8));
        float v = mix(pcTextureBSpline(tex, st).r, textureLod(tex, st, max(lod, 0.0)).r, smoothstep(-0.5, 0.5, lod));
        return cloudDensity(v) * polar;
    }
    return cloudDensity(texture(tex, st).b) * polar;
}
`;

/**
 * Snow and sea ice on this day of the mean year (geo/seasons.js), the edge broken by noise and, with the relief map, by heights.
 * The day map was put together from summers and springs: where it is white and the season says bare, tundra and open sea take
 * its place; ice sheets and high mountains stay.
 */
const SEASON_CHUNK = /* glsl */ `
uniform sampler2D uSeason;  // half the white season's length on land and sea, how far its middle is off
uniform vec4 uYear;         // days since that middle: the north's land and sea, the south's
uniform float uSeasonK;     // 1 once the map is in
const float HALF_MIN = ${HALF_MIN.toFixed(1)}, HALF_SPAN = ${(HALF_MAX - HALF_MIN).toFixed(1)}, SHIFT_MAX = ${SHIFT_MAX.toFixed(1)};

// Seen from over the pole, where most of the edge lies: nothing is drawn out along a parallel. y: rougher, for floes.
vec2 seasonNoise(vec2 p, float px) {
    vec2 s = vec2(0.0);
    float a = 0.5, cell = 11.0;
    p *= cell;
    for (int k = 0; k < SEASON_OCTAVES; k++) {
        vec2 i = floor(p), f = p - i;
        f = f * f * (3.0 - 2.0 * f);
        float h0 = hash12(i), h1 = hash12(i + vec2(1.0, 0.0)), h2 = hash12(i + vec2(0.0, 1.0)), h3 = hash12(i + vec2(1.0, 1.0));
        vec2 n = mix(mix(vec2(h0, fract(h0 * 37.0)), vec2(h1, fract(h1 * 37.0)), f.x), mix(vec2(h2, fract(h2 * 37.0)), vec2(h3, fract(h3 * 37.0)), f.x), f.y) - 0.5;
        s += vec2(a, 0.30) * n * (1.0 - smoothstep(0.35, 0.7, px * cell));
        p = mat2(1.76, 1.27, -1.27, 1.76) * p + 31.7 + 0.9 * n;
        cell *= 2.17;
        a *= 0.70;
    }
    return s;
}
void seasons(inout vec3 c, inout float ocean, inout float lum, vec3 pl, vec2 uv, float ridge, float px) {
    vec3 t = pcTextureBSpline(uSeason, uv).rgb;
    vec2 half2 = HALF_MIN + HALF_SPAN * t.rg, far = abs((pl.y > 0.0 ? uYear.xy : uYear.zw) - (2.0 * t.b - 1.0) * SHIFT_MAX);
    far = min(far, 365.25 - far);
    // (Bare land and open water so long before or after that no noise reaches there: most of the globe, most of the year.)
    vec2 most = half2 - far;
    if (abs(pl.y) < 0.80 && most.x + ridge < -43.1 && most.y + 98.2 * smoothstep(-40.0, -12.0, half2.y) < -9.0) { lum = dot(c, vec3(0.2126, 0.7152, 0.0722)); return; }
    vec2 n = seasonNoise(pl.xz + pl.y * 0.37, px), more = most + vec2(52.0 * n.x + ridge, (55.0 * n.x + 80.0 * n.y) * smoothstep(-40.0, -12.0, half2.y)), k = smoothstep(vec2(-7.0, -9.0), vec2(7.0, 9.0), more) * uSeasonK;
    float top = max(c.r, max(c.g, c.b)), grey = 1.0 - smoothstep(0.28, 0.45, (top - min(c.r, min(c.g, c.b))) / max(top, 1e-3)), pale = smoothstep(0.16, 0.42, lum);
    // A forest keeps its snow under the crowns. (The shore's own blue is no forest.)
    float wood = (1.0 - smoothstep(0.035, 0.13, lum)) * (1.0 - 0.5 * smoothstep(0.0, 0.05, c.b - c.r));
    float gone = pale * grey * smoothstep(0.80, 0.86, pl.y) * (1.0 - smoothstep(146.0, 172.0, half2.x)) * uSeasonK;
    vec3 land = mix(c, vec3(0.115, 0.098, 0.048) * (0.45 + 1.3 * lum) * (1.0 + 0.9 * n.x), gone);
    land = mix(land, mix(vec3(0.75, 0.77, 0.80) * (0.78 + 0.30 * sqrt(max(lum, 0.0))), c * 0.70 + vec3(0.150, 0.160, 0.175), wood), k.x * (1.0 - pale * (1.0 - gone) * smoothstep(0.45, 0.6, lum)));
    vec3 sea = mix(c, vec3(0.013, 0.045, 0.175), smoothstep(0.055, 0.075, lum) * step(0.80, abs(pl.y)) * uSeasonK);
    float old = smoothstep(0.0, 75.0, more.y);
    sea = mix(sea, mix(vec3(0.42, 0.52, 0.62), vec3(0.74, 0.78, 0.83), old) * (1.0 + 0.30 * n.x), k.y * (0.80 + 0.20 * old) * (1.0 - 0.35 * smoothstep(0.08, 0.30, -n.y)));
    c = mix(land, sea, ocean);
    ocean *= 1.0 - k.y;
    lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
}
`;

const vertex = SURFACE_VERTEX;

const fragment = /* glsl */ `
#ifdef BUMP
#define GRAIN_OCTAVES 4
#define SEASON_OCTAVES 5
#else
#define GRAIN_OCTAVES 2
#define SEASON_OCTAVES 4
#endif
uniform sampler2D uDay;
uniform sampler2D uNight;
uniform sampler2D uDayPrev;     // the 512 px previews the maps sharpen in from
uniform sampler2D uNightPrev;
uniform vec2 uSharpen;          // (day, night): 0 the preview, 1 the slot's own map
uniform sampler2D uMask;
uniform sampler2D uClouds;

uniform vec3 uSunDirW;      // world, unit, toward the Sun
uniform vec3 uSunDirL;      // Earth-local (geometry frame)
uniform vec3 uPoleW;        // world direction of the geographic north pole
uniform float uSunE;        // sunlight scale (linear HDR)
uniform float uLightsGain;  // city lights gain (HDR, blooms)
uniform float uBumpScale;
uniform float uGlintGain;
uniform float uHazeE;       // in-scatter radiance scale (matches the atmosphere shell)

uniform float uMaskMode;    // 0 derived from day map, 1 roughness in .g (brc4k, or its grey 2k copy)
uniform float uBumpOn;      // 1 when uMask is brc4k (height in .r)
uniform float uCloudMode;
uniform float uCloudShift;
uniform float uAtmo;        // aerial perspective on/off (atmosphere layer)

uniform vec4 uEclipse;      // (on, moon radius ER, sun angular radius rad, _)
uniform vec3 uMoonPosW;
uniform float uMoonK;       // moonlight: the Moon's illuminated fraction x its sunlit share (lunar eclipses)

uniform vec4 uFoot;        // (dir.xyz world, on)
uniform vec3 uFootColor;
uniform float uFootK;       // dot threshold of the footprint edge (1/distance for the Moon, else 0)

uniform vec3 uSub[9];
uniform vec3 uSubCol[9];
uniform float uSubOn;

uniform float uFade;        // 1 - skyBlend

varying vec3 vPosL;
varying vec3 vPosW;
varying vec3 vNw;

${COMMON}
${SURFACE_FRAG}
${ATMO_MODEL}
${CLOUD_LOOKUP}
${SEASON_CHUNK}
${AURORA_CHUNK}
${MAP_FRAG}

// The flat map's twilight contours, from the Sun's altitude dot(n, sun) at each point (geocentric,
// unrefracted): sunrise and sunset (−0.833°, the upper limb on the refracted horizon) in gold, then
// civil (−6°), nautical (−12°) and astronomical (−18°) twilight in fading blue. About a pixel wide.
vec3 twilightLines(float mu) {
    float h = asin(clamp(mu, -1.0, 1.0)) * 57.2957795;
    float w = max(fwidth(h), 1e-4);
    float l0 = 1.0 - smoothstep(0.6, 1.4, abs(h + 0.833) / w);
    float l1 = 1.0 - smoothstep(0.5, 1.2, abs(h + 6.0) / w);
    float l2 = 1.0 - smoothstep(0.5, 1.2, abs(h + 12.0) / w);
    float l3 = 1.0 - smoothstep(0.5, 1.2, abs(h + 18.0) / w);
    return vec3(1.0, 0.70, 0.32) * (0.55 * l0) + vec3(0.42, 0.62, 1.0) * (0.34 * l1 + 0.24 * l2 + 0.16 * l3);
}

// Moonlight scale (linear HDR) on the face toward a full Moon. Physical moonlight is ~4e-6 of
// sunlight; this is perceptual, like the clearer-than-life haze. NIGHT_FLOOR: starlight and airglow.
const float MOON_E = 0.02;
const float NIGHT_FLOOR = 0.002;

// City lights at uv. Magnified, a 4-tap B-spline replaces bilinear (no squares or creases), on the
// 4096 and the 8192 map alike (the filter follows the bound map's own texel size). Below lod -1.5
// an Earth-fixed point field (2 x 2 cells per texel, one jittered point each, normalised so every
// cell keeps its energy) breaks the blobs into grain no finer than a pixel, and only once a cell
// spans several pixels; it is invented detail, so it is faint and gone by lod -1.5. Clipped cores
// (max channel near 1) get a pseudo-HDR boost so metropolis centres bloom harder than suburbs.
vec3 nightLights(vec2 uv, vec2 dx, vec2 dy) {
    vec2 nsz = vec2(textureSize(uNight, 0));
    vec2 ndx = dx * nsz, ndy = dy * nsz;
    float nLod = 0.5 * log2(max(max(dot(ndx, ndx), dot(ndy, ndy)), 1e-8));
    float pxc = 2.0 * sqrt(max(max(dot(ndx, ndx), dot(ndy, ndy)), 1e-12));   // a pixel, in grain cells
    vec3 raw = textureGrad(uNight, uv, dx, dy).rgb;
    if (nLod < 0.5) raw = mix(pcTextureBSpline(uNight, uv).rgb, raw, smoothstep(-0.5, 0.5, nLod));
    if (uSharpen.y < 1.0) raw = mix(textureGrad(uNightPrev, uv, dx, dy).rgb, raw, uSharpen.y);
    float maxc = max(raw.r, max(raw.g, raw.b));
    vec3 lights = pow(max(raw, vec3(0.0)), vec3(1.0, 1.1, 1.35)) * vec3(1.0, 0.85, 0.62) * uLightsGain;
    lights *= 1.0 + 1.5 * smoothstep(0.85, 1.0, maxc);
    float sig = max(pxc, 0.12);   // point radius in cells: never under a pixel
    float vis = (1.0 - smoothstep(-3.0, -1.5, nLod)) * (1.0 - smoothstep(0.3, 0.5, sig)) * step(2048.0, nsz.x);   // never on the preview
#ifndef FIRST_LOOK
    if (vis > 0.0) {
        vec2 st = vec2(fract(uv.x), uv.y) * nsz * 2.0;
        float wrapW = nsz.x * 2.0;
        vec2 cell = floor(st);
        float acc = 0.0;
        for (int j = -1; j <= 1; j++) {
            for (int i = -1; i <= 1; i++) {
                vec2 c = cell + vec2(float(i), float(j));
                vec2 cw = vec2(mod(c.x, wrapW), c.y);
                vec2 d = c + 0.15 + 0.7 * vec2(hash12(cw), hash12(cw + 17.31)) - st;
                acc += exp(-dot(d, d) / (2.0 * sig * sig));
            }
        }
        lights *= mix(1.0, min(acc / (2.0 * PI * sig * sig), 4.0), 0.5 * vis);
    }
#endif
    return lights;
}

// The day map at uv (rgb) and a grain for its land (a, zero mean). Magnified, bilinear sampling
// showed the JPEG's 8 px blocks as squares: the 4-tap B-spline, mixed with a softer mip, dissolves
// them, and value noise finer than a texel (never finer than a pixel) gives the eye the mottle the
// map lacks. Invented like the city lights' grain, so faint and gone by lod -1. The globe seen whole
// (lod > 0.5) pays only the plain fetch.
vec4 dayMap(vec2 uv) {
    vec2 sz = vec2(textureSize(uDay, 0));
    vec2 dx = dFdx(uv) * sz, dy = dFdy(uv) * sz;
    float px = sqrt(max(max(dot(dx, dx), dot(dy, dy)), 1e-12));   // a pixel, in texels
    float lod = log2(max(px, 1e-6));
    vec3 c = texture(uDay, uv).rgb;
    if (lod >= 0.5) return vec4(c, 0.0);
    float near = 1.0 - smoothstep(-2.5, -1.0, lod);
    c = mix(mix(pcTextureBSpline(uDay, uv).rgb, textureLod(uDay, uv, 1.5).rgb, 0.35 * near), c, smoothstep(-0.5, 0.5, lod));
    // Off the smeared polar rows, and never on the preview.
    near *= (1.0 - smoothstep(0.75, 0.9, abs(uv.y - 0.5) * 2.0)) * step(2048.0, sz.x);
    float g = 0.0;
#ifndef FIRST_LOOK
    if (near > 0.0) {
        vec2 p = vec2(fract(uv.x), uv.y) * sz * 0.7;
        float a = 0.36, cell = 0.7;   // amplitude; cells per texel
        for (int k = 0; k < GRAIN_OCTAVES; k++) {
            vec2 i = floor(p), f = p - i;
            f = f * f * (3.0 - 2.0 * f);
            float n = mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x),
                          mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x), f.y);
            g += a * (n - 0.5) * (1.0 - smoothstep(0.35, 0.6, px * cell));
            p = mat2(1.76, 1.27, -1.27, 1.76) * p + 17.3;   // turned, x 2.17
            a *= 0.6;
            cell *= 2.17;
        }
    }
#endif
    return vec4(c, g * near);
}

// The way down to the street and back up (camera/rig.js) leads through cloud: nearer than the globe can be zoomed
// (MIN_DIST) its maps have nothing left to show. The octaves pass one into the next with the height, so the puffs
// keep streaming outward however long one falls.
float puffs(vec2 q, float alt) {
    float L = -log2(max(alt, 1e-4)), f = fract(L), sum = 0.0, all = 0.0;
    for (int k = 0; k < 5; k++) {
        float o = floor(L) + float(k), w = sin(3.14159265 * (float(k) + 1.0 - f) / 6.0) * exp2(-0.45 * (float(k) - f));
        vec2 p = q * exp2(o) * 0.9 + o * vec2(17.3, 5.9), i = floor(p), s = p - i;
        s = s * s * (3.0 - 2.0 * s);
        sum += w * mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), s.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), s.x), s.y);
        all += w;
    }
    return sum / all;
}
vec3 throughCloud(vec3 col, vec2 uv, vec3 L, vec3 M, vec3 sunT, float mu, float nightW) {
    float alt = length(cameraPosition) - 1.0, dive = 1.0 - smoothstep(0.020, 0.074, alt);
    if (dive <= 0.0 || uMapK > 0.0) return col;
    vec3 up = normalize(cameraPosition), ex = normalize(cross(uPoleW, up) + vec3(1e-5, 0.0, 0.0)), ny = cross(up, ex);
    vec2 q = vec2(dot(vPosW, ex), dot(vPosW, ny)), side = vec2(dot(L, ex), dot(L, ny));
    float n = puffs(q, alt), toSun = puffs(q + side / max(length(side), 1e-3) * alt * 0.10, alt);
    float cover = smoothstep(0.0, 0.34, dive * 1.34 - 1.0 + smoothstep(0.22, 0.74, n));
    float lit = clamp(0.62 + 3.4 * (n - toSun), 0.18, 1.25), thick = smoothstep(0.30, 0.72, n);
    vec3 c = sunT * uSunE * (0.20 + 0.80 * smoothstep(-0.05, 0.5, mu)) * smoothstep(-0.10, 0.04, mu) * lit * 0.62;
    c += mix(vec3(0.34, 0.26, 0.44), vec3(0.42, 0.55, 0.80), smoothstep(-0.02, 0.2, mu)) * (mu > 0.0 ? 1.0 : exp(mu / 0.05)) * 0.16 * (0.6 + 0.6 * thick);
    c += vec3(0.42, 0.56, 1.0) * (0.010 + 0.055 * uMoonK * max(dot(up, M), 0.0)) * (0.45 + 0.9 * thick);
    // From below the town shines into it.
    c += textureLod(uNight, uv, 2.5).rgb * vec3(1.0, 0.66, 0.36) * nightW * 0.55 * (1.15 - 0.75 * thick);
    return mix(col, c, cover);
}

void main() {
    vec3 pl = normalize(vPosL);
    vec3 Ng = normalize(vNw);
    vec3 V = mapView(normalize(cameraPosition - vPosW), Ng);
    vec3 L = normalize(uSunDirW);
    float mu = dot(Ng, L);

    vec2 uvRaw = localDirToUv(pl);
    vec2 uv = seamlessUv(uvRaw);

    // Both day maps are the same image (day2k is day4k at half size), so they share
    // one colour and one derived-mask window.
    vec4 day = dayMap(uv);
    vec3 albedo = day.rgb;
    if (uSharpen.x < 1.0) albedo = mix(texture(uDayPrev, uv).rgb, albedo, uSharpen.x);
    vec4 maskTex = texture(uMask, uv);

    // --- ocean mask: roughness ~ 0 is water. Until the mask loads, blue-over-red water
    //     from the day map (window fitted against the mask). That stand-in runs on chroma,
    //     which lossy maps store at half resolution, so it misses small islands. ---
    float lum = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
    float derived = smoothstep(0.02, 0.10, albedo.b - albedo.r)
                  * (1.0 - smoothstep(0.25, 0.45, lum));   // bright = ice or cloud, not water
    float ocean = uMaskMode < 0.5 ? derived : 1.0 - smoothstep(0.25, 0.45, maskTex.g);
    albedo *= 1.0 + day.a * (1.0 - max(ocean, derived));
#ifndef FIRST_LOOK
    float plPx = length(fwidth(pl));
    if (uSeasonK > 0.0 && abs(pl.y) > 0.36) {
        float ridge = 0.0;
#ifdef BUMP
        // (Five days or so to a hundred metres; not at the shore, which the map outlines, and whose mean height is the sea's too.)
        if (uBumpOn > 0.5) {
            vec2 round = textureLod(uMask, uv, 4.5).rg;
            ridge = clamp((maskTex.r - round.r / max(round.g, 0.3)) * 250.0, -60.0, 60.0) * smoothstep(0.80, 0.99, textureLod(uMask, uv, 2.5).g);
        }
#endif
        seasons(albedo, ocean, lum, pl, uv, ridge, plPx);
    }
#endif

    float cloud = cloudAt(uClouds, uv);

    // --- tangent frame (world), robust at the poles -----------------------
    vec3 eW = cross(uPoleW, Ng);
    float eLen = length(eW);
    eW = eLen > 1e-5 ? eW / eLen : normalize(cross(vec3(1.0, 0.0, 0.0), Ng));
    vec3 nW = cross(Ng, eW);

    // --- bump (high tier): height = brc4k.r, central differences ----------
    vec3 N = Ng;
#ifdef BUMP
    if (uBumpOn > 0.5) {
        vec2 texel = 1.0 / vec2(textureSize(uMask, 0));
        vec4 sE = texture(uMask, uv + vec2(texel.x, 0.0));
        vec4 sW = texture(uMask, uv - vec2(texel.x, 0.0));
        vec4 sN = texture(uMask, uv + vec2(0.0, texel.y));
        vec4 sS = texture(uMask, uv - vec2(0.0, texel.y));
        vec2 grad = vec2(sE.r - sW.r, sN.r - sS.r);
        // Water is flat, and the height map outlines every coast with a one-texel
        // ridge: keep relief to land interiors (roughness .g ~ 1 on land, ~ 0 on water).
        float land = smoothstep(0.25, 0.45, min(min(sE.g, sW.g), min(sN.g, sS.g)));
        // The polar rows of the height map are smeared JPEG noise: fade relief out above ~70 deg.
        float polar = 1.0 - smoothstep(0.93, 0.985, abs(pl.y));
        grad *= land * polar / max(1.0, length(grad) * 5.0);   // clamp outliers to |grad| <= 0.2
        N = normalize(Ng - uBumpScale * (1.0 - 0.3 * smoothstep(0.35, 0.65, lum)) * (grad.x * eW + grad.y * nW));
    }
#endif

    // --- Sun visibility (Moon's shadow during a solar eclipse) -----------
    float sunVis = 1.0;
    if (uEclipse.x > 0.5) {
        vec3 m = uMoonPosW - vPosW;
        float dm = length(m);
        sunVis = discVisible(uEclipse.z, asin(clamp(uEclipse.y / dm, 0.0, 1.0)), angleBetween(m / dm, L));
    }

    // --- cloud shadow (high tier): sample the cloud layer toward the Sun ---
    float csh = 0.0;
#ifdef CLOUD_SHADOWS
    {
        vec3 Ls = normalize(uSunDirL);
        float c = max(dot(Ls, pl), 0.2);
        vec3 ps = normalize(pl + (Ls - pl * dot(Ls, pl)) * (0.006 / c));
        vec2 duv = localDirToUv(ps) - uvRaw;
        duv.x -= floor(duv.x + 0.5);            // keep the offset continuous across the dateline
        float c0 = cloudAt(uClouds, uv + duv);
#ifdef CLOUD_SHADOW_SOFT
        // Max tier: four more taps 1.5 texels around it soften the shadow's edge (5 taps).
        vec2 px = 1.5 / vec2(textureSize(uClouds, 0));
        float ring = cloudAt(uClouds, uv + duv + vec2(px.x, 0.0)) + cloudAt(uClouds, uv + duv - vec2(px.x, 0.0))
                   + cloudAt(uClouds, uv + duv + vec2(0.0, px.y)) + cloudAt(uClouds, uv + duv - vec2(0.0, px.y));
        c0 = 0.5 * c0 + 0.125 * ring;
#endif
        csh = c0 * smoothstep(-0.05, 0.1, mu);
    }
#endif

    // --- direct sunlight, reddened by its real path length at low Sun ----
    vec3 sunT = atmSunTint(0.0, mu);
    float NoL = max(dot(N, L), 0.0);
    vec3 col = albedo * sunT * NoL * uSunE * sunVis * (1.0 - 0.55 * csh);

    // --- skylight: a little blue fill by day, a violet afterglow past sunset ---
    float sky = mu > 0.0 ? 1.0 : exp(mu / 0.03);
    col += albedo * mix(vec3(0.45, 0.32, 0.50), vec3(0.30, 0.45, 0.75), smoothstep(-0.02, 0.2, mu)) * sky * 0.035 * sunVis;

    // --- night: moonlight on the hemisphere facing the Moon (by its phase; dimmed in a lunar
    //     eclipse) over a faint starlight floor. Cool and desaturated, ice compressed, so
    //     snowfields do not glow as hard-edged ghosts in polar night -----------------------
    vec3 M = normalize(uMoonPosW - vPosW);
    float NoM = max(dot(N, M), 0.0);
    col += mix(vec3(lum), albedo, 0.35) / (1.0 + 2.5 * lum) * vec3(0.55, 0.75, 1.3) * (NIGHT_FLOOR + MOON_E * uMoonK * NoM);

    // --- ocean sun glint (GGX): a hot core inside a broad wind-roughened sheen ---
    vec3 hv = L + V;
    vec3 H = hv * inversesqrt(max(dot(hv, hv), 1e-12));   // normalize(), finite even when V == -L
    float NoLg = max(dot(Ng, L), 0.0);
    float NoV = max(dot(Ng, V), 1e-3);
    float NoH = max(dot(Ng, H), 0.0);
    float VoH = max(dot(V, H), 0.0);
    const float A_CORE = 0.045;
    const float A_SHEEN = 0.20;
    if (ocean * NoLg > 0.0) {
        float spec = 3.2 * D_GGX(NoH, A_CORE) * V_SmithFast(NoV, NoLg, A_CORE)
                   + 6.5 * D_GGX(NoH, A_SHEEN) * V_SmithFast(NoV, NoLg, A_SHEEN);
        float glint = min(spec * F_Schlick(0.02, VoH) * NoLg * uSunE * uGlintGain, 6.0);
        // Seen straight down everywhere, the map would blaze one glint at the subsolar point: keep a hint.
        glint *= 1.0 - 0.85 * uMapK;
        col += sunT * ocean * (1.0 - cloud) * (1.0 - csh) * sunVis * glint;
    }

    // --- city lights, night side only, dimmed under clouds (HDR: they bloom). A per-cell jitter
    //     (±0.015 in mu, ~20 km cells) switches them on progressively across the terminator ---
    float jn = (hash12(floor(vec2(fract(uv.x), uv.y) * vec2(2048.0, 1024.0))) - 0.5) * 0.03;
    // They answer to the daylight that is left, in powers of ten: a thousand lux at 1 (none lit), a few at 0. A high Sun
    // stands above that, and an eclipse takes (what is left of its face)^1.4: no lamp shows before the last hundredths.
    float dusk = (mu - jn + 0.12) / 0.15;
    if (dusk > 1.0) dusk = 1.0 + 0.68 * (1.0 - exp(-4.0 * max(mu - jn - 0.03, 0.0)));
    float nightW = 1.0 - smoothstep(0.0, 1.0, dusk + 0.217 * log(max(sunVis, 1e-5)));
    vec2 nightX = dFdx(uv), nightY = dFdy(uv);
    if (nightW > 0.0) col += nightLights(uv, nightX, nightY) * nightW * (1.0 - 0.8 * cloud);

#ifdef MOON_GLINT
    // --- moonglint: the Moon's silver path on dark water (sheen lobe plus a soft core) ---
    if (uMoonK * ocean * nightW > 0.0) {
        vec3 hm = M + V;
        vec3 Hm = hm * inversesqrt(max(dot(hm, hm), 1e-12));
        float NoLm = max(dot(Ng, M), 0.0);
        float NoHm = max(dot(Ng, Hm), 0.0);
        float specM = 0.8 * D_GGX(NoHm, 0.09) * V_SmithFast(NoV, NoLm, 0.09)
                    + 6.5 * D_GGX(NoHm, A_SHEEN) * V_SmithFast(NoV, NoLm, A_SHEEN);
        float mg = specM * F_Schlick(0.02, max(dot(V, Hm), 0.0)) * NoLm, mx = mg / (0.5 * NoV);
        // (Toward the limb both lobes and the mirror grow without end: there the sea would outshine sunlit snow.)
        mx *= mx;
        mg *= inversesqrt(max(sqrt(max(1.0 + mx * mx, 1.0)), 1.0));
        col += vec3(0.75, 0.85, 1.05) * (mg * uMoonK * 0.6 * ocean * nightW * (1.0 - cloud));
    }
#endif

    // --- aerial perspective: extinction + in-scatter, clearer than life at the centre (it is a view
    //     through the air from space, so it fades out as the globe unrolls into the map) ---
    if (uAtmo > 0.5 && uMapK < 1.0) {
        float edge = 1.0 - NoV;
        vec3 Tv, Si;
        atmAerial(Ng, V, L, mix(0.15, 1.0, edge * edge * edge), uHazeE, Tv, Si);
        vec3 hazed = col * Tv + Si * sunVis + vec3(0.010, 0.016, 0.032) * edge * edge * edge * edge;   // keep the night limb's shape
        col = mix(hazed, col, uMapK);
    }

    // --- aurora: the modelled oval seen from above (shaders/aurora.glsl.js), over the haze ---
    col += auroraFace(Ng, V, L);

#ifndef FIRST_LOOK
    // --- visibility footprint of the selected body: a crisp horizon line
    //     (pixel-stable) with a tint that glows just inside it and fades inward ---
    if (uFoot.w > 0.5) {
        float k = dot(Ng, uFoot.xyz) - uFootK;
        float w = max(fwidth(k), 1e-6);
        float edgeK = max(exp(-k * k / 0.00002), exp(-k * k / (2.25 * w * w)));
        float inside = smoothstep(-w, w, k);
        col += uFootColor * (inside * (0.018 + 0.09 * exp(-max(k, 0.0) / 0.07)) + 0.5 * edgeK);
    }
#endif

    // --- sub-point dots: about 4 px when far, about 50 km when close ---
    if (uSubOn > 0.5) {
        float pa = max(length(fwidth(Ng)), 1e-6);   // radians per pixel on the surface
        float r = max(0.008, 3.5 * pa);
        for (int i = 0; i < 9; i++) {
            float th = angleBetween(Ng, uSub[i]);
            float dotK = 1.0 - smoothstep(r - 1.5 * pa, r, th);
            float halo = exp(-th * th / (r * r * 6.0)) * 0.25;
            col += uSubCol[i] * (dotK * 2.0 + halo);
        }
    }

#ifndef FIRST_LOOK
    col = throughCloud(col, uv, L, M, sunT, mu, nightW);
#endif

    // --- the map's twilight contours (sunset, civil, nautical, astronomical) ---
    if (uMapK > 0.0) col += twilightLines(mu) * uMapK;

    col *= uFade;
    // After every derivative above (none are defined once lanes are discarded).
    if (mapClipped()) discard;
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

/** Earth surface ShaderMaterial sources. */
export const EARTH_SHADER = { vertex, fragment };
export { vertex, fragment };
