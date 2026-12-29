/**
 * The light of the day and trips after it (part of the action API, app/actions.js): the next golden hour here, the city
 * where the Sun is setting right now, the beautiful places (core/places.js), weather to taste and the sound switch.
 *
 * A trip goes up to the globe, across and down to the new street, and is a visit: the user's own place is kept
 * (observer source 'visit' is never saved as theirs).
 *
 * @module app/trips
 */
import { LIGHTS, lightComes, nextLight, lightNow, chaseLight as pickLight } from '../astro/light.js';
import { TASTES, isTaste } from '../core/weather-taste.js';
import { PLACES } from '../core/places.js';
import { placeToObserver } from '../geo/cities.js';
import { t } from '../core/i18n.js';

/** How long the clock takes to the next light (ms): slow enough to watch the shadows run. */
export const LIGHT_SWEEP_MS = 3800;
/** How high one stands to see the Sun go down behind a city (m). */
const CHASE_EYE_M = 24;
/** So many cities are not picked again soon. */
const AGAIN = 12;

/**
 * @param {{store:any, clock:any, cities:any, rig:()=>any, reducedMotion:()=>boolean, setObserver:Function, say:(s:string)=>void,
 *   toast:Function, lookNext?:(look:any)=>void, arriving?:(on:boolean)=>void,
 *   descend?:(start:()=>void)=>Promise<any>, sound?:(on:boolean)=>void, before?:()=>void}} deps
 *   lookNext: the look the sky view opens with; arriving: the ground may ask for the new place already; descend: runs the way
 *   down that `start` begins, waiting high up for the place; before: ends what a trip cannot run beside
 */
export function createTrips({ store, clock, cities, rig, reducedMotion, setObserver, say, toast, lookNext, arriving, descend, sound, before,
    raf = (cb) => requestAnimationFrame(cb), now = () => performance.now() }) {
    let lightTo = NaN, trip = 0, sweeps = 0;
    const chased = [];

    /**
     * The next golden hour, dawn, … here (astro/light.js LIGHTS): the clock sweeps there at a speed one can watch, and
     * goes on in real time. @param {string} [id] omitted: the light after the present one @param {number} [atMs] that one, ahead or gone by, instead of the next
     * @returns {string|null} the light it goes to
     */
    function goToLight(id, atMs) {
        const o = store.get().observer, at = Number.isFinite(lightTo) ? lightTo : clock.tMs;
        let want = id, to = Number.isFinite(atMs) ? atMs : id ? nextLight(id, o, clock.tMs) : NaN;
        // The one after this, of those that come here and are not as good as here already; where none is left today, tomorrow's (noon always comes).
        for (let k = LIGHTS.findIndex((l) => l.id === lightNow(at, o)) + 1, end = k + LIGHTS.length; !want; k++) {
            const l = LIGHTS[k % LIGHTS.length].id, next = nextLight(l, o, k < end ? at : at + 12 * 3600e3);
            if (next - at > 10 * 60e3 && lightComes(l, o, next)) { want = l; to = next; }
        }
        if (!Number.isFinite(to)) return null;
        clock.setRate(1);
        clock.play();
        if (reducedMotion()) clock.setTime(to);
        else sweep(to);
        return want;
    }
    /** Runs the clock to `to` hour by hour. (Its own tween hurries through the middle, and the light with it.) */
    function sweep(to) {
        const from = clock.tMs, t0 = now(), mine = ++sweeps;
        let last = from;
        lightTo = to;
        const step = () => {
            // Somebody else has set the time since: theirs.
            if (mine !== sweeps || Math.abs(clock.tMs - last) > 5000 * Math.max(1, Math.abs(clock.rate))) { if (mine === sweeps) lightTo = NaN; return; }
            const u = Math.min(1, (now() - t0) / LIGHT_SWEEP_MS);
            last = from + (to - from) * u * u * (3 - 2 * u);
            clock.setTime(last);
            if (u < 1) raf(step);
            else lightTo = NaN;
        };
        step();
    }

    /** Resolves once the camera rests (a flight or a view change has ended). */
    const rested = () => new Promise((resolve) => {
        const t0 = Date.now(), look = () => (rig()?.tweening && Date.now() - t0 < 9000 ? setTimeout(look, 60) : resolve(undefined));
        setTimeout(look, 60);
    });

    /**
     * Goes to another place and stands there.
     * @param {any} place an Observer
     * @param {{tMs?:number|null, look?:{azDeg:number, altDeg:number, fovDeg?:number}|null, eyeM?:number, as?:string}} [o]
     *   tMs: null = now, live; as: the observer's source
     * @returns {Promise<boolean>} false when another trip took over
     */
    async function visit(place, { tMs = null, look = null, eyeM = 0, as = 'visit' } = {}) {
        const mine = ++trip, cut = reducedMotion() || !rig();
        const to = (mode) => store.set({ view: { mode, vantage: 'none', track: 'none' } }, 'visit');
        before?.();
        // (`trip`: the panels stay out of the picture on the way.)
        store.set({ selection: null, view: { wx: 'real' }, ui: { panel: 'sky', sheet: 'peek', eclipse: null, trip: !cut } }, 'visit');
        if (!cut && store.get().view.mode !== 'orbit') { to('orbit'); await rested(); }
        if (mine !== trip) return false;
        const animateMs = cut ? 0 : 1400;
        if (tMs === null) clock.goLive({ animateMs });
        else { clock.setRate(1); clock.setTime(tMs, { animateMs }); clock.play(); }
        setObserver({ ...place, source: as }, { fly: !cut });
        // The new street is asked for while the camera still flies.
        arriving?.(true);
        if (!cut) await rested();
        if (mine !== trip) return false;
        lookNext?.(look);
        const down = () => { to('sky'); if (eyeM) store.set({ view: { eyeM } }, 'visit'); };
        if (cut || !descend) down();
        else await descend(down);
        if (mine !== trip) return false;
        arriving?.(false);
        store.set({ ui: { trip: false } }, 'visit');
        return true;
    }

    /**
     * 'Where is the Sun setting now?' (or rising): a city where it is this very moment (astro/light.js), and there we
     * stand, looking at it, live. Again: another one. `ui.chase` remembers the way home.
     * @param {{rising?:boolean}} [o]
     */
    async function chaseLight({ rising = false } = {}) {
        const s = store.get(), hit = pickLight(cities?.list ?? [], Date.now(), { rising, not: chased });
        if (!hit) { toast(t('The list of cities is still on its way. Try again in a moment.')); return false; }
        chased.push(hit.city.name);
        if (chased.length > AGAIN) chased.shift();
        store.set({ ui: { chase: { rising, home: s.ui.chase?.home ?? s.observer } } }, 'actions');
        // A little above the roofs, or the Sun would be behind the house across the street.
        return visit(placeToObserver(hit.city), { eyeM: CHASE_EYE_M });
    }

    /** From a chase back to where it began. */
    function endChase() {
        const home = store.get().ui.chase?.home;
        store.set({ ui: { chase: null } }, 'actions');
        return home ? visit(home, { as: home.source }) : Promise.resolve(false);
    }

    /** One of core/places.js: its place, day, hour, look and height. @param {string} id */
    function openPlace(id) {
        const p = PLACES.find((x) => x.id === id);
        if (!p) return Promise.resolve(false);
        store.set({ ui: { chase: null } }, 'actions');
        const [azDeg, altDeg, fovDeg] = p.look;
        return visit({ latDeg: p.lat, lonDeg: p.lon, name: t(p.place), cc: p.cc, tz: p.tz }, { tMs: Date.parse(p.t), look: { azDeg, altDeg, fovDeg }, eyeM: p.up });
    }

    /** Weather to taste in the sky view (core/weather-taste.js): 'real' or one of its ids. @param {string} id */
    function setWeatherTaste(id) {
        const s = store.get();
        if (!isTaste(id) || (s.layers.weather && (s.view.wx ?? 'real') === id)) return;
        store.set({ view: { wx: id }, ...(!s.layers.weather ? { layers: { weather: true } } : null) }, 'actions');
        const name = t(TASTES.find(([k]) => k === id)[1]);
        say(id === 'real' ? name : t('Imagined weather: {weather}', { weather: name }));
    }

    /** A device preference of display: fade, lively, music (booleans) or volume (0–100). */
    function prefer(key, value) {
        if (!['fade', 'lively', 'music', 'volume'].includes(key)) return;
        store.set({ display: { [key]: key === 'volume' ? Math.min(100, Math.max(0, Math.round(Number(value) || 0))) : !!value } }, 'actions');
    }

    /** The sound of the place (app/sound.js). Call from a click or a key: browsers want one. @returns {boolean} the new state */
    function setSound(on) {
        const next = on === undefined ? !store.get().display.sound : !!on;
        store.set({ display: { sound: next } }, 'actions');
        sound?.(next);
        say(next ? t('Sound on') : t('Sound off'));
        return next;
    }

    return { goToLight, chaseLight, endChase, openPlace, setWeatherTaste, prefer, setSound };
}
