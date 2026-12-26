/**
 * GLSL for the weather in the sky view (render/weather.js): three cloud layers on their own curved
 * shells, and rain or snow close to the viewer. Amounts, wind and light are the moment's own; the
 * shapes of the clouds are not data.
 *
 * Every fragment ends with the tonemapping/colorspace includes (SPEC R6).
 */
import { INFINITY_VERT_CHUNK } from './sky.glsl.js';
import { SKYGLOW_CHUNK } from './skyglow.glsl.js';
import { FINITE_CHUNK } from './common.glsl.js';
import { OCT_CHUNK } from './cloudscape.glsl.js';

const SUN_CHUNK = /* glsl */`
uniform vec2 uSunAz;
uniform float uSunAltDeg;
// Sunlight on a cloud at p: the Sun stands higher for clouds toward it and sets later for high ones,
// through gold, red and out. a: how much of it comes from below.
vec4 sunOn(vec2 p, float h) {
    float a = uSunAltDeg + dot(p, uSunAz) / 111.2 + 1.015 * sqrt(max(h, 0.0));
    vec3 c = exp(-vec3(0.0, 0.50, 1.25) * (4.6 + 3.4 * (1.0 - smoothstep(7.0, 22.0, a))) / (max(a, 0.0) + 1.5)) + vec3(0.0, 0.05, 0.15) * (1.0 - smoothstep(-0.5, 2.0, a));
    return vec4(c * smoothstep(-1.3, 1.2, a) * mix(1.15, 2.5, smoothstep(2.0, 18.0, a)), 1.0 - smoothstep(0.8, 4.5, a));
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
uniform float uFog;
uniform float uCap;        // at most this opaque
uniform float uDisplay;
uniform float uFade;
varying vec3 vDir;
varying vec3 vTown;
varying vec3 vHaze;
${FINITE_CHUNK}
${OCT_CHUNK}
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
    vec3 town = max(vTown, vec3(0.0)), haze = uHazeC.rgb + max(vHaze, vec3(0.0)) * fs + town * 1.5;
    vec4 S = vec4(0.0);
    float ray = 0.0;
    if (uMapK.x > 0.0) {
        float t = shell(up, uLay[0].w);
        vec3 q = vec3(d.xy * t, up * t);
        vec2 u = octOf(q - uShiftB);
        vec4 m = texture(uMapB, clamp(u, uSlotB.w, 1.0 - uSlotB.w) * uSlotB.z + uSlotB.xy) * uMapK.y;
        ray = texture(uRays, vec2((clamp(u.x, 0.002, 0.998) + uRaysX.y) / 3.0, u.y)).r * uMapK.y;
        float moon = m.a * uKeyK.y;
        if (uMapK.y < 1.0) {
            u = octOf(q - uShiftA);
            vec4 o = texture(uMapA, clamp(u, uSlotA.w, 1.0 - uSlotA.w) * uSlotA.z + uSlotA.xy) * (1.0 - uMapK.y);
            ray += texture(uRays, vec2((clamp(u.x, 0.002, 0.998) + uRaysX.x) / 3.0, u.y)).r * (1.0 - uMapK.y);
            m += o;
            moon += o.a * uKeyK.x;
        }
        if (m.a > 0.004) {
            vec3 v = min(m.rgb / m.a, vec3(0.97, 1.0, 1.0));
            moon /= m.a;
            float light = v.r / (1.0 - v.r), km = exp2(7.0 * v.b) - 1.0;
            vec4 sun = sunOn(d.xy * km, s * km + km * km / 12742.0);
            vec3 c = (sun.rgb * uSunK.x * (1.0 - moon) + uMoonC * moon) * light + mix(uAmbLo, uAmb, v.g) + town * mix(vec3(2.45, 2.15, 2.10), vec3(0.95, 1.25, 1.85), v.g);
            float T = exp(-km * uAir);
            // Far off, the sky's own light stands in for the haze; not before the Sun's disc.
            over(S, mix(haze, c, T), min(m.a * 1.02, 1.0) * mix(T, 1.0, max(uHazeC.a, smoothstep(0.99978, 0.99996, cs))) * uLay[0].z);
        }
    }
    if (uLay[1].z > 0.0) {
        // Flakes in fields: each a little heap, bright on the side toward the Sun.
        vec4 L = uLay[1];
        float t = shell(up, L.w), far = min(t / 26.0, 3.0);
        vec2 p = d.xy * t, g = uTapM[3] * p * 1.7 + uTapO[3];
        float flake = texture(uNoise, g, far - 1.0).g - 0.5, sunward = texture(uNoise, g + uTapM[3] * uSunAz * 0.20, far - 1.0).g - 0.5;
        float n = field(2, p, far) + 0.42 * flake * exp(-t / 45.0), a = smoothstep(L.x - L.y, L.x + L.y, n);
        if (a > 0.0) {
            float body = clamp((n - L.x) * 2.6, 0.0, 1.0), side = clamp((flake - sunward) * 2.2, -0.5, 0.5), thin = exp(-2.6 * body), T = exp(-t * uAir);
            vec4 sun = sunOn(p, L.w);
            vec3 c = sun.rgb * uSunK.y * (thin * (0.34 + fs) + 0.17 + 0.34 * sun.a + 0.42 * side) + mix(uAmbLo, uAmb, 0.45 + 0.55 * thin)
                + uMoonC * (thin * fm + 0.14) + town * vec3(0.95, 1.08, 1.40);
            over(S, mix(haze, c, T), a * mix(T, 1.0, uHazeC.a) * L.z * mix(0.50, 1.0, body));
        }
    }
    if (uLay[2].z > 0.0) {
        // Ice falling in combed fibres, hooked and frayed by the wind up there.
        vec4 L = uLay[2];
        float t = shell(up, L.w);
        vec2 p = d.xy * t;
        float n = field(4, p, 0.0), a = smoothstep(L.x - L.y, L.x + L.y, n);
        if (a > 0.0) {
            vec2 q = uTapM[5] * (p + (texture(uNoise, p / 74.0 + uTapO[4]).ra - 0.5) * vec2(3.0, 9.0));
            vec4 f1 = texture(uNoise, q * vec2(1.6, 2.3) + uTapO[5]), f2 = texture(uNoise, q * vec2(4.3, 6.1) + uTapO[4]);
            float f = 0.42 * f1.b + 0.22 * f1.r + 0.18 * f2.b + 0.24 * f2.r;
            float body = clamp((n - L.x) * 2.0 + 0.2, 0.0, 1.0), T = exp(-t * uAir * 0.6);
            vec4 sun = sunOn(p, L.w);
            vec3 c = sun.rgb * uSunK.z * (0.36 + 0.40 * sun.a + fs * 0.7) + uAmb * 0.7 + uMoonC * (fm + 0.16) + town * 0.7;
            a *= smoothstep(0.36 - 0.25 * body, 0.74 - 0.12 * body, f);
            over(S, mix(haze, c, T), a * mix(T, 1.0, uHazeC.a) * L.z * mix(0.45, 1.0, body));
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
    // Mist and fog about the viewer, from the measured visibility.
    float fog = 1.0 - exp(-uFog / (up + 0.05));
    S = mix(S, vec4(haze, 1.0), fog);
    if (S.a < 0.002) discard;
    vec3 c = S.rgb / max(S.a, 1e-4) * uDisplay;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    // (A low Sun keeps its colour only below the tone curve's shoulder.)
    float low = 1.0 - smoothstep(4.0, 18.0, uSunAltDeg), k = mix(0.7, 0.42, low);
    if (l > k) c *= (k + (l - k) / (1.0 + (l - k) * mix(1.4, 2.4, low))) / l;
    gl_FragColor = vec4(pcFinite(c), min(S.a, uCap) * uFade * smoothstep(-0.012, 0.0, s));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

/**
 * Rain and snow: quads in a box about the eye (local metres), each a streak along its fall or a
 * round flake (iSeed.w against the snow's share). uFall: how far rain and snow have fallen (boxes).
 */
export const FALL_VERT = /* glsl */`
attribute vec4 iSeed;
uniform vec3 uRainV;       // m/s, local axes
uniform vec3 uRainO;
uniform vec3 uSnowO;
uniform float uSnowK;
uniform float uTime;
uniform vec2 uRes;
uniform float uPxPerRad;
uniform float uPx;
varying vec2 vQ;
varying float vA;
varying float vFlake;
const vec3 BOX = vec3(20.0, 20.0, 14.0);
void main() {
    vFlake = step(iSeed.w, uSnowK);
    vec3 q = (fract(iSeed.xyz + (vFlake > 0.5 ? uSnowO : uRainO)) - 0.5) * BOX;
    if (vFlake > 0.5) q += 0.35 * vec3(sin(uTime * 1.1 + iSeed.x * 40.0), cos(uTime * 0.9 + iSeed.y * 40.0), 0.0);
    mat3 V = mat3(viewMatrix) * mat3(modelMatrix);
    vec3 a = V * q, b = V * (q - uRainV * 0.030);
    vec4 ca = projectionMatrix * vec4(a, 1.0), cb = projectionMatrix * vec4(b, 1.0);
    float r = length(q);
    vQ = position.xy;
    vA = smoothstep(1.2, 3.0, r) * (1.0 - smoothstep(5.5, 9.8, r));
    if (ca.w < 0.3 || cb.w < 0.3 || vA <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vec2 sa = ca.xy / ca.w * uRes * 0.5, sb = cb.xy / cb.w * uRes * 0.5;
    vec2 at;
    if (vFlake > 0.5) {
        float px = (0.016 + 0.020 * iSeed.w / max(uSnowK, 0.01)) * uPxPerRad / r;
        vA *= min(1.0, px / (1.5 * uPx));
        at = sa + position.xy * max(px, 1.5 * uPx);
    } else {
        vec2 u = sa - sb;
        float l = length(u);
        u = l > 1e-3 ? u / l : vec2(0.0, 1.0);
        float px = 0.0035 * uPxPerRad / r;
        vA *= min(1.0, px / (0.8 * uPx) + 0.15);
        at = mix(sb, sa, position.y * 0.5 + 0.5) + vec2(-u.y, u.x) * position.x * max(px, 0.8 * uPx);
    }
    gl_Position = vec4(at / uRes * 2.0, 0.0, 1.0);
}
`;
export const FALL_FRAG = /* glsl */`
uniform vec3 uCol;
varying vec2 vQ;
varying float vA;
varying float vFlake;
void main() {
    float k = vFlake > 0.5 ? 2.6 * smoothstep(0.0, 1.0, 1.0 - dot(vQ, vQ)) : (1.0 - vQ.x * vQ.x) * (1.0 - vQ.y * vQ.y);
    gl_FragColor = vec4(uCol * (k * clamp(vA, 0.0, 1.0)), 0.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;
