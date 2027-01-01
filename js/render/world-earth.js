/**
 * Home in another world's sky as what it is, a ball (render/world-place.js): drawn with the globe's own maps (render/textures.js) once it is wide enough to be more than a
 * star, two degrees from the Moon, half a minute of arc from Mars or Venus and only in the telescope. Until then it is a glyph like the planets
 * (render/bodies.js), which fades as this one comes: `rc.homeDisc` says how far.
 *
 * @module render/world-earth
 */
import * as THREE from 'three';
import { HOME_VERT, HOME_FRAG, SPARK_VERT, SPARK_FRAG } from './shaders/world-earth.glsl.js';
import { dayKeyFor, nightKeyFor, cloudsKeyFor, interimKeyFor, previewKeyFor } from './textures.js';
import { scopeBlend } from '../astro/disc.js';
import { earthSlot, worldTraits } from '../astro/bodies.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/** @param {object} rc RenderContext @param {string} id the world @param {{textures:object|null, ground?:boolean}} deps `ground`: on its ground (else beside it, where no dusk drowns the glyph) */
export function createWorldEarth(rc, id, { textures, ground = true }) {
    let slot = earthSlot(id);
    const v3 = (x = 0, y = 0, z = 0) => ({ value: new THREE.Vector3(x, y, z) });
    const blank = new THREE.DataTexture(new Uint8Array([20, 40, 90, 255]), 1, 1);
    blank.needsUpdate = true;
    const u = {
        uDir: v3(0, 0, -1), uSide: v3(1), uTop: v3(0, 1), uWide: { value: 0.01 }, uPole: v3(0, 1), uPrime: v3(1), uLight: v3(0, 0, 1), uDay: { value: blank }, uNight: { value: blank }, uClouds: { value: blank },
        uHas: { value: new THREE.Vector2() }, uEdge: { value: 0.1 }, uGain: { value: 1 }, uLamps: { value: 0.35 }, uThrough: v3(1, 1, 1), uSolid: { value: 1 }, uFade: { value: 0 },
    };
    const geometry = new THREE.PlaneGeometry(2, 2);
    const material = new THREE.ShaderMaterial({
        name: 'place.earth', uniforms: u, vertexShader: HOME_VERT, fragmentShader: HOME_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide,
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'place.earth';
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = -57.5;                                // over the stars and the glyphs, under the ground and the clouds
    mesh.visible = false;
    // (Over the giants the glyph alone is lost in the dusk the Earth never leaves; on Mercury, whose sky is black by day, it is dimmed for a day it does not have.)
    const sparkU = { uDir: u.uDir, uSpan: { value: new THREE.Vector2(0.01, 0.01) }, uSpark: v3() };
    const bright = id === 'mercury' ? 1.5 : 1, spark = ground && (id === 'mercury' || worldTraits(id, 'ground').ground === 'clouds') ? new THREE.Mesh(geometry, new THREE.ShaderMaterial({ name: 'place.spark', uniforms: sparkU, vertexShader: SPARK_VERT, fragmentShader: SPARK_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })) : null;
    const group = new THREE.Group();
    group.add(mesh);
    if (spark) { spark.frustumCulled = false; spark.matrixAutoUpdate = false; spark.renderOrder = -57.4; group.add(spark); }
    let cfg = null, half = 0, above = true;

    /** The best map that is there now. */
    function bind(uniform, key) {
        for (const k of [key, interimKeyFor(key), previewKeyFor(key)]) if (k && textures?.isReady?.(k)) { uniform.value = textures.get(k); return true; }
        return false;
    }
    return {
        object3d: group, uniforms: u,
        apply(snap) {
            const e = snap.bodies[slot];
            u.uDir.value.fromArray(e.dirS).normalize();
            u.uPole.value.fromArray(e.poleS).normalize();
            u.uPrime.value.fromArray(e.primeS).normalize();
            u.uLight.value.fromArray(e.lightS).normalize();
            half = e.angDiamArcsec / 7200 * Math.PI / 180;
            above = ground ? e.altDeg > -3 : e.above;
        },
        /** Another world to see it from. */
        setWorld(next) { slot = earthSlot(next); },
        /** @param {THREE.PerspectiveCamera} cam @param {number} blend @param {number} gain how bright a white cloud in the Sun comes out @param {number} lamps @param {number[]} air what the viewer's own air lets by
         * @param {number} [solid] how far it hides what is behind it: not at all where the air before it is lit, or its night side would be a hole in the sky */
        update(cam, blend, gain, lamps, air, solid = 1) {
            const h = rc.renderer.domElement.height, pxPerRad = 0.5 * h * cam.projectionMatrix.elements[5], px = half * pxPerRad, k = above ? scopeBlend(px) * clamp(blend, 0, 1) : 0;
            rc.homeDisc = k;
            mesh.visible = k > 0.002;
            if (spark) {
                // (Redder and dimmer the lower it stands, but never gone.)
                const r = 15 * bright * rc.renderer.getPixelRatio(), w = rc.renderer.domElement.width, s = blend * (1 - k);
                spark.visible = above && s > 0.01;
                sparkU.uSpan.value.set(2 * r / w, 2 * r / h);
                sparkU.uSpark.value.set(0.80 * (0.35 + 0.65 * air[0] ** 0.3), 0.92 * (0.35 + 0.65 * air[1] ** 0.3), 0.35 + 0.65 * air[2] ** 0.3).multiplyScalar(s * bright);
            }
            if (!mesh.visible) return;
            const e = cam.matrixWorld.elements, d = u.uDir.value;
            u.uTop.value.set(e[4], e[5], e[6]).addScaledVector(d, -u.uTop.value.dot(d)).normalize();
            u.uSide.value.crossVectors(d, u.uTop.value).normalize();
            u.uWide.value = Math.tan(half);
            u.uEdge.value = clamp(1.4 / Math.max(px, 0.5), 0.001, 1);
            u.uFade.value = k;
            u.uSolid.value = solid;
            u.uGain.value = gain;
            u.uLamps.value = lamps;
            u.uThrough.value.fromArray(air);
            if (!bind(u.uDay, dayKeyFor(cfg))) u.uDay.value = blank;
            u.uHas.value.x = bind(u.uNight, nightKeyFor(cfg)) ? 1 : 0;
            const c = cloudsKeyFor(cfg);
            u.uHas.value.y = c && bind(u.uClouds, c) ? 1 : 0;
        },
        setQuality(c) { cfg = c; },
        rest() { rc.homeDisc = 0; mesh.visible = false; if (spark) spark.visible = false; u.uDay.value = u.uNight.value = u.uClouds.value = blank; },
        dispose() { this.rest(); geometry.dispose(); material.dispose(); spark?.material.dispose(); blank.dispose(); },
    };
}
