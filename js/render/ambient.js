/**
 * What near things do to each other's light in the sky view's real surroundings (render/air.js, high and max). indirect() (shaders/scenery.glsl.js) knows
 * the soft light six metres coarse; here, at half the picture's size, comes what stands within a few metres of each point. So much of it does not
 * arrive: a shade at the foot of a wall, under eaves, sills, awnings. On max what stands there gives its own light instead: a sunlit wall
 * warms the shade beside it, a lit shop its pavement, and no corner turns black.
 *
 * What the depth buffer shows fills 32 sectors of half circles about the eye's ray, as thick as it may be and no thicker: a pole or a leaf leaves
 * the sky behind it open (Therrien et al. 2023). The directions repeat every four pixels and a filter averages over just them: nothing hangs on the frame before.
 *
 * It counts for the soft part of a pixel's light, never the Sun's: each surface says in its alpha how large that is (SOFT_CHUNK).
 * @module render/ambient
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { FINITE_CHUNK } from './shaders/common.glsl.js';
import { PROBES_CHUNK, SOFT_CHUNK } from './shaders/scenery.glsl.js';

/** Half circles a pixel, looks to each side of one, whether what stands there gives light back. */
const LOOKS = { high: [2, 4, 0], max: [3, 8, 1] };

const VERT = /* glsl */`
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
const METRES = /* glsl */`
uniform highp sampler2D tDepth;
uniform vec2 uRes;         // this size, and the picture's
uniform vec2 uFull;
const float A = (160000.0 + 0.25) / (160000.0 - 0.25), B = 2.0 * 160000.0 * 0.25 / (160000.0 - 0.25);
float metres(ivec2 p) {
    float d = texelFetch(tDepth, p, 0).x;
    return d > 0.4501 ? 1e6 : B / max(A - ((d * 2.0 - 1.0) + 0.55) / 0.45, 1e-6);
}
// The pixel of the picture one here stands for.
ivec2 home(vec2 p) { return ivec2(floor(p) * uFull / uRes); }
`;
const LOOK_FRAG = /* glsl */`
${METRES}
uniform vec4 uProj;        // P00, P11, P20, P21
uniform vec3 uUpV, uEastV, uNorthV, uMist;
uniform float uSeed, uOver, uNightK;
#ifdef BOUNCE
uniform sampler2D tNear, uGiR, uGiG, uGiB, uGroundN, uCoverN;
uniform vec4 uMapM, uEye;
uniform vec3 uAmbient;
uniform float uGiOn, uNoon, uDisplay;
${PROBES_CHUNK}
#endif
const float R = 6.0, FAR = 260.0;
vec3 viewAt(vec2 at, float w) { return vec3((at / uFull * 2.0 - 1.0 + uProj.zw) * w / uProj.xy, -w); }
vec3 there(int x, int y) { ivec2 p = home(gl_FragCoord.xy) + ivec2(x, y); return viewAt(vec2(p) + 0.5, metres(p)); }
int filled(uint x) {
    x -= (x >> 1) & 0x55555555u;
    x = (x & 0x33333333u) + ((x >> 2) & 0x33333333u);
    return int((((x + (x >> 4)) & 0x0F0F0F0Fu) * 0x01010101u) >> 24);
}
void main() {
    vec3 P = there(0, 0), V = normalize(-P), l = there(-1, 0), r = there(1, 0), d = there(0, -1), u = there(0, 1);
    float w = -P.z;
    vec3 N = cross(abs(r.z - P.z) < abs(l.z - P.z) ? r - P : P - l, abs(u.z - P.z) < abs(d.z - P.z) ? u - P : P - d);
    N = dot(N, N) > 1e-14 ? normalize(N) : uUpV;
    float wide = R * uProj.y * 0.5 * uRes.y / w, gone = exp(-(uMist.x + uMist.z) * w) * (1.0 - smoothstep(0.6 * FAR, FAR, w));
    gl_FragColor = vec4(1.0, 1.0, 1.0, min(w, 6e4));
    if (wide < 1.5 || gone < 0.02) return;
    wide = min(wide, 0.50 * uRes.y);
    ivec2 px = ivec2(gl_FragCoord.xy);
    float turn = fract(float((((px.x + px.y) & 3) << 2) + (px.x & 3)) / 16.0 + uSeed), slip = fract(0.25 * float((px.y - px.x) & 3) + 0.125 + uSeed * 7.0);
    float hidden = 0.0, all = 1e-4;
    // Most light comes from above, the more so under a deck; by night, from lamps and windows, as much from the side.
    vec2 high = mix(mix(vec2(0.75, 0.60), vec2(0.60, 0.85), uOver), vec2(0.90, 0.25), uNightK);
    vec3 light = vec3(0.0);
    for (int i = 0; i < SLICES; i++) {
        float a = 3.14159265 * (float(i) + turn) / float(SLICES);
        vec2 go = vec2(cos(a), sin(a));
        // In the plane of this half circle: T across the eye's ray, n how far the surface leans in it.
        vec3 T = normalize(vec3(go, 0.0) - V * dot(vec3(go, 0.0), V)), n3 = N - cross(T, V) * dot(N, cross(T, V));
        float len = max(length(n3), 1e-4);
        vec2 n = vec2(dot(n3, T), dot(n3, V)) / len;
        uint full = 0u;
        for (int j = 0; j < 2 * STEPS; j++) {
            float k = (float(j >> 1) + slip) / float(STEPS), t = 1.0 + float(j >> 1) * 0.6 + wide * k * k;
            vec2 at = gl_FragCoord.xy + go * ((j & 1) == 0 ? t : -t);
            if (min(at.x, at.y) < 0.0 || at.x >= uRes.x || at.y >= uRes.y) continue;
            ivec2 q = home(at);
#ifdef BOUNCE
            vec4 has = texelFetch(tNear, ivec2(at), 0);      // (light and distance in one look, and of a quarter of the texels: the looks lie far apart)
            float wq = has.a;
#else
            float wq = metres(q);
#endif
            if (wq > FAR) continue;
            vec3 D = viewAt(vec2(q) + 0.5, wq) - P;
            float far = length(D), near = 1.0 - smoothstep(0.30 * R, R, far);
            if (near <= 0.0) continue;
            // From its front to as far behind it as it is thick; every sector lets in as much light.
            vec3 back = D - V * min(0.12 + 0.45 * far, 0.9);
            vec2 f = vec2(dot(D, T), dot(D, V)), b = vec2(dot(back, T), dot(back, V));
            f /= max(length(f), 1e-5); b /= max(length(b), 1e-5);
            float side = step(0.0, f.x), s1 = dot(f, n) < 0.0 ? side : 0.5 + 0.5 * (f.x * n.y - f.y * n.x),
                s2 = dot(b, n) < 0.0 ? side : 0.5 + 0.5 * (b.x * n.y - b.y * n.x);
            int lo = int(min(s1, s2) * 32.0 + 0.5), n1 = int(max(s1, s2) * 32.0 + 0.5) - lo;
            if (n1 <= 0) continue;
            uint fresh = (n1 >= 32 ? 0xffffffffu : ((1u << uint(n1)) - 1u) << uint(lo)) & ~full;
            if (fresh == 0u) continue;
            full |= fresh;
            float share = float(filled(fresh)) / 32.0 * near * len;
            hidden += share * max(high.x + high.y * dot(D, uUpV) / max(far, 1e-3), 0.15);
#ifdef BOUNCE
            light += share * has.rgb;
#endif
        }
        all += len;
    }
    hidden = min(hidden / (all * max(high.x + 0.67 * high.y * dot(N, uUpV), 0.45)), 1.0);
#ifdef BOUNCE
    // (Its own colour is what the surface made of E.)
    vec3 g = vec3(dot(N, uEastV), dot(N, uNorthV), dot(N, uUpV)), p = uEye.xyz + vec3(dot(P, uEastV), dot(P, uNorthV), dot(P, uUpV));
    vec3 E = uAmbient * 0.20 + (uGiOn > 0.0 ? probesAt(p, g) : uAmbient * (0.42 + 0.38 * g.z));
    E = E * mix(vec3(1.0), vec3(1.26, 1.33, 1.50), uNoon) + LAMP * textureLod(uCoverN, p.xy / uMapM.x + 0.5, 0.0).a * uNightK * (0.4 + 1.9 * max(g.z, 0.0));
    light /= all * max(E * uDisplay, vec3(1e-3));
    // (Noon is full of thrown light: what stands in the Sun counts for more than it would.)
    float most = max(light.r, max(light.g, light.b));
    light *= (1.0 + 0.6 * smoothstep(0.15, 0.9, most)) / (1.0 + mix(0.20, 0.05, uNightK) * most);
#else
    light = vec3(0.34 * hidden);
#endif
    gl_FragColor.rgb = mix(vec3(1.0), max(1.0 - (1.30 + 0.12 * uOver - 0.35 * uNightK) * hidden, 0.12) + light, gone);
}
`;

const NEAR_FRAG = /* glsl */`
${FINITE_CHUNK}
${METRES}
uniform sampler2D tScene;
void main() { gl_FragColor = vec4(clamp(pcFinite(textureLod(tScene, gl_FragCoord.xy / uRes, 0.0).rgb), vec3(0.0), vec3(5.0)), min(metres(home(gl_FragCoord.xy)), 6e4)); }
`;

// Five wide, the outermost by half: the mean over the four the directions repeat in. What lies off the surface's slope does not count.
const EVEN_FRAG = /* glsl */`
uniform sampler2D tRaw;
vec4 raw(int x, int y) { return texelFetch(tRaw, clamp(ivec2(gl_FragCoord.xy) + ivec2(x, y), ivec2(0), textureSize(tRaw, 0) - 1), 0); }
void main() {
    vec4 c = raw(0, 0);
    gl_FragColor = c;
    if (c.a > 1e3) return;
    float l = c.a - raw(-1, 0).a, r = raw(1, 0).a - c.a, d = c.a - raw(0, -1).a, u = raw(0, 1).a - c.a;
    vec2 lean = vec2(abs(l) < abs(r) ? l : r, abs(d) < abs(u) ? d : u);
    vec4 sum = vec4(0.0);
    for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
        vec4 s = raw(x, y);
        float k = (abs(x) == 2 ? 0.5 : 1.0) * (abs(y) == 2 ? 0.5 : 1.0) * max(1.0 - abs(s.a - c.a - dot(lean, vec2(x, y))) / (0.012 * c.a + 0.02), 0.0);
        sum += vec4(s.rgb, 1.0) * k;
    }
    gl_FragColor.rgb = sum.rgb / sum.a;
}
`;

/** For air.js, over the scene: its colour and alpha, how far off it is. */
export const NEAR_CHUNK = /* glsl */`
uniform sampler2D tNearby;
uniform vec4 uNearby;      // its size; the mist and the haze; how much of it there is
${SOFT_CHUNK}
vec3 nearby(vec3 c, float a, float w) {
    if (uNearby.w <= 0.0 || w > 1e5) return c;
    // (Of the four nearest those of this surface; where there is none, a leaf, a wire, it stays as it is.)
    vec2 g = vUv * uNearby.xy - 0.5, o = floor(g), f = g - o;
    vec4 sum = vec4(0.0);
    for (int i = 0; i < 4; i++) {
        ivec2 k = ivec2(i & 1, i >> 1);
        vec4 s = texelFetch(tNearby, clamp(ivec2(o) + k, ivec2(0), ivec2(uNearby.xy) - 1), 0);
        sum += vec4(s.rgb, 1.0) * ((k.x == 0 ? 1.0 - f.x : f.x) * (k.y == 0 ? 1.0 - f.y : f.y) + 0.03) * max(1.0 - abs(s.a - w) / (0.06 * w + 0.05), 0.0);
    }
    vec3 k = mix(vec3(1.0), sum.rgb / max(sum.a, 1e-4), min(sum.a * 4.0, 1.0));
    return c * mix(vec3(1.0), k, uNearby.w * softOf(a, c, uNearby.z * w));
}
`;

export class NearLight {
    /** @param {number} type texels @param {string} tier @param {object} air the air pass's uniforms @param {object} [cast] the surroundings' @returns {NearLight|null} */
    static of(type, tier, air, cast) { return LOOKS[tier] && cast && type === THREE.HalfFloatType ? new NearLight(type, LOOKS[tier], air, cast) : null; }

    constructor(type, [slices, steps, bounce], air, cast) {
        this.type = type;
        this.size = new THREE.Vector2();
        this._full = new THREE.Vector2(1, 1);
        this._targets = null;
        const make = (name, fragmentShader, uniforms, defines = {}) => new THREE.ShaderMaterial({ name, uniforms, defines, vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending }), shared = (from, names) => Object.fromEntries(names.split(' ').map((k) => [k, from[k]])), uRes = { value: this.size };
        this._look = make('ambient', LOOK_FRAG, {
            ...shared(air, 'tDepth uProj uSeed uUpV uEastV uNorthV uEye uMist'), ...shared(cast, 'uGiR uGiG uGiB uGiOn uGroundN uCoverN uMapM uAmbient uNightK uNoon uOver uDisplay'),
            tNear: { value: null }, uRes, uFull: { value: this._full },
        }, { SLICES: slices, STEPS: steps, ...(bounce ? { BOUNCE: 1 } : {}) });
        this._near = bounce ? make('ambient.near', NEAR_FRAG, { ...shared(air, 'tDepth'), tScene: { value: null }, uRes, uFull: { value: this._full } }) : null;
        this._even = make('ambient.even', EVEN_FRAG, { tRaw: { value: null } });
        this._quad = new FullScreenQuad(this._look);
    }

    get materials() { return [this._look, this._even, this._near].filter(Boolean); }

    setSize(w, h) {
        this._full.set(w, h);
        const x = Math.max(1, w >> 1), y = Math.max(1, h >> 1);
        if (x === this.size.x && y === this.size.y) return;
        this.size.set(x, y);
        this._let();
    }

    _draw(renderer, material, target) {
        this._quad.material = material;
        renderer.setRenderTarget(target);
        this._quad.render(renderer);
    }

    /** @returns {THREE.Texture} what every second pixel's soft light is multiplied by; alpha: how far off it is (m) */
    render(renderer, scene) {
        const [near, raw, even] = this._targets ??= [0, 1, 2].map(() => new THREE.WebGLRenderTarget(this.size.x, this.size.y, { type: this.type, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }));
        if (this._near) {
            this._near.uniforms.tScene.value = scene;
            this._look.uniforms.tNear.value = near.texture;
            this._draw(renderer, this._near, near);
        }
        this._draw(renderer, this._look, raw);
        this._even.uniforms.tRaw.value = raw.texture;
        this._draw(renderer, this._even, even);
        return even.texture;
    }

    _let() { this._targets?.forEach((t) => t.dispose()); this._targets = null; }
    dispose() { this._let(); this.materials.forEach((m) => m.dispose()); }
}
