/**
 * What carries a bridge over calm water: arches of stone or a flat deck on piers, open below, so that one sees the river go on under it. The map says only that there is a bridge, where, and which class of
 * street it carries; how high it is comes from its ends (geo/lay.js), and how it is built is what is usual there (region, length, height).
 *
 * The deck's top is the ground itself, its edge with coping and railing runs along the water's outline (geo/sunk.js quays). Here is what hangs under it: the faces to both sides, the underside and the piers.
 * All of it follows one line, how high the underside is at a spot, that is the same for every carriageway of a bridge and every piece the map cuts it into.
 *
 * Pure (worker, Node).
 * @module geo/bridges
 */
import { NOWHERE, gridOf, hash } from './anchor.js';
import { MAT, SKIN } from './town.js';

const { min, max, abs, hypot, floor, ceil, round, sqrt } = Math, clamp = (x, a, b) => min(b, max(a, x));
/** How many bridges of a region's towns are arches of stone or brick, where they are neither long nor low. */
const ARCHES = { france: 0.8, britain: 0.75, mediterranean: 0.8, aegean: 0.7, alps: 0.55, north: 0.6, maghreb: 0.5, world: 0.35, latin: 0.3, america: 0.2, iceland: 0.1, southasia: 0.25 };
const CONCRETE = [156, 153, 146];
/** So far (m) on both sides of a street's middle its bridge may reach. */
const WIDE = 14, PAST = 4;
/** Its line is followed in steps of so many metres, by how far off (m) it is. */
export const spanSteps = (r) => (r < 70 ? 0.4 : r < 130 ? 0.8 : 1.6);

/** The bridges of the map that belong together: carriageways side by side, and the pieces of one that lie end to end. @returns {object[][]} ways */
export function bridgesOf(ways) {
    const n = ways.length, of = ways.map((_, i) => i), root = (i) => { while (of[i] !== i) i = of[i]; return i; };
    const off = (x, y, way) => { let d = Infinity; for (const { line: [ax, ay, bx, by, l] } of way.segs) { const t = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / (l * l || 1), 0, 1); d = min(d, hypot(x - ax - (bx - ax) * t, y - ay - (by - ay) * t)); } return d; };
    const near = (a, b) => [[a.pts[0], a.pts[1]], [a.pts.at(-2), a.pts.at(-1)]].some(([x, y]) => off(x, y, b) < 25);
    for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) if (root(i) !== root(j) && (near(ways[i], ways[j]) || near(ways[j], ways[i]))) of[root(i)] = root(j);
    return ways.filter((_, i) => root(i) === i).map((_, g, roots) => ways.filter((_, i) => ways[root(i)] === roots[g]));
}

/** Whether a spot lies in one of some areas (each a list of rings). */
function insideOf(areas) {
    const boxes = areas.map((r) => { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (const q of r) for (let i = 0; i < q.length; i += 2) { b[0] = min(b[0], q[i]); b[1] = min(b[1], q[i + 1]); b[2] = max(b[2], q[i]); b[3] = max(b[3], q[i + 1]); } return b; });
    return (x, y) => areas.some((r, k) => {
        const b = boxes[k];
        if (x < b[0] || y < b[1] || x > b[2] || y > b[3]) return false;
        let inside = false;
        for (const q of r) for (let i = 0, j = q.length - 2; i < q.length; j = i, i += 2) if ((q[i + 1] > y) !== (q[j + 1] > y) && x < q[i] + (y - q[i + 1]) / (q[j + 1] - q[i + 1]) * (q[j] - q[i])) inside = !inside;
        return inside;
    });
}

/** An area of the map that is a bridge (a square over a river), as if it were a street along the longest line in it. */
function broad(rings) {
    const r = rings[0];
    let l = 0, line = null;
    for (let i = 0; i < r.length; i += 2) for (let j = 0; j < i; j += 2) { const d = hypot(r[i] - r[j], r[i + 1] - r[j + 1]); if (d > l) { l = d; line = [r[j], r[j + 1], r[i], r[i + 1], d]; } }
    return line && { pts: line.slice(0, 4), segs: [{ line, half: 1 }], half: 1, cls: 'square', bridge: true, rings };
}

/**
 * @param {{map:object, st:object, deep:Function, ground:Function, read:Function, far:number, wall:number[], skin:number, top:number[], fill?:Function, w?:object}} o `deep`, `read`: geo/sunk.js; `ground`: the drawn terrain; `far`: calm water lies lower as far (m) as that;
 *   `wall`, `skin`, `top`: the stone of the quays there
 * @returns {{under:Function, build:(m:object) => void, below:number[], look:(b:object) => object}} `under` (x, y, and which way the open water is): the underside of the bridge whose edge that is, {z, solid: a pier or an abutment, water, arch}; null: none, but a quay.
 *   `below`: x, y, … of the water under decks
 */
export function spansOf({ map, st, deep, ground, read, far, wall, skin, top, fill = null, w = NOWHERE }) {
    const wet = insideOf(map.water.filter((r) => r.cls !== 'swimming_pool')), all = [], below = [], near = ({ line: [ax, ay, bx, by, l] }) => hypot(ax + bx, ay + by) / 2 - l / 2 < far;
    const decks = [...map.ways.filter((q) => q.bridge && q.segs.some(near)), ...(map.roads ?? []).filter((q) => !q.line && q.bridge).map((q) => broad(q.rings)).filter((q) => q && q.segs.some(near))];
    for (const ways of bridgesOf(decks)) {
        // Its own axis: between the two of its ends that lie farthest apart, always counted the same way. (A street says more of it than a square.)
        const lines = ways.some((q) => !q.rings) ? ways.filter((q) => !q.rings) : ways, ends = lines.flatMap(({ pts: p }) => [[p[0], p[1]], [p.at(-2), p.at(-1)]]);
        let most = 0, u = null;
        for (const a of ends) for (const b of ends) { const l = hypot(b[0] - a[0], b[1] - a[1]), x = b[0] - a[0], y = b[1] - a[1]; if (l > most + 0.01 && (x > 1e-6 || (abs(x) <= 1e-6 && y > 0))) { most = l; u = [x / l, y / l]; } }
        if (!u) continue;
        const along = (x, y) => x * u[0] + y * u[1], across = (x, y) => y * u[0] - x * u[1];
        let from = Infinity, to = -Infinity, o0 = Infinity, o1 = -Infinity, D = 0, X = 0, Y = 0;
        const ask = (ax, ay, bx, by) => { const l = hypot(bx - ax, by - ay); for (let t = 0; t <= l; t += min(1, max(l, 0.01))) { const x = ax + (bx - ax) * t / (l || 1), y = ay + (by - ay) * t / (l || 1); if (!wet(x, y)) continue; const s = along(x, y); if (s < from) { from = s; X = x; Y = y; } to = max(to, s); if (hypot(x, y) < far) { const d = deep(x, y); if (d > D) D = d; } } };
        const wide = (x, y, m) => { o0 = min(o0, across(x, y) - m); o1 = max(o1, across(x, y) + m); };
        for (const way of ways) {
            if (way.rings) { const r = way.rings[0]; for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; ask(r[i], r[i + 1], r[j], r[j + 1]); wide(r[i], r[i + 1], 1.5); } continue; }
            for (const { line: [ax, ay, bx, by], half } of way.segs) { ask(ax, ay, bx, by); wide(ax, ay, half + WIDE); wide(bx, by, half + WIDE); }
        }
        // (From land to land. A stub out to a jetty is walled up to its edge like the quay.)
        const dry = ends.filter(([x, y]) => !wet(x, y)).map(([x, y]) => along(x, y));
        if (!(to - from > 2) || !(D > 0.1) || (to - from < 60 && !(min(...dry) < from + 3 && max(...dry) > to - 3) && !ways.some((q) => q.rings))) continue;
        const long = to - from, lot = hash(round(w.X(X) / 4), round(w.Y(Y) / 4), 81), heavy = ways.some((q) => /motorway|trunk|rail/.test(q.cls));
        const arch = D > 1.9 && long < 170 && !heavy && lot < (ARCHES[st.name] ?? 0.1), count = max(1, round(long / (arch ? clamp(5 * D, 7, 20) : clamp(8 * D, 12, 30)))), span = long / count, pier = count < 2 && !arch ? 0 : arch ? clamp(0.09 * span, 0.7, 2) : 0.9;
        all.push({ ways, along, across, u, from, to, o0, o1, span, count, pier, arch, thick: arch ? 0.6 : clamp(span / 22, 0.35, 1.3) });
    }
    const at = (b, x, y) => {
        const s = (b.along(x, y) - b.from) / b.span, k = clamp(floor(s), 0, b.count - 1), t = (s - k - 0.5) * b.span, a = b.span / 2 - b.pier / 2, z = ground(x, y), d = deep(x, y), water = z - d;
        // (An abutment stands where its water ends: past that all is solid.)
        if (abs(t) >= a) return { z: water - 0.4, solid: true, water, arch: b.arch, b };
        const crown = z - min(b.thick, 0.4 * d), spring = water + 0.25 * (crown - water);
        return { z: b.arch ? spring + (crown - spring) * sqrt(1 - (t / a) ** 2) : crown, solid: false, water, arch: b.arch, b };
    };
    // (The outline is asked at some ten thousand spots: from a map of half metres.)
    let sea = wet;
    if (fill && all.length) { const G = gridOf(w, 4 * Math.ceil(far) + 8, 0.5), { n, cell, u, v } = G, a = new Uint8Array(n * n); for (const r of map.water) if (r.cls !== 'swimming_pool') fill(r, n, cell, (i) => { a[i] = 1; }, u, v); sea = (x, y) => { const i = floor(x / cell + u), j = floor(y / cell + v); return i >= 0 && j >= 0 && i < n && j < n && a[j * n + i] === 1; }; }
    const inside = all.map((b) => { const areas = b.ways.filter((q) => q.rings), is = insideOf(areas.map((q) => q.rings)), lines = b.ways.filter((q) => !q.rings); return (x, y) => lines.some((way) => way.segs.some(({ line: [ax, ay, bx, by, l], half }) => { const t = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / (l * l || 1), 0, 1); return hypot(x - ax - (bx - ax) * t, y - ay - (by - ay) * t) < half + WIDE; })) || is(x, y); });
    const face = (b) => (b.arch ? { c: wall, skin, edge: top } : { c: CONCRETE, skin: SKIN.concrete, edge: CONCRETE });
    return {
        below, look: face,
        under(x, y, nx = 0, ny = 0) {
            // (Where land is right behind the edge there is no bridge but a quay.)
            const X = x - nx * 1.2, Y = y - ny * 1.2;
            if (!wet(X, Y)) return null;
            for (let i = 0; i < all.length; i++) if (inside[i](X, Y)) return at(all[i], x, y);
            return null;
        },
        build(m) {
            all.forEach((b, g) => {
                const { c, skin } = face(b), dark = c.map((v) => v * 0.64), deepest = c.map((v) => v * 0.52), { u, o0, o1 } = b, P = (s, o) => [u[0] * s - u[1] * o, u[1] * s + u[0] * o], O = clamp(0, o0, o1);
                // Row by row along it: from where to where the deck reaches over water, whatever its outline; `bank`: what ends it is land.
                let last = null;
                for (let s = b.from - PAST; ;) {
                    const r = hypot(s, O), step = spanSteps(r), fine = r < 70 ? 0.25 : 0.5, row = [];
                    if (r < far) for (let o = o0, open = null; ; o += fine) {
                        const [x, y] = P(s, o), off = hypot(x, y) >= far, w1 = !off && sea(x, y), on = o < o1 && w1 && read(2, x, y) < 0.5 && inside[g](x, y);
                        if (on && !open) { open = { a: o - 0.12, bankA: o > o0 && !sea(...P(s, o - fine)) }; row.push(open); }
                        if (!on && open) { open.z = o - fine + 0.12; open.bankZ = !w1 && !off; open = null; }
                        if (o >= o1) break;
                    }
                    const point = (R, o) => { const [x, y] = P(R.s, o), h = at(b, x, y); return { x, y, h, up: ground(x, y) - 0.3, lie: [x, y, h.z], foot: [x, y, h.water - 0.4], top: [x, y, ground(x, y) - 0.3] }; };
                    const now = { s, row }, put = (tone, foot, A, B, C, E, along0, along1, wide) => m.at(A[0], A[1], WIDE).as(tone, MAT.skin, skin).stone(A, B, C, E, 0, wide, along0, along1, foot);
                    const wallAcross = (R, a, z, back) => { const n = max(1, ceil((z - a) / 8)); for (let k = 0; k < n; k++) { const p = point(R, a + (z - a) * k / n), q = point(R, a + (z - a) * (k + 1) / n); if (back) put(dark, deepest, q.foot, p.foot, p.top, q.top, 0, 3, (z - a) / n); else put(dark, deepest, p.foot, q.foot, q.top, p.top, 0, 3, (z - a) / n); } };
                    const mate = (list, q) => list.find((p) => min(p.z, q.z) - max(p.a, q.a) > 0.3);
                    for (const q of row) {
                        for (let k = 0, n = max(1, ceil((q.z - q.a) / 2)); k <= n; k++) below.push(...P(s, q.a + (q.z - q.a) * k / n));
                        const p = last && mate(last.row, q);
                        if (!p) { if (!sea(...P(s - step, (q.a + q.z) / 2))) wallAcross(now, q.a, q.z, false); continue; }
                        // (Where it widens or splits, each goes on from what lies before it.)
                        const a = abs(p.a - q.a) < 2.5 ? p.a : clamp(q.a, p.a, p.z), z = abs(p.z - q.z) < 2.5 ? p.z : clamp(q.z, p.a, p.z), n = max(1, ceil((q.z - q.a) / 6)), t0 = last.s % 300, t1 = t0 + s - last.s;
                        let A = point(last, a), C = point(now, q.a);
                        if (q.bankA && p.bankA) put(dark, deepest, C.foot, A.foot, A.top, C.top, 0, 3, s - last.s);
                        for (let k = 1; k <= n; k++) {
                            const B = point(last, a + (z - a) * k / n), E = point(now, q.a + (q.z - q.a) * k / n), low = (v) => (v.h.solid ? deepest : dark);
                            if (!(A.h.solid && B.h.solid && C.h.solid && E.h.solid)) put(low(C), low(A), A.lie, B.lie, E.lie, C.lie, t0, t1, (q.z - q.a) / n);
                            A = B; C = E;
                        }
                        if (q.bankZ && p.bankZ) put(dark, deepest, A.foot, C.foot, C.top, A.top, 0, 3, s - last.s);
                    }
                    // Where the water ends under it a wall goes down.
                    if (last) for (const p of last.row) if (!mate(row, p) && !sea(...P(s, (p.a + p.z) / 2))) wallAcross(last, p.a, p.z, true);
                    last = now;
                    if (s >= b.to + PAST) break;
                    s = min(b.to + PAST, s + step);
                }
            });
        },
    };
}
