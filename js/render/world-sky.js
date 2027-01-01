/**
 * The sky over another world's ground (render/world-place.js), worked out from its air (astro/world-air.js): two small maps of the light the
 * gas and the haze scatter, made anew when the Sun has moved, and a dome that looks them up; the rings of Saturn and Uranus
 * across it, which also hide the stars behind them; and the closed sky of Venus, drawn over everything that is behind it.
 * Airless worlds have none of this; Mars keeps its own dome (render/mars-sky.js).
 *
 * @module render/world-sky
 */
import * as THREE from 'three';
import { QUAD_VERT, SKYMAP_FRAG, DOME_VERT, DOME_FRAG, VENUS_FRAG } from './shaders/world-sky.glsl.js';
import { AIR, againOf, exposureAt, meanSky } from '../astro/world-air.js';
import { SHAPES } from '../astro/disc.js';
import { RING_SYSTEMS, ringProfile } from '../astro/rings.js';

const DEG = Math.PI / 180;
/** The maps' size and steps by tier. */
const MAP = { low: [96, 96, 20], medium: [128, 128, 28], high: [192, 160, 36], max: [256, 192, 48] };
/** The Sun may go so far (degrees) before they are made anew. */
const MOVED = 0.02;
const RING_N = 2048;
/** The grade of each sky: what one would set a camera to that is to show it as the eye has got used to it. */
const TINT = { jupiter: [0.99, 1.0, 1.10], saturn: [1.17, 0.965, 0.83], uranus: [1.0, 1.0, 1.04], neptune: [0.92, 1.0, 1.12] };
/** The rings' colour and light against sunlight on white. They stand in full sunlight by night, too: more than `RING_MOST` times brighter the eye does not make them. */
const RINGS = { saturn: [1.0, 0.93, 0.82, 0.62], uranus: [0.8, 0.86, 0.95, 0.10], jupiter: null, neptune: null }, RING_MOST = 2.3;

/** Rings along the radius (depth, glow) with mip levels of their own, so that ringlets neither shimmer nor vanish. */
function ringTexture(id) {
    let level = ringProfile(id, RING_N), n = RING_N;
    const mips = [];
    for (;;) {
        mips.push({ data: Uint16Array.from(level, THREE.DataUtils.toHalfFloat), width: n, height: 1 });
        if (n === 1) break;
        const next = new Float32Array(n);
        for (let i = 0; i < n; i++) next[i] = (level[(i >> 1) * 4 + (i & 1)] + level[(i >> 1) * 4 + 2 + (i & 1)]) / 2;
        level = next;
        n /= 2;
    }
    const t = new THREE.DataTexture(mips[0].data, RING_N, 1, THREE.RGFormat, THREE.HalfFloatType);
    t.mipmaps = mips;
    t.generateMipmaps = false;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
}

/**
 * @param {object} rc RenderContext
 * @param {string} id the world
 * @param {{axes:Record<string, {value:THREE.Vector3}>, film:object, pass:(material:THREE.Material, target:THREE.WebGLRenderTarget) => void}} deps
 *   `axes`: uEast, uNorth, uUp (scene) and uSun (local), kept by the caller
 */
export function createWorldSky(rc, id, { axes, film, pass }) {
    const air = AIR[id], venus = id === 'venus', ringed = RINGS[id] ?? null;
    const group = new THREE.Group();
    group.name = `place.${id}.sky`;
    const v3 = (a) => new THREE.Vector3().fromArray(a), list = (k) => ({ value: air.layers.map((l) => (Array.isArray(l[k]) ? v3(l[k]) : l[k])) });
    /** What every shader that looks into this sky needs (the clouds below it, too). */
    const look = { uSkyA: { value: null }, uSkyB: { value: null }, uHaze: { value: new THREE.Vector4(0, 0, 1, 0) } };
    const lit = { uLight: { value: 1 }, uTint: { value: v3(TINT[id] ?? [1, 1, 1]) }, uFade: { value: 0 } };
    const layers = { uR: { value: air.R }, uTau: list('tau'), uH: list('H'), uW: list('w'), uP: { value: air.layers.map((l) => new THREE.Vector4(l.g, l.back, l.mix, l.ray ? 1 : 0)) }, uAgain: { value: v3(againOf(id)) } };
    const h = air.layers.find((l) => !l.ray);
    look.uHaze.value.set(h.g, h.back, h.mix, 0);
    const mapU = { ...layers, uSunMu: { value: 0 }, uMean: { value: new THREE.Vector3() }, uReach: { value: 8 * Math.max(...air.layers.slice(0, 2).map((l) => l.H)) }, uFloor: { value: -3 * air.layers[0].H } };
    let tier = 'medium', size = MAP.medium, madeFor = NaN, sunAlt = -90, away = true;
    const targets = [null, null], maps = [], geometry = new THREE.IcosahedronGeometry(1, 3), all = [];
    const keep = (m) => { all.push(m); return m; };

    if (!venus) {
        for (const haze of [false, true]) {
            const m = keep(new THREE.ShaderMaterial({ name: `place.air${haze ? 'B' : 'A'}`, uniforms: mapU, vertexShader: QUAD_VERT, fragmentShader: SKYMAP_FRAG, defines: { STEPS: 28, ...(haze ? { HAZE: '' } : {}) }, depthTest: false, depthWrite: false, toneMapped: false }));
            m.userData.offscreen = true;
            maps.push(m);
        }
    }
    const ringU = ringed ? {
        uRings: { value: null }, uRingSpan: { value: new THREE.Vector4(RING_SYSTEMS[id].inner, RING_SYSTEMS[id].outer, 1, SHAPES[id].flattening ?? 0) }, uRingPole: { value: new THREE.Vector3(0, 0, 1) },
        uRingLight: { value: v3(ringed).multiplyScalar(ringed[3]) },
    } : {};
    const common = { ...film, ...axes, ...look, ...lit, ...ringU, uAirTau: { value: v3([0, 1, 2].map((c) => air.layers.reduce((s, l) => s + l.tau[c], 0))) } };
    const make = (name, frag, more) => keep(new THREE.ShaderMaterial({ name, uniforms: common, vertexShader: DOME_VERT, fragmentShader: frag, side: THREE.BackSide, depthWrite: false, ...more }));
    const dome = new THREE.Mesh(geometry, null);
    if (venus) {
        Object.assign(common, { uDay: { value: 1 }, uFlow: { value: new THREE.Vector2() } });
        dome.material = make('place.sky', VENUS_FRAG, { transparent: true });
        dome.renderOrder = -52;                              // (over the stars, the Sun and all the planets: nothing of them is ever seen from here)
    } else {
        dome.material = make('place.sky', DOME_FRAG, { transparent: false });
        dome.renderOrder = -100;
    }
    const domes = [dome];
    if (ringed) {
        const rings = new THREE.Mesh(geometry, make('place.rings', DOME_FRAG, { defines: { RINGS: '' }, transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
        rings.renderOrder = -57.8;
        domes.push(rings);
    }
    for (const d of domes) { d.frustumCulled = false; d.matrixAutoUpdate = false; group.add(d); }
    // (Linked with the rest, never drawn: render/context.js compile.)
    const standIn = new THREE.Group();
    standIn.visible = false;
    for (const m of maps) standIn.add(new THREE.Mesh(geometry, m));
    group.add(standIn);

    function setQuality(name) {
        tier = MAP[name] ? name : 'medium';
        size = MAP[tier];
        for (const m of maps) if (m.defines.STEPS !== size[2]) { m.defines.STEPS = size[2]; m.needsUpdate = true; }
        madeFor = NaN;
    }
    function ensure() {
        if (venus) return;
        for (let i = 0; i < 2; i++) {
            if (targets[i]?.width === size[0] && targets[i].height === size[1]) continue;
            targets[i]?.dispose();
            targets[i] = new THREE.WebGLRenderTarget(size[0], size[1], { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
        }
        look.uSkyA.value = targets[0].texture;
        look.uSkyB.value = targets[1].texture;
        if (ringed) ringU.uRings.value ??= ringTexture(id);
    }

    return {
        object3d: group, lit, layers,
        /** What a shader needs that looks into this sky. */
        look: venus ? { uDay: common.uDay, uFlow: common.uFlow } : look,
        /** Venus: how much light comes down. */
        get day() { return venus ? common.uDay.value : 1; },
        /** @param {import('../core/types.js').Snapshot} snap @param {THREE.Vector3} pole the planet's axis, local */
        apply(snap, pole) {
            sunAlt = snap.observer.sunAltDeg;
            if (!venus) lit.uLight.value = exposureAt(id, sunAlt);
            if (venus) {
                // Sixty kilometres of cloud: the light goes with the Sun's height and stays for a while after it has set; never quite night to the eye.
                const s = Math.sin(Math.max(sunAlt, -14) * DEG);
                common.uDay.value = 0.10 + 0.46 * Math.pow(Math.max(0, (s + 0.24) / 1.24), 0.55);
            }
            if (ringed && pole) {
                ringU.uRingPole.value.copy(pole);
                ringU.uRingLight.value.fromArray(ringed).multiplyScalar(ringed[3] * Math.min(1, RING_MOST / lit.uLight.value));
                const sp = Math.min(1, Math.abs(pole.z)), f = 1 - (SHAPES[id].flattening ?? 0);
                ringU.uRingSpan.value.z = 1 / Math.sqrt(1 - sp * sp + (sp * sp) / (f * f));
            }
        },
        /** @returns {boolean} true when the sky's light has been made anew */
        update(blend, timeS, flows) {
            away = false;
            lit.uFade.value = blend;
            if (venus) {
                // (The clouds overhead go round the planet in four days; down here one sees them creep.)
                if (flows) common.uFlow.value.set((timeS * 0.0035) % 512, (timeS * 0.0006) % 512);
                return false;
            }
            ensure();
            if (Math.abs(sunAlt - madeFor) < MOVED) return false;
            madeFor = sunAlt;
            mapU.uSunMu.value = Math.sin(sunAlt * DEG);
            mapU.uMean.value.fromArray(meanSky(id, sunAlt));
            for (let i = 0; i < 2; i++) pass(maps[i], targets[i]);
            return true;
        },
        setQuality,
        /** Gives the card its memory back; the next update makes all anew. */
        rest() {
            if (away) return;
            away = true;
            for (let i = 0; i < 2; i++) { targets[i]?.dispose(); targets[i] = null; }
            if (ringed) { ringU.uRings.value?.dispose(); ringU.uRings.value = null; }
            look.uSkyA.value = look.uSkyB.value = null;
            madeFor = NaN;
        },
        dispose() { this.rest(); geometry.dispose(); for (const m of all) m.dispose(); },
    };
}
