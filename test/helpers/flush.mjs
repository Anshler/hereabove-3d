// Faces that lie in one plane, one over the other, and look different: a screen shows now one, now the other (they flicker, or run into each other).
const clip = (P, a, b) => { const out = [], side = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]); P.forEach((p, i) => { const q = P[(i + 1) % P.length], s = side(p), t = side(q); if (s >= 0) out.push(p); if (s * t < 0) { const k = s / (s - t); out.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]); } }); return out; };
const areaOf = (P) => P.reduce((s, p, i) => { const q = P[(i + 1) % P.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;

/**
 * @param {object} mesh a finished one (geo/town.js Sheet) or a shape made ready (geo/solids.js) @param {number} within only as near as this (m)
 * @param {boolean} upright only walls: of what lies level a mesh does not say whether it is a top or an underside, and one thing may stand on another
 * @returns {{area:number, at:number[], a:number[], b:number[]}[]} the largest first
 */
export function flush({ pos, tone, index }, { within = Infinity, upright = false, gap = 0.00025 } = {}) {
    const w = tone.length / (pos.length / 3), planes = new Map(), out = [];
    for (let k = 0; k < index.length; k += 3) {
        const p = [0, 1, 2].map((q) => { const i = 3 * index[k + q]; return [pos[i], pos[i + 1], pos[i + 2]]; }), [a, b, c] = p;
        if (Math.hypot(a[0], a[1]) > within) continue;
        const u = b.map((v, i) => v - a[i]), v = c.map((t, i) => t - a[i]);
        let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const l = Math.hypot(...n);
        if (l < 1e-6 || (upright && Math.abs(n[2]) > 0.3 * l)) continue;
        n = n.map((t) => t / l);
        let d = n[0] * a[0] + n[1] * a[1] + n[2] * a[2];
        // (Of a town only what faces the viewer is drawn, wound either way.)
        if (upright && d > 0) { n = n.map((t) => -t); d = -d; }
        const i = w * index[k], q = { p, n, d, m: p[0].map((_, j) => (a[j] + b[j] + c[j]) / 3), look: [...tone.subarray(i, i + w)] };
        q.r = Math.max(...p.map((s) => Math.hypot(...s.map((t, j) => t - q.m[j]))));
        const key = n.map((t) => Math.round(t * 30)).join();
        planes.get(key)?.push(q) ?? planes.set(key, [q]);
    }
    for (const list of planes.values()) {
        list.sort((a, b) => a.d - b.d);
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length && list[j].d - list[i].d < 0.05; j++) {
            const q = list[i], o = list[j], n = q.n;
            if (Math.hypot(...q.m.map((t, k) => t - o.m[k])) > q.r + o.r || n[0] * o.n[0] + n[1] * o.n[1] + n[2] * o.n[2] < 0.9995 || o.p.some((p) => Math.abs(n[0] * p[0] + n[1] * p[1] + n[2] * p[2] - q.d) > gap)) continue;
            if (q.look.slice(3).join() === o.look.slice(3).join() && [0, 1, 2].every((k) => Math.abs(q.look[k] - o.look[k]) < 7)) continue;
            const s = Math.abs(n[2]) < 0.9 ? [-n[1], n[0], 0] : [0, -n[2], n[1]], l = Math.hypot(...s), A = s.map((t) => t / l), B = [n[1] * A[2] - n[2] * A[1], n[2] * A[0] - n[0] * A[2], n[0] * A[1] - n[1] * A[0]], flat = (p) => [A, B].map((e) => e[0] * p[0] + e[1] * p[1] + e[2] * p[2]);
            let P = q.p.map(flat); const R = o.p.map(flat);
            if (areaOf(P) < 0) P.reverse();
            if (areaOf(R) < 0) R.reverse();
            for (let k = 0; k < 3 && P.length > 2; k++) P = clip(P, R[k], R[(k + 1) % 3]);
            const area = P.length > 2 ? areaOf(P) : 0;
            if (area > 1e-5) out.push({ area, at: q.m.map((t) => Math.round(t * 100) / 100), a: q.look, b: o.look });
        }
    }
    return out.sort((a, b) => b.area - a.area);
}
