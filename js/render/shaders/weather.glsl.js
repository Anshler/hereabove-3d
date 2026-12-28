/**
 * GLSL for the clouds in the sky view (render/weather.js; rain and snow: rain.glsl.js): three layers on their own curved
 * shells. Amounts, wind and light are the moment's own; the shapes of the clouds are not data.
 *
 * Every fragment ends with the tonemapping/colorspace includes (SPEC R6).
 */
import { INFINITY_VERT_CHUNK } from './sky.glsl.js';
import { SKYGLOW_CHUNK } from './skyglow.glsl.js';
import { FINITE_CHUNK } from './common.glsl.js';
import { OCT_CHUNK, BAND_CHUNK, MAP_Y } from './cloudscape.glsl.js';
import { HALO_CHUNK } from './rain.glsl.js';
import { BOW_CHUNK } from './bow.glsl.js';

const SUN_CHUNK = /* glsl */`
uniform vec2 uSunAz;
uniform float uSunAltDeg;
// Sunlight on a cloud at p: the Sun stands higher for clouds toward it and sets later for high ones,
// through gold, red and out. a: how much of it comes from below.
vec4 sunOn(vec2 p, float h) {
    float a = uSunAltDeg + dot(p, uSunAz) / 111.2 + 1.015 * sqrt(max(h, 0.0));
    vec3 c = exp(-vec3(0.0, 0.50, 1.25) * (4.6 + 3.4 * (1.0 - smoothstep(7.0, 22.0, a))) / (max(a, 0.0) + 1.5)) + vec3(0.0, 0.05, 0.15) * (1.0 - smoothstep(-0.5, 2.0, a));
    c *= mix(vec3(1.0), vec3(1.02, 0.97, 0.88), smoothstep(8.0, 20.0, a));      // (cream at noon, not white)
    return vec4(c * smoothstep(-1.3, 1.2, a) * mix(1.55, 2.5, smoothstep(2.0, 18.0, a)), 1.0 - smoothstep(0.8, 4.5, a));
}
`;

/** A cap of the sphere in local axes (x east, y north, z up), at infinity, with what changes slowly over the sky. */
export const CLOUD_VERT = /* glsl */`
uniform vec3 uSunK;
varying vec3 vDir;
varying vec3 vTown;        // the city's glow
varying vec3 vHaze;        // sunlight in the haze toward the horizon
${INFINITY_VERT_CHUNK}
${SKYGLOW_CHUNK}
${SUN_CHUNK}
void main() {
    vec3 d = normalize(position), w = mat3(modelMatrix) * d;
    vDir = position;
    vTown = vec3(0.0);
    if (uSgDome > 0.0) {
        float lp = sgLp(w, max(d.z, 0.0));
        vTown = sgDisplay(lp * vec3(1.08, 0.96, 0.87), lp);
    }
    vHaze = sunOn(d.xy * 120.0, 1.0).rgb * uSunK.x * 0.12;
    gl_Position = infinityClip(w);
    gl_Position.z = 0.0;       // (behind all the land, but before the Moon, whose depth else cut a hole into every cloud)
}
`;

/**
 * The clouds as seen: the heaps from their map (cloudscape.js), the middle sheet and the combed high
 * cloud cut from the noise here. Straight alpha: the low tier blends after the tone curve.
 */
export const CLOUD_FRAG = /* glsl */`
uniform sampler2D uNoise;
uniform mat2 uTapM[6];     // km → tiles of the noise, two taps per layer (low, mid, high)
uniform vec2 uTapO[6];
uniform vec4 uTapW[6];
uniform vec4 uLay[3];      // threshold, softness, opacity, height (km)
uniform sampler2D uMapA;   // the outgoing and the incoming map of the heaps (cloudscape.glsl.js)
uniform sampler2D uMapB;
uniform vec4 uSlotA;       // where in it: uv corner, size, half a texel
uniform vec4 uSlotB;
uniform vec3 uShiftA;      // how far they have drifted since (km)
uniform vec3 uShiftB;
uniform vec2 uMapK;        // there is one; how far the change has come
uniform vec2 uKeyK;        // 1: lit by the Moon
uniform sampler2D uRays;
uniform vec2 uRaysX;
uniform vec4 uRayC;        // the rays' light; a: how strong the shade between them is
uniform vec4 uTrail;       // a contrail 10.6 km up: a point under its line (km) and its heading
uniform vec3 uTrailK;      // how far along it the aircraft is, how long it lasts behind it (km), how strong
uniform vec3 uSunL;        // the Sun and the Moon in local axes
uniform vec3 uSunK;        // sunlight left for each layer
uniform vec3 uMoonL;
uniform vec3 uMoonC;
uniform vec3 uAmb;         // the sky's light on a cloud from above
uniform vec3 uAmbLo;       // … and what comes back from below
uniform vec4 uHazeC;       // a: how much of the sky is covered
uniform float uAir;        // haze per km
uniform float uSeam;       // light under the edge of a deck, along the horizon
uniform float uRoll;       // an overcast day, 0…1: a low ceiling, rolled up in heavy folds with light in the seams
uniform vec4 uFar;         // the clouds far off: how much of them there is, and the light the Sun puts on them
uniform float uFog;
uniform float uCap;        // at most this opaque; above 1, by night: so many times as deep to what shines behind it
uniform float uCold;       // how much of a winter's sky it is
uniform float uDisplay;
uniform float uFade;
uniform float uDip;
uniform vec4 uFlash;       // lightning, in the frames it lights (render/storm.js): its light in the cloud; how closely it keeps to its place
uniform vec3 uFlashL;      // … and where that is
varying vec3 vDir;
varying vec3 vTown;
varying vec3 vHaze;
${FINITE_CHUNK}
${OCT_CHUNK}
${BAND_CHUNK}
${HALO_CHUNK}
${BOW_CHUNK}
// j shifts the fine tap; b softens far cloud, whose cells are squeezed into dashes otherwise.
float field(int k, vec2 p, float b) {
    return dot(texture(uNoise, uTapM[k] * p + uTapO[k], b), uTapW[k]) + dot(texture(uNoise, uTapM[k + 1] * p + uTapO[k + 1], b), uTapW[k + 1]);
}
${SUN_CHUNK}float lobe(float c, float g) { float x = max(1.0 + g * g - 2.0 * g * c, 1e-3); return (1.0 - g * g) / (x * sqrt(max(x, 0.0))); }
void over(inout vec4 S, vec3 c, float a) {
    S.rgb += (1.0 - S.a) * a * c;
    S.a += (1.0 - S.a) * a;
}
void main() {
    vec3 d = normalize(vDir);
    float s = d.z, up = max(s, 0.0), cs = dot(d, uSunL), cm = dot(d, uMoonL);
    float fs = min(0.20 * lobe(cs, 0.72), 1.9), fm = min(0.25 * lobe(cm, 0.8), 5.0);
    vec3 town = max(vTown, vec3(0.0)), haze = uHazeC.rgb + max(vHaze, vec3(0.0)) * fs + town * 1.5, bolt = vec3(0.0);
    if (uFlash.r > 0.0) {
        // Lightning lights the cloud from within: thick folds stand dark before it, and it finds its way out through the thin ones.
        vec2 p = d.xy * shell(up, 1.6);
        float fold = 0.62 * texture(uNoise, p * 0.085 + 0.31).g + 0.28 * texture(uNoise, p.yx * 0.23).r + 0.10 * texture(uNoise, p * 0.61).g, at = exp((dot(d, uFlashL) - 1.0) * uFlash.a * (1.9 - 1.4 * fold));
        bolt = uFlash.rgb * (0.05 + at * (0.20 + 0.75 * smoothstep(0.30, 0.80, fold + 0.12 * at)));
        haze += 0.45 * bolt;
    }
    vec4 S = vec4(0.0);
    vec3 ring = uHalo > 0.0 ? iceHalo(d, uHaloL.xyz) * uHalo : vec3(0.0);
    float ray = 0.0;
    if (uMapK.x * uLay[0].z > 0.0) {
        float t = shell(up, uLay[0].w);
        vec3 q = vec3(d.xy * t, up * t);
        vec2 u = octOf(q - uShiftB);
        vec4 m = texture(uMapB, (clamp(u, uSlotB.w, 1.0 - uSlotB.w) * uSlotB.z + uSlotB.xy) * vec2(1.0, ${MAP_Y})) * uMapK.y;
        ray = texture(uRays, vec2((clamp(u.x, 0.002, 0.998) + uRaysX.y) / 3.0, u.y)).r * uMapK.y;
        float moon = m.a * uKeyK.y;
        if (uMapK.y < 1.0) {
            u = octOf(q - uShiftA);
            vec4 o = texture(uMapA, (clamp(u, uSlotA.w, 1.0 - uSlotA.w) * uSlotA.z + uSlotA.xy) * vec2(1.0, ${MAP_Y})) * (1.0 - uMapK.y);
            ray += texture(uRays, vec2((clamp(u.x, 0.002, 0.998) + uRaysX.x) / 3.0, u.y)).r * (1.0 - uMapK.y);
            m += o;
            moon += o.a * uKeyK.x;
        }
        if (m.a > 0.004) {
            vec3 v = min(m.rgb / m.a, vec3(0.97, 1.0, 1.0));
            moon /= m.a;
            float seam = 1.0;
            if (uRoll > 0.0) { seam = smoothstep(0.34, 0.74, v.g); v.g = mix(v.g, seam, 0.6 * uRoll); }
            float light = v.r / (1.0 - v.r), km = exp2(7.0 * v.b) - 1.0;
            vec4 sun = sunOn(d.xy * km, s * km + km * km / 12742.0);
            vec3 c = (sun.rgb * uSunK.x * (1.0 - moon) + uMoonC * moon) * light + mix(uAmbLo, uAmb, v.g) + town * mix(vec3(3.9, 3.05, 2.55), vec3(1.45, 1.55, 1.95), v.g);
            if (uRoll > 0.0) c *= mix(vec3(1.0), mix(vec3(0.60, 0.635, 0.67), vec3(1.04, 1.01, 0.96), seam), uRoll);
            // (Under a low Sun it burns from below, like coals, the hotter the nearer the Sun.)
            if (sun.a > 0.0) c += sun.rgb * uSunK.x * (1.0 - moon) * sun.a * (1.0 - 0.75 * v.g) * (0.20 + 0.7 * fs);
            c += bolt * (0.45 + 0.9 * v.g);
            float T = exp(-km * uAir);
            // Far off, the sky's own light stands in for the haze; not before the Sun's disc.
            over(S, mix(haze, c, T) * (1.0 + uSeam * exp(-up * 10.0) * vec3(1.20, 1.05, 0.80)), min(m.a * 1.02, 1.0) * mix(T, 1.0, max(uHazeC.a, smoothstep(0.99978, 0.99996, cs))) * uLay[0].z);
        }
    }
    if (uLay[1].z > 0.0) {
        // Flakes in fields, run together in their middle and scattered at the rim: each a little heap, bright on the side toward the Sun.
        vec4 L = uLay[1];
        float t = shell(up, L.w), far = min(t / 26.0, 3.0);
        vec2 p = d.xy * t, slow = texture(uNoise, uTapM[2] * p * 1.7 + uTapO[2].yx, 1.0).ra - 0.5, g = uTapM[3] * p * vec2(4.6, 7.0) + uTapO[3] + slow * vec2(0.9, 1.3);
        // (No two parts of a field are alike: here the rows bend, there the flakes are twice as large, elsewhere they melt into a veil.)
        vec2 g2 = g * 0.47 + 0.3, to = uTapM[3] * uSunAz * 0.5;
        float large = smoothstep(-0.10, 0.12, slow.x), melt = 2.2 * smoothstep(-0.02, 0.20, slow.y) + far - 1.0;
        float flake = mix(texture(uNoise, g, melt).g, texture(uNoise, g2, melt).g, large) - 0.5, sunward = mix(texture(uNoise, g + to, melt).g, texture(uNoise, g2 + to, melt).g, large) - 0.5;
        float n = field(2, p, far), a = smoothstep(L.x - L.y, L.x + L.y, n), deep = (n - L.x) * 5.0, gap = exp(-t / 45.0);
        a *= mix(1.0, smoothstep(-0.10, 0.10, flake + 0.42 * deep - 0.04), gap);
        if (a > 0.0) {
            // (The Moon's crown: white, brown and red at its rim, two to three degrees out.)
            vec3 crown = vec3(1.0);
            if (cm > 0.994) crown += 7.0 * exp(-(1.0 - cm) * vec3(700.0, 1150.0, 1900.0));
            float body = clamp(0.5 * deep + 1.2 * flake * gap, 0.0, 1.0), side = clamp((flake - sunward) * 2.2, -0.5, 0.5), thin = exp(-2.6 * body), T = exp(-t * uAir);
            vec4 sun = sunOn(p, L.w);
            vec3 c = sun.rgb * uSunK.y * (thin * (0.34 + fs) + 0.17 + 0.34 * sun.a + 0.42 * side) + mix(uAmbLo, uAmb, 0.45 + 0.55 * thin)
                + uMoonC * (thin * fm * crown + 0.14) + town * vec3(0.95, 1.08, 1.40) + bolt;
            over(S, mix(haze, c, T), a * mix(T, 1.0, uHazeC.a) * L.z * mix(0.50, 1.0, body));
        }
    }
    if (uFar.a * uMapK.x > 0.0 && s < 0.45 && S.a < 0.99) {
        // The clouds far off, some 45 km away: their feet stand in the thick of the haze, their heads above it.
        vec4 m = textureLod(uMapB, bandOf(normalize(d * 45.0 - uShiftB), uSlotB), 0.0) * uMapK.y;
        if (uMapK.y < 1.0) m += textureLod(uMapA, bandOf(normalize(d * 45.0 - uShiftA), uSlotA), 0.0) * (1.0 - uMapK.y);
        if (m.a > 0.004) {
            vec3 v = min(m.rgb / m.a, vec3(0.97, 1.0, 1.0));
            float km = exp2(7.0 * v.b) - 1.0, z = max(s * km + km * km / 12742.0, 0.01) / 1.8, T = exp(-km * uAir * (0.06 + 1.25 * (1.0 - exp(-z)) / z));
            over(S, mix(haze, uFar.rgb * v.r / (1.0 - v.r) + mix(uAmbLo, uAmb, v.g) * vec3(0.88, 0.89, 1.04), T), m.a * mix(T, 1.0, uHazeC.a) * uFar.a);
        }
    }
    if (uLay[2].z > 0.0 && S.a < 0.99) {
        // Ice drawn out by the wind up there into a few long strokes, hundreds of kilometres of them, which run together
        // toward the horizon: silk where they are full, single hairs where they thin out, and the barest veil between.
        vec4 L = uLay[2];
        float t = shell(up, L.w);
        vec2 p = d.xy * t, g = uTapM[4] * p, w = g + vec2(0.0, 0.13 * sin(g.x * 7.0 + 1.3) + 0.022 * sin(g.x * 17.0 + g.y * 11.0));   // (weather.js sweep)
        float n = dot(texture(uNoise, w + uTapO[4]), uTapW[4]) + dot(texture(uNoise, w * vec2(2.0, 2.5) + uTapO[5]), uTapW[5]), a = smoothstep(L.x - L.y, L.x + L.y, n);
        if (a > 0.0) {
            // (Broad sweeps that part and meet, and the fine silk in them.)
            vec2 q = w * vec2(2.3, 1.15) + (texture(uNoise, w * vec2(1.5, 0.8) + uTapO[5]).ar - 0.5) * vec2(0.08, 0.27) + uTapO[5];
            vec4 f1 = texture(uNoise, q), f2 = texture(uNoise, q * vec2(2.7, 4.3) + uTapO[4]);
            float f = 0.50 * f1.b + 0.24 * f1.r + 0.18 * f2.b + 0.08 * f2.r;
            float body = clamp((n - L.x) * 5.0, 0.0, 1.0), T = exp(-t * uAir * 0.45), hair = smoothstep(0.50 - 0.34 * body, 0.86 - 0.10 * body, f) * smoothstep(0.0, 0.7, body);
            vec4 sun = sunOn(p, L.w);
            vec3 c = sun.rgb * uSunK.z * (0.42 + 0.34 * sun.a + fs * 0.7) + uAmb * 0.7 + uMoonC * (fm + 0.16) + town * 0.7;
            c *= 1.0 + 2.0 * ring;
            over(S, mix(haze, c, T), a * mix(T, 1.0, uHazeC.a) * L.z * (0.07 + 0.93 * hair * mix(0.30, 1.0, body)));
        }
    }
    if (uTrailK.z > 0.0) {
        float t = shell(up, 10.6);
        vec2 p = d.xy * t;
        float along = dot(p - uTrail.xy, uTrail.zw), age = uTrailK.x - along, px = max(fwidth(age), 1e-4);
        if (age > -px && age < uTrailK.y) {
            // Two threads, soon one; it widens, wavers and falls to pieces.
            float old = clamp(age / uTrailK.y, 0.0, 1.0), w = 0.028 + 0.0075 * max(age, 0.0), wide = max(w, 0.8 * px);
            float off = dot(p - uTrail.xy, vec2(-uTrail.w, uTrail.z)) + (texture(uNoise, vec2(along / 41.0, 0.37), 0.0).r - 0.5) * 1.6 * old;
            float x = off / wide, two = exp(-6.0 * (abs(x) - 0.55) * (abs(x) - 0.55)), one = exp(-x * x);
            float a = mix(two, one, smoothstep(0.01, 0.10, old)) * w / wide * smoothstep(-px, px, age)
                * mix(1.0, smoothstep(0.15, 0.75, texture(uNoise, vec2(along, off * 2.0) / 11.0).g), smoothstep(0.1, 0.8, old));
            vec4 sun = sunOn(p, 10.6);
            over(S, sun.rgb * uSunK.z * (0.42 + 0.35 * sun.a + 0.6 * fs) + uAmb * 0.7, a * uTrailK.z * (1.0 - smoothstep(0.25, 1.0, old)) * exp(-t * uAir * 0.5));
        }
    }
    // Light through the gaps, in the air under the clouds, and the shade between.
    if (uRayC.a > 0.0) {
        float r = clamp(ray, 0.0, 1.0);
        S = mix(S, vec4(uRayC.rgb, 1.0), uRayC.a * r * r * exp(-5.0 * (1.0 - cs)) * (0.35 + 0.65 * exp(-up * 1.6)));
    }
    // Over snow a cloud is steel, lit without warmth, and none of it cream or rose.
    if (uCold > 0.0) S.rgb = mix(S.rgb, dot(S.rgb, vec3(0.30, 0.52, 0.18)) * mix(mix(vec3(0.70, 0.98, 1.20), vec3(0.40, 0.66, 0.90), smoothstep(-5.0, 6.0, uSunAltDeg)), vec3(0.76, 0.98, 1.12), smoothstep(0.45, 1.9, dot(S.rgb, vec3(0.33)) / max(S.a, 1e-3))), uCold * 0.90);
    if (uHalo > 0.0) {
        vec3 g = ring;                                   // (straight alpha: a veil brighter than the sky behind it)
        float k = max(g.r, max(g.g, g.b));
        over(S, (haze + uHaloL.w) * g / max(k, 1e-4) * 1.25, min(0.55 * k, 0.75));
    }
    if (uBow.w > 0.0) {
        vec3 b = bow(d, vec3(0.0, 0.0, 1.0), 1e5);
        float most = max(b.r, max(b.g, b.b));
#ifdef TONE_MAPPING
        // (No light is added here: laid over a sky that has its tone already, a pure red would darken the blue.)
        S.rgb += 0.75 * b + 0.65 * most;
        S.a = max(S.a, min(2.2 * most * uDisplay, 0.9));
#else
        S.rgb += b;
        S.a = max(S.a, min(0.8 * most * uDisplay, 0.9));
#endif
    }
    // Mist and fog about the viewer, from the measured visibility.
    float fog = 1.0 - exp(-uFog / (up + 0.05));
    S = mix(S, vec4(haze, 1.0), fog);
    if (S.a < 0.002) discard;
    // (By day a thin sheet is all light, and the blue behind it no matter; by night the same sheet takes the Milky Way and the faint stars.)
    if (uCap > 1.0) S *= (1.0 - pow(max(1.0 - S.a, 0.0), uCap)) / S.a;
    vec3 c = S.rgb / max(S.a, 1e-4) * uDisplay;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    // (A low Sun keeps its colour only below the tone curve's shoulder.)
    float low = 1.0 - smoothstep(4.0, 18.0, uSunAltDeg), k = mix(0.7, 0.42, low);
    if (l > k) c *= (k + (l - k) / (1.0 + (l - k) * mix(1.4, 2.4, low))) / l;
    gl_FragColor = vec4(pcFinite(c), min(S.a, uCap) * uFade * smoothstep(-0.012, 0.0, s + uDip));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;
