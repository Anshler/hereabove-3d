/**
 * The weather in the sky view: clouds, rain and snow from a real sample (geo/weather.js) handed in
 * by setWeather(). How much cloud each layer has, the wind, the rain and the light are the moment's
 * own; the shapes of the clouds are not data. No sample, no weather: nothing is drawn.
 *
 * Clouds are a cap at infinity over the stars, the Moon and the Sun and under the ground: low heaps with
 * real volume, read from a map of the sky (render/cloudscape.js), flakes at middle height and combed high
 * cloud, each cut from two taps of one small noise texture. What each covers is what was measured: for the
 * heaps the threshold is fitted to this very sky, for the others read from the noise's distribution.
 * Snow is one instanced draw about the eye, rain another (both mostly over the finished picture: render/rainfall.js). Now and then, under little cloud, a contrail.
 */
import * as THREE from 'three';
import { PROBE_LAYER } from './ground.js';
import { CLOUD_VERT, CLOUD_FRAG } from './shaders/weather.glsl.js';
import { FALL_VERT, FALL_FRAG } from './shaders/rain.glsl.js';
import { createCloudscape, bodyAt, tapAt, hash, clamp, smooth, mix } from './cloudscape.js';
import { CLOUD_SHADE_CHUNK } from './shaders/cloudscape.glsl.js';
import { createSkyglowUniforms, applySkyglow } from './skyglow.js';
import { skyViewExposure } from './sky.js';
import { eclipseDayGain, totalityShare } from '../astro/photometry.js';
import { FILM } from './film.js';
import { frostOf, weigh } from './moods.js';
import { createRainfall } from './rainfall.js';
import { flakeOf, flakesOf, isStorm } from '../core/weather-taste.js';

export const NOISE_N = 256;
const FLAKES = { low: 6000, medium: 14000, high: 32000, max: 40000 };
/** Heights (km), opacity and edge softness of the low, middle and high layer. */
const HEIGHT = [1.3, 4.2, 9.5], OPACITY = [1, 0.72, 0.85], SOFT = [0.05, 0.05, 0.10];
/** … and how much of that they hold back on the whole (the strokes of the high cloud are full of gaps). */
const HIDES = [1, 1, 0.5];
/** How much deeper cloud is to the stars behind it than to the day's sky. */
export const NIGHT_DEPTH = 3;
/** Wind aloft against the 10 m wind (illustrative). */
const ALOFT = [1.6, 2.4, 3.5];
/**
 * A sky belongs to its place and its moment, not to the way one came there: a link shows what was seen by whoever sent it. Every hour has clouds of its own, which stand as they were drawn so far (ms) into it and drift with the wind before and after;
 * all that lies within half a degree or so has the same (`REGION`: degrees of latitude and 1.7 times those of longitude; from where they are counted), or a few steps down the street would change the sky.
 */
const HOUR = 3.6e6, HELD = 1684e3, REGION = [0.5, 0.4091788];
/** Two taps per layer: tile (km), turn (rad), weights of the noise channels (heaps, cells, fibres, swells), the tile across. */
export const TAPS = [
    [17, 0.3, [0.58, 0.28, 0, 0], 17], [5.3, 1.9, [0.10, 0.14, 0, 0], 5.3],
    [84, 1.1, [0.56, 0, 0, 0], 84], [19, 0.2, [0.30, 0.15, 0, 0], 19],
    [260, 0.5, [0, 0, 0, 0.42], 60], [130, 0.5, [0.58, 0, 0, 0], 24],
];
/** The strokes of high cloud swing from side to side: how far across at the point (u, v) of their first tap (tiles). weather.glsl.js sweep(). */
const sweep = (u, v) => 0.13 * Math.sin(u * 7 + 1.3) + 0.022 * Math.sin(u * 17 + v * 11);

const num = (x, d = 0) => (Number.isFinite(x) ? x : d);

/**
 * The low cloud as it is drawn. The layers' shares say nothing of where their gaps lie: laid one over the other at random they
 * leave blue windows in a sky that was measured grey, and rain falling out of them. So where the sky as a whole is covered and
 * the deck nearly closed, or something falls from it, the lowest layer closes; a shower may keep its gaps.
 */
export function closed(s, low, mid) {
    const all = num(s.cloud, 1), deck = low + 0.75 * mid * (1 - low), shower = num(s.code) >= 80 && num(s.code) < 87;
    const falls = smooth(0.1, 0.6, num(s.rainMmH) + num(s.snowCmH)) * (shower ? smooth(0.8, 0.97, all) : smooth(0.5, 0.85, all));
    return mix(low, 1, Math.max(falls, smooth(0.78, 0.92, deck) * smooth(0.8, 0.96, all)));
}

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
    return new Float32Array(TAPS.flatMap(([tile, turn, , wide]) => {
        const c = Math.cos(turn), s = Math.sin(turn);
        return [c / tile, s / wide, -s / tile, c / wide];
    }));
}

/** The shader's field(k, p) on the CPU: layer 0…2 at x, y km. F: {noise, mats, offs} (cloudscape.js tapAt). */
export function fieldAt(F, layer, x, y) {
    let s = 0;
    const M = F.mats, o = layer < 2 ? 0 : sweep(M[16] * x + M[18] * y, M[17] * x + M[19] * y);
    for (let k = layer * 2; k < layer * 2 + 2; k++) {
        const t = tapAt(F, k, x, y, k < 5 ? o : o * 2.5), w = TAPS[k][2];
        s += w[0] * t[0] + w[1] * t[1] + w[2] * t[2] + w[3] * t[3];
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

/**
 * How plain a rainbow is, 0…1: rain falling, or a shower's edge near by, and the Sun on it. (Where it stands, and that a high Sun
 * has none, is geometry: shaders/bow.glsl.js.)
 * @param {{rainMmH:number, code:number}} s @param {number} sunAlt degrees @param {number} veil how much of the Sun is hidden, 0…1
 */
export function bowAt(s, sunAlt, veil) {
    const rate = num(s.rainMmH), code = num(s.code), shower = (code >= 80 && code <= 82) || isStorm(code);
    // (A downpour hides it again.)
    return Math.max(smooth(0.05, 0.7, rate), shower ? 0.55 : 0) * (1 - 0.6 * smooth(7, 20, rate)) * smooth(-0.6, 1.5, sunAlt) * (1 - veil) ** 1.4;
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

/** The clouds that stand far off: this many turrets at most. */
export const TURRETS = 40;
/**
 * The clouds 25 to 90 km away, of which a sample taken here says nothing: decoration, but such as this air could hold (shape()).
 * Groups with open sky between, each a ridge of turrets about one that towers; they grow, sink and drift.
 * @param {{n:number, a:Float32Array, high:number}} out n turrets, eight numbers each (cloudscape.glsl.js uTurA, uTurB)
 * @param {number} seed an integer: another one, another sky
 * @param {{grow:number, many:number, hours:number, x:number, y:number, sunAz:number, sunAlt:number}} o grow: 0 low banks … 1
 *   thunderheads; many: 0 none … 1 all of them; x, y: how far they have drifted (km); the Sun (radians), before which none may
 *   stand; at: where it stood to begin with: the tallest are put to one side of it, in the picture the sky view opens with
 */
export function turretsOf(out, seed, { grow, many, hours, x, y, sunAz, sunAlt, at }) {
    let n = 0, high = 0;
    const wrap = (v) => v - 170 * Math.round(v / 170), turn = at + (hash(seed, 1) < 0.5 ? -1 : 1) * (0.56 + 0.2 * hash(seed, 9));
    for (let g = 0; g < 3; g++) {
        const r = (k) => hash(seed * 7 + g, k), there = smooth(g / 3, g / 3 + 0.25, many);
        if (there <= 0) continue;
        const az = turn + 2.0943951 * g + (g ? 0.7 * (r(2) - 0.5) : 0), far = 26 + (g ? 20 : 10) * r(3);
        const cx = wrap(Math.sin(az) * far + x), cy = wrap(Math.cos(az) * far + y), along = az + 1.5708 + 0.9 * (r(4) - 0.5);
        // (A bank is as long as its low turrets can fill, and so is a group that only begins: else it falls apart into beads.)
        const wide = mix(9, 14, grow) * (0.8 + 0.5 * r(5)) * (0.45 + 0.55 * there), tall = mix(6.5, 16.5, grow) * (0.86 + 0.24 * r(6)) * (0.90 + 0.10 * Math.sin(hours * 2.3 + 6.28 * r(7))) * (1 - 0.07 * g) * there, peak = 0.9 * (r(8) - 0.5);
        for (let i = 0; i < 13; i++) {
            const q = (k) => hash(seed * 7 + g + i * 31, k + 20), main = i < 4;
            // Four make the tower itself, the others its shoulders, lower and lower outward.
            const u = main ? peak + (i - 1.5) * 0.13 + 0.1 * (q(0) - 0.5) : 2 * (i - 3.5 + (q(0) - 0.5) * mix(0.5, 1, grow)) / 9 - 1, off = Math.abs(u - peak);
            let h = tall * (main ? [0.74, 1, 0.86, 0.6][i] : (mix(0.50, 0.22, grow) + mix(0.34, 0.46, grow) * Math.exp(-off * off * 5)) * (0.65 + 0.7 * q(1))) * (0.94 + 0.06 * Math.sin(hours * 6 + 6.28 * q(2)));
            const deep = (q(3) - 0.5) * (main ? 4 : 9), px = cx + Math.sin(along) * u * wide + Math.cos(along) * deep, py = cy + Math.cos(along) * u * wide - Math.sin(along) * deep;
            const d = Math.hypot(px, py), da = Math.atan2(px, py) - sunAz;
            h = Math.min(h * smooth(13, 25, d) * (1 - smooth(76, 90, d)), 0.41 * d);
            if (Math.cos(da) > 0.95) h = Math.min(h, d * Math.tan(Math.max(sunAlt - 0.10, 0)));
            if (h < 0.7) continue;
            const w = (main ? 0.20 : 0.27) * h + 0.5 + 0.5 * q(4), e = n++ * 8, a = out.a;
            a[e] = px; a[e + 1] = py; a[e + 2] = w * 1.25 + 0.3; a[e + 3] = w;
            a[e + 4] = 0.22 * (q(5) - 0.5); a[e + 5] = 0.22 * (q(6) - 0.5); a[e + 6] = Math.max(h - w, 0.4); a[e + 7] = 0;
            high = Math.max(high, h);
        }
    }
    out.n = n;
    out.high = high;
    return out;
}

/**
 * @param {object} rc RenderContext
 * @param {{reducedMotion?:boolean, onFlash?:((f:object) => void)|null, lively?:(() => boolean)|null}} [deps] onFlash: hears every flash of lightning (for its
 *   thunder); lively: may things move by themselves?
 * @returns {object} RenderModule with setWeather(sample|null), `animating`, `veil`, `sunVeil`, `moonVeil`
 */
export function createWeatherLayer(rc, { reducedMotion = false, onFlash = null, lively = null } = {}) {
    const group = new THREE.Group();
    group.name = 'weather';
    group.matrixAutoUpdate = false;
    const V3 = () => ({ value: new THREE.Vector3() });
    const sg = createSkyglowUniforms();
    const tapM = tapMatrices();
    const tapO = TAPS.map((_, k) => new THREE.Vector2(k * 0.37 % 1, k * 0.61 % 1));
    const field = { uNoise: { value: null }, uTapM: { value: tapM }, uTapO: { value: tapO }, uTapW: { value: TAPS.map((t) => new THREE.Vector4(...t[2])) } };
    /** The heaped clouds' shape at the moment (cloudscape.js). */
    const heaps = { base: 1.3, depth: 1.2, thr: 1, slope: 4.4, full: 0.2, lump0: 0.05, lump: 0.4, edge: 0.05, anvil: 0, sigma: 30, top: 3, rough: 0.05, fine: 1, even: 0, deck: 0, wide: 1, leanX: 0, leanY: 0 };
    const key = new THREE.Vector3(0, 0, 1);
    let stood = null;
    /** … and of those far off: turretsOf() for the moment; o: how far they have come (km), and their billows have risen. */
    const far = { n: 0, a: new Float32Array(TURRETS * 8), high: 0, o: new THREE.Vector3() }, farOf = { grow: 0, many: 0, hours: 0, x: 0, y: 0, sunAz: 0, sunAlt: 0, at: 0 };
    let farSeed = 1, farK = 0;
    const drifted = new THREE.Vector2();
    const scape = createCloudscape(rc, { field, heaps, far, key, onBegin: () => { if (sample && noise) shape(); } });
    const u = {
        ...field, ...scape.uniforms, uLay: { value: HEIGHT.map((h) => new THREE.Vector4(1, 0.1, 0, h)) },
        uSunL: V3(), uSunAz: { value: new THREE.Vector2(1, 0) }, uSunAltDeg: { value: -90 }, uSunK: V3(),
        uMoonL: V3(), uMoonC: V3(), uAmb: V3(), uAmbLo: V3(), uHazeC: { value: new THREE.Vector4() }, uRayC: { value: new THREE.Vector4() }, uTrail: { value: new THREE.Vector4() }, uTrailK: V3(),
        uFar: { value: new THREE.Vector4() }, uSeam: { value: 0 }, uRoll: { value: 0 }, uAir: { value: 0.011 }, uHalo: { value: 0 }, uHaloL: { value: new THREE.Vector4(0, 0, 1, 0.6) }, uCold: { value: 0 }, uFog: { value: 0 }, uCap: { value: 0.8 }, uDisplay: { value: 1 }, uFade: { value: 0 }, uDip: { value: 0 }, uFlash: { value: new THREE.Vector4(0, 0, 0, 1) }, uFlashL: V3(), uBow: { value: new THREE.Vector4(0, 0, -1, 0) }, uBowC: { value: new THREE.Vector4() }, uBowGo: { value: 0 }, ...sg, ...FILM,
    };
    const f = {
        uSnowV: V3(), uSnowO: V3(), uDust: { value: 0 }, uSunL: u.uSunL, uMap: { value: null }, uMapM: V3(), uEye: { value: new THREE.Vector4(0, 0, 1.7, 0) }, uFlake: { value: new THREE.Vector4() }, uTime: { value: 0 }, uFlakeM: { value: 0.01 },
        uRes: { value: new THREE.Vector2(1, 1) }, uPxPerRad: { value: 900 }, uPx: { value: 1 }, ...FILM,
    };
    let tier = FLAKES[rc?.tier?.name] ? rc.tier.name : 'medium';
    const cloudMat = new THREE.ShaderMaterial({
        name: 'weather.clouds', uniforms: u, vertexShader: CLOUD_VERT, fragmentShader: CLOUD_FRAG,
        side: THREE.BackSide, transparent: true, depthWrite: false, depthTest: false,
    });
    const fallMat = new THREE.ShaderMaterial({
        name: 'weather.fall', uniforms: f, vertexShader: FALL_VERT, fragmentShader: FALL_FRAG,
        transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,      // (the picture's alpha is what a pixel mirrors: render/air.js)
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 24, 0, Math.PI * 2, 0, Math.PI / 2 + 0.05).rotateX(Math.PI / 2), cloudMat);
    const quad = new THREE.PlaneGeometry(2, 2);
    const fallGeo = new THREE.InstancedBufferGeometry();
    fallGeo.setAttribute('position', quad.getAttribute('position'));
    fallGeo.setIndex(quad.getIndex());
    fallGeo.setAttribute('iSeed', new THREE.InstancedBufferAttribute(new Float32Array(FLAKES.max * 4).map((_, i) => (Math.sin(i * 12.9898 + 1) * 43758.5453 % 1 + 1) % 1), 4));
    const fall = new THREE.Mesh(fallGeo, fallMat);
    dome.name = 'weather.clouds'; dome.renderOrder = -52;
    dome.layers.enable(PROBE_LAYER);                     // the light probe sees the clouds (ground.js)
    fall.name = 'weather.fall'; fall.renderOrder = -46;
    /** The falling rain (rainfall.js; also rc.rain, for the ground and its mirrors). */
    const rain = createRainfall(rc, { quad, seeds: fallGeo.getAttribute('iSeed'), flakes: fall });
    // Over the surroundings the air pass draws the bow (air.js); here it is for what has none, and for the light probe, whose windows and water see it.
    dome.onBeforeRender = (r, sc, cam) => { u.uBow.value.w = cam.layers.mask === 1 << PROBE_LAYER || !(wets() && rc.rains) ? rain.bow.k / Math.max(u.uDisplay.value, 0.02) : 0; };
    rain.plain.renderOrder = -46; rain.plain.visible = false;
    for (const m of [dome, fall]) { m.frustumCulled = false; m.matrixAutoUpdate = false; m.visible = false; group.add(m); }
    group.add(rain.plain);

    let sample = null, layerOn = true, away = false, blend = 0, shown = 0, veil = 0, lastMs = NaN, nowMs = 0, lastS = 0, landed = 0, place = 0;
    let trail = null, trailAt = NaN, fitted = NaN, turns = 0;
    let sunAlt = -90, obsc = 0, byMoon = false, steps = null, noise = null, sorted = null;
    const cpu = { noise: null, mats: tapM, offs: tapO, weights: TAPS.map((t) => t[2]), billows: null, billO: scape.billowO };
    const flakes = () => (reducedMotion || !sample ? 0 : Math.round(FLAKES[tier] * flakesOf(num(sample.snowCmH), num(sample.tempC))));
    const frost = frostOf(null, {});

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
        if (sample && !reducedMotion && !storm && isStorm(sample.code)) wantStorm();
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
    /** Lightning (storm.js), loaded with the first thunderstorm. */
    let storm = null, stormP = null;
    function wantStorm() {
        stormP ??= import('./storm.js').then(async (m) => {
            const made = m.createStorm(rc, { group, quad, seeds: fallGeo.getAttribute('iSeed'), clouds: u, rain, heaps, onFlash, lively });
            made.setAxes(m4);
            await rc.compile?.({ paced: true, quiet: true });
            storm = rain.flash = made;
            rc.invalidate?.();
        }).catch((err) => { stormP = null; console.error('[weather] the lightning could not start', err); });
    }

    /** What the last fit was for: the cover, the heaps' shape, and where the wind had them. */
    const FOR = ['base', 'depth', 'slope', 'full', 'lump0', 'lump', 'fine', 'even', 'wide', 'leanX', 'leanY', 'edge', 'rough', 'sigma'], fitFor = new Float64Array(FOR.length + 3).fill(NaN);
    /** So little of a change (a share of each number; km of drift) asks for no new fit: nobody sees it, and it takes some milliseconds. */
    const FIT_LEAST = 0.006, FIT_KM = 0.6;
    /** Is this sky, but for that little, the one it was fitted for? If not, it is from now on. */
    function asFitted(c) {
        const h = heaps, n = FOR.length, A = fitFor;
        let same = Math.abs(c - A[n]) < FIT_LEAST && Math.hypot(far.o.x - A[n + 1], far.o.y - A[n + 2]) < FIT_KM;
        for (let i = 0; i < n && same; i++) same = Math.abs(h[FOR[i]] - A[i]) <= FIT_LEAST * (Math.abs(A[i]) + 0.05);
        if (same) return true;
        for (let i = 0; i < n; i++) A[i] = h[FOR[i]];
        A[n] = c; A[n + 1] = far.o.x; A[n + 2] = far.o.y;
        return false;
    }

    /** Finds the threshold at which this very sky is as covered as was measured. */
    function fit() {
        const c = cover[0], h = heaps;
        if (!(c > 0.01) || !cpu.billows) { h.thr = 9; return; }
        if (c > 0.985) { fitted = NaN; h.thr = sorted[0][0] - 0.42; return; }
        if (asFitted(c) && Number.isFinite(fitted) && h.thr < 2) return;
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
        cover[0] = closed(s, cover[0], cover[1]);
        const flat = smooth(0.7, 0.98, cover[0]);
        const fog = Math.max(0, 980 / Math.max(num(s.visM, 24000), 50) - 0.08);
        let clear = 1;
        for (let l = 0; l < 3; l++) {
            const v = u.uLay.value[l];
            v.x = thresholdFor(sorted[l], cover[l], SOFT[l]);
            v.y = SOFT[l];
            v.z = cover[l] > 0.01 ? OPACITY[l] * smooth(0, l ? 0.06 : 0.015, cover[l]) : 0;
            clear *= 1 - cover[l] * v.z * HIDES[l] * 0.85;
        }
        veil = 1 - clear * Math.exp(-1.5 * fog);
        // Where rising air clouds over: 125 m for each degree between the air and its dew point (Magnus).
        const T = num(s.tempC, 12), hum = Math.log(clamp(num(s.humidity, 0.7), 0.08, 1)) + 17.62 * T / (243.12 + T), dew = 243.12 * hum / (17.62 - hum);
        const lcl = clamp(0.125 * (T - dew), 0.45, 3);
        // Heaps grow with the warmth of the ground: with the Sun, most in the afternoon. Showers tower.
        frostOf(s, frost);
        const heat = smooth(-2, 40, sunAlt + 14 * smooth(0, 0.6, -u.uSunL.value.x)) * smooth(-4, 24, T), code = num(s.code);
        const storm = Math.max(code >= 95 ? 1 : code >= 80 && code < 87 ? 0.6 : 0, smooth(4, 12, num(s.rainMmH)));
        const h = heaps;
        // (A thundercloud's base stands about a kilometre up, or there would be no bolt to see.)
        h.base = mix(mix(mix(lcl, Math.min(lcl, 1.1), flat), 0.6, wetK), 1.05, code >= 95 ? 1 : 0);
        h.depth = mix(mix(mix(0.75, 2.2, heat) * mix(0.36, 1, smooth(0.08, 0.42, cover[0])), mix(1.25, 1.7, wetK), flat), 5.8, storm);
        h.anvil = storm > 0.5 ? 0.03 : 0; h.slope = mix(4.4, 8, storm);
        h.top = h.base + h.depth * mix(1.55 * 1.2, 1.35, storm) + 0.2;
        h.full = mix(mix(0.20, 0.6, flat), 0.21, storm);
        h.lump0 = mix(0.10, mix(0.38, 0.55, wetK), flat); h.lump = mix(mix(mix(0.34, 0.50, heat) * mix(0.62, 1, smooth(0.08, 0.42, cover[0])), 0.45, flat), 0.85, storm);
        h.fine = mix(1, 0.6, storm); h.deck = flat; h.even = flat * (1 - storm); h.wide = mix(1, 0.40, storm);
        const from = num(s.windDeg) * Math.PI / 180, lean = 0.45 * smooth(1, 14, num(s.windMs)) * (1 - 0.6 * storm);
        // (Over a frozen land nothing rises: what low cloud there is lies in thin wide sheets.)
        const flatten = smooth(0, -8, T) * (1 - flat);
        h.depth *= 1 - 0.55 * flatten; h.wide *= 1 - 0.62 * flatten; h.lump *= 1 - 0.5 * flatten;
        h.leanX = -Math.sin(from) * lean; h.leanY = -Math.cos(from) * lean;
        h.edge = mix(0.028, 0.08, flat); h.rough = mix(0.04, 0.22, flat);
        h.sigma = mix(42, mix(8, 14, wetK), flat);
        h.edge = mix(h.edge, 0.34, flatten); h.sigma = mix(h.sigma, 5, flatten);
        fit();
        u.uLay.value[0].w = h.base * 1.08;
        // Far off: thunderheads in warm and humid air, low banks in cool, nothing in cold and very dry air, nor behind a deck
        // (and none are marched while the Sun is too low to show them).
        farOf.grow = smooth(5, 21, dew) * smooth(13, 27, T);
        farK = smooth(0.20, 0.42, num(s.humidity, 0.7)) * smooth(-8, 6, T) * (1 - flat);
        farOf.many = sunAlt > 7 ? farK : 0;
        farOf.hours = nowMs / 3.6e6 % 1e4;
        farOf.x = far.o.x; farOf.y = far.o.y;
        farOf.sunAz = Math.atan2(key.x, key.y); farOf.sunAlt = Math.asin(clamp(key.z, -1, 1));
        turretsOf(far, farSeed, farOf);
        far.o.z = farOf.hours * 0.5 % 1000;
        fogNow = fog;
        u.uFog.value = skyFog();
        u.uAir.value = 0.011 * clamp(24000 / Math.max(num(s.visM, 24000), 4000), 0.7, 4);
    }

    const w = new THREE.Vector3(), flake = new THREE.Vector4(), moods = {};
    /** The light on the clouds: the Sun past the layers above it, the sky, the Moon. */
    function light() {
        const day = smooth(-4, 8, sunAlt), tw = (1 - smooth(-1, 4, sunAlt)) * Math.exp(Math.min(sunAlt, 0) / 4.2);
        const night = 1 - smooth(-14, -5, sunAlt);
        // A solar eclipse dims them with the sky (ground.js eclipseGains).
        const e = skyViewExposure(sunAlt, 1, obsc), dim = totalityShare(obsc);
        const G = eclipseDayGain(obsc) * skyViewExposure(sunAlt, 1, 0) / e, F = dim / e;
        const low = cover[0], mid = cover[1], high = cover[2];
        // At a grazing Sun a full deck also shades itself and everything above it.
        const graze = 1 - smooth(4, 14, sunAlt);
        u.uSunK.value.set(G * (1 - 0.6 * mid) * (1 - 0.3 * high) * (1 - 0.55 * smooth(0.75, 1, low)) * (1 - 0.85 * graze * smooth(0.6, 1, low)),
            G * (1 - 0.3 * high) * (1 - 0.8 * graze * smooth(0.6, 1, low)), G * (1 - 0.7 * graze * smooth(0.7, 1, low)));
        const mk = 0.085 * Math.pow(Math.min(sg.uSgMoon.value.w * 1400, 1.5), 0.6) * sg.uSgDome.value;
        u.uMoonC.value.set(0.82 * mk, 0.90 * mk, 1.06 * mk);
        // White tops, blue shade: the open sky lights a cloud from above, land and horizon from below. Under a
        // deck both go grey; a low Sun turns the shade violet and rose.
        // (By day a deck is no lid but a lamp: pearl where it is thin, blue-violet in its bellies, and open at the horizon.)
        const hi = smooth(8, 17, sunAlt), o = Math.max(low, 0.7 * mid), D = 0.95 * day * G, A = 1 + (0.72 + 0.20 * hi) * smooth(0.6, 1, o), T = tw * G;
        const grey = smooth(0.55, 1, o), gold = 1 - smooth(3, 16, sunAlt), wetK = smooth(0, 3, num(sample.rainMmH) + num(sample.snowCmH));
        const dark = (1 - 0.42 * wetK) * (1 - 10 * heaps.anvil), of = (noon, late) => mix(mix(noon, late, gold), 0, grey) * D;
        u.uAmb.value.set(of(0.42, 0.36) + (0.60 + 0.20 * hi) * A * grey * D + 0.088 * T, of(0.62, 0.39) + (0.71 + 0.17 * hi) * A * grey * D + 0.128 * T, of(1.08, 0.80) + (0.86 + 0.14 * hi) * A * grey * D + mix(0.255, 0.180, o) * T)
            .multiplyScalar(dark).add(w.set(0.0058 * night + 0.012 * F, 0.0074 * night + 0.016 * F, 0.0122 * night + 0.036 * F));
        u.uAmbLo.value.set(of(0.26, 0.250) + (0.52 + 0.10 * hi) * A * grey * D + (0.116 - 0.04 * grey) * T, of(0.38, 0.190) + 0.68 * A * grey * D + 0.084 * T, of(0.86, 0.420) + 0.96 * A * grey * D + 0.165 * T)
            .multiplyScalar((1 - 0.80 * grey) * dark).add(w.set(0.0030 * night + 0.006 * F, 0.0040 * night + 0.008 * F, 0.0070 * night + 0.020 * F));
        u.uHazeC.value.set(mix(0.85, 0.95, o) * D + 0.10 * tw * G + 0.004 * night + 0.05 * F, mix(1.02, 1.0, o) * D + 0.14 * tw * G + 0.005 * night + 0.035 * F,
            mix(1.24, 1.08, o) * D + 0.24 * tw * G + 0.008 * night + 0.05 * F, smooth(0.3, 0.95, o));
        // (The far clouds come with the high Sun and are gone before it is low: those hours have skies of their own.)
        const fk = 2.5 * u.uSunK.value.x;
        u.uFar.value.set(1.05 * fk, 0.94 * fk, 0.74 * fk, farK > 0 ? hi : 0);      // (the map may still hold another weather's)
        u.uRoll.value = weigh(sample, moods).overcast * day * G;
        u.uSeam.value = 0.42 * hi * grey * (1 - 0.6 * wetK) * (1 - smooth(0.2, 1.2, fogNow));
        // No star comes through a heap or a deck, and few through a full sheet at middle height: a sheet's opacity is made
        // for the day, and to a point of light it is NIGHT_DEPTH times as deep. Bright planets still glimmer through thin ice.
        u.uCap.value = mix(NIGHT_DEPTH, 1, smooth(-12, -6, sunAlt));
        // Falling drops catch the sky by day and the street lights by night.
        const L = 0.02 + 0.16 * smooth(1, 40, sg.uSgLpZen.value) + mk;
        // Ice before the Sun; and in a winter's sky a cloud is steel, not cream.
        // (High cloud is ice in any weather: a fainter ring, by night round the Moon.)
        const veiled = 0.8 * smooth(0.3, 0.7, high) * (1 - smooth(0.1, 0.45, low)) * (1 - smooth(0.2, 0.6, mid)), L4 = u.uHaloL.value, moonlit = sunAlt < -5;
        if (moonlit) L4.set(u.uMoonL.value.x, u.uMoonL.value.y, u.uMoonL.value.z, 1.6 * mk);
        else L4.set(u.uSunL.value.x, u.uSunL.value.y, u.uSunL.value.z, 0.6);
        const up = Math.asin(clamp(L4.z, -1, 1)) * 57.2958;
        u.uHalo.value = Math.max(frost.ice * (1 - smooth(48, 60, up)), veiled * (1 - smooth(62, 80, up))) * smooth(-1.5, 3, up) * (moonlit ? smooth(0.02, 0.06, mk) * smooth(-5, -9, sunAlt) : 1 - obsc);
        u.uCold.value = Math.max(smooth(0.01, 0.08, num(sample.snowDepthM)), smooth(0, 0.4, num(sample.snowCmH))) * smooth(1, -6, num(sample.tempC));
        const pale = 1.25 * u.uHazeC.value.y * e + 0.30 * L * night * e;
        flake.set(0.80 * pale, 0.96 * pale, 1.08 * pale, 0.35 + 0.65 * day);
        rain.col.set(0.60 * D + 0.10 * tw + 1.15 * L * night, 0.68 * D + 0.13 * tw + 0.98 * L * night, 0.80 * D + 0.18 * tw + 0.80 * L * night).multiplyScalar(0.28 * e);
    }

    const at = { lat: 0, lon: 0 }, m4 = new THREE.Matrix4(), E = new THREE.Vector3(), N = new THREE.Vector3(), U = new THREE.Vector3();
    const local = (v, out) => out.set(v.dot(E), v.dot(N), v.dot(U));
    function apply(snap) {
        const o = snap?.observer;
        if (!o) return;
        E.fromArray(o.eastS); N.fromArray(o.northS); U.fromArray(o.upS);
        m4.makeBasis(E, N, U);
        for (const m of [dome, fall]) { m.matrix.copy(m4); m.matrixWorldNeedsUpdate = true; }
        rain.setAxes(m4);
        storm?.setAxes(m4);
        sunAlt = num(o.sunAltDeg, -90);
        const here = num(o.latDeg) + num(o.lonDeg) * 1.7;
        at.lat = num(o.latDeg); at.lon = num(o.lonDeg);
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
            const t = shellKm(d.z, v.w), a = smooth(v.x - v.y, v.x + v.y, fieldAt(cpu, l, d.x * t, d.y * t)) * v.z * HIDES[l];
            clear *= 1 - a;
        }
        return 1 - clear;
    }

    /** Another place and hour, another part of the noise. */
    function seed(h) {
        fitted = NaN;
        for (let k = 0; k < 6; k++) {
            const a = Math.sin(h * 12.9898 + sky.region * 78.233 + k * 37.719) * 43758.5453;
            tapO[k].set(a, a * 7.31);
            wrap(tapO[k]);
        }
        far.o.set(0, 0, 0);
        farSeed = Math.floor(hash(h, Math.round(sky.region * 100)) * 1e5);
    }

    const regionOf = () => Math.round((place - REGION[1]) / REGION[0]) * REGION[0] + REGION[1];
    /** Which hour's clouds these are, and which region's; whether the clock was moved by hand since, and when (s); so far (km) they stayed behind the wind meanwhile. */
    const sky = { hour: NaN, region: NaN, byHand: false, at: -9, x: 0, y: 0, short: 0 };
    /** The wind has carried them so far (km, by the wind near the ground); `limit`: no layer farther than so many of its heights. */
    function carry(run, wx, wy, limit = Infinity) {
        for (let k = 0; k < 6; k++) {
            const l = k >> 1, most = limit * HEIGHT[l], way = clamp(run * ALOFT[l] * (k & 1 ? 1.12 : 1), -most, most), km = l ? way : way * heaps.wide, O = tapO[k], q = k * 4;
            O.x -= (tapM[q] * wx + tapM[q + 2] * wy) * km; O.y -= (tapM[q + 1] * wx + tapM[q + 3] * wy) * km;
            wrap(O);
            if (!k) { far.o.x += wx * way; far.o.y += wy * way; drifted.set(wx * way, wy * way); }
        }
    }
    /** Are these no longer the clouds of this moment: another hour's, or left behind by the wind? */
    const astray = () => sky.hour !== Math.floor(nowMs / HOUR) || sky.short > 0.1;
    /** The clouds of this moment (HOUR), wherever they were. */
    function settle(wx, wy, ms) {
        sky.hour = Math.floor(nowMs / HOUR); sky.region = regionOf(); sky.byHand = false; sky.short = 0;
        const ago = nowMs - sky.hour * HOUR - HELD;
        seed(sky.hour);
        // (Where the Sun stood then: the tallest of the far clouds are put to one side of it.)
        const p = at.lat * Math.PI / 180, sinD = key.z * Math.sin(p) + key.y * Math.cos(p), east = key.x, up = key.z * Math.cos(p) - key.y * Math.sin(p), turn = -ago / HOUR * Math.PI / 12, x = east * Math.cos(turn) - up * Math.sin(turn), v = east * Math.sin(turn) + up * Math.cos(turn);
        farOf.at = Math.atan2(x, sinD * Math.cos(p) - v * Math.sin(p));
        shape();
        carry(ago / 1e6 * ms, wx, wy);
        scape.hold(drifted.x, drifted.y);
        // (How much they hide is fitted to where they are now.)
        fitted = NaN;
        shape();
    }

    /** The bow follows the Sun's coming and going behind the clouds within a few seconds. */
    function bend(dt, veiled, anew) {
        const b = rain.bow, moonlit = sunAlt < -8, m = u.uMoonL.value, L = moonlit ? m : u.uSunL.value;
        const want = moonlit ? (m.z > 0 ? bowAt(sample, 9, veilAt(m)) : 0) : bowAt(sample, sunAlt, veiled);
        b.k = anew || !Number.isFinite(lastMs) || reducedMotion ? want : b.k + (want - b.k) * (1 - Math.exp(-dt / 1.6));
        if (b.k < 0.004) { b.k = 0; return; }
        b.dir.copy(L).negate();
        // In what light the air has left of the Sun's (weather.glsl.js sunOn): white by day, red and gold when it stands low.
        const k = (4.6 + 3.4 * (1 - smooth(7, 22, sunAlt))) / (Math.max(sunAlt, 0) + 1.5), l = u.uDisplay.value * 0.72;
        if (moonlit) b.col.set(0.92, 1, 1.08, 0).multiplyScalar(0.036 * Math.min(sg.uSgMoon.value.w * 1400, 1.2)).setW(0.8);
        else b.col.set(l, l * Math.exp(-0.5 * k), l * Math.exp(-1.25 * k), 0.55 * smooth(0.6, 0.15, num(sample.rainMmH) || 9));      // (the finest drizzle has a white one)
        u.uBow.value.set(b.dir.x, b.dir.y, b.dir.z, 0);
        u.uBowC.value.copy(b.col);
        u.uBowGo.value = b.go = (place * 1.7 + rain.time * 0.05) % 6.2831853;
    }

    /** Rings on the ground and sheets far off need the surroundings' own pass (render/air.js). */
    const wets = () => tier !== 'low' && (rc.mood?.k ?? 0) > 0.02 && rc.mood.opaque;
    rc.billows = scape.billows;
    const OFF = Object.freeze({ on: false, fast: false, moon: false }), DRY = Object.freeze({ rate: 0, x: 0, y: 0, shown: 0, snows: false }), wind = { ...DRY };
    const wrap = (v) => { v.x -= Math.floor(v.x); v.y -= Math.floor(v.y); if (v.z !== undefined) v.z -= Math.floor(v.z); };
    function update(fi) {
        u.uFog.value = skyFog();
        blend = clamp(num(fi?.skyBlend), 0, 1);
        const on = !!sample && !!noise && layerOn && !away && blend > 0.01;
        // All meshes come with the first weather and hide through their materials: three uploads a mesh the
        // first time it is visible, which would be a hitch in the middle of a time-lapse.
        if (dome.visible !== on) { turns++; rc.invalidate?.(); }          // (the light probe is drawn before this: it sees that in the next frame)
        dome.visible = fall.visible = rain.plain.visible = on;
        const lows = u.uLay.value[0].z > 0, offing = farK > 0 && u.uFar.value.w > 0;
        cloudMat.visible = veil > 0.002 || offing || u.uTrailK.value.z > 0 || u.uHalo.value > 0 || rain.bow.k > 0;
        cloudMat.depthTest = fallMat.depthTest = rain.plain.material.depthTest = !!rc.covered;
        const cam = fi?.camera || rc.camera;
        let n = on && blend > 0.5 && cam.fov > 12 ? flakes() : 0;         // (a telescope would only show their blur)
        const dust = f.uDust.value = !n && on && cam.fov > 12 && !reducedMotion && frost.dust > 0.02 && sunAlt > 0 ? frost.dust * smooth(0, 3, sunAlt) * (1 - 0.9 * veilAt(u.uSunL.value, true)) : 0;      // (ice crystals ask for no frames of their own)
        if (dust) n = FLAKES[tier] >> 2;
        const wetK = on && cam.fov > 12 && !reducedMotion ? num(sample.rainMmH) : 0, own = wetK > 0 && wets();
        fallMat.visible = n > 0 && !(rc.rains === true && !dust);
        storm?.update(on && blend > 0.9 && cam.fov > 12 ? sample : null, at, fi);
        if (!on) { lastMs = NaN; landed = rain.k = rain.bow.k = 0; rain.update(DRY); scape.update(0, OFF); return; }
        // (Not fi.dtMs: the loop may skip ticks between the frames it draws.)
        nowMs = fi.tMs;
        const now = num(fi.timeS), gone = now - lastS, dt = clamp(gone, 0, 0.06);
        lastS = now;
        rain.step(now);
        landed = own ? Math.min(1, landed + dt / 0.6) : 0;             // (it sets in: not all of it in the frame that ends the way down)
        rain.k = own ? (0.30 + 0.70 * smooth(0, 7, wetK)) * smooth(0, 1, Math.max(landed, 0.02)) : 0;
        if (shown < 1 && ((!lows && !offing) || scape.shown || !rc.renderer?.setRenderTarget)) { shown = Math.min(1, shown + dt / 2); rc.invalidate?.(); }
        u.uFade.value = blend * smooth(0, 1, shown);
        u.uDisplay.value = skyViewExposure(sunAlt, blend, obsc);
        u.uDip.value = rc.dip ?? 0;                          // (ground.js)
        // The real wind carries the clouds as simulated time runs; running fast or drawn by hand, they go no faster than the eye can follow (a map shown
        // tens of kilometres beside its place is nothing but streaks). After a jump they are those of the moment one lands in; and so they are when the
        // hand that drew the clock has rested a moment.
        const a = num(sample.windDeg) * Math.PI / 180, wx = -Math.sin(a), wy = -Math.cos(a), ms = num(sample.windMs), rate = Math.abs(num(fi.simRate));
        const hand = rate <= 1 && (rate ? Math.abs(fi.tMs - lastMs) > 2000 + 4000 * Math.max(gone, 0.02) : fi.tMs !== lastMs), drawn = sky.byHand && now - sky.at < 0.4;
        if (!Number.isFinite(lastMs)) { settle(wx, wy, ms); scape.restart(); }
        // (The day's real wind arrives when the first clouds stand already: from one frame to the next no wind turns like that by itself.)
        else if (rate <= 1 && Math.hypot(wx * ms - sky.x, wy * ms - sky.y) > 0.005 + Math.abs(fi.tMs - lastMs) * 1e-5) { settle(wx, wy, ms); scape.cut(); }
        else if (sky.region !== regionOf() || (sky.byHand && !hand && !drawn && astray())) { settle(wx, wy, ms); scape.cut(); }
        else if (fi.tMs !== lastMs) {
            // (A jump is one step by itself: in the middle of a hand's way every frame would have another sky.)
            const run = (fi.tMs - lastMs) / 1e6 * ms, jump = rate <= 1 && !drawn && (Math.abs(fi.tMs - lastMs) > 6e5 || Math.abs(run) * ALOFT[0] > 0.6);
            if (jump) { settle(wx, wy, ms); scape.cut(); }
            else { carry(run, wx, wy, rate > 1 ? 0.45 * Math.max(dt, 0.004) : hand && drawn ? 0.12 * Math.max(dt, 0.004) : Infinity); scape.drift(drifted.x, drifted.y); sky.short += Math.abs(run) * ALOFT[0] - drifted.length(); }
            if (hand) { sky.byHand = true; sky.at = now; }
        }
        sky.x = wx * ms; sky.y = wy * ms;
        if (sky.byHand && astray()) rc.invalidate?.();       // (a frame to see that it rests)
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
        bend(dt, sv, Math.abs(fi.tMs - lastMs) > 6e4);
        u.uRayC.value.set(1.35 * sk, 1.35 * sk * Math.exp(-0.62 * air), 1.35 * sk * Math.exp(-1.6 * air), 0.55 * smooth(0.08, 0.3, cover[0]) * (1 - smooth(0.88, 1, cover[0])) * (0.35 + 0.65 * sv) * smooth(-2, 3, sunAlt) * (1 - 0.45 * smooth(25, 60, sunAlt)));
        scape.update(dt, { on: lows || offing, fast: rate > 90 || drawn, moon: byMoon });
        lastMs = fi.tMs;
        wind.rate = wetK; wind.x = wx * ms; wind.y = wy * ms; wind.shown = smooth(0.5, 1, blend); wind.snows = n > 0 && !dust;
        rain.update(wind);
        if (!n) return;
        const gm = rc.mood;
        f.uSnowV.value.set(wx * ms * 0.75, wy * ms * 0.75, -1.05).multiplyScalar(dust > 0 ? 0.05 : 1);
        f.uFlakeM.value = flakeOf(num(sample.tempC));
        // (By night they are as pale as the snow that lies there.)
        const lit = gm?.k > 0 ? 1.1 * gm.miss.value.y * gm.k * gm.display.value * gm.night.value : 0;
        f.uFlake.value.copy(flake);
        if (lit > flake.y) f.uFlake.value.set(0.96 * lit, lit, 1.12 * lit, 0.8);
        f.uMap.value = gm?.ground?.value ?? null;
        if (gm?.eye) f.uEye.value.copy(gm.eye);
        f.uMapM.value.set(gm?.k > 0.5 && f.uMap.value ? gm.map.value.x : 0, gm?.eyeM ?? 1.7, gm?.night?.value ?? 0);
        fallGeo.instanceCount = n;
        rc.renderer.getDrawingBufferSize(f.uRes.value);
        f.uPx.value = rc.renderer.getPixelRatio();
        f.uPxPerRad.value = f.uRes.value.y / (2 * Math.tan(cam.fov * Math.PI / 360));
    }

    const offRestore = rc.onContextRestored?.(() => scape.restore()), offLost = rc.onContextLost?.(() => scape.release());
    return {
        object3d: group, apply, update, setWeather,
        setLayers(l) { if (l) layerOn = l.weather !== false; },
        setQuality(c) {
            tier = FLAKES[c?.name] ? c.name : 'medium';
            rain.setQuality(tier);
            scape.setQuality(tier);
        },
        setHost(id) { away = id !== 'earth'; },
        /** The clouds' material, which the light probe draws too. */
        domeMaterial: cloudMat,
        /** True while rain or snow falls and may move (it needs frames of its own, 30 a second; rain has more: app/loop.js). */
        get animating() { return fall.visible && rain.falls; },
        /** 0…1: how much of the sky the clouds hide on average. */
        get veil() { return sample && layerOn && !away ? veil : 0; },
        /** True under a closed deck: no star comes through it. */
        get shut() { return dome.visible && cover[0] > 0.985; },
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
        get serial() { return scape.serial + (Math.round(rain.bow.k * 6) + 8 * turns) * 4096; },
        dispose() {
            sample = null;
            offRestore?.(); offLost?.();
            rain.dispose();
            scape.dispose();
            dome.geometry.dispose(); quad.dispose(); fallGeo.dispose();
            cloudMat.dispose(); fallMat.dispose(); u.uNoise.value?.dispose();
        },
    };
}
