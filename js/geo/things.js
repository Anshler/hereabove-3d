/**
 * The small lonely things of a region, as solid shapes of the town's mesh (geo/town.js Sheet): what stands in its fields (walls, rails, tunnels of foil, vine
 * posts), at its water (boats, jetties, stones), in its cemeteries and on its pitches, and now and then beside a street a shrine, a hydrant, a cart shut for the night.
 *
 * Where a field, a bank, a pitch lies is the map's; the thing is decoration, dealt by map metres, few enough to be noticed. Every place taken is noted (`props`)
 * whether it is near enough to be drawn or not, so nothing makes way for the viewer.
 *
 * Pure (worker, Node).
 * @module geo/things
 */
import { NOWHERE, gridOf, hash } from './anchor.js';
import { KIND } from './kinds.js';
import { CONTOUR, CROP, WAYS, rowsOf } from './land.js';
import { MAT, SKIN, areaOf, boxOf } from './town.js';
import { thingOf } from './kerbside.js';

const { min, max, floor, ceil, hypot, abs, sin, cos, sqrt, PI } = Math, TAU = 2 * PI;
const pick = (list, k) => list[min(list.length - 1, floor(k * list.length))];
const tone = (c, k) => c.map((v) => min(255, v * k));
const IRON = [52, 56, 58], WOOD = [116, 94, 72], GREY = [150, 148, 142], STONE = [138, 134, 126], WHITE = [206, 206, 200];
/** What stands beside the streets of a region, as often as it is met. */
const BESIDE = {
    japan: 'shrine shrine sign bins sign', korea: 'sign bins cart', seasia: 'spirit spirit cart cart', china: 'cart bins', southasia: 'pillar cart cart', mediterranean: 'pillar fountain hydrant sort', aegean: 'pillar fountain', france: 'hydrant sort fountain', britain: 'sort',
    alps: 'trough cross cross sort', north: 'sort hydrant', iceland: 'hydrant sort', america: 'hydrant hydrant papers', latin: 'pillar cart hydrant', oceania: 'hydrant sort', maghreb: 'cart fountain', cape: 'hydrant', world: 'cart',
};
/** Boats by region: [kind, colours of the hull]. */
const BOATS = {
    seasia: ['sampan', [[96, 76, 58], [74, 82, 80], [110, 84, 60]]], china: ['sampan', [[92, 72, 54]]], southasia: ['sampan', [[86, 70, 56], [78, 92, 98]]], japan: ['skiff', [[196, 198, 194], [150, 164, 168]]], britain: ['narrow', [[44, 62, 54], [46, 54, 76], [104, 48, 44]]],
    mediterranean: ['skiff', [[70, 100, 118], [196, 194, 184], [116, 62, 50]]], aegean: ['skiff', [[204, 204, 198], [66, 100, 124]]],
};
const OTHER = ['skiff', [[108, 86, 64], [70, 88, 80], [176, 174, 164]]];

/**
 * @param {{map:object, plan:object, st:object, reach:object, ground:(x:number, y:number) => number, m:object, props:number[][], green:object, soil:object, clear:Function, used:object|null, w:object}} o `used`: geo/land.js landOf;
 *   the rest is buildTown's own (geo/town.js). New places go to `props`, walls to `green.walls`
 */
export function furnish({ map, fill, plan, st, reach, ground, m, props, parked = [], green, soil, clear, used, w = NOWHERE }) {
    const R = reach.street, FAR = max(R, 175);
    // The places taken, by cells of four metres.
    const cells = new Map(), key = (x, y) => floor(x / 4) * 8192 + floor(y / 4), note = (p) => { const k = key(p[0], p[1]); cells.get(k)?.push(p) ?? cells.set(k, [p]); };
    props.forEach(note);
    for (let i = 0; i < parked.length; i += 3) note(parked.slice(i, i + 3));
    const crowded = (x, y, r) => { for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (const p of cells.get(key(x + 4 * i, y + 4 * j)) ?? []) if (hypot(p[0] - x, p[1] - y) < p[2] + r) return true; return false; };
    for (let i = 0; i < map.lamps.length; i += 4) note([map.lamps[i], map.lamps[i + 1], 1.2]);
    /** Is there room for something r wide: on dry land, off walls and ways, away from him who arrives? */
    const free = (x, y, r, edge = 0) => {
        if (w.off(x, y) < 2.8 + r || crowded(x, y, r + 0.4)) return false;
        const q = max(0, r - edge);                          // (the plan's cells are 1.5 m wide: `edge` forgives what a kerb may lie off by)
        for (let k = 0; k < 9; k++) { const X = x + (k < 8 ? q * cos(k * TAU / 8) : 0), Y = y + (k < 8 ? q * sin(k * TAU / 8) : 0); if (plan.height(X, Y) || plan.way(X, Y) || plan.wet(X, Y)) return false; }
        return true;
    };
    const take = (x, y, r) => { const p = [x, y, r]; note(p); props.push(p); m.at(x, y, r + 1); return ground(x, y); };
    /** The same on the water or at its very edge, where nobody walks: none of the street's places. */
    const hold = (x, y, r) => { note([x, y, r]); m.at(x, y, r + 1); return ground(x, y); };
    /** An arched skin over a line: from (x, y) along (u, v), l long, b to each side, h high; its ends shut. */
    const arch = (x, y, u, v, l, b, h, z, n, c, par = 0) => {
        const at = (s, k) => { const a = PI * k / 6, X = x + u * s - v * b * cos(a), Y = y + v * s + u * b * cos(a); return [X, Y, z(x + u * s, y + v * s) + h * sin(a)]; };
        for (let i = 0; i < n; i++) for (let k = 0; k < 6; k++) m.as(tone(c, 0.94 + 0.06 * ((i + k) % 2)), MAT.plain, par).poly(at(i / n * l, k), at((i + 1) / n * l, k), at((i + 1) / n * l, k + 1), at(i / n * l, k + 1));
        for (const s of [0, l]) for (let k = 1; k < 5; k += 2) m.as(tone(c, 0.82), MAT.plain, par).poly(at(s, 0), at(s, k), at(s, k + 1), at(s, min(k + 2, 6)));
    };

    fields();
    shores();
    graves();
    pitches();
    streets();
    wild();

    // ---- fields -------------------------------------------------------------------------------------
    function fields() {
        if (!used?.any) return;
        const at = used.near(R > 120 ? 560 : 410);
        // Tunnels of foil over vegetable beds, side by side along the plot; posts in the vineyards.
        const vines = new Set();
        used.plots.forEach((p) => {
            const { x, y } = p.mid ?? {};
            if (p.crop === CROP.vine) vines.add(p.way);
            if (!p.foil || x === undefined || hypot(x, y) > FAR + 40) return;
            const a = p.way / WAYS * PI, u = cos(a), v = sin(a), l = min(0.62 * used.use.long, 44), n = min(4, floor(used.use.wide / 7.4));
            for (let i = 0; i < n; i++) {
                const o = (i - (n - 1) / 2) * 7, X = x - v * o - u * l / 2, Y = y + u * o - v * l / 2, inside = [0, 0.25, 0.5, 0.75, 1].every((t) => [-3, 3].every((q) => { const px = X + u * l * t - v * q, py = Y + v * l * t + u * q; return at(px, py) === p && !plan.way(px, py) && !plan.height(px, py) && !plan.wet(px, py) && w.off(px, py) > 7; }));
                if (!inside) continue;
                const top = max(ground(X, Y), ground(X + u * l, Y + v * l)) + 2.5;
                green.walls.push(X, Y, X + u * l, Y + v * l, 2.4, top, 0);
                if (hypot(x, y) > FAR) continue;
                m.at(x, y, l / 2);
                arch(X, Y, u, v, l, 2.4, 2.6, ground, 8, [178, 184, 184], 2);
                for (const s of [0.02, l - 0.02]) { const q = s < 1 ? -1 : 1, z = ground(X + u * s, Y + v * s); m.as([120, 124, 122]).box(X + u * (s + q * 0.03), Y + v * (s + q * 0.03), z, z + 1.95, -v, u, 0.55, 0.02); }
            }
        });
        for (const way of vines) {
            const [kx, ky] = rowsOf(way === CONTOUR ? 0 : way, 2.2), k2 = kx * kx + ky * ky, k = sqrt(k2), ax = -ky / k, ay = kx / k, m0 = kx * w.x0 + ky * w.y0, t0 = ax * w.x0 + ay * w.y0, S = 5.6, Q = R * 0.62;
            for (let i = ceil(m0 - Q * k); i <= m0 + Q * k; i++) for (let j = ceil((t0 - Q) / S); j <= (t0 + Q) / S; j++) {
                const X = i * kx / k2 + ax * j * S, Y = i * ky / k2 + ay * j * S, x = w.x(X), y = w.y(Y), p = at(x, y), d = hypot(x, y);
                if (d > Q || p?.crop !== CROP.vine || p.way !== way || plan.way(x, y) || plan.height(x, y) || at(x + 0.8, y) !== p || at(x - 0.8, y) !== p || w.off(x, y) < 1.5) continue;
                const z = ground(x, y);
                m.at(x, y, 0.3).as(tone(WOOD, 0.9 + 0.3 * hash(i, j, 151)), MAT.skin, SKIN.boards).rod(x, y, z - 0.1, z + 1.62 + 0.12 * hash(i, j, 152), 0.045, 0.04);
            }
        }
        // Round pasture what the country fences with: dry stone, rails, or posts.
        const kind = { isles: 'stone', alps: 'rail', north: 'rail', cold: 'rail', prairie: 'post', pampa: 'post', polder: '', west: 'post' }[used.use.name];
        if (!kind) return;
        for (const g of used.fields) {
            const r = g[0];
            for (let i = 0; i < r.length; i += 2) {
                const j = (i + 2) % r.length, l = hypot(r[j] - r[i], r[j + 1] - r[i + 1]), n = floor(l / 4), u = (r[j] - r[i]) / l, v = (r[j + 1] - r[i + 1]) / l, near = hypot(r[i] + u * l / 2, r[i + 1] + v * l / 2);
                if (g.cut?.[i >> 1] || n < 2 || near > FAR + l / 2) continue;
                for (let q = 0; q < n; q++) {
                    const s = l / n, x = r[i] + u * s * q, y = r[i + 1] + v * s * q, x2 = x + u * s, y2 = y + v * s, mx = (x + x2) / 2, my = (y + y2) / 2;
                    if (hypot(mx, my) > FAR || w.off(mx, my) < 6 || ![1, -1].some((o) => at(mx - v * 2 * o, my + u * 2 * o)?.crop === CROP.hay)) continue;
                    if ([0, 0.5, 1].some((t) => [-1.6, 0, 1.6].some((o) => { const X = x + u * s * t - v * o, Y = y + v * s * t + u * o; return plan.way(X, Y) || plan.wet(X, Y) || plan.height(X, Y); })) || w.at(mx, my, 153, 1) < 0.05) continue;      // (a gate, or where the wall has come down)
                    const a = ground(x, y), b = ground(x2, y2), top = max(a, b) + (kind === 'stone' ? 1.15 : 1.1);
                    green.walls.push(x, y, x2, y2, kind === 'stone' ? 0.28 : 0.06, top, kind === 'stone' ? 0 : 1);
                    if (hypot(mx, my) > R * 1.1) continue;
                    m.at(mx, my, s / 2);
                    if (kind === 'stone') {
                        const c = tone([146, 142, 132], 0.86 + 0.26 * w.at(mx, my, 154)), P = (t, o, z) => [x + u * s * t - v * o, y + v * s * t + u * o, (t ? b : a) + z];
                        m.as(c, MAT.skin, SKIN.stone).poly(P(0, 0.28, -0.2), P(1, 0.28, -0.2), P(1, 0.19, 1.05), P(0, 0.19, 1.05)).poly(P(0, -0.28, -0.2), P(1, -0.28, -0.2), P(1, -0.19, 1.05), P(0, -0.19, 1.05)).as(tone(c, 1.1), MAT.skin, SKIN.stone).poly(P(0, 0.22, 1.05), P(1, 0.22, 1.05), P(1, -0.22, 1.05), P(0, -0.22, 1.05));
                    } else {
                        m.as(WOOD, MAT.skin, SKIN.boards).rod(x, y, a - 0.2, a + 1.15, 0.055);
                        for (const z of kind === 'rail' ? [0.45, 0.92] : [0.4, 0.7, 1.0]) { const h = kind === 'rail' ? 0.05 : 0.008; m.as(kind === 'rail' ? tone(WOOD, 1.1) : IRON).poly([x, y, a + z - h], [x2, y2, b + z - h], [x2, y2, b + z + h], [x, y, a + z + h]); }
                    }
                }
            }
        }
    }

    // ---- the water's edge ---------------------------------------------------------------------------
    /** A hull l long and b wide on (x, y), its bow the way of (u, v): sides that flare, a dark inside, a rim. */
    function hull(x, y, z, u, v, l, b, h, rise, c, inside) {
        const N = 8, P = (t, o, e) => { const f = max(0.04, 1 - abs(t) ** (t > 0 ? 2.2 : 3.4)) * b / 2; return [x + u * t * l / 2 - v * f * o, y + v * t * l / 2 + u * f * o, z + e + rise * (t > 0 ? t ** 2 : 0.5 * t * t)]; };
        for (let i = 0; i < N; i++) {
            const t = 2 * i / N - 1, s = t + 2 / N;
            for (const o of [-1, 1]) {
                m.as(c).poly(P(t, 0.72 * o, -0.12), P(s, 0.72 * o, -0.12), P(s, o, h), P(t, o, h));
                m.as(tone(c, 1.18)).poly(P(t, o, h), P(s, o, h), P(s, 0.88 * o, h), P(t, 0.88 * o, h));
                m.as(tone(inside, 0.8)).poly(P(t, 0.88 * o, h), P(s, 0.88 * o, h), P(s, 0.7 * o, 0.10), P(t, 0.7 * o, 0.10));
            }
            m.as(inside, MAT.ribs).poly(P(t, -0.7, 0.10), P(s, -0.7, 0.10), P(s, 0.7, 0.10), P(t, 0.7, 0.10));
        }
        return P;
    }
    function boat(kind, x, y, z, u, v, c, k) {
        if (kind === 'narrow') {
            m.as([34, 36, 40]).box(x, y, z - 0.15, z + 0.5, u, v, 6.4, 1.02).as(c).box(x - u * 0.5, y - v * 0.5, z + 0.5, z + 1.25, u, v, 5.0, 0.86).as(tone(c, 0.8)).box(x - u * 0.5, y - v * 0.5, z + 1.25, z + 1.31, u, v, 5.1, 0.92);
            for (let i = 0; i < 5; i++) for (const s of [-1, 1]) { const o = -4 + i * 1.7; m.as([58, 66, 70], MAT.plain, 2).box(x + u * o - v * s * 0.865, y + v * o + u * s * 0.865, z + 0.72, z + 1.08, u, v, 0.36, 0.012); }
            m.as([128, 122, 108]).box(x + u * 5.6, y + v * 5.6, z + 0.5, z + 0.62, u, v, 0.7, 0.8).as(IRON).rod(x - u * 1.6, y - v * 1.6, z + 1.3, z + 1.75, 0.07);
            return;
        }
        const sampan = kind === 'sampan', l = sampan ? 5.6 + k : 3.6 + 0.8 * k, b = sampan ? 1.25 : 1.4;
        hull(x, y, z, u, v, l, b, sampan ? 0.34 : 0.42, sampan ? 0.42 : 0.22, c, sampan ? tone(c, 1.15) : [142, 122, 96]);
        for (const o of sampan ? [-0.62, 0.5] : [-0.42, 0.05, 0.5]) { const f = b * 0.40 * (1 - abs(o) ** 2.6); m.as([134, 112, 84]).box(x + u * o * l / 2, y + v * o * l / 2, z + 0.27, z + 0.31, -v, u, f, 0.11, true); }
        if (sampan && k > 0.35) arch(x - u * 0.95, y - v * 0.95, u, v, 1.9, 0.56, 0.86, () => z + 0.32, 3, [128, 112, 84]);
        else m.as([150, 130, 100]).box(x - v * 0.18, y + u * 0.18, z + 0.33, z + 0.36, u, v, l * 0.34, 0.025, true);      // (its oar, laid in)
    }
    function shores() {
        const [kind, hulls] = BOATS[st.name] ?? OTHER, long = kind === 'narrow' ? 6.6 : 3.2, half = kind === 'narrow' ? 1.05 : 0.7;
        for (const r of map.water) {
            // (Fountains, pools and streams one steps over carry none; nor does the sea, where there are waves.)
            if (r.cls === 'ocean' || r.cls === 'swimming_pool' || !r[0]) continue;
            for (const ring of r) for (let i = 0; i < ring.length; i += 2) {
                const j = (i + 2) % ring.length, l = hypot(ring[j] - ring[i], ring[j + 1] - ring[i + 1]), u = (ring[j] - ring[i]) / l, v = (ring[j + 1] - ring[i + 1]) / l;
                if (l < 1.5 || hypot((ring[i] + ring[j]) / 2, (ring[i + 1] + ring[j + 1]) / 2) > FAR + l / 2) continue;
                for (let s = 1; s < l - 0.5; s += 2) {
                    const x = ring[i] + u * s, y = ring[i + 1] + v * s, lot = w.at(x, y, 155, 1), side = plan.wet(x - v * 3, y + u * 3) ? 1 : plan.wet(x + v * 3, y - u * 3) ? -1 : 0, nx = -v * side, ny = u * side, d = hypot(x, y);
                    if (!side || d > FAR || plan.wet(x - nx * 2.4, y - ny * 2.4) || plan.height(x - nx, y - ny)) continue;
                    const soft = soil.lawn(x - nx * 3, y - ny * 3) && !plan.way(x - nx * 2.5, y - ny * 2.5), wide = [5, 8, 11].every((q) => plan.wet(x + nx * q, y + ny * q));
                    if (lot < 0.022 && wide && l > 5) {
                        const o = half + 1.5, X = x + nx * o, Y = y + ny * o, turn = w.at(x, y, 156, 1) < 0.5 ? 1 : -1;
                        if (![-1, -0.5, 0, 0.5, 1].every((t) => [-half - 0.3, half + 0.3].every((q) => plan.wet(X + u * long * t + nx * q, Y + v * long * t + ny * q) && !plan.way(X + u * long * t + nx * q, Y + v * long * t + ny * q))) || crowded(X, Y, long + 1)) continue;
                        const show = d < R * 1.2, k = w.at(x, y, 157, 1), z = min(ground(X, Y), ground(X + u * long, Y + v * long), ground(X - u * long, Y - v * long)), c = pick(hulls, w.at(x, y, 158, 1));
                        hold(X, Y, min(long, 3.4));
                        if (show) boat(kind, X, Y, max(z, ground(X, Y) - 0.06), u * turn, v * turn, c, k);
                        // A plank jetty beside it where the bank is grass.
                        const jx = x + u * turn * (long + 1.2), jy = y + v * turn * (long + 1.2);
                        if (soft && k < 0.75 && plan.wet(jx + nx * 5, jy + ny * 5) && !plan.wet(jx - nx * 2, jy - ny * 2) && !plan.way(jx, jy) && !crowded(jx + nx * 2, jy + ny * 2, 1)) {
                            const top = ground(jx - nx * 1.2, jy - ny * 1.2) + 0.28;
                            hold(jx + nx * 1.6, jy + ny * 1.6, 1.0);
                            if (show) {
                                m.as([128, 116, 98], MAT.ribs).box(jx + nx * 1.6, jy + ny * 1.6, top - 0.07, top, nx, ny, 3.1, 0.62, true).as(tone(WOOD, 0.75));
                                for (const a of [-1.2, 1.6, 4.4]) for (const b of [-0.55, 0.55]) { const px = jx + nx * a + u * b, py = jy + ny * a + v * b; m.rod(px, py, ground(px, py) - 0.5, top + (a > 4 ? 0.55 : 0.02), 0.07); }
                            }
                        }
                    } else if (soft && lot > 0.90 && d < R * 0.8 + 40) {
                        // Stones where the bank is soft, mostly in the water.
                        const k = (lot - 0.90) * 10, o = 0.9 * w.at(x, y, 159, 1) - 0.2, X = x + nx * o, Y = y + ny * o, q = 0.22 + 0.42 * k * k;
                        if (crowded(X, Y, q) || w.off(X, Y) < 2) continue;
                        const z = hold(X, Y, q);
                        if (d < R * 0.8) rock(X, Y, z, q, lot * 977 % 1);
                    }
                }
            }
        }
    }
    /** A stone, half in the ground. */
    function rock(x, y, z, r, k) {
        const a = k * TAU, h = r * (0.7 + 0.5 * k);
        m.as(tone(STONE, 0.78 + 0.4 * (k * 7 % 1)), MAT.skin, SKIN.concrete).turned(x, y, z, [[-0.25 * r, r, r * 0.78], [h * 0.35, r * 0.94, r * 0.74], [h * 0.75, r * 0.62, r * 0.50], [h, r * 0.16, r * 0.12]], cos(a), sin(a), 7);
    }

    // ---- wild land ----------------------------------------------------------------------------------
    /** Boulders: where the map has rock, on steep heath and in steep woods; in a desert stones far apart, and where they grow, cacti. */
    function wild() {
        const n = 280, G = gridOf(w, n, 1), what = new Uint8Array(n * n), D = min(R * 0.9, 130), P = 4.5, { desert, cactus } = used?.use ?? {};
        for (const g of map.green) if (g.kind === KIND.meadow || g.kind === KIND.scrub || g.kind === KIND.wood) fill(g, n, G.cell, (i) => { what[i] = 1; }, G.u, G.v);
        for (const g of map.rock ?? []) fill(g, n, G.cell, (i) => { what[i] = 2; }, G.u, G.v);
        if (!desert && !what.some(Boolean)) return;
        const at = (x, y) => { const i = floor(x / G.cell + G.u), j = floor(y / G.cell + G.v); return i < 0 || j < 0 || i >= n || j >= n ? 0 : what[j * n + i]; }, lo = (o, d) => floor((o + d) / P);
        for (let J = lo(w.y0, -D); J <= lo(w.y0, D); J++) for (let I = lo(w.x0, -D); I <= lo(w.x0, D); I++) {
            const x = w.x((I + 0.1 + 0.8 * hash(I, J, 170)) * P), y = w.y((J + 0.1 + 0.8 * hash(I, J, 171)) * P), k = hash(I, J, 172), kind = at(x, y), bare = !kind && desert && soil.town(x, y) < 0.08 && !soil.lawn(x, y);
            if (k > 0.4 || (!kind && !bare) || hypot(x, y) > D) continue;
            const slope = hypot(ground(x + 4, y) - ground(x - 4, y), ground(x, y + 4) - ground(x, y - 4)) / 8, p = kind === 2 ? 0.34 : bare ? 0.10 : 0.30 * min(1, max(0, (slope - 0.16) / 0.4)), size = hash(I, J, 173), r = kind === 2 || slope > 0.3 ? 0.25 + 1.1 * size ** 3 : 0.14 + 0.5 * size ** 3;
            if (cactus && bare && k > 0.385 && free(x, y, 0.4)) { saguaro(x, y, take(x, y, 0.35), size); continue; }
            if (k < p && free(x, y, r)) rock(x, y, take(x, y, r) - 0.12 * r - slope * r * 0.5, r, hash(I, J, 174));
        }
    }
    function saguaro(x, y, z, k) {
        const h = 2.6 + 4.2 * k, a = k * 31, c = [84, 104, 72], stem = (X, Y, z0, H, r) => m.as(c, MAT.ribs).turned(X, Y, z0, [[-0.1, r * 0.82, r * 0.82], [H * 0.5, r, r], [H - r, r * 0.92, r * 0.92], [H - 0.2 * r, r * 0.5, r * 0.5], [H, 0.02, 0.02]], 1, 0, 9);
        stem(x, y, z, h, 0.19 + 0.04 * k);
        for (let i = 0; h > 3.6 && i < 1 + floor(k * 2.9); i++) {
            const b = a + i * 2.3, u = cos(b), v = sin(b), up = z + h * (0.38 + 0.12 * i), o = 0.62;
            m.as(c, MAT.ribs).box(x + u * o * 0.5, y + v * o * 0.5, up - 0.12, up + 0.12, u, v, o * 0.5, 0.115, true);
            stem(x + u * o, y + v * o, up - 0.14, h * (0.26 + 0.1 * (i % 2)), 0.13);
        }
    }

    // ---- cemeteries ---------------------------------------------------------------------------------
    function graves() {
        const D = min(R * 0.42, 62), jp = st.name === 'japan', east = /korea|china|seasia/.test(st.name), south = /mediterranean|latin|france|aegean/.test(st.name), plain = /maghreb/.test(st.name);
        for (const g of map.green) {
            if (g.sort !== 'graves' || !g[0]?.length) continue;
            const a = (g.way ?? 0) / WAYS * PI, u = cos(a), v = sin(a), P = jp ? 1.9 : south ? 2.6 : 2.9, Q = jp ? 1.5 : 1.7, T = 125;
            const inside = (x, y) => { let c = false; for (const r of g) for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if (r[i + 1] > y !== r[j + 1] > y && x < (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; return c; };
            const s0 = u * w.x0 + v * w.y0, t0 = u * w.y0 - v * w.x0;
            for (let j = ceil((t0 - T) / P); j <= (t0 + T) / P; j++) for (let i = ceil((s0 - T) / Q); i <= (s0 + T) / Q; i++) {
                const k = hash(i, j, 160);
                if (k > 0.72 || hash(floor(i / 9), floor(j / 7), 161) < 0.22 || (i % 9 + 9) % 9 === 0) continue;      // (plots with ways between them, and some still empty)
                const x = w.x((i * u) * Q - (j * v) * P), y = w.y((i * v) * Q + (j * u) * P);
                if (hypot(x, y) > T || !inside(x, y) || !free(x, y, 0.45)) continue;
                const d = hypot(x, y), z = take(x, y, 0.5), c = tone(k < 0.3 ? [168, 166, 160] : k < 0.5 ? [112, 114, 116] : [142, 134, 122], 0.85 + 0.3 * hash(i, j, 162)), h = (0.62 + 0.4 * hash(i, j, 163));
                if (d > D) continue;
                if (jp) { m.as(tone(c, 0.94)).box(x, y, z - 0.1, z + 0.22, u, v, 0.5, 0.52).as(c).box(x, y, z + 0.22, z + 0.5, u, v, 0.31, 0.31).box(x, y, z + 0.5, z + 0.5 + h, u, v, 0.15, 0.15); if (k < 0.28) for (const o of [-0.12, 0.05]) m.as([150, 132, 106]).box(x + u * o - v * 0.5, y + v * o + u * 0.5, z, z + 1.7, u, v, 0.04, 0.01); }
                else if (east) m.as(tone(c, 1.1)).box(x, y, z - 0.1, z + 0.34, u, v, 0.55, 0.95).as(c).box(x - v * 0.85, y + u * 0.85, z, z + 0.7 + 0.4 * h, u, v, 0.42, 0.07);
                else if (south) { m.as(c).box(x, y, z - 0.1, z + 0.3, u, v, 0.48, 0.98); if (k < 0.5) m.as(tone(c, 1.1)).box(x - v * 0.85, y + u * 0.85, z + 0.3, z + 1.05, u, v, 0.045, 0.045).box(x - v * 0.85, y + u * 0.85, z + 0.74, z + 0.83, u, v, 0.23, 0.045); }
                else if (plain) m.as(tone(c, 1.15)).box(x, y, z - 0.1, z + 0.1, u, v, 0.32, 0.8).as(c).box(x - v * 0.8, y + u * 0.8, z, z + 0.55, u, v, 0.2, 0.06);
                else { m.as(c, MAT.skin, SKIN.concrete).box(x, y, z - 0.15, z + h, u, v, 0.3 + 0.1 * k, 0.055); if (k < 0.3) m.as(tone(c, 1.05)).box(x, y, z + h, z + h + 0.12, u, v, 0.18, 0.05); }
            }
        }
    }

    // ---- pitches ------------------------------------------------------------------------------------
    /** Goals, hoops or a net, by a pitch's size; a swing and a slide where children play. */
    function pitches() {
        for (const g of map.pitches ?? []) {
            const r = g[0], area = r?.length >= 6 ? areaOf(r) : 0, q = area > 60 && area < 13000 && boxOf(r, area);
            if (!q || hypot(q.x, q.y) > FAR || (g.sort !== 'playground' && q.fill < 0.86)) continue;
            const { x, y, ux, uy, hx, hy } = q, show = hypot(x, y) < R * 1.1, at = (a, b) => [x + ux * a - uy * b, y + uy * a + ux * b], room = (a, b, k) => { const [X, Y] = at(a, b); return free(X, Y, k); };
            const post = (a, b, z1, rad) => { const [X, Y] = at(a, b); m.rod(X, Y, ground(X, Y) - 0.1, ground(X, Y) + z1, rad); return [X, Y, ground(X, Y) + z1]; };
            const bar = (A, B, k) => m.poly([A[0], A[1], A[2] - k], [B[0], B[1], B[2] - k], [B[0], B[1], B[2] + k], [A[0], A[1], A[2] + k]).poly([A[0] - uy * k, A[1] + ux * k, A[2]], [B[0] - uy * k, B[1] + ux * k, B[2]], [B[0] + uy * k, B[1] - ux * k, B[2]], [A[0] + uy * k, A[1] - ux * k, A[2]]);
            if (g.sort === 'playground') {
                if (min(hx, hy) < 3.5 || !room(0, 0, 1.9)) continue;
                take(x, y, 1.9);
                if (show) {
                    m.as([112, 84, 60], MAT.skin, SKIN.boards);
                    for (const a of [-1.7, 1.7]) for (const b of [-0.75, 0.75]) { const [X, Y] = at(a, b), [X1, Y1] = at(a, 0), z = ground(X, Y); m.poly([X - ux * 0.05, Y - uy * 0.05, z - 0.1], [X + ux * 0.05, Y + uy * 0.05, z - 0.1], [X1 + ux * 0.05, Y1 + uy * 0.05, z + 2.2], [X1 - ux * 0.05, Y1 - uy * 0.05, z + 2.2]); }
                    const A = [...at(-1.8, 0), ground(...at(-1.8, 0)) + 2.2], B = [...at(1.8, 0), ground(...at(1.8, 0)) + 2.2];
                    bar(A, B, 0.05);
                    for (const a of [-0.75, 0.75]) { const z = ground(...at(a, 0)); m.as(IRON); for (const o of [-0.2, 0.2]) m.rod(...at(a + o, 0), z + 0.5, z + 2.18, 0.012); m.as([44, 46, 50]).box(...at(a, 0), z + 0.46, z + 0.5, ux, uy, 0.23, 0.09, true); }
                }
                if (min(hx, hy) > 6 && room(0, 4.6, 1.3)) {
                    const [X, Y] = at(0, 4.6), z = take(X, Y, 1.3);
                    if (show) { const S = (a, b, h) => [...at(a, 4.6 + b), z + h]; m.as([92, 112, 118]).poly(S(-0.4, -0.25, 1.5), S(1.5, -0.25, 0.25), S(1.5, 0.25, 0.25), S(-0.4, 0.25, 1.5)).as([124, 60, 48]); for (const b of [-0.25, 0.25]) m.poly(S(-0.4, b, 1.5), S(1.5, b, 0.25), S(1.5, b, 0.4), S(-0.4, b, 1.68)); m.as(IRON).rod(...at(-0.5, 4.36), z, z + 2.0, 0.03).rod(...at(-0.5, 4.84), z, z + 2.0, 0.03).rod(...at(-1.0, 4.36), z, z + 1.5, 0.03).rod(...at(-1.0, 4.84), z, z + 1.5, 0.03).as([112, 84, 60], MAT.ribs).box(...at(-0.72, 4.6), z + 1.44, z + 1.5, ux, uy, 0.32, 0.27, true); }
                }
                continue;
            }
            const goal = hx > 38 && hx < 62 && hy > 22 && hy < 42 && st.name !== 'america', hoop = hx > 10.5 && hx < 17 && hy > 5.5 && hy < 10 && hx / hy < 2.05;
            if (!goal && !hoop) continue;
            for (const e of [-1, 1]) {
                const a = e * (goal ? min(hx - 1.5, 52) : hx - 1.1), b = goal ? 3.66 : 0;
                if (goal ? !room(a, b, 0.2) || !room(a, -b, 0.2) : !room(a, 0, 0.3)) continue;
                for (const o of goal ? [-b, b] : [0]) { const [X, Y] = at(a, o); take(X, Y, 0.2); }
                if (!show) continue;
                m.at(...at(a, 0), 4);
                if (goal) { m.as(WHITE); const A = post(a, -b, 2.44, 0.06), B = post(a, b, 2.44, 0.06); m.poly([A[0], A[1], A[2] - 0.06], [B[0], B[1], B[2] - 0.06], [B[0], B[1], B[2] + 0.06], [A[0], A[1], A[2] + 0.06]); } else {
                    const [X, Y] = at(a, 0), z = ground(X, Y), [bx, by] = at(a - e * 0.95, 0), [rx, ry] = at(a - e * 1.25, 0);
                    m.as(IRON).rod(X, Y, z - 0.1, z + 3.3, 0.06).box(...at(a - e * 0.45, 0), z + 3.2, z + 3.28, ux, uy, 0.5, 0.04, true).as([186, 186, 180]).box(bx, by, z + 2.9, z + 3.95, ux, uy, 0.02, 0.9, true).as([150, 74, 50]).box(rx, ry, z + 3.03, z + 3.06, ux, uy, 0.24, 0.22, true);
                }
            }
        }
    }

    // ---- beside the streets -------------------------------------------------------------------------
    function streets() {
        const kinds = (BESIDE[st.name] ?? BESIDE.world).split(' '), STEP = 13;
        for (const q of map.roads) {
            if (!q.line || q.bridge || !/^(minor|tertiary|secondary|primary|service|path|track)$/.test(q.cls)) continue;
            const [ax, ay, bx, by, l] = q.line, u = (bx - ax) / l, v = (by - ay) / l;
            if (hypot((ax + bx) / 2, (ay + by) / 2) > FAR + l / 2) continue;
            for (let s = 4; s < l - 3; s += STEP) {
                const lot = w.at(ax + u * s, ay + v * s, 164, 1);
                if (lot > 0.16) continue;
                const side = w.at(ax + u * s, ay + v * s, 165, 1) < 0.5 ? 1 : -1, nx = -v * side, ny = u * side, kind = pick(kinds, w.at(ax + u * s, ay + v * s, 166, 1)), size = { sort: 2.1, cart: 1.05, papers: 0.75, trough: 1.0, shrine: 0.6, bins: 0.75 }[kind] ?? 0.42, o = q.half + 0.6 + ({ sort: 0.8, cart: 0.6, trough: 0.75, bins: 0.5 }[kind] ?? size), x = ax + u * s + nx * o, y = ay + v * s + ny * o, town = soil.town(x, y);
                if (hypot(x, y) > FAR || !(/shrine|spirit|pillar|cross/.test(kind) ? town < 0.97 : town > 0.35) || !clear(x, y, size) || !free(x, y, size, 0.5)) continue;
                const z = take(x, y, size), k = w.at(x, y, 167, 1);
                if (hypot(x, y) < R * 0.9) put(kind, x, y, z, u, v, nx, ny, k);
            }
        }
    }
    /** One of them, its back to (nx, ny). */
    function put(kind, x, y, z, u, v, nx, ny, k) {
        const P = (a, o) => [x + u * a + nx * o, y + v * a + ny * o];
        /** A little gabled roof, its ridge along the street: half lengths a, o; foot and rise. */
        const gable = (a, o, z0, h, c, mat = MAT.plain) => { const Q = (i, j, e) => [...P(a * i, o * j), z + e]; m.as(c, mat).poly(Q(-1, -1, z0), Q(1, -1, z0), Q(1, 0, z0 + h), Q(-1, 0, z0 + h)).poly(Q(1, 1, z0), Q(-1, 1, z0), Q(-1, 0, z0 + h), Q(1, 0, z0 + h)).as(tone(c, 0.7)); for (const i of [-0.9, 0.9]) m.poly(Q(i, -0.9, z0), Q(i, 0.9, z0), Q(i, 0, z0 + h * 0.92)); };
        if (kind === 'shrine') {
            // A wayside shrine: a stone foot, a small wooden house open to the street, in it a stone figure with a faded bib.
            m.as(tone(STONE, 0.9), MAT.skin, SKIN.stone).box(...P(0, 0), z - 0.15, z + 0.38, u, v, 0.55, 0.42).as([96, 74, 56], MAT.skin, SKIN.boards).box(...P(0, 0.3), z + 0.38, z + 1.12, u, v, 0.42, 0.025);
            for (const s of [-0.42, 0.42]) m.box(...P(s, 0), z + 0.38, z + 1.12, nx, ny, 0.32, 0.025);
            gable(0.60, 0.50, 1.10, 0.30, [74, 78, 80]);
            m.as([150, 148, 140]).drum(...P(0, 0.05), z + 0.38, z + 0.74, 0.11, 0.02).turned(...P(0, 0.05), z + 0.72, [[0, 0.05, 0.05], [0.06, 0.085, 0.085], [0.13, 0.075, 0.075], [0.18, 0.02, 0.02]], u, v, 7).as([122, 66, 58]).box(...P(0, -0.07), z + 0.58, z + 0.70, u, v, 0.075, 0.012);
        } else if (kind === 'spirit') {
            // A spirit house on its post, with a tray for incense.
            const c = pick([[142, 80, 66], [178, 162, 118], [184, 184, 176]], k);
            m.as([176, 172, 162]).box(...P(0, 0), z - 0.1, z + 0.1, u, v, 0.3, 0.3).rod(...P(0, 0), z + 0.1, z + 1.12, 0.08).as(tone(c, 0.9)).box(...P(0, 0), z + 1.12, z + 1.2, u, v, 0.4, 0.36, true).as([196, 180, 142]).box(...P(0, 0.08), z + 1.2, z + 1.55, u, v, 0.22, 0.18);
            for (const a of [-0.3, 0.3]) m.as(c).rod(...P(a, -0.24), z + 1.2, z + 1.55, 0.02);
            gable(0.42, 0.36, 1.53, 0.26, tone(c, 0.85));
            m.as([120, 96, 60]).drum(...P(0, -0.24), z + 1.2, z + 1.28, 0.05);
        } else if (kind === 'pillar') {
            // A niche in a plastered pillar.
            const c = st.name === 'aegean' ? [222, 222, 214] : pick(st.houses, k);
            m.as(tone(STONE, 1.05), MAT.skin, SKIN.stone).box(...P(0, 0), z - 0.1, z + 0.35, u, v, 0.36, 0.30).as(c).box(...P(0, 0), z + 0.35, z + 1.75, u, v, 0.30, 0.24).as([58, 52, 48]).box(...P(0, -0.245), z + 1.05, z + 1.55, u, v, 0.16, 0.004).as([150, 146, 136]).box(...P(0, -0.27), z + 0.98, z + 1.04, u, v, 0.2, 0.05);
            gable(0.38, 0.33, 1.74, 0.24, [150, 92, 66]);
        } else if (kind === 'cross') {
            m.as([92, 74, 58], MAT.skin, SKIN.boards).rod(...P(0, 0), z - 0.2, z + 2.46, 0.06).box(...P(0, 0), z + 1.62, z + 1.72, u, v, 0.42, 0.045, true);
            gable(0.55, 0.20, 2.26, 0.26, [84, 78, 74]);
        } else if (kind === 'cart') {
            // A stall shut for the night: its cloth over it, its stools on top.
            const c = pick([[108, 118, 120], [120, 98, 90], [124, 122, 110], [92, 102, 98]], k);
            m.as([146, 149, 149]).box(...P(0, 0), z + 0.32, z + 0.95, u, v, 0.72, 0.38, true).as(c, MAT.awning, 10).box(...P(0, 0), z + 0.90, z + 1.12, u, v, 0.78, 0.44).as(tone(c, 0.9)).box(...P(0.1, 0), z + 1.12, z + 1.24, u, v, 0.5, 0.3).as([40, 42, 44]);
            for (const o of [-0.40, 0.40]) { for (let i = 0; i < 8; i++) { const C = (t, r) => [...P(-0.4 + cos(t * TAU / 8) * r, o), z + 0.25 + sin(t * TAU / 8) * r]; m.poly(C(0, 0), C(i, 0.25), C(i + 1, 0.25)); } m.rod(...P(0.6, o * 0.85), z, z + 0.34, 0.025); }
            m.as(IRON).box(...P(0.9, 0), z + 0.82, z + 0.86, u, v, 0.2, 0.02, true);
            for (let i = 0; i < 2; i++) m.as(pick([[128, 84, 74], [92, 102, 114]], k * 7 % 1)).box(...P(-0.3 + 0.32 * i, 0.02), z + 1.24, z + 1.50, u, v, 0.13, 0.13);
        } else if (kind === 'hydrant') {
            const us = /america|latin|oceania/.test(st.name), c = us ? pick([[164, 142, 86], [128, 66, 56], [164, 164, 156]], k) : [124, 62, 54];
            if (us && reach.foot && hypot(x, y) < reach.foot) m.set(thingOf('hydrant'), [x, y, z], [ny, -nx, 0], [-nx, -ny, 0], [0, 0, 1], c);
            else if (us) { m.as(c).drum(...P(0, 0), z - 0.05, z + 0.08, 0.17).drum(...P(0, 0), z + 0.08, z + 0.55, 0.115).turned(...P(0, 0), z + 0.55, [[0, 0.14, 0.14], [0.05, 0.14, 0.14], [0.13, 0.09, 0.09], [0.18, 0.03, 0.03]], u, v, 8).as(tone(c, 0.85)).box(...P(0, 0), z + 0.34, z + 0.46, u, v, 0.18, 0.055, true).box(...P(0, -0.1), z + 0.28, z + 0.42, u, v, 0.07, 0.08, true); } else m.as(c).drum(...P(0, 0), z - 0.05, z + 0.86, 0.10, 0.05).as(tone(c, 0.8)).box(...P(0, -0.09), z + 0.46, z + 0.62, u, v, 0.06, 0.05, true);
        } else if (kind === 'papers') {
            [[80, 90, 106], [122, 78, 70], [152, 142, 104]].slice(0, k < 0.5 ? 2 : 3).forEach((c, i) => { const a = (i - 0.8) * 0.5; m.as(IRON).rod(...P(a, 0), z, z + 0.42, 0.035).box(...P(a, 0), z - 0.02, z + 0.03, u, v, 0.17, 0.15).as(c).box(...P(a, 0), z + 0.42, z + 1.12, u, v, 0.215, 0.19, true).as([96, 104, 108], MAT.plain, 2).box(...P(a, -0.193), z + 0.74, z + 1.04, u, v, 0.16, 0.004); });
        } else if (kind === 'sort') {
            pick([[[84, 94, 86], [148, 141, 108], [94, 102, 112]], [[92, 94, 94], [82, 94, 84], [112, 100, 86]]], k).forEach((c, i) => {
                const a = (i - 1) * 1.36;
                m.as(tone(c, 0.92)).box(...P(a, 0), z + 0.12, z + 1.16, u, v, 0.6, 0.48, true).as(c).box(...P(a, 0.02), z + 1.16, z + 1.30, u, v, 0.63, 0.52, true).as([44, 46, 48]).box(...P(a, -0.49), z + 0.92, z + 0.98, u, v, 0.4, 0.02);
                for (const s of [-0.48, 0.48]) for (const o of [-0.36, 0.36]) m.rod(...P(a + s, o), z, z + 0.13, 0.06);
            });
        } else if (kind === 'fountain') {
            const c = st.name === 'france' ? [50, 74, 62] : [92, 94, 92];
            m.as(c).drum(...P(0, 0), z - 0.05, z + 0.12, 0.23).drum(...P(0, 0), z + 0.12, z + 1.0, 0.155).turned(...P(0, 0), z + 1.0, [[0, 0.19, 0.19], [0.05, 0.19, 0.19], [0.14, 0.10, 0.10], [0.2, 0.02, 0.02]], u, v, 9).as(tone(c, 0.8)).box(...P(0, -0.22), z + 0.62, z + 0.66, nx, ny, 0.09, 0.018, true).as([104, 108, 108]).box(...P(0, -0.38), z - 0.02, z + 0.03, u, v, 0.2, 0.16);
        } else if (kind === 'trough') {
            m.as(tone(STONE, 1.08), MAT.skin, SKIN.stone).box(...P(0, 0), z - 0.1, z + 0.55, u, v, 0.95, 0.42).as([46, 58, 60], MAT.mirror).lid(...P(0, 0), z + 0.555, u, v, 0.82, 0.30).as(tone(STONE, 1.0), MAT.skin, SKIN.stone).box(...P(-0.98, 0.1), z - 0.1, z + 1.25, u, v, 0.13, 0.13).as(IRON).box(...P(-0.72, 0.1), z + 0.92, z + 0.95, u, v, 0.18, 0.015, true);
        } else if (kind === 'sign') {
            // A red disc on a post: a hydrant is under the lid.
            m.as([168, 170, 168]).rod(...P(0, 0), z - 0.1, z + 2.5, 0.032).as([136, 62, 56]);
            for (let i = 0; i < 8; i++) { const a = i * TAU / 8, b = a + TAU / 8, C = (t, r) => [...P(cos(t) * r, -0.04), z + 2.32 + sin(t) * r]; m.poly(C(0, 0), C(a, 0.27), C(b, 0.27)); }
            m.as([120, 122, 120]).box(...P(0.0, -0.045), z + 1.75, z + 1.95, u, v, 0.2, 0.004);
        } else if (kind === 'bins') {
            // Where the street puts out its rubbish: a cage of wire with a net thrown over.
            m.as([124, 132, 132]).box(...P(0, 0), z + 0.06, z + 0.92, u, v, 0.72, 0.36).as([86, 110, 122], MAT.awning, 10).box(...P(0.08, 0), z + 0.90, z + 0.97, u, v, 0.66, 0.40);
            for (const a of [-0.7, 0.7]) for (const o of [-0.34, 0.34]) m.as(IRON).rod(...P(a, o), z, z + 0.98, 0.02);
        }
    }
}
