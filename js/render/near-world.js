/**
 * The planet one floats beside while looking home (astro/host-worlds.js `snap.near`), loaded only there (app/world-host.js adds it to
 * the scene and the frame loop): the globe with its map, its air, its rings and its moons, drawn by one quad that traces a ray for
 * every pixel (shaders/near.glsl.js). It lies over the sky (the stars, the Milky Way, the Sun and the planets are drawn before it) and
 * under everything that is written on it, and hides what is behind it: fully behind the globe, as far as they are dense behind the rings.
 *
 * - Who flies there comes past it (app/world-host.js): then the quad is the whole picture, for that second.
 * - The map (core/texture-plan.js worldKeysFor) is fetched when somebody sets out (`ahead`) or comes; until it is there, or if it never is, the schematic
 *   belts of shaders/planets.glsl.js stand in, and the map fades in over them.
 * - The rings are two numbers along the radius (astro/rings.js), as a half-float line with mip levels of its own, so that a thousand
 *   ringlets neither shimmer nor vanish from afar.
 * - The Sun itself, its glow and the flare are render/bodies.js's and flare.js's; `near.sunHidden` puts them out. What spills over the limb
 *   after it has gone is drawn here.
 *
 * No per-frame allocation (R5): a world's ring line is made once, when it is first visited.
 *
 * @module render/near-world
 */
import * as THREE from 'three';
import { NEAR_VERT, NEAR_FRAG, NEAR_MOON_VERT, NEAR_MOON_FRAG } from './shaders/near.glsl.js';
import { PLANET_KIND, planetUniforms, grsLongitudeDeg } from './shaders/planets.glsl.js';
import { worldKeysFor } from './textures.js';
import { createWorldEarth } from './world-earth.js';
import { limbAngle, WORLDS } from '../astro/host-worlds.js';
import { RING_SYSTEMS, ringProfile } from '../astro/rings.js';

const DEG = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** Samples of a ring line, and how many moons a world can show. */
const RING_N = 2048, MOONS = 4;
/** The world comes up out of the dark, and its map over the belts, in so many ms. */
const COME_MS = 1400, MAP_MS = 900;
/** From so many radii on, a planet behind the camera and its rings are out of any picture. */
const BEHIND_R = 3.5;
/** A moon is never drawn smaller than this radius, CSS px (but fainter, the smaller it is). */
const MOON_PX = 1.3;
/** Sunlight on a moon: mostly a thin crescent, which has to be seen. */
const MOON_GAIN = 3.2;

/**
 * How each world is painted. `ext`: the quad's half-width (tangent); `sat`, `tint`, `gain`: the map's colours and the day side; `night`: the
 * faint light on its night side; `term`: the twilight's depth (cosine of the Sun's zenith angle); `h`: the air's scale height in radii (about four times the
 * true one); `tau`: its optical depth along the limb, red to blue; `air`, `far`: the colour of its scattered light toward the Sun and away from it; `rim`: how
 * bright; `corona`: the Sun's own corona beyond the limb, where no air outshines it; `spill`: the dazzle over the edge; `rings`: [the main rings, their dust].
 */
const PAINT = {
    mercury: { ext: 0.75, sat: 1, tint: [0.80, 0.76, 0.72], gain: 2.3, night: [0.050, 0.052, 0.062], term: 0.012, h: 0, tau: [0, 0, 0], air: [0, 0, 0], far: [0, 0, 0], rim: 0, corona: 1.6, spill: [1.0, 0.93, 0.82] },
    venus: { ext: 0.6, sat: 0.72, tint: [1.02, 1.0, 0.98], gain: 0.95, night: [0.030, 0.027, 0.0245], term: 0.13, h: 0.0042, tau: [9, 12, 19], air: [1.0, 0.91, 0.72], far: [1.0, 0.95, 0.84], rim: 1.05, corona: 0.35, spill: [1.0, 0.87, 0.62] },
    mars: { ext: 0.65, sat: 0.62, tint: [0.98, 0.95, 0.94], gain: 1.2, night: [0.075, 0.070, 0.070], term: 0.06, h: 0.0052, tau: [7, 8.5, 11], air: [0.72, 0.84, 1.0], far: [1.0, 0.78, 0.58], rim: 0.72, corona: 0.3, spill: [0.95, 0.92, 0.95] },
    jupiter: { ext: 1.7, sat: 1, tint: [1.0, 0.94, 0.86], gain: 1.1, night: [0.042, 0.040, 0.038], term: 0.05, h: 0.0032, tau: [12, 18, 29], air: [1.0, 0.89, 0.74], far: [0.95, 0.92, 0.92], rim: 1, corona: 0.16, spill: [1.0, 0.82, 0.56], rings: [0, 0.075], dust: [1.0, 0.86, 0.72], ring: [1, 1, 1] },
    saturn: { ext: 0.7, sat: 1.05, tint: [1.0, 0.94, 0.84], gain: 1.05, night: [0.016, 0.0145, 0.013], term: 0.06, h: 0.0052, tau: [10, 15, 25], air: [1.0, 0.90, 0.70], far: [1.0, 0.94, 0.84], rim: 1.0, corona: 0.1, spill: [1.0, 0.84, 0.58], rings: [1.25, 0.42], dust: [0.80, 0.90, 1.0], ring: [1.0, 0.95, 0.87], shine: 0.13 },
    uranus: { ext: 1.1, sat: 0.9, tint: [0.92, 1.0, 1.02], gain: 1.0, night: [0.050, 0.060, 0.066], term: 0.07, h: 0.0044, tau: [26, 14, 12], air: [0.60, 0.96, 1.0], far: [0.66, 0.94, 1.0], rim: 1.0, corona: 0.05, spill: [0.72, 0.96, 1.0], rings: [0.5, 0.085], dust: [0.86, 0.95, 1.0], ring: [0.8, 0.86, 0.9] },
    neptune: { ext: 1.5, sat: 0.48, tint: [1.0, 1.28, 1.16], gain: 1.0, night: [0.085, 0.092, 0.110], term: 0.07, h: 0.0040, tau: [30, 16, 11], air: [0.42, 0.72, 1.0], far: [0.50, 0.76, 1.0], rim: 1.05, corona: 0.03, spill: [0.60, 0.82, 1.0], rings: [0, 0.10], dust: [0.84, 0.92, 1.0], ring: [1, 1, 1] },
};
const ONE = [1, 1, 1];
const MOON_COLORS = { io: [0.95, 0.84, 0.50], europa: [0.90, 0.86, 0.78], ganymede: [0.62, 0.57, 0.51], callisto: [0.42, 0.38, 0.34] };
/** Where the map of Jupiter shows the Great Red Spot (east longitude; maps are centred on the prime meridian). */
const GRS_ON_MAP = -48;

/** A world's rings as a texture: (depth, glow) along the radius, every mip level the mean of the one above. */
function ringTexture(id) {
    let level = ringProfile(id, RING_N), n = RING_N;
    const mips = [];
    for (;;) {
        const half = new Uint16Array(2 * n);
        for (let i = 0; i < 2 * n; i++) half[i] = THREE.DataUtils.toHalfFloat(level[i]);
        mips.push({ data: half, width: n, height: 1 });
        if (n === 1) break;
        const next = new Float32Array(n);
        for (let i = 0; i < n / 2; i++) for (let c = 0; c < 2; c++) next[2 * i + c] = (level[4 * i + c] + level[4 * i + 2 + c]) / 2;
        level = next;
        n /= 2;
    }
    const tex = new THREE.DataTexture(mips[0].data, RING_N, 1, THREE.RGFormat, THREE.HalfFloatType);
    tex.mipmaps = mips;
    tex.generateMipmaps = false;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
}

/**
 * @param {object} rc RenderContext
 * @param {{textures?:object|null, reducedMotion?:boolean}} [deps]
 * @returns {object} RenderModule
 */
export function createNearWorld(rc, deps = {}) {
    const { textures = null } = deps;
    let reducedMotion = !!deps.reducedMotion;
    let cfg = rc?.tier && typeof rc.tier === 'object' ? rc.tier : null;
    const group = new THREE.Group();
    group.name = 'nearWorld';
    const quad = new THREE.PlaneGeometry(2, 2);
    const v3 = (x = 0, y = 0, z = 0) => ({ value: new THREE.Vector3(x, y, z) });
    const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
    blank.needsUpdate = true;
    const u = {
        uRight: v3(1), uUp: v3(0, 1), uAhead: v3(0, 0, -1), uExt: { value: 1 }, uWide: { value: 0 },
        uDist: { value: 4 }, uPx: { value: 1e-3 }, uKind: { value: 0 }, uStretch: { value: 1 },
        uPole: v3(0, 1), uPrime: v3(1), uLight: v3(0, 0, 1), uSunR: { value: 1e-3 },
        uMap: { value: blank }, uMapK: { value: 0 }, uLonOff: { value: 0 }, uTint: v3(1, 1, 1), uSat: { value: 1 }, uGain: { value: 1 },
        uNight: v3(), uFill: v3(0, 0, -1), uTerm: { value: 0.05 }, uH: { value: 0 }, uTau: v3(), uAir: v3(), uAirFar: v3(), uRim: { value: 0 }, uCorona: { value: 0 },
        uBurst: v3(), uSpill: v3(), uRings: { value: blank }, uRingSpan: v3(), uRingPole: v3(0, 1), uRingCol: v3(1, 1, 1), uDustCol: v3(1, 1, 1),
        uRingGain: { value: new THREE.Vector2() }, uShine: { value: 0 }, uFade: { value: 0 }, uDither: { value: 0 },
        ...planetUniforms(THREE),
    };
    const over = { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide };
    const material = new THREE.ShaderMaterial({ name: 'nearWorld', uniforms: u, vertexShader: NEAR_VERT, fragmentShader: NEAR_FRAG, ...over });
    const globe = new THREE.Mesh(quad, material);
    globe.name = 'nearWorld.globe';
    globe.frustumCulled = false;
    globe.renderOrder = -50;
    globe.visible = false;
    group.add(globe);

    const moons = Array.from({ length: MOONS }, (_, k) => {
        const mu = {
            uDir: v3(0, 0, -1), uMoonRight: v3(1), uMoonUp: v3(0, 1), uTan: { value: 0.01 }, uMoonLight: v3(0, 0, 1), uMoonCol: v3(1, 1, 1),
            uEdge: { value: 0.1 }, uBall: { value: 1 }, uSolid: { value: 1 }, uFade: u.uFade,
        };
        const mat = new THREE.ShaderMaterial({ name: 'nearWorld.moon', uniforms: mu, vertexShader: NEAR_MOON_VERT, fragmentShader: NEAR_MOON_FRAG, ...over });
        const mesh = new THREE.Mesh(quad, mat);
        mesh.name = `nearWorld.moon${k}`;
        mesh.frustumCulled = false;
        mesh.visible = false;
        group.add(mesh);
        return { mesh, mat, u: mu };
    });

    // Home as the ball it is, in the telescope; a glyph till then (render/bodies.js).
    const earth = createWorldEarth(rc, 'saturn', { textures, ground: false });
    earth.setQuality(cfg);
    group.add(earth.object3d);
    const ringLines = new Map();
    const right = new Float64Array(3), up = new Float64Array(3), W = new Float64Array(3), A = new Float64Array(3), B = new Float64Array(3);
    const size = new THREE.Vector2();
    let near = null, id = '', soon = '', soonP = Promise.resolve(), skyBlend = 0, shownMs = 0, mapMs = 0, mapIn = false, offMap = null, mapKeyNow = '';
    const invalidateSoon = () => { rc?.invalidate?.(); };

    /** A scene vector in the quad's frame. */
    const toFrame = (v, out) => out.set(dot(v, right), dot(v, up), dot(v, near.dirS));

    /** Asks for a world's map: the one every tier has, then on max the finer one. */
    function askMap() {
        offMap?.();
        offMap = null;
        if (!textures) return;
        const keys = worldKeysFor(id, cfg), here = id;
        const offs = keys.map((key, i) => textures.onReady(key, (tex) => {
            if (id !== here || (mapIn && keys.indexOf(mapKeyNow) > i)) return;
            u.uMap.value = tex;
            mapKeyNow = key;
            // (One that was there before the world was shown does not fade in.)
            if (!mapIn && shownMs === 0) mapMs = MAP_MS;
            mapIn = true;
            invalidateSoon();
        }));
        offMap = () => { for (const off of offs) off(); };
        // (The finer one waits for the first, which is what one looks at meanwhile.)
        let line = Promise.resolve();
        for (const key of keys) line = line.then(() => (id === here ? textures.load([key]) : undefined));
    }

    function dress() {
        const p = PAINT[id];
        u.uExt.value = p.ext;
        u.uKind.value = PLANET_KIND[id];
        u.uTint.value.set(...p.tint);
        u.uSat.value = p.sat;
        u.uGain.value = p.gain;
        u.uNight.value.set(...p.night);
        u.uTerm.value = p.term;
        u.uH.value = p.h;
        u.uTau.value.set(...p.tau);
        u.uAir.value.set(...p.air);
        u.uAirFar.value.set(...p.far);
        u.uRim.value = p.rim;
        u.uSpill.value.set(...p.spill);
        u.uShine.value = p.shine ?? 0;
        u.uRingGain.value.set(p.rings?.[0] ?? 0, p.rings?.[1] ?? 0);
        const s = RING_SYSTEMS[id];
        if (s && p.rings) {
            if (!ringLines.has(id)) ringLines.set(id, ringTexture(id));
            u.uRings.value = ringLines.get(id);
            u.uRingSpan.value.set(s.inner, s.outer, RING_N);
            u.uRingCol.value.set(...p.ring);
            u.uDustCol.value.set(...p.dust);
        } else u.uRingSpan.value.set(0, 0, 1);
        u.uMapK.value = 0;
        mapIn = false;
        mapKeyNow = '';
        mapMs = shownMs = 0;
        askMap();
    }

    function detail() {
        u.uPlDetail.value = cfg?.name === 'low' ? 0 : cfg?.name === 'max' ? 2 : 1;
        // (Without the post chain nothing else breaks up the steps of a dark slope.)
        u.uDither.value = cfg?.finalPass ? 0 : 1 / 255;
    }
    detail();

    /** The maps of a world somebody set out for and did not come to go back too, as soon as they are here. */
    function letGo() {
        const gone = soon, keys = worldKeysFor(gone, cfg);
        soon = '';
        if (gone) soonP.then(() => { if (id !== gone && soon !== gone) textures?.drop?.(keys); });
    }

    /** Its maps go back to the card: six worlds' are 70 MB, on max 290. */
    function leave() {
        offMap?.();
        offMap = null;
        u.uMap.value = blank;
        textures?.drop?.(worldKeysFor(id, cfg));
        earth.rest();
        id = '';
    }

    function apply(snap) {
        near = snap?.hostAt === 'orbit' ? snap.near : null;
        if (!near) { if (id) leave(); return; }
        if (near.id !== id) { if (id) leave(); id = near.id; soon = ''; dress(); }
        earth.setWorld(id);
        earth.apply(snap);
        // The frame: up is the sky view's, right × up = ahead (so that cross products hold: "right" points to the picture's left).
        const c = near.dirS, z = snap.observer.upS, k = dot(z, c);
        let l = 0;
        for (let i = 0; i < 3; i++) { up[i] = z[i] - k * c[i]; l += up[i] * up[i]; }
        l = Math.sqrt(l) || 1;
        for (let i = 0; i < 3; i++) up[i] /= l;
        right[0] = up[1] * c[2] - up[2] * c[1]; right[1] = up[2] * c[0] - up[0] * c[2]; right[2] = up[0] * c[1] - up[1] * c[0];
        u.uRight.value.fromArray(right);
        u.uUp.value.fromArray(up);
        u.uAhead.value.fromArray(c);
        u.uDist.value = near.distR;
        u.uWide.value = near.distR < 0.97 * WORLDS[id].dist ? 1 : 0;
        u.uStretch.value = 1 / (1 - near.flattening);
        toFrame(near.poleS, u.uPole.value);
        toFrame(near.primeS, u.uPrime.value);
        toFrame(near.lightS, u.uLight.value);
        const sun = snap.bodies[0];
        u.uSunR.value = (sun.angDiamArcsec / 7200) * DEG;
        u.uLonOff.value = id === 'jupiter' ? GRS_ON_MAP - grsLongitudeDeg(snap.tMs) : 0;
        u.uPlGrsLon.value = grsLongitudeDeg(snap.tMs);
        // Where the Sun went down, and how much of its dazzle is left there.
        const s = sun.dirS, ks = dot(s, c);
        l = 0;
        for (let i = 0; i < 3; i++) { W[i] = s[i] - ks * c[i]; l += W[i] * W[i]; }
        l = Math.sqrt(l) || 1;
        for (let i = 0; i < 3; i++) W[i] /= l;
        const t = Math.tan(limbAngle(c, W, near.poleS, near.flattening, near.distR));
        u.uBurst.value.set(dot(W, right) * t, dot(W, up) * t, near.sunHidden * Math.exp(Math.min(near.sunGapDeg, 0) / 0.55));
        // (Beside the Sun itself no corona is seen.)
        u.uCorona.value = PAINT[id].corona * (0.25 + 0.75 * near.sunHidden) * clamp(2 - near.distR / WORLDS[id].dist, 0, 1);
        u.uFill.value.set(dot(W, right) * 0.8, dot(W, up) * 0.8, -0.6);
    }

    function update(fi) {
        skyBlend = Number.isFinite(fi?.skyBlend) ? clamp(fi.skyBlend, 0, 1) : 0;
        const on = !!near && skyBlend > 0.002, cam = fi?.camera || rc?.camera;
        // (Still behind, and so far that its rings are too: there is nothing of it to be seen.)
        const e = cam?.matrixWorld?.elements, d0 = near?.dirS, behind = on && (near.distR > BEHIND_R && e && -(e[8] * d0[0] + e[9] * d0[1] + e[10] * d0[2]) < 0);
        globe.visible = on && !behind;
        for (const m of moons) m.mesh.visible = false;
        if (!on || !cam) { shownMs = 0; return; }
        earth.update(cam, near.earthHidden ? 0 : skyBlend, 1.0, 0.35, ONE);
        const dt = Number.isFinite(fi.dtMs) ? fi.dtMs : 16;
        // (Who flies there sees it come into the picture: it is as solid then as it will be.)
        shownMs = reducedMotion || behind || u.uWide.value > 0 ? COME_MS : Math.min(COME_MS, shownMs + dt);
        if (mapIn) mapMs = reducedMotion ? MAP_MS : Math.min(MAP_MS, mapMs + dt);
        const ease = (x) => x * x * (3 - 2 * x);
        u.uFade.value = ease(shownMs / COME_MS) * skyBlend;
        u.uMapK.value = ease(mapMs / MAP_MS);
        if (shownMs < COME_MS || (mapIn && mapMs < MAP_MS)) queueMicrotask(invalidateSoon);
        let h = 1, dpr = 1;
        const r = rc?.renderer;
        if (r) { r.getDrawingBufferSize(size); h = size.y; dpr = r.getPixelRatio(); }
        const px = 2 / (h * cam.projectionMatrix.elements[5]);
        u.uPx.value = px;
        // The rings never closer to edge-on than a pixel's worth: their pole is tipped toward the line of sight by what is missing.
        const P = u.uPole.value, least = 0.9 * px * near.distR / 2, lean = P.z;
        u.uRingPole.value.copy(P);
        if (Math.abs(lean) < least) {
            u.uRingPole.value.z = (lean < 0 ? -1 : 1) * least;
            u.uRingPole.value.normalize();
        }
        for (let k = 0; k < near.moons.length && k < MOONS; k++) {
            const m = near.moons[k], M = moons[k];
            if (m.hidden) continue;
            const d = m.dirS, R = Math.max(m.angRadius, MOON_PX * dpr * px), q = R + 1.5 * px;
            // right = up × z, up = z × right, with z toward us.
            A[0] = up[1] * -d[2] + up[2] * d[1]; A[1] = up[2] * -d[0] + up[0] * d[2]; A[2] = up[0] * -d[1] + up[1] * d[0];
            const l = Math.hypot(A[0], A[1], A[2]) || 1;
            A[0] /= l; A[1] /= l; A[2] /= l;
            B[0] = -d[1] * A[2] + d[2] * A[1]; B[1] = -d[2] * A[0] + d[0] * A[2]; B[2] = -d[0] * A[1] + d[1] * A[0];
            M.u.uDir.value.fromArray(d);
            M.u.uMoonRight.value.fromArray(A);
            M.u.uMoonUp.value.fromArray(B);
            M.u.uTan.value = Math.tan(q);
            M.u.uBall.value = R / q;
            M.u.uEdge.value = px / q;
            M.u.uSolid.value = clamp(m.angRadius / px - 0.5, 0, 1);
            M.u.uMoonLight.value.set(dot(m.lightS, A), dot(m.lightS, B), -dot(m.lightS, d));
            const col = MOON_COLORS[m.id] ?? [0.6, 0.6, 0.6], g = (m.lit ? MOON_GAIN : 0.03) * Math.max(0.35, Math.min(1, (m.angRadius / R) ** 1.5));
            M.u.uMoonCol.value.set(col[0] * g, col[1] * g, col[2] * g);
            M.mesh.renderOrder = m.near ? -49 : -51;
            M.mesh.visible = true;
        }
    }

    return {
        object3d: group,
        apply, update,
        setViewMode(mode, blend) { if (Number.isFinite(blend)) skyBlend = clamp(blend, 0, 1); },
        setReducedMotion(on) { reducedMotion = !!on; },
        /** Somebody has set out for that world: its maps are on their way before he is. */
        ahead(snap) {
            if (soon !== snap.near.id) letGo();
            soon = snap.near.id;
            soonP = Promise.resolve(textures?.load?.(worldKeysFor(soon, cfg))).catch(() => {});
        },
        /** He went elsewhere: the card gets its memory back. */
        setHost(host, at) {
            if (!(at === 'orbit' && host === soon)) letGo();
        },
        setQuality(c) {
            if (!c) return;
            cfg = c;
            detail();
            earth.setQuality(c);
            if (id) askMap();
        },
        /** What is drawn now (tests, the smoke run). */
        stats: () => ({ id, map: mapKeyNow, fade: u.uFade.value, mapK: u.uMapK.value }),
        dispose() {
            offMap?.();
            earth.dispose();
            quad.dispose();
            material.dispose();
            for (const m of moons) m.mat.dispose();
            for (const t of ringLines.values()) t.dispose();
            blank.dispose();
        },
    };
}
