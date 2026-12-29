/**
 * Post-processing chain (SPEC §C.6, §E.6): HDR scene target (half float, MSAA)
 * → UnrealBloom (optional, at `bloom.scale` resolution) → FinalPass
 * (FXAA when the target has no MSAA + ACES tone mapping + sRGB + vignette + blue-noise dither)
 * or OutputPass. While Expose (long-exposure stacking) is on, an AccumPass (render/accum.js) sits
 * between the scene and the bloom: `setAccumulation(on)`, `accum` (its flags and frame count).
 * Otherwise, on tiers that supersample when idle, a SupersamplePass (render/supersample.js) sits
 * there: `setSupersample(on)`, and `render(ss)` with ss = {weight} blends the frame into its running
 * mean (ss = null skips the pass). Once a few samples are in, FXAA steps aside (uFxaa).
 * `setOverlay({scene, camera}|null)` adds an OverlayPass right after the scene: a second scene
 * (the solar-system zoom's orrery) drawn into the same target over a cleared depth buffer, so the
 * stack and the supersampling mean both take it in (render/context.js jitters its camera too).
 *
 * In the sky view's real surroundings (`setMood`, render/scenery.js, which brings its code) an AirPass (render/air.js) adds contact
 * occlusion, screen-space reflections and light shafts right after the scene, the bloom softens and the
 * final pass grades the picture by the hour. Falling rain (`setRain`, render/rainfall.js) comes after both history passes, over
 * a picture that stays as it is: `renderRain()` draws the drops and the final pass alone over it once more.
 *
 * The bloom input and the final pass scrub NaN/Inf (`pcFinite`), so one bad scene pixel stays
 * one pixel instead of being blurred into a screen-sized black block.
 *
 * The scene is drawn into one multisampled target; where there is air, the AirPass lays it into the composer's second
 * buffer, a plain one without depth or samples. The passes after it only read: the bloom hands its light to the final pass
 * (`uGlow`), the mean, the stack and the rain stand in targets of their own. Drawn back into the multisampled target, each of them would cost another resolve of
 * colour and depth, a quarter of the frame on an integrated GPU. Without MSAA there is nothing to
 * resolve: the second buffer is then allocated only once the surroundings' air needs it.
 *
 * @module render/postfx
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { FINITE_CHUNK } from './shaders/common.glsl.js';
import { AccumPass } from './accum.js';
import { SupersamplePass } from './supersample.js';
import { FILM_CHUNK, CREAM_CHUNK } from './film.js';

/** Accumulated samples after which the final pass's FXAA steps aside (the mean is already smooth). */
const SS_NO_FXAA_SAMPLES = 4;

/**
 * Brightest value a scene pixel may feed into the bloom (the Sun core peaks near 30). With
 * `pcFinite` this bounds what any single bad pixel can do to the frame: an Inf becomes a small
 * glow, never a screen-sized block.
 */
const BLOOM_INPUT_MAX = 1024;
/** What the halo is tinted with, ring by ring (render). */
const HALO = new THREE.Vector3();

/**
 * Final full-screen pass. A ShaderMaterial (not Raw) rendered to the canvas, so
 * three injects the tone-mapping and colour-space chunks for the renderer's
 * ACES/sRGB settings and keeps `toneMappingExposure` live (rc.setExposure).
 * Vignette is applied in linear HDR before tone mapping; the ±0.5/255 dither is
 * applied after encoding, using interleaved gradient noise (a cheap blue-ish
 * noise that needs no texture), to break up banding in the dark sky gradients.
 */
const FINAL_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

/**
 * FXAA 3.11 "console" (Lottes) for scene targets without MSAA (touch Medium, SPEC §E.6), on depth
 * silhouettes only: the Earth's limb, the Moon's disc, the pin. Stars, lines and beams are drawn
 * anti-aliased and write no depth, and FXAA would turn a 3-px star into an X; texture detail stays
 * sharp too. Four depth taps gate it (w = 1 − depth ∝ 1/distance, background 0); past the gate,
 * centre and diagonal taps give the contrast and edge direction and 2–4 taps along the edge are
 * blended. The input is HDR, so taps are tone-mapped first with an invertible max-channel
 * Reinhard, t = c / (1 + max c): the Sun and beams cannot saturate the edge metric (√ luma) or
 * the blend, and t / (1 − max t) maps the result back. PC_FXAA is set on tier changes only.
 */
const FXAA_CHUNK = /* glsl */ `
#ifdef PC_FXAA
#define FXAA_EDGE 0.125
#define FXAA_EDGE_MIN 0.03125
#define FXAA_REDUCE_MUL 0.125
#define FXAA_REDUCE_MIN 0.0078125
#define FXAA_SPAN_MAX 8.0
uniform sampler2D tDepth;
uniform float uFxaa;
bool fxaaSilhouette(vec2 uv, vec2 px) {
    float a = 1.0 - texture2D(tDepth, uv + vec2(-1.0, -1.0) * px).r;
    float b = 1.0 - texture2D(tDepth, uv + vec2(1.0, -1.0) * px).r;
    float c = 1.0 - texture2D(tDepth, uv + vec2(-1.0, 1.0) * px).r;
    float d = 1.0 - texture2D(tDepth, uv + vec2(1.0, 1.0) * px).r;
    float wMax = max(max(a, b), max(c, d));
    return wMax - min(min(a, b), min(c, d)) > 0.02 * wMax;
}
vec3 fxaaTone(vec3 c) {
    c = max(c, vec3(0.0));
    return c / (1.0 + max(c.r, max(c.g, c.b)));
}
vec3 fxaaTap(vec2 uv) {
    return fxaaTone(pcFinite(texture2D(tDiffuse, uv).rgb));
}
float fxaaLuma(vec3 t) {
    return sqrt(dot(t, vec3(0.299, 0.587, 0.114)));
}
vec3 pcFxaa(vec3 hdrM, vec2 uv, vec2 px) {
    if (!fxaaSilhouette(uv, px)) return hdrM;
    vec3 rgbM = fxaaTone(hdrM);
    float lM = fxaaLuma(rgbM);
    float lNW = fxaaLuma(fxaaTap(uv + vec2(-1.0, -1.0) * px));
    float lNE = fxaaLuma(fxaaTap(uv + vec2(1.0, -1.0) * px));
    float lSW = fxaaLuma(fxaaTap(uv + vec2(-1.0, 1.0) * px));
    float lSE = fxaaLuma(fxaaTap(uv + vec2(1.0, 1.0) * px));
    float lMin = min(lM, min(min(lNW, lNE), min(lSW, lSE)));
    float lMax = max(lM, max(max(lNW, lNE), max(lSW, lSE)));
    if (lMax - lMin < max(FXAA_EDGE_MIN, lMax * FXAA_EDGE)) return hdrM;
    // Along the edge: perpendicular to the luma gradient.
    vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), (lNW + lSW) - (lNE + lSE));
    float reduce = max((lNW + lNE + lSW + lSE) * (0.25 * FXAA_REDUCE_MUL), FXAA_REDUCE_MIN);
    float rcpMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + reduce);
    dir = clamp(dir * rcpMin, vec2(-FXAA_SPAN_MAX), vec2(FXAA_SPAN_MAX)) * px;
    vec3 rgbA = 0.5 * (fxaaTap(uv + dir * (1.0 / 3.0 - 0.5)) + fxaaTap(uv + dir * (2.0 / 3.0 - 0.5)));
    vec3 rgbB = 0.5 * rgbA + 0.25 * (fxaaTap(uv - 0.5 * dir) + fxaaTap(uv + 0.5 * dir));
    float lB = fxaaLuma(rgbB);
    // The wide blend crossed another edge: keep the narrow one.
    vec3 t = (lB < lMin || lB > lMax) ? rgbA : rgbB;
    return t / max(1.0 - max(t.r, max(t.g, t.b)), 1.0 / 4096.0);
}
#endif
`;

/**
 * Night vision (uScotopic, set through rc.setVision from photometry.exposureFor's `vision`: sky
 * view in low light only): as rods take over from cones the dim sky and land lose colour and shift
 * toward blue (the Purkinje shift), while bright pixels (stars, planets, the Moon) keep theirs. The
 * rod weighting (0.06, 0.56, 0.38) approximates the scotopic V′(λ) curve on the sRGB primaries, and
 * the grade is applied before tone mapping. Illustrative and deliberately subtle (≤ 50 %).
 */
const FINAL_FRAG = /* glsl */ `
${FINITE_CHUNK}
uniform sampler2D tDiffuse;
uniform sampler2D tGlow;    // the bloom, as bright as uGlow says
uniform float uGlow;
uniform vec2 uResolution;
uniform float uVignette;
uniform float uDither;
uniform float uScotopic;
uniform float uMood;        // the real surroundings' grade, 0…1
uniform vec3 uShadowTint;
uniform vec3 uLightTint;
uniform vec3 uLift;
uniform float uSat;
uniform vec3 uTone;         // the weather's: how light, how hard, how dark toward the edges (render/moods.js)
uniform float uNoon;
uniform float uOpen;        // how far the eye has opened (render/eye.js): the light's factor
uniform float uSpill;       // how much of a film the glow is on
uniform float uFringe;      // how far red and blue part toward the corners (of the picture's height)
varying vec2 vUv;
${FXAA_CHUNK}
// STEP_CHUNK
float ign(vec2 p) {
    return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
#ifndef TONE_MAPPING
${CREAM_CHUNK}#endif           // (else three's own chunk has it already: render/film.js)
${FILM_CHUNK}// What to hand to three's ACES chunk (exposure 1) for it to show t: that curve, solved backwards.
vec3 beforeAces(vec3 t) {
    const mat3 OUT = mat3(0.643038, 0.059269, 0.005962, 0.311187, 0.931436, 0.063929, 0.045776, 0.009295, 0.930118);
    const mat3 IN = mat3(1.764741, -0.147028, -0.036337, -0.675778, 1.160252, -0.162436, -0.088963, -0.013224, 1.198773);
    vec3 y = min(OUT * t, vec3(0.9985)), a = 0.983729 * y - 1.0, b = 0.4329510 * y - 0.0245786, k = 0.238081 * y + 0.000090537;
    vec3 v = (-b - sqrt(max(b * b - 4.0 * a * k, 0.0))) / (2.0 * a);
    return max(IN * v * 0.6, vec3(0.0));
}

void main() {
    vec3 c = pcFinite(texture2D(tDiffuse, vUv).rgb);
    if (uFringe > 0.0) {
        // A lens bends blue more than red: nothing in the middle, a pixel or two in the corners.
        vec2 off = (vUv - 0.5) * dot(vUv - 0.5, vUv - 0.5) * uFringe;
        c.r = pcFinite(texture2D(tDiffuse, vUv + off).rgb).r;
        c.b = pcFinite(texture2D(tDiffuse, vUv - off).rgb).b;
    }
    #ifdef PC_FXAA
    if (uFxaa > 0.5) c = pcFxaa(c, vUv, 1.0 / max(uResolution, vec2(1.0)));
    #endif
    #ifdef STEP
    c = streaked(c, vUv);
    #endif
    vec4 glow = texture2D(tGlow, vUv);
    // (On film the light that runs over shows in the dark beside it; what is bright already hardly gains.)
    c += glow.rgb * (glow.a * uGlow) / (1.0 + uSpill * dot(c, vec3(0.2126, 0.7152, 0.0722)));
    #ifdef STEP
    c = ringed(c, vUv);
    #endif
    if (uScotopic > 0.0) {
        float s = uScotopic * (1.0 - smoothstep(0.03, 0.4, dot(c, vec3(0.2126, 0.7152, 0.0722))));
        c = mix(c, dot(c, vec3(0.06, 0.56, 0.38)) * vec3(0.86, 1.0, 1.40), s);
    }
    vec2 q = vUv - 0.5;
    q.x *= uResolution.x / max(uResolution.y, 1.0);
    float r = length(q) / length(vec2(0.5 * uResolution.x / max(uResolution.y, 1.0), 0.5));
    if (uMood > 0.0) {
        // The eye opens for what is dark; what burns already burns a little more, no further.
        c *= mix(uOpen, 1.0 + (uOpen - 1.0) * 0.30, smoothstep(0.22, 1.4, dot(c, vec3(0.2126, 0.7152, 0.0722))));
        // The weather's light and contrast, about middle grey.
        c *= mix(1.0, uTone.x * pow(max(dot(c, vec3(0.2126, 0.7152, 0.0722)) / 0.18, 1e-3), uTone.y - 1.0), uMood);
        // The hour's grade: hue apart in the shadows and the lights, blacks that never quite close.
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        // (More colour never takes more than part of a channel from bright light: the low Sun lost its blue and looked dull.)
        vec3 g = max(max(mix(vec3(l), c, uSat), c * 0.6 * smoothstep(0.6, 1.0, l)), vec3(0.0)) * mix(uShadowTint, uLightTint, smoothstep(0.015, 0.55, l) * creamOf(c, uNoon)) + uLift * exp(-l * 9.0);
        c = mix(c, g, uMood);
    }
    c *= 1.0 - min(uVignette + (0.22 + uTone.z) * uMood, 0.92) * smoothstep(0.30 - 0.30 * uTone.z, 1.0, r);
    // Backwards through ACES and forwards again is the film itself, but for bright and deep colours, which it softens to what a screen can show:
    // most of a picture (test/render.air.test.mjs) is spared the way.
    bool there = false;
    vec3 film = vec3(0.0);
    #ifdef TONE_MAPPING
    if (uMood > 0.0) {
        film = filmOf(c * toneMappingExposure);
        float most = max(max(film.r, film.g), film.b);
        there = uMood >= 1.0 && min(min(film.r, film.g), film.b) >= most * max(0.065, 1.7 * most - 0.7);
        if (!there) c = mix(c, beforeAces(film) / max(toneMappingExposure, 1e-3), uMood);
    }
    #endif
    gl_FragColor = vec4(there ? film : max(c, vec3(0.0)), 1.0);
    if (!there) {
        #include <tonemapping_fragment>
    }
    #include <colorspace_fragment>
    gl_FragColor.rgb += (ign(gl_FragCoord.xy) - 0.5) * uDither * (1.0 + 5.0 * uMood);   // a little film grain
}
`;

/**
 * Turns the final pass's FXAA on or off (a define: one program per variant, switched only on tier
 * changes, never per frame).
 * @param {object|null} pass FinalPass (an OutputPass has no FXAA and is left alone)
 * @param {boolean} on
 */
function setFxaa(pass, on) {
    for (const m of pass?.plain ? [pass.plain, pass.step] : []) {
        if (!m) continue;
        if (('PC_FXAA' in m.defines) === on) continue;
        if (on) m.defines.PC_FXAA = '';
        else delete m.defines.PC_FXAA;
        m.needsUpdate = true;
    }
}

/** @param {boolean} fxaa */
function createFinalPass(fxaa) {
    const make = (name, uniforms, defines, fragmentShader = FINAL_FRAG) => new THREE.ShaderMaterial({ name, defines, uniforms, vertexShader: FINAL_VERT, fragmentShader, depthTest: false, depthWrite: false });
    const material = make('FinalPass', {
            tDiffuse: { value: null },
            tDepth: { value: null },
            tGlow: { value: null }, uGlow: { value: 0 },
            uFxaa: { value: 1 },
            uResolution: { value: new THREE.Vector2(1, 1) },
            uVignette: { value: 0.12 },
            uDither: { value: 1 / 255 },
            uScotopic: { value: 0 },
            uMood: { value: 0 },
            uShadowTint: { value: new THREE.Vector3(1, 1, 1) },
            uLightTint: { value: new THREE.Vector3(1, 1, 1) },
            uLift: { value: new THREE.Vector3() },
            uSat: { value: 1 },
            uTone: { value: new THREE.Vector3(1, 1, 0) },
            uNoon: { value: 0 },
            uOpen: { value: 1 },
            uFringe: { value: 0 },
            uSpill: { value: 0 },
    }, fxaa ? { PC_FXAA: '' } : {});
    const pass = new ShaderPass(material);
    pass.needsSwap = false;
    pass.plain = material;
    /** The same with what a step lays over the picture (render/steps.js `over`: shaders/step.glsl.js); drawn only then, and only where that is. */
    pass.step = null;
    pass.walks = (over) => {
        if (pass.step || !over) return;
        const V4 = () => new THREE.Vector4(), some = () => ({ value: Array.from({ length: over.rings }, V4) });
        Object.assign(material.uniforms, { uStepP: { value: V4() }, uStreak: { value: V4() }, uRingC: some(), uRingN: some(), uRingY: some(), uRingK: some() });
        pass.step = make('FinalPass.step', material.uniforms, { ...material.defines, STEP: '' }, FINAL_FRAG.replace('// STEP_CHUNK', () => over.glsl));
    };
    pass.dispose = () => { pass.plain.dispose(); pass.step?.dispose(); };
    return pass;
}

/** True when the context can render into RGBA16F targets. */
function halfFloatRenderable(renderer) {
    try {
        const ext = renderer.extensions;
        return ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float');
    } catch {
        return false;
    }
}

/**
 * UnrealBloomPass (r170) builds each mip's blur with σ equal to the kernel
 * radius, truncated at ±1σ: almost a box filter, so a bright point (pin head,
 * Sun core) blooms into a visible square at the coarse mips. Re-weight every
 * kernel as a Gaussian with σ = radius / 2.2 (edge weight ≈ 0.09) so blooms
 * are round; the mip chain still provides the wide falloff.
 * @param {object} pass UnrealBloomPass
 */
function roundBloomKernels(pass) {
    const mats = pass.separableBlurMaterials;
    if (!Array.isArray(mats)) return;
    for (const m of mats) {
        const u = m?.uniforms?.gaussianCoefficients;
        const kr = Number(m?.defines?.KERNEL_RADIUS);
        if (!u || !Array.isArray(u.value) || !(kr > 0)) continue;
        const sigma = kr / 2.2;
        const coeffs = new Array(kr);
        for (let i = 0; i < kr; i++) coeffs[i] = Math.exp(-0.5 * (i * i) / (sigma * sigma));
        u.value = coeffs; // the shader normalises by the summed weights
    }
}

/**
 * Scrubs the bloom's input. UnrealBloom's high pass, five-mip blur and additive composite turn a
 * single NaN or Inf scene pixel into a block hundreds of pixels wide, which tone mapping shows
 * as a black rectangle. The high-pass material is the pass's own instance, so patching its
 * fragment shader leaves the vendored LuminosityHighPassShader untouched.
 * @param {object} pass UnrealBloomPass
 */
function sanitizeBloomInput(pass) {
    const m = pass.materialHighPassFilter;
    const from = 'vec4 texel = texture2D( tDiffuse, vUv );';
    if (!m || typeof m.fragmentShader !== 'string' || !m.fragmentShader.includes(from)) {
        console.warn('postfx: bloom input not sanitised (LuminosityHighPassShader changed)');
        return;
    }
    m.fragmentShader = FINITE_CHUNK + m.fragmentShader.replace(from,
        `vec4 texel = min( pcFinite( texture2D( tDiffuse, vUv ) ), vec4( ${BLOOM_INPUT_MAX.toFixed(1)} ) );\n\ttexel.rgb *= mix( 1.0, min( 1.0, 1.5 / max( dot( texel.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ), 1e-3 ) ), uFilm );`);
    m.fragmentShader = `uniform float uFilm; // by day on film: white walls and leaves in the Sun are bright, no lamps\n${m.fragmentShader}`;
    m.uniforms.uFilm = { value: 0 };
    m.needsUpdate = true;
}

function draw(renderer, pass, material, target) {
    pass.fsQuad.material = material;
    renderer.setRenderTarget(target);
    pass.fsQuad.render(renderer);
}
/**
 * UnrealBloomPass's render without what this chain has no use for: nothing is cleared that is then drawn over whole, and the light stays in
 * renderTargetsHorizontal[0], for the final pass to add (tGlow) instead of a pass over the whole picture.
 */
function renderBloom(renderer, _writeBuffer, readBuffer) {
    const auto = renderer.autoClear, u = this.highPassUniforms, c = this.compositeMaterial.uniforms;
    renderer.autoClear = false;
    u.tDiffuse.value = readBuffer.texture;
    u.luminosityThreshold.value = this.threshold;
    draw(renderer, this, this.materialHighPassFilter, this.renderTargetBright);
    let from = this.renderTargetBright;
    for (let i = 0; i < this.nMips; i++) {
        const m = this.separableBlurMaterials[i], h = this.renderTargetsHorizontal[i], v = this.renderTargetsVertical[i];
        m.uniforms.colorTexture.value = from.texture;
        m.uniforms.direction.value = UnrealBloomPass.BlurDirectionX;
        draw(renderer, this, m, h);
        m.uniforms.colorTexture.value = h.texture;
        m.uniforms.direction.value = UnrealBloomPass.BlurDirectionY;
        draw(renderer, this, m, v);
        from = v;
    }
    c.bloomStrength.value = this.strength;
    c.bloomRadius.value = this.radius;
    c.bloomTintColors.value = this.bloomTintColors;
    draw(renderer, this, this.compositeMaterial, this.renderTargetsHorizontal[0]);
    renderer.autoClear = auto;
}

/** The bloom mips' resolution relative to the drawing buffer (TierCfg bloom.scale, 0.1…1). */
function bloomScale(b) {
    return Number.isFinite(b?.scale) ? Math.max(0.1, Math.min(1, b.scale)) : 0.5;
}

function bloomEquals(a, b) {
    if (!a || !b) return a === b;
    return a.strength === b.strength && a.radius === b.radius && a.threshold === b.threshold && a.scale === b.scale;
}

/**
 * A second scene drawn over the first into the scene target (needsSwap false like every pass
 * here), its depth cleared first; skipped while the overlay scene is hidden.
 */
class OverlayPass extends Pass {
    constructor() {
        super();
        this.needsSwap = false;
        /** @type {{scene:THREE.Scene, camera:THREE.Camera}|null} */
        this.overlay = null;
    }

    render(renderer, writeBuffer, readBuffer) {
        const o = this.overlay;
        if (!o || !o.scene.visible) return;
        const ac = renderer.autoClear;
        renderer.autoClear = false;
        renderer.setRenderTarget(readBuffer);
        renderer.clearDepth();
        renderer.render(o.scene, o.camera);
        renderer.autoClear = ac;
    }
}

/** No surroundings on screen. */
const NO_MOOD = Object.freeze({ k: 0, opaque: false });

/**
 * Creates the composer for a tier that has `composer: true`.
 * @param {THREE.WebGLRenderer} renderer
 * @param {THREE.Scene} scene
 * @param {THREE.Camera} camera
 * @param {object} cfg TierCfg (SPEC §C.1)
 * @param {{w:number, h:number, dpr:number}} [size] CSS size and pixel ratio
 * @returns {{render():void, setSize(w:number,h:number,dpr:number):void, setTier(cfg:object):void, dispose():void,
 *   readonly inputTarget:THREE.WebGLRenderTarget, readonly bloomPass:any, readonly finalPass:any}}
 */
export function createPostFx(renderer, scene, camera, cfg, size) {
    const sz = new THREE.Vector2();
    renderer.getSize(sz);
    let w = size?.w ?? sz.x ?? 1;
    let h = size?.h ?? sz.y ?? 1;
    let dpr = size?.dpr ?? renderer.getPixelRatio();
    const hdr = halfFloatRenderable(renderer);
    const maxSamples = renderer.capabilities?.maxSamples ?? 4;

    let msaa = 0;
    let bloomCfg = null;
    let useFinal = true;
    let vision = 0;

    /** @type {EffectComposer} */
    let composer = null;
    let renderPass = null;
    let bloomPass = null;
    let finalPass = null;
    /** @type {AccumPass|null} */
    let accumPass = null;
    /** @type {SupersamplePass|null} */
    let ssPass = null;
    /** The air's pass (render/air.js) and its class, which comes with the first surroundings (`mood.Air`): opening the page takes neither. */
    let airPass = null, Air = null;
    let tierName = '';
    /** The surroundings' air and grade (setMood), read each frame; null: none. */
    let mood = null;
    /** What lies over the finished picture while somebody walks (setOver), or null; `shows`: the projection's own offset where it is to be seen now. */
    let over = null, shows = null, stands = false;
    /** The falling rain (setRain; its pass is `rain.pass`), or null. */
    let rain = null;
    /** The eye that opens in the shade (render/eye.js; comes with the surroundings, as the air does), and the place it last blinked for. */
    let eye = null, blinks = 0, seenAt = 0;
    const EYED = /^(high|max)$/;
    const overlayPass = new OverlayPass();

    function makeTarget(samples) {
        const s = Math.min(samples, maxSamples);
        const rw = Math.max(1, Math.round(w * dpr)), rh = Math.max(1, Math.round(h * dpr));
        const rt = new THREE.WebGLRenderTarget(rw, rh, {
            type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
            samples: s,
            depthBuffer: true,
            stencilBuffer: false,
            // Without MSAA the final pass's FXAA reads depth to find silhouettes; the AirPass always does.
            depthTexture: s === 0 || tierName !== 'low' ? new THREE.DepthTexture(rw, rh) : null,
        });
        rt.texture.name = 'postfx.scene';
        return rt;
    }

    function makeBloom(b) {
        const scale = bloomScale(b);
        const pass = new UnrealBloomPass(new THREE.Vector2(w * dpr * scale, h * dpr * scale), b.strength, b.radius, b.threshold);
        /** The mips' resolution relative to the drawing buffer (setTier changes it in place). */
        pass.pcScale = scale;
        // Soft knee above the threshold. The stock 0.01 makes the bright-pass nearly binary,
        // and at half resolution its boundary shows as 2-px stair steps along beam glows.
        if (pass.highPassUniforms?.smoothWidth) pass.highPassUniforms.smoothWidth.value = 0.5;
        sanitizeBloomInput(pass);
        roundBloomKernels(pass);
        for (const t of [pass.renderTargetBright, ...pass.renderTargetsHorizontal, ...pass.renderTargetsVertical]) {
            t.depthBuffer = false;
            // (Its own buffers are always half floats, which a few devices cannot draw into.)
            if (!hdr) t.texture.type = THREE.UnsignedByteType;
        }
        for (const m of [pass.materialHighPassFilter, ...pass.separableBlurMaterials, pass.compositeMaterial]) m.depthTest = m.depthWrite = false;
        // The composer hands passes full drawing-buffer sizes; run the bloom mips at `pcScale`.
        const baseSetSize = pass.setSize.bind(pass);
        pass.setSize = (pw, ph) => baseSetSize(Math.max(2, Math.round(pw * pass.pcScale)), Math.max(2, Math.round(ph * pass.pcScale)));
        pass.needsSwap = false;
        return pass;
    }

    /** FXAA stands in for MSAA when the scene target ends up with no samples. */
    function wantFxaa() {
        return Math.min(msaa, maxSamples) === 0;
    }

    function makeFinal(final) {
        if (final) { const p = createFinalPass(wantFxaa()); p.walks(over); return p; }
        const p = new OutputPass();
        p.needsSwap = false;
        return p;
    }

    /** Can this chain lay the rain over its pictures? (It needs the scene's depth.) */
    const rains = () => !!rain && tierName !== 'low' && !!composer.renderTarget2.depthTexture;

    /** Rebuilds the pass list from the current settings (only on tier changes). */
    function rebuildPasses() {
        composer.passes.length = 0;
        for (const p of [ssPass, accumPass]) if (p) p.composer = composer;
        if (bloomPass) bloomPass.render = useFinal ? renderBloom : UnrealBloomPass.prototype.render;
        composer.addPass(renderPass);
        // The orrery over the scene, before either history pass (and the bloom) takes the frame in.
        if (overlayPass.overlay) composer.addPass(overlayPass);
        if (airPass) composer.addPass(airPass);
        // One or the other: a long exposure stacks, otherwise idle frames may supersample.
        if (accumPass) composer.addPass(accumPass);
        else if (ssPass) composer.addPass(ssPass);
        // The rain after both: every frame shows its own drops, and no others.
        if (rains()) {
            rain.pass.composer = composer;
            rain.pass.camera = camera;
            rain.pass.mean = ssPass;
            rain.pass.depth = composer.renderTarget2.depthTexture;
            composer.addPass(rain.pass);
        }
        if (bloomPass) composer.addPass(bloomPass);
        composer.addPass(finalPass);
        if (finalPass?.uniforms?.tDepth) finalPass.uniforms.tDepth.value = composer.renderTarget2.depthTexture ?? null;
        if (finalPass?.uniforms?.uScotopic) finalPass.uniforms.uScotopic.value = vision;
        applySize();
    }

    /** How many parts of the picture have rings in them, once the final pass knows where. */
    const aimed = () => (shows && over && finalPass?.step && composer.renderTarget2.depthTexture ? over.aim(camera, w, h, finalPass.uniforms, shows[0], shows[1]) : 0);
    /** The final pass once more, only in those parts. */
    function drawRings(n) {
        const auto = renderer.autoClear;
        renderer.autoClear = false;
        renderer.setRenderTarget(null);
        renderer.setScissorTest(true);
        finalPass.material = finalPass.step;
        for (let i = 0; i < n; i++) { const r = over.rects[i]; renderer.setScissor(r[0], r[1], r[2], r[3]); finalPass.fsQuad.material = finalPass.step; finalPass.fsQuad.render(renderer); }
        finalPass.material = finalPass.plain;
        renderer.setScissorTest(false);
        renderer.setScissor(0, 0, w, h);
        renderer.autoClear = auto;
    }

    function applySize() {
        stands = false;
        composer.setPixelRatio(dpr);
        composer.setSize(w, h);
        if (finalPass?.uniforms?.uResolution) finalPass.uniforms.uResolution.value.set(w * dpr, h * dpr);
    }

    /** The air pass of a tier: its sample counts are defines, so another tier gets another pass. */
    function makeAir(name) {
        airPass?.dispose();
        airPass = Air && name !== 'low' ? new Air(hdr ? THREE.HalfFloatType : THREE.UnsignedByteType, name, mood) : null;
    }

    /** The composer's buffers: the scene's own (read first) and the plain one the passes work in. */
    function setBuffers(target) {
        composer.renderTarget1?.dispose();
        composer.renderTarget2?.dispose();
        composer.renderTarget2 = target;
        composer.renderTarget1 = new THREE.WebGLRenderTarget(target.width, target.height, { type: target.texture.type, depthBuffer: false, stencilBuffer: false });
        composer.renderTarget1.texture.name = 'postfx.work';
        firstBuffers();
    }
    function firstBuffers() {
        composer.readBuffer = composer.renderTarget2;
        composer.writeBuffer = composer.renderTarget1;
    }

    function build(nextCfg) {
        tierName = nextCfg?.name ?? 'medium';
        msaa = Math.max(0, Math.round(nextCfg?.msaa ?? 0));
        makeAir(tierName);
        bloomCfg = nextCfg?.bloom ? { ...nextCfg.bloom } : null;
        useFinal = nextCfg?.finalPass !== false;
        composer = new EffectComposer(renderer, makeTarget(0));
        setBuffers(makeTarget(msaa));
        renderPass = new RenderPass(scene, camera);
        bloomPass = bloomCfg ? makeBloom(bloomCfg) : null;
        finalPass = makeFinal(useFinal);
        rebuildPasses();
    }

    build(cfg);

    return {
        /**
         * Renders the scene through the chain to the canvas. `ss` ({weight}) blends this frame into
         * the supersampling history; null or absent skips that pass.
         * @param {{weight:number}|null} [ss]
         */
        render(ss) {
            const fxaa = finalPass?.uniforms?.uFxaa;
            if (ssPass) {
                ssPass.enabled = !!ss && !accumPass;
                if (ssPass.enabled) ssPass.weight = ss.weight;
                // Lightning (render/storm.js): its frames go beside the mean, and the rain's pass mixes them in.
                const flash = rain?.flash;
                ssPass.aside = flash ? flash.aside : 0;
                if (ssPass.lit && !flash?.on) ssPass.dropLit();
            }
            const g = finalPass?.uniforms?.uMood ? finalPass.uniforms : null, k = mood ? mood.k : 0;
            airPass?.setMood(mood ?? NO_MOOD, camera, !!ss);
            // While the picture is being averaged every frame takes other samples; otherwise the noise stands still.
            if (mood?.seed) mood.seed.value = ss ? (mood.seed.value + 0.61803399) % 1 : 0;
            if (g) {
                g.uMood.value = k;
                if (k > 0) {
                    g.uShadowTint.value.copy(mood.shadow);
                    g.uLightTint.value.copy(mood.light);
                    g.uLift.value.copy(mood.lift);
                    g.uSat.value = mood.sat;
                    g.uTone.value.set(mood.expo ?? 1, mood.bite ?? 1, mood.rim ?? 0);
                    g.uNoon.value = mood.noon;
                }
                // (Also where there is no street any more, on the globe and on Mars: then none.)
                const lens = EYED.test(tierName) ? k : 0;
                g.uSpill.value = 5 * lens * (mood?.film ?? 0);
                g.uFringe.value = 0.0055 * lens * (mood?.lens ?? 0);
                // (On the tiers that have the time, and by day.)
                if (k > 0 && mood.Eye && EYED.test(tierName)) {
                    eye ??= mood.Eye(renderer);
                    if (mood.blinks !== blinks) { blinks = mood.blinks; eye.blink(); }
                    const t = performance.now(), dt = Math.min(0.1, (t - seenAt) / 1000);
                    seenAt = t;
                    eye.step(dt, mood.again);
                    g.uOpen.value = 2 ** (eye.stops * (mood.eyed ?? 0) * k);
                } else g.uOpen.value = 1;
            }
            if (bloomPass && bloomCfg) {
                // Bright things bleed wider and sooner in the mist.
                const s = k * (mood ? mood.glow : 0);
                bloomPass.threshold = bloomCfg.threshold + (0.42 - bloomCfg.threshold) * s;
                bloomPass.strength = bloomCfg.strength + 0.10 * s;
                // By day what bleeds is warm, the more so the farther it goes, and stays close: the halation of film.
                const t = bloomPass.bloomTintColors, n = k * (mood?.noon ?? 0);
                // On High and Max light runs over as on film: all that is sunny a little, far out into the shade beside it, the farther the more to rose and violet (halation); on the others only what burns.
                const f = EYED.test(tierName) ? k * (mood?.film ?? 0) : 0, w = n * (1 - f);
                // (At high noon paving in the Sun does not glow, only what is brighter.)
                bloomPass.threshold += 0.7 * w + (0.75 + 0.9 * n - bloomPass.threshold) * f;
                if (bloomPass.materialHighPassFilter?.uniforms.uFilm) bloomPass.materialHighPassFilter.uniforms.uFilm.value = 0.9 * f * n;
                bloomPass.strength += (0.40 - bloomPass.strength) * f;
                bloomPass.radius = (bloomCfg.radius + (0.85 - bloomCfg.radius) * s * (1 - n) - 0.10 * n) * (1 - f) + 0.92 * f;
                for (let i = 0; i < t.length; i++) {
                    const warm = 1 + w * (0.45 - 0.22 * i), out = i / 4;
                    t[i].set(warm, (1 - 0.07 * w * (i + 1)) * warm, (1 - 0.13 * w * (i + 1)) * warm).multiply(HALO.set(1 + 0.05 * f * out, 1 - 0.13 * f * out, 1 + 0.01 * f * out));
                }
            }
            if (fxaa) fxaa.value = ssPass?.enabled && ssPass.samples + 1 >= SS_NO_FXAA_SAMPLES ? 0 : 1;
            if (rain?.pass.target && !rain.pass.enabled) rain.pass.release();
            if (useFinal) {
                finalPass.uniforms.tGlow.value = bloomPass?.renderTargetsHorizontal[0].texture ?? null;
                finalPass.uniforms.uGlow.value = bloomPass ? 1 : 0;
            }
            // Only the air and the rain ask how far things are: the depth's samples are not settled for nobody.
            const n = aimed(), fast = n >= 0 && !!shows && over?.streaks > 0 && !!finalPass?.step;
            composer.renderTarget2.resolveDepthBuffer = !!airPass?.enabled || !!rain?.pass.enabled || n > 0;
            firstBuffers();
            if (fast) finalPass.material = finalPass.step;
            composer.render(0);
            if (eye && k > 0 && mood.opaque && (mood.eyed ?? 0) > 0) eye.look(composer.readBuffer.texture, mood.again);
            if (fast) finalPass.material = finalPass.plain; else if (n > 0) drawRings(n);
            stands = true;
        },
        /**
         * Between two frames of the scene: the rain as it has fallen since, over the picture that stands.
         * @returns {boolean} false: it does not rain, or that picture is gone
         */
        renderRain(withOver = false) {
            const p = rain?.pass;
            if (!p?.enabled || !p.from || p.composer !== composer) return false;
            // (Lightning takes its bloom along as it fades: that one is made anew.)
            const fades = !!bloomPass && !!p.mean?.lit && p.flash?.k > 0;
            p.glow = fades ? null : bloomPass?.renderTargetsHorizontal[0].texture ?? null;
            p.render(renderer, null, p.from);
            p.glow = null;
            if (fades) bloomPass.render(renderer, null, p.target, 0, false);
            if (useFinal) finalPass.uniforms.uGlow.value = fades ? 1 : 0;       // (else it is in the picture already)
            finalPass.render(renderer, null, p.target, 0, false);
            const n = withOver ? aimed() : 0;
            if (n > 0) drawRings(n);
            renderer.setRenderTarget(null);
            return true;
        },
        /** The picture as it stands, with the rings where they are now. @returns {boolean} false: it is gone */
        renderOver() {
            if (!stands || !useFinal || !shows) return false;
            finalPass.render(renderer, null, composer.readBuffer, 0, false);
            const n = aimed();
            if (n > 0) drawRings(n);
            renderer.setRenderTarget(null);
            return true;
        },
        setOver(o) { over = o; if (useFinal) finalPass.walks(o); },
        /** Where it is to be seen: the camera's own offset (without a jitter), or null. */
        set shows(v) { shows = v; },
        /** The falling rain (render/rainfall.js), or null. */
        setRain(r) {
            rain?.pass.release();
            rain = r;
            rebuildPasses();
        },
        /** True when the rain is drawn here and not in the scene. */
        get rains() { return rains(); },
        /**
         * @param {number} nw CSS width
         * @param {number} nh CSS height
         * @param {number} ndpr pixel ratio
         */
        setSize(nw, nh, ndpr) {
            w = Math.max(1, nw);
            h = Math.max(1, nh);
            if (Number.isFinite(ndpr) && ndpr > 0) dpr = ndpr;
            applySize();
        },
        /**
         * Night-vision strength for the final pass (0 = none). An OutputPass (finalPass: false)
         * has no grade. Cheap: called every rendered frame.
         * @param {number} s 0…1
         */
        /** The real surroundings' air and grade (render/scenery.js `mood`; the object is kept and read each frame). */
        setMood(m) {
            mood = m;
            if (!m?.Air || m.Air === Air) return;
            Air = m.Air;
            makeAir(tierName);
            rebuildPasses();
        },
        setVision(s) {
            vision = Number.isFinite(s) ? Math.min(1, Math.max(0, s)) : 0;
            if (finalPass?.uniforms?.uScotopic) finalPass.uniforms.uScotopic.value = vision;
        },
        /**
         * Long-exposure stacking on or off: creates the AccumPass (its two targets are allocated
         * now, at the current size) or disposes it. Called on Expose changes only.
         * @param {boolean} on
         */
        setAccumulation(on) {
            if (!!on === !!accumPass) return;
            if (on) accumPass = new AccumPass(hdr ? THREE.HalfFloatType : THREE.UnsignedByteType);
            else {
                accumPass.dispose();
                accumPass = null;
            }
            rebuildPasses();
        },
        /**
         * Idle supersampling available or not (the tier's `supersample`): creates the pass (its target
         * is allocated by the first accumulated frame) or disposes it. Called on tier changes only.
         * @param {boolean} on
         */
        setSupersample(on) {
            if (!!on === !!ssPass) return;
            if (on) ssPass = new SupersamplePass(hdr ? THREE.HalfFloatType : THREE.UnsignedByteType);
            else {
                ssPass.dispose();
                ssPass = null;
            }
            rebuildPasses();
        },
        /** The bloom's pass, or null: to look into. */
        get bloom() { return bloomPass; },
        /** The eye (render/eye.js), or null. */
        get eye() { return eye; },
        /** The supersampling pass (`samples` in its history), or null. */
        get supersample() { return ssPass; },
        /**
         * A one-off capture at another size (render/context.js capture): `true` bypasses the stack
         * and freezes it at its size, `false` brings it back. The caller resizes around it. A video
         * session's `stack` option keeps the long exposure running at the capture's size instead (a
         * star-trail time-lapse: it restarts there, and again back on screen).
         * @param {boolean} on
         * @param {{stack?:boolean}} [opts]
         */
        setCapture(on, opts) {
            if (ssPass) ssPass.frozen = !!on;
            if (!accumPass || (on && opts?.stack)) return;
            if (on) {
                accumPass.frozen = true;
                accumPass.enabled = false;
            } else {
                accumPass.frozen = false;
                accumPass.enabled = true;
            }
        },
        /**
         * The overlay scene drawn after the main one (render/context.js setOverlay), or null.
         * @param {{scene:THREE.Scene, camera:THREE.Camera}|null} o
         */
        setOverlay(o) {
            const had = !!overlayPass.overlay;
            overlayPass.overlay = o && o.scene && o.camera ? o : null;
            if (had !== !!overlayPass.overlay) rebuildPasses();
        },
        /** The stacking pass while Expose is on (flags `add`, `frames`, `reset()`), else null. */
        get accum() { return accumPass; },
        /** Applies a new tier in place: MSAA, bloom and final-pass changes only. */
        setTier(nextCfg) {
            const name = nextCfg?.name ?? 'medium';
            if (name !== tierName) {
                tierName = name;
                makeAir(name);
            }
            const nextMsaa = Math.max(0, Math.round(nextCfg?.msaa ?? 0));
            const nextBloom = nextCfg?.bloom ? { ...nextCfg.bloom } : null;
            const nextFinal = nextCfg?.finalPass !== false;
            if (nextMsaa !== msaa) {
                msaa = nextMsaa;
                setBuffers(makeTarget(msaa));
            }
            if (!bloomEquals(bloomCfg, nextBloom)) {
                if (bloomPass && nextBloom) {
                    // In place, the mips re-sized by rebuildPasses(): a new pass would compile its
                    // eight programs again (the old one's die with it).
                    bloomPass.strength = nextBloom.strength;
                    bloomPass.radius = nextBloom.radius;
                    bloomPass.threshold = nextBloom.threshold;
                    bloomPass.pcScale = bloomScale(nextBloom);
                } else {
                    bloomPass?.dispose();
                    bloomPass = nextBloom ? makeBloom(nextBloom) : null;
                }
                bloomCfg = nextBloom;
            }
            if (nextFinal !== useFinal) {
                finalPass?.dispose();
                useFinal = nextFinal;
                finalPass = makeFinal(useFinal);
            } else {
                setFxaa(finalPass, wantFxaa());
            }
            rebuildPasses();
        },
        dispose() {
            accumPass?.dispose();
            accumPass = null;
            ssPass?.dispose();
            ssPass = null;
            airPass?.dispose();
            airPass = null;
            bloomPass?.dispose();
            finalPass?.dispose();
            rain?.pass.release();
            rain = null;
            renderPass?.dispose?.();
            composer?.dispose();
            eye?.dispose();
            eye = null;
            composer = null;
        },
        /**
         * The passes' own materials for render/context.js compile(), as [material, toCanvas, …]:
         * stacking, supersampling and bloom draw into targets, the final pass into the canvas. An
         * OutputPass picks its defines at render time and is left out.
         * @returns {Array<THREE.Material|boolean>}
         */
        passMaterials() {
            const out = [];
            for (const m of airPass?.materials ?? []) out.push(m, false);
            for (const m of accumPass?.materials ?? []) out.push(m, false);
            for (const m of ssPass?.materials ?? []) out.push(m, false);
            if (rains()) for (const m of rain.pass.materials) out.push(m, false);
            if (bloomPass) {
                for (const m of [bloomPass.materialHighPassFilter, ...bloomPass.separableBlurMaterials,
                    bloomPass.compositeMaterial, useFinal ? null : bloomPass.blendMaterial]) if (m) out.push(m, false);
            }
            if (useFinal && finalPass?.material) out.push(finalPass.plain, true);
            // (Only where somebody can walk: the page opens without it.)
            if (finalPass?.step) out.push(finalPass.step, true);
            return out;
        },
        /** The HDR target the scene is rendered into (used to compile matching shader variants). */
        get inputTarget() { return composer ? composer.renderTarget2 : null; },
        get bloomPass() { return bloomPass; },
        get finalPass() { return finalPass; },
        get hdr() { return hdr; },
        /** True when the final pass runs FXAA (no MSAA on the scene target). */
        get fxaa() { return !!finalPass?.material?.defines && 'PC_FXAA' in finalPass.material.defines; },
    };
}
