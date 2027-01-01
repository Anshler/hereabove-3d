/**
 * When an event can be seen from a place, and where to look (pure). An event's own instant is a
 * fact about the solar system: Mars is at opposition at 15:32 UT wherever one stands, perhaps in
 * full daylight. What someone wants to see is the night that belongs to it. addSight() gives every
 * event of astro/events.js the same answer, whatever its kind:
 *
 *  - `visibleHere`: true, false, or null where there is nothing to look for (an equinox);
 *  - `visibleMs`: when to look from here, at or near the event, else null;
 *  - `seeAltDeg`, `seeAzDeg`: where it stands then, as seen (refracted);
 *  - `seeHow`: 'eye' | 'day' (by eye, in daylight) | 'binoculars' | 'telescope', else null;
 *  - `hidden`: why not (HIDDEN), else null.
 *
 * Sun and body get their RA/Dec of date at a few nodes round the event; altitudes follow from the
 * sidereal clock every STEP_MIN minutes (as astro/planner.js), and the chosen instant is then
 * computed in full. About 0.3 ms an event.
 *
 * @module astro/event-sight
 */
import { AE } from './ae.js';
import { bodyById } from './bodies.js';
import { equipmentFor, glareLimitDeg, daytimeCapable, DAYTIME_MIN_ELONG_DEG } from './visibility.js';

const DEG = Math.PI / 180;
const DAY_MS = 86400000;
const SIDEREAL_RATE = 1.00273790935;
const STEP_MIN = 10;
/** Comfortably up, and the least that counts (degrees). */
const ALT_GOOD = 15, ALT_MIN = 5;

/**
 * Why an event is not seen: 'new' (a New Moon shows nothing), 'sun' (too close to the Sun, from
 * anywhere), 'down' (never up in those hours), 'below' (not up while it is dark), 'day' (up only in daylight), 'light' (no darkness
 * here at this time of year), 'elsewhere' (its shadow falls on other places).
 */
export const HIDDEN = Object.freeze(['new', 'sun', 'down', 'below', 'day', 'light', 'elsewhere']);

/** RA (hours, unwrapped) and Dec of date at the nodes t0 + k·stepH hours. */
function track(ae, obs, t0, stepH, n) {
    const ra = new Float64Array(n), dec = new Float64Array(n);
    for (let k = 0; k < n; k++) {
        const eq = AE.Equator(ae, t0.AddDays((k * stepH) / 24), obs, true, true);
        let r = eq.ra;
        if (k) { while (r - ra[k - 1] > 12) r -= 24; while (r - ra[k - 1] < -12) r += 24; }
        ra[k] = r; dec[k] = eq.dec;
    }
    return { ra, dec, stepH, n };
}

function altOf(tr, h, lstH, slat, clat) {
    const x = Math.min(tr.n - 1.000001, Math.max(0, h / tr.stepH)), i = Math.floor(x), f = x - i;
    const ra = tr.ra[i] + (tr.ra[i + 1] - tr.ra[i]) * f, d = (tr.dec[i] + (tr.dec[i + 1] - tr.dec[i]) * f) * DEG;
    return Math.asin(Math.max(-1, Math.min(1, slat * Math.sin(d) + clat * Math.cos(d) * Math.cos((lstH - ra) * 15 * DEG)))) / DEG;
}

/**
 * The best moment near `atMs` to see bodies from a place.
 * @param {any} obs AE.Observer
 * @param {string[]} ids the bodies that must be up together (one, or a pair)
 * @param {number} atMs
 * @param {{halfH?:number, prefer?:'near'|'high'}} [opts] `halfH`: hours either side; 'near': the
 *   closest good moment to `atMs`; 'high': the highest in the night
 * @returns {{ms:number, altDeg:number, azDeg:number, how:string}|{hidden:string}}
 */
export function sightNear(obs, ids, atMs, { halfH = 13, prefer = 'high' } = {}) {
    const at = AE.MakeTime(new Date(atMs));
    let mag = -Infinity, glare = false, elong = 180;
    for (const id of ids) {
        const b = bodyById(id);
        const e = AE.AngleFromSun(b.ae, at);
        elong = Math.min(elong, e);
        glare ||= e < glareLimitDeg(id);
        mag = Math.max(mag, AE.Illumination(b.ae, at).mag);
    }
    if (glare) return { hidden: 'sun' };
    const t0 = at.AddDays(-halfH / 24), nodeH = ids.includes('moon') ? 2 : 2 * halfH;
    const nodes = Math.round((2 * halfH) / nodeH) + 1;
    const sun = track('Sun', obs, t0, 2 * halfH, 2);
    const bodies = ids.map((id) => track(bodyById(id).ae, obs, t0, nodeH, nodes));
    const slat = Math.sin(obs.latitude * DEG), clat = Math.cos(obs.latitude * DEG);
    const lst0 = AE.SiderealTime(t0) + obs.longitude / 15;
    // Faint ones need a dark sky; bright ones show from the end of civil twilight, the brightest in it.
    const dark = mag > 4 ? -12 : -6, bright = mag < 0.5 ? -3 : dark;
    const best = { good: null, low: null, twilight: null, day: null };
    let everUp = false, everDark = false;
    for (let h = 0; h <= 2 * halfH; h += STEP_MIN / 60) {
        const lst = lst0 + h * SIDEREAL_RATE;
        const sunAlt = altOf(sun, h, lst, slat, clat);
        let alt = 90;
        for (const tr of bodies) alt = Math.min(alt, altOf(tr, h, lst, slat, clat));
        everDark ||= sunAlt <= dark;
        if (alt < ALT_MIN) continue;
        everUp = true;
        const kind = sunAlt <= dark ? (alt >= ALT_GOOD ? 'good' : 'low') : sunAlt <= bright ? 'twilight' : 'day';
        const score = prefer === 'near' ? -Math.abs(h - halfH) : alt;
        if (!best[kind] || score > best[kind].score) best[kind] = { h, score };
    }
    // The Moon and Venus show by day, well away from the Sun.
    const byDay = ids.length === 1 && daytimeCapable(ids[0]) && elong >= DAYTIME_MIN_ELONG_DEG;
    const pick = best.good ?? best.low ?? best.twilight ?? (byDay ? best.day : null);
    if (!pick) return { hidden: !everUp ? 'down' : !everDark ? 'light' : best.day ? 'day' : 'below' };
    const ms = Math.round(atMs + (pick.h - halfH) * 3600e3);
    const where = placeOf(obs, ids, ms);
    const gear = Math.max(...ids.map((id) => ['naked-eye', 'binoculars', 'telescope'].indexOf(id === 'moon' ? 'naked-eye' : equipmentFor(id, mag))));
    return { ms, ...where, how: pick === best.day ? 'day' : ['eye', 'binoculars', 'telescope'][gear] };
}

/** Where the first body of `ids` stands at `ms`, as seen. */
function placeOf(obs, ids, ms) {
    const at = AE.MakeTime(new Date(ms)), eq = AE.Equator(bodyById(ids[0]).ae, at, obs, true, true);
    const hor = AE.Horizon(at, obs, eq.ra, eq.dec, 'normal');
    return { altDeg: hor.altitude, azDeg: hor.azimuth };
}

const NOWHERE = Object.freeze({ visibleHere: false, visibleMs: null, seeAltDeg: null, seeAzDeg: null, seeHow: null });
const seen = (s) => (s.hidden ? { ...NOWHERE, hidden: s.hidden }
    : { visibleHere: true, visibleMs: s.ms, seeAltDeg: s.altDeg, seeAzDeg: s.azDeg, seeHow: s.how, hidden: null });

/**
 * The sight facts of one event (see the module docs). Kinds that already know (eclipses, transits,
 * meteor showers, the Moon's close passes) keep their own `visibleHere` and `visibleMs`.
 * @param {any} ev an event of astro/events.js
 * @param {any} obs AE.Observer
 * @param {any[]} [all] the other events (a global solar eclipse looks for its local one)
 */
export function sightOf(ev, obs, all = []) {
    const at = ev.tMs;
    const shown = (ids, ms) => ({ visibleHere: true, visibleMs: ms, ...rename(placeOf(obs, ids, ms)), seeHow: 'eye', hidden: null });
    switch (ev.kind) {
        case 'moon-phase':
            return ev.quarter === 0 ? { ...NOWHERE, hidden: 'new' } : seen(sightNear(obs, ['moon'], at, { halfH: 14, prefer: 'near' }));
        case 'lunar-apsis': {
            const s = sightNear(obs, ['moon'], at, { halfH: 14, prefer: 'near' });
            return seen(s.hidden === 'sun' ? { hidden: 'new' } : s);
        }
        case 'opposition': case 'max-elongation': case 'brilliancy': case 'ring-plane':
            return seen(sightNear(obs, [ev.bodyId], at));
        case 'conjunction':
            if (ev.conj) return { ...NOWHERE, hidden: 'sun' };
            // The Moon's own passes are listed only when they are seen from here, at that minute.
            if (ev.bodyId === 'moon') return shown(['moon'], at);
            return seen(sightNear(obs, [ev.select, ...ev.bodyIds.filter((id) => id !== ev.select)], at, { prefer: 'near' }));
        case 'occultation': return shown(['moon'], at);
        case 'local-solar-eclipse': return shown(['sun'], ev.visibleMs ?? at);
        case 'solar-eclipse':
            return all.some((e) => e.kind === 'local-solar-eclipse' && Math.abs(e.tMs - at) < DAY_MS / 2)
                ? { visibleHere: true, hidden: null } : { ...NOWHERE, hidden: 'elsewhere' };
        case 'lunar-eclipse': return ev.visibleHere ? shown(['moon'], ev.visibleMs ?? at) : { ...NOWHERE, hidden: 'below' };
        case 'transit': return ev.visibleHere ? { ...shown(['sun'], ev.visibleMs ?? at), seeHow: 'telescope' } : { ...NOWHERE, hidden: 'below' };
        case 'meteor-shower': return ev.visibleHere ? { seeAltDeg: ev.radiantAltDeg, seeAzDeg: ev.look?.azDeg ?? null, seeHow: 'eye', hidden: null }
            : { ...NOWHERE, hidden: ev.everDark === false ? 'light' : 'below' };
        case 'equinox': case 'solstice': return { visibleHere: null, visibleMs: null, hidden: null };
        default: return {};
    }
}
const rename = (p) => ({ seeAltDeg: p.altDeg, seeAzDeg: p.azDeg });
