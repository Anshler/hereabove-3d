/**
 * The waves on a sea or a great lake (geo/surf.js finds it, render/sea.js draws it, app/sound.js lets it be heard).
 *
 * Physics: how high and how long the waves are that a wind raises over so much water, how they shorten, slow down and break where it
 * gets shallow. Decoration: the swell from storms far away, which no forecast here knows: as high as is usual for the latitude,
 * less in enclosed seas, a little more or less from day to day.
 *
 * Pure.
 * @module geo/waves
 */
const G = 9.81, TAU = 2 * Math.PI, DEG = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** The fetch grid (geo/surf.js coastOf): cells across, wind directions; bytes are logarithms of metres. */
export const FETCH_N = 64, WINDS = 16;
const FETCH_MOST = 150000, FETCH_LOG = Math.log2(1 + FETCH_MOST / 50);
export const fetchByte = (m) => Math.round(255 * clamp(Math.log2(1 + m / 50) / FETCH_LOG, 0, 1));
export const fetchM = (b) => 50 * (2 ** (b / 255 * FETCH_LOG) - 1);

/**
 * Waves a wind of U m/s has raised over F metres of water, blowing for half a day: significant height (m) and peak period (s).
 * Growth after JONSWAP; full grown they are 0.0246 U² high, whatever the fetch.
 */
export function windSea(U, F) {
    if (!(U > 0.3 && F > 0)) return [0, 1];
    const x = Math.min(G * F / (U * U), (G * 43200 / U / 68.8) ** 1.5, 2.3e4);
    return [0.0016 * Math.sqrt(x) * U * U / G, Math.max(0.286 * Math.cbrt(x) * U / G, 1)];
}

/** Seas the ocean's swell hardly reaches: south, north, west, east (degrees), how much of it is left. The first that holds the place counts. */
const ENCLOSED = [
    [36.5, 47.5, 27, 55, 0.12], [30, 46, -5.5, 36.5, 0.30], [53.4, 66, 9.5, 31, 0.10], [12.5, 30, 32, 43.5, 0.15], [23.5, 30.6, 47.5, 56.4, 0.10], [51, 58, -1, 9.5, 0.45], [49.5, 55.6, -6, 2, 0.35],
    [36.5, 47, 128, 139.6, 0.40], [30, 41, 117, 126.6, 0.25], [6, 13.6, 99, 105, 0.20], [-8, 6, 98, 119, 0.20], [3, 23, 105, 121, 0.55], [18, 30.6, -98, -82, 0.35], [9, 18, -88, -61.5, 0.55],
];
/** The usual swell of an open coast at that hour: height (m) and period (s, 8 to 12 on the oceans). */
export function swellAt(lat, lon, tMs) {
    const a = Math.abs(lat), e = ENCLOSED.find(([s, n, w, o]) => lat > s && lat < n && lon > w && lon < o)?.[4] ?? 1, d = tMs / 864e5, p = Math.round(lat / 4) * 1.7 + Math.round(lon / 4) * 2.3;
    const days = 0.6 * Math.sin(TAU * d / 5.3 + p) + 0.4 * Math.sin(TAU * d / 2.9 + 2.6 * p) + 0.3 * Math.sin(TAU * d / 13 + 4.1 * p);
    return [e * (1.0 + 0.7 * smooth(18, 45, a) + (lat < -25 ? 0.2 : 0)) * Math.exp(0.38 * days), (0.45 + 0.55 * Math.min(1, 1.6 * e)) * (9.4 + 1.2 * smooth(18, 45, a) + 0.9 * days)];
}

/** Depth (m) off a beach d metres out (Dean's profile of fine sand), and the time (s) a wave takes from there to the shore: at the root of g × depth, its own height counted in, so that it does not stop at the brink. The shader has the same. */
export const depthAt = (d) => 0.10 * Math.cbrt(d) ** 2;
export const arrival = (d) => 1.5 * (Math.cbrt(d + 3) ** 2 - Math.cbrt(3) ** 2) / Math.sqrt(G * 0.10);
/** Where waves of height H break: in water 1.3 times as deep. */
export const breaksAt = (H) => (1.3 * H / 0.10) ** 1.5;
/** How far (m) waves H high, T seconds long run up a beach that rises 1 in 14 (Stockdon 2006). */
export const runUp = (H, T) => { const l = Math.sqrt(H * 1.56 * T * T); return 14 * 1.1 * (0.35 * 0.0714 + 0.5 * Math.sqrt(0.563 * 0.0051 + 0.004)) * l; };

/** The trains of waves drawn out at sea: the swell's first, then the wind's: period (part of the peak's), turn (degrees), share of the height. */
export const SWELLS = 3;
const TRAINS = [[1, 0, 0.72], [0.88, -10, 0.50], [1.13, 8, 0.48],
    [1.12, 9, 0.42], [0.94, -14, 0.50], [0.80, 24, 0.44], [0.67, -31, 0.38], [0.55, 14, 0.30], [0.46, -48, 0.26], [0.38, 38, 0.20], [0.31, -20, 0.16], [0.25, 55, 0.12]];
export const TRAINS_MOST = TRAINS.length;

/**
 * The sea of the moment along one coast.
 * @param {{fetch:Uint8Array, swell:Uint8Array, from:number, near:Int32Array|number[]}} coast geo/surf.js; `from`: where the swell comes from (degrees); `near`: the
 *   cells off the shore round the viewer
 * @param {{windMs:number, windDeg:number}} w @param {[number, number]} swell swellAt()
 * @param {Uint8Array} out FETCH_N² times four: the swell there, the wind's waves there, in 255ths of `swell` and `wind` (the third, how much of the water is the sea's, is the caller's)
 * @returns {{swell:number, wind:number, hs:number, t:number, ts:number, tw:number}} the highest of both (m); at the shore round the viewer together (m), the
 *   period they come in with (s); the periods of both
 */
export function seaState({ fetch, swell, near }, { windMs: U, windDeg }, [Hs, Ts], out) {
    const N = FETCH_N * FETCH_N, k = ((windDeg / 360 % 1) + 1) % 1 * WINDS, a = Math.floor(k) % WINDS, b = (a + 1) % WINDS, f = k - Math.floor(k);
    const F = (i) => fetchM(fetch[a * N + i] * (1 - f) + fetch[b * N + i] * f), most = near.reduce((m, i) => Math.max(m, F(i)), 0), [top, tw] = windSea(U, Math.max(most, 2000));
    let hs = 0, ws = 0;
    for (let i = 0; i < N; i++) { out[4 * i] = swell[i]; out[4 * i + 1] = 255 * Math.min(1, windSea(U, F(i))[0] / (top || 1)); }
    for (const i of near) { hs = Math.max(hs, Hs * out[4 * i] / 255); ws = Math.max(ws, top * out[4 * i + 1] / 255); }
    const e = hs * hs + ws * ws;
    return { swell: Hs, wind: top, hs: Math.sqrt(e), t: e > 0 ? (hs * hs * Ts + ws * ws * tw) / e : 3, ts: Ts, tw };
}

/** Sets train i of a sea: wave vector (rad/m, east and north), angular speed (rad/s), amplitude (m). Deep water: 1.56 T² m long, 1.56 T m/s fast. */
export function trainOf(i, s, from, windDeg, out) {
    const [r, turn, share] = TRAINS[i], own = i < SWELLS, T = r * (own ? s.ts : s.tw), k = TAU / (1.56 * T * T), a = ((own ? from : windDeg) + turn + 180) * DEG;
    out[0] = k * Math.sin(a); out[1] = k * Math.cos(a); out[2] = TAU / T; out[3] = share * (own ? s.swell : s.wind) * 0.354;
    return out;
}
