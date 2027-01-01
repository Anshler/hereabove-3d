/**
 * The northern and southern lights over the place in the sky view (docs/ASTRONOMY.md "Aurora from the ground"), loaded by
 * main.js when an oval first stands in the night sky (astro/geomag.js auroraSeen).
 *
 * A small map of the curtains from above and the sky out of it (shaders/aurora-sky.glsl.js) are redrawn some times a second for
 * what is in the picture, the rest of the sky a strip at a time; a frame only looks the sky up. The dome lies behind stars
 * and clouds and on the light probe's layer: water mirrors it, far land stands in its light. `light` is what falls on the snow.
 * It lives in real time whether the clock runs or stands (createLife); reduced motion holds it still. Where no curtain is to be seen
 * (a town's sky, houses before it, a look the other way) it asks for a frame every few seconds, to see whether one has come.
 */
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { PASS_VERT, FOOT_FRAG, SKY_FRAG, DOME_VERT, DOME_FRAG } from './shaders/aurora-sky.glsl.js';
import { createAuroraUniforms } from './aurora.js';
import { createSkyglowUniforms, applySkyglow } from './skyglow.js';
import { PROBE_LAYER } from './ground.js';
import { skyViewExposure } from './sky.js';
import { closed } from './weather.js';
import { FILM } from './film.js';
import { auroraSeen } from '../astro/geomag.js';
import { horizonAltDeg } from '../geo/horizon.js';
import { GROUND, SHOW, createLife, curtainsAt, eveningDark, landLight, stand, twilightR } from '../astro/aurora-ground.js';

/** Per tier: the sides of the foot map and of the sky's, steps along a ray, curtains to an arc, how much of the smallest folds so many steps can follow, seconds between two pictures. */
const TIERS = {
    low: { foot: 192, sky: 448, steps: 11, sheets: 1, fine: 0.2, every: 0.24 }, medium: { foot: 256, sky: 640, steps: 14, sheets: 2, fine: 0.45, every: 0.13 },
    high: { foot: 448, sky: 1088, steps: 26, sheets: 3, fine: 1, every: 0.06 }, max: { foot: 576, sky: 1536, steps: 36, sheets: 3, fine: 1, every: 0.03 },
};
/** Phase with reduced motion: the globe's (render/aurora.js STILL_PHASE). */
const STILL = 0.37;
/** The sky's rest goes in so many strips; the light on the land follows within some seconds, and tells only of real changes. */
const STRIPS = 10, LAND_S = 6, LAND_STEP = 0.08;
/** Curtains that stand out less than this (steps of 255) are not seen to move: then this many seconds from picture to picture. */
const PLAIN = 2.5, REST_S = 4;
const DISC = 1.06;                                           // (the sky map ends so far out: 3° under the horizon)

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/**
 * @param {object} rc RenderContext
 * @param {{reducedMotion?:boolean, horizon?:object|null}} [deps] horizon: the skyline (geo/horizon.js)
 * @returns {object} RenderModule with `alive`, `light` (THREE.Vector3, for scenery.js setLight), `serial`, `link()`
 */
export function createAuroraSky(rc, { reducedMotion = false, horizon = null } = {}) {
    const aur = createAuroraUniforms(), sg = createSkyglowUniforms(), V4 = () => ({ value: new THREE.Vector4() });
    const footU = { ...aur, uSunL: { value: new THREE.Vector3(0, 0, -1) }, uHere: V4() };
    const skyU = { ...sg, uFoot: { value: null }, uTilt: { value: new THREE.Vector2() }, uRun: V4(), uLook: V4(), uWide: V4(), uShow: { value: new THREE.Vector2(SHOW, 0) } };
    const domeU = { uSky: { value: null }, uGain: { value: 0 }, ...FILM };
    let tier = TIERS[rc?.tier?.name] ? rc.tier.name : 'medium', cfg = TIERS[tier];
    const pass = (name, uniforms, fragmentShader, defines = {}) => new THREE.ShaderMaterial({
        name, uniforms, defines, vertexShader: PASS_VERT, fragmentShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
    });
    const footMat = pass('aurora.foot', footU, FOOT_FRAG), skyMat = pass('aurora.sky', skyU, SKY_FRAG, { STEPS: cfg.steps, SHEETS: cfg.sheets, PARTS: cfg.sheets > 2 ? 3 : 2 });
    const domeMat = new THREE.ShaderMaterial({
        name: 'aurora.dome', uniforms: domeU, vertexShader: DOME_VERT, fragmentShader: DOME_FRAG, side: THREE.BackSide,
        blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: false,
    });
    const quad = new FullScreenQuad(footMat);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 16, 0, Math.PI * 2, 0, Math.PI / 2 + 0.05).rotateX(Math.PI / 2), domeMat);
    dome.name = 'aurora.dome';
    dome.renderOrder = -95;                                  // over the night's own light, under the Milky Way
    dome.frustumCulled = dome.matrixAutoUpdate = false;
    dome.visible = false;
    dome.layers.enable(PROBE_LAYER);

    const life = createLife(), here = stand({ posS: [0, 1, 0], northS: [0, 0, 1], eastS: [1, 0, 0] }, { poleS: [0, 1, 0], noonS: [1, 0, 0], ovals: new Float32Array(48) });
    const light = new THREE.Vector3(), aim = [0, 0, 0], told = new THREE.Vector3(), now = new THREE.Vector3();
    let G = GROUND.typical, footT = null, skyT = null, ready = false, linkId = 0, dead = false;
    let snap = null, seen = 0, layerOn = true, away = false, shut = false, blend = 0, lastS = 0, drawnS = -1e9, landS = -1e9, probeS = -1e9, run = 0, strip = 0, whole = true, fresh = true, serial = 0, rise = 0;
    /** Is a curtain to be seen? Asked once a second, and soon after the view has turned; nextS: when it needs a frame next. */
    let moves = true, askedS = -1e9, nextS = 0;
    const asked = new THREE.Vector4(9, 9, 9, 9);
    /** What the last picture covers of the sky map (0…1). */
    const had = new THREE.Vector4(1, 1, 0, 0), box = new THREE.Vector4();
    const E = new THREE.Vector3(), N = new THREE.Vector3(), U = new THREE.Vector3(), m4 = new THREE.Matrix4(), ray = new THREE.Vector3();

    const target = (w, h, name) => {
        const t = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false });
        t.texture.name = `aurora.${name}`;
        t.scissorTest = true;
        return t;
    };
    function ensure() {
        if (footT?.height === cfg.foot && skyT?.height === cfg.sky) return;
        drop();
        footT = target(cfg.foot * 2, cfg.foot, 'foot');
        skyT = target(cfg.sky, cfg.sky, 'sky');
        skyU.uFoot.value = footT.texture;
        domeU.uSky.value = skyT.texture;
        whole = true;
    }
    function drop() { footT?.dispose(); skyT?.dispose(); footT = skyT = null; }

    /** Compiles the passes off the main thread where the browser can; nothing is drawn before. */
    function link() {
        const r = rc.renderer, mine = ++linkId, stand3 = new THREE.Mesh(new THREE.BufferGeometry()), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
        ready = false;
        const gl = r?.extensions;
        if (!r?.compile || !gl || !(gl.has('EXT_color_buffer_float') || gl.has('EXT_color_buffer_half_float'))) return Promise.resolve();
        return new Promise((resolve) => {
            const poll = (asked) => {
                if (dead || mine !== linkId) { resolve(); return; }
                if (!rc.lost) {
                    if (!asked) {
                        ensure();
                        const old = r.getRenderTarget();
                        r.setRenderTarget(skyT);
                        try { for (const m of [footMat, skyMat, domeMat]) { stand3.material = m; r.compile(stand3, cam); } } catch { /* it shows at the first use */ }
                        r.setRenderTarget(old);
                        asked = true;
                    } else if ([footMat, skyMat, domeMat].every((m) => { const p = r.properties.get(m).currentProgram; return !p || p.isReady(); })) {
                        ready = whole = true;
                        rc.invalidate?.();
                        resolve();
                        return;
                    }
                }
                setTimeout(poll, 20, asked);
            };
            poll(false);
        });
    }

    function draw(m, t, x, y, w, h) {
        const r = rc.renderer, old = r.getRenderTarget(), auto = r.autoClear;
        t.scissor.set(x, y, w, h);
        r.autoClear = false;
        quad.material = m;
        r.setRenderTarget(t);
        quad.render(r);
        r.setRenderTarget(old);
        r.autoClear = auto;
    }

    /** The part of the sky map the camera looks at, with some room to turn. */
    function look(cam, out) {
        let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
        for (let i = 0; i <= 6; i++) for (let j = 0; j <= 4; j++) {
            ray.set(i / 3 - 1, j / 2 - 1, 0.5).unproject(cam).sub(cam.position).normalize();
            const x = ray.dot(E), y = ray.dot(N), z = Math.max(ray.dot(U), -0.05), k = 1 / ((1 + z) * 2 * DISC);
            x0 = Math.min(x0, 0.5 + x * k); x1 = Math.max(x1, 0.5 + x * k); y0 = Math.min(y0, 0.5 + y * k); y1 = Math.max(y1, 0.5 + y * k);
        }
        return out.set(clamp(x0 - 0.05, 0, 1), clamp(y0 - 0.05, 0, 1), clamp(x1 + 0.05, 0, 1), clamp(y1 + 0.05, 0, 1));
    }

    /** Does a direction (degrees) stand in the picture, itself or in the water, and above the skyline? */
    const eye = new THREE.Vector3();
    let reach = 0;
    function inView(alt, az) {
        const c = Math.cos(alt * Math.PI / 180), flat = c * (Math.sin(az * Math.PI / 180) * eye.x + Math.cos(az * Math.PI / 180) * eye.y);
        return flat + Math.sin(alt * Math.PI / 180) * Math.abs(eye.z) > reach && alt > horizonAltDeg(horizon, az);
    }
    function ask(s, cam) {
        askedS = s;
        asked.copy(box);
        cam.getWorldDirection(ray);
        eye.set(ray.dot(E), ray.dot(N), ray.dot(U));
        reach = Math.cos(Math.min(Math.atan(Math.tan(cam.fov * Math.PI / 360) * Math.hypot(1, cam.aspect)) + 0.08, Math.PI));
        moves = curtainsAt(snap.observer, snap.aurora, life.phase, snap.skyglow?.zenithR ?? 1, inView) > PLAIN;
    }

    function apply(s) {
        const o = s?.observer, a = s?.aurora;
        if (!o || !a || !Number.isFinite(a.kp)) return;
        snap = s;
        seen = away ? 0 : auroraSeen(s);
        if (!seen) return;
        E.fromArray(o.eastS); N.fromArray(o.northS); U.fromArray(o.upS);
        dome.matrix.copy(m4.makeBasis(E, N, U));
        dome.matrixWorldNeedsUpdate = true;
        const local = (v, out) => out.set(ray.fromArray(v).dot(E), ray.dot(N), ray.dot(U));
        local(a.poleS, aur.uAurPole.value);
        local(a.noonS, aur.uAurNoon.value);
        local(s.sunDirS, footU.uSunL.value);
        aur.uAurOval.value.set(a.ovals);
        const g = GROUND[a.activity] ?? GROUND.typical;
        if (g !== G) { G = g; whole = true; }
        stand(o, a, here);
        footU.uHere.value.set(here.turn, here.kmPerTurn, G.wild, 0);
        skyU.uTilt.value.set(here.east, here.north);
        skyU.uLook.value.set(G.wild, G.storm, 1.1 * G.kr, twilightR(o.sunAltDeg));
        skyU.uShow.value.y = eveningDark(o.sunAltDeg);
        const across = 1.7725 * here.wideDeg * 111.2;
        skyU.uWide.value.set(0.045 * across, 0.065 * across, 0.085 * across, 4 * 2 * DISC / 2 / cfg.sky);
        applySkyglow(sg, s);
        fresh = true;
    }

    /** The light on the land: slowly, and only when it is worth a word (all that is lit is gone over again for it). */
    function shine(s, dt) {
        const on = dome.visible;
        if (on && s - landS > 1) {
            landS = s;
            landLight(snap.observer, snap.aurora, reducedMotion ? STILL : life.phase, snap.skyglow?.zenithR ?? 1, aim);
        } else if (!on) aim[0] = aim[1] = aim[2] = 0;
        now.lerp(ray.fromArray(aim), !on || told.y === 0 ? 1 : 1 - Math.exp(-dt / LAND_S));
        if (Math.abs(now.y - told.y) > LAND_STEP * (told.y + 0.02) || (now.y === 0) !== (told.y === 0)) light.copy(told.copy(now)).multiplyScalar(tier === 'low' ? 0.5 : 1);      // (low has no light probes that would share it with the night's own)
    }

    function update(fi) {
        // (Between two frames may lie a rest.)
        const s = Number.isFinite(fi?.timeS) ? fi.timeS : 0, dt = clamp(s - lastS, 0, REST_S + 1);
        lastS = s;
        blend = clamp(Number.isFinite(fi?.skyBlend) ? fi.skyBlend : 0, 0, 1);
        const on = ready && !rc.lost && layerOn && !away && !shut && seen !== 0 && blend > 0.3;
        // (Its mirror image goes and comes with it, and that is drawn before this: with the next frame.)
        if (dome.visible !== on) { dome.visible = on; serial++; askedS = -1e9; rc.invalidate?.(); }
        if (!on) { shine(s, dt); drawnS = -1e9; rise = 0; return; }
        const by = life.step(fi.tMs, dt, fi.simRate ?? 0);
        if (Number.isNaN(by)) whole = true; else run += by * G.run;
        if (rise < 1) {
            // (Its coming out needs frames, also where nothing else moves.)
            rise = Math.min(1, rise + (reducedMotion ? 1 : Math.min(dt, 0.1) / 2.5));
            if (rise < 1) rc.invalidate?.(); else serial++;
        }
        const cam = fi.camera || rc.camera;
        look(cam, box);
        const turned = Math.abs(box.x - asked.x) + Math.abs(box.y - asked.y) + Math.abs(box.z - asked.z) + Math.abs(box.w - asked.w) > 0.02;
        if (!reducedMotion && s - askedS > (turned ? 0.25 : 1)) ask(s, cam);
        nextS = moves ? 0 : turned && askedS < s ? askedS + 0.25 : s + REST_S;
        const more = box.x < had.x || box.y < had.y || box.z > had.z || box.w > had.w;
        if (whole || more || (fresh && reducedMotion) || (!reducedMotion && s - drawnS >= (moves || Math.abs(fi.simRate ?? 0) > 1 ? cfg.every : REST_S) - 0.004)) {
            ensure();
            drawnS = s;
            aur.uAur.value.set(cfg.fine, reducedMotion ? STILL : life.phase, 1, G.storm);
            footU.uHere.value.w = reducedMotion ? 0 : life.s % 4096;
            skyU.uRun.value.set(here.turn * here.kmPerTurn, run % 17612.8, run * 0.55 % 6963.2, 0);
            draw(footMat, footT, 0, 0, cfg.foot * 2, cfg.foot);
            const n = cfg.sky;
            if (whole || reducedMotion) { draw(skyMat, skyT, 0, 0, n, n); had.set(0, 0, 1, 1); } else {
                const x = Math.floor(box.x * n), y = Math.floor(box.y * n);
                draw(skyMat, skyT, x, y, Math.ceil(box.z * n) - x, Math.ceil(box.w * n) - y);
                had.copy(box);
                const h = Math.ceil(n / STRIPS);
                draw(skyMat, skyT, 0, strip * h, n, Math.min(h, n - strip * h));
                strip = (strip + 1) % STRIPS;
            }
            whole = fresh = false;
            if (s - probeS > 1.5) { probeS = s; serial++; }
        }
        domeU.uGain.value = rise * blend * skyViewExposure(snap.observer.sunAltDeg, blend);
        domeMat.depthTest = !!rc.covered;
        shine(s, dt);
    }

    const offLost = rc?.onContextLost?.(() => drop()), offRestored = rc?.onContextRestored?.(() => { link(); });
    return {
        object3d: dome, apply, update, link, light,
        /** True while curtains stand in the picture and may move, else now and then: the loop keeps drawing (app/loop.js `alive`). */
        get alive() { return dome.visible && !reducedMotion && performance.now() / 1000 >= nextS; },
        /** Changes as the sky it draws does, for the light probe (render/ground.js); slowly. */
        get serial() { return serial; },
        setLayers(l) { if (l && 'atmosphere' in l) { layerOn = !!l.atmosphere; rc.invalidate?.(); } },
        /** A closed deck lies under all of it: nothing is worked out above one. */
        setWeather(w) { shut = !!w && closed(w, w.low ?? 0, w.mid ?? 0) > 0.985; },
        setHost(id) { away = id !== 'earth'; if (away) seen = 0; },
        setQuality(c) {
            const t = TIERS[c?.name] ? c.name : 'medium';
            if (t === tier) return;
            const was = cfg;
            tier = t;
            cfg = TIERS[t];
            skyU.uWide.value.w = 4 * 2 * DISC / 2 / cfg.sky;
            if (was.steps !== cfg.steps) {
                skyMat.defines = { STEPS: cfg.steps, SHEETS: cfg.sheets, PARTS: cfg.sheets > 2 ? 3 : 2 };
                skyMat.needsUpdate = true;
                link();
            }
        },
        dispose() {
            dead = true;
            offLost?.(); offRestored?.();
            drop();
            dome.geometry.dispose();
            for (const m of [footMat, skyMat, domeMat]) m.dispose();
            dome.removeFromParent();
        },
    };
}
