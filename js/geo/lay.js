/**
 * How streets and water lie in the ground. The elevation data has a sample every seven metres at best: on a slope it tilts a street sideways, and beside a river it lets the ground tip into the water.
 * People have built both level. So a street is as high across all its width as along its middle, and what lies beside it climbs or falls from its edge; a bridge goes straight from bank to bank;
 * and the ground keeps its height up to the water, which lies as much lower as the data says (`depth`).
 *
 * Worked out on a grid that lies on the map (geo/anchor.js), within a few hundred metres, and running out over the last of them. Pure.
 * @module geo/lay
 */
import { NOWHERE, gridOf } from './anchor.js';
import { bridgesOf } from './bridges.js';

const { min, max, abs, hypot, floor, ceil } = Math, clamp = (x, a, b) => min(b, max(a, x)), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** The cells' size (m); how many there are, how far (m) from the middle it is as it should be, and from where on the ground is as the data has it: of a place, and of the first glimpse of it. */
const CELL = 2, WHOLE = [512, 400, 500], GLIMPSE = [384, 300, 360];
/** A sample of a street's height every so many metres, and over how many to both sides it is evened out. */
const STEP = 4, EVEN = 3;
/** The ground beside a street comes back to its own at no more than this slope, within this many metres (no fewer, for farther off the drawn ground is coarse, and would catch a sharp edge now here, now there; and the same from wherever one looks). */
const BANK = 0.7, BESIDE = [4, 9];
/** Over water the ground stays as high as the bridge as far (m) as this beside it, and is gone at that: nothing of it shows there, but the deck's edge has to be level. */
const DECK = [7, 18];
/** … and on land at its end by this much (m), as far as the cells and the drawn ground may miss its edge. */
const END = 3.5;
/** By so much (m) at most the data may be too low where a bridge begins. (What runs far higher than its shore is no part of the ground: geo/highroads.js.) */
const DAM = 6;
/** So far (m) before a bridge a street has the height it goes over it with: the data has the bank mixed with the water there. */
const RUN = 24;
/** … and as near (m) as that to the water it keeps it up to there. */
const QUAYS = 8;
/** How steeply the ground comes down over the water, where that is wide, and at most. */
const FALL = [0.25, 1.1];
/** A pool's water lies so much (m) under its rim, and its height is told so many cells about it. */
const POOL = [0.18, 5];
/** How many cells of 8 m a side lakes are looked at over. */
const FAR = 512;
/** So many cells to every side of it, a hill in a river is none. */
const PEAK = 12;
/**
 * Ground that climbs from the water without a break for no more than so far (m) is a quay seen through samples that mix it with the river: it stands as high right at the water as where the climb ends (at
 * less than this slope). No quay is higher (m) than that, and no bank out of a town.
 */
const SHORE = 20, FLAT = 0.09, QUAY_MOST = 9.5, BANK_MOST = 1.4;

/**
 * @param {{map:object, elev:(x:number, y:number) => number, fill:Function, blur:Function, w?:object, water?:boolean, surveyed?:boolean}} o `elev`: the ground as the data has it (m), evened out; `raw`: not evened out; `water` false: that has been seen to; `runs`: streets that lead onto a high bridge (geo/highroads.js); `surveyed`: the data is good to
 *   a few metres across, and knows how high a quay is
 * @returns {{elev:(x:number, y:number) => number, depth:((x:number, y:number) => number)|null}} the ground as it is built, and bridges over water; how far (m) water lies under that (NaN: not known here); `depth.level`: how high it lies
 */
export function layOf({ map, elev, raw = elev, fill, blur, w = NOWHERE, water = true, surveyed = false, runs: led = null, first = false }) {
    const [N, SURE, OUT] = first ? GLIMPSE : WHOLE;
    const G = gridOf(w, N, CELL), C = G.cell, X = (i) => (i + 0.5 - G.u) * C, Y = (j) => (j + 0.5 - G.v) * C, R = N / 2;
    const near = (x, y, r = OUT + 30) => abs(x) < r && abs(y) < r;
    /** (A lake may have its corners far off all round; and a river's first piece may lie far off, its third right here.) */
    const about = (r) => r.some((q) => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (let i = 0; i < q.length; i += 2) { a = min(a, q[i]); c = max(c, q[i]); b = min(b, q[i + 1]); d = max(d, q[i + 1]); } return a < OUT + 30 && c > -OUT - 30 && b < OUT + 30 && d > -OUT - 30; });
    const all_ = !water ? [] : map.water.filter(about), wets = all_.filter((r) => r.cls !== 'swimming_pool'), pools = all_.filter((r) => r.cls === 'swimming_pool');
    const ways = map.ways.filter((q) => q.segs.some(({ line: [ax, ay, bx, by, l] }) => hypot(ax + bx, ay + by) / 2 - l / 2 < OUT + 12));
    if (!wets.length && !pools.length && !ways.length) return { elev, depth: null };

    // How much of a town it is: by what share of the ground some thirty metres about is built on.
    const M = 128, T = gridOf(w, M, 8), built = new Float32Array(M * M);
    for (const b of map.buildings) if (near(b.rings[0][0], b.rings[0][1])) fill([b.rings[0]], M, T.cell, (i) => { built[i] = 1; }, T.u, T.v);
    blur(built, M, 4);
    // (On a river nobody has built: what counts is what stands within some fifty metres.)
    const most = built.slice(), row = new Float32Array(M * M), W = 6;
    for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) { let v = 0; for (let q = max(0, i - W); q <= min(M - 1, i + W); q++) if (built[j * M + q] > v) v = built[j * M + q]; row[j * M + i] = v; }
    for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) { let v = 0; for (let q = max(0, j - W); q <= min(M - 1, j + W); q++) if (row[q * M + i] > v) v = row[q * M + i]; most[j * M + i] = v; }
    const share = (a, x, y) => { const i = floor(x / T.cell + T.u), j = floor(y / T.cell + T.v); return i < 0 || j < 0 || i >= M || j >= M ? 0 : smooth(0.05, 0.22, a[j * M + i]); }, town = (x, y) => share(built, x, y), beside = (x, y) => share(most, x, y);

    const base = new Float32Array(N * N), wet = new Uint8Array(N * N), add = new Float32Array(N * N);
    for (let j = 0, o = 0; j < N; j++) for (let i = 0; i < N; i++, o++) base[o] = elev(X(i), Y(j));
    const bare = base.slice();
    const read = (a, x, y) => {
        const u = clamp(x / C + G.u - 0.5, 0, N - 1.001), v = clamp(y / C + G.v - 0.5, 0, N - 1.001), i = u | 0, j = v | 0, s = u - i, t = v - j, o = j * N + i;
        return (a[o] * (1 - s) + a[o + 1] * s) * (1 - t) + (a[o + N] * (1 - s) + a[o + N + 1] * s) * t;
    };

    // ---- water: the ground beside it does not tip in ----
    /** So much (m) lies it lower than its shore: at least, and at most. (Only a survey knows of high quays, or that one is low; and often it has not measured the water at all: `d` 0.) */
    const least = (x, y, d) => 0.35 + (0.15 + 0.5 * smooth(0.15, 0.5, town(x, y))) * (surveyed ? 1 - smooth(0.1, 0.4, d) : 1), quay = (x, y) => BANK_MOST + (surveyed ? (QUAY_MOST - BANK_MOST) * smooth(0.25, 0.6, beside(x, y)) : 0);
    for (const r of wets) fill(r, N, C, (i) => { wet[i] = 1; }, G.u, G.v);
    const levels = wets.length ? levelOf({ water: map.water, elev, raw, fill, w, thin: (visit) => { for (let o = 0; o < N * N; o++) if (wet[o]) visit(X(o % N), Y(floor(o / N))); } }) : null;
    let lev = null, from = null, inland = null;
    if (wet.includes(1)) {
        // From the shore inward, ring by ring: how high the ground stands behind it (but for what is far steeper than a bank).
        const K = ceil(SHORE / C), bank = new Float32Array(N * N).fill(NaN), low = new Float32Array(N * N);
        from = new Int16Array(N * N).fill(-1);
        inland = new Uint8Array(N * N);
        let ring = [];
        for (let j = 1, o = N + 1; j < N - 1; j++, o += 2) for (let i = 1; i < N - 1; i++, o++) {
            if (wet[o] || !(wet[o - 1] || wet[o + 1] || wet[o - N] || wet[o + N])) continue;
            // Which way the land lies, and what is there.
            let dx = 0, dy = 0;
            for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const q = o + b * N + a; if (q >= 0 && q < N * N && wet[q]) { dx -= a; dy -= b; } }
            const l = hypot(dx, dy) || 1;
            let top = base[o], last = base[o], level = 0;
            for (let k = 1; k <= K && level < 2; k++) { const a = Math.round(i + dx / l * k), b = Math.round(j + dy / l * k), q = b * N + a; if (a < 0 || b < 0 || a >= N || b >= N || wet[q]) break; level = base[q] - last < FLAT * C ? level + 1 : 0; last = base[q]; top = max(top, min(last, base[o] + 0.45 * k * C + 3)); }
            bank[o] = top; from[o] = 0; ring.push(o);
        }
        const shore = ring;
        for (let k = 1; ring.length; k++) {
            const next = [];
            for (const o of ring) for (const q of [o - 1, o + 1, o - N, o + N]) if (q >= 0 && q < N * N && wet[q] && from[q] < 0) { from[q] = k; bank[q] = bank[o]; next.push(q); }
            ring = next;
        }
        // The water's own height: the lowest of what the data has there, for near the shore it is mixed with the land's.
        for (let j = 0, o = 0; j < N; j++) for (let i = 0; i < N; i++, o++) { const h = from[o] >= 0 ? raw(X(i), Y(j)) : NaN; low[o] = h === h ? min(h, base[o]) : base[o]; }
        const was = new Float32Array(N * N), cells = Int32Array.from({ length: from.reduce((s, v) => s + (v >= 0), 0) });
        for (let j = 1, o = N + 1, k = 0; j < N - 1; j++, o += 2) for (let i = 1; i < N - 1; i++, o++) if (from[o] >= 0) cells[k++] = o;
        lowered(low, was, cells, N, 4);
        // Even along the shore and over the water; and what does not flow is level.
        for (const a of [bank, low]) evened(a, was, cells, from, N, 8);
        // A lake's height is known: where its shore seems no higher that gives way. A river's is even over a hundred metres (levelOf); if its banks are lower than that all along, all of it lies lower.
        const flows = new Uint8Array(N * N), short = [];
        for (const o of cells) {
            const x = X(o % N), y = Y(floor(o / N)), h = levels.at(x, y);
            if (h === h) { low[o] = h; flows[o] = 2; continue; }
            const f = levels.flow(x, y);
            if (f === f) { low[o] = f; flows[o] = 1; if (from[o] === 0) short.push(bank[o] - least(x, y, bank[o] - f) - f); }
        }
        const lower = short.length ? min(0, short.sort((a, b) => a - b)[floor(0.25 * short.length)]) : 0;
        for (const o of cells) {
            const x = X(o % N), y = Y(floor(o / N));
            if (flows[o] === 1) low[o] += lower;
            if (flows[o]) bank[o] = max(bank[o], low[o] + 0.35); else low[o] = min(low[o], bank[o] - least(x, y, bank[o] - low[o]));
            bank[o] = min(bank[o], low[o] + quay(x, y));
        }
        lev = new Float32Array(N * N).fill(NaN);
        // The land behind the shore, as far as it tips; and how high the water lies that it borders on. (What no survey has measured does not stand over the water as a cliff either.)
        const to = new Float32Array(N * N), seen = new Uint8Array(N * N), land = [], far = surveyed ? K : 15;
        ring = shore;
        for (const o of ring) { seen[o] = 1; to[o] = bank[o]; lev[o] = low[o]; }
        for (let k = 0; k <= far && ring.length; k++) {
            const next = [];
            for (const o of ring) {
                const x = X(o % N), y = Y(floor(o / N)), most = surveyed ? Infinity : lev[o] + quay(x, y) + 0.35 * k * C;
                land.push(o); inland[o] = k + 1;
                // (No higher than the bank; and farther off, where that is not reached, it is a slope.)
                add[o] = max(0, to[o] - base[o]) * (1 - smooth(0.6, 1, k / (K + 1))) - max(0, base[o] - most);
                for (const q of [o - 1, o + 1, o - N, o + N]) if (q >= 0 && q < N * N && !wet[q] && !seen[q]) { seen[q] = 1; to[q] = to[o]; lev[q] = lev[o]; next.push(q); }
            }
            ring = next;
        }
        // (How high the water lies is told farther inland still: the drawn ground's corners far off may be there, and the water between them has to be level.)
        for (let k = 0; k < 24 && ring.length; k++) { const next = []; for (const o of ring) for (const q of [o - 1, o + 1, o - N, o + N]) if (q >= 0 && q < N * N && !wet[q] && lev[q] !== lev[q]) { lev[q] = lev[o]; next.push(q); } ring = next; }
        // (Even, for the samples are not.)
        const still = new Float32Array(N * N);
        if (surveyed) for (let o = 0; o < N * N; o++) still[o] = base[o];      // (a survey's own unevenness, too)
        for (const o of land) still[o] += add[o];
        stilled(still, was, Int32Array.from(land), wet, N, surveyed ? 6 : 4);
        for (const o of land) add[o] = surveyed ? still[o] - base[o] : still[o];
        for (const o of cells) if (wet[o]) { lev[o] = low[o]; add[o] = bank[o] - base[o]; }
        for (let o = 0; o < N * N; o++) base[o] += add[o];
    }

    // ---- streets: level across, and as even along as anybody would build them ----
    const sum = new Float32Array(N * N), of = new Float32Array(N * N), much = new Float32Array(N * N), decked = from ? new Uint8Array(N * N) : null, high = (x, y) => (near(x, y, R * C - 4) ? read(base, x, y) : elev(x, y)), { decks, runs } = decksOf(ways, high, (x, y) => near(x, y, R * C - 4) && !!wet[floor(y / C + G.v) * N + floor(x / C + G.u)]);
    for (const way of ways) {
        const p = way.pts, xs = [], ys = [], hs = [];
        let left = 0;
        for (let i = 0; i + 3 < p.length; i += 2) {
            const [ax, ay, bx, by] = [p[i], p[i + 1], p[i + 2], p[i + 3]], l = hypot(bx - ax, by - ay);
            for (let t = left; t < l; t += STEP) { xs.push(ax + (bx - ax) * t / l); ys.push(ay + (by - ay) * t / l); left = t + STEP - l; }
        }
        xs.push(p.at(-2)); ys.push(p.at(-1));
        const n = xs.length, long = way.pts.reduce((s, v, i) => (i > 1 && i % 2 === 0 ? s + hypot(v - way.pts[i - 2], way.pts[i + 1] - way.pts[i - 1]) : s), 0);
        if (n < 2 || !xs.some((x, i) => near(x, ys[i]))) continue;
        for (let i = 0; i < n; i++) hs.push(high(xs[i], ys[i]));
        // (Up to a bridge it does not sag with the bank.)
        for (const { at, h, flat } of [...runs.get(way) ?? [], ...led?.get(way) ?? []]) for (let i = 0; i < n; i++) { const a = abs(min(i * STEP, long) - at); if (a < RUN + 10) hs[i] = max(hs[i], h - 0.10 * max(0, a - flat)); }
        if (way.bridge) {
            // From end to end; where it dips under that (a road or a railway runs below, or the survey has taken the bridge away) the deck is held up, up to what a dam would look like.
            const deck = decks.get(way);
            for (let i = 0; i < n; i++) { const o = floor(ys[i] / C + G.v) * N + floor(xs[i] / C + G.u), up = deck(xs[i], ys[i]) - hs[i]; hs[i] += wet[o] ? up : clamp(up, -1.5, 1.5); }
        }
        for (let pass = 0; pass < 2; pass++) { const was = hs.slice(); for (let i = 1; i < n - 1; i++) { const k = min(EVEN, i, n - 1 - i); let s = 0; for (let q = i - k; q <= i + k; q++) s += was[q]; hs[i] = s / (2 * k + 1); } }
        const pieces = straights(xs, ys), half = way.half + (way.rank > 1 ? 0.8 + 2.2 * smooth(0.25, 0.6, town(xs[n >> 1], ys[n >> 1])) : 0.3), far = half + (way.bridge && from ? DECK[1] : from ? QUAYS + 3 : BESIDE[1]), far2 = far * far, by = 0.5 + 0.85 * half / STEP;
        for (let k = 0; k + 1 < pieces.length; k++) {
            const i = pieces[k], e = pieces[k + 1], ax = xs[i], ay = ys[i], dx = xs[e] - ax, dy = ys[e] - ay, l2 = dx * dx + dy * dy || 1;
            if (max(min(ax, xs[e]), -max(ax, xs[e]), min(ay, ys[e]), -max(ay, ys[e])) > OUT + far + 8) continue;
            const i0 = max(0, floor((min(ax, ax + dx) - far) / C + G.u)), i1 = min(N - 1, ceil((max(ax, ax + dx) + far) / C + G.u)), j0 = max(0, floor((min(ay, ay + dy) - far) / C + G.v)), j1 = min(N - 1, ceil((max(ay, ay + dy) + far) / C + G.v));
            for (let j = j0; j <= j1; j++) for (let q = i0, o = j * N + i0; q <= i1; q++, o++) {
                if (wet[o] && !way.bridge) continue;
                const x = X(q) - ax, y = Y(j) - ay, p = (x * dx + y * dy) / l2, t = p < 0 ? 0 : p > 1 ? 1 : p, ox = x - dx * t, oy = y - dy * t, d2 = ox * ox + oy * oy;
                if (d2 > far2) continue;
                const d = Math.sqrt(d2);
                // (Beside a bridge's end a wall goes down.)
                const at = i + (e - i) * t, a = min(at | 0, e - 1), h = hs[a] + (hs[a + 1] - hs[a]) * (at - a);
                let side = 1 - smooth(half, half + (way.bridge && from ? END : clamp(abs(h - base[o]) / BANK, ...BESIDE)), d);
                if (way.bridge && decked && d < half + END) decked[o] = 1;
                // A town's street close to a river has a quay's wall beside it, no slope.
                if (inland?.[o] && 2 * inland[o] < QUAYS + 4 && d < half + QUAYS + 3 && h > base[o]) { const by = (1 - smooth(QUAYS, QUAYS + 4, 2 * inland[o])) * (1 - smooth(half + QUAYS, half + QUAYS + 3, d)) * smooth(0.12, 0.3, beside(X(q), Y(j))); if (by > side) side = by; }
                // (By the shore as beside any street, or the quay would climb.)
                const k = wet[o] && way.bridge ? side + max(0, 1 - smooth(half + DECK[0], half + DECK[1], d) - side) * smooth(1, 4, from[o]) : side;
                if (k <= 0) continue;
                // (Where two streets meet the nearer one says more, and the one of which more lies near.)
                const say = k * k * k / (0.3 + d * d / (half * half)) * (min(e, at + by) - max(i, at - by));
                sum[o] += h * say; of[o] += say; much[o] = max(much[o], k);
            }
        }
    }
    const ground = base.slice();
    let top = null;
    for (let j = 0, o = 0; j < N; j++) for (let i = 0; i < N; i++, o++) if (of[o] > 0) {
        const up = (sum[o] / of[o] - base[o]) * much[o];
        // (A bridge keeps its height past where the quays run out: there it is a causeway, but no slide into the river.)
        ground[o] += wet[o] && lev[o] === lev[o] ? max(up, lev[o] + 0.3 - base[o]) : up;
    }
    if (from) {
        // (What a bridge holds up beside it runs out to the water's own height.)
        // (Not so far off that this is what one sees: a dam.)
        for (let o = 0; o < N * N; o++) if (wet[o] && !decked[o] && lev[o] === lev[o]) ground[o] = lev[o] + (ground[o] - lev[o]) * (of[o] > 0 && hypot(X(o % N), Y(floor(o / N))) < SURE ? much[o] : 0);
        top = shored(ground, { N, C, from, decked, lev });
    }
    // A pool is level, whatever slope it lies on: a hand's breadth under the lowest of its rim. (The water's drawn corners lie some metres about it.)
    if (pools.length) {
        lev ??= new Float32Array(N * N).fill(NaN);
        const own = new Set();
        for (const r of pools) {
            const cells = [];
            fill(r, N, C, (i) => { cells.push(i); }, G.u, G.v);
            if (!cells.length) { const i = floor(r[0][0] / C + G.u), j = floor(r[0][1] / C + G.v); if (i > 0 && j > 0 && i < N - 1 && j < N - 1) cells.push(j * N + i); }
            let low = Infinity, list = cells.filter((o) => !wet[o]);
            const seen = new Set(list);
            for (let k = 0; k <= POOL[1] && list.length; k++) {
                const next = [];
                for (const o of list) for (const q of [o - 1, o + 1, o - N, o + N]) if (q >= 0 && q < N * N && !wet[q] && !seen.has(q)) { seen.add(q); next.push(q); if (!k) low = min(low, ground[q]); }
                list = next;
            }
            if (low < Infinity) for (const o of seen) if (!own.has(o)) { own.add(o); lev[o] = low - POOL[0]; }
        }
    }
    // How far it is from here over open water, not to the shore only but to whatever the map lays over it: squares, piers, bridges.
    let open = null;
    if (from) {
        open = new Int16Array(N * N).fill(-1);
        let ring = [];
        const lies = (i) => { if (wet[i] && open[i] < 0) { open[i] = 0; ring.push(i); } };
        for (const q of map.roads ?? []) if (q.rings && about(q.rings)) fill(q.rings, N, C, lies, G.u, G.v);
        for (let o = 0; o < N * N; o++) if (from[o] === 0) { open[o] = 0; ring.push(o); } else if (decked[o]) lies(o);
        for (let k = 1; ring.length; k++) { const next = []; for (const o of ring) for (const q of [o - 1, o + 1, o - N, o + N]) if (q >= 0 && q < N * N && wet[q] && open[q] < 0) { open[q] = k; next.push(q); } ring = next; }
    }
    for (let o = 0; o < N * N; o++) add[o] += ground[o] - base[o];
    const at = (x, y) => { const d = hypot(x, y), k = d >= OUT ? 0 : 1 - smooth(SURE, OUT, d); return (k > 0 ? read(add, x, y) * k : 0) + (k < 1 && levels ? levels.add(x, y) * (1 - k) : 0); };
    /** (By those of the four cells about it that know.) */
    const level = lev && ((x, y) => {
        const u = x / C + G.u - 0.5, v = y / C + G.v - 0.5, i = floor(u), j = floor(v), s = u - i, t = v - j;
        if (i < 0 || j < 0 || i > N - 2 || j > N - 2) return NaN;
        let sum = 0, of = 0;
        for (let q = 0; q < 4; q++) { const l = lev[(j + (q >> 1)) * N + i + (q & 1)], k = (q & 1 ? s : 1 - s) * (q >> 1 ? t : 1 - t); if (l === l && k > 0) { sum += l * k; of += k; } }
        return of > 0 ? sum / of : NaN;
    }), all = new Float32Array(N * N), inner = (R - 3) * C;
    // (The answer for every cell once: whoever asks reads that, and need not go down through tiles, what is left of bridges and all of the above again.)
    for (let j = 0, o = 0; j < N; j++) for (let i = 0; i < N; i++, o++) { const x = X(i), y = Y(j), d2 = x * x + y * y; all[o] = bare[o] + (d2 < SURE * SURE ? add[o] : d2 < OUT * OUT ? at(x, y) : levels ? levels.add(x, y) : 0); }
    const laid = (x, y) => (x < inner && x > -inner && y < inner && y > -inner ? read(all, x, y) : elev(x, y) + (x * x + y * y < OUT * OUT ? at(x, y) : levels ? levels.add(x, y) : 0)), depth = lev && Object.assign((x, y) => max(0, laid(x, y) - level(x, y)), {
        level,
        /** How much higher (m) the ground is drawn over the water at (x, y) for it to be as high as the shore for `wide` m: a coarse mesh has its corners that far out, and nobody sees it there (geo/sunk.js). */
        lid(x, y, wide) {
            const u = x / C + G.u - 0.5, v = y / C + G.v - 0.5, i = floor(u), j = floor(v), s = u - i, t = v - j;
            if (i < 0 || j < 0 || i > N - 2 || j > N - 2 || hypot(x, y) > SURE || !top) return 0;
            let up = 0;
            for (let q = 0; q < 4; q++) { const o = (j + (q >> 1)) * N + i + (q & 1); if (from[o] > 0 && !decked[o] && top[o] === top[o]) up += (q & 1 ? s : 1 - s) * (q >> 1 ? t : 1 - t) * max(0, lev[o] + (top[o] - lev[o]) * (1 - smooth(1.4 * wide, 1.4 * wide + 8, from[o] * C)) - ground[o]); }
            return up;
        },
        /** How far (m) over open water a spot is from land and from all that lies over the water; 0 there. */
        out: (x, y) => { const i = floor(x / C + G.u), j = floor(y / C + G.v); return i < 0 || j < 0 || i >= N || j >= N || !open || open[j * N + i] <= 0 ? 0 : open[j * N + i] * C; },
    });
    return { elev: laid, depth };
}

/** Where a line (points some STEP apart) has to be parted for each piece to be straight to a hand's breadth: the numbers of those points. (Laid in pieces of STEP every cell beside a street was asked ten times.) */
function straights(xs, ys) {
    const n = xs.length, out = [0];
    for (let i = 0; i < n - 1;) {
        let e = i + 1;
        for (; e < n - 1 && e - i < 16; e++) {
            const dx = xs[e + 1] - xs[i], dy = ys[e + 1] - ys[i], l = hypot(dx, dy) || 1, one = l / (e + 1 - i);
            let off = false;
            // (As far along as aside: its heights go by where on it one is.)
            for (let q = i + 1; q <= e && !off; q++) { const x = xs[q] - xs[i], y = ys[q] - ys[i]; off = abs(x * dy - y * dx) > 0.12 * l || abs((x * dx + y * dy) / l - (q - i) * one) > (e + 1 === n - 1 ? STEP : 0.3); }
            if (off) break;
        }
        out.push(e);
        i = e;
    }
    return out;
}
// (Small functions of their own: in the middle of a large one the engine makes nothing of such loops.)
/** Each of the cells as low (`how` -1), as high (1) or as the mean (0) of itself and those beside it that are known. */
function spread(a, was, cells, n, how) {
    for (let i = 0; i < cells.length; i++) was[cells[i]] = a[cells[i]];
    for (let i = 0; i < cells.length; i++) {
        const o = cells[i], w = was[o - 1], e = was[o + 1], d = was[o - n], u = was[o + n];
        let v = was[o], k = 1;
        if (how === 0) { if (w === w) { v += w; k++; } if (e === e) { v += e; k++; } if (d === d) { v += d; k++; } if (u === u) { v += u; k++; } a[o] = v / k; continue; }
        if (how < 0) { if (w < v) v = w; if (e < v) v = e; if (d < v) v = d; if (u < v) v = u; } else { if (w > v) v = w; if (e > v) v = e; if (d > v) v = d; if (u > v) v = u; }
        a[o] = v;
    }
}
/** Each of the cells as low as the lowest beside it, `passes` times. */
function lowered(a, was, cells, N, passes) {
    for (let pass = 0; pass < passes; pass++) {
        was.set(a);
        for (let i = 0; i < cells.length; i++) { const o = cells[i]; let v = was[o]; if (was[o - 1] < v) v = was[o - 1]; if (was[o + 1] < v) v = was[o + 1]; if (was[o - N] < v) v = was[o - N]; if (was[o + N] < v) v = was[o + N]; a[o] = v; }
    }
}
/** … as high as the mean of those beside it that count (`from` not below 0). */
function evened(a, was, cells, from, N, passes) {
    for (let pass = 0; pass < passes; pass++) {
        was.set(a);
        for (let i = 0; i < cells.length; i++) { const o = cells[i]; let s = was[o], n = 1; if (from[o - 1] >= 0) { s += was[o - 1]; n++; } if (from[o + 1] >= 0) { s += was[o + 1]; n++; } if (from[o - N] >= 0) { s += was[o - N]; n++; } if (from[o + N] >= 0) { s += was[o + N]; n++; } a[o] = s / n; }
    }
}
/** … of those on land, itself twice. */
function stilled(a, was, cells, wet, N, passes) {
    for (let pass = 0; pass < passes; pass++) {
        was.set(a);
        for (let i = 0; i < cells.length; i++) { const o = cells[i]; let v = 2 * was[o], n = 2; if (o > 0 && !wet[o - 1]) { v += was[o - 1]; n++; } if (o < N * N - 1 && !wet[o + 1]) { v += was[o + 1]; n++; } if (o >= N && !wet[o - N]) { v += was[o - N]; n++; } if (o < N * (N - 1) && !wet[o + N]) { v += was[o + N]; n++; } a[o] = v / n; }
    }
}

/**
 * The edge of a quay runs between two cells, one on land and one over the water. For it to be even, whatever slopes come down to it, the shore is evened out along itself and the ground goes on over the water as high as that
 * for two cells. Not under a bridge and right beside it: there a wall is. Then it comes down to the water's height, as gently as the river is wide: near by nothing of that shows (geo/sunk.js draws the water as low as it lies,
 * and walls down to it), but far off this is the water one sees, and the drawn ground is too coarse there for anything steep: it would have teeth.
 * @returns {Float32Array} how high the shore is that a cell of water is nearest to (NaN: there is none)
 */
function shored(ground, { N, C, from, decked, lev }) {
    let most = 0;
    for (let o = 0; o < N * N; o++) if (from[o] > most) most = from[o];
    const rings = Array.from({ length: most + 1 }, () => []), about = [-N - 1, -N, -N + 1, -1, 1, N - 1, N, N + 1], was = new Float32Array(N * N), wide = new Uint16Array(N * N);
    for (let o = N + 1; o < N * (N - 1) - 1; o++) if (from[o] >= 0) rings[from[o]].push(o);
    // How far it is from here to the middle of the river.
    for (let r = most; r >= 0; r--) for (const o of rings[r]) { let w = r; for (const k of about) if (from[o + k] > r && wide[o + k] > w) w = wide[o + k]; wide[o] = w; }
    const edge = rings[0].filter((o) => !decked[o]);
    for (let pass = 0; pass < 8; pass++) { for (const o of edge) was[o] = ground[o]; for (const o of edge) { let s = 2 * was[o], n = 2; for (const k of about) if (from[o + k] === 0 && !decked[o + k]) { s += was[o + k]; n++; } ground[o] = s / n; } }
    was.fill(NaN);
    // (Beside a bridge's foot, too, the bank is as high as that: with nothing said there the ground would fall to the water at once, and draw the pavement with it.)
    for (const o of rings[0]) was[o] = ground[o];
    for (let r = 1; r <= most; r++) for (const o of rings[r]) {
        let s = 0, n = 0;
        for (const k of about) if (from[o + k] >= 0 && from[o + k] < r && was[o + k] === was[o + k]) { s += was[o + k]; n++; }
        if (!n) continue;
        was[o] = s / n;
        if (decked[o]) continue;
        const high = max(0.3, was[o] - lev[o]), down = clamp(high / max(1, (wide[o] - 3) * C * 0.9), FALL[0], FALL[1]);
        ground[o] = max(ground[o], lev[o] + max(0, high - down * max(0, r - 2) * C));
    }
    return was;
}

/**
 * How high a bridge begins at one of its ends: as high as the streets that lead there get within RUN of it, for the data has the bank mixed with the water there.
 * @returns {(x:number, y:number) => {h:number, runs:[object, {at:number, h:number, flat:number}][]}} `runs`: those streets, how far along them (m) the bridge begins, how high, and for how far they are level
 */
export function headsOf(ways, high, ends) {
    // (Each street by the points of its line, in squares of four metres; only those by where it will be asked of: `ends`, x, y, …)
    const B = 1024, some = new Uint8Array(B * B), spot = (x, y) => (floor(y / 4) & (B - 1)) * B + (floor(x / 4) & (B - 1));
    for (let e = 0; e < ends.length; e += 2) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) some[spot(ends[e] + 4 * i, ends[e + 1] + 4 * j)] = 1;
    const cells = new Map(), key = (x, y) => floor(x / 4) * 1e5 + floor(y / 4);
    for (const way of ways) if (!way.bridge) for (let i = 0, from = 0, p = way.pts; i < p.length; i += 2) { if (i) from += hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]); if (!some[spot(p[i], p[i + 1])]) continue; const q = { way, x: p[i], y: p[i + 1], at: from }, k = key(q.x, q.y); cells.get(k)?.push(q) ?? cells.set(k, [q]); }
    return (x, y) => {
        const own = high(x, y), on = [], runs = [], met = new Map();
        let h = own;
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const q of cells.get(key(x + 4 * i, y + 4 * j)) ?? []) if (hypot(q.x - x, q.y - y) < 1 && !(met.get(q.way) <= q.at)) met.set(q.way, q.at);
        for (const [way, at] of met) {
            const p = way.pts;
            // (Both ways along it.)
            const tops = [];
            let s = 0;
            for (let i = 0; i + 3 < p.length; i += 2) { const l = hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]); for (let t = 0; t <= l; t += 2) if (abs(s + t - at) <= RUN) tops.push([abs(s + t - at), high(p[i] + (p[i + 2] - p[i]) * t / (l || 1), p[i + 1] + (p[i + 3] - p[i + 1]) * t / (l || 1))]); s += l; }
            on.push({ way, at, tops });
            for (const [, v] of tops) h = max(h, min(v, own + DAM));
        }
        if (h > own + 0.05) for (const { way, at, tops } of on) { const there = tops.filter(([, v]) => v > h - 0.3).map(([a]) => a); runs.push([way, { at, h, flat: there.length ? min(...there) : 0 }]); }
        return { h, runs };
    };
}

/**
 * How high bridges are: straight from bank to bank. The map cuts one into pieces, and gives each carriageway its own; those that lie side by side or end to end are one, and as high as the nearer the ends of it that stand on land.
 * @returns {{decks:Map<object, (x:number, y:number) => number>, runs:Map<object, {at:number, h:number, flat:number}[]>}} `runs`: the streets that lead onto one (headsOf)
 */
function decksOf(ways, high, wet) {
    const decks = new Map(), runs = new Map(), head = headsOf(ways, high, ways.flatMap((q) => (q.bridge ? [q.pts[0], q.pts[1], q.pts.at(-2), q.pts.at(-1)] : []))), start = (x, y) => { const { h, runs: list } = head(x, y); for (const [way, run] of list) runs.set(way, [...runs.get(way) ?? [], run]); return h; };
    for (const own of bridgesOf(ways.filter((q) => q.bridge))) {
        const all = own.flatMap(({ pts: p }) => [[p[0], p[1]], [p.at(-2), p.at(-1)]]), dry = all.filter(([x, y]) => !wet(x, y)), at = (dry.length > 1 ? dry : all).map(([x, y]) => [x, y, dry.length > 1 ? start(x, y) : high(x, y)]);
        // (Each end counts by how near it is: between two that is a straight line.)
        const deck = (x, y) => { let s = 0, k = 0; for (const [X, Y, h] of at) { const w = 1 / max(0.5, hypot(X - x, Y - y)); s += h * w; k += w; } return s / k; };
        for (const way of own) decks.set(way, deck);
    }
    return { decks, runs };
}

/**
 * Lakes, ponds and docks are level, but a satellite's samples mix their edges with the shore, and evened out with that a lake leans on it. What it saw of the open water is right: so much for each, as far as `FAR` cells reach.
 * A river falls, but it has no hills: what is left of a bridge in the data, sixty metres of it at Porto, is not the ground's.
 * @returns {{at:Function, flow:Function, add:Function}} (x, y): how high still water is by a spot (NaN: none), and flowing water; how much higher or lower the ground has to be there
 */
function levelOf({ water, elev, raw, fill, w, thin = () => {} }) {
    const n = FAR, G = gridOf(w, n, 8), C = G.cell, id = new Int32Array(n * n), level = new Float32Array(n * n).fill(NaN), add = new Float32Array(n * n);
    for (const r of water) if (!/river|stream|canal|ditch|drain|ocean|sea|swimming_pool/.test(r.cls ?? '')) fill(r, n, C, (i) => { id[i] = -1; }, G.u, G.v);
    for (let first = 0; first < n * n; first++) {
        if (id[first] !== -1) continue;
        const all = [first], open = [], some = [];
        id[first] = 1;
        for (let k = 0; k < all.length; k++) {
            const o = all[k], i = o % n;
            let shut = i < 2 || i > n - 3 || o < 2 * n || o >= n * (n - 2);
            for (const q of [o - 1, o + 1, o - n, o + n]) if (q >= 0 && q < n * n && abs(q % n - i) < 2 && id[q] === -1) { id[q] = 1; all.push(q); }
            for (const q of [o - 1, o + 1, o - n, o + n, o - 2, o + 2, o - 2 * n, o + 2 * n]) if (!shut && !id[q]) shut = true;
            const h = raw((i + 0.5 - G.u) * C, (floor(o / n) + 0.5 - G.v) * C);
            if (h === h) (shut ? some : open).push(h);
        }
        const h = (open.length > 5 ? open : some).sort((a, b) => a - b), m = h.length;
        // (What is not level is no lake, whatever the map calls it.)
        if (!m || h[floor(0.9 * (m - 1))] - h[floor(0.1 * (m - 1))] > 1.5) continue;
        const l = h[floor(open.length > 5 ? 0.5 * m : 0.2 * m)];
        for (const o of all) level[o] = l;
    }
    // (And a cell beyond, or its edge would lean again.)
    const own = level.slice(), runs = new Uint8Array(n * n);
    for (const r of water) if (/river|canal/.test(r.cls ?? 'river')) fill(r, n, C, (i) => { runs[i] = 1; }, G.u, G.v);
    for (let o = n; o < n * (n - 1); o++) if (own[o] !== own[o] && !runs[o]) { const q = own[o - 1] === own[o - 1] ? o - 1 : own[o + 1] === own[o + 1] ? o + 1 : own[o - n] === own[o - n] ? o - n : own[o + n] === own[o + n] ? o + n : -1; if (q >= 0) level[o] = own[q]; }
    const flow = new Float32Array(n * n).fill(NaN), cells = [], broad = new Uint8Array(n * n), wets = (i) => { if (flow[i] === flow[i] || level[i] === level[i]) return; flow[i] = raw((i % n + 0.5 - G.u) * C, (floor(i / n) + 0.5 - G.v) * C); if (flow[i] === flow[i]) cells.push(i); };
    for (const r of water) if (/river|canal/.test(r.cls ?? 'river')) fill(r, n, C, (i) => { broad[i] = 1; wets(i); }, G.u, G.v);
    // (A canal of Venice's is narrower than a cell: near by every cell counts that has some of it.)
    thin((x, y) => { const i = floor(x / C + G.u), j = floor(y / C + G.v); if (i > 0 && j > 0 && i < n - 1 && j < n - 1) wets(j * n + i); });
    if (cells.length) {
        // (Down and up again: what is narrower than that goes, and a slope stays. Then even over some hundred metres.)
        const list = Int32Array.from(cells), was = new Float32Array(n * n).fill(NaN), pass = (how) => spread(flow, was, list, n, how);
        for (let k = 0; k < PEAK; k++) pass(-1);
        for (let k = 0; k < PEAK; k++) pass(1);
        // (Where it leaves a lake or a dock it is as high as that.)
        for (let o = 0; o < n * n; o++) if (level[o] === level[o]) was[o] = level[o];
        for (let k = 0; k < 80; k++) pass(0);
    }
    for (let o = 0; o < n * n; o++) { const h = level[o] === level[o] ? level[o] : broad[o] ? flow[o] : NaN; if (h === h) add[o] = h - elev((o % n + 0.5 - G.u) * C, (floor(o / n) + 0.5 - G.v) * C); }
    /** Read evenly between the cells that know. */
    const smoothly = (a, x, y) => {
        const u = x / C + G.u - 0.5, v = y / C + G.v - 0.5, i = floor(u), j = floor(v), s = u - i, t = v - j;
        if (i < 0 || j < 0 || i > n - 2 || j > n - 2) return NaN;
        let sum = 0, of = 0;
        for (let q = 0; q < 4; q++) { const h = a[(j + (q >> 1)) * n + i + (q & 1)], k = (q & 1 ? s : 1 - s) * (q >> 1 ? t : 1 - t) + 1e-4; if (h === h) { sum += h * k; of += k; } }
        return of > 0 ? sum / of : NaN;
    };
    const by = (a, x, y) => { const i = floor(x / C + G.u), j = floor(y / C + G.v); return i < 0 || j < 0 || i >= n || j >= n ? NaN : a[j * n + i]; };
    return {
        at: (x, y) => by(level, x, y), flow: (x, y) => smoothly(flow, x, y),
        add(x, y) {
            const u = x / C + G.u - 0.5, v = y / C + G.v - 0.5, i = floor(u), j = floor(v), s = u - i, t = v - j, o = j * n + i;
            return i < 0 || j < 0 || i > n - 2 || j > n - 2 ? 0 : (add[o] * (1 - s) + add[o + 1] * s) * (1 - t) + (add[o + n] * (1 - s) + add[o + n + 1] * s) * t;
        },
    };
}
