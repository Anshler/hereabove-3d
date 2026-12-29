/**
 * The pictures on the plants' cards (geo/flora.js CELLS), drawn in code. They carry no colour of their own, only
 * what the season's colours are laid over (shaders/flora.glsl.js): r how light a spot is (veins, a leaf's fold,
 * leaves over others) · g one number per leaf, which turns it a little its own way · b bark, or a flower's petals ·
 * a coverage. The mipmaps keep each picture's covered share, so foliage does not thin out with distance.
 * No three.js, no DOM: runs in a worker (flora-worker.js) and in Node.
 * @module render/flora-atlas
 */
import { CELLS } from '../geo/flora.js';

const TAU = 2 * Math.PI, UP = Math.PI / 2, { sin, cos, abs, sqrt, min, max, floor, ceil } = Math;
const clamp = (x, a, b) => min(b, max(a, x));
/** A leaf's half width along its length, widest at `peak`; other outlines are the radius by angle from the leaf's axis. */
const outline = (peak, tip) => Float32Array.from({ length: 65 }, (_, i) => { const t = i / 64; return t < peak ? sqrt(1 - (1 - t / peak) ** 2) : (1 - (1 - (1 - t) / (1 - peak)) ** 2) ** tip; });
const polar = (f) => Float32Array.from({ length: 129 }, (_, i) => f((i / 128 - 0.5) * TAU));
const OVATE = outline(0.36, 0.85), LANCE = outline(0.42, 1), ROUND = outline(0.5, 0.5);
const LOBED = polar((a) => max(...[[0, 1], [0.92, 0.9], [1.85, 0.62]].map(([m, h]) => h * (1 - (abs(abs(a) - m) / 0.62) ** 0.85) + 0.02), 0.3));
const FAN = polar((a) => (abs(a) > 1.12 ? 0.06 : (0.94 + 0.05 * cos(a * 11)) * (abs(a) < 0.07 ? 0.72 : 1)));
const FLOWER = polar((a) => 0.5 + 0.5 * abs(cos(a * 2.5)) ** 0.55), DAISY = polar((a) => 0.72 + 0.28 * abs(cos(a * 5.5))), PAD = polar((a) => (abs(a) > 2.93 ? 0.2 : 0.96 + 0.04 * cos(a * 7)));

/**
 * Draws the atlas, a picture at a time.
 * @param {number} unit pixels per grid unit (a power of two)
 * @returns {Generator<null, {width:number, height:number, levels:Uint8Array[]}>} rows from the bottom up
 */
export function* atlasSteps(unit) {
    const fine = unit > 200, W = 8 * unit, H = 4 * unit, px = new Uint8Array(W * H * 4);
    let seed = 1, X0 = 0, Y0 = 0, X1 = 0, Y1 = 0;             // the picture being drawn, in pixels
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647, off = (v) => (rnd() - 0.5) * v;
    /** Calls paint(i, dx, dy) for the pixels round a line of the picture (units), `r` pixels about; dx, dy from its start. */
    const each = (x0, y0, x1, y1, r, paint) => {
        const ax = X0 + x0 * unit, ay = Y0 + y0 * unit, bx = X0 + x1 * unit, by = Y0 + y1 * unit;
        const i0 = max(X0 + 1, floor(min(ax, bx) - r)), i1 = min(X1 - 2, ceil(max(ax, bx) + r)), j1 = min(Y1 - 2, ceil(max(ay, by) + r));
        for (let j = max(Y0 + 1, floor(min(ay, by) - r)); j <= j1; j++) for (let i = i0; i <= i1; i++) paint(4 * (j * W + i), i + 0.5 - ax, j + 0.5 - ay);
    };
    /** Lays paint of coverage `a` over a pixel; just outside a leaf (`a` a little under 0) falls its shade. */
    const lay = (o, a, shade, tone, id, wood) => {
        const was = px[o + 3];
        if (a <= 0) { if (a > -shade && was) px[o] *= 0.9; return; }
        a = min(1, a);
        const k = was ? a : 1;
        px[o] += (clamp(tone, 0, 1) * 255 - px[o]) * k;
        px[o + 1] += (id * 255 - px[o + 1]) * k;
        px[o + 2] += (wood * 255 - px[o + 2]) * k;
        px[o + 3] = max(was, was + (255 - was) * a);
    };
    /** A leaf with a midrib from its stalk along `ang`, `l` long and `w` wide. */
    const leaf = (x, y, ang, l, w, shape, tone, wood = 0) => {
        const c = cos(ang), s = sin(ang), L = l * unit, h = w * unit / 2, id = rnd();
        each(x, y, x + c * l, y + s * l, h + 1, (o, dx, dy) => {
            const u = (dx * c + dy * s) / L, v = dy * c - dx * s, t = abs(v) / h;
            if (u > 0 && u < 1) lay(o, (shape[u * 64 | 0] - t) * h + 0.5, h * 0.35 + 0.5, tone + (v > 0 ? 0.07 : -0.07) + 0.1 * (u - 0.5) + (h < 4 ? 0 : t < max(0.6 / h, 0.07) ? 0.16 : ((u * 6.5 - t * 1.4 + 4) % 1) < 0.2 ? 0.05 : 0), id, wood);
        });
    };
    /** A leaf or flower about a middle; `eye`: how dark its heart is. */
    const star = (x, y, ang, r, shape, tone, wood = 0, eye = 0) => {
        const R = r * unit, id = rnd();
        each(x, y, x, y, R + 1, (o, dx, dy) => {
            const d = sqrt(dx * dx + dy * dy), a = Math.atan2(dy, dx) - ang;
            if (d < R + 1) lay(o, shape[(((a / TAU + 0.5) % 1 + 1) % 1) * 128 | 0] * R - d + 0.5, R * 0.2 + 0.5, eye ? tone + 0.3 * (d / R - 0.55) - (d < R * 0.2 ? eye : 0) : tone + 0.1 * (d / R - 0.5) + 0.06 * Math.sign(sin(a * 3)), id, wood);
        });
    };
    /** A tapering line. */
    const line = (x0, y0, x1, y1, w0, w1, tone, id, wood = 0) => {
        const dx = (x1 - x0) * unit, dy = (y1 - y0) * unit, l = sqrt(dx * dx + dy * dy) || 1, r0 = w0 * unit / 2, r1 = w1 * unit / 2, most = max(r0, r1) + 0.85;
        each(x0, y0, x1, y1, most, (o, ex, ey) => {
            const side = (dx * ey - dy * ex) / l;
            if (abs(side) > most) return;
            const t = clamp((ex * dx + ey * dy) / (l * l), 0, 1), vx = ex - dx * t, vy = ey - dy * t, r = r0 + (r1 - r0) * t, q = r + 0.85 - sqrt(vx * vx + vy * vy);
            if (q > 0) lay(o, min(1, q) * min(1, r * 1.6 + 0.35), 0, tone + 0.16 * side / max(r, 0.6), id, wood);
        });
    };
    /** A bent line through a control point, `up` lighter at its end. */
    const curve = (x0, y0, cx, cy, x1, y1, w0, w1, tone, wood = 0, up = 0) => {
        const id = wood ? 0.5 : rnd();
        for (let k = 1, x = x0, y = y0; k <= 5; k++) {
            const t = k / 5, s = 1 - t, nx = s * s * x0 + 2 * s * t * cx + t * t * x1, ny = s * s * y0 + 2 * s * t * cy + t * t * y1;
            line(x, y, nx, ny, w0 + (w1 - w0) * (t - 0.2), w0 + (w1 - w0) * t, tone + up * t, id, wood);
            x = nx; y = ny;
        }
    };
    /** Bare branches that fork `depth` times, a bud at every end (a leaf's colour: brown in winter, green before the leaves). */
    const twig = (x, y, ang, l, w, depth, spread = 0.5, bud = 0.012) => {
        const a = ang + off(0.4), x1 = x + cos(a) * l, y1 = y + sin(a) * l;
        curve(x, y, x + cos(ang) * l * 0.5, y + sin(ang) * l * 0.5, x1, y1, w, w * 0.6, 0.45, 1);
        if (depth <= 0) leaf(x1, y1, a, bud, bud * 0.6, OVATE, 0.62);
        for (let i = depth <= 0 ? 0 : rnd() < 0.5 ? 3 : 2; i > 0; i--) {
            const t = i === 1 ? 1 : 0.35 + 0.5 * rnd();
            twig(x + (x1 - x) * t, y + (y1 - y) * t, a + (i % 2 ? 1 : -1) * spread * (0.6 + 0.7 * rnd()), l * (0.62 + 0.16 * rnd()), w * 0.58, depth - 1, spread, bud);
        }
    };
    /** Leaves [x, y, angle, size, depth, tone] from the back to the front, the front ones lighter. */
    const paint = (list, draw, from = 0.3, to = 0.66) => list.sort((a, b) => a[4] - b[4]).forEach((q, i) => draw(...q.slice(0, 4), from + (to - from) * i / list.length + (q[5] ?? 0)));
    /** A spray: a stalk with side twigs and leaves alternating along them. */
    const spray = (sides, gap, draw, angle = 0.9, from, to) => {
        const list = [], hang = (x0, y0, x1, y1, w) => {
            curve(x0, y0, (x0 + x1) / 2 + off(0.05), (y0 + y1) / 2, x1, y1, w, w * 0.35, 0.42, 1);
            const a = Math.atan2(y1 - y0, x1 - x0), n = max(2, Math.round(Math.hypot(x1 - x0, y1 - y0) / gap));
            for (let i = 1; i <= n; i++) { const t = 0.18 + 0.82 * i / n; list.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, a + (i === n ? 0 : i % 2 ? 1 : -1) * angle * (0.75 + 0.5 * rnd()), 0.8 + 0.4 * rnd(), rnd()]); }
        }, top = 0.46 + 0.08 * rnd();
        hang(0.5, 0, top, 0.8, 0.016);
        for (let i = 0; i < sides; i++) {
            const t = 0.1 + 0.66 * (i + 0.5 * rnd()) / sides, l = 0.44 * (1 - 0.45 * t) * (0.55 + 0.6 * rnd()), a = UP - (i % 2 ? 1 : -1) * (0.5 + 0.7 * rnd()), x = 0.5 + (top - 0.5) * t;
            hang(x, 0.8 * t, x + cos(a) * l, 0.8 * t + sin(a) * l, 0.01);
        }
        paint(list, draw, from, to);
    };
    /** Balls of small leaves [x, y, r], light above and dark below, over the middle (y) of a crown `h` high. */
    const balls = (list, l, y0, h, many = 0.72, rag = 0.24) => {
        for (const [x, y, r] of list) {
            paint(Array.from({ length: Math.round(many * 15.7 * r * r / (l * l)) }, () => {
                const a = rnd() * TAU, d = sqrt(rnd()) * (0.88 + rag * rnd());
                return [x + cos(a) * d * r, y + sin(a) * d * r * 0.88, a + off(2.2), 0.75 + 0.5 * rnd(), rnd() - d * 0.4, 0.24 * sin(a) * d + 0.26 * (y - y0) / h];
            }), (bx, by, a, s, t) => leaf(bx, by, a, l * s, l * 0.6 * s, OVATE, t), 0.28, 0.58);
        }
    };
    /** A crown: balls round an egg (middle x, y, w wide, h high, balls of r), sky between them. */
    const crown = (x, y, w, h, n, r = 0.16) => Array.from({ length: n }, (_, i) => {
        const v = 1 - 1.9 * (i + 0.5) / n, a = i * 2.39996 + 0.8 * rnd(), q = w * r * (0.7 + 0.6 * rnd());
        return [x + cos(a) * sqrt(max(0, 1 - abs(v + 0.12) ** 2.4)) * (w / 2 - q) * (0.72 + 0.44 * rnd()), y + v * (h / 2 - q) + off(0.09) * h, q];
    });
    const needles = (x, y, ang, n, l, w, spread, tone) => { for (; n > 0; n--) { const a = ang + off(2 * spread), k = l * (0.75 + 0.4 * rnd()); line(x, y, x + cos(a) * k, y + sin(a) * k, w, w * 0.5, tone + 0.22 * (rnd() - 0.4), rnd()); } };
    const fir = (x, h, w, tiers, fans) => {
        line(x, 0, x, h, w * 0.05, 0.002, 0.35, 0.5, 1);
        for (let i = 0; i < tiers; i++) {
            const t = i / tiers, z = h * (0.05 + 0.93 * t), r = w / 2 * (1 - t) ** 0.8 * (0.8 + 0.35 * rnd()) + 0.004, l = h / tiers * 1.5;
            for (let q = 0; q < fans; q++) {
                const s = 2 * q / (fans - 1) - 1, tone = 0.3 + 0.3 * t + 0.1 * rnd() - 0.07 * abs(s), y = z - abs(s) * r * 0.42;
                curve(x, z, x + s * r * 0.5, z + 0.01, x + s * r, y, l * 0.55, l * 0.16, tone, 0, 0.08);
                needles(x + s * r, y, s * 0.9 - UP, 3, l * 0.7, max(0.004, l * 0.13), 0.7, tone);
            }
        }
    };
    /** Leaflets both ways along a bent rib from (x, y) through a control point. */
    const rib = (x0, y0, cx, cy, x1, y1, n, l, w, tone, droop) => {
        for (let i = 1; i <= n; i++) {
            const t = i / n, s = 1 - t, x = s * s * x0 + 2 * s * t * cx + t * t * x1, y = s * s * y0 + 2 * s * t * cy + t * t * y1, a = Math.atan2(s * (cy - y0) + t * (y1 - cy), s * (cx - x0) + t * (x1 - cx)), k = l * sin(Math.PI * (0.1 + 0.86 * t)) ** 0.7 * (0.85 + 0.25 * rnd());
            for (const d of [-1, 1]) { const b = a + d * (0.85 - 0.45 * t), ex = x + cos(b) * k, ey = y + sin(b) * k; curve(x, y, (x + ex) / 2, (y + ey) / 2, ex - droop[0] * k, ey - droop[1] * k, w, w * 0.2, tone + 0.06 * d + 0.14 * rnd(), 0, 0.12); }
        }
        curve(x0, y0, cx, cy, x1, y1, w * 1.2, w * 0.4, 0.7);
    };
    const blades = (n, w) => { for (; n > 0; n--) { const x = 0.08 + 0.84 * rnd(), h = (0.3 + 0.66 * rnd()) * (1 - 0.6 * abs(x - 0.5)), s = off(0.34); curve(x, 0, x + s * 0.2, h * 0.6, clamp(x + s, 0.03, 0.97), h, w, 0.003, 0.2 + 0.14 * rnd(), 0, 0.46); } };
    /** Things strewn over a patch without an outline. */
    const strewn = (n, draw, arms = 0.38) => { for (let i = 0; i < n; i++) { const a = rnd() * TAU, d = 0.46 * rnd() ** 0.7 * (1 - arms + arms * sin(a * 3)); draw(0.5 + cos(a) * d, 0.5 + sin(a) * d, i); } };

    const draw = {
        leaves: () => spray(6, 0.058, (x, y, a, s, t) => leaf(x, y, a, 0.135 * s, 0.07 * s, OVATE, t), 0.95),
        glossy: () => spray(6, 0.05, (x, y, a, s, t) => leaf(x, y, a, 0.15 * s, 0.058 * s, LANCE, t), 0.85),
        lobed: () => spray(6, 0.08, (x, y, a, s, t) => star(x + cos(a) * 0.07, y + sin(a) * 0.07, a, 0.105 * s, LOBED, t), 0.95),
        small: () => spray(8, 0.036, (x, y, a, s, t) => leaf(x, y, a, 0.088 * s, 0.044 * s, OVATE, t)),
        fans: () => spray(5, 0.075, (x, y, a, s, t) => star(x + cos(a) * 0.05, y + sin(a) * 0.05, a, 0.135 * s, FAN, t), 1.1),
        blossom: () => spray(8, 0.043, (x, y, a, s, t) => star(x + cos(a) * 0.04 * s, y + sin(a) * 0.04 * s, a, 0.041 * s, FLOWER, t + 0.16, 0, 0.22), 1.5, 0.42),
        needles: () => spray(6, 0.075, (x, y, a, s, t) => needles(x, y, a, 15, 0.155 * s, 0.0085, 0.85, t), 0.35),
        bough() {
            curve(0.5, 0, 0.5, 0.5, 0.5, 0.96, 0.022, 0.006, 0.4, 1);
            // (Twigs of all lengths, sagging, their needles close together: no two alike, or a bough is a comb.)
            for (let i = 0; i < 50; i++) { const t = (i + 0.7 * rnd()) / 50, l = 0.42 * (1 - t) ** 0.7 * (0.45 + 0.6 * rnd()) + 0.035, a = UP - (i % 2 ? 1 : -1) * (0.95 - 0.35 * t + off(0.4)), y = 0.02 + 0.9 * t, x1 = 0.5 + cos(a) * l, y1 = y + sin(a) * l - 0.10 * l; rib(0.5, y, (0.5 + x1) / 2, (y + y1) / 2 + 0.07 * l, x1, y1, ceil(l / 0.013), 0.036 + 0.014 * rnd(), 0.009, 0.24 + 0.34 * rnd(), [0, 0]); }
        },
        twigs() { for (const a of [-0.2, 0.25]) twig(0.5, 0, UP + a, 0.31, 0.012, unit < 200 ? 3 : 4, 0.42, 0.019); },
        // (With room for them the leaves are half as long, their balls smaller and ragged, and sky shows between: these stand behind trees whose leaves are real.)
        clump: () => (fine ? balls(crown(0.5, 0.5, 0.88, 0.86, 26, 0.105), 0.030, 0.5, 1.4, 0.62, 0.62) : balls(crown(0.5, 0.5, 0.94, 0.94, 10, 0.18), 0.062, 0.5, 1.4)),
        clumpSmall: () => (fine ? balls(crown(0.5, 0.5, 0.90, 0.86, 30, 0.095), 0.023, 0.5, 1.4, 0.60, 0.62) : balls(crown(0.5, 0.5, 0.96, 0.94, 13, 0.155), 0.043, 0.5, 1.4)),
        clumpTwigs() { for (let i = -2; i < 3; i++) twig(0.5 + 0.05 * i, 0.04, UP - i * 0.36, 0.27 - 0.02 * abs(i), 0.010, unit < 200 ? 3 : 4, 0.42, 0.016); },
        clumpNeedles: () => paint(Array.from({ length: 62 }, () => { const a = rnd() * TAU, d = 0.4 * sqrt(rnd()); return [0.5 + cos(a) * d, 0.42 + sin(a) * d * 0.72, UP + off(1.4) - cos(a) * d * 1.6, 1, rnd() - sin(a) * d, 0.6 * sin(a) * d]; }), (x, y, a, s, t) => needles(x, y, a, 13, 0.115, 0.012, 1, t)),
        ivy() { for (let i = 0; i < 4; i++) curve(0.1, 0.2 * i + 0.2, 0.5, rnd(), 0.9, 0.2 * i + 0.2 * rnd(), 0.01, 0.005, 0.4, 1); strewn(170, (x, y, i) => star(x, y, Math.PI + off(1.3), 0.045 + 0.03 * rnd(), LOBED, 0.3 + 0.36 * i / 170), 0.12); },
        weed() { for (let i = 0; i < 26; i++) { const s = off(2); leaf(0.5 + s * 0.12, 0.01, UP - s * 1.05, 0.25 + 0.3 * rnd(), 0.055, LANCE, 0.32 + 0.3 * i / 26); } spray(4, 0.1, (x, y, a, s, t) => leaf(x, y, a, 0.12 * s, 0.045, LANCE, t)); },
        tree() { twig(0.5, 0, UP, 0.27, 0.045, 3); fine ? balls(crown(0.5, 0.59, 0.90, 0.78, 46, 0.10), 0.018, 0.59, 0.8, 0.6, 0.6) : balls(crown(0.5, 0.59, 0.94, 0.8, 21), 0.03, 0.59, 0.8, 0.66); },
        treeTall() {                                         // a fan of limbs, open between its clouds of leaves
            for (const s of [-1, -0.45, 0.1, 0.6, 1]) curve(0.5, 0, 0.5 + s * 0.05, 0.4, 0.5 + s * 0.27, 0.72 + 0.16 * rnd(), 0.034, 0.005, 0.42, 1);
            if (fine) balls(crown(0.5, 0.67, 0.84, 0.62, 36, 0.082), 0.017, 0.67, 0.6, 0.6, 0.6); else balls(crown(0.5, 0.67, 0.86, 0.62, 16, 0.115), 0.028, 0.67, 0.6);
        },
        treeBare: () => twig(0.5, 0, UP, 0.31, 0.042, 6, 0.55),
        treeCone: () => fir(0.5, 1, 0.5, 30, 7),
        treePalm() { curve(0.5, 0, 0.47, 0.4, 0.52, 0.72, 0.045, 0.028, 0.5, 1); for (let i = 0; i < 22; i++) { const a = Math.PI * (1.18 - 1.36 * i / 21), c = cos(a), s = sin(a); rib(0.52, 0.72, 0.52 + c * 0.24, 0.79 + s * 0.3, 0.52 + c * 0.42, 0.72 + s * 0.3 - 0.16 * abs(c), 16, 0.07, 0.012, 0.4 + 0.12 * s, [0, 0.6]); } },
        grass: () => blades(64, 0.015),
        seeds() { blades(50, 0.016); for (let i = 0; i < 8; i++) { const x = 0.15 + 0.7 * rnd(), h = 0.78 + 0.2 * rnd(), s = off(0.2); curve(x, 0, x + s * 0.1, h * 0.7, x + s, h, 0.01, 0.006, 0.5, 0, 0.3); for (let q = 0; q < 12; q++) leaf(x + s * (1 - 0.02 * q), h - 0.018 * q, UP + (q % 2 ? 0.5 : -0.5) - s, 0.045, 0.018, LANCE, 0.85); } },
        flowers() { blades(24, 0.014); for (let i = 0; i < 9; i++) { const x = 0.12 + 0.76 * (i + rnd()) / 9, h = 0.45 + 0.47 * rnd(), x1 = clamp(x + off(0.2), 0.08, 0.92); curve(x, 0, x, h * 0.6, x1, h, 0.01, 0.006, 0.4, 0, 0.2); star(x1, h, rnd() * TAU, 0.05 + 0.018 * rnd(), DAISY, 0.72, 1, 0.45); } },
        frond: () => rib(0.42, 0, 0.98, 0.95, 0.2, 1.92, 62, 0.42, 0.022, 0.42, [0.1, 0]),
        // (Half cells: 0…0.5 across.)
        maize() {
            line(0.25, 0, 0.25, 0.9, 0.022, 0.01, 0.42, 0.5);
            for (let i = 0; i < 13; i++) { const y = 0.05 + 0.06 * i, s = i % 2 ? 1 : -1, l = (0.12 + 0.10 * sin(Math.PI * (i + 1) / 14)) * (0.85 + 0.3 * rnd()); curve(0.25, y, 0.25 + s * l * 0.6, y + 0.17, 0.25 + s * l, y + 0.03 + 0.08 * rnd(), 0.030, 0.004, 0.26 + 0.026 * i, 0, 0.14); }
            for (let i = 0; i < 6; i++) line(0.25, 0.87, 0.25 + off(0.11), 0.93 + 0.05 * rnd(), 0.0045, 0.003, 0.5, 0.6, 1);
        },
        sunflower() {
            curve(0.25, 0, 0.24, 0.4, 0.26, 0.82, 0.02, 0.014, 0.44);
            for (let i = 0; i < 11; i++) { const y = 0.07 + 0.065 * i, s = i % 2 ? 1 : -1, a = UP - s * (1.25 + 0.4 * rnd()); line(0.25, y, 0.25 + s * 0.06, y + 0.02, 0.008, 0.006, 0.4, 0.5); leaf(0.25 + s * 0.05, y + 0.02, a, 0.15 + 0.03 * rnd(), 0.12, OVATE, 0.3 + 0.03 * i); }
            star(0.25, 0.865, 0.3, 0.115, DAISY, 0.78, 1, 0.55);
        },
        cereal() {
            for (let i = 0; i < 46; i++) { const x = 0.05 + 0.4 * rnd(), h = 0.26 + 0.14 * rnd(), s = off(0.16); curve(x, 0, x + s * 0.2, h * 0.6, clamp(x + s, 0.02, 0.48), h, 0.010, 0.003, 0.2 + 0.14 * rnd(), 0, 0.36); }
            for (let i = 0; i < 17; i++) { const x = 0.04 + 0.42 * (i + rnd()) / 17, h = 0.36 + 0.09 * rnd(), s = off(0.09); curve(x, 0, x + s * 0.1, h * 0.7, x + s, h, 0.006, 0.004, 0.42, 0, 0.2); for (let q = 0; q < 7; q++) leaf(clamp(x + s * (1 + 0.10 * q), 0.02, 0.48), h + 0.004 * q - 0.0016 * q * q, UP - Math.sign(s) * (0.4 + 0.2 * q) + (q % 2 ? 0.4 : -0.4), 0.026, 0.011, LANCE, 0.8); }
        },
        reed() {
            for (let i = 0; i < 26; i++) { const x = 0.06 + 0.38 * rnd(), h = 0.24 + 0.18 * rnd(), s = off(0.26); curve(x, 0, x + s * 0.15, h * 0.7, clamp(x + s, 0.02, 0.48), h * 0.92, 0.012, 0.003, 0.24 + 0.14 * rnd(), 0, 0.34); }
            for (let i = 0; i < 6; i++) { const x = 0.08 + 0.34 * (i + rnd()) / 6, h = 0.38 + 0.06 * rnd(), s = off(0.05); line(x, 0, x + s, h, 0.006, 0.004, 0.5, 0.4); for (let q = 0; q < 26; q++) leaf(x + s, h - 0.005 * q + 0.03, UP - 0.5 + (q % 2 ? 0.28 : -0.28), 0.018, 0.004, LANCE, 0.72, 1); }
        },
        lily() { for (const [x, y, r] of [[0.14, 0.15, 0.115], [0.36, 0.17, 0.095], [0.23, 0.36, 0.105], [0.41, 0.38, 0.07], [0.07, 0.36, 0.06]]) star(x, y, rnd() * TAU, r, PAD, 0.44 + 0.16 * rnd()); star(0.31, 0.27, 0.4, 0.048, DAISY, 0.86, 1, 0.2); },
        lotus() {
            for (let i = 0; i < 6; i++) { const x = 0.09 + 0.32 * (i * 5 % 6 + 0.5 * rnd()) / 6, h = 0.20 + 0.19 * rnd(); curve(x + off(0.03), 0, x, h * 0.5, x, h, 0.007, 0.006, 0.36, 0, 0.1); leaf(x - 0.075, h + 0.012, off(0.25), 0.15, 0.052, ROUND, 0.42 + 0.2 * rnd()); }
            curve(0.31, 0, 0.32, 0.2, 0.31, 0.4, 0.006, 0.005, 0.4); for (let q = 0; q < 5; q++) leaf(0.31, 0.39, UP + 0.45 * (q - 2), 0.075, 0.03, OVATE, 0.8 + 0.03 * q, 1);
        },
        litter: () => strewn(44, (x, y, i) => (i % 3 ? leaf(x, y, rnd() * TAU, 0.1, 0.05, OVATE, 0.45 + 0.2 * rnd()) : star(x, y, rnd() * TAU, 0.045, LOBED, 0.6))),
        petals: () => strewn(110, (x, y) => leaf(x, y, rnd() * TAU, 0.035, 0.024, ROUND, 0.6 + 0.3 * rnd())),
        row() { for (let i = 0; i < 9; i++) { const w = 0.24 + 0.12 * rnd(), h = 0.3 + 0.17 * rnd(); balls(crown(clamp(0.13 + 0.2 * (i + 0.5 * rnd()), w / 2 + 0.01, 1.99 - w / 2), h - 0.16, w, 0.32, 11), 0.026, h - 0.16, 0.32, 0.6); } balls(Array.from({ length: 18 }, (_, i) => [0.12 + 0.103 * i, 0.09, 0.08]), 0.03, 0.2, 0.2, 0.5); },
        rowCone() { for (let i = 0; i < 19; i++) fir(0.07 + 0.102 * (i * 7 % 19) + 0.02 * rnd(), 0.27 + 0.21 * rnd(), 0.135 + 0.04 * rnd(), 10, 5); },
        rowBare() { for (let i = 0; i < 11; i++) twig(0.12 + 0.176 * i, 0, UP, 0.12 + 0.05 * rnd(), 0.014, 5, 0.55); },
    };

    const levels = [px], cover = [], area = (c, u, w, fn) => { for (let y = c.y * u; y < (c.y + c.h) * u; y++) for (let o = 4 * (y * w + c.x * u), e = o + 4 * c.w * u; o < e; o += 4) fn(o); };
    for (const c of CELLS) {
        X0 = c.x * unit; Y0 = c.y * unit; X1 = X0 + c.w * unit; Y1 = Y0 + c.h * unit;
        seed = 1000 + cover.length * 77;
        draw[c.name]();
        // What shows between the leaves when the picture is blurred is more of the same, not black.
        let tone = 0, n = 0, solid = 0;
        area(c, unit, W, (o) => { if (px[o + 3] > 127) { solid++; if (px[o + 2] < 128) { tone += px[o]; n++; } } });
        cover.push(solid / (c.w * c.h * unit * unit));
        area(c, unit, W, (o) => { if (!px[o + 3]) { px[o] = n ? tone / n : 110; px[o + 1] = 128; } });
        yield null;
    }
    // Mipmaps: colours weighted by coverage; then each picture's alpha scaled until as much of it is solid as in the first.
    for (let u = unit / 2, from = px, w = W / 2; u >= 8; u /= 2, w /= 2) {
        const to = new Uint8Array(w * w * 2), q = [0, 4, 8 * w, 8 * w + 4];
        for (let o = 0; o < to.length; o += 4) {
            const x = o / 4 % w, i = 4 * (2 * floor(o / 4 / w) * 2 * w + 2 * x), k = q.map((d) => from[i + d + 3] + 1), t = k[0] + k[1] + k[2] + k[3];
            for (let a = 0; a < 3; a++) to[o + a] = (from[i + a] * k[0] + from[i + 4 + a] * k[1] + from[i + q[2] + a] * k[2] + from[i + q[3] + a] * k[3]) / t;
            to[o + 3] = t / 4 - 1;
        }
        const shown = to.slice();
        CELLS.forEach((c, n) => {
            const count = new Uint32Array(256);
            area(c, u, w, (o) => { count[to[o + 3]]++; });
            let t = 255;
            for (let sum = 0; t > 12 && (sum += count[t]) < cover[n] * c.w * c.h * u * u;) t--;
            area(c, u, w, (o) => { shown[o + 3] = min(255, to[o + 3] * 128 / t); });
        });
        levels.push(shown);
        from = to;
        yield null;
    }
    return { width: W, height: H, levels };
}
