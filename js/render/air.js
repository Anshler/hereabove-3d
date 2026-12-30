/**
 * The air of the sky view's real surroundings, in screen space (postfx.js, between the scene and the
 * supersampling mean, medium tier up, only while render/scenery.js is on screen):
 *  - ambient occlusion: a soft, faint shade where walls, ground and roofs meet (high and max: render/ambient.js);
 *  - reflections: pixels whose alpha is below 1 mirror (render/shaders/scenery.glsl.js), and the
 *    mirrored ray is marched through the depth buffer, so wet streets and water show what is really
 *    there and no light runs under a building. Ripples too fine to be drawn lean every way: they draw
 *    a lit skyline out into long soft columns;
 *  - beams: the mist before the eye lit by the Sun or the Moon where the shadow atlas (render/sunshadow.js)
 *    lets them through, so light stands in the air between houses and leaves. The surfaces' own mist
 *    (ground.glsl.js mistLight) leaves this part out while the pass runs (uBeams);
 *  - the lamps' light hanging in the mist by night, once for all that stands behind it, the sky too.
 *
 * The rainbow is laid over it all: it stands wherever there is sunlit rain between the eye and what it sees, before far hills and not before near
 * walls (shaders/bow.glsl.js); in a mirror it is that of the mirrored ray.
 *
 * One pass works them out into a target of its own (rgb: light to add, a: what is left of the
 * surface). A second lays that over the scene into the composer's plain buffer, and the far sheets of rain over both
 * (shaders/rain.glsl.js; the drops come after the supersampling mean, which would string them like beads: render/rainfall.js).
 * Loaded with the surroundings: `mood.Air` hands the class to the post chain.
 * @module render/air
 */
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { FINITE_CHUNK } from './shaders/common.glsl.js';
import { RINGS_CHUNK, SHEETS_CHUNK } from './shaders/rain.glsl.js';
import { BANKS_CHUNK } from './shaders/fog.glsl.js';
import { BOW_CHUNK } from './shaders/bow.glsl.js';
import { NearLight, NEAR_CHUNK } from './ambient.js';

/** Work at most this many pixels; larger drawing buffers get a coarser pass. */
const MAX_PIXELS = 2.4e6;

const VERT = /* glsl */`
varying vec2 vUv;
void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const AIR_FRAG = /* glsl */`
${FINITE_CHUNK}
uniform sampler2D tScene;
uniform highp sampler2D tDepth;
uniform vec4 uProj;        // P00, P11, P20, P21
uniform vec2 uRes;
uniform vec3 uUpV;         // up, in view space
uniform vec3 uMist;
uniform vec4 uEye;         // where the eye is (local m); w: how high the ground lies there
uniform vec2 uWalk;        // shaders/winter.glsl.js
uniform float uSeed;
uniform vec3 uEastV;       // the local axes in view space
uniform vec3 uNorthV;
uniform vec3 uBeam;        // the light in the mist
uniform highp sampler2DShadow uCastMap;
uniform vec3 uCastX;
uniform vec3 uCastY;
uniform vec3 uCastS;
uniform vec2 uCastO;
uniform vec4 uCastE;
uniform vec4 uRain;
uniform vec3 uMiss;        // what a mirrored ray is taken to meet where the picture does not show it
uniform float uWet;        // the film on the streets, 0…1
uniform vec4 uMapM;        // the ground maps, near and far, whose fourth channel is lamplight: extent and cell (m)
uniform sampler2D uLampFar;
uniform float uLampK;      // how much of it the mist shows; 0 by day
uniform float uSway;       // how far the ripples of the moment's wind lean, at most (slope)
varying vec2 vUv;
${RINGS_CHUNK}${BOW_CHUNK}const float AO_MOST = 0.30;
const float A = (160000.0 + 0.25) / (160000.0 - 0.25), B = 2.0 * 160000.0 * 0.25 / (160000.0 - 0.25);
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
// Metres along the view axis (sceneryClip's depth, inverted); huge for the sky.
float metres(vec2 uv) {
    float d = textureLod(tDepth, uv, 0.0).x;
    return d > 0.4501 ? 1e6 : B / max(A - ((d * 2.0 - 1.0) + 0.55) / 0.45, 1e-6);
}
vec3 viewAt(vec2 uv, float w) { return vec3((uv * 2.0 - 1.0 + uProj.zw) * w / uProj.xy, -w); }
// Is a place in the air (local metres) in the light? One hard look at the shadow atlas.
float lit(vec3 p) {
    vec2 q = vec2(dot(p, uCastX), dot(p, uCastY)) - uCastO;
    float far = max(abs(q.x), abs(q.y));
    int i = far < uCastE.x * 0.95 ? 0 : far < uCastE.y * 0.95 ? 1 : far < uCastE.z * 0.95 ? 2 : 3;
    float E = uCastE[i];
    if (far > E * 0.97) return 1.0;
    return textureGrad(uCastMap, vec3(q / E * 0.25 + vec2(i & 1, i >> 1) * 0.5 + 0.25, 0.5 - dot(p, uCastS) / 6000.0), vec2(0.0), vec2(0.0));
}
${BANKS_CHUNK}// The lamplight in the mist as far as a surface r metres off along d (local axes), as shaders/scenery.glsl.js lampAir has it.
float lampHaze(vec3 d, float r, float j) {
    float far = min(r, 380.0), sum = 0.0, a = 0.0;
    for (int i = 0; i < LAMP_STEPS; i++) {
        float b = far * pow((float(i) + 0.35 + 0.65 * j) / float(LAMP_STEPS), 1.6), w = 0.45 * (b - a);
        vec2 q = uEye.xy + d.xy * b, at = abs(q);
        // Read as coarse as the step is long: a sharper read turns the jitter into a hatch.
        float l = max(at.x, at.y) < 0.455 * uMapM.x ? textureLod(uFogLamp, q / uMapM.x + 0.5, max(log2(max(w / uMapM.y, 1.0)), 3.5)).a
            : textureLod(uLampFar, q / uMapM.z + 0.5, max(log2(max(w / uMapM.w, 1.0)), 0.8)).a;
        sum += l * exp(-max(uEye.z - uEye.w + d.z * b - 2.0, 0.0) / 7.0 - uMist.x * b) * (b - a);
        a = b;
    }
    return sum;
}
vec2 uvOf(vec3 p) { return ((p.xy * uProj.xy) / max(-p.z, 1e-4) - uProj.zw) * 0.5 + 0.5; }
void main() {
    float w = metres(vUv), n0 = fract(ign(gl_FragCoord.xy) + uSeed);
    vec3 add = vec3(0.0);
    float ao = 1.0;
    if (w < 9e5) {
        vec2 px = 1.0 / uRes;
        vec3 P = viewAt(vUv, w), e = normalize(P);
        float r = length(P);
        float wl = metres(vUv - vec2(px.x, 0.0)), wr = metres(vUv + vec2(px.x, 0.0));
        float wd = metres(vUv - vec2(0.0, px.y)), wu = metres(vUv + vec2(0.0, px.y));
        vec3 dx = abs(wr - w) < abs(w - wl) ? viewAt(vUv + vec2(px.x, 0.0), wr) - P : P - viewAt(vUv - vec2(px.x, 0.0), wl);
        vec3 dy = abs(wu - w) < abs(w - wd) ? viewAt(vUv + vec2(0.0, px.y), wu) - P : P - viewAt(vUv - vec2(0.0, px.y), wd);
        vec3 N = cross(dx, dy);
        N = dot(N, N) > 1e-12 ? normalize(N) : uUpV;
        float clear = exp(-(uMist.x + uMist.z) * r);
        // Where surfaces meet, each hides a part of the other's sky: a soft shade over a metre or two on both,
        // faint (light bounces back) and fainter still where the Sun itself falls.
#if AO_TAPS > 0
        float R = 2.0, rp = R * uProj.y * 0.5 * uRes.y / w;
        if (rp > 1.5 && clear > 0.03) {
            rp = min(rp, 0.20 * uRes.y);
            float sum = 0.0;
            for (int i = 0; i < AO_TAPS; i++) {
                float k = (float(i) + 0.5 + 0.5 * n0) / float(AO_TAPS), a = 6.2831853 * (float(i) * 0.38196601 + n0);
                vec2 uv = vUv + vec2(cos(a), sin(a)) * k * rp * px;
                vec3 v = viewAt(uv, metres(uv)) - P;
                float d2 = dot(v, v);
                float near = max(1.0 - d2 / (R * R), 0.0);
                sum += max(dot(v, N) - 0.02 - 0.0015 * w, 0.0) * inversesqrt(d2 + 0.09) * near * near;
            }
            ao = mix(1.0, 1.0 - AO_MOST * min(2.4 * sum / float(AO_TAPS), 1.0) * (1.0 - 0.75 * smoothstep(0.10, 0.60, dot(texture(tScene, vUv).rgb, vec3(0.2126, 0.7152, 0.0722)))), clear);
        }
#endif
        float mirrorK = 1.0 - texture(tScene, vUv).a;
        if (mirrorK > 0.015) {
            // How far the pixel falls short of a full mirror (scenery.glsl.js k) says how rough its film is.
            // (Dry, only water mirrors: there it says how far the ripples lean. As the streets get wet the one goes over into the other.)
            float short1 = mirrorK / (clear * (0.05 + 0.95 * pow(clamp(1.0 + dot(e, uUpV), 0.0, 1.0), 5.0)));
            float matte = uWet <= 0.0 ? 0.0 : uWet * (1.0 - smoothstep(0.82, 0.97, short1)), dry = 1.0 - smoothstep(0.15, 0.5, uWet), sway = min(uSway, -0.2 * log(clamp(short1, 0.05, 1.0))) * dry;
            vec3 M = normalize(uUpV + (0.010 + 0.014 * uFogL.a) * vec3(n0 - 0.5, fract(n0 * 7.3) - 0.5, fract(n0 * 13.7) - 0.5));
            if (uRain.x > 0.0 && r < 15.0) {
                vec3 g = rings(vec2(dot(P, uEastV), dot(P, uNorthV)) + uEye.xy + uWalk, uRain.x, uRain.z) * 0.09 * (1.0 - smoothstep(4.0, 15.0, r)) * (1.0 - matte);
                M = normalize(M + uEastV * g.x + uNorthV * g.y);
            }
            vec3 D = reflect(e, M), low = D;
            // (The lowest of them see the foot of what stands there: that says how far it is.)
            if (sway > 0.002) low -= uUpV * min(1.5 * sway * fract(n0 * 3.7 + 0.2), max(dot(D, uUpV) - 0.004, 0.0));
            float t = 0.25 + 0.02 * r, step = 0.0, hit = 0.0, lid = 1.0, wide = mix(0.16, SSR_STEPS > 30 ? 0.20 : 0.27, dry);      // (dry, it is water, and the far shore a long way off)
            vec2 at = vUv;
            for (int i = 0; i < SSR_STEPS; i++) {
                step = t * (wide + 0.10 * n0) + 0.12;
                t += step;
                if (i == 0) step = t;                        // (from the water itself on: the foot of a wall stands right in it)
                vec3 q = P + low * t;
                if (-q.z < 0.3) break;
                at = uvOf(q);
                if (at.x < 0.0 || at.x > 1.0 || at.y < 0.0 || at.y > 1.0) break;
                float behind = -q.z - metres(at);
                if (behind > 0.0 && behind < step * 1.5 + 0.4) {
                    float lo = t - step, hi = t;
                    for (int k = 0; k < 5; k++) {
                        float m = 0.5 * (lo + hi);
                        vec3 s = P + low * m;
                        at = uvOf(s);
                        if (-s.z > metres(at)) hi = m; else lo = m;
                    }
                    hit = 1.0;
                    // Nothing that lies flat shows its upper side to a ray that rises: what is there is under it, a deck's or a roof's, and dark.
                    vec2 px = 1.5 / vec2(textureSize(tScene, 0));
                    vec3 a = viewAt(at, metres(at)), n = cross(viewAt(at + vec2(px.x, 0.0), metres(at + vec2(px.x, 0.0))) - a, viewAt(at + vec2(0.0, px.y), metres(at + vec2(0.0, px.y))) - a);
                    if (abs(dot(n, uUpV)) > 0.955 * length(n)) { hit = 0.0; lid = 0.3; }
                    break;
                }
            }
            if (hit < 0.5 && lid == 1.0 && D.z < -0.05) {      // past everything: the sky the picture shows there
                vec2 far = uvOf(D * 1e4);
                if (min(far.x, far.y) > 0.0 && max(far.x, far.y) < 1.0 && metres(far) > 9e5) { at = far; hit = 1.0; t = 1e4; }
            }
            vec2 edge = smoothstep(vec2(0.0), vec2(0.07, 0.10), at) * smoothstep(vec2(0.0), vec2(0.07, 0.10), 1.0 - at);
            vec3 seen = min(pcFinite(texture(tScene, at).rgb), vec3(4.0));
            if (matte > max(0.02, 18.0 * sway) && hit > 0.0) {
                // What stands up is drawn out long, more upward than down.
                vec4 sum = vec4(0.0);
                for (int i = 0; i < SMEAR; i++) {
                    float k = (float(i) + fract(n0 * 5.7)) / float(SMEAR) * 1.6 - 0.6, side = fract(n0 * 9.1 + float(i) * 0.618) - 0.5, how = exp(-2.6 * k * k);
                    sum += vec4(min(pcFinite(textureLod(tScene, clamp(at + vec2(0.006 * side, 0.060 * uProj.y * k) * matte, 0.002, 0.998), 0.0).rgb), vec3(4.0)), 1.0) * how;
                }
                seen = sum.rgb / sum.a;
            } else if (sway > 0.002 && hit > 0.0) {
                vec3 sum = vec3(0.0);
                float all = 0.0, up = dot(D, uUpV);
                for (int i = 0; i < SMEAR; i++) {
                    float k = (float(i) + fract(n0 * 5.7)) / float(SMEAR) * 2.0 - 1.0, how = exp(-2.0 * k * k);
                    vec2 uv = uvOf(P + (D + uUpV * max(2.2 * sway * k, 0.003 - up)) * t);
                    vec3 c = min(pcFinite(textureLod(tScene, clamp(uv, 0.002, 0.998), 0.0).rgb), vec3(4.0));
                    sum += c * c * how;
                    all += how;
                }
                seen = sqrt(sum / all);                      // (a lit window is far brighter than the picture shows it: it counts for more)
            }
            if (uLampK > 0.0 && hit > 0.0) {                 // (the scene has none of it yet: what it adds before that, the mirror shows too)
                vec3 s = viewAt(at, min(metres(at), 400.0));
                seen += vec3(1.0, 0.66, 0.35) * uLampK * lampHaze(normalize(vec3(dot(s, uEastV), dot(s, uNorthV), dot(s, uUpV))), length(s), n0);
            }
            add += mix(uMiss * lid, seen, hit * edge.x * edge.y) * mirrorK;
            if (uBow.w > 0.0) add += bow(D, uUpV, metres(at) > 9e5 ? 1e5 : t) * mirrorK * (1.0 - 0.6 * matte);
        }
    }
    if (dot(uBeam, vec3(1.0)) > 1e-4) {
        vec3 ev = normalize(viewAt(vUv, 1.0)), d = vec3(dot(ev, uEastV), dot(ev, uNorthV), dot(ev, uUpV));
        float far = min(w < 9e5 ? length(viewAt(vUv, w)) : 1e6, 420.0), a = 0.0, sum = 0.0, thick = 0.0;
        for (int i = 0; i < BEAM_STEPS; i++) {
            float k = (float(i) + n0) / float(BEAM_STEPS), t = far * k * k, b = far * (float(i) + 1.0) * (float(i) + 1.0) / float(BEAM_STEPS * BEAM_STEPS);
            vec3 q = d * t + uEye.xyz;
            float m = uMist.x * exp(-max(q.z - uEye.w, 0.0) / uMist.y) * (b - a);
            thick += m;
            sum += m * exp(-thick) * lit(q);
            a = b;
        }
        // Mostly onward: strongest looking toward the light.
        float c = clamp(dot(d, uCastS), -1.0, 1.0);
        vec3 b = uBeam * sum * (0.085 / pow(max(1.42 - 1.2 * c, 0.05), 1.4) + 0.03);
        // It levels off well below white: a glow the street still shows through.
        add += b / (1.0 + 2.6 * max(b.r, max(b.g, b.b)));
    }
    if (uLampK > 0.0) {
        vec3 ev = normalize(viewAt(vUv, 1.0));
        add += vec3(1.0, 0.66, 0.35) * uLampK * lampHaze(vec3(dot(ev, uEastV), dot(ev, uNorthV), dot(ev, uUpV)), w < 9e5 ? length(viewAt(vUv, w)) : 380.0, n0);
    }
    if (uFog.x > 0.0) {
        vec3 ev = normalize(viewAt(vUv, 1.0));
        vec4 f = banks(vec3(dot(ev, uEastV), dot(ev, uNorthV), dot(ev, uUpV)), uEye, w < 9e5 ? length(viewAt(vUv, w)) : 1e6, n0);
        add = add * f.a + f.rgb;
        ao *= f.a;
    }
    gl_FragColor = vec4(max(add, vec3(0.0)), ao);
}
`;

// The scene and its air into the plain buffer the later passes work in. A coarser air is read past the edges
// of things: of its four nearest texels only those at about this pixel's distance count.
const LAY_FRAG = /* glsl */`
uniform sampler2D tScene;
uniform sampler2D tAir;
uniform highp sampler2D tDepth;
uniform vec2 uPx;
varying vec2 vUv;
uniform vec3 uUpV;
${SHEETS_CHUNK}${BOW_CHUNK}const float A = (160000.0 + 0.25) / (160000.0 - 0.25), B = 2.0 * 160000.0 * 0.25 / (160000.0 - 0.25);
float metres(vec2 uv) {
    float d = textureLod(tDepth, uv, 0.0).x;
    return d > 0.4501 ? 2e5 : B / max(A - ((d * 2.0 - 1.0) + 0.55) / 0.45, 1e-6);
}
#ifdef NEARBY
${NEAR_CHUNK}
#endif
void main() {
    vec4 own = texture2D(tScene, vUv);
    vec3 c = own.rgb;
    #ifdef NEARBY
    c = nearby(c, own.a, metres(vUv));
    #endif
    vec4 a = vec4(0.0);
    #ifdef COARSE
    vec2 g = vUv / uPx - 0.5, o = (floor(g) + 0.5) * uPx, f = fract(g);
    float w = metres(vUv), all = 0.0;
    for (int i = 0; i < 4; i++) {
        vec2 k = vec2(i & 1, i >> 1), at = o + k * uPx;
        float n = mix(1.0 - f.x, f.x, k.x) * mix(1.0 - f.y, f.y, k.y) + 0.02;
        n *= 1.0 / (0.02 + abs(metres(at) - w) / w);
        a += texture2D(tAir, at) * n;
        all += n;
    }
    a /= all;
    #else
    a = 0.25 * (texture2D(tAir, vUv + uPx * vec2(0.5, 1.5)) + texture2D(tAir, vUv + uPx * vec2(-1.5, 0.5))
        + texture2D(tAir, vUv + uPx * vec2(-0.5, -1.5)) + texture2D(tAir, vUv + uPx * vec2(1.5, -0.5)));
    #endif
    c = c * a.a + a.rgb;
    if (uRain.x > 0.0) c = sheets(c, vUv, metres(vUv));
    if (uBow.w > 0.0) {
        vec3 ray = vec3((vUv * 2.0 - 1.0 + uRainP.zw) / uRainP.xy, -1.0), e = normalize(ray);
        c += bow(e, uUpV, metres(vUv) * length(ray));
    }
    gl_FragColor = vec4(c, 1.0);
}
`;

/** The air's resolution against the picture's. */
const COARSE = { medium: 0.5 };
/** Looks a pixel takes: for the soft shade, along a mirrored ray, through the beams, up and down a film's smear, and at the lamps' light in the mist. */
const TAPS = { medium: [8, 22, 9, 4, 5], high: [14, 34, 16, 10, 7], max: [24, 48, 28, 16, 12] };

export class AirPass extends Pass {
    /** @param {number} type the scene target's texel type @param {string} tier @param {object} [mood] the surroundings' (setMood) */
    constructor(type, tier, mood) {
        super();
        this.needsSwap = true;
        this.enabled = false;
        this.type = type;
        this._k = COARSE[tier] ?? 1;
        this._size = new THREE.Vector2();
        this._axis = new THREE.Vector3();
        this._target = null;
        this._frame = 0;
        const [ao, ssr, beam, smear, lamp] = TAPS[tier] ?? TAPS.medium;
        this._airMat = new THREE.ShaderMaterial({
            name: 'air', defines: { AO_TAPS: ao, SSR_STEPS: ssr, BEAM_STEPS: beam, SMEAR: smear, LAMP_STEPS: lamp },
            uniforms: {
                tScene: { value: null }, tDepth: { value: null }, uProj: { value: new THREE.Vector4(1, 1, 0, 0) },
                uRes: { value: new THREE.Vector2(1, 1) }, uUpV: { value: new THREE.Vector3(0, 1, 0) }, uMist: { value: new THREE.Vector3() },
                uEye: { value: new THREE.Vector4(0, 0, 1.7, 0) }, uWalk: { value: new THREE.Vector2() }, uSeed: { value: 0 }, uEastV: { value: new THREE.Vector3(1, 0, 0) }, uNorthV: { value: new THREE.Vector3(0, 0, -1) }, uBeam: { value: new THREE.Vector3() },
                uCastMap: { value: null }, uCastX: { value: null }, uCastY: { value: null }, uCastS: { value: null }, uCastO: { value: null }, uCastE: { value: null }, uRain: { value: new THREE.Vector4() }, uMiss: { value: new THREE.Vector3() }, uWet: { value: 0 }, uSway: { value: 0 },
                uFog: { value: new THREE.Vector4() }, uFogL: { value: new THREE.Vector4() }, uFogGo: { value: new THREE.Vector3() }, uFogMap: { value: null }, uFogBare: { value: null }, uFogLamp: { value: null }, uMapM: { value: null }, uLampFar: { value: null }, uLampK: { value: 0 },
                uBow: { value: new THREE.Vector4() }, uBowC: { value: new THREE.Vector4() }, uBowGo: { value: 0 },
            },
            vertexShader: VERT, fragmentShader: AIR_FRAG, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
        });
        /** Null on a tier without it. */
        this._near = NearLight.of(type, tier, this._airMat.uniforms, mood?.cast);
        if (this._near) this._airMat.defines.AO_TAPS = 0;
        this._layMat = new THREE.ShaderMaterial({
            name: 'air.lay', defines: { ...(this._k < 1 ? { COARSE: 1 } : {}), ...(this._near ? { NEARBY: 1 } : {}) },
            uniforms: { tScene: { value: null }, tAir: { value: null }, tDepth: { value: null }, uPx: { value: new THREE.Vector2() }, tNearby: { value: null }, uNearby: { value: new THREE.Vector4(1, 1, 0, 0) },
                uRain: this._airMat.uniforms.uRain, uRainA: { value: new THREE.Vector3() }, uRainB: { value: new THREE.Vector3() }, uRainC: { value: new THREE.Vector3() }, uRainCol: { value: new THREE.Vector3() },
                uRainP: this._airMat.uniforms.uProj, uUpV: this._airMat.uniforms.uUpV, uBow: this._airMat.uniforms.uBow, uBowC: this._airMat.uniforms.uBowC, uBowGo: this._airMat.uniforms.uBowGo },
            vertexShader: VERT, fragmentShader: LAY_FRAG, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
        });
        this._airQuad = new FullScreenQuad(this._airMat);
        this._layQuad = new FullScreenQuad(this._layMat);
    }

    get materials() { return [this._airMat, this._layMat, ...(this._near?.materials ?? [])]; }

    setSize(w, h) {
        this._near?.setSize(Math.floor(w), Math.floor(h));
        const k = Math.min(this._k, Math.sqrt(MAX_PIXELS / Math.max(w * h, 1)));
        const x = Math.max(1, Math.floor(w * k)), y = Math.max(1, Math.floor(h * k));
        if (x === this._size.x && y === this._size.y) return;
        this._size.set(x, y);
        this._target?.dispose();
        this._target = null;
    }

    /**
     * The moment's air (render/scenery.js mood) as this camera sees it. `still`: the picture is being averaged, so
     * every frame may use another noise.
     */
    setMood(mood, camera, still) {
        this.enabled = mood.k > 0.02 && mood.opaque;
        if (!this.enabled) return;
        const u = this._airMat.uniforms, P = camera.projectionMatrix.elements;
        u.uProj.value.set(P[0], P[5], P[8], P[9]);
        u.uUpV.value.copy(mood.up).transformDirection(camera.matrixWorldInverse);
        u.uMist.value.copy(mood.mist);
        if (mood.eye) { u.uEye.value.copy(mood.eye); u.uWalk.value.copy(mood.walk); }
        this._frame = still ? (this._frame + 1) % 64 : 0;
        u.uSeed.value = (this._frame * 0.61803399) % 1;
        u.uEastV.value.copy(mood.east).transformDirection(camera.matrixWorldInverse);
        u.uNorthV.value.copy(mood.north).transformDirection(camera.matrixWorldInverse);
        u.uBeam.value.copy(mood.beam).multiplyScalar(mood.k);
        u.uWet.value = mood.wet?.value ?? 0;
        u.uSway.value = mood.sway ?? 0;
        if (mood.miss) u.uMiss.value.copy(mood.miss.value).multiplyScalar(0.19 * mood.display.value);       // (all the sky's light together: a wall gives back this much of it, and the picture is exposed)
        // The banks of fog (render/scenery.js `mood.fog`).
        const fog = mood.fog;
        u.uFog.value.x = fog ? fog.thick : 0;
        u.uFogL.value.w = 0;
        if (u.uFog.value.x > 0) {
            u.uFog.value.set(fog.thick, fog.lamps, mood.map.value.x, fog.even);
            u.uFogL.value.copy(fog.light);
            u.uFogGo.value.copy(fog.gone);
            if (mood.walk) { u.uFogGo.value.x -= mood.walk.x; u.uFogGo.value.y -= mood.walk.y; }
            u.uFogMap.value = fog.map.value;
            u.uFogBare.value = fog.bare.value;
        }
        // The lamps' (there too, `lampK`).
        u.uLampK.value = mood.lampK ?? 0;
        u.uMapM.value = mood.map.value;
        u.uFogLamp.value = mood.ground.value;
        u.uLampFar.value = mood.groundFar?.value ?? null;
        // The rain (weather.js `rain`): its fall in view space, with two axes across it.
        const rain = mood.rain, l = this._layMat.uniforms, on = rain && rain.k > 0;
        u.uRain.value.set(on ? rain.k * mood.k : 0, on ? rain.fallen : 0, on ? rain.time : 0, mood.night?.value ?? 0);
        if (on) {
            const a = l.uRainA.value.set(0, 0, 0).addScaledVector(u.uEastV.value, -rain.dir.x).addScaledVector(u.uNorthV.value, -rain.dir.y).addScaledVector(u.uUpV.value, -rain.dir.z).normalize();
            l.uRainB.value.copy(u.uEastV.value).addScaledVector(a, -a.dot(u.uEastV.value)).normalize();
            l.uRainC.value.crossVectors(a, l.uRainB.value);
            l.uRainCol.value.copy(rain.col);
        }
        // (weather.js bowAt; its axis is local.)
        const bow = mood.rain?.bow, b = u.uBow.value;
        b.w = bow ? bow.k * mood.k : 0;
        if (b.w > 0) {
            const v = this._axis.set(0, 0, 0).addScaledVector(u.uEastV.value, bow.dir.x).addScaledVector(u.uNorthV.value, bow.dir.y).addScaledVector(u.uUpV.value, bow.dir.z);
            b.set(v.x, v.y, v.z, b.w);
            u.uBowC.value.copy(bow.col);
            u.uBowGo.value = bow.go;
        }
        for (const k of ['uCastMap', 'uCastX', 'uCastY', 'uCastS', 'uCastO', 'uCastE']) u[k].value = mood.cast[k].value;
        if (this._near) l.uNearby.value.set(this._near.size.x, this._near.size.y, mood.mist.x + mood.mist.z, mood.k);
    }

    render(renderer, writeBuffer, readBuffer) {
        const u = this._airMat.uniforms, lay = this._layMat.uniforms, autoClear = renderer.autoClear;
        renderer.autoClear = false;
        if (!this._target) {
            if (this._size.x <= 1) this.setSize(readBuffer.width, readBuffer.height);
            this._target = new THREE.WebGLRenderTarget(this._size.x, this._size.y, { type: this.type, depthBuffer: false, stencilBuffer: false });
            this._target.texture.name = 'air';
        }
        u.tScene.value = readBuffer.texture;
        u.tDepth.value = lay.tDepth.value = readBuffer.depthTexture;
        u.uRes.value.copy(this._size);
        renderer.setRenderTarget(this._target);
        this._airQuad.render(renderer);
        if (this._near) lay.tNearby.value = this._near.render(renderer, readBuffer.texture);
        lay.tAir.value = this._target.texture;
        lay.uPx.value.set(1 / this._size.x, 1 / this._size.y);
        lay.tScene.value = readBuffer.texture;
        renderer.setRenderTarget(writeBuffer);
        this._layQuad.render(renderer);
        renderer.autoClear = autoClear;
    }

    dispose() {
        this._target?.dispose();
        this._target = null;
        this._airMat.dispose();
        this._layMat.dispose();
        this._near?.dispose();
    }
}
