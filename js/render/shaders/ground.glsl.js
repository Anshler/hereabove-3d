/**
 * GLSL for the sky-view ground and atmosphere (G5, SPEC E.5): the ground hemisphere with horizon
 * haze, and the patches applied to three's Preetham Sky.js material — a twilight/night model for
 * the sky Preetham cannot draw once the Sun is below the horizon, crossfade and eclipse dimming.
 * Every fragment shader ends with the tonemapping/colorspace includes (SPEC R6). smoothstep() always
 * takes edge0 < edge1 (reversed edges are undefined in GLSL, MSL and SPIR-V): falling ramps use
 * smoothFall (SMOOTH_FALL_CHUNK).
 */
import { INFINITY_VERT_CHUNK, SMOOTH_FALL_CHUNK } from './sky.glsl.js';
import { FINITE_CHUNK } from './common.glsl.js';
// The night sky's own light (moonlit sky, city light dome, airglow): see skyglow.glsl.js.
import { SKYGLOW_CHUNK } from './skyglow.glsl.js';
import { FOG_LIGHT_CHUNK } from './fog.glsl.js';

/**
 * Azimuthal shape of totality's horizon ring (ground.js, astro/totality.js umbraHorizonGlow):
 * f = level · (1 + h1·d̂ + a2·(2(d2·d̂)² − 1)) for the horizontal direction d̂ = dH / dl, at least
 * 15 % of the level. uEclH1 = (h1, level), uEclH2 = (d2, a2).
 */
export const ECLIPSE_RING_CHUNK = /* glsl */`
uniform vec4 uEclH1;
uniform vec4 uEclH2;
float eclipseRing(vec3 dH, float dl) {
    float f = 1.0;
    if (dl > 1e-5) {
        vec3 dn = dH / dl;
        float c2 = dot(dn, uEclH2.xyz);
        f += dot(dn, uEclH1.xyz) + uEclH2.w * (2.0 * c2 * c2 - 1.0);
    }
    return max(f, 0.15) * uEclH1.w;
}
`;

/**
 * Twilight and night sky, added to Preetham's output. Inputs come from Sky.js (`up`,
 * `vSunDirection`) plus `uSunAltDeg` and `uEclFloor`. Models: the sunward horizon glow
 * (yellow → orange → red as the Sun sinks), the deep blue twilight dome, Earth's shadow and the
 * pink Belt of Venus on the anti-solar side, faint airglow toward the horizon at night, and the
 * 360° sunset ring seen during totality.
 * @type {string}
 */
export const TWILIGHT_CHUNK = /* glsl */`
uniform float uSunAltDeg;
uniform float uEclFloor;
uniform float uLowSun;
uniform float uDip;         // how far below eye level the horizon lies (sine)
${SMOOTH_FALL_CHUNK}
${ECLIPSE_RING_CHUNK}
${SKYGLOW_CHUNK}
vec3 twilightSky(vec3 dir) {
    float h = dot(dir, up);
    // Every argument below is clamped to its function's domain. Two unit vectors' dot can land an
    // ulp outside [-1, 1]; pow() of the resulting tiny negative base is NaN on ANGLE/D3D11 and
    // Metal, NaN × 0 is still NaN, and bloom then smears one NaN pixel into a black rectangle.
    float hp = clamp(h, 0.0, 1.0);
    float altDeg = degrees(asin(hp));
    float s = -uSunAltDeg;
    vec3 sunH = vSunDirection - up * dot(vSunDirection, up);
    float sl = length(sunH);
    vec3 dH = dir - up * h;
    float dl = length(dH);
    float cAz = (sl > 1e-5 && dl > 1e-5) ? clamp(dot(dH / dl, sunH / sl), -1.0, 1.0) : 0.0;
    float sunward = clamp(0.5 + 0.5 * cAz, 0.0, 1.0);
    // (e-folding 4.2° of depression: civil twilight's blue hour stays blue, where 3.2° left the sky
    // navy by −3°.)
    float k = smoothFall(4.0, -1.0, uSunAltDeg) * exp(-pow(max(s, 0.0) / 7.0, 1.5));
    // Deep blue twilight dome, a little brighter on the Sun's side and toward the horizon.
    vec3 col = vec3(0.066, 0.128, 0.315) * (0.55 + 0.45 * sunward) * (1.0 - 0.35 * hp) * k;
    // Where the Sun went down the light lies in bands: ember and gold low down, rose and then violet above.
    // They sink, narrow and redden with it, and outlast the blue.
    float kg = smoothFall(4.0, -1.0, uSunAltDeg) * exp(-max(s, 0.0) / 5.6) * (1.0 - smoothstep(11.0, 17.0, s));
    float glowAz = pow(max(sunward, 0.0), mix(2.2, 5.0, smoothstep(0.0, 10.0, s))), sink = smoothstep(0.0, 9.0, s);
    vec3 ember = mix(vec3(1.0, 0.42, 0.11), vec3(1.0, 0.25, 0.04), smoothstep(-1.0, 7.0, s)) * exp(-hp / mix(0.085, 0.050, sink));
    vec3 gold = mix(vec3(0.86, 0.52, 0.19), vec3(0.78, 0.38, 0.10), smoothstep(0.0, 7.0, s)) * exp(-hp / mix(0.20, 0.12, sink));
    // (Down there the way through the air has taken the blue.)
    col = col * mix(vec3(1.0), vec3(0.95, 0.62, 0.30), glowAz * exp(-hp / 0.10)) + (ember * 1.35 + gold * 0.95) * glowAz * kg;
    // The purple light: high dust still in the Sun reddens the blue above the glow into rose and violet.
    float rose = smoothstep(-1.5, 2.0, s) * (1.0 - smoothstep(5.0, 8.0, s)), rh = (hp - mix(0.28, 0.21, sink)) / 0.11, vh = (hp - mix(0.48, 0.36, sink)) / 0.17, th = (hp - mix(0.145, 0.105, sink)) / 0.05;
    col += (vec3(0.58, 0.16, 0.30) * exp(-rh * rh) * 0.62 + vec3(0.25, 0.10, 0.40) * exp(-vh * vh) * 0.46) * (0.18 + 0.82 * sunward * sunward) * rose * kg;
    // … and between the gold and the rose a breath of clear green-blue, where the first planet stands.
    if (kg > 0.0) col += vec3(0.02, 0.27, 0.24) * exp(-th * th) * glowAz * smoothstep(0.0, 3.0, s) * kg;
    // Earth's shadow rising in the anti-solar sky, the Belt of Venus just above it.
    float anti = pow(max(1.0 - sunward, 0.0), 1.5);
    float edge = 1.0 + 1.1 * clamp(s, 0.0, 9.0);
    float season = smoothstep(-1.5, 1.0, s) * (1.0 - smoothstep(5.0, 10.0, s));
    float zb = (altDeg - edge - 5.0) / 4.5;
    float belt = exp(-zb * zb) * season;
    float shade = (1.0 - smoothstep(edge - 1.0, edge + 2.0, altDeg)) * season;
    col += vec3(0.85, 0.48, 0.58) * belt * anti * 0.22 * exp(-max(s, 0.0) / 4.0);
    col *= 1.0 - 0.5 * shade * anti;
    // Night: natural sky floor plus airglow brightening toward the horizon (van Rhijn).
    float night = smoothFall(-8.0, -16.0, uSunAltDeg);
    // (ACES' toe crushes these levels about 6x, so the horizon band needs this much to read
    // against the dark ground.)
    col += skyglowNight(hp) * night;
    // The moonlit sky and the light dome of nearby cities (skyglow.glsl.js), there all along: seen once the twilight has sunk
    // below them, so that it never grows light again after sunset.
    vec3 glow = skyglowSky(dir, smoothFall(1.0, -4.0, uSunAltDeg));
    col = sqrt(max(col * col + glow * glow, 0.0));
    // The darkest sky's own light, deep blue-black (~11, 16, 31 in sRGB): even a moonless sky is
    // plainly lighter than the land against it. A soft maximum, so it neither greys a city's or the
    // Moon's sky nor makes the sky brighten again as twilight ends.
    vec3 dark = vec3(0.0070, 0.0115, 0.0260) * smoothFall(-4.0, -10.0, uSunAltDeg);
    col = sqrt(max(col * col + dark * dark, 0.0));
    // Solar eclipse: totality's deep-blue sky fades in as the daylight goes (uEclFloor, set by
    // ground.js together with uDayGain so their sum falls steadily to the totality level instead
    // of dipping to black around 2nd/3rd contact): indigo at the zenith, paler toward the horizon.
    // In totality every horizon glows like a sunset, lit from outside the umbra: a yellow-orange
    // band shading to rose, brightest toward the umbra's nearest edge (eclipseRing).
    float tot = clamp(uEclFloor * uDisplay, 0.0, 1.0);
    col += mix(vec3(0.012, 0.017, 0.050), vec3(0.035, 0.042, 0.080), exp(-altDeg / 25.0)) * uEclFloor;
    if (tot > 0.0) {
        float band = exp(-altDeg / 4.0);
        vec3 ring = mix(vec3(0.62, 0.20, 0.26), vec3(1.0, 0.46, 0.12), band) * (0.34 * band + 0.035 * exp(-altDeg / 14.0));
        col += ring * eclipseRing(dH, dl) * tot;
    }
    return col * smoothstep(-0.03, 0.0, h + uDip);
}
// The clear sky's colours by the hour. Preetham's model has no ozone and no light scattered twice, and
// without them the day has no depth and a low Sun's sky is grey and beige: cobalt overhead by day over pale
// cyan; teal over peach toward a low Sun, blue over rose across from it. At four sines of the altitude.
vec3 skyRamp(vec3 a, vec3 b, vec3 c, vec3 e, float h) {
    return mix(mix(mix(a, b, smoothstep(0.0, 0.11, h)), c, smoothstep(0.05, 0.40, h)), e, smoothstep(0.26, 0.98, h));
}
uniform float uHumid;      // haze of the real air, 0…1
uniform float uDawn;       // 0 evening … 1 morning
uniform float uCold;       // how much of a winter's sky it is (ground.js)
uniform float uThin;       // how much of the air lies below the place: 0 at the sea, 0.37 at 3700 m
// Over snow the sky is steel and pale cyan, whatever the hour, and a low Sun lights it without warming it.
vec3 coldSky(float h, float w, float high, float low) {
    vec3 day = skyRamp(vec3(1.26, 1.60, 1.76), vec3(0.80, 1.24, 1.52), vec3(0.30, 0.66, 1.02), vec3(0.085, 0.25, 0.50), max(h - 0.03, 0.0));
    vec3 late = mix(skyRamp(vec3(0.50, 0.72, 0.96), vec3(0.42, 0.68, 0.94), vec3(0.20, 0.45, 0.74), vec3(0.06, 0.19, 0.42), h),
        skyRamp(vec3(1.42, 1.30, 1.08), vec3(1.02, 1.20, 1.22), vec3(0.36, 0.68, 0.90), vec3(0.075, 0.23, 0.46), h), w);
    return mix(late, day, high) * mix(1.0, 0.42, low);
}
vec3 goldenHour(vec3 c, vec3 dir) {
    float h = clamp(dot(dir, up), 0.0, 1.0), cs = clamp(dot(dir, vSunDirection), -1.0, 1.0);
    vec3 dH = dir - up * h, sH = vSunDirection - up * dot(vSunDirection, up);
    float cAz = clamp(dot(dH, sH) / max(length(dH) * length(sH), 1e-5), -1.0, 1.0), w = clamp(0.5 + 0.5 * cAz, 0.0, 1.0);
    w = w * w * (3.0 - 2.0 * w) * (1.0 - 0.45 * h);
    float high = smoothstep(6.0, 30.0, uSunAltDeg), low = 1.0 - smoothstep(-1.0, 6.0, uSunAltDeg);
    float haze = uHumid * exp(-h / 0.30);
    // Milk with a little cream in it at the horizon, azure over the roofs, cobalt overhead; deepest a quarter turn from the Sun.
    // (The milk stands a few degrees high: the far land takes its air from the sky just over the horizon, skyAt().)
    vec3 day = skyRamp(vec3(1.58, 1.82, 1.98), vec3(0.88, 1.46, 2.04), vec3(0.27, 0.74, 1.76), vec3(0.055, 0.25, 0.98), max(h - 0.035 + 0.08 * uThin, 0.0));
    day *= mix(vec3(0.80, 0.87, 0.95), vec3(1.06), cs * cs);
    day = mix(day, vec3(1.50, 1.76, 1.92), 0.55 * haze);
    vec3 r = day;
    if (high < 1.0) {
        // Band over band: molten gold, apricot, a breath of rose, then a clear turquoise under the blue; across from the Sun rose and lilac.
        vec3 gold = mix(skyRamp(vec3(0.98, 0.66, 0.76), vec3(0.80, 0.68, 0.94), vec3(0.32, 0.60, 1.04), vec3(0.10, 0.33, 0.86), h),
            skyRamp(vec3(2.00, 0.94, 0.32), vec3(1.72, 1.02, 0.56), vec3(0.58, 0.92, 0.98), vec3(0.11, 0.37, 0.86), h), w);
        vec3 set = mix(skyRamp(vec3(0.42, 0.26, 0.46), vec3(0.58, 0.34, 0.50), vec3(0.24, 0.28, 0.56), vec3(0.06, 0.15, 0.44), h),
            skyRamp(vec3(1.16, 0.36, 0.09), vec3(0.98, 0.45, 0.22), vec3(0.36, 0.36, 0.50), vec3(0.07, 0.17, 0.44), h), w);
        // Morning is no evening run backward: the night has washed the dust out of the air.
        vec3 clean = vec3(0.90, 1.05, 1.34);
        gold *= mix(vec3(1.0), clean, 0.60 * uDawn * w); set *= mix(vec3(1.0), clean, 0.75 * uDawn * w);
        float rose = (h - 0.20) / 0.085;
        rose = exp(-rose * rose) * (0.35 + 0.65 * w) * (1.0 - smoothstep(7.0, 13.0, uSunAltDeg));
        gold += vec3(0.26, -0.05, 0.10) * rose; set += vec3(0.24, -0.02, 0.12) * rose;
        r = mix(mix(gold, day, high), set, low) * (1.0 - 0.60 * high * (1.0 - high) * w);
    }
    // Less air above: a darker, deeper blue.
    r *= 1.0 - uThin * vec3(1.05, 0.98, 0.72) * smoothstep(0.02, 0.45, h);
    if (uCold > 0.0) r = mix(r, coldSky(h, w, high, low), uCold * 0.92);
    // The glare round the Sun, in what is left of its light.
    float g1 = 0.4816 / pow(max(1.5184 - 1.44 * cs, 1e-3), 1.5), g2 = 0.1536 / pow(max(1.8464 - 1.84 * cs, 1e-3), 1.5);
    // (White only while the Sun stands high: low down it is molten, and its own glow is the glare: render/bodies.js.)
    r += mix(uSunTint * mix(vec3(0.86, 0.60, 0.30), vec3(1.0), smoothstep(8.0, 16.0, uSunAltDeg)), vec3(0.94, 1.0, 1.04), uCold * 0.7) * (0.050 * g1 + 0.014 * g2) * (mix(0.32, 1.0, max(smoothstep(12.0, 38.0, uSunAltDeg), uCold)) + haze) * (1.0 - 0.74 * uCold);
    return mix(r, c, 0.12 * (1.0 - uCold)) * smoothstep(-4.0, 2.5, uSunAltDeg);
}
// Day grade: a little more chroma, which ACES' shoulder takes back. 0 below a 4° Sun, and only on daylight,
// never on twilightSky's totality.
vec3 skyGrade(vec3 c) {
    float dk = smoothstep(4.0, 16.0, uSunAltDeg);
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    return max(mix(vec3(l), c, 1.0 + 0.14 * dk), 0.0);
}
// Soft highlight knee (asymptote ~0.88): Preetham's Mie column under the Sun would otherwise sit
// above the bloom threshold and bloom into a white slab; only the Sun billboard should bloom.
// With the Sun low (uLowSun → 1, ground.js) it starts at 0.25 and levels off at 0.40: the
// aureole of a low Sun sat in ACES' shoulder, where every hue turns cream, so the sunset sky
// read beige and the extincted disc in front of it washed out with it.
vec3 skyKnee(vec3 c) {
    float k0 = mix(0.6, 0.25, uLowSun), kr = mix(0.28, 0.15, uLowSun);
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    return l > k0 ? c * ((k0 + (l - k0) / (1.0 + (l - k0) / kr)) / l) : c;
}
`;

/**
 * Text patches applied to Sky.SkyShader.fragmentShader (r170). Each [search, replace]; every
 * search string must occur in the vendored shader (ground.js counts them, and a unit test checks
 * them against vendor/three), so a three.js upgrade cannot silently drop one.
 */
export const SKY_PATCHES = [
    ['uniform vec3 up;', `uniform vec3 up;
uniform vec3 uSunTint;
uniform float uFloor;
uniform float uDayGain;
uniform float uFade;
uniform float uDisplay;
${FINITE_CHUNK}
${TWILIGHT_CHUNK}`],
    // Domain guards: dot() of two unit vectors can exceed 1 by an ulp (acos → NaN), and pow() of
    // a negative base is undefined (NaN on Metal; D3D only survives integer exponents).
    ['float zenithAngle = acos( max( 0.0, dot( up, direction ) ) );',
        'float zenithAngle = acos( clamp( dot( up, direction ), 0.0, 1.0 ) );'],
    ['return THREE_OVER_SIXTEENPI * ( 1.0 + pow( cosTheta, 2.0 ) );',
        'return THREE_OVER_SIXTEENPI * ( 1.0 + cosTheta * cosTheta );'],
    // A low Sun's aureole is lit by sunlight that crossed as much air as the disc's: tint the Mie
    // lobe with the Sun's extinction colour (uSunTint, 1 by day; ground.js), so the sky around
    // the disc turns orange with it instead of staying cream.
    ['vec3 betaMTheta = vBetaM * mPhase;', 'vec3 betaMTheta = vBetaM * mPhase * uSunTint;'],
    ['clamp( pow( 1.0 - dot( up, vSunDirection ), 5.0 ), 0.0, 1.0 )',
        'clamp( pow( max( 1.0 - dot( up, vSunDirection ), 0.0 ), 5.0 ), 0.0, 1.0 )'],
    // Preetham's constant "night floor" turns a dark sky grey once the Sun has set.
    ['vec3 L0 = vec3( 0.1 ) * Fex;', 'vec3 L0 = vec3( 0.1 ) * Fex * uFloor;'],
    // Our own HDR Sun billboard draws the disc (with extinction and a pixel minimum).
    ['L0 += ( vSunE * 19000.0 * Fex ) * sundisk;', 'L0 += ( vSunE * 19000.0 * Fex ) * sundisk * 0.0;'],
    ['vec3( 0.0, 0.0003, 0.00075 );', 'vec3( 0.0, 0.0003, 0.00075 ) * uFloor;'],
    ['gl_FragColor = vec4( retColor, 1.0 );',
        'gl_FragColor = vec4( pcFinite( skyKnee( ( skyGrade( goldenHour( retColor, direction ) ) * uDayGain + twilightSky( direction ) * mix( vec3( 1.0 ), vec3( 0.52, 0.86, 1.06 ), uCold ) ) * uDisplay ) * uFade ), 1.0 );'],
];

/** Ground hemisphere at infinity (inverted sphere), with the horizon haze, in one draw. */
export const GROUND_VERT = /* glsl */`
varying vec3 vDir;
${INFINITY_VERT_CHUNK}
void main() {
    vDir = normalize(mat3(modelMatrix) * position);
    gl_Position = infinityClip(vDir) * vec4(1.0, 1.0, 0.0, 1.0);       // (its mist lies before the Moon, whose depth else cut a hole into it)
}
`;

/**
 * The plain ground's profile (geo/horizon.js), uploaded by ground.js as an N×1 RGBA float texture:
 * b = sea fraction, a = far ridge (Mars), degrees.
 * Sample i sits at azimuth i·360°/N; between samples the profile is linear — the same interpolation
 * as horizonAltDeg in JS, so the drawn ridge and every JS horizon test agree.
 * @type {string}
 */
export const LANDSCAPE_CHUNK = /* glsl */`
uniform highp sampler2D uHorizon;
vec4 horizonAt(float azDeg) {
    int n = textureSize(uHorizon, 0).x;
    float fn = float(n);
    float x = azDeg / 360.0 * fn;
    x -= floor(x / fn) * fn;
    float i0 = floor(x);
    int a = min(int(i0), n - 1);
    int b = a + 1 >= n ? 0 : a + 1;
    return mix(texelFetch(uHorizon, ivec2(a, 0), 0), texelFetch(uHorizon, ivec2(b, 0), 0), x - i0);
}
`;

/**
 * Sea sectors (LANDSCAPE_DETAIL): Fresnel (Schlick, water F0 = 0.02) between the light scattered up
 * from the water and the sky in the mirrored direction — stood in for by the horizon haze, darkening
 * toward the zenith — plus (LANDSCAPE_GLINT) the analytic glitter path under the Sun and the Moon:
 * Cox & Munk's wind-roughened sea, facets tilted to mirror the source s into the eye along −d
 * (normal n = normalize(s − d)) with Gaussian slopes of variance SEA_S2. The path is a vertically
 * elongated lobe under the source that widens toward the viewer. Illustrative: one calm wind speed.
 * @type {string}
 */
export const SEA_CHUNK = /* glsl */`
const float SEA_S2 = 0.02;
float glint(vec3 d, vec3 s) {
    vec3 hv = s - d;
    float l = length(hv);
    if (l < 1e-4) return 0.0;
    vec3 n = hv / l;
    float c = clamp(dot(n, uUp), 0.05, 1.0);
    float c2 = c * c;
    float t2 = (1.0 - c2) / c2;
    float mu = clamp(-dot(d, uUp), 0.02, 1.0);
    float ci = clamp(dot(s, n), 0.0, 1.0);
    float F = 0.02 + 0.98 * pow(max(1.0 - ci, 0.0), 5.0);
    return F * exp(-t2 / SEA_S2) / (12.566371 * SEA_S2 * c2 * c2 * mu);
}
vec3 seaColor(vec3 d, float h, vec3 hazeH, vec3 groundCol) {
    float mu = clamp(-h, 0.0, 1.0);
    float F = 0.02 + 0.98 * pow(max(1.0 - mu, 0.0), 5.0);
    vec3 skyR = hazeH * mix(1.0, 0.35, smoothstep(0.0, 0.5, mu));
    vec3 c = mix(groundCol * vec3(0.10, 0.17, 0.22), skyR, F);
#ifdef LANDSCAPE_GLINT
    c += uSunGlint * glint(d, uSunDir) + uMoonGlint * glint(d, uMoonDir);
#endif
    return c;
}
`;

/**
 * The light on the land at a place and time, shared by the plain ground and the real surroundings
 * (scenery.glsl.js) so both meet the same horizon. landLight(d, h) (d: view direction, h: its sine of
 * altitude) sets the globals: the lit bare ground, the haze above the horizon, the haze the far
 * ground dissolves into (hazeH), and the day and twilight factors. Needs SMOOTH_FALL, ECLIPSE_RING
 * and SKYGLOW chunks.
 * @type {string}
 */
export const LAND_LIGHT_CHUNK = /* glsl */`
uniform vec3 uUp;
uniform vec3 uNorth;
uniform vec3 uEast;
uniform vec3 uSunDir;     // the Sun as drawn (refracted)
uniform float uSunAltDeg;
uniform float uCover;     // groundCover(skyBlend) in ground.js: 0 in orbit view, 1 in sky view
uniform float uDisplay;
uniform float uDayGain;
uniform float uEclFloor;
uniform float uMoonLight; // moonlight on the land, 0…1 (display-referred)
uniform samplerCube uSky; // the sky as drawn, clouds included (ground.js light probe), times uDisplay
uniform float uProbe;     // 1 when uSky is there
uniform vec3 uMist;       // the mist's density at the ground (1/m) and depth (m); the clear air's haze (1/m)
uniform vec3 uMistCol;    // a little light of the mist's own (town glow, the hour)
uniform vec3 uMistTint;   // the winter's mist is blue
uniform vec3 uMistKey;    // the Sun's or the Moon's beam in it
uniform float uBeams;     // 1 while render/air.js adds that beam, past the shadows, and the lamps' light in the mist
uniform vec3 uKeyW;       // … and where that comes from
uniform float uEyeM;
uniform vec4 uFlash;      // lightning, in the frames it lights (render/storm.js): the light in the cloud; how closely it keeps to its place
uniform vec3 uFlashW;     // … and where that is
${FOG_LIGHT_CHUNK}#ifdef MARS
// Standing on Mars (render/mars-sky.js): rust-brown land under a butterscotch haze, a blue glow
// toward a low Sun, a browner twilight (illustrative, tuned to rover imagery).
const vec3 G_DAY = vec3(0.50, 0.29, 0.16);
const vec3 G_TWI = vec3(0.050, 0.038, 0.032);
const vec3 H_NIGHT = vec3(0.05, 0.04, 0.035);
const vec3 H_DAY = vec3(0.86, 0.62, 0.40);
const vec3 H_SUNSET = vec3(0.50, 0.66, 1.0);
const vec3 H_TWI = vec3(0.050, 0.060, 0.090);
#else
const vec3 G_DAY = vec3(0.36, 0.35, 0.29);
const vec3 G_TWI = vec3(0.038, 0.045, 0.061);
const vec3 H_NIGHT = vec3(0.05, 0.07, 0.12);
const vec3 H_DAY = vec3(0.6, 0.7, 0.85);
const vec3 H_SUNSET = vec3(1.0, 0.55, 0.28);
const vec3 H_TWI = vec3(0.066, 0.088, 0.143);
#endif
vec3 groundCol, hazeCol, hazeH, dH, skyFoot, mistBack;
float dayK, tw, nightK, dl;
void landLight(vec3 d, float h) {
    dayK = smoothstep(-6.0, 6.0, uSunAltDeg);
    // Daylight on the ground (before exposure): skylight, which fades through civil twilight (the
    // land stays far darker than the glowing horizon at dusk), plus the direct Sun with its altitude.
    float sunS = sin(radians(clamp(uSunAltDeg, 0.0, 90.0)));
    float sky = smoothstep(-4.0, 3.0, uSunAltDeg);
    float light = (0.30 * sky * sky + 0.70 * pow(max(sunS, 1e-6), 0.7) * smoothstep(-1.0, 2.0, uSunAltDeg)) * uDayGain;
    // Twilight skylight (twilight-lit-ground): the dome's own twilight factor (TWILIGHT_CHUNK's k,
    // with a slower 5.5° e-fold) keeps the land a readable blue-grey through civil and nautical
    // twilight — ~0.025 at −3°, ~0.015 at −6°, ~0.003 at −12°, gone by −17° — while the haze
    // band above the horizon (below) stays about twice as bright, so the horizon still reads.
    tw = smoothFall(4.0, -1.0, uSunAltDeg) * exp(-max(-uSunAltDeg, 0.0) / 5.5)
        * smoothstep(-17.0, -10.0, uSunAltDeg) * (1.0 - smoothstep(2.0, 12.0, uSunAltDeg)) * uDayGain;
    groundCol = vec3(0.0022, 0.0026, 0.0036) * (1.0 - dayK) + G_DAY * light
        + G_TWI * tw + vec3(0.010, 0.0125, 0.017) * uMoonLight
        + vec3(0.006, 0.009, 0.014) * uEclFloor;
    groundCol += skyglowGround();   // moonlight and city light on the land (skyglow.glsl.js)
    hazeCol = H_NIGHT * (1.0 - dayK) + H_DAY * dayK * uDayGain
        + vec3(0.03, 0.04, 0.07) * uEclFloor;
    // Warm haze toward the Sun's azimuth around sunrise/sunset.
    vec3 sunH = uSunDir - uUp * dot(uSunDir, uUp);
    dH = d - uUp * h;
    float sl = length(sunH);
    dl = length(dH);
    float cAz = (sl > 1e-5 && dl > 1e-5) ? clamp(dot(dH / max(dl, 0.5), sunH / sl), -1.0, 1.0) : 0.0;     // (no side straight down)
    float low = 1.0 - smoothstep(0.0, 7.0, abs(uSunAltDeg + 1.0));
    float sw = clamp(0.5 + 0.5 * cAz, 0.0, 1.0);
    sw *= sw;
    hazeCol = mix(hazeCol, H_SUNSET * (0.35 + 0.65 * dayK) * uDayGain, low * sw * sw);
    hazeCol *= mix(0.25, 1.0, smoothstep(-14.0, -2.0, uSunAltDeg));
    // Twilight and moonlit haze: the horizon band stays brighter than the land it lights.
    hazeCol += (H_TWI * tw + vec3(0.025, 0.032, 0.050) * uMoonLight) * (1.0 - dayK);
    // Totality: the horizon ring lights the haze below it and, dimly, the land.
    float tot = clamp(uEclFloor * uDisplay, 0.0, 1.0);
    if (tot > 0.0) {
        hazeCol += vec3(0.30, 0.13, 0.04) * eclipseRing(dH, dl) * tot;
        groundCol += vec3(0.020, 0.013, 0.009) * uEclH1.w * tot;
    }
    // Aerial perspective: the far ground fades into the horizon haze (faintly at night, a little
    // more in twilight, so the land lightens toward the horizon instead of darkening).
    nightK = max(tw, uMoonLight);
    hazeH = hazeCol * mix(mix(0.25, 0.7, nightK), 1.5, dayK);
    skyFoot = hazeH;
    if (uProbe < 0.5) skyFoot += skyglowSky(dl > 1e-4 ? dH / dl : uNorth, uSgDome) * 0.9 + skyglowNight(0.01) * smoothFall(-8.0, -16.0, uSunAltDeg);
}
// The sky toward d as it is drawn behind everything, blurred by lod; no lower than its foot. (Without a probe the
// horizon's light, worked out once: this is called many times, and every call is compiled in again.)
vec3 skyAt(vec3 d, float lod) {
    vec3 c = skyFoot;
    if (uProbe > 0.5) c = textureLod(uSky, d + uUp * max(0.05 - dot(d, uUp), 0.0), lod).rgb / max(uDisplay, 1e-3);
    return mix(c, fogLight(dot(d, uUp)), uFogL.a) + uFlash.rgb * (0.10 + 0.65 * exp((dot(d, uFlashW) - 1.0) * uFlash.a));
}
// Clear air takes the blue of what lies behind it first, and gives back the light of the very sky it
// stands in front of: with distance the land turns into that sky, never into something brighter.
const vec3 CLEAR_AIR = vec3(0.62, 0.95, 1.50);
// (Down from the horizon the air no longer copies the sky behind it: every gap in the clouds would hang there as a curtain.)
float below(vec3 d) { return smoothstep(0.0, 0.10, -dot(d, uUp)); }
vec3 throughAir(vec3 c, vec3 d, float haze) {
    vec3 T = exp(-haze * CLEAR_AIR);
    return c * T + skyAt(d, 1.6 + 2.6 * below(d)) * (1.0 - T);
}
// The mist between the eye and the sky at this sine of altitude (all of it, up through its top).
float mistToSky(float s) { return uMist.x * uMist.y * exp(-uEyeM / uMist.y) / (max(s, 0.0) + 0.015); }
// A drop of mist is lit by the whole sky round it, and by the Sun's or the Moon's beam, mostly onward. Low
// mist never outshines the sky at the horizon behind it (toward a low Sun it glared white below a gold
// sky); fog deep enough to hide the sky has nothing behind it to compare with.
vec3 hazeLight(vec3 d) {
    vec3 f = d - uUp * dot(d, uUp);
    f = f / max(length(f), 0.3);                     // (straight down every side is the same)
    float deep = (1.0 - exp(-mistToSky(0.15))) * smoothstep(110.0, 250.0, uMist.y);   // fog, not haze
    vec3 round = 0.55 * skyAt(uUp * 0.75 + f * 0.65, 4.6) + 0.40 * skyAt(f, 3.6 + 1.4 * max(deep, below(d))), back = skyAt(f, 2.0 + 3.0 * below(d));
    mistBack = back;
    float c = clamp(dot(d, uKeyW), -1.0, 1.0);
    float beam = 0.11 / pow(max(1.36 - 1.2 * c, 0.05), 1.5) + 0.03;
    const vec3 Y = vec3(0.2126, 0.7152, 0.0722);
    vec3 m = round + uMistKey * beam * (1.0 - uBeams * 0.85);
    float x = dot(m, Y) / max(dot(back, Y), 1e-4);
    x *= x;
    vec3 held = mix(m, back, 0.8 * x / (1.0 + x)) / sqrt(max(sqrt(max(1.0 + x * x, 1.0)), 1.0)) * 1.05;
    // Light goes from drop to drop so often in deep fog that it forgets most of its colour.
    return mix(held, mix(m, vec3(0.97, 1.0, 1.05) * dot(m, Y) * 1.12, 0.78), deep) * uMistTint + uMistCol;
}
// Deep fog has one light of its own, and where the Sun or the Moon stands no more than a pale smudge.
vec3 mistLight(vec3 d) {
    vec3 c = mistBack = vec3(0.0);
    if (uFogL.a < 1.0) c = hazeLight(d);
    if (uFogL.a > 0.0) c = mix(c, fogLight(dot(d, uUp)) * (1.0 + 0.22 * pow(max(dot(d, uKeyW), 0.0), 14.0)), uFogL.a);
    return c;
}
`;

/**
 * Premultiplied output (blend ONE, ONE_MINUS_SRC_ALPHA): the ground covers everything below the
 * horizon with normal-blend alpha, while the haze above it is purely additive. Drawn without a
 * depth test so the Moon, planets and Sun below the horizon are hidden too.
 *
 * By day the ground is lit like the land it stands for: albedo ~0.3 under skylight plus direct
 * Sun growing with its altitude, at the sky's own exposure, so it reads mid-grey under a blue sky
 * (it used to stay near-black, and the globe-to-sky descent dipped through a black screen).
 * Toward the horizon it fades into the haze (aerial perspective from the 3 km eye). Through civil
 * and nautical twilight it stays a readable dim blue-grey (twilight-lit-ground: display-referred,
 * ~0.025 at −3°, ~0.015 at −6°, ~0.003 at −12°, gone by −17°, about half the horizon band), and a
 * moonlit night silvers it (uMoonLight, ground.js: phase, altitude and eclipse). uDayGain/uEclFloor
 * are the sky's eclipse terms (ground.js), so a solar eclipse darkens the land with the sky instead
 * of brightening it with the rising exposure. During a globe ↔ sky transition uCover reaches 1
 * ahead of the sky blend, so the ground hides the globe before the camera tilts its rim into view.
 *
 * This is the plain ground, all there is without map data; the real surroundings are drawn over it
 * (render/scenery.js). With uLandscape, sectors that look out over water (LANDSCAPE_CHUNK) reflect
 * the sky (SEA_CHUNK, medium tier up), and Mars has its hazy far ridge.
 */
export const GROUND_FRAG = /* glsl */`
uniform vec3 uMoonDir;    // the Moon as drawn (refracted)
uniform float uLandscape; // 1: sea sectors and Mars's ridge from uHorizon; 0: bare ground
uniform float uVeil;      // 1 behind the real surroundings: all mist, no sea sectors
uniform float uDip;
uniform float uFall;      // 1 while falling from the globe, and until the place is there: nothing but cloud below, lit by its sky
uniform vec3 uSunGlint;   // glitter colour × gain (ground.js)
uniform vec3 uMoonGlint;
varying vec3 vDir;
${SMOOTH_FALL_CHUNK}
${ECLIPSE_RING_CHUNK}
${SKYGLOW_CHUNK}
${LAND_LIGHT_CHUNK}
${LANDSCAPE_CHUNK}
#ifdef LANDSCAPE_DETAIL
${SEA_CHUNK}
#endif
void main() {
    vec3 d = normalize(vDir);
    float h = clamp(dot(d, uUp), -1.0, 1.0);
    landLight(d, h);
    float aer = exp(min(h, 0.0) / 0.07) * mix(mix(0.2, 0.45, nightK), 0.85, dayK);
    vec3 land = mix(groundCol, hazeH, aer);
    vec3 ground = land;
    float edge = h + uDip, hDeg = degrees(asin(clamp(edge, -1.0, 1.0))), top = 0.0;
    // The edge is a pixel or so wide at any field (the telescope's 0.2° included).
    float w = clamp(0.75 * fwidth(hDeg), 0.003, 0.3);
    if (uLandscape > 0.5) {
        vec4 P = horizonAt(dl > 1e-6 ? degrees(atan(dot(dH, uEast), dot(dH, uNorth))) : 0.0);
        top = P.a;
#ifdef LANDSCAPE_DETAIL
        if (P.b > 0.002) land = mix(land, seaColor(d, h, hazeH, groundCol), P.b);
#else
        land = mix(land, hazeH * 0.35, 0.6 * P.b);
#endif
        // The far ridge (Mars), tens of km out, is washed into the haze.
        ground = mix(land, mix(groundCol, hazeH, mix(0.4, 0.8, dayK)), smoothstep(-w, w, hDeg));
    }
    float a = 1.0 - smoothstep(-w, w, hDeg - top);
    float veil = 0.0;
    vec3 mist = vec3(0.0);
    if (uVeil > 0.0) {
        // Behind the real surroundings: the same air as in front of them, and the same mist over the sky, so a
        // hill in the fog and the sky beside it are lost in one light.
        mist = mistLight(d);
        float low = 1.0 - exp(-mistToSky(abs(edge)));
        low = mix(low, 1.0, uFogL.a * (0.85 + 0.15 * pow(max(uFogL.a, 0.0), 8.0)));               // (over fog lies a lid of it)
        ground = mix(ground, mix(skyAt(d, 1.6 + 2.6 * below(d)), mist, low), uVeil);
        veil = low * 0.94 * uVeil * (1.0 - a);
        veil += low * 0.06 * uFogL.a * uVeil * (1.0 - a);
    }
#ifndef MARS
    if (uFall > 0.0) ground = mix(ground, mistLight(d), uFall);
#endif
#ifdef TO_CUBE
    gl_FragColor = vec4((edge < 0.0 ? ground : mist) * uDisplay, 1.0);        // (its smooth part; the edge is drawn where it is looked up: render/sky-cube.js)
#else
    vec3 haze = exp(-max(h, 0.0) / 0.03) * hazeCol * 0.25 * (1.0 - a) * (1.0 - uVeil) * (1.0 - uFall);
    gl_FragColor = vec4((ground * a + haze + mist * veil) * uCover * uDisplay, (a + veil) * uCover);
#endif
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;
