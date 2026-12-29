/**
 * The small signs that somebody lives there: washing, dishes, flower boxes, shades and cages at the windows, garage doors, a lamp over the
 * door; on roofs water heaters, gardens, the bars of a storey still to come. How much of it is quarters.js's `life`; never people. All of it
 * touches the house, and is drawn from the house's own number.
 *
 * Pure.
 * @module geo/life
 */
import { BIT, DARK, FACE, MAT, PALE, STEEL, bars, fits, glow, hash, pick, shade, wire } from './town.js';
import { OLD } from './quarters.js';

const rgb = (s) => s.split(' ').map((h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)));
const WASH = rgb('e8e6df dfe3e6 e4e0d4 c9d3da 5f7390 9a4f48 d8cfae 4a4f57 b9a58a 7f9484'), DOORS = rgb('d9d6cc 8a8f90 6f5a46 b9b2a2 5b6a6e 7a4a3c'), BOX = rgb('8d5238 6b5946 a8623f 5c6468'), POST = rgb('9b3a2c 3f4a52 b9b2a4 4f6a58');
const fract = (v) => v - Math.floor(v);
/** The façade shader's hash1. */
export const hash1 = (x, y, z) => { const p = [fract(x * 0.1031), fract(y * 0.1030), fract(z * 0.0973)], d = p[0] * (p[1] + 33.33) + p[1] * (p[0] + 33.33) + p[2] * (p[2] + 33.33); return fract((p[0] + p[1] + 2 * d) * (p[2] + d)); };
/** The window the façade shader cuts in this bay and storey: half width, sill and head above the floor (m), or null. */
export function windowAt(b, kind, bay, fl, bw, hh, painted = false) {
    const seed = Math.floor(b.seed * 255), col = hash1(bay, seed, 4), of = (w, sill, t = Math.min(2.1, hh - 0.35)) => [w, sill, Math.max(t, sill + 0.3)];
    if (kind === FACE.classic) return of(Math.min(0.58, bw * 0.3), 0.42, Math.min(2.75, hh - 0.5));
    if (kind === FACE.house) return hash1(bay, fl, seed) > 0.9 || (!fl && col > 0.62) ? null : col < 0.32 ? of(0.36, 1.15) : of(Math.min(0.88, bw * 0.34), 0.85);
    if (kind === FACE.flats) return painted ? null : col < 0.4 ? of(0.34, 1.1) : of(Math.min(bw * 0.3, 0.85), 0.85);
    return null;
}

/** Washing on a line from A to B, `low` m deep at most. */
function washing(m, f, A, B, r, low) {
    const l = Math.hypot(B[0] - A[0], B[1] - A[1]), at = (a, z) => [A[0] + (B[0] - A[0]) * a / l, A[1] + (B[1] - A[1]) * a / l, A[2] - z];
    wire(f, PALE, A, B, 0.008);
    for (let a = 0.1 + 0.3 * r(1), k = 2; a < l - 0.35; k += 4) {
        const w = Math.min(0.28 + 0.5 * r(k), l - a - 0.05);
        m.as(pick(WASH, r(k + 1))).poly(at(a, 0), at(a + w, 0), at(a + w, low * (0.55 + 0.45 * r(k + 2))), at(a, low * (0.55 + 0.45 * r(k + 2))));
        a += w + 0.04 + (r(k + 3) < 0.3 ? 0.6 : 0.05);
    }
}
/** A satellite dish with its middle at (x, y, z), turned to where the satellites are. */
function dish(m, x, y, z, south, r) {
    const D = [0.29, south * 0.74, 0.61], U = [0, -south * 0.636, 0.772], R = [D[1] * U[2] - D[2] * U[1], D[2] * U[0] - D[0] * U[2], D[0] * U[1] - D[1] * U[0]], at = (a, b, c) => [0, 1, 2].map((i) => [x, y, z][i] + R[i] * a + U[i] * b + D[i] * c);
    const mid = m.as(shade(PALE, 0.94)).vert(...at(0, 0, -0.2 * r), ...D, 0, 0);
    for (let k = 0; k <= 10; k++) { const a = k * Math.PI / 5, i = m.vert(...at(Math.cos(a) * r, Math.sin(a) * r, 0), D[0] - 0.4 * R[0] * Math.cos(a), D[1] - 0.4 * U[1] * Math.sin(a), D[2] - 0.4 * U[2] * Math.sin(a), k * 0.1, 0); if (k) m.tri(mid, i - 1, i); }
    const eye = at(0, -0.1 * r, 0.75 * r), foot = at(0, -r, 0);
    m.as(DARK).box(eye[0], eye[1], eye[2] - 0.03, eye[2] + 0.03, 1, 0, 0.03, 0.03, true);
    return [foot, eye];
}

/**
 * What is on one wall (town.js relief): `at` (a, o): a metres along it, o out of it; `d`: how far off; `r`: its lots.
 * `fine`: sets a finer letter box down, near by.
 * @param {object} m the solid mesh @param {object} f the fine one
 */
export function wallLife(m, f, b, st, { at, L, d, i, kind, F, S, nx, ny, ux, uy, r, ground, plan, land, pots, props, fine = null }) {
    const { life } = st, bays = F[0] & 127, bw = L / Math.max(bays, 1), { floor, fh, g } = S, own = (k) => hash(b.seed * 431 + 7, k), lot = (a, k, q) => hash(a * 3.17 + k * 7.31 + q * 1.7, b.seed * 53 + i), hhOf = (k) => (k ? fh : g * fh);
    const first = b.shop || F.front === 3 ? 1 : 0, floors = Math.min(b.floors, 14);
    if (st.quarter === 'works' && L > 9 && S.H > 4.4 && r(30) < life.garage && (F.front || L > 18)) {      // gates
        const n = Math.max(1, Math.floor(L * 0.45 / 6)), h = Math.min(3.9, S.H - 0.9), c = pick(DOORS, own(3));
        for (let k = 0; k < n && d < 150; k++) { const a = L * (k + 0.5) / n; if (Math.abs(ground(...at(a, 0.6)) - b.low) < 0.8) m.as(c, MAT.ribs).box(...at(a, 0.04), b.low - 0.6, b.low + h, ux, uy, 1.75, 0.05).as(STEEL).box(...at(a, 0.07), b.low + h, b.low + h + 0.3, ux, uy, 1.9, 0.09); }
    }
    if (kind === FACE.blank || kind === FACE.tower || kind === FACE.office || kind === FACE.grid || b.sale) {
        if (b.sale && kind !== FACE.blank && d < 60) m.as(PALE).box(...at(L * 0.3, 0.03), b.low + 2.55, b.low + 3.35, ux, uy, Math.min(0.75, L * 0.2), 0.03, true).as([168, 60, 46]).box(...at(L * 0.3, 0.045), b.low + 2.65, b.low + 2.85, ux, uy, Math.min(0.65, L * 0.17), 0.03, true);
        return;
    }
    const balcony = F[2] & BIT.balcony && !b.rings[1], shaded = own(1) < life.shade, boxes = own(2) < life.box, tin = own(4) < 0.4;
    if (balcony && d < 70) for (let k = first || F.front ? 1 : 0; k < floors; k++) for (let a = 0; a < bays; a += 2) {
        // On a balcony, between two uprights.
        if (lot(a, k, 1) > life.cloth) continue;
        const a0 = Math.max(a * bw, 0.2) + 0.12, a1 = Math.min((a + 2) * bw, L - 0.2) - 0.12, z = floor(k), o = 1.0;
        if (a1 - a0 < 1) continue;
        for (const q of [a0, a1]) m.as(STEEL).rod(...at(q, o), z, z + 1.68, 0.014);
        washing(m, f, [...at(a0, o), z + 1.66], [...at(a1, o), z + 1.66], (q) => lot(a + q * 0.37, k, 2), 0.95);
    }
    let left = 46;
    if (!balcony && d < 66) for (let k = first; k < floors; k++) for (let a = 0; a < bays && left > 0; a++) {
        const w = windowAt(b, kind, a, k, bw, hhOf(k), !!(F[2] & BIT.painted) && kind === FACE.flats), door = kind === FACE.house && F[2] & BIT.painted && !k && a === Math.floor(bays / 2);
        if (!w || door) continue;
        const [hw, sill, head] = w, c = (a + 0.5) * bw, z = floor(k), caged = kind !== FACE.classic && k && lot(a, k, 3) < life.cage && d < 52;
        if (shaded && head + 0.2 < hhOf(k) + 0.1) {        // a slab or a sheet of tin over the window
            left--;
            if (tin) { const P = (s, o, h) => [...at(c + s * (hw + 0.14), o), z + h]; m.as(pick(st.cover.at(-1)[1], own(6)), MAT.seam, 30).poly(P(-1, 0, head + 0.34), P(1, 0, head + 0.34), P(1, 0.6, head + 0.06), P(-1, 0.6, head + 0.06)); } else m.as(shade(b.rgb, 0.92)).box(...at(c, 0.23), z + head + 0.06, z + head + 0.14, ux, uy, hw + 0.17, 0.23, true);
        }
        if (caged) {                                      // a cage of bars, half a room more
            const c0 = own(5) < 0.5 ? [196, 196, 190] : [84, 88, 90], x = hw + 0.12, z0 = z + sill - 0.12, h = Math.min(head, hhOf(k) - 0.25) - sill + 0.2;
            left -= 3;
            m.as(shade(b.rgb, 0.8)).box(...at(c, 0.27), z0 - 0.05, z0, ux, uy, x, 0.27, true).as(pick(st.cover.at(-1)[1], own(6)), MAT.seam, 30 + OLD).poly([...at(c - x - 0.05, 0), z0 + h + 0.12], [...at(c + x + 0.05, 0), z0 + h + 0.12], [...at(c + x + 0.05, 0.62), z0 + h], [...at(c - x - 0.05, 0.62), z0 + h]);
            bars(f, ...at(c - x, 0.54), ...at(c + x, 0.54), z0, h, c0);
            for (const s of [-x, x]) bars(f, ...at(c + s, 0.0), ...at(c + s, 0.54), z0, h, c0);
        } else if (boxes && lot(a, k >> 1, 4) < 0.8 && d < 48) {
            left--;
            m.as(pick(BOX, own(7))).box(...at(c, 0.13), z + sill - 0.2, z + sill - 0.01, ux, uy, hw, 0.13, true);
            for (const s of d < 30 ? [-0.55, 0.05, 0.6] : [0]) pots.push(...at(c + s * hw, 0.14), z + sill - 0.04, 0.30 + 0.16 * lot(a, k, 6 + s), 0.62 + 0.38 * own(8));
        } else if (k && lot(a, k, 5) < life.cloth * 0.32) {      // a line under the window, on two arms
            const o = 0.42, y = z + sill - 0.14;
            left--;
            for (const s of [-1, 1]) m.as(STEEL).box(...at(c + s * (hw + 0.2), o / 2), y - 0.015, y + 0.015, nx, ny, o / 2, 0.012, true);
            washing(m, f, [...at(c - hw - 0.2, o), y], [...at(c + hw + 0.2, o), y], (q) => lot(a + q * 0.37, k, 8), 0.8);
        }
    }
    if (d < 70 && L > 3 && ny * st.south > -0.2 && r(31) < life.dish * 0.7) {
        const k = Math.min(b.floors - 1, 1 + Math.floor(3 * r(32))), a = bw * Math.round(r(33) * bays), z = floor(Math.max(k, 0)) + 1.9;
        if (a > 0.6 && a < L - 0.6 && z < b.eaves - 0.5 && !balcony) { const [x, y] = at(a, 0.46), [foot] = dish(m, x, y, z, st.south, 0.34); m.as(DARK).box(...at(a, 0.24), z - 0.06, z - 0.02, nx, ny, 0.24, 0.02, true).box(foot[0], foot[1], foot[2] - 0.02, foot[2] + 0.02, ux, uy, 0.03, 0.03, true); }
    }
    if (kind === FACE.house && F[2] & BIT.painted && d < 60) {
        const a = bw * (0.5 + Math.floor(bays / 2)), z = b.low;
        if (own(9) < life.post) {                         // letters, and a lamp under the little roof
            if (a + 1.0 < L && fine) { const run = m.run, [X, Y] = at(a + 0.82, 0); fine(m.at(X, Y, 0.5), X, Y, z + 1.26, nx, ny, pick(POST, own(10))); m.run = run; } else if (a + 1.0 < L) m.as(pick(POST, own(10))).box(...at(a + 0.82, 0.07), z + 1.1, z + 1.42, ux, uy, 0.13, 0.07, true);
            m.as([236, 226, 200], MAT.lamp).box(...at(a, 0.22), z + 2.25, z + 2.35, ux, uy, 0.08, 0.08, true);
            glow(f, ...at(a, 0.3), z + 2.2, 0.9, [255, 206, 150]);
        }
        const c = a < L / 2 ? L - 1.75 : 1.75;
        if (own(11) < life.garage && Math.abs(c - a) > 2.5 && Math.abs(ground(...at(c, 0.6)) - z) < 0.45 && S.H > 2.8) m.as(pick(DOORS, own(12)), MAT.ribs).box(...at(c, 0.03), z - 0.4, z + 2.12, ux, uy, 1.25, 0.04).as(shade(b.rgb, 0.8)).box(...at(c, 0.04), z + 2.12, z + 2.26, ux, uy, 1.4, 0.07);
    }
    if (F[2] & BIT.shop && d < 45 && L > 4 && (b.wares ? b.wares[0].kind === 'food' : r(34) < 0.4) && r(35) < life.chairs) {
        // A café that is closed: its chairs stacked against the wall.
        for (const a of [0.45, 1.05]) {
            const [x, y] = at(a, 0.36), z = ground(x, y);
            if (land.off(x, y) < 2.4 || plan.way(x, y) > 1 || props.some(([X, Y, R]) => Math.hypot(X - x, Y - y) < R + 0.4)) continue;
            m.as(pick(WASH, own(13)));
            for (const [s, o] of [[-1, 0.18], [1, 0.18], [1, 0.54], [-1, 0.54]]) m.rod(...at(a + s * 0.2, o), z, z + 0.45, 0.014);
            for (let k = 0; k < 4; k++) m.box(x, y, z + 0.43 + 0.085 * k, z + 0.46 + 0.085 * k, ux, uy, 0.21, 0.2, !k).box(...at(a, 0.17), z + 0.46 + 0.085 * k, z + 0.88 + 0.085 * k, ux, uy, 0.2, 0.014);
        }
    }
}

/** A drum lying along (ux, uy). */
function lying(m, x, y, z, ux, uy, half, r) {
    for (let k = 0; k <= 10; k++) {
        const a = k * Math.PI / 5, c = Math.cos(a), s = Math.sin(a), i = m.vert(x - ux * half - uy * c * r, y - uy * half + ux * c * r, z + s * r, -uy * c, ux * c, s, 0, k * 0.15);
        m.vert(x + ux * half - uy * c * r, y + uy * half + ux * c * r, z + s * r, -uy * c, ux * c, s, 2 * half, k * 0.15);
        if (k) { m.tri(i - 2, i - 1, i + 1); m.tri(i - 2, i + 1, i); }
    }
    for (const s of [-1, 1]) for (let k = 0, mid = m.vert(x + s * ux * half, y + s * uy * half, z, s * ux, s * uy, 0, 0, 0); k <= 8; k++) { const a = k * Math.PI / 4, i = m.vert(x + s * ux * half - uy * Math.cos(a) * r, y + s * uy * half + ux * Math.cos(a) * r, z + Math.sin(a) * r, s * ux, s * uy, 0, 0.2, 0); if (k) m.tri(mid, i - 1, i); }
}

/** What is on a flat roof (town.js clutter): `spot` (r) finds a free place r metres wide, or null. */
export function roofLife(m, f, b, st, spot, pots) {
    const { life } = st, z = b.deck, { ux, uy } = b.box, own = (k) => hash(b.seed * 757 + 5, k), so = st.south;
    if (own(1) < life.sun) for (let k = 0, n = 1 + Math.floor(own(2) * Math.min(3, b.area / 90)); k < n; k++) {
        // The sun heats the water: a tilted glass, and its little tank along the top of it.
        const p = spot(1.15);
        if (!p) break;
        const [x, y] = p, P = (s, o, h) => [x + s, y + so * o, z + h];
        m.as(DARK); for (const s of [-0.8, 0.8]) m.rod(x + s, y - so * 0.42, z, z + 0.86, 0.022).rod(x + s, y + so * 0.68, z, z + 0.17, 0.022);
        m.as([30, 38, 58], MAT.solar).poly(P(-0.95, 0.72, 0.15), P(0.95, 0.72, 0.15), P(0.95, -0.3, 0.92), P(-0.95, -0.3, 0.92));
        lying(m.as([206, 208, 208]), x, y - so * 0.42, z + 1.06, 1, 0, 0.92, 0.23);
    }
    for (let k = 0; k < 3; k++) if (own(10 + k) < life.dish * (k ? 0.45 : 0.8)) {
        const p = spot(0.55), r = 0.38 + 0.18 * own(14 + k);
        if (p) { const [, eye] = dish(m, p[0], p[1], z + 0.35 + r, so, r); m.as(DARK).rod(p[0], p[1], z, z + 0.4 + r * 0.95, 0.03); wire(f, DARK, [p[0], p[1] + so * r * 0.35, z + 0.35], eye, 0.02); }
    }
    if (own(20) < life.cloth && b.near < 150) {
        const l = Math.min(2.2, b.box.hy - 0.5), p = l > 0.9 && spot(l + 0.15);
        if (p) {
            const at = (a, o) => [p[0] + ux * a - uy * o, p[1] + uy * a + ux * o];
            for (const s of [-l, l]) { m.as(STEEL).rod(...at(s, 0), z, z + 1.85, 0.025); m.box(...at(s, 0), z + 1.8, z + 1.84, -uy, ux, 0.5, 0.02, true); }
            for (const o of [-0.42, 0, 0.42]) washing(m, f, [...at(-l, o), z + 1.82], [...at(l, o), z + 1.82], (k) => own(30 + k + o * 50), 1.25);
        }
    }
    if (own(21) < life.garden && b.near < 130) for (let k = 0; k < 4; k++) {
        const p = spot(0.8), c = pick(BOX, own(22 + k));
        if (!p) break;
        m.as(c).box(p[0], p[1], z, z + 0.42, ux, uy, 0.7, 0.24);
        for (const s of [-0.48, 0, 0.48]) pots.push(p[0] + ux * s, p[1] + uy * s, z + 0.38, 0.6 + 0.9 * own(26 + k + s), own(40 + k + s));
    }
    if (own(23) < life.rebar && b.near < 200) {
        // Room for one more storey, some day: its columns, begun.
        const R = b.rings[0], n = R.length, up = 0.45 + 0.7 * own(24);
        for (let i = 0; i < n && n < 26; i += 2) {
            const h = (i + n - 2) % n, j = (i + 2) % n, ax = R[i] - R[h], ay = R[i + 1] - R[h + 1], bx = R[j] - R[i], by = R[j + 1] - R[i + 1], la = Math.hypot(ax, ay) || 1, lb = Math.hypot(bx, by) || 1, turn = (ax * by - ay * bx) / (la * lb);
            if (turn < 0.6) continue;
            const x = R[i] + 0.42 * (bx / lb - ax / la), y = R[i + 1] + 0.42 * (by / lb - ay / la);
            if (!fits(b.rings, x, y, 0.16)) continue;
            m.as([158, 153, 143]).box(x, y, z, b.top + up, ux, uy, 0.15, 0.15).as([104, 68, 50]);
            if (b.near < 90) for (const [s, t] of [[-0.09, -0.09], [0.09, -0.09], [0.09, 0.09], [-0.09, 0.09]]) m.rod(x + ux * s - uy * t, y + uy * s + ux * t, b.top + up, b.top + up + 0.35 + 0.35 * own(50 + i + s), 0.011);
        }
    }
}
/** The beam under a gable's top that furniture is hoisted by. */
export function hoistBeam(m, b, st, top) {
    if (hash(b.seed, 77) < st.life.hoist && b.near < 120) for (const s of [-1, 1]) { const { x, y, ux, uy, hx } = b.box; m.as([74, 62, 52]).box(x + s * ux * hx, y + s * uy * hx, top - 0.75, top - 0.57, ux, uy, 0.62, 0.07, true); }
}
