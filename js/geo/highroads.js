/**
 * Roads that run high over the land: a bridge over a gorge or a deep river goes straight from one side to the other, however low the ground lies between, and an elevated road climbs to its deck. The map says that a road is a bridge and in
 * which layer; how high it is follows from the ground at its ends (`liftRoads`), or, where that is level, from the layer, as for railways (geo/lines.js raise). Low bridges stay the ground's: geo/lay.js.
 *
 * What is lifted is no way on the ground any more. `highways` builds it into the town's mesh: deck, parapets, lane lines, piers. How it is built is what is usual.
 *
 * Pure (worker, Node).
 * @module geo/highroads
 */
import { insideOf } from './bridges.js';
import { headsOf } from './lay.js';
import { raise, sampled } from './lines.js';
import { MAT, SKIN } from './town.js';

const { min, max, abs, hypot, floor, ceil, round } = Math, clamp = (x, a, b) => min(b, max(a, x)), tone = (c, k) => c.map((v) => min(255, v * k)), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** Higher (m) than that over the land, and so much over water, a bridge has a deck of its own; an elevated road stands on land for all but this share of its length. */
const HIGH = 8, OVER = 13, WET = 0.4;
/** Farther apart (m) no bridge goes straight from end to end, unless it is water it crosses: a road in the air follows the land, no steeper than this; and climbs from the ground no steeper than that. */
const SPAN = 2500, GRADE = 0.035, RAMP = 0.06;
/** Two ends within so many metres are one; a road's height is worked out every so many metres. */
const JOINT = 1.6, STEP = 10;

/** So far (m) to both sides of a bridge the data may still have some of its deck, and there the land beside it is asked; from an abutment on this much is the land's own. */
const SMEAR = 12, ASIDE = 26, LANDING = 14;
/**
 * The ground without its bridges: a survey takes them out, but not always all, and spikes of sixty metres stay in the river (Porto). Under a bridge it is no higher than beside it.
 * @template {Function} F @param {object[]} ways the map's, rails and all @param {F} elev @returns {F}
 */
export function unbridged(ways, elev) {
    const C = 32, N = 192, mask = new Map(), key = (i, j) => (i + N) * 2 * N + j + N, put = (x, y, q) => { const i = floor(x / C), j = floor(y / C); if (abs(i) < N - 1 && abs(j) < N - 1) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const k = key(i + a, j + b), l = mask.get(k); if (!l) mask.set(k, [q]); else if (l.at(-1) !== q) l.push(q); } };
    const land = new Set(), at = (x, y) => round(x) * 1e6 + round(y);
    for (const way of ways) if (!way.bridge) for (const i of [0, way.pts.length - 2]) land.add(at(way.pts[i], way.pts[i + 1]));
    for (const way of ways) if (way.bridge) {
        const L = way.segs.reduce((s, q) => s + q.line[4], 0), p = way.pts, from = land.has(at(p[0], p[1])) ? LANDING : 0, to = L - (land.has(at(p.at(-2), p.at(-1))) ? LANDING : 0);
        for (const { from: s, half, line: [ax, ay, bx, by, l] } of way.segs) { const q = { ax, ay, u: (bx - ax) / l, v: (by - ay) / l, t0: max(0, from - s), t1: min(l, to - s), half }; if (q.t1 > q.t0) for (let t = 0; t <= l; t += C / 2) put(ax + q.u * t, ay + q.v * t, q); }
    }
    if (!mask.size) return elev;
    const on = new Uint8Array(4 * N * N);
    for (const k of mask.keys()) on[k] = 1;
    const clean = (f) => (x, y) => {
        const h = f(x, y), i = floor(x / C), j = floor(y / C);
        if (i < -N || j < -N || i >= N || j >= N || !on[key(i, j)]) return h;
        let low = h;
        for (const q of mask.get(key(i, j))) {
            const X = x - q.ax, Y = y - q.ay, t = X * q.u + Y * q.v, d = Y * q.u - X * q.v;
            if (t < q.t0 || t > q.t1 || abs(d) > q.half + SMEAR) continue;
            const o = q.half + ASIDE, px = q.ax + q.u * t, py = q.ay + q.v * t, side = max(f(px - q.v * o, py + q.u * o), f(px + q.v * o, py - q.u * o)) + 1.5;
            // (Evenly, or its edge would be a step.)
            if (side < low) low = side + (low - side) * smooth(q.half + SMEAR - 5, q.half + SMEAR, abs(d));
        }
        return low;
    };
    return Object.assign(clean(elev), elev, elev.raw && { raw: clean(elev.raw) });
}

/**
 * Takes the roads that run high off the map's ways and roads.
 * @param {{map:object, elev:(x:number, y:number) => number, st:object, sea?:number}} o `elev`: the ground (m over the sea), `sea`: no lower than that where waves are
 * @returns {{ways:object[], runs:Map<object, object[]>}} `ways`: the map's own, each with `high`: {z: s → the deck's height, m over the sea; span: whether it goes straight}; `runs`: for geo/lay.js: how high the streets are that lead onto a span
 */
export function liftRoads({ map, elev, st, sea = -Infinity }) {
    const wet = insideOf(map.water.filter((r) => r.cls !== 'swimming_pool')), ground = (x, y) => max(elev(x, y), sea), rail = (q) => /^(rail|tram)$/.test(q.cls), o = { wet, ground, st };
    const { out, runs } = lifted({ ...o, own: map.ways.filter((q) => q.bridge && !rail(q) && q.segs.length), rest: map.ways.filter((q) => !q.bridge) });
    // (Railways, too: those of whom geo/lines.js has said how high they run follow the land the same way, and over a gorge they go straight.)
    const rails = map.rails ?? [], { out: tracks } = lifted({ ...o, own: rails.filter((q) => q.bridge && q.segs.length), rest: rails.filter((q) => !q.bridge), up: (q) => q.up });
    for (const q of tracks) { const { z, under } = q.high; q.deck = z; q.up ??= (s) => max(0.01, z(s) - under(s)); delete q.high; }
    if (!out.length && !tracks.length) return { ways: [], runs };
    // They are no ways on the ground any more, nor are the areas the map draws round them.
    const by = (x, y) => out.some((way) => way.segs.some(({ half, line: [ax, ay, bx, by, l] }) => { const t = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / (l * l || 1), 0, 1); return hypot(x - ax - (bx - ax) * t, y - ay - (by - ay) * t) < half + 6; }));
    map.ways = map.ways.filter((q) => !q.high && !q.deck);
    map.roads = map.roads.filter((q) => (q.line ? !q.way?.high && !q.way?.deck : !(q.bridge && by((q.rings[0][0] + q.rings[0][q.rings[0].length >> 2 << 1]) / 2, (q.rings[0][1] + q.rings[0][(q.rings[0].length >> 2 << 1) + 1]) / 2))));
    return { ways: out, runs };
}

/** What runs high of some lines on bridges (`own`; `rest`: those on the ground), each with `high`. `up`: how far over the land that is which has nowhere to go straight (else by geo/lines.js raise). */
function lifted({ own, rest: grounded, wet, ground, st, up: said = null }) {
    const out = [], runs = new Map();
    if (!own.length) return { out, runs };
    const head = headsOf(grounded, ground, own.flatMap(({ pts: p }) => p)), knots = [], C = 8, cells = new Map(), key = (x, y) => floor(x / C) * 1e5 + floor(y / C);
    // (Asked of every point of every street: few squares have a knot at all.)
    const B = 512, some = new Uint8Array(B * B), spot = (x, y) => ((floor(y / C) & (B - 1)) * B) + (floor(x / C) & (B - 1));
    const knotAt = (x, y, make) => {
        if (!make && !some[spot(x, y)]) return null;
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const k of cells.get(key(x + i * C, y + j * C)) ?? []) if (hypot(k.x - x, k.y - y) < JOINT) return k;
        if (!make) return null;
        const k = { x, y, z: NaN, held: false, of: [] }, c = key(x, y);
        knots.push(k);
        cells.get(c)?.push(k) ?? cells.set(c, [k]);
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) some[spot(x + i * C, y + j * C)] = 1;
        return k;
    };
    for (const { pts: p } of own) { knotAt(p[0], p[1], true); knotAt(p.at(-2), p.at(-1), true); }
    // From knot to knot: a ramp joins another road in the middle of it, too. Each with the ground under it.
    const pieces = [];
    for (const way of own) {
        const p = way.pts;
        let s = 0, last = knotAt(p[0], p[1]), s0 = 0, from = 0;
        for (let i = 2; i < p.length; i += 2) {
            s += hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
            const k = knotAt(p[i], p[i + 1]);
            if (!k || k === last || s - s0 < 0.5) continue;
            const n = max(1, ceil((s - s0) / STEP)), q = { way, a: last, b: k, s0, s1: s, n, G: new Float64Array(n + 1), wet: new Uint8Array(n + 1) };
            let a = from, sa = s0, l = hypot(p[a + 2] - p[a], p[a + 3] - p[a + 1]);
            for (let c = 0; c <= n; c++) {
                const t = s0 + (s - s0) * c / n;
                while (t > sa + l && a + 4 < p.length) { sa += l; a += 2; l = hypot(p[a + 2] - p[a], p[a + 3] - p[a + 1]); }
                const f = clamp((t - sa) / (l || 1), 0, 1), x = p[a] + (p[a + 2] - p[a]) * f, y = p[a + 1] + (p[a + 3] - p[a + 1]) * f;
                q.G[c] = ground(x, y); q.wet[c] = wet(x, y) ? 1 : 0;
            }
            pieces.push(q); last.of.push(q); k.of.push(q);
            last = k; s0 = s; from = i;
        }
    }
    /** The least there is over `start` (q, c) that falls by no more than `grade` a metre, along all that hangs together (or, `way` −1, the most under it that climbs no faster). */
    const eased = (list, start, grade, way = 1) => {
        const at = new Map(), worse = (v, w) => (way > 0 ? v < w : v > w), out = list.map((q) => Float64Array.from({ length: q.n + 1 }, (_, c) => start(q, c)));
        for (let turn = 0, on = true; on && turn < 40; turn++) {
            on = false;
            list.forEach((q, i) => {
                const E = out[i], fall = way * grade * (q.s1 - q.s0) / q.n;
                for (const [k, c] of [[q.a, 0], [q.b, q.n]]) { const v = at.get(k); if (v !== undefined && worse(E[c], v)) E[c] = v; }
                for (let c = 1; c <= q.n; c++) if (worse(E[c], E[c - 1] - fall)) E[c] = E[c - 1] - fall;
                for (let c = q.n - 1; c >= 0; c--) if (worse(E[c], E[c + 1] - fall)) E[c] = E[c + 1] - fall;
                for (const [k, c] of [[q.a, 0], [q.b, q.n]]) { const v = at.get(k); if (v === undefined || worse(v, E[c] - way * 1e-6)) { at.set(k, E[c]); on = true; } }
            });
        }
        return out;
    };
    // Where the ground's own roads begin, a bridge is as high as they are; in between it is even.
    const ends = new Set(), lows = [];
    for (const way of grounded) { for (let i = 0; i < way.pts.length; i += 2) { const k = knotAt(way.pts[i], way.pts[i + 1]); if (k) ends.add(k); } if (!way.foot) lows.push(...way.pts); }
    for (const k of knots) if (!wet(k.x, k.y) && (ends.has(k) || k.of.length < 2)) { k.head = head(k.x, k.y); k.z = k.head.h; k.held = true; }
    const seen = new Set(), lift = (list, Z, span) => {
        for (const way of new Set(list.map((q) => q.way))) {
            const parts = list.map((q, i) => [q, Z[i]]).filter(([q]) => q.way === way).sort((p, q) => p[0].s0 - q[0].s0);
            way.high = { span, z: (s) => { const [q, z] = parts.find(([p]) => s <= p.s1) ?? parts.at(-1), t = clamp((s - q.s0) / (q.s1 - q.s0), 0, 1) * q.n, c = min(q.n - 1, floor(t)); return z[c] + (z[c + 1] - z[c]) * (t - c); }, under: (s) => { const [q] = parts.find(([p]) => s <= p.s1) ?? parts.at(-1); return q.G[round(clamp((s - q.s0) / (q.s1 - q.s0), 0, 1) * q.n)]; } };
            out.push(way);
        }
    };
    for (const first of knots) {
        if (seen.has(first)) continue;
        const about = [first], mine = new Set();
        seen.add(first);
        for (let i = 0; i < about.length; i++) for (const q of about[i].of) { mine.add(q); for (const k of [q.a, q.b]) if (!seen.has(k)) { seen.add(k); about.push(k); } }
        const held = about.filter((k) => k.held), list = [...mine];
        if (!list.length || !held.length) continue;
        const mean = held.reduce((s, k) => s + k.z, 0) / held.length, free = about.filter((k) => !k.held);
        for (const k of free) k.z = mean;
        for (let t = 0; t < 400 && free.length; t++) { let off = 0; for (const k of free) { let s = 0, of = 0; for (const q of k.of) { const w = 1 / (q.s1 - q.s0), o = q.a === k ? q.b : q.a; s += o.z * w; of += w; } if (of) { off = max(off, abs(s / of - k.z)); k.z = s / of; } } if (off < 0.01) break; }
        const line = (q, c) => q.a.z + (q.b.z - q.a.z) * c / q.n;
        let most = 0, all = 0, over = 0, wide = 0;
        for (const q of list) for (let c = 0; c <= q.n; c++) { all++; over += q.wet[c]; most = max(most, line(q, c) - q.G[c] - (q.wet[c] ? OVER - HIGH : 0)); }
        for (const a of held) for (const b of held) wide = max(wide, hypot(a.x - b.x, a.y - b.y));
        if (most > HIGH && (wide < SPAN || over > WET * all)) {
            // (Straight; but over a hill in between it goes, not into it.)
            const hill = eased(list, (q, c) => max(0, q.G[c] - line(q, c) - 1), RAMP);
            lift(list, list.map((q, i) => hill[i].map((h, c) => line(q, c) + max(h, 0))), true);
            for (const k of held) for (const [way, run] of k.head.runs) if (!way.bridge) runs.set(way, [...runs.get(way) ?? [], run]);
            continue;
        }
        const roads = said ? list : list.filter(({ way }) => !way.foot && way.cls !== 'service' && !way.raw && way.layer > 0);
        // (Over a hollow of some metres it goes straight and needs no height of its own.)
        if ((!said && (over > WET * all || (most > 3.5 && wide < 400))) || !roads.length) continue;
        const own = new Map();
        for (const { way } of roads) if (!own.has(way)) own.set(way, said ? { up: said(way) } : { pts: way.pts, segs: way.segs, bridge: true, kind: 'road', layer: way.layer ?? 0 });
        if (!said) raise([...own.values()], lows, st);
        const up = roads.filter((q) => own.get(q.way).up);
        if (!up.length) continue;
        // It follows the land as roads do: over a dip it goes on, and to the ground's own roads it comes down.
        const top = eased(up, (q, c) => q.G[c], GRADE), low = eased(up, (q, c) => { const k = c === 0 ? q.a : c === q.n ? q.b : null; return k?.held && ends.has(k) ? k.z : Infinity; }, RAMP, -1);
        lift(up, up.map((q, i) => top[i].map((h, c) => max(q.G[c], min(h, low[i][c])) + own.get(q.way).up(q.s0 + (q.s1 - q.s0) * c / q.n))), false);
    }
    return { out, runs };
}

/** How high (m over the sea) one stands on a span over water, or where it leaves the land: null elsewhere. */
export function spanDeck(ways, elev, water) {
    const wet = insideOf(water), spans = ways.filter((q) => q.high.span).map((way) => {
        // (Asked of every house and every spot one may walk on: few are near.)
        const box = [Infinity, Infinity, -Infinity, -Infinity];
        for (const { half, line: [ax, ay, bx, by] } of way.segs) { box[0] = min(box[0], ax - half, bx - half); box[1] = min(box[1], ay - half, by - half); box[2] = max(box[2], ax + half, bx + half); box[3] = max(box[3], ay + half, by + half); }
        return { way, box };
    });
    return !spans.length ? null : (x, y) => {
        let best = null;
        for (const { way, box } of spans) if (x > box[0] - 1 && y > box[1] - 1 && x < box[2] + 1 && y < box[3] + 1) for (const { from, half, line: [ax, ay, bx, by, l] } of way.segs) {
            const t = ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l;
            if (t < -0.5 || t > l + 0.5 || abs((x - ax) * (by - ay) - (y - ay) * (bx - ax)) / l > half - 0.3) continue;
            const z = way.high.z(from + clamp(t, 0, l));
            if ((best === null || z > best) && (z - elev(x, y) < 2.5 || wet(x, y))) best = z;
        }
        return best;
    };
}

const CONCRETE = [170, 167, 159], TAR = [84, 84, 87], PAINT = [208, 206, 198];

/** So far (m) off they are built more simply, and more simply still: as geo/works.js' viaducts. */
const FARTHER = [320, 750];
/** Builds them. @param {object} o geo/works.js; `works.high`: the ways, `works.elev`, `ground`: the land over the viewer's feet @returns {{props:number[][], over:object[]}} what stands on the ground; what hangs over it; `hung(x, y)`: where towers or an arch carry it */
export function highways({ map, plan, reach, m, ground, lat = 0, lon = 0, w = { hx: 0, hy: 0 }, works: { high = [], elev, z0, drop, sea = -Infinity } }) {
    const props = [], over = [];
    if (!high.length) return { props, over, hung: () => false };
    const far = 1.9 * reach.roofs, close = (reach.street || 40) * 1.6, tracks = high.map((way, k) => {
        // (Its two directions are two lines of the map, and a ramp is one lane and its margins.)
        const wide = way.foot ? way.half + 0.4 : way.ramp ? 3.2 : way.one ? min(way.half, 5.4) : way.half, half = wide + 0.5, step = 8;
        // (Farther off fewer pieces do.)
        const P = sampled(way.segs, step).filter((p, i, a) => { const d = hypot(p.x, p.y); return i === 0 || i === a.length - 1 || d < 320 || (d < 900 ? i % 2 === 0 : i % 5 === 0); });
        for (const p of P) {
            // (Where two decks meet the one lies a hair over the other.)
            p.z = way.high.z(p.s) - z0 - drop * (p.x * p.x + p.y * p.y) + 0.05 + 0.006 * (k % 7);
            p.low = max(elev(p.x, p.y), sea);
        }
        return { way, half, wide, P };
    });
    // Where another deck goes on beside it there is no parapet.
    const C = 16, near = new Map(), key = (x, y) => floor(x / C) * 1e5 + floor(y / C);
    for (const t of tracks) for (const p of t.P) if (hypot(p.x, p.y) < 700) { const k = key(p.x, p.y), q = { p, t }; near.get(k)?.push(q) ?? near.set(k, [q]); }
    /** Does a road go beside a path, close enough to carry it? */
    const borne = (x, y, z) => { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const { p, t } of near.get(key(x + i * C, y + j * C)) ?? []) if (!t.way.foot && abs(p.z - z) < 2.5 && abs((x - p.x) * p.u + (y - p.y) * p.v) < 5.5 && abs((y - p.y) * p.u - (x - p.x) * p.v) < t.half + 5) return true; return false; };
    const joined = (x, y, z, own) => { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const { p, t } of near.get(key(x + i * C, y + j * C)) ?? []) if (t !== own && abs(p.z - z) < 1.3 && abs((x - p.x) * p.u + (y - p.y) * p.v) < 5.5 && abs((y - p.y) * p.u - (x - p.x) * p.v) < t.half - 0.2) return true; return false; };
    // What hangs from towers stands on nothing else between them.
    const { hung, lines } = towers(tracks, map.buildings ?? [], z0, (x, y) => ARCHED.find(([la, lo]) => hypot((lat - la) * 111320 + y - w.hy, ((lon - lo) * 111320) * Math.cos(la * Math.PI / 180) + x - w.hx) < 350)?.[2] ?? 0);
    for (const [A, B, c, r] of lines) { m.at((A[0] + B[0]) / 2, (A[1] + B[1]) / 2, hypot(B[0] - A[0], B[1] - A[1]) / 2 + 1).as(c); rope(m, A, B, r); }
    for (const track of tracks) {
        const { way, half, P, wide } = track, foot = way.foot, { span } = way.high, H = foot ? 1.05 : 0.85, lanes = max(1, round(2 * wide / 3.6));
        let deep = 0;
        for (const p of P) deep = max(deep, p.z - p.low);
        const thick = foot ? 0.7 : span ? clamp(0.09 * deep, 1.4, 3.6) : 1.6;
        for (let i = 1; i < P.length; i++) {
            const a = P[i - 1], b = P[i], x = (a.x + b.x) / 2, y = (a.y + b.y) / 2, d = hypot(x, y), len = b.s - a.s;
            if (len < 0.05 || d - len / 2 > far) continue;
            const Q = (p, o, h) => [p.x - p.v * o, p.y + p.u * o, p.z + h], u0 = a.s % 300, u1 = u0 + len, up = min(a.z - a.low, b.z - b.low), made = d < 110 ? [MAT.skin, SKIN.concrete] : [MAT.plain, 5];
            /** From one edge (m to the left, up) to another: seen with the first below or to the right. */
            const face = (o1, h1, o2, h2) => m.stone(Q(a, o1, h1), Q(b, o1, h1), Q(b, o2, h2), Q(a, o2, h2), u0, u1, 0, max(0.2, abs(h2 - h1) + abs(o2 - o1)));
            m.at(x, y, max(len, 2 * half));
            m.as(foot ? tone(CONCRETE, 0.92) : TAR, MAT.plain, 5); face(-half, 0, half, 0);
            const under = up < 2.2 ? -max(a.z - a.low, b.z - b.low) - 1 : -thick;
            for (const side of [1, -1]) {
                const e = side * half, open = d < 320 && joined(...Q(a, side * (half + 0.4), 0), track) && joined(...Q(b, side * (half + 0.4), 0), track);
                // Its side, from the parapet down: the box is narrower than what it carries. (Outside is to the left on the left.)
                const out = (h1, h2, o1 = e, o2 = e) => (side > 0 ? face(o1, h1, o2, h2) : face(o2, h2, o1, h1));
                m.as(CONCRETE, ...made);
                if (open) out(0, -0.5);
                else {
                    out(H, d > FARTHER[1] ? max(under, -1.6) : -0.5);
                    if (d < FARTHER[0]) { if (side > 0) { face(e - 0.22, H, e, H); face(e - 0.22, 0, e - 0.22, H); } else { face(e, H, e + 0.22, H); face(e + 0.22, H, e + 0.22, 0); } }
                }
                const inner = up < 2.2 ? e : e * 0.62;
                if (d > FARTHER[1]) continue;
                m.as(tone(CONCRETE, 0.9), ...made); if (up >= 2.2 && d < FARTHER[0]) out(-0.5, -0.72, e, inner); out(up < 2.2 || d >= FARTHER[0] ? -0.5 : -0.72, under, d < FARTHER[0] ? inner : e, inner);
            }
            if (up >= 2.2 && d < FARTHER[1]) { m.as(tone(CONCRETE, 0.72), ...made); face(half * 0.62, under, -half * 0.62, under); }
            // Lanes: lines at the edges, dashes between.
            if (!foot && d < close * 2.2) {
                m.as(PAINT, MAT.plain, 1);
                for (const s of [1, -1]) { const o = s * (half - 0.75); face(o - 0.07, 0.015, o + 0.07, 0.015); }
                const g = (t) => { const f = (t - a.s) / len; return (o) => [a.x + (b.x - a.x) * f - a.v * o, a.y + (b.y - a.y) * f + a.u * o, a.z + (b.z - a.z) * f + 0.015]; };
                for (let k = 1; k < lanes; k++) { const o = -half + 0.5 + (2 * half - 1) * k / lanes; for (let t = ceil((a.s - 3) / 9) * 9; t < b.s; t += 9) { const t0 = max(t, a.s), t1 = min(t + 3, b.s); if (t1 - t0 > 0.1) { const A = g(t0), B = g(t1); m.poly(A(o - 0.06), B(o - 0.06), B(o + 0.06), A(o + 0.06)); } } }
            }
            if (d < 125 && up > 2.2) over.push({ ring: [[...Q(a, half, 0).slice(0, 2), ...Q(b, half, 0).slice(0, 2), ...Q(b, -half, 0).slice(0, 2), ...Q(a, -half, 0).slice(0, 2)]], under: min(a.z, b.z) + under - 0.1, top: max(a.z, b.z) + H });
        }
        // What it stands on: a pier under the middle where there is room, else a pair at its sides, else nothing (the next carries it).
        const L = P.at(-1).s, pace = span ? clamp(1.5 * deep, 26, 62) : 30, n = max(1, round(L / pace));
        for (let k = 0; k < n; k++) {
            const s = (k + 0.5) * L / n, i = P.findIndex((q) => q.s >= s), p = P[i], q = P[i - 1];
            if (!p || !q || hypot(p.x, p.y) > far || (k % 2 && hypot(p.x, p.y) > FARTHER[1])) continue;
            const t = (s - q.s) / (p.s - q.s || 1), cx = q.x + (p.x - q.x) * t, cy = q.y + (p.y - q.y) * t, z = q.z + (p.z - q.z) * t, { u, v } = p, at = (o) => [cx - v * o, cy + u * o], up = z - max(elev(cx, cy), sea);
            if (up < 2.6 || (foot && borne(cx, cy, z)) || hung(cx, cy, z)) continue;
            const free = (o) => { const [x, y] = at(o); return hypot(x, y) > 400 || (!(plan.way(x, y) > 1) && !(plan.height(x, y) > 0)); }, post = (o, r) => {
                const [x, y] = at(o), low = min(ground(x, y), elev(x, y)) - 1.2;
                m.at(x, y, 8).as(tone(CONCRETE, 0.94), ...(hypot(x, y) < 110 ? [MAT.skin, SKIN.concrete] : [MAT.plain, 5]));
                if ((span && up > 14) || hypot(x, y) > FARTHER[0]) m.box(x, y, low, z - thick - 0.9, u, v, r * 0.9, r * 1.5, true); else m.drum(x, y, low, z - thick - 0.9, r);
                if (hypot(x, y) < 130) props.push([x, y, r + 0.3]);
            }, R = foot ? 0.45 : clamp(0.05 * up + 0.5, 0.75, 2.6), beam = (o0, o1) => { const [x, y] = at((o0 + o1) / 2); if (hypot(x, y) < FARTHER[1]) m.at(x, y, 12).as(tone(CONCRETE, 0.9), MAT.skin, SKIN.concrete).box(x, y, z - thick - 1.0, z - thick + 0.05, -v, u, abs(o1 - o0) / 2, max(0.55, R * 0.8), true); };
            if (free(0) || (span && up > 14)) { post(0, R); beam(-half * 0.62, half * 0.62); continue; }
            const side = (dir) => { for (let o = 0; o < 8; o += 0.5) if (free(dir * (half * 0.5 + o))) return dir * (half * 0.5 + o); return null; }, l = side(1), r = side(-1);
            if (l === null && r === null) continue;
            for (const o of [l, r]) if (o !== null) post(o, R * 0.85);
            beam(min(r ?? 0, -half * 0.62) - 0.6, max(l ?? 0, half * 0.62) + 0.6);
        }
    }
    return { props, over, hung };
}

/** A rope as a beam of four sides from A to B (m), r thick. */
function rope(m, A, B, r) {
    // (One that stands upright has no side of its own: east, and north.)
    const d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], l = hypot(...d) || 1, h0 = hypot(d[0], d[1]), up = h0 < 1e-3 * l, h = h0 || 1, sx = up ? r : -d[1] / h * r, sy = up ? 0 : d[0] / h * r, ux = up ? 0 : -d[0] * d[2] / (h * l) * r, uy = up ? r : -d[1] * d[2] / (h * l) * r, uz = up ? 0 : h / l * r, c = [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([a, b]) => [sx * a + ux * b, sy * a + uy * b, uz * b]);
    for (let k = 0; k < 4; k++) { const p = c[k], q = c[(k + 1) % 4]; m.poly([A[0] + p[0], A[1] + p[1], A[2] + p[2]], [B[0] + p[0], B[1] + p[1], B[2] + p[2]], [B[0] + q[0], B[1] + q[1], B[2] + q[2]], [A[0] + q[0], A[1] + q[1], A[2] + q[2]]); }
}

/** A tower stands this much (m) over the deck it carries; two of them so far apart have a deck hung between them. */
const TOWER = 35, APART = [180, 2200];
/**
 * Towers that carry nothing: they stand at the ends of an arch. The map does not say so, and these are the two: the middle of the span, and how far (m) the crown stands over the deck.
 * (Sydney Harbour Bridge; Hell Gate Bridge, New York.) Of the arch, as parts of its span: how deep it is at the crown, how far its chords stand over and under the deck at its feet.
 */
const ARCHED = [[-33.8523, 151.2108, 82], [40.7826, -73.9217, 52]], ARCH = { deep: 0.036, foot: 0.082, head: 0.03 }, STEEL = [104, 110, 112];
/**
 * A steel arch through which the deck runs: two ribs, each of an upper and a lower chord with posts and ties between them, hangers down to the deck and braces across the top.
 * @param {any[]} lines @param {number} L the span @param {number} crown how far it stands over the deck @param {(s:number, o:number, z:number) => number[]} Q along, across, up @param {(s:number) => number|null} deck its height there
 */
function arch(lines, L, crown, Q, deck, left, right) {
    const mid = deck(L / 2), top = crown / L, n = max(12, 2 * round(L / 36)), bow = (t) => 1 - (2 * t - 1) ** 2, k = L / 500;
    const up = (t) => mid + L * (ARCH.head + (top - ARCH.head) * bow(t)), low = (t) => mid + L * (-ARCH.foot + (top - ARCH.deep + ARCH.foot) * bow(t));
    const beam = (p, q, r) => lines.push([p, q, STEEL, r * max(0.5, k)]);
    for (let i = 0; i <= n; i++) {
        const t = i / n, s = L * t, t1 = (i + 1) / n, s1 = L * t1, road = deck(s);
        for (const o of [left, right]) {
            beam(Q(s, o, low(t)), Q(s, o, up(t)), 0.55);
            if (road !== null && low(t) > road + 3) beam(Q(s, o, road + 0.3), Q(s, o, low(t)), 0.28);
            if (i === n) continue;
            beam(Q(s, o, up(t)), Q(s1, o, up(t1)), 1.25);
            beam(Q(s, o, low(t)), Q(s1, o, low(t1)), 1.25);
            // The ties lean toward the crown.
            if (t < 0.5) beam(Q(s, o, up(t)), Q(s1, o, low(t1)), 0.42); else beam(Q(s, o, low(t)), Q(s1, o, up(t1)), 0.42);
        }
        // Across: clear of whatever drives below.
        if (road === null || up(t) < road + 9) continue;
        beam(Q(s, left, up(t)), Q(s, right, up(t)), 0.5);
        if (i < n) { beam(Q(s, left, up(t)), Q(s1, right, up(t1)), 0.3); beam(Q(s, right, up(t)), Q(s1, left, up(t1)), 0.3); }
    }
}

/**
 * The bridges that hang from towers the map has: between two of them a cable goes down to the deck and up again, and from each outward to where the deck is on land, or half as far. No pier is where they carry.
 * Those of ARCHED stand at the ends of an arch.
 * @returns {{hung:(x:number, y:number, z:number) => boolean, lines:[number[], number[], number[], number][]}} `lines`: from, to, colour, thickness
 */
function towers(tracks, buildings, z0, arched = () => 0) {
    const lines = [], hung = [], high = buildings.filter((b) => b.h > TOWER + 20 && !b.look), spans = tracks.filter(({ way }) => way.high.span && !way.foot);
    if (!high.length || !spans.length) return { hung: () => false, lines };
    const nearest = (x, y) => { let best = null; for (const t of spans) for (const p of t.P) { const d = hypot(p.x - x, p.y - y); if (!best || d < best.d) best = { d, p, t }; } return best; };
    // Towers it goes through or past; what stands on another part of the same one is that.
    const stand = [];
    for (const b of high) {
        const r = b.rings[0], n = r.length / 2;
        let x = 0, y = 0;
        for (let i = 0; i < n; i++) { x += r[2 * i] / n; y += r[2 * i + 1] / n; }
        const by = nearest(x, y), top = Number.isFinite(b.top) ? b.top : b.h - z0;
        if (by.d > 34 || top - by.p.z < TOWER) continue;
        const old = stand.find((q) => hypot(q.x - by.p.x, q.y - by.p.y) < 70);
        if (!old) stand.push({ x: by.p.x, y: by.p.y, z: by.p.z, top, c: b.rgb }); else if (top > old.top) { old.top = top; old.c = b.rgb; }
    }
    for (let i = 0; i < stand.length; i++) for (let j = 0; j < i; j++) {
        const a = stand[j], b = stand[i], L = hypot(b.x - a.x, b.y - a.y), u = (b.x - a.x) / L, v = (b.y - a.y) / L;
        if (L < APART[0] || L > APART[1] || [0.25, 0.5, 0.75].some((t) => nearest(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t).d > 40) || stand.some((q) => q !== a && q !== b && abs((q.x - a.x) * v - (q.y - a.y) * u) < 60 && (q.x - a.x) * u + (q.y - a.y) * v > 0 && (q.x - a.x) * u + (q.y - a.y) * v < L)) continue;
        // Along the line between them, s metres from the first: the deck there, and how far it reaches to the sides.
        const deck = (s) => { const q = nearest(a.x + u * s, a.y + v * s); return q.d < 45 ? q.p.z : null; }, reach = (out) => { let s = 0; while (s < min(0.42 * L, 420) && deck(out > 0 ? L + s + 20 : -s - 20) !== null) s += 20; return s; }, from = -reach(-1), to = L + reach(1), c = (a.c ?? CONCRETE).slice(0, 3);
        let left = 4, right = -4;
        for (const { half, P } of spans) for (const p of P) { const X = p.x - a.x, Y = p.y - a.y, s = X * u + Y * v, o = Y * u - X * v; if (s > 0 && s < L && abs(o) < 45) { left = max(left, o + half); right = min(right, o - half); } }
        const crown = arched((a.x + b.x) / 2, (a.y + b.y) / 2);
        if (crown) {
            hung.push({ x: a.x, y: a.y, u, v, from: 0, to: L });
            arch(lines, L, crown, (s, o, h) => [a.x + u * s - v * o, a.y + v * s + u * o, h], deck, left + 1, right - 1);
            continue;
        }
        hung.push({ x: a.x, y: a.y, u, v, from, to });
        const A = a.top - 1.5, B = b.top - 1.5, mid = deck(L / 2) + 3, z = (s) => {
            if (s < 0) return A + ((deck(from) ?? a.z) + 1 - A) * s / (from || -1);
            if (s > L) return B + ((deck(to) ?? b.z) + 1 - B) * (s - L) / (to - L || 1);
            const t = s / L;
            return mid + ((1 - t) * A + t * B - mid) * (2 * t - 1) ** 2;
        };
        for (const o of [left, right]) {
            const Q = (s, h) => [a.x + u * s - v * o, a.y + v * s + u * o, h];
            for (const [p, q] of [[from, 0], [0, L], [L, to]]) if (q - p > 10) for (let k = 0, n = max(2, round((q - p) / 24)); k < n; k++) {
                const s = p + (q - p) * k / n, t = p + (q - p) * (k + 1) / n, low = deck(s);
                lines.push([Q(s, z(s)), Q(t, z(t)), c, 0.45]);
                if (k && low !== null && z(s) > low + 2.5) lines.push([Q(s, low + 0.4), Q(s, z(s)), c, 0.1]);
            }
        }
    }
    return { lines, hung: (x, y) => hung.some((q) => { const X = x - q.x, Y = y - q.y, s = X * q.u + Y * q.v; return s > q.from && s < q.to && abs(Y * q.u - X * q.v) < 45; }) };
}
