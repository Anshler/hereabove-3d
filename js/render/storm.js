/**
 * Lightning in the sky view, loaded with the first thunderstorm (WMO codes 95 to 99): when, where and how it flickers says
 * core/storm.js. Most flashes stay in the cloud, which they light from within; some send a bolt from its base to the ground.
 *
 * A flash is over in half a second and flickers, so it must stay out of the picture's running mean. By then the mean waits, and
 * the scene's frames are drawn as the flash at its brightest lights them, into a picture of their own (supersample.js `aside`);
 * how much of that one shows is mixed anew in every frame of the rain (rainfall.js RainPass). Where nothing is averaged (the low
 * tier, a camera on the move or just come to rest: context.js) the scene itself is drawn with the light of the moment. Either way
 * the flash's light is there only while a frame is drawn, begin() … end(), and nothing else ever sees it.
 *
 * Between two flashes it asks for no frames (`stirs`): a dry storm over a still picture lets it rest.
 *
 * With hail (96 and 99) there are white grains among the rain for some minutes while the storm is nearest.
 *
 * What it lights: the cloud and its haze (weather.glsl.js), the sky as mist, windows and water see it (ground.glsl.js skyAt) and all
 * land (scenery.glsl.js indirect) through uFlash; a bolt near by is for that frame the key light, with shadows (scenery.js strike).
 * @module render/storm
 */
import * as THREE from 'three';
import { ramp } from '../core/weather-taste.js';
import { createStormPlan, createFlash, flashIn, levelAt, strokeAt, aim, isStorm, hasHail, hailAt, SLOT_S } from '../core/storm.js';
import { BOLT_VERT, BOLT_FRAG, HAIL_VERT, HAIL_FRAG } from './shaders/storm.glsl.js';

/** Pieces of the channel, of each branch, and how many branches at most. */
const MAIN = 128, TWIG = 32, TWIGS = 8, PIECES = MAIN + TWIG * TWIGS, FLOATS = 9;
/** Grains of hail (none where they would have to be drawn into the scene itself). */
const GRAINS = 3600;
/** So many frames make the picture of a stroke. */
const SHOTS = 3;
/** From the beginning of one flash to the next at least (s), whatever storm or hour either belongs to: a plan keeps to three a second by itself, a leap from one to another does not. */
const PAUSE_S = 1.9;
/** Fainter than this a flash is over. */
const GONE = 0.004;
/** The glow in the cloud at its brightest, and a near bolt's light on what faces it, both as the picture shows them (1 is white). */
export const GLOW = 0.46, KEY = 0.42;
/** Lightning is cold: the cloud glows blue-violet. */
const COLD = [0.67, 0.79, 1.18];

/** Numbers of its own for every flash (0…1). */
const dice = (seed) => { let s = (seed * 7919 + 13) % 2147483647 || 1; return () => (s = s * 16807 % 2147483647) / 2147483647; };

const pts = new Float64Array((MAIN + 1) * 3);
/**
 * A crooked way from a to b in n pieces (a power of two) into pts: every half of it, and every half of that, strays from the
 * straight line by the same share of its length.
 */
export function crooked(n, a, b, stray, r) {
    for (let c = 0; c < 3; c++) { pts[c] = a[c]; pts[n * 3 + c] = b[c]; }
    for (let h = n; h > 1; h >>= 1) {
        for (let i = 0; i < n; i += h) {
            const p = i * 3, q = (i + h) * 3, m = (i + h / 2) * 3, l = Math.hypot(pts[q] - pts[p], pts[q + 1] - pts[p + 1], pts[q + 2] - pts[p + 2]) * stray;
            for (let c = 0; c < 3; c++) pts[m + c] = (pts[p + c] + pts[q + c]) / 2 + (r() + r() - 1) * l * (c === 2 ? 0.5 : 1);
        }
    }
    return pts;
}

/**
 * The bolt of a flash into `out`: FLOATS numbers a piece (from, width there, to, width there, 1 for a branch), metres about the viewer.
 * @param {Float32Array} out @param {{x:number, y:number, seed:number}} f @param {number} baseM the cloud's base
 * @returns {number} pieces
 */
export function growBolt(out, f, baseM) {
    const r = dice(f.seed), top = baseM + 330, lean = 0.32 * baseM;
    let n = 0;
    const put = (count, w0, w1, twig) => {
        for (let i = 0; i < count; i++, n++) {
            const e = n * FLOATS, at = (k) => w0 + (w1 - w0) * k / count;
            for (let c = 0; c < 3; c++) { out[e + c] = pts[i * 3 + c]; out[e + 4 + c] = pts[i * 3 + 3 + c]; }
            out[e + 3] = at(i); out[e + 7] = at(i + 1); out[e + 8] = twig;
        }
    };
    const foot = [f.x * 1000, f.y * 1000, -40], head = [foot[0] + (r() + r() - 1) * lean, foot[1] + (r() + r() - 1) * lean, top];
    crooked(MAIN, head, foot, 0.21, r);
    put(MAIN, 1, 1, 0);
    // Branches leave it on the way down, more and longer ones above, and end in the air.
    const many = 3 + Math.floor(r() * (TWIGS - 4)), side = r() * 6.2831853;
    for (let k = 0; k < TWIGS; k++) {
        const own = k < many, i = own ? Math.floor(MAIN * (0.30 + 0.48 * r())) : MAIN + (k % many) * TWIG + 6 + Math.floor(r() * 14), e = i * FLOATS;
        const from = [out[e], out[e + 1], out[e + 2]], l = (own ? 0.18 + 0.42 * r() : 0.10 + 0.12 * r()) * Math.max(from[2], 80), a = side + (r() - 0.5) * 4.2, out1 = 0.45 + 0.55 * r();
        crooked(TWIG, from, [from[0] + Math.sin(a) * l * out1, from[1] + Math.cos(a) * l * out1, Math.max(from[2] - l * (0.55 + 0.5 * r()), 5)], 0.24, r);
        put(TWIG, own ? 0.55 : 0.36, 0.12, 1);
    }
    return n;
}

/**
 * @param {object} rc RenderContext
 * @param {{group:THREE.Group, quad:THREE.BufferGeometry, seeds:THREE.InstancedBufferAttribute, clouds:Record<string, {value:any}>, rain:object, heaps:{base:number}, onFlash?:((f:object) => void)|null,
 *   lively?:(() => boolean)|null}} deps group: the weather's, in local axes; clouds: its uniforms (uFlash, uFlashL); onFlash hears each one as it strikes
 */
export function createStorm(rc, { group, quad, seeds, clouds, rain, heaps, onFlash = null, lively = null }) {
    const V3 = () => ({ value: new THREE.Vector3() }), V4 = () => ({ value: new THREE.Vector4() });
    const u = { uRes: rain.res, uEyeM: { value: 1.7 }, uBolt: V4(), uAir: { value: new THREE.Vector2() } };
    const h = { uRes: rain.res, uTime: { value: 0 }, uHail: V4(), uMap: { value: null }, uBare: { value: null }, uMapM: V3(), uEye: V4(), uHailCol: V3(), tDepth: rain.depth };
    /** Quads in the picture's plane, `count` of them. */
    const part = (name, count, attributes, more) => {
        const g = new THREE.InstancedBufferGeometry(), m = new THREE.Mesh(g, new THREE.ShaderMaterial({ name, side: THREE.DoubleSide, transparent: true, depthWrite: false, depthTest: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, ...more }));
        g.setAttribute('position', quad.getAttribute('position'));
        g.setIndex(quad.getIndex());
        for (const k in attributes) g.setAttribute(k, attributes[k]);
        g.instanceCount = count;
        m.name = name; m.frustumCulled = m.matrixAutoUpdate = false;
        return m;
    };
    const pieces = new Float32Array(PIECES * FLOATS), buffer = new THREE.InstancedInterleavedBuffer(pieces, FLOATS), at = (n, from) => new THREE.InterleavedBufferAttribute(buffer, n, from);
    // (At first one piece without a length: a driver finishes a program at its first draw.)
    const bolt = part('storm.bolt', 1, { iFrom: at(4, 0), iTo: at(4, 4), iTwig: at(1, 8) }, { uniforms: u, vertexShader: BOLT_VERT, fragmentShader: BOLT_FRAG, blendEquation: THREE.MaxEquation, blendDst: THREE.OneFactor });
    const hail = part('storm.hail', GRAINS, { iSeed: seeds }, { uniforms: h, defines: { OVER: '' }, vertexShader: HAIL_VERT, fragmentShader: HAIL_FRAG, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
    bolt.renderOrder = -51;
    hail.visible = false;
    group.add(bolt);
    rain.pass.add(hail);

    // s: the storm's own time; asked: somebody wanted it, made: … and it has yet to come before him, for which it has waited so long;
    // due: strikes with the next frame; level: how bright it is; beside: the flash is a picture of its own beside the mean, not in the scene; shots: frames that made it; held: a mean waits for its end.
    let plan = null, made = false, asked = false, waited = 0, on = false, now = 0, lastS = NaN, s = 0, lastMs = NaN, slot = NaN, coming = null, told = false, due = null, flash = null, began = -9, level = 0, stroke = -1, shots = 0, beside = false, held = false;
    let sample = null, glow = 0, strong = 0, wide = 8, lat = NaN, lon = NaN;
    const spare = [createFlash(), createFlash()], dir = new THREE.Vector3(0, 0, 1), col = new THREE.Vector3(), light = new THREE.Vector3(), kept = new THREE.Vector3(), back = new THREE.Matrix4();
    /** What one unit of light in the shaders is in the picture. */
    const shown = () => Math.max(rc.mood?.k > 0.02 ? rc.mood.display.value : clouds.uDisplay.value, 0.02);

    /** The way to a flash: into the cloud, or to where a bolt leaves it. */
    const toward = (f) => dir.set(f.x * 1000, f.y * 1000, f.bolt ? heaps.base * 1250 : 1500 + (f.seed % 1300)).normalize();
    /** The next flash of the plan. */
    function look() {
        const k = Math.floor(s / SLOT_S);
        if (coming && coming.at < s - 1) coming = null;                // (nobody was there to see it)
        if (!coming) {
            do {
                slot = slot >= k ? slot + 1 : k;
                coming = flashIn(plan, slot, spare[0] === flash ? spare[1] : spare[0]);
                if (coming && coming.at < s) coming = null;
            } while (!coming && slot < k + 99);
            told = false;
        }
        if (told || !coming?.bolt || coming.at > s + SLOT_S || !(rc.mood?.k > 0.5)) return;
        told = true;
        rc.mood.expect?.(toward(coming));
    }
    /** The flash is over, or its storm is. */
    function out() {
        flash = due = null;
        level = 0;
        if (held) rc.invalidate?.();                         // (a mean from the first frame on)
        held = false;
    }

    /** It strikes: its place, its channel, how bright the cloud and the land may grow. */
    function strike() {
        const f = flash = due;
        due = coming = null;
        began = now; stroke = -1; shots = 0;
        toward(f);
        glow = GLOW * (0.40 + 0.60 * ramp(9.5, 1.5, f.km));
        strong = f.bolt ? KEY * ramp(6.5, 1.3, f.km) : 0;
        wide = 1 / Math.max(1 - Math.cos(Math.atan((f.bolt ? 1.5 : 2.3) / f.km)), 0.01);      // (half the breadth of cloud that glows, km)
        col.fromArray(COLD).multiplyScalar(glow);
        if (f.bolt) { bolt.geometry.instanceCount = growBolt(pieces, f, heaps.base * 1000); buffer.needsUpdate = true; }
        rain.still(1);
        onFlash?.(f);
    }

    const storm = {
        /** How much of the flash's own picture shows now, 0…1 (rainfall.js); 0 where it is in the scene itself. */
        k: 0,
        /** The weight of this frame in that picture: 1 a new stroke, less for those that refine it; 0: no flash in this frame. */
        aside: 0,
        /** A thunderstorm is there, and may flash. */
        get on() { return on; },
        get flash() { return flash; },
        /** Does a flash light this frame or the next? */
        get burns() { return !!due || (!!flash && level > GONE); },
        /** … and is it a bolt near enough to throw shadows: the atlas is its own then (render/scenery.js). */
        get throws() { return !!due?.bolt || (strong > 0 && !!flash && level > GONE); },
        /** Does it need frames: something of it moves, or is about to? */
        get stirs() { return on && (!!flash || !!due || made || hail.visible || (!!coming && performance.now() / 1000 - lastS > coming.at - s - 0.3)); },
        /** Light for the drops, and how far they hang still in it (0…1). */
        drops: light, freeze: 0,
        /**
         * With every frame of the scene (weather.js).
         * @param {object|null} w the weather, null for none to be seen @param {{lat:number, lon:number}} o the place @param {object} fi FrameInfo
         */
        update(w, o, fi) {
            const was = on, m = rc.mood;
            on = !!w && isStorm(w.code) && Math.abs(fi.simRate ?? 0) <= 1 && lively?.() !== false;
            // (The sample's object stays the same while what is in it changes: what it said is kept, not itself.)
            const wish = w?.kind === 'imagined';
            if (on && !(was && lat === o.lat && lon === o.lon && wish === asked && Math.abs(fi.tMs - lastMs) < 60e3)) {
                // Another storm, or another hour of it: its seconds are the simulated ones, and then run on by themselves, also while the clock stands.
                slot = NaN; coming = null; waited = 0;
                out();
                lat = o.lat; lon = o.lon; s = fi.tMs / 1000;
                plan = createStormPlan(lat, lon, w.windDeg);
                made = asked = wish;
            }
            sample = w;
            lastMs = fi.tMs;
            if (!on) { if (was) out(); storm.k = storm.freeze = 0; hail.visible = bolt.material.visible = false; return; }
            // One that somebody asked to see stands where he looks once the place is there (or is not going to be).
            if (made && (m?.k > 0.5 || waited > 4)) {
                fi.camera.getWorldDirection(kept).applyMatrix4(back.copy(bolt.matrix).invert());
                aim(plan, s, Math.atan2(kept.x, kept.y) * 57.29578);
                made = false; slot = NaN; coming = null;
            }
            u.uEyeM.value = m?.eyeM ?? 1.7;
            const much = hasHail(w.code) && rain.pass.enabled ? hailAt(plan, s) : 0, there = m?.k > 0.5 && !!m.ground.value, a = (w.windDeg ?? 0) * Math.PI / 180;
            hail.visible = much > 0;
            h.uHail.value.set(much, -Math.sin(a) * w.windMs, -Math.cos(a) * w.windMs, u.uEyeM.value < 13 ? 1 : 0);
            h.uMap.value = there ? m.ground.value : null;
            h.uBare.value = there ? m.fog.bare.value : null;
            if (m?.eye) h.uEye.value.copy(m.eye);
            h.uMapM.value.set(there ? m.map.value.x : 0, there ? m.eye.z : u.uEyeM.value, there ? m.night.value : 0);
            // Before the land: what stands nearer hides it by its depth, the hills behind it do not.
            bolt.material.depthTest = !!rc.covered;
            bolt.renderOrder = rc.covered ? -46.7 : -51;
            rc.renderer.getDrawingBufferSize(u.uRes.value);
        },
        /** Time goes on (s): with every frame of the scene and every frame of the rain. */
        step(timeS) {
            const dt = Math.min(Math.max(timeS - lastS, 0), 60) || 0;      // (long, where the picture rested meanwhile)
            lastS = now = timeS;
            if (!on) return;
            s += dt;
            if (made) waited += Math.min(dt, 0.25);
            if (flash && now - began > flash.ends) out();
            if (!flash && !due) { look(); if (coming && coming.at <= s) { if (now - began > PAUSE_S) due = coming; coming = null; } }
            const t = now - began, l = level = flash ? levelAt(flash, t) : 0;
            storm.k = beside ? l : 0;
            storm.freeze = flash ? ramp(0.075, 0.045, t - flash.t[strokeAt(flash, t)]) : 0;
            light.copy(col).multiplyScalar(l * 0.8);
            h.uTime.value = s % 1000;
            if (hail.visible && rc.mood) h.uHailCol.value.copy(rc.mood.miss.value).multiplyScalar(1.15 * rc.mood.display.value).addScalar(0.004).add(light);
        },
        /**
         * The scene is about to be drawn (render/context.js). @param {boolean} mean this frame would go into the running mean
         * @param {boolean} [waits] it does not, because a mean would have to begin with it: that one waits until the flash is over
         * @returns {number} how much of the flash's light is in it; 0: this stroke has its picture, there is no need for another
         */
        begin(mean, waits = false) {
            if (due) strike();
            const t = now - began, l = level = flash ? levelAt(flash, t) : 0;
            storm.aside = storm.k = 0;
            if (!(l > GONE)) { beside = false; return 1; }
            held ||= waits;
            const i = strokeAt(flash, t);
            if (i !== stroke) { stroke = i; shots = 0; }
            beside = mean &&= rain.pass.enabled;
            if (!mean) shots = 0;
            else { storm.k = l; if (shots >= SHOTS) return 0; storm.aside = 1 / ++shots; }
            const a = mean ? 1 : l, show = shown(), F = clouds.uFlash.value;
            F.set(col.x, col.y, col.z, 0).multiplyScalar(a / show).setW(wide);
            clouds.uFlashL.value.copy(dir);
            u.uBolt.value.set(a, stroke > 0 ? 0.22 : 1, heaps.base * 1000, 3.4);
            u.uAir.value.set(2.6 / Math.max(sample.visM ?? 24000, 1500), ramp(1.2, 4, flash.km) * ramp(0, 3, sample.rainMmH ?? 0));
            bolt.material.visible = flash.bolt;
            // (The sheets of rain far off take it like the cloud.)
            kept.copy(rain.col);
            rain.col.addScaledVector(col, a * 0.30);
            light.copy(col).multiplyScalar(l * 0.8);
            rc.mood?.strike?.(F, dir, strong * a / show);
            return a;
        },
        /** … and has been. */
        end() {
            const F = clouds.uFlash.value;
            if (F.x === 0) return;
            rain.col.copy(kept);
            F.set(0, 0, 0, 1);
            bolt.material.visible = false;
            rc.mood?.calm?.();
        },
        /** Strikes now with this flash (for tests and pictures). */
        fire(f) { if (f.bolt) rc.mood?.expect?.(toward(f)); due = f; },
        setAxes(m) { for (const o of [bolt, hail]) { o.matrix.copy(m); o.matrixWorldNeedsUpdate = true; } },
        dispose() { group.remove(bolt); for (const o of [bolt, hail]) { o.geometry.dispose(); o.material.dispose(); } },
    };
    return storm;
}
