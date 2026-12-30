/**
 * Indirect light in the sky view's real surroundings (render/scenery.js), medium tier up.
 *
 * A grid of light probes fills the half kilometre about the viewer: GI_N × GI_N across, six layers that
 * follow the ground, higher and higher apart. Each probe looks round with a few rays marched through the
 * ground map (the highest surface everywhere): a ray that escapes brings the sky as it is drawn, one that
 * meets a wall, a roof or the street brings the light lying there: the Sun past its shadows, the lamps, and
 * what the probes themselves held a moment ago, so light bounces on and on. Sunlit paving warms the shaded
 * wall across the street, a narrow lane goes blue and dim, a lamp's pool lights the house behind it.
 *
 * It depends on the light, not on the view: after a change some passes with other rays are averaged, one a
 * frame, then nothing runs any more. The shader reads it in indirect() (scenery.glsl.js).
 * @module render/irradiance
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { floatTargets } from './sunshadow.js';
import { FRAG_HEAD, GI_N, GI_LAYERS, GI_BOX } from './shaders/scenery.glsl.js';

const RAYS = { medium: 6, high: 14, max: 28 }, PASSES = { medium: 26, high: 20, max: 24 };

const VERT = /* glsl */`
varying vec3 vP;
void main() { vP = vec3(0.0); gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
const FRAG = /* glsl */`
layout(location = 0) out vec4 outR;
layout(location = 1) out vec4 outG;
layout(location = 2) out vec4 outB;
uniform float uKeep;       // how much of the last passes' mean stays
uniform vec3 uTurn;        // other rays every pass
uniform vec3 uLit;         // share of windows lit: homes, offices, shops (render/town.js)
uniform sampler2D uWalls;  // the houses' colours from above; alpha: 1 = one with shops, 0.5 without
${FRAG_HEAD}
vec3 skyRay(vec3 d) {
    // The sky's drawn colours at the level the hour's palette sets.
    vec3 w = uEast * d.x + uNorth * d.y + uUp * d.z;
    vec3 seen = textureLod(uSky, w, 2.6).rgb, mean = textureLod(uSky, uUp, 5.4).rgb;
    float k = dot(uAmbient, vec3(0.2126, 0.7152, 0.0722)) / max(dot(mean, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
    vec3 even = uAmbient * (0.80 + 0.35 * d.z);
    if (uOver > 0.0) even *= mix(1.0, (0.64 + 0.72 * d.z) * (1.0 + 0.35 * dot(d.xy, uGlow.xy)), uOver);
    return uProbe > 0.5 ? mix(even, min(seen * k, uAmbient * 3.5 + uGlowCol * 2.0), 0.55 * (1.0 - uFogL.a)) : even;
}
vec2 slope(vec2 p, float s) {
    return vec2(reliefAt(p + vec2(s, 0.0), s).x - reliefAt(p - vec2(s, 0.0), s).x, reliefAt(p + vec2(0.0, s), s).x - reliefAt(p - vec2(0.0, s), s).x);
}
vec3 surface(vec3 p, bool wall, vec3 n) {
    vec4 c = coverAt(p.xy);
    if (c.b < c.r) { c.r -= 0.8 * c.b; c.b = 0.0; }        // (a way that is not of tar, no water: geo/lines.js)
    vec4 house = texture(uWalls, (p.xy - (wall ? n.xy * 1.6 : vec2(0.0))) / uMapM.x + 0.5);
    vec3 own = house.a > 0.25 ? plaster(house.rgb) * 0.70 + 0.02 : vec3(0.36, 0.33, 0.29), a = wall ? own : house.a > 0.25 ? own * 0.6 : mix(mix(mix(vec3(0.25, 0.235, 0.21), vec3(0.15), c.r), vec3(0.10, 0.13, 0.065), c.g), vec3(0.03, 0.045, 0.05), c.b);
    if (!wall) a = mix(a, vec3(0.72, 0.76, 0.82), uSnow * 0.85 * (1.0 - c.b));
    vec3 sun = uKeyCol * max(dot(n, uKeyDir), 0.0) * sunAt(p + n * 0.25, n), light = sun + indirect(p + n * 0.2, n);
    // (A low Sun's street is lit by its burning walls: they throw more than their paint would.)
    if (wall) a = mix(a, vec3(0.80, 0.50, 0.40), uGold.x * min(dot(sun, vec3(0.5)), 0.75));
    if (!wall) return a * (light + LAMP * c.a * uNightK * 3.4);
    // The lit windows of a wall, on the whole; at the foot of a house with shops, what falls out of them.
    float shop = smoothstep(0.7, 0.95, house.a) * (1.0 - smoothstep(3.0, 4.6, p.z - groundAt(p.xy + n.xy * 2.0))) * uLit.z;
    return a * light + (vec3(0.105, 0.067, 0.036) * (0.4 + 1.2 * uLit.x) + vec3(0.62, 0.47, 0.31) * shop) * uNightK;
}
void main() {
    ivec2 px = ivec2(gl_FragCoord.xy);
    int layer = px.x / GI_N;
    vec2 at = ((vec2(px.x - layer * GI_N, px.y) + 0.5) / float(GI_N) - 0.5) * 2.0 * GI_BOX;
    vec3 o = vec3(at, groundAt(at) + 3.0 * exp2(float(layer)) - 2.0);
    // A probe inside a house steps out into the street, or onto the roof of a big one.
    float top = reliefAt(o.xy, 1.0).x;
    for (int i = 0; i < 5 && top > o.z - 0.3; i++) {
        vec2 g = slope(o.xy, 3.0);
        float l = length(g);
        if (l < 0.05) break;
        o.xy -= g / l * 2.0;
        top = reliefAt(o.xy, 1.0).x;
    }
    if (top > o.z - 0.3) o.z = top + 1.0;
    float spin = fract(ign(gl_FragCoord.xy) + uTurn.x);
    vec3 a0 = vec3(0.0), ax = vec3(0.0), ay = vec3(0.0), az = vec3(0.0);
    for (int i = 0; i < RAYS; i++) {
        float z = 1.0 - 2.0 * fract((float(i) + 0.5) / float(RAYS) + uTurn.y), a = 6.2831853 * fract(float(i) * 0.61803399 + spin), s = sqrt(max(1.0 - z * z, 0.0));
        vec3 d = vec3(cos(a) * s, sin(a) * s, z), L = vec3(0.0);
        float t = 0.5 + 0.5 * fract(spin * 7.0), was = 0.0;
        bool hit = false;
        for (int k = 0; k < 18; k++) {
            vec3 q = o + d * t;
            if (q.z > uTopM && d.z > 0.0) break;
            if (reliefAt(q.xy, t * 0.22).x > q.z) { hit = true; break; }
            was = t;
            t *= 1.36;
        }
        if (hit) {
            for (int k = 0; k < 4; k++) { float m = 0.5 * (was + t); vec3 q = o + d * m; if (reliefAt(q.xy, 0.5).x > q.z) t = m; else was = m; }
            vec3 q = o + d * was;
            bool wall = reliefAt(q.xy + d.xy * 1.2, 0.5).x > q.z + 0.8;
            vec2 g = wall ? slope(q.xy + d.xy * 0.6, 1.0) : vec2(0.0);
            vec3 n = wall && dot(g, g) > 1e-4 ? vec3(-normalize(g), 0.0) : wall ? vec3(-normalize(d.xy + 1e-4), 0.0) : vec3(0.0, 0.0, 1.0);
            L = surface(q, wall, n);
        } else L = d.z > -0.02 ? skyRay(d) : vec3(0.22, 0.21, 0.19) * (uKeyCol * max(uKeyDir.z, 0.0) + uAmbient);
        L = min(L, vec3(12.0));
        a0 += L; ax += L * d.x; ay += L * d.y; az += L * d.z;
    }
    float w = 1.0 / float(RAYS);
    a0 *= w; ax *= 3.0 * w; ay *= 3.0 * w; az *= 3.0 * w;
    outR = mix(vec4(a0.r, ax.r, ay.r, az.r), texelFetch(uGiR, px, 0), uKeep);
    outG = mix(vec4(a0.g, ax.g, ay.g, az.g), texelFetch(uGiG, px, 0), uKeep);
    outB = mix(vec4(a0.b, ax.b, ay.b, az.b), texelFetch(uGiB, px, 0), uKeep);
}
`;

/** @param {object} rc RenderContext @param {Record<string, {value:any}>} uniforms the scenery's own */
export function createIrradiance(rc, uniforms) {
    Object.assign(uniforms, { uGiR: { value: null }, uGiG: { value: null }, uGiB: { value: null }, uGiOn: { value: 0 } });
    uniforms.uLit ??= { value: new THREE.Vector3(0.3, 0.3, 1) };
    const own = { uKeep: { value: 0 }, uTurn: { value: new THREE.Vector3() } };
    /** One place's probes: its two sets of textures, how many passes are in them; the light they were made in. For the moments of a step there are two of them (`side`, `use`). */
    const side = () => ({ read: null, write: null, pass: 0, from: 0, active: false, on: 0, key: new THREE.Vector3(), col: new THREE.Vector3(), amb: new THREE.Vector3(), night: 0, lit: 0 });
    let now = side(), tier = 'medium', quad = null, material = null;
    /** Rays per probe, 0 where there are no probes: on low, and without half-float targets (the shader then keeps its formula). */
    const rays = () => (floatTargets(rc) ? RAYS[tier] ?? 0 : 0);
    const make = () => {
        const t = new THREE.WebGLRenderTarget(GI_N * GI_LAYERS, GI_N, { count: 3, type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthBuffer: false });
        return t;
    };
    const bind = (t) => { ['uGiR', 'uGiG', 'uGiB'].forEach((k, i) => { uniforms[k].value = t?.textures[i] ?? null; }); };
    const on = (k) => { uniforms.uGiOn.value = now.on = k; };

    function ensureMaterial() {
        if (!material) {
            material = new THREE.ShaderMaterial({
                name: 'scenery.gi', glslVersion: THREE.GLSL3, uniforms: Object.assign(own, uniforms), vertexShader: VERT, fragmentShader: FRAG,
                defines: { SHADOW_STEPS: 0, AIR_STEPS: 0, SUN_TAPS: 1, GI: 1, GI_PASS: 1, RAYS: RAYS[tier] ?? RAYS.medium }, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
            });
            material.userData.offscreen = true;              // (context.js compile)
            quad = new FullScreenQuad(material);
        }
        return material;
    }
    function ensure() {
        if (!now.read) { now.read = make(); now.write = make(); }
        ensureMaterial();
    }

    function letGo(s) { s.read?.dispose(); s.write?.dispose(); s.read = s.write = null; s.on = 0; }

    return {
        side, letGo,
        /** Whose probes all the rest is about, and the shaders read. */
        use(s) { now = s; bind(s.read); uniforms.uGiOn.value = s.on; },
        /** Its material, for the stand-in that has it compiled in time; the tier only changes its defines. */
        get material() { return ensureMaterial(); },
        /** Draws once into its three targets before there is a place: Direct3D compiles a pass with several outputs only then. */
        rehearse() {
            if (!rays() || uniforms.uReliefN.value) return;
            ensure();
            bind(now.read);
            const r = rc.renderer, prev = r.getRenderTarget();
            r.setRenderTarget(now.write);
            quad.render(r);
            r.setRenderTarget(prev);
        },
        /** Another place: from nothing, sky first. */
        reset() { now.from = now.pass = 0; now.active = !!rays(); on(0); },
        /** The light has changed: refresh gently from what is there. */
        nudge() { if (!rays()) return; now.active = true; now.from = now.pass = now.on > 0 ? 3 : 0; },
        /** How much of the light is in, 0…1. */
        get done() { return !rays() || !now.active ? 1 : now.pass / PASSES[tier]; },
        /**
         * One pass if any is due. Watches the light itself.
         * @param {boolean} [anew] a changed light starts the passes over. (Not where nobody stands yet: while time runs fast they would never be done. What the light has become by then the
         *   first pass after that sees.)
         * @returns {boolean} true while passes are still to come
         */
        update(anew = true) {
            if (!rays() || !uniforms.uReliefN.value) return false;
            const s = now, key = uniforms.uKeyDir.value, col = uniforms.uKeyCol.value, amb = uniforms.uAmbient.value;
            const size = amb.length() + 0.15 * col.length() + 1e-3;
            if ((anew || !s.pass) && (key.dot(s.key) < 0.99997 * key.length() || col.distanceTo(s.col) * 0.15 > 0.03 * size || amb.distanceTo(s.amb) > 0.03 * size || Math.abs(uniforms.uNightK.value - s.night) > 0.03 || Math.abs(uniforms.uLit.value.x + uniforms.uLit.value.z - s.lit) * uniforms.uNightK.value > 0.12)) {
                s.key.copy(key); s.col.copy(col); s.amb.copy(amb);
                s.night = uniforms.uNightK.value;
                s.lit = uniforms.uLit.value.x + uniforms.uLit.value.z;
                this.nudge();
            }
            if (!s.active) return false;
            ensure();
            bind(s.read);
            own.uKeep.value = s.pass / (s.pass + 1);
            own.uTurn.value.set((s.pass * 0.61803399 + s.from * 0.37) % 1, (s.pass * 0.75487767) % 1, 0);
            const r = rc.renderer, prev = r.getRenderTarget(), auto = r.autoClear;
            r.autoClear = false;
            r.setRenderTarget(s.write);
            quad.render(r);
            r.setRenderTarget(prev);
            r.autoClear = auto;
            [s.read, s.write] = [s.write, s.read];
            bind(s.read);
            s.pass++;
            if (s.pass >= s.from + 2) on(1);
            s.active = s.pass < PASSES[tier];
            return s.active;
        },
        setQuality(name) {
            tier = name;
            if (material && RAYS[tier]) { material.defines.RAYS = RAYS[tier]; material.needsUpdate = true; }
            this.reset();
        },
        /** Lets go of the grid (the context is lost). */
        release() { letGo(now); uniforms.uGiOn.value = 0; },
        dispose() { letGo(now); material?.dispose(); quad?.dispose(); material = null; },
    };
}
