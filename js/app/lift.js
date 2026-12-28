/**
 * The sky view's eye height over the real surroundings: held keys (ui/shortcuts.js) or buttons
 * (ui/lift.js) raise and lower it. The loop calls update(dt) once a tick and draws while it answers
 * true. The speed grows with the height, so a rise feels as quick at 200 m as at 2 m (200 m takes
 * about 4.5 s); it eases in and out, and lands softly on the ground and at the ceiling.
 *
 * @module app/lift
 */

import { EYE_M, canLift } from '../core/store.js';

/** Speed (m/s) at height h: SPEED + GAIN · h; EASE_S seconds from rest to full speed, and back. */
export const SPEED = 2.5, GAIN = 0.9, EASE_S = 0.25;
/** Near a limit: at most CREEP (m/s) + BRAKE (1/s) · the metres left. */
const CREEP = 1, BRAKE = 6;

/**
 * @param {{reducedMotion?:()=>boolean, onMove?:(eyeM:number)=>void, onRest?:(eyeM:number)=>void}} [o]
 *   onMove: the height changed; onRest: it stopped there. Reduced motion moves without easing.
 */
export function createLift({ reducedMotion = () => false, onMove, onRest } = {}) {
    const lo = EYE_M.min;
    let eye = lo, max = EYE_M.max;
    let dir = 0;        // what is held: 1 up, −1 down, 0 nothing
    let drive = 0;      // −1…1, eased toward dir
    let moving = false;

    /** Rests at `m` metres at once. */
    function set(m) {
        const next = Math.min(Math.max(m || lo, lo), max);
        dir = drive = 0;
        if (next === eye && !moving) return;
        moving = false;
        eye = next;
        onMove?.(eye);
        onRest?.(eye);
    }

    return {
        get eyeM() { return eye; },
        get moving() { return moving; },
        get maxEyeM() { return max; },
        /** @param {1|-1} d rise or sink until release() */
        press(d) { dir = d; },
        release() { dir = 0; },
        /** One tick, `dt` seconds after the last. @returns {boolean} the eye is moving */
        update(dt) {
            if (dir === 0 && !moving) return false;
            const ease = !reducedMotion();
            const step = dt / EASE_S;
            drive = ease ? drive + Math.min(Math.max(dir - drive, -step), step) : dir;
            const up = drive > 0;
            // (An eye left above a lowered ceiling can only sink.)
            const room = up ? Math.max(0, max - eye) : eye - lo;
            if (drive === 0 || room === 0) {
                // At rest, or held against a limit: nothing to draw.
                if (room === 0) drive = 0;
                if (moving && (dir === 0 || room === 0)) { moving = false; onRest?.(eye); }
                return moving;
            }
            const k = Math.abs(drive);
            let v = (SPEED + GAIN * eye) * k * k * (3 - 2 * k);
            if (ease) v = Math.min(v, CREEP + BRAKE * room);
            const d = Math.min(v * dt, room);
            moving = true;
            eye = d === room ? (up ? max : lo) : up ? eye + d : eye - d;
            onMove?.(eye);
            return true;
        },
        set,
        reset() { set(lo); },
        /** The ceiling (anything but metres above the ground: EYE_M.max); `now` brings the eye under it. */
        setMax(m, now = false) {
            max = m > lo ? Math.min(m, EYE_M.max) : EYE_M.max;
            if (now && eye > max) set(max);
        },
    };
}

/**
 * The app's lift: view.eyeM holds the height at rest (the URL's `up`), bus 'eye' carries the live one
 * (ui/lift.js), and status.scenery follows the ground module's `scenery` ({state, maxEyeM}; also the
 * bus event). Call sync() once the ground exists; one without scenery is 'none'.
 * @param {{store:any, bus:any, setEye:(eyeM:number)=>void, scenery:()=>any}} deps
 */
export function bindLift({ store, bus, setEye, scenery }) {
    const lift = createLift({
        reducedMotion: () => !!store.get().status.reducedMotion,
        onMove: (m) => { setEye(m); bus.emit('eye', lift); },
        onRest: (m) => {
            store.set({ view: { eyeM: Math.round(m * 10) / 10 } }, 'lift');
            bus.emit('eye', lift);
        },
    });
    const onScenery = (s) => {
        const state = ['off', 'loading', 'ready'].includes(s?.state) ? s.state : 'none';
        // (Until the place is here its ceiling is not known: a link's height waits for it.)
        lift.setMax(state === 'ready' ? s.maxEyeM : undefined, state === 'ready');
        store.set({ status: { scenery: state } }, 'scenery');
    };
    lift.set(store.get().view.eyeM);
    // A link, or a tour giving back what it found.
    store.subscribe((s) => s.view.eyeM, (m, _prev, _st, source) => { if (source !== 'lift') lift.set(m); });
    store.subscribe(canLift, (ok) => { if (!ok) lift.release(); });
    // A new place starts on its ground; the late name or zone of the same one does not, nor does a step (app/step.js): one stays as high up.
    store.subscribe((s) => s.observer, (o, prev, _st, source) => { if (source === 'step') return; if (o.latDeg !== prev.latDeg || o.lonDeg !== prev.lonDeg) lift.reset(); });
    bus.on('scenery', onScenery);
    lift.sync = () => { onScenery(scenery()); setEye(lift.eyeM); };
    return lift;
}
