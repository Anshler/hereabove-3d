/**
 * Shapes with round edges and smooth normals, made once and set down many times: what stands so near in the street that a box would show (geo/vehicles.js, geo/kerbside.js).
 *
 * A Shape gathers flat pieces whose corners know the normal of the curved skin they are cut from. Skins come from grids of points (`grid`, and what is made of it: turned,
 * drawn along a path, bent); `cut` stamps an outline into them: the pieces inside get another material, sink in or fall out, and the edge is closed, true to a hair however
 * coarse the grid. `bake` makes arrays of it, `setDown` puts those into a Sheet (geo/town.js), turned and in a colour of their own.
 *
 * x forward, y left, z up, metres. Pure.
 * @module geo/solids
 */
const { min, max, hypot, abs, sin, cos, sqrt, PI, round } = Math, TAU = 2 * PI;

/** What a piece is of: colour (sRGB), material (geo/town.js MAT) and whether the thing's own paint takes the colour's place (1), or a shade of it. */
export const stuff = (rgb, mat = 0, dye = 0) => ({ rgb, mat, dye });

const lerp = (a, b, t) => { const c = new Array(8); for (let i = 0; i < 8; i++) c[i] = a[i] + (b[i] - a[i]) * t; return c; };
/** A smooth line through [x, y] pairs (monotone between them, x rising), flat beyond its ends. */
export function curve(pts) {
    const n = pts.length, d = [], m = [];
    for (let i = 0; i < n - 1; i++) d.push((pts[i + 1][1] - pts[i][1]) / (pts[i + 1][0] - pts[i][0]));
    for (let i = 0; i < n; i++) m.push(i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : 2 * d[i - 1] * d[i] / (d[i - 1] + d[i]));
    return (x) => {
        if (x <= pts[0][0]) return pts[0][1];
        if (x >= pts[n - 1][0]) return pts[n - 1][1];
        let i = 0;
        while (x > pts[i + 1][0]) i++;
        const h = pts[i + 1][0] - pts[i][0], t = (x - pts[i][0]) / h, a = t * t, b = a * t;
        return (2 * b - 3 * a + 1) * pts[i][1] + (b - 2 * a + t) * h * m[i] + (3 * a - 2 * b) * pts[i + 1][1] + (b - a) * h * m[i + 1];
    };
}

/** An outline [[a, b], …] counter-clockwise, with corners of radius `r` (as much of it as there is room for; one for all or one each) in `n` steps. */
export function rounded(poly, r, n = 3) {
    const out = [], N = poly.length;
    let area = 0;
    for (let i = 0; i < N; i++) { const p = poly[i], q = poly[(i + 1) % N]; area += p[0] * q[1] - q[0] * p[1]; }
    const list = area < 0 ? [...poly].reverse() : poly, radii = typeof r === 'number' ? null : area < 0 ? [...r].reverse() : r;
    for (let i = 0; i < N; i++) {
        const p = list[i], a = list[(i + N - 1) % N], b = list[(i + 1) % N], la = hypot(a[0] - p[0], a[1] - p[1]), lb = hypot(b[0] - p[0], b[1] - p[1]), R = radii ? radii[i] : r;
        const u = [(a[0] - p[0]) / la, (a[1] - p[1]) / la], v = [(b[0] - p[0]) / lb, (b[1] - p[1]) / lb], c = max(-1, min(1, u[0] * v[0] + u[1] * v[1])), half = Math.acos(c) / 2, t = min(R / Math.tan(half), 0.49 * la, 0.49 * lb);
        if (!(R > 0) || c < -0.985 || !(t > 1e-4)) { out.push(p); continue; }
        // (A bend of second order through both points of touch: round enough at this size.)
        const A = [p[0] + u[0] * t, p[1] + u[1] * t], B = [p[0] + v[0] * t, p[1] + v[1] * t], k = 1 - 0.55 * (1 - sin(half));
        for (let j = 0; j <= n; j++) { const s = j / n, w0 = (1 - s) ** 2, w1 = 2 * s * (1 - s) * k, w2 = s * s, w = w0 + w1 + w2; out.push([(w0 * A[0] + w1 * p[0] + w2 * B[0]) / w, (w0 * A[1] + w1 * p[1] + w2 * B[1]) / w]); }
    }
    return out;
}
/** An outline drawn in by `d` on every side (convex, counter-clockwise). */
export function shrunk(poly, d) {
    const N = poly.length;
    return poly.map((p, i) => {
        const a = poly[(i + N - 1) % N], b = poly[(i + 1) % N], l0 = hypot(p[0] - a[0], p[1] - a[1]) || 1, l1 = hypot(b[0] - p[0], b[1] - p[1]) || 1, n0 = [-(p[1] - a[1]) / l0, (p[0] - a[0]) / l0], n1 = [-(b[1] - p[1]) / l1, (b[0] - p[0]) / l1], k = max(1 + n0[0] * n1[0] + n0[1] * n1[1], 0.35);
        return [p[0] + (n0[0] + n1[0]) * d / k, p[1] + (n0[1] + n1[1]) * d / k];
    });
}
/** The convex outline round points, counter-clockwise. */
export function hull(pts) {
    const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]), half = (list) => { const h = []; for (const q of list) { while (h.length > 1 && (h[h.length - 1][0] - h[h.length - 2][0]) * (q[1] - h[h.length - 2][1]) - (h[h.length - 1][1] - h[h.length - 2][1]) * (q[0] - h[h.length - 2][0]) <= 1e-7) h.pop(); h.push(q); } h.pop(); return h; };
    return [...half(p), ...half(p.reverse())];
}
/** A circle, or as much of one as from angle a0 to a1. */
export const ringOf = (x, y, r, n, a0 = 0, a1 = TAU) => Array.from({ length: n + (a1 - a0 < TAU - 1e-6 ? 1 : 0) }, (_, i) => { const a = a0 + (a1 - a0) * i / n; return [x + r * cos(a), y + r * sin(a)]; });

/** Ways of looking at a skin for `cut`: which two of a corner's numbers are the outline's, and which pieces are meant. */
const SIDES = {
    left: { a: 0, b: 2, on: (p) => p.n[1] > 0.30 }, right: { a: 0, b: 2, on: (p) => p.n[1] < -0.30 },
    front: { a: 1, b: 2, on: (p) => p.n[0] > 0.12 }, back: { a: 1, b: 2, on: (p) => p.n[0] < -0.12 },
    top: { a: 0, b: 1, on: (p) => p.n[2] > 0.25 },
    nose: { a: 6, b: 2, on: (p) => p.n[0] > -0.05 }, tail: { a: 7, b: 2, on: (p) => p.n[0] < 0.05 },
};

/** Least and most of each of a piece's coordinates. */
const boxOf = (v) => { const B = new Float64Array(16); for (let k = 0; k < 8; k++) { let lo = v[0][k], hi = lo; for (let i = 1; i < v.length; i++) { const c = v[i][k]; if (c < lo) lo = c; else if (c > hi) hi = c; } B[2 * k] = lo; B[2 * k + 1] = hi; } return B; };

export class Shape {
    constructor() { this.parts = []; }

    /** A flat piece: corners [x, y, z, nx, ny, nz, …]. */
    piece(v, of, zone = '') {
        let nx = 0, ny = 0, nz = 0;
        for (let i = 1; i < v.length - 1; i++) {
            const a = v[0], b = v[i], c = v[i + 1], ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
            nx += uy * wz - uz * wy; ny += uz * wx - ux * wz; nz += ux * wy - uy * wx;
        }
        const l = hypot(nx, ny, nz);
        if (l < 1e-9) return this;
        this.parts.push({ v, of, zone, n: [nx / l, ny / l, nz / l], box: null });
        return this;
    }

    /** A flat piece whose corners take its own normal. */
    flat(pts, of, zone = '') {
        const [A, B] = pts, C = pts[pts.length - 1], n = [(B[1] - A[1]) * (C[2] - A[2]) - (B[2] - A[2]) * (C[1] - A[1]), (B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]), (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0])], l = hypot(...n) || 1;
        return this.piece(pts.map((p) => [p[0], p[1], p[2], n[0] / l, n[1] / l, n[2] / l, 0, 0]), of, zone);
    }

    /**
     * A skin over rows of points; its outside is where a row's direction turned to the next row's points (a × b). `wrap`: a row closes; `sharp`: rows at which it breaks;
     * `zone`, `of`: one for all or by row. A point may carry two more numbers (its way along the outline from the front, from the back).
     */
    grid(rows, { of, wrap = false, sharp = null, zone = '', flip = false }) {
        const H = rows.length, W = rows[0].length, N = wrap ? W : W - 1, low = new Float64Array(3 * W * H), high = sharp ? new Float64Array(3 * W * H) : low, at = (j, i) => rows[j][i % W], s = flip ? -1 : 1;
        const face = (a, b, c, to) => {
            const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2], x = s * (uy * wz - uz * wy), y = s * (uz * wx - ux * wz), z = s * (ux * wy - uy * wx);
            for (const [arr, o] of to) { arr[o] += x; arr[o + 1] += y; arr[o + 2] += z; }
        };
        for (let j = 0; j < H - 1; j++) for (let i = 0; i < N; i++) {
            const k = (i + 1) % W, a = at(j, i), b = at(j, k), c = at(j + 1, k), d = at(j + 1, i), A = [high, 3 * (j * W + i)], B = [high, 3 * (j * W + k)], C = [low, 3 * ((j + 1) * W + k)], D = [low, 3 * ((j + 1) * W + i)];
            face(a, b, c, [A, B, C]); face(a, c, d, [A, C, D]);
            face(b, c, d, [B, C, D]); face(a, b, d, [A, B, D]);
        }
        if (sharp) for (let j = 0; j < H; j++) if (!sharp.includes(j)) for (let o = 3 * j * W; o < 3 * (j + 1) * W; o++) low[o] = high[o] = low[o] + high[o];
        const corner = (j, i, arr) => { const p = at(j, i), o = 3 * (j * W + i % W), l = hypot(arr[o], arr[o + 1], arr[o + 2]) || 1; return [p[0], p[1], p[2], arr[o] / l, arr[o + 1] / l, arr[o + 2] / l, p[3] ?? 0, p[4] ?? 0]; };
        for (let j = 0; j < H - 1; j++) for (let i = 0; i < N; i++) {
            const a = corner(j, i, high), b = corner(j, i + 1, high), c = corner(j + 1, i + 1, low), d = corner(j + 1, i, low), m = Array.isArray(of) ? of[j] : of, z = Array.isArray(zone) ? zone[j] : zone;
            if (!m) continue;
            if (flip) this.piece([a, c, b], m, z).piece([a, d, c], m, z); else this.piece([a, b, c], m, z).piece([a, c, d], m, z);
        }
        return this;
    }

    /** A shape turned round an axis through `o` along `d`: rows of [how far along it, radius]. */
    turned(o, d, rows, n, of, { sharp = null, zone = '', a0 = 0 } = {}) {
        const l = hypot(...d), [x, y, z] = d.map((v) => v / l), h = abs(z) < 0.9 ? [0, 0, 1] : [1, 0, 0];
        let u = [h[1] * z - h[2] * y, h[2] * x - h[0] * z, h[0] * y - h[1] * x];
        const k = hypot(...u);
        u = u.map((v) => v / k);
        const w = [y * u[2] - z * u[1], z * u[0] - x * u[2], x * u[1] - y * u[0]];
        return this.grid(rows.map(([t, r]) => Array.from({ length: n }, (_, i) => { const a = a0 + i * TAU / n, c = cos(a) * r, s = sin(a) * r; return [o[0] + x * t + u[0] * c + w[0] * s, o[1] + y * t + u[1] * c + w[1] * s, o[2] + z * t + u[2] * c + w[2] * s]; })), { of, wrap: true, sharp, zone });
    }

    /** A tube along points, `r` thick (one for all or one each), its ends shut. */
    tube(pts, r, n, of, ends = true) {
        const rows = [], N = pts.length;
        let u = null;
        for (let i = 0; i < N; i++) {
            const p = pts[i], a = pts[max(i - 1, 0)], b = pts[min(i + 1, N - 1)], l = hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1, d = [(b[0] - a[0]) / l, (b[1] - a[1]) / l, (b[2] - a[2]) / l], R = typeof r === 'number' ? r : r[i];
            u ??= abs(d[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
            const k = u[0] * d[0] + u[1] * d[1] + u[2] * d[2];
            u = [u[0] - k * d[0], u[1] - k * d[1], u[2] - k * d[2]];
            const q = hypot(...u) || 1;
            u = u.map((v) => v / q);
            const w = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]], ring = (rr, off = 0) => Array.from({ length: n }, (_, j) => { const c = cos(j * TAU / n) * rr, s = sin(j * TAU / n) * rr; return [p[0] + d[0] * off + u[0] * c + w[0] * s, p[1] + d[1] * off + u[1] * c + w[1] * s, p[2] + d[2] * off + u[2] * c + w[2] * s]; });
            if (ends && i === 0) rows.push(ring(0, -0.25 * R), ring(0.72 * R, -0.18 * R));
            rows.push(ring(R));
            if (ends && i === N - 1) rows.push(ring(0.72 * R, 0.18 * R), ring(0, 0.25 * R));
        }
        return this.grid(rows, { of, wrap: true });
    }

    /**
     * A skin over cross sections one after the other: each {x, y, z: its middle, w, h: half as wide and high, e: how square (2 an ellipse, 6 nearly a box), t: tilt about y (radians), f: how far its underside is cut flat, 0…1}, across y and z.
     */
    loft(list, n, of, { ends = true, sharp = null, zone = '' } = {}) {
        const ring = ({ x, y = 0, z, w, h, e = 2.6, t = 0, f = 0 }) => Array.from({ length: n }, (_, i) => {
            const a = (i + 0.5) * TAU / n, c = cos(a), s = sin(a), p = 2 / e, Y = w * Math.sign(c) * abs(c) ** p;
            let Z = h * Math.sign(s) * abs(s) ** p;
            if (Z < 0) Z *= 1 - f;
            return [x + Z * sin(t), y + Y, z + Z * cos(t)];
        });
        const rows = list.map(ring), cap = (r) => { const m = r.reduce((s, p) => [s[0] + p[0] / n, s[1] + p[1] / n, s[2] + p[2] / n], [0, 0, 0]); return r.map(() => m); };
        if (ends) { rows.unshift(cap(rows[0])); rows.push(cap(rows[rows.length - 1])); }
        return this.grid(rows, { of, wrap: true, sharp: ends ? [1, rows.length - 2, ...(sharp ?? []).map((j) => j + 1)] : sharp, zone, flip: list[list.length - 1].x < list[0].x });
    }

    /** A box with bevelled edges about `o`, half sizes `h`, turned by `yaw` about z and `lean` about its own y. */
    block(o, h, of, { r = 0.01, yaw = 0, lean = 0, roll = 0, zone = '', open = false } = {}) {
        const [X, Y, Z] = h, q = min(r, 0.49 * X * 2, 0.49 * Y * 2, 0.49 * Z * 2, X, Y, Z), c = cos(yaw), s = sin(yaw), cl = cos(lean), sl = sin(lean), cr = cos(roll), sr = sin(roll);
        const put = ([x, y, z]) => { const y1 = y * cr - z * sr, z1 = y * sr + z * cr, x1 = x * cl + z1 * sl, z2 = z1 * cl - x * sl; return [x1 * c - y1 * s, x1 * s + y1 * c, z2]; };
        const V = (sx, sy, sz, k) => { const p = put([sx * (X - (k === 0 ? 0 : q)), sy * (Y - (k === 1 ? 0 : q)), sz * (Z - (k === 2 ? 0 : q))]), n = put([k === 0 ? sx : 0, k === 1 ? sy : 0, k === 2 ? sz : 0]); return [o[0] + p[0], o[1] + p[1], o[2] + p[2], ...n, 0, 0]; };
        const quad = (a, b, d, e) => { const p = this.parts.length; this.piece([a, b, d, e], of, zone); const g = this.parts[p]; if (g && g.n[0] * a[3] + g.n[1] * a[4] + g.n[2] * a[5] + g.n[0] * d[3] + g.n[1] * d[4] + g.n[2] * d[5] < 0) { g.v.reverse(); g.n = g.n.map((v) => -v); } };
        for (const e of [-1, 1]) {
            quad(V(e, -1, -1, 0), V(e, 1, -1, 0), V(e, 1, 1, 0), V(e, -1, 1, 0));
            quad(V(-1, e, -1, 1), V(1, e, -1, 1), V(1, e, 1, 1), V(-1, e, 1, 1));
            if (!open || e > 0) quad(V(-1, -1, e, 2), V(1, -1, e, 2), V(1, 1, e, 2), V(-1, 1, e, 2));
            if (q <= 0) continue;
            for (const g of [-1, 1]) {
                quad(V(e, g, -1, 0), V(e, g, 1, 0), V(e, g, 1, 1), V(e, g, -1, 1));
                if (!open || g > 0) { quad(V(e, -1, g, 0), V(e, 1, g, 0), V(e, 1, g, 2), V(e, -1, g, 2)); quad(V(-1, e, g, 1), V(1, e, g, 1), V(1, e, g, 2), V(-1, e, g, 2)); for (const i of [-1, 1]) quad(V(e, i, g, 0), V(e, i, g, 1), V(e, i, g, 2), V(e, i, g, 2)); }
            }
        }
        return this;
    }

    /** Everything put in by `make` so far is turned about z, moved, scaled: `from`: the first part it is about. */
    move(from, [dx, dy, dz], yaw = 0, k = 1) {
        const c = cos(yaw), s = sin(yaw);
        for (let i = from; i < this.parts.length; i++) {
            const p = this.parts[i];
            p.box = null;
            p.v = p.v.map(([x, y, z, nx, ny, nz, a, b]) => [(x * c - y * s) * k + dx, (x * s + y * c) * k + dy, z * k + dz, nx * c - ny * s, nx * s + ny * c, nz, a, b]);
            p.n = [p.n[0] * c - p.n[1] * s, p.n[0] * s + p.n[1] * c, p.n[2]];
        }
        return this;
    }

    /**
     * Stamps a convex outline (in the two coordinates of `side`) through the skin seen from there. What lies inside becomes `of` (null: falls out), sinks `deep` metres in
     * (along its normals, or along `along`) or stands out (`raise`); `edge`: what the sides of that are of; `over`: what is left at the old level as well (a pane before its hollow). `zones`: only these. @returns {number} how many pieces it met
     */
    cut(side, poly, of, { deep = 0, along = null, edge = null, zones = null, over = null, raise = 0 } = {}) {
        const { a, b, on } = SIDES[side], n = poly.length, out = [], more = [];
        if (poly.reduce((s, p, i) => { const q = poly[(i + 1) % n]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) < 0) poly = [...poly].reverse();
        let met = 0, a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
        for (const p of poly) { a0 = min(a0, p[0]); a1 = max(a1, p[0]); b0 = min(b0, p[1]); b1 = max(b1, p[1]); }
        const E = poly.map((p, i) => { const q = poly[(i + 1) % n], l = hypot(q[0] - p[0], q[1] - p[1]) || 1; return [-(q[1] - p[1]) / l, (q[0] - p[0]) / l, 0].map((v, k, s) => (k < 2 ? v : -(s[0] * p[0] + s[1] * p[1]))); });
        /** Cuts a ring of corners by a line: [inside, outside]; new corners on it are marked by `on`. */
        const split = (v, [p, q, r]) => {
            const d = v.map((c) => { const h = p * c[a] + q * c[b] + r; return abs(h) < 1e-6 ? 0 : h; }), inn = [], off = [];
            for (let i = 0; i < v.length; i++) {
                const j = (i + 1) % v.length;
                if (d[i] >= 0) inn.push(v[i]);
                if (d[i] <= 0) off.push(v[i]);
                if ((d[i] > 0 && d[j] < 0) || (d[i] < 0 && d[j] > 0)) { const m = lerp(v[i], v[j], d[i] / (d[i] - d[j])); inn.push(m); off.push(m); }
            }
            return [d.some((h) => h > 0) ? inn : null, d.some((h) => h < 0) ? off : null];
        };
        for (const g of this.parts) {
            if ((zones && !zones.includes(g.zone)) || !on(g)) { out.push(g); continue; }
            const B = g.box ??= boxOf(g.v);
            if (B[2 * a + 1] <= a0 || B[2 * a] >= a1 || B[2 * b + 1] <= b0 || B[2 * b] >= b1) { out.push(g); continue; }
            let v = g.v;
            const rest = [];
            for (const e of E) { const [inn, off] = split(v, e); v = inn; if (!v || v.length < 3) { v = null; break; } if (off && off.length > 2) rest.push(off); }
            if (!v) { out.push(g); continue; }
            met++;
            for (const o of rest) out.push({ v: o, of: g.of, zone: g.zone, n: g.n, box: null });
            const sink = (c) => (deep || raise ? (along ? [c[0] + along[0] * deep, c[1] + along[1] * deep, c[2] + along[2] * deep, ...c.slice(3)] : [c[0] - c[3] * (deep - raise), c[1] - c[4] * (deep - raise), c[2] - c[5] * (deep - raise), ...c.slice(3)]) : c), low = v.map(sink);
            if (of) more.push({ v: low, of, zone: g.zone === '' ? '' : `${g.zone}*`, n: g.n, box: null });
            if (over) more.push({ v, of: over, zone: '', n: g.n, box: null });
            if (edge) for (let i = 0; i < v.length; i++) {
                const j = (i + 1) % v.length, p = v[i], q = v[j];
                if (!E.some(([x, y, r]) => abs(x * p[a] + y * p[b] + r) < 1e-5 && abs(x * q[a] + y * q[b] + r) < 1e-5)) continue;
                const s = this.parts.length;
                this.flat([p, q, low[j], low[i]].map((c) => c.slice(0, 3)), edge, 'edge');
                if (this.parts.length > s) more.push(this.parts.pop());
            }
        }
        this.parts = out;
        this.parts.push(...more);
        return met;
    }

    /** The outermost point of the skin at `p` in the coordinates of `side`: [x, y, z, nx, ny, nz], or null. */
    spot(side, p, zones = null) {
        const { a, b, on } = SIDES[side];
        let best = null, far = -Infinity;
        for (const g of this.parts) {
            if ((zones && !zones.includes(g.zone)) || !on(g)) continue;
            const K = g.box ??= boxOf(g.v);
            if (K[2 * a] > p[0] || K[2 * a + 1] < p[0] || K[2 * b] > p[1] || K[2 * b + 1] < p[1]) continue;
            for (let i = 1; i + 1 < g.v.length; i++) {
                const A = g.v[0], B = g.v[i], C = g.v[i + 1], d = (B[a] - A[a]) * (C[b] - A[b]) - (C[a] - A[a]) * (B[b] - A[b]);
                if (abs(d) < 1e-12) continue;
                const s = ((p[0] - A[a]) * (C[b] - A[b]) - (C[a] - A[a]) * (p[1] - A[b])) / d, t = ((B[a] - A[a]) * (p[1] - A[b]) - (p[0] - A[a]) * (B[b] - A[b])) / d;
                if (s < -1e-6 || t < -1e-6 || s + t > 1.000001) continue;
                const c = A.slice(0, 6).map((v, k) => v + (B[k] - v) * s + (C[k] - v) * t), out = c[0] * g.n[0] + c[1] * g.n[1] + c[2] * g.n[2];
                if (out > far) { far = out; best = c; }
            }
        }
        return best;
    }

    /** A line of width w along points in the coordinates of `side`: a gap between two panels, a strip. */
    line(side, pts, w, of, more) {
        for (let i = 0; i + 1 < pts.length; i++) {
            const [x, y] = pts[i], [X, Y] = pts[i + 1], l = hypot(X - x, Y - y), u = (X - x) / l * w / 2, v = (Y - y) / l * w / 2, s = i ? 1 : 0, e = i + 2 < pts.length ? 1 : 0;
            this.cut(side, [[x - u * s + v, y - v * s - u], [X + u * e + v, Y + v * e - u], [X + u * e - v, Y + v * e + u], [x - u * s - v, y - v * s + u]], of, more);
        }
        return this;
    }

    /** The finished arrays. Equal corners of one stuff are one. Pieces of the materials in `apart` go to a second index (glass, which is drawn over the rest). */
    bake(apart = []) {
        const pos = [], nor = [], tone = [], uv = [], index = [], second = [], seen = new Map(), kinds = new Map();
        let x0 = Infinity, x1 = -Infinity, y1 = 0, z1 = 0;
        for (const { v, of, n } of this.parts) {
            const to = apart.includes(of.mat) ? second : index;
            if (!kinds.has(of)) kinds.set(of, kinds.size);
            const id = kinds.get(of), ids = v.map((c) => {
                // (A normal that looks away from its own piece would turn dark at a silhouette.)
                let nx = c[3], ny = c[4], nz = c[5];
                const k = nx * n[0] + ny * n[1] + nz * n[2];
                if (k < 0.15) { nx += n[0] * (0.2 - k); ny += n[1] * (0.2 - k); nz += n[2] * (0.2 - k); }
                const l = hypot(nx, ny, nz) || 1, X = round(nx / l * 127), Y = round(ny / l * 127), Z = round(nz / l * 127);
                // (Two whole numbers under 2^53 say it all: where it is to a quarter of a millimetre, and which way and of what.)
                const at = ((round(c[0] * 4e3) + 65536) * 131072 + round(c[1] * 4e3) + 65536) * 131072 + round(c[2] * 4e3) + 65536, what = (((id * 256 + X + 128) * 256 + Y + 128) * 256) + Z + 128;
                let same = seen.get(at);
                if (!same) seen.set(at, same = []);
                for (let k = 0; k < same.length; k += 2) if (same[k] === what) return same[k + 1];
                const i = pos.length / 3;
                same.push(what, i);
                pos.push(c[0], c[1], c[2]); nor.push(X, Y, Z); tone.push(...of.rgb.map((t) => max(0, min(255, round(t)))), of.mat, of.dye); uv.push(c[0], c[2]);
                x0 = min(x0, c[0]); x1 = max(x1, c[0]); y1 = max(y1, abs(c[1])); z1 = max(z1, c[2]);
                return i;
            });
            for (let i = 1; i + 1 < ids.length; i++) if (ids[0] !== ids[i] && ids[i] !== ids[i + 1] && ids[0] !== ids[i + 1]) to.push(ids[0], ids[i], ids[i + 1]);
        }
        return { pos: Float32Array.from(pos), nor: Int8Array.from(nor), tone: Uint8Array.from(tone), uv: Float32Array.from(uv), index: Uint32Array.from(index), glass: Uint32Array.from(second), n: pos.length / 3, tris: (index.length + second.length) / 3, x0, x1, half: y1, high: z1 };
    }
}

/**
 * Sets a baked shape down in a Sheet: its origin at (x, y, z), its axes F (forward), L (left), U (up), as unit vectors. `paint`: its own colour; `par`: the parameter all of it gets; `k`: scale along the three (one below 0: in a mirror).
 * `glass` (a second Sheet), `as`: where its second index goes, and as what kind.
 */
export function setDown(m, shape, [x, y, z], F, L, U, paint, par = 0, { k = null, glass = null, as = 0, tint = null } = {}) {
    const { pos, nor, tone, uv, index, n } = shape, [kx, ky, kz] = k ?? [1, 1, 1], P = [0, 0, 0], fixed = m.c, put = (sheet, list, kind) => {
        const map = new Int32Array(n).fill(-1);
        const at = (i) => {
            if (map[i] >= 0) return map[i];
            const a = pos[3 * i] * kx, b = pos[3 * i + 1] * ky, c = pos[3 * i + 2] * kz, p = nor[3 * i] / 127 * Math.sign(kx), q = nor[3 * i + 1] / 127 * Math.sign(ky), r = nor[3 * i + 2] / 127 * Math.sign(kz), d = tone[5 * i + 4];
            sheet.c = P;
            for (let j = 0; j < 3; j++) P[j] = d === 1 ? paint[j] : d > 1 ? paint[j] * d / 128 : tone[5 * i + j];
            if (kind && tint) for (let j = 0; j < 3; j++) P[j] = tint[j];
            sheet.mat = kind || tone[5 * i + 3];
            sheet.par = par;
            return (map[i] = sheet.vert(x + F[0] * a + L[0] * b + U[0] * c, y + F[1] * a + L[1] * b + U[1] * c, z + F[2] * a + L[2] * b + U[2] * c, F[0] * p + L[0] * q + U[0] * r, F[1] * p + L[1] * q + U[1] * r, F[2] * p + L[2] * q + U[2] * r, uv[2 * i], uv[2 * i + 1]));
        };
        // (In a mirror what ran left round runs right round: its outside must stay outside.)
        for (let i = 0, j = kx * ky * kz < 0 ? 2 : 1; i < list.length; i += 3) sheet.tri(at(list[i]), at(list[i + j]), at(list[i + 3 - j]));
    };
    put(m, index, 0);
    m.c = fixed;
    if (glass && shape.glass.length) { const c = glass.c; put(glass, shape.glass, as); glass.c = c; }
    return m;
}
/** The axes of something that stands at an angle on sloping ground: `z` (x, y) its height; (u, v) forward; `a`, `b`: half how far apart it touches the ground along and across. @returns {number[][]} [origin, F, L, U] */
export function poseOn(z, x, y, u, v, a, b) {
    const h = (s, t) => z(x + u * a * s - v * b * t, y + v * a * s + u * b * t), p = h(1, 1), q = h(1, -1), r = h(-1, 1), s = h(-1, -1), up = (p + q - r - s) / (4 * a), side = (p + r - q - s) / (4 * b);
    const lf = sqrt(1 + up * up), F = [u / lf, v / lf, up / lf], ll = sqrt(1 + side * side), l0 = [-v / ll, u / ll, side / ll], d = F[0] * l0[0] + F[1] * l0[1] + F[2] * l0[2], l1 = [l0[0] - d * F[0], l0[1] - d * F[1], l0[2] - d * F[2]], k = hypot(...l1), L = l1.map((c) => c / k);
    return [[x, y, (p + q + r + s) / 4], F, L, [F[1] * L[2] - F[2] * L[1], F[2] * L[0] - F[0] * L[2], F[0] * L[1] - F[1] * L[0]]];
}
