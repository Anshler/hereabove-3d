/**
 * The ground of other worlds (pure): what kind it is where one stands, its craters, its stones and their shapes, the hills about it.
 * render/world-ground.js makes the picture of it; everything here follows from the place alone, so that it is the same ground whenever one comes back.
 *
 * Known: the laws by which sizes go, the landing sites' rocks and what stands round them. Made up: where each single stone and crater lies.
 *  - Craters: each size covers the same share of the ground (cumulative slope −2, the equilibrium of old surfaces: Hartmann 1984, Xiao & Werner 2015); a fresh one
 *    is a fifth as deep as wide with a rim of 0.036 (Pike 1977), an old one a tenth of that.
 *  - Stones: on the Moon the power law of the Surveyor pictures (Shoemaker & Morris 1970, N ~ D^-2.1); on Mars the exponential law Golombek & Rapp (1997) found at the
 *    Viking sites, with each site's own share of ground under rock (Golombek et al. 2003, 2012, 2021).
 *  - What stands round the landing sites of Mars: bearings, distances and heights from the rovers' own maps (Golombek et al. 1997: Twin Peaks; Grotzinger et al. 2012: Mount
 *    Sharp and the rim of Gale; Mangold et al. 2021: Jezero's delta, Kodiak and the rim).
 *
 * Local metres: x east, y north, z up from the ground at one's feet.
 *
 * @module geo/world-land
 */
export const EYE_M = 1.7;
/** As far as the ground is made (m). */
export const REACH_M = 42000;

/**
 * The ground is kept in a map that goes round one as the picture does: u the direction (turns, from east through north), v the distance,
 * half by the angle under which one looks down at it, half by its logarithm, so that near and far are as fine as they are seen.
 */
export const LAY = Object.freeze({ near: 0.46 / (Math.PI / 2), far: 0.54 / Math.log(1 + REACH_M / 14), b: 14 });
export const layV = (r) => LAY.near * Math.atan(r / EYE_M) + LAY.far * Math.log(1 + r / LAY.b);
export function layR(v) {
    let lo = 0, hi = Math.log(1 + REACH_M * 1.5);
    for (let i = 0; i < 48; i++) { const m = (lo + hi) / 2; if (layV(Math.exp(m) - 1) < v) lo = m; else hi = m; }
    return Math.exp((lo + hi) / 2) - 1;
}

/** mulberry32. */
export function dice(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = Math.imul(s ^ (s >>> 15), s | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
/** A number of its own for a place, to a tenth of a degree. */
export function placeSeed(id, latDeg, lonDeg) {
    let h = 2166136261;
    for (const c of `${id}:${Math.round(latDeg * 10)}:${Math.round(lonDeg * 10)}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return (h ^ (h >>> 13)) >>> 0;
}

/**
 * `radiusKm`; `craters`: the share of ground each doubling of size takes, the smallest and largest (m), how fresh; `stones`: see stonesOf; `shape`: see stoneMesh;
 * `hills`: how many, how near and far (km), how high (m), how wide for their height; `rough`: how uneven the ground is.
 */
const MOON = { radiusKm: 1737.4, craters: { share: 0.050, min: 0.09, max: 420, fresh: 0.30 }, stones: { law: 'power', n: 0.0016, slope: 2.1, max: 3.2 }, shape: { planes: 13, edge: 18, rough: 0.075, flat: 0.74 }, hills: { n: 7, near: 6, far: 21, low: 250, high: 1350, wide: 3.3 }, rough: 1 };
const MERCURY = { radiusKm: 2439.7, craters: { share: 0.072, min: 0.09, max: 560, fresh: 0.42 }, stones: { law: 'power', n: 0.0021, slope: 2.15, max: 3.6 }, shape: { planes: 10, edge: 34, rough: 0.060, flat: 0.68 }, hills: { n: 5, near: 7, far: 24, low: 250, high: 1100, wide: 3.4 }, scarp: true, rough: 1.25 };
const VENUS = { radiusKm: 6051.8, craters: null, stones: { law: 'rock', k: 0.022, max: 0.45 }, shape: { planes: 8, edge: 30, rough: 0.05, flat: 0.30 }, hills: { n: 3, near: 2.2, far: 5, low: 40, high: 130, wide: 9 }, rough: 0.7 };
/** Mars: `slabs`, `ripples`: how much bare bedrock and drifted sand there is; `dark`: how dark that sand. */
const MARS = { radiusKm: 3389.5, craters: { share: 0.0055, min: 0.8, max: 260, fresh: 0.12 }, stones: { law: 'rock', k: 0.06, max: 1.6 }, shape: { planes: 12, edge: 20, rough: 0.07, flat: 0.64 }, hills: { n: 4, near: 7, far: 26, low: 90, high: 620, wide: 5 }, rough: 0.8, slabs: 0.25, ripples: 0.5, dark: 0.35 };
/** The ground of the giants is cloud (render/world-clouds.js). */
export const LANDS = Object.freeze({ moon: MOON, mercury: MERCURY, venus: VENUS, mars: MARS });

/**
 * What stands round a landing site. `hills`: [bearing from north, distance (km), height (m), width along the bearing and across it (km), how steep and layered 0…1];
 * `rims`: crater walls [bearing and distance (km) of the crater's middle, its radius (km), the wall's height (m) and width (km)].
 */
const SITES = {
    jezero: { stones: { law: 'rock', k: 0.065, max: 1.1 }, slabs: 0.40, ripples: 0.45, dark: 0.30,
        hills: [[300, 2.5, 46, 0.5, 2.3, 0.9], [322, 3.1, 55, 0.7, 1.7, 0.9], [247, 2.3, 42, 0.12, 0.2, 1.0], [283, 15.5, 560, 3.0, 5.0, 0.3], [262, 17, 620, 3.5, 4.5, 0.3]], rims: [[86, 7.5, 24.5, 520, 3.2]] },
    gale: { stones: { law: 'rock', k: 0.07, max: 0.9 }, slabs: 0.45, ripples: 0.40, dark: 0.75,
        hills: [[140, 37, 5350, 17, 21, 0.75], [150, 17, 900, 6, 13, 0.9], [122, 15, 560, 5, 8, 0.9], [168, 12, 260, 3, 6, 0.9]], rims: [[161, 47, 78, 1900, 6]] },
    elysium: { stones: { law: 'rock', k: 0.018, max: 0.6 }, slabs: 0, ripples: 0.15, dark: 0.1, hills: [], rims: [[200, 0.6, 0.42, 9, 0.12]], craters: 0.011 },
    utopia: { stones: { law: 'rock', k: 0.045, max: 0.8 }, slabs: 0.10, ripples: 0.60, dark: 0.15, hills: [[20, 6, 65, 0.7, 0.8, 0.1], [342, 9, 90, 1.0, 1.1, 0.1]], rims: [] },
    chryse: { stones: { law: 'rock', k: 0.085, max: 1.9 }, slabs: 0.22, ripples: 0.75, dark: 0.15, hills: [], rims: [[75, 2.6, 1.7, 42, 0.35], [290, 4.2, 2.1, 60, 0.5]] },
    ares: { stones: { law: 'rock', k: 0.17, max: 1.5 }, slabs: 0.05, ripples: 0.45, dark: 0.15, hills: [[251, 0.86, 33, 0.10, 0.17, 0.35], [238, 1.02, 36, 0.11, 0.20, 0.35]], rims: [[172, 3.0, 0.75, 52, 0.22]] },
    meridiani: { stones: { law: 'rock', k: 0.006, max: 0.25 }, slabs: 0.50, ripples: 0.95, dark: 0.85, hills: [], rims: [[115, 0.95, 0.37, 6, 0.06]], craters: 0.003, rough: 0.35, berries: true },
};

/**
 * The land at a place.
 * @param {string} id @param {number} latDeg @param {number} lonDeg @param {string|null} [site] a landing site's id (astro/mars-clock.js marsSiteNear)
 */
export function landAt(id, latDeg, lonDeg, site = null) {
    const own = id === 'mars' && site ? SITES[site] : null, base = LANDS[id], seed = placeSeed(id, latDeg, lonDeg), rand = dice(seed ^ 0x51ed), L = { ...base, ...own, id, seed };
    if (own?.craters) L.craters = { ...base.craters, share: own.craters };
    /** @type {{x:number, y:number, a:number, b:number, turn:number, h:number, layered:number, ring:number}[]} */
    const far = [];
    const add = (az, km, h, along, across, layered) => { const t = (90 - az) * Math.PI / 180; far.push({ x: Math.cos(t) * km * 1000, y: Math.sin(t) * km * 1000, a: along * 1000, b: across * 1000, turn: t, h, layered, ring: 0 }); };
    if (own) {
        for (const p of own.hills) add(...p);
        for (const [az, km, r, h, w] of own.rims) { const t = (90 - az) * Math.PI / 180; far.push({ x: Math.cos(t) * km * 1000, y: Math.sin(t) * km * 1000, a: w * 1000, b: w * 1000, turn: 0, h, layered: 0.2, ring: r * 1000 }); }
    } else {
        // A few of them, in groups, and open ground between: nowhere a wall all round.
        const { n, near, far: out, low, high, wide } = base.hills;
        let az = rand() * 360;
        for (let i = 0; i < n; i++) {
            az += i % 3 ? 14 + 24 * rand() : 70 + 70 * rand();
            const d = near + (out - near) * rand() ** 0.8, h = (low + (high - low) * rand() ** 1.5) * (0.45 + 0.55 * d / out), w = h * wide * (0.8 + 0.5 * rand()) / 1000;
            add(az, d, h, w, w * (1 + 1.3 * rand()), id === 'mars' ? 0.3 + 0.5 * rand() : 0);
        }
        if (base.scarp) { const r = 60 + 60 * rand(), t = rand() * 2 * Math.PI; far.push({ x: Math.cos(t) * (r + 9) * 1000, y: Math.sin(t) * (r + 9) * 1000, a: 900, b: 900, turn: 0, h: 420, layered: 0, ring: r * 1000 }); }
    }
    L.far = far.slice(0, FAR_MOST);
    L.wind = rand() * Math.PI * 2;
    return L;
}
/** So many hills and crater walls the shader has room for. */
export const FAR_MOST = 9;

/** How high a hill stands over a spot, without its roughness (the shader's farOf). */
export function farHeight(f, x, y) {
    const dx = x - f.x, dy = y - f.y;
    let q;
    if (f.ring) q = (Math.hypot(dx, dy) - f.ring) / f.a;
    else { const c = Math.cos(f.turn), s = Math.sin(f.turn); q = Math.hypot((dx * c + dy * s) / f.a, (dy * c - dx * s) / f.b); }
    const k = Math.max(0, 1 - q * q * 0.42);
    return f.h * k * k;
}

/** The skyline those make, degrees, for the labels and for what may be clicked: samples from north through east (worked out every two degrees, straight between). */
export function skylineOf(land, out) {
    const n = out.length, R = land.radiusKm * 1000, N = 180, at = new Float64Array(N + 1);
    for (let i = 0; i < N; i++) {
        const t = Math.PI / 2 - (i / N) * 2 * Math.PI, c = Math.cos(t), s = Math.sin(t);
        let most = -0.0015;
        for (let r = 300; r < REACH_M; r *= 1.13) {
            let h = 0;
            for (const f of land.far) h += farHeight(f, c * r, s * r);
            most = Math.max(most, (h * 0.93 - EYE_M - r * r / (2 * R)) / r);
        }
        at[i] = Math.max(0, Math.atan(most) * 180 / Math.PI);
    }
    at[N] = at[0];
    for (let i = 0; i < n; i++) { const x = i / n * N, k = Math.floor(x); out[i] = at[k] + (at[k + 1] - at[k]) * (x - k); }
    return out;
}

/** Numbers a crater takes in the list: x, y, radius (m), freshness 0…1, a number of its own. */
export const CRATER_N = 5;
/**
 * The craters one can make out, the large ones first. None holds the eye itself but very shallow ones, and none stands between it and the near ground with a wall.
 * @param {ReturnType<typeof landAt>} L @param {number} most
 */
export function cratersOf(L, most) { const g = craterSteps(L, most); let s; do s = g.next(); while (!s.done); return s.value; }
/** The same a size at a time. */
export function* craterSteps(L, most = 24000) {
    const c = L.craters, out = [];
    if (!c) return new Float32Array(0);
    const rand = dice(L.seed ^ 0xc4a7);
    for (let D = c.max; D > c.min && out.length < most * CRATER_N; D /= 2) {
        // Seen no farther off than some hundred times its width, and ever fewer on the way there; this share of that round is of this size.
        // (The smallest are soon raked over.)
        const R = Math.min(Math.max(110 * D, 7), 16000), n = c.share * Math.min(1, 0.35 + 0.35 * D) * (R * R) / (0.25 * 0.5 * D * D * Math.LN2 * 2);
        for (let i = 0; i < n && out.length < most * CRATER_N; i++) {
            const r = R * Math.sqrt(rand()), t = rand() * 2 * Math.PI, d = D * 2 ** -rand(), fresh = rand() < c.fresh * (D < 3 ? 0.35 + 0.2 * D : 1) ? 0.35 + 0.65 * rand() : 0.05 + 0.22 * rand(), id = rand() * 97;
            if (r < d * 0.95 + 0.8 || rand() < (r / R) ** 2) continue;
            out.push(r * Math.cos(t), r * Math.sin(t), d / 2, d > 120 ? fresh * 0.6 : fresh, id);
        }
        yield out.length;
    }
    return new Float32Array(out);
}

/** Widths the laws are tabled at: a twentieth of a doubling apart, from four millimetres up. */
const WIDTHS = Float64Array.from({ length: 220 }, (_, i) => 0.004 * 2 ** (i / 20));
const tables = new Map();
/** The law of a land's stones: how many wider than D metres lie on a square metre, by the widths above. */
function lawTable(law) {
    const key = `${law.law}${law.n ?? law.k}`;
    let t = tables.get(key);
    if (!t) {
        t = new Float64Array(WIDTHS.length);
        // Golombek & Rapp: the share of ground under stones wider than D is k·exp(−q·D); their number follows by parts.
        const q = 1.79 + 0.152 / (law.k ?? 1);
        for (let i = WIDTHS.length - 1, n = 0; i >= 0; i--) {
            const a = WIDTHS[i], b = a * 2 ** 0.05, m = (a + b) / 2;
            if (law.law !== 'power') n += law.k * (Math.exp(-q * a) - Math.exp(-q * b)) / (Math.PI / 4 * m * m);
            t[i] = law.law === 'power' ? law.n * a ** -law.slope : n;
        }
        tables.set(key, t);
    }
    return t;
}
export function stonesPerM2(law, D) {
    const t = lawTable(law), x = Math.min(WIDTHS.length - 1.001, Math.max(0, Math.log2(D / 0.004) * 20)), i = Math.floor(x);
    return t[i] * (t[i + 1] / t[i]) ** (x - i);
}
/** The other way round: the width that so many a square metre surpass. */
function widthAt(law, n) {
    const t = lawTable(law);
    let a = 0, b = t.length - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (t[m] > n) a = m; else b = m; }
    return WIDTHS[a] * 2 ** (0.05 * Math.min(1, Math.max(0, Math.log(t[a] / n) / Math.log(t[a] / t[b]))));
}

/** Numbers a stone takes: x, y, width (m), turn (rad), which shape (0…1), how deep it sits (of its height), its tone (−1…1), how far it leans; and after them how far off it is. */
export const STONE_N = 8;
/**
 * The stones about one: of each distance those wide enough to be seen there, about `most` of them at most. Yields now and then; returns the list, nearest first.
 * @param {ReturnType<typeof landAt>} L @param {number} most
 */
export function* stoneSteps(L, most) {
    const rand = dice(L.seed ^ 0x570e), law = L.stones, list = [], top = law.max;
    const width = (r, least) => Math.max(0.007, least * r), ring = (r0, r1, d0) => Math.PI * (r1 * r1 - r0 * r0) * Math.max(0, stonesPerM2(law, d0) - stonesPerM2(law, top));
    // How wide (in radians) the smallest may be that there is room for.
    let least = 0.0011;
    for (; least < 0.1; least *= 1.1) { let n = 0; for (let r = 1.05; r < 900; r *= 1.16) n += 0.68 * ring(r, r * 1.16, width(r, least)); if (n < most) break; }
    for (let r0 = 1.05; r0 < 900; r0 *= 1.16) {
        const r1 = r0 * 1.16, d0 = width(r0, least);
        if (d0 >= top) break;
        const n = Math.floor(ring(r0, r1, d0) + rand()), N = stonesPerM2(law, d0), few = stonesPerM2(law, top);
        for (let i = 0; i < n; i++) {
            const r = Math.sqrt(r0 * r0 + rand() * (r1 * r1 - r0 * r0)), t = rand() * 2 * Math.PI, x = r * Math.cos(t), y = r * Math.sin(t);
            // They lie in swarms.
            const swarm = 0.5 + 0.5 * Math.sin(x / 7.3 + 2.1 * Math.sin(y / 11.7) + L.seed % 7) * Math.cos(y / 5.9 + 1.7 * Math.sin(x / 9.1));
            if (rand() > 0.25 + 0.95 * swarm) continue;
            const D = Math.min(top, widthAt(law, few + (N - few) * (1 - rand())));
            // Nothing large right before one's feet or in one's face.
            if (r < 1.0 + D * 1.6 || (D > 0.5 && r < 6 * D)) continue;
            list.push([x, y, D, rand() * 2 * Math.PI, rand(), 0.16 + 0.42 * rand() ** 1.5, rand() * 2 - 1, (rand() - 0.5) * 0.5, r]);
        }
        yield list.length;
    }
    L.least = least;
    if (L.berries) {
        // Meridiani's hematite spherules ("blueberries"), some millimetres wide, by the hundred (Squyres et al. 2004).
        for (let i = 0; i < 2600; i++) { const r = 1.1 + 3.4 * rand() ** 0.8, t = rand() * 2 * Math.PI; list.push([r * Math.cos(t), r * Math.sin(t), 0.005 + 0.004 * rand(), 0, rand(), 0.25, -1, 0, r]); }
    }
    // (Ring by ring they came nearly in order.)
    return list.sort((a, b) => a[STONE_N] - b[STONE_N]);
}

const balls = [];
/** A ball of triangles: `level` times cut in four, made once. @returns {{at:Float64Array, index:number[]}} unit vectors */
export function ball(level) { return balls[level] ??= cutBall(level); }
function cutBall(level) {
    const g = (1 + Math.sqrt(5)) / 2, at = [-1, g, 0, 1, g, 0, -1, -g, 0, 1, -g, 0, 0, -1, g, 0, 1, g, 0, -1, -g, 0, 1, -g, g, 0, -1, g, 0, 1, -g, 0, -1, -g, 0, 1];
    let index = [0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1];
    for (let i = 0; i < level; i++) {
        const mid = new Map(), next = [];
        const half = (a, b) => {
            const key = a < b ? a * 1e6 + b : b * 1e6 + a;
            let m = mid.get(key);
            if (m === undefined) { m = at.length / 3; at.push(at[3 * a] + at[3 * b], at[3 * a + 1] + at[3 * b + 1], at[3 * a + 2] + at[3 * b + 2]); mid.set(key, m); const l = Math.hypot(at[3 * m], at[3 * m + 1], at[3 * m + 2]); for (let c = 0; c < 3; c++) at[3 * m + c] *= Math.sqrt(1 + g * g) / l; }
            return m;
        };
        for (let t = 0; t < index.length; t += 3) { const [a, b, c] = index.slice(t, t + 3), p = half(a, b), q = half(b, c), r = half(c, a); next.push(a, p, r, b, q, p, c, r, q, p, q, r); }
        index = next;
    }
    const unit = Float64Array.from(at);
    for (let i = 0; i < unit.length; i += 3) { const l = Math.hypot(unit[i], unit[i + 1], unit[i + 2]); for (let c = 0; c < 3; c++) unit[i + c] /= l; }
    return { at: unit, index };
}

/** Smooth noise in space, −1…1, for the stones' skin. */
function grain(x, y, z, seed) {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), f = (t) => t * t * (3 - 2 * t), u = f(x - X), v = f(y - Y), w = f(z - Z);
    const at = (i, j, k) => { let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k, 2147483629) ^ seed; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1; };
    const l = (a, b, t) => a + (b - a) * t;
    return l(l(l(at(X, Y, Z), at(X + 1, Y, Z), u), l(at(X, Y + 1, Z), at(X + 1, Y + 1, Z), u), v), l(l(at(X, Y, Z + 1), at(X + 1, Y, Z + 1), u), l(at(X, Y + 1, Z + 1), at(X + 1, Y + 1, Z + 1), u), v), w);
}

/**
 * A stone: a block broken along `planes` faces, its edges worn the rounder the smaller `edge` is, `flat` as high as wide, `rough` its skin. About 1 wide, its middle at 0.
 * @param {{planes:number, edge:number, rough:number, flat:number}} shape @param {number} seed @param {number} level how finely cut (20·4^level triangles)
 * @returns {{position:Float32Array, normal:Float32Array, index:Uint16Array|Uint32Array}}
 */
export function stoneMesh(shape, seed, level) {
    const rand = dice(seed), { at, index } = ball(level), n = at.length / 3, faces = [], long = 0.72 + 0.28 * rand(), high = shape.flat * (0.75 + 0.5 * rand());
    for (let i = 0; i < shape.planes; i++) {
        const z = rand() * 2 - 1, t = rand() * 2 * Math.PI, s = Math.sqrt(1 - z * z);
        faces.push([s * Math.cos(t), s * Math.sin(t), z, 0.62 + 0.38 * rand()]);
    }
    const position = new Float32Array(3 * n), normal = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) {
        const x = at[3 * i], y = at[3 * i + 1], z = at[3 * i + 2];
        let sum = 1.0 ** shape.edge * 0.35;
        for (const f of faces) { const c = x * f[0] + y * f[1] + z * f[2]; if (c > 0) sum += (c / f[3]) ** shape.edge; }
        let r = 0.5 * sum ** (-1 / shape.edge);
        r *= 1 + shape.rough * (1.3 * grain(3 * x, 3 * y, 3 * z, seed) + 0.8 * grain(7 * x, 7 * y, 7 * z, seed + 1) + (level > 2 ? 0.45 * grain(17 * x, 17 * y, 17 * z, seed + 2) : 0) + (level > 3 ? 0.25 * grain(37 * x, 37 * y, 37 * z, seed + 3) : 0));
        position[3 * i] = x * r;
        position[3 * i + 1] = y * r * long;
        position[3 * i + 2] = z * r * high;
    }
    for (let t = 0; t < index.length; t += 3) {
        const [a, b, c] = [3 * index[t], 3 * index[t + 1], 3 * index[t + 2]], P = position;
        const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        for (const k of [a, b, c]) { normal[k] += nx; normal[k + 1] += ny; normal[k + 2] += nz; }
    }
    for (let i = 0; i < 3 * n; i += 3) { const l = Math.hypot(normal[i], normal[i + 1], normal[i + 2]) || 1; for (let c = 0; c < 3; c++) normal[i + c] /= l; }
    return { position, normal, index: n > 65535 ? Uint32Array.from(index) : Uint16Array.from(index) };
}
