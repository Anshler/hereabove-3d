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
export const spanSteps = (r) => (r < 70 ? 0.4 : r < 130 ? 0.8 : r < 240 ? 1.6 : 2.4);

/** The bridges of the map that belong together: carriageways side by side, and the pieces of one that lie end to end. @returns {object[][]} ways */
export function bridgesOf(ways) {
    const n = ways.length, of = ways.map((_, i) => i), root = (i) => { while (of[i] !== i) i = of[i]; return i; };
    const off = (x, y, way) => { let d = Infinity; for (const { line: [ax, ay, bx, by, l] } of way.segs) { const t = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / (l * l || 1), 0, 1); d = min(d, hypot(x - ax - (bx - ax) * t, y - ay - (by - ay) * t)); } return d; };
    const near = (a, b) => [[a.pts[0], a.pts[1]], [a.pts.at(-2), a.pts.at(-1)]].some(([x, y]) => off(x, y, b) < 25);
    for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) if (root(i) !== root(j) && (near(ways[i], ways[j]) || near(ways[j], ways[i]))) of[root(i)] = root(j);
    return ways.filter((_, i) => root(i) === i).map((_, g, roots) => ways.filter((_, i) => ways[root(i)] === roots[g]));
}

/** Smaller (m², m) nothing in a river carries a bridge; and so much higher than wide at most an opening for the road is, at least so high. */
const PYLON = [20, 12];
/**
 * What the map calls a building, and is the tower of a bridge: it stands in the water, and the bridge goes through it or past it. Nobody lives there. Where the road goes through, it is legs and what joins them above.
 * @returns {object[]} the buildings, some of them in parts now (`pylon`)
 */
export function pylonsOf(buildings, ways, water) {
    const over = ways.filter((q) => q.bridge && !(q.up && q.cls === 'tram'));
    if (!over.length || !water.length) return buildings;
    const wet = insideOf(water.filter((r) => r.cls !== 'swimming_pool')), out = [], C = 64, cells = new Map(), key = (i, j) => i * 65536 + j;
    for (const way of over) for (const seg of way.segs) for (let { line: [ax, ay, bx, by, l] } = seg, t = 0, n = ceil(l / 32); t <= n; t++) { const i = floor((ax + (bx - ax) * t / (n || 1)) / C), j = floor((ay + (by - ay) * t / (n || 1)) / C); for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const k = key(i + a, j + b), q = cells.get(k); if (!q) cells.set(k, [seg]); else if (q.at(-1) !== seg) q.push(seg); } }
    for (const b of buildings) {
        const near = b.look || b.min > 3 || b.h < PYLON[1] ? null : cells.get(key(floor(b.rings[0][0] / C), floor(b.rings[0][1] / C)));
        if (!near) { out.push(b); continue; }
        const r = b.rings[0], n = r.length / 2;
        let x = 0, y = 0, a = 0;
        for (let i = 0; i < n; i++) { const j = (i + 1) % n; x += r[2 * i] / n; y += r[2 * i + 1] / n; a += (r[2 * i] * r[2 * j + 1] - r[2 * j] * r[2 * i + 1]) / 2; }
        if (abs(a) < PYLON[0] || abs(a) > 2500) { out.push(b); continue; }
        // The streets that go by it, and how far to its sides.
        const by = [];
        for (const { line: [ax, ay, bx, by1, l], half } of near) { const u = (bx - ax) / (l || 1), v = (by1 - ay) / (l || 1), t = (x - ax) * u + (y - ay) * v, d = (y - ay) * u - (x - ax) * v; if (t > -2 && t < l + 2 && abs(d) < half + 30) by.push({ u, v, d: -d, half }); }
        if (!by.length || !wet(x, y)) { out.push(b); continue; }
        const { u, v } = by.reduce((p, q) => (abs(q.d) < abs(p.d) ? q : p));
        let s0 = Infinity, s1 = -Infinity, o0 = Infinity, o1 = -Infinity;
        for (let i = 0; i < n; i++) { const X = r[2 * i] - x, Y = r[2 * i + 1] - y, s = X * u + Y * v, o = Y * u - X * v; s0 = min(s0, s); s1 = max(s1, s); o0 = min(o0, o); o1 = max(o1, o); }
        // (Reckoned to one side: a street the other way round lies on the other.)
        const lanes = by.map((q) => { const same = q.u * u + q.v * v >= 0 ? 1 : -1; return [q.d * same - q.half, q.d * same + q.half]; }).filter(([p, q]) => q > o0 + 0.5 && p < o1 - 0.5).sort((p, q) => p[0] - q[0]);
        const block = (p, q, h, low) => ({ ...b, rings: [[[s0, p], [s1, p], [s1, q], [s0, q]].flatMap(([s, o]) => [x + s * u - o * v, y + s * v + o * u])], h, min: low, part: true, known: true, pylon: true });
        if (!lanes.length || o1 - o0 < 6) { out.push(Object.assign(b, { pylon: true })); continue; }
        // Legs beside and between the lanes, as wide as is left for them and no thinner than a leg.
        const leg = max(1.6, 0.14 * (o1 - o0)), gaps = [];
        for (const [p, q] of lanes) { const last = gaps[gaps.length - 1]; if (last && p < last[1] + leg) last[1] = max(last[1], q); else gaps.push([p, q]); }
        for (const g of gaps) { g[0] = max(g[0], o0 + leg); g[1] = min(g[1], o1 - leg); }
        const holes = gaps.filter(([p, q]) => q - p > 2.5);
        if (!holes.length) { out.push(Object.assign(b, { pylon: true })); continue; }
        // (Wide ones have a leg in the middle.)
        const open = holes.flatMap(([p, q]) => (q - p > 15 ? [[p, (p + q - leg) / 2], [(p + q + leg) / 2, q]] : [[p, q]]));
        let from = o0;
        for (const [p, q] of open) { out.push(block(from, p, b.h, b.min)); from = q; }
        out.push(block(from, o1, b.h, b.min), block(o0, o1, b.h, max(0.62 * b.h, PYLON[1] - 4)));
    }
    return out;
}

/** Whether a spot lies in one of some areas (each a list of rings). */
export function insideOf(areas) {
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
 * @param {{map:object, st:object, deep:Function, ground:Function, read:Function, far:number, wall:number[], skin:number, top:number[], fill?:Function, w?:object}} o `deep`, `read`: geo/sunk.js; `whole`: how deep the water lies, however far off (a bridge is the same from everywhere); `ground`: the drawn terrain; `far`: calm water lies lower as far (m) as that;
 *   `wall`, `skin`, `top`: the stone of the quays there
 * @returns {{under:Function, build:(m:object) => void, below:number[], look:(b:object) => object}} `under` (x, y, and which way the open water is): the underside of the bridge whose edge that is, {z, solid: a pier or an abutment, water, arch}; null: none, but a quay.
 *   `below`: x, y, … of the water under decks
 */
export function spansOf({ map, st, deep, whole = deep, ground, read, far, wall, skin, top, fill = null, w = NOWHERE }) {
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
        const ask = (ax, ay, bx, by) => { const l = hypot(bx - ax, by - ay); for (let t = 0; t <= l; t += min(1, max(l, 0.01))) { const x = ax + (bx - ax) * t / (l || 1), y = ay + (by - ay) * t / (l || 1); if (!wet(x, y)) continue; const s = along(x, y); if (s < from) { from = s; X = x; Y = y; } to = max(to, s); const d = whole(x, y); if (d > D) D = d; } };
        const wide = (x, y, m) => { o0 = min(o0, across(x, y) - m); o1 = max(o1, across(x, y) + m); };
        for (const way of ways) {
            if (way.rings) { const r = way.rings[0]; for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; ask(r[i], r[i + 1], r[j], r[j + 1]); wide(r[i], r[i + 1], 1.5); } continue; }
            for (const { line: [ax, ay, bx, by], half } of way.segs) { ask(ax, ay, bx, by); wide(ax, ay, half + WIDE); wide(bx, by, half + WIDE); }
        }
        // (From land to land. A stub out to a jetty is walled up to its edge like the quay.)
        const dry = ends.filter(([x, y]) => !wet(x, y)).map(([x, y]) => along(x, y));
        if (!(to - from > 2) || !(D > 0.1) || (to - from < 60 && !(min(...dry) < from + 3 && max(...dry) > to - 3) && !ways.some((q) => q.rings))) continue;
        const long = to - from, lot = hash(round(w.X(X) / 4), round(w.Y(Y) / 4), 81), heavy = ways.some((q) => /motorway|trunk|rail/.test(q.cls));
        const arch = D > 1.9 && long < 170 && !heavy && lot < (ARCHES[st.name] ?? 0.1), count = max(1, round(long / (arch ? clamp(5 * D, 7, 20) : clamp(8 * D, 12, 30)))), span = long / count, pier = count < 2 && !arch ? 0 : arch ? clamp(0.13 * span, 0.9, 2.8) : 1.1;
        // Where a pier begins and ends: right before and behind it, for its sides are upright.
        const edges = [];
        for (let k = 0; k <= count && pier; k++) for (const side of [-1, 1]) for (const e of [-0.015, 0.015]) edges.push(from + k * span + side * pier / 2 + e);
        all.push({ ways, along, across, u, edges: edges.sort((p, q) => p - q), from, to, o0, o1, span, count, pier, arch, thick: arch ? 0.6 : clamp(span / 22, 0.35, 1.3) });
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
        /** Where on the way from A to B (each {x, y}) a side of the bridge has to be told apart: 0 … 1, every `step` (m) and at the sides of its piers. */
        cuts(b, A, B, step) {
            const n = max(1, round(hypot(B.x - A.x, B.y - A.y) / step)), at = Array.from({ length: n + 1 }, (_, i) => i / n), s0 = b.along(A.x, A.y), s1 = b.along(B.x, B.y);
            if (abs(s1 - s0) > 0.05) for (const e of b.edges) { const f = (e - s0) / (s1 - s0); if (f > 0 && f < 1) at.push(f); }
            return at.sort((p, q) => p - q);
        },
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
                    const r = hypot(s, O), step = spanSteps(r), fine = r < 70 ? 0.25 : r < 240 ? 0.5 : 1;
                    let row = [];
                    const covers = (o) => { const [x, y] = P(s, o); return o < o1 && hypot(x, y) < far && sea(x, y) && read(2, x, y) < 0.5 && inside[g](x, y); }, dry = (o) => { const [x, y] = P(s, o); return hypot(x, y) < far && !sea(x, y); };
                    // (To two centimetres, or between it and the side there would be a slit.)
                    const edge = (out, on) => { for (let k = 0; k < 5; k++) { const c = (out + on) / 2; if (covers(c)) on = c; else out = c; } return out; };
                    if (r < far) for (let o = o0, open = null; ; o += fine) {
                        const on = covers(o);
                        if (on && !open) { open = { a: o > o0 ? edge(o - fine, o) - 0.03 : o, bankA: o > o0 && dry(o - fine) }; row.push(open); }
                        if (!on && open) { open.z = edge(o, o - fine) + 0.03; open.bankZ = dry(o); open = null; }
                        if (o >= o1) break;
                    }
                    // (Along a slanting bank the map has splinters: none is a deck, and none parts one.)
                    row = row.reduce((l, q) => { const p = l.at(-1); if (p && q.a - p.z < 1.2) { p.z = q.z; p.bankZ = q.bankZ; } else l.push(q); return l; }, []).filter((q) => q.z - q.a > 0.9);
                    const point = (R, o) => { const [x, y] = P(R.s, o), h = at(b, x, y); return { x, y, h, up: ground(x, y) - 0.3, lie: [x, y, h.z], foot: [x, y, h.water - 0.4], top: [x, y, ground(x, y) - 0.3] }; };
                    const now = { s, row, v: 0 }, put = (tone, foot, A, B, C, E, v0, v1, u0, u1) => m.at(A[0], A[1], WIDE).as(tone, ...(r < 55 ? [MAT.skin, skin + 64] : [MAT.plain, 6])).stone(A, B, C, E, u0, u1, v0, v1, foot), tall = (p) => p.top[2] - p.foot[2];
                    const wallAcross = (R, a, z, back) => { const n = max(1, ceil((z - a) / 8)); for (let k = 0; k < n; k++) { const p = point(R, a + (z - a) * k / n), q = point(R, a + (z - a) * (k + 1) / n); const u0 = a + (z - a) * k / n - o0, u1 = u0 + (z - a) / n; if (back) put(dark, deepest, q.foot, p.foot, p.top, q.top, 0, tall(p), u1, u0); else put(dark, deepest, p.foot, q.foot, q.top, p.top, 0, tall(p), u0, u1); } };
                    const mate = (list, q) => { let best = null, most = 0.3; for (const p of list) { const w = min(p.z, q.z) - max(p.a, q.a); if (w > most) { most = w; best = p; } } return best; };
                    // (What each goes on from, and which are the outermost that go on from the same one.)
                    const from = row.map((q) => last && mate(last.row, q)), first = (p) => row[from.indexOf(p)], end = (p) => row[from.lastIndexOf(p)], isle = (s, a, z) => z - a > 0.3 && !sea(...P(s, (a + z) / 2));
                    // What it is laid of is measured along its face, up its arches and down its piers: a pier's side, three centimetres of the way, would show streaks else. Its banks have a measure of their own.
                    if (last) { const i = from.findIndex((p) => p), o = i < 0 ? O : (max(row[i].a, from[i].a) + min(row[i].z, from[i].z)) / 2, rise = point(now, o).h.z - point(last, o).h.z; now.v = (last.v + hypot(s - last.s, Number.isFinite(rise) ? rise : 0)) % 300; }
                    for (const [i, q] of row.entries()) {
                        q.la = q.lz = 0;
                        for (let k = 0, n = max(1, ceil((q.z - q.a) / 2)); k <= n; k++) below.push(...P(s, q.a + (q.z - q.a) * k / n));
                        const p = from[i];
                        if (!p) { if (!sea(...P(s - step, (q.a + q.z) / 2))) wallAcross(now, q.a, q.z, false); continue; }
                        // (Where it widens or splits, each goes on from what lies before it. A bank is followed however slantwise the bridge meets it: where it runs almost square to the bridge a row ends many metres before the last one.)
                        const a = abs(p.a - q.a) < 2.5 || (q.bankA && first(p) === q) ? p.a : clamp(q.a, p.a, p.z), z = abs(p.z - q.z) < 2.5 || (q.bankZ && end(p) === q) ? p.z : clamp(q.z, p.a, p.z), n = max(1, ceil((q.z - q.a) / 6)), t0 = last.v, t1 = now.v < t0 ? now.v + 300 : now.v, on = (A, C) => hypot(C.x - A.x, C.y - A.y);
                        let A = point(last, a), C = point(now, q.a);
                        if (q.bankA || p.bankA) { q.la = p.la + on(A, C); put(dark, deepest, C.foot, A.foot, A.top, C.top, 0, tall(A), q.la, p.la); }
                        for (let k = 1; k <= n; k++) {
                            const B = point(last, a + (z - a) * k / n), E = point(now, q.a + (q.z - q.a) * k / n), low = (v) => (v.h.solid ? deepest : dark);
                            if (!(A.h.solid && B.h.solid && C.h.solid && E.h.solid)) put(low(C), low(A), A.lie, B.lie, E.lie, C.lie, t0, t1, q.a - o0 + (q.z - q.a) * (k - 1) / n, q.a - o0 + (q.z - q.a) * k / n);
                            A = B; C = E;
                        }
                        if (q.bankZ || p.bankZ) { q.lz = p.lz + on(A, C); put(dark, deepest, A.foot, C.foot, C.top, A.top, 0, tall(A), p.lz, q.lz); }
                    }
                    // Where the water ends under it a wall goes down.
                    // (And round an island that begins or ends there.)
                    for (let i = 1; i < row.length; i++) if (from[i] && from[i] === from[i - 1] && isle(s, row[i - 1].z, row[i].a)) wallAcross(last, row[i - 1].z, row[i].a, true);
                    if (last) for (let i = 1, on = last.row.map((p) => mate(row, p)); i < on.length; i++) if (on[i] && on[i] === on[i - 1] && isle(last.s, last.row[i - 1].z, last.row[i].a)) wallAcross(now, last.row[i - 1].z, last.row[i].a, false);
                    if (last) for (const p of last.row) if (!mate(row, p) && !sea(...P(s, (p.a + p.z) / 2))) wallAcross(last, p.a, p.z, true);
                    last = now;
                    if (s >= b.to + PAST) break;
                    s = min(b.to + PAST, s + step, b.edges.find((e) => e > s + 1e-6) ?? Infinity);
                }
            });
        },
    };
}
