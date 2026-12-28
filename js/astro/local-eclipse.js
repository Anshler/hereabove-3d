/**
 * The solar eclipse as one place sees it: its contacts, title and sentences. A module of its own because
 * the page needs it at once (the Eclipse Companion, a click into the path of totality), while the
 * search for every other event (astro/events.js, which uses this too) runs in the worker alone.
 *
 * @module astro/local-eclipse
 */
import { AE, aeObserverOf } from './ae.js';
import { t, locale, tag } from '../core/i18n.js';

const DAY_MS = 86400000;
export const SUN_LIMB_DEG = 0.27;         // AE eclipse altitudes are the refracted centre; the upper limb is this much higher

export function msOf(time) {
    return time.date.getTime();
}

/** 'on the horizon' or '35° up', for "the Sun is {alt}". */
export const upText = (alt) => (alt < 0.5 ? t('on the horizon') : t('{deg}° up', { deg: Math.round(alt) }));

// Cached Intl clock formatters keyed by zone, clock style and seconds. An unknown zone falls back
// to UTC rather than failing the whole list. Seconds are truncated, like a clock.
const clockFormatters = new Map();
export function clockFormatter(tz, hour12, seconds) {
    const key = `${tz}|${hour12 ? 12 : 24}|${seconds ? 's' : ''}|${locale()}`;
    let fn = clockFormatters.get(key);
    if (!fn) {
        const opts = hour12
            ? { hour: 'numeric', minute: '2-digit', hour12: true }
            : { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
        if (seconds) opts.second = '2-digit';
        const lang = locale() !== 'en' ? tag() : hour12 ? 'en-US' : 'en-GB';
        let dtf;
        try {
            dtf = new Intl.DateTimeFormat(lang, { ...opts, timeZone: tz || 'UTC' });
        } catch {
            dtf = new Intl.DateTimeFormat(lang, { ...opts, timeZone: 'UTC' });
        }
        fn = (ms) => dtf.format(new Date(ms));
        clockFormatters.set(key, fn);
    }
    return fn;
}

/** "6 m 25 s", "48 s" for a central phase. */
export function fmtDurS(s) {
    const r = Math.round(s);
    const m = Math.floor(r / 60), sec = r % 60;
    return m > 0 ? t('{m} m {s} s', { m, s: sec }) : t('{n} s', { n: sec });
}

export function horizontal(aeName, time, obs) {
    const eq = AE.Equator(aeName, time, obs, true, true);
    return AE.Horizon(time, obs, eq.ra, eq.dec, 'normal');
}

export function centralDurS(ls) {
    if (ls.kind === 'partial' || !ls.total_begin || !ls.total_end) return null;
    return (msOf(ls.total_end.time) - msOf(ls.total_begin.time)) / 1000;
}

// True when the Sun's upper limb is above the horizon at an AE EclipseEvent.
function sunUp(ev) {
    return ev.altitude + SUN_LIMB_DEG > 0;
}

// The Sun's upper limb crossing the horizon between a (Sun down) and b (Sun up), in ms, to ~1 s.
function sunHorizonCrossing(downMs, upMs, obs) {
    let a = downMs, b = upMs;
    for (let k = 0; k < 14 && Math.abs(b - a) > 1000; k++) {
        const m = (a + b) / 2;
        if (horizontal('Sun', AE.MakeTime(new Date(m)), obs).altitude + SUN_LIMB_DEG > 0) b = m; else a = m;
    }
    return b;
}

/**
 * When to look at a local solar eclipse: maximum when the Sun is up then, else just after
 * sunrise (it rises after maximum) or before sunset (it sets before), 10 minutes inside the
 * visible part or its middle when shorter.
 */
function solarVisibleMs(ls, obs) {
    const peak = msOf(ls.peak.time);
    if (sunUp(ls.peak)) return peak;
    const NUDGE = 600e3;
    if (sunUp(ls.partial_end)) {
        const end = msOf(ls.partial_end.time);
        const rise = sunHorizonCrossing(peak, end, obs);
        return Math.round(rise + Math.min(NUDGE, (end - rise) / 2));
    }
    const start = msOf(ls.partial_begin.time);
    const set = sunHorizonCrossing(peak, start, obs);
    return Math.round(set - Math.min(NUDGE, (set - start) / 2));
}

// How much of the total or annular phase (C2–C3) is above the horizon:
// 'all', 'sunrise' or 'sunset' (only its end or its start), 'none', or null for a partial eclipse.
function centralPhaseUp(ls) {
    if (ls.kind === 'partial' || !ls.total_begin || !ls.total_end) return null;
    const c2 = sunUp(ls.total_begin), c3 = sunUp(ls.total_end);
    if (c2 && c3) return 'all';
    if (c2) return 'sunset';
    return c3 ? 'sunrise' : 'none';
}

/**
 * Title of a local solar eclipse. 'Total' or 'Annular … visible here' is promised only when
 * the central phase itself is above the horizon: 'at sunrise' / 'at sunset' when only part of
 * it is, and a partial eclipse when all of it happens with the Sun below the horizon. The peak
 * obscuration is quoted only when maximum itself is above the horizon.
 */
function localEclipseTitle(ls) {
    const pct = ls.obscuration * 100;
    // A partial eclipse never shows 100 %, however close it comes.
    const shown = ls.kind === 'partial' ? Math.min(99, Math.round(pct)) : Math.round(pct);
    const covered = !sunUp(ls.peak) ? null : pct < 1 ? t('<1% covered') : t('{n}% covered', { n: shown });
    const central = centralPhaseUp(ls);
    const total = ls.kind === 'total';
    if (central === null) {
        if (covered) return t('Partial solar eclipse visible here ({covered})', { covered });
        return sunUp(ls.partial_end) ? t('Partial solar eclipse visible here at sunrise') : t('Partial solar eclipse visible here at sunset');
    }
    if (central === 'none') {
        return total ? t('Partial solar eclipse visible here (totality is below the horizon)') : t('Partial solar eclipse visible here (the ring phase is below the horizon)');
    }
    if (central === 'sunrise') return total ? t('Total solar eclipse visible here at sunrise') : t('Annular solar eclipse visible here at sunrise');
    if (central !== 'all') return total ? t('Total solar eclipse visible here at sunset') : t('Annular solar eclipse visible here at sunset');
    const dur = fmtDurS(centralDurS(ls));
    if (total) return t('Total solar eclipse visible here ({dur})', { dur });
    return t('Annular solar eclipse visible here ({dur}, {covered})', { dur, covered });
}

// The sentence on where the Sun stands, for an eclipse that may start before sunrise or end after sunset.
function localEclipseWhere(ls) {
    const central = centralPhaseUp(ls);
    const total = ls.kind === 'total';
    if (central === 'sunrise') return total ? t('The Sun rises during totality.') : t('The Sun rises during the ring phase.');
    if (central === 'sunset') return total ? t('The Sun sets during totality.') : t('The Sun sets during the ring phase.');
    const rises = !sunUp(ls.partial_begin), sets = !sunUp(ls.partial_end);
    if (sunUp(ls.peak)) {
        const v = { alt: upText(ls.peak.altitude) };
        if (rises) return t('The Sun rises already eclipsed and is {alt} at maximum.', v);
        if (sets) return t('The Sun is {alt} at maximum and sets before the eclipse ends.', v);
        return t('The Sun is {alt} at maximum.', v);
    }
    if (rises && !sets) return t('The Sun rises after maximum, still partly eclipsed.');
    if (sets && !rises) return t('The Sun sets before maximum, already partly eclipsed.');
    return t('Maximum comes with the Sun below the horizon; only part of it is visible.');
}

/**
 * The detail sentences: the central phase's contacts and length (to the second), the partial
 * phases (to the minute), where the Sun stands, and the safety line. With the whole central
 * phase up: "Totality 13:01:49–13:08:14 (6 m 25 s), Sun 82° up. Partial phases 11:40–14:26."
 */
function localEclipseDetail(ls, clock, clockS) {
    const central = centralPhaseUp(ls);
    const parts = [];
    const total = ls.kind === 'total';
    const range = central ? `${clockS(msOf(ls.total_begin.time))}–${clockS(msOf(ls.total_end.time))} (${fmtDurS(centralDurS(ls))})` : '';
    const partial = t('Partial phases {range}.', { range: `${clock(msOf(ls.partial_begin.time))}–${clock(msOf(ls.partial_end.time))}` });
    if (central === 'all') {
        const v = { range, alt: upText(ls.peak.altitude) };
        parts.push(total ? t('Totality {range}, Sun {alt}.', v) : t('Ring of fire {range}, Sun {alt}.', v), partial);
    } else if (central === 'sunrise' || central === 'sunset') {
        parts.push(total ? t('Totality {range}.', { range }) : t('Ring of fire {range}.', { range }), localEclipseWhere(ls), partial);
    } else {
        parts.push(t('Partial phases {range}, maximum at {time}.', { range: `${clock(msOf(ls.partial_begin.time))}–${clock(msOf(ls.partial_end.time))}`, time: clock(msOf(ls.peak.time)) }),
            localEclipseWhere(ls));
    }
    parts.push(t('Never look at the Sun without certified eclipse glasses.'));
    return parts.join(' ');
}

// A local solar eclipse event (null when the Moon only grazes the Sun's disc here).
export function localSolarEvent(ls, obs, clock, clockS) {
    if (!(ls.obscuration > 0)) return null;
    const ms = (ev) => (ev ? msOf(ev.time) : null);
    const alt = (ev) => (ev ? ev.altitude : null);
    return {
        kind: 'local-solar-eclipse', bodyId: 'sun', tMs: msOf(ls.peak.time), title: localEclipseTitle(ls),
        detail: localEclipseDetail(ls, clock, clockS),
        select: 'sun', view: 'sky', eclipseKind: ls.kind, obscuration: ls.obscuration,
        c1Ms: ms(ls.partial_begin), c2Ms: ms(ls.total_begin), maxMs: ms(ls.peak), c3Ms: ms(ls.total_end), c4Ms: ms(ls.partial_end),
        totalDurS: centralDurS(ls),
        sunAltDeg: { c1: alt(ls.partial_begin), c2: alt(ls.total_begin), max: alt(ls.peak), c3: alt(ls.total_end), c4: alt(ls.partial_end) },
        centralUp: centralPhaseUp(ls),
        visibleMs: solarVisibleMs(ls, obs),
    };
}

/**
 * The local-solar-eclipse event (as in upcomingEvents) of the solar eclipse whose maximum here
 * falls within a day of `nearMs`, or null when it is not seen from this observer. One
 * AE.SearchLocalSolarEclipse (≈ 1.4 ms), so it is fine on the main thread, e.g. after moving the
 * observer into the path of totality.
 * @param {{latDeg:number, lonDeg:number, elevM?:number, tz?:string|null}} observer
 * @param {number} nearMs
 * @param {{tz?:string, hour12?:boolean}} [opts]
 * @returns {import('../core/types.js').AstroEvent|null}
 */
export function localSolarEclipseAt(observer, nearMs, opts = {}) {
    const obs = aeObserverOf(observer);
    if (!Number.isFinite(nearMs)) throw new TypeError('nearMs must be a finite number of milliseconds');
    const tz = opts?.tz || observer?.tz || 'UTC';
    const ls = AE.SearchLocalSolarEclipse(AE.MakeTime(new Date(nearMs - DAY_MS)), obs);
    if (Math.abs(msOf(ls.peak.time) - nearMs) > DAY_MS) return null;
    const ev = localSolarEvent(ls, obs, clockFormatter(tz, !!opts?.hour12, false), clockFormatter(tz, !!opts?.hour12, true));
    return ev && { id: `${ev.kind}:sun:${Math.round(ev.tMs / 60000)}`, ...ev };
}
