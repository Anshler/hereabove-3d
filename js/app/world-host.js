/**
 * Away from the Earth: the wiring between the store's `host` slice ({id, at:'ground'|'orbit', …}, astro/bodies.js), the frame loop
 * and the render stack. Loaded by main.js (dynamic import) the first time somebody leaves, so the Earth-only visit never downloads
 * it; each world's own astronomy and drawing come with the first visit of their kind:
 *
 *   on a ground     astro/host-common.js (on Mars host-mars.js), render/world-place.js (the land or the clouds, the air, home in the sky)
 *   beside a planet astro/host-worlds.js, render/near-world.js (the globe, its air, rings and moons)
 *
 * enter():  the loop computes that world's snapshots, the render modules hear setHost(id, at) (ground: Mars's colours or none; bodies:
 *           the Earth in that world's slot and the Moon as a glyph; edge chips: names), the Earth-only groups main.js keeps in
 *           R.earthGroups (the globe, its atmosphere and aurora, beams, pins, paths, meteors, comets, spacecraft) hide, and the world's
 *           own module is compiled out of sight and added once.
 * leave():  the reverse; those modules stay loaded but draw nothing on the Earth.
 * Beside a planet the picture is composed (astro/host-worlds.js worldLook): a link opens on it, unless it brings a
 * look of its own, and as long as nobody turns it, it follows while time runs, the planet swings round the Earth and the panels open
 * and close.
 *
 * The journey, the same between all of them (depart, comeIn, homeward). Everybody looks at the Earth on the way, and every two places
 * meet where both show it in the middle of the picture: there the one dissolves into the other.
 *   from the globe  out on the line to that world until the Earth is a point (camera/rig.js vantage 'away'; the Moon's ground: from its orbit)
 *   beside a planet along that line (host-worlds.js `back`): the Sun and the planets draw together round the Earth, then the planet comes past
 *   to a ground     the look goes down from the Earth to the horizon
 * and home the same way back. The place is made ready meanwhile; with reduced motion there is none of it.
 * Idempotent: main.js calls enter() again once the render stack exists (a `host=…` link boots the loop before the renderer).
 *
 * A new kind of place (a ground with a sky of its own) is one more entry in PLACES, its module in render/.
 *
 * @module app/world-host
 */
import { AU_KM, earthSlot, hostAt, isAway, isOrbit, worldTraits } from '../astro/bodies.js';
import { createSnapshot } from '../astro/snapshot.js';
import { separationDeg } from '../astro/sky-guide.js';
import { awayPose } from '../astro/vantage.js';
import { openingLook } from './actions.js';

/** So far (degrees) the composed look may have moved on before the view follows it, and how long it takes to (ms). */
const DRIFT_DEG = 0.8, FOLLOW_MS = 900;
/** The first look on a ground: this far below the Earth (degrees), so wide. */
const GROUND_DOWN_DEG = 11, GROUND_FOV_DEG = 56;
/** The legs of a journey (ms): turning to the Earth, out from the globe, between the worlds, past the planet, down to the horizon; and how long two pictures overlap. */
const TURN_MS = 850, OUT_MS = 1800, BETWEEN_MS = 950, PAST_MS = 2000, DOWN_MS = 1900, DISSOLVE_MS = 420;
/** The Moon's orbit and its ground meet with a field between those of the two (degrees). */
const MOON_FOV_DEG = 32;
/** So far behind its place (radii) nothing of a planet or its rings is in the picture, and so far (a share of its distance) one comes to its edge, from the ground or to it. */
const CLEAR_R = 5, EDGE = 0.8;
/** A leg's first pictures, drawn where it begins. */
const FIRST = 3;
/** One comes from so near the Earth (AU; or this share of the way) to where it is a star, as far as the planet's side (a share of the way). */
const NEAR_AU = 0.3, FAR = 0.97;

/** What to load for a place: its key from `placeOf`. */
const PLACES = {
    mars: {
        async astro() {
            const m = await import('../astro/host-mars.js');
            return { compute: (t, host, out, opt) => m.computeMarsSnapshot(t, host, out, opt), provider: () => m.createMarsMoonsProvider() };
        },
        module: (rc, d) => import('../render/world-place.js').then((m) => m.createWorldPlace(rc, d)),
        name: 'place.mars',
    },
    ...Object.fromEntries(['moon', 'mercury', 'venus', 'jupiter', 'saturn', 'uranus', 'neptune'].map((id) => [id, {
        async astro() {
            const m = await import('../astro/host-common.js');
            return { compute: (t, host, out, opt) => m.computeGroundSnapshot(t, host, out, opt) };
        },
        module: (rc, d) => import('../render/world-place.js').then((m) => m.createWorldPlace(rc, d)),
        name: `place.${id}`,
    }])),
    orbit: {
        async astro() {
            const m = await import('../astro/host-worlds.js');
            return { compute: (t, host, out, opt, back) => m.computeWorldSnapshot(t, host.id, out, opt, back), look: m.worldLook };
        },
        module: (rc, d) => import('../render/near-world.js').then((m) => m.createNearWorld(rc, { textures: d.textures, reducedMotion: d.reducedMotion })),
        name: 'nearWorld',
    },
};
/** What was made ahead for somebody who then did not come is let go after so long (ms). */
const UNUSED_MS = 8000;
const placeOf = (host) => (hostAt(host) === 'orbit' ? 'orbit' : host.id);

/**
 * @param {{store:any, bus?:any, clock?:any, loop:any, extras?:any, R:any, cam?:any, getLayers?:()=>object, getTierCfg?:()=>any}} deps
 *   `R` is main.js's runtime registry (rc, rig, mods, textures, earthGroups); `cam` a look the page's own link brought; `getLayers` the layers as drawn.
 */
export function createWorldHost({ store, bus = null, clock = null, loop, extras = null, R, cam = null, getLayers = () => store.get().layers, getTierCfg = () => null }) {
    let active = '';
    /** The composed look as last given to the camera; 'own': somebody brought another; null: this world has not been aimed at yet. */
    let aimed = null, aimedAt = '';
    let own = !!cam;
    /** What is loaded: {astro, provider's off, module} by place. */
    const loaded = {};
    let scratch = null, reshape = 0;
    const host = () => store.get().host;
    const still = () => !!store.get().status.reducedMotion;
    /** Journeys are counted: a later one, or a change of mind, ends the one before. `flown`: {fovDeg, near, fade}, one has come to where the next place begins. */
    let journey = 0, flown = null;
    /** The journey that is just coming home: leaving the other world is its own doing. */
    let landing = 0;
    /** How far one still is from the place beside a planet, on the line to the Earth (its radii), and the leg one is on: {still, t0, ms, at(u), done}. */
    let back = 0, leg = null;

    /** The sky of a place as it is now (one scratch snapshot for all who ask). */
    function skyOf(h) {
        loaded[placeOf(h)].astro.compute(clock?.tMs ?? loop.snap.tMs, h, scratch ??= createSnapshot(), { detail: 'full' });
        return scratch;
    }

    /** The composed look for the free part of the picture, as a view of the whole of it; null on a ground. */
    function composed(h = host()) {
        const a = loaded.orbit?.astro, z = R.rc?.size, i = z?.insets ?? {};
        if (!a || !(z?.w > 0) || !isOrbit(h)) return null;
        const w = Math.max(z.w - (i.left || 0) - (i.right || 0), 80), free = Math.max(z.h - (i.top || 0) - (i.bottom || 0), 80);
        const l = a.look(skyOf(h), w / free);
        return { mode: 'sky', azDeg: l.azDeg, altDeg: l.altDeg, fovDeg: Math.min(95, 2 * Math.atan(Math.tan(l.fovDeg * Math.PI / 360) * z.h / free) * 180 / Math.PI) };
    }

    /**
     * On a ground: toward the Earth, as high as leaves the horizon in the picture (`end`), and the Earth itself (`from`, where one comes from);
     * while it is down, toward the brightest there is to see, out of the sky.
     */
    function groundLook(h) {
        const s = skyOf(h), e = s.bodies[earthSlot(h)], other = e?.above ? null : openingLook(s) ?? R.rig.homeLook;
        const from = other ? { azDeg: other.azDeg, altDeg: 60 } : { azDeg: e.azDeg, altDeg: e.altDeg };
        const altDeg = other ? other.altDeg : worldTraits(h).veiled ? 6 : Math.min(50, Math.max(4, e.altDeg - GROUND_DOWN_DEG));
        return { from, end: { mode: 'sky', azDeg: from.azDeg, altDeg, fovDeg: GROUND_FOV_DEG } };
    }
    const siteKey = (h) => `${h.id}@${h.latDeg},${h.lonDeg}`;

    /** A link's place on a ground; then the view is one's own. */
    function aimFromGround(rig) {
        const h = host();
        if (aimedAt === siteKey(h)) return;
        aimedAt = siteKey(h);
        aimed = null;
        if (own) { own = false; if (rig.mode !== 'sky') rig.setMode?.('sky', { animate: false }); return; }
        rig.setView?.(groundLook(h).end);
    }

    // ---- the journey

    /** A new journey, or none: the one before is called off. @returns {number} its number */
    function anew() {
        flown?.fade?.();
        flown = null;
        return ++journey;
    }
    /** Along the line to the Earth for so long, `at(u)` radii from the place. Resolves true there, false when another leg begins. */
    function along(ms, at) {
        leg?.done(false);
        return new Promise((done) => { leg = { still: FIRST, t0: 0, ms, at, done }; loop.invalidate(); });
    }
    /** No more on any way: at the place itself. */
    function stand() {
        leg?.done(false);
        leg = null;
        back = 0;
    }
    /** Where one is on it (the snapshot of every picture asks; what the panels read is the place itself). */
    function backNow() {
        if (!leg) return back;
        const t = performance.now(), l = leg;
        // (The first pictures of a place may take their time: the clock starts behind them.)
        if (l.still > 0) { l.still--; l.t0 = t; }
        const u = Math.min(1, (t - l.t0) / l.ms);
        back = l.at(u);
        if (u >= 1) {
            leg = null;
            l.done(true);
        }
        return back;
    }
    /** From near the Earth (0) to the planet's side (1), in the planet's radii from its place. */
    function between(snap) {
        const d = snap.bodies[earthSlot(snap.host)].distAU, r = snap.near.distKm / snap.near.distR / AU_KM, a = Math.min(NEAR_AU, NEAR_AU * d);
        return (u) => (d - a * (FAR * d / a) ** (u * u * (3 - 2 * u))) / r;
    }

    /** The field two places meet with. */
    const meetFov = (h) => (h.id === 'moon' ? MOON_FOV_DEG : isOrbit(h) ? composed(h)?.fovDeg ?? 40 : GROUND_FOV_DEG);
    function meetPose(h, fovDeg) {
        const s = skyOf(h);
        return awayPose(s.bodies[earthSlot(h)].dirS, s.observer.upS, fovDeg);
    }

    /** From the place one is at: the look goes to the Earth, and from beside a planet one goes back past it, or (to its own ground) to its edge. Resolves false when called off. */
    async function turnAway(fovDeg, toGround = false) {
        const my = journey, e = loop.snap.bodies[earthSlot(host())], orbit = active === 'orbit', b0 = back;
        // (Somebody who holds the picture meanwhile may look elsewhere: it goes on.)
        const turned = R.rig.setMode('sky', { look: { azDeg: orbit ? 0 : e.azDeg, altDeg: orbit ? 0 : e.altDeg, fovDeg }, animate: true, durationMs: TURN_MS });
        if (orbit) {
            const D = skyOf(host()).near.distR, b1 = toGround ? EDGE * D : Math.max(b0, D + CLEAR_R);
            await along(toGround ? TURN_MS : PAST_MS * 0.7, (u) => b0 + (b1 - b0) * u ** 2.4);
        } else await turned;
        return my === journey;
    }

    /** One has arrived where the place begins, looking at the Earth: into it. */
    async function comeIn({ fovDeg, near }) {
        const my = journey, rig = R.rig, h = host();
        own = false;
        if (active !== 'orbit') {
            const { from, end } = groundLook(h);
            aimedAt = siteKey(h);
            aimed = null;
            rig.setView({ mode: 'sky', ...from, fovDeg });
            rig.setMode('sky', { look: end, animate: true, durationMs: DOWN_MS });
            return;
        }
        aimedAt = h.id;
        aimed = composed();
        rig.setView({ mode: 'sky', azDeg: 0, altDeg: 0, fovDeg });
        const D = scratch.near.distR, b1 = near === 'ground' ? EDGE * D : D + CLEAR_R;
        if (!near && !(await along(BETWEEN_MS, between(scratch)))) return;
        if (my !== journey) return;
        rig.setMode('sky', { look: aimed = composed(), animate: true, durationMs: PAST_MS });
        along(PAST_MS, (u) => b1 * (1 - u) ** 2.4);
    }

    /** The picture as it is now stays over whatever is drawn next, until the function this returns lets it fade. */
    function hold() {
        const src = R.rc?.renderer?.domElement;
        if (!src?.after || !loop.redraw()) return () => {};
        const c = src.ownerDocument.createElement('canvas');
        c.width = src.width;
        c.height = src.height;
        c.getContext('2d').drawImage(src, 0, 0);
        c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
        src.after(c);
        return () => void c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: DISSOLVE_MS, easing: 'ease-in-out' }).finished.catch(() => {}).then(() => { c.remove(); c.width = 0; });
    }

    /** Cuts to the composed look on arrival; later follows it, unless somebody has turned the view or brought his own. */
    function aim() {
        const rig = R.rig;
        if (!rig || store.get().view.mode !== 'sky') return;
        if (active !== 'orbit') { aimFromGround(rig); return; }
        if (aimedAt !== host().id) {
            aimedAt = host().id;
            aimed = null;
            if (own) { own = false; if (rig.mode !== 'sky') rig.setMode?.('sky', { animate: false }); return; }
            if ((aimed = composed())) rig.setView?.(aimed); else aimedAt = '';
            return;
        }
        const v = rig.getView?.();
        if (!aimed || v?.mode !== 'sky' || rig.dragging || rig.tweening || rig.tracking !== 'none'
            || separationDeg(v.azDeg, v.altDeg, aimed.azDeg, aimed.altDeg) > 0.05 || Math.abs(v.fovDeg - aimed.fovDeg) > 0.05) return;
        const look = composed();
        if (!look || (separationDeg(look.azDeg, look.altDeg, aimed.azDeg, aimed.altDeg) < DRIFT_DEG && Math.abs(look.fovDeg - aimed.fovDeg) < 0.5)) return;
        aimed = look;
        rig.setMode?.('sky', { look, animate: !store.get().status.reducedMotion, durationMs: FOLLOW_MS })?.catch?.(() => {});
    }
    bus?.on('readout', () => { if (active === 'orbit') aim(); });

    function showEarth(on) {
        for (const g of R.earthGroups ?? []) g.visible = on;
    }

    /** The place's own module, compiled before it is ever drawn, added once. */
    function loadModule(key, h = host()) {
        const P = PLACES[key], L = loaded[key];
        if (L.moduleP || !R.rc) return L.moduleP ?? null;
        const rc = R.rc;
        L.moduleP = P.module(rc, {
            id: h.id, site: h, textures: R.textures ?? null, reducedMotion: !!store.get().status.reducedMotion, horizon: R.horizon ?? null, lively: () => store.get().display?.lively !== false,
        }).then(async (mod) => {
            const cfg = getTierCfg();
            if (cfg) loop.callModule(mod, 'setQuality', cfg);
            await rc.compile?.({ paced: true, quiet: true, only: { root: mod.object3d } });
            rc.scene.add(mod.object3d);
            loop.replaceModule(null, mod, P.name);
            R.mods[P.name] = mod;
            const now = getTierCfg();
            if (now && now !== cfg) loop.callModule(mod, 'setQuality', now);
            loop.callModule(mod, 'setLayers', getLayers());
            loop.invalidate();
            return mod;
        }).catch((err) => {
            L.moduleP = null;      // the next visit tries again
            console.error(`[host] ${P.name} could not be loaded`, err);
            throw err;
        });
        return L.moduleP;
    }

    return {
        /**
         * Makes a place ready before anybody goes there: its code, its programs. (The first time that is a second or more, in
         * which one would otherwise look into the dark.) Rejects when it cannot be had.
         * @param {{id:string, at?:string, latDeg?:number, lonDeg?:number}} h
         * @param {{whole?:boolean}} [o] `whole`: what is under one's feet there, too (it takes the card's memory: only when somebody is about to go)
         */
        async warm(h, { whole = true } = {}) {
            const key = placeOf(h);
            if (!PLACES[key]) throw new Error(`no such place: ${key}`);
            const L = loaded[key] ??= {};
            // (Side by side: on a slow line one after the other is a second more.)
            const astro = L.astro ? null : PLACES[key].astro(), module = loadModule(key, h);
            module?.catch?.(() => {});
            if (astro) L.astro ??= await astro;
            const mod = await module;
            const shown = () => active === key && (key !== 'orbit' || host().id === h.id);
            if (!whole || !mod?.ahead || shown()) return;
            L.astro.compute(clock?.tMs ?? loop.snap.tMs, h, L.soon ??= createSnapshot(), { detail: 'full' });
            await mod.ahead(L.soon);
            // (Nobody came after all: the card gets its memory back.)
            clearTimeout(L.unused);
            L.unused = setTimeout(() => { if (!shown() && (active !== key || key === 'orbit')) loop.callModule(mod, 'setHost', 'earth', 'ground'); }, UNUSED_MS);
        },
        /** The code of the worlds seen from beside them, before one is chosen (the list of them is open). */
        code() { PLACES.orbit.astro().catch(() => {}); import('../render/near-world.js').catch(() => {}); },
        /**
         * Sets out for a place, which is made ready on the way. Resolves true where that place begins (then the store may say that one is
         * there, and enter() goes on from there), false when somebody has changed his mind; rejects when the place cannot be had.
         * @param {{id:string, at:string, latDeg?:number, lonDeg?:number}} h
         * @param {{flying?:() => void, waiting?:() => void}} [o] `flying`: one is off; `waiting`: one is out there, and the place is not ready yet
         */
        async depart(h, { flying = () => {}, waiting = () => {} } = {}) {
            const my = anew(), rig = R.rig, key = placeOf(h), ready = this.warm(h);
            if (still() || !rig || !R.rc) { await ready; return my === journey; }
            let here = false;
            ready.then(() => { here = true; }, () => {});
            const fly = (async () => {
                const L = loaded[key] ??= {};
                const [astro] = await Promise.all([L.astro ?? PLACES[key].astro(), rig.loadVantage()]);
                L.astro ??= astro;
                if (my !== journey) return false;
                flying();
                const fovDeg = meetFov(h), from = host();
                if (active) {
                    if (!(await turnAway(fovDeg, from.id === h.id))) return false;
                } else if (h.id === 'moon') {
                    if (!(await rig.setVantage('moon'))) return false;      // (there already, or still on the way)
                    await rig.lookIn('earth', { durationMs: TURN_MS, fovDeg });
                } else if (!(await rig.setVantage('away', { pose: meetPose(h, fovDeg), durationMs: OUT_MS }))) return false;
                if (my !== journey) return false;
                flown = { fovDeg, near: active ? (from.id === h.id ? 'ground' : 'world') : '' };
                if (!here) waiting();
                return true;
            })();
            if (!(await Promise.all([fly, ready]))[0] || my !== journey) return false;
            // (Before the store says where one is, and the names change.)
            flown.fade = hold();
            return true;
        },
        /**
         * Home. `arrive` puts the store on the globe once one is out there; `land` then says where to on the Earth.
         * @param {() => void} arrive @param {() => void} land
         */
        async homeward(arrive, land) {
            const my = anew(), rig = R.rig, h = host();
            if (!active || !rig || !R.rc) { arrive(); land(); return; }
            const fovDeg = meetFov(h);
            await rig.loadVantage();
            if (!(await turnAway(fovDeg))) return;
            if (active === 'orbit') {
                const way = between(skyOf(h));
                if (!(await along(BETWEEN_MS, (u) => way(1 - u))) || my !== journey) return;
            }
            const pose = h.id === 'moon' ? null : meetPose(h, fovDeg), fade = hold();
            const there = rig.cutVantage(h.id === 'moon' ? 'moon' : 'away', { pose, fovDeg });
            landing = my;
            arrive();
            fade();
            if (!(await there) || my !== journey) return;
            land();
            // (To the sky or another vantage the store's subscribers fly.)
            const v = store.get().view;
            if (v.mode === 'orbit' && v.vantage === 'none') rig.setVantage('none');
        },
        /** Somebody has changed his mind on the way, or the place cannot be had: back to where one was. */
        comeBack() {
            anew();
            // (Home by now, or about to be: what was chosen instead has the camera.)
            if (active && !isAway(host())) return;
            if (active) {
                const b0 = back;
                if (b0 > 0 || leg) along(PAST_MS * 0.7, (u) => b0 * (1 - u) ** 2.4);
                this.lookAgain();
            } else if ((store.get().view.vantage ?? 'none') === 'none') R.rig?.setVantage('none', { animate: !still() });      // (also one that still waits its turn)
        },
        /** Goes to the store's host. Resolves once it can be seen (its module drawn), or as far as that is possible yet. */
        async enter() {
            await null;      // (keepLook first, where a link brings both)
            const key = placeOf(host());
            if (!isAway(host())) return;
            if (!PLACES[key]) throw new Error(`no such place: ${key}`);
            const L = loaded[key] ??= {};
            L.astro ??= await PLACES[key].astro();
            if (!isAway(host()) || placeOf(host()) !== key) return;       // (changed his mind meanwhile)
            if (extras && L.astro.provider && !L.offProvider) {
                try { L.offProvider = extras.register(L.astro.provider()); } catch (err) { console.error('[host] provider', err); }
            }
            const from = flown;
            flown = null;
            journey++;
            stand();
            active = key;
            loop.setHost({ compute: (t, out, opt) => L.astro.compute(t, host(), out, opt, opt?.detail === 'full' ? 0 : backNow()), get moving() { return leg !== null; } });
            loop.broadcast('setHost', host().id, hostAt(host()));
            showEarth(false);
            if (from) { comeIn(from); from.fade(); } else aim();
            loop.invalidate();
            await loadModule(key);
        },
        leave() {
            if (!active) return;
            if (landing !== journey) anew();
            stand();
            active = aimedAt = '';
            loop.setHost(null);
            loop.broadcast('setHost', 'earth', 'ground');
            showEarth(true);
            loop.invalidate();
        },
        /** Another site on the same world: both snapshots are recomputed. */
        siteChanged() {
            if (active) loop.setHost(loop.host);
        },
        /** 'Reset the view': the look of the arrival again. */
        lookAgain() {
            if (!active || !R.rig) return;
            own = false;
            const h = host(), orbit = active === 'orbit', look = orbit ? composed() : groundLook(h).end;
            aimedAt = orbit ? h.id : siteKey(h);
            aimed = orbit ? look : null;
            R.rig.setMode('sky', { look, animate: !still() });
        },
        /** The window or what of it is free has changed: the composed picture follows, also while time rests. */
        reshaped() {
            clearTimeout(reshape);
            if (active !== 'orbit') return;
            // (Still on the way to the last shape: after that.)
            if (R.rig?.tweening) reshape = setTimeout(() => this.reshaped(), 250); else aim();
        },
        /** A link's own look is on its way to the camera: this world is not aimed at. */
        keepLook() { if (aimedAt.split('@')[0] === host().id) aimed = null; else own = true; },
        get active() { return active !== ''; },
    };
}
