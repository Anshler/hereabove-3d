/**
 * The sky view's real surroundings: terrain, buildings, streets, water and lamps around the viewer,
 * from open map data (geo/scenery.js), drawn over the plain ground. Loaded by render/ground.js the
 * first time the sky view needs it; it owns the scenery worker.
 *
 * The viewer stands in the middle and turns and rises, so the meshes are static and pre-sorted near to far: a frame
 * draws the azimuth sectors in view (at most six draw calls) and sets a few uniforms. The skyline for
 * labels, picking and the flare comes from the worker and follows the eye height. When he takes a step (render/steps.js) the
 * eye leaves the middle for a second or two while the place about the new spot is built, uploaded, shaded and lit beside the
 * drawing (`ask`); then one takes the other's place in one frame (`cross`).
 *
 * States: 'off' (layer off, globe, Mars), 'loading', 'ready', 'none' (no data or no network).
 */
import * as THREE from 'three';
import { SUN_INTENSITY } from './bodies.js';
import { SECTORS, DETAIL, HILLS, GROUND_N, WALLS_N, SOAK_N, STREET_EYE, MAX_LAT, WELLS } from '../geo/scenery.js';
import { LOW_EYE } from '../geo/ground-lod.js';
import { createSunShadow, SUN_TAPS } from './sunshadow.js';
import { createMatter } from './matter.js';
import { createEye } from './eye.js';
import { createIrradiance } from './irradiance.js';
import { AirPass } from './air.js';
import { DETAIL_N } from '../geo/detail.js';
import { latLonToOffset, offsetToLatLon } from '../geo/stepping.js';
import { createTown, seenFrom } from './town.js';
import { createFlora } from './flora.js';
import { ROW } from '../geo/land.js';
import { STREAKS, TERRAIN_VERT, TERRAIN_FRAG, BUILDING_VERT, BUILDING_FRAG, DEPTH_FRAG, GLOW_VERT, GLOW_FRAG, LAMP_VERT, LAMP_FRAG } from './shaders/scenery.glsl.js';
import { SEND_VERT, SEND_FRAG } from './shaders/step.glsl.js';
import { createLean } from './lean.js';
import { weigh, lookAt, createLook, frostOf, goldAt, createGold } from './moods.js';

const DEG = Math.PI / 180;
export const EYE_M = 1.7;
/** Shadow and mirror samples per tier. */
const STEPS = { low: 0, medium: 14, high: 22, max: 32 };
/** Walls and windows: flat, with relief and deep openings, the street in the glass too. */
const WALLS = { low: 0, medium: 0, high: 1, max: 2 };
/** Wider looks round a shadow's edge, for the colours in it (scenery.glsl.js rimOf). */
const RIM = { low: 0, medium: 0, high: 4, max: 7 };
/** Looks at the sunny ground a wall takes light from, per tier (scenery.glsl.js thrown). */
const THROWN = { low: 0, medium: 2, high: 4, max: 9 }, THROWN_M = { low: '60.0', medium: '80.0', high: '190.0', max: '230.0' };
/** Samples of lamplight in the mist per tier. */
const AIR = { low: 0, medium: 5, high: 7, max: 12 };
/** Lamps in view whose streaks a wet street shows, per tier. */
const LAMPS = { low: 5, medium: 6, high: 14, max: STREAKS };
/** Asked for soon after another, a place must stay put this long before its tiles are fetched (skimming through places costs nothing). */
const SETTLE_MS = 450;
const REVEAL_S = 3.2;
/** So high (m) the hills about a place may be before it has said how high they are: a town by the sea sees mountains, and to have left the snow on them out costs all of it once more. */
const HILLS_M = 2600;
/** Programs the browser has kept from an earlier visit are linked by then (ms). */
const KNOWN_MS = 1500;
/** So much of the first programs is linked when the rest will be in the time it takes to come down from space (main.js has the same). */
const NEARLY = 0.6;
/** How far the neighbourhood alone may show (uReveal). */
const HOLD = 0.62;
/** A geometry round the viewer. (three would walk all its corners, once per mesh, for a middle it only sorts by.) */
const geometry = (g = new THREE.BufferGeometry()) => Object.assign(g, { boundingSphere: new THREE.Sphere(new THREE.Vector3(), 1e6) });
const SECTOR = 360 / SECTORS;
/**
 * The first draw of a program that comes late holds a slow chip up for a moment: it waits for the camera to rest, but no longer than this (ms); and while nobody
 * rests, so long from one of a set of lean programs to the next (render/lean.js). In time, not in frames: they are missed most where frames are few.
 */
const REST_MS = 2400, NEXT_MS = 500;
/** The share of the ground's rings, nearest first, whose depth is drawn before everything else. */
const NEAR_RINGS = 0.5;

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
    // (By day the shade is blue, but wood in it stays brown and a warm wall warm: blue has less than twice the red's share of all that lights it.)
    [22, 0.330, 0.420, 0.690, 0, 0, 0, 0, 0, 0, 0.93, 0.95, 1.12, 1.07, 1.00, 0.90, 0.0010, 0.0016, 0.0050, 1.24, 0.56],
    [60, 0.335, 0.425, 0.700, 0, 0, 0, 0, 0, 0, 0.93, 0.95, 1.12, 1.06, 1.00, 0.91, 0.0010, 0.0016, 0.0050, 1.22, 0.54],
];
/** The day as Medium and Low have it, and fog on every tier: even, and lighter in the shade, for no eye opens there (render/eye.js). */
const EVEN = [[22, 0.510, 0.630, 1.060, 0, 0, 0, 0, 0, 0, 0.88, 0.92, 1.19, 1.12, 1.00, 0.85, 0.0022, 0.0030, 0.0088, 1.34, 0.56], [60, 0.515, 0.645, 1.100, 0, 0, 0, 0, 0, 0, 0.88, 0.92, 1.18, 1.11, 1.00, 0.86, 0.0022, 0.0030, 0.0088, 1.32, 0.54]];
const DAY = HOURS.length - EVEN.length;
/** @param {number} film how much of the day is that of High and Max, 0…1 */
function hourAt(alt, out, film) {
    let i = 0;
    while (i < HOURS.length - 2 && alt > HOURS[i + 1][0]) i++;
    const a = HOURS[i], b = HOURS[i + 1], c = i < DAY ? a : EVEN[i - DAY], d = i + 1 < DAY ? b : EVEN[i + 1 - DAY], t = Math.min(1, Math.max(0, (alt - a[0]) / (b[0] - a[0]))), u = t * t * (3 - 2 * t);
    for (let k = 1; k < a.length; k++) { const plain = c[k] + (d[k] - c[k]) * u; out[k - 1] = plain + (a[k] + (b[k] - a[k]) * u - plain) * film; }
    return out;
}

/** The highest any hill stands (degrees) in each direction of the hill map (geo/scenery.js hillMap). */
export function hillTops(map) {
    const n = map.length / HILLS.dir;
    return Array.from({ length: HILLS.dir }, (_, d) => {
        let top = 0;
        for (let i = d * n; i < (d + 1) * n; i++) if (map[i] > top) top = map[i];
        return (top / 255) ** 2 * HILLS.mostDeg;
    });
}

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/**
 * @param {object} rc RenderContext
 * @param {{shared:Record<string, {value:any}>, onChange:() => void, onSkyline:(altDeg:Float32Array|null) => void,
 *   reducedMotion?:boolean, early?:object|null}} deps `shared`: ground.js's light uniforms (the same objects); `early`: the place this visit opens on, asked for before there was anything to draw it (app/early.js)
 */
export function createScenery(rc, { shared, onChange, onSkyline, reducedMotion = false, early = null }) {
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
        uSettle: { value: 1 },                               // the eye has yet to settle in the shade it has come to (adjust)
        uGlow: { value: new THREE.Vector4(1, 0, 0, 0) },
        uGlowCol: { value: new THREE.Vector3() },
        uNightK: { value: 0 },
        uLateK: { value: 1 },
        uReveal: { value: 0 },
        uWet: { value: 0 },
        uPool: { value: 0 },
        uStreak: { value: Array.from({ length: STREAKS }, () => new THREE.Vector4()) }, uStreaks: { value: 0 },      // (the lamps a wet street mirrors: setStreaks)
        uRain: { value: new THREE.Vector2() },
        uSnow: { value: 0 },
        uEye: { value: new THREE.Vector4(0, 0, EYE_M, 0) },      // where the eye is in the place's own metres, and the ground under it: in its middle but for the moments of a step
        uMapO: { value: new THREE.Vector3(0, 0, 1) }, uWalk: { value: new THREE.Vector2() }, uLay: { value: new THREE.Vector2() },      // where its patterns lie on the map (shaders/winter.glsl.js)
        uFrost: { value: new THREE.Vector4() }, uHoar: { value: new THREE.Vector4(0, 1e5, 0, 0) }, uBlow: { value: new THREE.Vector4(1, 0, 0, 0) },      // (shaders/winter.glsl.js)
        uOpaque: { value: 0 },
        uEnter: { value: 0 },
        uRect: { value: new THREE.Vector4() },
        uSeed: { value: 0 },
        uCoverN: { value: null }, uCoverF: { value: null }, uReliefN: { value: null }, uReliefF: { value: null },
        uMapM: { value: new THREE.Vector4(512, 0.5, 4800, 4.7) },
        uTopM: { value: 0 },
        uPxPerRad: { value: 900 },
        uHills: { value: null },
        uGroundN: { value: null }, uWalls: { value: null }, uSoak: { value: null },
        uSunk: { value: new THREE.Vector3() },               // whether streets have kerbs; how far off (m) calm water lies lower than its shore; no more than so much (geo/sunk.js)
        uWells: { value: Array.from({ length: WELLS }, () => new THREE.Vector4()) }, uWellN: { value: 0 },      // (stairs that go down from the pavement: geo/fixtures.js)
        uDetail: { value: null },
        uWave: { value: new THREE.Vector3(0, 0, 2) }, uOpenSea: { value: new THREE.Vector2(0, 8) },
        uPave: { value: new THREE.Vector4(1.2, 0.6, 0.22, 0.5) },
        uScript: { value: new THREE.Vector2() },             // what signs are written in
        uNoon: { value: 0 },                                 // how far the day's own colours are in: 0 up to a 9° Sun
        uGold: { value: new THREE.Vector2() },               // a low Sun in fair weather: how much of it, how much of that is morning (render/moods.js goldAt)
        uGoldCol: { value: new THREE.Vector3() },            // the light of the burning half of the sky
        uOver: { value: 0 },                                 // an overcast day, 0…1
        uFlashL: { value: new THREE.Vector3(0, 0, 1) },      // where lightning is (strike)
        uCrop: { value: ROW.map(() => new THREE.Vector4()) }, uStraw: { value: 0 }, uLeafy: { value: 1 },          // how dry the grass is, how much of their leaves the trees have (render/flora.js)
        uKeyAzAlt: { value: new THREE.Vector2(0, 90) }, uHilly: { value: 1 },
    };
    /** ground.js's uniforms this module fills: the air, which the plain ground and the sky's veil share. */
    const { uEyeM, uMist, uMistCol, uMistKey, uKeyW, uFogL } = shared;
    const uniforms = { ...shared, ...own }, eye = own.uEye.value;
    const shadows = createSunShadow(rc, uniforms), light = createIrradiance(rc, uniforms);
    let tier = 'medium', scans = 0;
    const material = (name, vertexShader, fragmentShader, more = {}) => new THREE.ShaderMaterial({
        name, uniforms, vertexShader, fragmentShader, defines: { SHADOW_STEPS: STEPS[tier], AIR_STEPS: AIR[tier], LAMPS: LAMPS[tier], SUN_TAPS: SUN_TAPS[tier], THROWN: THROWN[tier], THROWN_M: THROWN_M[tier], WALLS: WALLS[tier], RIM_TAPS: RIM[tier], ...(tier === 'low' ? {} : { GI: 1 }), ...(scans > 0 ? { MATTER: scans } : {}) },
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
    const terrainDepth = Object.assign(depthOf(terrainMat), { defines: { AHEAD: 1 } }), buildingDepth = depthOf(buildingMat);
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
    /** What sends buffers ahead of a step (send). */
    const sendMat = new THREE.ShaderMaterial({ name: 'step.send', vertexShader: SEND_VERT, fragmentShader: SEND_FRAG, depthTest: false, depthWrite: false });
    sendMat.userData.offscreen = true;
    standIns.add(new THREE.Mesh(new THREE.BufferGeometry(), sendMat));
    standIns.add(new THREE.Mesh(new THREE.BufferGeometry(), terrainMat), new THREE.Mesh(new THREE.BufferGeometry(), buildingMat),
        new THREE.Points(new THREE.BufferGeometry(), lampMat));
    group.add(standIns);
    /**
     * The full programs: linked, and each drawn with once? Whoever comes before they are (a link that opens in the street, on a first visit) sees the place with what the hour and the weather need (render/lean.js open)
     * and all that is not the place's own (`besideP`); nothing is drawn with the full ones before.
     */
    let full = true, fullP = Promise.resolve(), besideP = null, warming = false, links = 0;

    /**
     * Further parts of the surroundings (plants, …), each its own module: `{object3d, standIns?, prepare(site), install(site),
     * clear(), setQuality(tier), casters?, throwers? (stand-ins for casters that come later), update?(fi, eyeM), dispose}`. `prepare` makes what a
     * site needs, `{geometries, textures?, casters?, take(), drop()}`, and shows nothing of it: `take()` puts it in the last one's stead (install: both at once). Made with this kit: `material` gives a
     * ShaderMaterial with every uniform of FRAG_HEAD and the scenery's blending; `own` may add uniforms.
     */
    const extra = [];
    const kit = {
        rc, uniforms, reducedMotion, geometry, tier: () => tier,
        /** What throws shadows looks different now (its picture has come, its leaves have fallen). */
        recast() { shadows.redo(); light.nudge(); },
        material(name, vert, frag, more = {}) { const m = material(name, vert, frag, more); extra.push(m); return m; },
    };
    const parts = [createTown(kit), createFlora(kit)];
    /** Photographed surfaces, on high and max (render/matter.js). */
    const matter = createMatter(rc, uniforms, uniforms.uGrain.value, () => { if (state === 'ready') { state = ''; setState('ready'); } });      // (the same state for another reason is news too)
    for (const p of parts) { group.add(p.object3d); if (p.standIns) standIns.add(p.standIns); }
    /** The sea (render/sea.js) comes with the first shore that waves reach; until it stands ready the ground draws the water, as everywhere else. */
    let sea = null, seaP = null;
    /** The shore shown now ({lat, lon, coast}), and what is left to do for the first sea: its two programs drawn once, one a frame, then the sea itself. */
    let shore = null, tide = [], waited = 0;
    /**
     * Fetches the sea's code and links its programs, from the moment the worker has found a shore: the place itself takes longer. Their first draw makes a slow
     * driver think for a third of a second, whatever is drawn: it waits until the camera stands still (update), where nobody sees it.
     */
    function floods() {
        seaP ??= import('./sea.js').then(async (m) => {
            const s = m.createSea(kit);
            // (A part at once, only not seen yet: weather and quality may change while its programs are made.)
            parts.push(s);
            s.setWeather(weather);
            // (It is drawn once the place stands with its full programs: until then the ground draws the water, and a place's first set does without it.)
            for (const o of s.standIns) o.material.userData.late = true;
            const alone = new THREE.Group();
            alone.add(...s.standIns.map((o) => o.clone(false)));
            standIns.add(...s.standIns);
            await link({ only: { root: alone } });
            while (!full) await fullP;
            tide.push(...s.standIns.map((o) => () => { stage.clear(); stage.add(speck(o)); }), () => {
                stage.clear();
                group.add((sea = s).object3d);
                if (shore) s.install(shore);
                undress();                                   // (it has programs of its own)
            });
            waited = Math.min(waited, 1);
            rc.invalidate();
        }).catch(() => { seaP = null; });
    }
    /** Programs without the weathers and hours that are not now (render/lean.js), once the place stands. */
    /** Is it drawn with on this tier? (`userData.tiers`: on these only. Its program is not linked on the others.) */
    const fits = (m) => m.userData.tiers?.has(tier) ?? true;
    const lean = createLean(rc, uniforms, {
        materials: () => [terrainMat, buildingMat, ...extra].filter(fits), standIns,
        later(o, wanted, done) {
            tide.push(() => { stage.clear(); if (wanted()) stage.add(speck(o)); }, () => { stage.clear(); done(); });
            waited = Math.min(waited, REST_MS - NEXT_MS);     // (nobody rests: the first has waited for all of them)
            rc.invalidate();
        },
        troupe(set) {
            const all = new THREE.Group();
            standIns.traverse((o) => { if (o.material && !o.material.userData.late) { const c = o.clone(false); c.material = set.get(o.material) ?? o.material; all.add(c); } });
            return all;
        },
        soon(all) { for (const o of all.children) if (!(rc.direct && o.material.userData.offscreen)) dry.push(o); rc.invalidate(); },
    });
    /** So high (m) no land here comes, and may lightning strike: what the lean programs go by. */
    const farOf = (peak = place ? place.peak : HILLS_M) => peak + 1100, flashing = () => rc.rain?.flash?.on === true || weather?.code >= 95;
    /** Somebody waits for a place: the programs to see it with, as the hour and the weather are, are begun. */
    const foresee = (peak) => {
        const first = full || !wanted || !warming || patient() ? null : lean.open(farOf(peak), flashing());
        // With it goes what is not the place's own (not the plants' and the town's own meshes, which wear the full programs until a place dresses them, nor what only the globe shows: rc.unseen).
        if (first) besideP ??= link({ but: [standIns, ...parts.map((p) => p.object3d), ...(rc.unseen ?? [])] });
        return first;
    };
    const link = (o) => Promise.resolve(rc.compile?.({ paced: true, quiet: true, ...o })).catch(() => {});
    /** Resolves once there is something to draw a place with. */
    async function drawable(peak) {
        // (Asked again after the last wait: the weather may have come meanwhile.)
        for (let beside = false; !full && !(beside && lean.opens(farOf(peak), flashing()));) {
            if (lean.opens(farOf(peak), flashing())) { await Promise.race([fullP, besideP]); beside = true; continue; }
            const first = foresee(peak), left = patience - performance.now();
            await Promise.race([fullP, ...(first ? [first] : []), ...(left > 0 ? [new Promise((r) => setTimeout(r, left + 1))] : [])]);
        }
    }
    /** The full programs are expected at once (linkAll): nothing else is begun before this. */
    let patience = 0;
    const patient = () => performance.now() < patience;
    let arrivals = 0;
    /** How far the place that was asked for last has come (see `step`). */
    let step = 0;
    /**
     * Links the programs, beside everything else. `hurry`: somebody waits already. Linked is not ready: the driver finishes a program at its first draw. Each draws one triangle without
     * any area: a few a frame, or, with a place on screen, one at a time when the camera rests.
     */
    function linkAll(hurry) {
        const mine = ++links;
        // (Not what draws into a target of its own while the picture goes to the canvas: that would be another program.)
        const seen = (o) => o.material && !(rc.direct && o.material.userData.offscreen);
        full = false;
        warming = true;
        // (On a browser that has linked them before they are there in half a second: only if not, or if it has forgotten them, a set for the moment comes first.)
        const known = hurry && rc.linkedBefore?.(tier) === true;
        besideP = null;
        const first = hurry && !known ? foresee() : null;
        patience = known ? performance.now() + KNOWN_MS : 0;
        if (known) setTimeout(() => { if (mine === links && !full) foresee(); }, KNOWN_MS + 20);
        // (One after the other: together both take longer, and the map's worker beside them too. Between them what the globe shows, for whoever goes straight back up. And a few at a time: somebody looks at the place by then.)
        fullP = (first ? Promise.all([first, besideP]).then(() => Promise.all((rc.unseen ?? []).map((root) => link({ only: { root }, gently: true })))) : Promise.resolve()).then(() => link({ gently: !!first })).then(() => new Promise((done) => {
            if (mine !== links) { done(); return; }          // (another tier: its own are on their way, and whoever waits looks again and waits for those)
            const list = [];
            standIns.traverse((o) => { if (seen(o)) list.push(o); });
            const end = () => { if (mine === links) { full = true; warming = false; rc.onLinked?.(tier); done(); rc.invalidate(); } };
            if (!place) { dry.push(...list); end(); return; }
            for (const o of list) if (lean.twinned(o.material)) tide.push(() => { stage.clear(); stage.add(speck(o)); waited = Math.min(waited, REST_MS - NEXT_MS); });
            tide.push(() => { stage.clear(); end(); });
            rc.invalidate();
        }));
    }
    /** Draws the place with these programs (null: the full ones). */
    let twins = null;
    const dressOne = (o) => { const m = o.userData.full ?? o.material, t = twins?.get(m); if (t) { o.userData.full = m; o.material = t; } else if (o.userData.full) { o.material = m; delete o.userData.full; } };
    function dress(set) {
        twins = set;
        if (set) for (const [m, t] of set) t.blending = m.blending;      // (opaque or not goes with the mist)
        for (const o of group.children) if (o !== standIns) o.traverse(dressOne);
    }
    /** The full programs again, before the lean ones are let go of (and before another tier's are linked, which goes by what hangs in the scene). */
    function undress() { dress(null); lean.clear(); }
    // The passes beside the picture need their programs as early: depth first, the shadow atlas, the light probes (none on low).
    const buildingStandIn = new THREE.Mesh(new THREE.BufferGeometry(), buildingMat);
    const casts = [shadows.materialFor({ mesh: buildingStandIn }), ...parts.flatMap((p) => p.throwers ?? p.casters ?? []).map((c) => shadows.materialFor(c))];
    const passes = [terrainDepth, buildingDepth, ...casts].map((m) => new THREE.Mesh(new THREE.BufferGeometry(), m)), fitPasses = () => { for (const o of passes) if (fits(o.material)) standIns.add(o); else standIns.remove(o); };
    fitPasses();
    const probes = new THREE.Mesh(new THREE.BufferGeometry(), light.material);
    standIns.add(probes);

    let weather = null;
    /** The weather's own look (render/moods.js): how much there is of each, and what they make together. */
    const weights = weigh(null, {}), look = createLook(), frost = frostOf(null, {});
    /** … and the low Sun's, on top of the hour's. */
    const gold = createGold();
    const hour = new Float64Array(20), tmp = new THREE.Vector3(), open = new THREE.Vector3(), bounce = new THREE.Vector3();
    /** The grade and the air of the moment, read by rc.setMood every frame (render/postfx.js). */
    const mood = {
        k: 0, opaque: false, shadow: new THREE.Vector3(1, 1, 1), light: new THREE.Vector3(1, 1, 1), lift: new THREE.Vector3(), sat: 1, glow: 0, noon: 0, expo: 1, bite: 1, rim: 0,
        seed: own.uSeed, beam: new THREE.Vector3(), cast: uniforms, mist: new THREE.Vector3(), up: null, east: null, north: null, eyeM: EYE_M, eye: own.uEye.value, walk: own.uWalk.value,
        rain: null, sway: 0, ground: own.uCoverN, groundFar: own.uCoverF, lampK: 0, map: own.uMapM, night: own.uNightK, wet: own.uWet, miss: own.uAmbient, display: shared.uDisplay, lamps: null,      // (for the falling rain and the mirrors, render/air.js)
        // The fog's banks (there too): how thick, how strong the lamps in them, their light, how far the wind has carried them.
        strike, calm, expect, Air: AirPass, Eye: createEye, eyed: 0, blinks: 0, again: () => rc.invalidate(),
        fog: { thick: 0, even: 0, lamps: 0, light: new THREE.Vector4(), gone: new THREE.Vector3(), map: null, bare: own.uGroundN },
    };
    rc.setMood?.(mood);                                      // (at once: the air pass's programs are linked with all the others, warm)

    /** Everything built for the current place (housed); disposed together. */
    let place = null;
    /** The place about the spot somebody is stepping to, while it is asked for, built, uploaded and lit (ask): {id, at, home, p, jobs, all, ok, off}. */
    let coming = null;
    /** What is left of places nobody stands in any more: let go of a piece at a time. */
    const gone = [];
    let state = 'off', key = '', posted = '', spot = '', wanted = null, id = 0, asks = 0, moment = null, exactly = false;
    let worker = null, building = false, asked = -1e9;
    /** The ground's grain (geo/detail.js) comes with the first site alone: kept until one is shown, for another may overtake that. */
    let tile = null;
    let maxEyeM = 90, askedEye = EYE_M, eyeM = EYE_M, lastEye = EYE_M, lineEye = EYE_M, linePending = false;
    let shown = false, revealing = false, serial = 0, hills = null, line = null, retryT = 0, tries = 0, hushed = false;
    /** What is wrong, for the notice on screen: null | 'offline' | 'none' | 'map' | 'terrain' | 'stretch' | 'feet' | 'colour' | 'tall'. */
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
        attend(worker);
        return worker;
    }

    /** What the worker says is heard from now on. @returns {(data:object) => void} hears one more thing it has said */
    function attend(w) {
        const heard = (data) => {
            building = !!data.building;
            if (building) step = Math.max(step, 1);
            tile = data.site?.detail ?? tile;
            if (data.shore && (data.id === id || data.id === coming?.id)) floods();
            if (coming && data.id === coming.id) { met(coming, data); return; }
            if (building || data.id !== id) return;                      // another place was asked for since
            if (data.error) { failed(); return; }
            if (data.site) data.site.exact = exactly;
            if (data.site && place && moved() && poor(data.missing)) { failed(); return; }      // (he has walked out of the last place's middle, and that one is whole)
            if (data.site) {
                // (Of two that wait for the same programs only the later one is shown: the whole place.)
                const mine = ++arrivals, of = posted;
                step = 2;
                drawable(data.site.terrain.peak).then(() => { if (data.id === id && mine === arrivals) install(data.site, data.skyline, data.hills, data.missing, !!data.partial, of); });
            }
            else if (data.skyline) {                             // (or only word that nothing is being built any more)
                linePending = false;
                lineEye = data.eyeM;
                if (place) place.line = data.skyline;        // (bind)
                onSkyline(line = data.skyline);
                adapt();
            }
        };
        w.addEventListener('message', ({ data }) => heard(data));
        w.addEventListener('error', (e) => {
            e.preventDefault?.();
            worker?.terminate();
            worker = null;
            building = false;
            linePending = false;
            if (coming) missed(coming);
            if (due || state === 'loading' || place?.partial || key !== (place ? place.key : '')) failed();
        });
        return heard;
    }

    /** Nothing came: the plain ground, a word on screen, and another try later (or at once when the network is back). */
    function failed() {
        due = false;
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

    /** What a place that has come is missing (geo/scenery-worker.js), and whether it is asked for again. */
    function judged(missing) {
        problem = missing.length ? missing.includes('map') ? 'map' : missing.includes('terrain') ? 'terrain' : missing[0] : null;
        // (Offline a place that has all that is near is not built again and again: the network coming back is heard of.)
        if (poor(missing) || (problem === 'stretch' && globalThis.navigator?.onLine !== false)) later(); else tries = 0;
    }
    /** Asks again for a place that is missing something, ever less often. */
    function later() {
        clearTimeout(retryT);
        if (tries >= 5) return;
        retryT = setTimeout(() => { if (wanted && problem) { hushed = true; retry(); } }, 8000 * 2.5 ** tries++);
    }

    /** Asks again now for what is missing (the notice's button, the network coming back, somebody who finds no way on). Not while it is on its way, and not in a step: then it is asked for after that. */
    function retry() {
        if (!wanted) return;
        if (coming) { owed = true; return; }
        if (place && (due || (key && !problem && !moved()))) return;
        key = '';
        want(wanted);
    }
    /** The place want() has asked for is on its way; it was put off for a step; somebody is on such a step. */
    let due = false, owed = false, afoot = false;
    // A lost context takes the atlas and the probes with it. They are let go while it is lost (every GL call is a no-op
    // then) and made anew at once afterwards, also when the light stands still.
    const offLost = rc.onContextLost?.(() => {
        shadows.release();
        light.release();
        undress();
        if (waiting) loosen(waiting);
        // (What throws the plants' shadows hangs in no scene: context.js, which lets go of those, does not find it.)
        if (place) { place.caster?.geometry.dispose(); for (const q of place.parts) q?.loosen(); }
        while (gone.length) gone.shift()();
        if (coming?.p) { loosen(coming.p); coming.ok = false; }
        sent = null;
    });
    const offRestored = rc.onContextRestored?.(() => { light.reset(); if (coming?.p) ready(coming); rc.invalidate(); });
    const onOnline = () => { if (problem) { tries = 0; due = false; retry(); } };
    globalThis.addEventListener?.('online', onOnline);

    // ---- a place's GPU data ---------------------------------------------------------------------

    const attribute = (array, n, normalized) => new THREE.BufferAttribute(array, n, normalized);

    /** Two meshes over one indexed geometry: the sectors in view are one or two runs of its index. Each with its depth-only twin. */
    function runs(into, name, attrs, index, mat, order, depth) {
        const idx = attribute(index, 1);
        return [0, 1].map((i) => {
            const g = geometry();
            for (const [k, a] of Object.entries(attrs)) g.setAttribute(k, a);
            g.setIndex(idx);
            const m = new THREE.Mesh(g, mat);
            m.name = `${name}.${i}`;
            m.frustumCulled = false;
            m.matrixAutoUpdate = false;
            m.renderOrder = order;
            into.push(m);
            if (!depth) return m;
            const d = m.userData.depth = new THREE.Mesh(g, depth);
            d.name = `${name}.${i}.depth`;
            d.frustumCulled = false;
            d.matrixAutoUpdate = false;
            d.renderOrder = -200;
            into.push(d);
            return m;
        });
    }

    /** A caster over all of a run's index (the runs show only what is in view). */
    function whole(run) {
        const g = geometry();
        for (const [k, a] of Object.entries(run.geometry.attributes)) g.setAttribute(k, a);
        g.setIndex(run.geometry.index);
        return new THREE.Mesh(g, run.material);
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
    /**
     * One triangle without any area in the stand-in's stead. (It has none of the attributes: whole numbers must therefore all be `normalized`. For plain ones Direct3D
     * compiles the vertex shader once more, in the first frame that has them.)
     */
    const speck = (o) => Object.assign(o.isPoints ? new THREE.Points(SPECK, o.material) : new THREE.Mesh(SPECK, o.material), { frustumCulled: false });
    let rehearsed = false;
    /** What a new site still has to do, one piece a frame: uploads into the stage, the change-over, the parts. */
    let jobs = [];

    /** Sends some of a geometry's buffers ahead by themselves: a city's are tens of megabytes, too much for one frame. */
    let parcel = null;
    function sending(attrs, index, mat) {
        if (parcel) {                                        // (let go of without its buffers: those are the mesh's)
            for (const k of Object.keys(parcel.attributes)) parcel.deleteAttribute(k);
            parcel.setIndex(null);
            parcel.dispose();
        }
        parcel = geometry();
        for (const [k, a] of attrs) parcel.setAttribute(k, a);
        if (index) parcel.setIndex(index);
        parcel.setDrawRange(0, 0);
        return Object.assign(new THREE.Mesh(parcel, mat), { frustumCulled: false });
    }
    /** So much of small things goes in one piece (bytes). */
    const PIECE = 1.5e6;
    /** All buffers of some geometries, each once, in pieces: [attributes, index][]. */
    function pieces(geometries) {
        const seen = new Set(), out = [];
        let some = [], bytes = 0;
        const close = () => { if (some.length) out.push([some, null]); some = []; bytes = 0; };
        for (const g of geometries) {
            for (const [k, a] of Object.entries(g.attributes)) {
                if (seen.has(a)) continue;
                seen.add(a);
                if (some.length && bytes + a.array.byteLength > PIECE) close();
                some.push([some.length ? `a${some.length}` : k, a]);
                bytes += a.array.byteLength;
            }
            if (g.index && !seen.has(g.index)) { seen.add(g.index); if (bytes + g.index.array.byteLength > PIECE) close(); out.push([some, g.index]); some = []; bytes = 0; }
        }
        close();
        return out;
    }

    /** The ground's maps: what the shaders know a place by. */
    const MAPS = ['uCoverN', 'uCoverF', 'uReliefN', 'uReliefF', 'uHills', 'uGroundN', 'uWalls', 'uSoak'];
    function mapsOf(site) {
        const plain = (data, n, format, type) => Object.assign(new THREE.DataTexture(data, n, n, format, type), { needsUpdate: true }), soft = (t) => { t.minFilter = t.magFilter = THREE.LinearFilter; return t; };
        const hillMap = new THREE.Data3DTexture(site.terrain.hills, HILLS.az, HILLS.r, HILLS.dir);
        hillMap.format = THREE.RedFormat;
        hillMap.minFilter = hillMap.magFilter = THREE.LinearFilter;
        hillMap.wrapS = hillMap.wrapR = THREE.RepeatWrapping;
        hillMap.unpackAlignment = 1;
        hillMap.needsUpdate = true;
        return {
            uCoverN: coverTexture(site.near), uCoverF: coverTexture(site.far), uReliefN: reliefTexture(site.near), uReliefF: reliefTexture(site.far), uHills: hillMap,
            uGroundN: soft(plain(site.near.ground, GROUND_N, THREE.RGFormat, THREE.HalfFloatType)), uSoak: soft(plain(site.soak, SOAK_N, THREE.RGBAFormat, THREE.UnsignedByteType)),
            ...(site.walls && { uWalls: plain(site.walls, WALLS_N, THREE.RGBAFormat, THREE.UnsignedByteType) }),
        };
    }
    function grainOf(data) {
        const t = new THREE.DataTexture(data, DETAIL_N, DETAIL_N, THREE.RGBAFormat, THREE.UnsignedByteType);
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.magFilter = THREE.LinearFilter;
        t.generateMipmaps = true;
        t.anisotropy = tier === 'low' ? 2 : 8;
        t.needsUpdate = true;
        return t;
    }
    /** A stone's size (m), so that a whole number of `m` of them fit into the 500 m after which the map's patterns begin again. */
    const fitted = (size, m) => 500 / (m * Math.max(1, Math.round(500 / m / size)));

    /**
     * What a place is drawn from: its meshes and maps, its town and plants (`parts`, in their order), its shadows and probes, and what the uniforms must hold while it is looked
     * at (bind). Nothing of it is on the graphics card yet, and nothing is shown.
     */
    function housed(site, skyline, terrainLine, partial, of) {
        const tr = site.terrain, b = site.buildings, made = [], over = site.over;
        const terrain = runs(made, 'scenery.terrain', {
            position: attribute(tr.pos, 3), aNormal: attribute(tr.normal, 4, true), aTone: attribute(tr.tone, 4, true),
        }, tr.index, terrainMat, -48);
        // What lies lower than the ground (geo/sunk.js): the terrain leaves it out, this sheet of the same stuff shows only that.
        const low = site.sunk?.index?.length ? new THREE.Mesh(geometry(), terrainMat) : null;
        if (low) {
            for (const [k, a] of [['position', attribute(site.sunk.pos, 3)], ['aNormal', attribute(site.sunk.normal, 4, true)], ['aTone', attribute(site.sunk.tone, 4, true)], ['aSink', attribute(site.sunk.sink, 2)]]) low.geometry.setAttribute(k, a);
            low.geometry.setIndex(attribute(site.sunk.index, 1));
            low.name = 'scenery.sunk';
            low.frustumCulled = low.matrixAutoUpdate = false;
            low.renderOrder = -48;
        }
        // Of the ground only the nearer rings go ahead (cull): they hide nearly all that lies under the picture's lower half, and the rest has as many corners.
        const low8 = site.low ? attribute(site.low, 1, true) : null, near = tr.groups.slice(0, SECTORS).map(() => {
            const g = geometry(), m = new THREE.Mesh(g, terrainDepth);
            g.setAttribute('position', terrain[0].geometry.getAttribute('position'));
            if (low8) g.setAttribute('aLow', low8);
            g.setIndex(terrain[0].geometry.index);
            m.name = 'scenery.terrain.near';
            m.frustumCulled = m.matrixAutoUpdate = false;
            m.renderOrder = -200;
            made.push(m);
            return m;
        });
        const attrs = b && { position: attribute(b.pos, 3), aWall: attribute(b.wall, 4, true), aTone: attribute(b.tone, 4, true), aFace: attribute(b.face, 4, true) };
        // Buildings first: they hide much of the terrain, whose shading is dearer.
        const buildings = b ? runs(made, 'scenery.buildings', attrs, b.index, buildingMat, -49, buildingDepth) : [];
        // Those no street-level eye can see join once it rises.
        const upper = b ? runs(made, 'scenery.upper', attrs, b.index, buildingMat, -49, buildingDepth) : [];
        const close = b ? runs(made, 'scenery.close', attrs, b.index, buildingMat, -49.5, buildingDepth).slice(0, 1) : [];
        if (b) made.length -= 2;                             // one run is enough here
        for (const m of made) m.geometry.setDrawRange(0, 0);
        if (close[0]) close[0].geometry.setDrawRange(...b.groups[SECTORS]);
        if (low) made.push(low);
        if (site.lamps.length) {
            const g = geometry();
            g.setAttribute('position', attribute(new Float32Array(site.lamps.length / 4 * 3), 3));
            g.setAttribute('aLamp', attribute(site.lamps, 4));
            const lamps = new THREE.Points(g, lampMat);
            lamps.name = 'scenery.lamps';
            lamps.frustumCulled = false;
            lamps.renderOrder = -47;
            made.push(lamps);
        }
        return {
            key: of, partial, site, at: site.at, home: site.home, open: site.open, tier: site.tier, made, maps: mapsOf(site), caster: b ? whole(buildings[0]) : null, parts: parts.map((q) => q.prepare(site)),
            terrain, near, buildings, upper, close, tGroups: tr.groups, tStreet: tr.street, bGroups: b?.groups ?? null, bRest: b?.rest ?? null, bReach: b?.reach ?? null,
            counts: site.counts, groundM: site.groundM, peak: tr.peak, hillTop: hillTops(tr.hills), sight: site.near.sight, waterM: site.waterM, shut: site.near.shut, shore: site.shore, coast: site.coast, maxEyeM: site.maxEyeM, lamps: site.lamps,
            look: Number.isFinite(site.stand[2]) ? { lat: site.lat, lon: site.lon, azDeg: site.stand[2], side: site.stand[3] } : null, hills: terrainLine, line: skyline,
            is: {
                uMapM: new THREE.Vector4(site.near.n * site.near.cell, site.near.cell, site.far.n * site.far.cell, site.far.cell), uRect: new THREE.Vector4(...site.rect),
                uPave: new THREE.Vector4(fitted(site.pave[0], 1), fitted(site.pave[1], 2), site.pave[2], site.pave[3]), uScript: new THREE.Vector2(site.script ?? 0, 0), uMapO: new THREE.Vector3((over[0] % 500 + 500) % 500, (over[1] % 500 + 500) % 500, over[2]),
                uEye: new THREE.Vector4(0, 0, eyeM, 0), uWalk: new THREE.Vector2(), uLay: new THREE.Vector2(), uSunk: new THREE.Vector3(site.sunk?.high && 1, site.sunk?.far ?? 0, Math.max(site.sunk?.most ?? 0, site.wells?.length ? 2.9 : 0)),
            },
            wells: Array.from({ length: WELLS }, (_, i) => new THREE.Vector4(...(site.wells ?? []).slice(4 * i, 4 * i + 4))), wellN: (site.wells?.length ?? 0) / 4,
            topM: Math.max(site.tallest + 40, 60), farLod: Math.log2(1200 / site.far.cell), shadow: shadows.side(), probes: light.side(),
        };
    }
    /** All that reaches the graphics card of a place goes from it; what it is made of stays. */
    function loosen(p) {
        for (const m of p.made) m.geometry.dispose();
        for (const t of Object.values(p.maps)) t.dispose();
        for (const q of p.parts) q?.loosen();
        p.caster?.geometry.dispose();                        // (three holds on to the arrays of a geometry nobody disposes)
        shadows.letGo(p.shadow);
        light.letGo(p.probes);
    }

    const NOWHERE = { maps: {}, is: {}, hills: null, line: null, shadow: shadows.side(), probes: light.side() };
    /** Atlas and probes are large, and one of each will do but for a step: the next place goes on with the last one's. */
    function inherit(from, to) { [to.shadow, from.shadow] = [from.shadow, to.shadow]; [to.probes, from.probes] = [from.probes, to.probes]; }
    /** From now on the uniforms hold this place's maps and measures, and its shadows and probes are those that are drawn and read. */
    function bind(p) {
        if (place) for (const k of ['uEye', 'uWalk', 'uLay']) place.is[k].copy(own[k].value);
        place = p;
        const q = p ?? NOWHERE;
        for (const k of MAPS) own[k].value = q.maps[k] ?? null;
        for (const k in q.is) own[k].value.copy(q.is[k]);
        own.uWellN.value = p?.wellN ?? 0;
        if (p) { own.uWells.value = p.wells; own.uOpenSea.value.y = p.farLod; own.uTopM.value = p.topM; maxEyeM = p.maxEyeM; }
        hills = q.hills;
        line = q.line;
        shadows.use(q.shadow);
        light.use(q.probes);
        hilly();
    }
    /** Something is drawn for a place that is not shown yet (its shadows, its light): as if one stood there, in the light of the moment. */
    function inside(p, draw) {
        const was = place, sees = maxEyeM;
        bind(p);
        if (moment) setLight(moment);
        try { draw(); } finally {
            bind(was);
            maxEyeM = sees;
            if (moment) setLight(moment);
        }
    }

    /**
     * Takes a site from the worker. Its buffers and textures go to the graphics card one a frame while the old place
     * (or the mist) is still shown, then everything changes over at once: a million triangles in one frame would be
     * a visible hitch in the middle of the flight down.
     * @param {boolean} partial only the neighbourhood so far; the rest follows (scenery-worker.js)
     * @param {string} of the request it answers (want()'s key)
     */
    function install(site, skyline, terrainLine, missing, partial, of) {
        drop();                                              // an older site still waiting to be shown
        if (!partial) due = false;
        const p = waiting = housed(site, skyline, terrainLine, partial, of), grain = tile ? grainOf(tile) : null;
        const up = (t) => () => rc.renderer.initTexture(t), send = (gs) => pieces(gs).map(([attrs, index]) => () => { stage.clear(); stage.add(sending(attrs, index, full ? terrainMat : lean.twin(terrainMat) ?? terrainMat)); });      // (by whatever program is linked: with another all would stand still until it is)
        jobs = [
            ...Object.values(p.maps).map(up), ...(grain ? [up(grain)] : []), ...send(p.made.map((m) => m.geometry)),
            () => {
                stage.clear();
                waiting = null;
                const old = place, again = !!old, seen = own.uReveal.value;     // the same place in another quality, or made whole: no new mist
                inherit(old ?? NOWHERE, p);                  // (its shadows and its light stay till the new ones come, and one stands where one stood)
                if (again) {
                    carry(old, p);
                    leave(old);
                }
                for (const m of p.made) group.add(m);
                if (grain) { own.uDetail.value?.dispose(); own.uDetail.value = grain; tile = null; }
                bind(p);
                if (again) light.nudge(); else light.reset();
                shore = site.coast ? { lat: site.lat, lon: site.lon, coast: site.coast } : null;
                serial++;
                mood.lamps = site.lamps;                     // (rain is seen about them: render/rainfall.js)
                lineEye = EYE_M;
                linePending = false;
                setEye(askedEye);
                own.uReveal.value = again ? seen : 0;
                if (!again) mood.blinks++;
                revealing = own.uReveal.value < 1;
                judged(missing);
                onSkyline(line);
                state = '';
                setState('ready');
            },
            ...p.parts.flatMap((q, i) => (q ? [...(q.textures ?? []).map(up), ...send(q.geometries), () => q.take()] : [() => parts[i].clear()])),
            ...(site.coast && !sea ? [() => floods()] : []),
            () => { stage.clear(); shadows.setCasters(castersOf(p)); light.nudge(); },
        ];
        rc.invalidate();
    }
    const castersOf = (p) => [...(p.caster ? [{ mesh: p.caster }] : []), ...p.parts.flatMap((q) => q?.casters ?? [])];
    /** The eye goes over from one place's metres to another's, as high above the ground as it is; and so do the patterns that lie on the walk (shaders/winter.glsl.js). */
    const move = new Float64Array(2);
    function carry(from, to) {
        latLonToOffset(from.at, to.at.lat, to.at.lon, move);
        const [e, n] = move, wind = own.uBlow.value, up = to.groundM - from.groundM, { uEye, uWalk, uLay } = to.is, live = from === place ? own : null, at = (k) => (live ? live[k].value : from.is[k]);
        uWalk.set(at('uWalk').x + e, at('uWalk').y + n);
        uLay.set(at('uLay').x + e * wind.x + n * wind.y, at('uLay').y - e * wind.y + n * wind.x);
        uEye.set(at('uEye').x - e, at('uEye').y - n, at('uEye').z - up, at('uEye').w - up);
        if (Math.hypot(uEye.x, uEye.y) < 0.02) uEye.set(0, 0, eyeM, 0);
    }

    /** The site in the stage, until it is shown. */
    let waiting = null;
    /** … was overtaken before it was. */
    function drop() {
        jobs = [];
        stage.clear();
        for (const q of place?.parts ?? []) q?.drop();       // (its town or its plants had yet to come)
        if (waiting) { for (const q of waiting.parts) q?.drop(); loosen(waiting); }
        waiting = null;
    }
    /** A place goes out of the picture and from the card. Its parts stay until the next one's come. */
    function leave(p) {
        for (const m of p.made) group.remove(m);
        for (const m of p.made) m.geometry.dispose();
        for (const t of Object.values(p.maps)) t.dispose();
        p.caster?.geometry.dispose();
        shadows.letGo(p.shadow);
        light.letGo(p.probes);
    }

    /** Nothing is shown any more: another place was asked for. */
    function clear() {
        drop();
        if (!place) return;
        const p = place;
        shadows.setCasters([]);
        inherit(p, NOWHERE);
        bind(null);
        leave(p);
        for (const q of parts) q.clear();
        mood.lamps = shore = null;
        revealing = false;
        onSkyline(null);
    }

    // ---- a step ---------------------------------------------------------------------------------

    /** Draws what is sent ahead of a step: beside the picture, so that a view at rest stays at rest. */
    let aside = null;
    function send(...meshes) {
        const r = rc.renderer, prev = r.getRenderTarget(), auto = r.autoClear;
        aside ??= { scene: new THREE.Scene(), eye: new THREE.PerspectiveCamera(), to: new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }) };
        aside.scene.clear();
        aside.scene.add(...meshes);
        r.autoClear = false;
        r.setRenderTarget(aside.to);
        r.render(aside.scene, aside.eye);
        r.setRenderTarget(prev);
        r.autoClear = auto;
        aside.scene.clear();
    }
    /**
     * No large piece is sent before the last one has gone through: a card that is behind makes whoever sends it more wait for a tenth of a second. (A fence only changes between two tasks, and asking costs nothing.)
     * @returns {boolean} is the way free
     */
    let sent = null, sentAt = 0;
    const BEHIND_MS = 45;                                    // (but a card that is busy with something else altogether is not waited for)
    function free() {
        if (!sent) return true;
        const gl = rc.renderer.getContext();
        if (gl.getSyncParameter(sent, gl.SYNC_STATUS) !== gl.SIGNALED && performance.now() - sentAt < BEHIND_MS) return false;
        gl.deleteSync(sent);
        sent = null;
        return true;
    }
    function fence() {
        const gl = rc.renderer.getContext();
        if (sent) gl.deleteSync(sent);
        sent = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        sentAt = performance.now();
        gl.flush();
    }
    /** One triangle of each mesh of a place, in its own programs: Direct3D makes its own copy of a buffer when it is first drawn from, and that need not be in the frame everything changes over. (Not where the picture goes straight to the canvas: into a target they would be other programs.) */
    function touched(p) {
        const all = [...p.made, ...p.parts.flatMap((q) => q?.meshes ?? [])], out = [], seen = new Set();
        for (const m of all) {
            if (seen.has(m.geometry)) continue;              // (the depth's twin)
            seen.add(m.geometry);
            out.push(() => inside(p, () => {
                const { start, count } = m.geometry.drawRange, on = m.visible;
                m.geometry.setDrawRange(0, 3);
                m.visible = true;
                send(m);
                m.visible = on;
                m.geometry.setDrawRange(start, count);
            }));
        }
        return out;
    }

    /**
     * Asks for the place about a spot some way off in this one (render/steps.js), to stand there exactly. It is built in the worker and made ready beside the drawing, a job
     * at a time (`work`); nothing is shown of it before cross().
     * @param {{lat:number, lon:number}} at
     * @returns {object} {ok: it can be shown, off: it could not be had, done: 0…1}
     */
    function ask(at) {
        forget();
        // (A place still on its way to him would take this one from under his feet, and the metres he goes by with it: it comes no more.)
        if (due) { owed = true; due = false; id = ++asks; key = place.key; }
        const c = coming = { id: ++asks, at, tier, p: null, jobs: [], all: 0, ok: false, off: false, missing: [], get done() { return this.ok ? 1 : this.p ? 0.55 + 0.30 * (1 - this.jobs.length / this.all) + 0.15 * this.lit : building ? 0.35 : 0.12; }, lit: 0, passes: 0 };
        const w = ensureWorker();
        if (w) w.postMessage({ op: 'site', id: c.id, lat: at.lat, lon: at.lon, tier, whole: true, exact: true, home: place.home, offline: globalThis.navigator?.onLine === false });
        else c.off = true;
        return c;
    }
    /** Word from the worker about it. */
    function met(c, data) {
        if (data.error) { missed(c); return; }
        if (!data.site) return;
        if (poor(data.missing)) { missed(c); return; }       // (what one has is better than half of a new place)
        c.missing = data.missing;
        data.site.exact = true;
        c.p = housed(data.site, data.skyline, data.hills, false, `${spotOf(c.at, true)},${c.tier}`);
        ready(c);
        c.heard?.();
    }
    function missed(c) { c.off = true; c.heard?.(); }
    /** Is the ground itself, or what stands on it, not there? */
    const poor = (missing) => missing.includes('map') || missing.includes('terrain');
    /** What is to be done until it can be shown: textures and buffers, the shadows about the new spot, the light in its streets. */
    function ready(c) {
        const { p } = c, all = [...p.made.map((m) => m.geometry), ...p.parts.flatMap((q) => q?.geometries ?? [])];
        carry(place, p);
        p.is.uEye.set(0, 0, eyeM, 0);
        inside(p, () => { shadows.setCasters(castersOf(p)); light.reset(); });
        c.jobs = [
            ...[...Object.values(p.maps), ...p.parts.flatMap((q) => q?.textures ?? [])].map((t) => () => { rc.renderer.initTexture(t); if (t.image.data.byteLength > 5e5) fence(); }),
            // (The shadows before the first draw of its meshes: a program that reads shadows draws an error without their atlas, and nothing would have been made ready.)
            ...pieces(all).map(([attrs, index]) => () => { send(sending(attrs, index, sendMat)); fence(); }), ...[0, 1, 2, 3].map((i) => () => { inside(p, () => shadows.part(i, own.uKeyDir.value)); fence(); }), ...(rc.direct ? [] : touched(p)), () => fence(),
        ];
        c.all = c.jobs.length;
        c.ok = false;
        c.lit = 0;
    }
    /** One piece of that work. @returns {boolean} whether it was done: there is some, and the way is free */
    function work() {
        const c = coming;
        if (rc.lost) return false;
        if (gone.length) { gone.shift()(); if (!c?.p) return true; }
        if (!c?.p || c.ok || !free()) return false;
        // (The light comes last, a pass at a time: it asks for maps and shadows.)
        if (c.jobs.length) c.jobs.shift()();
        else { inside(c.p, () => { light.update(false); c.lit = light.done; c.ok = c.lit >= 1; }); if (++c.passes % 3 === 0) fence(); }
        return true;
    }
    /** Nobody goes there after all. */
    function forget() {
        const c = coming;
        coming = null;
        if (!c) return;
        if (!c.p && !building) worker?.postMessage({ op: 'cancel' });
        if (c.p) { for (const q of c.p.parts) q?.drop(); gone.push(() => loosen(c.p)); }
    }
    /**
     * The place that was asked for takes the old one's place, all of it in this frame; that one is let go of in the next ones.
     * @param {() => void} told called when it stands and before anybody hears of it
     */
    function cross(told) {
        const { p, missing } = coming, old = place;
        id = coming.id;                                      // (the worker knows its skyline by that)
        coming = null;
        carry(old, p);
        for (const m of old.made) group.remove(m);
        for (const m of p.made) group.add(m);
        for (const [i, q] of p.parts.entries()) if (q) q.take(true, gone); else parts[i].clear(gone);
        if (sea && parts.indexOf(sea) >= p.parts.length) { if (p.coast) sea.install(p.site); else sea.clear(gone); }      // (the sea's code came meanwhile)
        bind(p);
        gone.push(() => { for (const t of Object.values(old.maps)) t.dispose(); shadows.letGo(old.shadow); light.letGo(old.probes); }, () => { for (const m of old.made) m.geometry.dispose(); old.caster?.geometry.dispose(); });
        shore = p.coast ? { lat: p.site.lat, lon: p.site.lon, coast: p.coast } : null;
        if (p.coast && !sea) floods();
        serial++;
        mood.lamps = p.lamps;
        lineEye = EYE_M;
        linePending = owed = false;
        spot = spotOf(p.at, true);
        key = posted = p.key;
        wanted = { ...p.at };
        judged(missing);
        const wide = opened;
        setEye(askedEye);
        if (moment) setLight(moment);
        adjust(own.uSettle.value * wide / opened);
        told();
        onSkyline(line);
        state = '';
        setState('ready');
    }

    // ---- what to show ---------------------------------------------------------------------------

    /**
     * The place to show, or null for none (layer off, globe view, Mars). The current one stays loaded
     * while hidden, so going back to the sky view is instant.
     * @param {{lat:number, lon:number, exact?:boolean, home?:object|null}|null} at `exact`: he stands at these very coordinates; `home`: where the walk began that led him there, if an address says so
     */
    function want(at) {
        const hush = hushed;                                 // a try nobody asked for: nothing changes on screen until it succeeds
        hushed = false;
        wanted = at;
        if (!at) {
            clearTimeout(retryT);
            forget();
            if (state === 'loading' || key !== (place ? place.key : '')) { id = ++asks; worker?.postMessage({ op: 'cancel' }); key = place ? place.key : ''; }
            setState('off');
            return;
        }
        // (Whoever has taken a step stands there already, whatever the digits of it say.)
        const here = standing(at) ? spot : spotOf(at, at.exact), k = `${here},${tier}`;
        // (Back in the street, and still beside the middle of the last place: the one about him is asked for now.)
        const lacks = state === 'off' && !!place && moved() && !coming && !due;
        if (k === key && !lacks) { if (state === 'off') setState(place ? 'ready' : 'loading'); return; }
        // Another quality of the same place replaces it when it is built; another place starts from nothing.
        const same = place && here === spot, exact = same ? !!place.site.exact || moved() : !!at.exact;
        if (here !== spot) { tries = 0; problem = null; }
        spot = here;
        key = k;
        id = ++asks;
        due = owed = false;
        forget();
        if (!same) clear();
        if (Math.abs(at.lat) > MAX_LAT) { setState('none'); return; }
        if (!same) { if (!hush || state === 'off') setState('loading'); } else if (state === 'off') setState('ready');
        due = true;
        step = 0;
        const mine = id, to = same && exact ? offsetToLatLon(place.at, eye.x, eye.y) : at, home = same && exact ? place.home : exact ? at.home ?? null : null;
        clearTimeout(retryT);
        setTimeout(() => {
            if (mine !== id || !wanted) return;
            // Deep in a build nobody wants any more (seconds, on a slow machine): start afresh.
            if (building) { worker.terminate(); worker = null; building = false; }
            posted = k;
            exactly = exact;
            // (This very place was asked for when the page opened: app/early.js.)
            const ahead = worker ? null : early?.take({ lat: to.lat, lon: to.lon, tier, exact, home });
            if (ahead) {
                worker = ahead.worker;
                id = ahead.id;
                const heard = attend(worker);
                for (const data of ahead.said) heard(data);
                return;
            }
            const w = ensureWorker();
            if (!w) { failed(); return; }
            w.postMessage({ op: 'site', id, lat: to.lat, lon: to.lon, tier, whole: !!same, exact, home, offline: globalThis.navigator?.onLine === false });
        }, performance.now() - asked < 1500 ? SETTLE_MS : 0);
        asked = performance.now();
    }
    /** A place's name: to some 10 m, or to the hand's breadth where somebody stands exactly there. */
    const spotOf = (at, exact) => { const d = exact ? 6 : 4; return `${at.lat.toFixed(d)},${at.lon.toFixed(d)}`; }, moved = () => Math.hypot(eye.x, eye.y) > 0.5;
    /** Does one stand there now? */
    function standing(at) {
        if (!place || (!place.site.exact && !moved())) return false;
        latLonToOffset(place.at, at.lat, at.lon, move);
        return Math.hypot(move[0] - eye.x, move[1] - eye.y) < 2;
    }

    /**
     * The light of the moment, in the local axes.
     * @param {{sun:THREE.Vector3, moon:THREE.Vector3, up:THREE.Vector3, north:THREE.Vector3, east:THREE.Vector3,
     *   sunAltDeg:number, sunExt:ArrayLike<number>, moonK:number, dayGain:number, eclFloor:number, sunVeil:number,
     *   moonVeil:number}} L sunVeil, moonVeil: how much of each the clouds in front of it hold back (render/weather.js);
     *   aurora: what the northern lights throw on the land (render/aurora-sky.js); sunThin, moonThin: the same without the heaps, whose own shadows the shader reads (cloudShade); moonExt, moonDisc:
     *   the Moon's extinction and how bright its disc is, 1 full
     */
    function setLight(L) {
        moment = L;
        const s = L.sunAltDeg, w = weather, cloud = w ? Math.min(1, w.low + 0.75 * w.mid * (1 - w.low) + 0.25 * w.high) : 0;
        lookAt(weigh(w, weights), s, look);
        const rich = tier === 'high' || tier === 'max';
        hourAt(s, hour, rich ? 1 - weights.fog : 0);
        // The day's own colours are a fine day's: each other weather has its own (render/moods.js).
        const noon = own.uNoon.value = mood.noon = smooth(9, 22, s) * L.dayGain * (1 - 0.55 * cloud * cloud) * (1 - weights.fog) * (1 - 0.8 * weights.rain) * (1 - weights.winter) * (1 - 0.5 * weights.overcast);
        own.uNoon.value = mood.noon = noon * (1 - 0.85 * weights.overcast) * (1 - weights.dust);
        own.uOver.value = weights.overcast * smooth(-3, 7, s) * L.dayGain;
        // (Ice clouds up high soften a noon's light, they do not put it out: its shadows stay.)
        // The low Sun's hours.
        const ex = L.sun.dot(L.east), dawn = smooth(-0.4, 0.4, ex / (Math.hypot(ex, L.sun.dot(L.north)) || 1));
        goldAt(weights, s, dawn, gold, rich);
        own.uGold.value.set(gold.k * L.dayGain, dawn);
        own.uGoldCol.value.fromArray(gold.glow).multiplyScalar(L.dayGain);
        // (From a summit the Sun sets below eye level.)
        const low = hills ? Math.max(-hills[Math.round(Math.atan2(L.sun.dot(L.east), L.sun.dot(L.north)) / DEG + 360) % 360], 0) : 0;
        const clear = (d, altDeg) => {                       // past the hills, which no shadow map reaches
            if (!hills) return 1;
            const az = Math.atan2(d.dot(L.east), d.dot(L.north)) / DEG, h = hills[Math.round(az + 360) % 360];
            return h > 0.4 ? smooth(h - 0.5, h + 0.4, altDeg) : 1;
        };
        const thin = L.sunThin * (1 - 0.7 * noon * (1 - smooth(0.25, 0.75, w ? Math.max(w.low, w.mid) : 0))) * (1 - 0.75 * gold.k), veil = (1 - 0.30 * cloud) * (1 - 0.94 * thin) * (1 + 0.10 * noon), sunK = smooth(-0.8, 2.5, s + low) * L.dayGain * veil, lit = s > -12 ? L.dayGain : 1;
        // Mountains catch the Sun from about two degrees under the valley's horizon: rose and gold.
        const high = smooth(300, 1500, place ? place.peak : 0), glowK = high * smooth(-2.4, 0.4, s) * L.dayGain * veil;
        const key = Math.max(smooth(-0.8, 2.5, s + low), high * smooth(-2.4, 0.4, s)) * L.dayGain > 0.01 ? L.sun : L.moon;
        const kd = own.uKeyDir.value.set(key.dot(L.east), key.dot(L.north), key.dot(L.up)).normalize();
        own.uKeyAzAlt.value.set(Math.atan2(kd.x, kd.y) / (2 * Math.PI), Math.asin(clamp(kd.z, -1, 1)) / DEG);
        hilly();
        // What of it reaches the viewer (glitter, the beam in the mist); every other spot asks the hill map itself.
        let here = 1, hid = 0;
        if (key === L.sun) {
            const e = L.sunExt, k = 5.7 * sunK * (0.55 + 0.45 * smooth(0, 18, s)) * (rich ? 1 + 0.6 * noon : 1), warm = 0.24 + 0.76 * (1 - smooth(3, 32, s));
            here = clear(L.sun, s) * (1 - 0.94 * L.sunVeil) / (1 - 0.94 * L.sunThin);
            own.uKeyCol.value.set(k, k * (1 + (e[1] / e[0] - 1) * warm), k * (1 + (e[2] / e[0] - 1) * warm));
            // By day it is cream, whatever the air takes out of it: the shade beside it is blue.
            own.uKeyCol.value.multiply(tmp.set(1, 1 - (rich ? 0.01 : 0.03) * noon, 1 - (rich ? 0.04 : 0.16) * noon));
            // (A Sun this low shines in under the clouds.)
            // … but what the water mirrors is the disc itself: none behind a cloud.
            const bare = clear(L.sun, s) * (1 - L.sunVeil) / (1 - 0.94 * thin);
            here += (clear(L.sun, s) - here) * 0.6 * gold.k;
            own.uKeyCol.value.multiply(tmp.fromArray(gold.key));
            own.uKeyGlint.value.copy(own.uKeyCol.value).multiplyScalar(3.5 * bare);
            // (Nor are there shadows then.)
            own.uKeyCol.value.multiplyScalar(1 - (hid = 0.7 * gold.k * L.sunVeil));
            here /= 1 - hid;
            own.uKeyDisc.value.set(e[0], 0.95 * e[1], 0.85 * e[2]).multiplyScalar(0.6 * SUN_INTENSITY);     // (as render/bodies.js draws it)
            // (The first light up there has crossed the most air: rose and weak, brighter as it yellows; on snow, which else burns out.)
            own.uKeyHigh.value.set(1.8, 0.37, 0.18).multiplyScalar(glowK).lerp(own.uKeyCol.value, high > 0 ? smooth(1, 18, s) : 1).multiplyScalar(1 - 0.35 * high * (1 - smooth(20, 40, s)));
        } else {
            here = clear(L.moon, own.uKeyAzAlt.value.y) * (1 - 0.92 * L.moonVeil) / (1 - 0.92 * L.moonThin);
            // Low down it is orange and weak.
            const e = L.moonExt, k = L.moonK * (1 - 0.30 * cloud) * (1 - 0.92 * L.moonThin) * (1 - smooth(-2.6, -0.8, s));
            own.uKeyCol.value.set(0.100 * Math.min(e[0] / 0.83, 1), 0.150 * Math.min(e[1] / 0.73, 1), 0.235 * Math.min(e[2] / 0.57, 1)).multiplyScalar(k);
            // Its path on the water grows as the last of the twilight goes, never brighter than the disc (as render/bodies.js draws it).
            own.uKeyGlint.value.set(e[0], e[1], e[2]).multiplyScalar(2.3 * k * here * (1 - L.moonVeil) * (1 - smooth(-10, -5, s)));
            own.uKeyDisc.value.set(e[0], e[1], e[2]).multiplyScalar((0.5 + 3.5 * (1 - smooth(-8, 2, s))) * L.moonDisc);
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
        const sunLeft = Math.min(look.sun, 1 - 0.96 * smooth(0, 0.5, weights.fog));       // (no shadow is left in it long before it is dark)
        own.uKeyCol.value.multiplyScalar(sunLeft);
        own.uKeyHigh.value.multiplyScalar(sunLeft);
        if (weights.winter > 0) for (const v of [own.uKeyCol.value, own.uKeyHigh.value, own.uGlowCol.value]) {      // (a winter's Sun is a coin: it lights and does not warm)
            const l = 0.32 * v.x + 0.5 * v.y + 0.18 * v.z;
            v.lerp(v === own.uGlowCol.value ? tmp.set(l * 0.85, l, l * 1.12) : tmp.set(l * 1.03, l, l * 0.93), 0.78 * weights.winter);
        }
        a.multiply(tmp.fromArray(gold.sky));
        if (hid > 0) {                                       // (what the cloud keeps of it comes from all sides, less red)
            const v = own.uKeyCol.value, l = 0.16 * hid / (1 - hid) * (0.2126 * v.x + 0.7152 * v.y + 0.0722 * v.z);
            a.add(tmp.set(1.25 * l, 0.95 * l, 0.80 * l));
        }
        const fogK = weights.fog * (1 + (1 - weights.fog) * (1 - weights.winter));        // (thin mist already has the fog's light; a snowstorm keeps its own)
        fogLight(fogK, s);
        const dull = 0.2126 * a.x + 0.7152 * a.y + 0.0722 * a.z;
        a.lerp(tmp.set(0.94 * dull, dull, 1.06 * dull), 0.8 * fogK);
        a.multiply(tmp.fromArray(look.sky));
        uMistCol.value.multiply(tmp);
        if (L.aurora?.y > 0) a.add(tmp.copy(L.aurora).multiplyScalar((1 - 0.85 * cloud) * (1 - weights.fog)));      // (over everything: snow goes green under a storm)
        bounce.copy(own.uKeyCol.value).multiplyScalar(0.10 * Math.max(own.uKeyDir.value.z, 0.15)).addScaledVector(a, 0.20);
        adapt();
        const gx = L.sun.dot(L.east), gy = L.sun.dot(L.north), gl = Math.hypot(gx, gy) || 1;
        own.uGlow.value.set(gx / gl, gy / gl, 1, 0);
        own.uNightK.value = Math.max(1 - smooth(-5, 1.2 + 3 * cloud, s), f * 0.8);       // (the lamps come on while the west still glows)
        own.uLateK.value = 0.45 + 0.55 * smooth(-38, -14, s);
        // In fog they stay on all day.
        own.uNightK.value = Math.max(own.uNightK.value, 0.9 * smooth(0.1, 0.8, weights.fog));
        // Mist: always a breath of it, deeper round sunrise, sunset and through the night, and as deep as
        // the real air when it is hazy or foggy.
        const dusk = 1 - smooth(2, 16, s), humid = w ? w.humidity * w.humidity : 0.6;
        const fog = w && w.visM != null ? Math.max(0, 2.6 / Math.max(w.visM, 60) - 1 / 4000) : 0;
        uMist.value.set(look.mist * (0.55 + 0.75 * humid) * (1 - 0.55 * smooth(6, 30, s)) / (900 - 520 * dusk) + look.mist * fog, 30 - 14 * dusk + 260 * smooth(0, 1 / 500, fog), Math.exp(-Math.max(place?.groundM ?? 0, 0) / 2600) / (13500 + 3500 * dusk));      // (thinner on the heights)
        thick = uMist.value.x *= gold.mist;
        uMist.value.y *= 1 - 0.72 * weights.fog;             // (it lies on the town: from high up the roofs stand out of it)
        own.uWet.value = w ? w.wet : 0;
        own.uPool.value = w ? w.pool ?? 0 : 0;
        own.uSnow.value = w ? smooth(0.004, 0.05, w.snowDepthM) : 0;
        frostOf(w, frost);
        own.uHoar.value.set(frost.hoar, (w?.snowLineM ?? 1e5) + (place?.home && Number.isFinite(place.home.z) ? place.home.z - place.groundM : 0),      // (it is metres above where the walk began)
             w ? smooth(-1.5, -4, w.tempC) : 0, w ? w.snowDepthM : 0);
        shared.uMistTint.value.set(1 - 0.24 * weights.winter, 1 - 0.04 * weights.winter, 1 + 0.08 * weights.winter);
        own.uFrost.value.set(frost.deep, frost.fresh, frost.sea, -(place?.groundM ?? 99));
        own.uBlow.value.w = frost.blow;
        if (w) { own.uBlow.value.x = -Math.sin(w.windDeg * DEG); own.uBlow.value.y = -Math.cos(w.windDeg * DEG); }
        uKeyW.value.copy(key);
        uMistKey.value.copy(own.uKeyCol.value).multiplyScalar(0.8 * here);
        // What the whole picture is graded with (render/postfx.js setMood).
        mood.shadow.set(hour[9], hour[10], hour[11]).lerp(ONE, 0.85 * fogK).multiply(tmp.fromArray(look.shade));
        mood.light.set(hour[12], hour[13], hour[14]).lerp(ONE, 0.85 * fogK).multiply(tmp.fromArray(look.light));
        mood.lift.set(hour[15], hour[16], hour[17]).add(tmp.fromArray(look.lift));
        mood.sat = hour[18] * (1 - 0.18 * cloud * cloud) * look.sat;
        mood.glow = Math.max(hour[19], look.glow);
        mood.expo = look.expo;
        mood.bite = look.bite;
        mood.rim = look.rim;
        // How much the eye may open and close (render/eye.js): by day; the low Sun's hour, the fog and the night are lit as they are meant to be.
        mood.eyed = smooth(3, 14, s) * (1 - 0.6 * gold.k) * (1 - weights.fog) * (1 - 0.5 * weights.winter);
        // How much of film there is in the picture (render/postfx.js): light that runs over, by day and with the Sun low; and the lens's own fringe, less by night, when one looks at stars.
        mood.film = Math.min(1, noon + 0.75 * gold.k * smooth(8, 22, s) + 0.25 * gold.k) * (1 - weights.fog) * (1 - 0.6 * weights.winter);
        mood.lens = 0.35 + 0.65 * smooth(-6, 4, s);
        mood.expo *= gold.expo;
        mood.bite *= gold.bite * (rich ? 1 + 0.05 * noon : 1);
        mood.sat *= gold.sat;
        // Beams in the air: strong while the light stands low, a breath of them at noon.
        mood.beam.copy(own.uKeyCol.value).multiplyScalar(here).multiplyScalar(2.6 - 1.5 * smooth(12, 45, Math.abs(own.uKeyAzAlt.value.y))).multiplyScalar(1 - 0.5 * weights.winter);
        mood.beam.multiplyScalar(1 - fogK);                  // (in fog light comes from nowhere)
        mood.beam.multiplyScalar(gold.beam);
        mood.mist.copy(uMist.value);
        foresee();
    }

    /** Can a hill anywhere here stand before the light? Most of the day none does, and no surface has to ask (scenery.glsl.js hillShade: read between two of its directions). */
    function hilly() {
        const top = place?.hillTop, n = HILLS.dir, at = own.uKeyAzAlt.value, d = Math.floor(at.x * n - 0.5);
        own.uHilly.value = top && at.y > Math.max(top[(d + 2 * n) % n], top[(d + 1 + 2 * n) % n]) + 0.36 ? 0 : 1;
    }

    /** What lightning takes the place of, for one frame. */
    const was = { dir: new THREE.Vector3(), col: new THREE.Vector3(), high: new THREE.Vector3(), glint: new THREE.Vector3(), disc: new THREE.Vector3(), at: new THREE.Vector2(), shade: 0, on: false };
    /**
     * Lightning lights the frame that is about to be drawn (render/storm.js), until calm(). Out of the cloud its light comes from all
     * sides (uFlash); a bolt near by is the key light itself, with shadows as hard as the Sun's.
     * @param {THREE.Vector4} flash the light in the cloud @param {THREE.Vector3} dir where it is, local axes @param {number} key the bolt's own light, 0 for none
     */
    function strike(flash, dir, key) {
        if (!mood.east) return;                              // (no place is there yet)
        shared.uFlash.value.copy(flash);
        own.uFlashL.value.copy(dir);
        shared.uFlashW.value.set(0, 0, 0).addScaledVector(mood.east, dir.x).addScaledVector(mood.north, dir.y).addScaledVector(mood.up, dir.z);
        if (!(key > 0) || jobs.length) return;
        const o = own, d = was;
        d.dir.copy(o.uKeyDir.value); d.col.copy(o.uKeyCol.value); d.high.copy(o.uKeyHigh.value); d.glint.copy(o.uKeyGlint.value); d.disc.copy(o.uKeyDisc.value); d.at.copy(o.uKeyAzAlt.value);
        d.shade = shared.uShadeK.value.y; d.on = true;
        o.uKeyDir.value.copy(dir);
        o.uKeyAzAlt.value.set(Math.atan2(dir.x, dir.y) / (2 * Math.PI), Math.asin(clamp(dir.z, -1, 1)) / DEG);
        hilly();
        o.uKeyHigh.value.copy(o.uKeyCol.value.set(0.86 * key, 0.90 * key, 1.10 * key));
        o.uKeyDisc.value.copy(o.uKeyGlint.value.copy(o.uKeyCol.value).multiplyScalar(tier === 'low' ? 0.2 : 0.7));      // (a wet street shines with it, and does not burn)
        shared.uShadeK.value.y = 0;                          // (it strikes below the clouds)
        shadows.update(dir, false, true);
    }
    /** A bolt will strike there soon: its shadows are drawn now, where no other light needs the atlas, or the first frame of it would wait for them. */
    function expect(dir) { if (!jobs.length && own.uKeyCol.value.x + own.uKeyHigh.value.x <= 1e-4) shadows.update(dir, false, true); }
    function calm() {
        shared.uFlash.value.set(0, 0, 0, 1);
        if (!was.on) return;
        const o = own, d = was;
        o.uKeyDir.value.copy(d.dir); o.uKeyCol.value.copy(d.col); o.uKeyHigh.value.copy(d.high); o.uKeyGlint.value.copy(d.glint); o.uKeyDisc.value.copy(d.disc); o.uKeyAzAlt.value.copy(d.at);
        shared.uShadeK.value.y = d.shade; d.on = false;
        hilly();
    }

    /** The air's full thickness at the ground (uMist.x leaves out what the banks of fog hold), and the fog's own light: slate, from nowhere. */
    let thick = 0;
    const ONE = new THREE.Vector3(1, 1, 1);
    function fogLight(k, s) {
        const d = weights.dust, l = (0.70 + 0.05 * smooth(-4, 8, s) + 0.6 * d) * (0.2126 * open.x + 0.7152 * open.y + 0.0722 * open.z);
        uFogL.value.set((0.83 + 0.52 * d) * l, (1.0 - 0.05 * d) * l, (1.05 - 0.55 * d) * l, k + d);
    }
    /** Most of the fog hangs in banks that drift by (render/air.js); the rest fills the air evenly. Without that pass it is all even. */
    let lastS = 0, gathered = 0;
    function drift(now, on, ws, wd) {
        const f = mood.fog, dt = clamp(now - lastS, 0, 0.1), pace = (0.35 + 0.5 * Math.min(ws, 6)) * dt;      // (not dtMs: the loop skips ticks between the frames it draws)
        lastS = now;
        f.map = rc.billows ?? null;
        gathered = !on ? 0 : reducedMotion ? 1 : Math.min(1, gathered + dt / 0.6);         // (not all in the frame that ends the way down)
        const share = on && f.map?.value ? uFogL.value.w * mood.k * smooth(0, 1, Math.max(gathered, 0.02)) : 0;
        f.even = uMist.value.x = thick * (1 - 0.35 * share);
        f.thick = 0.9 * thick * share;
        if (!share) return;
        if (!reducedMotion) f.gone.set((f.gone.x - Math.sin(wd) * pace) % 5e4, (f.gone.y - Math.cos(wd) * pace) % 5e4, 0);
        f.light.copy(uFogL.value).multiplyScalar(shared.uDisplay.value).setW(uFogL.value.w);
        f.lamps = own.uNightK.value * shared.uDisplay.value * 1.5;
    }

    /**
     * The eye opens in a narrow street and where a house stands before the Sun: there the shade counts for more than
     * seen from the roofs. (The light in it, not the exposure, or the sky above would bleach.)
     */
    function adapt() {
        const shut = place ? 1 - 1 / (1 + 0.075 * place.shut) : 0, sun = own.uKeyAzAlt.value, n = line?.length;
        const roof = n ? line[Math.round((sun.x + 1) * n) % n] : 0, shade = smooth(1.5, -1.5, sun.y - roof) * smooth(2, 10, sun.y);
        const k = 1 + (0.65 * shade + (0.45 + 0.35 * shade) * smooth(0.12, 0.75, shut)) * (1 - smooth(4, 26, eyeM));
        // (More yet in a deep street under a low Sun, whose light passes high over it, and under a deck.)
        opened = k * (1 + (0.55 * gold.k + 0.45 * weights.overcast) * smooth(0.15, 0.7, shut) * (1 - smooth(4, 26, eyeM)));
        own.uAmbient.value.copy(open).multiplyScalar(opened);
        own.uBounce.value.copy(bounce).multiplyScalar(k);
    }
    /**
     * Out of a lane onto a square the shade counts for half as much, in one frame: whoever takes that step first sees with the eye he comes with (`gain`: how much farther open than it is to be),
     * and it settles in a little over a second.
     */
    let opened = 1, gained = 0, settling = 0;
    const SETTLE_S = 1.3;
    function adjust(gain) {
        gained = Math.log(clamp(gain, 0.25, 4));
        settling = Math.abs(gained) > 0.05 ? 1 : 0;
        own.uSettle.value = settling ? Math.exp(gained) : 1;
    }
    function settle(dt) {
        settling = Math.max(0, settling - dt / SETTLE_S);
        own.uSettle.value = Math.exp(gained * settling * settling * (3 - 2 * settling));
        rc.invalidate();
    }

    /** The real weather (geo/weather.js sample) or null; the light follows at the next setLight. */
    function setWeather(sample) { weather = sample; for (const p of parts) p.setWeather?.(sample); }

    function setEye(m) {
        askedEye = Number.isFinite(m) ? m : EYE_M;           // kept: the ceiling is known only once the place is here
        eyeM = clamp(askedEye, EYE_M, Math.max(maxEyeM, EYE_M));
        uEyeM.value = eyeM;
        eye.z = eye.w + eyeM;
        adapt();
    }
    /** Puts the eye over this spot of the place (local metres), as high above its ground as it was. */
    function standAt(e, n, z) { eye.set(e, n, z + eyeM, z); }

    const fwd = new THREE.Vector3(), stood = new Float64Array(19), wedge = [0, 0];
    /** Sets the index runs to the sectors the camera sees. */
    function cull(cam, east, north, up) {
        cam.getWorldDirection(fwd);
        const alt = Math.asin(clamp(fwd.dot(up), -1, 1)) / DEG, look = Math.atan2(fwd.dot(east), fwd.dot(north)) / DEG;
        const t = Math.tan(cam.fov * DEG / 2), diag = Math.atan(t * Math.hypot(1, cam.aspect)) / DEG;
        let first = 0, count = SECTORS;
        if (Math.abs(alt) + diag < 82) {
            const [az, half] = seenFrom(eye, look, Math.asin(Math.min(1, Math.sin(diag * DEG) / Math.cos(alt * DEG))) / DEG + 3, wedge);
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
        // (The coarser ground is coarser only where an eye at street level, in the middle of the place, cannot tell.)
        const head = Math.min(count, SECTORS - first), ground = eyeM <= LOW_EYE && !moved() ? place.tStreet : place.tGroups;
        setRun(place.terrain[0], ground, first, head);
        setRun(place.terrain[1], ground, 0, count - head);
        for (let s = 0; s < SECTORS; s++) {
            const m = place.near[s], [a, len, half = Math.floor(len * NEAR_RINGS / 3) * 3] = ground[s];
            m.visible = rc.covered && (s - first + SECTORS) % SECTORS < count;
            m.geometry.setDrawRange(a, half);
        }
        if (!place.bGroups) return;
        setRun(place.buildings[0], place.bGroups, first, head);
        setRun(place.buildings[1], place.bGroups, 0, count - head);
        // (What no eye in the middle of the street can see is hidden by nothing from beside it.)
        const risen = eyeM > STREET_EYE - 0.3 || moved();
        setRun(place.upper[0], place.bRest, first, risen ? head : 0);
        setRun(place.upper[1], place.bRest, 0, risen ? count - head : 0);
    }
    /** The nearest lamps the camera looks toward: only they can shine back from a wet street. */
    function setStreaks(cam, east, north, up) {
        const s = place.sight, most = LAMPS[tier], list = own.uStreak.value;
        let n = 0;
        if (s && (own.uWet.value > 0 || tier === 'max') && own.uNightK.value > 0) {      // (dry, only the paint of cars asks for them: shaders/vehicle.glsl.js)
            cam.getWorldDirection(fwd);
            const x = fwd.dot(east), y = fwd.dot(north), flat = Math.hypot(x, y), t = Math.tan(cam.fov * DEG / 2);
            const near = Math.abs(fwd.dot(up)) > 0.75 ? -1 : Math.cos(Math.min(Math.atan(t * Math.hypot(1, cam.aspect)) / Math.max(flat, 0.3) + 0.1, Math.PI));
            for (let i = 0; i < s.length && n < most; i += 4) {
                const X = s[i] - eye.x, Y = s[i + 1] - eye.y, l = Math.hypot(X, Y);
                if (X * x + Y * y >= near * l * flat) list[n++].set(s[i], s[i + 1], s[i + 2], s[i + 3]);
            }
        }
        own.uStreaks.value = n;
    }
    function setRun(mesh, groups, first, n) {
        const a = n > 0 ? groups[first][0] : 0, last = n > 0 ? groups[first + n - 1] : null;
        const len = last ? last[0] + last[1] - a : 0;
        mesh.visible = len > 0;
        if (mesh.userData.depth) mesh.userData.depth.visible = len > 0 && rc.covered;
        mesh.geometry.setDrawRange(a, len);
    }

    /**
     * @param {object} fi FrameInfo
     * @param {number} blend the sky view's blend
     * @param {{up:THREE.Vector3, north:THREE.Vector3, east:THREE.Vector3}} axes
     */
    function update(fi, blend, axes) {
        // How long one has been turning, on the way or rising (ms); 0: the picture rests.
        const e = (fi.camera || rc.camera).matrixWorld.elements;
        let still = true;
        for (let i = 0; i < 19; i++) { const v = i < 16 ? e[i] : eye.getComponent(i - 16); if (Math.abs(v - stood[i]) >= 1e-4) still = false; stood[i] = v; }
        waited = still ? 0 : waited + Math.min(fi.dtMs || 16, 100);
        if (jobs.length) { jobs.shift()(); if (jobs.length) shadows.ready(); rc.invalidate(); } else if (dry.length || rehearsed) {
            stage.clear();
            shadows.ready();                                 // (no atlas bound: a program that reads it draws an error)
            if (!rehearsed) light.rehearse();
            rehearsed = dry.length > 0;
            for (const o of dry.splice(0, 3)) stage.add(speck(o));
            rc.invalidate();
        } else if (tide.length) {
            shadows.ready();
            if (!waited || waited >= REST_MS) tide.shift()();
            rc.invalidate();
        }
        const on = shown = !!place && !!wanted && blend > 0.5;
        own.uEnter.value = smooth(0.5, 0.68, blend);
        group.visible = on;
        if (!on) {
            if (mood.k > 0) { mood.k = 0; rc.setMood?.(mood); }
            rc.covered = false;
            return;
        }
        if (settling) settle(Math.min(fi.dtMs || 16, 60) / 1000);
        if (revealing) {
            // The neighbourhood alone comes out of the mist only so far: its far edge stays hidden until the rest stands.
            const was = own.uReveal.value, most = place.partial ? HOLD : 1;
            const v = Math.max(was, Math.min(most, was + Math.min(fi.dtMs || 16, 60) / 1000 / (reducedMotion ? 0.4 : REVEAL_S)));
            own.uReveal.value = v;
            if (v >= 1) revealing = false;
            if (v > was) rc.invalidate();
        }
        // Ripples run with the real wind, in real time (a time-lapse would turn them to noise).
        const dt = clamp((fi.timeS || 0) - lastS, 0, 0.1), wd = (weather ? weather.windDeg : 250) * DEG, ws = weather ? weather.windMs : 2, wave = own.uWave.value;
        if (!reducedMotion) {
            wave.x = (wave.x + Math.sin(wd) * dt * (0.012 + 0.006 * ws)) % 500;
            wave.y = (wave.y + Math.cos(wd) * dt * (0.012 + 0.006 * ws)) % 500;
        }
        wave.z = ws;
        own.uOpenSea.value.x = place.shore && !(sea && place.coast) ? 1 : 0;      // (else the ground draws only the basins beside it)
        if (!reducedMotion) own.uBlow.value.z = (own.uBlow.value.z + dt * ws * 0.8) % 550;
        const cam = fi.camera || rc.camera;
        // Once nothing shines through it, the surroundings' depth goes first and the sky behind it is skipped.
        const opaque = rc.covered = own.uReveal.value > 0.4 && blend >= 1;
        if (place.close[0]) place.close[0].userData.depth.visible = opaque;
        // (Not while a place is changing over: the old one's casters are half gone, its shadows stay till the new ones come.)
        // (Nor while a bolt burns, whose own they are: between its strokes nothing is drawn that has the Sun's.)
        if (!jobs.length && !rc.rain?.flash?.throws) {
            const lit = own.uKeyCol.value.x + own.uKeyHigh.value.x > 1e-4;
            if (!shadows.update(own.uKeyDir.value, Math.abs(fi.simRate ?? 1) > 120, lit) && lit && parts.some((p) => p.animating)) shadows.sway(fi.timeS ?? 0);
        }
        if (light.update()) rc.invalidate();
        // (The first programs know nothing of them.)
        if (full && matter.update(Math.min(fi.dtMs || 16, 60) / 1000)) rc.invalidate();
        cull(cam, axes.east, axes.north, axes.up);
        setStreaks(cam, axes.east, axes.north, axes.up);
        // Once nothing shines through it any more, the scenery's alpha says how much each pixel mirrors.
        own.uOpaque.value = opaque ? 1 : 0;
        for (const m of [terrainMat, buildingMat, ...extra]) if (m.depthWrite) m.blending = opaque ? THREE.NoBlending : THREE.CustomBlending;
        for (const p of parts) p.update?.(fi, eyeM);
        mood.k = smooth(0.1, 0.9, own.uReveal.value) * smooth(0.6, 1, blend);
        mood.opaque = opaque;
        mood.rain = rc.rain ?? null;
        mood.sway = Math.min(0.08, Math.sqrt(own.uNightK.value > 0 && place.coast ? 0.003 + 0.005 * ws : 0.0007 + 0.001 * Math.max(ws - 1.4, 0)));      // (SEA_CHUNK seaSlope)
        own.uRain.value.set(mood.rain?.k ?? 0, reducedMotion ? 0 : mood.rain?.time ?? 0);
        drift(fi.timeS || 0, opaque && tier !== 'low', ws, wd);
        mood.lampK = opaque && tier !== 'low' ? 5 * Math.min(uMist.value.x, 0.006) * own.uNightK.value * (1 - uFogL.value.w) * shared.uDisplay.value : 0;
        mood.up = axes.up;
        mood.east = axes.east;
        mood.north = axes.north;
        shared.uBeams.value = opaque && tier !== 'low' ? 1 : 0;
        mood.eyeM = eyeM;
        rc.setMood?.(mood);
        own.uPxPerRad.value = rc.renderer.domElement.height / (2 * Math.tan(cam.fov * DEG / 2));
        // (Only when all of it is there and stays: jobs still to do bring other meshes and other uniforms.)
        dress(lean.pick(opaque && !jobs.length && !dry.length && own.uReveal.value === 1 && own.uEnter.value === 1 && shared.uCover.value === 1 && shared.uProbe.value === 1, place.peak + 1100, rc.rain?.flash?.on === true, fi.timeS || 0, full));
        glowMat.visible = own.uNightK.value > 0 && AIR[tier] > 0 && !opaque;
        lampMat.visible = own.uNightK.value > 0;             // (hiding the points would upload them at the first dusk)
        // The skyline follows the eye: refreshed once it moved by 4 %, and when it stops.
        const rest = eyeM === lastEye;
        lastEye = eyeM;
        if (!linePending && worker && eyeM !== lineEye && (rest || Math.abs(eyeM - lineEye) > 0.04 * lineEye)) {
            linePending = true;
            worker.postMessage({ op: 'skyline', id, eyeM, at: moved() ? { e: eye.x, n: eye.y, z: eye.w } : null });
        }
    }

    function setQuality(cfg) {
        const name = DETAIL[cfg?.name] ? cfg.name : 'medium';
        if (name === tier) return;
        tier = name;
        scans = matter.setQuality(tier);
        shadows.setQuality(tier);
        light.setQuality(tier);
        if (tier === 'low') standIns.remove(probes); else standIns.add(probes);
        fitPasses();
        for (const p of parts) p.setQuality(tier);
        for (const m of [...materials, ...extra]) {
            m.defines.SHADOW_STEPS = STEPS[tier];
            m.defines.AIR_STEPS = AIR[tier];
            m.defines.LAMPS = LAMPS[tier];
            m.defines.SUN_TAPS = SUN_TAPS[tier];
            m.defines.THROWN = THROWN[tier];
            m.defines.THROWN_M = THROWN_M[tier];
            m.defines.WALLS = WALLS[tier];
            m.defines.RIM_TAPS = RIM[tier];
            if (tier === 'low') delete m.defines.GI; else m.defines.GI = 1;
            if (scans > 0) m.defines.MATTER = scans; else delete m.defines.MATTER;
            m.needsUpdate = true;
        }
        undress();
        if (warming) linkAll(true);
        // (Somebody is on his way: the place he goes to comes in the new quality.)
        if (coming) { const { at, heard } = coming; ask(at).heard = heard; } else if (wanted && !afoot) want(wanted);
    }

    function dispose() {
        id = ++asks;
        clearTimeout(retryT);
        globalThis.removeEventListener?.('online', onOnline);
        offLost?.();
        offRestored?.();
        forget();
        clear();
        while (gone.length) gone.shift()();
        worker?.terminate();
        worker = null;
        aside?.to.dispose();
        parcel?.dispose();
        glowDome.geometry.dispose();
        shadows.dispose();
        light.dispose();
        lean.dispose();
        matter.dispose();
        own.uDetail.value?.dispose();
        for (const p of parts) p.dispose();
        for (const m of [...materials, ...extra, terrainDepth, buildingDepth, sendMat]) m.dispose();
    }

    return {
        /** Starts the worker and has it build a made-up town, so its code is warm when a real place is asked for. */
        rehearse() { if (!worker) ensureWorker()?.postMessage({ op: 'rehearse' }); },
        /** Compiles the programs in the background; call once `object3d` is in the scene. After want(), if somebody waits for a place: what that needs comes first. */
        warm() { linkAll(!!wanted); },
        /** The materials that draw into the shadow map (sky-cube.js link: into a target, not to the canvas). */
        casts,
        /** For whoever walks here (render/steps.js). */
        walk: {
            /** Can one take a step: does a whole place stand, to be seen? */
            get can() { return full && shown && !!place?.open && !place.partial && !jobs.length && own.uReveal.value >= 1 && own.uOpaque.value > 0.5; },
            group, get place() { return place; }, get coming() { return coming; }, eye, get eyeM() { return eyeM; }, axes: uniforms,
            ask, work, cross, standAt,
            /** Somebody is on his way: until he is there nothing else is asked for (a quality chosen meanwhile, stay). */
            get afoot() { return afoot; }, set afoot(on) { afoot = on; },
            forget,
            /** A step is over and one stays here: in the quality of the moment, and what was put off for it, or is still missing about the spot one stands on, is asked for now. */
            stay() {
                if (!place || !wanted || !(owed || moved() || place.tier !== tier)) return;
                key = '';
                want(moved() ? { ...offsetToLatLon(place.at, eye.x, eye.y), exact: true } : wanted);
            },
            /** One stays here for a while, away from the middle: the finest shadows and the skyline come along. */
            settle() { shadows.about(eye.x, eye.y, eye.w); lineEye = -1; rc.invalidate(); },
        },
        object3d: root, want, setLight, setWeather, setEye, update, setQuality, dispose,
        get state() { return state; },
        /** How far a place that is on its way has come: 0 asked for, 1 its map is here, 2 it is built and waits only for its programs. */
        get step() { return step; },
        /** … and those programs (0…1). */
        get linked() { return full ? 1 : lean.share; },
        /** The place will be there in the time it takes to come down to it: it is built (a map service may keep it waiting for long), and only the longest programs are still being linked. */
        get nearly() { return step > 1 && (full || lean.share > NEARLY); },
        get maxEyeM() { return maxEyeM; },
        /** How far the surroundings have replaced the plain ground (0…1). */
        get veil() { return group.visible ? smooth(0, 0.35, own.uReveal.value) * own.uEnter.value : 0; },
        /** Leaves in the wind, ripples on water close by. */
        get alive() { return group.visible && !reducedMotion && (parts.some((p) => p.animating) || mood.fog.thick > 0 || frost.blow > 0.03 || (frost.dust > 0.1 && own.uKeyAzAlt.value.y > 1) || (!!place && place.waterM < 220 && (place.groundM > 12 ? frost.fresh : frost.sea) < 1 && (weather ? weather.windMs : 2) > 0.4)); },
        /** Metres above sea level under the viewer's feet, or null. */
        get groundM() { return place ? place.groundM + eye.w : null; },
        get problem() { return problem ?? matter.problem; },
        /** Changes with every place or quality that appears. */
        get serial() { return serial; },
        /** The sky its light comes from was not the whole one: the grid of light is made anew. */
        relight() { light.nudge(); rc.invalidate(); },
        retry,
        /** True while the place still appears out of the mist (keeps frames coming). */
        get revealing() { return revealing && group.visible; },
        /** Its programs are still being linked, or drawn for the first time (scripts/lib/perf-gates.mjs waits for that). */
        get warming() { return warming || dry.length > 0 || rehearsed || tide.length > 0; },
        /** Which weathers and hours the programs in use leave out (render/lean.js). */
        get lean() { return lean.out; },
        get counts() { const c = place?.counts ?? null; if (c) c.surf = sea?.heard ?? null; return c; },
        /** The street to look down here (geo/scenery.js openSpot), or null. */
        get look() { return place?.look ?? null; },
    };
}
