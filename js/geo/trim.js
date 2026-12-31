/**
 * What stands out from a wall near by, as mason and joiner left it: sills, the stone about windows, courses, cornices, a plinth, cut corners, shutters, a
 * shop front's pillars, a glass tower's ribs. The openings are the façade shader's (BUILDING_FRAG). Pure.
 * @module geo/trim
 */
import { BIT, FACE, MAT, SKIN, hash, own, pick, shade } from './town.js';
import { hash1, windowAt } from './life.js';

const rgb = (s) => s.split(' ').map((h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)));
const FRONTS = rgb('7a6f62 5c7a70 8c5a4e 5a6d85 d6ccb6 94866f b8ab90 6f7f74 a89a86'), PAINT = rgb('9caca2 afbac2 dad8cf'), STONE = [196, 188, 172], ALU = [128, 130, 130];

/** What is cut into a storey of a bay: [half width, sill, head (m above the floor)], or null. */
export function opening(b, kind, a, k, bw, hh, bits, bays) {
    const seed = Math.floor(b.seed * 255), painted = bits & BIT.painted;
    if (kind === FACE.flats && bits & (BIT.balcony | BIT.painted)) return painted ? null : [Math.min(1.3, bw * 0.38), 0.06, Math.max(0.36, Math.min(2.1, hh - 0.35))];      // (doors to a balcony, on every floor)
    if (kind === FACE.house && painted && !k && a === Math.floor(bays / 2)) return [0.48, 0, 2.08];
    if (kind === FACE.house && !k && hash1(a, seed, 4) > 0.62 && hash1(a, k, seed) <= 0.9) return [Math.min(1.2, bw * 0.38), 0.08, Math.min(2.1, hh - 0.35)];
    return windowAt(b, kind, a, k, bw, hh);
}

/** One wall (town.js relief): `at` (a, o): a metres along it, o out of it; `ground` (x, y): how high the pavement lies. */
export function trimWall(m, b, st, { at, L, kind, F, S: { floor, fh, g }, ux, uy, ground = () => b.low, plan = null }) {
    const bays = F[0] & 127, bw = L / Math.max(bays, 1), low = b.low, top = b.eaves, lot = (k) => hash(b.seed * 197 + 5, k), shop = bays && F[2] & BIT.shop, first = shop ? 1 : 0, cap = top - floor(b.floors);
    const is = (...k) => k.includes(b.skin), wood = is(SKIN.timber, SKIN.boards, SKIN.shingle, SKIN.logs), brick = is(SKIN.brick, SKIN.peeled), thin = /^(japan|korea|china|seasia)$/.test(st.name), classic = kind === FACE.classic, grid = kind === FACE.grid, tower = kind === FACE.tower, home = classic || kind === FACE.house || kind === FACE.flats;
    const stone = wood ? [92, 68, 50] : brick || lot(2) < 0.4 ? STONE.map((v, i) => 0.65 * v + 0.35 * b.rgb[i]) : shade(b.rgb, b.rgb[1] > 200 ? 0.88 : 1.13);
    /** A bar along the wall from a0 to a1, z0 to z1, standing out so far; `o`: from there on. */
    const bar = (a0, a1, z0, z1, out, c = stone, mat = MAT.plain, par = 0, o = 0) => { if (a1 - a0 > 0.02) m.as(c, mat, par).box(...at((a0 + a1) / 2, (o + out) / 2), z0, z1, ux, uy, (a1 - a0) / 2, (out - o) / 2, true); };
    // On a slope the pavement lies lower than the floor along some of the wall: what stands on the ground goes down to it, and the house shows what it stands on.
    const foot = (a) => Math.min(low, ground(...at(Math.min(Math.max(a, 0.1), L - 0.1), 0.15))), dip = low - Math.min(foot(0), foot(L / 2), foot(L)), lifted = dip > 0.22;
    if (lifted) {
        // (Behind a shop's pillars; a glass front has a rail of its own there.)
        if (!tower) bar(0, L, low - 0.10, low - 0.005, shop ? 0.05 : 0.07);
        // (A cellar has its light from there.)
        for (let a = 0; a < bays && !b.great; a++) { const c = (a + 0.5) * bw; if (low - foot(c) > 1.2 && lot(40 + a) < 0.62 && bw > 1.3) { bar(c - 0.44, c + 0.44, low - 0.90, low - 0.28, 0.060); bar(c - 0.36, c + 0.36, low - 0.82, low - 0.36, 0.066, [34, 38, 42], MAT.mirror); for (const s of [-0.18, 0, 0.18]) bar(c + s - 0.012, c + s + 0.012, low - 0.82, low - 0.36, 0.084, [58, 60, 62], MAT.plain, 0, 0.066); } }
        // The door's steps, as far as there is pavement for them.
        if (kind === FACE.house && F[2] & BIT.painted) {
            const c = bw * (0.5 + Math.floor(bays / 2)), fall = low - ground(...at(c, 0.6)), n = Math.round(fall / 0.17);
            if (n > 0 && n < 10 && !(plan?.way(...at(c, 0.75 + 0.28 * n)) > 1)) for (let k = 0, o = 0; k < n; k++) { const e = 0.62 + 0.28 * k; m.as(shade(STONE, 0.78 + 0.04 * (k % 2)), MAT.plain, 3).box(...at(c, (o + e) / 2), low - fall - 0.3, low - 0.03 - 0.17 * k, ux, uy, 0.72, (e - o) / 2, true); o = e; }
        }
    }
    // (What stands upright ends a little before the wall's ends, or its side would lie in one plane with that of all that goes along the wall, and flicker.)
    const post = (x, w, ...q) => bar(Math.max(x - w, 0.01), Math.min(x + w, L - 0.01), ...q), posts = (...q) => { for (let a = 0; a <= bays; a++) post(a * bw, ...q); };
    if (tower) posts(0.035, floor(first), top, 0.11, ALU);
    if (grid) posts(0.21, floor(first), top - cap, 0.09, b.rgb, MAT.skin, b.skin);
    if (tower || grid || kind === FACE.office) for (let k = first; k < Math.min(b.floors, 24); k++) { const z = floor(k) + (tower ? 0.03 : grid ? 0.75 : 0.85); bar(0, L, z - 0.07, z, tower ? 0.06 : 0.13, tower ? ALU : stone); }
    if (shop && g * fh > 2.6) {
        const t = low + Math.min(g * fh - 0.85, 3.05), z = Math.min(low + g * fh - 0.10, t + 1.05), plain = thin || !home, c = plain ? ALU : pick(FRONTS, lot(5));
        bar(0, L, z - 0.03, z + (plain ? 0.05 : 0.09), plain ? 0.14 : 0.22, c); bar(0, L, t + 0.07, t + 0.14, 0.07, c);
        if (!plain) { bar(0, L, z - 0.12, z - 0.03, 0.12, c); for (let a = 0; a <= bays; a++) { const x = a * bw, z0 = foot(x); post(x, 0.085, z0 - 0.2, t + 0.07, 0.07, c); post(x, 0.115, z0 - 0.2, z0 + 0.24, 0.10, c); } }
    }
    if (!home || is(SKIN.adobe, SKIN.rust, SKIN.sheet, SKIN.infill)) return;
    const balcony = F[2] & BIT.balcony && !b.rings[1], framed = !thin && (classic || lot(6) < (/^(med|fra)/.test(st.name) ? 0.8 : /^(alps|north|brit|lat)/.test(st.name) ? 0.55 : 0.3)), W = wood ? 0.10 : framed ? 0.14 : 0, gaps = [];
    let free = L;                                            // how much wall is left beside the outermost opening
    for (let k = first; k < Math.min(b.floors, 9); k++) for (let a = 0; a < bays; a++) {
        const w = opening(b, kind, a, k, bw, k ? fh : g * fh, F[2], bays);
        if (!w) continue;
        const [hw, sill, head] = w, c = (a + 0.5) * bw, z = floor(k), out = classic ? 0.05 : 0.04, side = hw + W;
        free = Math.min(free, c - side, L - c - side);
        if (!k && sill < 0.6) gaps.push([c - side, c + side]);
        if (balcony && k) continue;
        if (sill > 0.2) bar(c - side - 0.07, c + side + 0.07, z + sill - (thin ? 0.04 : 0.075), z + sill, thin ? 0.07 : 0.12, thin ? ALU : stone);
        if (W) { bar(c - side, c - hw, z + sill, z + head, out); bar(c + hw, c + side, z + sill, z + head, out); bar(c - side, c + side, z + head, z + head + 1.2 * W, out + 0.012); } else if (brick) bar(c - hw - 0.16, c + hw + 0.16, z + head, z + head + 0.22, 0.02);
        if (classic && (k === 1 || k === 2) && lot(7) < 0.7 && z + head + 0.33 < top - cap) bar(c - side - 0.1, c + side + 0.1, z + head + 0.24, z + head + 0.32, 0.19);
        // (The shader's shutters, in its paint.)
        if (classic && F[3] & 8) for (const s of [-1, 1]) bar(c + s * (hw + 0.3) - 0.27, c + s * (hw + 0.3) + 0.27, z + sill, z + head, 0.095, PAINT[own(b) < 0.3 ? 0 : own(b) < 0.5 ? 1 : 2], MAT.ribs, 0, 0.055);
    }
    if (thin) return;
    if (framed && !wood) {
        const z = b.roof === 'flat' ? top - cap : top - 0.42;
        if (!balcony) for (let k = 1; k < Math.min(b.floors, classic ? 12 : 2); k++) bar(0, L, floor(k) - 0.01, floor(k) + 0.13, 0.065);
        if (b.roof !== 'm') { bar(0, L, z, z + 0.11, 0.12); bar(0, L, z + 0.11, z + 0.24, 0.24); }
        if (!b.row && lot(12) < 0.4 && L > 3 && free > 0.46) for (const e of [0, 1]) for (let z = low + (shop ? g * fh : 0.75), l = 0.46; z < top - 0.6; z += 0.36, l = 0.74 - l) bar(e ? L - l : 0, e ? L : l, z, z + 0.345, 0.028);
    }
    if (shop) return;
    // (Its plinth, left out where a door or a low window is; under the floor it goes on unbroken.)
    const c = wood || lot(10) < 0.5 ? shade(STONE, 0.72) : shade(b.rgb, 0.80), skin = lot(11) < 0.5 ? SKIN.stone : 0;
    for (let k = 0, from = 0; k <= gaps.length; k++) { const [a, e] = gaps[k] ?? [L, L]; bar(from, a, low - (lifted ? 0 : 0.4), low + 0.32 + 0.4 * lot(9), 0.045, c, MAT.skin, skin); from = e; }
    if (lifted) bar(0, L, low - dip - 0.25, low - 0.10, 0.045, c, MAT.skin, skin);
}
