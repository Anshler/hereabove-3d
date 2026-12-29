/**
 * Real surfaces for the sky view, on High and Max: photographed plaster, brick, stone, asphalt, bark (data/matter, ambientCG and Poly Haven, CC0; made by scripts/build-matter.py) in one
 * array texture, with rooms to look into behind the windows. Two layers to each surface: how its colour varies about the mean, and its relief with how rough it is (shaders/matter.glsl.js). The colour itself is the place's.
 * Layer 0 is the town's noise (town.js grain), so that no shader needs a texture more than it had: sixteen are all there are.
 *
 * The first picture does not wait: uMatterK fades them in once they are here, and where they cannot be had everything looks as it did without.
 */
import * as THREE from 'three';
import { LAYERS, ROOMS } from './shaders/matter.glsl.js';

/** Texels a side, per tier; none on the others. */
export const MATTER_N = { high: 512, max: 1024 };
const HOMES = ROOMS.reduce((a, n) => a + n, 0), DEPTH = 2 * LAYERS.length + 1 + HOMES, FADE_S = 1.2;

/** @param {object} rc RenderContext @param {Record<string, {value:any}>} uniforms the scenery's own @param {THREE.DataTexture} noise 128 cells a side, one byte each */
export function createMatter(rc, uniforms, noise) {
    uniforms.uMatter = { value: null };
    uniforms.uMatterK = { value: 0 };
    let tex = null, n = 0, job = 0, here = false, lost = false;      // (lost: the context itself. rc.lost stays true until everybody has restored his own, this among it)

    function allocate() {
        const t = tex = new THREE.DataArrayTexture(null, n, n, DEPTH);
        t.name = 'matter';
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.magFilter = THREE.LinearFilter;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.generateMipmaps = true;
        t.anisotropy = Math.min(n > 512 ? 8 : 4, rc.renderer.capabilities.getMaxAnisotropy());
        t.source.dataReady = false;                          // (room alone: the layers come one by one)
        t.needsUpdate = true;
        uniforms.uMatter.value = t;
        fill();
    }
    /** With the texture bound: `put` writes layers into it. */
    function write(put, mips) {
        const r = rc.renderer, gl = r.getContext(), id = r.properties.get(tex).__webglTexture;
        if (!id) return;
        r.state.bindTexture(gl.TEXTURE_2D_ARRAY, id);
        for (const k of [gl.UNPACK_FLIP_Y_WEBGL, gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL]) gl.pixelStorei(k, false);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        put((z, from) => gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, z, n, n, 1, gl.RGBA, gl.UNSIGNED_BYTE, from));
        if (mips) gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
        r.state.unbindTexture();
    }
    /** The noise, and a mean surface in every other layer. */
    function fill() {
        rc.renderer.initTexture(tex);
        const src = noise.image.data, m = noise.image.width, k = n / m, a = new Uint8Array(n * n * 4), flat = new Uint8Array(n * n * 4);
        for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i += 4) { a[i] = src[Math.floor(y / k) * m + Math.floor(x / k)]; a[i + 3] = 255; }
        flat.fill(128);
        write((put) => { put(0, a); for (let z = 1; z < DEPTH; z++) put(z, flat); }, true);
    }

    const picture = async (name) => {
        const res = await fetch(new URL(`../../data/matter/${n}/${name}`, import.meta.url));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return createImageBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    };
    async function load() {
        const mine = ++job, todo = LAYERS.flatMap((_, i) => [[2 * i + 1, `${i + 1}c.webp`], [2 * i + 2, `${i + 1}n.avif`]]).concat(Array.from({ length: HOMES }, (_, i) => [2 * LAYERS.length + 1 + i, `r${i + 1}.webp`]));
        here = false;
        uniforms.uMatterK.value = 0;
        try {
            // (Six at a time: decoded off the main thread, each handed to the card in a task of its own.)
            await Promise.all(Array.from({ length: 6 }, async () => {
                while (todo.length && mine === job) {
                    const [z, name] = todo.shift(), b = await picture(name);
                    if (mine === job && !lost) write((put) => put(z, b), false);
                    b.close();
                }
            }));
            if (mine !== job || lost) return;
            write(() => {}, true);
            here = true;
            rc.invalidate?.();
        } catch { /* it looks as it did without them */ }
    }
    function drop() { job++; here = false; uniforms.uMatterK.value = 0; tex?.dispose(); tex = null; uniforms.uMatter.value = null; }
    const offLost = rc.onContextLost?.(() => { lost = true; job++; tex?.dispose(); }), offBack = rc.onContextRestored?.(() => { lost = false; if (tex) { tex.needsUpdate = true; fill(); load(); } });

    return {
        get here() { return here; },
        /** @returns {number} for the shaders' MATTER: how many levels finer than the noise its texture is (0: none) */
        setQuality(tier) {
            const want = MATTER_N[tier] ?? 0;
            if (want !== n) { drop(); n = want; if (n) { allocate(); load(); } }
            return n ? Math.log2(n / noise.image.width) : 0;
        },
        /** @returns {boolean} true while they still come in */
        update(dt) {
            const k = uniforms.uMatterK;
            if (!here || k.value >= 1) return false;
            k.value = Math.min(1, k.value + dt / FADE_S);
            return true;
        },
        dispose() { offLost?.(); offBack?.(); drop(); },
    };
}
