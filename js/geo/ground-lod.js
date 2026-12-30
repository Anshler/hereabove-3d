/**
 * The ground's mesh (geo/scenery.js terrainMesh: spokes and rings about the viewer) with fewer, larger triangles for an eye at street level: where the land is flat, evenly
 * coloured, or so slanted to the look that its rings are thinner than a pixel, up to 8 × 8 of its cells are two triangles; hills, their edges against the sky and the shapes of
 * their light stay as they are. The corners are the mesh's own, so nothing that stands on it moves, and only the list of triangles is another.
 *
 * Every square of 8 × 8 cells is a pair of right-angled triangles, cut in two at the middle of their longest side again and again, as long as leaving that point out would show.
 * What a point costs includes all the points below it, on both sides of a border: so no triangle ever ends in the middle of another's side, and there are no cracks.
 *
 * Pure (worker, Node).
 * @module geo/ground-lod
 */
/** Cells to a square's side; the mesh's spokes per sector are a multiple of it. */
export const SQUARE = 8;
/** Up to this height (m) over its spot an eye may use the coarse mesh. */
export const LOW_EYE = 8;
/** What does not show: a point off by so much of its distance (rad; from the first of `BEYOND` to the second, m, so many times as much: about a pixel), or by so many metres where things stand (`NEAR` at one's feet, `OFF_M` at most); so many steps of colour (of 255; the light is linear, and dark ground shows every one), of town, and of a normal (of 127). */
const OFF = 0.0004, NEAR = 0.008, OFF_M = 0.018, STANDS_M = 140, BEYOND = [300, 700, 2], TONE = 2, TOWN = 5, BENT = 2;
/** So far (m) off, where so much (of 100) is town, houses stand before the ground: there three times as much does not show. */
const BEHIND = 300, CLOSE = 45, VEIL = 1 / 3;
/** Thinner than this (rad) a piece of ground is no pixel high; from there to so much what changes on it counts more and more. */
const THIN = 0.0007, SEEN = 0.003;

/** The cuts of one square, coarsest first: corners a, b of the longest side, the third corner c, the middle m, the middles of the two halves (−1: none), each as spoke + ring × (SQUARE + 1). */
const CUTS = (() => {
    const out = [], id = ([x, y]) => x + y * (SQUARE + 1), mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], whole = (p) => Number.isInteger(p[0]) && Number.isInteger(p[1]);
    let now = [[[SQUARE, SQUARE], [0, 0], [SQUARE, 0]], [[0, 0], [SQUARE, SQUARE], [0, SQUARE]]];
    while (whole(mid(now[0][0], now[0][1]))) {
        const next = [];
        for (const [a, b, c] of now) {
            const m = mid(a, b), l = mid(c, a), r = mid(b, c);
            out.push([a, b, c, m].map(id).concat(whole(l) ? id(l) : -1, whole(r) ? id(r) : -1));
            next.push([c, a, m], [b, c, m]);
        }
        now = next;
    }
    return out;
})();

/**
 * @param {{pos:Float32Array, normal:Int8Array, tone:Uint8Array, A:number, K:number}} mesh A spokes, K rings from the middle out
 * @param {number} sectors @param {Uint8Array|null} hidden points nobody sees: the ground over water that is drawn by itself (geo/sunk.js)
 * @returns {{index:Uint32Array, groups:number[][]}} per sector: where its triangles begin, how many numbers, and how many of them for the nearer half of the rings; the nearest first
 */
export function streetMesh({ pos, normal, tone, A, K }, sectors, hidden = null) {
    const N = SQUARE, rows = Math.floor((K - 1) / N), rest = K - 1 - rows * N, across = A / N, err = new Float32Array(A * K), { abs, max, min } = Math;
    /** How far off each ring is (m). */
    const far = Float64Array.from({ length: K }, (_, k) => Math.hypot(pos[3 * k * A], pos[3 * k * A + 1]));
    if (across % sectors) throw new RangeError(`${A} spokes in ${sectors} sectors of squares of ${N}`);
    const town = (p) => { const t = tone[4 * p + 3]; return t > CLOSE && t <= 100; };        // (255 is water)
    /** How much it would show if point m were left out of the side from a to b (1: just not). */
    const cost = (a, b, c, m) => {
        if (hidden && hidden[m] && hidden[a] && hidden[b] && hidden[c]) return 0;
        const x = pos[3 * m], y = pos[3 * m + 1], r = far[(m - m % A) / A], nz = max(normal[4 * m + 2], 1);
        // (The rings are round and the side is straight: where m lies beside it, the ground's own slope is no fault.)
        const slip = (normal[4 * m] * (x - (pos[3 * a] + pos[3 * b]) / 2) + normal[4 * m + 1] * (y - (pos[3 * a + 1] + pos[3 * b + 1]) / 2)) / nz;
        const veil = r > BEHIND && town(a) && town(b) && town(m) ? VEIL : 1, dz = veil * abs(pos[3 * m + 2] + slip - (pos[3 * a + 2] + pos[3 * b + 2]) / 2), e = dz / (r < STANDS_M ? min(NEAR + OFF * r, OFF_M) : OFF * r * (r > BEYOND[0] ? 1 + (BEYOND[2] - 1) * min(1, (r - BEYOND[0]) / (BEYOND[1] - BEYOND[0])) : 1));
        if (e > 1) return e;
        let lo1 = Infinity, hi1 = -Infinity, lo2 = Infinity, hi2 = -Infinity;
        for (let k = 0; k < 3; k++) {
            const p = k === 0 ? a : k === 1 ? b : c, d = max(far[(p - p % A) / A], 0.5), u = (pos[3 * p + 2] - 1.5) / d, v = (pos[3 * p + 2] - LOW_EYE) / d;
            lo1 = min(lo1, u); hi1 = max(hi1, u); lo2 = min(lo2, v); hi2 = max(hi2, v);
        }
        const high = max(hi1 - lo1, hi2 - lo2);
        if (high < THIN) return e;
        const w = veil * min(1, high / SEEN), off = (v, q) => abs(v[4 * m + q] - (v[4 * a + q] + v[4 * b + q]) / 2);
        return max(e, w * max(off(tone, 0), off(tone, 1), off(tone, 2)) / TONE, w * off(tone, 3) / TOWN, w * max(off(normal, 0), off(normal, 1)) / BENT);
    };
    // Where a square's points are in the mesh, from its first one on; in the last square of a ring its last spoke is the first of all.
    const W = N + 1, plain = Int32Array.from({ length: W * W }, (_, q) => Math.floor(q / W) * A + q % W), last = plain.map((v, q) => (q % W === N ? v - A : v)), at = (i, j, q) => (rest + j * N) * A + i * N + (i === across - 1 ? last : plain)[q];
    const [cuts, lastCuts] = [plain, last].map((to) => Int32Array.from(CUTS.flat(), (q) => (q < 0 ? -1 : to[q])));
    // From the smallest cuts to the largest, each size all over the mesh before the next: what is needed on one side of a border is on the other.
    // (Where the nearest rings, all of whose cells are drawn, meet the first squares, every point stays.)
    if (rest) err.fill(Infinity, rest * A, (rest + 1) * A);
    for (let end = CUTS.length; end > 0;) {
        const from = (end - 2) / 2;                                // (two cuts of the first size, and of each next twice as many)
        for (let j = 0; j < rows; j++) for (let i = 0; i < across; i++) {
            const o = (rest + j * N) * A + i * N, C = i === across - 1 ? lastCuts : cuts;
            for (let q = 6 * from; q < 6 * end; q += 6) {
                const M = o + C[q + 3];
                let e = err[M];
                if (e <= 1 && C[q + 4] >= 0) e = max(e, err[o + C[q + 4]], err[o + C[q + 5]]);
                if (e <= 1) e = max(e, cost(o + C[q], o + C[q + 1], o + C[q + 2], M));
                err[M] = e;
            }
        }
        end = from;
    }
    const index = [], groups = [], wide = across / sectors, tri = (i, j, a, b, c) => {
        const m = (a + b) / 2;
        if (middle(a, b) && err[at(i, j, m)] > 1) { tri(i, j, c, a, m); tri(i, j, b, c, m); } else index.push(at(i, j, a), at(i, j, b), at(i, j, c));
    };
    const end = N + N * (N + 1);
    for (let s = 0; s < sectors; s++) {
        const start = index.length;
        let near = 0;
        for (let k = 0; k < rest; k++) for (let a = s * wide * N; a < (s + 1) * wide * N; a++) { const p = k * A + a, q = k * A + (a + 1) % A; index.push(p, q, q + A, p, q + A, p + A); }
        for (let j = 0; j < rows; j++) {
            if (j === rows >> 1) near = index.length - start;
            for (let i = s * wide; i < (s + 1) * wide; i++) { tri(i, j, end, 0, N); tri(i, j, 0, end, N * (N + 1)); }
        }
        groups.push([start, index.length - start, near]);
    }
    return { index: Uint32Array.from(index), groups };
}
/** Is there a point of the mesh in the middle between two corners of a square? */
function middle(a, b) {
    const W = SQUARE + 1, ax = a % W, bx = b % W;
    return ((ax + bx) & 1) === 0 && (((a - ax) / W + (b - bx) / W) & 1) === 0;
}
