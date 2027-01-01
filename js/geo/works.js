/**
 * What runs over the land and the water on the map's own lines (geo/lines.js): a tram's rails in the street with their wire, a railway's on its ballast, viaducts, piers, ropeways, and what is
 * painted on a runway. Part of the town's two meshes (geo/town.js).
 *
 * Where each of them runs is data. How it is built goes by the region; nothing drives, and a cabin hangs still. Everything along a line is counted from the line's own beginning, so it stays where it is.
 *
 * Pure (worker, Node).
 * @module geo/works
 */
import { cellKey, gridOf } from './anchor.js';
import { FINE, MAT, SKIN, areaOf, band, glow, wire } from './town.js';
import { ringArea2 } from './mvt.js';
import { highways } from './highroads.js';
import { inside, isRaw, mannerOf, sampled } from './lines.js';

const { min, max, hypot, abs, floor, ceil, round, sin, cos, PI } = Math;
const clamp = (x, a, b) => min(b, max(a, x)), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const tone = (c, k) => c.map((v) => min(255, v * k));
const RAIL = [142, 140, 136], TIE = [98, 84, 70], TIE_C = [168, 164, 156], CONCRETE = [178, 174, 165], DARK = [58, 60, 62], ROPE = [54, 56, 60], WOOD = [124, 112, 97];

/** Metres between a track's rails: the tram's, the railway's. */
const gaugeOf = (st, lat, lon, tram) => {
    const box = (s, n, w, e) => lat >= s && lat <= n && lon >= w && lon <= e;
    if (box(38, 39.5, -9.6, -8.7) && tram) return 0.9;                                                     // Lisbon
    if (st.name === 'japan') return 1.067;
    if (st.name === 'alps' && tram) return 1.0;
    if (/^(seasia|cape)$/.test(st.name) && !tram) return 1.0;
    return st.name === 'southasia' ? 1.676 : 1.435;
};
/** San Francisco's cable cars, which the map calls trams, are drawn by a rope in a slot between the rails: north-west of Market Street, but for the line along the shore. */
const roped = (lat, lon) => lat > 37.7845 && lat < 37.8069 && lon > -122.4255 && lon < -122.396 && lat > 37.7849 + 0.75 * (lon + 122.408) && !(lon > -122.4035 && lat > 37.798);

// ---- piers -----------------------------------------------------------------------------------------

/**
 * The decks of the piers and moles: `at` (x, y), how high (m over the sea) one stands there, null off them; `list`: {rings, level, water: how high the water under it lies, wood, long}. A deck is level,
 * as high as the land it sets out from, but not under what waves and tides ask for.
 */
export function deckOf(map, elev, coast, fill, w, depth = null) {
    if (!map.piers?.length) return null;
    const list = [], C = 32, cells = new Map(), key = (x, y) => floor(x / C) * 65536 + floor(y / C);
    for (const p of map.piers) {
        const rings = p.rings ?? null, points = rings ? rings[0] : p.pts, n = points.length / 2;
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, water = Infinity, land = -Infinity;
        for (let i = 0; i < n; i++) {
            const x = points[2 * i], y = points[2 * i + 1], h = elev(x, y), wet = coast ? coast.at(x, y) > 0 : false;
            x0 = min(x0, x); x1 = max(x1, x); y0 = min(y0, y); y1 = max(y1, y);
            // (Over calm water the ground goes on as high as the shore, and the water lies lower: geo/lay.js.)
            const d = depth?.(x, y);
            water = min(water, d > 0 ? h - d : h);
            if (!wet) land = max(land, h);
        }
        if (coast) water = coast.level;
        const long = hypot(x1 - x0, y1 - y0), sea = !!coast && coast.level === 0, area = rings ? areaOf(rings[0]) : 0, mole = p.kind === 'mole', large = area > 700 || (sea && long > 120);
        const least = mole ? 1.8 : sea ? (large ? 3.2 : 1.5) : coast ? 0.8 : 0.28, level = water + clamp(land - water, least, sea && large ? 6.5 : least + 0.6), half = large ? 2.6 : 1.1;
        const wood = !mole && !(p.made ? /concrete|asphalt|paved|sett|stone/.test(p.made) : area > 2600 && !sea);
        for (const r of rings ? [rings] : p.segs.map((q) => band(...q.line, half))) {
            if (ringArea2(r[0]) < 0) for (const q of r) reverse(q);
            const d = { rings: r, level, water, wood, mole, large, sea, along: axisOf(rings ? r[0] : p.segs[0].line) };
            list.push(d);
            fill(r, 256, C, (i) => { const k = key((i % 256 - 128 + 0.5) * C, (floor(i / 256) - 128 + 0.5) * C); cells.get(k)?.push(d) ?? cells.set(k, [d]); });
            // (Cells its edge only touches.)
            for (const q of r) for (let i = 0; i < q.length; i += 2) { const j = (i + 2) % q.length, l = hypot(q[j] - q[i], q[j + 1] - q[i + 1]), m = max(1, ceil(l / 12)); for (let s = 0; s <= m; s++) { const k = key(q[i] + (q[j] - q[i]) * s / m, q[i + 1] + (q[j + 1] - q[i + 1]) * s / m), c = cells.get(k); if (!c) cells.set(k, [d]); else if (!c.includes(d)) c.push(d); } }
        }
    }
    return { list, at(x, y) { let z = null; for (const d of cells.get(key(x, y)) ?? []) if ((z === null || d.level > z) && inside(d.rings, x, y)) z = d.level; return z; } };
}
function reverse(r) { for (let i = 0, j = r.length - 2; i < j; i += 2, j -= 2) { [r[i], r[j]] = [r[j], r[i]]; [r[i + 1], r[j + 1]] = [r[j + 1], r[i + 1]]; } }
/** The way the longest side of an outline runs, or a line. */
function axisOf(r) {
    if (r.length === 5) return [(r[2] - r[0]) / r[4], (r[3] - r[1]) / r[4]];
    let best = 0, u = 1, v = 0;
    for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length, x = r[j] - r[i], y = r[j + 1] - r[i + 1], l = hypot(x, y); if (l > best) { best = l; u = x / l; v = y / l; } }
    return [u, v];
}

function piers(o) {
    const { deck, m, f, reach, ground, w, tri, works: { z0 }, plan } = o, far = reach.roofs * 1.4, near = reach.street, walls = [];
    for (const d of deck.list) {
        const [r] = d.rings, z = d.level - z0, sea = d.water - z0;
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, close = Infinity;
        for (let i = 0; i < r.length; i += 2) { x0 = min(x0, r[i]); x1 = max(x1, r[i]); y0 = min(y0, r[i + 1]); y1 = max(y1, r[i + 1]); close = min(close, hypot(r[i], r[i + 1])); }
        if (inside(d.rings, 0, 0)) close = 0;
        if (close > far) continue;
        const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, size = hypot(x1 - x0, y1 - y0) / 2, [u, v] = d.along, c = d.mole ? [150, 146, 136] : d.wood ? tone(WOOD, 0.92 + 0.2 * w.at(cx, cy, 201, 1)) : CONCRETE;
        // The deck: boards lie across it.
        m.at(cx, cy, size).as(c, MAT.skin, d.wood ? SKIN.boards : d.mole ? SKIN.stone : SKIN.concrete);
        const base = m.n, X = w.X(cx), Y = w.Y(cy);
        for (const q of d.rings) for (let i = 0; i < q.length; i += 2) { const p = (w.X(q[i]) - X), t = (w.Y(q[i + 1]) - Y); m.vert(q[i], q[i + 1], z, 0, 0, 1, -p * v + t * u, p * u + t * v); }
        const t = tri(d.rings);
        for (let i = 0; i < t.length; i += 3) m.tri(base + t[i], base + t[i + 1], base + t[i + 2]);
        // Its edge, over water; what holds it up; and who might fall is kept by a railing on the large ones.
        for (const q of d.rings) for (let i = 0, n = q.length; i < n; i += 2) {
            const j = (i + 2) % n, ax = q[i], ay = q[i + 1], l = hypot(q[j] - ax, q[j + 1] - ay);
            if (l < 0.1) continue;
            const ux = (q[j] - ax) / l, uy = (q[j + 1] - ay) / l;
            // (Where another part of it goes on there is no edge.)
            if ([0.2, 0.5, 0.8].every((t) => deck.at(ax + ux * l * t + uy * 0.4, ay + uy * l * t - ux * 0.4) !== null)) continue;
            m.as(tone(c, 0.74), MAT.skin, d.mole ? SKIN.stone : d.wood ? SKIN.boards : SKIN.concrete);
            for (let s = 0; s < l; s += 24) { const e = min(l, s + 24), k = d.mole ? 1.1 : 0; m.at(ax + ux * s, ay + uy * s, e - s).poly([ax + ux * s + uy * k, ay + uy * s - ux * k, d.mole ? sea - 3 : z - (d.large ? 0.6 : 0.24)], [ax + ux * e + uy * k, ay + uy * e - ux * k, d.mole ? sea - 3 : z - (d.large ? 0.6 : 0.24)], [ax + ux * e, ay + uy * e, z], [ax + ux * s, ay + uy * s, z]); }
            if (d.mole) continue;
            const pace = d.large ? 6 : 3.2, count = floor(l / pace);
            for (let k = 0; k <= count; k++) {
                const s = count ? k * l / count : l / 2, x = ax + ux * s - uy * 0.16, y = ay + uy * s + ux * 0.16, far1 = hypot(x, y);
                if (far1 > far * 0.6 || ground(x, y) > max(z - 0.4, sea + 0.6)) continue;
                m.at(x, y, 1).as(d.wood ? (d.large ? [74, 78, 76] : tone(c, 0.7)) : tone(c, 0.8)).rod(x, y, sea - 3, d.large ? z - 0.3 : z + (k % 2 ? 0 : 0.55), d.large ? 0.2 : 0.1);
            }
            if (!d.large || !near) continue;
            for (let s = 0; s < l - 0.2; s += 4) {
                const e = min(l, s + 4), P = (a) => [ax + ux * a - uy * 0.2, ay + uy * a + ux * 0.2], [X1, Y1] = P(s), [X2, Y2] = P(e), mx = (X1 + X2) / 2, my = (Y1 + Y2) / 2, out = 2.5;
                // (Where land lies at its side, or another part of it, one walks on.)
                if (hypot(mx, my) > near * 1.6 || ground(mx + uy * out, my - ux * out) > max(z - 0.7, sea + 0.6) || deck.at(mx + uy * 1.2, my - ux * 1.2) !== null || (plan.height(mx, my) > 0)) continue;
                walls.push(X1, Y1, X2, Y2, 0.08, z + 1, 1);
                m.at(mx, my, 3).as([86, 98, 96]).rod(X1, Y1, z, z + 1.12, 0.035);
                if (hypot(mx, my) < near) { f.as([86, 98, 96], FINE.bars, 0).poly([X1, Y1, z + 0.08], [X2, Y2, z + 0.08], [X2, Y2, z + 1.06], [X1, Y1, z + 1.06]); }
                wire(f, [98, 108, 104], [X1, Y1, z + 1.1], [X2, Y2, z + 1.1], 0.06);
            }
        }
        // Rows of piles under a large one.
        if (d.mole || !d.large) continue;
        const G = gridOf(w, 2 * ceil((size + 8) / 7) + 2, 7), mid = [cx, cy];
        for (let j = 0; j < G.n; j++) for (let i = 0; i < G.n; i++) {
            const x = (i + 0.5 - G.u) * G.cell + round(mid[0] / G.cell) * G.cell, y = (j + 0.5 - G.v) * G.cell + round(mid[1] / G.cell) * G.cell;
            if (hypot(x, y) < far * 0.35 && inside(d.rings, x, y) && ground(x, y) < max(z - 1, sea + 0.6)) m.at(x, y, 1).as([66, 70, 68]).rod(x, y, sea - 3, z - 0.1, 0.18);
        }
    }
    return walls;
}

// ---- runways ---------------------------------------------------------------------------------------

/**
 * Runways and taxiways as ways of their real width: as wide as the map's own area where it has one, else as such usually are. A short strip with nothing round it is a grass or a gravel one's length and width.
 * `runs`: lineWay's, in pieces, each knowing whether an end is only its tile's edge.
 */
export function stripsOf(runs, roads) {
    const areas = roads.filter((q) => !q.line && /^(runway|taxiway)$/.test(q.cls)), length = (r) => r.segs.reduce((s, q) => s + q.line[4], 0), taxi = runs.some((r) => r.cls === 'taxiway');
    for (const r of runs) {
        const { line: [ax, ay, bx, by, l] } = r.segs[r.segs.length >> 1], x = (ax + bx) / 2, y = (ay + by) / 2, u = (bx - ax) / l, v = (by - ay) / l, own = areas.find((q) => q.cls === r.cls && inside(q.rings, x, y));
        if (own) { const reach = (s) => { let d = 1; while (d < 60 && inside(own.rings, x - v * d * s, y + u * d * s)) d++; return d; }; r.half = clamp((reach(1) + reach(-1)) / 2, 4, 40); }
        else if (r.cls === 'runway') {
            // (Its pieces from tile to tile are one; where it leaves the tiles there are, it is a long one.)
            const list = [r], end = (q, k) => (k ? q.pts.slice(-2) : q.pts.slice(0, 2));
            let open = false;
            for (let i = 0; i < list.length; i++) for (const k of [0, 1]) if (list[i].cut[k]) { const [X, Y] = end(list[i], k), to = runs.find((q) => q !== list[i] && q.cls === 'runway' && [0, 1].some((e) => hypot(end(q, e)[0] - X, end(q, e)[1] - Y) < 2)); if (!to) open = true; else if (!list.includes(to)) list.push(to); }
            const all = open ? Infinity : list.reduce((s, q) => s + length(q), 0);
            r.half = all < 700 ? 9 : all < 1100 ? 11.5 : all < 1700 ? 15 : 22.5;
            if (r.said === undefined && all < 900 && !taxi) r.said = 'unpaved';
        }
        r.soil = r.said === 'unpaved' ? 1 : r.said ?? 0;
        r.raw = isRaw(r.soil);
        for (const q of r.segs) { q.half = r.half; q.soil = r.soil; q.raw = r.raw; q.rings = band(...q.line, r.half); }
    }
    return runs;
}

/** The marks every runway has, the taxiways' yellow lines, and by night the lights along them. */
function airfield({ map, f, reach, ground }) {
    const far = reach.street * 3.6, WHITE = [214, 214, 206], YELLOW = [206, 158, 48];
    const paint = (c, x, y, u, v, hl, hw) => {
        const P = (i, j) => { const X = x + u * hl * i - v * hw * j, Y = y + v * hl * i + u * hw * j; return [X, Y, ground(X, Y) + 0.012]; }, run = f.run;
        f.run = f.runs[0];
        f.as(c, FINE.paint).poly(P(-1, -1), P(1, -1), P(1, 1), P(-1, 1));
        f.run = run;
    };
    for (const r of map.strips) {
        if (r.raw) continue;
        const L = r.segs.at(-1).from + r.segs.at(-1).line[4], wide = r.half, run = r.cls === 'runway', at = (s) => { const q = r.segs.find((g) => s <= g.from + g.line[4]) ?? r.segs.at(-1), t = (s - q.from) / q.line[4], [ax, ay, bx, by, l] = q.line; return { x: ax + (bx - ax) * t, y: ay + (by - ay) * t, u: (bx - ax) / l, v: (by - ay) / l }; };
        /** A line o metres to the left from s to e, in pieces no longer than the ground is even. */
        const along = (c, s, e, o, hw, piece = 10) => { for (let a = s; a < e - 0.1; a += piece) { const b = min(e, a + piece), p = at((a + b) / 2), x = p.x - p.v * o, y = p.y + p.u * o; if (hypot(x, y) < far) paint(c, x, y, p.u, p.v, (b - a) / 2, hw); } };
        if (run) {
            const s0 = r.cut[0] ? 0 : 58, s1 = r.cut[1] ? L : L - 58;
            for (let s = s0 + 4; s < s1 - 30; s += 50) along(WHITE, s, s + 30, 0, 0.45);
            if (wide >= 14) for (const o of [-1, 1]) along(WHITE, 0, L, o * (wide - 1.1), 0.45, 20);
            const bars = wide > 20 ? 6 : wide > 14 ? 4 : 3;
            for (const k of [0, 1]) if (!r.cut[k]) {
                const from = (a, b) => (k ? [L - b, L - a] : [a, b]);
                for (let i = 0; i < bars; i++) for (const o of [-1, 1]) along(WHITE, ...from(6, 36), o * (1.9 + 3.4 * i), 0.9);
                if (L > 900) for (const o of [-1, 1]) along(WHITE, ...from(wide > 20 ? 400 : 250, wide > 20 ? 445 : 280), o * wide * 0.42, wide > 20 ? 3 : 1.6);
            }
        } else along(YELLOW, 0, L, 0, 0.12, 8);
        const pace = run ? 60 : 30;
        for (let s = pace / 2; s < L; s += pace) for (const o of [-1, 1]) {
            const p = at(s), x = p.x - p.v * o * (wide + 1.4), y = p.y + p.u * o * (wide + 1.4);
            if (hypot(x, y) < far * (run ? 1.6 : 0.5)) glow(f, x, y, ground(x, y) + 0.35, run ? 1.5 : 1.0, run ? [255, 226, 170] : [60, 96, 255]);
        }
    }
}

// ---- rails -----------------------------------------------------------------------------------------

/** A band along a line from sample a to b, between two edges {o: metres to the left, h: metres up}. */
const ribbon = (m, a, b, za, zb, o1, h1, o2, h2) => {
    const P = (p, z, o, h) => [p.x - p.v * o, p.y + p.u * o, z + h], u0 = a.s % 300, u1 = u0 + b.s - a.s, wide = hypot(o2 - o1, h2 - h1);
    m.stone(P(a, za, o1, h1), P(b, zb, o1, h1), P(b, zb, o2, h2), P(a, za, o2, h2), u0, u1, 0, wide);
};

function rails(o) {
    const { map, plan, st, reach, m, f, ground, lat, lon, kind } = o, tram = kind === 'tram', far = reach.street || 60, near = min(far, reach.foot ? 60 : 26), g = gaugeOf(st, lat, lon, tram) / 2, wood = /america|southasia|cape|latin/.test(st.name);
    for (const r of map.rails) {
        if (r.up || (r.kind === 'tram') !== tram) continue;
        const P = sampled(r.segs, 3, far + 8, r.meets), flush = (p) => tram || plan.way(p.x, p.y) > 1;
        for (let i = 1; i < P.length; i++) {
            const a = P[i - 1], b = P[i];
            if (!a || !b || b.s - a.s < 0.05 || b.s - a.s > 3.2) continue;
            const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2, d = hypot(x, y), low = flush(a) || flush(b), over = plan.wet(x, y) && !r.bridge ? null : 0;
            if (over === null && !tram) continue;
            m.at(x, y, 2.5);
            for (const s of [-1, 1]) {
                const c = s * g, A = { ...a, z: ground(a.x - a.v * c, a.y + a.u * c) }, B = { ...b, z: ground(b.x - b.v * c, b.y + b.u * c) };
                // (Where the ground swells between two of its points they go over that, not under it.)
                const swell = max(0, ground(x - (a.v + b.v) / 2 * c, y + (a.u + b.u) / 2 * c) - (A.z + B.z) / 2) + (d > 25 ? min(0.012, 0.0004 * (d - 25)) : 0);
                A.z += swell; B.z += swell;
                if (d < near) {
                    if (low) {
                        // In the street: the head, polished, and the groove beside it.
                        m.as([146, 146, 146], MAT.plain, 2); ribbon(m, a, b, A.z, B.z, c - 0.025, 0.014, c + 0.025, 0.014);
                        m.as([38, 38, 40], MAT.plain); ribbon(m, a, b, A.z, B.z, c - s * 0.025, 0.013, c - s * 0.06, 0.013);
                    } else {
                        m.as([112, 92, 78], MAT.plain); ribbon(m, a, b, A.z, B.z, c - 0.045, 0.06, c - 0.03, 0.215); ribbon(m, a, b, A.z, B.z, c + 0.03, 0.215, c + 0.045, 0.06);
                        m.as([184, 182, 176], MAT.plain, 2); ribbon(m, a, b, A.z, B.z, c - 0.033, 0.218, c + 0.033, 0.218);
                    }
                } else if (reach.street) { const h = low ? 0.03 : 0.18; wire(f, tone(RAIL, low ? 1.0 : 0.85), [a.x - a.v * c, a.y + a.u * c, A.z + h], [b.x - b.v * c, b.y + b.u * c, B.z + h], 0.07); }
                else { m.as(RAIL); ribbon(m, a, b, A.z, B.z, c - 0.05, 0.05, c + 0.05, 0.05); }
            }
            // Sleepers in the ballast.
            if (!low && d < near * 1.2 && reach.street) for (let q = ceil(a.s / 0.62); q * 0.62 < b.s; q++) {
                const t = (q * 0.62 - a.s) / (b.s - a.s), X = a.x + (b.x - a.x) * t, Y = a.y + (b.y - a.y) * t, z = ground(X, Y);
                m.as(tone(wood ? TIE : TIE_C, 0.66 + 0.24 * o.w.at(X, Y, 211)), MAT.plain, 0).box(X, Y, z - 0.05, z + 0.07, -a.v, a.u, 1.25, 0.125);
            }
        }
    }
}

/** A tram's wire: poles beside the street or, where houses stand close, rosettes on their walls, a wire across from one to the other and the contact wire under it. @returns {number[][]} the poles' places */
function wires(o) {
    const { map, plan, st, reach, m, f, ground, w, props, clear } = o, far = reach.street, taken = [], WAY = 30, HIGH = 5.6, busy = cellKey(w, 3), full = new Set(props.map(([x, y]) => busy(x, y)));
    const tracks = map.rails.filter((r) => r.kind === 'tram' && !r.up), nets = beside(tracks);
    const crowded = (x, y) => { const k = busy(x, y); for (const i of [-65536, 0, 65536]) for (const j of [-1, 0, 1]) if (full.has(k + i + j)) return true; return false; };
    for (const r of tracks) {
        const P = sampled(r.segs, 6, far + 40);
        if (!P.some(Boolean) || P.every((p) => !p || o.cable(p.x, p.y))) continue;
        for (let i = 1; i < P.length; i++) {
            const a = P[i - 1], b = P[i];
            if (a && b && b.s - a.s > 0.05 && b.s - a.s < 6.3 && min(hypot(a.x, a.y), hypot(b.x, b.y)) < far) wire(f, ROPE, [a.x, a.y, ground(a.x, a.y) + HIGH], [b.x, b.y, ground(b.x, b.y) + HIGH], 0.014);
        }
        const L = r.segs.at(-1).from + r.segs.at(-1).line[4];
        for (let s = WAY * (0.3 + 0.4 * r.lot); s < L; s += WAY) {
            const p = P.find((q) => q && q.s >= s && q.s < s + 6.2);
            if (!p || hypot(p.x, p.y) > far) continue;
            const all = nets(p, r, 6.4), side = p.u * 0.94 + p.v * 0.34 < 0 ? -1 : 1;
            // (Of tracks side by side the first carries the wires of all.)
            if (all.some((q) => q * side < -0.01)) continue;
            const lo = min(...all), hi = max(...all), z = ground(p.x, p.y);
            const look = (q) => {
                for (let d = (q < 0 ? -lo : hi) + 1.7; d < 13; d += 0.5) {
                    const x = p.x - p.v * d * q, y = p.y + p.u * d * q, h = plan.height(x, y);
                    if (h > 0) return h > 6 ? { x: x + p.v * 0.7 * q, y: y - p.u * 0.7 * q, d, wall: true } : null;
                    if (plan.way(x, y) > 1 || plan.wet(x, y) || crowded(x, y) || nets({ ...p, x, y }, null, 1.6).length || w.off(x, y) < 3.2 || !clear(x, y, 0.4)) continue;
                    if (plan.way(x - p.v * 1.4 * q, y + p.u * 1.4 * q) > 1 && plan.way(x - p.v * 0.7 * q, y + p.u * 0.7 * q) > 1) continue;
                    return { x, y, d, wall: false };
                }
                return null;
            };
            let l = look(1), k = look(-1);
            if (l && k && !l.wall && !k.wall && min(l.d - hi, k.d + lo) < 5) { if (l.d - hi < k.d + lo + 0.01) k = null; else l = null; }
            const ends = [l, k].filter(Boolean);
            if (!ends.length) continue;
            for (const e of ends) if (!e.wall) {
                const foot = ground(e.x, e.y);
                m.at(e.x, e.y, 1).as([66, 74, 72]).rod(e.x, e.y, foot - 0.1, z + HIGH + 1.5, 0.095, 0.07).rod(e.x, e.y, foot, foot + 0.6, 0.15, 0.13);
                full.add(busy(e.x, e.y));
                taken.push([e.x, e.y, 0.2]);
            }
            // (The contact wires are held a hand under it.)
            const hold = (q) => [p.x - p.v * q, p.y + p.u * q];
            if (ends.length > 1) {
                const mid = [(l.x + k.x) / 2, (l.y + k.y) / 2, z + HIGH + 0.35];
                for (const e of ends) wire(f, ROPE, [e.x, e.y, z + HIGH + 1.1], mid, 0.012);
                for (const q of all) { const [x, y] = hold(q); wire(f, ROPE, [x, y, z + HIGH], [x, y, z + HIGH + 0.45], 0.02); }
            } else {
                const [e] = ends, q = e === l ? lo : hi, [x, y] = hold(q), top = z + HIGH + 0.55;
                wire(f, [66, 74, 72], [e.x, e.y, top], [x, y, top], 0.05);
                wire(f, ROPE, [e.x, e.y, z + HIGH + 1.4], [(e.x + x) / 2, (e.y + y) / 2, top], 0.014);
                for (const t of all) { const [X, Y] = hold(t); wire(f, ROPE, [X, Y, z + HIGH], [X, Y, top], 0.02); }
            }
        }
    }
    return taken;
}

/**
 * Which of these lines run beside one at a spot: (p, own, far) → metres to the left of it, its own (0) among them where `own` is one of them. `on` ({e: how far from its own ends, L: how long, twin}): told there, how far to the left
 * another lies that runs in the same place (a branch has not left it yet) and is the one that goes through: farther from its ends or, as far, the longer one.
 */
function beside(ways) {
    const C = 16, cells = new Map(), key = (i, j) => i * 65536 + j;
    for (const r of ways) for (const q of r.segs) { const [ax, ay, bx, by] = q.line, n = ceil(q.line[4] / 8), done = new Set(); for (let k = 0; k <= n; k++) { const i = floor((ax + (bx - ax) * k / n) / C), j = floor((ay + (by - ay) * k / n) / C), c = key(i, j); if (!done.has(c)) { done.add(c); cells.get(c)?.push(q) ?? cells.set(c, [q]); } } }
    return (p, own, far, on = null) => {
        const out = own ? [0] : [], I = floor(p.x / C), J = floor(p.y / C);
        for (let i = I - 1; i <= I + 1; i++) for (let j = J - 1; j <= J + 1; j++) for (const { way, from, line: [ax, ay, bx, by, l] } of cells.get(key(i, j)) ?? []) {
            if (way === own) continue;
            const u = (bx - ax) / l, v = (by - ay) / l, c = p.u * u + p.v * v;
            if (abs(c) < 0.9) continue;
            // Where the line square to the way crosses it.
            const t = ((p.x - ax) * p.u + (p.y - ay) * p.v) / c;
            if (t < -0.5 || t > l + 0.5) continue;
            const d = (ax + u * t - p.x) * -p.v + (ay + v * t - p.y) * p.u;
            if (on && abs(d) < 0.6) { const last = way.segs.at(-1), L = last.from + last.line[4], e = min(from + t, L - from - t); if (e > 0.05 && (e > on.e + 1 || (e > on.e - 1 && (L > on.L + 0.5 || (L > on.L - 0.5 && way.lot > own.lot))))) on.twin = d; }
            if (abs(d) < far && out.every((q) => abs(q - d) > 0.6)) out.push(d);
        }
        return out;
    };
}

// ---- viaducts --------------------------------------------------------------------------------------

/** A track's own half width on a deck (m), so far apart two of them share one. */
const DECK = 2.25, SHARE = 5.6;
/** Rails up in the air on a deck, by the manner of the country: plate girders on iron portals, or a box of concrete on single pillars. @returns {{props:number[][], over:object[]}} what stands on the ground; what hangs over it */
/** So far (m) off a viaduct is built more simply, and more simply still: posts without their plates and feet, longer pieces; every other post. */
const FARTHER = [260, 700];
/** From tie to tie (m): a whole number to the 300 m after which a line's measure begins again. */
const TIES = 300 / 566;
function viaducts(o) {
    const { map, plan, st, reach, m, f, ground, w, works, works: { elev } } = o, ways = map.rails.filter((r) => r.up).sort((a, b) => b.high - a.high), props = [], over = [];
    if (!ways.length) return { props, over };
    // (Only those as high as it share its deck: over one line there may run another.)
    const levels = new Map(), far = reach.roofs * 1.6, close = reach.street * 0.75, america = st.name === 'america', IRON = america ? [122, 112, 100] : st.name === 'north' ? [92, 108, 100] : [98, 102, 104], wood = tone(TIE, 0.8);
    for (const r of ways) { const k = round(r.high); levels.get(k)?.push(r) ?? levels.set(k, [r]); }
    for (const [k, list] of levels) levels.set(k, beside(list));
    /** Which way a line is counted: the same for all that run side by side, whichever way the map drew them. */
    const sideways = ({ u, v }) => (u * 0.94 + v * 0.34 < 0 ? -1 : 1);
    /** What the rails lie on, across: beams close by, farther off their picture (TOWN_FRAG, plain 7). */
    // (Where tracks part their ties lie over each other, and their decks do always: every track's a few millimetres lower than the last one's.)
    let nth = 0;
    const drop = () => 0.004 * (nth % 4), near = reach.foot ? 46 : 0, bed = (a, b, d, face, c) => {
        const top = -0.17 - drop();
        if (d >= near) { if (d < FARTHER[1]) { m.as(c, MAT.plain, 7); face(() => -1.22, top, () => 1.22, top); } return; }
        for (let q = ceil(a.s / TIES - 0.5); (q + 0.5) * TIES < b.s; q++) { const t = ((q + 0.5) * TIES - a.s) / (b.s - a.s), X = a.x + (b.x - a.x) * t, Y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t; m.as(tone(c, 0.8 + 0.3 * w.at(X, Y, 212))).box(X, Y, z - 0.37, z + top, -a.v, a.u, 1.22, 0.115); }
    };
    for (const r of ways) {
        nth++;
        const next = levels.get(round(r.high)), steel = mannerOf(st, r.kind) === 'steel', L = r.segs.at(-1).from + r.segs.at(-1).line[4], P = sampled(r.segs, 8, far + 10, r.meets);
        for (const p of P) if (p) {
            // (The deck does not follow every wave of the ground, or of the street that dips under it.)
            let h = 0;
            for (const t of [-70, -35, 0, 35, 70]) h += elev(p.x + p.u * t, p.y + p.v * t) / 5;
            p.up = r.up(p.s);
            // (Where it is worked out along the whole line, over valleys and all, that: geo/highroads.js.)
            p.z = r.deck ? r.deck(p.s) - works.z0 - works.drop * (p.x * p.x + p.y * p.y) : max(h + p.up, elev(p.x, p.y) + p.up - 1.4);
            if (r.deck) p.up = max(p.up, p.z - elev(p.x, p.y));
            // (Where a branch still runs in its line it has an edge only to the other side, and the line's beams and posts.)
            const on = { e: min(p.s, L - p.s), L, twin: null }, all = next(p, r, 14, on);
            p.twin = on.twin !== null && on.e > 0.3;
            if (p.twin) all.push(on.twin);
            all.sort((a, b) => a - b);
            let i = all.indexOf(0), j = i;
            while (i > 0 && all[i] - all[i - 1] < SHARE) i--;
            while (j < all.length - 1 && all[j + 1] - all[j] < SHARE) j++;
            p.lo = all[i]; p.hi = all[j];
            // How far its own part of the deck goes to the right and to the left, and whether it ends there.
            const k = all.indexOf(0);
            p.right = k > i ? all[k - 1] / 2 : -DECK; p.left = k < j ? all[k + 1] / 2 : DECK;
            p.endR = k === i; p.endL = k === j;
            // (Each is measured at its own points: a little over each other, or there would be slits where tracks part and cross.)
            if (!p.endL) p.left += 0.4;
            if (!p.endR) p.right -= 0.4;
        }
        // (What holds beside a line's end holds at it.)
        for (const [p, q] of [[P[0], P[1]], [P.at(-1), P.at(-2)]]) if (p && q && !p.twin) p.twin = q.twin;
        for (let i = 1, j = 2; i < P.length; i = j, j = i + 1) {
            const a = P[i - 1];
            let b = P[i];
            if (!a || !b || b.s - a.s < 0.05 || b.s - a.s > 8.4) continue;
            // (Far off a longer piece at a time, as far as it is straight and as wide.)
            for (const more = hypot(a.x, a.y) < FARTHER[0] ? 1 : hypot(a.x, a.y) < FARTHER[1] ? 3 : 6; j < P.length && j - i < more; j++) { const q = P[j]; if (!q || q.s - b.s > 8.4 || a.u * q.u + a.v * q.v < 0.9997 || abs(q.left - a.left) + abs(q.right - a.right) > 0.05 || q.endL !== a.endL || q.endR !== a.endR || q.twin !== a.twin || abs(b.z - a.z - (q.z - a.z) * (b.s - a.s) / (q.s - a.s)) > 0.25) break; b = q; }
            const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2, d = hypot(x, y), fine = d < close, low = min(a.up, b.up);
            m.at(x, y, 6);
            /** Between two edges, each (sample, its half of the deck) → metres to the left. */
            const face = (o1, h1, o2, h2) => { const Q = (p, e, h) => [p.x - p.v * e(p), p.y + p.u * e(p), p.z + h], u0 = a.s % 300; m.stone(Q(a, o1, h1), Q(b, o1, h1), Q(b, o2, h2), Q(a, o2, h2), u0, u0 + b.s - a.s, 0, max(0.3, abs(h2 - h1) + abs(o2(a) - o1(a)))); };
            const Lf = (k = 0) => (p) => p.left + k, Rt = (k = 0) => (p) => p.right - k, sides = [[Lf, a.endL && b.endL], [Rt, a.endR && b.endR]];
            const under = steel ? -1.0 : -2.05;
            if (low < 2.2) {
                // Where it climbs from the ground: between walls.
                m.as(steel ? [150, 144, 134] : CONCRETE, MAT.skin, steel ? SKIN.stone : SKIN.concrete);
                for (const [e, end] of sides) if (end) { face(e(), -a.up - 1.5, e(), 0.25); face(e(), 0.25, e(-0.3), 0.25); }
                m.as([128, 120, 110], MAT.plain, 4); face(Rt(), -0.24 - drop(), Lf(), -0.24 - drop());
                bed(a, b, d, face, steel ? TIE : TIE_C);
                props.push([x, y, 2.4]);
            } else if (steel) {
                // Ties lie across, with air between: in America on the bare girders, elsewhere in ballast. Planks are only what one walks on, along its edge.
                if (america) { m.as(tone(IRON, 0.24)); face(Rt(), -0.36 - drop(), Lf(), -0.36 - drop()); } else { m.as([128, 120, 110], MAT.plain, 4); face(Rt(), -0.24 - drop(), Lf(), -0.24 - drop()); }
                bed(a, b, d, face, america ? [90, 82, 74] : TIE);
                for (const [e, end] of sides) if (end && d < FARTHER[0]) { m.as(wood, MAT.skin, SKIN.boards); if (e === Lf) face(() => 1.36, -0.14, e(0.1), -0.14); else face(e(0.1), -0.14, () => -1.36, -0.14); }
                if (d < FARTHER[1]) { m.as(tone(IRON, 0.5)); face(Rt(), -0.42 - drop(), Lf(), -0.42 - drop()); }
                for (const [e, end] of sides) if (end) {
                    // A plate girder with its flanges, and stiffeners down it.
                    m.as(IRON); face(e(), under - 0.15, e(), 0.42);
                    if (d < min(close * 3, FARTHER[0])) { face(e(0.14), 0.42, e(-0.16), 0.42); face(e(0.14), 0.36, e(0.14), 0.42); face(e(0.14), under - 0.15, e(-0.16), under - 0.15); face(e(0.14), under - 0.15, e(0.14), under - 0.09); face(e(-0.02), 0.42, e(-0.02), -0.24); }
                    if (fine) for (let q = ceil(a.s / 1.6); q * 1.6 < b.s; q++) { const t = (q * 1.6 - a.s) / (b.s - a.s), out = e(0.07)(a), X = a.x + (b.x - a.x) * t - a.v * out, Y = a.y + (b.y - a.y) * t + a.u * out, z = a.z + (b.z - a.z) * t; m.as(tone(IRON, 0.94)).box(X, Y, z + under - 0.1, z + 0.38, a.u, a.v, 0.03, 0.06); }
                    if (d < close * 1.6) { const e1 = e(0.02), Q = (p, h) => [p.x - p.v * e1(p), p.y + p.u * e1(p), p.z + h]; for (const h of [0.95, 1.4]) wire(f, tone(IRON, 0.8), Q(a, h), Q(b, h), 0.045); for (const p of [a]) m.as(IRON).rod(p.x - p.v * e1(p), p.y + p.u * e1(p), p.z + 0.4, p.z + 1.42, 0.03); }
                }
                // Beams from girder to girder, under all the tracks that share the deck: the first of them has them, or each track's half would end in the air beside the next one's.
                if (d < close * 1.4 && !a.twin && !(sideways(a) > 0 ? a.lo < -0.01 : a.hi > 0.01)) for (let q = ceil(a.s / 4); q * 4 < b.s; q++) { const t = (q * 4 - a.s) / (b.s - a.s), mid = (a.lo + a.hi) / 2, X = a.x + (b.x - a.x) * t - a.v * mid, Y = a.y + (b.y - a.y) * t + a.u * mid, z = a.z + (b.z - a.z) * t; m.as(tone(IRON, 0.7)).box(X, Y, z + under, z - 0.42, -a.v, a.u, (a.hi - a.lo) / 2 + DECK - 0.03, 0.11, true); }
            } else {
                m.as(CONCRETE, MAT.skin, SKIN.concrete);
                m.as(tone(CONCRETE, 0.86), MAT.skin, SKIN.concrete); face(Rt(), -0.26 - drop(), Lf(), -0.26 - drop());
                m.as(CONCRETE, MAT.skin, SKIN.concrete);
                for (const [e, end] of sides) if (end) {
                    face(e(), -0.62, e(), 0.95);
                    face(e(), 0.95, e(-0.2), 0.95);
                    if (d < close * 3) face(e(-0.2), 0.95, e(-0.2), -0.26);
                    m.as(tone(CONCRETE, 0.9), MAT.skin, SKIN.concrete); face(e(), -0.62, e(-1.15), -0.85); face(e(-1.15), -0.85, e(-1.55), under); m.as(CONCRETE, MAT.skin, SKIN.concrete);
                }
                m.as(tone(CONCRETE, 0.8), MAT.skin, SKIN.concrete); face((p) => p.right + (p.endR ? 1.55 : 0), under - drop(), (p) => p.left - (p.endL ? 1.55 : 0), under - drop());
            }
            // (Farther off the rails are seen from above only.)
            if (d < near) for (const s of [-1, 1]) { const o = s * 0.7175; m.as([112, 92, 78]); face(() => o + 0.04, -0.18, () => o + 0.034, -0.02); face(() => o - 0.034, -0.02, () => o - 0.04, -0.18); m.as([184, 182, 176], MAT.plain, 2); face(() => o - 0.034, -0.018, () => o + 0.034, -0.018); }
            else if (d < close) for (const s of [-1, 1]) { m.as([120, 104, 92]); face(() => s * 0.7175 - 0.035, -0.02, () => s * 0.7175 + 0.035, -0.02); }
            if (d < 125 && low > 2.2) over.push({ ring: [[a.x - a.v * a.left, a.y + a.u * a.left, b.x - b.v * b.left, b.y + b.u * b.left, b.x - b.v * b.right, b.y + b.u * b.right, a.x - a.v * a.right, a.y + a.u * a.right]], under: min(a.z, b.z) + under - 0.2, top: max(a.z, b.z) + 0.9 });
        }
        // What it stands on. (Of tracks side by side the first carries all.)
        const pace = steel ? 15 : 30;
        for (let s = pace * (0.25 + 0.5 * r.lot), nth = 0; s < L; s += pace, nth++) {
            const i = P.findIndex((q) => q && q.s >= s), p = P[i], q = P[i - 1];
            if (!p || !q || hypot(p.x, p.y) > far || (nth % 2 && hypot(p.x, p.y) > FARTHER[1])) continue;
            const t = (s - q.s) / (p.s - q.s), up = q.up + (p.up - q.up) * t, z = q.z + (p.z - q.z) * t, cx = q.x + (p.x - q.x) * t, cy = q.y + (p.y - q.y) * t, { u, v, lo, hi } = p;
            if (up < 2.2 || p.twin || (sideways(p) > 0 ? lo < -0.01 : hi > 0.01)) continue;
            const at = (e) => [cx - v * e, cy + u * e], bad = (e) => { const [x, y] = at(e); return plan.way(x, y) > 1 || plan.height(x, y) > 0; }, house = (e) => plan.height(...at(e)) > 0;
            /** The nearest spot past an edge that is no carriageway and no house: how far to the left. */
            const stand = (e, dir) => { for (let k = 0; k < 9.5; k += 0.5) if (!bad(e + dir * k)) return e + dir * k; return house(e) ? null : e; };
            const mid = (lo + hi) / 2, d = hypot(cx, cy), foot = (e) => ground(...at(e)) - 0.4;
            m.at(cx, cy, 10);
            const beam = (e0, e1, h0, h1, half, c, skin) => { const [x, y] = at((e0 + e1) / 2); m.as(c, skin ? MAT.skin : MAT.plain, skin).box(x, y, z + h0, z + h1, -v, u, abs(e1 - e0) / 2, half, true); };
            // (A bridge that hangs, or an arch, carries its rails too.)
            if (o.hung?.(...at(mid))) continue;
            if (steel) {
                const l = stand(hi + 1.7, 1), k = stand(lo - 1.7, -1);
                if (l === null && k === null) continue;
                beam(min(k ?? lo - 1.9, lo - 1.9) - 0.2, max(l ?? hi + 1.9, hi + 1.9) + 0.2, -2.05, -1.15, 0.2, IRON, 0);
                for (const e of [l, k]) if (e !== null) {
                    const [x, y] = at(e), b0 = foot(e);
                    if (d > FARTHER[0]) { m.as(IRON).box(x, y, b0, z - 1.15, u, v, 0.2, 0.18); props.push([x, y, 0.6]); continue; }
                    // A post of plates: a web between two flanges, on a foot of stone.
                    m.as(IRON).box(x, y, b0, z - 1.15, u, v, 0.2, 0.05).box(x - v * 0.18, y + u * 0.18, b0, z - 1.15, u, v, 0.2, 0.03).box(x + v * 0.18, y - u * 0.18, b0, z - 1.15, u, v, 0.2, 0.03);
                    m.as([150, 146, 138], MAT.skin, SKIN.stone).box(x, y, b0, b0 + 0.95, u, v, 0.42, 0.42);
                    props.push([x, y, 0.6]);
                    // Its knee.
                    if (d < close * 2) { const s1 = e > mid ? -1 : 1, [X, Y] = at(e + s1 * 1.5); m.as(IRON).poly([x + u * 0.08, y + v * 0.08, z - 3.5], [x - u * 0.08, y - v * 0.08, z - 3.5], [X - u * 0.08, Y - v * 0.08, z - 2.0], [X + u * 0.08, Y + v * 0.08, z - 2.0]); }
                }
                continue;
            }
            const wide = (hi - lo) / 2 + 1.5, one = !bad(mid), R = up > 12 ? 1.05 : 0.85;
            // (What carries the line above goes through this one's deck, too.)
            const post = (e) => { const [x, y] = at(e); if (props.some((q) => hypot(q[0] - x, q[1] - y) < 2.8)) return; m.as(tone(CONCRETE, 0.96), MAT.skin, SKIN.concrete).drum(x, y, foot(e), z - 3.0, R); if (abs(x) + abs(y) < 420) roundBack(m, x, y, foot(e), z - 3.0, R); props.push([x, y, R + 0.1]); };
            if (one || bad(hi + 5) && bad(lo - 5) && !house(mid)) {
                post(mid);
                // The head spreads to carry the deck.
                const Q = (e, h, a) => { const [x, y] = at(mid + e); return [x + u * a, y + v * a, z + h]; }, W = max(wide * 0.8, 1.2);
                m.as(tone(CONCRETE, 0.93), MAT.skin, SKIN.concrete);
                for (const a of [-R, R]) m.poly(Q(-R, -3.6, a), Q(R, -3.6, a), Q(W, -2.05, a), Q(-W, -2.05, a));
                for (const e of [-1, 1]) m.poly(Q(e * R, -3.6, -R), Q(e * R, -3.6, R), Q(e * W, -2.05, R), Q(e * W, -2.05, -R));
            } else {
                const l = stand(hi + 1.2, 1), k = stand(lo - 1.2, -1);
                if (l === null || k === null) continue;
                post(l); post(k);
                beam(k - R, l + R, -3.3, -2.05, R * 0.95, tone(CONCRETE, 0.93), SKIN.concrete);
            }
        }
    }
    return { props, over };
}
/** The side of a round post the origin does not see: whoever walks past it does. */
function roundBack(m, x, y, z0, z1, r) {
    const a0 = Math.atan2(y, x);
    for (let k = 0; k <= 6; k++) {
        const c = cos(a0 + (k - 3) * PI / 6), d = sin(a0 + (k - 3) * PI / 6), i = m.vert(x + c * r, y + d * r, z0, c, d, 0, k * r * 0.52, 0);
        m.vert(x + c * r, y + d * r, z1, c, d, 0, k * r * 0.52, z1 - z0);
        if (k) { m.tri(i - 2, i, i + 1); m.tri(i - 2, i + 1, i - 1); }
    }
}

// ---- ropeways --------------------------------------------------------------------------------------

/** By kind: how high the rope runs over the ground (m) at least, how high its towers are, how far apart (Infinity: as far as it reaches), how far each rope is from the middle, what hangs on it and how often (m). */
const ROPE_OF = { cable: [16, 24, Infinity, 3.2, 'cabin', 0], gondola: [8, 13, 140, 2.7, 'gondola', 60], chair: [6.5, 10.5, 110, 2.4, 'chair', 24], drag: [3.6, 6.5, 90, 1.0, '', 0], goods: [7, 9, Infinity, 0.9, '', 0] };
const ROOFS = 40;
function ropes({ map, plan, reach, m, f, works: { elev } }) {
    /** Over a house what hangs on the rope clears its roof (but a high-rise: past that one it goes, whatever half a metre of the map says). */
    const roof = (x, y) => { const h = plan.height(x, y); return h > 0 ? elev(x, y) + min(h, ROOFS) + 7 : -Infinity; };
    for (const r of map.ropes) {
        const [clear, tall, most, off, load, pace] = ROPE_OF[r.kind], L = r.segs.at(-1).from + r.segs.at(-1).line[4];
        if (L < 40) continue;
        const at = (s) => { const q = r.segs.find((g) => s <= g.from + g.line[4]) ?? r.segs.at(-1), t = clamp((s - q.from) / q.line[4], 0, 1), [ax, ay, bx, by, l] = q.line; return { x: ax + (bx - ax) * t, y: ay + (by - ay) * t, u: (bx - ax) / l, v: (by - ay) / l, s }; };
        /** A tower stands beside a house, not in it, nor in the street. */
        const free = (s, from, to) => [0, 8, -8, 16, -16, 24, -24, 32, -32, 40, -40].map((d) => s + d).find((q) => { const p = at(q); return q > from + 12 && q < to - 12 && !(plan.height(p.x, p.y) > 0) && !(plan.way(p.x, p.y) > 1); }) ?? s;
        // Towers where the map's line has a corner or a point …
        const T = [[0, r.cut[0] ? clear * 1.6 : 5, !r.cut[0]], ...r.segs.slice(1).map((q) => [plan.height(q.line[0], q.line[1]) > 0 ? free(q.from, 0, L) : q.from, tall, true]), [L, r.cut[1] ? clear * 1.6 : 5, !r.cut[1]]].map(([s, h, tower]) => { const p = at(s); return { ...p, z: max(elev(p.x, p.y) + h, tower && h > 5 ? roof(p.x, p.y) : -Infinity), h, tower }; });
        const sagOf = (a, b) => (b.s - a.s) ** 2 * (r.kind === 'cable' ? 0.00012 : 0.0003), rope = (a, b, s) => { const t = (s - a.s) / (b.s - a.s); return a.z + (b.z - a.z) * t - 4 * sagOf(a, b) * t * (1 - t); };
        /** So high (m) the rope has to be s metres along, between two of its towers. */
        const need = (a, b, s) => { const p = at(s); return max(elev(p.x, p.y) + clear * clamp(min(s - a.s, b.s - s) / 60, 0.4, 1), roof(p.x, p.y)); }, from = (a) => a.s + (a.h > 5 ? 6 : 22), to = (b) => b.s - (b.h > 5 ? 6 : 22);
        if (most === Infinity) for (let i = 0, more = 0; i < T.length - 1 && more < 60;) {
            // A cable car's rope goes as far as it can.
            const a = T[i], b = T[i + 1];
            let worst = 0, where = 0;
            for (let s = from(a); s < to(b); s += 9) { const gap = need(a, b, s) - rope(a, b, s); if (gap > worst) { worst = gap; where = s; } }
            if (!where) { i++; continue; }
            const over = at(where), p = at(free(where, a.s, b.s));
            T.splice(i + 1, 0, { ...p, h: tall, z: max(elev(p.x, p.y) + tall, roof(over.x, over.y) + 2), tower: true });
            more++;
        } else {
            // The others have a tower every so often, each as high as what lies about it asks: over a town they are high, and the rope runs even from one to the next.
            for (let i = T.length - 1; i > 0; i--) { const a = T[i - 1], b = T[i], n = round((b.s - a.s) / most); for (let k = n - 1; k > 0; k--) { const p = at(free(a.s + (b.s - a.s) * k / n, a.s, b.s)); T.splice(i, 0, { ...p, h: tall, z: elev(p.x, p.y) + tall, tower: true }); } }
            for (let pass = 0, off = true; pass < 24 && off; pass++) {
                off = false;
                for (let i = 1; i < T.length; i++) {
                    const a = T[i - 1], b = T[i], fixed = [a, b].map((q) => q.h <= 5);
                    for (let s = from(a); s < to(b); s += 9) {
                        const gap = need(a, b, s) - rope(a, b, s), t = (s - a.s) / (b.s - a.s);
                        if (gap < 0.05 || (fixed[0] && fixed[1])) continue;
                        const u = fixed[0] ? 0 : fixed[1] ? 1 : 1 - t, v = fixed[1] ? 0 : fixed[0] ? 1 : t, k = gap / max(0.2, u * (1 - t) + v * t);
                        a.z += k * u; b.z += k * v; off = true;
                    }
                }
                // (Between two higher ones a low one would be lifted off its tower.)
                for (let i = 1; i < T.length - 1; i++) { const a = T[i - 1], b = T[i + 1], line = a.z + (b.z - a.z) * (T[i].s - a.s) / (b.s - a.s) - 2; if (T[i].z < line - 0.05) { T[i].z = line; off = true; } }
            }
        }
        for (let i = 1; i < T.length; i++) {
            const a = T[i - 1], b = T[i], mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, off_ = min(hypot(a.x, a.y), hypot(b.x, b.y), hypot(mid.x, mid.y)), n = off_ < 500 ? clamp(round((b.s - a.s) / 16), 4, 40) : clamp(round((b.s - a.s) / 60), 2, 10);
            // (A rope is no pixel wide two kilometres off.)
            if (off_ > reach.roofs * 1.6) continue;
            for (const o of [-off, off]) for (let k = 0; k < n; k++) {
                const P = (t) => { const s = a.s + (b.s - a.s) * t, p = at(s); return [p.x - p.v * o, p.y + p.u * o, rope(a, b, s)]; };
                if (reach.street) wire(f, ROPE, P(k / n), P((k + 1) / n), r.kind === 'cable' ? 0.055 : 0.04);
            }
            // What hangs on it, still: one cabin to a cable car, chairs and gondolas each in its place.
            const put = (s, o) => { const p = at(s), x = p.x - p.v * o, y = p.y + p.u * o; hangs(m, f, load, x, y, rope(a, b, s), p.u, p.v, reach, r.lot); };
            if (load === 'cabin') { const s = L * (0.30 + 0.25 * r.lot); if (s >= a.s && s < b.s) put(s, off); }
            else if (pace) for (let k = ceil(a.s / pace); k * pace < b.s; k++) for (const o of [-off, off]) if (hypot(at(k * pace).x, at(k * pace).y) < reach.street * (load === 'chair' ? 3 : 5)) put((k + (o > 0 ? 0 : 0.5)) * pace > b.s ? k * pace : (k + (o > 0 ? 0 : 0.5)) * pace, o);
        }
        for (const p of T) if (p.tower && hypot(p.x, p.y) < reach.roofs * 1.6) tower(m, p, elev(p.x, p.y), off, r.kind);
    }
}
function tower(m, { x, y, u, v, z, h }, foot, off, kind) {
    const c = [132, 138, 138], end = h <= 5;
    m.at(x, y, 4).as(c);
    if (kind === 'cable' && !end) {
        // Four legs drawn together, and struts.
        const P = (i, j, t) => { const k = 2.2 - 1.5 * t; return [x + u * k * i - v * k * j, y + v * k * i + u * k * j, foot - 1 + (z - foot + 1) * t]; }, C = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
        for (const [i, j] of C) m.pipe(P(i, j, 0), P(i, j, 1), 0.17);
        for (let q = 0; q < 6; q++) for (let k = 0; k < 4; k++) { const [i, j] = C[k], [e, g] = C[(k + 1) % 4]; m.pipe(P(i, j, q / 6), P(e, g, (q + 1) / 6), 0.07); m.pipe(P(i, j, (q + 1) / 6), P(e, g, (q + 1) / 6), 0.07); }
    } else { const k = max(1, (z - foot) / 16); m.rod(x, y, foot - 1, z + 0.4, end ? 0.3 : 0.38 * k, end ? 0.3 : 0.24 * k); }
    m.as(tone(c, 0.9)).box(x, y, z - 0.1, z + 0.35, -v, u, off + 0.5, 0.16, true);
    for (const o of [-off, off]) m.as(DARK).box(x - v * o, y + u * o, z - 0.02, z + 0.12, u, v, kind === 'drag' ? 0.4 : 1.1, 0.09, true);
}
function hangs(m, f, what, x, y, z, u, v, reach, lot) {
    const at = (a, b, h) => [x + u * a - v * b, y + v * a + u * b, z + h];
    m.at(x, y, 3);
    if (what === 'chair') {
        m.as(DARK).pipe(at(0, 0, 0), at(0, 0, -2.0), 0.03).pipe(at(0, -0.9, -2.0), at(0, 0.9, -2.0), 0.03);
        m.as([74, 78, 82]);
        for (const b of [-0.9, 0.9]) { m.pipe(at(0, b, -2.0), at(-0.05, b, -3.0), 0.025); }
        m.box(...at(0.15, 0, -3.02), z - 2.98, u, v, 0.24, 0.9, true).poly(at(-0.1, -0.9, -2.95), at(-0.1, 0.9, -2.95), at(-0.22, 0.9, -2.4), at(-0.22, -0.9, -2.4));
        return;
    }
    const big = what === 'cabin', a = big ? 2.1 : 0.95, b = big ? 1.25 : 0.8, h = big ? 2.5 : 1.9, arm = big ? 3.4 : 1.7, c = big ? (lot < 0.5 ? [186, 52, 44] : [214, 176, 62]) : [178, 182, 184], top = -arm;
    m.as(DARK).box(...at(0, 0, -0.1), z + 0.14, u, v, big ? 1.3 : 0.4, 0.12, true).pipe(at(0, 0, 0), at(0, 0, top), big ? 0.09 : 0.05);
    m.as(c).box(...at(0, 0, top - h), z + top - h + h * 0.42, u, v, a, b, true).box(...at(0, 0, top - 0.22), z + top, u, v, a, b, true);
    m.as([52, 62, 70], MAT.mirror).box(...at(0, 0, top - h * 0.58), z + top - 0.22, u, v, a - 0.03, b - 0.03, true);
    m.as(tone(c, 0.9));
    for (const i of [-1, 1]) for (const j of [-1, 1]) m.rod(...at(i * (a - 0.05), j * (b - 0.05), 0).slice(0, 2), z + top - h * 0.6, z + top - 0.2, 0.06);
}

/**
 * Builds all of it into the town's meshes.
 * @param {object} o buildTown's own, with `works`: {deck: deckOf's, z0, lat, lon, elev: the ground as far as it is known (m over the middle's)}, `props`: the places taken so far
 * @returns {{props:number[][], walls:number[], over:object[]}} new places taken on the ground; railings (as buildTown's `walls`); what hangs over it: outline, underside, top
 */
export function buildWorks(o) {
    const { map, reach, works } = o, out = { props: [], walls: [], over: [] }, home = { ...o, lat: works.lat, lon: works.lon }, k = 1 / 111320, e = k / cos(works.lat * PI / 180), { hx, hy } = o.w;
    const cable = (x, y) => roped(works.lat + (y - hy) * k, works.lon + (x - hx) * e);
    const roads = works.high?.length ? highways(home) : null;
    if (map.rails?.length) {
        for (const kind of ['rail', 'tram']) rails({ ...home, kind });
        const v = viaducts({ ...home, hung: roads?.hung });
        out.props.push(...v.props); out.over.push(...v.over);
        if (reach.street) out.props.push(...wires({ ...home, cable }));
    }
    if (roads) { out.props.push(...roads.props); out.over.push(...roads.over); }
    if (works.deck) out.walls.push(...piers({ ...home, deck: works.deck }));
    if (map.ropes?.length) ropes(home);
    if (map.strips?.length && reach.street) airfield(home);
    return out;
}
