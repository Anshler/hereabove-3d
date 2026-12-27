/**
 * GLSL for rain over the real surroundings (render/weather.js says how much and how it slants).
 *  - RINGS_CHUNK: the rings and splashes on wet ground, read by the ground itself (scenery.glsl.js) and by the mirrored
 *    rays of the air pass (render/air.js), so that a lamp's reflection breaks where a drop falls.
 *  - SHEETS_CHUNK: the rain too far off for its drops to be seen, laid over the scene with its air (air.js LAY_FRAG).
 *  - STREAK_*: the drops themselves (render/rainfall.js), each as long as its way while a picture is taken and as thin as it is:
 *    one finer than a pixel is drawn fainter, not wider. About the viewer they are seen by what they bend, the picture
 *    behind and beside them; about every lamp there is a swarm of them, which it lights.
 *  - FALL_*: snow (render/weather.js), and the ice crystals of a still, bright frost; HALO_CHUNK: their ring round the Sun.
 */
export const RINGS_CHUNK = /* glsl */`
vec2 rnd2(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); q += dot(q, q.yzx + 33.33); return fract((q.xx + q.yz) * q.zy); }
// Tilt of the water (xy) and the splash (z) at p (m), for rain of strength k at time t (s).
vec3 rings(vec2 p, float k, float t) {
    vec3 o = vec3(0.0);
    for (int i = 0; i < 3; i++) {
        float c = 0.21 + 0.13 * float(i);
        vec2 g = p / c + 7.7 * float(i), id = floor(g), h = rnd2(id + 31.0 * float(i));
        float T = t * (1.25 - 0.18 * float(i)) + h.x * 9.0, n = floor(T), age = T - n;
        vec2 h2 = rnd2(id + n * 1.37 + 5.0), v = fract(g) - 0.5 - (h2 - 0.5) * 0.44;
        if (fract(h.y + n * 0.618) > k * (0.35 + 0.65 * k)) continue;         // (a light rain: here one, there one)
        float r = max(length(v), 1e-4), d = (r - age * 0.46) / (0.035 + 0.05 * age), fall = (1.0 - age) * (1.0 - age) * (1.0 - smoothstep(0.40, 0.5, r));
        o.xy += v / r * d * exp(-d * d) * fall * 2.3;
        float crown = (r - 0.010 - 0.24 * age) / 0.011;                     // a rim that jumps up, opens and tears
        o.z += exp(-crown * crown) * (1.0 - smoothstep(0.0, 0.13, age)) * (0.55 + 0.45 * sin(55.0 * v.x + 43.0 * v.y + 40.0 * h2.x));
    }
    return o;
}
`;

export const SHEETS_CHUNK = /* glsl */`
uniform vec4 uRain;        // strength 0…1, how far it has fallen (m), time (s), night
uniform vec3 uRainA;       // against the fall, in view space, and two axes across it
uniform vec3 uRainB;
uniform vec3 uRainC;
uniform vec3 uRainCol;     // the sky's light in a drop
uniform vec4 uRainP;       // the projection: P00, P11, P20, P21
float rnd(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
// Sheets of rain, darker and lighter as the gusts pass through.
vec3 sheets(vec3 c, vec2 uv, float dist) {
    vec3 ray = vec3((uv * 2.0 - 1.0 + uRainP.zw) / uRainP.xy, -1.0), e = normalize(ray);
    float up = dot(e, uRainA), side = sqrt(max(1.0 - up * up, 1e-4)), az = atan(dot(e, uRainB), dot(e, uRainC)) / 6.2831853 + 0.5;
    float far = min(dist * length(ray), 420.0);
    if (far < 9.0) return c;
    float g = 0.0, a = az * 6.2831853;
    for (int k = 0; k < 2; k++) {
        float f = k == 0 ? 7.0 : 23.0, u = az * f * 4.0 + uRain.z * (k == 0 ? 0.10 : 0.19) + up * 1.6, i0 = floor(u), w = u - i0;
        w = w * w * (3.0 - 2.0 * w);
        g += mix(rnd(vec2(mod(i0, f * 4.0), f)), rnd(vec2(mod(i0 + 1.0, f * 4.0), f)), w) * (k == 0 ? 0.65 : 0.35);
    }
    // The grain of the sheets: threads along the fall, two sizes, streaming down.
    float v = up / side, q = az * 900.0, q2 = az * 340.0;
    float th = rnd(vec2(floor(q), floor(v * 14.0 + uRain.y * 0.9 + rnd(vec2(floor(q), 1.0)) * 20.0))) * 0.6 + rnd(vec2(floor(q2), floor(v * 5.0 + uRain.y * 0.5 + rnd(vec2(floor(q2), 2.0)) * 20.0))) * 0.4;
    float veil = (1.0 - exp(-far * (0.0007 + 0.0030 * uRain.x) * (0.45 + 1.1 * g))) * smoothstep(0.10, 0.42, side);
    return mix(c, uRainCol * (0.72 + 0.42 * th + 0.35 * g), veil * uRain.x * 0.62);
}
`;

/** Does something of the scene stand before a drop `w` metres off? (Over the finished picture; in the scene the depth buffer knows.) */
export const HIDDEN_CHUNK = /* glsl */`
#ifdef OVER
uniform highp sampler2D tDepth;
uniform vec2 uRes;
const float A = (160000.0 + 0.25) / (160000.0 - 0.25), B = 2.0 * 160000.0 * 0.25 / (160000.0 - 0.25);
bool hidden(float w) {
    float d = textureLod(tDepth, gl_FragCoord.xy / uRes, 0.0).x;
    return d < 0.4501 && B / max(A - ((d * 2.0 - 1.0) + 0.55) / 0.45, 1e-6) < w;
}
#else
bool hidden(float w) { return false; }
#endif
`;

/** OVER: laid over the finished picture (rainfall.js RainPass); without it a part of the scene (the low tier). */
export const STREAK_VERT = /* glsl */`
attribute vec4 iSeed;
attribute vec4 iLamp;      // the lamp it falls beside (local m) and that one's turn; below 0: it falls about the viewer
uniform vec3 uFall;        // the way it falls and two axes across, local (x east, y north, z up)
uniform vec3 uFallB;
uniform vec3 uFallC;
uniform vec3 uRainCol;
uniform vec4 uRainK;       // how far it has fallen (m); how long a streak is (m); how many of the drops there are (about a lamp more); how clear they are
uniform vec4 uRainL;       // lamplight; which lamps are on (night); mist per metre in w
uniform vec4 uEye;         // where the eye is among the lamps (local m)
uniform vec4 uNear[NEAR_LAMPS];    // the lamps close by, as iLamp
uniform vec2 uRes;
varying vec3 vS;           // px across, 0…1 along, half the width
varying vec2 vW;           // metres along the view; how much it hides
varying vec3 vLit;         // lamplight in it
#ifdef OVER
uniform sampler2D tPic;
varying vec3 vRound;       // what stands about it
varying vec2 vBend;
#endif
// What a lamp (l, from the eye) throws to the eye through a drop at p: mostly onward, so most where it hangs before the lamp.
float thrown(vec4 l, vec3 p) {
    vec3 d = p - (l.xyz - uEye.xyz);
    float e = dot(d, d), c = -dot(d, p) * inversesqrt(max(e * dot(p, p), 1e-6));
    return step(l.w * 0.5, uRainL.y) * (0.20 + 1.3 * pow(max(0.5 + 0.5 * c, 0.0), 2.5)) / (e + 0.15);
}
void main() {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    float r1 = fract(iSeed.w * 91.7), r2 = fract(iSeed.w * 417.3), most = 0.0;
    vS = vLit = vec3(0.0);
    vW = vec2(0.0);
    #ifdef OVER
    vRound = vec3(0.0);
    vBend = vec2(0.0);
    #endif
    bool lamp = iLamp.w >= 0.0;
    if (fract(iSeed.w * 7.31) > (lamp ? pow(max(uRainK.z, 0.0), 0.75) : uRainK.z)) return;
    if (lamp && uRainL.x * step(iLamp.w * 0.5, uRainL.y) <= 0.0) return;
    // Its own line down through the air, another one each time it comes round again.
    float rho = 1.1 + 15.0 * pow(max(iSeed.z, 0.0), 1.25), H = lamp ? 6.5 : max(9.0, 2.6 * rho), T = iSeed.x * 17.0 + uRainK.x * (0.86 + 0.28 * r1) / H, n = floor(T), at = T - n;
    if (lamp) rho = 0.16 + 4.4 * pow(max(fract(iSeed.z + n * 0.7548777), 0.0), 1.7);
    float a = 6.2831853 * fract(iSeed.y + n * 0.6180340);
    vec3 fall = uFall + uFallB * 0.05 * (r1 - 0.5) + uFallC * 0.05 * (r2 - 0.5), p = (uFallB * cos(a) + uFallC * sin(a)) * rho + fall * (at - 0.5) * H;
    if (lamp) p += iLamp.xyz - uEye.xyz;
    mat3 V = mat3(viewMatrix) * mat3(modelMatrix);
    // (Far off one streak stands for several drops in a line, or they would be sparks.)
    float far = max(1.0, length(p) * 0.08);
    vec3 way = fall * uRainK.y * far * (0.75 + 0.5 * r2), q = V * p, b = q - V * way;
    if (min(-q.z, -b.z) < 0.4) return;
    vec2 P = vec2(projectionMatrix[0][0], projectionMatrix[1][1]), off = projectionMatrix[2].xy;
    vec2 sa = (q.xy * P / -q.z - off) * 0.5 * uRes, sb = (b.xy * P / -b.z - off) * 0.5 * uRes, u = sa - sb, m = max(abs(sa), abs(sb)) / uRes;
    if (max(m.x, m.y) > 0.75) return;
    float l = length(u), r = length(p), fine = clamp(min(uRes.x, uRes.y) / 720.0, 1.0, 2.2);
    // As wide as it is, up to 2 mm (light rain has the smaller drops), but never finer than the pixels: then it is fainter.
    float px = min(mix(0.0006, 0.0020, r2 * r2) * (0.72 + 0.28 * uRainK.z) * P.y * 0.5 * uRes.y / r, 1.5 * fine), wide = max(px, fine), part = sqrt(max(px / wide, 0.0));
    u = l > 1e-3 ? u / l : vec2(0.0, 1.0);
    vec2 v = vec2(-u.y, u.x);
    vS = vec3(position.x * (0.5 * wide + 1.0), position.y * 0.5 + 0.5, 0.5 * wide);
    vW = vec2(mix(-b.z, -q.z, vS.y), part * smoothstep(1.0, 2.2, r) * uRainK.w);
    // It comes and goes softly at the ends of its line.
    float ends = smoothstep(0.0, 0.12, at) * (1.0 - smoothstep(0.88, 1.0, at));
    vW.y *= ends;
    if (uRainL.x > 0.0) {
        vec3 here = p - way * (1.0 - vS.y);
        if (lamp) most = thrown(iLamp, here);
        else for (int i = 0; i < NEAR_LAMPS; i++) most += thrown(uNear[i], here);
        most *= uRainL.x * exp(-uRainL.w * r) * ends * uRainK.w * part * 6.0 / far;
        vLit = mix(vec3(1.0, 0.60, 0.28), vec3(1.0, 0.80, 0.54), min(most, 1.0)) * most / (1.0 + 0.35 * most);
    }
    vec2 at2 = mix(sb, sa, vS.y) + u * (vS.y * 2.0 - 1.0) * 0.5 + v * vS.x;
    #ifdef OVER
    // A drop looks round nearly half the world: a light beside it shows in it as well as one behind.
    vec2 c0 = (sa + sb) * 0.5 / uRes + 0.5;
    float day = 1.0 - uRainL.y, peak = 0.0;
    for (int i = 0; i < 5; i++) {
        float t = 6.2831853 * fract(r1 + float(i) * 0.618034), k = 0.02 + 0.030 * float(i);
        vec3 c = min(textureLod(tPic, clamp(c0 + vec2(cos(t) * uRes.y / uRes.x, sin(t) + 0.8 * day) * k, 0.003, 0.997), 0.0).rgb, vec3(3.0));
        vRound += c * 0.2;
        peak = max(peak, c.g);
    }
    // By night it shows what lamps and windows stand about. By day it brings the sky's light down before walls and leaves, and is lost before the sky itself.
    float sky = max(peak, 1.8 * uRainCol.g);
    vec3 pale = 0.25 * vRound + 0.85 * uRainCol * min(sky / max(uRainCol.g, 1e-4), 6.0);
    vRound = mix(vRound * 1.3 + uRainCol * 0.5, pale * min(1.0, 0.9 * sky / max(pale.g, 1e-4)), day);
    vBend = (u * (0.05 + 0.07 * r1) + v * 0.05 * (r2 - 0.5)) * vec2(uRes.y / uRes.x, 1.0);
    #endif
    gl_Position = vec4(at2 / uRes * 2.0, clamp(0.45 * (160000.25 - 80000.0 / vW.x) / 159999.75 - 0.55, -1.0, 1.0), 1.0);      // (sceneryClip's depth)
}
`;
/** Premultiplied. */
export const STREAK_FRAG = /* glsl */`
uniform vec3 uRainCol;
uniform vec4 uRainL;
varying vec3 vS;
varying vec2 vW;
varying vec3 vLit;
#ifdef OVER
uniform sampler2D tPic;
varying vec3 vRound;
varying vec2 vBend;
#endif
${HIDDEN_CHUNK}
void main() {
    if (hidden(vW.x)) discard;
    float a = clamp(vS.z + 0.5 - abs(vS.x), 0.0, 1.0) * smoothstep(0.0, 0.6, vS.y) * (1.0 - smoothstep(0.70, 1.0, vS.y));
    #ifdef OVER
    vec2 uv = gl_FragCoord.xy / uRes;
    // The picture behind it upside down, swinging past as it falls.
    vec3 seen = min(textureLod(tPic, clamp(uv + vBend * (1.0 - 2.0 * vS.y), 0.003, 0.997), 0.0).rgb, vec3(3.0));
    gl_FragColor = vec4((((0.2 + 0.25 * uRainL.y) * seen + vRound) * vW.y + vLit) * a, a * vW.y);
    #else
    // (Blended after the tone curve, and with no picture to look at: pale by day, by night little more than lamplight.)
    float day = 1.0 - uRainL.y;
    gl_FragColor = vec4((uRainCol * (0.8 + 2.4 * day) * vW.y + vLit) * a, a * vW.y * 0.7 * day);
    #endif
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

/**
 * Snow: quads about the eye (local metres) at their true size and depth, in three boxes one in the other: some before the very eye
 * and out of focus, most within a few metres, where a flake is still a dot of its own; one of those farther off stands for several.
 * A flake is open for a hundredth of a second and never drawn much longer than wide: a dot that falls, not a comet. In a still,
 * bright frost they are ice crystals that flash in the Sun as they turn (uDust). OVER: as for the drops.
 */
export const FALL_VERT = /* glsl */`
attribute vec4 iSeed;
uniform vec3 uSnowV;       // m/s, local axes
uniform vec3 uSnowO;       // how far it has gone (m)
uniform float uFlakeM;     // the largest flakes, across (m)
uniform float uDust;
uniform vec3 uSunL;
uniform float uTime;
uniform vec2 uRes;
uniform float uPxPerRad;
uniform float uPx;
uniform sampler2D uMap;    // the ground map, whose fourth channel is lamplight
uniform vec3 uMapM;        // its width (m; 0: none), the eye's height (m), night
uniform vec4 uEye;         // where the eye is on it (local m)
varying vec2 vQ;
varying float vA;
varying vec4 vFlake;       // 1 a flake, 2 a crystal; out of focus; lamplight; metres along the view
void main() {
    bool ice = uDust > 0.0;
    float r1 = fract(iSeed.w * 91.7), r2 = fract(r1 * 23.1), near = step(r1, 0.04), far = step(0.45, r1), pace = 0.8 + 0.4 * fract(r1 * 7.3);
    vFlake = vec4(ice ? 2.0 : 1.0, near, 0.0, 0.0);
    vec3 box = vec3(1.0, 1.0, 0.62) * (near > 0.0 ? 2.3 : far > 0.0 ? (ice ? 23.0 : 17.0) : 6.4), t = vec3(1.1, 0.9, 1.7), a = uTime * t + iSeed.xyz * 40.0, sway = vec3(1.0, 1.0, 0.3) * (ice ? 0.04 : 0.3);
    vec3 at01 = fract(iSeed.xyz + uSnowO * pace / box) - 0.5, q = at01 * box + sway * sin(a), way = (uSnowV * pace + sway * t * cos(a)) * 0.010;
    mat3 V = mat3(viewMatrix) * mat3(modelMatrix);
    vec4 ca = projectionMatrix * vec4(V * q, 1.0), cb = projectionMatrix * vec4(V * (q - way), 1.0);
    // (Many small ones, few large.)
    float r = length(q), px = 0.5 * uFlakeM * mix(0.45, 1.0, r2 * r2) * (1.0 + far) * uPxPerRad / r;
    vQ = position.xy;
    vA = smoothstep(0.45, 0.9, r) * (1.0 - smoothstep(0.80, 1.0, 2.0 * max(abs(at01.x), abs(at01.y))));
    if (ca.w < 0.3 || cb.w < 0.3 || vA <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vec2 sa = ca.xy / ca.w * uRes * 0.5, sb = cb.xy / cb.w * uRes * 0.5, u = sa - sb, at = sa;
    float l = length(u);
    u = l > 1e-3 ? u / l : vec2(0.0, 1.0);
    if (ice) {
        // A plate mirrors the Sun for a moment, most often when it hangs before it, or a halo's width beside it.
        float turn = degrees(acos(clamp(dot(q / r, uSunL), -1.0, 1.0))), ring = (turn - 22.5) / 2.5;
        vA *= uDust * pow(max(sin(uTime * (0.7 + 2.6 * iSeed.z) + iSeed.x * 90.0), 0.0), 24.0) * (0.10 + 1.5 * exp(-turn / 13.0) + 1.1 * exp(-ring * ring));
        at += position.xy * mix(1.2, 2.3, fract(r1 * 41.0)) * uPx;
    } else {
        // One finer than a pixel is drawn fainter, not wider.
        float w = max(px, 0.95 * uPx) + near * 0.009 * uPxPerRad * abs(1.0 / r - 0.45);
        l = min(l, 2.5 * w);
        vA *= max(min(1.3 * px * px / (w * w), 1.0), 0.20) * w / (w + 0.3 * l);
        at += u * (position.y * (w + 0.5 * l) - 0.5 * l) + vec2(-u.y, u.x) * position.x * w;
        if (uMapM.x > 0.0) vFlake.z = textureLod(uMap, (q.xy + uEye.xy) / uMapM.x + 0.5, 2.0).a * exp(-abs(q.z + uMapM.y - 2.6) / 3.0) * uMapM.z;
    }
    vFlake.w = ca.w;
    gl_Position = vec4(at / uRes * 2.0, clamp(0.45 * (160000.25 - 80000.0 / ca.w) / 159999.75 - 0.55, -1.0, 1.0), 1.0);      // (sceneryClip's depth)
}
`;
/** Premultiplied. */
export const FALL_FRAG = /* glsl */`
uniform vec4 uFlake;       // its light, and how much it hides
varying vec2 vQ;
varying float vA;
varying vec4 vFlake;
${HIDDEN_CHUNK}
void main() {
    float d2 = dot(vQ, vQ), a = clamp(vA, 0.0, 1.0);
    if (d2 > 1.0 || hidden(vFlake.w)) discard;
    gl_FragColor = vFlake.x > 1.5 ? vec4(vec3(2.2, 2.35, 2.5) * exp(-3.0 * d2) * vA, 0.0)
        : vec4(uFlake.rgb + vec3(1.0, 0.62, 0.30) * vFlake.z * 1.6, uFlake.a) * a * mix(1.0 - smoothstep(0.25, 1.0, d2), 0.55 - 0.55 * smoothstep(0.10, 1.0, d2), vFlake.y);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

/** Ice crystals before the Sun (weather.glsl.js CLOUD_FRAG). */
export const HALO_CHUNK = /* glsl */`
uniform float uHalo;       // how much ice hangs before the Sun, or the Moon
uniform vec4 uHaloL;       // which of the two (local axes), and its light
// Light through ice prisms turns by 22 degrees and more, red least: a ring with a sharp, faintly red inner edge. Plates that float
// level throw it to both sides at the Sun's own height, the farther out the higher it stands. (rgb: light to add)
vec3 iceHalo(vec3 d, vec3 sun) {
    float c = dot(d, sun);
    if (c > 0.9455 || c < 0.6691) return vec3(0.0);          // (19 and 48 degrees)
    float turn = degrees(acos(clamp(c, -1.0, 1.0)));
    vec3 at = turn - vec3(21.65, 21.85, 22.05);
    vec3 ring = smoothstep(vec3(-0.35), vec3(0.45), at) * exp(-max(at, 0.0) / 1.9);
    float ch = max(length(sun.xy), 0.05), bent = sqrt(max(1.716 - sun.z * sun.z, 0.0)) / ch * 0.5;     // Bravais' index for rays that slant
    float side = 2.0 * degrees(asin(clamp(bent, 0.0, 0.999))) - 60.0, az = degrees(acos(clamp(dot(d.xy, sun.xy) / max(length(d.xy) * ch, 1e-4), -1.0, 1.0)));
    float off = degrees(asin(clamp(d.z, -1.0, 1.0)) - asin(clamp(sun.z, -1.0, 1.0)));
    vec3 in1 = az - side - vec3(-0.15, 0.1, 0.35);
    vec3 dog = smoothstep(vec3(-0.6), vec3(0.4), in1) * exp(-max(in1, 0.0) / vec3(2.9, 2.9, 3.3)) * exp(-off * off / 1.6) * (1.0 - smoothstep(0.34, 0.62, sun.z));
    return ring * (0.55 + 0.45 * smoothstep(-0.2, 0.9, off / 22.0)) * 0.30 + dog;
}
`;

/** The finished picture, into the target the drops are drawn in (uGlow: with the bloom it had). */
export const COPY_VERT = /* glsl */`
varying vec2 vUv;
void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;
export const COPY_FRAG = /* glsl */`
uniform sampler2D tPic;
uniform sampler2D tGlow;
uniform float uGlow;
uniform sampler2D tLit;    // the picture as lightning lights it, and how much of that there is (render/storm.js)
uniform float uLit;
varying vec2 vUv;
void main() {
    gl_FragColor = vec4(texture2D(tPic, vUv).rgb, 1.0);
    if (uLit > 0.0) gl_FragColor.rgb = mix(gl_FragColor.rgb, texture2D(tLit, vUv).rgb, uLit);
    if (uGlow > 0.5) { vec4 g = texture2D(tGlow, vUv); gl_FragColor.rgb += g.rgb * g.a; }
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;
