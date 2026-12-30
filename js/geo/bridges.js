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
import { NOWHERE, hash } from './anchor.js';
import { MAT, SKIN } from './town.js';

const { min, max, abs, hypot, floor, round, sqrt } = Math, clamp = (x, a, b) => min(b, max(a, x));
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

/**
 * @param {{map:object, st:object, deep:Function, ground:Function, read:Function, far:number, wall:number[], skin:number, top:number[], w?:object}} o `deep`, `read`: geo/sunk.js; `ground`: the drawn terrain; `far`: calm water lies lower as far (m) as that;
 *   `wall`, `skin`, `top`: the stone of the quays there
 * @returns {{under:(x:number, y:number) => ({z:number, solid:boolean, water:number, arch:boolean}|null), build:(m:object) => void, below:number[], look:(b:object) => object}} `under`: the underside of the bridge that goes over a spot by the water (null: none), `solid`: a pier or an abutment;
 *   `below`: x, y, … of the water under decks
 */
export function spansOf({ map, st, deep, ground, read, far, wall, skin, top, w = NOWHERE }) {
    const wet = insideOf(map.water.filter((r) => r.cls !== 'swimming_pool')), all = [], below = [];
    for (const ways of bridgesOf(map.ways.filter((q) => q.bridge && q.segs.some(({ line: [ax, ay, bx, by, l] }) => hypot(ax + bx, ay + by) / 2 - l / 2 < far)))) {
        // Its own axis: between the two of its ends that lie farthest apart, always counted the same way.
        const ends = ways.flatMap(({ pts: p }) => [[p[0], p[1]], [p.at(-2), p.at(-1)]]);
        let most = 0, u = null;
        for (const a of ends) for (const b of ends) { const l = hypot(b[0] - a[0], b[1] - a[1]), x = b[0] - a[0], y = b[1] - a[1]; if (l > most + 0.01 && (x > 1e-6 || (abs(x) <= 1e-6 && y > 0))) { most = l; u = [x / l, y / l]; } }
        if (!u) continue;
        const along = (x, y) => x * u[0] + y * u[1];
        let from = Infinity, to = -Infinity, D = 0, X = 0, Y = 0;
        for (const way of ways) for (const { line: [ax, ay, bx, by, l] } of way.segs) for (let t = 0; t <= l; t += min(1, max(l, 0.01))) {
            const x = ax + (bx - ax) * t / l, y = ay + (by - ay) * t / l;
            if (!wet(x, y)) continue;
            const s = along(x, y);
            if (s < from) { from = s; X = x; Y = y; }
            to = max(to, s);
            if (hypot(x, y) < far) D = max(D, deep(x, y));
        }
        if (!(to - from > 0.5) || D < 0.1) continue;
        const long = to - from, lot = hash(round(w.X(X) / 4), round(w.Y(Y) / 4), 81), heavy = ways.some((q) => /motorway|trunk|rail/.test(q.cls));
        const arch = D > 1.9 && long < 170 && !heavy && lot < (ARCHES[st.name] ?? 0.1), count = max(1, round(long / (arch ? clamp(5 * D, 7, 20) : clamp(8 * D, 12, 30)))), span = long / count, pier = count < 2 && !arch ? 0 : arch ? clamp(0.09 * span, 0.7, 2) : 0.9;
        all.push({ ways, along, from, span, count, pier, arch, thick: arch ? 0.6 : clamp(span / 22, 0.35, 1.3), D });
    }
    const at = (b, x, y) => {
        const s = (b.along(x, y) - b.from) / b.span, k = clamp(floor(s), 0, b.count - 1), t = (s - k - 0.5) * b.span, a = b.span / 2 - b.pier / 2, z = ground(x, y), d = deep(x, y), water = z - d;
        // (An abutment stands where its water ends: past that all is solid.)
        if (abs(t) >= a) return { z: water - 0.4, solid: true, water, arch: b.arch, b };
        const crown = z - min(b.thick, 0.4 * d), spring = water + 0.25 * (crown - water);
        return { z: b.arch ? spring + (crown - spring) * sqrt(1 - (t / a) ** 2) : crown, solid: false, water, arch: b.arch, b };
    };
    const reach = (b, x, y) => b.ways.some((way) => way.segs.some(({ line: [ax, ay, bx, by, l], half }) => { const t = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / (l * l || 1), 0, 1); return hypot(x - ax - (bx - ax) * t, y - ay - (by - ay) * t) < half + WIDE; }));
    const face = (b) => (b.arch ? { c: wall, skin, edge: top } : { c: CONCRETE, skin: SKIN.concrete, edge: CONCRETE });
    return {
        below, look: face,
        under(x, y) { for (const b of all) if (reach(b, x, y)) return at(b, x, y); return null; },
        build(m) {
            for (const b of all) {
                const { c, skin } = face(b), dark = c.map((v) => v * 0.64), deepest = c.map((v) => v * 0.52);
                for (const way of b.ways) for (const { line: [ax, ay, bx, by, l], half } of way.segs) {
                    // (A little past its ends: the map's bridge often stops right at the shore, and there a wall has to be.)
                    const ux = (bx - ax) / l, uy = (by - ay) / l, first = way.segs[0].line, final = way.segs[way.segs.length - 1].line, t0 = first[0] === ax && first[1] === ay ? -PAST : 0, t1 = final[2] === bx && final[3] === by ? l + PAST : l;
                    // How far the deck reaches to a side: to where the water shows again.
                    const side = (x, y, s) => { let o = max(0.5, half - 0.4); while (o < half + WIDE && read(2, x - uy * s * o, y + ux * s * o) < 0.5) o += 0.25; return o < half + WIDE ? o : half + 1; };
                    let last = null;
                    for (let t = t0; ;) {
                        const x = ax + ux * t, y = ay + uy * t, r = hypot(x, y), step = spanSteps(r), on = r < far && wet(x, y);
                        let now = null;
                        if (on || (last && !last.end)) {
                            const p = [-1, 1].map((s) => { const o = side(x, y, s), q = [x - uy * s * o, y + ux * s * o], h = at(b, ...q); return [q[0], q[1], h.z, h.solid, h.water, ground(...q)]; }), [A, B] = p;
                            // (Straight from side to side: where the deck lies lower in between, so does all of it.)
                            let sag = 0;
                            for (let k = 1; k < 8; k++) { const f = k / 8; sag = min(sag, ground(A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f) - A[5] - (B[5] - A[5]) * f); }
                            for (const q of p) { q[2] += q[3] ? 0 : sag; q[5] += sag - 0.3; }
                            now = { p, end: !on, t };
                            if (on) for (let o = -half; o <= half; o += 2) below.push(x - uy * o, y + ux * o);
                        }
                        if (now && last && !(now.p.every((q) => q[3]) && last.p.every((q) => q[3]))) {
                            const [A, B] = last.p, [C, E] = now.p, lie = (q) => [q[0], q[1], q[2]], low = (q) => (q[3] ? deepest : dark);
                            m.at(x, y, WIDE).as(low(C), MAT.skin, skin).stone(lie(A), lie(B), lie(E), lie(C), 0, hypot(B[0] - A[0], B[1] - A[1]), last.t % 300, last.t % 300 + (t - last.t), low(A));
                        }
                        // (Where the water ends under it a wall goes down.)
                        if (now?.end || (now && !last && t > t0)) { const [A, B] = now.p, foot = (q) => [q[0], q[1], q[4] - 0.4], up = (q) => [q[0], q[1], q[5]], w1 = hypot(B[0] - A[0], B[1] - A[1]); m.at(x, y, WIDE).as(dark, MAT.skin, skin); if (now.end) m.stone(foot(B), foot(A), up(A), up(B), 0, w1, 0, 3, deepest); else m.stone(foot(A), foot(B), up(B), up(A), 0, w1, 0, 3, deepest); }
                        last = now?.end ? null : now;
                        if (t >= t1) break;
                        t = min(t1, t + step);
                    }
                }
            }
        },
    };
}
