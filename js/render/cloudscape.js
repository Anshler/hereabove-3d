/**
 * The heaped clouds of the sky view (render/weather.js says how many, how high and how lit): real
 * volumes, marched into a map of the sky a few tiles a frame, never per screen pixel. The dome
 * (shaders/weather.glsl.js) looks the map up, moved along with the wind; a new one, begun when the
 * clouds have drifted, the light has turned or the weather has changed, takes over in a crossfade.
 *
 * Two square targets, each one full map or four quick ones of half the size: a jump in time and a
 * time-lapse get quick maps, and a full one follows. The work is done in frames that are drawn anyway, else
 * in animation frames that draw nothing; with the last map in, nothing runs. Each map brings two small
 * ones: the clouds' shadow on the land (CLOUD_SHADE_CHUNK) and the rays between them; and a band about the
 * horizon, below the map in the same target, for the clouds that stand far off (`far`).
 * @module render/cloudscape
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { PASS_VERT, MARCH_FRAG, SHADE_FRAG, RAYS_FRAG } from './shaders/cloudscape.glsl.js';

/** Per tier: the map's size (px), steps through the clouds and on to the light, tiles a frame. */
const TIERS = {
    low: { size: 768, steps: [44, 4], tiles: 2 }, medium: { size: 1024, steps: [60, 5], tiles: 2 },
    high: { size: 2048, steps: [88, 6], tiles: 3 }, max: { size: 3072, steps: [128, 6], tiles: 5 },
};
const TILE = 128;
/** The band: three rows of this share of the map's side each; turrets a tile of it may show. */
const ROW = 5 / 32, NEAR_N = 14;
const RAYS_N = 320, SHADE_N = 256;
/** The land's window in the shadow map (km). */
const WINDOW_KM = 12;
/** Seconds a new map takes over in; a quick one, while time runs. */
const FADE_S = 1.6, QUICK_S = 0.3;
export const BILLOW_N = 64;

export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const mix = (a, b, t) => a + (b - a) * t;
/** A fixed random number, 0…1, for i and k. */
export const hash = (i, k) => { const h = Math.imul(i * 374761393 + k * 668265263 ^ 0x5bd1e995, 1103515245); return ((h ^ (h >>> 15)) * 48271 >>> 0) / 4294967296; };

const texel = new Float64Array(4);
/** The noise under x, y km through tap k (bilinear, no mipmaps; off: tiles to the side): its four channels, 0…1, in an array shared by all calls. */
export function tapAt(F, k, x, y, off = 0) {
    const { noise, mats, offs } = F, N = Math.sqrt(noise.length / 4), M = N - 1, e = k * 4;
    const u = (mats[e] * x + mats[e + 2] * y + offs[k].x) * N - 0.5, v = (mats[e + 1] * x + mats[e + 3] * y + offs[k].y + off) * N - 0.5;
    const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j, x0 = i & M, x1 = (i + 1) & M, y0 = (j & M) * N, y1 = ((j + 1) & M) * N;
    for (let c = 0; c < 4; c++) texel[c] = mix(mix(noise[(y0 + x0) * 4 + c], noise[(y0 + x1) * 4 + c], fu), mix(noise[(y1 + x0) * 4 + c], noise[(y1 + x1) * 4 + c], fu), fv) / 255;
    return texel;
}

/**
 * The billows: a tileable n³ of two bytes, each rounded heaps on heaps (nearness to scattered points: three
 * sizes in r, two in g). Yields about every millisecond, returns the texels.
 */
export function* billowSteps(n = BILLOW_N) {
    const out = new Uint8Array(n * n * n * 2), near = new Float64Array(81);
    for (let ch = 0; ch < 2; ch++) {
        const f = new Float32Array(n * n * n);
        for (const [o, p] of (ch ? [4, 8] : [4, 8, 16]).entries()) {
            const at = new Float32Array(p * p * p * 3).map((_, i) => hash(i, 40 + o + 9 * ch)), m = n / p, w = 0.55 ** o, id = (v) => (v + p) % p;
            for (let cell = 0; cell < p * p * p; cell++) {
                const cx = cell % p, cy = Math.floor(cell / p) % p, cz = Math.floor(cell / p / p);
                for (let k = 0; k < 27; k++) {
                    const x = k % 3 - 1, y = Math.floor(k / 3) % 3 - 1, z = Math.floor(k / 9) - 1, i = ((id(cz + z) * p + id(cy + y)) * p + id(cx + x)) * 3;
                    near[k * 3] = x + at[i]; near[k * 3 + 1] = y + at[i + 1]; near[k * 3 + 2] = z + at[i + 2];
                }
                for (let v = 0; v < m * m * m; v++) {
                    if (v % 2048 === 0 && (m > 8 || cx === 0)) yield null;
                    const x = v % m, y = Math.floor(v / m) % m, z = Math.floor(v / m / m), X = (x + 0.5) / m, Y = (y + 0.5) / m, Z = (z + 0.5) / m;
                    let d = 9;
                    for (let i = 0; i < 81; i += 3) { const a = near[i] - X, b = near[i + 1] - Y, c = near[i + 2] - Z, r = a * a + b * b + c * c; if (r < d) d = r; }
                    f[((cz * m + z) * n + cy * m + y) * n + cx * m + x] -= w * d;         // (squared: round heads, sharp creases)
                }
            }
        }
        let lo = Infinity, hi = -Infinity;
        for (let i = 0; i < f.length; i++) { lo = Math.min(lo, f[i]); hi = Math.max(hi, f[i]); }
        for (let i = 0; i < f.length; i++) {
            if (i % 65536 === 0) yield null;
            out[i * 2 + ch] = Math.round((f[i] - lo) / (hi - lo) * 255);
        }
    }
    return out;
}

/** @typedef {Record<string, number>} Heaps the clouds' shape: uHeap, uLump, uTower and uForm in shaders/cloudscape.glsl.js say what each is */

/**
 * The shader's body(q, 0, true) on the CPU, without the thunderclouds' anvils and the bend of a deck's far rows: how deep inside a heaped cloud the point x, y, z (km) lies.
 * @param {any} F {noise, mats, offs, weights, billows, billO}: the textures' texels and where they are cut (weather.js cpu)
 * @param {Heaps} h
 */
export function bodyAt(F, h, x, y, z) {
    const B = BILLOW_N, b = F.billows, up = z - h.base, X = (x - h.leanX * up) * h.wide, Y = (y - h.leanY * up) * h.wide;
    let t = tapAt(F, 0, X, Y), k = t[0] * F.weights[0][0] + t[1] * F.weights[0][1] - h.thr;
    const tall = t[3];
    t = tapAt(F, 1, X, Y);
    k += t[0] * F.weights[1][0] + t[1] * F.weights[1][1];
    const D = h.depth * mix(0.45 + 1.1 * tall, 0.8 + 0.5 * tall, h.even);
    const side = k * h.slope, c0 = Math.max(k, 0.003) / h.full, g0 = D / (h.slope * h.full);
    const f = Math.min(side, (D * Math.min(Math.sqrt(c0), 1.2) - up) / Math.sqrt(1.3 + 0.25 * g0 * g0 / c0), up + 0.02);
    if (f < -0.1) return f;
    const u = (x * 0.36 * h.fine + F.billO.x) * B - 0.5, v = (y * 0.36 * h.fine + F.billO.y) * B - 0.5, w = (z * 0.42 * h.fine + F.billO.z) * B - 0.5;
    const x0 = Math.floor(u), y0 = Math.floor(v), z0 = Math.floor(w);
    let near = 0, soft = 0;
    for (let q = 0; q < 8; q++) {
        const g = ((q & 1) ? u - x0 : 1 - u + x0) * ((q >> 1 & 1) ? v - y0 : 1 - v + y0) * ((q >> 2) ? w - z0 : 1 - w + z0);
        const i = ((((z0 + (q >> 2)) & B - 1) * B + ((y0 + (q >> 1 & 1)) & B - 1)) * B + ((x0 + (q & 1)) & B - 1)) * 2;
        near += g * b[i]; soft += g * b[i + 1];
    }
    // (The two finest sizes of billows count with their mean.)
    const lump = mix(h.lump0, h.lump, smooth(0.02, 0.42, up));
    return f - lump * (1 - near / 255) - h.rough * soft / 255 * (1 - smooth(0, 0.25, up)) - 0.333 * (clamp(0.45 * lump, 0.10, 0.23) + Math.min(0.13 * lump, 0.055));
}

/**
 * @param {object} rc RenderContext
 * @param {any} deps `field`: the noise and its taps (weather.js); `heaps`, `far` (n turrets in a, eight numbers each: uTurA, uTurB in the
 *   shader; o: uTurO; high: how high the highest) and `key` (the direction of the Sun or the Moon) are read when a map is begun, after `onBegin`
 */
export function createCloudscape(rc, { field, heaps, far, key, onBegin }) {
    let tier = TIERS[rc?.tier?.name] ? rc.tier.name : 'medium';
    const billowO = new THREE.Vector3(0.13, 0.57, 0.31), begun = billowO.clone();
    const V4 = () => new THREE.Vector4();
    // A job works on copies: what it began with holds until its last tile.
    const own = {
        uNoise: field.uNoise, uTapM: field.uTapM, uTapW: field.uTapW, uTapO: { value: field.uTapO.value.map((v) => v.clone()) },
        uBillow: { value: null }, uBillO: { value: V4() }, uForm: { value: V4() }, uDeck: { value: 0 }, uHeap: { value: V4() }, uLump: { value: V4() }, uTower: { value: V4() },
        uSlot: { value: new THREE.Vector3() }, uKeyL: { value: new THREE.Vector3(0, 0, 1) }, uSteps: { value: new THREE.Vector2(60, 5) },
        uWindow: { value: WINDOW_KM }, tMap: { value: null }, uFrom: { value: V4() },
        uTurA: { value: Array.from({ length: NEAR_N }, V4) }, uTurB: { value: Array.from({ length: NEAR_N }, V4) }, uTurN: { value: 0 }, uTurO: { value: new THREE.Vector3() },
    };
    const mat = (name, fragmentShader, defines = {}) => new THREE.ShaderMaterial({
        name: `weather.${name}`, uniforms: own, defines, vertexShader: PASS_VERT, fragmentShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    });
    const march = mat('march', MARCH_FRAG), farMat = mat('far', MARCH_FRAG, { TURRETS: NEAR_N }), shadeMat = mat('shade', SHADE_FRAG), raysMat = mat('rays', RAYS_FRAG);
    const mats = [march, farMat, shadeMat, raysMat], mine = new Float32Array(far.a.length);
    for (const m of mats) m.userData.offscreen = true;       // (context.js compile)
    const quad = new FullScreenQuad(march);
    const target = (w, h, name) => {
        const t = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false, stencilBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
        t.texture.name = `weather.${name}`;
        t.scissorTest = true;
        return t;
    };
    let maps = [], raysT = null, shadeT = null;
    /** What the dome reads: the outgoing and the incoming map, and how far the change has come. */
    const uniforms = {
        uMapA: { value: null }, uMapB: { value: null }, uSlotA: { value: V4() }, uSlotB: { value: V4() },
        uShiftA: { value: new THREE.Vector3() }, uShiftB: { value: new THREE.Vector3() }, uMapK: { value: new THREE.Vector2(0, 0) },
        uKeyK: { value: new THREE.Vector2() }, uRays: { value: null }, uRaysX: { value: new THREE.Vector2() },
    };
    const shade = { uShadeMap: { value: null }, uShadeA: { value: V4() }, uShadeB: { value: V4() }, uShadeK: { value: new THREE.Vector2(1 / WINDOW_KM, 0) } };

    let steps = null, texels = null, ready = false, dead = false, linkId = 0;
    /** Places in the targets (place()): what is shown, going and coming; the finished map that waits; the one in work. */
    let from = null, to = null, next = null, job = null;
    let at = 0, order = [], strip = 0, mineN = 0, k = 1, fadeS = FADE_S, moon = false, want = 0, serial = 0, active = false, drew = false;
    /** What the last map was begun with; tile orders by their number along a side. */
    const seen = {}, orders = {};

    /** Builds the billows, a few ms a task. */
    function bake(done) {
        if (steps) return;
        steps = billowSteps();
        const go = () => {
            if (dead) return;
            const t0 = performance.now();
            let r;
            do r = steps.next(); while (!r.done && performance.now() - t0 < 3);
            if (!r.done) { setTimeout(go, 0); return; }
            texels = r.value;
            const t = own.uBillow.value = new THREE.Data3DTexture(texels, BILLOW_N, BILLOW_N, BILLOW_N);
            t.format = THREE.RGFormat;
            t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
            t.magFilter = THREE.LinearFilter;
            t.minFilter = THREE.LinearMipmapNearestFilter;
            t.generateMipmaps = true;
            t.unpackAlignment = 1;
            t.needsUpdate = true;
            link();
            done();
        };
        go();
    }

    /** Compiles the three passes off the main thread where the browser can; no map is begun before. */
    function link() {
        const r = rc.renderer, mine = ++linkId;
        if (!r?.compile || !r.setRenderTarget) return;
        ready = false;
        const poll = (asked) => {
            if (dead || mine !== linkId) return;
            if (!rc.lost) {
                if (!asked) {
                    ensure();
                    const old = r.getRenderTarget();
                    r.setRenderTarget(maps[0]);
                    try { for (const m of mats) { stand.material = m; r.compile(stand, camera); } } catch { /* it shows at the first use */ }
                    r.setRenderTarget(old);
                    asked = true;
                } else if (mats.every((m) => { const p = r.properties.get(m).currentProgram; return !p || p.isReady(); })) {
                    ready = true;
                    wake();
                    rc.invalidate?.();
                    return;
                }
            }
            setTimeout(poll, 20, asked);
        };
        poll(false);
    }
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), stand = new THREE.Mesh(new THREE.BufferGeometry());

    function ensure() {
        const n = TIERS[tier].size;
        if (maps[0]?.width === n) return;
        for (const t of maps) t.dispose();
        maps = [target(n, n * (1 + 3 * ROW), 'mapA'), target(n, n * (1 + 3 * ROW), 'mapB')];
        raysT ??= target(RAYS_N * 3, RAYS_N, 'rays');
        shadeT ??= target(SHADE_N * 3, SHADE_N, 'shade');
    }

    /** A free place for a map: a whole target or a quarter of one, clear of those in use. */
    function place(quick) {
        const n = maps[0].width, used = [from, to, next].filter(Boolean), m = quick ? n / 2 : n;
        const col = [0, 1, 2].find((c) => !used.some((u) => u.col === c));
        if (col === undefined) return null;
        for (let i = 0; i < 2; i++) {
            const t = quick && to ? (to.quick ? to.t ^ i : to.t ^ 1 ^ i) : i;
            for (let q = 0; q < (quick ? 4 : 1); q++) {
                const x = (q & 1) * m, y = (q >> 1) * m;
                if (!used.some((u) => u.t === t && x < u.x + u.n && u.x < x + m && y < u.y + u.n && u.y < y + m)) return { t, x, y, n: m, quick, moon, shift: new THREE.Vector3(), key: key.clone(), col };
            }
        }
        return null;
    }

    function begin(quick) {
        onBegin?.();
        const s = place(quick);
        if (!s) return;
        job = s;
        const n = Math.ceil(s.n / TILE);
        // The rows of the band that show anything follow the map's own tiles, each a strip as high as its row.
        mine.set(far.a);
        mineN = far.n;
        own.uTurO.value.copy(far.o);
        strip = 0;
        wipe(s.x, maps[0].width + s.y * 3 * ROW, s.n, s.n * 3 * ROW);
        at = heaps.thr > 8 ? n * n : 0;
        if (at) wipe(s.x, s.y, s.n, s.n);
        // Tiles in a scattered order: the horizon's cost more than the zenith's.
        order = orders[n] ??= Array.from({ length: n * n }, (_, i) => i).sort((a, b) => (a * 0.61803399 % 1) - (b * 0.61803399 % 1));
        own.uTapO.value.forEach((v, i) => v.copy(field.uTapO.value[i]));
        own.uBillO.value.set(billowO.x, billowO.y, billowO.z, heaps.fine);
        own.uForm.value.set(heaps.even, heaps.wide, heaps.leanX, heaps.leanY);
        own.uDeck.value = heaps.deck;
        own.uHeap.value.set(heaps.base, heaps.depth, heaps.thr, heaps.slope);
        own.uLump.value.set(heaps.full, heaps.lump0, heaps.lump, heaps.edge);
        own.uTower.value.set(heaps.anvil, heaps.sigma, heaps.top, heaps.rough);
        own.uKeyL.value.copy(key);
        Object.assign(seen, heaps);
        seen.farH = far.high;
        want = quick ? 1 : 0;
    }

    function draw(m, t, x, y, w, h) {
        const r = rc.renderer, old = r.getRenderTarget(), auto = r.autoClear;
        t.viewport.set(x, y, w, h);
        t.scissor.set(x, y, w, h);
        r.autoClear = false;
        quad.material = m;
        r.setRenderTarget(t);
        quad.render(r);
        r.setRenderTarget(old);
        r.autoClear = auto;
    }

    /** Empties a part of the target in work. */
    function wipe(x, y, w, h) {
        own.uSteps.value.x = 0;
        own.uSlot.value.set(0, 0, 1e5);
        draw(march, maps[job.t], x, y, w, h);
    }

    /** The turrets in or beside the strip k of the band, whose shade may fall into it, into the uniforms. @returns {number} how many */
    function standing(k, cols) {
        const row = Math.floor(k / cols), px = job.n - 1, mid = (((row + ((k % cols + 0.5) * TILE) / px) / 3) - 0.5) * 6.2831853, half = 0.5 * TILE / px * 2.0943951;
        let n = 0;
        for (let i = 0; i < mineN && n < NEAR_N; i++) {
            const e = i * 8, x = mine[e] + mine[e + 4] * 0.5 * mine[e + 6], y = mine[e + 1] + mine[e + 5] * 0.5 * mine[e + 6], d = Math.hypot(x, y);
            const off = Math.atan2(x, y) - mid, w = Math.asin(Math.min((mine[e + 2] + 3.5) / d, 1));
            if (Math.abs(off - 6.2831853 * Math.round(off / 6.2831853)) > half + w) continue;
            own.uTurA.value[n].fromArray(mine, e);
            own.uTurB.value[n++].fromArray(mine, e + 4);
        }
        return own.uTurN.value = n;
    }

    /** One frame's share of the work. */
    function work() {
        if (!ready || rc.lost || !active) return;
        ensure();
        if (!job && !next && want) begin(want === 2 || (want === 1 && fast));
        if (!job) return;
        const t = maps[job.t], side = Math.ceil(job.n / TILE), many = TIERS[tier].tiles * (job.quick ? 2 : 1);
        const c = TIERS[tier].steps;
        let left = many;
        own.uSteps.value.set(job.quick ? Math.round(c[0] * 0.7) : c[0], job.quick ? 4 : c[1]);
        for (; left > 0 && at < order.length; left--, at++) {
            const x = order[at] % side * TILE, y = Math.floor(order[at] / side) * TILE;
            own.uSlot.value.set(job.x, job.y, job.n);
            draw(march, t, job.x + x, job.y + y, Math.min(TILE, job.n - x), Math.min(TILE, job.n - y));
        }
        if (at < order.length) return;
        const cols = Math.ceil(job.n / TILE);
        for (; left > 0 && strip < cols * 3; strip++) {
            if (!standing(strip, cols)) continue;
            const x = strip % cols * TILE, y = maps[0].width + job.y * 3 * ROW, h = job.n * ROW;
            own.uSlot.value.set(job.x, y, job.n);
            draw(farMat, t, job.x + x, y + Math.floor(strip / cols) * h, Math.min(TILE, job.n - x), h);
            left -= Math.max(1, h / TILE / 2);
        }
        if (strip < cols * 3) return;
        own.uSlot.value.set(job.col * RAYS_N, 0, RAYS_N);
        own.tMap.value = t.texture;
        slotUv(job, own.uFrom.value);
        draw(raysMat, raysT, job.col * RAYS_N, 0, RAYS_N, RAYS_N);
        own.uSlot.value.set(job.col * SHADE_N, 0, SHADE_N);
        draw(shadeMat, shadeT, job.col * SHADE_N, 0, SHADE_N, SHADE_N);
        own.tMap.value = null;
        next = job;
        job = null;
        rc.invalidate?.();
    }
    const slotUv = (s, v) => { const n = maps[0].width; return v.set(s.x / n, s.y / n, s.n / n, 0.5 / s.n); };

    /** Works on between the frames of the app, without drawing any. */
    let waiting = false;
    function wake() {
        if (waiting || dead || !ready || typeof requestAnimationFrame !== 'function') return;
        waiting = true;
        requestAnimationFrame(() => {
            waiting = false;
            if (!drew) work();
            drew = false;
            if (active && (job || (want && !next))) wake();
        });
    }

    let fast = false;
    const reset = () => { from = to = next = job = null; k = 1; want = 2; };

    return {
        uniforms, shade, bake, billowO,
        /** The billows themselves, for the banks of fog (render/air.js). */
        billows: own.uBillow,
        /** The passes' materials, for the stand-ins that have them compiled before the first cloud (weather.js standIn). */
        materials: mats,
        get texels() { return texels; },
        /** There is a map to show; how often what it shows has changed. */
        get shown() { return !!to; },
        get serial() { return serial; },
        /** The clouds have drifted this far (km) in simulated time. */
        drift(x, y) {
            for (const s of [from, to, next, job]) if (s) { s.shift.x += x; s.shift.y += y; }
            const u = billowO.x - x * 0.36 * heaps.fine, v = billowO.y - y * 0.36 * heaps.fine;
            billowO.set(u - Math.floor(u), v - Math.floor(v), billowO.z);
        },
        /** The billows of a sky whose clouds have come so far (km) since they stood as they were drawn; what is shown stays where it is. */
        hold(x, y) {
            const u = begun.x - x * 0.36 * heaps.fine, v = begun.y - y * 0.36 * heaps.fine;
            billowO.set(u - Math.floor(u), v - Math.floor(v), begun.z);
        },
        /** Another sky altogether: a quick map at once, then a full one. */
        cut() { want = 2; if (job && !job.quick) job = null; },
        /**
         * @param {number} dt seconds
         * @param {{on:boolean, fast:boolean, moon:boolean}} o fast: simulated time is running fast; moon: `key` is the Moon's
         */
        update(dt, o) {
            active = o.on;
            fast = o.fast;
            if (moon !== o.moon) { moon = o.moon; want = Math.max(want, 1); }
            if (!active) { shade.uShadeK.value.y = 0; return; }
            if (to && !job && !next) {
                // Is the map shown still true? How far it has drifted, the light has turned, the clouds have changed.
                const s = to, d = Math.hypot(s.shift.x, s.shift.y) / (heaps.thr > 8 ? 1.3 : 0.22 * heaps.base) + Math.acos(clamp(s.key.dot(key), -1, 1)) * 57.3 / 1.6
                    + Math.abs(heaps.thr - seen.thr) * 60 + Math.abs(heaps.depth - seen.depth) * 4 + Math.abs(heaps.base - seen.base) * 5 + Math.abs(heaps.anvil - seen.anvil) * 6 + Math.abs(far.high - seen.farH) * 3;
                if (d > (fast ? 0.12 : 1) || (s.quick && !fast)) want = Math.max(want, 1);
            } else if (!to && !job && !next) want = 2;
            work();
            drew = true;
            if (next && k >= 1) {
                from = to;
                to = next;
                next = null;
                k = from ? 0 : 1;
                fadeS = fast || to.quick ? QUICK_S : FADE_S;
                serial += from ? 1 : 4;                      // (the first clouds of a sky are a change nobody may miss: ground.js looks at every fourth)
            }
            if (k < 1) {
                k = Math.min(1, k + dt / fadeS);
                if (k >= 1) from = null;
                serial++;
                rc.invalidate?.();
            }
            const u = uniforms, a = from ?? to, e = from ? smooth(0, 1, k) : 1;
            if (to) {
                u.uMapA.value = maps[a.t].texture; u.uMapB.value = maps[to.t].texture;
                slotUv(a, u.uSlotA.value); slotUv(to, u.uSlotB.value);
                u.uShiftA.value.copy(a.shift); u.uShiftB.value.copy(to.shift);
                u.uKeyK.value.set(a.moon ? 1 : 0, to.moon ? 1 : 0);
                u.uRays.value = raysT.texture;
                u.uRaysX.value.set(a.col, to.col);
                shade.uShadeMap.value = shadeT.texture;
                shade.uShadeA.value.set(a.shift.x, a.shift.y, a.col, from ? 1 - e : 0);
                shade.uShadeB.value.set(to.shift.x, to.shift.y, to.col, e);
            }
            u.uMapK.value.set(to ? 1 : 0, e);
            shade.uShadeK.value.y = to ? 1 : 0;
            wake();
        },
        /** Nothing of what was drawn stays: the weather itself fades in with the next map. */
        restart: reset,
        setQuality(name) {
            const t = TIERS[name] ? name : 'medium';
            if (t === tier) return;
            const n = TIERS[t].size !== TIERS[tier].size;
            tier = t;
            if (n) reset();
        },
        /** The context is lost: its targets are let go while every GL call is a no-op. */
        release() { for (const t of [...maps, raysT, shadeT]) t?.dispose(); own.uBillow.value?.dispose(); },
        /** The context came back: what the targets held is lost. */
        restore() { reset(); if (texels) link(); },
        dispose() {
            dead = true;
            for (const t of [...maps, raysT, shadeT]) t?.dispose();
            for (const m of mats) m.dispose();
            quad.dispose();
            own.uBillow.value?.dispose();
        },
    };
}
