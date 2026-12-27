/**
 * Steps from place to place in the sky view: what one sees of them. Who may step where, how long the light runs and what the rest of the app hears of it says app/step.js, by the
 * object this module fills in (`ground.steps`, render/ground.js; its parts are named there).
 *
 *  - Rings of light lie on the ground: at one's feet, under the mouse, where one goes, where one tapped. They are a part of the final pass and only of the few pixels
 *    they touch (`over`, postfx.js), worked out from the picture's depth; so a picture at rest stays at rest under a ring that moves, and nothing is drawn where none is shown.
 *  - While the light runs round the ring the place about the spot is built in the worker and made ready beside the drawing (render/scenery.js ask, work).
 *  - The eye goes there through the place it is in: along the ground, as high above it as it was, round what stands in its way.
 *  - The new place takes the old one's in one frame, and the last picture of the old one goes out over it (`fade`), turned with the look: on the way, while all streams past, if it is whole
 *    by then, and one arrives in it; else when one stands there. If it is late one stands in the old place, on the new spot, and may step on; it comes when it comes.
 * @module render/steps
 */
import * as THREE from 'three';
import { canStep, createHit, groundAt, hitGround, isOpen, latLonToOffset, leaveRoom, offsetToLatLon, standNear } from '../geo/stepping.js';
import { RINGS, STEP_CHUNK, FADE_VERT, FADE_FRAG, RING_FRAG, ringVert } from './shaders/step.glsl.js';
import { PROJECT_CHUNK } from './shaders/scenery.glsl.js';

const DEG = Math.PI / 180;
/** Clicked beside open ground one goes to the nearest of it, this near (m). Higher up a wall than this nobody meant the ground. */
const BESIDE = 2, FOOT = 1.2;
/** The last picture goes out over the new place in so many ms; without motion a step is nothing else. */
const FADE_MS = 380, STILL_FADE_MS = 480;
/** On the way the places change over between these shares of its time, where one goes fastest: nothing grows or turns up before somebody who stands still. That dissolve is a short one. */
const CHANGE_FROM = 0.22, CHANGE_TO = 0.70, PASSING_FADE_MS = 170;
/** Nobody has drawn a way for so long (ms) after its end (the street is out of the picture): then it is over. */
const UNSEEN_MS = 500;
/** So long (ms) one waits on the new spot for its place; then one may go on, and it comes when it comes. */
const LATE_MS = 4000;
/** The picture is open so long (s) while the eye goes fast, and how much wider it sees in the middle of the way. */
const SHUTTER_S = 1 / 64, WIDER = 0.055;
/** How much light the rings have: at one's feet, under the mouse, where one goes. */
const FEET = 0.42, HOVER = 0.78, GOING = 1;
/** Work for the next place in one tick (ms on this side): a view at rest has more room than one on its way. */
const WORK_REST = 5, WORK_MOVING = 1.5;

/** A ring's radius (m) so far off: larger with distance, or it would be a hair's breadth on the ground. The one at one's feet is wide enough to be seen as a ring by whoever looks down as far as he can. */
export const ringR = (dist) => 0.42 + 0.026 * dist;
const FEET_M = 0.8;
/** A ring is this high in the picture (px) at least: seen from too flat it is tilted toward the eye, standing on its near edge, for it would be a line there, over whatever lies in that plane. */
const LEAST_PX = 9;
/**
 * Tilts a ring that is seen too flat: `n`, the ground's normal, and `d`, the way from the eye to it along that ground (unit vectors), are turned in place.
 * @param {{x:number, y:number, z:number}} n @param {{x:number, y:number, z:number}} d
 * @param {number} down the sine of the look's angle with the ground @param {number} dist how far off it is (m) @param {number} R its radius (m) @param {number} focal pixels to a radian
 * @returns {number} the tilt's sine, 0 for none
 */
export function tilted(n, d, down, dist, R, focal) {
    const least = Math.min(0.5, LEAST_PX * dist / (2 * R * focal));
    if (down >= least) return 0;
    const a = Math.asin(least) - Math.asin(Math.max(-1, down)), c = Math.cos(a), s = Math.sin(a), { x, y, z } = n;
    n.x = x * c - d.x * s; n.y = y * c - d.y * s; n.z = z * c - d.z * s;
    d.x = d.x * c + x * s; d.y = d.y * c + y * s; d.z = d.z * c + z * s;
    return s;
}
/** The way there: off gently, soonest at its fastest after a third of it, and a long soft arrival. */
export const goesAt = (t) => { const x = Math.min(Math.max(t, 0), 1); return x * x * (6 - 8 * x + 3 * x * x); };
/** … how fast that is, its mean being 1. */
export const paceAt = (t) => (t <= 0 || t >= 1 ? 0 : 12 * t * (1 - t) * (1 - t));

/**
 * The way from one spot to another over the ground (local metres), as `n` + 1 points [e, n]: straight, but round what stands in it. (What was seen over it has no wall in it: canStep.)
 * @param {object} open site.open
 */
export function wayTo(open, e0, n0, e1, n1, n = 32) {
    const l = Math.hypot(e1 - e0, n1 - n0) || 1, x = (n1 - n0) / l, y = -(e1 - e0) / l, off = new Float64Array(n + 1), out = new Float64Array(2 * (n + 1));
    const at = (i, s, k) => (k ? n0 + (n1 - n0) * i / n + y * s : e0 + (e1 - e0) * i / n + x * s);
    for (let i = 1; i < n; i++) {
        if (isOpen(open, at(i, 0, 0), at(i, 0, 1))) continue;
        for (let s = 0.4; s <= 2; s += 0.4) for (const side of off[i - 1] < 0 ? [-1, 1] : [1, -1]) if (!off[i] && isOpen(open, at(i, s * side, 0), at(i, s * side, 1))) off[i] = s * side;
    }
    // (A detour is a bow, not a corner: as wide before and after what stands there as beside it, and then smoothed.)
    const wide = Math.max(1, Math.round(1.8 * n / l)), about = (i, visit) => { for (let j = Math.max(0, i - wide); j <= Math.min(n, i + wide); j++) visit(j); };
    for (let r = 0; r < 4; r++) {
        const was = off.slice();
        for (let i = 1; i < n; i++) { let s = 0, w = 0, most = 0; about(i, (j) => { s += was[j]; w++; if (Math.abs(was[j]) > Math.abs(most)) most = was[j]; }); off[i] = r ? s / w : most; }
    }
    for (let i = 0; i <= n; i++) { out[2 * i] = at(i, off[i], 0); out[2 * i + 1] = at(i, off[i], 1); }
    return out;
}

/**
 * @param {object} rc RenderContext
 * @param {{walk:object, reducedMotion?:boolean, steps:object, group:THREE.Object3D, raf?:(f:(t:number) => void) => number}} o `walk`: render/scenery.js's; `steps`: the object that is filled in; `group`: where the
 *   low tier's rings hang
 */
export function createSteps(rc, { walk, reducedMotion = false, steps, group, raf = (f) => requestAnimationFrame(f) }) {
    const { eye, axes } = walk, V3 = () => new THREE.Vector3(), V4 = () => new THREE.Vector4(), clamp = (v, a, b) => Math.min(b, Math.max(a, v));
    /** At one's feet · under the mouse, or where one goes · a tap's. a, to: how much light it has and will have; k: how far it has run round (below 0: it does not); breath: 0…1 as it closes. */
    const rings = Array.from({ length: RINGS }, () => ({ e: 0, n: 0, z: 0, nx: 0, ny: 0, nz: 1, size: 1, a: 0, to: 0, k: -1, breath: 0, dull: 0, age: 0, full: 1 })), [feet, goal, tap] = rings;
    let busy = 'idle', lastMs = 0, ticking = false, frames = -1, primed = false;

    // ---- where one looks -----------------------------------------------------------------------

    const dir = V3(), ray = new Float64Array(3), from = new Float64Array(3), hit = createHit(), near = createHit();
    /** What the look meets, and whether one can go there. (Looking as one does, a wall is not to fill the picture: leaveRoom.) */
    function judge(open, out) {
        from[0] = eye.x; from[1] = eye.y; from[2] = eye.z;
        out.open = false; out.wall = false; out.dist = Infinity;
        if (!hitGround(open, from, ray, hit)) return null;
        out.e = hit.e; out.n = hit.n; out.z = hit.z; out.dist = hit.dist; out.wall = hit.wall;
        out.nx = hit.wall ? 0 : hit.nx; out.ny = hit.wall ? 0 : hit.ny; out.nz = hit.wall ? 1 : hit.nz;
        if (canStep(open, from, hit)) out.open = true;
        else if (hit.wall && hit.z - groundAt(open, hit.e, hit.n) > FOOT) return out;
        // (Beside a wall, on a hedge, in a puddle's edge: the nearest spot one can stand on.)
        else if (standNear(open, hit.e, hit.n, BESIDE, near) && canStep(open, from, near)) { out.e = near.e; out.n = near.n; out.z = near.z; out.open = true; out.wall = false; slopeAt(open, out); }
        if (out.open) { rc.camera.getWorldDirection(Q); roomy(open, Q.dot(axes.uEast.value), Q.dot(axes.uNorth.value), out); }
        return out;
    }
    /** … with some room before it, seen along (x, y). */
    function roomy(open, x, y, out) {
        const l = Math.hypot(x, y);
        if (!leaveRoom(open, from, x / l, y / l, out)) return;
        out.dist = Math.hypot(out.e - from[0], out.n - from[1], out.z - from[2]);
        slopeAt(open, out);
    }
    /** The ground's normal there. */
    function slopeAt(open, r) {
        const s = 0.9, x = (groundAt(open, r.e + s, r.n) - groundAt(open, r.e - s, r.n)) / (2 * s), y = (groundAt(open, r.e, r.n + s) - groundAt(open, r.e, r.n - s)) / (2 * s), l = Math.hypot(x, y, 1);
        r.nx = -x / l; r.ny = -y / l; r.nz = 1 / l;
    }

    // ---- the rings as the final pass draws them --------------------------------------------------

    const E = V3(), N = V3(), U = V3(), Q = V3(), going = V3(), rects = Array.from({ length: RINGS }, () => new Float64Array(4));
    /** view = along the local axes */
    const seen = (out, x, y, z) => out.set(E.x * x + N.x * y + U.x * z, E.y * x + N.y * y + U.y * z, E.z * x + N.z * y + U.z * z);
    function look(camera) {
        E.copy(axes.uEast.value).transformDirection(camera.matrixWorldInverse);
        N.copy(axes.uNorth.value).transformDirection(camera.matrixWorldInverse);
        U.copy(axes.uUp.value).transformDirection(camera.matrixWorldInverse);
    }
    /** How far a ring is off, and the way from the eye to it along its ground (local, into dir). */
    function away(r, camera) {
        const x = r.e - eye.x, y = r.n - eye.y, flat = Math.hypot(x, y);
        if (flat > 0.3) dir.set(x / flat, y / flat, 0);
        else { camera.getWorldDirection(Q); dir.set(Q.dot(axes.uEast.value), Q.dot(axes.uNorth.value), 0); if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0); dir.normalize(); }
        const d = dir.x * r.nx + dir.y * r.ny;
        dir.set(dir.x - d * r.nx, dir.y - d * r.ny, -d * r.nz).normalize();
        return Math.hypot(flat, r.z - eye.z);
    }
    const sizeOf = (r, dist) => Math.max(ringR(dist), r === feet ? FEET_M : 0) * r.size;
    /** A ring as it is drawn from here, in local axes: its middle (as seen from the eye), its normal, the way to it along it (dir), how far off and how large, whether it leans (0…1). */
    const lies = { at: V3(), n: V3(), dist: 0, R: 0, leans: 0 };
    function lay(r, camera) {
        const { at, n } = lies, dist = lies.dist = away(r, camera), R = lies.R = sizeOf(r, dist);
        at.set(r.e - eye.x, r.n - eye.y, r.z - eye.z);
        n.set(r.nx, r.ny, r.nz);
        Q.copy(dir);
        const up = tilted(n, dir, -at.dot(n) / dist, dist, R, camera.projectionMatrix.elements[5] * (rc.size?.h ?? 720) / 2);
        if (up) at.addScaledVector(dir, R).addScaledVector(Q, -R);
        lies.leans = Math.min(1, 20 * up);
        return lies;
    }
    /** Through mist a ring is seen fainter, but it is seen. */
    const through = (dist) => 0.4 + 0.6 * Math.exp(-1.2 * (rc.mood?.mist.x ?? 0) * dist);

    /** The part of the picture a ring's light can fall on (R: how wide that goes), in CSS px from below; false: none of it. */
    function rectOf(out, C, Nv, Yv, R, P, x0, y0, w, h) {
        let l = 9, r = -9, b = 9, t = -9;
        Q.crossVectors(Yv, Nv);
        for (let i = 0; i < 12; i++) {
            const a = i * Math.PI / 6, c = R * Math.cos(a), s = R * Math.sin(a), z = C.z + Yv.z * c + Q.z * s;
            if (z > -0.12) { l = b = -1; r = t = 1; break; }
            const x = (C.x + Yv.x * c + Q.x * s) * P[0] / -z - x0, y = (C.y + Yv.y * c + Q.y * s) * P[5] / -z - y0;
            l = Math.min(l, x); r = Math.max(r, x); b = Math.min(b, y); t = Math.max(t, y);
        }
        // (Far off it is only a line, and has its breadth in pixels.)
        const px = Math.floor((clamp(l, -1, 1) + 1) / 2 * w) - 4, qx = Math.ceil((clamp(r, -1, 1) + 1) / 2 * w) + 4, py = Math.floor((clamp(b, -1, 1) + 1) / 2 * h) - 4, qy = Math.ceil((clamp(t, -1, 1) + 1) / 2 * h) + 4;
        if (r < -1 || l > 1 || t < -1 || b > 1) return false;
        out[0] = Math.max(px, 0); out[1] = Math.max(py, 0); out[2] = Math.min(qx, w) - out[0]; out[3] = Math.min(qy, h) - out[1];
        return out[2] > 0 && out[3] > 0;
    }

    /** What the render context asks, with every picture it finishes (rc.setOver). */
    const over = {
        /** The eye goes through the place: no picture is like the last one, none goes into a mean. */
        moves: false,
        /** How much of the streaks shows, 0…1: the whole picture is drawn with them. */
        streaks: 0,
        rects, materials: [],
        /** What the final pass needs for it (postfx.js), which does not load it with the page. */
        glsl: STEP_CHUNK, rings: RINGS,
        /** Sets the final pass's uniforms. @returns {number} the parts of the picture to be drawn with rings in them */
        aim(camera, w, h, u, x0, y0) {
            const P = camera.projectionMatrix.elements;
            let n = 0;
            if (!primed && walk.can) { primed = true; rects[0].set([0, 0, 1, 1]); for (const c of u.uRingC.value) c.w = 0; u.uStreak.value.w = 0; return 1; }      // (a driver finishes a program at its first draw: that is here, and of one pixel)
            if (!(over.streaks > 0) && !(feet.a > 0.004) && !(goal.a > 0.004) && !(tap.a > 0.004)) return 0;
            look(camera);
            u.uStepP.value.set(P[0], P[5], x0, y0);
            const k = over.streaks;
            seen(Q, going.x, going.y, going.z);
            u.uStreak.value.set(Q.x, Q.y, Q.z, k);
            for (let i = 0; i < RINGS; i++) {
                const r = rings[i], c = u.uRingC.value[i], nv = u.uRingN.value[i], yv = u.uRingY.value[i];
                c.w = 0;
                if (!(r.a > 0.004) || !walk.place) continue;
                const { at: o, n: up, dist, R } = lay(r, camera);
                seen(yv, dir.x, dir.y, dir.z); yv.w = dist;
                seen(nv, up.x, up.y, up.z); nv.w = R;
                seen(c, o.x, o.y, o.z);
                if (!rectOf(rects[n], c, nv, yv, R * (r.breath > 0 ? 2.1 : 1.3), P, x0, y0, w, h)) continue;
                c.w = r.a * through(dist);
                u.uRingK.value[i].set(r.k, r.breath, r.dull, lies.leans);
                n++;
            }
            return n;
        },
        /** The picture is on the canvas. */
        after(renderer, camera) { frames++; fade.after(renderer, camera); },
    };

    // ---- the last picture ------------------------------------------------------------------------

    const fade = (() => {
        const mat = new THREE.ShaderMaterial({
            name: 'step.fade', uniforms: { tLast: { value: null }, uTurn: { value: new THREE.Matrix3() }, uNowP: { value: V4() }, uThenP: { value: V4() }, uLeft: { value: 0 } },
            vertexShader: FADE_VERT, fragmentShader: FADE_FRAG, transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
        });
        const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat), then = new THREE.Matrix4(), now = new THREE.Matrix4(), u = mat.uniforms, px = new THREE.Vector2();
        quad.frustumCulled = false;
        over.materials.push(mat);
        let pic = null, wants = false, kept = false, since = NaN, ms = FADE_MS;
        const setP = (v, camera) => { const P = camera.projectionMatrix.elements; v.set(P[0], P[5], P[8], P[9]); };
        const f = {
            /** Is the last picture there? */
            get kept() { return kept; }, get on() { return kept || wants; }, get waits() { return kept && !(u.uLeft.value > 0); },
            /** The next picture that is drawn is kept. */
            keep() { wants = true; kept = false; },
            /** From the next one on it goes out. */
            start(t) { ms = t; since = NaN; u.uLeft.value = 1; },
            stop() { wants = kept = false; u.uLeft.value = 0; pic?.dispose(); pic = u.tLast.value = null; },
            after(renderer, camera) {
                if (kept && u.uLeft.value > 0) {
                    const t = performance.now();
                    if (!(since > 0)) since = t;
                    const x = clamp((t - since) / ms, 0, 1);
                    u.uLeft.value = 1 - x * x * (3 - 2 * x);
                    if (x >= 1) { f.stop(); return; }
                    setP(u.uNowP.value, camera);
                    now.extractRotation(camera.matrixWorld);
                    u.uTurn.value.setFromMatrix4(now.premultiply(then));
                    const auto = renderer.autoClear;
                    renderer.autoClear = false;
                    renderer.setRenderTarget(null);
                    renderer.render(quad, camera);
                    renderer.autoClear = auto;
                } else if (wants) {
                    renderer.getDrawingBufferSize(px);
                    if (!pic || pic.image.width !== px.x || pic.image.height !== px.y) {
                        pic?.dispose();
                        // (The canvas has no alpha, and the copy must not ask for one.)
                        pic = Object.assign(new THREE.FramebufferTexture(px.x, px.y), { format: THREE.RGBFormat, internalFormat: 'RGB8', minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
                    }
                    renderer.setRenderTarget(null);
                    renderer.copyFramebufferToTexture(pic);
                    u.tLast.value = pic;
                    setP(u.uThenP.value, camera);
                    then.extractRotation(camera.matrixWorld).transpose();
                    wants = false;
                    kept = true;
                    u.uLeft.value = 0;
                }
            },
            dispose() { f.stop(); quad.geometry.dispose(); mat.dispose(); },
        };
        return f;
    })();

    // ---- without a post chain: quads on the ground -----------------------------------------------

    const flats = rings.map((r, i) => {
        const u = { uEast: axes.uEast, uNorth: axes.uNorth, uUp: axes.uUp, uEye: axes.uEye, uRingC: { value: V4() }, uRingN: { value: V4() }, uRingY: { value: V4() }, uRingK: { value: V4() }, uRingE: { value: 0 } };
        const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
            name: 'step.ring', uniforms: u, vertexShader: ringVert(PROJECT_CHUNK), fragmentShader: RING_FRAG, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
            blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
        }));
        m.name = `step.ring.${i}`;
        m.frustumCulled = m.matrixAutoUpdate = m.visible = false;
        m.renderOrder = -46.4;
        group.add(m);
        return m;
    });
    function flatten(camera) {
        for (let i = 0; i < RINGS; i++) {
            const r = rings[i], m = flats[i], u = m.material.uniforms;
            m.visible = rc.direct && r.a > 0.004 && !!walk.place && !rc.picturing;
            if (!m.visible) continue;
            const { at: o, n: up, dist, R } = lay(r, camera), night = rc.mood?.night?.value ?? 0;
            u.uRingC.value.set(o.x + eye.x, o.y + eye.y, o.z + eye.z, r.a * through(dist));
            u.uRingN.value.set(up.x, up.y, up.z, R);
            u.uRingY.value.set(dir.x, dir.y, dir.z, dist);
            u.uRingK.value.set(r.k, r.breath, r.dull, 0);
            u.uRingE.value = (1 - night) * (0.40 + 0.60 * (axes.uSnow?.value ?? 0));
        }
    }

    // ---- a step -----------------------------------------------------------------------------------

    /** What is under way: {spot, way, ms, t0, gone, landed, waited: since when the new place is waited for, there: the ends of the promises}; and how the last step ended, for who asks late. */
    let step = null, end = null;
    const at = new Float64Array(2);
    const promise = () => { let done; const p = new Promise((r) => { done = r; }); return { p, done }; };

    /** The eye's place on the way, 0…1 of it. */
    function stand(k) {
        const { way, open, z0, z1 } = step, n = way.length / 2 - 1, x = clamp(k, 0, 1) * n, i = Math.min(Math.floor(x), n - 1), f = x - i;
        const e = way[2 * i] * (1 - f) + way[2 * i + 2] * f, m = way[2 * i + 1] * (1 - f) + way[2 * i + 3] * f;
        // (The map of the ground and the foot one stood on, or will stand on, may differ by a hair: that goes with the way.)
        walk.standAt(e, m, groundAt(open, e, m) + z0 * (1 - k) + z1 * k);
    }
    /** The field opens a little on the way. (The rig's own, whatever that does to it meanwhile, times this.) */
    let own = 0, set = 0;
    function widen(camera, k) {
        if (camera.fov !== set) own = camera.fov;
        set = own * (1 + k);
        if (camera.fov !== set) { camera.fov = set; camera.updateProjectionMatrix(); }
    }
    /** One stands on the new spot, in the old place. */
    function landed() {
        step.landed = true;
        over.moves = false;
        over.streaks = 0;
        busy = 'settle';
        step.waited = performance.now();
        goal.k = -1; goal.to = 0;
        if (step.changed || !walk.coming?.ok) step.gone.done();              // (one stands there; the rest is waited for: arrive)
        rc.invalidate();
    }
    /** … and the new one is there: from this frame on it is what one sees. (k: how much of the way is behind him who is still on it.) */
    function change(k = 1) {
        const { spot, way } = step, x = eye.x, y = eye.y, w = eye.w;
        walk.cross(() => { try { steps.onSwap?.(spot); } catch (err) { console.error('[steps] onSwap', err); } });
        // (The rings' places are metres of the old one, and so is the rest of the way.)
        const e = eye.x - x, n = eye.y - y, z = eye.w - w;
        for (const r of rings) { r.e += e; r.n += n; r.z += z; }
        if (!step.landed) {
            for (let i = 0; i < way.length; i += 2) { way[i] += e; way[i + 1] += n; }
            const open = step.open = walk.place.open;
            step.z1 = -groundAt(open, 0, 0);                 // (there one stands in its middle, on its own ground)
            step.z0 = (eye.w - groundAt(open, eye.x, eye.y) - step.z1 * k) / (1 - k);
        }
        step.changed = true;
        fade.start(reducedMotion ? STILL_FADE_MS : step.landed ? FADE_MS : PASSING_FADE_MS);
        if (step.landed) step.gone.done();
    }
    /** The new place can take the old one's as soon as the last picture of that is kept: the next one that is drawn. */
    const changes = (k) => { if (fade.kept) change(k); else if (!fade.on) { fade.keep(); rc.invalidate(); } };
    /** It is over, this way or that. */
    function ends(result) {
        const s = step;
        step = null;
        busy = 'idle';
        walk.afoot = false;
        over.moves = false;
        over.streaks = 0;
        goal.to = 0;
        s?.gone.done();
        s?.there.done(result);
        wake();
    }

    /** Before a frame of the scene is drawn (render/ground.js): where the eye is in it. */
    function update(fi) {
        const camera = fi.camera || rc.camera, now = performance.now();
        if (busy !== 'idle' && !late && !walk.coming && !step.changed) { stopped(); }
        // (What was kept of the old place is no longer how it looks: the new one has gone back to work, in another quality or after a lost context.)
        if (fade.waits && step && !step.changed && !walk.coming?.ok && !(reducedMotion && busy === 'glide')) fade.stop();
        if (busy === 'glide' && !step.landed) {
            step.t0 ??= now;
            const t = reducedMotion ? 1 : (now - step.t0) / step.ms, was = [eye.x, eye.y, eye.z];
            if (reducedMotion && !fade.kept) { if (!fade.on) fade.keep(); rc.invalidate(); } else {
                const k0 = goesAt(t);
                stand(k0);
                const dt = Math.max((now - (step.lastMs ?? now)) / 1000, 1e-3), k = SHUTTER_S / dt;
                going.set((eye.x - was[0]) * k, (eye.y - was[1]) * k, (eye.z - was[2]) * k);
                step.lastMs = now;
                over.moves = t < 1;
                over.streaks = reducedMotion ? 0 : clamp(1.4 * paceAt(t) - 0.15, 0, 1);
                widen(camera, reducedMotion ? 0 : WIDER * clamp(paceAt(t) / 1.78, 0, 1));
                if (!reducedMotion && !step.changed && t > CHANGE_FROM && t < CHANGE_TO && walk.coming?.ok) changes(k0);
                if (t >= 1) { landed(); if (reducedMotion && !walk.coming?.ok) fade.start(STILL_FADE_MS); }
                rc.invalidate();
            }
        }
        if (busy === 'settle' && !step.changed && walk.coming?.ok) changes();
        // (The one that came late, while nobody waits for it any more. Not into a long exposure.)
        if (busy === 'idle' && late && walk.coming?.ok && !rc.accum) {
            const e = late;
            late = null;
            busy = 'settle';
            walk.afoot = true;
            step = { ...e, landed: true, waited: now, gone: promise(), there: promise() };
            fade.keep();
            rc.invalidate();
            wake();
        }
        flatten(camera);
    }
    let late = null;

    /** Somebody else took the place that was on its way (another place was asked for, the sky view was left, the network failed). */
    function stopped() {
        if (!step.landed && busy === 'glide') { stand(1); step.landed = true; }
        fade.stop();
        goal.k = -1; goal.a = 0;
        ends({ ok: false });
    }

    /** One tick of what moves by itself: the rings' light, the work for the next place, and the picture where the loop draws none. */
    function tick() {
        const now = performance.now(), dt = clamp(now - lastMs, 0, 60) / 1000;
        lastMs = now;
        let moves = stirred;                                 // (a ring at its full light has gone somewhere else)
        stirred = false;
        const c = walk.coming, idle = busy === 'idle', on = walk.can && steps.shown;
        feet.to = on && idle ? FEET : 0;
        if (feet.to || feet.a > 0) { feet.e = eye.x; feet.n = eye.y; feet.z = eye.w; if (walk.place?.open) slopeAt(walk.place.open, feet); }
        if (!on && idle) goal.to = 0;
        for (const r of rings) {
            const d = r.to - r.a, s = 1 - Math.exp(-dt / (d > 0 ? 0.07 : r === tap ? 0.16 : 0.13));
            if (Math.abs(d) > 0.003) { r.a += d * s; moves = true; } else if (r.a !== r.to) { r.a = r.to; moves = true; }
        }
        // (A "no" stays a moment longer, or nobody sees it, and draws together as it goes.)
        if (tap.a > 0 || tap.to > 0) { tap.age += dt; if (tap.age > (tap.dull ? 0.25 : 0.10)) tap.to = 0; if (tap.dull) tap.size = tap.full * (1 - 0.4 * clamp((tap.age - 0.12) / 0.4, 0, 1)); else tap.breath = Math.min(1, tap.age / 0.65); moves = true; }
        if (goal.breath > 0) { goal.breath = Math.min(1, goal.breath + dt / 0.55); if (goal.breath >= 1) goal.breath = 0; moves = true; }
        if (busy === 'charge') moves = true;
        // The next place, a piece at a time.
        let works = false;
        for (const t0 = performance.now(), most = busy === 'glide' ? WORK_MOVING : WORK_REST; walk.work();) { works = true; if (performance.now() - t0 > most) break; }
        if (c && !c.ok && !c.off) works = true;
        if (busy === 'settle' && !step.changed) {
            moves = true;
            if (c?.off || !c) { walk.forget(); walk.settle(); ends({ ok: false }); } else if (c.ok) rc.invalidate(); else if (now - step.waited > LATE_MS) { late = { spot: step.spot }; walk.settle(); ends({ ok: false, late: true }); }
        }
        if (late && !walk.coming) late = null;
        if (late && c?.off) { late = null; walk.forget(); walk.stay(); }
        if (late && c?.ok) rc.invalidate();
        // (Nobody draws him on his way, the street has gone from the picture: then he is there.)
        if (busy === 'glide' && !(now - step.since < step.ms + UNSEEN_MS)) { stand(1); landed(); if (step.changed) fade.stop(); }
        if (step?.changed && step.landed && !fade.on) { ends({ ok: true }); walk.stay(); moves = true; }
        if (fade.kept) moves = true;
        // (Where the loop has drawn since the last tick the rings are in it.)
        if (moves && busy !== 'glide' && frames === drawn && !rc.renderOver?.()) rc.invalidate();
        drawn = frames;
        ticking = moves || works || !!step;
        if (ticking) raf(tick);
    }
    let drawn = -1, stirred = false;
    function wake() { if (ticking) return; ticking = true; lastMs = performance.now(); raf(tick); }

    const place = (r, h) => { if (r.e !== h.e || r.n !== h.n || r.z !== h.z) stirred = true; r.e = h.e; r.n = h.n; r.z = h.z; r.nx = h.nx ?? 0; r.ny = h.ny ?? 0; r.nz = h.nz ?? 1; };
    let shown = steps.shown !== false;
    const api = {
        /** For the tests and the diagnostics: the place, the one on its way, the eye in it. */
        walk,
        get can() { return walk.can && !rc.accum; },
        get busy() { return busy; },
        get ready() { return walk.coming?.done ?? (step?.changed ? 1 : 0); },
        get shown() { return shown; },
        set shown(on) { if (on === shown) return; shown = !!on; wake(); },
        look(x, y, out) {
            if (!api.can) return null;
            const camera = rc.camera;
            dir.set(x, y, 0.5).unproject(camera).sub(camera.position);
            ray[0] = dir.dot(axes.uEast.value); ray[1] = dir.dot(axes.uNorth.value); ray[2] = dir.dot(axes.uUp.value);
            return judge(walk.place.open, out);
        },
        ahead(metres, out) {
            if (!api.can) return null;
            const { open } = walk.place;
            rc.camera.getWorldDirection(dir);
            const x = dir.dot(axes.uEast.value), y = dir.dot(axes.uNorth.value), az = Math.atan2(x, y);
            from[0] = eye.x; from[1] = eye.y; from[2] = eye.z;
            // (As far as was asked, or nearly; straight on, or a little to a side.)
            for (let i = 0; i < 14; i++) for (const turn of [0, 7, -7, 15, -15, 24, -24]) {
                const d = metres * (1 + (i & 1 ? 1 : -1) * Math.ceil(i / 2) * 0.09), a = az + turn * DEG, e = eye.x + Math.sin(a) * d, n = eye.y + Math.cos(a) * d;
                if (d < 1.2 || !isOpen(open, e, n)) continue;
                near.e = e; near.n = n; near.z = groundAt(open, e, n); near.wall = false;
                if (!canStep(open, from, near)) continue;
                out.e = e; out.n = n; out.z = near.z; out.dist = d; out.open = true; out.wall = false;
                slopeAt(open, out);
                roomy(open, x, y, out);
                return out;
            }
            return null;
        },
        hover(h) {
            if (busy !== 'idle') return;
            if (h?.open && shown && api.can) { place(goal, h); goal.size = 1; goal.dull = 0; goal.k = -1; goal.to = HOVER; } else goal.to = 0;
            wake();
        },
        flash(h, ok) {
            if (!h || !walk.place) return;
            place(tap, h);
            // (Whoever is on his way already gets a small one, beside or within the light he goes to.)
            tap.dull = ok ? 0 : 1; tap.size = tap.full = ok || busy === 'idle' ? 1 : 0.55; tap.a = Math.max(tap.a, 0.15); tap.to = 0.95; tap.age = 0; tap.breath = 0; tap.k = -1;
            wake();
        },
        begin(h) {
            if (busy !== 'idle' || !api.can || !h) return null;
            late = null;
            const { at: here } = walk.place, spot = offsetToLatLon(here, h.e, h.n);
            // (To the digit an address keeps, so that who opens it stands here.)
            spot.lat = Math.round(spot.lat * 1e6) / 1e6; spot.lon = Math.round(spot.lon * 1e6) / 1e6;
            latLonToOffset(here, spot.lat, spot.lon, at);
            place(goal, h);
            goal.e = at[0]; goal.n = at[1];
            goal.size = 1; goal.dull = 0; goal.k = 0; goal.breath = 0; goal.to = GOING;
            step = { spot, h: { ...h, e: at[0], n: at[1] }, gone: promise(), there: promise(), landed: false, changed: false, open: walk.place.open };
            end = step.there.p;
            busy = 'charge';
            walk.afoot = true;
            walk.ask(spot);
            wake();
            return { ...spot };
        },
        charge(k) { if (busy !== 'charge') return; const was = goal.k; goal.k = clamp(k, 0, 1); if (goal.k >= 1 && was < 1 && !reducedMotion) goal.breath = 1e-3; wake(); },
        cancel() {
            if (busy !== 'charge') return;
            walk.forget();
            goal.k = Math.max(goal.k, 0);
            step.landed = true;
            ends({ ok: false });
            walk.stay();
        },
        go(ms = 900) {
            if (busy !== 'charge') return Promise.resolve();
            const { open } = step, e1 = step.h.e, n1 = step.h.n;
            Object.assign(step, { ms, since: performance.now(), z0: eye.w - groundAt(open, eye.x, eye.y), z1: 0, way: wayTo(open, eye.x, eye.y, e1, n1) });
            goal.k = 1; goal.to = 0.5;
            busy = 'glide';
            rc.invalidate();
            wake();
            return step.gone.p;
        },
        arrive() { return end ?? Promise.resolve({ ok: false }); },
    };
    const offLost = rc.onContextLost?.(() => { fade.stop(); primed = false; });
    rc.setOver?.(over);
    const { shown: _, onSwap: _1, ...rest } = Object.getOwnPropertyDescriptors(api);
    Object.defineProperties(steps, { ...rest, shown: Object.getOwnPropertyDescriptor(api, 'shown') });
    return {
        update, over, materials: [...over.materials, ...flats.map((m) => m.material)], flats,
        dispose() { offLost?.(); rc.setOver?.(null); fade.dispose(); for (const m of flats) { group.remove(m); m.geometry.dispose(); m.material.dispose(); } },
    };
}
