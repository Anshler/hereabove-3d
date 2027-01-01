/**
 * Showing an event (the Events tab, the time bar's ticks, tours). Whatever is chosen, and wherever
 * the camera is, the jump ends on a picture of the event, and ui.event says what that is, so the
 * interface can tell where to look (ui/event-chip.js):
 *
 *  - From the sky over one's own place when the event is seen from there (`visibleHere`,
 *    astro/event-sight.js), at the moment it is seen best; with the eye lifted over the roofs while
 *    they stand in the way.
 *  - Else from space, at the event's own instant: the planets' line-up in the solar system, the Moon
 *    beyond the Earth, the Moon's shadow on the ground, the leaning of the axis at a solstice, the
 *    side of the Earth that sees a lunar eclipse. Both pictures are one choice apart (`other`).
 *  - `go` moves to the nearest larger city that sees it.
 *
 * Events are the Earth's: a jump from another world comes home first. In the solar system a planets'
 * event stays there; L1 and lunar orbit keep watching a solar eclipse's shadow.
 *
 * @module app/event-jump
 */
import { AU_ER, BODY_INDEX, isBodyId } from '../astro/bodies.js';
import { createSnapshot, computeSnapshot } from '../astro/snapshot.js';
import { shadowPoint } from '../astro/eclipse-path.js';
import { m4MulDirT, localToLatLon, eclipticLonDeg } from '../astro/frames.js';
import { distanceKm } from '../geo/coords.js';
import { canLift } from '../core/store.js';
import { t } from '../core/i18n.js';

/** @typedef {import('../core/types.js').AstroEvent} AstroEvent */

const DEG = Math.PI / 180;
const VIEW_MODES = new Set(['orbit', 'sky', 'map']);
export const JUMP_ANIMATE_MS = 1400;
/** An event flight lasts the time sweep plus this (the globe ↔ sky transitions take 1.8 s). */
const EVENT_FLY_EXTRA_MS = 400;
/** A total or annular eclipse jump lands this long before second contact, playing at 1×. */
export const ECLIPSE_LEAD_MS = 20e3;
/** Sky-view fields of view of eclipse framings: the central phase and lunar eclipses fill 5°. */
export const ECLIPSE_FOV_DEG = 5;
export const PARTIAL_ECLIPSE_FOV_DEG = 10;
/** A transit of Mercury or Venus: the Sun's disc with room around it. */
export const TRANSIT_FOV_DEG = 2;
/** AE eclipse altitudes are the refracted centre; the Sun's upper limb is this much higher. */
const SUN_LIMB_DEG = 0.27;
/** The Moon's own events: a Moon one can see the phase of, with sky around it. A planet's: the sky it stands in. */
const MOON_FOV_DEG = 5, PLANET_FOV_DEG = 45, BINOCULAR_FOV_DEG = 9, SHOWER_FOV_DEG = 75;
/** The chip's time is over this long after (or before) the moment shown. */
export const EVENT_LAPSE_MS = 12 * 3600e3;
/** An event in the sky is looked at from above most roofs (as app/trips.js chases the light), and higher while the skyline is within this of it. */
const EYE_M_LEAST = 24, CLEAR_DEG = 1.5;
/** … for so long after the landing (the place may still be coming), ms. */
const RISE_FOR_MS = 25e3;
/** A city worth travelling to, and the spacing of those that are asked. */
const CITY_POP = 300e3, CITY_KM = 250, CITY_MAX = 160;

/**
 * How an event jump frames its event from the ground (pure):
 * - a local total or annular solar eclipse whose central phase is (partly) above the horizon
 *   lands 20 s before second contact (before third when only C3 is up: totality at sunrise) and
 *   plays at 1×, looking at the Sun mid-way through what follows at a 5° field;
 * - any other local solar eclipse lands paused on its `visibleMs` (maximum, or the visible part
 *   nearest it) at 10°; a lunar eclipse seen from here on its `visibleMs` at 5° on the Moon;
 * - a transit seen from here on its `visibleMs` at 2°, a star occultation at 5° on the Moon, and a
 *   meteor shower on its best hour here (`visibleMs`), facing `ev.look` (the radiant);
 * - anything else seen from here on its `visibleMs`, at the field its kind asks for;
 * - everything else lands paused on its instant with the current field.
 * `aimMs` is the instant whose sky the look is aimed at (equal to `tMs` unless playing).
 * @param {AstroEvent & Record<string, any>} ev
 * @returns {{tMs:number, aimMs:number, play:boolean, fovDeg:number|undefined}|null}
 */
export function eventFraming(ev) {
    const at = Number(ev?.tMs);
    if (!Number.isFinite(at)) return null;
    const vis = Number.isFinite(ev.visibleMs) ? ev.visibleMs : at;
    const still = (ms, fovDeg) => ({ tMs: ms, aimMs: ms, play: false, fovDeg });
    if (ev.kind === 'local-solar-eclipse') {
        const c2 = ev.c2Ms, c3 = ev.c3Ms, alt = ev.sunAltDeg ?? {};
        const up = (a) => Number.isFinite(a) && a + SUN_LIMB_DEG > 0;
        if (ev.eclipseKind !== 'partial' && Number.isFinite(c2) && Number.isFinite(c3) && (up(alt.c2) || up(alt.c3))) {
            const land = (up(alt.c2) ? c2 : c3) - ECLIPSE_LEAD_MS;
            return { tMs: land, aimMs: (land + c3) / 2, play: true, fovDeg: ECLIPSE_FOV_DEG };
        }
        return still(vis, PARTIAL_ECLIPSE_FOV_DEG);
    }
    if (ev.kind === 'lunar-eclipse' && ev.view === 'sky') return still(vis, ECLIPSE_FOV_DEG);
    if (ev.kind === 'transit' && ev.view === 'sky') return still(vis, TRANSIT_FOV_DEG);
    if (ev.kind === 'occultation') return still(at, ECLIPSE_FOV_DEG);
    if (ev.kind === 'meteor-shower' && Number.isFinite(ev.visibleMs)) return still(vis, undefined);
    if (!seenHere(ev) || !Number.isFinite(ev.visibleMs)) return still(at, undefined);
    if (ev.kind === 'moon-phase' || ev.kind === 'lunar-apsis') return still(vis, MOON_FOV_DEG);
    // Two that stand together: both, with room around them.
    if (Number.isFinite(ev.sepDeg)) return still(vis, Math.min(30, Math.max(5, ev.sepDeg * 8)));
    return still(vis, ev.seeHow === 'eye' || ev.seeHow === 'day' ? PLANET_FOV_DEG : BINOCULAR_FOV_DEG);
}

/** Is it a thing to see in the sky over this place? (A global solar eclipse is the shadow on the Earth; the local one is the sight.) */
export function seenHere(ev) {
    return ev?.kind !== 'solar-eclipse' && (ev?.visibleHere === true || (ev?.visibleHere == null && ev?.view === 'sky'));
}

/**
 * The picture of an event from space: 'system' (the planets' line-up), 'moon' (the Moon beyond the
 * Earth), 'shadow' (the Moon's, on the ground), 'side' (the half of the Earth the Moon shines on),
 * 'axis' (how the Earth leans to the Sun), or null (a meteor shower has none).
 * @param {any} ev
 * @returns {'system'|'moon'|'shadow'|'side'|'axis'|null}
 */
export function spaceOf(ev) {
    switch (ev?.kind) {
        case 'solar-eclipse': case 'local-solar-eclipse': return 'shadow';
        case 'lunar-eclipse': return 'side';
        case 'moon-phase': case 'lunar-apsis': case 'occultation': return 'moon';
        case 'equinox': case 'solstice': return 'axis';
        case 'conjunction': return ev.bodyId === 'moon' ? 'moon' : 'system';
        case 'opposition': case 'max-elongation': case 'brilliancy': case 'ring-plane': case 'transit': return 'system';
        default: return null;
    }
}

/** Mean distances from the Sun, AU: how far out a planets' event is looked at from. */
const ORBIT_AU = Object.freeze({ mercury: 0.39, venus: 0.72, mars: 1.52, jupiter: 5.2, saturn: 9.55, uranus: 19.2, neptune: 30.1 });

/**
 * The camera distance from the Sun (AU) that holds the widest orbit of an event, the Earth's at least,
 * across a view of this aspect with the panel open beside it.
 * @param {string[]} ids
 * @param {number} aspect
 */
export function systemDistAU(ids, aspect) {
    const a = Math.max(1, ...ids.map((id) => ORBIT_AU[id] ?? 0));
    return Math.min(78, Math.max(4.2, (1.25 * a) / (0.414 * Math.min(1.15, 0.68 * (aspect > 0 ? aspect : 1.6)))));
}

/**
 * The world direction (unit, from the Earth's centre) the camera stands in for an event seen from near the Earth.
 * 'moon': behind the Earth, so that the Moon stands above it, MOON_ABOVE_DEG off the centre; 'side': on
 * the Moon's own side; 'axis': square to the Sun and the axis, day on one hand and night on the
 * other, on the half where one's own place is.
 */
const MOON_ABOVE_DEG = 15;
export function spaceCamera(kind, snap, out = [0, 0, 0]) {
    const m = snap.bodies[BODY_INDEX.moon].geoDirS, s = snap.sunDirS;
    if (kind === 'side') { out[0] = m[0]; out[1] = m[1]; out[2] = m[2]; return out; }
    if (kind === 'axis') {
        // sun × pole (+Y): in the equator's plane, a quarter turn from the Sun.
        let x = -s[2], z = s[0];
        const l = Math.hypot(x, z) || 1, o = snap.observer.upS;
        if ((x * o[0] + z * o[2]) < 0) { x = -x; z = -z; }
        out[0] = x / l; out[1] = 0; out[2] = z / l;
        return out;
    }
    // The view axis: the Moon's direction tilted down (south on the screen), and the camera against it.
    const k = m[1], ux = -k * m[0], uy = 1 - k * m[1], uz = -k * m[2], ul = Math.hypot(ux, uy, uz) || 1;
    const c = Math.cos(MOON_ABOVE_DEG * DEG), d = Math.sin(MOON_ABOVE_DEG * DEG) / ul;
    out[0] = -(c * m[0] - d * ux); out[1] = -(c * m[1] - d * uy); out[2] = -(c * m[2] - d * uz);
    return out;
}

/**
 * @param {{store:any, clock:any, bus:any, rig:()=>any, has3d:()=>boolean, reducedMotion:()=>boolean, settle:(p:any)=>any,
 *   select:(id:string|null)=>void, stopChase:()=>void, leaveWorld:()=>void, toast:(m:string, k?:string)=>void, say:(m:string)=>void,
 *   setObserver:(o:any, opts?:any)=>any, standInPath:(ev:any, opts?:any)=>Promise<any>, cities:any, astro:()=>any,
 *   lift:()=>any, skylineAt:(azDeg:number)=>number, telescopeFov:(id:string, snap:any, aspect:number)=>number|null}} d
 */
export function createEventJump(d) {
    const { store, clock, bus } = d;
    let scratch = null, cam = null;
    /** What ui.event shows: the event, the side it is shown from, and how long the eye may still rise. */
    let now = null;
    const snapAt = (ms) => computeSnapshot(ms, store.get().observer, scratch ??= createSnapshot(), { detail: 'frame' });

    /** ui.eclipse = {peakMs, kind, local, eventId} for a solar eclipse event, else null. */
    function setEclipseFocus(ev) {
        const solar = ev.kind === 'solar-eclipse' || ev.kind === 'local-solar-eclipse';
        const ui = store.get().ui;
        const eclipse = solar
            ? { peakMs: Number(ev.tMs), kind: ev.eclipseKind ?? null, local: ev.kind === 'local-solar-eclipse', eventId: ev.id ?? null }
            : null;
        if (!eclipse && !ui.eclipse) return;
        store.set({ ui: { ...ui, eclipse } }, 'actions');
    }

    /**
     * Shows an event (see the module docs): sweeps the clock to the moment eventFraming picks (or,
     * from space, to the event's own instant), selects its body and moves the camera in one shot that
     * overlaps the sweep. A solar eclipse becomes the eclipse in focus (`ui.eclipse`); any other clears it.
     * @param {AstroEvent & Record<string, any>} ev
     * @param {{side?:'sky'|'space'}} [o] the picture asked for; by default the one that shows it best
     */
    function jump(ev, { side } = {}) {
        const plan = eventFraming(ev);
        if (!plan) return;
        d.stopChase();
        now = null;
        if (store.get().host?.id !== 'earth') d.leaveWorld();
        const view = store.get().view, space = spaceOf(ev), here = seenHere(ev), sky = ev.view === 'sky' || here;
        const from = side ?? (view.system && space === 'system' ? 'space' : sky || !space ? 'sky' : 'space');
        const inSpace = from === 'space' && !!space && d.has3d();
        const animateMs = d.reducedMotion() ? 0 : JUMP_ANIMATE_MS;
        const landMs = inSpace && space !== 'shadow' ? ev.tMs : plan.tMs;
        clock.pause();
        clock.setTime(landMs, { animateMs });
        if (plan.play && !inSpace) {
            clock.setRate?.(1);
            clock.play?.();
        }
        if (ev.select && isBodyId(ev.select)) d.select(ev.select);
        setEclipseFocus(ev);
        if (inSpace) showSpace(ev, space, plan, animateMs);
        else showSky(ev, plan, animateMs);
        describe(ev, { from: inSpace ? 'space' : 'sky', space, here, landMs });
    }

    /** The camera's turn: from the ground (or, for an event without a picture of its own, the view that is there). */
    function showSky(ev, plan, animateMs) {
        const view = store.get().view, sky = ev.view === 'sky' || seenHere(ev);
        const mode = sky ? 'sky' : ev.view && VIEW_MODES.has(ev.view) ? ev.view : view.mode;
        // Aim before the view changes: the rig then already heads for the event's mode, and the
        // view.mode subscriber (main.js) joins that transition instead of queuing a second leg. The
        // 'event' source tells it not to add a look of its own from the pre-sweep frame.
        if (d.rig() && mode === 'sky') {
            try { aimAtSky(ev, plan, animateMs); } catch { /* the jump itself still happens */ }
        }
        const patch = { ...store.get().view, mode, vantage: 'none' };
        if (mode === 'sky') {
            // Nothing else may turn the view away from the event.
            patch.track = 'none';
            if (store.get().layers.landscape !== false && !(patch.eyeM >= EYE_M_LEAST)) patch.eyeM = EYE_M_LEAST;
        }
        if (view.mode !== mode || view.vantage !== 'none' || mode === 'sky') store.set({ view: patch }, 'event');
    }

    /**
     * Aims from a snapshot at the framing's instant (the loop's frame still shows the start of the
     * sweep). Sky looks are horizon-fixed, so this can run while the clock sweeps.
     */
    function aimAtSky(ev, plan, animateMs) {
        const r = d.rig(), snap = snapAt(plan.aimMs), animate = animateMs > 0;
        const b = ev.select && isBodyId(ev.select) ? snap.bodies[BODY_INDEX[ev.select]] : null;
        let look = null;
        if (b) {
            if (!(b.altGeomDeg > -5)) return;
            look = { azDeg: b.azGeomDeg, altDeg: b.altGeomDeg };
            // The rings edge-on, Neptune's disc: what only a telescope shows.
            const fov = ev.kind === 'ring-plane' || ev.seeHow === 'telescope' && ev.kind !== 'transit' ? d.telescopeFov(ev.select, snap, r.camera?.aspect) : plan.fovDeg;
            if (Number.isFinite(fov)) look.fovDeg = fov;
        } else if (ev.look && Number.isFinite(ev.look.azDeg) && Number.isFinite(ev.look.altDeg)) {
            // Events without a body (meteor showers): face the direction the event gives.
            look = { azDeg: ev.look.azDeg, altDeg: ev.look.altDeg };
            look.fovDeg = plan.fovDeg ?? ev.look.fovDeg ?? SHOWER_FOV_DEG;
        }
        if (look) d.settle(r.setMode?.('sky', { animate, look }));
    }

    /**
     * The picture from space. Flights round the globe are Earth-fixed and aimed at the event's own
     * instant, and outlast the sweep, so that with Earth-lock off the turning Earth cannot carry the
     * target away. L1 and lunar orbit stay for a solar eclipse: they watch the shadow cross the disc.
     */
    function showSpace(ev, space, plan, animateMs) {
        const r = d.rig(), view = store.get().view, animate = animateMs > 0;
        if (space === 'shadow' && view.mode === 'orbit' && (view.vantage ?? 'none') !== 'none') return;
        const orbit = () => {
            if (store.get().view.mode !== 'orbit' || (store.get().view.vantage ?? 'none') !== 'none') {
                store.set({ view: { ...store.get().view, mode: 'orbit', vantage: 'none', track: 'none' } }, 'event');
            }
        };
        const snap = snapAt(space === 'shadow' ? plan.aimMs : ev.tMs);
        if (space === 'system') {
            // The line from the Sun to the Earth across the screen, seen from above: what lines up, lines up along it.
            const ids = ev.bodyIds ?? [ev.bodyId];
            orbit();
            d.settle(r.setSystem?.(true, { animate, distR: systemDistAU(ids, r.camera?.aspect) * AU_ER, acrossLonDeg: eclipticLonDeg(snap.helio.earthS) }));
            return;
        }
        const durationMs = animateMs + EVENT_FLY_EXTRA_MS;
        try {
            let p, distance = 2.6;
            if (space === 'shadow') {
                // Over the Moon's shadow: greatest eclipse when known, else where the axis meets the Earth.
                const g = ev.geo;
                p = g && Number.isFinite(g.latDeg) && Number.isFinite(g.lonDeg) ? g : shadowPoint(snap);
            } else {
                p = localToLatLon(m4MulDirT(snap.earthMatrix, spaceCamera(space, snap, cam ??= [0, 0, 0])));
                distance = space === 'moon' ? 4.6 : 3.1;
            }
            d.settle(r.flyToLatLon?.(p.latDeg, p.lonDeg, { distance, animate, durationMs }));
        } catch { /* the jump itself still happens */ }
        orbit();
    }

    /** ui.event, for the chip. A solar eclipse, and a lunar one seen from here, has the Eclipse Companion instead. */
    function describe(ev, { from, space, here, landMs }) {
        const companion = space === 'shadow' || (ev.kind === 'lunar-eclipse' && from === 'sky' && here);
        const elsewhere = ['down', 'below', 'day', 'light', 'elsewhere'].includes(ev.hidden) && !!d.astro() && (d.cities?.list?.length ?? 0) > 0;
        now = companion || !ev.title ? null : { ev, landMs, untilMs: performance.now() + RISE_FOR_MS, rising: false, system: false };
        set(now && {
            id: ev.id ?? '', kind: ev.kind, title: ev.title, side: from, space, select: ev.select ?? null, tMs: ev.tMs,
            other: !!space && d.has3d() && here, go: elsewhere, hidden: ev.hidden ?? null, here,
            look: from === 'sky' && !ev.select && ev.look ? { azDeg: ev.look.azDeg, altDeg: ev.look.altDeg } : null,
            conj: ev.conj ?? null, quarter: ev.quarter ?? null, season: ev.season ?? null, body: ev.bodyId ?? null, pair: ev.bodyIds ?? null,
            how: ev.seeHow ?? null, elongDeg: ev.elongDeg ?? null,
        });
    }
    function set(event) {
        const ui = store.get().ui;
        if (event || ui.event) store.set({ ui: { ...ui, event: event || null } }, 'event');
    }

    /** The chip goes: the view stays as it is. */
    function end() {
        if (now?.rising) d.lift()?.release();
        now = null;
        set(null);
    }

    /** The other picture of the event on show: the sky over one's place, or space. */
    function other() {
        const ev = now?.ev, e = store.get().ui.event;
        if (ev && e?.other) jump(ev, { side: e.side === 'space' ? 'sky' : 'space' });
    }

    /**
     * Moves to the nearest larger city that sees the event on show, as 'Stand in the path' does
     * (undoable), and shows it from there.
     * @param {any} [ev] the event (the Eclipse Companion's: it has no chip)
     * @returns {Promise<boolean>}
     */
    async function go(ev = now?.ev) {
        if (!ev) return false;
        const was = now;
        if (ev.kind === 'solar-eclipse' && ev.eclipseKind !== 'partial') return !!(await d.standInPath(ev));
        const o = store.get().observer, tz = o.tz || undefined;
        const near = [];
        for (const c of (d.cities?.list ?? []).filter((x) => x.pop >= CITY_POP)
            .map((x) => ({ x, km: distanceKm(o.latDeg, o.lonDeg, x.lat, x.lon) })).sort((a, b) => a.km - b.km)) {
            if (c.km < 50 || near.some((n) => distanceKm(n.lat, n.lon, c.x.lat, c.x.lon) < CITY_KM)) continue;
            near.push(c.x);
            if (near.length >= CITY_MAX) break;
        }
        let hit = null;
        try {
            hit = await d.astro().call('eventPlace', {
                ev, places: near.map((c) => ({ latDeg: c.lat, lonDeg: c.lon, tz: c.tz || tz })), hour12: !!store.get().display?.hour12,
            });
        } catch { hit = null; }
        if (now !== was) return false;         // (something else was chosen meanwhile)
        if (!hit) {
            d.toast(t('No larger city sees it well.'), 'info');
            return false;
        }
        const c = near[hit.index];
        if (!d.setObserver({ latDeg: c.lat, lonDeg: c.lon, name: c.name, country: c.country, cc: c.cc, tz: c.tz, source: 'city' }, { fly: false, undoable: true })) return false;
        jump(hit.event, { side: 'sky' });
        return true;
    }

    // The chip ends with its premise: another selection, view, world or place, or time moved on.
    store.subscribe?.((s) => `${s.selection}|${s.view.mode}|${s.view.vantage}|${s.view.system}|${s.host?.id}|${s.observer.latDeg},${s.observer.lonDeg}`, () => {
        const st = store.get(), e = st.ui.event;
        if (!e || !now) return;
        if (st.view.system) now.system = true;
        const gone = (e.select && st.selection !== e.select) || st.host?.id !== 'earth' || st.view.mode !== (e.side === 'sky' ? 'sky' : 'orbit')
            || (e.side === 'space' && (e.space === 'system' ? now.system && !st.view.system : st.view.system));
        if (gone) end();
    });
    store.subscribe?.((s) => s.observer, (_o, _p, _s, source) => { if (source !== 'step' && now) end(); });
    bus.on?.('readout', (snap) => {
        if (!now || clock.tweening) return;
        if (Number.isFinite(snap?.tMs) && Math.abs(snap.tMs - now.landMs) > EVENT_LAPSE_MS) { end(); return; }
        rise(snap);
    });

    /** While roofs or hills stand before the event, the eye rises until it is clear of them. */
    function rise(snap) {
        const st = store.get(), e = st.ui.event, lift = d.lift();
        if (!lift || e?.side !== 'sky') return;
        const b = e.select && isBodyId(e.select) ? snap?.bodies?.[BODY_INDEX[e.select]] : null;
        const over = performance.now() > now.untilMs || !canLift(st);
        const wants = !over && st.status.scenery === 'ready' && b && b.altDeg > 2
            && d.skylineAt(b.azDeg) > b.altDeg - CLEAR_DEG && lift.eyeM < lift.maxEyeM - 1;
        if (wants && !now.rising) { now.rising = true; lift.press(1); } else if (!wants && now.rising) { now.rising = false; lift.release(); }
    }

    return { jump, other, go, end, setEclipseFocus };
}
