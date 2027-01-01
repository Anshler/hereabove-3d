/**
 * The cloud tops of Jupiter, Saturn, Uranus and Neptune, over which one hangs (render/world-place.js): a sea of clouds to the haze of the horizon, towers
 * far off, gaps with the deep below, sheets of ice high above (shaders/world-clouds.glsl.js). One never moves, so the volumes are marched into a map round the eye, a few
 * tiles a frame: first a quick one of a quarter of the size, then the fine one, and a new one when the Sun has gone on, which takes over in a crossfade.
 * A frame only looks the map up. Nothing runs while the Sun rests.
 *
 * What is known goes in (the colours from outside, the scale heights, ammonia white on Jupiter and Saturn, methane ice high over
 * Neptune and throwing shadows on the deck, as Voyager 2 saw: Smith et al. 1989); the shapes are made up. No camera has ever been there.
 *
 * @module render/world-clouds
 */
import * as THREE from 'three';
import { QUAD_VERT } from './shaders/world-sky.glsl.js';
import { HEAPS_FRAG, TILE_VERT, CLOUD_FRAG, SEA_VERT, SEA_FRAG } from './shaders/world-clouds.glsl.js';
import { AIR, skyAt } from '../astro/world-air.js';
import { placeSeed } from '../geo/world-land.js';

const DEG = Math.PI / 180;
/** `size`: the map's; `tiles` of it a frame at first, and later; `steps`: along a look and on to the Sun; `heaps`: the noise cube's side. */
const TIERS = {
    low: { size: [1536, 448], tiles: [2, 1], steps: [90, 3], heaps: 64 }, medium: { size: [2048, 640], tiles: [3, 1], steps: [130, 4], heaps: 64 },
    high: { size: [4096, 1152], tiles: [3, 1], steps: [210, 5], heaps: 128 }, max: { size: [6144, 1664], tiles: [4, 2], steps: [320, 6], heaps: 128 },
};
const TILE = 256;
/** The Sun may go so far (degrees) before the clouds are lit anew; so far at once that the quick map has to do. */
const MOVED = 0.12, JUMPED = 1.0, FADE_S = 0.9;

/** See CLOUD_FRAG's uniforms. */
const SEAS = {
    jupiter: { deck: [-3.0, 1.5, 15, 1.9], tower: [0.40, 13, 17, 3.6], form: [0.50, 0.045, 2.3, 3.9], veil: [34, 0.30, 70, 0.55], white: [0.990, 0.962, 0.900], deep: [0.42, 0.24, 0.13] },
    saturn: { deck: [-3.8, 1.5, 21, 2.0], tower: [0.34, 11, 24, 2.6], form: [0.30, 0.10, 1.5, 5.4], veil: [60, 0.35, 130, 0.60], white: [0.998, 0.945, 0.845], deep: [0.60, 0.36, 0.17] },
    uranus: { deck: [-3.6, 1.3, 24, 1.8], tower: [0.24, 7, 30, 3.0], form: [0.24, 0.16, 1.1, 6.2], veil: [40, 0.22, 120, 0.50], white: [0.935, 0.990, 0.985], deep: [0.10, 0.34, 0.38] },
    neptune: { deck: [-4.0, 1.6, 17, 2.0], tower: [0.30, 9, 22, 3.4], form: [0.34, 0.08, 1.8, 4.6], veil: [48, 0.50, 80, 0.54], white: [0.900, 0.975, 0.995], deep: [0.02, 0.09, 0.24] },
};

/**
 * @param {object} rc RenderContext @param {string} id
 * @param {{axes:object, film:object, sky:ReturnType<typeof import('./world-sky.js').createWorldSky>, pass:Function}} deps
 */
export function createWorldClouds(rc, id, { axes, film, sky, pass }) {
    const S = SEAS[id], air = AIR[id], v3 = (a) => ({ value: new THREE.Vector3().fromArray(a) }), v4 = (a) => ({ value: new THREE.Vector4().fromArray(a) });
    const group = new THREE.Group();
    group.name = `place.${id}.clouds`;
    let T = TIERS.medium, tier = '', awake = false, jobs = [], litFor = NaN, sunAlt = -90, lat = 0, lon = 0, asked = NaN, shown = 0, first = true, last = 0;
    let heaps = null, maps = [], front = 0;
    const u = {
        ...sky.layers, ...sky.look, uHeaps: { value: null }, uSun: { value: new THREE.Vector3(0, 0, 1) }, uDeck: v4(S.deck), uTower: v4(S.tower), uForm: v4(S.form), uVeil: v4(S.veil), uWhite: v3(S.white), uDeep: v3(S.deep),
        uSkyUp: v3([0, 0, 0]), uGlow: v3([0, 0, 0]), uHazeK: v3([0, 1, 2].map((c) => air.layers.reduce((s, l) => s + l.tau[c] / l.H, 0))), uShift: { value: new THREE.Vector2() }, uClear: { value: new THREE.Vector3(1, 0, 1) }, uTile: v4([0, 0, 1, 1]), uMany: { value: 99 }, uLayer: { value: 0 },
    };
    const off = (name, vertexShader, fragmentShader, defines = {}) => { const m = new THREE.ShaderMaterial({ name: `place.${name}`, uniforms: u, vertexShader, fragmentShader, defines, depthTest: false, depthWrite: false, toneMapped: false }); m.userData.offscreen = true; return m; };
    const heapMat = off('heaps', QUAD_VERT, HEAPS_FRAG), fineMat = off('clouds', TILE_VERT, CLOUD_FRAG, { STEPS: 90, SUNWARD: 5, COARSE: '1.0' }), quickMat = off('clouds.quick', TILE_VERT, CLOUD_FRAG, { STEPS: 80, SUNWARD: 3, COARSE: '2.6' });
    const sea = { ...film, ...axes, ...sky.look, ...sky.lit, uSea: { value: null }, uWas: { value: null }, uMix: { value: new THREE.Vector2(1, 0) } };
    const geometry = new THREE.IcosahedronGeometry(1, 3);
    const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
        name: 'place.sea', uniforms: sea, vertexShader: SEA_VERT, fragmentShader: SEA_FRAG, side: THREE.BackSide, transparent: true, depthWrite: false,
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    }));
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = -50;                                  // over the stars, the Sun and home
    group.add(mesh);
    const standIn = new THREE.Group();
    standIn.visible = false;
    for (const m of [heapMat, fineMat, quickMat]) standIn.add(new THREE.Mesh(geometry, m));
    group.add(standIn);

    const target = (w, h) => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    /** Draws a tile (texels) of a map. */
    function tile(material, to, x, y, w, h) {
        u.uTile.value.set(x / to.width, y / to.height, w / to.width, h / to.height);
        to.viewport.set(x, y, w, h);
        to.scissor.set(x, y, w, h);
        to.scissorTest = true;
        pass(material, to);
    }
    function wake() {
        awake = first = true;
        litFor = asked = NaN;
        const [W, H] = T.size, n = T.heaps, r = rc.renderer;
        heaps = new THREE.WebGL3DRenderTarget(n, n, n, { depthBuffer: false });
        Object.assign(heaps.texture, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, wrapR: THREE.RepeatWrapping, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
        u.uHeaps.value = heaps.texture;
        // (A quick one, and two fine ones that take turns.)
        maps = [target(W >> 2, H >> 2), target(W, H), null];
        sea.uSea.value = sea.uWas.value = maps[0].texture;
        sea.uMix.value.set(1, 0);
        jobs = [];
        for (let z = 0; z < n; z += 8) jobs.push(() => { for (let k = z; k < z + 8; k++) { u.uLayer.value = (k + 0.5) / n; layer(r, k); } });
    }
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), heapMat), eye = new THREE.Camera();
    quad.frustumCulled = false;
    function layer(r, k) {
        const prev = r.getRenderTarget(), auto = r.autoClear;
        r.autoClear = false;
        r.setRenderTarget(heaps, k);
        r.render(quad, eye);
        r.setRenderTarget(prev);
        r.autoClear = auto;
    }
    const a = [0, 0, 0], b = [0, 0, 0];
    /** The light of this moment, kept until the map it is made for stands. */
    function aim() {
        u.uSun.value.copy(axes.uSun.value);
        skyAt(id, 65, 60, sunAlt, a);
        skyAt(id, 20, 120, sunAlt, b);
        // (From all the sky above: what comes from the zenith twice as much as from the sides.)
        u.uSkyUp.value.set(a[0] * 0.7 + b[0] * 0.5, a[1] * 0.7 + b[1] * 0.5, a[2] * 0.7 + b[2] * 0.5);
        for (const c of ['x', 'y', 'z']) u.uSkyUp.value[c] += air.night * (c === 'z' ? 0.45 : 0.55);      // (no brighter than the rings that give it)
        skyAt(id, 7, 8, sunAlt, a);
        u.uGlow.value.fromArray(a).multiplyScalar(0.16);
        asked = sunAlt;
    }
    function bake(quick) {
        aim();
        const to = quick ? maps[0] : maps[front === 1 ? 2 : 1] ??= target(...T.size), mat = quick ? quickMat : fineMat, out = [], alt = sunAlt;
        for (let y = 0; y < to.height; y += TILE) for (let x = 0; x < to.width; x += TILE) out.push([x, y]);
        // What one sees first first: the rows about the horizon.
        const mid = 0.6 * to.height;
        out.sort((p, q) => Math.abs(p[1] + TILE / 2 - mid) - Math.abs(q[1] + TILE / 2 - mid) || p[0] - q[0]);
        jobs = out.map(([x, y], i) => () => {
            tile(mat, to, x, y, Math.min(TILE, to.width - x), Math.min(TILE, to.height - y));
            if (i < out.length - 1) return;
            sea.uWas.value = sea.uSea.value;
            sea.uSea.value = to.texture;
            shown = sea.uMix.value.y > 0 && !(quick && Math.abs(litFor - alt) > JUMPED) ? 0 : 1;
            sea.uMix.value.set(shown, 1);
            front = quick ? 0 : front === 1 ? 2 : 1;
            litFor = alt;
            first = first && quick;
        });
    }

    /**
     * The quick map in one frame (a few ms of the card): while hours run by, one made tile by tile belongs to as many Suns as it has tiles, and is shown with the
     * brightness of another: black clouds at noon, white ones by night, and a seam between them.
     */
    function atOnce() { bake(true); while (jobs.length) jobs.shift()(); }

    return {
        object3d: group,
        /** Made before anybody comes: some pieces at a time, for so many ms. @returns {boolean} true while there is more to do */
        ahead(ms) {
            if (!awake) wake();
            for (const t0 = performance.now(); performance.now() - t0 < ms;) {
                if (!jobs.length) { if (Number.isNaN(litFor)) bake(true); else if (front === 0) bake(false); else { shown = 1; sea.uMix.value.x = 1; return false; } }
                for (let n = T.tiles[0]; n > 0 && jobs.length; n--) jobs.shift()();
                if (jobs.length > 0) return true;
            }
            return true;
        },
        /** @param {import('../core/types.js').Snapshot} snap @param {THREE.Vector3} home toward the Earth, local */
        apply(snap, home) {
            const o = snap.observer;
            sunAlt = o.sunAltDeg;
            if (o.latDeg !== lat || o.lonDeg !== lon) {
                lat = o.latDeg;
                lon = o.lonDeg;
                const n = placeSeed(id, lat, lon);
                u.uShift.value.set((n % 977) * 3.1, ((n >>> 10) % 991) * 2.7);
                const l = Math.hypot(home.x, home.y) || 1;
                u.uClear.value.set(home.x / l, home.y / l, Math.max(0.30 * home.z / l, 0.002));
                litFor = NaN;
            }
        },
        /** @returns {boolean} true while there is more to do */
        update(_cam, blend, fi) {
            if (!awake) wake();
            sea.uFade.value = blend;
            const now = performance.now(), rest = now - last > 140;
            if (jobs.length) {
                // (The Sun has run away from the map in the making: another quick one, whole.)
                if (!Number.isNaN(asked) && Math.abs(sunAlt - asked) > JUMPED) atOnce();
                for (let n = sea.uMix.value.y < 1 || first ? T.tiles[0] : T.tiles[1]; n > 0 && jobs.length; n--) jobs.shift()();
            } else if (Number.isNaN(litFor)) { last = now; bake(true); } else if (Math.abs(sunAlt - litFor) > JUMPED) { last = now; atOnce(); } else if (front === 0 ? rest : Math.abs(sunAlt - litFor) > MOVED) bake(false);
            if (shown < 1) { shown = Math.min(1, shown + Math.min(fi.dtMs || 16, 50) / 1000 / FADE_S); sea.uMix.value.x = shown * shown * (3 - 2 * shown); }
            return jobs.length > 0 || shown < 1 || front === 0;
        },
        get ready() { return front > 0 && !jobs.length && shown >= 1; },
        setQuality(name) {
            const next = TIERS[name] ? name : 'medium';
            if (next === tier) return;
            tier = next;
            T = TIERS[tier];
            fineMat.defines.STEPS = T.steps[0];
            fineMat.defines.SUNWARD = T.steps[1];
            fineMat.defines.COARSE = tier === 'max' ? '0.85' : tier === 'high' ? '1.1' : tier === 'medium' ? '1.7' : '2.3';
            fineMat.needsUpdate = true;
            this.rest();
        },
        rest() {
            if (!awake) return;
            awake = false;
            jobs = [];
            heaps?.dispose();
            for (const m of maps) m?.dispose();
            maps = [];
            front = 0;
            u.uHeaps.value = sea.uSea.value = sea.uWas.value = null;
        },
        dispose() { this.rest(); geometry.dispose(); quad.geometry.dispose(); mesh.material.dispose(); for (const m of [heapMat, fineMat, quickMat]) m.dispose(); },
    };
}
