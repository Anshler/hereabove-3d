/**
 * The map's lines that are no plain street: of what a way is made (earth, gravel, setts, concrete), rails in the street and beside it, viaducts, runways, piers and ropeways. Here they
 * are read, in the words of both map services, and it is settled how high a viaduct runs and of what a way is that nobody has said anything about; geo/works.js builds them.
 *
 * That a line is there, and where, is data. How high it runs, how it is built and how wide it is goes by its kind, by the region and by what the map has beside it.
 *
 * The ground map carries what a way is made of without a texture of its own: paved and under water at once nothing is, so where a way is not of tar its second byte says of what, as a
 * share of the first (`codeOf`); the ground's shader reads the share, however far off (TERRAIN_FRAG).
 *
 * Pure (worker, Node).
 * @module geo/lines
 */
import { hash } from './anchor.js';

const { min, max, hypot, abs, round, floor } = Math;
const smooth = (a, b, x) => { const t = min(1, max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** What a way is made of where it is not tar. */
export const SOIL = Object.freeze({ earth: 1, gravel: 2, ballast: 3, concrete: 4, setts: 5 });
/** The share of the first byte that stands for it. */
export const codeOf = (soil) => 0.82 + 0.03 * soil;
/** The words people write on the map (OpenStreetMap's `surface`), and the two the main service boils them down to. 0: tar; undefined: nobody has said. */
export function madeOf(word) {
    if (!word) return undefined;
    if (word === 'unpaved') return 'unpaved';
    if (/^(gravel|fine_gravel|compacted|pebblestone|rock|stone|shells)$/.test(word)) return SOIL.gravel;
    if (/^(dirt|earth|ground|mud|sand|clay|soil|laterite|grass|grass_paver|woodchips|salt|snow|ice)$/.test(word)) return SOIL.earth;
    if (/^(cobblestone|sett|unhewn_cobblestone|cobblestone:flattened|bricks?)$/.test(word)) return SOIL.setts;
    if (/^concrete/.test(word)) return SOIL.concrete;
    return 0;
}
/** Is it bare ground one drives on: no kerb, no paint, no drain? */
export const isRaw = (soil) => soil === SOIL.earth || soil === SOIL.gravel;

/** Half widths (m): rails between their ballast's edges, the room a tram needs, a lane of buses, a runway and a taxiway of an airport. */
export const HALF = Object.freeze({ rail: 1.9, tram: 2.1, busway: 3.3, runway: 22.5, taxiway: 11.5 });
/** What a feature of the transportation layer is, where it is no street: {to: 'rail' | 'pier' | 'rope' | 'bus', kind}; null: a street, or nothing we draw. */
export function lineOf({ class: c, subclass: s }) {
    if (c === 'rail' || c === 'transit') return { to: 'rail', kind: s === 'tram' ? 'tram' : s === 'subway' || s === 'light_rail' ? 'metro' : s === 'monorail' ? 'mono' : s === 'funicular' ? 'funicular' : 'rail' };
    if (c === 'pier') return { to: 'pier', kind: s === 'breakwater' || s === 'groyne' ? 'mole' : 'pier' };
    if (c === 'aerialway') return { to: 'rope', kind: /chair|mixed/.test(s ?? '') ? 'chair' : /drag|t-bar|j-bar|platter|rope_tow|magic|zip/.test(s ?? '') ? 'drag' : /gondola/.test(s ?? '') ? 'gondola' : s === 'goods' ? 'goods' : 'cable' };
    if (c === 'busway' || c === 'bus_guideway') return { to: 'bus', kind: '' };
    return null;
}

// ---- of what a way is, where nobody has said it ----

const LANE = /^(minor|service)$/, MAIN = /^(tertiary|secondary|primary|trunk)$/;
/** Where the lanes of villages and towns are bare earth unless the map says otherwise (south, north, west, east): Africa between the Sahara and the Zambezi, Madagascar, Mongolia, the Altiplano, the north of Laos, Cambodia, New Guinea.
 * (Not Vietnam and Thailand between them: their villages have lanes of concrete.) */
const EARTH = [[-17, 16, -17.5, 51], [-26, -11.9, 43, 50.6], [43, 50.4, 89.5, 116.5], [-22.5, -12, -72, -64], [18.6, 22.2, 100.5, 103.6], [11.6, 14.2, 103, 106.6], [-11, 0, 141, 156]];
/** Regions whose bare roads are of the country's own earth; elsewhere somebody has put gravel on them. */
const BARE = /^(maghreb|seasia|southasia|latin|cape|world|china)$/;
const long = (w) => w.segs.reduce((s, q) => s + q.line[4], 0);
/**
 * What silence means here, judged once for a whole walk by what people have marked round about: `lanes`, `main`: a way of that kind that nobody has marked is bare ground; `share`: so much of what one
 * drives on is (then the ground between the houses is not paved either).
 * @param {{ways:object[]}} map @param {string} size scenery.js placeAbout @returns {{lanes:boolean, main:boolean, share:number}}
 */
export function silenceOf({ ways }, lat, lon, size, off = () => 0) {
    const m = { lane: [0, 0, 0], main: [0, 0, 0] };              // metres: paved, bare, not said
    // (By what the first glimpse of a place knows already: scenery.js FIRST.)
    for (const w of ways) {
        if (!w.segs.length || off(w.pts[0], w.pts[1]) > 560) continue;
        const k = LANE.test(w.cls) ? m.lane : MAIN.test(w.cls) ? m.main : null;
        if (k) k[w.said === undefined ? 2 : w.said === 'unpaved' || isRaw(w.said) ? 1 : 0] += long(w);
    }
    const poor = size !== 'city' && EARTH.some(([s, n, w, e]) => lat >= s && lat <= n && lon >= w && lon <= e);
    // (Some three hundred metres of marks are a voice; fewer are one mapper's own street.)
    const by = ([paved, bare], or) => (paved + bare > 300 ? bare > 0.55 * (paved + bare) : or), lanes = by(m.lane, poor), main = by(m.main, false);
    const bare = m.lane[1] + m.main[1] + (lanes ? m.lane[2] : 0) + (main ? m.main[2] : 0), all = [...m.lane, ...m.main].reduce((a, b) => a + b, 0);
    return { lanes, main, share: all ? round(100 * bare / all) / 100 : 0 };
}
/** Settles of what every way is (`soil`, on it and on its segments; `raw`: isRaw). A track through the fields is bare, unless somebody says no: but for Japan's and Korea's, which are of concrete. */
export function settle(map, st, silence) {
    const bare = BARE.test(st.name) ? SOIL.earth : SOIL.gravel;
    // (On an airfield no poles stand beside the way.)
    for (const w of map.mown?.length ? map.ways : []) { const { line: [ax, ay, bx, by] } = w.segs[w.segs.length >> 1]; w.field = map.mown.some((r) => inside(r, (ax + bx) / 2, (ay + by) / 2)); }
    for (const w of [...map.ways, ...map.roads.filter((q) => !q.line)]) {
        if (w.cls === 'rail' || w.cls === 'tram') { w.soil = w.cls === 'rail' ? SOIL.ballast : 0; for (const q of w.segs) q.soil = w.soil; continue; }
        let s = w.said;
        if (s === undefined) s = w.cls === 'track' ? (/^(japan|korea)$/.test(st.name) ? SOIL.concrete : 'track') : (LANE.test(w.cls) && silence.lanes && w.segs) || (MAIN.test(w.cls) && silence.main && w.segs) ? 'unpaved' : 0;
        w.soil = s === 'track' ? SOIL.earth : s === 'unpaved' ? (w.foot ? SOIL.gravel : bare) : w.soil ?? s;
        w.raw = isRaw(w.soil);
        for (const q of w.segs ?? []) { q.soil = w.soil; q.raw = w.raw; }
    }
}
/** The ground a bare way takes: nobody has drawn its edge with a string. (It wanders with the way's own metres, from one of its segments to the next.) */
export function wandering({ line: [ax, ay, bx, by, l], from, way }, half) {
    const H = way.lot * 2 ** 31 | 0, STEP = 1.9, u = (bx - ax) / l, v = (by - ay) / l, off = (s, side) => { const k = floor(s / STEP), t = s / STEP - k; return half + 0.9 * (hash(k, H, side) * (1 - t) + hash(k + 1, H, side) * t - 0.5); }, left = [], right = [];
    const put = (s, at) => { const a = off(s, 221), b = off(s, 222); left.push(ax + u * at - v * a, ay + v * at + u * a); right.push([ax + u * at + v * b, ay + v * at - u * b]); };
    put(from, -half * 0.5);
    for (let k = floor(from / STEP) + 1; k * STEP < from + l; k++) put(k * STEP, k * STEP - from);
    put(from + l, l + half * 0.5);
    for (let i = right.length - 1; i >= 0; i--) left.push(...right[i]);
    return [left];
}
/** Which stretches of a tram's track lie in a street or at its side (`street`): the carriageway goes on under them. `way` (x, y): the rank of the street there (town.js groundPlan). */
export function inStreets(rails, way) {
    for (const r of rails) if (r.kind === 'tram' && !r.up) for (const q of r.segs) {
        const [ax, ay, bx, by, l] = q.line, u = (bx - ax) / l, v = (by - ay) / l, n = max(1, Math.ceil(l / 6));
        let on = 0;
        for (let i = 0; i < n; i++) { const t = (i + 0.5) * l / n; if ([0, 1.4, -1.4, 2.6, -2.6].some((o) => way(ax + u * t - v * o, ay + v * t + u * o) > 1)) on++; }
        q.street = on * 2 > n;
    }
}
/** How much of the paving between the houses is left where the streets are bare. */
export const pavedBetween = (share) => 1 - 0.95 * smooth(0.35, 0.7, share);

/** Of what the ways are, cell by cell (SOIL), and how much of the cell: a joint between tar and concrete runs true between the cells. */
export class Laid {
    constructor(n) { this.kind = new Uint8Array(n * n); this.much = new Uint8Array(n * n); }
    /** A way of this kind (0: tar) takes the share `a` of cell i. */
    put(i, soil, a) {
        if (soil) { if (this.kind[i] !== soil && a > 0.5) { this.kind[i] = soil; this.much[i] = 255 * a; } else if (!this.kind[i] || this.kind[i] === soil) { this.kind[i] = soil; this.much[i] = max(this.much[i], 255 * a); } } else this.much[i] *= 1 - a;
    }
}
/** Writes it into a finished ground map. (After that is softened: the share of the two bytes is true to the edge of the ramp.) @param {{kind:Uint8Array, much:Uint8Array}} laid */
export function encode(cover, { kind, much }) {
    for (let i = 0, o = 0; i < kind.length; i++, o += 4) if (much[i] && cover[o] > 2 && cover[o + 2] < 20) cover[o + 2] = round(cover[o] * codeOf(kind[i]) * much[i] / 255);
}
/** Is a cell of the ground map open water, and no way that is not of tar? */
export const isWet = (cover, o, least = 127) => cover[o + 2] > least && cover[o + 2] > cover[o];

// ---- how high it runs ----

/** How high (m) a line on a bridge runs over the street, by layer; how long (m) it takes to climb a metre: trains hate it. Lower than LEAST in all its length it stays on the ground, like every small bridge here. */
const HIGH = { concrete: [9, 9, 11.5, 17], steel: [6.6, 6.6, 7, 11], road: [6.4, 6.4, 11.5, 17] }, CLIMB = { road: 18, metro: 26, mono: 18, rail: 42, funicular: 12 }, LEAST = 4.6;
/** How a region builds them: Chicago's and Berlin's stand on iron, Bangkok's on concrete. */
export const mannerOf = (st, kind) => (/^(america|north|france|britain)$/.test(st.name) && kind !== 'mono' ? 'steel' : 'concrete');

/**
 * Which rails run up in the air, and how high: `map.rails` ({pts, kind, bridge, layer, segs, cut}: a line's points; whether each end is only the tile's edge) with `lows`, where rails
 * go on at the ground or under it. Those that do get `up` (s): the height (m) over the ground s metres along; the others are left as they are.
 */
export function raise(rails, lows, st) {
    const high = rails.filter((r) => r.bridge && r.kind !== 'tram');
    if (!high.length) return;
    // Its ends, where they meet: one knot to all within a metre and a half.
    const C = 8, cells = new Map(), knots = [], key = (x, y) => floor(x / C) * 1e5 + floor(y / C);
    const knotAt = (x, y) => {
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const k of cells.get(key(x + i * C, y + j * C)) ?? []) if (hypot(k.x - x, k.y - y) < 1.6) return k;
        const k = { x, y, d: Infinity, of: [], h: 0 };
        knots.push(k);
        const c = key(x, y);
        cells.get(c)?.push(k) ?? cells.set(c, [k]);
        return k;
    };
    for (const r of high) {
        const n = r.pts.length;
        r.long = long(r);
        r.a = knotAt(r.pts[0], r.pts[1]); r.b = knotAt(r.pts[n - 2], r.pts[n - 1]);
        r.a.of.push(r); r.b.of.push(r);
        r.high = HIGH[r.kind === 'road' ? 'road' : mannerOf(st, r.kind)][min(3, max(0, r.layer))];
    }
    // Where the ground's own rails begin, or a tunnel's: from there it climbs.
    const ground = new Map(), put = (x, y) => { const c = key(x, y); ground.get(c)?.push([x, y]) ?? ground.set(c, [[x, y]]); };
    // (Only what is by a knot: the streets have points by the ten thousand.)
    const B = 512, some = new Uint8Array(B * B), spot = (x, y) => (floor(y / C) & (B - 1)) * B + (floor(x / C) & (B - 1));
    for (const k of knots) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) some[spot(k.x + i * C, k.y + j * C)] = 1;
    for (let i = 0; i < lows.length; i += 2) if (some[spot(lows[i], lows[i + 1])]) put(lows[i], lows[i + 1]);
    const todo = [];
    for (const k of knots) {
        k.h = k.of.reduce((s, r) => s + r.high, 0) / k.of.length;
        for (let i = -1; i <= 1 && k.d; i++) for (let j = -1; j <= 1 && k.d; j++) if ((ground.get(key(k.x + i * C, k.y + j * C)) ?? []).some(([x, y]) => hypot(x - k.x, y - k.y) < 2.2)) { k.d = 0; todo.push(k); }
    }
    while (todo.length) {
        const k = todo.sort((p, q) => p.d - q.d).shift();
        for (const r of k.of) { const o = r.a === k ? r.b : r.a; if (k.d + r.long < o.d - 0.01) { o.d = k.d + r.long; todo.push(o); } }
    }
    // (What hangs together is judged as one: no piece in the middle of a viaduct lies on the ground.)
    const seen = new Set();
    for (const first of high) {
        if (seen.has(first)) continue;
        const list = [first];
        seen.add(first);
        let top = 0;
        for (let i = 0; i < list.length; i++) { const r = list[i]; top = max(top, min(r.high, (r.a.d + r.b.d + r.long) / 2 / CLIMB[r.kind])); for (const k of [r.a, r.b]) for (const q of k.of) if (!seen.has(q)) { seen.add(q); list.push(q); } }
        if (top < LEAST) continue;
        for (const r of list) {
            const L = r.long, { a, b, high: H } = r, climb = CLIMB[r.kind];
            r.up = (s) => {
                const d = min(a.d + s, b.d + L - s), h = H + (a.h - H) * (1 - smooth(0, 90, s)) + (b.h - H) * (1 - smooth(0, 90, L - s));
                return d === Infinity ? h : h * smooth(-0.12, 1, d / (h * climb));
            };
        }
    }
    for (const r of high) { delete r.a; delete r.b; }
}

/** A line's points every `step` metres or less, counted from where it begins, so that they are the same from every place: {x, y, u, v: its direction, s: how far along}. `near`: only as far off. */
export function sampled(segs, step, near = Infinity) {
    const out = [];
    let last = null;
    for (const { from, line: [ax, ay, bx, by, l] } of segs) {
        const u = (bx - ax) / l, v = (by - ay) / l, n = max(1, Math.ceil(l / step));
        if (last && abs(from - last.s) < 0.2) { const k = hypot(last.u + u, last.v + v); if (k > 0.3) { last.u = (last.u + u) / k; last.v = (last.v + v) / k; } } else out.push(last = { x: ax, y: ay, u, v, s: from });
        for (let i = 1; i <= n; i++) out.push(last = { x: ax + (bx - ax) * i / n, y: ay + (by - ay) * i / n, u, v, s: from + l * i / n });
    }
    return near === Infinity ? out : out.map((p) => (hypot(p.x, p.y) < near ? p : null));
}

/** Is (x, y) inside these rings (even and odd)? */
export function inside(rings, x, y) {
    let on = false;
    for (const r of rings) for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y) !== (r[j + 1] > y) && x < (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) on = !on;
    return on;
}
