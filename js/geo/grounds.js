/**
 * Playgrounds and sports grounds: the map draws their areas, and often says by a point inside what is played there. What stands and is painted on them is of the size such things have, laid by the
 * area's own longest side: swings, a slide, bars to climb on, a sandpit; goals, hoops, nets, and the lines of the game. Nobody is there; the swing hangs still.
 *
 * Pure (worker, Node).
 * @module geo/grounds
 */
import { hash } from './anchor.js';
import { fixtureOf, lodAt } from './fixtures.js';
import { areaOf, boxOf } from './town.js';

const { min, max, floor, ceil, hypot, sin, cos, PI, round } = Math, TAU = 2 * PI;
const CHALK = [226, 226, 218];
/** What lies under a game, by region and lot: clay is the south's, hard courts are painted everywhere else. */
const CLAY = [150, 94, 70], COURT = [[74, 104, 84], [70, 92, 122], [96, 104, 96]], SAND = [196, 180, 148], GRAVEL = [180, 168, 146], TAR = [104, 105, 104], BARK = [122, 98, 76], MATS = [118, 78, 66];
/** What a playground has, by turns: [shape, variants, how much room it takes (m)]. */
const PLAY = [['swing', 1, 2.3], ['slide', 1, 2.35], ['climb', 2, 1.7], ['sand', 1, 2.3], ['spring', 1, 0.7], ['spring', 1, 0.7]];
const TINTS = [[176, 60, 46], [66, 106, 138], [196, 150, 52], [84, 122, 74]], TIMBER = [132, 104, 76];

const inside = (rings, x, y) => { let c = false; for (const r of rings) for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if (r[i + 1] > y !== r[j + 1] > y && x < (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; return c; };

/**
 * @param {object} o geo/things.js's: `free` (x, y, r), `take` (x, y, r) → the ground's height, `m` the solid mesh, `far` how far (m) places are taken, `show` how far they are drawn, `foot` geo/town.js REACH's
 */
export function groundsOf({ map, st, m, w, soil, ground, free, take, walls, bench, far, show, foot }) {
    /** The outlines of what is laid on the ground here: geo/flora.js lets nothing grow there. */
    const laid = map.laid ??= [];
    const courts = (map.pois ?? []).filter((p) => p.kind === 'court');
    for (const g of map.pitches ?? []) {
        const r = g[0], area = r?.length >= 6 ? areaOf(r) : 0, q = area > 40 && area < 13000 && boxOf(r, area);
        if (!q || hypot(q.x, q.y) > far + 20) continue;
        const { x, y, ux, uy, hx, hy } = q, at = (a, b) => [x + ux * a - uy * b, y + uy * a + ux * b], k = (i) => w.at(x, y, 180 + i, 1);
        const near = (X, Y) => hypot(X, Y) < show;
        /** A shape at (a, b) whose front looks along (p, q) of the ground's own axes. */
        const set = (what, a, b, p, q, variant = 0, paint = TIMBER, up = 0, scale = undefined) => { const [X, Y] = at(a, b), d = hypot(X, Y), fx = ux * p - uy * q, fy = uy * p + ux * q; m.at(X, Y, 4).set(fixtureOf(what, lodAt(d, foot), variant), [X, Y, ground(X, Y) + up], [fy, -fx, 0], [fx, fy, 0], [0, 0, 1], paint, 0, scale && { k: scale }); };
        if (g.sort === 'playground') { play(); continue; }
        // (Courts are level. Where the ground as we know it is not, nothing of one would lie on it.)
        const rim = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ground(...at(a * hx, b * hy)));
        if (q.fill < 0.86 || max(...rim) - min(...rim) > 0.06 * hypot(hx, hy) * 2) continue;
        const said = courts.filter((p) => inside(g, p.x, p.y)).map((p) => String(p.sort ?? '')).sort()[0] ?? '', game = /tennis/.test(said) && !/table/.test(said) ? 'tennis' : /beach/.test(said) ? 'beach' : /volley/.test(said) ? 'volley' : /basket|streetball/.test(said) ? 'basket' : /soccer|football|futsal|handball|multi|hockey/.test(said) && !/american/.test(said) ? 'goals' : /boules|petanque|bocce/.test(said) ? 'boules' : said ? '' : null;
        if (game === null) bySize(); else if (game === 'tennis') tennis(); else if (game === 'basket') basket(); else if (game === 'goals') goals(); else if (game === 'boules') lay(GRAVEL, 0, 0, hx, hy); else if (game) volley(game === 'beach');

        /** What a court is laid in, in tiles that follow the ground; nothing grows there. */
        function lay(c, a, b, A, B) {
            const na = ceil(A / 2.5), nb = ceil(B / 2.5);
            laid.push([[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([e, g]) => at(a + e * A, b + g * B)));
            for (let i = 0; i < na; i++) for (let j = 0; j < nb; j++) {
                const p = a - A + (i + 0.5) * 2 * A / na, s = b - B + (j + 0.5) * 2 * B / nb, [X, Y] = at(p, s);
                if (!near(X, Y)) continue;
                const P = (e, g) => { const [X, Y] = at(p + e * A / na, s + g * B / nb); return [X, Y, ground(X, Y) + 0.022]; };
                m.at(X, Y, 3.6).as(c).poly(P(-1, -1), P(1, -1), P(1, 1), P(-1, 1));
            }
        }
        /** A line from (a, b) to (c, d), `h` half as wide, in stretches the ground does not bend away from. */
        function line(a, b, c, d, h = 0.035) {
            const l = hypot(c - a, d - b), n = ceil(l / 4), u = (c - a) / l, v = (d - b) / l;
            for (let i = 0; i < n; i++) {
                const s = l * i / n, e = l * (i + 1) / n, [X, Y] = at(a + u * (s + e) / 2, b + v * (s + e) / 2), P = (t, o) => { const [X, Y] = at(a + u * t - v * o, b + v * t + u * o); return [X, Y, ground(X, Y) + 0.034]; };
                if (hypot(X, Y) < min(show, 120)) m.at(X, Y, 2.1).as(CHALK).poly(P(s, -h), P(e, -h), P(e, h), P(s, h));
            }
        }
        function box(a0, b0, a1, b1, h) { line(a0, b0 - h, a0, b1 + h, h); line(a1, b0 - h, a1, b1 + h, h); line(a0, b0, a1, b0, h); line(a0, b1, a1, b1, h); }
        function arc(a, b, R, t0, t1, h) { const n = ceil((t1 - t0) * R / 0.9); for (let i = 0; i < n; i++) { const s = t0 + (t1 - t0) * i / n, e = t0 + (t1 - t0) * (i + 1) / n; line(a + cos(s) * R, b + sin(s) * R, a + cos(e) * R, b + sin(e) * R, h); } }
        /** A net across, `half` to each side, its foot `up` over the ground: whoever walks goes round. */
        function net(a, b, half, along, up = 0) {
            const e = along ? [1, 0] : [0, 1], [X0, Y0] = at(a - e[0] * half, b - e[1] * half), [X1, Y1] = at(a + e[0] * half, b + e[1] * half), [X, Y] = at(a, b);
            if (!free(X0, Y0, 0.15) || !free(X1, Y1, 0.15)) return;
            take(X0, Y0, 0.15); take(X1, Y1, 0.15);
            walls.push(X0, Y0, X1, Y1, 0.03, ground(X, Y) + up + 1, 1);
            if (!near(X, Y)) return;
            // (Its front is across what it runs along.)
            set('net', a, b, -e[1], e[0], 0, undefined, up, [half, 1, 1]);
            for (const s of [-half, half]) set('netpost', a + e[0] * s, b + e[1] * s, 1, 0, 0, undefined, 0, [1, 1, up ? 2.1 : 1]);
        }

        function tennis() {
            // One court, or as many side by side as there is room for, whichever way they lie.
            const fit = (l, s) => [floor(2 * l / 31) || Number(l > 11.9), floor(2 * s / 14.6) || Number(s > 5.45)], [a1, b1] = fit(hx, hy), [b2, a2] = fit(hy, hx), turned = a2 * b2 > a1 * b1, na = turned ? a2 : a1, nb = turned ? b2 : b1, clay = /mediterranean|france|latin|alps|north/.test(st.name) && k(1) < (st.name === 'north' || st.name === 'alps' ? 0.6 : 0.75), c = clay ? CLAY : st.name === 'britain' && k(1) < 0.4 ? null : COURT[floor(k(2) * 2.99)];
            if (!na || !nb) return;
            if (c) lay(c, 0, 0, hx - 0.3, hy - 0.3);
            for (let i = 0; i < na; i++) for (let j = 0; j < nb; j++) {
                const a = -hx + (i + 0.5) * 2 * hx / na, b = -hy + (j + 0.5) * 2 * hy / nb, L = turned ? (p, s, t, v) => line(a + s, b + p, a + v, b + t, 0.03) : (p, s, t, v) => line(a + p, b + s, a + t, b + v, 0.03);
                for (const s of [-5.485, -4.115, 4.115, 5.485]) L(-11.885, s, 11.885, s);
                for (const e of [-1, 1]) { L(11.885 * e, -5.5, 11.885 * e, 5.5); L(6.4 * e, -4.115, 6.4 * e, 4.115); L(11.885 * e, 0, 11.7 * e, 0); }
                L(-6.4, 0, 6.4, 0);
                net(a, b, 6.3, turned);
            }
        }
        function volley(beach) {
            const A = min(hx - 0.3, beach ? 8 : 9), B = min(hy - 0.3, beach ? 4 : 4.5);
            if (A < 5 || B < 3) return;
            if (beach) lay(SAND, 0, 0, hx - 0.2, hy - 0.2); else { lay(COURT[floor(k(2) * 2.99)], 0, 0, hx - 0.2, hy - 0.2); line(3, -B, 3, B); line(-3, -B, -3, B); }
            box(-A, -B, A, B, beach ? 0.03 : 0.035);
            net(0, 0, B + 0.6, false, 1.45);
        }
        /** Hoops at both ends of a court; at one, where there is room for half of one. */
        function basket() {
            const A = min(hx - 0.4, 14), B = min(hy - 0.4, 7.5), one = A < 8.5;
            if (A < 4 || B < 4) return;
            lay(k(3) < 0.35 ? TAR : COURT[floor(k(2) * 2.99)], 0, 0, hx - 0.2, hy - 0.2);
            box(-A, -B, A, B, 0.03);
            if (!one) { line(0, -B, 0, B, 0.03); arc(0, 0, 1.8, 0, TAU, 0.03); }
            for (const e of one ? [k(4) < 0.5 ? 1 : -1] : [-1, 1]) {
                const a = e * (A - 1.2), post = e * (A + 0.05), [X, Y] = at(post, 0);
                line(e * A, -2.45, e * (A - 5.8), -2.45, 0.03); line(e * A, 2.45, e * (A - 5.8), 2.45, 0.03); line(e * (A - 5.8), -2.45, e * (A - 5.8), 2.45, 0.03);
                arc(e * (A - 5.8), 0, 1.8, e > 0 ? PI / 2 : -PI / 2, e > 0 ? PI * 1.5 : PI / 2, 0.03);
                if (B > 6.9) { const R = 6.75, t = Math.asin(6.6 / R), c = e * (A - 1.575); arc(c, 0, R, e > 0 ? PI - t : -t, e > 0 ? PI + t : t, 0.03); }
                if (!free(X, Y, 0.2)) continue;
                take(X, Y, 0.25);
                if (near(X, Y)) set('basket', a, 0, -e, 0);
            }
        }
        /** Two goals, the great ones on a great field with its lines. */
        function goals() {
            const great = hx > 38 && hy > 21, W = great ? 3.66 : 1.5, A = great ? min(hx - 1.5, 52) : hx - 1.1, B = great ? min(hy - 1.5, 34) : hy - 0.3;
            if (hx < 6 || hy < 3) return;
            box(-A, -B, A, B, 0.05);
            line(0, -B, 0, B, 0.05); arc(0, 0, great ? 9.15 : min(3, B * 0.45), 0, TAU, 0.05);
            for (const e of [-1, 1]) {
                if (great) { for (const [l, s] of [[16.5, 20.16], [5.5, 9.16]]) if (s < B) { line(e * A, -s, e * (A - l), -s, 0.05); line(e * A, s, e * (A - l), s, 0.05); line(e * (A - l), -s, e * (A - l), s, 0.05); } const t = Math.acos(5.5 / 9.15); arc(e * (A - 11), 0, 9.15, e > 0 ? PI - t : -t, e > 0 ? PI + t : t, 0.05); }
                const ends = [-W, W].map((b) => at(e * A, b));
                if (!ends.every(([X, Y]) => free(X, Y, 0.15))) continue;
                for (const [X, Y] of ends) take(X, Y, 0.2);
                const [X, Y] = at(e * A, 0);
                if (near(X, Y)) set('goal', e * A, 0, -e, 0, great ? 0 : 1);
            }
        }
        /** Nobody has said what is played: what a ground of this size is for. */
        function bySize() {
            if (st.name !== 'america' && hx > 38 && hx < 62 && hy > 22 && hy < 42) goals(); else if (hx > 10.5 && hx < 17 && hy > 5.5 && hy < 10 && hx / hy < 2.05) basket();
        }

        function play() {
            // One thing to each cell of a grid along its longest side, as many as there is room for, dealt in an order of its own.
            const P = 6.2, na = max(1, round(2 * hx / P)), nb = max(1, round(2 * hy / P)), spots = [], most = min(9, 1 + floor(area / 60));
            for (let i = 0; i < na; i++) for (let j = 0; j < nb; j++) spots.push([hash(i, j, floor(k(5) * 1e6)), -hx + (i + 0.5) * 2 * hx / na, -hy + (j + 0.5) * 2 * hy / nb]);
            spots.sort((a, b) => a[0] - b[0]);
            const first = floor(k(6) * 3), tint = floor(k(7) * 4), wood = k(8) < 0.5;
            let n = 0;
            for (const [lot, a, b] of spots) {
                if (n >= most) break;
                const last = n > 0 && n === most - 1, [what, variants, room] = last ? ['bench', 1, 0.85] : PLAY[(n < 3 ? (n + first) % 3 : n) % PLAY.length], [X, Y] = at(a, b);
                if (!inside(g, X, Y) || !free(X, Y, room)) continue;
                const z = take(X, Y, room), t = floor(lot * 7919 % 1 * 4) * PI / 2;
                n++;
                // Under each thing something soft to fall on.
                if (what !== 'bench' && what !== 'sand') {
                    const R = room + 0.35, c = !soil.lawn(X, Y) ? MATS : k(9) < 0.5 ? BARK : SAND, edge = Array.from({ length: 12 }, (_, i) => { const e = i * TAU / 12, r = R * (c === MATS ? 1 : 0.92 + 0.16 * hash(i, n, floor(lot * 1e6))); return at(a + cos(e) * r, b + sin(e) * r); });
                    laid.push(edge.flat());
                    if (near(X, Y)) for (let i = 0; i < 12; i++) { const P = ([x, y], h = 0.024) => [x, y, ground(x, y) + h], q = (e, f) => [X + (e[0] - X) * f, Y + (e[1] - Y) * f], e = edge[i], o = edge[(i + 1) % 12]; m.at(X, Y, 3).as(c).poly(P([X, Y]), P(q(e, 0.5)), P(q(o, 0.5))).poly(P(q(e, 0.5)), P(e), P(o), P(q(o, 0.5))); }
                }
                if (!near(X, Y)) continue;
                const p = round(cos(t)), s = round(sin(t));
                if (what === 'bench') { const l = hypot(a, b) || 1, e = -a / l, i = -b / l; bench(X, Y, z, ux * e - uy * i, uy * e + ux * i, hypot(X, Y)); continue; }
                set(what, a, b, p, s, floor(lot * 7907 % 1 * variants), what === 'swing' || (wood && what !== 'climb' && what !== 'spring') ? TIMBER : TINTS[(tint + n) % 4]);
            }
        }
    }
}
