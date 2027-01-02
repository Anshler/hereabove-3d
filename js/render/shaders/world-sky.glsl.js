/**
 * GLSL for the skies of other worlds seen from their ground or cloud tops (render/world-sky.js): the air scatters as
 * astro/world-air.js has it (the same layers, the same slant paths), worked out into two small maps when the Sun has moved, and a dome that looks them up;
 * Saturn's and Uranus' rings across that sky; and the closed sky of Venus.
 */
import { INFINITY_VERT_CHUNK } from './sky.glsl.js';
import { FINITE_CHUNK } from './common.glsl.js';
import { AGAIN } from '../../astro/world-air.js';

export const QUAD_VERT = /* glsl */`
varying vec2 vUv;
void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/** The layers (astro/world-air.js AIR) and the slant path through them; mu: cosine from the zenith, z: km above where one stands. */
export const AIR_CHUNK = /* glsl */`
uniform float uR;             // the planet's radius (km)
uniform vec3 uTau[3];         // each layer's vertical depth, its scale height (km), what it scatters on, and its phase function
uniform float uH[3];
uniform vec3 uW[3];
uniform vec4 uP[3];           // g, back, mix, is it a gas
uniform vec3 uAgain;          // how much light is scattered more than once
const float AGAIN_K = ${AGAIN.k.toFixed(3)}, AGAIN_UP = ${AGAIN.up.toFixed(3)};
float outward(float X, float mu) { float c = sqrt(max(1.5707963 * X, 0.0)), x = mu * c; return c * 2.7889 / (1.7889 * x + sqrt(max(x * x + 7.77796, 0.0))); }
float slant(float H, float z, float mu) {
    float X = (uR + z) / H, here = exp(-z / H);
    if (mu >= 0.0) return outward(X, mu) * here;
    float low = sqrt(max(1.0 - mu * mu, 0.0)) * X;
    return max(2.0 * outward(low, 0.0) * exp(min(uR / H - low, 30.0)) - outward(X, -mu) * here, 0.0);
}
vec3 depthTo(float z, float mu) {
    vec3 d = vec3(0.0);
    for (int i = 0; i < 3; i++) d += uTau[i] * slant(uH[i], z, mu);
    return d;
}
float hg(float g, float c) { return (1.0 - g * g) / pow(max(1.0 + g * g - 2.0 * g * c, 1e-4), 1.5); }
float phaseOf(vec4 p, float c) { return p.w > 0.5 ? 0.75 * (1.0 + c * c) : p.z * hg(p.x, c) + (1.0 - p.z) * hg(p.y, c); }
`;

/** Where a direction lies in the maps: u from the Sun's azimuth (0) to the far side (1), v the altitude, finer toward the horizon. */
export const LOOK_CHUNK = /* glsl */`
uniform sampler2D uSkyA;      // gas and light scattered again
uniform sampler2D uSkyB;      // haze, to be multiplied with its phase function
uniform vec4 uHaze;           // that function
float hgL(float g, float c) { return (1.0 - g * g) / pow(max(1.0 + g * g - 2.0 * g * c, 1e-4), 1.5); }
// d, sun: unit vectors in local axes (east, north, up)
vec3 airLight(vec3 d, vec3 sun) {
    float alt = asin(clamp(d.z, -1.0, 1.0)) / 1.5707963, l = length(d.xy), s = length(sun.xy);
    float c = l > 1e-5 && s > 1e-5 ? clamp(dot(d.xy, sun.xy) / (l * s), -1.0, 1.0) : 0.0;
    vec2 uv = vec2(acos(clamp(c, -1.0, 1.0)) / 3.14159265, 0.5 + 0.5 * sign(alt) * sqrt(abs(alt)));
    float cs = clamp(dot(d, sun), -1.0, 1.0);
    return textureLod(uSkyA, uv, 0.0).rgb + textureLod(uSkyB, uv, 0.0).rgb * (uHaze.z * hgL(uHaze.x, cs) + (1.0 - uHaze.z) * hgL(uHaze.y, cs));
}
`;

/** One of the two maps (HAZE: the second). */
export const SKYMAP_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform float uSunMu;         // sine of the Sun's altitude
uniform float uReach;         // as high as the air counts (km)
uniform float uFloor;         // as deep as one sees down (km, negative)
uniform vec3 uMean;           // the whole sky's light, which the low air scatters once more
${AIR_CHUNK}
void main() {
    float az = vUv.x * 3.14159265, v = vUv.y * 2.0 - 1.0, alt = sign(v) * v * v * 1.5707963;
    float mu = sin(alt), ch = cos(alt), cs = sqrt(max(1.0 - uSunMu * uSunMu, 0.0)), cosS = mu * uSunMu + ch * cs * cos(az);
    float b = uR * mu, far = -b + sqrt(max(b * b + 2.0 * uR * uReach + uReach * uReach, 0.0));
    float down = b * b + 2.0 * uR * uFloor + uFloor * uFloor;
    if (mu < 0.0 && down > 0.0) far = min(far, -b - sqrt(max(down, 0.0)));
    vec3 sum = vec3(0.0), dep = vec3(0.0);
    float t0 = 0.0;
    for (int i = 0; i < STEPS; i++) {
        float q = (float(i) + 1.0) / float(STEPS), t1 = far * q * q, t = 0.5 * (t0 + t1), dt = t1 - t0;
        t0 = t1;
        // (r − R without the big numbers.)
        float z = (t * t + 2.0 * b * t) / (sqrt(max(uR * uR + t * t + 2.0 * b * t, 1.0)) + uR);
        float m = clamp((uR * uSunMu + t * cosS) / (uR + z), -1.0, 1.0);
        #ifdef HAZE
        vec3 T = exp(-min(depthTo(z, m), vec3(80.0)));
        #else
        vec3 T = exp(-min(depthTo(z, m), vec3(80.0))), U = exp(-AGAIN_K * min(depthTo(z + AGAIN_UP * uH[0], m), vec3(80.0)));
        #endif
        vec3 all = vec3(0.0), one = vec3(0.0), lost = vec3(0.0);
        for (int k = 0; k < 3; k++) {
            vec3 e = uTau[k] / uH[k] * exp(-z / uH[k]), s = e * uW[k];
            lost += e;
            all += s;
            #ifdef HAZE
            if (uP[k].w < 0.5) one += s;
            #else
            if (uP[k].w > 0.5) one += s * phaseOf(uP[k], cosS);
            #endif
        }
        #ifdef HAZE
        vec3 j = one * T;
        #else
        vec3 j = one * T + all * (uAgain * U + 4.0 * uMean * exp(-max(z, 0.0) / (2.0 * uH[0])));
        #endif
        vec3 d = lost * dt;
        sum += j * dt * exp(-dep) * (1.0 - exp(-d)) / max(d, vec3(1e-7));
        dep += d;
    }
    gl_FragColor = vec4(sum * 0.25, 1.0);
}
`;

/** A ball about the eye in local axes (x east, y north, z up), at infinity. */
export const DOME_VERT = /* glsl */`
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

/** Rings: a plane through the planet's middle, seen from its cloud tops. Lengths in equatorial radii. */
const RINGS_CHUNK = /* glsl */`
#ifdef RINGS
uniform sampler2D uRings;     // (depth, glow) along the radius
uniform vec4 uRingSpan;       // inner, outer, the eye's distance from the middle, the globe's flattening
uniform vec3 uRingPole;
uniform vec3 uRingLight;      // colour and brightness
vec4 ringsSeen(vec3 d, vec3 sun) {
    vec3 o = vec3(0.0, 0.0, uRingSpan.z), P = uRingPole;
    float op = dot(o, P), dp = dot(d, P);
    if (abs(dp) < 1e-5 || op * dp >= 0.0) return vec4(0.0);
    vec3 q = o - d * (op / dp);
    float r = length(q), x = (r - uRingSpan.x) / (uRingSpan.y - uRingSpan.x);
    if (x <= 0.0 || x >= 1.0) return vec4(0.0);
    // As coarse along the radius as a pixel is wide there.
    vec2 prof = textureGrad(uRings, vec2(x, 0.5), vec2(dFdx(x), 0.0), vec2(dFdy(x), 0.0)).rg;
    float mu = max(abs(dp), 0.02), sp = dot(sun, P), m0 = max(abs(sp), 0.01), tau = prof.x;
    float a = 1.0 - exp(-tau / mu);
    // Lit from the side one is on, or shining through from the other.
    float same = sp * op > 0.0 ? 1.0 : 0.0;
    float front = m0 / (mu + m0) * (1.0 - exp(-tau * (1.0 / mu + 1.0 / m0)));
    float k = 1.0 / m0 - 1.0 / mu, through_ = abs(k) < 0.02 ? tau / mu * exp(-tau / mu) : m0 / (mu - m0) * (exp(-tau / mu) - exp(-tau / m0));
    float I = mix(max(through_, 0.0) * 0.8 + 0.02 * a, front, same);
    // The particles throw light back: brightest away from the Sun; the dust between them forward.
    float c = clamp(dot(d, sun), -1.0, 1.0);
    I *= 0.62 + 0.55 * pow(max(0.5 - 0.5 * c, 0.0), 1.5);
    I += prof.y * 0.05 * pow(max(0.5 + 0.5 * c, 0.0), 12.0);
    // The planet's shadow on them, as soft as the Sun is wide; the globe is a ball once it is stretched along its axis.
    float st = 1.0 / max(1.0 - uRingSpan.w, 0.1);
    vec3 qs = q + P * (dot(q, P) * (st - 1.0)), ss = normalize(sun + P * (dot(sun, P) * (st - 1.0)));
    float along = dot(qs, ss), off = length(qs - ss * along), lit = along > 0.0 ? 1.0 : smoothstep(0.9985, 1.003, off);
    return vec4(uRingLight * (I * (lit + 0.006)), a);
}
#endif
`;

/** The air overhead by day, at dusk and by night. Local axes: east, north, up. */
export const DOME_FRAG = /* glsl */`
varying vec3 vDir;
uniform vec3 uSun;
uniform float uLight;         // the eye's exposure
uniform float uFade;
uniform vec3 uTint;           // the grade: what a camera there would be set to
uniform vec3 uAirTau;
${FINITE_CHUNK}${LOOK_CHUNK}${RINGS_CHUNK}
vec3 shown(vec3 c) {
    c *= uLight * uTint;
    // Only the Sun itself may burn.
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    return l > 0.6 ? c * ((0.6 + (l - 0.6) / (1.0 + (l - 0.6) / 0.9)) / l) : c;
}
void main() {
    vec3 d = normalize(vDir), c = airLight(d, uSun);
    #ifdef RINGS
    // Drawn over the stars: what is dense hides them, and the air before the rings shines as it does beside them.
    vec4 ring = ringsSeen(d, uSun);
    if (ring.a <= 0.0 && dot(ring.rgb, vec3(1.0)) <= 0.0) discard;
    vec3 both = shown(c + ring.rgb * exp(-uAirTau / max(d.z + 0.012, 0.012)));
    gl_FragColor = vec4(pcFinite(both), 1.0);
    #else
    gl_FragColor = vec4(pcFinite(shown(c) * uFade), 1.0);
    #endif
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #ifdef RINGS
    // Less the sky they stand before, which is there already: taken after the curve, or on the direct path, which mixes what has been through it, a trace of light by day would burn.
    vec4 sky = vec4(pcFinite(shown(c)), 1.0);
    #ifdef TONE_MAPPING
    sky.rgb = toneMapping(sky.rgb);
    #endif
    gl_FragColor = vec4(gl_FragColor.rgb - (1.0 - ring.a) * linearToOutputTexel(sky).rgb, ring.a) * uFade;
    #endif
}
`;

/**
 * Venus (Venera 9, 10, 13, 14): sixty kilometres of cloud let a soft light through that the dense gas below turns orange. No Sun, only a side that is a
 * little brighter; towards the horizon all goes over into the one colour of the air. `venusSky` is what the ground fades into too.
 */
export const VENUS_CHUNK = /* glsl */`
uniform float uDay;           // how much light comes down
uniform vec2 uFlow;           // the clouds' way (turns)
float vHash(vec2 p) { uvec2 q = uvec2(ivec2(p) + 32768) * uvec2(1597334673u, 3812015801u); uint n = (q.x ^ q.y) * 1597334673u; return float(n >> 8) * (1.0 / 16777216.0); }
float vNoise(vec2 p) {
    vec2 i = floor(p), f = p - i;
    f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(mix(vHash(i), vHash(i + vec2(1.0, 0.0)), f.x), mix(vHash(i + vec2(0.0, 1.0)), vHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
vec3 venusSky(vec3 d) {
    float up = max(d.z, 0.0), toward = 0.5 + 0.5 * dot(normalize(vec3(d.xy, max(d.z, 0.0) + 0.25)), normalize(vec3(uSun.xy, max(uSun.z, 0.0) + 0.25)));
    // An overcast sky is three times as bright overhead as at the horizon, but here the gas itself glows with what it scatters.
    float over = (0.80 + 0.34 * up) * (0.86 + 0.30 * toward * toward);
    vec3 c = mix(vec3(0.86, 0.43, 0.125), vec3(1.0, 0.60, 0.235), smoothstep(0.0, 0.7, up));
    // The deck's own shapes, next to nothing of them comes through.
    vec2 q = d.xy / (up + 0.30);
    float w = vNoise(q * 1.1 + uFlow * vec2(1.0, 0.2) + 7.0), n = 0.6 * vNoise(vec2(q.x * 0.9, q.y * 2.6) + uFlow + 1.7 * w) + 0.4 * vNoise(vec2(q.x * 2.3, q.y * 6.1) + 1.6 * uFlow + 2.1 * w);
    float seen = smoothstep(0.02, 0.45, up);
    c *= 1.0 + 0.16 * seen * (n - 0.5);
    return c * (over * uDay);
}
`;
export const VENUS_FRAG = /* glsl */`
varying vec3 vDir;
uniform vec3 uSun;
uniform float uFade;
${FINITE_CHUNK}${VENUS_CHUNK}
void main() {
    gl_FragColor = vec4(pcFinite(venusSky(normalize(vDir))), uFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;
