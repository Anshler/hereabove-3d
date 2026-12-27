/**
 * Pointing at the ground: where a look from the eye meets it, whether one can stand there, and what place on Earth that is.
 *
 * Works on `site.open` (geo/open-ground.js), a grid of cells about the viewer (he is at column `u`, row `v` of it), never on the meshes: a look costs a few microseconds. All in the
 * site's own metres: east, north, up from the ground at its middle. Nothing here allocates.
 *
 * Pure (main thread, Node).
 * @module geo/stepping
 */
const TAU = 2 * Math.PI, MERC_R = 6378137, DEG = Math.PI / 180;
/** One steps so far (m) at least and at most. */
export const STEP_MIN = 1, STEP_MAX = 100;
/** A foot this deep (m) behind a rise or a kerb still counts as seen. */
const TOE = 0.35;

/** A hit to fill (hitGround, standNear): place and normal, metres from the eye; `wall`: something upright stopped the look. */
export const createHit = () => ({ e: 0, n: 0, z: 0, dist: Infinity, wall: false, nx: 0, ny: 0, nz: 1 });

/** The ground's height at (e, n), even between the cells' middles. */
export function groundAt(open, e, n) {
    const { n: N, cell, z, u: U, v: V } = open, x = Math.min(Math.max(e / cell + U - 0.5, 0), N - 1.001), y = Math.min(Math.max(n / cell + V - 0.5, 0), N - 1.001), i = x | 0, j = y | 0, u = x - i, v = y - j, o = j * N + i;
    return (z[o] * (1 - u) + z[o + 1] * u) * (1 - v) + (z[o + N] * (1 - u) + z[o + N + 1] * u) * v;
}

/** The cell (e, n) is in, −1 outside of the map. */
function cellAt({ n: N, cell, u, v }, e, n) {
    const i = Math.floor(e / cell + u), j = Math.floor(n / cell + v);
    return i < 0 || j < 0 || i >= N || j >= N ? -1 : j * N + i;
}

/** Can one stand at (e, n)? */
export const isOpen = (open, e, n) => { const k = cellAt(open, e, n); return k >= 0 && open.ok[k] === 1; };

/**
 * Follows a look from cell to cell until it meets ground or wall.
 * @param {object} open site.open
 * @param {ArrayLike<number>} eye east, north, up (m)
 * @param {ArrayLike<number>} dir the same axes, any length
 * @param {ReturnType<typeof createHit>} out
 * @param {number} [far] no farther than this (m along the look)
 * @returns {ReturnType<typeof createHit>|false} out, or false (`dist` Infinity) where it leaves the map or goes on over it
 */
export function hitGround(open, eye, dir, out, far = Infinity) {
    const { n: N, cell, u, v, z, top, hang } = open, l = Math.hypot(dir[0], dir[1], dir[2]) || 1, dx = dir[0] / l, dy = dir[1] / l, dz = dir[2] / l, ex = eye[0], ey = eye[1], ez = eye[2];
    out.dist = Infinity;
    out.wall = false;
    let i = Math.floor(ex / cell + u), j = Math.floor(ey / cell + v);
    const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1, tx = dx ? cell / Math.abs(dx) : Infinity, ty = dy ? cell / Math.abs(dy) : Infinity;
    let nx = dx ? ((i + (dx > 0 ? 1 : 0) - u) * cell - ex) / dx : Infinity, ny = dy ? ((j + (dy > 0 ? 1 : 0) - v) * cell - ey) / dy : Infinity;
    // (`t`: where the look enters the cell, `up`: how high over the ground it is there; the cell the eye is in stops nothing.)
    for (let t = 0, up = ez - groundAt(open, ex, ey), side = -1; i >= 0 && j >= 0 && i < N && j < N && t <= far;) {
        const k = j * N + i, h = ez + dz * t, t1 = Math.min(nx, ny), end = Math.min(t1, 1e4), h1 = ez + dz * end, low = Math.min(h, h1), over = top[k] - z[k];
        if (side >= 0 && over > 0.02 && low < top[k]) {
            // A wall's face, or its roof, met from above.
            if (h < top[k]) return wall(open, i, j, side, sx, sy, t, eye, dx, dy, dz, out);
            return lid(top[k], eye, dx, dy, dz, far, out);
        }
        if (over < -0.5) {
            const q = 2 * Math.round(-1 - over), under = hang[q], roof = hang[q + 1];
            if (h > under && h < roof && side >= 0) return wall(open, i, j, side, sx, sy, t, eye, dx, dy, dz, out);
            if (h >= roof && h1 < roof) return lid(roof, eye, dx, dy, dz, far, out);
            if (h <= under && h1 > under) return lid(under, eye, dx, dy, dz, far, out);
        }
        const x1 = ex + dx * end, y1 = ey + dy * end, up1 = h1 - groundAt(open, x1, y1);
        if (up1 <= 0) {
            // Between here and the cell's far side: by halves.
            let a = t, b = end;
            if (up > 0) for (let q = 0; q < 14; q++) { const c = (a + b) / 2; if (ez + dz * c > groundAt(open, ex + dx * c, ey + dy * c)) a = c; else b = c; }
            const e = ex + dx * b, n = ey + dy * b, s = 1.26, gx = (groundAt(open, e + s, n) - groundAt(open, e - s, n)) / (2 * s), gy = (groundAt(open, e, n + s) - groundAt(open, e, n - s)) / (2 * s), g = Math.hypot(gx, gy, 1);
            if (b > far) return false;
            out.e = e; out.n = n; out.z = groundAt(open, e, n); out.dist = b;
            out.nx = -gx / g; out.ny = -gy / g; out.nz = 1 / g;
            return out;
        }
        if (t1 === Infinity) return false;
        up = up1;
        t = t1;
        if (nx < ny) { i += sx; nx += tx; side = 0; } else { j += sy; ny += ty; side = 1; }
    }
    return false;
}

/** The look stops at something level, `height` up: a roof, or the underside of what hangs there. */
function lid(height, eye, dx, dy, dz, far, out) {
    const t = (height - eye[2]) / dz;
    if (t > far) return false;
    out.e = eye[0] + dx * t; out.n = eye[1] + dy * t; out.z = height; out.dist = t; out.wall = true;
    out.nx = 0; out.ny = 0; out.nz = dz > 0 ? -1 : 1;
    return out;
}

/** The look stops at a wall: its face as the cells about it have it, or the side the look came in by. */
function wall({ n: N, cell, z, top }, i, j, side, sx, sy, t, eye, dx, dy, dz, out) {
    let gx = 0, gy = 0;
    for (let v = -2; v <= 2; v++) for (let u = -2; u <= 2; u++) {
        const x = i + u, y = j + v;
        if (x >= 0 && y >= 0 && x < N && y < N && top[y * N + x] - z[y * N + x] > 0.5) { gx -= u; gy -= v; }
    }
    const g = Math.hypot(gx, gy), faces = g > 2 && gx * dx + gy * dy < 0;
    out.e = eye[0] + dx * t; out.n = eye[1] + dy * t; out.z = eye[2] + dz * t; out.dist = t; out.wall = true;
    out.nx = faces ? gx / g : side ? 0 : -sx; out.ny = faces ? gy / g : side ? -sy : 0; out.nz = 0;
    return out;
}

/**
 * The nearest spot to (e, n) one can stand on, itself if one can, at most `within` metres off.
 * @returns {ReturnType<typeof createHit>|false} out, or false
 */
export function standNear(open, e, n, within, out) {
    const { n: N, cell, u, v, ok } = open, i0 = Math.floor(e / cell + u), j0 = Math.floor(n / cell + v), r = Math.ceil(within / cell) + 1;
    let best = within * within + 1e-9, X = e, Y = n;
    if (isOpen(open, e, n)) best = -1;
    else for (let j = Math.max(0, j0 - r); j <= Math.min(N - 1, j0 + r); j++) for (let i = Math.max(0, i0 - r); i <= Math.min(N - 1, i0 + r); i++) {
        if (ok[j * N + i] !== 1) continue;
        // (Well inside the cell, not on its very edge.)
        const mx = (i + 0.5 - u) * cell, my = (j + 0.5 - v) * cell, x = Math.min(Math.max(e, mx - 0.35 * cell), mx + 0.35 * cell), y = Math.min(Math.max(n, my - 0.35 * cell), my + 0.35 * cell), d = (x - e) ** 2 + (y - n) ** 2;
        if (d < best) { best = d; X = x; Y = y; }
    }
    if (best === within * within + 1e-9) return false;
    out.e = X; out.n = Y; out.z = groundAt(open, X, Y); out.wall = false; out.dist = Infinity;
    out.nx = 0; out.ny = 0; out.nz = 1;
    return out;
}

const look = new Float64Array(3), seen = createHit();
/**
 * May one step to a spot (hitGround's or standNear's): 1 to 100 m off along the ground, open, and in sight from the eye?
 * @param {object} open @param {ArrayLike<number>} eye @param {{e:number, n:number, z:number, wall:boolean}} hit
 */
export function canStep(open, eye, hit) {
    if (!hit || hit.wall) return false;
    const d = Math.hypot(hit.e - eye[0], hit.n - eye[1]);
    if (!(d >= STEP_MIN && d <= STEP_MAX) || !isOpen(open, hit.e, hit.n)) return false;
    look[0] = hit.e - eye[0]; look[1] = hit.n - eye[1]; look[2] = hit.z + TOE - eye[2];
    const l = Math.hypot(look[0], look[1], look[2]);
    return !hitGround(open, eye, look, seen, l - 0.3);
}

/** Something upright this near (m) ahead fills the picture. Whoever points nearer than MEANT means that very spot; else he is given his room up to SHORT before it, looked for every TRY. */
const ROOM = 2.6, MEANT = 4, SHORT = 3.2, TRY = 0.4;
const stood = new Float64Array(3), short = createHit();
/** How far (m) before him who stands at (e, n) and looks along (x, y), level, something upright is: ROOM at most. */
function roomAt(open, e, n, eyeM, x, y) {
    stood[0] = e; stood[1] = n; stood[2] = groundAt(open, e, n) + eyeM;
    look[0] = x; look[1] = y; look[2] = 0;
    return hitGround(open, stood, look, seen, ROOM) && seen.wall ? seen.dist : ROOM;
}
/**
 * A street's ground ends at a wall, and there one clicks: but he who went there would have his face against it. If the look he will have has something upright close before it, the spot is
 * drawn back toward him who goes, as far as it takes.
 * @param {object} open @param {ArrayLike<number>} eye @param {number} x @param {number} y the way he looks, on the level @param {{e:number, n:number, z:number}} spot one that can be stepped to; changed in place
 * @returns {boolean} whether it was moved
 */
export function leaveRoom(open, eye, x, y, spot) {
    const e0 = spot.e, n0 = spot.n, dx = eye[0] - e0, dy = eye[1] - n0, d = Math.hypot(dx, dy), eyeM = eye[2] - groundAt(open, eye[0], eye[1]);
    if (d < MEANT || !(Math.abs(x) + Math.abs(y) > 1e-6)) return false;
    let room = roomAt(open, e0, n0, eyeM, x, y), moved = false;
    for (let b = TRY; b <= SHORT && b < d - 2 && room < ROOM; b += TRY) {
        short.e = e0 + dx / d * b; short.n = n0 + dy / d * b;
        if (!isOpen(open, short.e, short.n)) continue;
        const r = roomAt(open, short.e, short.n, eyeM, x, y);
        short.z = groundAt(open, short.e, short.n);
        if (r < room + 0.2 || !canStep(open, eye, short)) continue;
        room = r;
        spot.e = short.e; spot.n = short.n; spot.z = short.z;
        moved = true;
    }
    return moved;
}

/**
 * The place e metres east and n north of one: the very spot a site's own metres mean.
 * @param {{lat:number, lon:number, mpp?:number}} at site.at
 * @param {{lat:number, lon:number}} [out] given, it is filled and returned
 */
export function offsetToLatLon(at, e, n, out = { lat: 0, lon: 0 }) {
    const s = Math.sin(at.lat * DEG), mpp = at.mpp ?? Math.cos(at.lat * DEG) * TAU * MERC_R, y = 0.5 - Math.log((1 + s) / (1 - s)) / (2 * TAU) - n / mpp;
    out.lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / DEG;
    out.lon = ((at.lon + e / mpp * 360 + 180) % 360 + 360) % 360 - 180;
    return out;
}
/** And back: how far east and north of `at` a place lies (out[0], out[1]). */
export function latLonToOffset(at, lat, lon, out) {
    const f = (v) => { const s = Math.sin(v * DEG); return 0.5 - Math.log((1 + s) / (1 - s)) / (2 * TAU); }, mpp = at.mpp ?? Math.cos(at.lat * DEG) * TAU * MERC_R;
    out[0] = ((lon - at.lon + 540) % 360 - 180) / 360 * mpp;
    out[1] = (f(at.lat) - f(lat)) * mpp;
    return out;
}
