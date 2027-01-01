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
 * Beside a planet the picture is composed (astro/host-worlds.js worldLook): the camera is cut to it on arrival, unless a link brings a
 * look of its own, and as long as nobody turns it, it follows while time runs, the planet swings round the Earth and the panels open
 * and close.
 * Idempotent: main.js calls enter() again once the render stack exists (a `host=…` link boots the loop before the renderer).
 *
 * A new kind of place (a ground with a sky of its own) is one more entry in PLACES, its module in render/.
 *
 * @module app/world-host
 */
import { earthSlot, hostAt, isAway, isOrbit, worldTraits } from '../astro/bodies.js';
import { createSnapshot } from '../astro/snapshot.js';
import { separationDeg } from '../astro/sky-guide.js';

/** So far (degrees) the composed look may have moved on before the view follows it, and how long it takes to (ms). */
const DRIFT_DEG = 0.8, FOLLOW_MS = 900;
/** The first look on a ground: this far below the Earth (degrees), so wide. */
const GROUND_DOWN_DEG = 11, GROUND_FOV_DEG = 56;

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
            return { compute: (t, host, out, opt) => m.computeWorldSnapshot(t, host.id, out, opt), look: m.worldLook };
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

    /** The composed look for the free part of the picture, as a view of the whole of it; null on a ground. */
    function composed() {
        const a = loaded[active]?.astro, z = R.rc?.size, i = z?.insets ?? {};
        if (!a?.look || !(z?.w > 0) || !isOrbit(host())) return null;
        const w = Math.max(z.w - (i.left || 0) - (i.right || 0), 80), h = Math.max(z.h - (i.top || 0) - (i.bottom || 0), 80);
        scratch ??= createSnapshot();
        a.compute(clock?.tMs ?? loop.snap.tMs, host(), scratch, { detail: 'frame' });
        const l = a.look(scratch, w / h);
        return { mode: 'sky', azDeg: l.azDeg, altDeg: l.altDeg, fovDeg: Math.min(95, 2 * Math.atan(Math.tan(l.fovDeg * Math.PI / 360) * z.h / h) * 180 / Math.PI) };
    }

    /** On a ground: toward the Earth on arrival, as high as leaves the horizon in the picture; then the view is one's own. */
    function aimFromGround(rig) {
        const h = host(), key = `${h.id}@${h.latDeg},${h.lonDeg}`;
        if (aimedAt === key) return;
        aimedAt = key;
        aimed = null;
        if (own) { own = false; if (rig.mode !== 'sky') rig.setMode?.('sky', { animate: false }); return; }
        loaded[active].astro.compute(clock?.tMs ?? loop.snap.tMs, h, scratch ??= createSnapshot(), { detail: 'full' });
        const e = scratch.bodies[earthSlot(h)];
        if (e?.above) rig.setView?.({ mode: 'sky', azDeg: e.azDeg, altDeg: worldTraits(h).veiled ? 6 : Math.min(50, Math.max(4, e.altDeg - GROUND_DOWN_DEG)), fovDeg: GROUND_FOV_DEG });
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
            if (!whole || !mod?.ahead || active === key) return;
            L.astro.compute(clock?.tMs ?? loop.snap.tMs, h, L.soon ??= createSnapshot(), { detail: 'full' });
            await mod.ahead(L.soon);
            // (Nobody came after all: the card gets its memory back.)
            setTimeout(() => { if (active !== key) loop.callModule(mod, 'setHost', 'earth', 'ground'); }, UNUSED_MS);
        },
        /** The code of the worlds seen from beside them, before one is chosen (the list of them is open). */
        code() { PLACES.orbit.astro().catch(() => {}); import('../render/near-world.js').catch(() => {}); },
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
            active = key;
            loop.setHost({ compute: (t, out, opt) => L.astro.compute(t, host(), out, opt) });
            loop.broadcast('setHost', host().id, hostAt(host()));
            showEarth(false);
            aim();
            loop.invalidate();
            await loadModule(key);
        },
        leave() {
            if (!active) return;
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
        /** A link's own look is on its way to the camera: this world is not aimed at. */
        /** 'Reset the view': the look of the arrival again. */
        lookAgain() { if (!active) return; aimedAt = ''; own = false; aim(); loop.invalidate(); },
        /** The window or what of it is free has changed: the composed picture follows, also while time rests. */
        reshaped() {
            clearTimeout(reshape);
            if (active !== 'orbit') return;
            // (Still on the way to the last shape: after that.)
            if (R.rig?.tweening) reshape = setTimeout(() => this.reshaped(), 250); else aim();
        },
        keepLook() { if (aimedAt.split('@')[0] === host().id) aimed = null; else own = true; },
        get active() { return active !== ''; },
    };
}
