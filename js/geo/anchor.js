/**
 * What ties everything made up in the sky view's surroundings to the ground and not to who looks at it: one steps from spot to spot
 * (geo/stepping.js), each spot is built anew about its own middle, and every lamp, tree and tuft must be found where it was.
 *
 * Two of its places, any distance apart, give the same map metres for the same point to some 1e-8 m. So: draw lots from whole
 * numbers (hash of rounded map metres, of a street's or a house's own number), lay grids over the map (gridOf), decide things
 * in an order the map gives, never by how far off they are; what is made for the viewer goes by `home`, where he began to walk.
 *
 * Pure.
 * @module geo/anchor
 */
const TAU = 2 * Math.PI, MERC_R = 6378137;

/** 0…1 from whole numbers: the same for the same spot on the map. */
export const hash = (i, j, k = 0) => {
    let n = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 1442695041)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    n = Math.imul(n ^ (n >>> 15), 1103515245);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
};

/**
 * @typedef {{x0:number, y0:number, s:number, hx:number, hy:number, X:(x:number) => number, Y:(y:number) => number, x:(X:number) => number,
 *   y:(Y:number) => number, at:(x:number, y:number, k?:number, m?:number) => number, off:(x:number, y:number) => number}} Anchor
 *   `x0`, `y0`: the frame's middle in map metres, `s` of them to one of its own; `X`, `Y` local → map, `x`, `y` back; `at`: a lot 0…1 for the spot, the same
 *   within 1/m map metres; `hx`, `hy`: home in local metres; `off`: how far from home
 */
/**
 * @param {{cx:number, cy:number, mpp:number}} frame geo/scenery.js's
 * @param {number} lat home's latitude: map metres are true ones to a hundredth, and of one length for a whole degree
 * @param {number} [hx] @param {number} [hy]
 * @returns {Anchor}
 */
export function anchorOf({ cx, cy, mpp }, lat, hx = 0, hy = 0) {
    const K = Math.cos(Math.round(lat) * TAU / 360) * TAU * MERC_R, x0 = cx * K, y0 = -cy * K, s = K / mpp;
    return anchor(x0, y0, s, hx, hy);
}
const anchor = (x0, y0, s, hx, hy) => ({
    x0, y0, s, hx, hy, X: (x) => x * s + x0, Y: (y) => y * s + y0, x: (X) => (X - x0) / s, y: (Y) => (Y - y0) / s,
    at: (x, y, k = 0, m = 4) => hash(Math.round((x * s + x0) * m), Math.round((y * s + y0) * m), k), off: (x, y) => Math.hypot(x - hx, y - hy),
});
/** For a map that lies nowhere (tests, and what is only compared with itself). */
export const NOWHERE = Object.freeze(anchor(0, 0, 1, 0, 0));

/** A tile's column on the map of the world, from whichever side of the date line it was counted. */
export const column = ({ z, x }) => { const k = 2 ** z; return ((x % k) + k) % k; };

/**
 * A grid of n² cells, `c` map metres each, whose lines lie on the map: `cell` in local metres; a point is in column
 * floor(x / cell + u), row floor(y / cell + v) (geo/scenery.js fillRings takes both). The viewer is in one of the middle ones.
 */
export function gridOf(w, n, c) {
    const a = w.x0 / c, b = w.y0 / c, I = Math.round(a) - n / 2, J = Math.round(b) - n / 2;
    return { n, cell: c / w.s, u: a - I, v: b - J, I, J };
}

/** The cell of c map metres a point is in, as one small whole number: its neighbours are 65536 (east) and 1 (north) away. (Counted from the viewer's own, or a Map would have to keep doubles.) */
export function cellKey(w, c) {
    const I = Math.floor(w.x0 / c), J = Math.floor(w.y0 / c), k = w.s / c, a = w.x0 / c, b = w.y0 / c;
    return (x, y) => (Math.floor(x * k + a) - I) * 65536 + Math.floor(y * k + b) - J;
}
