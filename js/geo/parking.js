/**
 * Where vehicles stand (geo/vehicles.js): along the kerbs of streets that have room for it, on the side and in the direction traffic keeps there, in rows of scooters on the pavement where a
 * country goes on two wheels, in the car parks the map knows, and in Japan, where nobody leaves a car in the street, now and then before a house.
 *
 * Whether one stands in a place is a lot drawn for that place on the map (geo/anchor.js), never by who else stands there or how far off it is, so the same car is found again from every spot.
 * Nobody is ever met by one: about where one arrives there is room, and nothing tall is parked into the view down the street.
 *
 * Pure (worker, Node).
 * @module geo/parking
 */
import { NOWHERE, hash } from './anchor.js';
import { KIND } from './kinds.js';
import { FINE, between, pick } from './town.js';
import { poseOn } from './solids.js';
import { vehicle } from './vehicles.js';

const { min, max, floor, hypot, abs, sin, cos, atan2, round, PI } = Math, TAU = 2 * PI, clamp = (x, a, b) => min(b, max(a, x));
const rgb = (s) => s.split(' ').map((h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)));
/** Paint as one meets it: mostly none. Now and then a red, a blue, a green, all of them a little faded. */
const PAINTS = rgb('e2e2de e2e2de e2e2de e2e2de d9d8d0 b4b8bc b4b8bc a5a9ad a5a9ad 6d7175 6d7175 5a5e63 3b3e43 3b3e43 26282b 26282b 1d1f22 2b3850 39506b 7e2b2a 64262a 3a4a3f a89d88 7d93a3'), KEI = rgb('e2e2de e2e2de dcd8c8 d8dcdc b4b8bc a5a9ad 8fa6b4 b7c0a4 3b3e43 c4b49a 7e2b2a'), VANS = rgb('e2e2de e2e2de e2e2de dcdcd8 b4b8bc 6d7175 39506b'), BIKES = rgb('26282b 26282b 3b3e43 7e2b2a 8b2d2b 2f4566 b4b8bc d9d8d0 e2e2de 4e5e54 5a4a3c 7d93a3'), CLOTHS = rgb('9aa0a2 8d9498 7f8c96 6f7d6c a9a69b');
/**
 * What is usual where. `fill`: how many of the places at a side street's kerb are taken in a city, `main`: along main streets; `cars`: kinds, as often as they are met; `big`: how large they run; `two`: how much
 * goes on two wheels, `rides`: on which; `yard`: how often one stands before a house; `tidy`: how straight.
 */
const WAY = {
    world: { fill: 0.45, main: 0.25, cars: 'hatch saloon hatch suv van mini pickup', two: 0.25, rides: 'motorcycle scooter' },
    france: { fill: 0.74, main: 0.5, cars: 'hatch hatch mini hatch saloon suv van', two: 0.14, rides: 'scooter motorcycle' }, britain: { fill: 0.72, main: 0.22, cars: 'hatch hatch hatch suv saloon van mini', two: 0.03, rides: 'motorcycle' },
    north: { fill: 0.70, main: 0.36, cars: 'hatch saloon hatch suv hatch van saloon', two: 0.05, rides: 'scooter motorcycle' }, alps: { fill: 0.40, main: 0.20, cars: 'suv hatch hatch saloon van', two: 0.05, rides: 'motorcycle' }, iceland: { fill: 0.45, main: 0.2, cars: 'suv suv hatch pickup', two: 0, rides: 'motorcycle' },
    mediterranean: { fill: 0.74, main: 0.40, cars: 'mini hatch mini hatch hatch van saloon', two: 0.42, rides: 'scooter scooter scooter motorcycle' }, aegean: { fill: 0.42, main: 0.2, cars: 'mini hatch mini pickup', two: 0.40, rides: 'scooter scooter motorcycle' },
    america: { fill: 0.60, main: 0.34, cars: 'suv saloon pickup suv saloon suv van hatch', big: 1.07, two: 0.02, rides: 'motorcycle' }, latin: { fill: 0.46, main: 0.24, cars: 'hatch saloon mini pickup hatch suv', two: 0.18, rides: 'motorcycle motorcycle scooter' }, oceania: { fill: 0.42, main: 0.2, cars: 'suv hatch pickup saloon suv', big: 1.03, two: 0.03, rides: 'motorcycle' },
    japan: { fill: 0, main: 0, cars: 'kei kei kei hatch van kei', two: 0.05, rides: 'cub scooter', yard: 0.30, tidy: 1 }, korea: { fill: 0.46, main: 0.12, cars: 'saloon suv saloon hatch van pickup', two: 0.10, rides: 'cub scooter' }, taiwan: { fill: 0.22, main: 0.06, cars: 'saloon hatch suv van', two: 0.85, rides: 'scooter scooter scooter basket' },
    singapore: { fill: 0.08, main: 0, cars: 'saloon suv saloon van', two: 0.04, rides: 'scooter motorcycle' },
    china: { fill: 0.42, main: 0.12, cars: 'saloon suv saloon hatch van', two: 0.42, rides: 'basket scooter scooter' }, seasia: { fill: 0.07, main: 0.04, cars: 'saloon pickup van suv hatch', two: 1, rides: 'cub cub scooter scooter cub basket' }, southasia: { fill: 0.16, main: 0.06, cars: 'mini mini hatch suv van', two: 0.55, rides: 'motorcycle motorcycle scooter' },
    maghreb: { fill: 0.36, main: 0.16, cars: 'mini hatch saloon hatch pickup van', two: 0.34, rides: 'cub scooter motorcycle' }, cape: { fill: 0.24, main: 0.1, cars: 'hatch pickup suv saloon', two: 0.03, rides: 'motorcycle' },
};
/** Whose habits those are where a region holds more than one people's: the name of a line above, or ''. */
export const waysOf = (lat, lon) => (lat > 21.8 && lat < 25.4 && lon > 119.9 && lon < 122.1 ? 'taiwan' : lat > 1.1 && lat < 1.5 && lon > 103.5 && lon < 104.1 ? 'singapore' : '');
/** How much of that a place of a size has. */
const SIZE = { city: 1, town: 0.86, village: 0.42, hamlet: 0.22, isolated_dwelling: 0.12, farm: 0.12 };
/**
 * The world is empty: of what would stand in these streets on a working day so much was left behind. One car by itself tells more of that than a row, and every one of them costs time.
 */
const LEFT = { kerb: 0.42, lot: 0.35, two: 0.62, row: 0.75, yard: 0.6 };
/** A place at the kerb (m), one in a car park (wide, deep), one for a scooter. */
const SLOT = 5.9, STALL = [2.55, 5.0], RIDE = 0.70;
/** How near (m) nothing stands about him who arrives, beside its own size. */
const ROOM = 4;
/** Scooters are small and many: each of their shapes reaches so much less far. */
const TWICE = 1.8;

/**
 * @param {{map:object, plan:object, st:object, reach:object, ground:(x:number, y:number) => number, m:object, f:object, props:number[][], zebras?:number[][], walls?:number[], soil:object, clear:Function, w?:object, who?:string, parks?:object[]}} o
 *   buildTown's own (geo/town.js); `reach.cars`: how far (m) each distance's shape goes, the last as far as any is drawn; `who`: whose streets they are, where the region does not say
 *   `most`: the share of them a tier shows
 * @returns {number[]} the places they take on the ground: x, y, radius each
 */
export function park({ map, plan, st, reach, ground, m, f, props, zebras = [], walls = [], soil, clear, w = NOWHERE, who = '', most = 1 }) {
    const out = [], far = reach.cars, use = WAY[who] ?? WAY[st.name] ?? WAY.world, R = far.at(-1), OUT = R + 26, NEAR = R / TWICE + 26, much = (SIZE[plan.size] ?? 0.8) * most, left = st.left ? -1 : 1, cars = use.cars.split(' '), rides = use.rides.split(' ');
    // What is there already, and the other streets, by cells of eight metres.
    const cells = new Map(), key = (i, j) => i * 8192 + j, at = (v) => floor(v / 8), note = (list, x0, y0, x1, y1, r, v) => { for (let i = at(x0 - r); i <= at(x1 + r); i++) for (let j = at(y0 - r); j <= at(y1 + r); j++) { const k = key(i, j); list.get(k)?.push(v) ?? list.set(k, [v]); } };
    const roads = new Map(), fences = new Map(), stops = map.pois.filter((p) => p.kind === 'bus');
    for (const p of props) note(cells, p[0], p[1], p[0], p[1], p[2], p);
    for (let i = 0; i < map.lamps.length; i += 4) { const a = map.lamps[i + 3] * TAU, x = map.lamps[i] - cos(a) * (st.lamp === 'lantern' ? 0 : 0.95), y = map.lamps[i + 1] - sin(a) * (st.lamp === 'lantern' ? 0 : 0.95); note(cells, x, y, x, y, 0.2, [x, y, 0.2]); }
    for (let i = 0; i < walls.length; i += 7) { const [x, y, X, Y] = walls.slice(i, i + 4); note(fences, min(x, X), min(y, Y), max(x, X), max(y, Y), 3, [x, y, X, Y]); }      // (as far round as a car reaches from its middle, or whether one knows of a wall hangs on whose metres are counted)
    for (const q of map.roads) if (q.line && !q.bridge && q.cls !== 'rail') { const [ax, ay, bx, by, l] = q.line; if (hypot(ax + bx, ay + by) / 2 - l / 2 < OUT + 20) note(roads, min(ax, bx), min(ay, by), max(ax, bx), max(ay, by), 16, q); }

    /** Is a rectangle about (x, y), a by b half, along (u, v), free: of walls, water, posts and people's gates; and is it no crossing, no corner? `own`: the street it is in, `gap`: how far it keeps from others. */
    const free = (x, y, u, v, a, b, own, gap) => {
        for (let s = -1; s <= 1; s += 0.5) for (const t of [-1, 0, 1]) { const X = x + u * a * s - v * b * t, Y = y + v * a * s + u * b * t; if (plan.height(X, Y) || plan.wet(X, Y) || (!own && plan.way(X, Y))) return false; }
        const inside = (X, Y, r) => abs((X - x) * u + (Y - y) * v) < a + r && abs((Y - y) * u - (X - x) * v) < b + r;
        for (const p of cells.get(key(at(x), at(y))) ?? []) if (inside(p[0], p[1], p[2] + 0.12)) return false;
        for (const o of [-1, 1]) for (const p of cells.get(key(at(x + u * a * o), at(y + v * a * o))) ?? []) if (inside(p[0], p[1], p[2] + 0.12)) return false;
        for (const [X, Y, X2, Y2] of fences.get(key(at(x), at(y))) ?? []) { const l = hypot(X2 - X, Y2 - Y) || 1; for (let s = 0; s <= l; s += 0.4) if (inside(X + (X2 - X) * s / l, Y + (Y2 - Y) * s / l, 0.15)) return false; }
        for (const q of roads.get(key(at(x), at(y))) ?? []) {
            if (q.way === own) continue;
            const [ax, ay, bx, by, l] = q.line, U = (bx - ax) / l, V = (by - ay) / l, t = clamp((x - ax) * U + (y - ay) * V, 0, l), d = hypot(x - ax - U * t, y - ay - V * t), along = abs(U * u + V * v), side = abs((y - ay) * U - (x - ax) * V);
            // (The same street, going on under another number: one stands at its kerb as well.)
            if (q.cls === 'tram') { if (d < 1.45 + a * (1 - along) + b * along) return false; continue; }      // (nobody leaves a car on the rails)
            if (own && along > 0.95 && !q.foot && q.cls !== 'service' && d < 14 && side > q.half - 1.9) continue;
            // (A pavement drawn as a way of its own runs beside; a path that comes across is where people cross.)
            if (q.foot && along > 0.9) { if (side < b + 0.2 && t > 0 && t < l) return false; continue; }
            const wide = q.foot ? q.half + 0.6 : q.cls === 'service' || q.cls === 'track' ? q.half + 1.1 : q.half + gap;
            if (d < wide + a * (1 - along) + b * along) return false;
        }
        return true;
    };
    /** On what the map knows as a park, a lawn, a garden. (What the satellite sees as green is as often the crown of a street's tree.) */
    const lawns = (map.green ?? []).filter((g) => g[0]?.length > 5 && g.kind !== KIND.field).map((g) => { const b = [Infinity, Infinity, -Infinity, -Infinity], o = g[0]; for (let i = 0; i < o.length; i += 2) { b[0] = min(b[0], o[i]); b[1] = min(b[1], o[i + 1]); b[2] = max(b[2], o[i]); b[3] = max(b[3], o[i + 1]); } return { b, rings: g }; }).filter(({ b }) => b[0] < R && b[2] > -R && b[1] < R && b[3] > -R);
    const grass = (x, y) => lawns.some(({ b, rings }) => {
        if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) return false;
        let on = false;
        for (const q of rings) for (let i = 0, j = q.length - 2; i < q.length; j = i, i += 2) if ((q[i + 1] > y) !== (q[j + 1] > y) && x < (q[j] - q[i]) * (y - q[i + 1]) / (q[j + 1] - q[i + 1]) + q[i]) on = !on;
        return on;
    });
    const crossing = (x, y, a) => zebras.some(([X, Y]) => hypot(X - x, Y - y) < 6.5 + a), stop = (x, y) => stops.some((p) => hypot(p.x - x, p.y - y) < 11);
    /** How fine what stands (x, y) is drawn; 9: not at all. */
    const levelOf = (x, y, k = 1) => { const d = hypot(x, y) * k; for (let i = 0; i < far.length; i++) if (d < far[i]) return i + 4 - far.length; return 9; };
    const take = (x, y, u, v, a, b) => { const n = max(1, round(a / b)); for (let i = 0; i < n; i++) { const s = n > 1 ? (2 * i / (n - 1) - 1) * (a - b) : 0; out.push(x + u * s, y + v * s, b); note(cells, x + u * s, y + v * s, x + u * s, y + v * s, b, [x + u * s, y + v * s, b]); } };
    /** The dark under it, where no light of the sky gets to; and the dry spot rain leaves. */
    const under = (x, y, u, v, a, b, deep) => {
        const run = f.run, i = f.n;
        f.run = f.runs[0];
        f.as([0, 0, 0], FINE.under, round(deep * 100));
        for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const X = x + u * a * s - v * b * t, Y = y + v * a * s + u * b * t; f.vert(X, Y, ground(X, Y) + 0.012, 0, 0, 1, s, t); }
        f.tri(i, i + 1, i + 2); f.tri(i, i + 2, i + 3);
        f.run = run;
    };

    /** Sets a car down: its middle at (x, y), forward along (u, v). `k(i)`: its lots. */
    function car(name, x, y, u, v, k) {
        const lod = levelOf(x, y), M = vehicle(name, min(lod, 3)), big = (use.big ?? 1) * (0.985 + 0.03 * k(1)), A = M.length / 2 * big, B = M.width / 2 * big;
        take(x, y, u, v, A, B);
        // (Whoever walks on comes to stand beside a car, not with its back before his face.)
        for (const s of [-1, 1]) out.push(x + u * (A + 1.0) * s, y + v * (A + 1.0) * s, 1.1);
        if (lod > 3) return;
        const old = k(2) > 0.965 && !/van|kei|pickup/.test(name), hidden = old && k(3) < 0.5, [o, F, L, U] = poseOn(ground, x, y, u, v, 1.25 * big, B - 0.12), dust = old ? 7 : min(6, floor(6.5 * k(4) ** 1.6)), par = dust + (k(5) < 0.62 ? 8 : 0) + 16 * floor(8 * k(6));
        if (lod < 3) under(x, y, u, v, A + 0.06, B + 0.06, 0.72);
        plan.dry.push([[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([s, t]) => [x + u * A * 0.96 * s - v * B * 0.92 * t, y + v * A * 0.96 * s + u * B * 0.92 * t]));
        m.at(x, y, 2.6);
        if (hidden) { m.set(vehicle(`cover:${name}`, lod), o, F, L, U, pick(CLOTHS, k(7)), 0, { k: [big, big, big] }); return; }
        const paint = pick(name === 'van' ? VANS : name === 'kei' ? KEI : PAINTS, k(7)), scale = [big, st.left ? -big : big, big];
        m.set(M, o, F, L, U, paint, par, { k: scale, glass: f, as: FINE.glass });
        // The wheels, each at a turn of its own; now and then the front ones were left turned.
        const steer = k(8) < 0.3 ? (k(9) - 0.5) * 0.9 : 0;
        for (const q of M.wheels) {
            const a = k(10) * 6 + q.x * 2 + q.y, y1 = q.y * (st.left ? -1 : 1), s1 = Math.sign(y1), c0 = q.turns ? cos(steer) : 1, s0 = q.turns ? sin(steer) : 0;
            const X = [0, 1, 2].map((i) => F[i] * c0 + L[i] * s0), Y = [0, 1, 2].map((i) => (L[i] * c0 - F[i] * s0) * s1), ca = cos(a), sa = sin(a);
            const X1 = [0, 1, 2].map((i) => (X[i] * ca + U[i] * sa) * s1), Z1 = [0, 1, 2].map((i) => U[i] * ca - X[i] * sa);
            m.set(M.wheel, [0, 1, 2].map((i) => o[i] + (F[i] * q.x + L[i] * y1 + U[i] * q.z) * big), X1, Y, Z1, paint, min((par & 7) + 2, 7), { k: [big, big, big] });
        }
    }
    /** … and something on two wheels, leaning on its stand. */
    function ride(name, x, y, u, v, k) {
        const lod = levelOf(x, y, TWICE);
        take(x, y, u, v, 0.9, 0.42);
        if (lod > 3) return;
        const hidden = k(3) > 0.95, [o, F, L, U] = poseOn(ground, x, y, u, v, 0.62, 0.2), lean = hidden ? 0 : 0.11, L1 = L.map((c, i) => c * cos(lean) + U[i] * sin(lean)), U1 = U.map((c, i) => c * cos(lean) - L[i] * sin(lean));
        if (lod < 3) under(x, y, u, v, 0.92, 0.28, 0.42);
        m.at(x, y, 1.2);
        m.set(vehicle(hidden ? 'cover:scooter' : name, lod), o, F, L1, U1, pick(hidden ? CLOTHS : BIKES, k(7)), hidden ? 0 : min(6, floor(7 * k(4))) + (k(5) < 0.4 ? 8 : 0) + 16 * floor(8 * k(6)), { glass: f, as: FINE.glass });
    }
    const kindAt = (list, x, y, k) => { let name = pick(list, k); if (name === 'van' && !clear(x, y, 4)) name = list.find((n) => n !== 'van') ?? 'hatch'; return name; };

    for (const way of map.ways) {
        if (way.rank < 2 || way.bridge || /motorway|trunk|rail|track/.test(way.cls)) continue;
        const S = way.segs, all = S.length ? S.at(-1).from + S.at(-1).line[4] : 0, H = way.lot * 2 ** 31 | 0, main = way.rank === 3, service = way.cls === 'service';
        if (!S.some(({ line: [ax, ay, bx, by, l] }) => hypot(ax + bx, ay + by) / 2 - l / 2 < OUT)) continue;
        /** The street at metre s: place, direction, half width. */
        let q = S[0], n = 0;
        const on = (s) => { if (s < q.from) n = 0; while (n < S.length - 1 && s > S[n].from + S[n].line[4]) n++; q = S[n]; const [ax, ay, bx, by, l] = q.line, t = (s - q.from) / l; return [ax + (bx - ax) * t, ay + (by - ay) * t, (bx - ax) / l, (by - ay) / l, q.half]; };
        if (service) { if (way.aisle) aisle(all, on, way); continue; }
        // How many sides have room: a lane of its own stays free between them.
        const wide = S.reduce((s, g) => s + 2 * g.half * g.line[4], 0) / all, fill = (main ? (way.cls === 'tertiary' ? 0.5 * (use.fill + use.main) : use.main) : use.fill) * much * LEFT.kerb, only = way.lot * 7 % 1 < 0.5 ? 1 : -1, sides = main ? (wide > (way.one ? 7.5 : 10.4) ? [1, -1] : wide > 8.2 ? [only] : []) : wide > 6.9 ? [1, -1] : wide > 4.5 ? [only] : [];
        for (const side of fill > 0 ? sides : []) for (let i = 0; (i + 1.2) * SLOT < all; i++) {
            const s = (i + 0.5 + 0.35 * way.lot) * SLOT, k = (j) => hash(i, H, 100 * (side + 2) + j), stretch = hash(floor(i / 5), H, 90 + side);
            if (k(20) > fill * (0.55 + 0.9 * stretch) || s + 2.5 > all) continue;
            const [x0, y0, , , h] = on(s);
            if (hypot(x0, y0) > OUT) continue;
            const kind = kindAt(cars, x0, y0, k(21)), M = vehicle(kind, 3), big = use.big ?? 1, W = M.width * big, E = M.length * big / 2, [xa, ya] = on(s - 2), [xb, yb] = on(s + 2), l = hypot(xb - xa, yb - ya);
            if (l < 3.94) continue;                              // (a bend)
            // Close to the kerb, now and then with two wheels on it, never quite straight.
            const up = !main && !use.tidy && k(22) < (wide < 6.3 ? 0.35 : 0.05), off = side * (h - W / 2 - (up ? -0.42 : 0.20 + 0.16 * k(23))), u0 = (xb - xa) / l, v0 = (yb - ya) / l, x = x0 - v0 * off + u0 * 0.5 * (k(24) - 0.5), y = y0 + u0 * off + v0 * 0.5 * (k(24) - 0.5);
            // On the right they stand the way the street runs, on the left against it: where one drives on the left, the other way about; in a one-way street all the same way.
            const dir = (way.one ? Math.sign(way.one) : -side * left) * (k(25) < (main ? 0 : 0.06) ? -1 : 1), turn = (k(26) - 0.5) * 0.045, u = (u0 * cos(turn) - v0 * sin(turn)) * dir, v = (v0 * cos(turn) + u0 * sin(turn)) * dir;
            // (Not in the middle of a road whose two carriageways the map draws one by one.)
            if (between(plan, x0 - v0 * side * (h + 0.4), y0 + u0 * side * (h + 0.4), -v0 * side, u0 * side)) continue;
            if (w.off(x, y) < ROOM + E || soil.town(x, y) < 0.22 || (w.off(x, y) < 14 && !clear(x, y, 0.9)) || crossing(x, y, E) || stop(x, y) || !free(x, y, u, v, E + 0.1, W / 2, way, main ? 5 : 4)) continue;
            car(kind, x, y, u, v, k);
        }
        if (use.two > 0) twoWheels(way, all, on, main, wide, H);
        if (use.yard && !main) yards(way, all, on, H);
    }
    for (const p of map.parks ?? []) lot(p);
    return out;

    /** Rows of scooters on the pavement, their tails to the wall, or in a lane without one along its houses. */
    function twoWheels(way, all, on, main, wide, H) {
        const STRETCH = 13;
        for (const side of [1, -1]) for (let i = 0; (i + 1) * STRETCH < all; i++) {
            const k = (j) => hash(i, H, 1000 + 100 * (side + 2) + j), s0 = i * STRETCH + 2 + 4 * k(1), [X, Y] = on(s0);
            if (k(0) > use.two * (0.35 * most + 0.65 * much) * (main ? 0.75 : 0.9) * LEFT.two || hypot(X, Y) > NEAR + 12 || soil.town(X, Y) < 0.35) continue;
            const count = 1 + floor(k(2) ** 1.4 * 11 * LEFT.row * min(use.two + 0.25, 1)), nose = k(3) < 0.5 ? 1 : -1, slant = (k(4) < 0.4 ? 0.5 : 0) * (k(5) < 0.5 ? 1 : -1);
            // How far the wall is from the kerb, at the row's middle: judged once for the whole row.
            const [mx, my, mu, mv, h] = on(min(s0 + count * RIDE / 2, all)), wall = (() => { for (let d = h - 0.6; d < h + 7; d += 0.3) if (plan.height(mx - mv * side * d, my + mu * side * d)) return d; return h + 7; })(), room = wall - h;
            const o = room > 2.3 ? h + 1.12 + (room > 4.2 ? 0.25 : 0) : wall - 1.30 - (room < 1 ? 0.12 : 0);
            if (room <= 2.3 && 2 * (h + min(room, 0.6)) - 2.2 < 2.3) continue;                  // (a lane needs its lane)
            if (grass(mx - mv * side * o, my + mu * side * o)) continue;                        // (nor does anybody park in the flowers)
            for (let j = 0; j < count; j++) {
                const K = (q) => hash(i * 64 + j, H, 2000 + 100 * (side + 2) + q), s = s0 + j * RIDE + 0.12 * (K(1) - 0.5);
                if (K(0) < 0.16 || s > all - 1.5) continue;
                const [x0, y0, u0, v0] = on(s), a = slant + 0.16 * (K(2) - 0.5), nx = -v0 * side * nose, ny = u0 * side * nose, u = nx * cos(a) - ny * sin(a), v = ny * cos(a) + nx * sin(a), e = o + 0.14 * (K(3) - 0.5), x = x0 - v0 * side * e, y = y0 + u0 * side * e;
                // (On the pavement, or with a wall at its back: where the street bends or the houses end the row does.)
                if (room > 2.3 ? plan.way(x, y) > 1 : ![1.2, 1.7, 2.2].some((q) => plan.height(x - v0 * side * q, y + u0 * side * q))) continue;
                if (hypot(x, y) > NEAR || w.off(x, y) < ROOM || crossing(x, y, 0.4) || underTree(way, x, y) || !free(x, y, u, v, 0.88, 0.28, way, 2.5)) continue;
                ride(pick(rides, K(21)), x, y, u, v, K);
            }
        }
        void wide;
    }
    /** Would a street tree stand here (geo/flora.js plants them at an even pace at the kerb)? They were there first. */
    function underTree(way, x, y) {
        for (const g of way.segs) {
            const [ax, ay, bx, by, l] = g.line, u = (bx - ax) / l, v = (by - ay) / l, s = (x - ax) * u + (y - ay) * v, d = abs((y - ay) * u - (x - ax) * v);
            if (s < -1 || s > l + 1 || abs(d - g.half - 1.3) > 1.5) continue;
            const a = round(w.X((ax + bx) / 2) / 420) * 7 + round(atan2(v, u) / PI * 6 + 6.02) % 6, b = round(w.Y((ay + by) / 2) / 420), pace = 8 + 3 * hash(a, b, 13), t = (s - pace * (1 - w.at(ax, ay, 14, 1))) / pace;
            if (abs(t - round(t)) * pace < 0.52 && hash(a, b, 11) < (way.cls === 'minor' ? 0.32 : 1)) return true;
        }
        return false;
    }
    /** Before a house, where nothing fences it off from its lane: along the wall if there is only so much room, else with its nose out. */
    function yards(way, all, on, H) {
        for (const side of [1, -1]) for (let i = 0; (i + 1) * 8 < all; i++) {
            const k = (j) => hash(i, H, 3000 + 100 * (side + 2) + j);
            if (k(0) > use.yard * much * LEFT.yard) continue;
            const s = (i + 0.5) * 8, [x0, y0, u0, v0, h] = on(s), name = kindAt(cars, x0, y0, k(21)), M = vehicle(name, 3), E = M.length / 2, B = M.width / 2;
            if (hypot(x0, y0) > OUT) continue;
            let d = h + 0.6;
            while (d < h + 8 && !plan.height(x0 - v0 * side * d, y0 + u0 * side * d)) d += 0.3;
            if (d > h + 7.5) continue;
            const room = d - h, deep = room > M.length + 0.7, o = deep ? d - 0.45 - E : d - 0.40 - B, x = x0 - v0 * side * o, y = y0 + u0 * side * o, t = k(25) < 0.7 ? 1 : -1, u = deep ? v0 * side * t : u0 * t, v = deep ? -u0 * side * t : v0 * t;
            if (room < M.width + 0.5 || w.off(x, y) < ROOM + E || !clear(x, y, 1) || soil.lawn(x, y) || !free(x, y, u, v, E, B + 0.12, way, 1)) continue;
            car(name, x, y, u, v, k);
        }
    }
    /** The stalls on both sides of a car park's lane, between their lines. */
    function aisle(all, on, way) {
        const H = way.lot * 2 ** 31 | 0, full = clamp(0.62 * much * LEFT.lot * (0.6 + 0.8 * hash(H, 1, 4)), 0.03, 0.8);
        for (const side of [1, -1]) for (let i = 0; (i + 1) * STALL[0] < all - 1; i++) {
            const s = (i + 0.7) * STALL[0], [x0, y0, u0, v0, h] = on(s);
            if (hypot(x0, y0) > OUT) continue;
            const o = h + 0.25 + STALL[1] / 2, k = (j) => hash(i, H, 4000 + 100 * (side + 2) + j);
            stall(x0 - v0 * side * o, y0 + u0 * side * o, v0 * side, -u0 * side, k, full, way);
        }
    }
    /** One stall about (x, y), its mouth toward (u, v): the line between it and the last, and perhaps a car. */
    function stall(x, y, u, v, k, full, way) {
        const [B, L] = STALL;
        if (!free(x, y, u, v, L / 2 - 0.2, B / 2 - 0.15, null, 0.6) || soil.lawn(x, y)) return false;
        void way;
        if (hypot(x, y) < min(R, 120)) {
            const run = f.run;
            f.run = f.runs[0];
            { const P = (a, b) => { const X = x + u * a - v * b, Y = y + v * a + u * b; return [X, Y, ground(X, Y) + 0.012]; }, b = -B / 2; f.as([222, 222, 214], FINE.paint).poly(P(-L / 2, b - 0.05), P(L / 2, b - 0.05), P(L / 2, b + 0.05), P(-L / 2, b + 0.05)); }
            f.run = run;
        }
        // (A stop of concrete at its end.)
        const X = x - u * (L / 2 - 0.55), Y = y - v * (L / 2 - 0.55), z = ground(X, Y);
        if (st.name === 'japan' && hypot(X, Y) < 45) m.at(X, Y, 1).as([168, 166, 160]).box(X + v * 0.45, Y - u * 0.45, z - 0.02, z + 0.11, -v, u, 0.28, 0.07).box(X - v * 0.45, Y + u * 0.45, z - 0.02, z + 0.11, -v, u, 0.28, 0.07);
        if (k(0) > full || w.off(x, y) < ROOM + 2.4) return true;
        const name = kindAt(cars, x, y, k(21)), t = k(25) < (use.tidy ? 0.92 : 0.3) ? 1 : -1, a = (k(26) - 0.5) * 0.05;
        if (!clear(x, y, 1) && w.off(x, y) < 14) return true;
        car(name, x + u * 0.12 - v * 0.24 * (k(23) - 0.5), y + v * 0.12 + u * 0.24 * (k(23) - 0.5), (u * cos(a) - v * sin(a)) * t, (v * cos(a) + u * sin(a)) * t, k);
        return true;
    }
    /** A car park the map knows only as a point: one row of stalls there, toward its street, if there is open ground. */
    function lot({ x, y, two }) {
        if (hypot(x, y) > OUT || soil.lawn(x, y) || plan.height(x, y)) return;
        let best = null, least = 30;
        for (const q of map.roads) if (q.line && !q.foot && q.cls !== 'rail') { const [ax, ay, bx, by, l] = q.line, t = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / (l * l), 0, 1), d = hypot(x - ax - (bx - ax) * t, y - ay - (by - ay) * t); if (d < least) { least = d; best = [(bx - ax) / l, (by - ay) / l, ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) < 0 ? -1 : 1, d - q.half]; } }
        if (!best) return;
        const [u, v, s] = best, I = round(w.X(x) * 2), J = round(w.Y(y) * 2);
        if (two) { for (let i = -5; i <= 5; i++) { const k = (j) => hash(I + i * 131, J, 5000 + j), X = x + u * i * RIDE, Y = y + v * i * RIDE; if (k(0) < 0.62 * max(much, 0.4) * LEFT.two && w.off(X, Y) > ROOM && !grass(X, Y) && free(X, Y, -v * s, u * s, 0.88, 0.28, null, 0.3)) ride(pick(rides, k(21)), X, Y, -v * s, u * s, k); } return; }
        for (let i = -3; i <= 3; i++) stall(x + u * i * STALL[0], y + v * i * STALL[0], v * s, -u * s, (j) => hash(I + i * 131, J, 6000 + j), clamp(0.7 * much, 0.15, 0.7) * LEFT.lot, null);
    }
}
