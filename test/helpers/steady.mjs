// Is it the same world after a step? Everything the town of a site (js/geo/town.js) is made of is written down as it is put up, before what faces away is
// left out, together with its houses, lamps and plants; two sites are laid over each other by where they are on Earth. The rule (js/geo/anchor.js): what
// one of them shows, the other shows too, the same and in the same place, if one stands nearer to it there. (Farther off it may be drawn simpler, or not yet.)
import { BIT, FINE, MAT, Sheet } from '../../js/geo/town.js';
import { CELLS, PLANT_IDS } from '../../js/geo/flora.js';
import { groundAt, isOpen, latLonToOffset } from '../../js/geo/stepping.js';

const mid = (...p) => [0, 1, 2].map((k) => p.reduce((s, q) => s + q[k], 0) / p.length);
/** Builds a site and notes what is in it. @returns {{site:object, made:object[]}} each: `kind`, place `at` (local m), look `what`, sizes across `flat` and upright `tall` (m) */
export function noted(build, sheet = Sheet) {
    const made = [], P = sheet.prototype, old = {}, keep = (s, kind, at, flat = [], tall = [], what = `${s.c.map((v) => Math.floor(v + 0.01)).join('.')}/${s.mat}/${Math.floor(s.par + 0.01)}`) => { if (!s.quiet) made.push({ kind, at, what, flat, tall }); };
    // (A box makes faces, a face a polygon: only the first of them is written down.)
    const wrap = (name, note) => { old[name] = P[name]; P[name] = function (...a) { if (!this.deep) note(this, ...a); this.deep = (this.deep ?? 0) + 1; try { return old[name].apply(this, a); } finally { this.deep--; } }; };
    wrap('rod', (s, x, y, z0, z1, r0) => { keep(s, 'rod', [x, y, z0], [r0], [z1 - z0]); if (s.mat === MAT.icicle) made.at(-1).lod = 'icicle'; });
    // (A railing close by is of round bars, farther off of a rod and ribbons: written down as those.)
    wrap('pipe', (s, A, B, r) => { if (Math.hypot(B[0] - A[0], B[1] - A[1]) < 0.01) keep(s, 'rod', [...A], [r], [B[2] - A[2]]); else made.push({ kind: 'wire', at: [...A], to: [...B], what: `${s.c.join('.')}/${r > 0.03 ? '0.750' : '0.450'}` }); });
    wrap('drum', (s, x, y, z0, z1, r) => keep(s, 'drum', [x, y, z0], [r], [z1 - z0]));
    wrap('box', (s, x, y, z0, z1, ux, uy, hx, hy) => keep(s, 'box', [x, y, z0], [hx, hy, ux, uy], [z1 - z0]));
    wrap('turned', (s, x, y, z, rows) => keep(s, 'turned', [x, y, z], [rows.length]));
    wrap('lid', (s, x, y, z, ux, uy, hx, hy) => keep(s, 'lid', [x, y, z], [hx, hy]));
    wrap('face', (s, x, y, x2, y2, z0, z1) => keep(s, 'face', [(x + x2) / 2, (y + y2) / 2, z0], [Math.hypot(x2 - x, y2 - y)], [z1 - z0]));
    wrap('poly', (s, A, B, C, D) => keep(s, 'poly', D ? mid(A, B, C, D) : mid(A, B, C), [Math.hypot(B[0] - A[0], B[1] - A[1])]));
    // (Vehicles and the small things at a wall's foot are shapes made before: js/geo/solids.js. How fine one is goes by how near it is.)
    wrap('set', (s, shape, at) => made.push({ kind: 'shape', at: [...at], what: shape.name }));
    // (Kerbs, quays and banks: js/geo/sunk.js. Their line is the ground map's own, true to a hand's breadth; the stones near by are half as long.)
    wrap('stone', (s, A, B, C, D) => { const l = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1; made.push({ kind: 'stone', at: mid(A, B, C, D), what: '', run: [(B[0] - A[0]) / l, (B[1] - A[1]) / l] }); });
    let from = null;
    wrap('vert', (s, x, y, z, nx, ny, nz, u) => {
        if (s.mat === FINE.glow && nx < 0 && ny < 0) keep(s, 'glow', [x, y, z], [nz]);
        if (s.mat !== FINE.wire || s.par !== 127) return;
        if (from) { made.push({ kind: 'wire', at: from, to: [x, y, z], what: `${s.c.join('.')}/${u.toFixed(3)}` }); from = null; } else from = [x, y, z];
    });
    let site;
    try { site = build(); } finally { Object.assign(P, old); }
    const { lamps, flora, buildings: b, town } = site;
    for (let i = 0; i < lamps.length; i += 4) made.push({ kind: 'lamp', at: [...lamps.subarray(i, i + 3)], what: '', flat: [lamps[i + 3] % 1], both: true });
    for (let i = 0; i < (town?.props.length ?? 0); i += 3) made.push({ kind: 'place', at: [town.props[i], town.props[i + 1], 0], what: '', flat: [town.props[i + 2]], both: true });
    // (Along the walls of gardens shrubs grow near by only.)
    for (let i = 0; i < (flora?.kinds.length ?? 0); i++) { const [x, y, z, r, h] = flora.feet.subarray(5 * i, 5 * i + 5), what = PLANT_IDS[flora.kinds[i]], bush = what === 'shrub'; made.push({ kind: bush ? 'bush' : 'tree', at: [x, y, z], what, flat: [r], tall: [h], both: !bush }); }
    for (let i = 0; i < (flora?.cards.n ?? 0); i++) {
        const { pos, look } = flora.cards, c = CELLS[look[4 * i]].name;
        if (/^(grass|seeds|flowers|weed|litter|petals)$/.test(c)) made.push({ kind: 'tuft', at: [...pos.subarray(3 * i, 3 * i + 3)], what: `${c} ${look[4 * i + 2]}`, lod: /^(litter|petals)$/.test(c) ? 'litter' : 'tuft' });
    }
    // Walls: length and height, colour and seed (its windows' lights), storeys, bays, façade, skin; balconies near by are built and farther off painted.
    for (let v = 0; b && v < b.pos.length / 3; v += 4) {
        // (Roofs, and undersides, 3 km high to the wall's shader, are no walls and have any number of corners.)
        if (b.wall[4 * v + 2] < 0 || b.wall[4 * v + 2] === 30000) { v -= 3; continue; }
        const [x, y, z] = b.pos.subarray(3 * v, 3 * v + 3), [x2, y2] = b.pos.subarray(3 * v + 3, 3 * v + 5), [bays, floors, face, skin] = b.face.subarray(4 * v, 4 * v + 4);
        made.push({ kind: 'wall', at: [(x + x2) / 2, (y + y2) / 2, z], what: `${b.tone.subarray(4 * v, 4 * v + 4).join('.')} ${bays}×${floors} ${face & BIT.balcony ? (face & ~BIT.balcony) | BIT.painted : face} ${skin}`, flat: [b.wall[4 * v + 3] / 10], tall: [b.wall[4 * v + 2] / 10], both: true });
    }
    const walls = [], E = b?.edges ?? [];
    for (let i = 0; i < E.length; i += 5) { const [x, y, x2, y2] = E.subarray(i, i + 4), l = Math.hypot(x2 - x, y2 - y), nx = (y2 - y) / l, ny = (x - x2) / l; if (Math.hypot(x, y) < 220) walls.push([x, y, x2, y2, l, nx, ny]); }
    return { site, made, walls };
}

/** Shapes that take the place of something plainer near by. */
const SWAPPED = /^(bench|bin|hydrant|vend|post|bicycle|shopper)$/;
/** Detail goes by how far a whole wall or tree is, not each thing on it: so much nearer (m) one must be to be sure of it. */
const SLACK = { tuft: 6, wire: 6, litter: 14, icicle: 9, stone: 9 };
/** (What is on a house goes by the house's nearest corner, and the last of it comes at 85 m on medium: js/geo/town.js REACH.) */
const slack = (w, here) => SLACK[w.lod ?? w.kind] ?? (here > 72 ? 12 : 0.5);
/**
 * Lays b over a. @returns {{checked:Record<string, number>, lost:Record<string, object[]>}} per kind: how many had to be there in both, and those that were not
 * @param {{site:object, made:object[]}} a @param {{site:object, made:object[]}} b @param {{within?:number, flat?:number, up?:number}} [o] metres
 */
export function compared(a, b, { within = 100, flat = 0.05, up = 0.5 } = {}) {
    const checked = {}, lost = {}, step = latLonToOffset(a.site.at, b.site.at.lat, b.site.at.lon, [0, 0]), rise = b.site.groundM - a.site.groundM, C = 0.5;
    const seg = (p, w) => { const d = w.to.map((v, k) => v - w.at[k]), t = Math.min(1, Math.max(0, d.reduce((s, v, k) => s + v * (p[k] - w.at[k]), 0) / (d.reduce((s, v) => s + v * v, 0) || 1))); return [Math.hypot(w.at[0] + d[0] * t - p[0], w.at[1] + d[1] * t - p[1]), Math.abs(w.at[2] + d[2] * t - p[2])]; };
    for (const q of [a, b]) q.fine = q.made.filter((v) => v.kind === 'shape' && SWAPPED.test(v.what));
    for (const [p, q, s] of [[a, b, 1], [b, a, -1]]) {
        const cells = new Map(), put = (x, y, w) => { const k = `${Math.floor(x / C)},${Math.floor(y / C)}`; cells.get(k)?.push(w) ?? cells.set(k, [w]); };
        for (const w of q.made) { if (w.kind !== 'wire') { put(w.at[0], w.at[1], w); continue; } const l = Math.hypot(w.to[0] - w.at[0], w.to[1] - w.at[1]), n = Math.ceil(l / C); for (let i = 0; i <= n; i++) put(w.at[0] + (w.to[0] - w.at[0]) * i / (n || 1), w.at[1] + (w.to[1] - w.at[1]) * i / (n || 1), w); }
        for (const w of p.made) {
            const here = Math.hypot(w.at[0], w.at[1]), at = [w.at[0] - s * step[0], w.at[1] - s * step[1], w.at[2] - s * rise], there = Math.hypot(at[0], at[1]);
            if (here > within || there > within || (!w.both && there > here - slack(w, here))) continue;
            checked[w.kind] = (checked[w.kind] ?? 0) + 1;
            let found = false;
            for (let i = -1; i < 2 && !found; i++) for (let j = -1; j < 2 && !found; j++) for (const v of cells.get(`${Math.floor(at[0] / C) + i},${Math.floor(at[1] / C) + j}`) ?? []) {
                if (v.kind !== w.kind || v.what !== w.what) continue;
                if (w.kind === 'wire') { const [d, h] = seg(at, v); if (d < 0.3 && h < up) { found = true; break; } continue; }
                if (w.kind === 'stone') { const dx = v.at[0] - at[0], dy = v.at[1] - at[1], [a, b] = v.run; if (Math.abs(dx * b - dy * a) < 0.25 && Math.abs(dx * a + dy * b) < 1.1 && Math.abs(v.at[2] - at[2]) < 0.25) { found = true; break; } continue; }
                if (Math.hypot(v.at[0] - at[0], v.at[1] - at[1]) > flat || (w.kind !== 'place' && Math.abs(v.at[2] - at[2]) > up)) continue;
                if ((w.flat ?? []).every((x, k) => Math.abs(x - v.flat[k]) < 0.03) && (w.tall ?? []).every((x, k) => Math.abs(x - v.tall[k]) < up)) { found = true; break; }
            }
            // What hangs on a wall is drawn by how far the middle of that wall is, and not at all on one that turns its back to the viewer (or its very edge: his eaves have a line of their own). Nothing else is an excuse.
            if (!found && !w.both && q.walls.some(([x, y, x2, y2, l, nx, ny]) => {
                const t = ((at[0] - x) * (x2 - x) + (at[1] - y) * (y2 - y)) / (l * l), d = (at[0] - x) * nx + (at[1] - y) * ny, mx = (x + x2) / 2, my = (y + y2) / 2;
                return t > -1.5 / l && t < 1 + 1.5 / l && d > -2.5 && d < 3 && (nx * x + ny * y >= -0.1 || Math.hypot(mx, my) > Math.hypot(mx + s * step[0], my + s * step[1]) - 0.5);
            })) continue;
            // Near by a bench, a bin, a bicycle is such a shape, and farther off some boxes and lines.
            if (!found && !w.both && w.kind !== 'shape' && q.fine.some((v) => Math.hypot(v.at[0] - at[0], v.at[1] - at[1]) < 1.4)) continue;
            if (!found) (lost[w.kind] ??= []).push({ ...w, here: +here.toFixed(1), there: +there.toFixed(1), from: s > 0 ? 'a' : 'b' });
        }
    }
    return { checked, lost };
}

/** The ground of two sites, a point every 0.7 m within `within` of both: the share of it whose cover (paved, green, water, lamplight) and whose openness to a foot differ, and by how much its height does at most (m). */
export function groundCompared(a, b, within = 90) {
    const step = latLonToOffset(a.at, b.at.lat, b.at.lon, [0, 0]), rise = b.groundM - a.groundM, out = { points: 0, paved: 0, green: 0, water: 0, light: 0, ok: 0, open: 0, up: 0 };
    const cover = ({ near: { n, cell, cover } }, x, y, c) => { const u = x / cell + n / 2 - 0.5, v = y / cell + n / 2 - 0.5, i = Math.floor(u), j = Math.floor(v), s = u - i, t = v - j, o = 4 * (j * n + i) + c; return (cover[o] * (1 - s) + cover[o + 4] * s) * (1 - t) + (cover[o + 4 * n] * (1 - s) + cover[o + 4 * n + 4] * s) * t; };
    for (let x = -within; x <= within; x += 0.7) for (let y = -within; y <= within; y += 0.7) {
        const X = x - step[0], Y = y - step[1];
        if (Math.hypot(x, y) > within || Math.hypot(X, Y) > within) continue;
        out.points++;
        ['paved', 'green', 'water', 'light'].forEach((k, c) => { if (Math.abs(cover(a, x, y, c) - cover(b, X, Y, c)) > 70) out[k]++; });
        const p = isOpen(a.open, x, y), q = isOpen(b.open, X, Y);
        if (p !== q) out.ok++;
        if (p) out.open++;
        out.up = Math.max(out.up, Math.abs(groundAt(a.open, x, y) - groundAt(b.open, X, Y) - rise));
    }
    for (const k of ['paved', 'green', 'water', 'light', 'ok', 'open']) out[k] = +(out[k] / out.points).toFixed(4);
    out.up = +out.up.toFixed(2);
    return out;
}
