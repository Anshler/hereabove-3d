/**
 * GLSL for lightning (render/storm.js): the bolt, a crooked channel of some hundred short pieces, each a capsule in the picture.
 * What the flash does to the cloud is in weather.glsl.js, what it does to land, water and mist in ground.glsl.js (skyAt) and
 * scenery.glsl.js (indirect). And hail: grains of ice among the rain, which leap up from the ground once or twice and lie there.
 */
import { HIDDEN_CHUNK } from './rain.glsl.js';

export const BOLT_VERT = /* glsl */`
attribute vec4 iFrom;      // a piece of the channel, metres about the viewer; how wide it is there (the main channel 1)
attribute vec4 iTo;
attribute float iTwig;     // 0 the main channel, 1 a branch
uniform vec2 uRes;
uniform float uEyeM;
uniform vec4 uBolt;        // its light; what is left of its branches; how high the cloud's base is (m); px a kilometre off
uniform vec2 uAir;         // lost on the way, per metre; how much its foot is lost in the rain
varying vec3 vQ;           // px along the piece, across it, how long that is
varying vec2 vW;           // half as wide as it is (px), its light
varying vec3 vThin;
void main() {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vQ = vThin = vec3(0.0);
    vW = vec2(0.0);
    mat3 V = mat3(viewMatrix) * mat3(modelMatrix);
    vec3 a = V * vec3(iFrom.xy, iFrom.z - uEyeM), b = V * vec3(iTo.xy, iTo.z - uEyeM);
    if (max(a.z, b.z) > -5.0) return;
    vec2 P = vec2(projectionMatrix[0][0], projectionMatrix[1][1]), off = projectionMatrix[2].xy;
    vec2 sa = (a.xy * P / -a.z - off) * 0.5 * uRes, sb = (b.xy * P / -b.z - off) * 0.5 * uRes, u = sb - sa;
    float l = length(u), end = position.y * 0.5 + 0.5, far = length(mix(a, b, end)), z = mix(iFrom.z, iTo.z, end);
    float px = mix(iFrom.w, iTo.w, end) * uBolt.w / pow(max(far * 0.001, 0.4), 0.7), fine = clamp(uRes.y / 720.0, 1.0, 2.2);
    // (Finer than a pixel it is fainter, not wider.)
    float wide = clamp(px, 1.0, 4.5) * fine, wing = 0.5 * wide + 7.0 * fine;
    u = l > 1e-3 ? u / l : vec2(0.0, 1.0);
    vQ = vec3(end * l + position.y * wing, position.x * wing, l);
    vW = vec2(0.5 * wide, uBolt.x * min(px, 1.0) * mix(1.0, uBolt.y, iTwig) * (1.0 - smoothstep(uBolt.z - 120.0, uBolt.z + 300.0, z)) * mix(1.0, smoothstep(-20.0, 260.0, z), uAir.y));
    vThin = exp(-far * uAir.x * vec3(0.92, 1.0, 1.12));
    vec2 at = mix(sa, sb, end) + u * position.y * wing + vec2(-u.y, u.x) * position.x * wing;
    float w = mix(-a.z, -b.z, end);
    gl_Position = vec4(at / uRes * 2.0, clamp(0.45 * (160000.25 - 80000.0 / w) / 159999.75 - 0.55, -1.0, 1.0), 1.0);      // (sceneryClip's depth)
}
`;
/** The brighter of the two stays (MaxEquation): pieces that overlap make no beads. */
export const BOLT_FRAG = /* glsl */`
varying vec3 vQ;
varying vec2 vW;
varying vec3 vThin;
void main() {
    float d = length(vec2(max(max(-vQ.x, vQ.x - vQ.z), 0.0), vQ.y)), out1 = max(d - vW.x, 0.0) / max(vW.x, 0.5);
    float core = clamp(vW.x + 0.5 - d, 0.0, 1.0);
    // White where it is hot, violet at its rim: the light of nitrogen.
    vec3 c = vec3(0.72, 0.80, 1.30) * core * 9.0 + vec3(0.32, 0.30, 1.0) * (0.85 * exp(-out1 * 1.1) + 0.10 * exp(-out1 * 0.32));
    gl_FragColor = vec4(c * vThin * vW.y, 0.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

/** Over the finished picture, like the drops (rainfall.js RainPass). */
export const HAIL_VERT = /* glsl */`
attribute vec4 iSeed;
uniform vec2 uRes;
uniform float uTime;
uniform vec4 uHail;        // how much of it falls; the wind (m/s, local); is the ground near enough to see them leap?
uniform sampler2D uMap;    // the ground map, whose fourth channel is lamplight; the ground's height
uniform sampler2D uBare;
uniform vec3 uMapM;        // the map's width (m), the eye's height (m), night
uniform vec4 uEye;         // where the eye is on it (local m)
varying vec3 vQ;           // px along its way, across, how long that is
varying vec4 vW;           // half as wide as it is (px), how much it hides, lamplight, metres along the view
void main() {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vQ = vec3(0.0);
    vW = vec4(0.0);
    float r1 = fract(iSeed.w * 91.7), r2 = fract(iSeed.w * 417.3), P0 = 2.6 + 3.4 * r1, T = uTime / P0 + iSeed.x * 7.0, n = floor(T), t = (T - n) * P0;
    if (fract(iSeed.y * 7.31 + n * 0.618034) > uHail.x) return;
    // Its place on the ground, another one each time; most of them close by.
    float a = 6.2831853 * fract(iSeed.y + n * 0.7548777), rho = 0.9 + 13.0 * pow(max(fract(iSeed.z + n * 0.5698403), 0.0), 1.3), z0 = 0.0;
    vec2 at = vec2(cos(a), sin(a)) * rho, go = vec2(cos(a * 17.0 + n), sin(a * 17.0 + n)) * (0.3 + 0.8 * r2) + 0.06 * uHail.yz;
    if (uMapM.x > 0.0) z0 = textureLod(uBare, (at + uEye.xy) / uMapM.x + 0.5, 0.0).r;
    // Down at some 14 m/s, then a hop of a hand's breadth or two, a small one, and still.
    const float DOWN = 0.62;
    float up = 0.05 + 0.26 * r2 * r2, h1 = 2.0 * sqrt(max(up, 0.0) / 4.9), h2 = 0.36 * h1, s = t - DOWN, v = 0.0, z;
    vec2 p = at;
    if (s < 0.0 || uHail.w < 0.5) { z = -14.0 * s; p += 0.45 * uHail.yz * s; v = -14.0; if (uHail.w < 0.5) z0 += uMapM.y - 5.0; }
    else {
        float q = s < h1 ? s : s - h1, h = s < h1 ? h1 : h2;
        z = q < h ? 4.9 * q * (h - q) : 0.0;
        v = q < h ? 4.9 * (h - 2.0 * q) : 0.0;
        p += go * min(s, h1 + h2);
    }
    vec3 w = vec3(p, z0 + z + 0.006 - uMapM.y), way = vec3(s < 0.0 ? 0.45 * uHail.yz : go * step(0.02, abs(v)), v) * 0.009;
    mat3 V = mat3(viewMatrix) * mat3(modelMatrix);
    vec3 e = V * w, b = V * (w - way);
    if (min(-e.z, -b.z) < 0.35) return;
    vec2 P = vec2(projectionMatrix[0][0], projectionMatrix[1][1]), off = projectionMatrix[2].xy;
    vec2 sa = (e.xy * P / -e.z - off) * 0.5 * uRes, sb = (b.xy * P / -b.z - off) * 0.5 * uRes, u = sa - sb;
    float l = length(u), px = mix(0.0032, 0.0085, r2 * r2) * P.y * 0.5 * uRes.y / length(w), fine = clamp(uRes.y / 720.0, 1.0, 2.2), wide = clamp(px, 0.7 * fine, 7.0 * fine);
    u = l > 1e-3 ? u / l : vec2(0.0, 1.0);
    l = min(l, 5.0 * wide);
    vQ = vec3((position.y * 0.5 + 0.5) * l + position.y * (wide + 1.0), position.x * (wide + 1.0), l);
    // (It melts into the wet, or the next one takes its place.)
    vW = vec4(wide, min(px / wide, 1.0) * smoothstep(0.5, 1.1, length(w)) * (1.0 - smoothstep(P0 - 0.8, P0, t)) * wide / (wide + 0.35 * l), 0.0, -e.z);
    if (uMapM.x > 0.0) vW.z = textureLod(uMap, (p + uEye.xy) / uMapM.x + 0.5, 2.0).a * uMapM.z;
    vec2 to = sa - u * l + u * vQ.x + vec2(-u.y, u.x) * vQ.y;
    gl_Position = vec4(to / uRes * 2.0, clamp(0.45 * (160000.25 - 80000.0 / vW.w) / 159999.75 - 0.55, -1.0, 1.0), 1.0);      // (sceneryClip's depth)
}
`;
/** Premultiplied. */
export const HAIL_FRAG = /* glsl */`
uniform vec3 uHailCol;     // the sky's light on it
varying vec3 vQ;
varying vec4 vW;
${HIDDEN_CHUNK}
void main() {
    float d = length(vec2(max(max(-vQ.x, vQ.x - vQ.z), 0.0), vQ.y)), a = clamp(vW.x + 0.5 - d, 0.0, 1.0) * vW.y;
    if (a <= 0.0 || hidden(vW.w)) discard;
    // (Milky ice, a little darker at its rim.)
    gl_FragColor = vec4((uHailCol + vec3(1.0, 0.62, 0.30) * vW.z * 1.2) * (1.0 - 0.35 * d * d / (vW.x * vW.x + 0.25)), 1.0) * a;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;
