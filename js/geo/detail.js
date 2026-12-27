/**
 * One tile of ground texture for the sky view's streets, made in code (the scenery worker builds it once):
 * RGBA8, DETAIL_N², repeating. R: grit (stones in asphalt, sand in concrete); G: soft stains, several sizes;
 * B: cracks (255 none … 0 in the crack); A: worn patches with clear edges. The terrain shader reads it at a
 * few scales, and its mipmaps keep the far street calm where noise worked out per pixel would shimmer.
 *
 * Pure.
 * @module geo/detail
 */
export const DETAIL_N = 512;

const rand = (i, j, k) => { let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 2147483647 % 1274126177) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

/** Tileable value noise of p cells to the tile. */
export function value(N, p, k) {
    const out = new Float32Array(N * N), s = p / N;
    for (let y = 0; y < N; y++) {
        const v = y * s, j = Math.floor(v), f = v - j, g = f * f * (3 - 2 * f), j1 = (j + 1) % p;
        for (let x = 0; x < N; x++) {
            const u = x * s, i = Math.floor(u), e = u - i, t = e * e * (3 - 2 * e), i1 = (i + 1) % p;
            const a = rand(i, j, k), b = rand(i1, j, k), c = rand(i, j1, k), d = rand(i1, j1, k);
            out[y * N + x] = (a + (b - a) * t) * (1 - g) + (c + (d - c) * t) * g;
        }
    }
    return out;
}

/** Tileable cells: nearest and second nearest distance (in cells) and the nearest's own number, at warped places. */
export function cells(N, p, k, warpX, warpY, warp) {
    const px = new Float32Array(p * p), py = new Float32Array(p * p), id = new Float32Array(p * p);
    for (let i = 0; i < p * p; i++) { px[i] = rand(i, 1, k); py[i] = rand(i, 2, k); id[i] = rand(i, 3, k); }
    const near = new Float32Array(N * N), edge = new Float32Array(N * N), own = new Float32Array(N * N), s = p / N;
    for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
            const o = y * N + x, u = x * s + (warp ? (warpX[o] - 0.5) * warp : 0) + p, v = y * s + (warp ? (warpY[o] - 0.5) * warp : 0) + p;
            const i = Math.floor(u), j = Math.floor(v);
            let a = 9, b = 9, n = 0;
            for (let q = j - 1; q <= j + 1; q++) {
                for (let r = i - 1; r <= i + 1; r++) {
                    const c = (q % p) * p + (r % p), dx = r + px[c] - u, dy = q + py[c] - v, d = dx * dx + dy * dy;
                    if (d < a) { b = a; a = d; n = c; } else if (d < b) b = d;
                }
            }
            a = Math.sqrt(a);
            near[o] = a; edge[o] = Math.sqrt(b) - a; own[o] = id[n];
        }
    }
    return { near, edge, own };
}

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** @returns {Uint8Array} DETAIL_N² RGBA texels (about 0.2 s in the worker) */
export function detailTile(N = DETAIL_N) {
    const out = new Uint8Array(N * N * 4);
    const w1 = value(N, 8, 11), w2 = value(N, 8, 12), n16 = value(N, 16, 13), n32 = value(N, 32, 14), n64 = value(N, 64, 15), n5 = value(N, 5, 16);
    const stones = cells(N, 100, 21, null, null, 0), crack = cells(N, 7, 22, w1, w2, 1.1), fine = cells(N, 19, 23, n16, n32, 0.7), patch = cells(N, 6, 24, null, null, 0);
    for (let i = 0; i < N * N; i++) {
        const stone = (1 - smooth(0.25, 0.62, stones.near[i])) * (0.35 + 0.65 * stones.own[i]);
        out[4 * i] = 255 * clamp(0.30 + 0.62 * stone + 0.16 * (rand(i, 7, 1) - 0.5), 0, 1);
        out[4 * i + 1] = 255 * clamp(0.40 * w1[i] + 0.27 * n16[i] + 0.19 * n32[i] + 0.14 * n64[i], 0, 1);
        // Only some of the joints between the cells have opened.
        const big = 1 - (1 - smooth(0.0, 0.016, crack.edge[i])) * smooth(0.50, 0.66, n5[i]);
        const small = 1 - 0.6 * (1 - smooth(0.0, 0.035, fine.edge[i])) * smooth(0.66, 0.82, w2[i]);
        out[4 * i + 2] = 255 * Math.min(big, small);
        out[4 * i + 3] = 255 * (patch.own[i] > 0.62 ? smooth(0.0, 0.03, patch.edge[i]) : 0);
    }
    return out;
}
