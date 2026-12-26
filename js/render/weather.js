/**
 * The weather in the sky view: clouds, rain and snow from a real sample (geo/weather.js) handed in
 * by setWeather(). How much cloud each layer has, the wind, the rain and the light are the moment's
 * own; the shapes of the clouds are not data. No sample, no weather: nothing is drawn.
 *
 * Clouds are a cap at infinity over the stars, the Moon and the Sun and under the ground: low heaps with
 * real volume, read from a map of the sky (render/cloudscape.js), flakes at middle height and combed high
 * cloud, each cut from two taps of one small noise texture. What each covers is what was measured: for the
 * heaps the threshold is fitted to this very sky, for the others read from the noise's distribution.
 * Rain and snow are one instanced draw about the eye. Now and then, under little cloud, a contrail.
 */
import * as THREE from 'three';
import { PROBE_LAYER } from './ground.js';
import { CLOUD_VERT, CLOUD_FRAG, FALL_VERT, FALL_FRAG } from './shaders/weather.glsl.js';
import { createCloudscape, bodyAt, tapAt, hash, clamp, smooth, mix } from './cloudscape.js';
import { CLOUD_SHADE_CHUNK } from './shaders/cloudscape.glsl.js';
import { createSkyglowUniforms, applySkyglow } from './skyglow.js';
import { skyViewExposure } from './sky.js';
import { FILM } from './film.js';

export const NOISE_N = 256;
const DROPS = { low: 800, medium: 1400, high: 2400, max: 3200 };
/** Heights (km), opacity and edge softness of the low, middle and high layer. */
const HEIGHT = [1.3, 4.2, 9.5], OPACITY = [1, 0.72, 0.5], SOFT = [0.05, 0.06, 0.20];
/** Wind aloft against the 10 m wind (illustrative). */
const ALOFT = [1.6, 2.4, 3.5];
/** Two taps per layer: tile (km), turn (rad), weights of the noise channels (heaps, cells, fibres). */
export const TAPS = [
    [17, 0.3, [0.58, 0.28, 0, 0]], [5.3, 1.9, [0.10, 0.14, 0, 0]],
    [46, 1.1, [0.55, 0, 0, 0]], [7.3, 0.2, [0.0, 0.45, 0, 0]],
    [90, 0, [0.35, 0, 0.45, 0]], [31, 0.22, [0, 0, 0.40, 0]],
];

const num = (x, d = 0) => (Number.isFinite(x) ? x : d);

/**
 * Tileable noise, RGBA8: r soft heaps, g rounded cells, b combed fibres, a wide swells; each spans 0…255. Yields
 * every few rows (about 2 ms), returns the texels.
 */
export function* noiseSteps(n = NOISE_N) {
    // Gradient noise with px × py cells to the tile.
    const grad = (px, py, k) => {
        const g = new Float32Array(px * py * 2).map((_, i) => (i & 1 ? Math.sin : Math.cos)(hash(i >> 1, k) * 6.2831853));
        return (u, v) => {
            const x = u * px, y = v * py, xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
            const x0 = (xi + px) % px, y0 = (yi + py) % py * px, x1 = (x0 + 1) % px, y1 = (yi + 1 + py) % py * px;
            const s = fx * fx * fx * (fx * (fx * 6 - 15) + 10), t = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
            const a = (y0 + x0) * 2, b = (y0 + x1) * 2, c = (y1 + x0) * 2, d = (y1 + x1) * 2;
            return mix(mix(g[a] * fx + g[a + 1] * fy, g[b] * (fx - 1) + g[b + 1] * fy, s),
                mix(g[c] * fx + g[c + 1] * (fy - 1), g[d] * (fx - 1) + g[d + 1] * (fy - 1), s), t);
        };
    };
    // Nearness to the closest of p × p scattered points (p a power of two).
    const cell = (p, k) => {
        const q = new Float32Array(p * p * 2).map((_, i) => hash(i, k));
        return (u, v) => {
            const x = u * p, y = v * p, xi = Math.floor(x), yi = Math.floor(y);
            let m = 9;
            for (let j = yi - 1; j <= yi + 1; j++) {
                for (let i = xi - 1; i <= xi + 1; i++) {
                    const c = ((j & p - 1) * p + (i & p - 1)) * 2, dx = i + q[c] - x, dy = j + q[c + 1] - y, r = dx * dx + dy * dy;
                    if (r < m) m = r;
                }
            }
            return -m;                                    // (squared: round heads and sharp creases)
        };
    };
    const soft = [4, 8, 16, 32, 64].map((p, o) => grad(p, p, o)), bend = grad(3, 3, 9);
    const cells = [8, 16, 32].map((p, o) => cell(p, 20 + o)), comb = [[2, 11], [5, 26], [11, 57]].map(([x, y], o) => grad(x, y, 30 + o));
    const wide = [grad(2, 2, 50), grad(5, 5, 51)], f = [0, 1, 2, 3].map(() => new Float32Array(n * n));
    for (let i = 0; i < n * n; i++) {
        if (i % (n * 6) === 0) yield null;
        const u = i % n / n, v = Math.floor(i / n) / n, c = v + 0.09 * bend(u, v);
        for (let o = 0; o < 5; o++) f[0][i] += soft[o](u, v) / 2 ** o;
        for (let o = 0; o < 3; o++) { f[1][i] += cells[o](u, v) / 2 ** o; f[2][i] += comb[o](u, c) * 0.6 ** o; }
        f[3][i] = wide[0](u, v) + 0.6 * wide[1](u, v);
    }
    const out = new Uint8Array(n * n * 4);
    for (let c = 0; c < 4; c++) {
        const a = f[c];
        let lo = Infinity, hi = -Infinity;
        for (let i = 0; i < a.length; i++) { lo = Math.min(lo, a[i]); hi = Math.max(hi, a[i]); }
        for (let i = 0; i < a.length; i++) out[i * 4 + c] = Math.round((a[i] - lo) / (hi - lo) * 255);
        yield null;
    }
    return out;
}

/** The taps' km → tile matrices (uTapM: 2 × 2, column-major). */
export function tapMatrices() {
    return new Float32Array(TAPS.flatMap(([tile, turn]) => {
        const c = Math.cos(turn) / tile, s = Math.sin(turn) / tile;
        return [c, s, -s, c];
    }));
}

/** The shader's field(k, p) on the CPU: layer 0…2 at x, y km. F: {noise, mats, offs} (cloudscape.js tapAt). */
export function fieldAt(F, layer, x, y) {
    let s = 0;
    for (let k = layer * 2; k < layer * 2 + 2; k++) {
        const t = tapAt(F, k, x, y), w = TAPS[k][2];
        s += w[0] * t[0] + w[1] * t[1] + w[2] * t[2];
    }
    return s;
}

/** Distance (km) to a cloud layer h km up along the sine of altitude s (the shader's shell). */
export function shellKm(s, h) {
    const b = 6371 * s, c = h * (12742 + h);
    return c / (Math.sqrt(b * b + c) + b);
}

/** The field's threshold for a cover (0…1), from its measured, sorted values. */
export function thresholdFor(sorted, cover, soft) {
    const q = clamp(1 - cover, 0, 1) * (sorted.length - 1), i = Math.floor(q);
    const v = mix(sorted[i], sorted[Math.min(i + 1, sorted.length - 1)], q - i);
    return v - 1.6 * soft * smooth(0.9, 1, cover) + soft * (1 - smooth(0, 0.1, cover));
}

/** A contrail's height (km), the aircraft's speed (km/s), how often one may pass (ms), how far it keeps from Sun and Moon. */
const TRAIL_KM = 10.6, TRAIL_KMS = 0.235, TRAIL_MS = 45 * 60e3, TRAIL_CLEAR = Math.cos(17 * Math.PI / 180);
/**
 * The contrail over a place in the 45 minutes `slot`, or null (most times, and every other day). Decoration: the
 * line of no real flight, clear of the directions `keep` (local axes).
 * @returns {{x:number, y:number, dx:number, dy:number, life:number}|null} a point under it and its heading (km), its length
 */
export function trailOf(slot, place, keep) {
    const rand = (k) => { const v = Math.sin(slot * 12.9898 + place * 4.1414 + k * 78.233) * 43758.5453; return v - Math.floor(v); };
    const day = Math.sin(Math.floor(slot * TRAIL_MS / 864e5) * 7.13 + place) * 9631.7;
    if (day - Math.floor(day) > 0.55 || rand(0) > 0.34) return null;
    for (let i = 1; i < 9; i++) {
        const a = 6.2831853 * rand(i), dx = Math.sin(a), dy = Math.cos(a), off = 34 * (rand(i + 20) - 0.5), x = -dy * off, y = dx * off;
        let ok = true;
        for (let s = -160; ok && s <= 160; s += 2) {
            const u = x + dx * s, v = y + dy * s, w = TRAIL_KM - (u * u + v * v) / 12742, l = Math.hypot(u, v, w);
            ok = keep.every((d) => (u * d.x + v * d.y + w * d.z) / l < TRAIL_CLEAR);
        }
        if (ok) return { x, y, dx, dy, life: 28 + 90 * rand(40) * rand(41) };
    }
    return null;
}

/**
 * @param {object} rc RenderContext
 * @param {{reducedMotion?:boolean}} [deps]
 * @returns {object} RenderModule with setWeather(sample|null), `animating`, `veil`, `sunVeil`, `moonVeil`
 */
export function createWeatherLayer(rc, { reducedMotion = false } = {}) {
    const group = new THREE.Group();
    group.name = 'weather';
    group.matrixAutoUpdate = false;
    const V3 = () => ({ value: new THREE.Vector3() });
    const sg = createSkyglowUniforms();
    const tapM = tapMatrices();
    const tapO = TAPS.map((_, k) => new THREE.Vector2(k * 0.37 % 1, k * 0.61 % 1));
    const field = { uNoise: { value: null }, uTapM: { value: tapM }, uTapO: { value: tapO }, uTapW: { value: TAPS.map((t) => new THREE.Vector4(...t[2])) } };
    /** The heaped clouds' shape at the moment (cloudscape.js). */
    const heaps = { base: 1.3, depth: 1.2, thr: 1, slope: 4.4, full: 0.2, lump0: 0.05, lump: 0.4, edge: 0.05, anvil: 0, sigma: 30, top: 3, rough: 0.05, fine: 1, even: 0, wide: 1, leanX: 0, leanY: 0 };
    const key = new THREE.Vector3(0, 0, 1);
    let stood = null;
    const scape = createCloudscape(rc, { field, heaps, key, onBegin: () => { if (sample && noise) shape(); } });
    const u = {
        ...field, ...scape.uniforms, uLay: { value: HEIGHT.map((h) => new THREE.Vector4(1, 0.1, 0, h)) },
        uSunL: V3(), uSunAz: { value: new THREE.Vector2(1, 0) }, uSunAltDeg: { value: -90 }, uSunK: V3(),
        uMoonL: V3(), uMoonC: V3(), uAmb: V3(), uAmbLo: V3(), uHazeC: { value: new THREE.Vector4() }, uRayC: { value: new THREE.Vector4() }, uTrail: { value: new THREE.Vector4() }, uTrailK: V3(),
        uAir: { value: 0.011 }, uFog: { value: 0 }, uCap: { value: 0.8 }, uDisplay: { value: 1 }, uFade: { value: 0 }, ...sg, ...FILM,
    };
    const f = {
        uRainV: V3(), uRainO: V3(), uSnowO: V3(), uSnowK: { value: 0 }, uTime: { value: 0 },
        uRes: { value: new THREE.Vector2(1, 1) }, uPxPerRad: { value: 900 }, uPx: { value: 1 }, uCol: V3(), ...FILM,
    };
    let tier = DROPS[rc?.tier?.name] ? rc.tier.name : 'medium';
    const cloudMat = new THREE.ShaderMaterial({
        name: 'weather.clouds', uniforms: u, vertexShader: CLOUD_VERT, fragmentShader: CLOUD_FRAG,
        side: THREE.BackSide, transparent: true, depthWrite: false, depthTest: false,
    });
    const fallMat = new THREE.ShaderMaterial({
        name: 'weather.fall', uniforms: f, vertexShader: FALL_VERT, fragmentShader: FALL_FRAG,
        transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 24, 0, Math.PI * 2, 0, Math.PI / 2 + 0.03).rotateX(Math.PI / 2), cloudMat);
    const quad = new THREE.PlaneGeometry(2, 2);
    const fallGeo = new THREE.InstancedBufferGeometry();
    fallGeo.setAttribute('position', quad.getAttribute('position'));
    fallGeo.setIndex(quad.getIndex());
    fallGeo.setAttribute('iSeed', new THREE.InstancedBufferAttribute(new Float32Array(DROPS.max * 4).map((_, i) => (Math.sin(i * 12.9898 + 1) * 43758.5453 % 1 + 1) % 1), 4));
    const fall = new THREE.Mesh(fallGeo, fallMat);
    dome.name = 'weather.clouds'; dome.renderOrder = -52;
    dome.layers.enable(PROBE_LAYER);                     // the light probe sees the clouds (ground.js)
    fall.name = 'weather.fall'; fall.renderOrder = -46;
    for (const m of [dome, fall]) { m.frustumCulled = false; m.matrixAutoUpdate = false; m.visible = false; group.add(m); }

    let sample = null, layerOn = true, mars = false, blend = 0, shown = 0, veil = 0, lastMs = NaN, lastS = 0, place = 0;
    let trail = null, trailAt = NaN, fitted = NaN;
    let sunAlt = -90, obsc = 0, byMoon = false, steps = null, noise = null, sorted = null;
    const cpu = { noise: null, mats: tapM, offs: tapO, weights: TAPS.map((t) => t[2]), billows: null, billO: scape.billowO };
    const drops = () => (reducedMotion || !sample ? 0
        : Math.round(DROPS[tier] * Math.min(1, 0.75 * Math.sqrt(num(sample.rainMmH) / 6) + 0.9 * Math.sqrt(num(sample.snowCmH) / 3))));

    /** The noise (a few ms a task) and each layer's distribution, on the first weather only. */
    function ensureNoise() {
        if (steps) return;
        steps = noiseSteps();
        const go = () => {
            const t0 = performance.now();
            let r;
            do r = steps.next(); while (!r.done && performance.now() - t0 < 3);
            if (!r.done) { setTimeout(go, 0); return; }
            noise = r.value;
            const t = u.uNoise.value = new THREE.DataTexture(noise, NOISE_N, NOISE_N, THREE.RGBAFormat, THREE.UnsignedByteType);
            t.wrapS = t.wrapT = THREE.RepeatWrapping;
            t.magFilter = THREE.LinearFilter;
            t.minFilter = THREE.LinearMipmapLinearFilter;
            t.generateMipmaps = true;
            t.anisotropy = tier === 'low' || tier === 'medium' ? 1 : 2;
            t.needsUpdate = true;
            rc.renderer?.initTexture?.(t);
            cpu.noise = noise;
            sorted = [0, 1, 2].map((l) => new Float32Array(3000).map((_, i) => fieldAt(cpu, l, (i * 0.7548776662 % 1) * 700, (i * 0.5698402910 % 1) * 700)).sort());
            scape.bake(() => {
                cpu.billows = scape.texels;
                const s = sample;
                sample = null;
                setWeather(s);
            });
        };
        go();
    }

    /** @param {object|null} s the weather sample of the moment, or null for none */
    function setWeather(s) {
        if (!sample) { shown = reducedMotion ? 1 : 0; lastMs = NaN; }
        sample = s && s.ok ? s : null;
        if (sample) ensureNoise();
        if (sample && noise) { shape(); light(); }
        rc.invalidate?.();
    }

    const cover = [0, 0, 0];
    let fogNow = 0;
    /** The fog over the sky: the ground's own mist takes it over in front of the real surroundings (ground.glsl.js mistToSky). */
    const skyFog = () => fogNow * (1 - (rc.mood?.k ?? 0));
    /** How much of the sky above 10° the heaps hide, seen from the ground (n rays through them). */
    function seen(n) {
        const h = heaps;
        let sum = 0;
        for (let i = 0; i < n; i++) {
            const z = 0.17 + 0.83 * (i + 0.5) / n, r = Math.sqrt(1 - z * z), a = i * 2.399963;
            sum += 1 - Math.exp(-through(Math.cos(a) * r, Math.sin(a) * r, z));
        }
        return sum / n;
    }
    /** Optical depth of the heaps toward a direction: in strides as long as the way to the next cloud. */
    function through(x, y, z) {
        const h = heaps, end = Math.min(shellKm(z, h.top), shellKm(z, h.base) + 30);
        const dt = Math.max(0.07, 0.9 / h.sigma);
        let tau = 0;
        for (let t = shellKm(z, h.base), i = 0; t < end && tau < 3.5 && i < 40; i++) {
            const f = bodyAt(cpu, h, x * t, y * t, z * t + t * t / 12742);
            if (f > 0) tau += Math.min(f / h.edge, 1) * h.sigma * dt;
            t += f > 0 ? dt : Math.max(-f * 0.8, 0.08 + t * 0.012);
        }
        return tau;
    }
    /** Finds the threshold at which this very sky is as covered as was measured. */
    function fit() {
        const c = cover[0], h = heaps;
        if (!(c > 0.01) || !cpu.billows) { h.thr = 9; return; }
        if (c > 0.985) { fitted = NaN; h.thr = sorted[0][0] - 0.42; return; }
        const near = Math.abs(c - fitted) < 0.04 && h.thr < 2;
        let lo = near ? h.thr - 0.05 : sorted[0][0] - 0.3, hi = near ? h.thr + 0.05 : sorted[0][sorted[0].length - 1];
        for (let i = near ? 4 : 7; i > 0; i--) {
            h.thr = (lo + hi) / 2;
            if (seen(120) > c) lo = h.thr; else hi = h.thr;
        }
        h.thr = (lo + hi) / 2;
        fitted = c;
    }
    function shape() {
        const s = sample;
        cover[0] = clamp(num(s.low, num(s.cloud)), 0, 1); cover[1] = clamp(num(s.mid), 0, 1); cover[2] = clamp(num(s.high), 0, 1);
        const wetK = smooth(0, 3, num(s.rainMmH) + num(s.snowCmH));
        const flat = smooth(0.7, 0.98, cover[0]);
        const fog = Math.max(0, 980 / Math.max(num(s.visM, 24000), 50) - 0.08);
        let clear = 1;
        for (let l = 0; l < 3; l++) {
            const v = u.uLay.value[l];
            v.x = thresholdFor(sorted[l], cover[l], SOFT[l]);
            v.y = SOFT[l];
            v.z = cover[l] > 0.01 ? OPACITY[l] * smooth(0, 0.06, cover[l]) : 0;
            clear *= 1 - cover[l] * v.z * 0.85;
        }
        veil = 1 - clear * Math.exp(-1.5 * fog);
        // Where rising air clouds over: 125 m for each degree between the air and its dew point (Magnus).
        const T = num(s.tempC, 12), hum = Math.log(clamp(num(s.humidity, 0.7), 0.08, 1)) + 17.62 * T / (243.12 + T), dew = 243.12 * hum / (17.62 - hum);
        const lcl = clamp(0.125 * (T - dew), 0.45, 3);
        // Heaps grow with the warmth of the ground: with the Sun, most in the afternoon. Showers tower.
        const heat = smooth(-2, 40, sunAlt + 14 * smooth(0, 0.6, -u.uSunL.value.x)) * smooth(-4, 24, T), code = num(s.code);
        const storm = Math.max(code >= 95 ? 1 : code >= 80 && code < 87 ? 0.6 : 0, smooth(4, 12, num(s.rainMmH)));
        const h = heaps;
        h.base = mix(mix(lcl, Math.min(lcl, 1.1), flat), 0.6, wetK);
        h.depth = mix(mix(mix(0.75, 2.2, heat) * mix(0.36, 1, smooth(0.08, 0.42, cover[0])), mix(1.25, 1.7, wetK), flat), 5.8, storm);
        h.anvil = storm > 0.5 ? 0.03 : 0; h.slope = mix(4.4, 8, storm);
        h.top = h.base + h.depth * mix(1.55 * 1.2, 1.35, storm) + 0.2;
        h.full = mix(mix(0.20, 0.6, flat), 0.21, storm);
        h.lump0 = mix(0.10, mix(0.38, 0.55, wetK), flat); h.lump = mix(mix(mix(0.34, 0.50, heat) * mix(0.62, 1, smooth(0.08, 0.42, cover[0])), 0.45, flat), 0.85, storm);
        h.fine = mix(1, 0.6, storm); h.even = flat * (1 - storm); h.wide = mix(1, 0.40, storm);
        const from = num(s.windDeg) * Math.PI / 180, lean = 0.45 * smooth(1, 14, num(s.windMs)) * (1 - 0.6 * storm);
        h.leanX = -Math.sin(from) * lean; h.leanY = -Math.cos(from) * lean;
        h.edge = mix(0.028, 0.08, flat); h.rough = mix(0.04, 0.22, flat);
        h.sigma = mix(42, mix(8, 14, wetK), flat);
        fit();
        u.uLay.value[0].w = h.base * 1.08;
        fogNow = fog;
        u.uFog.value = skyFog();
        u.uAir.value = 0.011 * clamp(24000 / Math.max(num(s.visM, 24000), 4000), 0.7, 4);
    }

    const w = new THREE.Vector3();
    /** The light on the clouds: the Sun past the layers above it, the sky, the Moon. */
    function light() {
        const day = smooth(-4, 8, sunAlt), tw = (1 - smooth(-1, 4, sunAlt)) * Math.exp(Math.min(sunAlt, 0) / 4.2);
        const night = 1 - smooth(-14, -5, sunAlt);
        // A solar eclipse dims them with the sky (ground.js eclipseGains).
        const e = skyViewExposure(sunAlt, 1, obsc), dim = smooth(0.94, 1, obsc);
        const G = obsc > 0 ? (1 - dim) * Math.pow(1 - obsc, 0.56) * skyViewExposure(sunAlt, 1, 0) / e : 1, F = dim / e;
        const low = cover[0], mid = cover[1], high = cover[2];
        // At a grazing Sun a full deck also shades itself and everything above it.
        const graze = 1 - smooth(4, 14, sunAlt);
        u.uSunK.value.set(G * (1 - 0.6 * mid) * (1 - 0.3 * high) * (1 - 0.55 * smooth(0.75, 1, low)) * (1 - 0.85 * graze * smooth(0.6, 1, low)),
            G * (1 - 0.3 * high) * (1 - 0.8 * graze * smooth(0.6, 1, low)), G * (1 - 0.7 * graze * smooth(0.7, 1, low)));
        const mk = 0.085 * Math.pow(Math.min(sg.uSgMoon.value.w * 1400, 1.5), 0.6) * sg.uSgDome.value;
        u.uMoonC.value.set(0.82 * mk, 0.90 * mk, 1.06 * mk);
        // White tops, blue shade: the open sky lights a cloud from above, land and horizon from below. Under a
        // deck both go grey; a low Sun turns the shade violet and rose.
        const o = Math.max(low, 0.7 * mid), D = 0.95 * day * G, A = 1 + 0.72 * smooth(0.6, 1, o), T = tw * G;
        const grey = smooth(0.55, 1, o), gold = 1 - smooth(3, 16, sunAlt), wetK = smooth(0, 3, num(sample.rainMmH) + num(sample.snowCmH));
        const dark = (1 - 0.42 * wetK) * (1 - 10 * heaps.anvil), of = (noon, late) => mix(mix(noon, late, gold), 0, grey) * D;
        u.uAmb.value.set(of(0.42, 0.34) + 0.60 * A * grey * D + 0.088 * T, of(0.64, 0.43) + 0.71 * A * grey * D + 0.128 * T, of(1.08, 0.76) + 0.86 * A * grey * D + mix(0.255, 0.180, o) * T)
            .multiplyScalar(dark).add(w.set(0.0058 * night + 0.012 * F, 0.0074 * night + 0.016 * F, 0.0122 * night + 0.036 * F));
        u.uAmbLo.value.set(of(0.24, 0.190) + 0.52 * A * grey * D + (0.116 - 0.04 * grey) * T, of(0.41, 0.225) + 0.68 * A * grey * D + 0.084 * T, of(0.86, 0.375) + 0.96 * A * grey * D + 0.165 * T)
            .multiplyScalar((1 - 0.80 * grey) * dark).add(w.set(0.0030 * night + 0.006 * F, 0.0040 * night + 0.008 * F, 0.0070 * night + 0.020 * F));
        u.uHazeC.value.set(mix(0.85, 0.95, o) * D + 0.10 * tw * G + 0.004 * night + 0.05 * F, mix(1.02, 1.0, o) * D + 0.14 * tw * G + 0.005 * night + 0.035 * F,
            mix(1.24, 1.08, o) * D + 0.24 * tw * G + 0.008 * night + 0.05 * F, smooth(0.3, 0.95, o));
        // Bright planets still glimmer through at night; the Sun's disc does not burn through a heap.
        u.uCap.value = mix(0.94, 0.999, smooth(-6, 4, sunAlt));
        // Falling drops catch the sky by day and the street lights by night.
        const L = 0.02 + 0.16 * smooth(1, 40, sg.uSgLpZen.value) + mk;
        f.uCol.value.set(0.60 * D + 0.10 * tw + 1.15 * L * night, 0.68 * D + 0.13 * tw + 0.98 * L * night, 0.80 * D + 0.18 * tw + 0.80 * L * night).multiplyScalar(0.28 * e);
    }

    const m4 = new THREE.Matrix4(), E = new THREE.Vector3(), N = new THREE.Vector3(), U = new THREE.Vector3();
    const local = (v, out) => out.set(v.dot(E), v.dot(N), v.dot(U));
    function apply(snap) {
        const o = snap?.observer;
        if (!o) return;
        E.fromArray(o.eastS); N.fromArray(o.northS); U.fromArray(o.upS);
        m4.makeBasis(E, N, U);
        for (const m of [dome, fall]) { m.matrix.copy(m4); m.matrixWorldNeedsUpdate = true; }
        sunAlt = num(o.sunAltDeg, -90);
        const here = num(o.latDeg) + num(o.lonDeg) * 1.7;
        if (here !== place) { place = here; trailAt = NaN; }
        obsc = clamp(num(snap.eclipse?.obscurationAtObserver), 0, 1);
        const sun = snap.bodies?.[0]?.dirS ?? snap.sunDirS, moon = snap.bodies?.[1]?.dirS;
        local(w.fromArray(sun), u.uSunL.value);
        const s = u.uSunL.value, l = Math.hypot(s.x, s.y) || 1;
        u.uSunAz.value.set(s.x / l, s.y / l);
        u.uSunAltDeg.value = sunAlt;
        if (moon) local(w.fromArray(moon), u.uMoonL.value);
        applySkyglow(sg, snap);
        // Clouds are lit by the Sun until it is well down (from below, then), afterwards by the Moon.
        const m = u.uMoonL.value;
        byMoon = sunAlt < -7;
        if (!byMoon) key.set(s.x, s.y, Math.max(s.z, -0.05)).normalize();
        else if (m.z > 0.02) key.copy(m);
        else key.set(0, 0, 1);
        if (sample && noise) light();
    }

    /** How much of what stands toward a direction (local axes) the clouds hide now, 0…1; thin: all but the heaps. */
    function veilAt(d, thin = false) {
        if (!sample || d.z < -0.01) return 0;
        let clear = Math.exp(-u.uFog.value / (Math.max(d.z, 0) + 0.05));
        if (!thin && cpu.billows && u.uLay.value[0].z) clear *= Math.exp(-through(d.x, d.y, Math.max(d.z, 0.01)));
        for (let l = 1; l < 3; l++) {
            const v = u.uLay.value[l];
            if (!v.z) continue;
            const t = shellKm(d.z, v.w), a = smooth(v.x - v.y, v.x + v.y, fieldAt(cpu, l, d.x * t, d.y * t)) * v.z;
            clear *= 1 - a;
        }
        return 1 - clear;
    }

    /** Another place and hour, another part of the noise. */
    function seed(h) {
        fitted = NaN;
        for (let k = 0; k < 6; k++) {
            const a = Math.sin(h * 12.9898 + place * 78.233 + k * 37.719) * 43758.5453;
            tapO[k].set(a, a * 7.31);
            wrap(tapO[k]);
        }
    }

    const OFF = Object.freeze({ on: false, fast: false, moon: false });
    const wrap = (v) => { v.x -= Math.floor(v.x); v.y -= Math.floor(v.y); if (v.z !== undefined) v.z -= Math.floor(v.z); };
    function update(fi) {
        u.uFog.value = skyFog();
        blend = clamp(num(fi?.skyBlend), 0, 1);
        const on = !!sample && !!noise && layerOn && !mars && blend > 0.01;
        // Both meshes come with the first weather and hide through their materials: three uploads a mesh the
        // first time it is visible, which would be a hitch in the middle of a time-lapse.
        dome.visible = fall.visible = on;
        cloudMat.visible = veil > 0.002 || u.uTrailK.value.z > 0;
        cloudMat.depthTest = !!rc.covered;
        const cam = fi?.camera || rc.camera;
        const n = on && cam.fov > 12 ? drops() : 0;       // (a telescope would only show their blur)
        fallMat.visible = n > 0;
        if (!on) { lastMs = NaN; scape.update(0, OFF); return; }
        // (Not fi.dtMs: the loop may skip ticks between the frames it draws.)
        const now = num(fi.timeS), dt = clamp(now - lastS, 0, 0.06);
        lastS = now;
        const lows = u.uLay.value[0].z > 0;
        if (shown < 1 && (!lows || scape.shown || !rc.renderer?.setRenderTarget)) { shown = Math.min(1, shown + dt / 2); rc.invalidate?.(); }
        u.uFade.value = blend * smooth(0, 1, shown);
        u.uDisplay.value = skyViewExposure(sunAlt, blend, obsc);
        // The real wind carries the clouds as simulated time runs. A jump lands in another part of the
        // noise; running fast, the clouds go no faster than the eye can follow.
        const a = num(sample.windDeg) * Math.PI / 180, wx = -Math.sin(a), wy = -Math.cos(a), ms = num(sample.windMs), rate = Math.abs(num(fi.simRate));
        if (!Number.isFinite(lastMs)) { seed(Math.floor(fi.tMs / 3.6e6)); shape(); scape.restart(); }
        else if (fi.tMs !== lastMs) {
            const run = (fi.tMs - lastMs) / 1e6 * ms, jump = rate <= 1 && (Math.abs(fi.tMs - lastMs) > 6e5 || Math.abs(run) * ALOFT[0] > 0.6);
            for (let k = 0; k < 6; k++) {
                const l = k >> 1, most = rate > 1 ? 0.45 * HEIGHT[l] * Math.max(dt, 0.004) : Infinity;
                const way = clamp(run * ALOFT[l] * (k & 1 ? 1.12 : 1), -most, most), km = l ? way : way * heaps.wide, O = tapO[k], q = k * 4;
                O.x -= (tapM[q] * wx + tapM[q + 2] * wy) * km; O.y -= (tapM[q + 1] * wx + tapM[q + 3] * wy) * km;
                wrap(O);
                if (!k && !jump) scape.drift(wx * way, wy * way);
            }
            if (jump) { shape(); scape.cut(); }
        }
        const slot = Math.floor(fi.tMs / TRAIL_MS);
        if (slot !== trailAt) { trailAt = slot; trail = trailOf(slot, place, [u.uSunL.value, u.uMoonL.value]); }
        const tk = u.uTrailK.value, clearK = trail ? smooth(-4, 1, sunAlt) * (1 - smooth(0.25, 0.5, cover[0])) * (1 - smooth(0.4, 0.7, cover[1])) * (1 - smooth(0.4, 0.75, cover[2])) : 0;
        tk.z = 0.9 * clearK;
        if (clearK > 0) {
            u.uTrail.value.set(trail.x, trail.y, trail.dx, trail.dy);
            tk.x = (fi.tMs - (slot + 0.5) * TRAIL_MS) / 1000 * TRAIL_KMS;
            tk.y = trail.life;
        }
        // Rays need cloud before the Sun, and gaps in it.
        const sv = lows && sunAlt > -2 ? veilAt(u.uSunL.value) : 0, sk = u.uSunK.value.x;
        const air = 5 / (Math.max(sunAlt, 0) + 2);
        u.uRayC.value.set(1.35 * sk, 1.35 * sk * Math.exp(-0.62 * air), 1.35 * sk * Math.exp(-1.6 * air), 0.55 * smooth(0.08, 0.3, cover[0]) * (1 - smooth(0.88, 1, cover[0])) * (0.35 + 0.65 * sv) * smooth(-2, 3, sunAlt) * (1 - 0.45 * smooth(25, 60, sunAlt)));
        scape.update(dt, { on: lows, fast: rate > 90, moon: byMoon });
        lastMs = fi.tMs;
        if (!n) return;
        const v = f.uRainV.value.set(wx * ms * 0.8, wy * ms * 0.8, -mix(3, 7.5, smooth(0, 3, num(sample.rainMmH))));
        const R = f.uRainO.value, S = f.uSnowO.value;
        R.set(R.x + v.x * dt / 20, R.y + v.y * dt / 20, R.z + v.z * dt / 14); wrap(R);
        S.set(S.x + v.x * dt / 20, S.y + v.y * dt / 20, S.z - 1.1 * dt / 14); wrap(S);
        fallGeo.instanceCount = n;
        const r = Math.sqrt(num(sample.rainMmH) / 6), c = Math.sqrt(num(sample.snowCmH) / 3);
        f.uSnowK.value = c / Math.max(r + c, 1e-6);
        f.uTime.value = now % 1000;
        rc.renderer.getDrawingBufferSize(f.uRes.value);
        f.uPx.value = rc.renderer.getPixelRatio();
        f.uPxPerRad.value = f.uRes.value.y / (2 * Math.tan(cam.fov * Math.PI / 360));
    }

    const offRestore = rc.onContextRestored?.(() => scape.restore()), offLost = rc.onContextLost?.(() => scape.release());
    return {
        object3d: group, apply, update, setWeather,
        setLayers(l) { if (l) layerOn = l.weather !== false; },
        setQuality(c) {
            tier = DROPS[c?.name] ? c.name : 'medium';
            scape.setQuality(tier);
        },
        setHost(id) { mars = id === 'mars'; },
        /** True while rain or snow falls and may move (it needs frames of its own, 30 a second). */
        get animating() { return fall.visible && fallMat.visible; },
        /** 0…1: how much of the sky the clouds hide on average. */
        get veil() { return sample && layerOn && !mars ? veil : 0; },
        /** 0…1: how much of the Sun's and the Moon's light the clouds in front of them hold back now. */
        get sunVeil() { return dome.visible && cloudMat.visible ? veilAt(u.uSunL.value) : 0; },
        /** … by all but the heaps, whose shadows `shade` has. */
        get sunThin() { return dome.visible && cloudMat.visible ? veilAt(u.uSunL.value, true) : 0; },
        get moonThin() { return dome.visible && cloudMat.visible ? veilAt(u.uMoonL.value, true) : 0; },
        get moonVeil() { return dome.visible && cloudMat.visible ? veilAt(u.uMoonL.value) : 0; },
        /** For the land's shaders: `float cloudShade(vec2 localMetres)` and its uniforms (shaders/cloudscape.glsl.js). */
        shade: { chunk: CLOUD_SHADE_CHUNK, uniforms: scape.shade },
        /** Puts hidden stand-ins of the cloud passes into the scene, so that rc.compile() links their programs too. */
        standIn() {
            if (stood) return;
            stood = new THREE.Group();
            stood.visible = false;
            for (const m of scape.materials) stood.add(new THREE.Mesh(quad, m));
            group.add(stood);
        },
        /** Changes with the clouds drawn (for the light probe, which looks at them). */
        get serial() { return scape.serial; },
        dispose() {
            sample = null;
            offRestore?.(); offLost?.();
            scape.dispose();
            dome.geometry.dispose(); quad.dispose(); fallGeo.dispose();
            cloudMat.dispose(); fallMat.dispose(); u.uNoise.value?.dispose();
        },
    };
}
