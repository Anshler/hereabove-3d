/**
 * The strip between wall and kerb: what stands, hangs and lies there because nobody has looked at it for a while. Meters with their pipes, bottles of gas chained to a wall, bins, bags and crates,
 * a broom and a bucket, a ladder, flattened boxes, a board before a shop, bundles of cable, the shoe of a down-pipe and the grate it runs to; at the kerb the gullies, now and then cones about a lid.
 *
 * Each is a shape of its own (geo/solids.js), made once. Which of them, and where along a wall, goes by the region, the quarter and what is sold there, dealt by the house's own number, never before a door
 * or a window; what is in the street by the street's.
 *
 * Pure (worker, Node).
 * @module geo/kerbside
 */
import { NOWHERE, hash as lots } from './anchor.js';
import { BIT, FACE, between, hash, pick } from './town.js';
import { Shape, stuff } from './solids.js';
import { opening } from './trim.js';
import { CHROME, COAT, GLASS, RUBBER } from './vehicles.js';

const { min, max, floor, sin, cos, hypot, PI } = Math, TAU = 2 * PI;
const rgb = (s) => s.split(' ').map((h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)));
const IRON = stuff([58, 60, 62], RUBBER), ZINC = stuff([150, 154, 156], CHROME), BLACK = stuff([26, 27, 29], RUBBER), OWN = stuff([255, 255, 255], RUBBER, 1), DEEP = stuff([255, 255, 255], RUBBER, 92), SHINE = stuff([255, 255, 255], COAT, 1), GREY = stuff([168, 170, 168], RUBBER), WHITE = stuff([222, 222, 214], RUBBER), WOOD = stuff([150, 118, 82], RUBBER), PLANK = stuff([255, 255, 255], RUBBER, 1), CARD = stuff([178, 142, 98], RUBBER), CARD2 = stuff([156, 122, 82], RUBBER), CONCRETE = stuff([164, 161, 153], 4), VOID = stuff([10, 10, 11], 0), RED = stuff([168, 44, 34], RUBBER), CABLE = stuff([34, 35, 38], RUBBER), PALE = stuff([206, 204, 194], RUBBER), SLATE = stuff([38, 42, 42], RUBBER), CHALK = stuff([206, 204, 194], RUBBER);      // (smooth: material 0 is a wall's, plaster and all)

/** x along the wall, y out of it, z up from the ground at its foot. Those of a thing on the wall have their middle's height as `z`. */
const MAKE = {
    // ---- on the wall ----
    /** An electricity meter behind its little window, a conduit up and one down. */
    meter(S) {
        S.block([0, 0.085, 1.45], [0.17, 0.085, 0.24], GREY, { r: 0.015 }).block([0, 0.175, 1.45], [0.145, 0.006, 0.215], PALE, { r: 0.004 }).turned([0, 0.176, 1.52], [0, 1, 0], [[0, 0.075], [0.018, 0.070], [0.024, 0.055], [0.025, 0]], 14, [ZINC, stuff([30, 34, 36], GLASS), stuff([30, 34, 36], GLASS)]).block([0.1, 0.185, 1.33], [0.012, 0.006, 0.02], IRON, { r: 0.003 });
        S.tube([[-0.08, 0.05, 1.68], [-0.08, 0.05, 2.05], [-0.075, 0.035, 2.12], [-0.03, 0.03, 2.16], [0.6, 0.03, 2.17]], 0.013, 6, PALE).tube([[0.06, 0.05, 1.22], [0.06, 0.04, 0.9], [0.06, 0.03, -0.05]], 0.016, 6, PALE);
        for (const z of [0.35, 0.95]) S.block([0.06, 0.025, z], [0.032, 0.022, 0.012], ZINC, { r: 0.004 });
    },
    /** A gas meter on its bent pipes, a tap at the wall. */
    gas(S) {
        const P = stuff([196, 176, 96], RUBBER);
        S.tube([[-0.16, 0.07, -0.05], [-0.16, 0.07, 0.62], [-0.15, 0.07, 0.68], [-0.10, 0.075, 0.70], [-0.07, 0.08, 0.68], [-0.07, 0.08, 0.60]], 0.016, 7, P).tube([[0.07, 0.08, 0.60], [0.07, 0.08, 0.76], [0.085, 0.075, 0.82], [0.14, 0.07, 0.83], [0.17, 0.05, 0.83], [0.17, -0.02, 0.83]], 0.016, 7, P);
        S.block([0, 0.10, 0.47], [0.125, 0.075, 0.145], GREY, { r: 0.03 }).block([0, 0.178, 0.50], [0.07, 0.004, 0.028], stuff([30, 34, 36], GLASS), { r: 0.003 }).turned([-0.16, 0.085, 0.36], [0, 1, 0], [[0, 0.018], [0.035, 0.016], [0.04, 0]], 8, ZINC).block([-0.16, 0.13, 0.36], [0.045, 0.006, 0.008], RED, { r: 0.003 });
    },
    /** Two tall bottles of gas, chained to the wall. */
    bottles(S) {
        for (const x of [-0.21, 0.21]) S.turned([x, 0.21, 0], [0, 0, 1], [[0, 0.150], [0.02, 0.158], [0.10, 0.160], [0.105, 0.184], [0.14, 0.187], [1.06, 0.187], [1.10, 0.184], [1.17, 0.150], [1.21, 0.095], [1.225, 0.05]], 18, stuff([176, 180, 178], RUBBER), { sharp: [3] }).turned([x, 0.21, 1.20], [0, 0, 1], [[0, 0.11], [0.13, 0.115], [0.13, 0.108], [0.02, 0.10]], 14, stuff([160, 164, 162], RUBBER), { sharp: [1, 2] }).block([x, 0.21, 1.27], [0.018, 0.018, 0.05], ZINC, { r: 0.005 }).turned([x, 0.21, 0.55], [0, 0, 1], [[0, 0.1885], [0.12, 0.1885]], 18, stuff([150, 52, 44], RUBBER));
        S.tube([[-0.21, 0.21, 1.31], [-0.15, 0.15, 1.44], [-0.02, 0.06, 1.48], [0, 0.05, 1.46]], 0.008, 5, BLACK).tube([[0.21, 0.21, 1.31], [0.14, 0.14, 1.42], [0.03, 0.06, 1.46], [0, 0.05, 1.46]], 0.008, 5, BLACK).block([0, 0.05, 1.45], [0.05, 0.04, 0.035], ZINC, { r: 0.008 }).tube([[0, 0.03, 1.48], [0, 0.03, 1.9], [0.02, 0.01, 1.94], [0.02, -0.02, 1.95]], 0.012, 6, PALE);
        S.tube([[-0.44, 0.0, 0.86], [-0.40, 0.18, 0.84], [-0.21, 0.402, 0.83], [0, 0.398, 0.81], [0.21, 0.402, 0.83], [0.40, 0.18, 0.84], [0.44, 0.0, 0.86]], 0.006, 4, ZINC, false).block([0, 0.21, -0.03], [0.46, 0.24, 0.045], CONCRETE, { r: 0.012 });
    },
    /** A grey box where the cables of the whole row come together, and as many as go on from it. */
    junction(S) {
        S.block([0, 0.07, 2.75], [0.15, 0.07, 0.19], PALE, { r: 0.012 }).block([0, 0.143, 2.75], [0.13, 0.004, 0.17], GREY, { r: 0.003 });
        for (let i = 0; i < 6; i++) { const y = 0.02 + 0.012 * (i % 3), z = 2.96 + 0.022 * i; S.tube([[-0.08 + i * 0.03, 0.05, 2.93], [-0.08 + i * 0.03, y + 0.02, z - 0.01], [-0.14 + i * 0.01, y, z + 0.012], [-1.1, y, z + 0.02 - 0.05 * sin(i * 2)], [-1.9 - 0.2 * (i % 2), -0.02, z]], 0.008, 4, i % 4 ? CABLE : PALE); }
        for (let i = 0; i < 4; i++) S.tube([[-0.06 + i * 0.04, 0.05, 2.57], [-0.05 + i * 0.03, 0.03, 2.35], [0.02 + i * 0.012, 0.02, 2.2 - 0.1 * i], [0.02 + i * 0.012, 0.015, 0.4 + 0.5 * i]], 0.0065, 4, i % 2 ? CABLE : PALE);
        S.tube([[0.10, 0.05, 2.57], [0.13, 0.10, 2.40], [0.22, 0.09, 2.36], [0.26, 0.05, 2.52], [0.18, 0.03, 2.62], [0.12, 0.05, 2.50]], 0.007, 4, CABLE);
    },
    /** The insulated pipes of an air conditioner on their way down, wrapped in tape that has begun to come off. */
    pipes(S) {
        S.tube([[0, 0.0, 3.2], [0, 0.06, 3.16], [0, 0.07, 3.05], [0.01, 0.06, 1.7], [0.0, 0.06, 0.5], [0.02, 0.08, 0.22], [0.10, 0.12, 0.14]], 0.030, 8, PALE).tube([[0.07, 0.0, 3.1], [0.07, 0.04, 3.05], [0.065, 0.035, 1.2], [0.075, 0.045, 0.30], [0.085, 0.10, 0.03]], 0.010, 6, GREY).block([0.02, 0.035, 2.2], [0.06, 0.03, 0.012], ZINC, { r: 0.004 }).block([0.02, 0.035, 0.95], [0.06, 0.03, 0.012], ZINC, { r: 0.004 });
        for (const z of [2.75, 1.4, 1.36]) S.turned([0.006, 0.062, z], [0, 0, 1], [[0, 0.031], [0.004, 0.034], [0.045, 0.034], [0.05, 0.031]], 8, WHITE);
    },
    /** One letter box beside a door: a lid with a lip over its slot, a keyhole, a name. */
    post(S) { S.block([0, 0.055, -0.03], [0.135, 0.055, 0.13], OWN, { r: 0.010 }); S.grid([-0.14, 0.14].map((x) => [[x, -0.002, 0.10], [x, -0.002, 0.185], [x, 0.03, 0.187], [x, 0.09, 0.160], [x, 0.128, 0.110], [x, 0.128, 0.095]]), { of: OWN, flip: true }); for (const x of [-0.14, 0.14]) S.flat([[x, 0, 0.10], [x, 0.128, 0.095], [x, 0.09, 0.160], [x, 0.03, 0.187], [x, 0, 0.185]].slice()[x < 0 ? 'reverse' : 'slice'](), OWN); S.block([0, 0.111, 0.055], [0.10, 0.003, 0.010], VOID, { r: 0 }).block([0, 0.112, -0.02], [0.05, 0.002, 0.016], WHITE, { r: 0 }).block([0.085, 0.113, -0.085], [0.008, 0.004, 0.012], ZINC, { r: 0.002 }); },
    /** Letter boxes in two rows. */
    letters(S) { for (let j = 0; j < 2; j++) for (let i = 0; i < 4; i++) { const x = (i - 1.5) * 0.27, z = 1.14 + j * 0.34; S.block([x, 0.075, z], [0.128, 0.075, 0.158], OWN, { r: 0.008 }).block([x, 0.152, z + 0.09], [0.095, 0.004, 0.012], VOID, { r: 0.002 }).block([x, 0.153, z + 0.045], [0.045, 0.003, 0.014], WHITE, { r: 0.002 }).block([x + 0.09, 0.154, z - 0.04], [0.008, 0.005, 0.011], ZINC, { r: 0.002 }); } },
    /** A lamp in its cage beside a back door. */
    lamp(S) { S.block([0, 0.02, 2.35], [0.05, 0.02, 0.05], IRON, { r: 0.01 }).turned([0, 0.10, 2.36], [0, 0, 1], [[-0.10, 0], [-0.095, 0.03], [-0.03, 0.048], [0.03, 0.05]], 12, stuff([236, 222, 190], 8)).turned([0, 0.10, 2.39], [0, 0, 1], [[0, 0.062], [0.02, 0.060], [0.06, 0.03], [0.065, 0]], 12, IRON).tube([[0, 0.02, 2.39], [0, 0.10, 2.45]], 0.012, 6, IRON); for (let i = 0; i < 6; i++) { const a = i * TAU / 6; S.tube([[cos(a) * 0.058, 0.10 + sin(a) * 0.058, 2.39], [cos(a) * 0.056, 0.10 + sin(a) * 0.056, 2.30], [0, 0.10, 2.245]], 0.003, 3, IRON, false); } },
    /** The shoe of a down-pipe, its bands, and the grate before it. */
    shoe(S) { S.tube([[0, 0.07, 0.9], [0, 0.07, 0.30], [0, 0.085, 0.20], [0, 0.13, 0.12], [0, 0.17, 0.08]], 0.062, 12, OWN, false); for (const z of [0.42, 0.86]) S.turned([0, 0.07, z], [0, 0, 1], [[0, 0.064], [0.004, 0.071], [0.032, 0.071], [0.036, 0.064]], 12, DEEP).block([0, 0.02, z + 0.018], [0.03, 0.03, 0.012], IRON, { r: 0.003 }); grate(S, 0, 0.33, 0.17, 0.13, 6); },
    // ---- at its foot ----
    /** A plastic crate, or some of them. */
    crates(S, k) { for (let i = 0, n = [3, 1, 4, 2][k % 4]; i < n; i++) crate(S, [0.02 * sin(i * 5 + k), 0.23 + 0.015 * cos(i * 3), i * 0.255], 0.06 * sin(i * 4 + k)); if (k > 1) crate(S, [0.46, 0.24, 0], 0.2); },
    /** A wheeled bin. */
    wheelie(S) {
        const y0 = 0.10, body = [[0.06, 0.215, 0.20, 0.47], [0.09, 0.225, 0.19, 0.50], [0.86, 0.268, 0.115, 0.585], [0.90, 0.285, 0.10, 0.60], [0.945, 0.285, 0.10, 0.60]].map(([z, x, a, b]) => { const r = 0.05, q = [[x, a + r], [x, b - r], [x - r, b], [-x + r, b], [-x, b - r], [-x, a + r], [-x + r, a], [x - r, a]]; return q.map(([X, Y]) => [X, Y + y0 - 0.06, z]); });
        S.grid(body, { of: OWN, wrap: true, sharp: [1, 2, 3] });
        // The lid hangs over all round, a little domed, its hinge and handle at the back.
        S.grid([[0.945, 0.292, 0.085, 0.625], [0.985, 0.295, 0.08, 0.63], [1.01, 0.27, 0.11, 0.59], [1.025, 0.10, 0.25, 0.42], [1.027, 0, 0.33, 0.33]].map(([z, x, a, b]) => [[x, a + 0.03], [x, b - 0.05], [x - 0.05, b], [-x + 0.05, b], [-x, b - 0.05], [-x, a + 0.03], [-x + 0.03, a], [x - 0.03, a]].map(([X, Y]) => [max(-0.3, min(0.3, X)), Y + y0 - 0.06, z - 0.02 * (Y - 0.3)])), { of: DEEP, wrap: true, sharp: [1] });
        S.tube([[-0.20, 0.09, 0.93], [-0.19, 0.045, 0.965], [0.19, 0.045, 0.965], [0.20, 0.09, 0.93]], 0.014, 7, DEEP);
        for (const x of [-0.245, 0.245]) S.turned([x, 0.18, 0.10], [1, 0, 0], [[-0.025, 0.05], [-0.025, 0.098], [-0.015, 0.102], [0.015, 0.102], [0.025, 0.098], [0.025, 0.05], [0.02, 0]], 14, BLACK, { sharp: [1, 4, 5] });
        S.block([0, 0.648, 0.62], [0.11, 0.004, 0.08], PALE, { r: 0.002, lean: 0 });
    },
    /** Bags of rubbish, tied. */
    bags(S, k) {
        const bag = (x, y, r, h, a) => { const n = 14, rows = [[0, 0.55], [0.04, 0.86], [0.22, 1.0], [0.50, 0.96], [0.72, 0.74], [0.86, 0.40], [0.92, 0.14], [0.95, 0.10], [1.02, 0.20], [1.08, 0.24]].map(([z, q], j) => Array.from({ length: n }, (_, i) => { const t = i * TAU / n, w = 1 + (j < 7 ? 0.09 * sin(t * 3 + a + j * 1.3) + 0.05 * sin(t * 5 + 2 * a - j) : 0.35 * sin(t * 4 + a)); return [x + cos(t) * r * q * w, y + sin(t) * r * 0.88 * q * w, z * h + (j === 9 ? 0.03 * sin(t * 3) : 0)]; })); S.grid([rows[0].map(() => [x, y, 0]), ...rows], { of: SHINE, wrap: true }); };
        bag(0, 0.29, 0.27, 0.46, k); bag(0.47, 0.27, 0.24, 0.40, k + 2);
        if (k % 2) { const from = S.parts.length; bag(0.22, 0.30, 0.22, 0.38, k + 4); S.move(from, [0, 0, 0.34]); }
        if (k > 1) bag(-0.44, 0.26, 0.22, 0.36, k + 6);
    },
    /** Cardboard, folded flat and leant there; a box or two that still stand. */
    card(S, k) {
        for (let i = 0; i < 4 + k % 3; i++) { const h = 0.42 + 0.10 * ((i * 7 + k) % 4), w = 0.36 + 0.07 * ((i * 5 + k) % 4), y = 0.30 - i * 0.045; S.flat([[-w - 0.05 * i, y, 0], [w - 0.05 * i, y, 0], [w - 0.05 * i, 0.07 - 0.009 * i, h * 0.95], [-w - 0.05 * i, 0.07 - 0.009 * i, h * 0.95]].reverse(), i % 2 ? CARD : CARD2); }
        S.block([0.62, 0.25, 0.17], [0.24, 0.18, 0.17], CARD, { r: 0.004, yaw: 0.15 }).block([0.62, 0.25, 0.342], [0.235, 0.024, 0.001], PALE, { r: 0, yaw: 0.15 });
        if (k % 2) S.block([0.60, 0.23, 0.455], [0.17, 0.14, 0.11], CARD2, { r: 0.004, yaw: -0.2 });
    },
    /** A broom and a dustpan. */
    broom(S) { S.tube([[0, 0.34, 0.16], [0.05, 0.05, 1.42]], 0.012, 7, WOOD).block([-0.002, 0.352, 0.13], [0.14, 0.022, 0.024], WOOD, { r: 0.008 }).grid([[0.12, 0.13, 0.018], [0.05, 0.145, 0.026], [0.0, 0.165, 0.034]].map(([z, w, d]) => [[-w, 0.355 - d, z], [w, 0.355 - d, z], [w, 0.36 + d, z], [-w, 0.36 + d, z]]), { of: stuff([176, 142, 84], 0), wrap: true, flip: true }).tube([[0.26, 0.10, 0.05], [0.27, 0.04, 0.72]], 0.009, 5, RED).block([0.26, 0.17, 0.02], [0.13, 0.12, 0.012], RED, { r: 0.004 }).block([0.26, 0.055, 0.05], [0.13, 0.008, 0.045], RED, { r: 0.004 }); },
    /** A bucket with a cloth over its rim, a watering can. */
    bucket(S) {
        S.turned([0, 0.22, 0], [0, 0, 1], [[0, 0], [0.0, 0.105], [0.27, 0.145], [0.285, 0.152], [0.285, 0.143], [0.03, 0.10], [0.03, 0]], 18, [OWN, OWN, DEEP, DEEP, DEEP, DEEP], { sharp: [1, 3, 4, 5] }).tube([[-0.148, 0.22, 0.27], [-0.13, 0.30, 0.22], [0, 0.375, 0.19], [0.13, 0.30, 0.22], [0.148, 0.22, 0.27]], 0.005, 4, ZINC, false);
        S.turned([0.42, 0.20, 0], [0, 0, 1], [[0, 0], [0, 0.11], [0.20, 0.105], [0.23, 0.07], [0.235, 0.0]], 16, ZINC, { sharp: [1] }).tube([[0.50, 0.20, 0.05], [0.68, 0.20, 0.22], [0.76, 0.20, 0.27]], [0.02, 0.013, 0.012], 7, ZINC).turned([0.755, 0.20, 0.265], [0.86, 0, 0.5], [[0, 0.012], [0.03, 0.034], [0.034, 0]], 10, ZINC).tube([[0.33, 0.20, 0.06], [0.27, 0.20, 0.16], [0.33, 0.20, 0.29], [0.46, 0.20, 0.29], [0.48, 0.20, 0.21]], 0.008, 6, ZINC);
    },
    /** Low stools of plastic, one in the other; one beside them. */
    stools(S) { const stool = (x, y, z) => { S.block([x, y, z + 0.27], [0.13, 0.13, 0.012], OWN, { r: 0.01 }); for (const i of [-1, 1]) for (const j of [-1, 1]) S.tube([[x + i * 0.115, y + j * 0.115, z + 0.265], [x + i * 0.145, y + j * 0.145, z]], [0.018, 0.014], 5, OWN); for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) S.block([x + i * 0.128, y + j * 0.128, z + 0.215], [i ? 0.006 : 0.12, i ? 0.12 : 0.006, 0.032], DEEP, { r: 0.004 }); }; for (let i = 0; i < 5; i++) stool(0, 0.19, i * 0.055); stool(0.42, 0.24, 0); },
    /** A folded chair against the wall. */
    chair(S) { for (const x of [-0.2, 0.2]) S.tube([[x, 0.30, 0], [x, 0.09, 0.86]], 0.011, 6, IRON).tube([[x * 0.88, 0.20, 0], [x * 0.88, 0.14, 0.62]], 0.010, 6, IRON); for (let i = 0; i < 4; i++) S.block([0, 0.135 - i * 0.017, 0.62 + i * 0.065], [0.19, 0.007, 0.024], WOOD, { r: 0.004 }); for (let i = 0; i < 6; i++) S.block([0, 0.262 - i * 0.012, 0.17 + i * 0.055], [0.175, 0.007, 0.021], WOOD, { r: 0.004 }); },
    /** An aluminium ladder. */
    ladder(S) { const P = (x, t) => [x, 0.74 - 0.68 * t, 2.75 * t]; for (const x of [-0.2, 0.2]) S.tube([P(x, 0), P(x, 1)], 0.022, 4, ZINC).tube([P(x, 0), P(x, 0.02)], 0.03, 5, BLACK); for (let i = 1; i < 10; i++) S.tube([P(-0.2, i / 10), P(0.2, i / 10)], 0.014, 5, ZINC, false); },
    /** A board before a shop, its two halves hinged. */
    board(S, k) {
        for (const s of [1, -1]) {
            const Y = (z) => 0.36 + s * (0.21 - 0.19 * z / 0.98), P = (x, z, d = 0) => [x, Y(z) + s * d, z];
            for (const x of [-0.27, 0.27]) S.tube([P(x, 0), P(x, 1.0)], 0.017, 4, WOOD);
            for (const z of [0.15, 0.97]) S.tube([P(-0.27, z), P(0.27, z)], 0.017, 4, WOOD);
            const f = (q, of) => S.flat(s > 0 ? q.reverse() : q, of);
            f([P(-0.255, 0.16, 0.004), P(0.255, 0.16, 0.004), P(0.255, 0.96, 0.004), P(-0.255, 0.96, 0.004)], SLATE);
            // (Chalk: a head line, prices nobody can read.)
            const stroke = (x, z, X, Z, t) => { const l = hypot(X - x, Z - z) || 1, u = (Z - z) / l * t, v = (X - x) / l * t, o = -s; S.flat([P(o * (x + u), z - v, 0.007), P(o * (X + u), Z - v, 0.007), P(o * (X - u), Z + v, 0.007), P(o * (x - u), z + v, 0.007)], CHALK); };
            const glyph = (x, z, h, q) => { const w = h * (0.45 + 0.25 * lots(q, 3)), t = h * 0.065, g = lots(q, 1); if (g < 0.8) stroke(x, z, x + 0.1 * h * (lots(q, 2) - 0.5), z + h * (g < 0.3 ? 1 : 0.62), t); if (g > 0.2) stroke(x + 0.05 * h, z + h * 0.55, x + w, z + h * (0.62 - 0.4 * lots(q, 4)), t); if (g > 0.45) stroke(x + w, z + h * 0.55, x + w * 0.9, z, t); if (lots(q, 5) < 0.4) stroke(x, z + 0.03 * h, x + w, z, t); return x + w + 0.22 * h; };
            for (let i = 0; i < 6; i++) { const h = i ? 0.034 : 0.075, z = 0.84 - i * 0.115 + (i ? 0 : 0.01); for (let x = i ? -0.21 : -0.18, e = i ? -0.02 + 0.12 * lots(i, k, 6) : 0.17, j = 0; x < e; j++) x = lots(i, j, k + 7) < 0.14 && j ? x + 0.4 * h : glyph(x, z + 0.004 * sin(j * 2), h, i * 100 + j + 17 * k); if (i) for (let x = 0.13, j = 0; j < 3; j++) x = glyph(x, z, h, i * 100 + 50 + j + 17 * k); }
            stroke(-0.12, 0.825, 0.13, 0.832, 0.003);
        }
    },
    /** A box of foam somebody grows something in. */
    foam(S) { S.block([0, 0.21, 0.13], [0.27, 0.17, 0.13], WHITE, { r: 0.012, open: false }).block([0, 0.21, 0.255], [0.235, 0.135, 0.008], stuff([62, 48, 38], 0), { r: 0 }); },
    /** Iron doors in the pavement, or a grating: a cellar under them. */
    cellar(S, k) {
        if (k % 2) { S.block([0, 0.52, 0.005], [0.75, 0.50, 0.012], IRON, { r: 0.004 }); for (const x of [-0.365, 0.365]) S.block([x, 0.52, 0.019], [0.355, 0.47, 0.006], stuff([92, 95, 97], CHROME), { r: 0.003 }).block([x * 0.35, 0.30, 0.028], [0.05, 0.012, 0.006], IRON, { r: 0.003 }); } else { grate(S, 0, 0.34, 0.55, 0.27, 17); }
    },
    /** The front of a machine that sells drinks: its door, the ledge under the bottles, the flap they fall behind, a slot and buttons. (What shines in it: the town shader's own face, geo/town.js vend.) */
    vend(S) {
        const M = OWN;
        S.block([0, 0, 0.98], [0.50, 0.36, 0.86], M, { r: 0.018 }).block([0, 0, 0.07], [0.46, 0.33, 0.06], IRON, { r: 0.01 }).block([0, 0, 1.855], [0.49, 0.35, 0.018], DEEP, { r: 0.01 });
        for (const x of [-0.48, 0.48]) S.block([x, 0.375, 1.0], [0.02, 0.018, 0.80], M, { r: 0.008 });
        for (const z of [0.19, 1.785]) S.block([0, 0.375, z], [0.50, 0.018, 0.022], M, { r: 0.008 });
        S.block([0, 0.385, 0.80], [0.46, 0.022, 0.018], ZINC, { r: 0.006 }).block([-0.08, 0.378, 0.40], [0.29, 0.014, 0.115], IRON, { r: 0.010 }).block([-0.08, 0.394, 0.42], [0.255, 0.006, 0.075], BLACK, { r: 0.004 }).block([-0.08, 0.402, 0.355], [0.10, 0.006, 0.010], ZINC, { r: 0.003 });
        S.block([0.335, 0.378, 0.58], [0.085, 0.014, 0.15], ZINC, { r: 0.006 }).block([0.335, 0.394, 0.64], [0.045, 0.004, 0.028], VOID, { r: 0.002 }).block([0.335, 0.394, 0.56], [0.028, 0.004, 0.006], VOID, { r: 0.001 }).block([0.335, 0.394, 0.50], [0.035, 0.006, 0.022], IRON, { r: 0.004 });
        for (let i = 0; i < 3; i++) for (let j = 0; j < 8; j++) S.block([-0.385 + j * 0.102, 0.376, 0.93 + i * 0.293], [0.020, 0.006, 0.008], j * 7 % 5 ? WHITE : RED, { r: 0.002 });
    },
    // ---- in the street ----
    /** An open umbrella, its stick along x from the top on: cloth drawn tight between eight ribs, their stays, a crooked handle. */
    umbrella(S) {
        const R = 0.54, D = 0.24, cloth = stuff([255, 255, 255], 14, 1), at = (q, a, d = 0) => { const f = (a / TAU * 8) % 1, sag = sin(f * PI) ** 2 * q * q, r = R * q * (1 - 0.085 * sag), x = D * (1 - cos(q * 1.22)) / (1 - cos(1.22)) + d - 0.012 * sin(f * PI) ** 2 * q; return [x, cos(a) * r, sin(a) * r]; };
        S.grid([0, 0.2, 0.42, 0.64, 0.84, 1].map((q) => Array.from({ length: 40 }, (_, i) => at(q, -i * TAU / 40))), { of: cloth, wrap: true });
        for (let i = 0; i < 8; i++) { const a = i * TAU / 8, rib = (q, d) => at(q, a, d); S.tube([rib(0.04, 0.012), rib(0.35, 0.010), rib(0.7, 0.008), rib(1.0, 0.004)], 0.0032, 4, ZINC).tube([[0.33, cos(a) * 0.012, sin(a) * 0.012], rib(0.50, 0.012)], 0.0028, 3, ZINC, false).tube([rib(0.985, 0.0), rib(1.03, 0.006)], 0.005, 5, IRON); }
        const crook = [0, 1, 2, 3, 4, 5, 6].map((i) => { const a = i / 6 * PI * 1.05; return [0.80 + sin(a) * 0.048, 0, -0.048 + cos(a) * 0.048]; });
        S.tube([[-0.055, 0, 0], [0.70, 0, 0]], 0.0055, 7, ZINC).turned([-0.06, 0, 0], [1, 0, 0], [[-0.02, 0.0015], [0.0, 0.004], [0.05, 0.008], [0.062, 0.02], [0.066, 0.02]], 10, IRON).turned([0.31, 0, 0], [1, 0, 0], [[0, 0.007], [0.0, 0.014], [0.03, 0.014], [0.034, 0.008], [0.07, 0.008]], 8, IRON).tube([[0.68, 0, 0], ...crook], 0.010, 8, stuff([96, 62, 42], RUBBER));
    },
    /** A bench: slats on two feet of cast iron, arms at its ends; one sits looking along y. */
    bench(S) {
        for (const x of [-0.72, 0.72]) S.tube([[x, 0.24, 0], [x, 0.21, 0.20], [x, 0.20, 0.40], [x, 0.05, 0.415], [x, -0.17, 0.40], [x, -0.24, 0.62], [x, -0.29, 0.86]], [0.026, 0.020, 0.022, 0.022, 0.022, 0.018, 0.016], 8, IRON).tube([[x, -0.27, 0], [x, -0.22, 0.20], [x, -0.17, 0.40]], [0.026, 0.020, 0.020], 8, IRON).tube([[x, 0.215, 0.22], [x, 0.0, 0.17], [x, -0.215, 0.22]], 0.013, 6, IRON).tube([[x, 0.20, 0.40], [x, 0.23, 0.56], [x, 0.18, 0.64], [x, 0.0, 0.645], [x, -0.24, 0.63]], 0.016, 8, IRON);
        for (let i = 0; i < 5; i++) S.block([0, 0.185 - i * 0.088, 0.432 - 0.006 * i * i * 0.4], [0.86, 0.036, 0.016], PLANK, { r: 0.007 });
        for (let i = 0; i < 4; i++) S.block([0, -0.203 - i * 0.026, 0.545 + i * 0.098], [0.86, 0.014, 0.038], PLANK, { r: 0.007, roll: 0.26 });
    },
    /** A litter bin: a drum of slats about its liner, a hood over it, on a foot. */
    bin(S) {
        S.turned([0, 0, 0], [0, 0, 1], [[0, 0.16], [0.03, 0.155], [0.05, 0.05], [0.14, 0.05]], 16, IRON, { sharp: [1] }).turned([0, 0, 0.14], [0, 0, 1], [[0, 0], [0, 0.185], [0.62, 0.195], [0.62, 0.17], [0.10, 0.16]], 18, [BLACK, BLACK, ZINC, VOID], { sharp: [1, 2, 3] });
        for (let i = 0; i < 16; i++) { const a = i * TAU / 16; S.block([cos(a) * 0.205, sin(a) * 0.205, 0.45], [0.010, 0.031, 0.29], OWN, { r: 0.005, yaw: a }); }
        for (const z of [0.17, 0.72]) S.turned([0, 0, z], [0, 0, 1], [[0, 0.205], [0, 0.224], [0.022, 0.224], [0.022, 0.205]], 18, ZINC, { sharp: [1, 2] });
        for (const s of [-1, 1]) S.tube([[s * 0.19, 0, 0.74], [s * 0.19, 0, 0.93]], 0.010, 6, ZINC);
        S.turned([0, 0, 0.93], [0, 0, 1], [[0, 0.225], [0.012, 0.228], [0.045, 0.19], [0.075, 0.10], [0.085, 0]], 18, OWN, { sharp: [1] });
    },
    /** The hydrant of an American kerb. */
    hydrant(S) {
        S.turned([0, 0, 0], [0, 0, 1], [[-0.05, 0.16], [0.035, 0.16], [0.045, 0.15], [0.05, 0.105], [0.40, 0.098], [0.44, 0.115], [0.47, 0.135], [0.505, 0.135], [0.515, 0.12], [0.58, 0.105], [0.635, 0.07], [0.655, 0.045], [0.665, 0.03], [0.705, 0.028], [0.705, 0]], 20, OWN, { sharp: [1, 3, 6, 7, 12, 13] });
        for (let i = 0; i < 6; i++) { const a = i * TAU / 6; S.turned([cos(a) * 0.132, sin(a) * 0.132, 0.035], [0, 0, 1], [[0, 0.016], [0.02, 0.015], [0.021, 0]], 6, DEEP); }
        for (const [x, y, r] of [[1, 0, 0.055], [-1, 0, 0.055], [0, 1, 0.075]]) S.turned([x * 0.07, y * 0.07, 0.36], [x, y, 0], [[0, r], [0.055, r], [0.06, r * 1.16], [0.095, r * 1.16], [0.10, r * 0.9], [0.105, r * 0.35], [0.135, r * 0.33], [0.135, 0]], 14, DEEP, { sharp: [1, 2, 3, 6] });
        S.tube([[0.12, 0.05, 0.36], [0.13, 0.09, 0.28], [0.06, 0.15, 0.25], [0.02, 0.16, 0.30]], 0.005, 4, ZINC, false);
    },
    gully(S) { grate(S, 0, 0, 0.25, 0.17, 8); },
    /** A cone with its bands. */
    cone(S) { const O = stuff([206, 84, 36], RUBBER); S.block([0, 0, 0.018], [0.185, 0.185, 0.018], O, { r: 0.012 }).turned([0, 0, 0.034], [0, 0, 1], [[0, 0.135], [0.03, 0.125], [0.20, 0.098], [0.32, 0.079], [0.43, 0.062], [0.52, 0.047], [0.64, 0.028], [0.66, 0.026], [0.66, 0.018]], 18, [O, O, WHITE, O, WHITE, O, O, O], { sharp: [7] }); },
    /** A plank in red and white across two feet. */
    barrier(S) { for (const x of [-0.62, 0.62]) S.tube([[x, 0.24, 0.02], [x, 0, 0.98]], 0.02, 5, GREY).tube([[x, -0.24, 0.02], [x, 0, 0.98]], 0.02, 5, GREY).tube([[x, 0.17, 0.32], [x, -0.17, 0.32]], 0.014, 5, GREY); for (let i = 0; i < 8; i++) for (const z of [0.86, 0.56]) { const a = -0.78 + i * 0.195; for (const s of [1, -1]) S.flat((s > 0 ? [[a, 0], [a + 0.195, 0], [a + 0.195, 1], [a, 1]] : [[a, 0], [a, 1], [a + 0.195, 1], [a + 0.195, 0]]).map(([x, t]) => [x, -s * 0.018, z + 0.15 * t]), i % 2 ? WHITE : RED); } for (const z of [0.86, 0.56]) S.block([0, 0, z + 0.075], [0.78, 0.012, 0.078], GREY, { r: 0.003 }); },
};
/** An iron grate level with the ground: bars over the dark. */
function grate(S, x, y, w, d, n) {
    S.flat([[x - w, y - d, 0.006], [x + w, y - d, 0.006], [x + w, y + d, 0.006], [x - w, y + d, 0.006]], VOID);
    for (const s of [-1, 1]) S.block([x, y + s * d, 0.004], [w + 0.02, 0.018, 0.012], IRON, { r: 0.003 }).block([x + s * w, y, 0.004], [0.018, d, 0.012], IRON, { r: 0.003 });
    for (let i = 0; i < n; i++) S.block([x - w + (i + 1) * 2 * w / (n + 1), y, 0.002], [0.011, d, 0.012], IRON, { r: 0.003 });
}
function crate(S, [x, y, z], yaw) {
    const from = S.parts.length, w = 0.205, d = 0.15, h = 0.245;
    // Posts at the corners, rims, and slats with a hold in the short sides.
    for (const i of [-1, 1]) for (const j of [-1, 1]) S.block([i * (w - 0.012), j * (d - 0.012), h / 2], [0.016, 0.016, h / 2], OWN, { r: 0 });
    for (const j of [-1, 1]) { S.block([0, j * d, h - 0.022], [w, 0.006, 0.022], OWN, { r: 0.004 }).block([0, j * d, 0.075], [w, 0.005, 0.06], OWN, { r: 0 }).block([0, j * d, 0.163], [w, 0.0025, 0.012], DEEP, { r: 0 }); S.block([j * w, 0, h - 0.016], [0.006, d, 0.016], OWN, { r: 0.004 }).block([j * w, 0, 0.08], [0.005, d, 0.066], OWN, { r: 0 }); }
    S.block([0, 0, 0.012], [w - 0.01, d - 0.01, 0.006], DEEP, { r: 0 });
    S.move(from, [x, y, z], yaw);
}

const made = new Map();
/** One of them, `k` its variant, worked out once. */
export function thingOf(name, k = 0) { const key = `${name} ${k}`; let v = made.get(key); if (!v) { const S = new Shape(); MAKE[name](S, k); made.set(key, v = Object.assign(S.bake(), { name })); } return v; }
export const THINGS = Object.keys(MAKE);

/** What hangs on the walls of a region and what stands at their foot, as often as it is met. (`*`: what is there everywhere.) */
const ON = {
    '*': 'meter gas lamp letters', japan: 'meter bottles meter pipes bottles junction', korea: 'meter gas pipes junction', china: 'pipes junction meter pipes', seasia: 'junction pipes meter junction', southasia: 'junction meter junction pipes', mediterranean: 'gas meter junction lamp gas', aegean: 'meter pipes lamp', france: 'gas meter lamp letters', britain: 'meter gas lamp', north: 'meter lamp letters gas', alps: 'letters lamp meter', america: 'meter gas meter lamp', latin: 'meter junction bottles', oceania: 'meter gas lamp', maghreb: 'meter junction pipes',
};
const AT = {
    '*': 'wheelie crates card bags broom', japan: 'crates bucket broom foam card crates', korea: 'crates bags foam bucket card', china: 'foam bucket crates broom stools card', seasia: 'stools bucket foam crates broom bags', southasia: 'crates bucket bags broom card', mediterranean: 'crates bags broom chair card bucket', aegean: 'chair bucket broom crates', france: 'wheelie crates chair card cellar', britain: 'wheelie wheelie bags crates cellar', north: 'wheelie wheelie crates card ladder', alps: 'wheelie broom crates ladder', america: 'bags wheelie card bags cellar crates', latin: 'crates bucket bags broom chair', oceania: 'wheelie wheelie card crates', maghreb: 'crates bucket broom bags chair',
};
const PLASTIC = rgb('8d3a30 35537a b08d3e 3f6b52 6d7174 7a5638'), BIN = rgb('3d5040 45484c 5a4a3c 46566a 3a3d40'), TUB = rgb('8f3b34 3b5f88 4c7a62 a98a3c 8a8d8c'), POST = rgb('8a8f90 6b6f70 7a3c34 4a5a4e b4b2a8'), BAG = rgb('1c1d20 1c1d20 26282c d6d8d4 4a5a70');
const TINT = { crates: PLASTIC, wheelie: BIN, bucket: TUB, stools: rgb('9a3a34 3c5f96 9a3a34 b0b4b0'), letters: POST, bags: BAG };

/**
 * What is on one wall and at its foot (town.js relief): `at` (a, o): a metres along it, o out of it; (ux, uy) along, (nx, ny) out of it. `busy` (x, y, r): does something stand there? `shut` (x, y): is that inside another house?
 * @param {object} m the solid mesh @returns {boolean} whether the down-pipe has its shoe
 */
export function footOf(m, b, st, { at, L, d, i, kind, F, S, ux, uy, nx, ny, ground, plan, land, busy, pots, potted, far, shut }) {
    if (kind === FACE.tower || b.great || L < 2.2) return false;
    const own = (k) => hash(b.seed * 653 + 17 * i, k), bays = F[0] & 127, bw = bays ? L / bays : 1.5, n = bays || floor(L / 1.5), shop = F[2] & BIT.shop, low = b.low, name = st.name, worn = (b.wear ?? 1) / 3, F3 = [ny, -nx, 0], L3 = [nx, ny, 0], U3 = [0, 0, 1], turn = F3[0] * ux + F3[1] * uy;
    const put = (what, k, a, z, paint, par = 0) => { const [x, y] = at(a, 0); m.at(x, y, 1.4); m.set(thingOf(what, k), [x, y, z], F3, L3, U3, paint, par); };
    let shod = false;
    // The down-pipe's own end (relief draws the pipe).
    if (d < 60 && S.H > 3.5 && hash(b.seed * 311 + i, 1) < 0.5 && d < far * 0.8) { const [x, y] = at(0.22, 0.2), z = ground(x, y); if (Math.abs(z - low) < 0.7 && !(plan.way(x, y) > 1) && (shod = true)) put('shoe', 0, 0.22, z, hash(b.seed * 311 + i, 2) < 0.5 ? b.rgb.map((c) => c * 0.85) : [120, 122, 122]); }
    /** The clear stretch of wall about the line between two bays, folded shutters left out: [where, how much]. */
    const between = (k) => { const side = (a) => { if (!bays || a < 0 || a >= bays) return 9; const w = opening(b, kind, a, 0, bw, S.g * S.fh, F[2], bays), door = kind === FACE.house && F[2] & BIT.painted && a === floor(bays / 2); return door ? bw / 2 - 1.0 : shop ? 0.10 : w ? bw / 2 - w[0] - (kind === FACE.classic && F[3] & 8 ? 0.62 : 0.16) : bw / 2; }; const l = min(side(k - 1), k * bw), r = min(side(k), L - k * bw); return [k * bw + (r - l) / 2, (l + r) / 2]; };
    const on = `${ON[name] ?? ON['*']} ${ON['*']}`.split(' '), foot = (AT[name] ?? AT['*']).split(' ');
    let left = d < far * 0.5 ? 11 : 6, last = -9;
    for (let k = 0; k <= n && left > 0; k++) {
        const [a, room] = between(k), lot = own(10 + k), [x, y] = at(a, 0.3), wide = { bottles: 0.46, junction: 0.3, letters: 0.55, meter: 0.2, gas: 0.2, pipes: 0.14, lamp: 0.1 };
        if (a < 0.35 || a > L - 0.35 || shut(...at(a, 0.3))) continue;      // (or it would hang in the house next door)
        const z = ground(x, y), steep = Math.abs(ground(...at(a - 0.4, 0.3)) - ground(...at(a + 0.4, 0.3)));
        // On the wall, where there is a hand's breadth of it.
        if (lot < 0.32 + 0.30 * worn && !shop) {
            const asked = pick(on, own(60 + k)), what = asked === 'junction' && (a + 2.25 > L || shut(...at(a + 2.1, 0.3))) ? 'meter' : asked;      // (its cables need the wall to go on)
            if (room > wide[what] && !(what === 'bottles' && (busy(x, y, 0.45) || plan.way(x, y) > 1 || land.off(x, y) < 2.4 || steep > 0.1)) && !(what === 'letters' && kind !== FACE.flats && kind !== FACE.classic) && !(/pipes|junction/.test(what) && S.H < 3.6)) { put(what, 0, a, z, pick(POST, own(110 + k))); left--; if (what === 'bottles') continue; }
        }
        // … and at its foot, a little apart from one another.
        if (potted || a - last < 1.5 || own(160 + k) > (shop ? 0.14 : 0.22) + 0.26 * worn + (st.quarter === 'old' || st.quarter === 'row' ? 0.08 : 0)) continue;
        const what = pick(foot, own(210 + k)), v = floor(4 * own(260 + k)), need = { wheelie: 0.36, broom: 0.35, chair: 0.28, cellar: 0.7, ladder: 0.3 }[what] ?? 0.5;
        if ((bays && !shop && kind !== FACE.classic && room < need) || a < need || a > L - need - 0.3 || land.off(x, y) < 2.4 + need || plan.way(...at(a, 0.6)) > 1 || steep > 0.12 || (what === 'cellar' ? z > low + 0.35 : busy(x, y, need)) || (what === 'ladder' && S.H < 3.4)) continue;
        last = a; left--;
        const tint = pick(TINT[what] ?? POST, own(310 + k)), many = what === 'wheelie' ? 1 + floor(2.6 * own(360 + k)) : 1;
        for (let j = 0; j < many && a + j * 0.64 < L - 0.4; j++) put(what, v, a + j * 0.64 * turn * turn, z, j ? pick(BIN, own(400 + k + j)) : tint, floor(3 * own(450 + k)));
        if (what === 'foam') for (const s of [-0.12, 0.10]) { const [X, Y] = at(a + s, 0.21); pots.push(X, Y, z + 0.24, 0.24 + 0.16 * own(500 + k), own(510 + k + s)); }
    }
    // Before a shop its board, at the pavement's inner edge.
    if (shop && d < far && own(5) < 0.22 && b.wares && !b.sale) { const a = 0.8 + (L - 1.6) * own(6), [x, y] = at(a, 0.62), z = ground(x, y); if (L > 2.6 && land.off(x, y) > 3 && !busy(x, y, 0.5) && !(plan.way(...at(a, 1.0)) > 1) && Math.abs(z - low) < 0.5) { m.at(x, y, 1); m.set(thingOf('board', floor(5 * own(7))), [x + nx * -0.1, y + ny * -0.1, z], [nx, ny, 0], [-ny, nx, 0], U3, [0, 0, 0]); } }
    return shod;
}

/**
 * At the kerb: a gully every so many metres, and here and there cones or a barrier somebody has forgotten. New places go to `parked` (x, y, radius).
 * @param {object} o buildTown's; `far`: how far (m) they are drawn
 */
export function kerbsideOf({ map, plan, ground, m, soil, clear, busy, parked, w = NOWHERE, far, kerbs }) {
    const BEYOND = 110;
    for (const way of map.ways) {
        if (way.rank < 2 || way.bridge || way.raw || /service|motorway|trunk|rail|track/.test(way.cls)) continue;
        const H = way.lot * 2 ** 31 | 0;
        for (const { from, half, line: [ax, ay, bx, by, l] } of way.segs) {
            if (hypot(ax + bx, ay + by) / 2 - l / 2 > BEYOND) continue;
            const u = (bx - ax) / l, v = (by - ay) / l;
            for (let i = Math.ceil((from - 9) / 21); 9 + i * 21 < from + l; i++) for (const side of [1, -1]) {
                const t = 9 + i * 21 + 5 * lots(i, H, 700 + side) - from;
                if (t < 0 || t > l) continue;
                if (between(plan, ax + u * t - v * side * (half + 0.4), ay + v * t + u * side * (half + 0.4), -v * side, u * side)) continue;
                const o = side * (half - 0.26), x = ax + u * t - v * o, y = ay + v * t + u * o, d = hypot(x, y);
                if (d < far && soil.town(x, y) > 0.35 && kerbs && !plan.height(x, y)) { m.at(x, y, 1); m.set(thingOf('gully'), [x, y, ground(x, y)], [u, v, 0], [-v, u, 0], [0, 0, 1], [0, 0, 0]); }
                if (lots(i, H, 710 + side) > 0.045 || soil.town(x, y) < 0.5) continue;
                // Roadworks that have come to nothing: a barrier across a lid, cones about it.
                const O = side * (half + 0.95), X = ax + u * t - v * O, Y = ay + v * t + u * O;
                if (w.off(X, Y) < 7 || plan.height(X, Y) || plan.wet(X, Y) || !clear(X, Y, 1.2) || busy(X, Y, 1.0)) continue;
                parked.push(X, Y, 0.9);
                if (d > far * 1.6) continue;
                m.at(X, Y, 1.4);
                const z = (a, b) => ground(X + u * a - v * b, Y + v * a + u * b), set = (what, a, b, k) => { const c = cos(k), s = sin(k), f = [u * c - v * s, v * c + u * s, 0]; m.set(thingOf(what), [X + u * a - v * b, Y + v * a + u * b, z(a, b)], f, [-f[1], f[0], 0], [0, 0, 1], [0, 0, 0], 3); };
                if (lots(i, H, 712 + side) < 0.55) set('barrier', 0, 0, 0.2 * (lots(i, H, 714) - 0.5) + (lots(i, H, 716) < 0.5 ? PI / 2 : 0));
                for (const [a, b] of [[-0.75, 0.25], [0.7, -0.3], [0.1, 0.62]].slice(0, 1 + floor(3 * lots(i, H, 718 + side)))) set('cone', a, b, a * 9);
            }
        }
    }
}
