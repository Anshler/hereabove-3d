/**
 * How an event is framed from the ground, and whether it is seen from there at all (pure): what a jump
 * (app/event-jump.js, loaded with the first one) and an event's link (app/actions.js shareUrl) share.
 *
 * @module app/event-framing
 */

/** @typedef {import('../core/types.js').AstroEvent} AstroEvent */

/** The sweep of the clock to an event, or to the dark an exposure waits for (ms). */
export const JUMP_ANIMATE_MS = 1400;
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
const MOON_FOV_DEG = 5, PLANET_FOV_DEG = 45, BINOCULAR_FOV_DEG = 9;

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
