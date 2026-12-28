/**
 * Uniforms of SKYGLOW_CHUNK (js/render/shaders/skyglow.glsl.js) and their per-snapshot update from
 * snap.skyglow (js/astro/skyglow.js computeSkyglow) and the observer's basis. A module spreads one
 * set into each of its materials' uniforms (shared objects, so one update reaches them all) and
 * calls applySkyglow from its apply(snap). Nothing is allocated per call.
 */
import * as THREE from 'three';
import { K_V, LP_BINS, MAP_LIGHT } from '../astro/skyglow.js';

/** @returns {Record<string, {value:any}>} */
export function createSkyglowUniforms() {
    return {
        uSgMoon: { value: new THREE.Vector4(0, 1, 0, 0) },
        uSgK: { value: K_V },
        uSgLpZen: { value: 0 },
        uSgLp: { value: new Float32Array(LP_BINS) },
        uSgUp: { value: new THREE.Vector3(0, 1, 0) },
        uSgNorth: { value: new THREE.Vector3(0, 0, -1) },
        uSgEast: { value: new THREE.Vector3(1, 0, 0) },
        uSgDome: { value: 0 },
        uSgDark: { value: 1 },
    };
}

/**
 * @param {Record<string, {value:any}>} u from createSkyglowUniforms
 * @param {import('../core/types.js').Snapshot} snap
 */
export function applySkyglow(u, snap) {
    const sg = snap && snap.skyglow;
    const o = snap && snap.observer;
    if (!sg || !o) return;
    u.uSgMoon.value.set(sg.moonDirS[0], sg.moonDirS[1], sg.moonDirS[2], sg.moonW);
    u.uSgK.value = sg.k;
    u.uSgLpZen.value = sg.lpZenith;
    const lp = u.uSgLp.value;
    for (let k = 0; k < LP_BINS; k++) lp[k] = sg.lpDome[k];
    u.uSgUp.value.set(o.upS[0], o.upS[1], o.upS[2]);
    u.uSgNorth.value.set(o.northS[0], o.northS[1], o.northS[2]);
    u.uSgEast.value.set(o.eastS[0], o.eastS[1], o.eastS[2]);
    u.uSgDome.value = sg.domeGain;
    u.uSgDark.value = sg.darkness;
}

/**
 * Reads the globe's night map around a place for astro/skyglow.js raiseByMap (null: not to be had). The texture store
 * lets the decoded map go once it is on the GPU, so the file, cached by then, is decoded again, off the main thread.
 * @param {string} url
 * @returns {(latDeg:number, lonDeg:number) => Promise<object|null>}
 */
export function readNightMap(url) {
    let blob = null;
    return async (latDeg, lonDeg) => {
        try {
            blob ??= await fetch(url, { cache: 'force-cache' }).then((r) => (r.ok ? r.blob() : null));
            const img = await createImageBitmap(blob), rows = img.height, cols = img.width, r = MAP_LIGHT.km / 111.195 * rows / 180;
            const rx = Math.min(cols / 2, Math.ceil(r / Math.max(0.05, Math.cos(latDeg * Math.PI / 180))) + 1), x = Math.floor((lonDeg + 180) / 360 * cols), y = Math.floor((90 - latDeg) / 180 * rows);
            const x0 = x - rx, y0 = Math.max(0, y - Math.ceil(r) - 1), w = 2 * rx, h = Math.min(rows, y + Math.ceil(r) + 2) - y0;
            const g = Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d', { willReadFrequently: true });
            for (const turn of [-cols, 0, cols]) g.drawImage(img, turn - x0, -y0);      // (across the date line)
            img.close();
            return { rows, x0, y0, w, h, data: g.getImageData(0, 0, w, h).data };
        } catch { return null; }
    };
}
