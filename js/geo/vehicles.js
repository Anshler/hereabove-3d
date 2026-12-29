/**
 * What stands parked in the street, made in code: cars, vans, a kei box car, pickups, scooters and motorcycles, as nobody in particular makes them, without a brand. Each kind
 * is worked out once, at four distances (0 beside one: panels with their gaps, lamps with glass before a hollow; 1 close: still glass and seats behind it; 2 middle; 3 far), and set down as often as it is
 * met (geo/parking.js says where).
 *
 * A car's skin is one grid: rings round the car from the floor up its sides, in over bonnet and boot to the foot of the windows and up to the roof. Everything else is stamped into it:
 * windows, wheel arches, lamps, grilles, the gaps round the doors (geo/solids.js cut).
 *
 * x forward, y left, z up from the ground, metres. Pure.
 * @module geo/vehicles
 */
import { Shape, curve, hull, ringOf, rounded, shrunk, stuff } from './solids.js';

const { min, max, abs, sin, cos, hypot, PI } = Math, TAU = 2 * PI, clamp = (x, a, b) => min(b, max(a, x)), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** The town shader's numbers for them (geo/town.js MAT). */
export const COAT = 18, RUBBER = 19, CHROME = 20, GLASS = 21, LENS = 22, CABIN = 23;
const PAINT = stuff([255, 255, 255], COAT, 1), GAP = stuff([9, 9, 10], RUBBER), BLACK = stuff([30, 31, 33], RUBBER), SATIN = stuff([44, 45, 47], RUBBER), TYRE = stuff([27, 27, 28], RUBBER), STEEL = stuff([150, 152, 155], CHROME), BRIGHT = stuff([196, 198, 202], CHROME), DIM = stuff([92, 94, 98], CHROME);
const PANE = stuff([26, 32, 32], GLASS), CLEAR = stuff([225, 230, 232], GLASS), HOLLOW = stuff([120, 124, 130], CHROME), RED = stuff([150, 16, 14], LENS), AMBER = stuff([214, 110, 26], LENS), WHITE = stuff([222, 226, 228], LENS), PLATE = stuff([214, 214, 206], RUBBER), CLOTH = stuff([58, 58, 62], CABIN), CLOTH2 = stuff([74, 73, 74], CABIN), DASH = stuff([46, 47, 50], CABIN);

// ---- wheels ---------------------------------------------------------------------------------------

/** A wheel about its own middle, its outside toward +y. `R`, `w`: radius and width; `rim`: its style. */
function wheel(R, w, rim, lod) {
    const S = new Shape(), n = [28, 18, 12, 8][lod], r = R * (rim === 'van' ? 0.62 : 0.68), h = w / 2, at = [0, 0, 0], out = [0, 1, 0];
    if (lod === 3) return S.turned(at, out, [[-h, R * 0.7], [-h, R], [h, R], [h, R * 0.62], [h * 0.7, 0]], n, [TYRE, TYRE, TYRE, DIM], { sharp: [1, 2, 3] }).bake();
    if (lod > 0) {
        S.turned(at, out, [[-h, r], [-h * 0.8, R], [h * 0.8, R], [h, R * 0.92], [h * 0.92, r]], n, TYRE, { sharp: [1, 2] }).turned(at, out, [[h * 0.92, r], [h * 0.55, r * 0.86], [h * 0.75, r * 0.3], [h * 0.8, 0]], n, [STEEL, rim === 'steel' ? STEEL : lod > 1 ? DIM : GAP, STEEL], { sharp: [1] });
        const k = rim === 'ten' ? 10 : 5;
        if (lod === 1 && rim !== 'steel' && rim !== 'van') for (let i = 0; i < k; i++) { const a = i * TAU / k, P = (q, d, y) => [cos(a) * q * r - sin(a) * d * r, y, sin(a) * q * r + cos(a) * d * r], w0 = k > 5 ? 0.09 : 0.16; S.flat([P(0.2, w0, h * 0.84), P(0.93, w0 * 0.95, h * 0.80), P(0.93, -w0 * 0.95, h * 0.80), P(0.2, -w0, h * 0.84)], STEEL); }
        return S.bake();
    }
    // Tread with two grooves, round shoulders, a swelling side wall with a rib where it meets the rim.
    S.turned(at, out, [[-h * 0.90, r * 0.96], [-h, R * 0.84], [-h * 0.92, R * 0.955], [-h * 0.72, R * 0.995], [-h * 0.36, R], [-h * 0.33, R - 0.008], [-h * 0.25, R - 0.008], [-h * 0.22, R], [h * 0.22, R], [h * 0.25, R - 0.008], [h * 0.33, R - 0.008], [h * 0.36, R], [h * 0.72, R * 0.995], [h * 0.92, R * 0.955], [h * 1.0, R * 0.87], [h * 1.0, R * 0.80], [h * 0.95, r * 1.04], [h * 0.88, r]], n, TYRE, { sharp: [4, 5, 6, 7, 8, 9, 10, 11] });
    S.turned(at, out, [[h * 0.88, r * 1.005], [h * 0.97, r * 0.985], [h * 0.93, r * 0.94], [h * 0.35, r * 0.90], [-h * 0.5, r * 0.88]], n, STEEL, { sharp: [1, 2] });
    // Behind it the drum or the disc of the brake.
    S.turned(at, out, [[-h * 0.3, r * 0.9], [-h * 0.28, r * 0.72]], 18, GAP).turned(at, out, [[-h * 0.1, r * 0.74], [h * 0.02, r * 0.72], [h * 0.02, r * 0.4], [h * 0.12, r * 0.36], [h * 0.12, 0]], 20, [DIM, DIM, DIM, DIM], { sharp: [1, 2, 3] });
    const face = h * 0.78;
    if (rim === 'steel' || rim === 'van') {                  // a pressed steel wheel with its cap, holes round it
        S.turned(at, out, [[h * 0.45, r * 0.93], [face * 0.72, r * 0.80], [face, r * 0.58], [face * 0.92, r * 0.42], [face * 1.12, r * 0.30], [face * 1.18, 0]], n, rim === 'van' ? DIM : STEEL, { sharp: [3] });
        for (let i = 0; i < (rim === 'van' ? 8 : 12); i++) { const a = i * TAU / (rim === 'van' ? 8 : 12), q = r * 0.76; S.block([cos(a) * q, face * 0.80, sin(a) * q], [r * 0.07, 0.006, r * 0.045], GAP, { r: 0.004, lean: -a }); }
        if (rim === 'van') for (let i = 0; i < 5; i++) { const a = i * TAU / 5; S.turned([cos(a) * r * 0.2, face * 1.12, sin(a) * r * 0.2], out, [[0, 0.012], [0.02, 0.011], [0.022, 0]], 6, STEEL); }
        return S.bake();
    }
    const spokes = rim === 'ten' ? 10 : 5;
    for (let i = 0; i < spokes; i++) for (const s of rim === 'ten' ? [0] : [-1, 1]) {
        // Each from the hub out to the rim, tapering, its face a little hollow toward the middle.
        const a0 = i * TAU / spokes, off = s * 0.16, wide = rim === 'ten' ? 0.085 : 0.075, P = (q, d, y) => { const a = a0 + (rim === 'ten' ? 0 : off * (0.55 + 0.45 * q)); return [cos(a) * q * r - sin(a) * d * r, y, sin(a) * q * r + cos(a) * d * r]; };
        const rows = [0.16, 0.42, 0.72, 0.965].map((q, k) => { const y = [face * 1.02, face * 0.90, face * 0.86, face * 0.98][k], e = wide * [1.25, 1.0, 0.95, 1.35][k]; return [P(q, -e, y - 0.030), P(q, -e * 0.82, y), P(q, e * 0.82, y), P(q, e, y - 0.030)]; });
        S.grid(rows.map((v) => [v[0], v[1], v[1], v[2], v[2], v[3]]), { of: STEEL, flip: true });
    }
    S.turned(at, out, [[h * 0.1, r * 0.24], [face * 0.98, r * 0.23], [face * 1.05, r * 0.19], [face * 1.02, r * 0.10], [face * 1.10, r * 0.095], [face * 1.12, 0]], 18, [STEEL, STEEL, STEEL, SATIN, SATIN], { sharp: [1, 3] });
    for (let i = 0; i < 5; i++) { const a = (i + 0.5) * TAU / 5; S.turned([cos(a) * r * 0.155, face * 1.02, sin(a) * r * 0.155], out, [[-0.01, 0.011], [0.004, 0.010], [0.005, 0]], 6, DIM); }
    return S.bake();
}

// ---- cars -----------------------------------------------------------------------------------------

/** How fine the skin's grid is at each distance: points round the front, a side, the back; rows up the side, over the bonnet, up the windows, over the roof. */
const FINE = [
    { f: 9, s: 22, r: 8, low: [0, 0.05, 0.16, 0.30, 0.44, 0.56, 0.645, 0.665, 0.78, 0.88, 0.945, 0.985, 1], deck: [0.03, 0.10, 0.24, 0.44, 0.66, 0.86, 1], house: [0.12, 0.42, 0.74, 0.94, 1], roof: [0.05, 0.14, 0.32, 0.6, 1] },
    { f: 6, s: 13, r: 5, low: [0, 0.10, 0.32, 0.645, 0.665, 0.86, 0.96, 1], deck: [0.06, 0.3, 0.65, 1], house: [0.5, 0.94, 1], roof: [0.14, 0.5, 1] },
    { f: 4, s: 9, r: 4, low: [0, 0.16, 0.44, 0.66, 0.90, 1], deck: [0.12, 0.5, 1], house: [0.5, 1], roof: [0.15, 1] },
    { f: 2, s: 3, r: 2, low: [0, 0.6, 1], deck: [1], house: [1], roof: [1] },
];
/**
 * The kinds. `l`, `w`: length, width; `sill`: its lower edge; `axle`: front, back; `R`, `tw`: the wheels; `belt`: the line under the windows, front to back, as [x, z] from the back; `nose`, `tail`: how deep the
 * corners run round and how square; `g0`, `g1`: foot and top of the windows: front, back, half width, depth of the front's bow, of the back's; `roof`: its height along the middle; `arch`: how much its edges fall; `panes`: the side
 * windows, as from where to where; `doors`: their gaps; `face`: its lamps and grille; `bay`: a pickup's.
 */
const KINDS = {
    hatch: { l: 4.02, w: 1.74, sill: 0.20, axle: [1.23, -1.31], R: 0.305, tw: 0.195, rim: 'five', crown: 0.055, belt: [[-2.0, 0.98], [-1.5, 1.00], [-0.4, 0.955], [0.8, 0.905], [1.3, 0.845], [1.75, 0.755], [2.0, 0.665]], nose: [0.60, 2.7], tail: [0.34, 3.2],
        g0: [1.04, -1.90, 0.785, 0.24, 0.26], g1: [0.24, -1.52, 0.590, 0.17, 0.18], roof: [[-1.6, 1.40], [-1.1, 1.455], [-0.4, 1.475], [0.05, 1.455], [0.3, 1.405]], arch: 0.055, panes: [[-0.32, 1.0], [-1.18, -0.38]], doors: [0.82, -0.35, -1.20], back: 'hatch', seats: [0.18, -0.72] },
    saloon: { l: 4.66, w: 1.82, sill: 0.20, axle: [1.44, -1.38], R: 0.325, tw: 0.215, rim: 'ten', crown: 0.055, belt: [[-2.33, 0.90], [-2.1, 0.955], [-1.5, 0.965], [-0.4, 0.94], [0.8, 0.895], [1.4, 0.845], [2.0, 0.755], [2.32, 0.65]], nose: [0.66, 2.7], tail: [0.50, 2.9],
        g0: [1.12, -1.72, 0.81, 0.25, 0.28], g1: [0.24, -1.02, 0.580, 0.18, 0.18], roof: [[-1.2, 1.385], [-0.7, 1.435], [-0.2, 1.445], [0.1, 1.425], [0.35, 1.37]], arch: 0.055, panes: [[-0.30, 1.1], [-1.10, -0.36], [-1.52, -1.16]], doors: [0.86, -0.33, -1.30], back: 'boot', seats: [0.18, -0.75] },
    suv: { l: 4.45, w: 1.85, sill: 0.29, axle: [1.33, -1.33], R: 0.355, tw: 0.225, rim: 'five', crown: 0.05, clad: 1, belt: [[-2.2, 1.05], [-1.5, 1.09], [-0.4, 1.06], [0.8, 1.02], [1.3, 0.985], [1.85, 0.90], [2.2, 0.80]], nose: [0.55, 3.0], tail: [0.34, 3.4],
        g0: [1.04, -2.08, 0.835, 0.24, 0.24], g1: [0.32, -1.80, 0.640, 0.18, 0.16], roof: [[-1.9, 1.575], [-1.2, 1.635], [-0.3, 1.655], [0.1, 1.635], [0.4, 1.58]], arch: 0.05, panes: [[-0.31, 1.0], [-1.15, -0.37], [-1.80, -1.23]], doors: [0.84, -0.34, -1.22], back: 'hatch', rails: 1, seats: [0.18, -0.74] },
    van: { l: 4.95, w: 1.93, sill: 0.24, axle: [1.55, -1.48], R: 0.325, tw: 0.215, rim: 'van', crown: 0.05, belt: [[-2.47, 1.10], [-1.5, 1.12], [0.4, 1.10], [1.3, 1.06], [1.75, 0.985], [2.2, 0.865], [2.46, 0.74]], nose: [0.55, 2.9], tail: [0.12, 5],
        g0: [1.88, -2.40, 0.885, 0.26, 0.12], g1: [1.04, -2.33, 0.775, 0.20, 0.12], roof: [[-2.35, 1.90], [-1.8, 1.945], [0.2, 1.95], [0.8, 1.925], [1.1, 1.87]], arch: 0.05, panes: [[0.50, 1.75]], doors: [1.50, 0.44, null], slide: [0.38, -0.75], back: 'doors', seats: [0.62], plain: 1 },
    kei: { l: 3.40, w: 1.475, sill: 0.20, axle: [1.24, -1.22], R: 0.275, tw: 0.155, rim: 'steel', crown: 0.035, belt: [[-1.68, 0.94], [-1.0, 0.95], [0.3, 0.935], [1.1, 0.915], [1.4, 0.88], [1.69, 0.79]], nose: [0.30, 3.2], tail: [0.12, 5],
        g0: [1.36, -1.64, 0.69, 0.16, 0.12], g1: [0.92, -1.60, 0.635, 0.13, 0.12], roof: [[-1.62, 1.745], [-1.2, 1.79], [0.1, 1.80], [0.7, 1.775], [1.0, 1.72]], arch: 0.035, panes: [[0.12, 1.22], [-0.78, 0.05], [-1.5, -0.86]], doors: [1.10, 0.08, -0.82], back: 'hatch', seats: [0.42, -0.55] },
    pickup: { l: 4.95, w: 1.80, sill: 0.33, axle: [1.55, -1.50], R: 0.36, tw: 0.225, rim: 'ten', crown: 0.05, clad: 1, belt: [[-2.47, 1.07], [-1.5, 1.075], [-0.4, 1.065], [0.9, 1.055], [1.5, 1.03], [2.1, 0.96], [2.45, 0.87]], nose: [0.45, 3.1], tail: [0.10, 6],
        g0: [1.20, -0.98, 0.81, 0.24, 0.10], g1: [0.50, -0.84, 0.655, 0.18, 0.10], roof: [[-0.86, 1.665], [-0.5, 1.72], [0.05, 1.735], [0.3, 1.715], [0.55, 1.66]], arch: 0.045, panes: [[0.03, 1.08], [-0.78, -0.03]], doors: [0.98, 0.0, -0.84], bay: [-2.36, -1.06, 0.72, 0.50], back: 'gate', seats: [0.42, -0.42] },
    // The little old one of the south.
    mini: { l: 3.52, w: 1.60, sill: 0.20, axle: [1.12, -1.17], R: 0.285, tw: 0.165, rim: 'steel', crown: 0.045, belt: [[-1.75, 0.955], [-1.2, 0.965], [-0.3, 0.945], [0.7, 0.90], [1.1, 0.845], [1.5, 0.755], [1.75, 0.655]], nose: [0.44, 2.6], tail: [0.24, 3.0],
        g0: [0.98, -1.68, 0.72, 0.22, 0.20], g1: [0.38, -1.46, 0.565, 0.16, 0.16], roof: [[-1.55, 1.425], [-1.0, 1.49], [-0.3, 1.505], [0.1, 1.485], [0.42, 1.43]], arch: 0.05, panes: [[-0.42, 0.86], [-1.36, -0.50]], doors: [0.76, -0.46, null], back: 'hatch', seats: [0.12, -0.72] },
};
export const CARS = Object.keys(KINDS);

/** Half an outline in plan from the front's middle to the back's: superelliptic ends `d` deep and `e` square, straight sides. */
function halfRing(f, r, w, d0, e0, d1, e1, q) {
    const N = 60, end = (x, d, e, s) => Array.from({ length: N + 1 }, (_, i) => { const a = i / N * PI / 2; return [x - s * d * (1 - cos(a) ** (2 / e)), w * sin(a) ** (2 / e)]; });
    const even = (pts, n) => {                               // n steps of one length
        const S = [0];
        for (let i = 1; i < pts.length; i++) S.push(S[i - 1] + hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
        return Array.from({ length: n }, (_, k) => { const t = S[S.length - 1] * k / n; let i = 1; while (S[i] < t) i++; const u = (t - S[i - 1]) / (S[i] - S[i - 1] || 1); return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * u, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * u]; });
    };
    const x0 = f - d0, x1 = r + d1;
    return [...even(end(f, d0, e0, 1), q.f), ...Array.from({ length: q.s }, (_, i) => [x0 + (x1 - x0) * i / q.s, w]), ...even(end(r, d1, e1, -1).reverse(), q.r), [r, 0]];
}

function carShape(name, lod) {
    const K = KINDS[name], S = new Shape(), q = FINE[lod], L = K.l / 2, W = K.w / 2, belt = curve(K.belt), roof = curve(K.roof), [nd, ne] = K.nose, [td, te] = K.tail, boxy = te > 4, near = lod === 0, close = lod < 2;
    /** The lower body's wall at v (0 its lower edge … 1 the belt): how far it stands in from the car's full width, length at the front and at the back. */
    const inset = curve([[0, 0.075], [0.05, 0.034], [0.16, 0.012], [0.44, 0], [0.645, -0.004], [0.665, 0.008], [0.78, 0.016], [0.88, 0.027], [0.945, 0.044], [0.985, 0.066], [1, 0.082]]);
    const front = curve([[0, 0.13], [0.05, 0.055], [0.16, 0.012], [0.40, 0], [0.56, 0.018], [0.665, 0.040], [0.88, 0.085], [0.945, 0.115], [0.985, 0.155], [1, 0.19]]), back = curve(boxy ? [[0, 0.09], [0.06, 0.02], [0.16, 0], [0.40, 0], [0.46, 0.028], [1, 0.04]] : [[0, 0.12], [0.05, 0.045], [0.16, 0.008], [0.42, 0], [0.56, 0.022], [0.665, 0.040], [0.88, 0.062], [0.945, 0.075], [1, 0.105]]);
    const slim = (x) => 1 - 0.035 * (abs(x) / L) ** 3, ringAt = (f, r, w, d0, e0, d1, e1) => halfRing(f, r, w, d0, e0, d1, e1, q).map(([x, y]) => [x, y * slim(x)]);
    const lowRing = (v) => ringAt(L - front(v), -L + back(v), W - inset(v), nd, ne, td, te).map(([x, y]) => [x, y, K.sill + (belt(x) - K.sill) * v]);
    const edge = lowRing(1), [gf, gr, gw, gn, gt] = K.g0, [tf, tr, tw, tn, tt] = K.g1;
    const roofZ = (x, y) => roof(x) - K.arch * (abs(y) / tw) ** 2.3;
    const foot = ringAt(gf, gr, gw, gn, 3.8, gt, 4), head = ringAt(tf, tr, tw, tn, 4, tt, 4).map(([x, y]) => [x, y, roofZ(x, y)]);
    const over = (t) => edge.map(([x, y, z], i) => { const X = x + (foot[i][0] - x) * t, Y = y + (foot[i][1] - y) * t, k = Y / max(W * slim(X) - 0.08, 0.1); return [X, Y, t ? belt(X) + (K.crown + 0.012) * max(1 - k * k, 0) * smooth(0, 0.34, t) + 0.012 * smooth(0, 0.08, t) : z]; });
    const sole = over(1), rows = [], zones = [], put = (half, zone) => {
        // Both halves, each corner with its way along the outline from the front's middle and from the back's.
        const a = [0];
        for (let i = 1; i < half.length; i++) a.push(a[i - 1] + hypot(half[i][0] - half[i - 1][0], half[i][1] - half[i - 1][1]));
        const all = a[a.length - 1], l = half.map(([x, y, z], i) => [x, y, z, a[i], all - a[i]]);
        rows.push([...l, ...l.slice(1, -1).reverse().map(([x, y, z, s, b]) => [x, -y, z, -s, -b])]);
        zones.push(zone);
    };
    const flat = lowRing(0);
    put(flat.map(([x, y]) => [x * 0.6, 0, K.sill]), 'floor');
    put(flat, 'floor');
    if (near) put(flat, 'low');
    for (const v of q.low.slice(1)) { zones[zones.length - 1] = zones.length > 1 ? 'low' : 'floor'; put(lowRing(v), 'low'); }
    for (const t of q.deck) { zones[zones.length - 1] = 'deck'; put(over(t), 'deck'); }
    for (const s of q.house) { zones[zones.length - 1] = 'house'; put(sole.map(([x, y, z], i) => { const b = 0.022 * 4 * s * (1 - s), [X, Y, Z] = head[i], l = hypot(foot[i][0] * 0.2, foot[i][1]) || 1; return [x + (X - x) * s + b * (i < q.f ? 1.4 : 0), y + (Y - y) * s + b * abs(foot[i][1]) / l, z + (Z - z) * s]; }), 'house'); }
    const xm = (tf + tr) / 2;
    for (const t of q.roof) { zones[zones.length - 1] = 'roof'; put(head.map(([x, y]) => { const X = xm + (x - xm) * (1 - 0.18 * t), Y = y * (1 - t); return [X, Y, roofZ(X, Y)]; }), 'roof'); }
    S.grid(rows, { of: zones.map((z) => (z === 'floor' ? GAP : PAINT)), wrap: true, zone: zones, sharp: near ? [1, 2] : null });
    // (A pickup's back wall ends at the cab; its bed is a tub sunk into the deck.)
    if (K.bay) { const [x0, x1, hw, deep] = K.bay; S.cut('top', [[x0, -hw], [x1, -hw], [x1, hw], [x0, hw]], SATIN, { zones: ['deck'], deep, along: [0, 0, -1], edge: PAINT }); }

    const both = (f) => { f('left'); f('right'); }, wheelAt = (i) => [K.axle[i], K.R];
    // ---- windows ----
    const A0 = [gf - gn, belt(gf - gn) + 0.02], A1 = [tf - tn, roofZ(tf - tn, tw)], C0 = [gr + gt, belt(gr + gt) + 0.02], C1 = [tr + tt, roofZ(tr + tt, tw)], along = (P, Q, x) => (x - P[0]) / (Q[0] - P[0]) * (Q[1] - P[1]) + P[1], rim = near ? 0.05 : 0.055;
    const top = (x) => min(roofZ(x, tw) - rim, x > A1[0] ? along(A0, A1, x) - rim * 1.5 : 9, x < C1[0] ? along(C0, C1, x) - rim * 1.5 : 9);
    const pane = (x0, x1, n) => { const P = [], low = (x) => belt(x) + 0.045; for (let i = 0; i <= n; i++) { const x = x0 + (x1 - x0) * i / n; if (top(x) > low(x) + 0.02) P.push([x, low(x)], [x, top(x)]); } return P.length > 4 ? hull(P) : null; };
    if (lod < 3) {
        const house = { zones: ['house'] };
        for (const [x0, x1] of K.panes) { const P = pane(x0, x1, near ? 7 : 4); if (P) both((s) => { if (near) S.cut(s, rounded(shrunk(P, -0.016), 0.034, 1), BLACK, house); S.cut(s, close ? rounded(P, 0.030, near ? 2 : 1) : P, PANE, { zones: ['house', 'house*'], deep: near ? 0.007 : 0, edge: near ? GAP : null }); }); }
        const wind = (side, w0, w1, z0, z1) => { const P = [[-w0, z0], [w0, z0], [w1, z1], [-w1, z1]]; if (close) S.cut(side, rounded(P, 0.05, near ? 2 : 1), BLACK, { ...house, deep: near ? 0.003 : 0, edge: near ? GAP : null }); S.cut(side, close ? rounded(shrunk(P, 0.036), 0.05, near ? 2 : 1) : shrunk(P, 0.02), PANE, { zones: close ? ['house*'] : ['house'] }); };
        const fz = belt(gf) + K.crown, bz = belt(gr) + (boxy ? 0.02 : K.crown);
        wind('front', gw * 0.955, tw * 0.95, fz + 0.025, roofZ(tf, 0) - 0.055);
        if (!K.plain) wind('back', gw * 0.90, tw * 0.90, bz + (boxy ? 0.06 : 0.035), roofZ(tr, 0) - 0.06);
        else for (const s of [-1, 1]) S.cut('back', rounded([[s * 0.09, 1.20], [s * 0.70, 1.20], [s * 0.66, 1.74], [s * 0.09, 1.74]], 0.04, 1), PANE, { ...house, deep: near ? 0.004 : 0, edge: near ? GAP : null });
    } else {
        for (const [x0, x1] of [[K.panes.at(-1)[0], K.panes[0][1]]]) { const P = pane(x0, x1, 5); if (P) both((s) => S.cut(s, P, PANE, { zones: ['house'] })); }
        S.cut('front', [[-gw * 0.9, belt(gf) + 0.08], [gw * 0.9, belt(gf) + 0.08], [tw * 0.9, roofZ(tf, 0) - 0.06], [-tw * 0.9, roofZ(tf, 0) - 0.06]], PANE, { zones: ['house'] });
        S.cut('back', [[-gw * 0.8, belt(gr) + 0.09], [gw * 0.8, belt(gr) + 0.09], [tw * 0.86, roofZ(tr, 0) - 0.06], [-tw * 0.86, roofZ(tr, 0) - 0.06]], PANE, { zones: ['house'] });
    }

    // ---- wheel arches ----
    const n = [22, 14, 10, 6][lod];
    for (const i of [0, 1]) {
        const [x, z] = wheelAt(i), Ra = K.R + 0.052;
        both((s) => {
            const o = s === 'left' ? 1 : -1;
            if (K.clad && lod < 3) S.cut(s, ringOf(x, z, Ra + 0.055, n), SATIN, { zones: ['low'], raise: near ? 0.009 : 0, edge: near ? SATIN : null }); else if (near) S.cut(s, ringOf(x, z, Ra + 0.024, n), PAINT, { zones: ['low'], raise: 0.006, edge: PAINT });
            S.cut(s, ringOf(x, z, Ra, n), null, { zones: ['low', 'low*', 'floor'], deep: 0.24, along: [0, -o, 0], edge: GAP });
        });
    }
    if (K.clad && lod < 3) both((s) => S.cut(s, [[-L, 0], [L, 0], [L, K.sill + 0.13], [-L, K.sill + 0.13]], SATIN, { zones: ['low'] }));
    face(S, K, { lod, near, close, L, W, belt, both });
    if (close) furnishCar(S, K, { near, L, W, belt, both, roofZ, tw, gw, gf, top });
    const wheels = [];
    for (const i of [0, 1]) for (const s of [1, -1]) wheels.push({ x: K.axle[i], y: s * (W - K.tw / 2 - 0.022), z: K.R, side: s, turns: i === 0 });
    return { ...S.bake(close ? [GLASS] : []), wheels, wheel: wheelOf(name, lod), length: K.l, width: K.w, tall: K.roof.reduce((s, p) => max(s, p[1]), 0) };
}

/** Lamps, grille, bumpers, plates and the gaps between the panels. */
function face(S, K, { lod, near, close, L, W, belt, both }) {
    const hood = belt(L), low = K.sill, tall = K.plain || K.tail[1] > 4, zone = { zones: ['low', 'low*'] }, bz = belt(-L), nose = (P, of, more) => S.cut('nose', P, of, { ...zone, ...more }), tail = (P, of, more) => S.cut('tail', P, of, { ...zone, ...more }), pair = (f, P, of, more) => { for (const s of [1, -1]) f(P.map(([a, z]) => [s * a, z]), of, more); };
    // Head lamps: a hollow behind glass, drawn round the corner; the mask between them.
    const zl = hood - 0.135, hi = hood - 0.012, w0 = W * 0.50, w1 = W * 1.10;
    const lamp = K.l < 3.6 && !tall ? ringOf(W * 0.76, (zl + hi) / 2 - 0.01, 0.092, near ? 20 : 8) : K.clad ? [[w0, zl + 0.02], [w1, zl + 0.04], [w1 + 0.03, hi + 0.015], [w0, hi - 0.004]] : tall ? [[w0 + 0.08, zl - 0.04], [w1 - 0.1, zl - 0.02], [w1, hi + 0.03], [w0 + 0.10, hi - 0.01]] : [[w0 + 0.02, zl + 0.012], [w1 - 0.10, zl + 0.002], [w1 + 0.08, hi + 0.035], [w0 + 0.01, hi - 0.012]];
    const L0 = near && lamp.length < 5 ? rounded(lamp, 0.022, 2) : lamp;
    if (near) {
        const one = K.l < 3.6 && !tall, spots = (one ? [0.55] : [0.27, 0.68]).map((t) => { const a = min(...lamp.map((p) => p[0])), b = max(...lamp.map((p) => p[0])); return S.spot('nose', [a + (b - a) * t * 0.9, (zl + hi) / 2 + 0.005], ['low']); }).filter(Boolean);
        pair(nose, L0, DIM, { deep: 0.085, edge: SATIN, over: CLEAR });
        for (const p of spots) for (const s of [1, -1]) {
            const o = [p[0] - 0.068, s * (p[1] - 0.015), p[2]], r = one ? 0.072 : 0.044;
            S.turned(o, [1, s * 0.12, 0], [[-0.02, r], [0.050, r * 1.03], [0.052, r * 0.96], [0.038, r * 0.80], [0.016, r * 0.62], [0.010, 0]], 16, [SATIN, BRIGHT, BRIGHT, BRIGHT, BRIGHT], { sharp: [1, 2] }).turned(o, [1, s * 0.12, 0], [[0.008, r * 0.58], [0.026, r * 0.50], [0.036, r * 0.28], [0.039, 0]], 12, WHITE);
        }
        // (The light that marks it by day, and the turn signal.)
        if (!one) pair(nose, [[w0 + 0.05, zl + 0.022], [w1 - 0.12, zl + 0.030], [w1 - 0.12, zl + 0.041], [w0 + 0.05, zl + 0.034]], WHITE, { zones: ['low*'], raise: 0.012 });
    } else { if (lod < 3) pair(nose, L0, SATIN); pair(nose, lod < 3 ? shrunk(L0, 0.018) : L0, WHITE); }
    const zg = (zl + hi) / 2, gz0 = tall ? zl - 0.10 : zl + 0.012;
    if (lod < 3 && !tall) {
        nose([[-w0 + 0.05, gz0], [w0 - 0.05, gz0], [w0 - 0.03, hi - 0.012], [-w0 + 0.03, hi - 0.012]], near ? BRIGHT : BLACK, near ? { raise: 0.004, edge: BRIGHT } : undefined);
        if (near) { nose([[-w0 + 0.065, gz0 + 0.014], [w0 - 0.065, gz0 + 0.014], [w0 - 0.047, hi - 0.026], [-w0 + 0.047, hi - 0.026]], GAP, { deep: 0.030, edge: SATIN }); for (let i = 1; i < 4; i++) { const z = gz0 + 0.014 + (hi - gz0 - 0.04) * i / 4; nose([[-w0 + 0.06, z - 0.005], [w0 - 0.06, z - 0.005], [w0 - 0.06, z + 0.005], [-w0 + 0.06, z + 0.005]], i === 2 ? BRIGHT : SATIN, { zones: ['low**', 'low*'], raise: 0.020, edge: SATIN }); } }
    } else if (lod < 3) nose([[-w0, gz0], [w0, gz0], [w0 + 0.02, zg], [-w0 - 0.02, zg]], BLACK, near ? { deep: 0.012, edge: GAP } : undefined);
    // Below: the wide mouth of the bumper, fog lamps, the plate.
    const m0 = low + (hood - low) * 0.12, m1 = low + (hood - low) * (tall ? 0.30 : 0.36);
    if (lod < 3) nose(near ? rounded([[-W * 0.62, m0], [W * 0.62, m0], [W * 0.54, m1], [-W * 0.54, m1]], 0.03, 2) : [[-W * 0.6, m0], [W * 0.6, m0], [W * 0.54, m1], [-W * 0.54, m1]], near ? GAP : BLACK, near ? { deep: 0.035, edge: SATIN } : undefined);
    if (near) {
        for (let i = 1; i < 4; i++) { const z = m0 + (m1 - m0) * i / 4; nose([[-W * 0.56, z - 0.006], [W * 0.56, z - 0.006], [W * 0.56, z + 0.006], [-W * 0.56, z + 0.006]], SATIN, { zones: ['low*'], raise: 0.018, edge: SATIN }); }
        pair(nose, rounded([[W * 0.74, m0 + 0.015], [W * 1.0, m0 + 0.03], [W * 0.98, m1 + 0.015], [W * 0.74, m1 - 0.005]], 0.025, 1), BLACK, { deep: 0.02, edge: SATIN });
        pair(nose, ringOf(W * 0.83, (m0 + m1) / 2, 0.032, 10), WHITE, { zones: ['low*'], raise: 0.012, edge: SATIN });
    }
    const plate = (side, z) => { const p = S.spot(side, [0, z]); if (!p) return; const s = side === 'nose' ? 1 : -1; S.block([p[0] + s * 0.012, 0, z], [0.006, 0.27, 0.062], SATIN, { r: 0.004 }).block([p[0] + s * 0.019, 0, z], [0.003, 0.258, 0.053], PLATE, { r: 0.002 }); };
    // Behind: lamps at the corners, a bumper with its reflectors, the lid.
    const upright = tall || K.back === 'hatch' && K.clad, t1 = upright ? bz - 0.03 : bz - 0.045, t0 = upright ? (tall ? low + (bz - low) * 0.52 : bz - 0.26) : K.back === 'hatch' ? bz - 0.25 : bz - 0.185, wide = upright ? W * 0.80 : K.back === 'hatch' ? W * 0.70 : W * 0.56, end = W + (tall ? 0.03 : K.clad ? 0.22 : 0.20);
    const rear = near ? rounded([[wide, t0 + 0.02], [end, t0], [end - 0.02, t1], [wide + 0.02, t1 - 0.01]], 0.02, 2) : [[wide, t0], [end, t0], [end, t1], [wide, t1]];
    pair(tail, rear, RED, near ? { raise: 0.006, edge: RED } : undefined);
    if (close) {
        const mid = (t0 + t1) / 2, d = (t1 - t0) * 0.16;
        if (near) pair(tail, [[wide + 0.03, mid - d], [end - 0.10, mid - d], [end - 0.10, mid + d * 0.7], [wide + 0.03, mid + d * 0.7]], WHITE, { zones: ['low*'] });
        if (near) pair(tail, [[(wide + end) / 2 - 0.02, mid - d], [end - 0.10, mid - d], [end - 0.10, mid + d * 0.7], [(wide + end) / 2 - 0.02, mid + d * 0.7]], AMBER, { zones: ['low**'] });
        const b0 = low + (bz - low) * 0.10, b1 = low + (bz - low) * 0.42;
        tail([[-W * 0.66, b0 - 0.05], [W * 0.66, b0 - 0.05], [W * 0.60, b0 + 0.07], [-W * 0.60, b0 + 0.07]], SATIN, near ? { raise: 0.004, edge: SATIN } : undefined);
        if (near) pair(tail, [[W * 0.72, b1 - 0.085], [W * 0.95, b1 - 0.085], [W * 0.95, b1 - 0.06], [W * 0.72, b1 - 0.06]], RED);
        const lid = K.back === 'hatch' ? W * 0.68 : K.back === 'boot' ? W * 0.70 : W * 0.90, zone2 = { zones: ['low', 'low*', 'deck', 'house', 'house*'] };
        if (K.back === 'boot') { S.line('tail', [[-lid, bz + 0.03], [-lid + 0.03, b1 + 0.05], [-lid + 0.10, b1 + 0.012], [lid - 0.10, b1 + 0.012], [lid - 0.03, b1 + 0.05], [lid, bz + 0.03]], 0.006, GAP, zone); S.line('top', [[-L + 0.10, -lid], [K.g0[1] - 0.05, -lid + 0.02], [K.g0[1] - 0.045, lid - 0.02], [-L + 0.10, lid]], 0.006, GAP, { zones: ['deck'] }); } else if (K.back === 'doors') { S.line('tail', [[0, b1], [0, 2]], 0.007, GAP, zone2); pair((P) => S.line('tail', P, 0.007, GAP, zone2), [[lid, b1], [lid, 2]]); S.line('tail', [[-lid, b1], [lid, b1]], 0.007, GAP, zone); } else if (K.back === 'gate') S.line('tail', [[-lid + 0.03, bz + 0.02], [-lid + 0.03, b1], [lid - 0.03, b1], [lid - 0.03, bz + 0.02]], 0.007, GAP, zone);
        else S.line('tail', [[-lid, bz + 0.05], [-lid + 0.05, b1 + 0.04], [-lid + 0.10, b1 + 0.01], [lid - 0.10, b1 + 0.01], [lid - 0.05, b1 + 0.04], [lid, bz + 0.05]], 0.006, GAP, zone);
        plate('tail', K.back === 'boot' || tall ? (b1 + t0) / 2 + (tall ? 0.06 : 0.04) : (b1 + bz) / 2 - 0.02);
        plate('nose', tall ? m1 + 0.07 : (m1 + gz0) / 2 - 0.02);
        if (!near) return;
        // The bar or the hollow one opens it by, the exhaust under it.
        const zh = K.back === 'boot' || tall ? (b1 + t0) / 2 + 0.13 : (b1 + bz) / 2 + 0.07, h = S.spot('tail', [0, zh]);
        if (h) S.block([h[0] - 0.008, 0, zh], [0.012, 0.24, 0.012], K.plain ? SATIN : BRIGHT, { r: 0.006 });
        S.turned([-L + 0.16, W * 0.52, low - 0.035], [-1, 0, 0], [[0, 0.028], [0.13, 0.028], [0.13, 0.023], [0.03, 0.022]], 10, [DIM, STEEL, GAP], { sharp: [1, 2] });
        // The bonnet's gap, and the bumper's from the wing.
        const hx = L - 0.24, side = W * 0.84, cw = K.g0[0] - 0.12;
        if (!K.plain || K.l > 4) { S.line('top', [[cw, -side * 0.96], [hx - 0.32, -side + 0.02], [hx - 0.02, -W * 0.50]], 0.006, GAP, { zones: ['deck', 'low'] }); S.line('top', [[cw, side * 0.96], [hx - 0.32, side - 0.02], [hx - 0.02, W * 0.50]], 0.006, GAP, { zones: ['deck', 'low'] }); nose([[-w0, hi + 0.006], [w0, hi + 0.006], [w0, hi + 0.012], [-w0, hi + 0.012]], GAP); }
        both((s) => S.line(s, [[K.axle[0] + K.R + 0.05, low + (belt(L) - low) * 0.52], [L - 0.22, low + (belt(L) - low) * 0.62]], 0.005, GAP, zone));
        both((s) => S.line(s, [[K.axle[1] - K.R - 0.05, low + (bz - low) * 0.42], [-L + 0.05, low + (bz - low) * 0.42]], 0.005, GAP, zone));
    }
}

/** What else is on a near car: doors, handles, mirrors, wipers, and what one sees through its windows. */
function furnishCar(S, K, { near, L, W, belt, both, roofZ, tw, gw, gf, top }) {
    const zone = { zones: ['low', 'low*', 'deck', 'house', 'house*'] }, [d0, d1, d2] = K.doors, low = K.sill + (K.clad ? 0.135 : 0.075), Ra = K.R + 0.115, bow = (a) => [K.axle[1] + cos(a) * Ra, K.R + sin(a) * Ra], a0 = Math.asin(min(1, (low - K.R + 0.02) / Ra)), a1 = d2 === null ? 0 : Math.acos(clamp((d2 - K.axle[1]) / Ra, -1, 1));
    both((s) => {
        const gap = (pts) => S.line(s, pts, 0.006, GAP, zone), up = (x) => top(x) + 0.03;
        // The front door: round its lower corners, up the pillars.
        gap(near ? [[d1 + 0.02, up(d1)], [d1, belt(d1)], [d1, low + 0.05], [d1 + 0.05, low], [d0 - 0.10, low], [d0 - 0.03, low + 0.05], [d0, low + 0.22], [d0 + 0.01, belt(d0) - 0.02], [d0 + 0.02, belt(d0) + 0.03]] : [[d1, up(d1)], [d1, low], [d0 - 0.05, low], [d0, low + 0.12], [d0, belt(d0)]]);
        if (d2 !== null) gap([[d2, belt(d2) + 0.02], ...(near ? [1, 0.75, 0.5, 0.25, 0] : [1, 0.4, 0]).map((t) => bow(a0 + (a1 - a0) * t)), [bow(a0)[0] + 0.05, low], [d1 - 0.05, low], [d1, low + 0.05]]);
        if (K.slide) { const [a, b] = K.slide; gap([[a, belt(a) + 0.7], [a, low + 0.04], [a - 0.04, low], [b + 0.04, low], [b, low + 0.04], [b, belt(b) + 0.7]]); S.line(s, [[b, belt(b) - 0.12], [K.axle[1] - 0.55, belt(b) - 0.12]], 0.018, GAP, zone); }
        if (!near) { S.loft([{ x: d0 - 0.11, y: (W + 0.10) * (s === 'left' ? 1 : -1), z: belt(1) + 0.13, w: 0.10, h: 0.068 }, { x: d0 + 0.01, y: (W + 0.09) * (s === 'left' ? 1 : -1), z: belt(1) + 0.12, w: 0.06, h: 0.04 }], 8, K.plain || K.l < 3.45 ? SATIN : PAINT).tube([[d0 + 0.04, (W - 0.14) * (s === 'left' ? 1 : -1), belt(1) + 0.07], [d0 - 0.04, (W + 0.07) * (s === 'left' ? 1 : -1), belt(1) + 0.115]], 0.02, 4, SATIN); return; }
        // A strip under the windows; the little door before the tank.
        S.line(s, [[max(K.panes.at(-1)[0], -L + 0.3), belt(K.panes.at(-1)[0]) + 0.036], [K.panes[0][1] - 0.02, belt(K.panes[0][1]) + 0.036]], 0.010, K.rails || K.l > 4.6 && !K.plain ? BRIGHT : SATIN, { zones: ['house', 'deck'] });
        if (s === 'right' && !K.plain && !K.bay) { const c = rounded([[K.axle[1] - 0.09, belt(0) - 0.20], [K.axle[1] + 0.09, belt(0) - 0.20], [K.axle[1] + 0.09, belt(0) - 0.04], [K.axle[1] - 0.09, belt(0) - 0.04]], 0.05, 3); S.line(s, [...c, c[0]], 0.005, GAP, zone); }
        const o = s === 'left' ? 1 : -1, flip = (p) => p && [p[0], p[1], p[2]];
        for (const x of [d1, ...(d2 !== null ? [d2] : [])]) {      // handles, over their hollows
            const X = x + 0.16, z = belt(X) - 0.085;
            S.cut(s, rounded([[X - 0.075, z - 0.024], [X + 0.075, z - 0.024], [X + 0.075, z + 0.022], [X - 0.075, z + 0.022]], 0.022, 2), PAINT, { ...zone, deep: 0.012, edge: PAINT });
            const p = flip(S.spot(s, [X, z]));
            if (p) S.loft([{ x: X - 0.10, y: p[1] + o * 0.010, z, w: 0.006, h: 0.008 }, { x: X - 0.085, y: p[1] + o * 0.028, z, w: 0.009, h: 0.012 }, { x: X + 0.075, y: p[1] + o * 0.030, z, w: 0.009, h: 0.012 }, { x: X + 0.10, y: p[1] + o * 0.012, z, w: 0.006, h: 0.009 }], 8, K.plain || K.l < 3.6 ? SATIN : PAINT);
        }
        // The mirror: a shell on its arm, glass toward the driver.
        const mx = d0 - (K.plain ? 0.02 : 0.07), mz = belt(mx) + 0.10, y = (W - 0.03) * o, m = K.plain || K.bay ? 1.3 : 1;
        S.tube([[mx, y - o * 0.08, mz - 0.05], [mx + 0.01, y + o * 0.03, mz - 0.02], [mx + 0.01, y + o * 0.07, mz]], [0.022, 0.018, 0.018], 7, SATIN);
        S.loft([{ x: mx - 0.045, y: y + o * 0.13, z: mz + 0.03, w: 0.100, h: 0.066 * m, e: 3.4 }, { x: mx + 0.0, y: y + o * 0.13, z: mz + 0.03, w: 0.105, h: 0.071 * m, e: 3.2 }, { x: mx + 0.05, y: y + o * 0.125, z: mz + 0.028, w: 0.088, h: 0.058 * m, e: 2.8 }, { x: mx + 0.085, y: y + o * 0.12, z: mz + 0.024, w: 0.05, h: 0.034 * m, e: 2.4 }], 14, K.plain || K.l < 3.45 ? SATIN : PAINT, { sharp: [0] });
        S.loft([{ x: mx - 0.050, y: y + o * 0.13, z: mz + 0.03, w: 0.090, h: 0.057 * m, e: 3.2 }, { x: mx - 0.047, y: y + o * 0.13, z: mz + 0.03, w: 0.090, h: 0.057 * m, e: 3.2 }], 14, BRIGHT);
        if (K.rails) { const P = [-1.62, -1.5, -0.7, 0.0, 0.12].map((x, i) => [x, o * (tw - 0.05), roofZ(x, tw - 0.05) + (i % 4 ? 0.045 : 0.0)]); S.tube(P, 0.013, 7, STEEL); }
    });
    // The black strip at the foot of the windscreen, with the wipers lying on the glass.
    if (near) S.cut('top', rounded([[gf - 0.16, -gw * 0.80], [gf + 0.075, -gw * 0.62], [gf + 0.075, gw * 0.62], [gf - 0.16, gw * 0.80]], 0.05, 2), SATIN, { zones: ['deck'], deep: 0.008, edge: GAP });
    const slope = (y, t) => { const w = S.spot('front', [y, belt(gf) + 0.075 + t]); return w && [w[0] + w[3] * 0.022, y, w[2] + w[5] * 0.022]; };
    for (const [y0, y1, t] of near ? [[0.10 * W, 0.70 * W, 0.075], [-0.62 * W, 0.02 * W, 0.06]] : []) {
        const a = slope(y0, 0.0), b = slope(y1, t), c = slope((y0 + y1) / 2, t * 0.55);
        if (a && b && c) S.tube([[a[0] + 0.03, y0, a[2] - 0.03], c], [0.010, 0.006], 5, BLACK).tube([slope(y0 + 0.02 * W, t * 0.2) ?? a, c, b], 0.007, 5, BLACK);
    }
    if (near) S.block([K.roof[0][0] + 0.28, 0, roofZ(K.roof[0][0] + 0.28, 0) + 0.02], [0.055, 0.016, 0.022], K.plain ? SATIN : PAINT, { r: 0.012 });
    // Inside: a floor, the dashboard, the wheel, seats with their head rests.
    const f = K.sill + 0.10, dash = gf - 0.16, inW = W - 0.17, hi = K.tall ?? (K.roof[2][1] - 1.47), sit = 0.36 + K.sill - 0.20 + max(hi, 0) * 0.55, back = K.bay ? K.g0[1] + 0.05 : K.plain ? 0.18 : K.g0[1] + 0.35;
    S.block([(dash + back) / 2, 0, f], [(dash - back) / 2, inW, 0.02], DASH, { r: 0 });
    S.loft([{ x: dash - 0.42, z: belt(dash) - 0.13, w: inW - 0.06, h: 0.06, e: 4 }, { x: dash - 0.36, z: belt(dash) - 0.09, w: inW - 0.03, h: 0.11, e: 4 }, { x: dash - 0.10, z: belt(dash) - 0.10, w: inW - 0.06, h: 0.13, e: 4 }, { x: dash + 0.12, z: belt(dash) - 0.10, w: inW - 0.16, h: 0.10, e: 4 }], 12, DASH);
    if (K.plain) S.block([0.16, 0, 1.05], [0.02, inW, 0.72], CLOTH2, { r: 0 });
    // (Which side it is driven from: `hand` mirrors the whole car.)
    const wx = dash - 0.50, wy = inW * 0.50, wz = belt(dash) - 0.03, tilt = 0.42, ring = [];
    const n = near ? 14 : 8;
    for (let i = 0; i <= n; i++) { const a = i * TAU / n; ring.push([wx - sin(a) * 0.18 * sin(tilt), wy + cos(a) * 0.18, wz + sin(a) * 0.18 * cos(tilt)]); }
    S.tube(ring, 0.014, near ? 5 : 3, BLACK, false).tube([[wx, wy, wz], [dash - 0.30, wy, wz - 0.10]], [0.045, 0.03], 6, DASH);
    if (near) for (const a of [0.1, PI - 0.1, -PI / 2]) S.tube([[wx, wy, wz], [wx - sin(a) * 0.17 * sin(tilt), wy + cos(a) * 0.17, wz + sin(a) * 0.17 * cos(tilt)]], 0.012, 4, DASH);
    const seat = (x, y, w, heads) => {
        S.loft([{ x: x - 0.22, y, z: sit - 0.02, w, h: 0.10, e: 4 }, { x: x + 0.10, y, z: sit, w, h: 0.10, e: 4 }, { x: x + 0.30, y, z: sit + 0.01, w: w * 0.95, h: 0.075, e: 3 }], 10, CLOTH);
        // Back and head rests: cushions round an ellipse nearly a box, leaning back.
        const lean = 0.22, B = (h, d, o = 0) => [x - 0.20 - h * sin(lean) + d * cos(lean), y + o, sit + h * cos(lean) + d * sin(lean)], n = near ? 14 : 8;
        const pad = (rows, o, of) => { const R = rows.map(([h, w1, d]) => Array.from({ length: n }, (_, i) => { const a = i * TAU / n, c = cos(a), q = sin(a), e = 0.55; return B(h, d * Math.sign(q) * abs(q) ** e, o + w1 * Math.sign(c) * abs(c) ** e); })); R.unshift(R[0].map(() => B(rows[0][0], 0, o))); R.push(R.at(-1).map(() => B(rows.at(-1)[0], 0, o))); S.grid(R, { of, wrap: true, flip: true }); };
        pad([[0.02, w * 0.90, 0.055], [0.06, w * 0.98, 0.075], [0.30, w, 0.078], [0.50, w * 0.95, 0.070], [0.58, w * 0.86, 0.055], [0.61, w * 0.70, 0.030]], 0, CLOTH);
        for (const o of heads) { S.tube([B(0.58, 0, o), B(0.68, 0, o)], 0.022, 5, DIM); pad([[0.655, 0.085, 0.030], [0.675, 0.115, 0.045], [0.76, 0.125, 0.050], [0.83, 0.110, 0.042], [0.855, 0.075, 0.022]], o, CLOTH2); }
    };
    const [s0, s1] = K.seats;
    for (const y of [inW * 0.50, -inW * 0.50]) seat(s0, y, 0.235, [0]);
    if (s1 !== undefined) seat(s1, 0, inW - 0.06, [-0.38, 0.38]);
}

// ---- two wheels -----------------------------------------------------------------------------------

/** A thin wheel of a scooter or a motorcycle, about its own middle. */
function thinWheel(S, x, R, w, lod, spoked) {
    const n = [22, 14, 9, 6][lod], at = [x, 0, R], h = w / 2, r = R - w * 0.95, up = [0, 1, 0];
    S.turned(at, up, lod > 1 ? [[-h, r], [0, R], [h, r]] : [[-h * 0.7, r], [-h, R - h * 0.9], [-h * 0.6, R - h * 0.25], [0, R], [h * 0.6, R - h * 0.25], [h, R - h * 0.9], [h * 0.7, r]], n, TYRE);
    if (lod > 1) return S.turned(at, up, [[0, r], [0.01, 0]], n, DIM);
    S.turned(at, up, [[-h * 0.7, r * 1.02], [-h * 0.5, r * 0.90], [h * 0.5, r * 0.90], [h * 0.7, r * 1.02]], n, spoked ? BRIGHT : SATIN, { sharp: [1, 2] });
    S.turned(at, up, [[-h * 1.1, 0], [-h * 1.1, r * 0.30], [-h * 0.5, r * 0.36], [h * 0.5, r * 0.36], [h * 1.1, r * 0.30], [h * 1.1, 0]], lod ? 8 : 14, DIM, { sharp: [1, 2, 3, 4] });
    if (spoked && !lod) for (let i = 0; i < 18; i++) { const a = i * TAU / 18, b = a + 0.35 * (i % 2 ? 1 : -1), s = i % 4 < 2 ? 1 : -1; S.tube([[x + cos(a) * r * 0.30, s * h * 0.5, R + sin(a) * r * 0.30], [x + cos(b) * r * 0.92, 0, R + sin(b) * r * 0.92]], 0.0024, 3, BRIGHT, false); } else for (let i = 0; i < 5; i++) { const a = i * TAU / 5, P = (q, d, y) => [x + cos(a) * q - sin(a) * d, y, R + sin(a) * q + cos(a) * d]; for (const s of lod ? [1] : [1, -1]) S.flat(s > 0 ? [P(r * 0.3, 0.026, h * 0.5), P(r * 0.92, 0.018, h * 0.35), P(r * 0.92, -0.018, h * 0.35), P(r * 0.3, -0.026, h * 0.5)] : [P(r * 0.3, -0.026, -h * 0.5), P(r * 0.92, -0.018, -h * 0.35), P(r * 0.92, 0.018, -h * 0.35), P(r * 0.3, 0.026, -h * 0.5)], SATIN); }
    return S;
}
/** A mirror on its stalk, a hand grip and a lever: both sides of a handlebar whose middle is (x, z), half as wide as `w`. */
function handlebar(S, x, z, w, back, lod) {
    const n = [8, 5, 3][lod];
    if (lod > 1) { S.tube([[x - back, -w, z - 0.02], [x, 0, z], [x - back, w, z - 0.02]], 0.016, n, BLACK); return; }
    S.tube([[x - back, -w, z - 0.02], [x - back * 0.6, -w * 0.6, z], [x, -w * 0.25, z], [x, w * 0.25, z], [x - back * 0.6, w * 0.6, z], [x - back, w, z - 0.02]], 0.012, n, BLACK);
    for (const s of [-1, 1]) {
        S.tube([[x - back * 0.65, s * w * 0.66, z - 0.003], [x - back * 1.02, s * w * 1.03, z - 0.022]], 0.018, n, SATIN);
        if (!lod) S.tube([[x - back * 0.4, s * w * 0.60, z - 0.005], [x - back * 0.62 + 0.055, s * w * 0.72, z - 0.012], [x - back + 0.045, s * w, z - 0.03]], 0.005, 5, STEEL);
        S.tube([[x - back * 0.4, s * w * 0.55, z], [x + 0.01, s * w * 0.72, z + 0.10], [x - 0.02, s * w * 0.86, z + 0.17]], 0.006, lod ? 3 : 6, BLACK);
        S.loft([{ x: x - 0.035, y: s * w * 0.92, z: z + 0.205, w: 0.066, h: 0.044, e: 2.8 }, { x: x - 0.01, y: s * w * 0.92, z: z + 0.205, w: 0.058, h: 0.038, e: 2.6 }, { x: x + 0.008, y: s * w * 0.92, z: z + 0.205, w: 0.03, h: 0.02 }], lod ? 6 : 12, [DIM, SATIN, SATIN, SATIN], { sharp: [0] });
    }
}
/** One part of a two-wheeler's bodywork: cross sections as [x, z, half width, half height, how square, tilt]. */
const shell = (S, list, n, of, more) => S.loft(list.map(([x, z, w, h, e = 2.6, t = 0]) => ({ x, z, w, h, e, t })), n, of, more);

/** An automatic scooter: a shield before the legs, a flat floor, a long seat over a round tail. `basket`: one before it. */
function scooter(lod, basket = false) {
    const S = new Shape(), n = [14, 9, 6, 4][lod], R = 0.235, mid = lod < 3;
    thinWheel(S, 0.62, R, 0.095, lod); thinWheel(S, -0.63, R, 0.105, lod);
    // Tail and seat.
    shell(S, [[-0.92, 0.60, 0.05, 0.035], [-0.86, 0.595, 0.095, 0.075, 2.6], [-0.70, 0.575, 0.135, 0.115, 2.8], [-0.42, 0.525, 0.150, 0.150, 2.8], [-0.24, 0.475, 0.138, 0.185, 2.8], [-0.12, 0.455, 0.115, 0.195, 2.8], [-0.075, 0.45, 0.075, 0.185, 2.6], [-0.06, 0.45, 0.02, 0.15, 2.4]], n, PAINT);
    shell(S, [[-0.74, 0.715, 0.085, 0.022], [-0.66, 0.715, 0.125, 0.042, 3], [-0.42, 0.705, 0.135, 0.048, 3], [-0.30, 0.685, 0.130, 0.045, 3], [-0.10, 0.675, 0.105, 0.042, 3], [0.0, 0.665, 0.06, 0.026]], n, BLACK);
    // Floor, shield, the column's cover up to the lamp.
    shell(S, [[-0.16, 0.285, 0.12, 0.05, 4], [0.05, 0.275, 0.150, 0.035, 5], [0.28, 0.285, 0.150, 0.035, 5], [0.38, 0.33, 0.14, 0.05, 4]], n, SATIN);
    S.grid([[0.335, 0.30, 0.15, 0.09], [0.385, 0.42, 0.195, 0.10], [0.420, 0.58, 0.205, 0.095], [0.400, 0.72, 0.180, 0.080], [0.355, 0.83, 0.130, 0.060], [0.320, 0.90, 0.075, 0.045]].map(([x, z, w, d]) => Array.from({ length: n }, (_, i) => { const a = i * TAU / n, c = cos(a), s = sin(a); return [x + d * (c > 0 ? c : c * 0.35) - 0.10 * s * s, w * s, z]; })), { of: PAINT, wrap: true, zone: 'shield' });
    if (!lod) { S.cut('front', rounded([[-0.045, 0.60], [0.045, 0.60], [0.06, 0.70], [-0.06, 0.70]], 0.02, 2), SATIN, { zones: ['shield'], raise: 0.003, edge: SATIN }); for (const s of [1, -1]) S.cut('front', rounded([[s * 0.075, 0.55], [s * 0.15, 0.60], [s * 0.14, 0.645], [s * 0.075, 0.60]], 0.012, 2), AMBER, { zones: ['shield'], raise: 0.006, edge: AMBER }); }
    shell(S, [[0.225, 0.985, 0.075, 0.045], [0.275, 0.985, 0.115, 0.070, 2.6], [0.345, 0.965, 0.105, 0.068, 2.6], [0.385, 0.950, 0.075, 0.050]], n, PAINT);
    if (mid) S.loft([{ x: 0.350, z: 0.955, w: 0.078, h: 0.048, e: 2.6 }, { x: 0.392, z: 0.950, w: 0.070, h: 0.044, e: 2.6 }, { x: 0.402, z: 0.947, w: 0.04, h: 0.024 }], n, WHITE);
    if (mid) handlebar(S, 0.255, 1.0, 0.33, 0.09, lod);
    // Front mudguard, fork.
    S.grid(Array.from({ length: lod ? 4 : 7 }, (_, j) => { const a = 0.25 + j * (lod ? 0.6 : 0.3), k = 0.5 + 0.5 * sin(j / (lod ? 3 : 6) * PI); return Array.from({ length: 5 }, (_, i) => { const t = (i - 2) / 2, r = R + 0.045 - 0.028 * t * t; return [0.62 + cos(a) * r, t * 0.062 * (0.7 + 0.3 * k), R + sin(a) * r]; }); }), { of: PAINT });
    if (mid) for (const s of [-1, 1]) S.tube([[0.62, s * 0.065, R], [0.47, s * 0.06, 0.55]], 0.016, lod ? 4 : 8, DIM);
    // Engine, exhaust, the stand it leans on, the back.
    S.block([-0.40, 0.075, 0.285], [0.26, 0.055, 0.075], DIM, { r: 0.03 });
    if (mid) {
        S.turned([-0.78, -0.125, 0.30], [1, 0, -0.10], [[0, 0.02], [0.02, 0.048], [0.36, 0.044], [0.42, 0.018]], lod ? 6 : 12, SATIN).turned([-0.76, -0.172, 0.31], [1, 0, -0.10], [[0, 0.01], [0.02, 0.022], [0.28, 0.022], [0.30, 0.01]], lod ? 4 : 8, STEEL);
        S.tube([[-0.36, 0.06, 0.24], [-0.40, 0.16, 0.0]], 0.010, 4, DIM);
        S.block([-0.925, 0, 0.60], [0.014, 0.080, 0.030], RED, { r: 0.012 });
        S.block([-0.905, 0, 0.46], [0.006, 0.095, 0.075], PLATE, { r: 0.004, lean: -0.25 }).block([-0.86, 0, 0.47], [0.03, 0.06, 0.09], SATIN, { r: 0.01, lean: -0.25 });
        S.tube([[-0.62, 0.115, 0.70], [-0.84, 0.10, 0.735], [-0.90, 0, 0.74], [-0.84, -0.10, 0.735], [-0.62, -0.115, 0.70]], 0.011, lod ? 4 : 7, DIM);
    }
    if (basket && mid) { const c = SATIN; for (const z of [0.72, 0.80, 0.88, 0.94]) { const k = 0.11 + (z - 0.72) * 0.14; S.tube([[0.44, -k - 0.03, z], [0.62 + k * 0.3, -k, z], [0.62 + k * 0.3, k, z], [0.44, k + 0.03, z], [0.44, -k - 0.03, z]], 0.0045, 3, c, false); } for (const [x, y] of [[0.44, -0.13], [0.44, 0.13], [0.63, -0.11], [0.63, 0.11], [0.63, 0], [0.53, -0.12], [0.53, 0.12]]) S.tube([[x, y, 0.72], [x + (x > 0.6 ? 0.015 : 0), y * 1.2, 0.94]], 0.0045, 3, c, false); S.block([0.535, 0, 0.72], [0.09, 0.11, 0.005], c, { r: 0 }); }
    return { ...S.bake(), length: 1.86, width: 0.70, tall: 1.2 };
}
/** The step-through with large wheels that carries half of a continent. */
function cub(lod) {
    const S = new Shape(), n = [12, 8, 6, 4][lod], R = 0.285, mid = lod < 3;
    thinWheel(S, 0.63, R, 0.068, lod, true); thinWheel(S, -0.60, R, 0.078, lod, true);
    // The spine from the steering head down and up under the seat, its side covers.
    shell(S, [[-0.88, 0.665, 0.055, 0.03], [-0.74, 0.645, 0.085, 0.075, 2.8], [-0.46, 0.600, 0.098, 0.115, 2.8], [-0.24, 0.550, 0.080, 0.130, 2.8], [-0.05, 0.490, 0.055, 0.095, 2.6], [0.14, 0.520, 0.050, 0.075, 2.6, -0.4], [0.30, 0.660, 0.050, 0.075, 2.6, -0.8], [0.36, 0.80, 0.045, 0.05, 2.4, -1]], n, PAINT);
    shell(S, [[-0.70, 0.765, 0.07, 0.02], [-0.62, 0.765, 0.115, 0.038, 3], [-0.30, 0.755, 0.120, 0.044, 3], [-0.14, 0.735, 0.095, 0.040, 3], [-0.04, 0.72, 0.055, 0.022]], n, BLACK);
    // The white shields before the legs.
    const cream = stuff([214, 212, 202], COAT);
    for (const s of [-1, 1]) S.grid([[0.40, 0.80, 0.055, 0.06], [0.40, 0.66, 0.07, 0.15], [0.355, 0.48, 0.07, 0.205], [0.29, 0.33, 0.07, 0.20], [0.22, 0.27, 0.075, 0.17]].map(([x, z, a, b]) => [[x, s * a, z], [x + 0.022, s * (a + b) / 2, z], [x - 0.02, s * b, z], [x - 0.05, s * (b + 0.004), z]]), { of: cream, flip: s > 0 });
    shell(S, [[0.225, 1.0, 0.05, 0.03], [0.27, 1.0, 0.085, 0.055], [0.33, 0.985, 0.080, 0.062], [0.36, 0.975, 0.066, 0.055]], n, PAINT);
    S.turned([0.345, 0, 0.972], [1, 0, -0.1], [[0, 0.064], [0.022, 0.064], [0.034, 0.045], [0.04, 0]], n, [BRIGHT, WHITE, WHITE], { sharp: [1] });
    S.tube([[0.36, 0, 0.78], [0.30, 0, 0.98]], 0.028, lod ? 5 : 9, DIM);      // the steering stem, or all of it would hover
    if (mid) handlebar(S, 0.255, 1.0, 0.33, 0.10, lod);
    S.grid(Array.from({ length: lod ? 4 : 8 }, (_, j) => { const a = 0.05 + j * (lod ? 0.75 : 0.32); return Array.from({ length: 5 }, (_, i) => { const t = (i - 2) / 2, r = R + 0.035 - 0.022 * t * t; return [0.63 + cos(a) * r, t * 0.052, R + sin(a) * r]; }); }), { of: PAINT });
    S.grid(Array.from({ length: lod ? 4 : 7 }, (_, j) => { const a = 0.8 + j * (lod ? 0.62 : 0.32); return Array.from({ length: 5 }, (_, i) => { const t = (i - 2) / 2, r = R + 0.045 - 0.022 * t * t; return [-0.60 + cos(a) * r, t * 0.058, R + sin(a) * r]; }); }), { of: PAINT });
    if (mid) for (const s of [-1, 1]) S.tube([[0.64, s * 0.058, R - 0.02], [0.50, s * 0.052, 0.50], [0.38, s * 0.045, 0.78]], 0.017, lod ? 4 : 8, PAINT).tube([[-0.62, s * 0.085, R + 0.02], [-0.52, s * 0.105, 0.58]], [0.018, 0.022], lod ? 4 : 8, STEEL).tube([[-0.60, s * 0.07, R], [-0.18, s * 0.07, 0.30]], 0.016, lod ? 4 : 6, DIM);
    // The engine lies flat under the spine.
    S.block([-0.10, 0, 0.30], [0.13, 0.085, 0.075], DIM, { r: 0.03 });
    if (mid) {
        S.turned([0.02, 0, 0.335], [1, 0, 0.05], [[0, 0.055], [0.04, 0.055], [0.05, 0.07], [0.07, 0.07], [0.075, 0.056], [0.09, 0.056], [0.095, 0.07], [0.115, 0.07], [0.12, 0.056], [0.14, 0.056], [0.145, 0.066], [0.19, 0.06], [0.20, 0.03]], lod ? 6 : 10, STEEL);
        S.tube([[0.16, -0.05, 0.30], [0.12, -0.10, 0.20], [-0.10, -0.115, 0.185], [-0.42, -0.125, 0.22]], 0.014, lod ? 4 : 7, STEEL).turned([-0.86, -0.13, 0.275], [1, 0, -0.10], [[0, 0.012], [0.01, 0.034], [0.42, 0.030], [0.50, 0.014]], lod ? 6 : 10, BRIGHT);
        S.tube([[-0.16, 0.05, 0.23], [-0.20, 0.17, 0.0]], 0.009, 4, DIM).tube([[-0.08, -0.17, 0.235], [-0.08, 0.17, 0.235]], 0.014, 5, BLACK);
        S.block([-0.90, 0, 0.60], [0.018, 0.045, 0.030], RED, { r: 0.012 }).block([-0.935, 0, 0.47], [0.005, 0.095, 0.075], PLATE, { r: 0.003, lean: -0.2 });
        for (const y of [-0.075, 0, 0.075]) S.tube([[-0.56, y, 0.80], [-0.92, y, 0.80]], 0.006, lod ? 3 : 5, BRIGHT);
        for (const x of [-0.60, -0.76, -0.92]) S.tube([[x, -0.085, 0.798], [x, 0.085, 0.798]], 0.006, lod ? 3 : 5, BRIGHT);
    }
    return { ...S.bake(), length: 1.88, width: 0.70, tall: 1.2 };
}
/** A motorcycle of the plain sort: tank, engine and pipes in the open. */
function motorcycle(lod) {
    const S = new Shape(), n = [14, 9, 6, 4][lod], R = 0.30, mid = lod < 3;
    thinWheel(S, 0.72, R, 0.105, lod); thinWheel(S, -0.68, R, 0.145, lod);
    shell(S, [[-0.06, 0.80, 0.075, 0.06], [0.02, 0.815, 0.105, 0.085, 2.6], [0.18, 0.835, 0.140, 0.110, 2.6], [0.32, 0.840, 0.135, 0.105, 2.6], [0.42, 0.825, 0.075, 0.06]], n, PAINT);
    shell(S, [[-0.76, 0.86, 0.07, 0.025], [-0.66, 0.855, 0.115, 0.045, 3], [-0.36, 0.815, 0.135, 0.050, 3], [-0.12, 0.79, 0.115, 0.045, 3], [-0.03, 0.80, 0.07, 0.03]], n, BLACK);
    shell(S, [[-0.90, 0.80, 0.035, 0.02], [-0.76, 0.775, 0.085, 0.045, 3], [-0.40, 0.715, 0.110, 0.075, 3], [-0.10, 0.67, 0.095, 0.075, 3]], n, PAINT);
    S.turned([0.50, 0, 0.92], [1, 0, -0.08], [[-0.10, 0.03], [-0.07, 0.07], [0.0, 0.088], [0.012, 0.088], [0.03, 0.06], [0.036, 0]], n, [SATIN, SATIN, BRIGHT, WHITE, WHITE], { sharp: [3] });
    S.tube([[0.44, 0, 0.80], [0.36, 0, 1.045]], 0.024, lod ? 5 : 9, DIM).tube([[0.40, 0, 0.90], [0.51, 0, 0.91]], 0.030, lod ? 4 : 7, SATIN);
    if (mid) handlebar(S, 0.36, 1.04, 0.38, 0.13, lod);
    if (lod > 1) S.block([0.02, 0, 0.45], [0.18, 0.12, 0.15], DIM, { r: 0.04 }); else {
        S.turned([-0.08, 0, 0.38], [0, 1, 0], [[-0.13, 0], [-0.13, 0.10], [-0.10, 0.125], [0.10, 0.125], [0.13, 0.10], [0.13, 0]], n + 4, [DIM, STEEL, DIM, STEEL, DIM], { sharp: [1, 2, 3, 4] }).turned([0.12, 0, 0.36], [0, 1, 0], [[-0.12, 0], [-0.12, 0.085], [-0.10, 0.105], [0.10, 0.105], [0.12, 0.085], [0.12, 0]], n + 2, DIM, { sharp: [1, 2, 3, 4] }).block([0.02, 0, 0.42], [0.14, 0.095, 0.06], DIM, { r: 0.02 });
        for (let i = 0; i < (lod ? 4 : 8); i++) S.block([0.07 + i * (lod ? 0.018 : 0.009), 0, 0.50 + i * (lod ? 0.044 : 0.022)], [0.092, 0.100, 0.0045], STEEL, { r: 0.003, lean: -0.38 });
        S.block([0.105, 0, 0.58], [0.065, 0.07, 0.10], DIM, { r: 0.01, lean: -0.38 }).block([0.15, 0, 0.69], [0.085, 0.085, 0.025], DIM, { r: 0.015, lean: -0.38 });
    }
    if (mid) {
        const k = lod ? 4 : 8;
        for (const s of [-1, 1]) S.tube([[0.72, s * 0.085, R], [0.40, s * 0.075, 0.95]], [0.025, 0.021], k, BRIGHT).tube([[0.38, s * 0.03, 0.80], [0.20, s * 0.11, 0.52], [-0.18, s * 0.12, 0.34]], 0.018, k, BLACK).tube([[-0.68, s * 0.10, R], [-0.18, s * 0.10, 0.36]], 0.022, k, SATIN);
        for (const s of [-0.05, 0.05]) S.tube([[0.20, s, 0.60], [0.31, s, 0.52], [0.27, s * 1.4, 0.26], [0.05, -0.06 + s * 0.6, 0.20], [-0.26, -0.13, 0.235]], 0.019, k, BRIGHT);
        S.turned([-0.80, -0.165, 0.42], [1, 0.03, -0.36], [[0, 0.02], [0.01, 0.045], [0.46, 0.045], [0.56, 0.02]], lod ? 6 : 12, BRIGHT).tube([[-0.05, 0.07, 0.28], [-0.12, 0.23, 0.0]], 0.011, 5, DIM);
        S.block([-0.915, 0, 0.785], [0.016, 0.06, 0.026], RED, { r: 0.01 }).block([-0.94, 0, 0.60], [0.005, 0.095, 0.075], PLATE, { r: 0.003, lean: -0.3 }).tube([[-0.84, 0, 0.76], [-0.93, 0, 0.60]], 0.016, 5, SATIN);
        S.grid(Array.from({ length: lod ? 3 : 6 }, (_, j) => { const a = 0.9 + j * (lod ? 0.55 : 0.22); return Array.from({ length: 5 }, (_, i) => { const t = (i - 2) / 2, r = R + 0.03 - 0.02 * t * t; return [0.72 + cos(a) * r, t * 0.066, R + sin(a) * r]; }); }), { of: PAINT });
    }
    return { ...S.bake(), length: 1.98, width: 0.78, tall: 1.25 };
}

/** A bicycle such as stands about: a low frame, mudguards, a rack; `basket`: one before it. */
function bicycle(lod, basket) {
    const S = new Shape(), R = 0.335, n = [26, 16, 10][min(lod, 2)], k = [7, 5, 3][min(lod, 2)], near = lod === 0, hub = [-0.53, 0, R], head = [0.36, 0, 0.80], foot = [-0.07, 0, 0.29], seat = [-0.22, 0, 0.80], fork = [0.53, 0, R];
    for (const x of [fork[0], hub[0]]) {
        S.grid(Array.from({ length: near ? 6 : 4 }, (_, j) => { const a = j * TAU / (near ? 5 : 3); return ringOf(x, R, R - 0.017 + 0.017 * cos(a), n).map(([X, Z]) => [X, 0.017 * sin(a), Z]); }), { of: TYRE, wrap: true });
        if (lod < 2) S.grid([[-0.010, -0.036], [0.010, -0.036], [0.008, -0.050], [-0.008, -0.050], [-0.010, -0.036]].map(([y, d]) => ringOf(x, R, R + d + 0.002, n).map(([X, Z]) => [X, y, Z])), { of: BRIGHT, wrap: true });
        for (let i = 0; i < (near ? 20 : 8); i++) { const a = i * TAU / (near ? 20 : 8), b = a + (i % 2 ? 0.5 : -0.5) * 0.7; S.tube([[x + cos(b) * 0.02, (i % 4 < 2 ? 1 : -1) * 0.025, R + sin(b) * 0.02], [x + cos(a) * (R - 0.045), 0, R + sin(a) * (R - 0.045)]], near ? 0.0014 : 0.003, 3, STEEL, false); }
        S.turned([x, 0, R], [0, 1, 0], [[-0.045, 0], [-0.045, 0.012], [0.045, 0.012], [0.045, 0]], k, STEEL);
        // Mudguards.
        const [a0, a1] = x > 0 ? [0.35, 2.75] : [0.15, 3.3], m = near ? 9 : 5;
        S.grid(Array.from({ length: m + 1 }, (_, j) => { const a = a0 + (a1 - a0) * j / m; return [-1, 0, 1].map((t) => { const r = R + 0.022 - 0.010 * t * t; return [x + cos(a) * r, t * 0.024, R + sin(a) * r]; }); }), { of: PAINT });
    }
    const pipe = (pts, r, of = PAINT) => S.tube(pts, r, k, of);
    pipe([[0.33, 0, 0.90], head, [0.385, 0, 0.72]], 0.019);
    pipe([[0.375, 0, 0.74], [0.22, 0, 0.52], [0.06, 0, 0.36], foot], 0.017); pipe([[0.35, 0, 0.83], [0.10, 0, 0.60], [-0.15, 0, 0.52]], 0.013); pipe([foot, seat], 0.016);
    for (const y of [-1, 1]) { pipe([[0.39, y * 0.03, 0.70], [0.44, y * 0.045, 0.58], [fork[0], y * 0.045, R]], 0.010); pipe([[-0.07, y * 0.03, 0.29], [hub[0], y * 0.05, R]], 0.008); pipe([[-0.17, y * 0.02, 0.60], [hub[0], y * 0.05, R]], 0.007); if (lod < 2) pipe([[hub[0], y * 0.055, R], [-0.60, y * 0.055, 0.74]], 0.004, STEEL); }
    pipe([seat, [-0.245, 0, 0.90]], 0.012, STEEL);
    shell(S, [[-0.37, 0.915, 0.06, 0.018], [-0.33, 0.925, 0.095, 0.032], [-0.24, 0.925, 0.085, 0.030], [-0.12, 0.925, 0.035, 0.022], [-0.07, 0.922, 0.018, 0.012]], near ? 12 : 7, BLACK);
    pipe([[0.325, 0, 0.90], [0.31, 0, 1.0], [0.33, 0, 1.03]], 0.012, STEEL); S.tube([[0.12, -0.27, 1.05], [0.24, -0.25, 1.05], [0.34, -0.09, 1.035], [0.34, 0.09, 1.035], [0.24, 0.25, 1.05], [0.12, 0.27, 1.05]], 0.011, k, BRIGHT);
    for (const y of [-1, 1]) { S.tube([[0.10, y * 0.272, 1.05], [0.21, y * 0.255, 1.05]], 0.016, k, SATIN); if (near) S.tube([[0.27, y * 0.21, 1.04], [0.25, y * 0.27, 1.025], [0.16, y * 0.30, 1.02]], 0.005, 4, STEEL); }
    // Chain case, cranks, pedals, the stand; a rack, a lamp, a red eye.
    S.block([-0.30, -0.058, 0.325], [0.27, 0.012, 0.045], PAINT, { r: 0.010, lean: -0.08 }).turned([foot[0], -0.05, foot[2]], [0, -1, 0], [[0, 0.085], [0.02, 0.085], [0.022, 0.07], [0.022, 0]], near ? 16 : 8, PAINT, { sharp: [1] });
    for (const s of [-1, 1]) { const e = [foot[0] + s * 0.115, s * 0.085, foot[2] - s * 0.12]; S.tube([[foot[0], s * 0.075, foot[2]], e], 0.009, k, STEEL).block([e[0], s * 0.135, e[2]], [0.045, 0.042, 0.011], BLACK, { r: 0.006 }); }
    S.tube([[hub[0], 0.055, R - 0.02], [hub[0] - 0.03, 0.16, 0.0]], 0.008, k, STEEL);
    if (lod < 2) {
        for (const y of [-0.06, 0, 0.06]) S.tube([[-0.34, y, 0.745], [-0.76, y, 0.745]], 0.005, 4, STEEL); for (const x of [-0.36, -0.56, -0.75]) S.tube([[x, -0.062, 0.744], [x, 0.062, 0.744]], 0.005, 4, STEEL);
        S.block([-0.80, 0, 0.66], [0.014, 0.028, 0.02], RED, { r: 0.006 });
        S.turned([0.44, 0, 0.79], [1, 0, -0.1], [[0, 0.012], [0.01, 0.028], [0.05, 0.032], [0.056, 0.026], [0.06, 0]], near ? 12 : 7, [SATIN, SATIN, BRIGHT, WHITE]);
        if (basket) {
            const ring = (z, g) => [[0.40, -0.14 - g], [0.68 + g * 2, -0.12 - g], [0.68 + g * 2, 0.12 + g], [0.40, 0.14 + g], [0.40, -0.14 - g]].map(([x, y]) => [x, y, z]), t = near ? 0.0028 : 0.005, zs = near ? [0.84, 0.88, 0.92, 0.96, 1.0, 1.04, 1.08] : [0.84, 0.92, 1.0, 1.08];
            zs.forEach((z, i) => S.tube(ring(z, 0.035 * i / (zs.length - 1)), i === zs.length - 1 ? 0.006 : t, 3, STEEL, false));
            for (let i = 0; i < (near ? 26 : 12); i++) { const a = ring(0.84, 0), b = ring(1.08, 0.035), u = i / (near ? 26 : 12) * 4, j = min(3, Math.floor(u)), f = u - j, P = (q) => [0, 1, 2].map((c) => q[j][c] + (q[j + 1][c] - q[j][c]) * f); S.tube([P(a), P(b)], t, 3, STEEL, false); }
            S.block([0.54, 0, 0.838], [0.14, 0.12, 0.004], SATIN, { r: 0 });
        }
    }
    return { ...S.bake(), length: 1.75, width: 0.56, tall: 1.1 };
}

/** A cloth over it, down to the sills, gathered over mirrors and roof edges. `name`: the car under it, or 'scooter'. */
function covered(name, lod) {
    const S = new Shape(), cloth = stuff([255, 255, 255], 14, 1), n = [44, 28, 16, 8][lod], fold = (a, k) => 0.5 * sin(a * 13 + k) + 0.5 * sin(a * 29 + 2.3 * k);
    if (name === 'scooter') {
        // From tail to front wheel, each a bow over seat or handlebar down to a hand above the ground.
        const m = max(6, n / 3 | 0), bows = [[-1.0, 0.50, 0.12, 0.20], [-0.97, 0.70, 0.17, 0.25], [-0.80, 0.785, 0.17, 0.29], [-0.45, 0.79, 0.17, 0.31], [-0.15, 0.80, 0.18, 0.33], [0.05, 0.93, 0.26, 0.35], [0.20, 1.10, 0.34, 0.36], [0.32, 1.12, 0.33, 0.35], [0.46, 0.99, 0.22, 0.31], [0.70, 0.74, 0.14, 0.26], [0.90, 0.60, 0.11, 0.22], [0.96, 0.45, 0.09, 0.19]];
        const bow = ([x, z, w, low], j) => Array.from({ length: m + 1 }, (_, i) => { const t = 2 * i / m - 1, a = abs(t), side = smooth(0.38, 1, a), y = Math.sign(t) * (a < 0.4 ? w * a / 0.4 : w + (low - w) * side), h = 0.12 + 0.02 * fold(j * 0.6 + i, 3); return [x * (1 + 0.02 * side * fold(j, i)), y * (1 + 0.10 * side * fold(j * 0.9, 2 + Math.sign(t))), a < 0.4 ? z - 0.05 * (a / 0.4) ** 3 : z - 0.05 + (h - z + 0.05) * (a - 0.4) / 0.6]; });
        const rows = bows.map(bow), shut = (r, d) => r.map(([, y, z]) => [d, y * 0.96, min(z, 0.14)]);
        return { ...S.grid([shut(rows[0], -1.02), ...rows, shut(rows.at(-1), 0.99)], { of: cloth, flip: true }).bake(), length: 2.0, width: 0.72, tall: 1.13 };
    }
    const K = KINDS[name], L = K.l / 2, W = K.w / 2, belt = curve(K.belt), roof = curve(K.roof);
    const sec = (f, r, w, d, z) => Array.from({ length: n }, (_, i) => { const a = i * TAU / n, c = cos(a), s = sin(a), e = 2 / 3.4, x = (f + r) / 2 + (f - r) / 2 * Math.sign(c) * abs(c) ** e, y = w * Math.sign(s) * abs(s) ** e; void d; return [x, y, z(x, a)]; });
    const [gf, gr, gw] = K.g0, [tf, tr, tw] = K.g1, wave = (row, k) => row.map(([x, y, z], i) => { const a = i * TAU / n, f = fold(a, 2.1) * k; return [x * (1 + f), y * (1 + 1.6 * f), z]; });
    const rows = [wave(sec(L + 0.05, -L - 0.05, W + 0.03, 0, (x, a) => 0.10 + 0.03 * fold(a, 5)), 0.012), wave(sec(L + 0.04, -L - 0.04, W + 0.035, 0, (x) => 0.2 + (belt(x) - 0.2) * 0.45), 0.007), wave(sec(L - 0.01, -L + 0.01, W + 0.02, 0, (x) => belt(x) - 0.03), 0.003), sec(L - 0.16, -L + 0.12, W - 0.06, 0, (x) => belt(x) + 0.045),
        sec(gf + 0.12, max(gr - 0.02, -L + 0.20), gw + 0.02, 0, (x) => belt(x) + 0.10), sec((gf + tf) / 2 + 0.05, (gr + tr) / 2, (gw + tw) / 2 + 0.035, 0, (x) => (belt(x) + roof(x)) / 2 + 0.02), sec(tf + 0.02, tr, tw + 0.02, 0, (x) => roof(x) - 0.035), sec(tf - 0.2, tr + 0.2, tw * 0.6, 0, (x) => roof(x) + 0.012), sec(tf - 0.5, tr + 0.5, 0, 0, (x) => roof(x) + 0.018)];
    return { ...S.grid(rows, { of: cloth, wrap: true }).bake(), length: K.l + 0.1, width: K.w + 0.06, tall: roof(0) + 0.02 };
}

// ---- the park -------------------------------------------------------------------------------------

const made = new Map(), keep = (key, f) => { let v = made.get(key); if (!v) made.set(key, v = f()); return v; };
function wheelOf(name, lod) { const K = KINDS[name]; return keep(`wheel ${K.R} ${K.tw} ${K.rim} ${lod}`, () => Object.assign(wheel(K.R, K.tw, K.rim, lod), { name: 'wheel' })); }
/** What there is: cars, `scooter`, `basket` (one with a basket), `cub`, `motorcycle`, `bicycle` and, with a basket, `shopper`; `cover:` before a car's name or `scooter`: it under its cloth. @param {number} lod 0 beside one … 3 far. Worked out once and kept. */
export function vehicle(name, lod) {
    return keep(`${name} ${lod}`, () => Object.assign(name.startsWith('cover:') ? covered(name.slice(6), lod) : name === 'scooter' ? scooter(lod) : name === 'basket' ? scooter(lod, true) : name === 'cub' ? cub(lod) : name === 'motorcycle' ? motorcycle(lod) : name === 'bicycle' || name === 'shopper' ? bicycle(lod, name === 'shopper') : carShape(name, lod), { name }));
}
