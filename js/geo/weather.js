/**
 * The real weather of a place and moment for the sky view: hourly values from Open-Meteo (keyless,
 * CC BY 4.0), whose archive (ERA5) starts in 1940 and whose forecast ends 15 days from today. Outside
 * that, beyond 85° of latitude, or when nothing arrives, there is none (null): never an invented one.
 *
 * Requests: three UTC days at a time, plus the ten before (wet streets) and the day after (no seam); then, where it is cold and once for a place and its
 * winter, the daily values since the summer before: lying snow and ice are counted from them. They carry the place to 0.1° (about 10 km) and those
 * dates, no referrer and no credentials, and go out one after the other.
 *
 * Pure apart from fetch.
 * @module geo/weather
 */
import { FIRST_DAY, DAYS_AHEAD as AHEAD, weatherReach, clamp01, ramp, frosts, seaIce, usualTemp, winterOf, snowLine, rimeAfter, MELTS, THAWED, FROZEN } from '../core/weather-taste.js';

/**
 * @typedef {{ok:true, kind:'past'|'forecast', tempC:number, humidity:number, cloud:number, low:number, mid:number,
 *   high:number, visM:number|null, rainMmH:number, snowCmH:number, snowDepthM:number, wet:number, pool:number, windMs:number,
 *   windDeg:number, code:number, ice:number, seaIce:number, rime:number, snowLineM:number}} Weather humidity, cloud cover (total and by height), `wet` (the film on the streets: how dark
 *   and glossy they are) and `pool` (the water standing in their low spots) are 0–1; `visM` is null where the source has none; the wind blows from `windDeg`; `code` is WMO 4677's;
 *   `ice`, `seaIce` how far lakes and the sea are frozen, `rime` the white frost, 0–1; snow lies from `snowLineM` above the place on
 */

const FORECAST = 'https://api.open-meteo.com/v1/forecast', ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive';
/** The hourly variables: a chunk's first columns, in this order; `SCALE` turns percent into 0–1. */
export const VARS = Object.freeze(['temperature_2m', 'relative_humidity_2m', 'precipitation', 'rain', 'snowfall', 'snow_depth',
    'weather_code', 'cloud_cover', 'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high', 'visibility', 'wind_speed_10m', 'wind_direction_10m']);
const TEMP = 0, HUM = 1, PRECIP = 2, RAIN = 3, SNOW = 4, DEPTH = 5, CODE = 6, CLOUD = 7, LOW = 8, MID = 9, HIGH = 10, VIS = 11, WIND = 12, DIR = 13, WET = 14, POOL = 15, FROST = 16, RIME = 17, SEA = 18;
/** Numbers an hour. */
export const COLS = 19;
const SCALE = { [HUM]: 0.01, [CLOUD]: 0.01, [LOW]: 0.01, [MID]: 0.01, [HIGH]: 0.01 };

/** The daily ones: the warmest and the coldest hour (°C), all that fell (mm of water), and the snow of it (cm). */
export const DAYS = Object.freeze(['temperature_2m_max', 'temperature_2m_min', 'precipitation_sum', 'snowfall_sum']);

const { max, min, exp, floor, abs, sqrt, PI } = Math;
const HOUR = 36e5, DAY = 24 * HOUR;
/** Days per chunk (without those around it), days before it; how far back the forecast service goes (days from today). */
const CORE = 3, PAST = 10, BACK = 92;
const MAX_LAT = 85;
/** A new place or date is asked for once it has settled; a stalled request once more, with three times the patience. A forecast ages. */
const SETTLE_MS = 300, TIMEOUT_MS = 4000, STALE_MS = 3 * HOUR, AGAIN_MS = 6e4;
const KEEP = 12;
/** Warmer than this (°C over the fortnight), what a winter has left behind is nobody's concern. How long snow and ice take to change from a guess to the count (ms). */
const COLD = 12, FADE_MS = 2500;
/** Snow deeper (m) than a town's ever is: from here on, wholly at 3 m, the service speaks for a glacier. */
const TOWN_M = 2.4;
/** °C per metre, for the height between the service's ground (0.1° away) and the real one. */
const LAPSE = 0.0065;

/**
 * The chunk an instant lies in, and which service has it. Pure. (Far ahead it reaches back to yesterday, where the winter's count ends: settle().)
 * @param {number} tMs
 * @param {number} nowMs
 * @returns {{k:number, archive:boolean, from:number, to:number}|null} UTC days since 1970, both included
 */
export function chunkFor(tMs, nowMs) {
    const day = floor(tMs / DAY), today = floor(nowMs / DAY);
    if (!Number.isFinite(day) || weatherReach(tMs, nowMs)) return null;
    const k = floor(day / CORE), first = k * CORE;
    const archive = first - PAST < today - BACK;
    return { k, archive, from: max(archive ? first - PAST : min(first - PAST, today - 1), FIRST_DAY), to: archive ? first + CORE : min(first + CORE, today + AHEAD) };
}

const iso = (day) => new Date(day * DAY).toISOString().slice(0, 10);
/** 0.1° is as close as the service gets to know the place. */
const cellOf = (latDeg, lonDeg) => `latitude=${(Math.round(latDeg * 10) / 10 || 0).toFixed(1)}&longitude=${(Math.round(lonDeg * 10) / 10 || 0).toFixed(1)}`;
const urlOf = (cell, p) => `${p.archive ? ARCHIVE : FORECAST}?${cell}&hourly=${VARS.join(',')}&timeformat=unixtime&timezone=GMT&wind_speed_unit=ms&start_date=${iso(p.from)}&end_date=${iso(p.to)}`;

/**
 * The first day (UTC, since 1970) of the winter's year a day lies in: the middle of the summer, when least is left of the last one. Pure.
 * @param {number} latDeg
 * @param {number} day
 */
export function winterFrom(latDeg, day) {
    const y = new Date(day * DAY).getUTCFullYear(), of = (year) => Date.UTC(year, latDeg < 0 ? 1 : 7, 1) / DAY;
    return of(y) > day ? of(y - 1) : of(y);
}
const winterUrl = (cell, from, to) => `${ARCHIVE}?${cell}&daily=${DAYS.join(',')}&timeformat=unixtime&timezone=GMT&start_date=${iso(from)}&end_date=${iso(to)}`;

/** Water that dries off a street in an hour (mm; Penman's wind term over the air's vapour deficit). */
function dryingMm(tempC, humidity, windMs) {
    const deficit = 0.6108 * exp((17.27 * tempC) / (tempC + 237.3)) * (1 - humidity);
    return 0.02 + 0.108 * (1 + 0.54 * windMs) * deficit;
}
/**
 * A street holds this much water (mm) before it runs off; from a tenth of that every stone is dark. What runs off gathers in
 * the low spots, from an area some times their own, and stands there up to POOL_MM. While it rains hardly anything dries (the air
 * over the street is as wet as the street), and the service rounds a trace to 0.0 mm while its code still says rain.
 */
const FILM_MM = 0.4, DARK_MM = 0.05, POOL_MM = 3, GATHERS = 4, RAIN_DRIES = 0.2, TRACE_MM = 0.03;
const rainy = (code) => (code >= 51 && code <= 67) || (code >= 80 && code <= 82);
/** … and what falls at this moment has wetted it, whatever the hours add up to: a film within minutes. Light rain floods nothing; a downpour fills the low spots at once. */
const wetNow = (mmH) => 0.9 * (1 - exp(-mmH / 0.025)), poolNow = (mmH) => 0.55 * (1 - exp(-mmH / 3));

const num = (v) => typeof v === 'number';
/**
 * What the service's answer may lack altogether without the sky losing its shape: a quiet wind, air of middling dampness, the low clouds as thick as all of
 * them (none higher), rain and snow by the temperature. Without the others there is no telling the weather.
 */
const SPARE = [[HUM, 0.75], [MID, 0], [HIGH, 0], [WIND, 2], [DIR, 240]], NEEDED = [TEMP, PRECIP, CODE, CLOUD];

/**
 * The service's answer as columns by hour. Throws when it is not an unbroken run of hours, or a column is gone that nothing stands in for.
 * @param {any} json
 * @param {number} [reach] later hours (ms) at the end without values are not a hole: the forecast ends before them
 * @returns {{t0:number, n:number, raw:Float32Array, d:Float32Array, elev:number, lat:number, lon:number, lift:number, winter:object|null, mean:number, at:object[],
 *   lines:number[]}} raw as it came (NaN: no value), d and what follows as settle() makes them
 */
export function parseHours(json, reach = Infinity) {
    const h = json?.hourly, time = h?.time;
    let n = time?.length;
    if (!(n > 1) || time[n - 1] - time[0] !== (n - 1) * 3600) throw new Error('no hourly weather');
    const has = VARS.map((v) => !!h[v]?.some?.(num));
    for (const c of NEEDED) if (!has[c]) throw new Error(`no ${VARS[c]}`);
    while (n > 2 && time[n - 1] * 1000 > reach && VARS.some((v, c) => has[c] && c !== VIS && c !== DEPTH && !num(h[v][n - 1]))) n--;
    const raw = new Float32Array(n * COLS).fill(NaN);
    for (let c = 0; c < VARS.length; c++) {
        const src = h[VARS[c]], k = SCALE[c] ?? 1;
        for (let i = 0; i < n; i++) if (num(src?.[i])) raw[i * COLS + c] = src[i] * k;
    }
    for (const [c, or] of SPARE) if (!has[c]) for (let o = c; o < raw.length; o += COLS) raw[o] = or;
    if (!has[LOW]) for (let o = 0; o < raw.length; o += COLS) raw[o + LOW] = raw[o + CLOUD];
    if (!has[SNOW]) for (let o = 0; o < raw.length; o += COLS) raw[o + SNOW] = has[RAIN] ? 0.7 * max(raw[o + PRECIP] - raw[o + RAIN], 0) : raw[o + TEMP] < 1 ? 0.7 * raw[o + PRECIP] : 0;
    if (!has[RAIN]) for (let o = 0; o < raw.length; o += COLS) raw[o + RAIN] = max(raw[o + PRECIP] - raw[o + SNOW] / 0.7, 0);
    return settle({ t0: time[0] * 1000, n, raw, d: new Float32Array(raw), elev: Number(json.elevation), lat: Number(json.latitude), lon: Number(json.longitude), lift: 0, winter: null, mean: NaN, at: [], lines: [] }, 0);
}

/**
 * The daily answer: DAYS by day. Throws when it is not an unbroken run of days with their temperatures.
 * @param {any} json
 * @returns {{from:number, n:number, d:Float32Array, elev:number}} from: UTC days since 1970
 */
export function parseDays(json) {
    const q = json?.daily, time = q?.time, n = time?.length;
    if (!(n > 0) || time[n - 1] - time[0] !== (n - 1) * 86400 || !DAYS.every((v, c) => c > 2 || q[v]?.some?.(num))) throw new Error('no daily weather');
    const d = new Float32Array(n * DAYS.length).fill(NaN);
    DAYS.forEach((v, c) => { for (let i = 0; i < n; i++) if (num(q[v]?.[i])) d[i * DAYS.length + c] = q[v][i]; });
    return { from: time[0] / 86400, n, d, elev: Number(json.elevation) };
}

/** How much of what falls (`all` mm of water, `flakes` of it snow where the service looks) is snow at T °C: nothing above 3 °C, all of it in a real frost (but for freezing rain: 56, 57, 66, 67). */
const whiteOf = (all, flakes, T, code = 0) => max(min(all > 0 ? flakes / all : Number(T < 1), ramp(3, 0.5, T)), code % 10 > 5 && code < 70 ? 0 : ramp(-0.5, -4, T));

/**
 * A day passes over what lies: `s.snow` (m, at 250 kg/m³), `s.ice` and `s.sea` (days of frost). Its temperature is a sine between the warmest hour and the
 * coldest, so it can thaw by noon on a day of frost. `q`: DAYS from index o on; `aloft`: above where the service looks (1: 1000 m and more), where the
 * mountains catch twice as much and the days swing less than half as far as in the valley.
 */
function pass(s, q, o, lift, aloft = 0) {
    const hi = q[o] + lift, lo = q[o + 1] + lift, T = (hi + lo) / 2, a = (hi - lo) / 2 * (1 - 0.6 * aloft), mm = (q[o + 2] || 0) * (1 + aloft);
    if (T !== T) return;
    const warm = T >= a ? T : T <= -a ? 0 : (sqrt(a * a - T * T) + T * Math.acos(-T / a)) / PI, cold = T - warm;
    s.snow = max(s.snow + 0.004 * mm * (aloft ? ramp(2.5, 0, T) : whiteOf(mm, (q[o + 3] || 0) / 0.7, T)) - MELTS * warm, 0);
    s.ice = frosts(frosts(s.ice, cold, 1), warm, 1);
    s.sea = frosts(frosts(s.sea, cold, 1), warm, 1);
}

/** The chunk's own days, DAYS by day, from its hours. */
function ownDays({ raw, n }) {
    const N = Math.ceil(n / 24), q = new Float32Array(N * DAYS.length);
    for (let j = 0, o = 0; j < N; j++, o += DAYS.length) {
        let hi = -Infinity, lo = Infinity, mm = 0, cm = 0;
        for (let i = j * 24, e = min(i + 24, n); i < e; i++) {
            const T = raw[i * COLS + TEMP];
            if (T === T) { hi = max(hi, T); lo = min(lo, T); }
            mm += raw[i * COLS + PRECIP] || 0;
            cm += raw[i * COLS + SNOW] || 0;
        }
        q.set([hi < lo ? NaN : hi, hi < lo ? NaN : lo, mm, cm], o);
    }
    return q;
}

/**
 * The hours `lift` °C above the service's own (whose ground lies higher or lower): rain or snow, and what the days leave behind. Snow and ice go from midnight to
 * midnight as the days do, counted from the summer on (`winter`: parseDays) and so the same whichever chunk is asked, and between them with the hours. Until the
 * winter is known, or when it cannot be had, a neighbour among `all` says how it went on, else it is guessed: never so that an ocean freezes.
 */
function settle(c, lift, winter = null, all = []) {
    const { raw, d, t0, n, lat } = c, W = DAYS.length, own = ownDays(c), first = t0 / DAY, days = own.length / W;
    c.lift = lift;
    c.winter = winter;
    let sum = 0, m = 0;
    for (let o = 0; o < d.length; o += COLS) { const T = raw[o + TEMP]; if (T === T) { sum += T + lift; m++; } }
    const mean = c.mean = sum / m, mid = t0 + n * HOUR / 2;
    let film = 0, pool = 0, rime = 0;
    for (let o = 0; o < d.length; o += COLS) {
        const T = d[o + TEMP] = raw[o + TEMP] + lift, code = raw[o + CODE];
        // `rain` leaves showers out; the whole precipitation has them, but counts snow as water too.
        const flakes = raw[o + SNOW] / 0.7, rain = raw[o + SNOW] > 0 ? raw[o + RAIN] : raw[o + PRECIP], total = rain + flakes, share = whiteOf(total, flakes, T, code);
        d[o + RAIN] = total * (1 - share);
        d[o + SNOW] = total * share * 0.7;
        d[o + CODE] = (share < 0.5 ? THAWED : FROZEN)[code] ?? code;
        d[o + RIME] = rime = rimeAfter(rime, lat, c.lon, first + o / COLS / 24, T, d[o + HUM], ramp(4.5, 1.5, d[o + WIND]) * (1 - clamp01(d[o + LOW] + 0.6 * d[o + MID])), total);
        const fell = d[o + RAIN] + (T > 0.5 ? d[o + SNOW] / 0.7 : 0), water = rainy(d[o + CODE]) ? max(fell, TRACE_MM) : fell;
        const dries = dryingMm(T, d[o + HUM], d[o + WIND]) * (water > 0 ? RAIN_DRIES : 1), next = film + water - dries;
        if (next === next) {
            film = min(max(next, 0), FILM_MM);
            pool = min(max(pool + GATHERS * max(next - FILM_MM, 0) - 1.6 * dries, 0), POOL_MM);
        }
        d[o + WET] = 1 - exp(-film / DARK_MM);
        d[o + POOL] = pool / POOL_MM;
    }

    // All the days since the summer: the winter's, then (it ends yesterday) the chunk's own; `up`: metres higher.
    const since = winter ? winter.from : first, warmer = lift + ((winter?.elev - c.elev) * LAPSE || 0);
    const over = (s, from, to, up = 0) => {
        const aloft = ramp(0, 1000, up);
        for (let k = from; k < to; k++) { const w = (k - since) * W, known = winter && k - since < winter.n && winter.d[w] === winter.d[w]; if (known || k >= first) pass(s, known ? winter.d : own, known ? w : (k - first) * W, (known ? warmer : lift) - LAPSE * up, aloft); }
        return s;
    };
    let s;
    if (winter) {
        let warm = 0, q = 0;
        for (let k = 0; k < min(14, winter.n); k++) { const T = (winter.d[k * W] + winter.d[k * W + 1]) / 2 + warmer; if (T === T) { warm += T; q++; } }
        // (What the last winter left at midsummer is a guess, but there it hardly matters.)
        const start = (up) => { const g = winterOf(lat, since * DAY, warm / (q || 1), (since + 7) * DAY, up); return { ...g, sea: g.ice }; };
        s = over(start(0), since, first);
        const k0 = Math.ceil(first / CORE);
        c.lines = Array.from({ length: floor((first + days) / CORE) - k0 + 1 }, (_, i) => snowLine((up) => over(start(up), since, (k0 + i) * CORE, up).snow));
    } else {
        // (Of two that begin on the same day the older.)
        const mine = all.indexOf(c), near = all.find((o, i) => o !== c && o.cell === c.cell && (o.t0 < t0 || (o.t0 === t0 && i < mine)) && t0 < o.t0 + o.n * HOUR);
        if (near && near.lift !== lift) settle(near, lift, near.winter, all);
        // (The sea: only where even a very mild winter of that latitude freezes it.)
        s = near ? { ...near.at[(t0 - near.t0) / DAY] } : winterOf(lat, t0, mean, mid);
        s.sea ??= min(s.ice, winterOf(lat, t0, usualTemp(lat, mid) + 8 || mean, mid).ice);
        if (!near && lift < 1.3 && !(raw[DEPTH] > TOWN_M)) s.snow = raw[DEPTH] || 0;
        // (Winters are dry in the subtropics: snow lies later there.)
        c.lines = [snowLine((up) => winterOf(lat, t0, mean, mid, up).snow) + 80 * max(0, 36 - abs(lat)) || 1e5];
    }
    c.at = [];
    let firn = NaN;
    for (let j = 0; j < days; j++) {
        const a = j * 24 * COLS, e = min(a + 24 * COLS, d.length), h = { ...s };
        c.at.push({ ...s });
        for (let o = a; o < e; o += COLS) {
            const T = d[o + TEMP];
            d[o + DEPTH] = h.snow; d[o + FROST] = h.ice; d[o + SEA] = h.sea;
            h.snow = max(h.snow + (d[o + SNOW] / 100 - MELTS * max(T, 0) / 24 || 0), 0);
            if (T === T) { h.ice = frosts(h.ice, T, 1 / 24); h.sea = frosts(h.sea, T, 1 / 24); }
        }
        over(s, first + j, first + j + 1);
        for (let o = a, k = 0; o < e; o += COLS, k += 1 / 24) {
            const snow = max(d[o + DEPTH] + (s.snow - h.snow) * k, 0), told = min(raw[o + DEPTH], 3);
            // The snow that lies is the service's, but counted where that speaks for another height, or for a glacier (which comes and goes with its
            // sources, so over five days; by the hour, not by the chunk, or two of them would not agree).
            if (told === told) { const g = ramp(TOWN_M, 3, told); firn = firn === firn ? min(max(g, firn - 1 / 120), firn + 1 / 120) : g; }
            const shown = told !== told ? snow : lift > 1.3 ? min(told, snow) : lift < -1.3 ? max(told, snow) : told;
            d[o + DEPTH] = shown + (snow - shown) * (firn || 0);
            d[o + FROST] += (s.ice - h.ice) * k;
            d[o + SEA] += (s.sea - h.sea) * k;
        }
    }
    return c;
}

/** Column `c` between the hours at a and b. */
const mix = (d, a, b, f, c) => (f === 0 ? d[a + c] : d[a + c] + (d[b + c] - d[a + c]) * f);

const clampTo = (x, most) => min(max(x, 0), most);

/** Fills `out` from a chunk; null where a value it needs is missing. No allocation. `winter`, `others`: settle(). */
function sample(c, tMs, nowMs, groundM, out, winter, others) {
    const lift = (c.elev - groundM) * LAPSE || 0;
    if (lift !== c.lift || winter !== c.winter) settle(c, lift, winter, others);
    const d = c.d, last = c.n - 1;
    const x = (tMs - c.t0) / HOUR;
    const i = min(floor(x), last), f = i < last ? x - i : 0, a = i * COLS, b = min(i + 1, last) * COLS;
    // An hour's rain and snow are its sum up to the stamp: their middle is half an hour earlier.
    const y = x + 0.5, j = min(floor(y), last), g = j < last ? y - j : 0, p = j * COLS, q = min(j + 1, last) * COLS;
    out.tempC = mix(d, a, b, f, TEMP);
    out.humidity = mix(d, a, b, f, HUM);
    out.cloud = mix(d, a, b, f, CLOUD);
    out.low = mix(d, a, b, f, LOW);
    out.mid = mix(d, a, b, f, MID);
    out.high = mix(d, a, b, f, HIGH);
    out.rainMmH = mix(d, p, q, g, RAIN);
    out.snowCmH = mix(d, p, q, g, SNOW);
    out.wet = max(mix(d, a, b, f, WET), wetNow(out.rainMmH));
    out.pool = max(mix(d, a, b, f, POOL), poolNow(out.rainMmH));
    out.windMs = mix(d, a, b, f, WIND);
    const from = d[a + DIR], turn = f === 0 ? 0 : ((d[b + DIR] - from + 540) % 360) - 180;
    out.windDeg = (from + turn * f + 360) % 360;
    // The code says what fell in the hour up to its stamp: the one ahead.
    out.code = d[min(Math.ceil(x), last) * COLS + CODE];
    const all = out.tempC + out.humidity + out.cloud + out.low + out.mid + out.high + out.rainMmH + out.snowCmH + out.windMs + out.windDeg + out.code;
    if (all !== all) return null;
    const vis = mix(d, a, b, f, VIS), depth = mix(d, a, b, f, DEPTH);
    const damp = vis === vis ? 0 : ramp(0.95, 0.995, out.humidity) * ramp(3.6, 1.4, out.windMs) * ramp(27, 21, out.tempC) * ramp(0.2, 0.8, max(out.low, 1 - out.cloud)) * (1 - 0.8 * ramp(0, 0.5, out.rainMmH + out.snowCmH));
    // (The archive has none: still air as damp as can be is guessed to be mist, then fog.)
    out.visM = vis === vis ? vis : damp > 0.02 ? 24000 * exp(-4.6 * damp) : null;
    if (damp && out.visM < 1000 && out.code < 4) out.code = 45;
    out.snowDepthM = depth > 0 ? depth : 0;
    out.ice = ramp(0, 9, mix(d, a, b, f, FROST));
    out.seaIce = seaIce(mix(d, a, b, f, SEA), c.lat, c.lon);
    out.rime = mix(d, a, b, f, RIME);
    // (One line for every third day.)
    const l = c.lines, z = clampTo(tMs / DAY / CORE - Math.ceil(c.t0 / DAY / CORE), l.length - 1), r = floor(z);
    out.snowLineM = max(l[r] + (l[min(r + 1, l.length - 1)] - l[r]) * (z - r), 400 * ramp(0.02, 0, out.snowDepthM));
    out.kind = tMs > nowMs ? 'forecast' : 'past';
    out.ok = true;
    return out;
}

/** What shows: the smallest change worth a new frame. */
const SEEN = Object.freeze({ tempC: 0.1, humidity: 0.01, cloud: 0.005, low: 0.005, mid: 0.005, high: 0.005, visM: 200, rainMmH: 0.02,
    snowCmH: 0.02, snowDepthM: 0.005, wet: 0.01, pool: 0.01, windMs: 0.1, windDeg: 2, ice: 0.02, seaIce: 0.02, rime: 0.03, snowLineM: 30 });

/** Do two samples differ visibly? @param {Weather} a @param {Weather} b */
export function weatherMoved(a, b) {
    if (a.kind !== b.kind || a.code !== b.code || (a.visM === null) !== (b.visM === null)) return true;
    for (const k in SEEN) if (abs(a[k] - b[k]) > SEEN[k]) return true;
    return false;
}

/**
 * @param {{fetchFn?:typeof fetch, nowMs?:()=>number, onChange?:(state:string)=>void, settleMs?:number, timeoutMs?:number}} [o]
 *   onChange: `state` changed, or data arrived
 */
export function createWeather({ fetchFn = (...a) => fetch(...a), nowMs = Date.now, onChange, settleMs = SETTLE_MS, timeoutMs = TIMEOUT_MS } = {}) {
    let state = 'off', dead = false;
    /** Loaded chunks of every place, oldest first. @type {any[]} */
    let chunks = [];
    let cell = '', lastT = NaN, groundM;
    let pending = '', timer = 0;        // the chunk settling or on its way
    /** @type {AbortController|null} */
    let ctl = null;
    let wanted = '', failedKey = '', failedAt = 0, fails = 0;
    let gap = false;                    // there are hours here, but something is missing in the one asked for last
    /** The winters counted so far, by place and the summer they began with, oldest first. @type {Map<string, object>} */
    const winters = new Map();
    let asked = '', missed = '', missedAt = 0, misses = 0;       // the winter on its way, the one that could not be had
    /** @type {AbortController|null} */
    let wctl = null;
    /** What a guess had shown beside the count that has come after it, melting away. @type {{cell:string, at:number, by:number[]}|null} */
    let fade = null;
    let fading = 0;

    /** The chunk that answers for the wanted place: its own, else a neighbour's day around it. */
    function find(tMs) {
        let near = null;
        for (let i = 0; i < chunks.length; i++) {
            const c = chunks[i];
            if (c.cell !== cell) continue;
            if (tMs >= c.start && tMs < c.end) return c;
            // (Two days in, streets and snow have caught up.)
            if (tMs >= c.t0 + 48 * HOUR && tMs < c.t0 + (c.n - 1) * HOUR) near = c;
        }
        return near;
    }

    function set(next, news = false) {
        if (next === state && !news) return;
        state = next;
        onChange?.(state);
    }

    async function get(url, signal, again = true) {
        const late = AbortSignal.timeout(again ? timeoutMs : 3 * timeoutMs);
        let res;
        try {
            res = await fetchFn(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.any ? AbortSignal.any([signal, late]) : late });
            if (res.ok) return await res.json();
        } catch (err) {
            if (again && !signal.aborted) return get(url, signal, false);
            throw err;
        }
        throw new Error(`HTTP ${res.status}`);
    }

    /** The chunk's winter: counted, or null. */
    const winterOfChunk = (c) => winters.get(c.since) ?? null;
    const LASTING = ['snowDepthM', 'ice', 'seaIce', 'snowLineM'];
    /** The sample, with what is left of the guess before it. */
    function show(c, tMs, out) {
        const w = sample(c, tMs, nowMs(), groundM, out, winterOfChunk(c), chunks);
        if (!w || !fade || fade.cell !== c.cell) return w;
        const k = ramp(FADE_MS, 0, nowMs() - fade.at);
        if (k > 0) LASTING.forEach((q, i) => { w[q] = min(max(w[q] + fade.by[i] * k, 0), q === 'ice' || q === 'seaIce' ? 1 : Infinity); });
        else fade = null;
        return w;
    }

    /** Asks for the winter behind a chunk that is on screen, once for the place and the season: the weather itself does not wait for it. */
    async function askWinter(c, latDeg) {
        const now = nowMs(), key = c.since;
        if (winters.has(key) || key === asked || !(c.mean < COLD) || (key === missed && now - missedAt < AGAIN_MS * 2 ** min(misses - 1, 3))) return;
        const from = max(Number(key.split('|')[1]), FIRST_DAY), next = winterFrom(latDeg, from + 380), to = min(next - 1, floor(now / DAY) - 1);
        if (to < from) return;
        wctl?.abort();
        const mine = wctl = new AbortController();
        asked = key;
        let got = null;
        try {
            got = parseDays(await get(winterUrl(c.cell, from, to), mine.signal));
        } catch { /* counted below */ }
        if (dead || mine !== wctl) return;
        asked = '';
        const was = got && cell === c.cell ? show(c, lastT, {}) : null;
        if (got) {
            winters.set(key, got);
            if (winters.size > KEEP) winters.delete(winters.keys().next().value);
            if (missed === key) { missed = ''; misses = 0; }
        } else { missed = key; missedAt = nowMs(); misses++; }
        const is = was && show(c, lastT, {});
        if (is && weatherMoved(was, is)) {
            // (Snow does not come or go from one frame to the next.)
            fade = { cell: c.cell, at: nowMs(), by: LASTING.map((q) => (abs(was[q] - is[q]) < 6000 ? was[q] - is[q] : 0)) };
            const step = () => { if (fade && nowMs() - fade.at >= FADE_MS) fade = null; fading = fade && !dead ? setTimeout(step, 120) : 0; onChange?.(state); };
            clearTimeout(fading);
            step();
        } else set(state, true);
    }

    async function load(plan, key, at, latDeg) {
        ctl?.abort();
        if (asked && !asked.startsWith(`${at}|`)) { wctl?.abort(); wctl = null; asked = ''; }      // (the winter of a place one has left)
        const mine = ctl = new AbortController();
        let ok = false;
        try {
            const c = parseHours(await get(urlOf(at, plan), mine.signal), nowMs() + 7 * DAY);
            if (dead || mine !== ctl) return;
            const start = max(plan.k * CORE * DAY, c.t0), end = min((plan.k + 1) * CORE * DAY, c.t0 + c.n * HOUR);
            chunks = [...chunks.filter((o) => o.key !== key), Object.assign(c, { key, cell: at, start, end, gotAt: nowMs(), since: `${at}|${winterFrom(latDeg, c.t0 / DAY)}` })].slice(-KEEP);
            fails = 0;
            failedKey = '';
            ok = true;
        } catch {
            if (dead || mine !== ctl) return;
            fails++;
            failedKey = key;
            failedAt = nowMs();
        }
        if (pending === key) pending = '';
        set(find(lastT) ? 'ready' : pending ? 'loading' : 'none', ok);
    }

    return {
        /** 'off' (nothing asked yet) | 'loading' | 'ready' | 'none' (out of reach, or it failed). */
        get state() { return state; },
        /** There should be weather here, but the service did not answer (it is asked again a minute or more later), or not with all of it. */
        get failed() { return gap || (state === 'none' && wanted !== '' && wanted === failedKey); },
        /** The winter behind the weather shown could not be had: its snow and ice are a guess (asked for again, too). */
        get unsure() { const c = missed && find(lastT); return !!c && c.since === missed && c.mean < 5; },
        /** Lets the next want() ask again at once. */
        retry() {
            failedKey = missed = '';
            if (gap) { const c = find(lastT); chunks = chunks.filter((o) => o !== c); gap = false; }
        },

        /**
         * The place and instant shown now; asks for its data when needed. Cheap when nothing changed.
         * @param {number} latDeg
         * @param {number} lonDeg
         * @param {number} tMs
         * @param {{fast?:boolean, soon?:boolean, groundM?:number}} [o] soon: a visit opens here, nobody is skimming through places: asked at once; fast: time is running away, so ask for nothing yet (call again
         *   once it settles); groundM: the ground's height there (m above sea level), when known, corrects the temperature
         */
        want(latDeg, lonDeg, tMs, { fast = false, soon = false, groundM: g } = {}) {
            if (dead) return;
            groundM = g;
            lastT = tMs;
            const now = nowMs(), plan = abs(latDeg) <= MAX_LAT && abs(lonDeg) <= 180 ? chunkFor(tMs, now) : null;
            cell = cellOf(latDeg, lonDeg);
            const key = wanted = plan ? `${cell}|${plan.k}|${plan.archive}` : '';
            let need = plan !== null && !(key === failedKey && now - failedAt < AGAIN_MS * 2 ** min(fails - 1, 3));
            for (let i = 0; need && i < chunks.length; i++) {
                const c = chunks[i];
                // A forecast ages; what was already past when it arrived does not.
                if (c.key === key && (c.end <= c.gotAt || now - c.gotAt < STALE_MS)) need = false;
            }
            if (!need || fast) {
                clearTimeout(timer);
                if (timer) pending = '';
                timer = 0;
            } else if (key !== pending) {
                pending = key;
                clearTimeout(timer);
                const at = cell;
                timer = setTimeout(() => { timer = 0; load(plan, key, at, latDeg); }, soon ? 0 : settleMs);
            }
            const c = find(tMs);
            set(c ? 'ready' : need ? 'loading' : 'none');
            // (One request after the other: the service refuses many at a time.)
            if (c && !fast && !pending) askWinter(c, latDeg);
        },

        /**
         * The weather of the wanted place at an instant, into `out`; null when there is none. No allocation.
         * @param {number} tMs
         * @param {any} out
         * @returns {Weather|null}
         */
        at(tMs, out) {
            const c = find(tMs), w = c ? show(c, tMs, out) : null;
            gap = !!c && !w;
            return w;
        },

        dispose() {
            dead = true;
            clearTimeout(timer);
            clearTimeout(fading);
            ctl?.abort();
            wctl?.abort();
            chunks = [];
        },
    };
}
