/**
 * The eye that looks at the picture (render/postfx.js, High and Max): it opens in a street that lies in the shade and closes a little before a sunny square, as an eye does and a
 * camera set for the hour cannot. Measured on the card at a few hundred points, read back without waiting for it, a few times a second while the picture changes.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const W = 32, H = 18, EVERY_MS = 220;
/** The light (log2) a day's picture has where it needs no help; how much of what is missing the eye makes up for; how far it closes and opens (stops). */
export const EYE = Object.freeze({ at: -2.85, gives: 0.66, least: -0.22, most: 1.25, seconds: 0.55 });

/**
 * How far the eye opens for a picture, from the light of its points: what is bright does not count, or the sky would decide.
 * @param {ArrayLike<number>} logs log2 of the light, any order @returns {number} stops
 */
export function opens(logs) {
    const a = Float64Array.from(logs).sort(), n = Math.max(1, Math.floor(a.length * 0.7));
    let sum = 0;
    for (let i = 0; i < n; i++) sum += a[i];
    return Math.min(EYE.most, Math.max(EYE.least, (EYE.at - sum / n) * EYE.gives));
}

/** @param {THREE.WebGLRenderer} renderer */
export function createEye(renderer) {
    const rt = new THREE.WebGLRenderTarget(W, H, { depthBuffer: false, stencilBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), bytes = new Uint8Array(4 * W * H), logs = new Float64Array(W * H);
    const material = new THREE.ShaderMaterial({
        name: 'eye', depthTest: false, depthWrite: false, toneMapped: false, uniforms: { tScene: { value: null } },
        vertexShader: 'varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: `
uniform sampler2D tScene;
varying vec2 vUv;
void main() {
    float l = 0.0;
    for (int i = 0; i < 9; i++) {
        vec3 c = max(texture2D(tScene, vUv + (vec2(i % 3, i / 3) - 1.0) / vec2(${W}.0, ${H}.0) * 0.33).rgb, vec3(0.0));
        l += log2(clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-4, 60.0));
    }
    gl_FragColor = vec4(vec3((l / 9.0 + 14.0) / 20.0), 1.0);
}`,
    });
    material.userData.offscreen = true;
    const quad = new FullScreenQuad(material);
    let wanted = null, now = 0, asked = -1e9, busy = false, gone = false, still = true;

    return {
        material,
        /** Stops it is open now, and the light it saw last (log2, for looking into it). */
        get stops() { return now; }, get wanted() { return wanted; },
        /** Another place: it comes out of the mist wide awake. */
        blink() { wanted = null; now = 0; still = true; asked = -1e9; },
        /** After a picture: looks at it, if it is time. @param {THREE.Texture} scene @param {(() => void)} again asks for another picture */
        look(scene, again) {
            const t = performance.now();
            if (busy || gone || t - asked < EVERY_MS) return;
            asked = t;
            const was = renderer.getRenderTarget(), auto = renderer.autoClear;
            material.uniforms.tScene.value = scene;
            renderer.autoClear = false;
            renderer.setRenderTarget(rt);
            quad.render(renderer);
            renderer.setRenderTarget(was);
            renderer.autoClear = auto;
            busy = true;
            renderer.readRenderTargetPixelsAsync(rt, 0, 0, W, H, bytes).then(() => {
                busy = false;
                if (gone) return;
                for (let i = 0; i < logs.length; i++) logs[i] = bytes[4 * i] / 255 * 20 - 14;
                wanted = opens(logs);
                if (Math.abs(wanted - now) > 0.04) { still = false; again(); }
            }, () => { busy = false; });
        },
        /** @param {number} dt s @returns {number} the light's factor */
        step(dt, again) {
            if (wanted !== null && !still) {
                now += (wanted - now) * (1 - Math.exp(-dt / EYE.seconds));
                if (Math.abs(wanted - now) < 0.015) { now = wanted; still = true; } else again();
            }
            return 2 ** now;
        },
        dispose() { gone = true; rt.dispose(); material.dispose(); quad.dispose(); },
    };
}
