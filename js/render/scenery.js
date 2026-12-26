/**
 * The sky view's real surroundings: terrain, buildings, streets, water and lamps around the viewer,
 * from open map data (geo/scenery.js), drawn over the plain ground. Loaded by render/ground.js the
 * first time the sky view needs it; it owns the scenery worker.
 *
 * The viewer only moves up and down, so the meshes are static and pre-sorted near to far: a frame
 * draws the azimuth sectors in view (at most six draw calls) and sets a few uniforms. The skyline for
 * labels, picking and the flare comes from the worker and follows the eye height.
 *
 * States: 'off' (layer off, globe, Mars), 'loading', 'ready', 'none' (no data or no network).
 */
import * as THREE from 'three';
import { SUN_INTENSITY } from './bodies.js';
import { SECTORS, DETAIL, HILLS, GROUND_N, WALLS_N, MAX_LAT } from '../geo/scenery.js';
import { createSunShadow, SUN_TAPS } from './sunshadow.js';
import { createIrradiance } from './irradiance.js';
import { DETAIL_N } from '../geo/detail.js';
import { createTown } from './town.js';
import { createFlora } from './flora.js';
import { TERRAIN_VERT, TERRAIN_FRAG, BUILDING_VERT, BUILDING_FRAG, DEPTH_FRAG, GLOW_VERT, GLOW_FRAG, LAMP_VERT, LAMP_FRAG } from './shaders/scenery.glsl.js';

const DEG = Math.PI / 180;
export const EYE_M = 1.7;
/** Shadow and mirror samples per tier. */
const STEPS = { low: 0, medium: 14, high: 22, max: 32 };
/** Samples of lamplight in the mist per tier. */
const AIR = { low: 0, medium: 5, high: 7, max: 12 };
/** Asked for soon after another, a place must stay put this long before its tiles are fetched (skimming through places costs nothing). */
const SETTLE_MS = 450;
const REVEAL_S = 3.2;
/** How far the neighbourhood alone may show (uReveal). */
const HOLD = 0.62;
const SECTOR = 360 / SECTORS;

/**
 * The colour of each hour, by the Sun's altitude (degrees), blended between rows: sky light · the low mist's
 * light · the glow left where the Sun went · grade of the shadows, of the lights, and the lift of the
 * blacks · saturation · how softly bright things bleed.
 */
const HOURS = [
    [-18, 0.044, 0.074, 0.140, 0.002, 0.004, 0.008, 0, 0, 0, 0.76, 0.98, 1.28, 1.15, 1.00, 0.84, 0.0008, 0.0020, 0.0052, 1.24, 1.0],
    [-9, 0.056, 0.082, 0.164, 0.004, 0.006, 0.013, 0.080, 0.036, 0.046, 0.74, 0.96, 1.30, 1.14, 0.99, 0.86, 0.0006, 0.0018, 0.0052, 1.28, 1.0],
    [-4, 0.148, 0.178, 0.312, 0.011, 0.009, 0.016, 0.310, 0.135, 0.075, 0.78, 0.96, 1.25, 1.14, 0.99, 0.84, 0.0010, 0.0022, 0.0055, 1.18, 1.0],
    [0.5, 0.300, 0.318, 0.490, 0.020, 0.011, 0.008, 0.600, 0.240, 0.090, 0.80, 0.93, 1.27, 1.17, 0.97, 0.76, 0.0020, 0.0024, 0.0066, 1.34, 0.9],
    [7, 0.520, 0.560, 0.840, 0.022, 0.012, 0.004, 0.440, 0.190, 0.065, 0.86, 0.91, 1.22, 1.17, 0.98, 0.76, 0.0024, 0.0030, 0.0080, 1.38, 0.8],
    [22, 0.545, 0.700, 0.980, 0, 0, 0, 0, 0, 0, 0.87, 0.94, 1.14, 1.11, 1.00, 0.86, 0.0015, 0.0025, 0.0070, 1.34, 0.5],
    [60, 0.555, 0.720, 1.020, 0, 0, 0, 0, 0, 0, 0.88, 0.94, 1.12, 1.10, 1.00, 0.86, 0.0015, 0.0025, 0.0070, 1.32, 0.42],
];
function hourAt(alt, out) {
    let i = 0;
    while (i < HOURS.length - 2 && alt > HOURS[i + 1][0]) i++;
    const a = HOURS[i], b = HOURS[i + 1], t = Math.min(1, Math.max(0, (alt - a[0]) / (b[0] - a[0]))), u = t * t * (3 - 2 * t);
    for (let k = 1; k < a.length; k++) out[k - 1] = a[k] + (b[k] - a[k]) * u;
    return out;
}

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/**
 * @param {object} rc RenderContext
 * @param {{shared:Record<string, {value:any}>, onChange:() => void, onSkyline:(altDeg:Float32Array|null) => void,
 *   reducedMotion?:boolean}} deps `shared`: ground.js's light uniforms (the same objects)
 */
export function createScenery(rc, { shared, onChange, onSkyline, reducedMotion = false }) {
    const root = new THREE.Group(), group = new THREE.Group(), stage = new THREE.Group();
    root.name = 'ground.scenery';
    group.name = 'scenery.place';
    group.visible = false;
    stage.name = 'scenery.stage';                            // where new meshes are uploaded, drawing nothing
    root.add(group, stage);

    const own = {
        uKeyDir: { value: new THREE.Vector3(0, 0, 1) },
        uKeyCol: { value: new THREE.Vector3() },
        uKeyGlint: { value: new THREE.Vector3() }, uKeyDisc: { value: new THREE.Vector3() },
        uKeyHigh: { value: new THREE.Vector3() },
        uAmbient: { value: new THREE.Vector3() },
        uBounce: { value: new THREE.Vector3() },
        uGlow: { value: new THREE.Vector4(1, 0, 0, 0) },
        uGlowCol: { value: new THREE.Vector3() },
        uNightK: { value: 0 },
        uLateK: { value: 1 },
        uReveal: { value: 0 },
        uWet: { value: 0 },
        uSnow: { value: 0 },
        uOpaque: { value: 0 },
        uEnter: { value: 0 },
        uRect: { value: new THREE.Vector4() },
        uSeed: { value: 0 },
        uCoverN: { value: null }, uCoverF: { value: null }, uReliefN: { value: null }, uReliefF: { value: null },
        uMapM: { value: new THREE.Vector4(512, 0.5, 4800, 4.7) },
        uTopM: { value: 0 },
        uPxPerRad: { value: 900 },
        uHills: { value: null },
        uGroundN: { value: null }, uWalls: { value: null },
        uDetail: { value: null },
        uWave: { value: new THREE.Vector3(0, 0, 0.5) },
        uPave: { value: new THREE.Vector4(1.2, 0.6, 0.22, 0.5) },
        uStraw: { value: 0 },                                // how dry the grass is (render/flora.js)
        uKeyAzAlt: { value: new THREE.Vector2(0, 90) },
    };
    /** ground.js's uniforms this module fills: the air, which the plain ground and the sky's veil share. */
    const { uEyeM, uMist, uMistCol, uMistKey, uKeyW } = shared;
    const uniforms = { ...shared, ...own };
    const shadows = createSunShadow(rc, uniforms), light = createIrradiance(rc, uniforms);
    let tier = 'medium';
    const material = (name, vertexShader, fragmentShader, more = {}) => new THREE.ShaderMaterial({
        name, uniforms, vertexShader, fragmentShader, defines: { SHADOW_STEPS: STEPS[tier], AIR_STEPS: AIR[tier], SUN_TAPS: SUN_TAPS[tier], ...(tier === 'low' ? {} : { GI: 1 }) },
        transparent: true, depthWrite: true, depthTest: true,
        blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
        blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor, ...more,
    });
    const terrainMat = material('scenery.terrain', TERRAIN_VERT, TERRAIN_FRAG);
    const buildingMat = material('scenery.buildings', BUILDING_VERT, BUILDING_FRAG);
    const lampMat = material('scenery.lamps', LAMP_VERT, LAMP_FRAG, { depthWrite: false });
    const glowMat = material('scenery.glow', GLOW_VERT, GLOW_FRAG, { depthWrite: false, side: THREE.DoubleSide });
    const materials = [terrainMat, buildingMat, glowMat, lampMat];
    const depthOf = (m) => new THREE.ShaderMaterial({
        name: `${m.name}.depth`, uniforms, vertexShader: m.vertexShader, fragmentShader: DEPTH_FRAG, transparent: true, colorWrite: false, toneMapped: false,
    });
    const terrainDepth = depthOf(terrainMat), buildingDepth = depthOf(buildingMat);
    const glowDome = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 16, 0, Math.PI * 2, 0, Math.PI / 2 + 0.1).rotateX(Math.PI / 2), glowMat);
    glowDome.name = 'scenery.glow';
    glowDome.frustumCulled = false;
    glowDome.matrixAutoUpdate = false;
    glowDome.renderOrder = -47.5;                            // after what hides it
    group.add(glowDome);
    // Hidden stand-ins, so rc.compile() links the programs while the tiles download (warm(), and every
    // tier switch): linking them at the first draw froze the page for over a second on Direct3D.
    const standIns = new THREE.Group();
    standIns.visible = false;
    standIns.add(new THREE.Mesh(new THREE.BufferGeometry(), terrainMat), new THREE.Mesh(new THREE.BufferGeometry(), buildingMat),
        new THREE.Points(new THREE.BufferGeometry(), lampMat));
    group.add(standIns);
    let warmP = Promise.resolve();

    /**
     * Further parts of the surroundings (plants, …), each its own module: `{object3d, standIns?, install(site),
     * clear(), setQuality(tier), casters?, throwers? (stand-ins for casters that come later), update?(fi, eyeM), dispose}`. Made with this kit: `material` gives a
     * ShaderMaterial with every uniform of FRAG_HEAD and the scenery's blending; `own` may add uniforms.
     */
    const extra = [];
    const kit = {
        rc, uniforms, reducedMotion, tier: () => tier,
        /** What throws shadows looks different now (its picture has come, its leaves have fallen). */
        recast() { shadows.redo(); light.nudge(); },
        material(name, vert, frag, more = {}) { const m = material(name, vert, frag, more); extra.push(m); return m; },
    };
    const parts = [createTown(kit), createFlora(kit)];
    for (const p of parts) { group.add(p.object3d); if (p.standIns) standIns.add(p.standIns); }
    const kept = new Set([standIns, glowDome, ...parts.map((p) => p.object3d)]);
    // The passes beside the picture need their programs as early: depth first, the shadow atlas, the light probes (none on low).
    const buildingStandIn = new THREE.Mesh(new THREE.BufferGeometry(), buildingMat);
    for (const m of [terrainDepth, buildingDepth, shadows.materialFor({ mesh: buildingStandIn }), ...parts.flatMap((p) => p.throwers ?? p.casters ?? []).map((c) => shadows.materialFor(c))]) {
        standIns.add(new THREE.Mesh(new THREE.BufferGeometry(), m));
    }
    const probes = new THREE.Mesh(new THREE.BufferGeometry(), light.material);
    standIns.add(probes);

    let weather = null;
    const hour = new Float64Array(20), tmp = new THREE.Vector3(), open = new THREE.Vector3(), bounce = new THREE.Vector3();
    /** The grade and the air of the moment, read by rc.setMood every frame (render/postfx.js). */
    const mood = {
        k: 0, opaque: false, shadow: new THREE.Vector3(1, 1, 1), light: new THREE.Vector3(1, 1, 1), lift: new THREE.Vector3(), sat: 1, glow: 0,
        seed: own.uSeed, beam: new THREE.Vector3(), cast: uniforms, mist: new THREE.Vector3(), up: null, east: null, north: null, eyeM: EYE_M,
    };

    /** Everything built for the current place; disposed together. */
    let place = null;
    let state = 'off', key = '', posted = '', spot = '', wanted = null, id = 0;
    let worker = null, building = false, asked = -1e9;
    let maxEyeM = 90, askedEye = EYE_M, eyeM = EYE_M, lastEye = EYE_M, lineEye = EYE_M, linePending = false;
    let revealing = false, serial = 0, hills = null, line = null, retryT = 0, tries = 0, hushed = false;
    /** What is wrong, for the notice on screen: null | 'offline' | 'none' | 'map' | 'terrain' | 'colour'. */
    let problem = null;

    function setState(s) {
        if (s === state) return;
        state = s;
        onChange();
    }

    // ---- worker ---------------------------------------------------------------------------------

    function ensureWorker() {
        if (worker) return worker;
        try {
            worker = new Worker(new URL('../geo/scenery-worker.js', import.meta.url), { type: 'module', name: 'scenery' });
        } catch {
            return null;
        }
        worker.addEventListener('message', ({ data }) => {
            building = !!data.building;
            if (building || data.id !== id) return;                      // another place was asked for since
            if (data.error) { failed(); return; }
            if (data.site) warmP.then(() => { if (data.id === id) install(data.site, data.skyline, data.hills, data.missing, !!data.partial, posted); });
            else if (data.skyline) {                             // (or only word that nothing is being built any more)
                linePending = false;
                lineEye = data.eyeM;
                onSkyline(line = data.skyline);
                adapt();
            }
        });
        worker.addEventListener('error', (e) => {
            e.preventDefault?.();
            worker?.terminate();
            worker = null;
            building = false;
            linePending = false;
            if (state === 'loading' || place?.partial || key !== (place ? place.key : '')) failed();
        });
        return worker;
    }

    /** Nothing came: the plain ground, a word on screen, and another try later (or at once when the network is back). */
    function failed() {
        const why = globalThis.navigator?.onLine === false ? 'offline' : 'none', now = place ? 'ready' : 'none';
        const news = why !== problem || now !== state || !!place?.partial;
        key = '';
        problem = why;
        // The old quality of the same place, or its neighbourhood, may still be there: that much is shown for good.
        if (place) place.partial = false;
        linePending = false;
        if (news) {
            state = '';                                      // the same state with another reason is news too
            setState(now);
            rc.invalidate();
        }
        later();
    }

    /** Asks again for a place that is missing something, ever less often. */
    function later() {
        clearTimeout(retryT);
        if (tries >= 5) return;
        retryT = setTimeout(() => { if (wanted && problem) { hushed = true; retry(); } }, 8000 * 2.5 ** tries++);
    }

    /** Asks again now (the notice's button, the network coming back). */
    function retry() {
        if (!wanted) return;
        key = '';
        want(wanted);
    }
    // A lost context takes the atlas and the probes with it. They are let go while it is lost (every GL call is a no-op
    // then) and made anew at once afterwards, also when the light stands still.
    const offLost = rc.onContextLost?.(() => {
        shadows.release();
        light.release();
        for (const t of Object.values(waiting?.maps ?? {})) t.dispose();
        for (const m of waiting?.made ?? []) m.geometry.dispose();
    });
    const offRestored = rc.onContextRestored?.(() => { light.reset(); rc.invalidate(); });
    const onOnline = () => { if (problem) { tries = 0; retry(); } };
    globalThis.addEventListener?.('online', onOnline);

    // ---- a place's GPU data ---------------------------------------------------------------------

    const attribute = (array, n, normalized) => new THREE.BufferAttribute(array, n, normalized);

    /** Two meshes over one indexed geometry: the sectors in view are one or two runs of its index. Each with its depth-only twin. */
    function runs(name, attrs, index, mat, order, depth) {
        const idx = attribute(index, 1);
        return [0, 1].map((i) => {
            const g = new THREE.BufferGeometry();
            for (const [k, a] of Object.entries(attrs)) g.setAttribute(k, a);
            g.setIndex(idx);
            const m = new THREE.Mesh(g, mat);
            m.name = `${name}.${i}`;
            m.frustumCulled = false;
            m.matrixAutoUpdate = false;
            m.renderOrder = order;
            group.add(m);
            const d = m.userData.depth = new THREE.Mesh(g, depth);
            d.name = `${name}.${i}.depth`;
            d.frustumCulled = false;
            d.matrixAutoUpdate = false;
            d.renderOrder = -200;
            group.add(d);
            return m;
        });
    }

    /** A caster over all of a run's index (the runs show only what is in view). */
    function whole(run) {
        const g = new THREE.BufferGeometry();
        for (const [k, a] of Object.entries(run.geometry.attributes)) g.setAttribute(k, a);
        g.setIndex(run.geometry.index);
        const m = new THREE.Mesh(g, run.material);
        return m;
    }

    function coverTexture({ cover, n }) {
        const t = new THREE.DataTexture(cover, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.magFilter = THREE.LinearFilter;
        t.generateMipmaps = true;
        t.anisotropy = tier === 'low' ? 1 : 8;
        t.needsUpdate = true;
        return t;
    }

    function reliefTexture({ relief, n }) {
        const t = new THREE.DataTexture(relief[0], n, n, THREE.RGFormat, THREE.HalfFloatType);
        t.mipmaps = relief.map((data, i) => ({ data, width: n >> i, height: n >> i }));
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.magFilter = THREE.LinearFilter;
        t.generateMipmaps = false;
        t.needsUpdate = true;
        return t;
    }

    /** Stand-ins still to be drawn once (warm()). */
    const dry = [], SPECK = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    let rehearsed = false;
    /** What a new site still has to do, one piece a frame: uploads into the stage, the change-over, the parts. */
    let jobs = [];

    /**
     * Takes a site from the worker. Its buffers and textures go to the graphics card one a frame while the old place
     * (or the mist) is still shown, then everything changes over at once: a million triangles in one frame would be
     * a visible hitch in the middle of the flight down.
     * @param {boolean} partial only the neighbourhood so far; the rest follows (scenery-worker.js)
     * @param {string} of the request it answers (want()'s key)
     */
    function install(site, skyline, terrainLine, missing, partial, of) {
        const tr = site.terrain, b = site.buildings, made = [], from = group.children.length;
        const terrain = runs('scenery.terrain', {
            position: attribute(tr.pos, 3), aNormal: attribute(tr.normal, 4, true), aTone: attribute(tr.tone, 4, true),
        }, tr.index, terrainMat, -48, terrainDepth);
        const attrs = b && { position: attribute(b.pos, 3), aWall: attribute(b.wall, 4), aTone: attribute(b.tone, 4, true), aFace: attribute(b.face, 4) };
        // Buildings first: they hide much of the terrain, whose shading is dearer.
        const buildings = b ? runs('scenery.buildings', attrs, b.index, buildingMat, -49, buildingDepth) : [];
        const close = b ? runs('scenery.close', attrs, b.index, buildingMat, -49.5, buildingDepth).slice(0, 1) : [];
        if (b) group.remove(...group.children.slice(-2));    // one run is enough here
        let lamps = null;
        if (site.lamps.length) {
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', attribute(new Float32Array(site.lamps.length / 4 * 3), 3));
            g.setAttribute('aLamp', attribute(site.lamps, 4));
            lamps = new THREE.Points(g, lampMat);
            lamps.name = 'scenery.lamps';
            lamps.frustumCulled = false;
            lamps.renderOrder = -47;
            group.add(lamps);
        }
        const caster = b ? whole(buildings[0]) : null;
        made.push(...group.children.slice(from));
        for (const m of made) { group.remove(m); if (!m.isPoints) m.geometry.setDrawRange(0, 0); }
        const hillMap = new THREE.Data3DTexture(tr.hills, HILLS.az, HILLS.r, HILLS.dir);
        hillMap.format = THREE.RedFormat;
        hillMap.minFilter = hillMap.magFilter = THREE.LinearFilter;
        hillMap.wrapS = hillMap.wrapR = THREE.RepeatWrapping;
        hillMap.unpackAlignment = 1;
        hillMap.needsUpdate = true;
        const bare = new THREE.DataTexture(site.near.ground, GROUND_N, GROUND_N, THREE.RedFormat, THREE.HalfFloatType);
        bare.minFilter = bare.magFilter = THREE.LinearFilter;
        bare.needsUpdate = true;
        const maps = { uCoverN: coverTexture(site.near), uCoverF: coverTexture(site.far), uReliefN: reliefTexture(site.near), uReliefF: reliefTexture(site.far), uHills: hillMap, uGroundN: bare };
        if (site.walls) (maps.uWalls = new THREE.DataTexture(site.walls, WALLS_N, WALLS_N, THREE.RGBAFormat, THREE.UnsignedByteType)).needsUpdate = true;
        if (site.detail) {
            const t = maps.uDetail = new THREE.DataTexture(site.detail, DETAIL_N, DETAIL_N, THREE.RGBAFormat, THREE.UnsignedByteType);
            t.wrapS = t.wrapT = THREE.RepeatWrapping;
            t.minFilter = THREE.LinearMipmapLinearFilter;
            t.magFilter = THREE.LinearFilter;
            t.generateMipmaps = true;
            t.anisotropy = tier === 'low' ? 2 : 8;
            t.needsUpdate = true;
        }
        const up = (t) => () => rc.renderer.initTexture(t);
        drop();                                              // an older site still waiting to be shown
        waiting = { made, maps, caster };
        // One mesh of each geometry is enough to send its buffers: an empty draw range draws nothing.
        const geometries = new Set(), sent = made.filter((m) => { const a = m.geometry.getAttribute('position'); return !m.isPoints && !geometries.has(a) && geometries.add(a); });
        jobs = [
            ...Object.values(maps).map(up), ...sent.map((m) => () => { stage.clear(); stage.add(m); }),
            () => {
                stage.clear();
                waiting = null;
                const again = !!place, seen = own.uReveal.value;     // the same place in another quality, or made whole: no new mist
                clear(again, true);
                for (const m of made) group.add(m);
                for (const [k, t] of Object.entries(maps)) { if (k === 'uDetail') own.uDetail.value?.dispose(); own[k].value = t; }
                if (close[0]) close[0].geometry.setDrawRange(...b.groups[SECTORS]);
                own.uMapM.value.set(site.near.n * site.near.cell, site.near.cell, site.far.n * site.far.cell, site.far.cell);
                own.uTopM.value = Math.max(site.tallest + 40, 60);
                place = { key: of, partial, terrain, buildings, close, lamps, tGroups: tr.groups, bGroups: b?.groups ?? null, bReach: b?.reach ?? null, counts: site.counts, groundM: site.groundM, peak: tr.peak, waterM: site.waterM, shut: site.near.shut };
                if (again) light.nudge(); else light.reset();
                serial++;
                hills = terrainLine;
                own.uRect.value.fromArray(site.rect);
                own.uPave.value.fromArray(site.pave);
                maxEyeM = site.maxEyeM;
                lineEye = EYE_M;
                linePending = false;
                setEye(askedEye);
                own.uReveal.value = again ? seen : 0;
                revealing = own.uReveal.value < 1;
                problem = missing.length ? missing.includes('map') ? 'map' : missing.includes('terrain') ? 'terrain' : 'colour' : null;
                if (problem === 'map' || problem === 'terrain') later(); else tries = 0;
                onSkyline(line = skyline);
                state = '';
                setState('ready');
            },
            ...parts.map((p) => () => p.install(site)),
            () => {
                shadows.setCasters([...(caster ? [{ mesh: caster }] : []), ...parts.flatMap((p) => p.casters ?? [])].filter((c) => c.mesh.geometry.getAttribute('position')));
                shell?.dispose();                            // (three holds on to the arrays of a geometry nobody disposes)
                shell = caster?.geometry ?? null;
                light.nudge();
            },
        ];
        rc.invalidate();
    }

    /** The geometry of all buildings that throws the shadows shown now. */
    let shell = null;
    /** The site in the stage was overtaken before it was shown. */
    let waiting = null;
    function drop() {
        jobs = [];
        stage.clear();
        if (!waiting) return;
        for (const m of waiting.made) m.geometry.dispose();
        for (const t of Object.values(waiting.maps)) t.dispose();
        waiting.caster?.geometry.dispose();
        waiting = null;
    }

    /**
     * @param {boolean} [swap] the next site takes its place in this very step: its parts stay until theirs come
     * @param {boolean} [mid] called by the next site's own jobs, which go on (dropped, its town and plants never came)
     */
    function clear(swap = false, mid = false) {
        if (!mid) drop();
        if (!place) return;
        for (const m of group.children.filter((c) => !kept.has(c))) { m.geometry.dispose(); group.remove(m); }
        if (!swap) { shadows.setCasters([]); shell?.dispose(); shell = null; }
        for (const u of [own.uCoverN, own.uCoverF, own.uReliefN, own.uReliefF, own.uHills, own.uGroundN, own.uWalls]) { u.value?.dispose(); u.value = null; }
        if (!swap) for (const p of parts) p.clear();
        place = null;
        hills = line = null;
        revealing = false;
        if (!swap) onSkyline(null);
    }

    // ---- what to show ---------------------------------------------------------------------------

    /**
     * The place to show, or null for none (layer off, globe view, Mars). The current one stays loaded
     * while hidden, so going back to the sky view is instant.
     * @param {{lat:number, lon:number, skipDem?:string[]}|null} at
     */
    function want(at) {
        const hush = hushed;                                 // a try nobody asked for: nothing changes on screen until it succeeds
        hushed = false;
        wanted = at;
        if (!at) {
            clearTimeout(retryT);
            if (state === 'loading' || key !== (place ? place.key : '')) { id++; worker?.postMessage({ op: 'cancel' }); key = place ? place.key : ''; }
            setState('off');
            return;
        }
        const here = `${at.lat.toFixed(4)},${at.lon.toFixed(4)}`, k = `${here},${tier}`;
        if (k === key) { if (state === 'off') setState(place ? 'ready' : 'loading'); return; }
        // Another quality of the same place replaces it when it is built; another place starts from nothing.
        const same = place && here === spot;
        if (here !== spot) { tries = 0; problem = null; }
        spot = here;
        key = k;
        id++;
        if (!same) clear();
        if (Math.abs(at.lat) > MAX_LAT) { setState('none'); return; }
        if (!same) { if (!hush || state === 'off') setState('loading'); } else if (state === 'off') setState('ready');
        const mine = id;
        clearTimeout(retryT);
        setTimeout(() => {
            if (mine !== id || !wanted) return;
            // Deep in a build nobody wants any more (seconds, on a slow machine): start afresh.
            if (building) { worker.terminate(); worker = null; building = false; }
            const w = ensureWorker();
            if (!w) { failed(); return; }
            posted = k;
            w.postMessage({ op: 'site', id, lat: at.lat, lon: at.lon, tier, whole: !!same, offline: globalThis.navigator?.onLine === false });
        }, performance.now() - asked < 1500 ? SETTLE_MS : 0);
        asked = performance.now();
    }

    /**
     * The light of the moment, in the local axes.
     * @param {{sun:THREE.Vector3, moon:THREE.Vector3, up:THREE.Vector3, north:THREE.Vector3, east:THREE.Vector3,
     *   sunAltDeg:number, sunExt:ArrayLike<number>, moonK:number, dayGain:number, eclFloor:number, sunVeil:number,
     *   moonVeil:number}} L sunVeil, moonVeil: how much of each the clouds in front of it hold back (render/weather.js);
     *   sunThin, moonThin: the same without the heaps, whose own shadows the shader reads (cloudShade)
     */
    function setLight(L) {
        const s = L.sunAltDeg, w = weather, cloud = w ? Math.min(1, w.low + 0.75 * w.mid * (1 - w.low) + 0.25 * w.high) : 0;
        hourAt(s, hour);
        const clear = (d, altDeg) => {                       // past the hills, which no shadow map reaches
            if (!hills) return 1;
            const az = Math.atan2(d.dot(L.east), d.dot(L.north)) / DEG, h = hills[Math.round(az + 360) % 360];
            return h > 0.4 ? smooth(h - 0.5, h + 0.4, altDeg) : 1;
        };
        const veil = (1 - 0.30 * cloud) * (1 - 0.94 * L.sunThin), sunK = smooth(-0.8, 2.5, s) * L.dayGain * veil, lit = s > -12 ? L.dayGain : 1;
        // Mountains catch the Sun from about two degrees under the valley's horizon: rose and gold.
        const high = smooth(300, 1500, place ? place.peak : 0), glowK = high * smooth(-2.4, 0.4, s) * L.dayGain * veil;
        const key = Math.max(smooth(-0.8, 2.5, s), high * smooth(-2.4, 0.4, s)) * L.dayGain > 0.01 ? L.sun : L.moon;
        const kd = own.uKeyDir.value.set(key.dot(L.east), key.dot(L.north), key.dot(L.up)).normalize();
        own.uKeyAzAlt.value.set(Math.atan2(kd.x, kd.y) / (2 * Math.PI), Math.asin(clamp(kd.z, -1, 1)) / DEG);
        // What of it reaches the viewer (glitter, the beam in the mist); every other spot asks the hill map itself.
        let here = 1;
        if (key === L.sun) {
            const e = L.sunExt, k = 5.7 * sunK * (0.55 + 0.45 * smooth(0, 18, s)), warm = 0.24 + 0.76 * (1 - smooth(3, 32, s));
            here = clear(L.sun, s) * (1 - 0.94 * L.sunVeil) / (1 - 0.94 * L.sunThin);
            own.uKeyCol.value.set(k, k * (1 + (e[1] / e[0] - 1) * warm), k * (1 + (e[2] / e[0] - 1) * warm));
            own.uKeyGlint.value.copy(own.uKeyCol.value).multiplyScalar(3.5 * here);
            own.uKeyDisc.value.set(e[0], 0.95 * e[1], 0.85 * e[2]).multiplyScalar(0.6 * SUN_INTENSITY);     // (as render/bodies.js draws it)
            own.uKeyHigh.value.set(3.6, 1.42, 0.86).multiplyScalar(glowK).lerp(own.uKeyCol.value, high > 0 ? smooth(0.5, 6, s) : 1);
        } else {
            here = clear(L.moon, own.uKeyAzAlt.value.y) * (1 - 0.92 * L.moonVeil) / (1 - 0.92 * L.moonThin);
            own.uKeyCol.value.set(0.100, 0.150, 0.235).multiplyScalar(L.moonK * (1 - 0.30 * cloud) * (1 - 0.92 * L.moonThin) * (1 - smooth(-2.6, -0.8, s)));
            own.uKeyGlint.value.copy(own.uKeyCol.value).multiplyScalar(14 * here);
            own.uKeyDisc.value.setScalar(1e3);
            own.uKeyHigh.value.copy(own.uKeyCol.value);
        }
        // The hour's own light; cloud takes its colour and, by night over a city, gives some back.
        const m = L.moonK * (1 - 0.6 * cloud), f = L.eclFloor, a = open;
        a.set(hour[0] * lit + 0.012 * m + 0.018 * f, hour[1] * lit + 0.020 * m + 0.026 * f, hour[2] * lit + 0.036 * m + 0.042 * f);
        const grey = 0.3 * a.x + 0.5 * a.y + 0.2 * a.z;
        // (Under a deck all of the light is the sky's: soft, but no darkness.)
        a.lerp(tmp.set(grey * 0.97, grey, grey * 1.07), 0.6 * cloud * cloud).multiplyScalar(1 + 0.85 * cloud * cloud * smooth(-3, 14, s));
        uMistCol.value.set(hour[3] * lit + 0.006 * m, hour[4] * lit + 0.011 * m, hour[5] * lit + 0.018 * m);
        own.uGlowCol.value.set(hour[6], hour[7], hour[8]).multiplyScalar(lit * (1 - 0.7 * cloud));
        bounce.copy(own.uKeyCol.value).multiplyScalar(0.10 * Math.max(own.uKeyDir.value.z, 0.15)).addScaledVector(a, 0.20);
        adapt();
        const gx = L.sun.dot(L.east), gy = L.sun.dot(L.north), gl = Math.hypot(gx, gy) || 1;
        own.uGlow.value.set(gx / gl, gy / gl, 1, 0);
        own.uNightK.value = Math.max(1 - smooth(-5, 1.2 + 3 * cloud, s), f * 0.8);       // (the lamps come on while the west still glows)
        own.uLateK.value = 0.45 + 0.55 * smooth(-38, -14, s);
        // Mist: always a breath of it, deeper round sunrise, sunset and through the night, and as deep as
        // the real air when it is hazy or foggy.
        const dusk = 1 - smooth(2, 16, s), humid = w ? w.humidity * w.humidity : 0.6;
        const fog = w && w.visM ? Math.max(0, 2.6 / Math.max(w.visM, 60) - 1 / 4000) : 0;
        uMist.value.set((0.55 + 0.75 * humid) * (1 - 0.55 * smooth(6, 30, s)) / (900 - 520 * dusk) + fog, 30 - 14 * dusk + 260 * smooth(0, 1 / 500, fog), Math.exp(-Math.max(place?.groundM ?? 0, 0) / 2600) / (13500 + 3500 * dusk));      // (thinner on the heights)
        own.uWet.value = w ? w.wet : 0;
        // (The service's grid point can lie far up the slope: snow that this air would melt is not lying here.)
        own.uSnow.value = w ? smooth(0.004, 0.05, w.snowDepthM) * (1 - smooth(4, 8, w.tempC)) : 0;
        uKeyW.value.copy(key);
        uMistKey.value.copy(own.uKeyCol.value).multiplyScalar(0.8 * here);
        // What the whole picture is graded with (render/postfx.js setMood).
        mood.shadow.set(hour[9], hour[10], hour[11]);
        mood.light.set(hour[12], hour[13], hour[14]);
        mood.lift.set(hour[15], hour[16], hour[17]);
        mood.sat = hour[18] * (1 - 0.18 * cloud * cloud);
        mood.glow = hour[19];
        // Beams in the air: strong while the light stands low, a breath of them at noon.
        mood.beam.copy(own.uKeyCol.value).multiplyScalar(here).multiplyScalar(2.6 - 1.5 * smooth(12, 45, Math.abs(own.uKeyAzAlt.value.y)));
        mood.mist.copy(uMist.value);
    }

    /**
     * The eye opens in a narrow street and where a house stands before the Sun: there the shade counts for more than
     * seen from the roofs. (The light in it, not the exposure, or the sky above would bleach.)
     */
    function adapt() {
        const shut = place ? 1 - 1 / (1 + 0.075 * place.shut) : 0, sun = own.uKeyAzAlt.value, n = line?.length;
        const roof = n ? line[Math.round((sun.x + 1) * n) % n] : 0, shade = smooth(1.5, -1.5, sun.y - roof) * smooth(2, 10, sun.y);
        const k = 1 + (0.65 * shade + (0.45 + 0.35 * shade) * smooth(0.12, 0.75, shut)) * (1 - smooth(4, 26, eyeM));
        own.uAmbient.value.copy(open).multiplyScalar(k);
        own.uBounce.value.copy(bounce).multiplyScalar(k);
    }

    /** The real weather (geo/weather.js sample) or null; the light follows at the next setLight. */
    function setWeather(sample) { weather = sample; for (const p of parts) p.setWeather?.(sample); }

    function setEye(m) {
        askedEye = Number.isFinite(m) ? m : EYE_M;           // kept: the ceiling is known only once the place is here
        eyeM = clamp(askedEye, EYE_M, Math.max(maxEyeM, EYE_M));
        uEyeM.value = eyeM;
        adapt();
    }

    const fwd = new THREE.Vector3();
    /** Sets the index runs to the sectors the camera sees. */
    function cull(cam, east, north, up) {
        cam.getWorldDirection(fwd);
        const alt = Math.asin(clamp(fwd.dot(up), -1, 1)) / DEG, az = Math.atan2(fwd.dot(east), fwd.dot(north)) / DEG;
        const t = Math.tan(cam.fov * DEG / 2), diag = Math.atan(t * Math.hypot(1, cam.aspect)) / DEG;
        let first = 0, count = SECTORS;
        if (Math.abs(alt) + diag < 82) {
            const half = Math.asin(Math.min(1, Math.sin(diag * DEG) / Math.cos(alt * DEG))) / DEG + 3;
            // From the sector looked into, outward while one (with what leans out of it) is in view.
            const c = ((Math.floor(az / SECTOR) % SECTORS) + SECTORS) % SECTORS, off = az - (Math.floor(az / SECTOR) + 0.5) * SECTOR;
            let l = 0, r = 0;
            for (let k = 1; k < SECTORS; k++) {
                const lean = place.bReach ? place.bReach[(c + k) % SECTORS] : 0;
                if ((k - 0.5) * SECTOR - off - lean < half) r = k;
            }
            for (let k = 1; k < SECTORS; k++) {
                const lean = place.bReach ? place.bReach[(c - k + SECTORS) % SECTORS] : 0;
                if ((k - 0.5) * SECTOR + off - lean < half) l = k;
            }
            count = Math.min(SECTORS, l + r + 1);
            first = count === SECTORS ? 0 : (c - l + SECTORS) % SECTORS;
        }
        const head = Math.min(count, SECTORS - first);
        setRun(place.terrain[0], place.tGroups, first, head);
        setRun(place.terrain[1], place.tGroups, 0, count - head);
        if (!place.bGroups) return;
        setRun(place.buildings[0], place.bGroups, first, head);
        setRun(place.buildings[1], place.bGroups, 0, count - head);
    }
    function setRun(mesh, groups, first, n) {
        const a = n > 0 ? groups[first][0] : 0, last = n > 0 ? groups[first + n - 1] : null;
        const len = last ? last[0] + last[1] - a : 0;
        mesh.visible = len > 0;
        mesh.userData.depth.visible = len > 0 && rc.covered;
        mesh.geometry.setDrawRange(a, len);
    }

    /**
     * @param {object} fi FrameInfo
     * @param {number} blend the sky view's blend
     * @param {{up:THREE.Vector3, north:THREE.Vector3, east:THREE.Vector3}} axes
     */
    function update(fi, blend, axes) {
        if (jobs.length || dry.length) shadows.ready();      // (no atlas bound: a program that reads it draws an error)
        if (jobs.length) { jobs.shift()(); rc.invalidate(); } else if (dry.length || rehearsed) {
            stage.clear();
            if (!rehearsed) light.rehearse();
            rehearsed = dry.length > 0;
            for (const o of dry.splice(0, 3)) {
                const m = o.isPoints ? new THREE.Points(SPECK, o.material) : new THREE.Mesh(SPECK, o.material);
                m.frustumCulled = false;
                stage.add(m);
            }
            rc.invalidate();
        }
        const on = !!place && !!wanted && blend > 0.5;
        own.uEnter.value = smooth(0.5, 0.68, blend);
        group.visible = on;
        if (!on) {
            if (mood.k > 0) { mood.k = 0; rc.setMood?.(mood); }
            rc.covered = false;
            return;
        }
        if (revealing) {
            // The neighbourhood alone comes out of the mist only so far: its far edge stays hidden until the rest stands.
            const was = own.uReveal.value, most = place.partial ? HOLD : 1;
            const v = Math.max(was, Math.min(most, was + Math.min(fi.dtMs || 16, 60) / 1000 / (reducedMotion ? 0.4 : REVEAL_S)));
            own.uReveal.value = v;
            if (v >= 1) revealing = false;
            if (v > was) rc.invalidate();
        }
        // Ripples run with the real wind, in real time (a time-lapse would turn them to noise).
        const dt = Math.min(fi.dtMs || 0, 100) / 1000, wd = (weather ? weather.windDeg : 250) * DEG, ws = weather ? weather.windMs : 2, wave = own.uWave.value;
        if (!reducedMotion) {
            wave.x = (wave.x + Math.sin(wd) * dt * (0.012 + 0.006 * ws)) % 1;
            wave.y = (wave.y + Math.cos(wd) * dt * (0.012 + 0.006 * ws)) % 1;
        }
        wave.z = 0.30 + 0.70 * smooth(0.5, 9, ws);
        const cam = fi.camera || rc.camera;
        // Once nothing shines through it, the surroundings' depth goes first and the sky behind it is skipped.
        const opaque = rc.covered = own.uReveal.value > 0.4 && blend >= 1;
        if (place.close[0]) place.close[0].userData.depth.visible = opaque;
        // (Not while a place is changing over: the old one's casters are half gone, its shadows stay till the new ones come.)
        if (!jobs.length) shadows.update(own.uKeyDir.value, Math.abs(fi.simRate ?? 1) > 120, own.uKeyCol.value.x + own.uKeyHigh.value.x > 1e-4);
        if (light.update()) rc.invalidate();
        cull(cam, axes.east, axes.north, axes.up);
        // Once nothing shines through it any more, the scenery's alpha says how much each pixel mirrors.
        own.uOpaque.value = opaque ? 1 : 0;
        for (const m of [terrainMat, buildingMat, ...extra]) if (m.depthWrite) m.blending = opaque ? THREE.NoBlending : THREE.CustomBlending;
        for (const p of parts) p.update?.(fi, eyeM);
        mood.k = smooth(0.1, 0.9, own.uReveal.value) * smooth(0.6, 1, blend);
        mood.opaque = opaque;
        mood.up = axes.up;
        mood.east = axes.east;
        mood.north = axes.north;
        shared.uBeams.value = opaque && tier !== 'low' ? 1 : 0;
        mood.eyeM = eyeM;
        rc.setMood?.(mood);
        own.uPxPerRad.value = rc.renderer.domElement.height / (2 * Math.tan(cam.fov * DEG / 2));
        glowMat.visible = own.uNightK.value > 0 && AIR[tier] > 0;
        lampMat.visible = own.uNightK.value > 0;             // (hiding the points would upload them at the first dusk)
        // The skyline follows the eye: refreshed once it moved by 4 %, and when it stops.
        const rest = eyeM === lastEye;
        lastEye = eyeM;
        if (!linePending && worker && eyeM !== lineEye && (rest || Math.abs(eyeM - lineEye) > 0.04 * lineEye)) {
            linePending = true;
            worker.postMessage({ op: 'skyline', id, eyeM });
        }
    }

    function setQuality(cfg) {
        const name = DETAIL[cfg?.name] ? cfg.name : 'medium';
        if (name === tier) return;
        tier = name;
        shadows.setQuality(tier);
        light.setQuality(tier);
        if (tier === 'low') standIns.remove(probes); else standIns.add(probes);
        for (const p of parts) p.setQuality(tier);
        for (const m of [...materials, ...extra]) {
            m.defines.SHADOW_STEPS = STEPS[tier];
            m.defines.AIR_STEPS = AIR[tier];
            m.defines.SUN_TAPS = SUN_TAPS[tier];
            if (tier === 'low') delete m.defines.GI; else m.defines.GI = 1;
            m.needsUpdate = true;
        }
        if (wanted) want(wanted);
    }

    function dispose() {
        id++;
        clearTimeout(retryT);
        globalThis.removeEventListener?.('online', onOnline);
        offLost?.();
        offRestored?.();
        clear();
        worker?.terminate();
        worker = null;
        glowDome.geometry.dispose();
        shadows.dispose();
        light.dispose();
        own.uDetail.value?.dispose();
        for (const p of parts) p.dispose();
        for (const m of [...materials, ...extra, terrainDepth, buildingDepth]) m.dispose();
    }

    return {
        /** Starts the worker and has it build a made-up town, so its code is warm when a real place is asked for. */
        rehearse() { if (!worker) ensureWorker()?.postMessage({ op: 'rehearse' }); },
        /** Compiles the programs in the background; call once `object3d` is in the scene. */
        warm() {
            warmP = Promise.resolve(rc.compile?.({ paced: true, quiet: true })).catch(() => {}).then(() => {
                // Linked is not ready: the driver finishes a program at its first draw. Each draws one triangle without
                // any area, a few a frame.
                standIns.traverse((o) => { if (o.material) dry.push(o); });
                rc.invalidate();
            });
        },
        object3d: root, want, setLight, setWeather, setEye, update, setQuality, dispose,
        get state() { return state; },
        get maxEyeM() { return maxEyeM; },
        /** How far the surroundings have replaced the plain ground (0…1). */
        get veil() { return group.visible ? smooth(0, 0.35, own.uReveal.value) * own.uEnter.value : 0; },
        /** Leaves in the wind, ripples on water close by. */
        get alive() { return group.visible && !reducedMotion && (parts.some((p) => p.animating) || (!!place && place.waterM < 220 && (weather ? weather.windMs : 2) > 0.4)); },
        /** Metres above sea level under the viewer's feet, or null. */
        get groundM() { return place ? place.groundM : null; },
        get problem() { return problem; },
        /** Changes with every place or quality that appears. */
        get serial() { return serial; },
        retry,
        /** True while the place still appears out of the mist (keeps frames coming). */
        get revealing() { return revealing && group.visible; },
        get counts() { return place?.counts ?? null; },
    };
}
