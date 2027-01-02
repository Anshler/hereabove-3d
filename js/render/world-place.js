/**
 * Standing on another world (app/world-host.js loads it the first time somebody does): what is under the feet, the air overhead and home in the sky, each in
 * a module of its own that comes only where there is such a thing:
 *
 *   world-ground.js  the land of the Moon, Mercury, Venus and Mars        world-sky.js    the air of Venus and the giants, and the rings
 *   world-clouds.js  the sea of clouds of the giants                      world-earth.js  the Earth as a ball, where it is wide enough
 *   mars-sky.js      Mars's own dome, Phobos and Deimos
 *
 * Here is what they share: the local axes, how bright the Sun, the sky and the Earth are to an eye that has got used to them, and the grade of the picture
 * (render/postfx.js setMood). The eye stands 1.7 m over the ground, or hangs at the cloud tops, and never moves; it only turns.
 *
 * All textures and targets go when one leaves (setHost) and are made anew on coming back; the programs stay.
 *
 * @module render/world-place
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { LANDS, landAt, skylineOf } from '../geo/world-land.js';
import { AIR, exposureAt, hasAir, through } from '../astro/world-air.js';
import { sunAngularRadius, earthSlot } from '../astro/bodies.js';
import { HORIZON_SAMPLES, setSkyline } from '../geo/horizon.js';
import { skyViewExposure } from './sky.js';
import { FILM } from './film.js';
import { createWorldEarth } from './world-earth.js';
import { GLARE_VERT, GLARE_FRAG } from './shaders/world-earth.glsl.js';

const DEG = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/**
 * The picture's grade (render/film.js): tints of the darks and the lights, what is added to the blacks, colour, light, contrast, how dark the edges, how far bright
 * things bleed. Restrained: these are photographs of places nobody has touched up.
 */
const grade = (o) => ({ shade: [1, 1, 1], light: [1, 1, 1], lift: [0, 0, 0], sat: 1, expo: 1, bite: 1, rim: 0, glow: 0.2, film: 0.25, ...o });
const GRADE = {
    moon: grade({ shade: [0.94, 0.98, 1.08], light: [1.01, 1.0, 0.975], bite: 1.10, rim: 0.05 }),
    mercury: grade({ shade: [1.0, 0.95, 0.92], light: [1.05, 0.99, 0.89], bite: 1.20, rim: 0.10 }),
    venus: grade({ shade: [1.06, 0.97, 0.90], light: [1.0, 1.0, 1.0], sat: 0.96, bite: 1.05, glow: 0.7, rim: 0.10 }),
    mars: grade({ shade: [0.99, 0.98, 1.03], light: [1.01, 1.0, 0.985], expo: 1.55, bite: 1.04, sat: 0.97, glow: 0.4, rim: 0.05 }),
    jupiter: grade({ shade: [0.93, 0.97, 1.12], light: [1.03, 1.0, 0.95], sat: 1.14, expo: 1.08, glow: 0.7, rim: 0.05 }),
    saturn: grade({ shade: [1.0, 0.97, 0.98], light: [1.03, 1.0, 0.94], sat: 1.02, glow: 0.8, rim: 0.05 }),
    uranus: grade({ shade: [0.93, 1.0, 1.05], light: [0.99, 1.0, 1.01], glow: 0.7, rim: 0.05 }),
    neptune: grade({ shade: [0.90, 0.97, 1.10], light: [0.98, 1.0, 1.03], sat: 1.04, glow: 0.6, rim: 0.06 }),
};

/** How much of the Sun's light the plain before one gives back, the Sun's height as its sine, at a phase angle of `g` degrees (shaders/world-ground.glsl.js dust). */
function backOf(s, g) {
    const m0 = Math.max(s, 0.03), L = clamp(1 - g * (0.019 - g * (0.242e-3 - g * 1.46e-6)), 0.05, 1);
    return (L * 2 * m0 / (m0 + 0.18) + (1 - L) * m0) * (1.1 - 0.38 * smooth(0, 110, g)) * (1 + 0.55 / (1 + Math.tan(Math.min(g / 2, 85) * DEG) / 0.055));
}

/**
 * @param {object} rc RenderContext
 * @param {{id:string, site:{latDeg:number, lonDeg:number}, textures?:object|null, reducedMotion?:boolean, horizon?:object|null, lively?:() => boolean}} deps
 *   `site`: where one comes down first; `horizon`: the shared skyline (geo/horizon.js), for the labels and the mouse
 * @returns {Promise<object>} RenderModule
 */
export async function createWorldPlace(rc, { id, site, textures = null, reducedMotion = false, horizon = null, lively = () => true }) {
    const solid = Object.hasOwn(LANDS, id), air = hasAir(id) && id !== 'mars', giant = hasAir(id) && !solid;
    const [groundCode, skyCode, cloudCode, mars] = await Promise.all([
        solid ? import('./world-ground.js') : null, air ? import('./world-sky.js') : null, giant ? import('./world-clouds.js') : null,
        id === 'mars' ? import('./mars-sky.js').then((m) => m.createMarsSky(rc, { reducedMotion })) : null,
    ]);
    const group = new THREE.Group(), v3 = (x = 0, y = 0, z = 0) => ({ value: new THREE.Vector3(x, y, z) });
    group.name = `place.${id}`;
    const axes = { uEast: v3(1), uNorth: v3(0, 0, -1), uUp: v3(0, 1), uSun: v3(0, 0, 1) };
    const light = { uSun: axes.uSun, uKey: v3(0, 0, 1), uByHome: { value: 0 }, uSunE: v3(), uSkyE: v3(), uRimE: v3(), uHome: v3(0, 0, 1), uHomeE: v3(), uFog: v3(), uPx: { value: 1e-3 }, uSunR: { value: sunAngularRadius(1) } };
    const marsAir = { uSunDir: v3(1), uSunAltDeg: { value: -90 }, uDisplay: { value: 1 }, uDust: { value: 1 } };
    const quad = new FullScreenQuad();
    /** Draws a full-screen pass into a target, over what is there. */
    function pass(material, target) {
        const r = rc.renderer, prev = r.getRenderTarget(), auto = r.autoClear;
        r.autoClear = false;
        r.setRenderTarget(target);
        quad.material = material;
        quad.render(r);
        r.setRenderTarget(prev);
        r.autoClear = auto;
    }
    // How bright the day is at every height of the Sun, a few degrees in each task while the programs are linked: asked for all at once by the first picture it took a tenth of a second.
    if (giant) { let s = -20; const more = () => { for (const end = s + 5; s < end && s < 91; s++) exposureAt(id, s); if (s < 91) setTimeout(more, 0); }; setTimeout(more, 0); }
    const sky = skyCode?.createWorldSky(rc, id, { axes, film: FILM, pass }) ?? null;
    const clouds = cloudCode?.createWorldClouds(rc, id, { axes, film: FILM, sky, pass }) ?? null;
    const earth = createWorldEarth(rc, id, { textures });
    for (const p of [sky, clouds, earth, mars]) if (p) group.add(p.object3d);
    // The Sun's own dazzle, in the eye or the lens and not in any air: over everything, as long as the Sun itself is to be seen.
    const glareU = { uDir: v3(0, 0, -1), uGlare: v3(), uAspect: { value: 1 }, uSize: { value: 1 } };
    const glare = id === 'venus' || id === 'mars' ? null : new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ name: 'place.glare', uniforms: glareU, vertexShader: GLARE_VERT, fragmentShader: GLARE_FRAG, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    if (glare) { glare.frustumCulled = false; glare.matrixAutoUpdate = false; glare.renderOrder = -40; group.add(glare); }

    const G = GRADE[id], mood = { k: 0, opaque: false, shadow: new THREE.Vector3(...G.shade), light: new THREE.Vector3(...G.light), lift: new THREE.Vector3(...G.lift), sat: G.sat, expo: G.expo, bite: G.bite, rim: G.rim, noon: 0, glow: G.glow, film: G.film, lens: 0.5, eyed: 0 };
    let settling = null, cfg = null, sunAU = 1, here = false, graded = false, sunAlt = -90, phase = 1, homeAlt = -90, ground = null, spot = '', line = null, lineAt = -1;
    const airless = solid && !hasAir(id), sunS = new THREE.Vector3(), pole = new THREE.Vector3(), ext = [1, 1, 1], sunT = [1, 1, 1];
    const local = (d, out) => { const v = (a) => d[0] * a.x + d[1] * a.y + d[2] * a.z; return out.set(v(axes.uEast.value), v(axes.uNorth.value), v(axes.uUp.value)).normalize(); };

    /** Another place on the same world has another ground. */
    async function settleGround(o) {
        const key = `${Math.round(o.latDeg * 10)}:${Math.round(o.lonDeg * 10)}`;
        if (key === spot) return;
        spot = key;
        const landing = id === 'mars' ? (await import('../astro/mars-clock.js')).marsSiteNear(o.latDeg, o.lonDeg, 0.5)?.id ?? null : null;
        if (key !== spot) return;
        const land = solid ? landAt(id, o.latDeg, o.lonDeg, landing) : null;
        line = land ? skylineOf(land, line ?? new Float32Array(HORIZON_SAMPLES)) : line ?? new Float32Array(HORIZON_SAMPLES);
        lineAt = -1;
        if (land) {
            const old = ground, next = groundCode.createWorldGround(rc, land, { axes, film: FILM, light, air: id === 'mars' ? marsAir : sky?.look ?? {}, pass });
            next.setQuality(cfg?.name);
            if (old) await rc.compile?.({ paced: true, quiet: true, only: { root: next.object3d } });
            if (key !== spot) { next.dispose(); return; }
            group.add(next.object3d);
            if (old) { group.remove(old.object3d); old.dispose(); }
            ground = next;
        }
        rc.invalidate?.();
    }
    // (The first ground is there before the module is compiled, so that its programs are linked with the rest.)
    await settleGround(site);

    /** What the eye, used to this light, makes of the Sun, the sky and the Earth. */
    function setLight() {
        const s = Math.sin(sunAlt * DEG), L = light;
        if (id === 'moon' || id === 'mercury') {
            // (The lower the Sun the less comes back from the plain, and the eye opens: most of that is made up for.)
            const k = 1.5 / backOf(s, 90) ** 0.72, night = 1 - smooth(-2.5, 0.3, sunAlt), home = id === 'moon' ? smooth(-1, 3, homeAlt) * phase ** 1.3 : 0;
            L.uSunE.value.set(1, 0.985, 0.955).multiplyScalar(k);
            // (Twelve times the full Moon's light on the Earth, and blue.)
            L.uHomeE.value.set(0.50, 0.70, 1.0).multiplyScalar(2.3 * night * home);
            // What the sunlit ground throws into the shade, and by night the stars.
            const fill = 0.030 * k * clamp(Math.max(s, 0) * 2.2 + 0.05, 0, 1) * (1 - night) + 0.045 * night;
            L.uSkyE.value.set(1, 0.98, 0.95).lerp(tmp.set(0.62, 0.78, 1.0), night).multiplyScalar(fill);
            L.uRimE.value.copy(L.uSkyE.value);
            full.copy(L.uSunE.value);
            L.uFog.value.set(0, 0, 0);
        } else if (id === 'mars') {
            const disp = skyViewExposure(sunAlt, 1, 0), day = smooth(-3, 10, sunAlt), up = 0.18 + 0.82 * smooth(0, 35, sunAlt), dusk = smooth(-22, -1, sunAlt) * (1 - day) * Math.exp(Math.min(sunAlt, 0) / 6);
            through('mars', 0, s, sunT);
            // (The eye opens for the long light of evening.)
            const k = 3.1 * disp * Math.pow(1 / clamp(s, 0.10, 1), 0.42), q = 0.55;
            L.uSunE.value.set(Math.pow(sunT[0], q), 0.90 * Math.pow(sunT[1], q), 0.80 * Math.pow(sunT[2], q)).multiplyScalar(k);
            L.uSkyE.value.set(0.66, 0.46, 0.30).multiplyScalar(1.05 * (0.35 + 0.65 * up) * day).add(tmp.set(0.17, 0.165, 0.20).multiplyScalar(dusk)).multiplyScalar(disp).add(tmp.set(0.046, 0.047, 0.060));
            L.uRimE.value.set(0.92, 0.62, 0.36).multiplyScalar(0.95 * (0.35 + 0.65 * up) * day).add(tmp.set(0.14, 0.18, 0.30).multiplyScalar(dusk)).multiplyScalar(disp).add(tmp.set(0.034, 0.035, 0.046));
            L.uHomeE.value.set(0, 0, 0);
            L.uFog.value.set(0.040, 0.041, 0.045).multiplyScalar(1e-3);
        } else if (id === 'venus') {
            const d = sky.day;
            L.uSunE.value.set(0, 0, 0);
            L.uHomeE.value.set(0, 0, 0);
            L.uSkyE.value.set(1.0, 0.60, 0.25).multiplyScalar(3.3 * d);
            L.uRimE.value.set(0.86, 0.45, 0.145).multiplyScalar(2.0 * d);
            const a = AIR.venus.layers[0];
            L.uFog.value.set(a.tau[0], a.tau[1], a.tau[2]).multiplyScalar(1e-3 / a.H);
        }
    }
    const tmp = new THREE.Vector3(), full = new THREE.Vector3(), fwd = new THREE.Vector3();

    function apply(snap) {
        here = !!snap && snap.host === id && snap.hostAt === 'ground';
        mars?.apply(snap);
        if (!here) return;
        const o = snap.observer, sun = snap.bodies[0], home = snap.bodies[earthSlot(id)];
        axes.uEast.value.fromArray(o.eastS);
        axes.uNorth.value.fromArray(o.northS);
        axes.uUp.value.fromArray(o.upS);
        local(sun.dirS, axes.uSun.value);
        glareU.uDir.value.fromArray(sun.dirS);
        sunAU = sun.distAU;
        local(home.dirS, light.uHome.value);
        sunAlt = o.sunAltDeg;
        homeAlt = home.altDeg;
        phase = home.phaseFrac;
        // (By night the Earth throws the shadows on the Moon, and as wide as it is they are soft.)
        const byHome = id === 'moon' && o.sunAltDeg < -1.5 && home.altDeg > 2;
        light.uByHome.value = byHome ? 1 : 0;
        light.uKey.value.copy(byHome ? light.uHome.value : axes.uSun.value);
        light.uSunR.value = byHome ? home.angDiamArcsec / 7200 * DEG : sunAngularRadius(sun.distAU);
        marsAir.uSunDir.value.fromArray(sun.dirS);
        sunS.fromArray(sun.dirS);
        marsAir.uSunAltDeg.value = sunAlt;
        sky?.apply(snap, pole.set(0, Math.cos(o.latDeg * DEG), Math.sin(o.latDeg * DEG)));
        clouds?.apply(snap, light.uHome.value);
        earth.apply(snap);
        if (hasAir(id)) through(id, 0, Math.max(Math.sin(homeAlt * DEG), 0.002), ext);
        settling = settleGround(o);
        setLight();
        // (render/ground.js makes the plain profile of a new place first; then ours takes its place.)
        if (horizon && line && horizon.version !== lineAt) { setSkyline(horizon, line); lineAt = horizon.version; }
    }

    function update(fi) {
        mars?.update(fi);
        const cam = fi?.camera ?? rc.camera, blend = Number.isFinite(fi?.skyBlend) ? clamp(fi.skyBlend, 0, 1) : 0, seen = here && blend > 0.0005;
        if (seen && unlinked && !linking) { linking = true; relink(); }
        const on = seen && !linking;
        group.visible = on;
        if (!on) { if (graded) { graded = false; rc.setMood?.(null); } return; }
        const now = performance.now();
        marsAir.uDisplay.value = skyViewExposure(sunAlt, blend, 0);
        if (airless) {
            // With the Sun at one's back the ground is several times brighter than against it: the eye follows, if not all the way.
            cam.getWorldDirection(fwd);
            const g = Math.acos(clamp(-(fwd.x * sunS.x + fwd.y * sunS.y + fwd.z * sunS.z), -1, 1)) / DEG, s = Math.sin(sunAlt * DEG);
            light.uSunE.value.copy(full).multiplyScalar(clamp((backOf(s, 90) / backOf(s, g)) ** 0.72, 0.3, 1.9));
        }
        let more = false;
        if (sky?.update(blend, fi.timeS ?? 0, !reducedMotion && lively())) more = true;
        if (clouds?.update(cam, blend, fi)) more = true;
        if (ground?.update(cam, blend, fi.dtMs, now)) more = true;
        // (Home is as bright as the ground it stands over is to the eye; by night it dazzles.)
        const night = 1 - smooth(-6, 2, sunAlt);
        earth.update(cam, blend, id === 'moon' ? 1.15 + 0.75 * night : 1.0, 0.10 + 0.5 * night, hasAir(id) ? ext : ONE, hasAir(id) ? smooth(10, 18, -sunAlt) : 1);
        if (glare) {
            // (It sets behind the hills, and is the redder the more air it comes through.)
            const a = Math.atan2(axes.uSun.value.x, axes.uSun.value.y) / DEG, up = horizon && line ? line[Math.round(((a + 360) % 360) / 360 * line.length) % line.length] : 0, r = sunAngularRadius(sunAU) / DEG, seen = smooth(-r, r, sunAlt - up) * blend;
            glare.visible = seen > 0;
            // (Dazzled by the logarithm of the light: at Neptune the Sun gives a nine hundredth of what it does here, and dazzles still.)
            const g = (id === 'mercury' ? 1.5 : id === 'moon' ? 1.15 : 0.22) * seen;
            if (hasAir(id)) through(id, 0, Math.max(Math.sin(sunAlt * DEG), 0), sunT); else sunT[0] = sunT[1] = sunT[2] = 1;
            glareU.uGlare.value.set(Math.pow(sunT[0], 0.25), Math.pow(sunT[1], 0.25), Math.pow(sunT[2], 0.25)).multiplyScalar(g);
            glareU.uSize.value = 1 + 90 * r * DEG;
        }
        mood.k = smooth(0.6, 1, blend);
        rc.setMood?.(mood);
        graded = true;
        if (more) rc.invalidate?.();
    }
    const ONE = [1, 1, 1];
    /** The card gets its memory back; on coming back all is made anew. (So it is after a lost context, whose targets must go while it is gone.) */
    function rest() { for (const p of [sky, ground, clouds, earth]) p?.rest(); }
    const offLost = rc.onContextLost?.(() => { rest(); unlinked = true; });
    // (… and the programs with it: linked again beside the picture before anything is drawn with them, now or when one next comes here.)
    let unlinked = false, linking = false;
    function relink() {
        if (rc.lost) { setTimeout(relink, 40); return; }
        unlinked = false;
        Promise.resolve(rc.compile?.({ paced: true, quiet: true, only: { root: group } })).finally(() => { linking = false; rc.invalidate?.(); });
    }

    return {
        object3d: group, apply, update,
        /**
         * What takes its time here (the land, its light, the clouds) made before anybody comes, a few ms in each task.
         * @param {import('../core/types.js').Snapshot} snap the sky as it will be there
         */
        async ahead(snap) {
            apply(snap);
            await settling;
            apply(snap);
            sky?.update(0, 0, false);       // (The clouds are seen through its air: without it they would stand black before a dark horizon.)
            for (const p of [ground, clouds]) while (p?.ahead(5)) await new Promise((r) => setTimeout(r, 4));
            here = false;
        },
        setViewMode(mode, blend) { mars?.setViewMode(mode, blend); },
        setLayers(l) { mars?.setLayers(l); },
        setReducedMotion(on) { reducedMotion = !!on; mars?.setReducedMotion(on); },
        setQuality(c) { if (!c) return; cfg = c; for (const p of [sky, ground, clouds]) p?.setQuality(c.name); earth.setQuality(c); },
        setHost(host, at) {
            if (host === id && at !== 'orbit') return;
            here = false;
            group.visible = false;
            rest();
            if (graded) { graded = false; rc.setMood?.(null); }
        },
        /** Everything stands that there is to see here. */
        get ready() { return here && (!ground || ground.ready) && (!clouds || clouds.ready); },
        /** Does anything move by itself? (Only the overcast of Venus.) */
        get alive() { return here && !reducedMotion && id === 'venus'; },
        animating() { return !!mars?.animating?.(); },
        dispose() { offLost?.(); for (const p of [sky, ground, clouds, earth, mars]) p?.dispose(); glare?.geometry.dispose(); glare?.material.dispose(); quad.dispose(); },
    };
}
