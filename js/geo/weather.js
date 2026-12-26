/**
 * The real weather of a place and moment for the sky view: hourly values from Open-Meteo (keyless,
 * CC BY 4.0), whose archive (ERA5) starts in 1940 and whose forecast ends 15 days from today. Outside
 * that, beyond 85° of latitude, or when nothing arrives, there is none (null): never an invented one.
 *
 * Requests: three UTC days at a time, plus the day before (how wet the streets already were) and the
 * day after (no seam). They carry the place to 0.1° (about 10 km) and those dates, no referrer and
 * no credentials.
 *
 * Pure apart from fetch.
 * @module geo/weather
 */

/**
 * @typedef {{ok:true, kind:'past'|'forecast', tempC:number, humidity:number, cloud:number, low:number, mid:number,
 *   high:number, visM:number|null, rainMmH:number, snowCmH:number, snowDepthM:number, wet:number, windMs:number,
 *   windDeg:number, code:number}} Weather humidity, cloud cover (total and by height) and `wet` (the streets) are
 *   0–1; `visM` is null where the source has none; the wind blows from `windDeg`; `code` is WMO 4677's
 */

const FORECAST = 'https://api.open-meteo.com/v1/forecast', ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive';
/** The hourly variables: a chunk's first columns, in this order; `SCALE` turns percent into 0–1. */
export const VARS = Object.freeze(['temperature_2m', 'relative_humidity_2m', 'precipitation', 'rain', 'snowfall', 'snow_depth',
    'weather_code', 'cloud_cover', 'cloud_cover_low', 'cloud_cover_mid', 'cloud_cover_high', 'visibility', 'wind_speed_10m', 'wind_direction_10m']);
const TEMP = 0, HUM = 1, PRECIP = 2, RAIN = 3, SNOW = 4, DEPTH = 5, CODE = 6, CLOUD = 7, LOW = 8, MID = 9, HIGH = 10, VIS = 11, WIND = 12, DIR = 13, WET = 14;
const COLS = 15;
const SCALE = { [HUM]: 0.01, [CLOUD]: 0.01, [LOW]: 0.01, [MID]: 0.01, [HIGH]: 0.01 };

const HOUR = 36e5, DAY = 24 * HOUR;
/** Days per chunk (without the two around it); the archive's first day; the forecast service's reach (days from today). */
const CORE = 3, FIRST_DAY = Date.UTC(1940, 0, 1) / DAY, BACK = 92, AHEAD = 15;
const MAX_LAT = 85;
/** A new place or date is asked for once it has settled; a stalled request once more, with three times the patience. A forecast ages. */
const SETTLE_MS = 300, TIMEOUT_MS = 4000, STALE_MS = 3 * HOUR, AGAIN_MS = 6e4;
const KEEP = 12;
/** °C per metre, for the height between the service's ground (0.1° away) and the real one. */
const LAPSE = 0.0065;

/**
 * The chunk an instant lies in, and which service has it. Pure.
 * @param {number} tMs
 * @param {number} nowMs
 * @returns {{k:number, archive:boolean, from:number, to:number}|null} UTC days since 1970, both included
 */
export function chunkFor(tMs, nowMs) {
    const day = Math.floor(tMs / DAY), today = Math.floor(nowMs / DAY);
    if (!(day >= FIRST_DAY && day <= today + AHEAD)) return null;
    const k = Math.floor(day / CORE), first = k * CORE;
    const archive = first - 1 < today - BACK;
    return { k, archive, from: Math.max(first - 1, FIRST_DAY), to: archive ? first + CORE : Math.min(first + CORE, today + AHEAD) };
}

const iso = (day) => new Date(day * DAY).toISOString().slice(0, 10);
/** 0.1° is as close as the service gets to know the place. */
const cellOf = (latDeg, lonDeg) => `latitude=${(Math.round(latDeg * 10) / 10 || 0).toFixed(1)}&longitude=${(Math.round(lonDeg * 10) / 10 || 0).toFixed(1)}`;
const urlOf = (cell, p) => `${p.archive ? ARCHIVE : FORECAST}?${cell}&hourly=${VARS.join(',')}&timeformat=unixtime&timezone=GMT&wind_speed_unit=ms&start_date=${iso(p.from)}&end_date=${iso(p.to)}`;

/** Water that dries off a street in an hour (mm; Penman's wind term over the air's vapour deficit). */
function dryingMm(tempC, humidity, windMs) {
    const deficit = 0.6108 * Math.exp((17.27 * tempC) / (tempC + 237.3)) * (1 - humidity);
    return 0.02 + 0.108 * (1 + 0.54 * windMs) * deficit;
}
/** A street holds this much water (mm) before it runs off, and looks fully wet from FULL_MM. */
const FILM_MM = 0.4, FULL_MM = 0.3;

/**
 * The service's answer as columns by hour. Throws when it is not an unbroken run of hours.
 * @param {any} json
 * @returns {{t0:number, n:number, d:Float32Array, elev:number}} NaN: no value
 */
export function parseHours(json) {
    const h = json?.hourly, time = h?.time, n = time?.length;
    if (!(n > 1) || time[n - 1] - time[0] !== (n - 1) * 3600) throw new Error('no hourly weather');
    const d = new Float32Array(n * COLS).fill(NaN);
    for (let c = 0; c < VARS.length; c++) {
        const src = h[VARS[c]], k = SCALE[c] ?? 1;
        for (let i = 0; i < n; i++) if (typeof src?.[i] === 'number') d[i * COLS + c] = src[i] * k;
    }
    let film = 0;
    for (let o = 0; o < d.length; o += COLS) {
        // `rain` leaves showers out; the whole precipitation has them, but counts snow as water too.
        if (!(d[o + SNOW] > 0)) d[o + RAIN] = d[o + PRECIP];
        const water = d[o + RAIN] + (d[o + TEMP] > 0.5 ? d[o + SNOW] / 0.7 : 0);
        const next = film + water - dryingMm(d[o + TEMP], d[o + HUM], d[o + WIND]);
        if (next === next) film = Math.min(Math.max(next, 0), FILM_MM);
        d[o + WET] = Math.min(film / FULL_MM, 1);
    }
    return { t0: time[0] * 1000, n, d, elev: Number(json.elevation) };
}

/** Column `c` between the hours at a and b. */
const mix = (d, a, b, f, c) => (f === 0 ? d[a + c] : d[a + c] + (d[b + c] - d[a + c]) * f);

/** Fills `out` from a chunk; null where a value it needs is missing. No allocation. */
function sample(c, tMs, nowMs, groundM, out) {
    const d = c.d, last = c.n - 1;
    const x = (tMs - c.t0) / HOUR;
    const i = Math.min(Math.floor(x), last), f = i < last ? x - i : 0, a = i * COLS, b = Math.min(i + 1, last) * COLS;
    // An hour's rain and snow are its sum up to the stamp: their middle is half an hour earlier.
    const y = x + 0.5, j = Math.min(Math.floor(y), last), g = j < last ? y - j : 0, p = j * COLS, q = Math.min(j + 1, last) * COLS;
    out.tempC = mix(d, a, b, f, TEMP) + (Number.isFinite(groundM) && Number.isFinite(c.elev) ? (c.elev - groundM) * LAPSE : 0);
    out.humidity = mix(d, a, b, f, HUM);
    out.cloud = mix(d, a, b, f, CLOUD);
    out.low = mix(d, a, b, f, LOW);
    out.mid = mix(d, a, b, f, MID);
    out.high = mix(d, a, b, f, HIGH);
    out.rainMmH = mix(d, p, q, g, RAIN);
    out.snowCmH = mix(d, p, q, g, SNOW);
    out.wet = mix(d, a, b, f, WET);
    out.windMs = mix(d, a, b, f, WIND);
    const from = d[a + DIR], turn = f === 0 ? 0 : ((d[b + DIR] - from + 540) % 360) - 180;
    out.windDeg = (from + turn * f + 360) % 360;
    // The code says what fell in the hour up to its stamp: the one ahead.
    out.code = d[Math.min(Math.ceil(x), last) * COLS + CODE];
    const all = out.tempC + out.humidity + out.cloud + out.low + out.mid + out.high + out.rainMmH + out.snowCmH + out.windMs + out.windDeg + out.code;
    if (all !== all) return null;
    const vis = mix(d, a, b, f, VIS), depth = mix(d, a, b, f, DEPTH);
    out.visM = vis === vis ? vis : null;
    out.snowDepthM = depth > 0 ? depth : 0;
    out.kind = tMs > nowMs ? 'forecast' : 'past';
    out.ok = true;
    return out;
}

/** What shows: the smallest change worth a new frame. */
const SEEN = Object.freeze({ tempC: 0.1, humidity: 0.01, cloud: 0.005, low: 0.005, mid: 0.005, high: 0.005, visM: 200, rainMmH: 0.02,
    snowCmH: 0.02, snowDepthM: 0.005, wet: 0.01, windMs: 0.1, windDeg: 2 });

/** Do two samples differ visibly? @param {Weather} a @param {Weather} b */
export function weatherMoved(a, b) {
    if (a.kind !== b.kind || a.code !== b.code || (a.visM === null) !== (b.visM === null)) return true;
    for (const k in SEEN) if (Math.abs(a[k] - b[k]) > SEEN[k]) return true;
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

    /** The chunk that answers for the wanted place: its own, else a neighbour's day around it. */
    function find(tMs) {
        let near = null;
        for (let i = 0; i < chunks.length; i++) {
            const c = chunks[i];
            if (c.cell !== cell) continue;
            if (tMs >= c.start && tMs < c.end) return c;
            // (Twelve hours in, the streets' wetness has caught up.)
            if (tMs >= c.t0 + 12 * HOUR && tMs < c.t0 + (c.n - 1) * HOUR) near = c;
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

    async function load(plan, key, at) {
        ctl?.abort();
        const mine = ctl = new AbortController();
        let ok = false;
        try {
            const c = parseHours(await get(urlOf(at, plan), mine.signal));
            if (dead || mine !== ctl) return;
            const start = Math.max(plan.k * CORE * DAY, c.t0), end = Math.min((plan.k + 1) * CORE * DAY, c.t0 + c.n * HOUR);
            chunks = [...chunks.filter((o) => o.key !== key), { ...c, key, cell: at, start, end, gotAt: nowMs() }].slice(-KEEP);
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
        /** There should be weather here, but the service did not answer (it is asked again a minute or more later). */
        get failed() { return state === 'none' && wanted !== '' && wanted === failedKey; },
        /** Lets the next want() ask again at once. */
        retry() { failedKey = ''; },

        /**
         * The place and instant shown now; asks for its data when needed. Cheap when nothing changed.
         * @param {number} latDeg
         * @param {number} lonDeg
         * @param {number} tMs
         * @param {{fast?:boolean, groundM?:number}} [o] fast: time is running away, so ask for nothing yet (call again
         *   once it settles); groundM: the ground's height there (m above sea level), when known, corrects the temperature
         */
        want(latDeg, lonDeg, tMs, { fast = false, groundM: g } = {}) {
            if (dead) return;
            groundM = g;
            lastT = tMs;
            const now = nowMs(), plan = Math.abs(latDeg) <= MAX_LAT && Math.abs(lonDeg) <= 180 ? chunkFor(tMs, now) : null;
            cell = cellOf(latDeg, lonDeg);
            const key = wanted = plan ? `${cell}|${plan.k}|${plan.archive}` : '';
            let need = plan !== null && !(key === failedKey && now - failedAt < AGAIN_MS * 2 ** Math.min(fails - 1, 3));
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
                timer = setTimeout(() => { timer = 0; load(plan, key, at); }, settleMs);
            }
            set(find(tMs) ? 'ready' : need ? 'loading' : 'none');
        },

        /**
         * The weather of the wanted place at an instant, into `out`; null when there is none. No allocation.
         * @param {number} tMs
         * @param {any} out
         * @returns {Weather|null}
         */
        at(tMs, out) {
            const c = find(tMs);
            return c ? sample(c, tMs, nowMs(), groundM, out) : null;
        },

        dispose() {
            dead = true;
            clearTimeout(timer);
            ctl?.abort();
            chunks = [];
        },
    };
}
