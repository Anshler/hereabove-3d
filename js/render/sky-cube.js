/**
 * The clear sky and the mist before it, for the real surroundings: both are smooth, hardly change from one frame to the next
 * and are long sums for every pixel (render/ground.js: Preetham's dome with its hours, city light and moonlight; the haze over the
 * land). So they are worked out once into two small cubes, again only when something in them has changed, and looked up
 * from there: on an integrated GPU that is some two milliseconds of every frame. What is sharp, the horizon, is worked out
 * where it is drawn. Clouds, stars and the Moon are no part of it.
 *
 * Needs half-float targets; without them ground.js goes on drawing both directly.
 * @module render/sky-cube
 */
import * as THREE from 'three';
import { FILM } from './film.js';
import { INFINITY_VERT_CHUNK } from './shaders/sky.glsl.js';

const SIZE = 128;
/** One and a half texels of a cube, as the sine of an angle. */
const EDGE = (1.5 * 2 / SIZE).toFixed(4);

const VERT = /* glsl */`
varying vec3 vDir;
${INFINITY_VERT_CHUNK}
void main() {
    vDir = LIFTED;
    gl_Position = CLIP;
}
`;
const SKY_FRAG = /* glsl */`
uniform samplerCube uCube;
varying vec3 vDir;
void main() {
    gl_FragColor = vec4(texture(uCube, vDir).rgb, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;
// GROUND_FRAG behind the surroundings (uVeil 1, uFall 0): its colour from the cube, how much of it from here.
const MIST_FRAG = /* glsl */`
#define EDGE ${EDGE}
uniform samplerCube uCube;
uniform vec3 uUp;
uniform vec3 uMist;
uniform float uEyeM;
uniform float uDip;
uniform vec4 uFogL;
uniform float uCover;
uniform float uDisplay;
uniform vec4 uFlash;       // (lightning is over before a cube is drawn: ground.glsl.js skyAt)
uniform vec3 uFlashW;
varying vec3 vDir;
void main() {
    vec3 d = normalize(vDir);
    float h = clamp(dot(d, uUp) + uDip, -1.0, 1.0), hDeg = degrees(asin(h)), w = clamp(0.75 * fwidth(hDeg), 0.003, 0.3);
    float a = 1.0 - smoothstep(-w, w, hDeg), low = 1.0 - exp(-uMist.x * uMist.y * exp(-uEyeM / uMist.y) / (abs(h) + 0.015));
    low = mix(low, 1.0, uFogL.a * (0.85 + 0.15 * pow(max(uFogL.a, 0.0), 8.0)));
    a = (a + low * (0.94 + 0.06 * uFogL.a) * (1.0 - a)) * uCover;
    // (The colour steps at the horizon: each side reads a texel and a half away from it, or the two run into each other in a texel's teeth.)
    vec3 from = d + uUp * ((h < 0.0 ? min(h, -EDGE) : max(h, EDGE)) - h);
    gl_FragColor = vec4((texture(uCube, from).rgb + uFlash.rgb * uDisplay * (0.10 + 0.65 * exp((dot(d, uFlashW) - 1.0) * uFlash.a))) * a, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

/** Can this context draw them? */
export const canCube = (renderer) => !!renderer?.extensions && (renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float'));

const bits = new Float32Array(1), whole = new Uint32Array(bits.buffer);
const add = (h, v) => { bits[0] = v; return Math.imul(h ^ whole[0], 0x01000193); };
/** A number that changes when one of the uniforms does. (No text, no objects: it is asked for every frame.) */
export function stampOf(list, h = 7) {
    for (const u of list) {
        const v = u.value;
        if (typeof v === 'number') h = add(h, v);
        else if (v?.isVector4) h = add(add(add(add(h, v.x), v.y), v.z), v.w);
        else if (v?.isVector3) h = add(add(add(h, v.x), v.y), v.z);
        else if (v?.length) for (let i = 0; i < v.length; i++) h = add(h, v[i]);
    }
    return h;
}

/**
 * @param {object} rc RenderContext
 * @param {{sky:THREE.Mesh, ground:THREE.Mesh}} o the meshes that draw them directly
 */
export function createSkyCube(rc, { sky, ground }) {
    const look = (from, name, fragmentShader, defines) => {
        const m = from.material;
        return new THREE.ShaderMaterial({
            name, defines, vertexShader: VERT, fragmentShader, side: THREE.BackSide, transparent: m.transparent, depthWrite: false, depthTest: false,
            blending: m.blending, blendEquation: m.blendEquation, blendSrc: m.blendSrc, blendDst: m.blendDst, blendSrcAlpha: m.blendSrcAlpha, blendDstAlpha: m.blendDstAlpha,
            uniforms: { uCube: { value: null }, ...FILM, ...Object.fromEntries(['uUp', 'uMist', 'uEyeM', 'uDip', 'uFogL', 'uCover', 'uDisplay', 'uFlash', 'uFlashW'].filter((k) => ground.material.uniforms[k]).map((k) => [k, ground.material.uniforms[k]])) },
        });
    };
    // The land's own shader, asked for its colour alone.
    const plain = ground.material, into = new THREE.ShaderMaterial({
        name: 'ground.cube', uniforms: plain.uniforms, vertexShader: plain.vertexShader, fragmentShader: plain.fragmentShader,
        defines: { ...plain.defines, TO_CUBE: '' }, side: THREE.BackSide, depthWrite: false, depthTest: false,
    });
    into.userData.offscreen = true;                          // (context.js compile)
    const make = (mesh, material, shown) => {
        const rt = new THREE.WebGLCubeRenderTarget(SIZE, { type: THREE.HalfFloatType, generateMipmaps: false, minFilter: THREE.LinearFilter, depthBuffer: false });
        const scene = new THREE.Scene(), copy = new THREE.Mesh(mesh.geometry, material), cam = new THREE.CubeCamera(0.01, 2000, rt);
        copy.frustumCulled = false;
        copy.scale.copy(mesh.scale);
        scene.add(copy);
        shown.uniforms.uCube.value = rt.texture;
        return { rt, scene, copy, cam, shown, list: Object.values(material.uniforms).filter((u) => u.value !== null && !u.value?.isTexture), stamp: NaN };
    };
    const skyC = make(sky, sky.material, look(sky, 'ground.sky.look', SKY_FRAG, { LIFTED: 'normalize(position)', CLIP: '(projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0)).xyww' }));
    const mistC = make(ground, into, look(ground, 'ground.mist.look', MIST_FRAG, { LIFTED: 'normalize(mat3(modelMatrix) * position)', CLIP: 'infinityClip(vDir) * vec4(1.0, 1.0, 0.0, 1.0)' }));
    // (Compiled with the rest: render/scenery.js warm. The two direct ones are there as well: while the cubes stand in for them they
    // are on no mesh, and another tier's defines would be compiled in the first frame of the way out.)
    const standIns = new THREE.Group(), none = new THREE.BufferGeometry();
    standIns.visible = false;
    for (const m of [skyC.shown, mistC.shown, into, sky.material, plain]) standIns.add(new THREE.Mesh(none, m));

    // What is drawn into a cube is compiled for one: on the low tier the picture itself goes to the canvas, with other programs.
    const stand = new THREE.Mesh(none), eye = new THREE.PerspectiveCamera();
    let ready = false, linkId = 0, also = [];
    function link(more = also) {
        const r = rc.renderer, mine = ++linkId;
        also = more;
        ready = false;
        if (!r?.compile || !r.setRenderTarget) return;
        const old = r.getRenderTarget(), programs = [];
        try {
            for (const m of [skyC.copy.material, into, skyC.shown, mistC.shown, ...also]) {
                r.setRenderTarget(rc.direct && (m === skyC.shown || m === mistC.shown) ? null : skyC.rt);      // (those two are the picture)
                stand.material = m;
                r.compile(stand, eye);
                programs.push(r.properties.get(m).currentProgram);
            }
        } catch { /* it shows at the first use */ }
        r.setRenderTarget(old);
        const poll = () => {
            if (mine !== linkId) return;
            if (rc.lost || !programs.every((p) => !p || p.isReady())) { setTimeout(poll, 20); return; }
            ready = true;
            rc.invalidate?.();
        };
        poll();
    }
    const offRestored = rc.onContextRestored?.(() => link());

    function draw(c, at, more) {
        const s = stampOf(c.list, more);
        if (s === c.stamp) return false;
        c.stamp = s;
        c.copy.position.copy(at);
        c.copy.updateMatrixWorld();
        c.cam.position.copy(at);
        c.cam.updateMatrixWorld();
        c.cam.update(rc.renderer, c.scene);
        return true;
    }
    return {
        standIns, sky: skyC.shown, mist: mistC.shown,
        /** Compiles what is drawn into the cubes, and `more` that the light probe draws; until then `ready` is false. */
        link, get ready() { return ready; },
        /** The sky, if it has changed; before the light probe, which looks at it. */
        updateSky: (at) => draw(skyC, at, 7),
        /** The mist, if it has; after the probe, whose light is in it (`serial`: how often that has been drawn). */
        updateMist: (at, serial) => draw(mistC, at, 11 + serial),
        /** Everything is drawn again (the context was lost). */
        forget() { skyC.stamp = mistC.stamp = NaN; for (const c of [skyC, mistC]) c.rt.dispose(); },
        dispose() { linkId++; offRestored?.(); none.dispose(); for (const c of [skyC, mistC]) { c.rt.dispose(); c.shown.dispose(); } into.dispose(); },
    };
}
