/**
 * What the map's own points say stands in the street or by the path: the stairs of an underground, taps and troughs, toilets, bicycles for hire, posts that charge a car, signposts and notice boards,
 * barriers of a drive, tables, a telescope at a view, memorials, the crosses of summits; and on the areas it draws, what children and players left there.
 *
 * That a thing is there, and where, is data (geo/poi.js); how it looks goes by the region, and nothing on it can be read. Each is a shape with round edges (geo/solids.js), worked out once for each of
 * three distances (`lod` 0 beside it, 1 near, 2 as simple as it can be). x along the street, y toward it, z up from the ground at its foot.
 *
 * Pure (worker, Node).
 * @module geo/fixtures
 */
import { hash } from './anchor.js';
import { Shape, stuff } from './solids.js';
import { COAT, CHROME, GLASS, RUBBER } from './vehicles.js';

const { min, max, floor, sin, cos, hypot, abs, PI } = Math, TAU = 2 * PI;
const paint = (r, g, b) => stuff([r, g, b], RUBBER), MIRROR = 9, LAMP = 8, SIGN = 5;
const IRON = paint(52, 55, 57), STEEL = stuff([150, 154, 156], CHROME), DARK = paint(28, 29, 31), OWN = stuff([255, 255, 255], RUBBER, 1), DEEP = stuff([255, 255, 255], RUBBER, 92), GREY = paint(150, 152, 150), WHITE = paint(222, 222, 214), RED = paint(172, 44, 36), WOOD = paint(126, 98, 70), PALE = paint(160, 132, 98), STONE = stuff([168, 163, 152], 4), CONCRETE = stuff([158, 156, 150], 4), INK = paint(44, 44, 42), WATER = stuff([52, 66, 70], MIRROR), PANE = stuff([34, 40, 44], GLASS), VOID = stuff([7, 7, 8], 0), GLOSS = stuff([255, 255, 255], COAT, 1);
/** A little ridged roof along x, its underside closed. */
const RIDGE = (S, x0, x1, y, z, h, of) => { for (const s of [-1, 1]) S.flat(s > 0 ? [[x1, 0, z + h], [x0, 0, z + h], [x0, y, z], [x1, y, z]] : [[x0, 0, z + h], [x1, 0, z + h], [x1, -y, z], [x0, -y, z]], of); for (const [x, s] of [[x0, -1], [x1, 1]]) S.flat(s > 0 ? [[x, -y, z], [x, y, z], [x, 0, z + h]] : [[x, y, z], [x, -y, z], [x, 0, z + h]], of); S.flat([[x0, y, z], [x0, -y, z], [x1, -y, z], [x1, y, z]], of); };

/** A thin plate of any outline ([along, up], counter-clockwise seen from the front), `yaw` about the upright through (x, y). */
function plate(S, pts, x, y, yaw, t, of, back = of) {
    const c = cos(yaw), s = sin(yaw), P = ([a, z], o) => [x + a * c - o * s, y + a * s + o * c, z], n = pts.length;
    S.flat(pts.map((p) => P(p, t)).reverse(), of).flat(pts.map((p) => P(p, -t)), back);
    for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; S.flat([P(p, -t), P(p, t), P(q, t), P(q, -t)], back); }
    return P;
}
/** A line on a plate that looks written from three steps off and says nothing: strokes as high and as close as letters are, in words. */
function script(S, P, x0, x1, z, h, o, k, of = INK) {
    const face = (a, b, c, d) => { for (const s of [o, -o]) { const r = [P([a, b], s), P([c, b], s), P([c, d], s), P([a, d], s)]; S.flat(s > 0 ? r.reverse() : r, of); } };
    for (let x = x0, i = 0; ; i++) {
        const w = 3 + floor(6 * hash(i, k, 7));
        if (x + w * 0.62 * h > x1) break;
        for (let j = 0; j < w; j++, x += 0.62 * h) { const q = hash(i * 16 + j, k, 8), top = q < 0.3 || !j ? 1 : 0.66; face(x, z, x + 0.17 * h, z + top * h); if (q > 0.2) face(x + 0.17 * h, z + (q < 0.6 ? 0.5 : 0) * h, x + 0.46 * h, z + (q < 0.6 ? 0.66 : 0.16) * h); }
        x += 0.5 * h;
    }
}

/** The signposts of walkers: [post, its height, boards, writing, tip, arms, from what height, a board's length and height]. */
const GUIDE = {
    alps: [STEEL, 2.75, paint(238, 182, 22), INK, null, 4, 2.42, 0.62, 0.125], north: [WOOD, 2.5, paint(226, 224, 212), paint(66, 98, 72), paint(66, 98, 72), 3, 2.2, 0.66, 0.13], britain: [WOOD, 2.4, PALE, INK, null, 2, 2.12, 0.78, 0.14], france: [WOOD, 2.3, paint(232, 230, 220), paint(58, 92, 70), paint(214, 176, 40), 3, 2.1, 0.5, 0.12],
    japan: [paint(96, 74, 56), 2.2, paint(112, 86, 64), WHITE, null, 2, 1.95, 0.7, 0.15], america: [WOOD, 2.1, paint(104, 76, 52), paint(222, 206, 160), null, 2, 1.85, 0.72, 0.16], mediterranean: [WOOD, 2.3, paint(206, 178, 132), paint(120, 52, 40), paint(170, 52, 42), 3, 2.05, 0.55, 0.12],
    city: [paint(48, 54, 60), 3.0, paint(48, 58, 74), WHITE, null, 4, 2.82, 0.86, 0.15], world: [WOOD, 2.3, paint(186, 160, 118), INK, null, 3, 2.05, 0.6, 0.13],
};
const GUIDES = Object.keys(GUIDE);

/** Half the length and half the width (m) of an opening in the pavement that stairs go down by. */
export const WELL = Object.freeze([2.2, 0.85]);
const MAKE = {
    /** Boards on a post, each to another place. `v`: its country, and which way they point. */
    guide(S, lod, v) {
        const [post, H, board, ink, tip, arms, top, L, h] = GUIDE[GUIDES[v >> 3]], k = v & 7, n = arms - (k % 2 && arms > 2 ? 1 : 0), alps = GUIDES[v >> 3] === 'alps';
        if (post === WOOD && lod < 2) S.block([0, 0, H / 2 - 0.1], [0.05, 0.05, H / 2 + 0.1], post, { r: 0.012 }); else S.turned([0, 0, -0.2], [0, 0, 1], [[0, 0.036], [H + 0.2, 0.036], [H + 0.22, 0.02], [H + 0.22, 0]], [12, 7, 4][lod], post, { sharp: [1] });
        for (let i = 0; i < n; i++) {
            const way = (hash(i, k, 3) < 0.5 ? PI : 0) + 1.5 * (hash(floor(i / 2), k, 4) - 0.5), z = top - i * (h + 0.022), l = L * (0.86 + 0.22 * hash(i, k, 5)), c = cos(way), s = sin(way), Q = (d) => [(0.045 + d) * -s * 0, 0], P = plate(S, [[0.02, z], [l - h * 0.55, z], [l, z + h / 2], [l - h * 0.55, z + h], [0.02, z + h]], Q(0)[0] + s * 0.05, Q(0)[1] - c * 0.05, way, 0.008, board);
            if (lod > 1) continue;
            if (lod < 1) { script(S, P, 0.07, l - h * 1.2, z + h * 0.52, h * 0.30, 0.0095, i * 3 + k, ink); script(S, P, 0.07, l * 0.7, z + h * 0.16, h * 0.22, 0.0095, i * 5 + k, ink); } else for (const o of [0.0095, -0.0095]) { const r = [P([0.08, z + h * 0.42], o), P([l * 0.72, z + h * 0.42], o), P([l * 0.72, z + h * 0.6], o), P([0.08, z + h * 0.6], o)]; S.flat(o > 0 ? r.reverse() : r, ink); }
            // (A mountain path's boards end white, red and white.)
            const marks = alps && k % 3 ? [[0.30, 0.20, WHITE], [0.20, 0.10, RED], [0.10, 0, WHITE]] : tip ? [[0.12, 0, tip]] : [];
            for (const [a, b, of] of marks) for (const o of [0.009, -0.009]) { const at = (d) => l - h * 0.55 - 0.01 + (d ? 0 : h * 0.02) - d * 0.55, r = [P([at(a), z + 0.004], o), P([at(b), z + 0.004], o), P([at(b), z + h - 0.004], o), P([at(a), z + h - 0.004], o)]; S.flat(o > 0 ? r.reverse() : r, of); }
        }
        if (alps) plate(S, [[-0.16, top + h + 0.03], [0.16, top + h + 0.03], [0.16, top + h + 0.13], [-0.16, top + h + 0.13]], 0, 0.042, 0, 0.005, WHITE);
    },
    /** A board under a small roof (0), or in a frame of steel (1): a map of round about, a sheet or two. */
    board(S, lod, v) {
        const town = v & 1, W = town ? 0.62 : 0.78, z0 = town ? 0.62 : 0.86, z1 = town ? 2.02 : 1.86, y = 0.035;
        if (town) for (const x of [-W, W]) S.block([x, 0, 1.03], [0.03, 0.045, 1.06], IRON, { r: lod ? 0 : 0.01 });
        else { for (const x of [-W - 0.05, W + 0.05]) S.block([x, 0, 1.0], [0.055, 0.055, 1.12], WOOD, { r: lod ? 0 : 0.012 }); RIDGE(S, -W - 0.28, W + 0.28, 0.34, 2.06, 0.26, paint(134, 108, 84)); }
        S.block([0, 0, (z0 + z1) / 2], [W, 0.028, (z1 - z0) / 2], town ? IRON : WOOD, { r: 0 });
        const Q = (a, b, c, d, of, o = y) => S.flat([[c, o, b], [a, o, b], [a, o, d], [c, o, d]], of);      // (seen from the street)
        Q(-W + 0.06, z0 + 0.06, W - 0.06, z1 - 0.06, paint(224, 220, 202));
        if (lod > 1) return;
        const w = 2 * W - 0.12, h = z1 - z0 - 0.12, X = (t) => -W + 0.06 + t * w, Z = (t) => z0 + 0.06 + t * h, m = town ? 1 : 0.62, o = y + 0.002;
        // The land, a river through it, ways, and where one stands.
        for (const [a, b, c, d] of [[0.04, 0.55, 0.30, 0.94], [0.34, 0.08, 0.60, 0.40], [0.62, 0.62, 0.94, 0.90], [0.06, 0.10, 0.22, 0.34]]) Q(X(a * m), Z(b), X(c * m), Z(d), paint(172, 192, 150), o);
        const line = (pts, t, of, e) => { for (let i = 0; i + 1 < pts.length; i++) { const [a, b] = pts[i], [c, d] = pts[i + 1], l = hypot((c - a) * m * w, (d - b) * h) || 1, p = -(d - b) * h / l * t, q = (c - a) * m * w / l * t; S.flat([[X(c * m) - p, e, Z(d) - q], [X(a * m) - p, e, Z(b) - q], [X(a * m) + p, e, Z(b) + q], [X(c * m) + p, e, Z(d) + q]], of); } };
        line([[0.02, 0.44], [0.3, 0.5], [0.52, 0.42], [0.7, 0.55], [0.98, 0.5]], 0.018, paint(142, 178, 200), o + 0.001);
        line([[0.1, 0.02], [0.32, 0.46], [0.36, 0.98]], 0.007, paint(190, 120, 84), o + 0.002); line([[0.02, 0.76], [0.5, 0.6], [0.98, 0.2]], 0.007, WHITE, o + 0.002); line([[0.62, 0.02], [0.66, 0.5], [0.9, 0.98]], 0.006, paint(190, 120, 84), o + 0.002);
        if (lod) return;
        S.turned([X(0.47 * m), o + 0.001, Z(0.5)], [0, 1, 0], [[0, 0.016], [0.003, 0.016], [0.003, 0]], 10, RED);
        const P = ([a, z], e) => [-a, e + (e > 0 ? y : 0), z];
        if (!town) { Q(X(0.68), Z(0.48), X(0.96), Z(0.95), WHITE, o); Q(X(0.70), Z(0.08), X(0.92), Z(0.42), paint(232, 214, 160), o); for (let i = 0; i < 6; i++) script(S, P, -X(0.94), -X(0.70), Z(0.55 + 0.06 * i), 0.012, 0.005, i); for (let i = 0; i < 4; i++) script(S, P, -X(0.90), -X(0.72), Z(0.13 + 0.06 * i), 0.012, 0.005, i + 9); }
    },
    /** Water to drink: a trough with a spout (0), a small iron temple with a jet in it (1), a pillar with a bowl (2), a post with a tap (3). */
    water(S, lod, v) {
        const n = [18, 11, 7][lod], r = lod ? 0 : 0.03;
        if (v === 0) {
            for (const [o, h] of [[[0, 0.36, 0.26], [0.95, 0.07, 0.34]], [[0, -0.36, 0.26], [0.95, 0.07, 0.34]], [[-0.89, 0, 0.26], [0.07, 0.36, 0.34]], [[0.89, 0, 0.26], [0.07, 0.36, 0.34]]]) S.block(o, h, STONE, { r });
            S.flat([[-0.84, -0.31, 0.50], [0.84, -0.31, 0.50], [0.84, 0.31, 0.50], [-0.84, 0.31, 0.50]], WATER).block([0, -0.56, 0.62], [0.14, 0.13, 0.72], STONE, { r }).block([0, -0.56, 1.37], [0.18, 0.17, 0.05], STONE, { r: r / 2 });
            S.tube([[0, -0.44, 0.96], [0, -0.22, 0.98], [0, -0.10, 0.95], [0, -0.07, 0.90]], 0.018, lod > 1 ? 4 : 8, IRON);
            if (lod < 2) S.tube([[0, -0.07, 0.89], [0, -0.05, 0.72], [0, -0.045, 0.505]], [0.008, 0.007, 0.006], 5, stuff([196, 208, 212], GLASS), false);
        } else if (v === 1) {
            S.turned([0, 0, 0], [0, 0, 1], [[-0.05, 0.36], [0.10, 0.36], [0.14, 0.30], [0.32, 0.27], [0.36, 0.33], [0.42, 0.33], [0.44, 0.24], [0.98, 0.22], [1.02, 0.31], [1.08, 0.31], [1.09, 0.0]], n, OWN, { sharp: lod ? null : [1, 4, 5, 8, 9] });
            for (let i = 0; i < 4; i++) { const a = (i + 0.5) * TAU / 4, x = cos(a) * 0.23, y = sin(a) * 0.23; S.turned([x, y, 1.08], [0, 0, 1], [[0, 0.05], [0.06, 0.035], [0.40, 0.055], [0.62, 0.035], [0.70, 0.06], [0.74, 0.06]], lod ? 5 : 9, OWN); }
            S.turned([0, 0, 1.80], [0, 0, 1], [[0, 0.0], [0.0, 0.34], [0.06, 0.35], [0.10, 0.30], [0.20, 0.27], [0.34, 0.17], [0.42, 0.06], [0.46, 0.05], [0.52, 0.06], [0.60, 0.0]], n, OWN, { sharp: lod ? null : [1, 2, 3] });
            if (lod < 2) S.tube([[0, 0, 1.79], [0, 0, 1.10]], 0.006, 5, stuff([200, 212, 216], GLASS), false);
        } else if (v === 2) {
            S.block([0, 0, 0.44], [0.15, 0.15, 0.48], CONCRETE, { r: lod ? 0 : 0.02 }).turned([0, 0.02, 0.88], [0, 0, 1], [[0, 0.10], [0.06, 0.19], [0.09, 0.20], [0.09, 0.17], [0.05, 0.10], [0.045, 0]], n, STEEL, { sharp: [2] });
            if (lod < 2) S.tube([[0, -0.12, 0.96], [0, -0.12, 1.03], [0, -0.08, 1.045]], 0.012, 6, STEEL).block([0, 0.158, 0.80], [0.03, 0.012, 0.03], STEEL, { r: 0.006 }).block([0, 0.42, 0.01], [0.24, 0.20, 0.03], CONCRETE, { r: 0.008 });
        } else {
            S.turned([0, 0, 0], [0, 0, 1], [[-0.05, 0.16], [0.10, 0.16], [0.12, 0.095], [0.86, 0.085], [0.90, 0.11], [0.96, 0.10], [1.02, 0.05], [1.06, 0]], n, OWN).block([0, 0.36, 0.01], [0.22, 0.22, 0.03], IRON, { r: 0 });
            if (lod < 2) S.tube([[0, 0.07, 0.72], [0, 0.17, 0.73], [0, 0.19, 0.68]], 0.016, 7, STEEL).turned([0, 0.10, 0.80], [0, 1, 0], [[0, 0.03], [0.02, 0.034], [0.025, 0]], 10, STEEL);
        }
    },
    /** Water in a round bowl, one above it. */
    basin(S, lod) {
        const n = [36, 20, 10][lod];
        S.turned([0, 0, 0], [0, 0, 1], [[-0.1, 1.55], [0.40, 1.52], [0.46, 1.58], [0.52, 1.56], [0.52, 1.36], [0.36, 1.34]], n, STONE, { sharp: [1, 3, 4] }).turned([0, 0, 0.40], [0, 0, 1], [[0, 1.35], [0.0001, 0]], n, WATER);
        S.turned([0, 0, 0.3], [0, 0, 1], [[0, 0.24], [0.20, 0.16], [0.70, 0.12], [0.86, 0.20], [1.0, 0.62], [1.06, 0.64], [1.06, 0.56], [0.98, 0.30], [0.99, 0]], max(8, n >> 1), [STONE, STONE, STONE, STONE, STONE, STONE, WATER, WATER], { sharp: [4, 5] });
    },
    /** A cabin on the pavement: its door shut, a lamp over it, a strip of slats under the roof. */
    toilets(S, lod) {
        const W = 1.25, D = 0.82, r = 0.22, n = [5, 3, 1][lod], ring = (w, d, z) => { const out = []; for (const [i, j, a] of [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]]) for (let k = 0; k <= n; k++) { const t = (a + k / n) * PI / 2; out.push([i * (w - r) + cos(t) * r, j * (d - r) + sin(t) * r, z]); } return out; }, mid = (z) => ring(W, D, z).map(() => [0, 0, z]);
        S.grid([ring(W - 0.03, D - 0.03, -0.5), ring(W - 0.03, D - 0.03, 0.14), ring(W, D, 0.14), ring(W, D, 2.22), ring(W - 0.05, D - 0.05, 2.22), ring(W - 0.05, D - 0.05, 2.40), ring(W + 0.10, D + 0.10, 2.40), ring(W + 0.10, D + 0.10, 2.50), ring(W - 0.1, D - 0.1, 2.58), mid(2.60)], { of: [IRON, IRON, OWN, OWN, DARK, DEEP, DEEP, DEEP, DEEP], wrap: true, sharp: [1, 2, 3, 4, 5, 6, 7] });
        const Q = (a, b, z0, z1, of, o) => S.flat([[b, D + o, z0], [a, D + o, z0], [a, D + o, z1], [b, D + o, z1]], of);
        Q(-0.52, 0.40, 0.14, 2.14, DARK, 0.004); Q(-0.50, 0.38, 0.16, 2.12, DEEP, 0.008);
        if (lod > 1) return;
        S.block([0.30, D + 0.03, 1.08], [0.012, 0.022, 0.16], STEEL, { r: 0.006 }).block([0.68, D + 0.012, 1.30], [0.13, 0.012, 0.20], STEEL, { r: 0.004 });
        Q(0.60, 0.76, 1.36, 1.44, stuff([88, 168, 112], LAMP), 0.026); Q(0.62, 0.74, 1.18, 1.22, VOID, 0.026);
        Q(0.56, 0.80, 1.66, 1.94, paint(44, 84, 140), 0.006); for (const x of [0.62, 0.74]) { Q(x - 0.028, x + 0.028, 1.71, 1.83, WHITE, 0.008); S.turned([x, D + 0.007, 1.87], [0, 1, 0], [[0, 0.022], [0.002, 0.022], [0.002, 0]], 8, WHITE); }
    },
    /** One stand of a row where bicycles are for hire, a wheel's width of slot in it. */
    dock(S, lod) { S.loft([{ x: -0.17, z: 0.30, w: 0.05, h: 0.34, e: 5 }, { x: 0.02, z: 0.32, w: 0.085, h: 0.38, e: 5 }, { x: 0.13, z: 0.26, w: 0.08, h: 0.30, e: 5 }], [12, 8, 6][lod], OWN); if (lod < 2) S.block([0.0, 0, 0.71], [0.06, 0.055, 0.008], DARK, { r: 0.004 }).block([-0.09, 0, 0.02], [0.32, 0.13, 0.015], IRON, { r: 0.004 }); },
    /** … and the pillar one pays at. */
    till(S, lod) { S.block([0, 0, 0.86], [0.22, 0.12, 0.90], OWN, { r: lod ? 0 : 0.03 }).block([0, 0, 1.80], [0.25, 0.15, 0.03], DEEP, { r: lod ? 0 : 0.012 }); if (lod < 2) S.block([0, 0.124, 1.32], [0.14, 0.006, 0.10], PANE, { r: 0.003 }).block([0, 0.124, 1.10], [0.10, 0.005, 0.04], DARK, { r: 0.003 }).flat([[0.17, 0.1225, 0.30], [-0.17, 0.1225, 0.30], [-0.17, 0.1225, 0.95], [0.17, 0.1225, 0.95]], WHITE); },
    /** A post that charges a car: a ring of light, a socket, its cable hung up. */
    charge(S, lod, v) {
        S.block([0, 0, 0.72], [0.17, 0.105, 0.78], OWN, { r: lod ? 0 : 0.045 }).block([0, 0, 0.02], [0.21, 0.145, 0.03], IRON, { r: lod ? 0 : 0.01 });
        S.flat([[0.13, 0.108, 1.30], [-0.13, 0.108, 1.30], [-0.13, 0.108, 1.335], [0.13, 0.108, 1.335]], stuff(v ? [92, 164, 214] : [96, 196, 128], LAMP));
        if (lod > 1) return;
        S.block([0, 0.106, 1.14], [0.10, 0.006, 0.075], PANE, { r: 0.004 }).turned([0, 0.104, 0.88], [0, 1, 0], [[0, 0.055], [0.022, 0.050], [0.022, 0.034], [0.006, 0.030], [0.006, 0]], 12, DARK, { sharp: [1, 2] });
        const w = 0.21, loop = []; for (let i = 0; i <= 12; i++) { const a = i / 12 * TAU * 0.92 - 1.2; loop.push([w + 0.02 + 0.01 * sin(a * 3), 0.03 + 0.13 * cos(a) * 0.55, 0.72 + 0.25 * sin(a)]); }
        S.block([w - 0.02, 0.03, 0.98], [0.035, 0.03, 0.03], DARK, { r: 0.008 }).tube([[0.16, 0.04, 0.55], [w, 0.05, 0.46], ...loop, [w - 0.01, 0.05, 1.0]], 0.013, lod ? 4 : 7, DARK);
    },
    /** Parcels wait in it: doors in rows, a screen between them. */
    locker(S, lod) {
        S.block([0, -0.02, 1.02], [1.35, 0.28, 0.98], OWN, { r: lod ? 0 : 0.012 }).block([0, 0.02, 2.05], [1.42, 0.40, 0.035], DEEP, { r: lod ? 0 : 0.01 }).block([0, 0, 0.02], [1.32, 0.25, 0.05], IRON, { r: 0 });
        const Q = (a, b, z0, z1, of, o) => S.flat([[b, 0.26 + o, z0], [a, 0.26 + o, z0], [a, 0.26 + o, z1], [b, 0.26 + o, z1]], of);
        Q(-0.21, 0.21, 0.10, 1.96, GREY, 0.003); Q(-0.14, 0.14, 1.22, 1.52, PANE, 0.006);
        if (lod > 1) return;
        for (const c of [-1.08, -0.62, 0.62, 1.08]) for (let z = 0.12, i = 0; z < 1.9; i++) { const h = [0.18, 0.18, 0.30, 0.42, 0.24][(i * 3 + round5(c)) % 5], e = min(z + h, 1.96); S.block([c * 0.985, 0.262, (z + e) / 2], [0.212, 0.008, (e - z) / 2 - 0.009], OWN, { r: lod ? 0 : 0.004 }); if (!lod) S.block([c * 0.985 + 0.17, 0.272, (z + e) / 2], [0.010, 0.004, 0.022], DARK, { r: 0.002 }); z = e; }
    },
    /** The post a barrier turns on, and its counterweight; the arm is a shape of its own, a metre long, drawn out to what the drive is wide. */
    barrier(S, lod) { S.block([0, 0, 0.50], [0.15, 0.13, 0.55], OWN, { r: lod ? 0 : 0.025 }).block([0, 0, 1.07], [0.16, 0.14, 0.02], DEEP, { r: lod ? 0 : 0.008 }); if (lod < 2) S.block([0, 0.132, 0.62], [0.09, 0.004, 0.20], DEEP, { r: 0.002 }).turned([0, 0.17, 0.92], [0, 1, 0], [[-0.05, 0.07], [0.04, 0.07], [0.05, 0.05], [0.05, 0]], 12, IRON); },
    arm(S, lod) { for (let i = 0; i < 8; i++) S.block([(i + 0.5) / 8, 0, 0], [1 / 16, 0.022, 0.045], i % 2 ? RED : WHITE, { r: 0 }); if (!lod) S.block([-0.06, 0, 0], [0.05, 0.03, 0.09], IRON, { r: 0 }); },
    /** A hoop across a path, so that nobody rides through. */
    hoop(S, lod) { const n = [10, 7, 4][lod]; S.tube([[-0.6, 0, -0.1], [-0.6, 0, 0.88], [-0.57, 0, 0.96], [-0.5, 0, 1.0], [0.5, 0, 1.0], [0.57, 0, 0.96], [0.6, 0, 0.88], [0.6, 0, -0.1]], 0.028, n, STEEL, false).tube([[-0.6, 0, 0.52], [0.6, 0, 0.52]], 0.020, n, STEEL, false); if (lod < 2) for (const x of [-0.3, 0.3]) S.turned([x, 0, 1.0], [1, 0, 0], [[-0.06, 0.0295], [0.06, 0.0295]], n, RED); },
    /** A table with its benches, all of one frame. */
    picnic(S, lod) {
        const r = lod ? 0 : 0.008, N = lod > 1 ? 1 : 5;
        for (let i = 0; i < N; i++) S.block([0, N > 1 ? (i - 2) * 0.148 : 0, 0.74], [0.92, N > 1 ? 0.068 : 0.37, 0.022], OWN, { r });
        for (const s of [-1, 1]) for (let i = 0; i < (N > 1 ? 2 : 1); i++) S.block([0, s * (0.70 + (N > 1 ? (i - 0.5) * 0.14 : 0)), 0.44], [0.92, N > 1 ? 0.064 : 0.13, 0.022], OWN, { r });
        for (const x of [-0.62, 0.62]) { S.block([x, 0, 0.395], [0.022, 0.80, 0.045], DEEP, { r }).block([x, 0, 0.695], [0.022, 0.36, 0.035], DEEP, { r }); for (const s of [-1, 1]) S.tube([[x, s * 0.60, -0.02], [x, s * 0.24, 0.70]], 0.034, 4, DEEP); }
    },
    /** A telescope that wants a coin: two eyes on a pillar, a step for the small. It looks along y. */
    scope(S, lod) {
        const n = [16, 9, 6][lod];
        S.turned([0, 0, 0], [0, 0, 1], [[-0.05, 0.20], [0.05, 0.20], [0.08, 0.10], [0.95, 0.065], [1.08, 0.09], [1.16, 0.09], [1.18, 0.04], [1.30, 0.04]], n, OWN, { sharp: lod ? null : [1, 4, 5] }).block([0, -0.42, 0.10], [0.20, 0.16, 0.12], CONCRETE, { r: lod ? 0 : 0.015 });
        // (Round like a hood: the coin box below, eye pieces behind, two lenses before.)
        const from = S.parts.length;
        S.loft([{ x: -0.25, z: 0, w: 0.13, h: 0.10, e: 3 }, { x: -0.12, z: 0.01, w: 0.18, h: 0.145, e: 3 }, { x: 0.12, z: 0.01, w: 0.19, h: 0.15, e: 3 }, { x: 0.30, z: 0, w: 0.17, h: 0.12, e: 3 }], max(8, n), OWN);
        for (const y of [-0.085, 0.085]) S.turned([0.27, y, 0], [1, 0, 0], [[0, 0.075], [0.09, 0.078], [0.09, 0.062], [0.05, 0.058], [0.05, 0]], n, [OWN, DARK, DARK, PANE], { sharp: [1, 2, 3] }).turned([-0.22, y * 0.45, 0], [-1, 0, 0], [[0, 0.03], [0.07, 0.028], [0.09, 0.036], [0.095, 0]], max(6, n >> 1), DARK);
        S.move(from, [0, 0, 1.44], PI / 2);
        if (lod < 2) S.block([0.15, 0, 1.02], [0.045, 0.06, 0.09], STEEL, { r: 0.008 }).block([0.196, 0, 1.05], [0.002, 0.003, 0.018], VOID, { r: 0 });
    },
    /** What a town remembers by: an obelisk on its steps (0), a slab (1), a cross (2), a boulder with a plate (3). */
    memorial(S, lod, v) {
        const r = lod ? 0 : 0.02;
        if (v === 3) { const n = [16, 10, 7][lod]; S.grid([[-0.15, 0.62], [0.12, 0.70], [0.55, 0.66], [0.95, 0.50], [1.22, 0.28], [1.30, 0.02]].map(([z, q], j) => Array.from({ length: n }, (_, i) => { const a = i * TAU / n, w = 1 + 0.10 * sin(a * 2 + j) + 0.05 * sin(a * 5 + j * 2); return [cos(a) * q * w * 1.05, sin(a) * q * w * 0.74, z]; })), { of: STONE, wrap: true }); if (lod < 2) S.block([0, 0.50, 0.66], [0.26, 0.03, 0.17], paint(112, 92, 62), { r: 0.006, roll: 0.28 }); return; }
        S.block([0, 0, 0.05], [0.95, v === 1 ? 0.55 : 0.95, 0.12], CONCRETE, { r }).block([0, 0, 0.26], [0.72, v === 1 ? 0.36 : 0.72, 0.10], CONCRETE, { r });
        if (v === 1) { S.block([0, 0, 1.18], [0.52, 0.13, 0.84], STONE, { r }).block([0, 0, 2.05], [0.58, 0.18, 0.05], STONE, { r }); }
        else if (v === 2) { S.block([0, 0, 0.60], [0.44, 0.44, 0.26], STONE, { r }).turned([0, 0, 0.86], [0, 0, 1], [[0, 0.24], [0.10, 0.17], [1.95, 0.11], [2.02, 0.15], [2.10, 0.13]], lod ? 6 : 8, STONE, { a0: PI / 8 }).block([0, 0, 3.32], [0.10, 0.08, 0.40], STONE, { r }).block([0, 0, 3.38], [0.32, 0.08, 0.10], STONE, { r }); }
        else { S.block([0, 0, 0.76], [0.46, 0.46, 0.42], STONE, { r }).block([0, 0, 1.22], [0.52, 0.52, 0.05], STONE, { r }); const q = [[1.27, 0.34], [3.55, 0.20], [3.85, 0.004]].map(([z, w]) => [[w, w, z], [-w, w, z], [-w, -w, z], [w, -w, z]]); for (let j = 0; j < 2; j++) for (let i = 0; i < 4; i++) S.flat([q[j][i], q[j][(i + 1) % 4], q[j + 1][(i + 1) % 4], q[j + 1][i]], STONE); }
        if (lod < 1) { const z = v === 1 ? 1.62 : v === 2 ? 0.74 : 1.02, y = v === 1 ? 0.131 : v === 2 ? 0.441 : 0.461, P = ([a, b], e) => [-a, e > 0 ? y + 0.002 : -y - 0.002, b]; for (let i = 0; i < (v === 1 ? 9 : 4); i++) script(S, P, -0.32 + 0.05 * hash(i, v, 1), 0.32 - 0.05 * hash(i, v, 2), z - i * 0.085, 0.032, 1, i + 20, paint(96, 90, 80)); }
    },
    /** A table for table tennis that stays out all year: concrete, its net a plate. */
    pingpong(S, lod) { const r = lod ? 0 : 0.012, L = WHITE; S.block([0, 0, 0.72], [1.37, 0.76, 0.035], OWN, { r }).block([0, 0, 0.83], [0.012, 0.80, 0.075], STEEL, { r: 0 }); for (const x of [-0.8, 0.8]) S.block([x, 0, 0.32], [0.14, 0.46, 0.38], CONCRETE, { r }); if (lod < 2) for (const [a, b, c, d] of [[-1.37, -0.76, 1.37, -0.74], [-1.37, 0.74, 1.37, 0.76], [-1.37, -0.76, -1.35, 0.76], [1.35, -0.76, 1.37, 0.76], [-1.37, -0.006, 1.37, 0.006]]) S.flat([[a, b, 0.757], [c, b, 0.757], [c, d, 0.757], [a, d, 0.757]], L); },

    // ---- underground ----------------------------------------------------------------------------------
    /**
     * Stairs down from the pavement, open toward +x: treads, tiled walls, a passage with a lamp in its ceiling (the ground's shader leaves the ground out over them: WELL). Little light comes down there, so it is painted in.
     * Round the opening, by region: a railing with shields (0), a plain green one with a globe at each corner (1), a wall under a light roof (2), bars (3).
     */
    stairs(S, lod, v) {
        const [L, W] = WELL, N = 13, run = 2 * L / N, rise = 0.166, deep = N * rise, r = lod ? 0 : 0.012, dim = (c, z, k = 1) => { const q = k * max(0.10, 1 - 0.42 * -z); return stuff(c.map((t) => t * q), 0); }, TILE = v === 1 ? [214, 212, 200] : v === 2 ? [196, 198, 196] : [226, 224, 214], TREAD = [150, 148, 142];
        if (lod < 2) {
            for (let i = 0; i < N; i++) {
                const x = L - i * run, z = -i * rise;
                S.flat([[x, -W, z - rise], [x, W, z - rise], [x, W, z], [x, -W, z]].reverse(), dim(TREAD, z, 0.55)).flat([[x - run, -W, z - rise], [x, -W, z - rise], [x, W, z - rise], [x - run, W, z - rise]], dim(TREAD, z - rise));
                if (!lod) S.flat([[x - run, -W, z - rise + 0.002], [x - run + 0.05, -W, z - rise + 0.002], [x - run + 0.05, W, z - rise + 0.002], [x - run, W, z - rise + 0.002]], dim([206, 184, 92], z - rise));
                for (const s of [1, -1]) { const q = [[x - run, s * W, z - rise], [x, s * W, z - rise], [x, s * W, 0], [x - run, s * W, 0]], n = 3; for (let j = 0; j < n; j++) { const a = z - rise - (z - rise) * j / n, b = z - rise - (z - rise) * (j + 1) / n, p = [[x - run, s * W, a], [x, s * W, a], [x, s * W, b], [x - run, s * W, b]]; if (q && b - a > 0.01) S.flat(s > 0 ? p : p.reverse(), dim(TILE, (a + b) / 2)); } }
            }
            // The passage it comes to.
            const E = -L - 1.9, H = -0.42, z = -deep;
            S.flat([[E, -W, z], [-L, -W, z], [-L, W, z], [E, W, z]], dim(TREAD, z)).flat([[E, -W, H], [E, W, H], [-L, W, H], [-L, -W, H]], dim(TILE, -1.8)).flat([[E, -W, z], [E, W, z], [E, W, H], [E, -W, H]], dim(TILE, -2.0)).flat([[-L, -W, H], [-L, W, H], [-L, W, 0], [-L, -W, 0]], dim(TILE, -0.8));
            for (const s of [1, -1]) { const p = [[E, s * W, z], [-L, s * W, z], [-L, s * W, H], [E, s * W, H]]; S.flat(s > 0 ? p : p.reverse(), dim(TILE, -1.5)); S.tube([[L - 0.1, s * (W - 0.07), 0.88], [-L, s * (W - 0.07), 0.88 - deep]], 0.022, lod ? 5 : 8, STEEL); }
            S.block([-L - 0.7, 0, H - 0.02], [0.5, 0.07, 0.02], stuff([255, 240, 208], LAMP), { r: 0 });
        } else S.flat([[-L, -W, 0.03], [L, -W, 0.03], [L, W, 0.03], [-L, W, 0.03]], VOID);
        // A rim of stone (a finger behind the tiles, not in one plane with them), and what keeps one from falling in.
        const T = 0.09, y = W + T + 0.01, back = -L - T - 0.01, B = (o, h, of) => S.block(o, h, of, { r });
        for (const s of [1, -1]) B([0, s * y, -0.22], [L + 2 * T, T, 0.32], CONCRETE);
        B([back, 0, -0.22], [T, W, 0.32], CONCRETE);
        B([L + 0.07, 0, -0.10], [0.08, W, 0.125], CONCRETE);
        const n = [9, 6, 4][lod], rail = (z, t, of) => S.tube([[L, y, z], [back, y, z], [back, -y, z], [L, -y, z]], t, n, of);
        if (v === 2) {
            const of = stuff([188, 190, 186], 4), GLAZE = paint(204, 208, 206);
            for (const s of [1, -1]) B([-0.05, s * y, 0.52], [L, 0.07, 0.46], of);
            B([back, 0, 0.52], [0.07, y + 0.07, 0.46], of);
            for (const s of [1, -1]) for (const x of [L - 0.15, 0, back + 0.05]) S.block([x, s * y, 1.55], [0.04, 0.04, 0.62 + 0.13 * (x + L) / L], STEEL, { r: 0 });
            // (Its roof rises toward the street's end, over a band that shines.)
            S.flat([[back - 0.3, -y - 0.3, 2.17], [L + 0.35, -y - 0.3, 2.57], [L + 0.35, y + 0.3, 2.57], [back - 0.3, y + 0.3, 2.17]], GLAZE).flat([[back - 0.3, y + 0.3, 2.10], [L + 0.35, y + 0.3, 2.50], [L + 0.35, -y - 0.3, 2.50], [back - 0.3, -y - 0.3, 2.10]], GLAZE);
            for (const s of [1, -1]) S.tube([[back - 0.3, s * (y + 0.3), 2.135], [L + 0.35, s * (y + 0.3), 2.535]], 0.05, 4, STEEL);
            for (const x of [-1.2, 0.2, 1.6]) S.block([x, 0, 2.24 + 0.083 * (x + 1.2)], [0.025, y + 0.3, 0.035], STEEL, { r: 0 });
            S.block([L + 0.32, 0, 2.36], [0.05, y + 0.28, 0.16], DEEP, { r: 0 });
            return;
        }
        const of = v < 2 ? paint(38, 62, 50) : IRON;
        rail(1.06, 0.03, of); rail(0.16, 0.018, of);
        const posts = []; for (let x = back; x <= L + 0.01; x += (L - back) / 4) posts.push([x, y], [x, -y]); posts.push([back, 0]);
        for (const [x, p] of posts) S.block([x, p, 0.56], [0.03, 0.03, 0.52], of, { r: 0 });
        if (lod > 1) return;
        if (v === 0) { for (let i = 0; i < 4; i++) for (const s of [1, -1]) { const x = back + (i + 0.5) * (L - back) / 4, from = S.parts.length; S.loft([{ x: -0.012, z: 0, w: 0.30, h: 0.34, e: 3 }, { x: 0.012, z: 0, w: 0.30, h: 0.34, e: 3 }], lod ? 8 : 16, of).move(from, [x, s * y, 0.60], PI / 2); } }
        const gap = lod ? 0.28 : 0.13, bar = (x, p) => S.tube([[x, p, 0.16], [x, p, 1.05]], 0.009, 4, of, false);
        if (v) for (let x = back + gap; x < L; x += gap) { bar(x, y); bar(x, -y); }
        for (let p = -y + gap; p < y; p += gap) bar(back, p);
    },
    /** What shines over them: a disc on a pole (0), a globe on its post (1), a band by the roof (2: the pole of a line's colours), a square on a pole (3). Its colour is its own; no letter on it. */
    beacon(S, lod, v) {
        const n = [18, 10, 6][lod], LIT = stuff([255, 255, 255], LAMP, 1), PEARL = stuff([236, 238, 226], LAMP), q = [12, 8, 4][lod], post = v === 1 ? paint(38, 62, 50) : IRON, H = v === 1 ? 1.55 : 3.0;
        S.turned([0, 0, -0.1], [0, 0, 1], [[0, 0.07], [0.25, 0.065], [0.28, 0.04], [H + 0.1, 0.034], [H + 0.1, 0]], max(5, n >> 1), post, { sharp: lod ? null : [3] });
        if (v === 1) { S.turned([0, 0, H], [0, 0, 1], [[0, 0.07], [0.05, 0.08], [0.06, 0.06]], n, post).turned([0, 0, H + 0.20], [0, 0, 1], Array.from({ length: q + 1 }, (_, i) => [-cos(i * PI / q) * 0.17, max(0, sin(i * PI / q)) * 0.17]), n, Array.from({ length: q }, (_, i) => (2 * i < q ? LIT : PEARL))); return; }
        if (v === 0) { S.turned([-0.04, 0, H + 0.12], [1, 0, 0], [[0, 0], [0, 0.30], [0.08, 0.30], [0.08, 0]], n, LIT, { sharp: [1, 2] }).turned([-0.05, 0, H + 0.12], [1, 0, 0], [[0, 0.30], [0, 0.335], [0.10, 0.335], [0.10, 0.30]], n, post, { sharp: [1, 2] }); return; }
        S.block([0, 0, H + 0.16], v === 2 ? [0.10, 0.24, 0.42] : [0.09, 0.30, 0.30], LIT, { r: lod ? 0 : 0.03 });
        if (lod < 2) for (const e of [1, -1]) S.block([e * (v === 2 ? 0.101 : 0.091), 0, H + 0.16], [0.003, v === 2 ? 0.17 : 0.20, v === 2 ? 0.10 : 0.055], WHITE, { r: 0 });
    },

    // ---- where children play --------------------------------------------------------------------------
    /** Two swings that hang still, one a little askew. */
    swing(S, lod) {
        const n = [9, 6, 4][lod], H = 2.25;
        for (const x of [-1.75, 1.75]) for (const y of [-0.85, 0.85]) S.tube([[x + 0.06 * Math.sign(x), y, -0.15], [x, 0, H]], 0.045, n, OWN);
        S.tube([[-1.92, 0, H], [1.92, 0, H]], 0.048, n, OWN);
        for (const [x, t] of [[-0.8, 0.0], [0.8, 0.10]]) {
            const y = t * 0.35, z = 0.48 + 0.02 * t, w = 0.21;
            for (const s of [-w, w]) { if (lod < 2) S.tube([[x + s, 0, H - 0.05], [x + s + t * 0.2 * s, y * 0.5, (H + z) / 2], [x + s, y, z + 0.02]], 0.007, 4, STEEL, false); else S.block([x + s, y / 2, (H + z) / 2], [0.008, 0.008, (H - z) / 2], STEEL, { r: 0 }); }
            S.block([x, y, z], [w + 0.03, 0.085, 0.018], DARK, { r: lod ? 0 : 0.012 });
        }
    },
    /** A slide of steel from a small platform with a ladder to it. */
    slide(S, lod) {
        const n = [8, 5, 4][lod], top = 1.55, P = [[1.05, 0.02], [1.45, 0.03], [2.6, 0.70], [3.35, 1.18], [3.75, 1.29], [4.1, 1.30]].map(([x, d]) => [x - 1.75, top - d]);
        for (const y of [-0.38, 0.38]) for (const x of [-1.5, -0.72]) S.block([x, y, 0.98 + (lod > 1 ? 0 : 0)], [0.045, 0.045, 1.13], OWN, { r: lod ? 0 : 0.012 });
        S.block([-1.11, 0, top - 0.03], [0.44, 0.42, 0.03], WOOD, { r: lod ? 0 : 0.008 });
        S.grid(P.map(([x, z]) => [[x, -0.30, z + 0.16], [x, -0.29, z + 0.02], [x, -0.24, z], [x, 0.24, z], [x, 0.29, z + 0.02], [x, 0.30, z + 0.16]]), { of: STEEL, flip: true }).grid(P.map(([x, z]) => [[x, -0.305, z + 0.16], [x, -0.30, z - 0.02], [x, 0.30, z - 0.02], [x, 0.305, z + 0.16]]), { of: STEEL });
        for (const x of [0.9, 1.95]) for (const y of [-0.24, 0.24]) S.tube([[x, y, -0.1], [x, y, x < 1.5 ? 0.80 : 0.24]], 0.024, n, STEEL, false);
        for (const y of [-0.38, 0.38]) S.tube([[-1.5, y, 2.08], [-0.72, y, 2.08]], 0.022, n, OWN);
        for (const s of [-0.24, 0.24]) S.tube([[-2.10, s, -0.05], [-1.55, s, top], [-1.5, s, top + 0.45]], 0.024, n, OWN);
        for (let i = 1; i < 6; i++) S.tube([[-2.10 + 0.55 * i / 6, -0.24, top * i / 6 - 0.02], [-2.10 + 0.55 * i / 6, 0.24, top * i / 6 - 0.02]], 0.017, max(4, n - 2), STEEL, false);
    },
    /** Bars to climb on: a dome (0) or a frame with ropes (1). */
    climb(S, lod, v) {
        const n = lod ? 4 : 7, of = OWN;
        if (v) { for (const x of [-1.3, 1.3]) for (const y of [-0.7, 0.7]) S.tube([[x, y, -0.1], [x, y, 2.1]], 0.05, n, of); for (const y of [-0.7, 0.7]) S.tube([[-1.3, y, 2.08], [1.3, y, 2.08]], 0.04, n, of); for (let i = 0; i < 6; i++) S.tube([[-1.1 + i * 0.44, -0.7, 2.08], [-1.1 + i * 0.44, 0.7, 2.08]], 0.018, n, STEEL, false); for (const x of [-1.3, 1.3]) S.tube([[x, -0.7, 2.08], [x, 0.7, 2.08]], 0.04, n, of); if (lod < 2) for (let i = 1; i < 5; i++) { S.tube([[1.3, -0.7, i * 0.42], [1.3, 0.7, i * 0.42]], 0.013, 4, PALE, false).tube([[1.3, -0.7 + i * 0.28, 0], [1.3, -0.7 + i * 0.28, 2.06]], 0.013, 4, PALE, false); } return; }
        const R = 1.5, P = (j, i) => { const a = j * PI / 8, t = (i + (j % 2) / 2) * TAU / 8; return [cos(a) * cos(t) * R, cos(a) * sin(t) * R, sin(a) * R - 0.02]; };
        for (let j = 0; j < 3; j++) for (let i = 0; i < 8; i++) { S.tube([P(j, i), P(j + 1, i)], 0.020, n, of, false).tube([P(j, i), P(j + 1, i + (j % 2 ? 1 : -1))], 0.020, n, of, false); if (j) S.tube([P(j, i), P(j, i + 1)], 0.020, n, of, false); }
        for (let i = 0; i < 8; i++) { S.tube([P(3, i), P(3, i + 1)], 0.020, n, of, false); if (i % 2) S.tube([P(3, i), [0, 0, R - 0.02]], 0.020, n, of, false); }
    },
    /** A sandpit in its frame of boards, a bucket forgotten in it. */
    sand(S, lod) { const r = lod ? 0 : 0.012; for (const [o, h] of [[[0, 1.5, 0.10], [1.62, 0.12, 0.17]], [[0, -1.5, 0.10], [1.62, 0.12, 0.17]], [[1.5, 0, 0.10], [0.12, 1.38, 0.17]], [[-1.5, 0, 0.10], [0.12, 1.38, 0.17]]]) S.block(o, h, PALE, { r }); const N = lod ? 4 : 9, rows = Array.from({ length: N }, (_, j) => Array.from({ length: N }, (_, i) => { const x = -1.38 + 2.76 * i / (N - 1), y = -1.38 + 2.76 * j / (N - 1); return [x, y, 0.13 + 0.05 * sin(x * 2.3 + y) * cos(y * 1.9) + 0.10 * Math.exp(-((x - 0.4) ** 2 + (y + 0.3) ** 2) * 3)]; })); S.grid(rows, { of: stuff([196, 176, 138], 4) }); if (!lod) S.turned([0.95, 0.55, 0.12], [0.1, 0.05, 1], [[0, 0], [0, 0.07], [0.16, 0.095], [0.16, 0.085], [0.02, 0.06]], 14, RED, { sharp: [1, 2, 3] }); },
    /** A beast on a coil: two boards cut to its shape, a seat between them. */
    spring(S, lod) {
        const N = lod ? 8 : 25, coil = Array.from({ length: N + 1 }, (_, i) => [cos(i / N * TAU * 3) * 0.09, sin(i / N * TAU * 3) * 0.09, 0.02 + 0.33 * i / N]), oval = (x, z, a, b, n = lod ? 8 : 14) => Array.from({ length: n }, (_, i) => [x + cos(i * TAU / n) * a, z + sin(i * TAU / n) * b]);
        S.tube(coil, 0.014, 4, STEEL, false).block([0, 0, 0.55], [0.17, 0.13, 0.02], DARK, { r: lod ? 0 : 0.008 });
        for (const y of [-0.13, 0.13]) { plate(S, oval(0, 0.50, 0.40, 0.17), 0, y, 0, 0.011, OWN); plate(S, [[0.18, 0.55], [0.36, 0.50], [0.46, 0.86], [0.32, 0.90]], 0, y * 0.98, 0, 0.011, OWN); plate(S, oval(0.45, 0.90, 0.15, 0.10), 0, y * 0.99, 0, 0.011, OWN); plate(S, [[-0.36, 0.52], [-0.28, 0.58], [-0.50, 0.80], [-0.56, 0.72]], 0, y * 0.98, 0, 0.011, DEEP); if (lod < 2) S.turned([0.47, y + 0.012 * Math.sign(y), 0.92], [0, Math.sign(y), 0], [[0, 0.018], [0.002, 0.018], [0.002, 0]], 8, DARK); }
        S.tube([[0.33, -0.24, 0.76], [0.33, 0.24, 0.76]], 0.016, lod ? 4 : 8, STEEL);
    },

    // ---- games ----------------------------------------------------------------------------------------
    /** A goal, looking along y from its line: posts, a bar, the frame its net hangs on. v: 0 the great one (7.32 m), 1 a small one of steel (3 m). */
    goal(S, lod, v) {
        const W = v ? 1.5 : 3.66, H = v ? 2.0 : 2.44, r = v ? 0.045 : 0.06, n = [10, 7, 4][lod], of = v ? GREY : WHITE, D = v ? 1.0 : 1.7;
        S.tube([[-W, 0, -0.1], [-W, 0, H]], r, n, of).tube([[W, 0, -0.1], [W, 0, H]], r, n, of).tube([[-W - r, 0, H], [W + r, 0, H]], r, n, of);
        if (lod > 1) return;
        for (const x of [-W, W]) S.tube([[x, 0, H], [x, -D * 0.45, H - 0.02], [x, -D, 0]], 0.022, 5, of, false).tube([[x, 0, 0.02], [x, -D, 0.02]], 0.022, 5, of, false);
        S.tube([[-W, -D, 0.02], [W, -D, 0.02]], 0.022, 5, of, false);
        if (lod) return;
        // (The net: as many threads as one sees, not as many as there are.)
        const net = stuff([176, 178, 174], RUBBER), step = v ? 0.30 : 0.42, m = Math.round(2 * W / step), T = (x, t) => (t < 0.5 ? [x, -D * 0.9 * t, H - 0.02 - 0.03 * sin(t * TAU)] : [x, -D * (0.45 + 1.1 * (t - 0.5)), (H - 0.03) * (1 - (t - 0.5) * 2)]);
        for (let i = 0; i <= m; i++) S.tube([0, 0.5, 1].map((t) => T(-W + 2 * W * i / m, t)), 0.0035, 3, net, false); for (let j = 1; j < 9; j++) S.tube([T(-W, j / 9), T(W, j / 9)], 0.0035, 3, net, false);
    },
    /** A hoop on its mast, its board toward y. */
    basket(S, lod) {
        const n = [10, 7, 4][lod], w = 0.9;
        S.tube([[0, -1.25, -0.1], [0, -1.25, 2.7], [0, -1.12, 3.05], [0, -0.75, 3.28], [0, -0.05, 3.32]], [0.075, 0.07, 0.065, 0.06, 0.055], n, IRON).tube([[0, -1.2, 2.75], [0, -0.05, 3.0]], 0.025, n, IRON, false);
        S.block([0, 0, 3.42], [w, 0.018, 0.53], WHITE, { r: lod ? 0 : 0.008 });
        const f = (a, b, c, d) => S.flat([[c, 0.021, b], [a, 0.021, b], [a, 0.021, d], [c, 0.021, d]], RED);
        if (lod < 2) { f(-0.30, 3.13, 0.30, 3.17); f(-0.30, 3.54, 0.30, 3.58); f(-0.30, 3.13, -0.26, 3.58); f(0.26, 3.13, 0.30, 3.58); }
        const N = lod ? 10 : 20; S.tube(Array.from({ length: N + 1 }, (_, i) => [cos(i * TAU / N) * 0.225, 0.40 + sin(i * TAU / N) * 0.225, 3.05]), 0.011, 5, paint(196, 88, 40), false).block([0, 0.09, 3.05], [0.05, 0.09, 0.02], paint(196, 88, 40), { r: 0 });
        if (!lod) for (let i = 0; i < 12; i++) { const a = i * TAU / 12, b = a + TAU / 24; S.tube([[cos(a) * 0.225, 0.40 + sin(a) * 0.225, 3.04], [cos(b) * 0.17, 0.40 + sin(b) * 0.17, 2.84], [cos(a) * 0.13, 0.40 + sin(a) * 0.13, 2.62]], 0.004, 3, WHITE, false); }
    },
    /** A net across a court, a metre to each side of the middle: drawn out to what the court is wide; its posts apart. */
    net(S, lod) { S.block([0, 0, 0.90], [1, 0.012, 0.035], WHITE, { r: 0 }); if (lod < 2) { const t = stuff([58, 62, 60], RUBBER); for (let i = 0; i < 7; i++) S.block([0, 0, 0.12 + i * 0.11], [1, 0.003, 0.0045], t, { r: 0 }); } },
    netpost(S, lod) { S.turned([0, 0, -0.1], [0, 0, 1], [[0, 0.042], [1.10, 0.042], [1.12, 0.03], [1.12, 0]], [12, 8, 5][lod], paint(56, 84, 70), { sharp: [1] }); },

    // ---- on a summit ----------------------------------------------------------------------------------
    /** Beams bolted together, held by wires. */
    cross(S, lod) {
        const r = lod ? 0 : 0.015, H = 4.1, WOOD = paint(112, 98, 84);
        S.block([0, 0, H / 2 - 0.2], [0.11, 0.09, H / 2 + 0.2], WOOD, { r }).block([0, 0, H * 0.72], [1.05, 0.08, 0.10], WOOD, { r });
        if (lod < 2) { S.block([0, 0.10, H * 0.72], [0.16, 0.012, 0.16], IRON, { r: 0.004 }).block([0, 0, H + 0.02], [0.14, 0.12, 0.02], stuff([130, 122, 104], CHROME), { r: 0.004 }).block([0, 0.13, 1.35], [0.19, 0.06, 0.13], stuff([120, 124, 124], CHROME), { r: 0.008 }); for (const [x, y] of [[1.5, 1.2], [-1.5, 1.2], [1.5, -1.2], [-1.5, -1.2]]) S.tube([[x, y, -0.05], [0.0, 0, H * 0.66]], 0.006, 3, STEEL, false); }
        for (let i = 0; i < 7; i++) { const a = i * TAU / 7 + 0.3, q = 0.24 + 0.16 * hash(i, 3, 9); S.turned([cos(a) * 0.45, sin(a) * 0.42, -0.1], [0, 0, 1], [[0, q], [q * 0.7, q * 0.95], [q * 1.3, q * 0.5], [q * 1.4, 0]], lod ? 6 : 9, STONE); }
    },
    /** Stones, laid one on the other by everybody who came. */
    cairn(S, lod) { let z = -0.1; for (let j = 0; z < 1.5; j++) { const R = 0.72 * (1 - z / 1.75), n = max(1, floor(R * 9)); for (let i = 0; i < n; i++) { const a = (i + 0.5 * (j % 2)) * TAU / n + hash(i, j, 11) * 0.3, q = 0.17 + 0.09 * hash(i, j, 12), k = 0.8 + 0.4 * hash(i, j, 13); S.turned([cos(a) * R * 0.78, sin(a) * R * 0.78, z], [0.15 * cos(a), 0.15 * sin(a), 1], [[0, q * 0.8], [q * 0.35, q * 1.05], [q * 0.75, q * 0.9], [q * 0.95, q * 0.3], [q * 0.97, 0]], lod ? 5 : 8, stuff([150 * k, 146 * k, 138 * k], 4)); } z += 0.19; } },
    /** The surveyor's pillar. */
    pillar(S, lod, v) { S.turned([0, 0, -0.2], [0, 0, 1], v ? [[0, 0.46], [1.40, 0.30], [1.42, 0.29], [1.42, 0]] : [[0, 0.26], [1.20, 0.25], [1.22, 0.23], [1.22, 0]], v ? 4 : [18, 11, 7][lod], stuff([206, 204, 196], 4), { sharp: [1, 2], a0: PI / 4 }); if (lod < 2) S.turned([0, 0, 1.0 + (v ? 0.22 : 0.02)], [0, 0, 1], [[0, 0.09], [0.02, 0.085], [0.022, 0]], 12, stuff([150, 130, 84], CHROME)); },
};
/** (Of a locker: which of its doors are tall.) */
const round5 = (c) => (Math.round(c * 10) + 50) % 5;

const made = new Map();
/** One of them, worked out once. */
export function fixtureOf(name, lod = 0, v = 0) {
    const key = `${name} ${lod} ${v}`;
    let s = made.get(key);
    if (!s) { const S = new Shape(); MAKE[name](S, lod, v); made.set(key, s = Object.assign(S.bake(), { name })); }
    return s;
}
export const FIXTURES = Object.freeze(Object.keys(MAKE));

// ---- setting them down ------------------------------------------------------------------------------

/** A shape by how far off it is, for a tier that draws the smallest things as far as `foot` (m): 0, 1, 2. */
export const lodAt = (d, foot) => (!foot || d > 1.6 * foot ? 2 : d > 0.6 * foot ? 1 : 0);
/** What stands in the street by itself: a point of these kinds inside a house belongs to the house. */
export const STANDING = new Set(['metro', 'guide', 'board', 'water', 'basin', 'toilets', 'hire', 'charge', 'locker', 'barrier', 'hoops', 'picnic', 'view', 'memorial', 'pingpong', 'bench']);
const GUIDE_AS = { iceland: 'north', korea: 'japan', oceania: 'america', latin: 'america', cape: 'america', aegean: 'mediterranean' };
const HIRE = { france: [92, 132, 96], britain: [156, 40, 36], america: [36, 72, 132], japan: [172, 48, 44], china: [214, 170, 44], north: [54, 104, 142], seasia: [40, 128, 116] }, LOCKER = { north: [214, 172, 38], france: [64, 82, 118], america: [178, 176, 168] };
/** The stairs of an underground: which there are (see MAKE.stairs), and the colour that shines over them. */
const METRO = { france: [0, [232, 178, 64]], america: [1, [72, 158, 96]], japan: [2, [64, 128, 190]], korea: [2, [80, 140, 180]], china: [2, [206, 72, 60]], seasia: [2, [92, 150, 196]], southasia: [2, [206, 84, 64]], britain: [3, [206, 62, 54]], north: [3, [44, 92, 168]], alps: [3, [44, 92, 168]], mediterranean: [3, [206, 58, 52]] };
/** By the hundred in one tile of a city: what a tier without the fine shapes leaves out. */
const SMALL = new Set(['guide', 'charge', 'hoops', 'pingpong', 'bench', 'locker']);

/**
 * Sets down what the map has at a point; its place is taken whether it is near enough to be drawn or not.
 * @param {string} kind geo/poi.js @param {{x:number, y:number}} p
 * @param {object} o buildTown's, and: `q`: the way beside it (u, v along, nx, ny away from it, off: how far its edge is, half); `row` (offsets along it, radius): room for so many circles, taken: [x, y, z] or null; `k`: a number 0…1 of its own; `show`; `bike`; `glow`; `free`; `take`
 */
export function setFixture(kind, { x, y }, { q, row, k, show, foot, st, m, soil, plan, ground, walls, wells, bike, light, bench, free, take }) {
    if (plan.height(x, y)) return;
    const { u, v, nx, ny } = q, d = hypot(x, y), lod = lodAt(d, foot), name = st.name, town = /village|hamlet|isolated|farm/.test(plan.size) ? 0 : soil.town(x, y);
    if (!foot && (SMALL.has(kind) || d > 80)) show = false;
    /** One of them at (X, Y, z), its front toward (fx, fy), else toward the way. */
    const put = (what, [X, Y, z], variant = 0, paint = [120, 122, 120], fx = -nx, fy = -ny, par = 0) => { m.at(X, Y, 2.4).set(fixtureOf(what, lod, variant), [X, Y, z], [fy, -fx, 0], [fx, fy, 0], [0, 0, 1], paint, par); }, lot = (i) => hash(floor(k * 1e6), i, 77);
    if (kind === 'metro') {
        // Beside the kerb, open one way or the other; where there is no room for stairs (or they come up inside a house) only what shines over them.
        const [L, W] = WELL, [v0, c] = METRO[name] ?? [3, [52, 100, 170]], way = lot(1) < 0.5 ? 1 : -1, fine = !foot && d < 32 ? 1 : lod, at = row([-1.6, 0, 1.6], 1.15), ends = at && [-L, 0, L].map((a) => ground(at[0] + u * a, at[1] + v * a)), flat = at && max(...ends) - min(...ends) < 0.36, one = at ?? row([0], 0.2);
        if (!one) return;
        if (flat) wells.push([at[0], at[1], u * way, v * way]);
        if (!show) return;
        const z = flat ? max(...ends) - 0.02 : one[2], tx = u * way, ty = v * way, open = flat ? L + 0.18 : 0, B = (a, o) => [one[0] + tx * a - ty * o, one[1] + ty * a + tx * o];
        if (flat) m.at(at[0], at[1], 3.4).set(fixtureOf('stairs', fine, v0), [at[0], at[1], z], [tx, ty, 0], [-ty, tx, 0], [0, 0, 1], c);
        for (const s of flat && v0 === 1 ? [1, -1] : [1]) { const [X, Y] = B(open, flat ? s * (W + (v0 === 2 ? 0.45 : 0.09)) : 0); m.set(fixtureOf('beacon', fine, v0), [X, Y, z], [tx, ty, 0], [-ty, tx, 0], [0, 0, 1], c, 2); light(X, Y, z + (v0 === 1 ? 1.75 : 3.15), v0 === 1 ? 1.1 : 1.7, c.map((t) => t * 0.5)); }
        if (flat && fine < 2) light(...B(-L - 0.3, 0), z - 0.9, 1.6, [240, 226, 196]);
    } else if (kind === 'guide') {
        const at = row([0], 0.2), what = town > 0.5 && name !== 'alps' ? 'city' : GUIDE[name] ? name : GUIDE_AS[name] ?? 'world';
        if (at && show) put('guide', at, GUIDES.indexOf(what) * 8 + floor(k * 7.99));
    } else if (kind === 'board') {
        const at = row([-0.45, 0.45], 0.4);
        if (at && show) put('board', at, town > 0.5 ? 1 : 0);
    } else if (kind === 'water') {
        const what = name === 'alps' && town < 0.75 ? 0 : name === 'france' ? 1 : /america|japan|korea|oceania/.test(name) ? 2 : 3, at = what ? row([0], 0.4) : row([-0.55, 0.55], 0.62);
        if (at && show) put('water', at, what, what === 1 ? [42, 66, 54] : [58, 66, 64]);
    } else if (kind === 'basin') { const at = row([0], 1.62); if (at && show) put('basin', at); } else if (kind === 'toilets') {
        const at = row([-0.55, 0.55], 0.95);
        if (!at || !show) return;
        put('toilets', at, 0, { france: [98, 104, 94], japan: [196, 188, 170], alps: [128, 104, 82], north: [86, 100, 92], seasia: [186, 192, 180] }[name] ?? [138, 144, 140]);
        light(at[0] - nx * 0.95, at[1] - ny * 0.95, at[2] + 2.2, 1.6, [226, 232, 222]);
    } else if (kind === 'hire') {
        // Stands in a row, some empty; the bicycles nose in, their backs to the way.
        const at = row([-1.7, 0, 1.7], 0.92), c = HIRE[name] ?? [70, 96, 120];
        if (!at || !show) return;
        for (let i = 0; i < 6; i++) {
            const a = (i - 2.5) * 0.74 - 0.3, X = at[0] + u * a + nx * 0.72, Y = at[1] + v * a + ny * 0.72;
            put('dock', [X, Y, ground(X, Y)], 0, [84, 90, 94], nx, ny);
            if (lot(i) < 0.62 && foot) bike(X - nx * 0.80, Y - ny * 0.80, nx, ny, 0.36 + 0.6 * lot(i + 9), c);
        }
        const X = at[0] + u * 2.25 + nx * 0.6, Y = at[1] + v * 2.25 + ny * 0.6;
        put('till', [X, Y, ground(X, Y)], 0, c);
    } else if (kind === 'charge') {
        const at = row([0], 0.32), c = lot(1) < 0.6 ? [214, 216, 212] : [72, 78, 84];
        if (at && show) put('charge', at, lot(2) < 0.5 ? 0 : 1, c, undefined, undefined, 2);
    } else if (kind === 'locker') { const at = row([-0.75, 0.75], 0.7); if (at && show) put('locker', at, 0, LOCKER[name] ?? [156, 160, 162]); } else if (kind === 'hoops') {
        // Across the path, one behind the other, each leaving half of it.
        if (!(q.off < 0.6)) return;
        const D = q.off + q.half, X = x - nx * D, Y = y - ny * D;
        for (const s of [1, -1]) { const px = X + u * 0.8 * s + nx * 0.55 * s, py = Y + v * 0.8 * s + ny * 0.55 * s; if (!free(px, py, 0.25)) continue; const z = take(px, py, 0.3); walls.push(px - nx * 0.6, py - ny * 0.6, px + nx * 0.6, py + ny * 0.6, 0.04, z + 1, 1); if (show) put('hoop', [px, py, z], 0, undefined, u, v); }
    } else if (kind === 'barrier') {
        if (!(q.off < 1)) return;
        const D = q.off + q.half, X = x - nx * D, Y = y - ny * D, s = [1, -1].map((i) => (lot(3) < 0.5 ? i : -i)).find((i) => free(X + nx * i * (q.half + 0.45), Y + ny * i * (q.half + 0.45), 0.2));
        if (!s) return;
        const px = X + nx * s * (q.half + 0.45), py = Y + ny * s * (q.half + 0.45), z = take(px, py, 0.25), ax = -nx * s, ay = -ny * s, L = 2 * q.half + 0.5, up = lot(4) < 0.4 ? 1.36 : 0, c = cos(up), e = sin(up);
        if (!up) walls.push(px, py, px + ax * L, py + ay * L, 0.05, z + 1, 1);
        if (!show) return;
        put('barrier', [px, py, z], 0, lot(5) < 0.5 ? [212, 168, 52] : [200, 202, 198], u, v);
        m.set(fixtureOf('arm', lod), [px + ax * 0.1 + u * 0.17, py + ay * 0.1 + v * 0.17, z + 0.92], [ax * c, ay * c, e], [-ay, ax, 0], [-ax * e, -ay * e, c], [0, 0, 0], 0, { k: [L, 1, 1] });
    } else if (kind === 'picnic') { const at = row([-0.4, 0.4], 0.85); if (at && show) put('picnic', at, 0, lot(1) < 0.7 ? [138, 112, 82] : [128, 126, 116]); } else if (kind === 'pingpong') { const at = row([-0.7, 0.7], 0.85); if (at && show) put('pingpong', at, 0, [[74, 106, 88], [84, 104, 128], [150, 150, 144]][floor(lot(1) * 2.99)]); } else if (kind === 'memorial') {
        const at = row([0], 1.0), list = { britain: [2, 1, 2], north: [3, 1, 0], iceland: [3], alps: [3, 1], america: [0, 1, 3], japan: [3, 3, 1] }[name] ?? [0, 1, 0];
        if (at && show) put('memorial', at, list[floor(lot(1) * list.length)]);
    } else if (kind === 'view') {
        // It looks where the land falls away.
        const at = row([0], 0.45);
        if (!at) return;
        const gx = ground(at[0] + 40, at[1]) - ground(at[0] - 40, at[1]), gy = ground(at[0], at[1] + 40) - ground(at[0], at[1] - 40), g = hypot(gx, gy), [fx, fy] = g > 1.2 ? [-gx / g, -gy / g] : [nx, ny];
        if (show) put('scope', at, 0, [[74, 92, 98], [150, 152, 146], [58, 78, 66]][floor(lot(1) * 2.99)], fx, fy);
        const bx = at[0] - fx * 1.9 - fy * 1.1, by = at[1] - fy * 1.9 + fx * 1.1;
        if (free(bx, by, 0.7)) { const z = take(bx, by, 0.85); if (show) bench(bx, by, z, fx, fy, d); }
    } else if (kind === 'bench') { const at = row([-0.4, 0.4], 0.45); if (at && show) bench(...at, -nx, -ny, d); }
}
