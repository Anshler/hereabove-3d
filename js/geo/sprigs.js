/**
 * What grows close by, leaf by leaf (geo/flora.js deals it out, render/flora.js draws it): a sprig is a twig with its leaves as real surfaces, a little mesh that is drawn
 * many thousand times. The shader turns, bends and tints every leaf its own way (shaders/leaf.glsl.js), so one mesh a kind is enough for trees no two of which are alike.
 *
 * All lengths are shares of the sprig's own; it grows along +y, its leaves look up +z. A corner has: `base` xyz where its leaf sits, w the leaf's number (what it is: SORT; under 0 a twig, −2 one of winter's);
 * `turn` which way the leaf points (round z from +y, then up), how it is rolled, how long it is; `position` where on the leaf the corner lies (along, across, out of its
 * plane: shares of its length). Of a twig: `base` and `turn` its two ends, `turn` w how thick, `position` which end, which side.
 * Pure.
 * @module geo/sprigs
 */
const { sin, cos, PI, min, max, abs, round, sqrt } = Math, TAU = 2 * PI, GOLD = 2.39996;

/** Four of each: at arm's length, across the pavement, across the street, down the street (half the leaves, each twice as large). */
export const LODS = 4;
/** Up to so many times its leaves' length off the first two are drawn: a leaf is some 30 and 13 pixels long there on a fine screen; the third up to so many metres. */
const SEEN = [72, 165], HALF_M = 34;
/** Whole part of a leaf's number: a leaf in the wind · a blade that bends from its foot · one that lies on the ground · blossom on a tree · a bud · a wild flower. */
export const SORT = Object.freeze({ leaf: 0, blade: 2, fallen: 4, flower: 6, bud: 8, wild: 10 });

function dice(seed) { let s = seed; return () => (s = (s * 48271) % 2147483647) / 2147483647; }

// ---- outlines -----------------------------------------------------------------------------------
/** [corners [along, across, out], triangles] of a leaf half as wide as `w` tells along its length. */
function blade(rows, w, { fold = 0.22, curl = 0.10 } = {}) {
    const v = [], t = [];
    let last = null;
    rows.forEach((u, i) => {
        const h = w(u), out = -curl * u * u;
        let now;
        if (h < 1e-4) { v.push([u, 0, out]); now = [v.length - 1]; } else if (fold) { v.push([u, -h, out + fold * h], [u, 0, out], [u, h, out + fold * h]); now = [v.length - 3, v.length - 2, v.length - 1]; } else { v.push([u, -h, out], [u, h, out]); now = [v.length - 2, v.length - 1]; }
        if (i) {
            const a = last, b = now;
            if (a.length === 1) for (let q = 0; q + 1 < b.length; q++) t.push(a[0], b[q + 1], b[q]);
            else if (b.length === 1) for (let q = 0; q + 1 < a.length; q++) t.push(a[q], a[q + 1], b[0]);
            else for (let q = 0; q + 1 < a.length; q++) t.push(a[q], a[q + 1], b[q], a[q + 1], b[q + 1], b[q]);
        }
        last = now;
    });
    return [v, t];
}
/** A leaf with its widest place at `peak`, `wide` by its length, in four finenesses. */
const oval = (wide, peak, tip = 1) => {
    const h = (u) => (u <= 0 || u >= 1 ? 0 : wide / 2 * (u < peak ? sqrt(1 - (1 - u / peak) ** 2) : (1 - ((u - peak) / (1 - peak)) ** 1.7) ** tip));
    // (Fewer corners cut its sides: it is drawn so much wider.)
    return [blade([0, peak * 0.14, peak * 0.42, peak * 0.8, peak + (1 - peak) * 0.26, peak + (1 - peak) * 0.54, peak + (1 - peak) * 0.79, 1], h), blade([0, peak * 0.75, 0.74, 1], (u) => h(u) * 1.06, { fold: 0 }), blade([0, peak, 1], (u) => h(u) * 1.22, { fold: 0 })];
};
/** A leaf whose lobes [which way, how long] spread from the end of its stalk at (`from`, 0), cut in to `notch` between them. */
function lobed(lobes, notch, from, slim) {
    const at = (a, r, out) => [from + cos(a) * r * (1 - from), sin(a) * r * (1 - from), out], fan = (edge) => { const v = [[from, 0, 0], ...edge], t = []; for (let i = 1; i + 1 < v.length; i++) t.push(0, i, i + 1); return [v, t]; };
    const edge = (list, shoulders) => list.flatMap(([a, r], i) => {
        const out = -0.07 * r, next = list[i + 1], between = next && [at((a + next[0]) / 2, notch * (r + next[1]) / 2, 0.02)];
        return [...(shoulders ? [at(a - slim, r * 0.68, 0.03), at(a, r, out), at(a + slim, r * 0.68, 0.03)] : [at(a, r, out)]), ...(between ?? [])];
    }), foot = (list) => [[0, 0, 0], ...list, [0, 0, 0]], main = lobes.filter(([a]) => abs(a) < 1.5), three = main.filter((_, i) => i % 2 === (main.length >> 1) % 2);
    return [fan(foot(edge(lobes, true))), fan(foot(edge(main, false))), fan(edge(three.length > 2 ? three : main, false))];
}
/** A fan (ginkgo): two halves with a cleft between them. */
const fan = () => {
    const ring = (n, r) => { const v = [[0, 0, 0]], t = []; for (let i = 0; i < n; i++) { const s = 2 * i / (n - 1) - 1, a = s * 1.02; v.push([cos(a) * r * (1 - 0.05 * (i % 2)) * (abs(s) < 0.01 ? 0.72 : 1), sin(a) * r, 0.05 * cos(i * 2)]); if (i) t.push(0, i, i + 1); } return [v, t]; };
    return [ring(9, 1), ring(5, 1), ring(3, 1.06)];
};
/** An open flower of five petals round (0, 0), `out` toward the light. */
const flower = () => {
    const petals = (r) => { const v = [[0, 0, 0]], t = []; for (let i = 0; i < 5; i++) { const a = TAU * i / 5, p = (b, q, o) => v.push([cos(a + b) * q * r, sin(a + b) * q * r, o]); p(-0.52, 0.72, 0.12); p(-0.13, 1, 0.16); p(0.13, 1, 0.16); p(0.52, 0.72, 0.12); const k = 1 + 4 * i; t.push(0, k, k + 1, 0, k + 1, k + 2, 0, k + 2, k + 3); } return [v, t]; };
    const star = (n, r) => { const v = [], t = []; for (let i = 0; i < n; i++) v.push([cos(TAU * i / n) * r, sin(TAU * i / n) * r, 0.1]); for (let i = 1; i + 1 < n; i++) t.push(0, i, i + 1); return [v, t]; };
    return [petals(1), star(5, 1), star(4, 0.95)];
};
/** A daisy, flat: as many points as petals. */
const daisy = () => [16, 10, 5].map((n, i) => { const v = [[0, 0, 0]], t = []; for (let q = 0; q < n; q++) { const a = TAU * q / n, r = i || q % 2 ? 1 : 0.62; v.push([cos(a) * r, sin(a) * r, 0.12]); t.push(0, 1 + q, 1 + (q + 1) % n); } return [v, t]; });
/** Triangles from a foot `w` wide to a point. */
const spike = (w) => [w, w * 1.3, w * 2].map((k) => [[[0, -k / 2, 0], [0, k / 2, 0], [1, 0, 0]], [0, 1, 2]]);
/** Grass: a blade that hangs over at its end. */
const grass = (w) => [blade([0, 0.35, 0.7, 1], (u) => (u >= 1 ? 0 : w / 2 * (1 - 0.45 * u)), { fold: 0, curl: 0 }), blade([0, 0.55, 1], (u) => (u >= 1 ? 0 : w * 0.62 * (1 - 0.4 * u)), { fold: 0, curl: 0 }), spike(w * 1.35)[0]];

const MAPLE = [[-1.95, 0.42], [-1.28, 0.74], [-0.62, 0.94], [0, 1], [0.62, 0.94], [1.28, 0.74], [1.95, 0.42]], PLANE = [[-1.75, 0.52], [-0.88, 0.88], [0, 1], [0.88, 0.88], [1.75, 0.52]], IVY = [[-1.7, 0.5], [-0.85, 0.72], [0, 1], [0.85, 0.72], [1.7, 0.5]];

// ---- how they sit on their twig -----------------------------------------------------------------
/**
 * Leaves [x, y, z, which way, up, roll, length] and twigs [from xyz, to xyz, thickness] of a flat spray: a stem with `sides` twigs, `gap` between leaves which stand `open`
 * from their twig, in pairs or by turns.
 */
function spray(seed, { sides, gap, open = 0.95, l, pairs = false, zig = 0.03, lift = 0.12 }) {
    const rnd = dice(seed), off = (v) => (rnd() - 0.5) * v, leaves = [], twigs = [];
    const grow = (x, y, a, long, thick, skip) => {
        const n = max(2, round(long / gap));
        let px = x, py = y, pz = 0;
        for (let i = 1; i <= n; i++) {
            const t = i / n, s = i % 2 ? 1 : -1, b = a + zig * s * 6 * gap, nx = px + sin(b) * long / n, ny = py + cos(b) * long / n, nz = 0.05 * sin(t * 3) - 0.10 * t * t * long;
            twigs.push([px, py, pz, nx, ny, nz, thick * (1 - 0.6 * t)]);
            px = nx; py = ny; pz = nz;
            if (t < skip) continue;
            for (const side of i === n ? [0] : pairs ? [-1, 1] : [s]) leaves.push([px, py, pz, a + side * open * (0.85 + 0.35 * rnd()) + off(0.15), lift + off(0.4), side * -0.18 + off(0.5), l * (0.82 + 0.36 * rnd()) * (i === n ? 1.05 : 1)]);
        }
    };
    grow(0, 0, 0, 0.84 - l * 0.4, 0.0042, sides ? 0.22 : 0.1);
    for (let i = 0; i < sides; i++) { const y = 0.12 + 0.42 * (i + 0.5 * rnd()) / sides, s = i % 2 ? 1 : -1; grow(0, y, s * (0.72 + 0.25 * rnd()), 0.50 * (1 - 0.35 * y) * (0.8 + 0.4 * rnd()), 0.0030, 0.3); }
    return { leaves, twigs };
}
/** Leaves all round an upright twig, the lower the farther out. */
function whorl(seed, { n, l, from = 0.12, out = 1.15, thick = 0.007 }) {
    const rnd = dice(seed), leaves = [], twigs = [[0, 0, 0, 0.02, 0.45, 0.02, thick], [0.02, 0.45, 0.02, 0, 0.86 - l * 0.3, 0, thick * 0.6]];
    for (let i = 0; i < n; i++) {
        const t = from + (0.86 - l * 0.3 - from) * i / (n - 1), a = i * GOLD, e = out * (1 - 0.55 * t) * (0.8 + 0.4 * rnd()), x = sin(a) * sin(e), z = cos(a) * sin(e), y = cos(e);
        leaves.push([x * 0.01, t, z * 0.01, Math.atan2(x, y), Math.asin(z), 0.5 * (rnd() - 0.5), l * (0.8 + 0.4 * rnd())]);
    }
    return { leaves, twigs };
}
/** Tufts at short shoots along a long one. */
function shoots(seed, { every, each, l, open = 1.1 }) {
    const rnd = dice(seed), leaves = [], twigs = [[0, 0, 0, 0.01, 0.42, 0.01, 0.0075], [0.01, 0.42, 0.01, -0.01, 0.82, 0, 0.005]];
    for (let i = 0; i < every; i++) for (let q = 0; q < each; q++) {
        const y = 0.10 + 0.74 * i / (every - 1), s = i % 2 ? 1 : -1, a = s * 0.75 + open * (q / (each - 1) * 2 - 1) * 0.95 + 0.3 * (rnd() - 0.5);
        leaves.push([s * 0.02, y, 0.015, i === every - 1 ? a - s * 0.75 : a, 0.25 + 0.5 * (rnd() - 0.5), 0.9 * (rnd() - 0.5), l * (0.75 + 0.45 * rnd())]);
    }
    return { leaves, twigs };
}
/** Blossom: umbels all along the twig, their flowers looking every way. */
function umbels(seed, { every, each, l }) {
    const rnd = dice(seed), leaves = [], twigs = [[0, 0, 0, 0.02, 0.4, 0.01, 0.010], [0.02, 0.4, 0.01, 0, 0.86, 0, 0.006]];
    for (let i = 0; i < every; i++) for (let q = 0; q < each; q++) {
        const y = 0.06 + 0.86 * (i + 0.5 * rnd()) / every, a = i * 2.1 + q * TAU / each + rnd(), e = 1.25 * sqrt((q + 0.5) / each), r = 0.062 + 0.035 * rnd(), x = sin(a) * sin(e), z = cos(e) * (i % 3 === 2 ? -0.6 : 1), v = cos(a) * sin(e);
        leaves.push([x * r, y + v * r, z * r, Math.atan2(x, v), Math.asin(max(-1, min(1, z))) * 0.9, rnd() * 6, l * (0.85 + 0.3 * rnd())]);
    }
    return { leaves, twigs };
}
/** Needles in tufts, close toward the tip. */
function tufts(seed, { n, l, spread }) {
    const rnd = dice(seed), leaves = [], twigs = [[0, 0, 0, 0.01, 0.5, 0.01, 0.014], [0.01, 0.5, 0.01, 0, 0.82, 0.05, 0.009]];
    for (let i = 0; i < n; i++) {
        const t = 1 - ((i + 0.5) / n) ** 1.3 * 0.75, a = i * GOLD, e = spread * (0.35 + 0.65 * rnd()) * (1.25 - 0.55 * t), x = sin(a) * sin(e), z = cos(a) * sin(e);
        leaves.push([0, 0.82 * t, 0.05 * t, Math.atan2(x, cos(e)), Math.asin(z) + 0.15, 0, l * (0.75 + 0.4 * rnd())]);
    }
    return { leaves, twigs };
}
/** A flat bough of short needles or scales: twigs that are green all along. */
function bough(seed, { n, l }) {
    const rnd = dice(seed), leaves = [], twigs = [[0, 0, 0, 0, 0.5, 0.02, 0.014], [0, 0.5, 0.02, 0, 0.95, 0, 0.007]];
    for (let i = 0; i < n; i++) { const t = (i + 0.6 * rnd()) / n, s = i % 2 ? 1 : -1; leaves.push([0, 0.03 + 0.9 * t, 0.02 * sin(3 * t), s * (1.0 - 0.45 * t) + 0.25 * (rnd() - 0.5), -0.12 + 0.2 * (rnd() - 0.5), 0.5 * (rnd() - 0.5), l * (1 - t) ** 0.6 * (0.7 + 0.5 * rnd()) + 0.10]); }
    return { leaves, twigs };
}
/** A palm's frond: leaflets both ways along a rib that bends over. */
function frond(n, l) {
    const leaves = [], twigs = [], at = (t) => [0, t * (1 - 0.12 * t * t), 0.22 * sin(PI * min(1, t * 0.9)) - 0.42 * t ** 2.6];
    for (let i = 0; i < 8; i++) twigs.push([...at(i / 8), ...at((i + 1) / 8), 0.010 * (1 - 0.1 * i)]);
    for (let i = 0; i < n; i++) for (const s of [-1, 1]) { const t = 0.14 + 0.86 * (i + 0.25 * s) / n; leaves.push([...at(min(1, t)), s * (1.15 - 0.75 * t), 0.12 - 0.55 * t * t - 0.18 * sin(i * 2.4) ** 2, -s * 0.5, l * (sin(PI * (0.13 + 0.82 * t)) ** 0.8) + 0.03]); }
    return { leaves, twigs };
}
/** Blades from a foot `r` wide. */
function tuft(seed, { n, r }) {
    const rnd = dice(seed), leaves = [];
    for (let i = 0; i < n; i++) { const a = i * GOLD, d = r * sqrt((i + 0.5) / n), e = (0.15 + 0.75 * rnd()) * (0.4 + 0.6 * d / r); leaves.push([sin(a) * d, 0, cos(a) * d, Math.atan2(sin(a) * sin(e), cos(e)), Math.asin(cos(a) * sin(e)), rnd() * 6, (0.45 + 0.6 * rnd()) * (1 - 0.3 * d / r)]); }
    return { leaves, twigs: [] };
}
/** Wild flowers on their stalks, over a few blades. */
function meadow(seed, { n, l }) {
    const rnd = dice(seed), leaves = [], twigs = [];
    for (let i = 0; i < n; i++) { const a = i * GOLD, d = 0.32 * sqrt((i + 0.5) / n), x = sin(a) * d, z = cos(a) * d, y = 0.62 + 0.36 * rnd(), X = x + 0.25 * (rnd() - 0.5), Z = z + 0.25 * (rnd() - 0.5); twigs.push([x, 0, z, X, y, Z, 0.008]); leaves.push([X, y, Z, rnd() * 0.8 - 0.4, -1.1 - 0.5 * rnd(), rnd() * 0.6 - 0.3, l * (0.75 + 0.5 * rnd())]); }
    return { leaves, twigs };
}
/** Leaves strewn over the ground, half a length round the middle (they lie in the plane of x and y). */
function strewn(seed, { n, l }) {
    const rnd = dice(seed), leaves = [];
    for (let i = 0; i < n; i++) { const a = i * GOLD + rnd(), d = 0.5 * rnd() ** 0.65; leaves.push([sin(a) * d, cos(a) * d, 0.012 + 0.02 * rnd(), rnd() * TAU, 0.12 * (rnd() - 0.3), 0.55 * (rnd() - 0.5), l * (0.75 + 0.5 * rnd())]); }
    return { leaves, twigs: [] };
}

/**
 * The kinds: `leaf` its outlines, `sits` its leaves and twigs, `sort`. A leaf's true length is its share of the sprig's, and that is the plant's (geo/flora.js FINE): zelkova 5 cm, maple 7,
 * ginkgo 6, a cherry's flower 3, plane 15.
 */
export const KINDS = Object.freeze([
    { name: 'ovate', leaf: oval(0.56, 0.42), sits: () => spray(11, { sides: 2, gap: 0.115, l: 0.215 }) },
    { name: 'cherry', leaf: oval(0.52, 0.55), sits: () => spray(13, { sides: 2, gap: 0.12, l: 0.215, open: 0.9, lift: -0.02 }), blossom: 'blossom' },
    { name: 'small', leaf: oval(0.48, 0.36), sits: () => spray(23, { sides: 3, gap: 0.088, l: 0.165, open: 0.85, lift: 0.04 }) },
    { name: 'maple', leaf: lobed(MAPLE, 0.40, 0.14, 0.13), sits: () => spray(37, { sides: 2, gap: 0.18, l: 0.225, pairs: true, open: 0.8, lift: -0.05 }) },
    { name: 'plane', leaf: lobed(PLANE, 0.66, 0.10, 0.24), sits: () => spray(41, { sides: 1, gap: 0.135, l: 0.27, open: 1.05, lift: 0 }) },
    { name: 'fan', leaf: fan(), sits: () => shoots(53, { every: 6, each: 3, l: 0.185 }) },
    { name: 'laurel', leaf: oval(0.44, 0.48), sits: () => whorl(61, { n: 15, l: 0.24 }) },
    { name: 'lance', leaf: oval(0.17, 0.35, 0.8), sits: () => spray(71, { sides: 2, gap: 0.10, l: 0.27, open: 0.62, lift: -0.25 }) },
    { name: 'blossom', leaf: flower(), sits: () => umbels(83, { every: 7, each: 6, l: 0.052 }), sort: SORT.flower },
    { name: 'needle', leaf: spike(0.030), sits: () => tufts(97, { n: 84, l: 0.36, spread: 1.0 }) },
    { name: 'bough', leaf: oval(0.15, 0.3), sits: () => bough(101, { n: 34, l: 0.34 }) },
    { name: 'frond', leaf: oval(0.075, 0.25), sits: () => frond(46, 0.30) },
    { name: 'ivy', leaf: lobed(IVY, 0.72, 0.08, 0.26), sits: () => spray(107, { sides: 2, gap: 0.10, l: 0.155, open: 1.25, lift: 0.35 }) },
    { name: 'blades', leaf: grass(0.042), sits: () => tuft(113, { n: 34, r: 0.38 }), sort: SORT.blade },
    { name: 'wild', leaf: daisy(), sits: () => meadow(151, { n: 7, l: 0.075 }), sort: SORT.wild },
    { name: 'fallenOvate', leaf: oval(0.56, 0.42), sits: () => strewn(127, { n: 12, l: 0.09 }), sort: SORT.fallen },
    { name: 'fallenMaple', leaf: lobed(MAPLE, 0.40, 0.14, 0.13), sits: () => strewn(131, { n: 12, l: 0.075 }), sort: SORT.fallen },
    { name: 'fallenPlane', leaf: lobed(PLANE, 0.66, 0.10, 0.24), sits: () => strewn(137, { n: 8, l: 0.15 }), sort: SORT.fallen },
    { name: 'fallenFan', leaf: fan(), sits: () => strewn(139, { n: 14, l: 0.065 }), sort: SORT.fallen },
    { name: 'fallenPetal', leaf: oval(0.8, 0.6), sits: () => strewn(149, { n: 26, l: 0.022 }), sort: SORT.fallen },
    // (What is left of a sprig in winter: its twigs, twice as fine. None of its own leaves: buds.)
    { name: 'bare', leaf: oval(0.45, 0.4), sits: () => { const s = spray(23, { sides: 5, gap: 0.16, l: 0.026, open: 0.7 }); return { leaves: s.leaves, twigs: s.twigs.map((q) => [...q.slice(0, 6), q[6] * 1.3]) }; }, sort: SORT.bud },
].map((k, i) => Object.freeze({ sort: SORT.leaf, ...k, id: i })));
export const KIND_ID = Object.freeze(Object.fromEntries(KINDS.map((k) => [k.name, k.id])));

/** The area of a leaf's outline of length 1. */
const areaOf = ([v, t]) => { let a = 0; for (let i = 0; i < t.length; i += 3) { const [p, q, r] = [v[t[i]], v[t[i + 1]], v[t[i + 2]]]; a += abs((q[0] - p[0]) * (r[1] - p[1]) - (r[0] - p[0]) * (q[1] - p[1])) / 2; } return a; };
const made = new Map();
/**
 * The mesh of a kind at a fineness (0: at arm's length … LODS − 1). `leaves`: how many; they are the first of the finer mesh's, so nothing is seen to jump when one steps nearer.
 * @param {number} kind @param {number} lod
 * @returns {{base:Float32Array, turn:Float32Array, position:Float32Array, index:Uint16Array, leaves:number, area:number}} `area`: of all its leaves, of a sprig 1 m long
 */
export function sprigMesh(kind, lod) {
    const key = kind * LODS + lod;
    if (made.has(key)) return made.get(key);
    const { leaf, sits, sort } = KINDS[kind], { leaves, twigs } = sits(), base = [], turn = [], position = [], index = [];
    // In an order that is spread over the sprig: half of them are still a sprig. (And of needles half will do across the pavement.)
    const order = leaves.map((q, i) => [q, ((i * 0.6180340) % 1)]).sort((a, b) => a[1] - b[1]).map(([q]) => q), n = Math.ceil(order.length * (lod > 2 ? 0.5 : 1) * (lod && order.length > 80 && !twigs[8] ? 0.5 : 1)), shape = leaf[min(lod, 2)], [v, t] = shape, one = areaOf(leaf[0]);
    // (As much green at every distance: fewer leaves are larger ones, and so are those with their points cut off.)
    const more = sqrt(order.length / n * one / areaOf(shape));
    for (let i = 0; i < (sort === SORT.bud && lod > 1 ? 0 : n); i++) {
        const [x, y, z, a, up, roll, l] = order[i], from = position.length / 3;
        for (const p of v) { base.push(x, y, z, sort + (i + 0.5) / order.length); turn.push(a, up, roll, l * more); position.push(...p); }
        for (const q of t) index.push(from + q);
    }
    // Twigs: ribbons that turn to the eye. Farther off only the stem.
    const shown = sort === SORT.bud ? (lod > 2 ? twigs.filter((_, i) => i % 2 === 0) : twigs) : lod > 2 ? [] : lod > 1 ? stem(twigs) : twigs;
    for (const [x, y, z, X, Y, Z, r] of shown) {
        const from = position.length / 3;
        for (const [end, side] of [[0, -1], [0, 1], [1, -1], [1, 1]]) { base.push(x, y, z, sort === SORT.bud ? -2 : -1); turn.push(X, Y, Z, r); position.push(end, side, 0); }
        index.push(from, from + 1, from + 2, from + 1, from + 3, from + 2);
    }
    const mesh = { base: Float32Array.from(base), turn: Float32Array.from(turn), position: Float32Array.from(position), index: Uint16Array.from(index), leaves: n, area: one * leaves.reduce((s, q) => s + q[6] ** 2, 0) };
    made.set(key, mesh);
    return mesh;
}
const LONG = KINDS.map((k) => { const { leaves } = k.sits(); return leaves.reduce((s, q) => s + q[6], 0) / leaves.length * (k.sort === SORT.flower ? 2 : k.sort === SORT.blade ? 0.3 : 1); });
/** How fine a sprig m metres long must be, d metres off; `plain`: that so many times nearer. */
export const lodOf = (kind, m, d, plain = 1) => { const k = d * plain / (LONG[kind] * m); return k < SEEN[0] ? 0 : k < SEEN[1] && d < HALF_M ? 1 : d < HALF_M ? 2 : 3; };
/** Its first line of twigs as two pieces. */
function stem(twigs) {
    let n = 1;
    while (n < twigs.length && twigs[n][0] === twigs[n - 1][3] && twigs[n][1] === twigs[n - 1][4]) n++;
    if (n < 3) return twigs.slice(0, n);
    const m = n >> 1, a = twigs[0], b = twigs[m], c = twigs[n - 1];
    return [[a[0], a[1], a[2], b[0], b[1], b[2], a[6]], [b[0], b[1], b[2], c[3], c[4], c[5], b[6]]];
}
