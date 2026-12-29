/**
 * Buildings everybody knows, as they are. A landmark is a small data file (data/landmarks/<id>.json, made by scripts/build-landmarks.mjs from OpenStreetMap's own 3D detail, which
 * the vector tiles leave out; listed in data/landmarks/index.json), fetched by the worker when one stands near it. What it says takes the place of the map's houses there, drawn with
 * the town's own materials: its light, its night, its snow and rain are those of every other house.
 *
 * A file: `at` [lat, lon], its middle, from which all rings count (decimetres east, north; each corner as the way from the last); `clear`: rings in which the map's buildings go;
 * `looks`: [wall colour, its material, roof colour, its material]; `style`: what those leave open; `parts`: [look, roof shape or 0, z0, z1, how much of that is roof, which way the
 * roof runs or falls, ring, holes…] (decimetres over the ground at `at`); `masts`: towers of lattice; `meshes`: ready-made shapes, `stuff`: what they are made of, and
 * `blocks`: where they stand and how high they are, [x, y, wide, deep (in `cell` metres), from, to (m)]: never drawn, but nobody walks there, and light, shade and skyline go by them.
 *
 * Pure.
 * @module geo/landmarks
 */
import { FACE, MAT, boxOf, glow, shade, wire } from './town.js';
import { SKIN } from './quarters.js';

const DEG = Math.PI / 180, TAU = 2 * Math.PI, ROUND = TAU * 6378137;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const rgb = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
const inRing = (r, x, y) => { let c = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y) !== (r[j + 1] > y) && x < (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; return c; };

/** The landmarks one sees from a place, out of the index ([id, lat, lon, from how far one sees it (m)], …). */
export const marksNear = (index, lat, lon) => index.filter(([, a, o, far]) => Math.hypot((a - lat) * 111320, (((o - lon + 540) % 360) - 180) * 111320 * Math.cos(lat * DEG)) < far).map(([id]) => id);

/**
 * Puts landmarks into a map just read (scenery.js readMap): takes out what they stand in for, and returns their own parts. `map.masts`: the towers of lattice.
 * @param {{cx:number, cy:number, mpp:number}} frame @param {(lat:number, lon:number) => number[]} mercator
 */
export function layMarks(map, marks, frame, mercator) {
    const own = [];
    map.masts = [];
    map.bodies = [];
    for (const { at, clear = [], looks, style = {}, parts = [], masts = [], meshes, stuff, blocks = [], cell } of marks) {
        const [cx, cy] = mercator(at[0], at[1]), k = frame.mpp / (Math.cos(at[0] * DEG) * ROUND) / 10, X = (cx + Math.round(frame.cx - cx) - frame.cx) * frame.mpp, Y = (frame.cy - cy) * frame.mpp;
        // (Each corner is written as the way from the last.)
        const put = (r) => { let x = 0, y = 0; return r.map((v, i) => (i % 2 ? (y += v) * k + Y : (x += v) * k + X)); }, gone = clear.map(put), u = 10 * k;
        const boxes = blocks.map(([x, y, w, d, from, to]) => ({ from, to, r: [X + x * cell * u, Y + y * cell * u, X + (x + w) * cell * u, Y + (y + d) * cell * u] }));
        // (A house goes when a good part of it lies where the landmark does: one point in its middle may fall between two rings.)
        const taken = (x, y) => gone.some((r) => inRing(r, x, y)) || boxes.some(({ r }) => x > r[0] && x < r[2] && y > r[1] && y < r[3]), all = [...gone, ...boxes.map(({ r }) => [r[0], r[1], r[2], r[3]])], [bx0, by0, bx1, by1] = all.reduce((o, r) => { for (let i = 0; i < r.length; i++) { const j = i % 2; o[j] = Math.min(o[j], r[i]); o[j + 2] = Math.max(o[j + 2], r[i]); } return o; }, [Infinity, Infinity, -Infinity, -Infinity]);
        const covered = ({ rings: [r] }) => {
            let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, n = 0, hit = 0;
            for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); }
            if (x1 < bx0 || x0 > bx1 || y1 < by0 || y0 > by1) return false;
            for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) { const x = x0 + (i + 0.5) / 7 * (x1 - x0), y = y0 + (j + 0.5) / 7 * (y1 - y0); if (inRing(r, x, y)) { n++; hit += taken(x, y); } }
            return n ? hit > 0.35 * n : taken((x0 + x1) / 2, (y0 + y1) / 2);
        };
        for (const key of ['buildings', 'outlines']) map[key] = map[key].filter((b) => !covered(b));
        // The ground it stands on is what lies round its foot, on the whole: on a slope neither its top nor its bottom.
        const foot = (clear.length ? gone : boxes.filter(({ from }) => !from).map(({ r }) => [r[0], r[1], r[2], r[1], r[2], r[3], r[0], r[3]])).flat(), own1 = { ax: X, ay: Y, foot };
        const ghost = (r, from, to, i) => own.push({ rings: [[r[0], r[1], r[2], r[1], r[2], r[3], r[0], r[3]]], h: to, min: from, ...own1, seed: (i * 0.618034 + 0.41) % 1, known: true, part: true, ghost: true, look: GHOST });
        boxes.forEach(({ r, from, to }, i) => ghost(r, from, to, i));
        parts.forEach(([look, roof, z0, z1, rise, turn, ...rings], i) => own.push({ rings: rings.map(put), h: z1 / 10, min: z0 / 10, ...own1, seed: (i * 0.618034 + 0.13) % 1, known: true, part: true, under: z0 > 0, look: { ...style, paint: looks[look], roof, rise: rise / 10, turn } }));
        if (meshes) map.bodies.push({ meshes, stuff, x: X, y: Y, k: u, foot });
        for (const t of masts) {
            map.masts.push({ ...t, x: X + (t.x ?? 0) * k, y: Y + (t.y ?? 0) * k, foot });
            t.rows.slice(1).forEach(([z, o], i) => { const w = (o + t.rows[i][1]) / 20; ghost([X - w, Y - w, X + w, Y + w], Math.max(t.rows[i][0] / 10, 20), z / 10, i); });
        }
    }
    return own;
}

/** How what is never drawn looks. */
const GHOST = Object.freeze({ paint: ['', '', '', ''], roof: 0, rise: 0, turn: 0 });
/** The height (m) of the ground a landmark stands on: the middle one of those round its foot. @param {number[]} foot x, y, … @param {(x:number, y:number) => number} elev */
export function levelOf({ foot }, elev) {
    const z = [], step = 2 * Math.max(1, Math.floor(foot.length / 400));
    for (let i = 0; i + 1 < foot.length; i += step) z.push(elev(foot[i], foot[i + 1]));
    return z.sort((a, b) => a - b)[z.length >> 1] ?? 0;
}

/** Where to stand instead, 25 m from its nearest side, for him who would stand in the middle of something as large as a pyramid; else the spot itself. @param {number[]} spot x, y, … */
export function besideOf({ buildings }, spot) {
    const b = buildings.find((o) => o.ghost && o.min < 3 && inRing(o.rings[0], spot[0], spot[1]));
    if (!b) return spot;
    const [x0, y0, x1, y1] = b.foot.reduce((o, v, i) => { const j = i % 2; o[j] = Math.min(o[j], v); o[j + 2] = Math.max(o[j + 2], v); return o; }, [Infinity, Infinity, -Infinity, -Infinity]), [x, y] = spot, sides = [[x, y0 - 25], [x, y1 + 25], [x0 - 25, y], [x1 + 25, y]];
    return [...sides.sort((p, q) => Math.hypot(p[0] - x, p[1] - y) - Math.hypot(q[0] - x, q[1] - y))[0], null, null];
}

/** OpenStreetMap's words for what walls and roofs are of: [skin], [material]; and the colours of those nobody gave one. */
const WALLS = { brick: SKIN.brick, stone: SKIN.stone, limestone: SKIN.stone, sandstone: SKIN.stone, marble: SKIN.tile, concrete: SKIN.concrete, glass: SKIN.panel, metal: SKIN.panel, wood: SKIN.boards }, ROOFS = { roof_tiles: MAT.tiles, slate: MAT.slate, metal: MAT.seam, copper: MAT.seam, lead: MAT.seam };

/** What geo/town.js dress is for any house: its walls, its roof, and how both meet. */
export function dressMark(b) {
    const { look } = b, [wall, of, roof, cover] = look.paint, r = b.rings[0], stone = /stone|marble|concrete/.test(of), hard = /stone|marble|concrete/.test(cover), c = rgb(wall || (stone && look.stone) || look.wall || 'd6cdb9');
    Object.assign(b, { face: FACE.blank, skin: (wall ? WALLS[of] : null) ?? (stone ? SKIN.stone : SKIN[look.skin] ?? SKIN.stucco), rgb: c, wear: 0, sale: false, shop: false, great: true, roof: 'flat', flat: 0, floors: 1, eaves: b.top, deck: b.top });
    // (Rows of windows where the style has them and the part is large enough for some.)
    const H = b.h - b.min - look.rise;
    if (look.face && H > 6 && b.area > 60) { b.face = FACE[look.face]; b.floors = Math.max(1, Math.round(H / (look.storey ?? 3.8))); }
    if (!look.roof || !(look.rise > 0.05)) return;
    b.box = boxOf(r, b.area);
    // (A roof with a ridge needs a plan with two long sides.)
    if (!b.box || (SHAPES[look.roof] && (b.rings.length > 1 || b.box.fill < 0.7))) return;
    Object.assign(b, { roof: look.roof, rise: look.rise, tileRgb: rgb(roof || (hard && look.stone) || look.tiles || '6d7075'), cover: hard ? MAT.plain : ROOFS[cover] ?? MAT[look.cover] ?? MAT.plain, base: [r], runs: [[b.box.hy, b.box.hy, b.box.hy, b.box.hy]], pitch: look.rise / b.box.hy });
    // (A ramp has no walls; less than none would be a roof to who draws them.)
    b.eaves = b.deck = Math.max(b.top - b.rise, b.top - b.h + b.min + 0.02);
}

/**
 * What one sees of a palace hall from near by (`style.hall`): red pillars before its long sides, painted beams on them, and between them doors, panelled below, latticed above. Nobody has
 * mapped them; they are how such halls are built.
 */
export function hallOf(m, b) {
    const { look } = b, [wall, of] = look.paint, H = b.eaves - (b.top - b.h) - b.min, r = b.rings[0], n = r.length;
    if (!look.hall || b.near > 170 || H < 3 || H > 14 || b.area < 60 || /stone|concrete/.test(of) || b.rings.length > 1) return;
    const z0 = b.top - b.h + b.min, side = (i) => Math.hypot(r[(i + 2) % n] - r[i], r[(i + 3) % n] - r[i + 1]), longest = Math.max(...Array.from({ length: n / 2 }, (_, i) => side(2 * i))), high = Math.min(H - 0.2, 7.5), beam1 = Math.min(0.9, 0.16 * high), red = rgb(wall || look.wall), dark = shade(red, 0.62), fine = b.near < 85;
    if (longest < 7) return;
    for (let i = 0; i < n; i += 2) {
        const L = side(i), x = r[i], y = r[i + 1];
        if (L < 0.7 * longest) continue;
        const ux = (r[(i + 2) % n] - x) / L, uy = (r[(i + 3) % n] - y) / L, nx = uy, ny = -ux, at = (a, o) => [x + ux * a + nx * o, y + uy * a + ny * o];
        if (nx * x + ny * y >= 0) continue;                  // (its back is to the viewer)
        const bays = Math.max(3, 2 * Math.round((L / (look.posts ?? 4.6) - 1) / 2) + 1), w = L / bays, zb = z0 + high - beam1;
        m.as(rgb(look.bands ?? '3d5c66')).box(...at(L / 2, 0.16), zb, zb + beam1, ux, uy, L / 2, 0.16, true).as([176, 142, 66]).box(...at(L / 2, 0.18), zb + 0.42 * beam1, zb + 0.5 * beam1, ux, uy, L / 2, 0.17);
        // (On the ground it stands on a stone step, as high as the ground is lower there.)
        if (b.min < 0.6) m.as(rgb(look.stone ?? 'cdc5b4'), MAT.skin, SKIN.stone).box(...at(L / 2, 0.2), b.low - 0.4, z0 + 0.12, ux, uy, L / 2 + 0.3, 0.75);
        for (let k = 0; k <= bays; k++) { const [px, py] = at(Math.min(Math.max(k * w, 0.25), L - 0.25), 0.3); m.as(red).rod(px, py, z0, zb, 0.24).as([168, 160, 146]).box(px, py, z0 - 0.3, z0 + 0.14, ux, uy, 0.36, 0.36); }
        for (let k = 1; k < bays - 1; k++) {
            // (The doors stand in every bay but the outer ones.)
            const a0 = k * w + 0.3, a1 = (k + 1) * w - 0.3, zp = z0 + 0.36 * (zb - z0), half = (a1 - a0) / 2, [cx, cy] = at((a0 + a1) / 2, 0.05);
            m.as(dark).box(cx, cy, z0 + 0.05, zp, ux, uy, half, 0.05);
            m.as([196, 178, 142], MAT.pane, 1 + Math.floor(((b.seed * 97 + k * 0.618) % 1) * 126)).face(...at(a0, 0.07), ...at(a1, 0.07), zp, zb - 0.1);
            m.as(red);
            for (let q = 0; q <= 4; q++) m.box(...at(a0 + (a1 - a0) * q / 4, 0.1), z0 + 0.05, zb - 0.05, ux, uy, q % 4 ? 0.07 : 0.1, 0.05);
            if (fine) for (let q = 1; q < 6; q++) m.box(cx + nx * 0.04, cy + ny * 0.04, zp + (zb - zp) * q / 6 - 0.02, zp + (zb - zp) * q / 6 + 0.02, ux, uy, half, 0.025);
        }
    }
}

/** How a roof rises from its eaves (0) to its ridge (1): [how far in, how high]; hollow in East Asia, broken on a gambrel, a quarter circle on a dome. */
const LINES = {
    straight: (s) => s, hollow: (s) => 0.55 * s + 0.45 * s * s, broken: (s) => (s < 0.35 ? s * 1.9 : 0.665 + (s - 0.35) * 0.515), arch: (s) => Math.sqrt(1 - (1 - s) ** 2),
};
/** shape: [line, how the ends are: 0 a hip up to the ridge, 1 a gable, between: so far up a hip and then a gable]. */
const SHAPES = { gabled: ['straight', 1], hipped: ['straight', 0], gambrel: ['broken', 1], mansard: ['broken', 0], barrel: ['arch', 1], wudian: ['hollow', 0], xieshan: ['hollow', 0.45] };
/** Shapes that close over any plan toward its middle: [how far out, how high]. */
const CLOSED = {
    pyramidal: [[1, 0], [0, 1]], cone: [[1, 0], [0, 1]], dome: Array.from({ length: 9 }, (_, i) => [Math.cos(i * TAU / 32), Math.sin(i * TAU / 32)]),
    onion: [[0.86, 0], [1.02, 0.12], [1.08, 0.25], [1.0, 0.4], [0.74, 0.56], [0.42, 0.7], [0.18, 0.83], [0.05, 0.95], [0, 1]],
};

/** Rings one over the other, each the plan drawn in toward its middle. Round plans (a dozen corners and more) are shaded round, others by their sides. */
function closed(m, b, rows, near) {
    const r = b.rings[0], n = r.length / 2, z = b.eaves, round = n > 11;
    let X = 0, Y = 0, v = 0;
    for (let i = 0; i < n; i++) { X += r[2 * i] / n; Y += r[2 * i + 1] / n; }
    rows = (near < 500 ? rows : rows.filter((_, i) => i % 4 === 0)).map(([o, h]) => [o, h * b.rise]);
    for (let i = 0, along = 0; i < n; i++) {
        const j = (i + 1) % n, x = r[2 * i] - X, y = r[2 * i + 1] - Y, x2 = r[2 * j] - X, y2 = r[2 * j + 1] - Y, L = Math.hypot(x2 - x, y2 - y) || 1, D = (y2 - y) / L * x - (x2 - x) / L * y, first = m.n;
        v = 0;
        rows.forEach(([o, h], k) => {
            const [o0, h0] = rows[Math.max(k - 1, 0)], [o1, h1] = rows[Math.min(k + 1, rows.length - 1)], out = h1 - h0, up = (o0 - o1) * D, l = Math.hypot(out, up) || 1;
            if (k) v += Math.hypot((o - rows[k - 1][0]) * D, h - rows[k - 1][1]);
            for (const [px, py, u] of [[x, y, along], [x2, y2, along + L]]) { const d = Math.hypot(px, py) || 1, nx = round ? px / d : (y2 - y) / L, ny = round ? py / d : (x - x2) / L; m.vert(X + px * o, Y + py * o, z + h, nx * out / l, ny * out / l, up / l, u, v); }
            if (k) { const q = first + 2 * k; m.tri(q - 2, q - 1, q + 1); m.tri(q - 2, q + 1, q); }
        });
        along += L;
    }
}

/** One slope over any plan, down toward `turn` degrees, and the walls that reach up to it. */
function skillion(m, b, tri) {
    const a = b.look.turn * DEG, u = Math.sin(a), w = Math.cos(a), of = (x, y) => x * u + y * w, all = b.rings.flatMap((r) => r.reduce((o, v, i) => (i % 2 ? o : [...o, of(v, r[i + 1])]), [])), lo = Math.min(...all), hi = Math.max(...all), at = (x, y) => b.eaves + b.rise * (hi - of(x, y)) / (hi - lo || 1), t = tri(b.rings), v = [], l = Math.hypot(b.rise, hi - lo) || 1;
    m.as(b.tileRgb, b.cover, 1 + Math.floor(b.seed * 60));
    for (const r of b.rings) for (let i = 0; i < r.length; i += 2) v.push(m.vert(r[i], r[i + 1], at(r[i], r[i + 1]), u * b.rise / l, w * b.rise / l, (hi - lo) / l, r[i] * w - r[i + 1] * u, (hi - of(r[i], r[i + 1])) * l / (hi - lo || 1)));
    for (let i = 0; i < t.length; i += 3) m.tri(v[t[i]], v[t[i + 1]], v[t[i + 2]]);
    m.as(b.rgb, MAT.skin, b.skin);
    for (const r of b.rings) for (let i = 0, n = r.length; i < n; i += 2) { const j = (i + 2) % n, z = at(r[i], r[i + 1]), z2 = at(r[j], r[j + 1]); if (Math.max(z, z2) < b.eaves + 0.05) continue; const A = [r[i], r[i + 1], b.eaves], B = [r[j], r[j + 1], b.eaves], C = [r[j], r[j + 1], z2], D = [r[i], r[i + 1], z]; if (z2 < b.eaves + 0.05) m.poly(A, B, D); else if (z < b.eaves + 0.05) m.poly(A, B, C); else m.poly(A, B, C, D); }
}

/** The roof of a landmark's part (dressMark), eaves, ridges and what carries them. */
export function crownOf(m, b, tri) {
    const near = b.near;
    if (CLOSED[b.roof]) { m.as(b.tileRgb, b.cover, 1 + Math.floor(b.seed * 60)); closed(m, b, CLOSED[b.roof], near); return; }
    if (b.roof === 'skillion') { skillion(m, b, tri); return; }
    const { look } = b, turned = look.turn === 1, { x: X, y: Y } = b.box, [ux, uy, hx, hy] = turned ? [-b.box.uy, b.box.ux, b.box.hy, b.box.hx] : [b.box.ux, b.box.uy, b.box.hx, b.box.hy], z = b.eaves, par = 1 + Math.floor(b.seed * 60);
    const [line, gable] = SHAPES[b.roof] ?? SHAPES.hipped, up = LINES[line], e = b.min > 0 || look.eave ? look.eave ?? 0 : 0.3, lift = look.lift ?? 0, A0 = hx + (gable === 1 ? Math.min(e, 0.5) : e), D0 = hy + e, low = z - e * b.pitch * 0.5;
    const R = near < 150 ? 7 : near < 450 ? 4 : 2, N = lift ? (near < 150 ? 12 : near < 450 ? 6 : 2) : 1, stop = gable === 1 ? 0 : gable ? gable : 1;
    const deep = (s) => D0 * (1 - s), long = (s) => Math.max(A0 - (gable === 1 ? 0 : Math.min(s, stop) * D0), 0), high = z + b.rise - low;
    /** A point of the roof in the house's own axes: `s` up the slope, `u` along the side (−1 … 1), on a long side or on an end. The corners of the eaves turn up and out. */
    const at = (s, u, end) => { const t = lift * Math.abs(u) ** 3.2 * (1 - Math.min(s / 0.5, 1)) ** 2, o = 1 + 0.35 * t / D0; return [end ? long(s) * (1 + 0.35 * t / A0) : u * long(s) * o, end ? u * deep(s) * o : deep(s) * (1 + 0.35 * t / D0), low + high * up(s) + t]; };
    const world = ([a, c, h], i, j) => [X + ux * a * i - uy * c * j, Y + uy * a * i + ux * c * j, h];
    const sheet = (end, i, j, s1) => {
        const rows = Math.max(1, Math.ceil(R * s1)), first = m.n;
        let v = 0;
        for (let r = 0; r <= rows; r++) {
            const s = s1 * r / rows, ds = 0.02;
            if (r) v += Math.hypot(deep(s) - deep(s1 * (r - 1) / rows), high * (up(s) - up(s1 * (r - 1) / rows)));
            const slope = high * (up(Math.min(s + ds, 1)) - up(Math.max(s - ds, 0))) / (deep(Math.max(s - ds, 0)) - deep(Math.min(s + ds, 1)) || 1), l = Math.hypot(1, slope);
            for (let q = 0; q <= N; q++) {
                const u = 2 * q / N - 1, p = at(s, u, end), w = world(p, i, j), na = end ? slope / l * i : 0, nc = end ? 0 : slope / l * j;
                m.vert(w[0], w[1], w[2], ux * na - uy * nc, uy * na + ux * nc, 1 / l, end ? p[1] : p[0], v);
                if (r && q) { const k = m.n - 1, o = k - N - 1; m.tri(o - 1, o, k); m.tri(o - 1, k, k - 1); }
            }
        }
        return first;
    };
    m.as(b.tileRgb, b.cover, par);
    for (const j of [1, -1]) { sheet(false, 1, j, 1); if (stop) sheet(true, j, 1, stop); }
    const wall = b.rgb;
    if (gable) for (const i of [1, -1]) {
        // The upright end over the hip, or from the eaves on: a fan about its middle.
        const g = gable === 1 ? 0 : gable, a = (gable === 1 ? hx : long(g) - 0.5), n = 6, mid = m.as(wall, MAT.skin, SKIN.stucco).vert(...world([a, 0, low + high * up(g)], i, 1), ux * i, uy * i, 0, 0, 0);
        for (let k = 0; k <= 2 * n; k++) { const s = g + (1 - g) * (1 - Math.abs(k - n) / n), c = (k < n ? -1 : 1) * Math.min(deep(s), gable === 1 ? hy : 1e9), q = m.vert(...world([a, c, low + high * up(s) - 0.05], i, 1), ux * i, uy * i, 0, c, high * up(s)); if (k) m.tri(mid, q - 1, q); }
    }
    if (near > 520 || !look.ridge) return;
    // The eaves' edge, the painted brackets under it, the ridges, the pillars.
    const edge = shade(b.tileRgb, 0.72), S = near < 150 ? N : 2;
    m.as(edge);
    for (const end of [false, true]) for (const j of [1, -1]) for (let q = 0; q < S && (stop || !end); q++) {
        const [p, o] = [2 * q / S - 1, 2 * (q + 1) / S - 1].map((u) => world(at(0, u, end), end ? j : 1, end ? 1 : j));
        m.poly([p[0], p[1], p[2] - 0.32], [o[0], o[1], o[2] - 0.32], o, p);
    }
    if (look.bands && near < 450) m.as(rgb(look.bands)).box(X, Y, z - 0.9, z - 0.05, ux, uy, hx + 0.35, hy + 0.35, true);
    const top = z + b.rise, L = long(1), w = clamp(hy * 0.045, 0.16, 0.45);
    m.as(shade(b.tileRgb, 0.9));
    if (L > 0.6) { m.box(X, Y, top - 0.1, top + 2.4 * w, ux, uy, L, w); for (const i of [1, -1]) m.box(X + ux * i * (L - w), Y + uy * i * (L - w), top, top + 6 * w, ux, uy, 1.3 * w, w * 0.9); }
    if (near < 300) for (const i of [1, -1]) for (const j of [1, -1]) for (let k = 0, n = near < 150 ? 5 : 2; stop && k < n; k++) {
        const p = world(at(stop * k / n, 1, false), i, j), q = world(at(stop * (k + 1) / n, 1, false), i, j), nx = -(q[1] - p[1]), ny = q[0] - p[0], l = Math.hypot(nx, ny) || 1, d = w * 0.7;
        for (const s of [-1, 1]) m.poly([p[0] + nx / l * d * s, p[1] + ny / l * d * s, p[2]], [q[0] + nx / l * d * s, q[1] + ny / l * d * s, q[2]], [q[0], q[1], q[2] + 2 * w], [p[0], p[1], p[2] + 2 * w]);
    }
}

/** Two sides of a ridge flatter than this (cosine) are one round surface. */
const CREASE = 0.76, UNIT = 0.05;
/**
 * A ready-made shape (scripts/build-landmarks.mjs `meshes`), drawn in the town's materials. Its corners get their normals here: round where it is round, sharp at its edges.
 * @param {{meshes:any[], stuff:any[], x:number, y:number, k:number, level:number}} t `level`: levelOf it, over the viewer's ground @param {(x:number, y:number) => number} ground
 */
export function bodyOf(m, { meshes, stuff, x: X, y: Y, k, level }, ground) {
    const z0 = level;
    m.at(X, Y, 1e9);
    for (const [l, dx, dy, dz, back] of meshes) {
        const n = dx.length, P = new Float32Array(3 * n), T = new Uint32Array(back.length), [c, mat, skin] = stuff[l], f = T.length / 3, N = new Float32Array(3 * f);
        for (let i = 0, a = 0, b = 0, h = 0; i < n; i++) { P[3 * i] = (a += dx[i]) * UNIT * k; P[3 * i + 1] = (b += dy[i]) * UNIT * k; P[3 * i + 2] = (h += dz[i]) * UNIT * k; }
        for (let i = 0, top = 0; i < T.length; i++) T[i] = back[i] ? top - back[i] : top++;
        // Which triangles meet in each point: a list in one array.
        const from = new Uint32Array(n + 1), at = new Uint32Array(T.length);
        for (const v of T) from[v + 1]++;
        for (let i = 0; i < n; i++) from[i + 1] += from[i];
        const next = from.slice();
        for (let t = 0; t < f; t++) {
            const [a, b, d] = [3 * T[3 * t], 3 * T[3 * t + 1], 3 * T[3 * t + 2]], ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[d] - P[a], vy = P[d + 1] - P[a + 1], vz = P[d + 2] - P[a + 2];
            N[3 * t] = uy * vz - uz * vy; N[3 * t + 1] = uz * vx - ux * vz; N[3 * t + 2] = ux * vy - uy * vx;       // (as long as twice its area: large ones count for more)
            for (let i = 0; i < 3; i++) at[next[T[3 * t + i]]++] = t;
        }
        const len = (t) => Math.hypot(N[3 * t], N[3 * t + 1], N[3 * t + 2]) || 1, made = new Map(), out = [0, 0, 0];
        m.as(rgb(c), MAT[mat] ?? MAT.plain, mat === 'skin' ? SKIN[skin] : mat === 'lamp' ? 1 : 0);
        for (let t = 0; t < f; t++) {
            const l0 = Math.hypot(N[3 * t], N[3 * t + 1], N[3 * t + 2]);
            if (l0 < 1e-4) continue;                         // (a line, no triangle)
            // Bricks lie level: along the wall, and up; on the flat, east and north. A round wall goes round in 24 straight steps, or its courses would be drawn out and pressed together.
            const flat = Math.hypot(N[3 * t], N[3 * t + 1]) > 0.5 * l0, way = flat ? Math.round(Math.atan2(N[3 * t + 1], N[3 * t]) / TAU * 24 + 24) % 24 : 24, ex = Math.cos(way / 24 * TAU), ey = Math.sin(way / 24 * TAU);
            for (let i = 0; i < 3; i++) {
                const v = T[3 * t + i];
                let nx = 0, ny = 0, nz = 0;
                for (let q = from[v]; q < from[v + 1]; q++) { const s = at[q]; if (N[3 * s] * N[3 * t] + N[3 * s + 1] * N[3 * t + 1] + N[3 * s + 2] * N[3 * t + 2] > CREASE * l0 * len(s)) { nx += N[3 * s]; ny += N[3 * s + 1]; nz += N[3 * s + 2]; } }
                const l1 = Math.hypot(nx, ny, nz) || 1, x = P[3 * v], y = P[3 * v + 1], z = P[3 * v + 2];
                nx /= l1; ny /= l1; nz /= l1;
                const key = (v * 4096 + (Math.round(nx * 7 + 8) << 8 | Math.round(ny * 7 + 8) << 4 | Math.round(nz * 7 + 8))) * 25 + way;
                let w = made.get(key);
                if (w === undefined) made.set(key, w = flat ? m.vert(X + x, Y + y, z0 + z, nx, ny, nz, y * ex - x * ey, z) : m.vert(X + x, Y + y, z0 + z, nx, ny, nz, x, y));
                out[i] = w;
            }
            m.tri(out[0], out[1], out[2]);
            // Where the ground falls away under a wall, the wall goes on down to it.
            for (let i = 0; i < 3; i++) {
                const a = 3 * T[3 * t + i], b = 3 * T[3 * t + (i + 1) % 3], e = 3 * T[3 * t + (i + 2) % 3];
                if (P[a + 2] > 0.35 || P[b + 2] > 0.35 || P[e + 2] < 0.4) continue;
                const ga = ground(X + P[a], Y + P[a + 1]) - z0 - 0.4, gb = ground(X + P[b], Y + P[b + 1]) - z0 - 0.4;
                if (Math.min(ga - P[a + 2], gb - P[b + 2]) < -0.45) m.poly([X + P[a], Y + P[a + 1], z0 + Math.min(ga, P[a + 2])], [X + P[b], Y + P[b + 1], z0 + Math.min(gb, P[b + 2])], [X + P[b], Y + P[b + 1], z0 + P[b + 2]], [X + P[a], Y + P[a + 1], z0 + P[a + 2]]);
            }
        }
    }
}

/** A square bar from A to B, w thick. */
function beam(m, A, B, w) {
    const d = [0, 1, 2].map((i) => B[i] - A[i]), l = Math.hypot(...d) || 1, [x, y, z] = d.map((v) => v / l), h = Math.hypot(x, y), a = h > 0.05 ? [-y / h, x / h, 0] : [1, 0, 0], b = [y * a[2] - z * a[1], z * a[0] - x * a[2], x * a[1] - y * a[0]], P = (E, s, t) => E.map((v, i) => v + (a[i] * s + b[i] * t) * w / 2);
    for (const [s, t] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) { const p = -t, q = s; m.poly(P(A, s, t), P(B, s, t), P(B, p, q), P(A, p, q)); }
}

/**
 * A tower of lattice: `rows` [height, half its width, how wide each leg is] (dm; a leg as wide as half the tower: one shaft), `n` fields up from row to row; turned by `turn` degrees.
 * Corner bars are solid and cast shadows; what is thin is drawn as wires, never thinner than a pixel.
 */
export function mastOf(m, f, t, fine = true) {
    const z0 = t.level, c = rgb(t.c), dark = shade(c, 0.8), ca = Math.cos((t.turn ?? 0) * DEG), sa = Math.sin((t.turn ?? 0) * DEG), near = Math.hypot(t.x, t.y), P = (x, y, z) => [t.x + x * ca - y * sa, t.y + x * sa + y * ca, z0 + z];
    m.at(t.x, t.y, 1e9);
    let bars = 0;
    for (let i = 0; i + 1 < t.rows.length; i++) {
        const [a, b] = [t.rows[i], t.rows[i + 1]].map((r) => r.map((v) => v / 10)), n = near < 900 ? b[3] * 10 : Math.ceil(b[3] * 5), mix = (k) => [0, 1, 2].map((j) => a[j] + (b[j] - a[j]) * k / n), thick = clamp(a[2] * 0.055, 0.18, 1.1);
        for (let k = 0; k < n; k++) {
            const p = mix(k), q = mix(k + 1), one = p[2] >= p[1] - 0.01;
            for (const sx of one ? [0] : [-1, 1]) for (const sy of one ? [0] : [-1, 1]) {
                // One leg, or the whole shaft: its four corners below and above.
                const box = ([h, o, g]) => (one ? [[-o, -o], [o, -o], [o, o], [-o, o]] : [[o - g, o - g], [o, o - g], [o, o], [o - g, o]].map(([x, y]) => [x * sx, y * sy])).map(([x, y]) => P(x, y, h)), lo = box(p), hi = box(q);
                for (let e = 0; e < 4; e++) {
                    const j = (e + 1) % 4;
                    m.as(c); beam(m, lo[e], hi[e], thick);
                    if (fine) { wire(f, c, lo[e], hi[j], thick * 0.5); wire(f, dark, lo[j], hi[e], thick * 0.5); wire(f, c, hi[e], hi[j], thick * 0.6); } else if (k % 2) beam(m, lo[e], hi[j], thick * 0.6);
                    bars += 4;
                }
            }
        }
    }
    // The arches between the legs, for show: they carry nothing.
    for (const [foot, crown, half] of (t.arches ?? []).map((d) => d.map((v) => v / 10))) for (const [ax, ay] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
        const rows = t.rows.map((r) => r.map((v) => v / 10)), out = (z) => { const i = Math.max(1, rows.findIndex((r) => r[0] >= z)), [p, q] = [rows[i - 1], rows[i]], k = (z - p[0]) / (q[0] - p[0]); return p[1] + (q[1] - p[1]) * k; };
        const at = (s, deep) => { const z = foot + (crown - foot - deep) * Math.sin(s * Math.PI), o = out(z) - 0.8, c = -Math.cos(s * Math.PI) * (half - deep); return P(ax * o - ay * c, ay * o + ax * c, z); }, N = 18;
        for (let i = 0; i < N; i++) { const [a0, a1, b0, b1] = [at(i / N, 0), at((i + 1) / N, 0), at(i / N, 3.2), at((i + 1) / N, 3.2)]; m.as(c); beam(m, a0, a1, 0.7); beam(m, b0, b1, 0.5); if (fine) { wire(f, c, a0, b1, 0.3); wire(f, c, b0, a1, 0.3); } bars += 2; }
    }
    for (const [z, r, h] of (t.decks ?? []).map((d) => d.map((v) => v / 10))) m.as(shade(c, 1.05)).box(t.x, t.y, z0 + z, z0 + z + h, ca, sa, r, r, true);
    if (fine) for (const [z, r] of (t.lights ?? []).map((d) => d.map((v) => v / 10))) for (const [x, y] of [[-r, -r], [r, -r], [r, r], [-r, r]]) glow(f, ...P(x, y, z), 2.2, [255, 190, 96]);
    return bars;
}
