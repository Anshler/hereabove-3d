/**
 * What lies lower than the ground: the carriageways of a town between their kerbs, and calm water behind its quays and banks. The map gives neither
 * height; how high a kerb is and what a quay is built of goes by region, by how much of a town it is and by the kind of water.
 *
 * The terrain's mesh knows nothing of it: a cut along its triangles would have saw teeth. The shader leaves out of the ground what is sunk, pixel by pixel, by the
 * ground's own painted cover (TERRAIN_FRAG), a second sheet of the same mesh lies as much lower and shows only that, and along the line between the two, taken
 * from the same map (contours), run kerb stones, walls and banks. So whatever stands on a pavement stays where it was.
 *
 * Pure (worker, Node).
 * @module geo/sunk
 */
import { hash, NOWHERE, gridOf } from './anchor.js';
import { MAT, SKIN } from './town.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** So far (m) from the middle kerbs and quays go; they run out over the last of it. */
export const KERB_M = 61, QUAY_M = 204;
export const kerbLeft = (r) => 1 - smooth(48, 59, r), quayLeft = (r) => 1 - smooth(150, 200, r);

const grey = [176, 174, 168];
/** A region's kerb: how high and wide (m), its stone, the paint on it by turns; `lanes`: whether side streets have any. */
const KERB = {
    world: { h: 0.13, w: 0.18, c: grey, lanes: true },
    france: { h: 0.12, w: 0.30, c: [182, 178, 170], lanes: true }, britain: { h: 0.11, w: 0.30, c: [170, 167, 162], lanes: true },
    mediterranean: { h: 0.12, w: 0.28, c: [194, 186, 170], lanes: false }, aegean: { h: 0.13, w: 0.24, c: [226, 223, 214], lanes: false }, maghreb: { h: 0.16, w: 0.20, c: [190, 182, 166], lanes: false },
    alps: { h: 0.10, w: 0.22, c: [158, 158, 156], lanes: false }, north: { h: 0.10, w: 0.18, c: [168, 166, 162], lanes: true }, iceland: { h: 0.12, w: 0.16, c: [170, 170, 166], lanes: true },
    america: { h: 0.15, w: 0.16, c: [188, 184, 174], lanes: true }, latin: { h: 0.18, w: 0.18, c: [184, 178, 166], lanes: true, paint: [206, 180, 104] },
    japan: { h: 0.14, w: 0.18, c: [184, 182, 176], lanes: false }, korea: { h: 0.15, w: 0.20, c: [178, 176, 172], lanes: false }, china: { h: 0.15, w: 0.20, c: [178, 176, 170], lanes: true },
    seasia: { h: 0.17, w: 0.20, c: [178, 173, 162], lanes: true, paint: [206, 200, 188] }, southasia: { h: 0.18, w: 0.18, c: [184, 178, 166], lanes: false, paint: [84, 82, 80] },
};
export const kerbOf = (st) => KERB[st.name] ?? KERB.world;

/** A region's quays: the wall's stone and skin, its coping, how much lower (m) the water of a canal or river lies in a town, how many stretches have a railing, its iron; whether bridges have a parapet of stone. */
const QUAY = {
    world: { c: [166, 162, 152], skin: SKIN.concrete, top: [186, 183, 174], deep: 1.2, rail: 0.35, iron: [92, 98, 104] },
    france: { c: [190, 179, 156], skin: SKIN.stone, top: [208, 199, 178], deep: 1.7, rail: 0, stone: true }, britain: { c: [146, 132, 116], skin: SKIN.stone, top: [176, 172, 164], deep: 1.5, rail: 0.3, iron: [44, 52, 50] },
    north: { c: [138, 96, 78], skin: SKIN.brick, top: [176, 171, 162], deep: 1.1, rail: 0, iron: [52, 70, 62] }, mediterranean: { c: [178, 163, 140], skin: SKIN.stone, top: [218, 213, 202], deep: 0.75, rail: 0, stone: true },
    aegean: { c: [196, 188, 172], skin: SKIN.stone, top: [222, 218, 208], deep: 0.9, rail: 0, stone: true }, alps: { c: [156, 154, 148], skin: SKIN.stone, top: [180, 178, 172], deep: 1.0, rail: 0.4, iron: [70, 72, 74] },
    japan: { c: [150, 148, 140], skin: SKIN.stone, top: [178, 177, 170], deep: 1.6, rail: 0.7, iron: [176, 178, 174] }, korea: { c: [168, 164, 156], skin: SKIN.stone, top: [186, 184, 178], deep: 1.5, rail: 0.5, iron: [150, 152, 150] },
    china: { c: [150, 146, 138], skin: SKIN.stone, top: [184, 181, 172], deep: 1.1, rail: 0.4, stone: true }, seasia: { c: [160, 156, 144], skin: SKIN.concrete, top: [184, 180, 168], deep: 1.0, rail: 0.5, iron: [104, 124, 116] },
};
/** How much lower (m) than its shore the water of a kind lies: in a town, out of one. */
const DEEP = { ocean: [1.5, 0.8], dock: [1.5, 1.2], river: [1, 0.7], canal: [1, 0.8], lake: [0.7, 0.5], pond: [0.45, 0.4], stream: [0.6, 0.45], ditch: [0.5, 0.5], drain: [0.5, 0.5], swimming_pool: [0.18, 0.18] };

/**
 * What is sunk here, or null.
 * @param {{map:object, near:object, plan:object, st:object, soil:object, coast:object|null, fill:Function, blur:Function, soak:{n:number, m:number}, w?:object}} o `near`: the near ground map (scenery.js groundMap);
 *   `soak`: texels and metres across the soak map, whose third byte says where a street has kerbs
 */
export function sunkOf({ map, near, plan, st, soil, coast, fill, blur, soak, w = NOWHERE }) {
    const { n, cell, cover } = near, N = soak.n, C = soak.m / N, lay = new Float32Array(N * N), K = kerbOf(st), Q = QUAY[st.name] ?? QUAY.world;
    // ---- streets with kerbs ----
    const wide = [], own = [], flush = [];
    for (const way of map.ways) {
        const segs = way.segs.filter(({ line: [ax, ay, bx, by, l] }) => Math.hypot(ax + bx, ay + by) / 2 - l / 2 < KERB_M + 8);
        if (!segs.length) continue;
        const has = way.rank > 1 && !/service|track|rail/.test(way.cls) && (way.rank === 3 || K.lanes) && (way.kerb = paved(way, plan, soil, w));
        for (const q of segs) {
            if (!has) { if (!q.foot) flush.push(grownBand(q.line, q.half + 0.7)); continue; }
            wide.push(grownBand(q.line, q.half + 2.2));
            own.push(grownBand(q.line, q.half + 0.35));
        }
    }
    const paint = (list, v) => { for (const r of list) fill([r], N, C, (i) => { lay[i] = v; }); };
    if (wide.length) {
        paint(wide, 1);
        for (const q of map.roads) if (!q.line && !q.foot) fill(q.rings, N, C, (i) => { lay[i] = 0; });
        paint(flush, 0);
        paint(own, 1);
        blur(lay, N, 2);
        const far = (KERB_M / C) ** 2, h = N / 2 - 0.5;
        for (let j = 0, o = 0; j < N; j++) for (let i = 0; i < N; i++, o++) if ((i - h) ** 2 + (j - h) ** 2 > far) lay[o] = 0;
    }
    const kerbed = (x, y) => {
        const u = x / C + N / 2 - 0.5, v = y / C + N / 2 - 0.5, i = Math.floor(u), j = Math.floor(v), s = u - i, t = v - j, o = j * N + i;
        return i < 0 || j < 0 || i > N - 2 || j > N - 2 ? 0 : (lay[o] * (1 - s) + lay[o + 1] * s) * (1 - t) + (lay[o + N] * (1 - s) + lay[o + N + 1] * s) * t;
    };
    const read = (c, x, y) => {
        const u = x / cell + n / 2 - 0.5, v = y / cell + n / 2 - 0.5, i = Math.floor(u), j = Math.floor(v), s = u - i, t = v - j, o = 4 * (j * n + i) + c, p = 4 * n;
        return i < 0 || j < 0 || i > n - 2 || j > n - 2 ? 0 : ((cover[o] * (1 - s) + cover[o + 4] * s) * (1 - t) + (cover[o + p] * (1 - s) + cover[o + p + 4] * s) * t) / 255;
    };
    const road = (x, y) => (wide.length && x * x + y * y < 3900 ? Math.min(read(0, x, y), kerbed(x, y)) : 0);
    const kerbs = wide.length ? contours((i, j) => { const x = (i + 0.5 - n / 2) * cell, y = (j + 0.5 - n / 2) * cell; return cover[4 * (j * n + i)] < 1 ? 0 : Math.min(cover[4 * (j * n + i)] / 255, kerbed(x, y)); }, n, cell, KERB_M + 2) : [];
    // ---- calm water ----
    let shores = [], deep = null;
    if (!coast && map.water.length) {
        shores = contours((i, j) => cover[4 * (j * n + i) + 2] / 255, n, cell, QUAY_M + 1);
        // How deep, by the kinds of water round about: even from one to the next.
        const M = 64, G = gridOf(w, M, 8), sum = new Float32Array(M * M), of = new Float32Array(M * M);
        if (shores.length) for (const r of map.water) {
            const [town, land] = DEEP[r.cls] ?? DEEP.river, x = r[0]?.[0] ?? 0, y = r[0]?.[1] ?? 0;
            let d = null;
            fill(r, M, G.cell, (i) => { d ??= land; const k = smooth(0.15, 0.5, soil.town(((i % M) + 0.5 - G.u) * G.cell, (Math.floor(i / M) + 0.5 - G.v) * G.cell)); const v = land + (town * (town >= 1 ? Q.deep : 1) - land) * k; sum[i] += v; of[i]++; }, G.u, G.v);
            // (Narrower than a cell: by its first corner.)
            if (d === null && Math.hypot(x, y) < 250) { const i = Math.floor(y / G.cell + G.v) * M + Math.floor(x / G.cell + G.u); if (i >= 0 && i < M * M) { sum[i] += 0.3 * land; of[i] += 0.3; } }
        }
        blur(sum, M, 2); blur(of, M, 2);
        blur(sum, M, 1); blur(of, M, 1);
        deep = (x, y) => {
            const u = clamp(x / G.cell + G.u - 0.5, 0, M - 1.001), v = clamp(y / G.cell + G.v - 0.5, 0, M - 1.001), i = u | 0, j = v | 0, s = u - i, t = v - j, o = j * M + i;
            const mix = (a) => (a[o] * (1 - s) + a[o + 1] * s) * (1 - t) + (a[o + M] * (1 - s) + a[o + M + 1] * s) * t, k = mix(of);
            return (k > 1e-4 ? mix(sum) / k : 0.6) * quayLeft(Math.hypot(x, y));
        };
    }
    if (!kerbs.length && !shores.length) return null;
    const drop = (x, y) => K.h * kerbLeft(Math.hypot(x, y));
    return {
        kerbs, shores, kerb: K, quay: Q, high: kerbs.length ? K.h : 0, far: shores.length ? QUAY_M : 0, drop, deep, road, read, st,
        /** How far (m) the carriageway lies under the ground here; 0 beside it. */
        street: (x, y) => (road(x, y) >= 0.5 ? drop(x, y) : 0),
        /** … or whatever is sunk here. */
        at(x, y) { const s = this.street(x, y); return s || (deep && x * x + y * y < QUAY_M * QUAY_M && read(2, x, y) >= 0.5 ? deep(x, y) : 0); },
        /** Where kerbs are, for the soak map's third byte. */
        mask: () => { const out = new Uint8Array(N * N); for (let i = 0; i < out.length; i++) out[i] = 255 * lay[i]; return out; },
    };
}

/** A street has pavements where houses stand close and leave room beside it: judged once for the whole street, by the ground known from the start. */
function paved(way, plan, soil, w) {
    if (way.rank < 3 && way.segs.every((q) => q.half < 2.2)) return false;
    let sum = 0, all = 0, room = 0;
    for (const known of [400, Infinity]) {
        for (const { line: [ax, ay, bx, by, l], half } of way.segs) {
            const x = (ax + bx) / 2, y = (ay + by) / 2, u = (bx - ax) / l, v = (by - ay) / l;
            if (w.off(x, y) > known) continue;
            all += l; sum += l * soil.town(x, y);
            for (const s of [1, -1]) if (!plan.height(x - v * s * (half + 1.2), y + u * s * (half + 1.2))) room += l / 2;
        }
        if (all) break;
    }
    return sum > (way.rank === 3 ? 0.22 : 0.38) * all && room > 0.35 * all;
}
function grownBand([ax, ay, bx, by, l], half) {
    const ux = (bx - ax) / l, uy = (by - ay) / l, e = Math.min(half, 4), nx = -uy * half, ny = ux * half;
    return [ax - ux * e + nx, ay - uy * e + ny, bx + ux * e + nx, by + uy * e + ny, bx + ux * e - nx, by + uy * e - ny, ax - ux * e - nx, ay - uy * e - ny];
}

/**
 * The lines along which a map (`at` (column, row), 0 … 1, of n² cells about the middle) passes a half, as far as `far` m, what is inside on their left: marching squares, as exact as
 * the map read smoothly, and as straight as it. @returns {number[][]} x, y, … (m); a closed one ends where it begins
 */
export function contours(at, n, cell, far, slack = 0.055) {
    const R = Math.min(n / 2 - 2, Math.ceil(far / cell)), i0 = Math.floor(n / 2) - R, W = 2 * R + 1, v = new Float32Array(W * W), next = new Map(), into = new Set(), out = [];
    for (let j = 0, o = 0; j < W; j++) for (let i = 0; i < W; i++, o++) v[o] = at(i + i0, j + i0);
    const E = new Int32Array(4), I = new Uint8Array(4);
    for (let j = 0; j < W - 1; j++) for (let i = 0; i < W - 1; i++) {
        const o = j * W + i, a = v[o] >= 0.5, b = v[o + 1] >= 0.5, c = v[o + W + 1] >= 0.5, d = v[o + W] >= 0.5;
        if (a === b && b === c && c === d) continue;
        // The square's sides, counter-clockwise: the line comes in where one leaves the inside, and goes out where one last entered it.
        E[0] = 2 * o; E[1] = 2 * (o + 1) + 1; E[2] = 2 * (o + W); E[3] = 2 * o + 1;
        I[0] = a; I[1] = b; I[2] = c; I[3] = d;
        for (let k = 0; k < 4; k++) if (I[k] && !I[(k + 1) & 3]) { let q = (k + 3) & 3; while (!(I[(q + 1) & 3] && !I[q])) q = (q + 3) & 3; next.set(E[k], E[q]); into.add(E[q]); }
    }
    const point = (e, to) => { const o = e >> 1, s = e & 1 ? W : 1, a = v[o], t = (0.5 - a) / (v[o + s] - a), x = o % W, y = (o - x) / W; to.push((x + i0 + 0.5 - n / 2 + (e & 1 ? 0 : t)) * cell, (y + i0 + 0.5 - n / 2 + (e & 1 ? t : 0)) * cell); };
    const walk = (from) => { const p = []; let e = from; do { point(e, p); const q = next.get(e); next.delete(e); e = q; } while (e !== undefined && e !== from); if (e === from) point(from, p); if (p.length >= 6) out.push(straight(p, slack)); };
    for (const e of [...next.keys()]) if (!into.has(e)) walk(e);
    for (const e of [...next.keys()]) if (next.has(e)) walk(e);
    return out;
}
/** Leaves out the points a line can do without by `slack` m (Douglas and Peucker). */
function straight(p, slack) {
    const n = p.length / 2, keep = new Uint8Array(n), todo = [];
    keep[0] = keep[n - 1] = 1;
    // (A closed line has no ends: cut at the point farthest from its first.)
    let mid = 0, most = 0;
    if (p[0] === p[2 * n - 2] && p[1] === p[2 * n - 1]) for (let i = 1; i < n; i++) { const d = Math.hypot(p[2 * i] - p[0], p[2 * i + 1] - p[1]); if (d > most) { most = d; mid = i; } }
    if (mid) { keep[mid] = 1; todo.push(0, mid, mid, n - 1); } else todo.push(0, n - 1);
    while (todo.length) {
        const b = todo.pop(), a = todo.pop(), x = p[2 * a], y = p[2 * a + 1], dx = p[2 * b] - x, dy = p[2 * b + 1] - y, l = Math.hypot(dx, dy) || 1;
        let far = slack, at = 0;
        for (let i = a + 1; i < b; i++) { const d = Math.abs((p[2 * i] - x) * dy - (p[2 * i + 1] - y) * dx) / l; if (d > far) { far = d; at = i; } }
        if (at) { keep[at] = 1; todo.push(a, at, at, b); }
    }
    const out = [];
    for (let i = 0; i < n; i++) if (keep[i]) out.push(p[2 * i], p[2 * i + 1]);
    return out;
}

/**
 * Goes along a line stone by stone: visit(a, b), each {x, y: on the line; nx, ny: toward what is sunk, longer in a corner; r: how far off; u: metres along the map}. The
 * joints lie on the map (every `step` metres of the axis the line runs along), so that they stay where they are from place to place.
 */
function along(p, w, stepOf, visit) {
    const n = p.length / 2, closed = p[0] === p[2 * n - 2] && p[1] === p[2 * n - 1], dir = (i) => { const x = p[2 * i + 2] - p[2 * i], y = p[2 * i + 3] - p[2 * i + 1], l = Math.hypot(x, y) || 1; return [x / l, y / l, l]; };
    const D = Array.from({ length: n - 1 }, (_, i) => dir(i));
    const corner = (i) => { const a = D[i - 1] ?? (closed ? D[n - 2] : D[0]), b = D[i] ?? (closed ? D[0] : D[n - 2]), k = 1 / Math.max(1 + a[0] * b[0] + a[1] * b[1], 0.45); return [-(a[1] + b[1]) * k, (a[0] + b[0]) * k]; };
    let N0 = corner(0);
    for (let i = 0; i < n - 1; i++) {
        const [ux, uy, l] = D[i], N1 = corner(i + 1), x = p[2 * i], y = p[2 * i + 1], flat = Math.abs(ux) > Math.abs(uy), step = stepOf(Math.hypot(x + ux * l / 2, y + uy * l / 2) - l / 2), c = flat ? w.X(x) : w.Y(y), g = (flat ? ux : uy) * w.s;
        const at = (t) => { const s = t / l, X = x + ux * t, Y = y + uy * t; return { x: X, y: Y, nx: N0[0] + (N1[0] - N0[0]) * s, ny: N0[1] + (N1[1] - N0[1]) * s, r: Math.hypot(X, Y), u: c + g * t }; };
        let a = at(0);
        const ts = [];
        for (let k = Math.ceil(Math.min(c, c + g * l) / step) * step; k < Math.max(c, c + g * l); k += step) { const t = (k - c) / g; if (t > 0.08 && t < l - 0.08) ts.push(t); }
        if (g < 0) ts.reverse();
        for (const t of [...ts, l]) { const b = at(t); visit(a, b, ux, uy, flat); a = b; }
        N0 = N1;
    }
}

/**
 * Puts up what stands along the lines: kerb stones, lowered where one crosses (`zebras`: x, y, direction, half the street's width) and where a drive or a lane without pavement comes in; quays and banks.
 * `rail`: puts up a railing in the fine mesh (town.js bars); `walls`: what is in the way of a foot there (town.js buildTown).
 * @param {object} m town.js Sheet, the solid one @param {(x:number, y:number) => number} ground the drawn terrain
 */
export function buildEdges(m, sunk, ground, { map, soil, zebras = [], walls = [], rail = () => {}, fill, w = NOWHERE }) {
    m.quiet = true;
    const { kerb: K, drop, deep, read } = sunk, P = (a, o, z) => [a.x + a.nx * o, a.y + a.ny * o, a.z + z], shade = (c, k) => c.map((v) => Math.min(255, v * k));
    const lot = (a, k) => hash(Math.round(w.X(a.x) / 2), Math.round(w.Y(a.y) / 2), k);
    for (const line of sunk.kerbs) along(line, w, (r) => (r < 34 ? 1 : 2), (a, b, ux, uy) => {
        const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2, r = Math.hypot(x, y), g = Math.min(K.w, 0.3);
        if (r > 59) return;
        m.at(x, y, 1.5);
        for (const p of [a, b]) {
            p.z = ground(p.x, p.y); p.h = drop(p.x, p.y);
            // How far it is let down to the street: 1 a ramp.
            p.low = read(0, p.x, p.y) > 0.66 ? 1 : 0;
            for (const [X, Y, u, v, wide] of zebras) { const s = Math.abs((p.x - X) * u + (p.y - Y) * v); if (s < 2.7 && Math.abs((p.y - Y) * u - (p.x - X) * v) < wide + 1.5) p.low = Math.max(p.low, 1 - smooth(1.6, 2.5, s)); }
        }
        const tone = 0.93 + 0.14 * hash(Math.floor(Math.min(a.u, b.u) + 0.01), Math.round(w.X(x) / 8) + Math.round(w.Y(y) / 8), 71), low = (a.low + b.low) / 2;
        const painted = K.paint && low < 0.5 && hash(Math.round(w.X(x) / 60), Math.round(w.Y(y) / 60), 72) < 0.4 && Math.floor(Math.min(a.u, b.u) + 0.01) % 2 === 0, c = shade(painted ? K.paint : K.c, 0.84 * tone);      // (street stone is never clean)
        const out = (p) => 0.05 + 0.5 * p.low, u0 = a.u % 300, u1 = u0 + b.u - a.u;
        // The stone's top, a bevel, its face. (Dirt gathers along its foot.)
        m.as(shade(c, 1.06), MAT.plain, 3).stone(P(a, 0.03, 0.012), P(b, 0.03, 0.012), P(b, -g, 0.008), P(a, -g, 0.008), u0, u1, 0.08, 0.08 + g);
        m.as(shade(c, 0.98), MAT.plain, 3).stone(P(a, out(a), -a.h - 0.004), P(b, out(b), -b.h - 0.004), P(b, 0.03, 0.012), P(a, 0.03, 0.012), u0, u1, 0.1, 0.3, shade(c, 0.70 + 0.2 * low));
    });
    if (deep) quays(m, sunk, ground, { map, soil, walls, rail, fill, w, P, shade, lot });
    m.quiet = false;
}

/** Walls, copings, steps and rings where the water lies in a town, banks elsewhere, the dark under a bridge. */
function quays(m, sunk, ground, { map, soil, walls, rail, fill, w, P, shade, lot }) {
    const { quay: Q, deep, read } = sunk;
    // Where bridges are (cells of a metre).
    const B = 2 * QUAY_M + 8, deck = new Uint8Array(B * B);
    for (const q of map.roads) if (q.bridge) fill(q.line ? [grownBand(q.line, q.half + 1)] : q.rings, B, 1, (i) => { deck[i] = 1; });
    const bridge = (x, y) => { const i = Math.floor(x + B / 2), j = Math.floor(y + B / 2); return i >= 0 && j >= 0 && i < B && j < B && deck[j * B + i] === 1; };
    const GRASS = [106, 122, 78], EARTH = [92, 86, 62], MUD = [56, 51, 42];
    /** (A harbour's own ground has few houses: those behind it count.) */
    const built = (x, y) => soil.town(x, y) > 0.3 || [[45, 0], [-45, 0], [0, 45], [0, -45]].some(([u, v]) => soil.town(x + u, y + v) > 0.42);
    /** What the shore is made of at p: 0 a bank … 1 a wall; 2 a bridge. */
    const kind = (p) => { const x = p.x - p.nx * 1.4, y = p.y - p.ny * 1.4; return bridge(x, y) ? 2 : read(1, x, y) > 0.5 && read(1, x - p.nx * 2, y - p.ny * 2) > 0.5 ? 0 : built(x, y) || read(0, x, y) > 0.5 ? 1 : 0; };
    for (const line of sunk.shores) {
        // (Its own stretch of one kind: single stones of another would look like teeth.)
        const run = [];
        along(line, w, (r) => (r < 60 ? 2 : r < 120 ? 4 : 8), (a, b, ux, uy) => { run.push([a, b, ux, uy, kind({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, nx: -uy, ny: ux })]); });
        const K = run.map((q) => q[4]), n = K.length;
        for (let i = 0; i < n; i++) if (K[i] < 2) { let s = 0, k = 0; for (let j = Math.max(0, i - 5); j <= Math.min(n - 1, i + 5); j++) if (K[j] < 2) { s += K[j]; k++; } run[i][4] = s * 2 > k ? 1 : 0; }
        run.forEach(([a, b, ux, uy, k], i) => {
            for (const p of [a, b]) { p.z = ground(p.x, p.y); p.d = deep(p.x, p.y); }
            const D = Math.max(a.d, b.d), r = Math.min(a.r, b.r), u0 = a.u % 300, u1 = u0 + b.u - a.u;
            if (D < 0.02) return;
            m.at((a.x + b.x) / 2, (a.y + b.y) / 2, 3);
            if (k === 0) {
                // A bank: grass over its edge, earth, mud at the water.
                const wide = (p) => 0.25 + p.d * (0.9 + 0.5 * lot(p, 73)), t = 0.88 + 0.24 * lot(a, 74), T = 0.88 + 0.24 * lot(b, 74), t0 = (t + T) / 2;
                const rows = [[-0.35, -0.02], [0.16, 0.12], [0.55, 0.62], [1, 1.12]], at = (p, [o, z]) => P(p, o < 0 ? o : o * wide(p), z < 0 ? 0.02 : -z * p.d - 0.02), tint = [GRASS, GRASS, EARTH, MUD].map((c) => shade(c, t0));
                for (let q = 1; q < 4; q++) m.as(tint[q - 1], MAT.plain, 4).stone(at(a, rows[q]), at(b, rows[q]), at(b, rows[q - 1]), at(a, rows[q - 1]), u0, u1, 1.8 - 0.5 * q, 2.3 - 0.5 * q, tint[q]);
                return;
            }
            const under = k === 2, top = 0.05, lip = under ? 0.10 : 0.07, back = under ? 0.25 : 0.42, thick = Math.min(under ? 0.45 : 0.22, 0.4 * D);
            // The coping, or a deck's edge.
            m.as(shade(Q.top, 0.8 + 0.12 * lot(a, 76)), MAT.plain, 3).stone(P(a, lip, top), P(b, lip, top), P(b, -back, top), P(a, -back, top), u0, u1, 0.05, 0.55);
            m.as(shade(Q.top, 0.84), MAT.plain, 3).stone(P(a, lip, -thick), P(b, lip, -thick), P(b, lip, top), P(a, lip, top), u0, u1, 0, thick + top);
            if (r < 90) m.as(shade(Q.top, 0.8), MAT.plain).stone(P(b, -back, -0.02), P(a, -back, -0.02), P(a, -back, top), P(b, -back, top), u0, u1, 0, 0.1);
            // A railing or a parapet, on bridges always, along quays by stretches of some 40 m.
            const fenced = under || (Q.rail > 0 && hash(Math.round(w.X((a.x + b.x) / 2) / 40), Math.round(w.Y((a.y + b.y) / 2) / 40), 77) < Q.rail && D > 0.6 && read(1, a.x - a.nx * 1.4, a.y - a.ny * 1.4) < 0.5);
            if (fenced && r < 100) {
                const z = Math.min(a.z, b.z), high = 1.0, o = under ? 0 : -0.12, [x, y] = P(a, o, 0), [x2, y2] = P(b, o, 0);
                if (under && Q.stone) {
                    const c = shade(Q.top, 0.86), t = 0.84;
                    for (const [q, dir] of [[0.09, 1], [-0.21, -1]]) { const [A, B] = dir > 0 ? [a, b] : [b, a]; m.as(c, MAT.skin, Q.skin).stone(P(A, q, top - 0.02), P(B, q, top - 0.02), P(B, q, t), P(A, q, t), dir > 0 ? u0 : u1, dir > 0 ? u1 : u0, 0, t); }
                    m.as(shade(Q.top, 0.95), MAT.plain, 3).stone(P(a, 0.13, t + 0.08), P(b, 0.13, t + 0.08), P(b, -0.25, t + 0.08), P(a, -0.25, t + 0.08), u0, u1, 0.05, 0.4);
                    for (const q of [0.13, -0.25]) m.stone(P(a, q, t - 0.01), P(b, q, t - 0.01), P(b, q, t + 0.08), P(a, q, t + 0.08), u0, u1, 0, 0.1);
                } else {
                    rail(x, y, x2, y2, z + top, high, Q.iron ?? [92, 98, 104]);
                    m.as(Q.iron ?? [92, 98, 104]).rod(x, y, a.z + top - 0.02, z + top + high + 0.04, 0.03);
                }
                walls.push(x, y, x2, y2, 0.12, z + high, 1);
            }
            if (under) {                                                 // the dark under it
                m.as([20, 22, 24]).stone(P(a, 0, -a.d - 0.3), P(b, 0, -b.d - 0.3), P(b, 0, -thick), P(a, 0, -thick), u0, u1, 0, 1, [10, 12, 13]);
                return;
            }
            // The wall: dry above, green and dark where the water reaches.
            const wet = Math.min(0.38, 0.5 * D), dark = shade(Q.c, 0.50).map((v, q) => v * [0.86, 0.98, 0.76][q]);
            m.as(Q.c, MAT.skin, Q.skin).stone(P(a, 0.02, wet - a.d), P(b, 0.02, wet - b.d), P(b, 0.02, -thick), P(a, 0.02, -thick), u0, u1, wet - D, -thick, shade(Q.c, 0.74));
            m.as(shade(Q.c, 0.74), MAT.skin, Q.skin).stone(P(a, 0.03, -a.d - 0.4), P(b, 0.03, -b.d - 0.4), P(b, 0.02, wet - b.d), P(a, 0.02, wet - a.d), u0, u1, -D - 0.4, wet - D, dark);
            if (r > 90 || D < 0.6 || read(2, a.x + a.nx * 9, a.y + a.ny * 9) < 0.5) return;      // (nobody moors in a brook)
            // A ladder, a ring, a bollard: each at its own spot of the map.
            // Now and then a flight of steps goes down to the water, wide enough to sit on.
            if (!fenced && hash(Math.round(w.X((a.x + b.x) / 2) / 9), Math.round(w.Y((a.y + b.y) / 2) / 9), 78) < 0.07) {
                const n = Math.max(3, Math.round(D / 0.17)), x = (a.x + b.x) / 2, y = (a.y + b.y) / 2, z = (a.z + b.z) / 2, half = Math.hypot(b.x - a.x, b.y - a.y) / 2;
                for (let k = 0; k < n; k++) { const o = (k + 1) * 0.16 + 0.02; m.as(shade(k > n - 4 ? Q.top.map((v, q) => v * [0.62, 0.68, 0.55][q]) : Q.top, 0.80 + 0.03 * (k % 2)), MAT.plain, 3).box(x - uy * o, y + ux * o, z - D - 0.4, z - (k + 0.55) * D / n, ux, uy, half, o); }
                return;
            }
            const l = lot(a, 75), iron = [52, 50, 48], mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, nx: -uy, ny: ux, z: (a.z + b.z) / 2 };
            if (Math.hypot(b.x - a.x, b.y - a.y) < 0.9) return;
            if (l < 0.035) {
                m.as([96, 78, 64]);
                for (const s of [-0.22, 0.22]) m.box(mid.x + ux * s - uy * 0.13, mid.y + uy * s + ux * 0.13, mid.z - D - 0.3, mid.z + 0.05, ux, uy, 0.022, 0.03);
                for (let h = -D + 0.15; h < -0.05; h += 0.28) m.box(mid.x - uy * 0.13, mid.y + ux * 0.13, mid.z + h, mid.z + h + 0.03, ux, uy, 0.22, 0.02, true);
            } else if (l < 0.10) m.as(iron).box(mid.x - uy * 0.06, mid.y + ux * 0.06, mid.z - 0.5, mid.z - 0.34, ux, uy, 0.07, 0.035, true);
            else if (l < 0.13 && D > 0.9 && !/japan|korea/.test(sunk.st.name)) m.as(iron).drum(mid.x + uy * 0.2, mid.y - ux * 0.2, mid.z + top, mid.z + top + 0.34, 0.10, 0.04).drum(mid.x + uy * 0.2, mid.y - ux * 0.2, mid.z + top + 0.30, mid.z + top + 0.40, 0.15, 0.03);
        });
    }
}

/**
 * The sheet that shows what is sunk: the terrain's own mesh where there is some of it, as much lower; `sink`: 1 a carriageway, 2 water, and how deep.
 * @param {{pos:Float32Array, normal:Int8Array, tone:Uint8Array, A:number, K:number}} terrain
 */
export function sunkSheet(terrain, sunk) {
    const { pos, normal, tone, A, K } = terrain, C = 4, M = 2 * Math.ceil((QUAY_M + 40) / C), parts = [];
    for (const [kind, far, depth, there] of [[1, sunk.high ? KERB_M + 3 : 0, sunk.drop, sunk.road], [2, sunk.far && QUAY_M + 3, sunk.deep, (x, y) => sunk.read(2, x, y)]]) {
        if (!far) continue;
        // Which squares of 4 m have any of it, summed up from the corner: a cell of the mesh asks for its box with four looks.
        const sum = new Int32Array((M + 1) * (M + 1)), slot = (v) => clamp(Math.floor(v / C + M / 2), 0, M - 1);
        for (let j = 0; j < M; j++) for (let i = 0, row = 0; i < M; i++) {
            const x = (i - M / 2) * C, y = (j - M / 2) * C;
            let on = 0;
            if (Math.hypot(x + C / 2, y + C / 2) < far + C) for (let q = 0; q < 25 && !on; q++) if (there(x + (q % 5) * C / 4, y + Math.floor(q / 5) * C / 4) > 0.2) on = 1;
            row += on;
            sum[(j + 1) * (M + 1) + i + 1] = sum[j * (M + 1) + i + 1] + row;
        }
        // (Paint lies on the carriageway to a hair; nothing does on the water, so four of the mesh's cells are one.)
        const at = new Map(), verts = [], index = [], wide = kind === 2 ? 4 : 1;
        const vert = (p) => { let i = at.get(p); if (i === undefined) { i = verts.length; at.set(p, i); verts.push(p); } return i; };
        for (let k = 0; k < K - 1 && Math.hypot(pos[3 * k * A], pos[3 * k * A + 1]) < far + 2; k++) for (let a = 0; a < A; a += wide) {
            const p = k * A + a, q = k * A + (a + wide) % A, c = [p, q, q + A, p + A], X = c.map((i) => pos[3 * i]), Y = c.map((i) => pos[3 * i + 1]);
            const i0 = slot(Math.min(...X)), i1 = slot(Math.max(...X)) + 1, j0 = slot(Math.min(...Y)) * (M + 1), j1 = (slot(Math.max(...Y)) + 1) * (M + 1);
            if (sum[j1 + i1] - sum[j0 + i1] - sum[j1 + i0] + sum[j0 + i0] === 0) continue;
            const [e, f, g, h] = c.map(vert);
            index.push(e, f, g, e, g, h);
        }
        parts.push({ kind, depth, verts, index });
    }
    const n = parts.reduce((s, p) => s + p.verts.length, 0);
    if (!n) return null;
    const out = { pos: new Float32Array(3 * n), normal: new Int8Array(4 * n), tone: new Uint8Array(4 * n), sink: new Float32Array(2 * n), index: new Uint32Array(parts.reduce((s, p) => s + p.index.length, 0)) };
    let v = 0, o = 0;
    for (const { kind, depth, verts, index } of parts) {
        for (const i of index) out.index[o++] = v + i;
        for (const p of verts) {
            const d = Math.max(0, depth(pos[3 * p], pos[3 * p + 1]));
            out.pos.set([pos[3 * p], pos[3 * p + 1], pos[3 * p + 2] - d], 3 * v);
            out.normal.set(normal.subarray(4 * p, 4 * p + 4), 4 * v);
            out.tone.set(tone.subarray(4 * p, 4 * p + 4), 4 * v);
            out.sink.set([kind, d], 2 * v++);
        }
    }
    return out;
}
