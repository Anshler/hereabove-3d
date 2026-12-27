/**
 * The open sea and its surf in the sky view, a part of render/scenery.js that is loaded with the first shore waves come to
 * (geo/surf.js; the physics: geo/waves.js; the look: shaders/sea.glsl.js). Medium tier up: on low the terrain draws the water.
 * The waves run in real time, like the rain: a clock that stands still or flies does not touch them.
 */
import * as THREE from 'three';
import { SECTORS } from '../geo/scenery.js';
import { FETCH_N, SWELLS, TRAINS_MOST, seaState, swellAt, trainOf, runUp } from '../geo/waves.js';
import { SEA_VERT, SEA_FRAG } from './shaders/sea.glsl.js';
import { seenFrom } from './town.js';

const DEG = Math.PI / 180, SECTOR = 360 / SECTORS;
/** The trains of waves drawn, per tier. */
const TRAINS = { low: 6, medium: 9, high: TRAINS_MOST, max: TRAINS_MOST };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
/** sRGB bytes → light. */
const light = (out, rgb, k) => { rgb.forEach((v, i) => out.setComponent(i, k * (v / 255) ** 2.2)); return out; };

/** @param {object} kit see render/scenery.js */
export function createSea(kit) {
    const { rc, uniforms } = kit, V4 = () => new THREE.Vector4(), heights = new Uint8Array(4 * FETCH_N * FETCH_N);
    const map = new THREE.DataTexture(heights, FETCH_N, FETCH_N, THREE.RGBAFormat, THREE.UnsignedByteType);
    map.minFilter = map.magFilter = THREE.LinearFilter;
    const own = {
        uShore: { value: null }, uSeaH: { value: map }, uLace: { value: null }, uSea: { value: V4() }, uSeaM: { value: V4() }, uSeaT: { value: 0 }, uSeaCol: { value: V4() }, uSandCol: { value: new THREE.Vector3() }, uWay: { value: new THREE.Vector2() }, uAfloat: { value: 0 }, uFree: { value: 0 }, uGrow: { value: 0 },
        uTrain: { value: Array.from({ length: TRAINS_MOST }, V4) }, uThen: { value: Array.from({ length: TRAINS_MOST }, V4) },
    };
    const made = (name, laid, more) => kit.material(name, SEA_VERT, SEA_FRAG, { uniforms: { ...uniforms, ...own, uLaid: { value: laid } }, ...more });
    // (Laid over the ground; the mirror strength in the picture's alpha stays the ground's.)
    const laid = { depthWrite: false, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor };
    const openMat = made('scenery.sea', 0, {}), edgeMat = made('scenery.surf', 1, laid), washMat = made('scenery.wash', 1, laid);
    washMat.defines.FILM = 1;
    const object3d = new THREE.Group(), standIns = [openMat, washMat].map((m) => new THREE.Mesh(new THREE.BufferGeometry(), m)), fwd = new THREE.Vector3(), train = [0, 0, 0, 0];
    object3d.name = 'scenery.sea';
    let coast = null, at = null, weather = null, state = null, meshes = [], last = 0, key = '', hour = 0, eyeM = 1.7;
    const wedge = [0, 0], spin = new Float64Array(TRAINS_MOST), pace = new Float64Array(TRAINS_MOST);
    const setTrains = (tier) => { for (const m of [openMat, edgeMat, washMat]) { m.defines.TRAINS = TRAINS[tier] ?? 9; m.needsUpdate = true; } };
    setTrains(kit.tier());

    /** @param {(() => void)[]} [later] what it held goes to this list, to be let go of there */
    function clear(later = null) {
        const old = [...object3d.children.map((m) => m.geometry), own.uShore.value].filter(Boolean), go = () => { for (const x of old) x.dispose(); };
        object3d.clear();
        own.uShore.value = coast = state = null;
        meshes = [];
        key = '';
        if (later) later.push(go); else go();
    }

    function prepare(site) {
        const c = site.coast ?? null;
        if (!c) return null;
        const { mesh, shore } = c, n = Math.sqrt(shore.length / 4), t = new THREE.DataTexture(shore, n, n, THREE.RGBAFormat, THREE.HalfFloatType);
        t.minFilter = t.magFilter = THREE.LinearFilter;
        t.needsUpdate = true;
        const pos = new THREE.BufferAttribute(mesh.pos, 3), index = new THREE.BufferAttribute(mesh.index, 1);
        const made1 = mesh.groups.map(([a, len], i) => {
            const g = kit.geometry(), open = i < SECTORS;
            g.setAttribute('position', pos);
            g.setIndex(index);
            g.setDrawRange(a, len);
            const m = new THREE.Mesh(g, open ? openMat : i === SECTORS ? washMat : edgeMat);
            m.name = `scenery.sea.${i}`;
            m.frustumCulled = m.matrixAutoUpdate = false;
            m.renderOrder = open ? -48.6 : -47.95;       // before the ground it hides; over the ground it lies on
            m.userData.some = len > 0;
            return m;
        });
        let taken = false;
        const loosen = () => { t.dispose(); for (const m of made1) m.geometry.dispose(); };
        return {
            geometries: made1.map((m) => m.geometry), meshes: made1, textures: [t], loosen,
            drop() { if (!taken) loosen(); taken = true; },
            /** @param {boolean} [step] the same sea from a few steps on: it does not rise anew, and its waves are where they were (shaders/sea.glsl.js counts from the walk) */
            take(step, later) {
                clear(later);
                taken = true;
                coast = c;
                at = site;
                own.uShore.value = t;
                meshes = made1;
                object3d.add(...meshes);
                if (coast.lace && !own.uLace.value) {
                    const m = Math.sqrt(coast.lace.length / 2), l = own.uLace.value = new THREE.DataTexture(coast.lace, m, m, THREE.RGFormat, THREE.UnsignedByteType);
                    l.wrapS = l.wrapT = THREE.RepeatWrapping;
                    l.minFilter = THREE.LinearMipmapLinearFilter;
                    l.magFilter = THREE.LinearFilter;
                    l.generateMipmaps = true;
                    l.anisotropy = 8;
                    l.needsUpdate = true;
                }
                light(own.uSandCol.value, coast.sand, 1.15);
                const [r, , b] = coast.water;
                // (The satellite's water has the sky's light on it and the air's: what is left without it is little. A brown sea is murky, a blue one clear.)
                light(own.uSeaCol.value, coast.water, 0.55);
                own.uSeaCol.value.w = clamp(1.8 + 6 * (r - b * 0.45) / (b + 1), 1.4, 7);
                coast.waves.forEach((v, i) => { heights[4 * i + 2] = v; });
                own.uSea.value.x = coast.level;
                own.uAfloat.value = coast.afloat ? 1 : 0;
                own.uGrow.value = mesh.grow;
                own.uFree.value = coast.free ? 1 : 0;
                if (!step) own.uSea.value.w = 0;
                sea();
            },
        };
    }
    function install(site) { const p = prepare(site); if (p) p.take(); else clear(); }

    /** The sea the weather makes; its waves go on from where they are. */
    function sea() {
        if (!coast) return;
        const w = { windMs: weather?.windMs ?? 3, windDeg: weather?.windDeg ?? 250 }, k = `${w.windMs.toFixed(1)},${Math.round(w.windDeg / 3)},${hour}`;
        if (k === key) return;
        key = k;
        state = seaState(coast, w, swellAt(at.lat, at.lon, hour * 36e5), heights);
        map.needsUpdate = true;
        const run = runUp(state.hs, state.t);
        own.uSea.value.y = state.t;
        own.uSeaM.value.set(state.swell, state.wind, run, 2.2 * Math.sqrt(2 * run * 14 / 9.81));
        for (let i = 0; i < TRAINS_MOST; i++) {
            trainOf(i, state, coast.from, w.windDeg, train);
            const u = own.uTrain.value[i];
            u.set(train[0], train[1], u.z, train[3]);
            pace[i] = train[2];
            own.uThen.value[i].set(Math.cos(0.6 * pace[i]), Math.sin(0.6 * pace[i]), Math.cos(1.3 * pace[i]), Math.sin(1.3 * pace[i]));
        }
        // (The swell's way and the wind's, by how much of the height is whose.)
        const own1 = own.uTrain.value[0], blown = own.uTrain.value[SWELLS], e = own1.w ** 2, f = blown.w ** 2 * 1.7;
        own.uWay.value.set(own1.x * e + blown.x * f, own1.y * e + blown.y * f).multiplyScalar(1 / (2 * Math.PI * (e + f + 1e-9)));
        rc.invalidate();
    }

    function update(fi, eye) {
        eyeM = eye;
        const ice = uniforms.uFrost.value.z, now = fi.timeS || 0, dt = clamp(now - last, 0, 0.1), u = own.uSea.value;
        last = now;
        if (coast && Math.round(fi.tMs / 36e5) !== hour) { hour = Math.round(fi.tMs / 36e5); sea(); }
        object3d.visible = !!coast && !!state && ice < 0.3;
        if (!object3d.visible) return;
        if ((u.w = Math.min(1 - ice / 0.3, u.w + (kit.reducedMotion ? 1 : dt / 2.5))) < 1 - ice / 0.3) rc.invalidate();      // (its rise needs frames, also where nothing else moves)
        if (!kit.reducedMotion) {
            u.z = (u.z + dt / state.t) % 4096;
            own.uSeaT.value = (own.uSeaT.value + dt) % 3600;
            for (let i = 0; i < TRAINS_MOST; i++) own.uTrain.value[i].z = spin[i] = (spin[i] + dt * pace[i]) % (2 * Math.PI);
        }
        const cam = fi.camera || rc.camera;
        cam.getWorldDirection(fwd);
        const up = fwd.dot(uniforms.uUp.value), az = Math.atan2(fwd.dot(uniforms.uEast.value), fwd.dot(uniforms.uNorth.value)) / DEG, half = Math.atan(Math.tan(cam.fov * DEG / 2) * Math.hypot(1, cam.aspect)) / DEG, flat = Math.sqrt(Math.max(1 - up * up, 0)), s = Math.sin(half * DEG) / Math.max(flat, 1e-3);
        const [mid, reach] = seenFrom(uniforms.uEye.value, az, Math.asin(clamp(Math.abs(up), 0, 1)) / DEG + half > 84 || s >= 1 ? 180 : Math.asin(s) / DEG + 4, wedge);
        for (let i = 0; i < meshes.length; i++) meshes[i].visible = meshes[i].userData.some && (i >= SECTORS || Math.abs(((mid - (i + 0.5) * SECTOR) % 360 + 540) % 360 - 180) <= reach + SECTOR / 2);
    }

    return {
        object3d, standIns, prepare, install, clear, update,
        setWeather(w) { weather = w; sea(); },
        setQuality(tier) { setTrains(tier); if (tier === 'low') clear(); },
        /** The waves move by themselves; behind the town, a kilometre off, nobody sees it. */
        get animating() { return !!coast && object3d.visible && coast.m < 250 + 60 * eyeM; },
        /** What is heard of them: height (m), period (s), how far off (m); or null. */
        get heard() { return coast && state && object3d.visible ? { hs: state.hs, t: state.t, m: coast.m } : null; },
        dispose() { clear(); map.dispose(); own.uLace.value?.dispose(); },
    };
}
