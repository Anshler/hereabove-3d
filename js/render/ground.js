/**
 * Sky-view atmosphere and ground (G5, SPEC C.7 / E.5).
 *
 * - three's Preetham `Sky` dome (scale 1000, following the camera), driven by the true Sun and the
 *   observer's zenith, patched to drop its grey night floor and duplicate sun disc, to crossfade
 *   with the view blend, to dim during solar eclipses, to tint a low Sun's Mie glow with its
 *   extinction colour under a lower highlight knee, and to add a twilight/night model (sunward
 *   glow, Earth's shadow, Belt of Venus, airglow, totality's 360° sunset).
 * - Ground hemisphere at infinity with horizon haze, in a single premultiplied draw that hides
 *   everything below the horizon. By day it is lit (mid-grey land fading into the horizon haze),
 *   dim blue-grey through civil and nautical twilight, silvered by a bright Moon, near-black on a
 *   moonless night, and a solar eclipse darkens it together with the sky.
 * - The real surroundings (layer 'landscape', on by default): terrain, buildings, streets and water
 *   from open map data, in render/scenery.js, imported the first time the sky view is entered with
 *   the layer on. This module hands it the place, the light and the eye height, and puts its
 *   skyline into the shared horizon profile (geo/horizon.js) that the flare, picking and the labels
 *   read. Without data or network the plain ground stays, flat, with sea sectors from the ocean
 *   mask the globe loads (read back once through a small 2D canvas) that reflect the sky and carry
 *   the Sun's and Moon's glitter path (medium tier up).
 * - Sky-view exposure (SPEC E.5) is applied display-referred inside the shaders (skyViewExposure in
 *   sky.js) rather than through rc.setExposure, so the bloom pass only catches the Sun.
 */
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { GROUND_VERT, GROUND_FRAG, SKY_PATCHES } from './shaders/ground.glsl.js';
import { skyViewExposure, groundCover } from './sky.js';
import { extinctionRGB } from './bodies.js';
import { maskKeyFor } from './textures.js';
import { AU_KM, BODIES, sunAngularRadius } from '../astro/bodies.js';
import { umbraHorizonGlow, createHorizonGlow } from '../astro/totality.js';
import { worldTraits } from '../astro/bodies.js';
import { eclipseDayGain, liftByRefraction, totalityShare } from '../astro/photometry.js';
import { HORIZON_SAMPLES, buildHorizon, createHorizon, dipDeg, setSkyline } from '../geo/horizon.js';
import { createSkyglowUniforms, applySkyglow } from './skyglow.js';
import { FILM } from './film.js';

const DEG = Math.PI / 180;
/** What the light probe sees: the sky dome and the clouds (render/weather.js puts its dome on it too). */
export const PROBE_LAYER = 5;
const LOW_SUN_TURBIDITY = 3.5;
const LOW_SUN_RAYLEIGH = 1.0;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
// Moonlight and glitter (display-referred). The full Moon's magnitude, the land's moonlight at full
// phase overhead (uMoonLight = 1), and the glitter gains of the Sun and the Moon.
const FULL_MOON_MAG = -12.7;
const SUN_GLINT = 0.012;
const MOON_GLINT = 0.007;
// The ocean mask's water test (earth.glsl.js: ocean = 1 − smoothstep(0.25, 0.45, mask.g)) and how
// far around the observer it is read (geo/horizon.js samples out to 30 km).
const MASK_RADIUS_KM = 34;
const MASK_MAX_PX = 512;

/**
 * A water(lat, lon) sampler (0 land … 1 water) over the ocean mask around a place, read back once
 * through a small 2D canvas; null when the mask is not loaded or cannot be read. The mask is the
 * globe's own roughness map (green channel ~0 on water). An ImageBitmap decoded with
 * imageOrientation 'flipY' (texture.flipY false) has the south pole in its first row.
 * @param {object|null} tex the mask texture
 * @param {number} latDeg
 * @param {number} lonDeg
 * @param {{canvas:HTMLCanvasElement|null}} scratch reused canvas
 * @returns {((latDeg:number, lonDeg:number) => number)|null}
 */
function waterSampler(tex, latDeg, lonDeg, scratch) {
    const img = tex && tex.image;
    const W = img && img.width, H = img && img.height;
    if (!(W > 1 && H > 1) || typeof document === 'undefined') return null;
    const flipped = tex.flipY === false;
    const rowOf = (lat) => (flipped ? (lat + 90) / 180 : (90 - lat) / 180) * H;
    const colOf = (lon) => ((lon + 180) / 360) * W;
    const rDeg = MASK_RADIUS_KM / 111.195;
    const rx = (rDeg / Math.max(Math.cos(latDeg * DEG), 0.05)) * (W / 360);
    const ry = rDeg * (H / 180);
    const x0 = Math.floor(colOf(lonDeg) - rx) - 2;
    const sw = Math.min(W, Math.ceil(2 * rx) + 5);
    const yc = rowOf(latDeg);
    const y0 = clamp(Math.floor(yc - ry) - 2, 0, H - 1);
    const sh = clamp(Math.ceil(yc + ry) + 3, y0 + 1, H) - y0;
    if (sw > MASK_MAX_PX || sh > MASK_MAX_PX) return null;
    let data;
    try {
        if (!scratch.canvas) scratch.canvas = document.createElement('canvas');
        const c = scratch.canvas;
        c.width = sw; c.height = sh;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (!ctx) return null;
        ctx.clearRect(0, 0, sw, sh);
        // The window may cross the date line: draw it in up to two pieces.
        let sx = ((x0 % W) + W) % W, dx = 0;
        while (dx < sw) {
            const n = Math.min(sw - dx, W - sx);
            ctx.drawImage(img, sx, y0, n, sh, dx, 0, n, sh);
            dx += n;
            sx = 0;
        }
        data = ctx.getImageData(0, 0, sw, sh).data;
    } catch {
        return null;
    }
    const g = (x, y) => data[(y * sw + x) * 4 + 1] / 255;
    return (la, lo) => {
        let x = colOf(lo) - 0.5 - x0;
        x -= Math.floor(x / W) * W;
        const y = rowOf(la) - 0.5 - y0;
        if (!(x >= 0 && x <= sw - 1 && y >= 0 && y <= sh - 1)) return 0;
        const ix = Math.min(Math.floor(x), sw - 2 < 0 ? 0 : sw - 2), iy = Math.min(Math.floor(y), sh - 2 < 0 ? 0 : sh - 2);
        const fx = clamp(x - ix, 0, 1), fy = clamp(y - iy, 0, 1);
        const ix1 = Math.min(ix + 1, sw - 1), iy1 = Math.min(iy + 1, sh - 1);
        const v = (g(ix, iy) * (1 - fx) + g(ix1, iy) * fx) * (1 - fy) + (g(ix, iy1) * (1 - fx) + g(ix1, iy1) * fx) * fy;
        return 1 - smooth(0.25, 0.45, v);
    };
}

/**
 * Creates the ground/atmosphere module.
 * @param {object} rc RenderContext (SPEC C.6)
 * @param {{textures?:object|null, horizon?:import('../geo/horizon.js').HorizonProfile|null,
 *   reducedMotion?:boolean, online?:boolean, onScenery?:((s:object)=>void)|null,
 *   clouds?:(() => {sunVeil:number, moonVeil:number, sunThin:number, moonThin:number, shade:object, serial:number}|null)|null}} [deps] `horizon`: the
 *   shared profile this module builds (created here when absent); `online`: false keeps the plain
 *   ground (Save-Data); `onScenery` hears every change of `scenery`; `clouds`: the weather module, whose
 *   clouds shade the surroundings when they pass the Sun or the Moon; `sky`: loads that module, before the surroundings are made;
 *   `aurora`: the one that draws the northern lights over the place, once there is any (render/aurora-sky.js)
 * @returns {object} RenderModule
 */
export function createGround(rc, deps = {}) {
    /** Without the weather module no cloud shades the land (cloudscape.glsl.js cloudShade). */
    const NO_SHADE = { uShadeMap: { value: null }, uShadeA: { value: new THREE.Vector4() }, uShadeB: { value: new THREE.Vector4() }, uShadeK: { value: new THREE.Vector2() } };
    const { textures = null, reducedMotion = false, online = true, onScenery = null, clouds = null, sky: skyCode = null, aurora = null } = deps;
    const horizon = deps.horizon || createHorizon();
    const group = new THREE.Group();
    group.name = 'ground';
    let cfg = rc && rc.tier && typeof rc.tier === 'object' ? rc.tier : null;
    // Standing on Mars (setHost): the Mars dome (render/mars-sky.js) replaces Preetham's, and the
    // ground takes Mars colours (GROUND_FRAG #define MARS) and a dry landscape. Floating beside a planet there is neither ground nor dome;
    // `marsHost` then holds as well, so that nothing of the Earth's is asked for.
    let marsHost = false, afloat = false;

    // --- Preetham dome --------------------------------------------------------------------------
    const sky = new Sky();
    sky.name = 'ground.sky';
    sky.scale.setScalar(1000);
    sky.frustumCulled = false;
    sky.renderOrder = -100;
    sky.visible = false;
    const m = sky.material;
    let frag = m.fragmentShader;
    const missed = [];
    for (const [from, to] of SKY_PATCHES) {
        if (frag.includes(from)) frag = frag.replace(from, to);
        else missed.push(from);
    }
    // A miss means the vendored Sky.js changed: the dome still draws, but some guard is gone.
    if (missed.length) console.warn('ground: Sky.js patches not applied:', missed);
    const patched = frag.includes('twilightSky');
    m.fragmentShader = frag;
    m.name = 'ground.sky';
    m.depthWrite = false;
    const su = m.uniforms;
    // Sky.js defaults sunPosition to (0, 0, 0), and normalize(0) is NaN in its vertex shader for
    // any frame drawn before the first apply().
    su.sunPosition.value.set(1, 0, 0);
    su.turbidity.value = 2.5;
    su.rayleigh.value = 1.2;
    su.mieCoefficient.value = 0.005;
    su.mieDirectionalG.value = 0.8;
    su.uFloor = { value: 1 };
    su.uHumid = { value: 0 };
    su.uCold = { value: 0 };
    su.uDayGain = { value: 1 };
    su.uFade = { value: 0 };
    su.uSunAltDeg = { value: -90 };
    su.uEclFloor = { value: 0 };
    su.uDisplay = { value: 1 };
    su.uSunTint = { value: new THREE.Vector3(1, 1, 1) };
    su.uLowSun = { value: 0 };
    su.uDawn = { value: 0 };
    su.uDip = { value: 0 };
    su.uThin = { value: 0 };
    // Totality's 360° glow (umbraHorizonGlow): first harmonic + level, second harmonic axis + amplitude.
    su.uEclH1 = { value: new THREE.Vector4(0, 0, 0, 1) };
    su.uEclH2 = { value: new THREE.Vector4(0, 1, 0, 0) };
    // The night sky's own light (moonlit sky, city light dome), shared by the dome and the ground.
    const sg = createSkyglowUniforms();
    Object.assign(su, sg, FILM);
    group.add(sky);

    // --- The plain ground's profile (geo/horizon.js) as a float texture: b = sea, a = Mars's ridge ---
    const hData = new Float32Array(HORIZON_SAMPLES * 4);
    const hTex = new THREE.DataTexture(hData, HORIZON_SAMPLES, 1, THREE.RGBAFormat, THREE.FloatType);
    hTex.name = 'ground.horizon';
    hTex.minFilter = THREE.NearestFilter;
    hTex.magFilter = THREE.NearestFilter;
    hTex.generateMipmaps = false;
    hTex.needsUpdate = true;
    const maskScratch = { canvas: null };
    const built = { la: NaN, lo: NaN, mask: '' };

    // --- Ground + haze ----------------------------------------------------------------------------
    const gUniforms = {
        ...FILM,
        uUp: { value: new THREE.Vector3(0, 1, 0) },
        uNorth: { value: new THREE.Vector3(0, 0, -1) },
        uEast: { value: new THREE.Vector3(1, 0, 0) },
        uSunDir: { value: new THREE.Vector3(1, 0, 0) },
        uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
        uLandscape: { value: 0 },
        uVeil: { value: 0 },
        uFall: { value: 0 },
        // The light probe and the air (render/scenery.js fills the air's; both materials read them).
        uSky: { value: null },
        uProbe: { value: 0 },
        uMist: { value: new THREE.Vector3(1e-3, 20, 5e-5) },
        uMistCol: { value: new THREE.Vector3() }, uMistTint: { value: new THREE.Vector3(1, 1, 1) },
        uMistKey: { value: new THREE.Vector3() },
        uBeams: { value: 0 },
        uKeyW: { value: new THREE.Vector3(0, 1, 0) },
        uEyeM: { value: 1.7 },
        uDip: su.uDip,
        uFogL: { value: new THREE.Vector4() },
        uFlash: { value: new THREE.Vector4(0, 0, 0, 1) }, uFlashW: { value: new THREE.Vector3(0, 1, 0) },
        uHorizon: { value: hTex },
        uMoonLight: { value: 0 },
        uSunGlint: { value: new THREE.Vector3(0, 0, 0) },
        uMoonGlint: { value: new THREE.Vector3(0, 0, 0) },
        uSunAltDeg: { value: -90 },
        // groundCover(skyBlend): the ground replaces the globe below the horizon ahead of the sky.
        uCover: { value: 0 },
        uDisplay: { value: 1 },
        // The sky's eclipse terms (eclipseGains): the daylit ground darkens with the sky.
        uDayGain: { value: 1 },
        uEclFloor: { value: 0 },
        // Totality: the land and haze catch the horizon ring's light (shared with the dome).
        uEclH1: su.uEclH1,
        uEclH2: su.uEclH2,
        ...sg,
    };
    const groundMaterial = new THREE.ShaderMaterial({
        name: 'ground.hemisphere', uniforms: gUniforms, vertexShader: GROUND_VERT, fragmentShader: GROUND_FRAG,
        defines: landscapeDefines(cfg),
        side: THREE.BackSide, transparent: true, depthWrite: false, depthTest: false,
        blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
        blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    const groundGeometry = new THREE.SphereGeometry(1, 96, 48);
    const ground = new THREE.Mesh(groundGeometry, groundMaterial);
    ground.name = 'ground.hemisphere';
    ground.frustumCulled = false;
    ground.renderOrder = -50;
    ground.matrixAutoUpdate = false;
    ground.visible = false;
    group.add(ground);

    let sunAltDeg = -90;
    let obscuration = 0;
    let lastBlend = 0, waiting = 0;                           // (waiting: 0…1, the place under the mist is not there yet)
    const ext = [1, 1, 1];
    const glow = createHorizonGlow();
    const lift = new Float64Array(3);

    /** Low tier: one flat silhouette and a plain sea; medium up: ridge + near band, Fresnel sea, glitter. */
    function landscapeDefines(c) {
        const d = c && c.name !== 'low' ? { LANDSCAPE_DETAIL: '', LANDSCAPE_GLINT: '' } : {};
        if (marsHost) d.MARS = '';
        return d;
    }

    const maskReadyNow = () => {
        const k = maskKeyFor(cfg);
        return !!(textures && k && textures.isReady?.(k));
    };
    let lastLat = NaN, lastLon = NaN, maskWas = false;

    /** Rebuilds the shared profile when the place or the mask changed. */
    function refreshProfile(latDeg, lonDeg) {
        if (!Number.isFinite(latDeg) || !Number.isFinite(lonDeg)) return;
        lastLat = latDeg;
        lastLon = lonDeg;
        const maskKey = maskKeyFor(cfg);
        const maskReady = maskWas = maskReadyNow();
        // Same place (to 0.01°) and mask: keep the profile (no string built per apply).
        const la = Math.round(latDeg * 100), lo = Math.round(lonDeg * 100);
        // On Mars: no sea and no town, whatever the Earth's mask says at those coordinates.
        const src = marsHost ? 'mars' : maskReady ? maskKey : '';
        if (la === built.la && lo === built.lo && src === built.mask) return;
        built.la = la; built.lo = lo; built.mask = src;
        let water = null;
        try { water = maskReady && !marsHost ? waterSampler(textures.get(maskKey), latDeg, lonDeg, maskScratch) : null; } catch { water = null; }
        buildHorizon(horizon, latDeg, lonDeg, { water, ridge: marsHost });
        for (let i = 0; i < HORIZON_SAMPLES; i++) {
            hData[i * 4 + 2] = horizon.sea[i];
            hData[i * 4 + 3] = horizon.far[i];
        }
        hTex.needsUpdate = true;
        if (skylineNow && !marsHost) setSkyline(horizon, skylineNow);
    }

    // --- The real surroundings (render/scenery.js), imported when first needed ---------------------
    let weather = null, foretold = null;
    let scenery = null, sceneryP = null, skylineNow = null, inSky = false, layerOn = true, eyeM = 1.7, moonK = 0;
    const place = { lat: NaN, lon: NaN };
    const light = {
        sun: gUniforms.uSunDir.value, moon: gUniforms.uMoonDir.value, up: gUniforms.uUp.value, north: gUniforms.uNorth.value,
        east: gUniforms.uEast.value, sunAltDeg: -90, sunExt: [1, 1, 1], moonK: 0, moonExt: [1, 1, 1], moonDisc: 0, dayGain: 1, eclFloor: 0,
        sunVeil: 0, moonVeil: 0, sunThin: 0, moonThin: 0, aurora: new THREE.Vector3(),
    };
    const status = { state: 'off', maxEyeM: 90, problem: null };
    /** Taking steps (render/steps.js fills it in once the surroundings' code is there; until then nobody can). */
    const nothing = () => null, steps = {
        /** Can one step now: does the whole place stand, in sight? */
        can: false,
        /** 'idle' | 'charge' | 'glide' | 'settle'. */
        busy: 'idle',
        /** 0…1: how much of the place one goes to is there; 1: it can be shown. */
        ready: 0,
        /** The rings at one's feet and under the mouse (the light one waits for and a tap's are drawn anyway). */
        shown: true,
        /** (spot {lat, lon}) => void, in the frame in which the new place takes the old one's: the observer stands there from now on. */
        onSwap: null,
        /** Set before the observer changes: he stands at the very coordinates (observer.spot), not at the finest spot near by. */
        exact: false,
        /** … and with it: where the walk began that led him there (observer.home), if an address or a saved place says so. */
        home: null,
        /** (ndcX, ndcY, out) where that look meets the ground: out {e, n, z, nx, ny, nz (local m), dist, open, wall}, or null. */
        look: nothing,
        /** (metres, out) the nearest open spot about so far the way one looks. */
        ahead: nothing,
        /** (hit | null) the ring under the mouse. */
        hover: nothing,
        /** (hit, ok) a tap: a short light, or a small dull "no". */
        flash: nothing,
        /** (hit) asks for the place there and lights the ring. @returns {{lat, lon}|null} the spot, to six decimals */
        begin: nothing,
        /** (k) how far round the light has run, 0…1. */
        charge: nothing,
        cancel: nothing,
        /** (ms) the way there; resolves when one stands there (and in the new place, if that is ready). */
        go: () => Promise.resolve(),
        /** Resolves {ok, late?} when the new place stands and the old one's picture has gone out; ok false: one stands in the old one, on the new spot, and may step on. */
        arrive: () => Promise.resolve({ ok: false }),
    };
    let stepper = null;
    function sceneryChanged() {
        status.state = scenery ? scenery.state : sceneryP ? 'loading' : 'off';
        status.maxEyeM = scenery ? scenery.maxEyeM : 90;
        status.problem = scenery ? scenery.problem : status.problem;
        // Whether houses found by machine, or heights seen by satellite, are among what is shown: their makers are named (ui/lift.js).
        status.found = !!(scenery?.counts && (scenery.counts.found || scenery.counts.measured));
        onScenery?.(status);
    }

    // --- Light probe: the sky as drawn (dome and clouds, everything on PROBE_LAYER) in a small cube map ---
    let probe = null, probeDirty = true, probeKey = 0, probed = 0, again = 0;
    /** The sky and the mist out of small cubes (render/sky-cube.js), while the surroundings are what is looked at. */
    let cube = null;
    function updateProbe(cam, blend) {
        // (The clouds may change while time stands still: their serial, every fourth step of a crossfade.)
        const key = blend + su.uDisplay.value * 7 + ((clouds?.()?.serial ?? 0) >> 2) + (aurora?.()?.serial ?? 0) * 3.7;
        if (!probeDirty && key === probeKey) return;
        if (!probe) {
            const gl = rc.renderer.extensions;
            if (!gl.has('EXT_color_buffer_float') && !gl.has('EXT_color_buffer_half_float')) { probeDirty = false; return; }
            const rt = new THREE.WebGLCubeRenderTarget(64, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
            probe = new THREE.CubeCamera(0.01, 2000, rt);
            for (const c of probe.children) c.layers.set(PROBE_LAYER);
            sky.layers.enable(PROBE_LAYER);
            gUniforms.uSky.value = rt.texture;
        }
        probeDirty = false;
        probeKey = key;
        probe.position.copy(cam.position);
        probe.update(rc.renderer, rc.scene);
        probed = (probed + 1) % 4096;
        // (After a lost context the first of these skies have no clouds yet, or rough ones: the land's light follows until all are back.)
        if (performance.now() < again) scenery?.relight();
        gUniforms.uProbe.value = 1;
    }

    const VEILS = ['sunVeil', 'moonVeil', 'sunThin', 'moonThin'];
    // The light probe goes with a lost context, and is drawn again after it.
    const offLost = rc?.onContextLost?.(() => { probe?.renderTarget.dispose(); probeDirty = true; again = Infinity; cube?.forget(); });
    const offBack = rc?.onContextRestored?.(() => { again = performance.now() + 12000; });

    /** A cloud drifting in front of the Sun or the Moon takes its light off the land within half a second. */
    function followClouds(dtMs) {
        // (…Veil: all that stands before it, for the viewer; …Thin: without the heaps, whose shadows wander over the land.)
        const c = clouds?.(), k = 1 - Math.exp(-Math.min(dtMs || 16, 100) / 180);
        let far = 0;
        for (const q of VEILS) far = Math.max(far, Math.abs((c ? c[q] : 0) - light[q]));
        if (far < 0.01) return;
        for (const q of VEILS) light[q] += ((c ? c[q] : 0) - light[q]) * k;
        scenery.setLight(light);
        rc.moonVeil = light.moonVeil;                        // (render/bodies.js: no dazzle through a deck)
        rc.invalidate?.();
    }

    /** Fetches and starts the module that draws the surroundings, once. */
    function loadScenery() {
        sceneryP ??= Promise.all([import('./scenery.js'), import('./sky-cube.js'), import('./steps.js'), skyCode?.(), foretold]).then(([m, c, walks, , w]) => {
            if (w && !weather) face.setWeather(w);
            scenery = m.createScenery(rc, {
                shared: { ...gUniforms, ...(clouds?.()?.shade.uniforms ?? NO_SHADE) }, reducedMotion, early: deps.early ?? null, onChange: sceneryChanged,
                onSkyline(alt) {
                    skylineNow = alt;
                    if (!marsHost) setSkyline(horizon, alt);
                    rc.invalidate?.();
                },
            });
            scenery.setQuality(cfg);              // before warm(): the tier picks the shader variants
            group.add(scenery.object3d);
            stepper = walks.createSteps(rc, { walk: scenery.walk, reducedMotion, steps, group: scenery.walk.group });
            clouds?.()?.standIn();
            if (!cube && c.canCube(rc.renderer)) group.add((cube = c.createSkyCube(rc, { sky, ground })).standIns);
            // (The hour, the weather and the place first: if somebody waits for it, what it takes to see that is linked before anything else.)
            scenery.setEye(eyeM);
            scenery.setWeather(weather);
            scenery.setLight(light);
            syncScenery();
            scenery.warm();
            cube?.link([clouds?.()?.domeMaterial, ...scenery.casts].filter(Boolean));
        });
        return sceneryP;
    }

    /** Asks for the surroundings of the current place, or none; cheap when nothing changed. */
    function syncScenery() {
        const wish = inSky && layerOn && !marsHost && Number.isFinite(lastLat), need = wish && online;
        if (wish && !online && status.problem !== 'saver') { status.problem = 'saver'; status.state = 'none'; onScenery?.(status); }
        if (!need) {
            scenery?.want(null);
            if (!scenery && status.state === 'loading') { status.state = 'off'; onScenery?.(status); }
            return;
        }
        if (!scenery) {
            if (status.state === 'loading') return;
            loadScenery().catch((err) => {
                console.warn('[ground] the real surroundings could not start', err);
                sceneryP = null;                  // the next entry tries again
                status.state = 'none';
                status.problem = 'none';
                onScenery?.(status);
            });
            status.state = 'loading';
            onScenery?.(status);
            return;
        }
        if (!scenery || (place.lat === lastLat && place.lon === lastLon && scenery.state !== 'off')) return;
        place.lat = lastLat; place.lon = lastLon;
        scenery.want({ ...place, exact: steps.exact, home: steps.home });
    }

    /**
     * Moonlight on the land (uMoonLight, 0…1) and the Moon's glitter: brightness from its magnitude
     * against the full Moon's (square-rooted, display-referred), its altitude and the sunlight left
     * on it in a lunar eclipse, only once the daylight has gone.
     */
    function moonTerms(snap, up) {
        const mo = snap.bodies && snap.bodies[1];
        if (!mo || !mo.dirS) { moonK = gUniforms.uMoonLight.value = 0; gUniforms.uMoonGlint.value.set(0, 0, 0); return; }
        liftByRefraction(mo.dirS, up, 1, lift);
        gUniforms.uMoonDir.value.set(lift[0], lift[1], lift[2]);
        const sinA = lift[0] * up[0] + lift[1] * up[1] + lift[2] * up[2];
        const m = Number.isFinite(mo.mag) ? mo.mag : FULL_MOON_MAG + 2.5 * (1 - (mo.phaseFrac ?? 0.5));
        const flux = Math.sqrt(Math.min(1.5, Math.pow(10, -0.4 * (m - FULL_MOON_MAG))));
        const lit = snap.eclipse && Number.isFinite(snap.eclipse.moonLitFraction) ? clamp(snap.eclipse.moonLitFraction, 0.05, 1) : 1;
        const dark = 1 - smooth(-6, 2, sunAltDeg);
        const up01 = smooth(-0.01, 0.07, sinA);
        moonK = flux * up01 * lit * dark;
        gUniforms.uMoonLight.value = moonK * Math.sqrt(Math.max(sinA, 0));
        extinctionRGB(sinA, light.moonExt);
        light.moonDisc = flux * lit;
        const g = MOON_GLINT * flux * lit * up01 * (1 - smooth(-10, -5, sunAltDeg)), e = light.moonExt;
        gUniforms.uMoonGlint.value.set(0.9 * e[0] * g, 0.9 * e[1] * g, 0.9 * e[2] * g);
    }

    function apply(snap) {
        if (!snap || !snap.observer) return;
        const o = snap.observer;
        su.up.value.set(o.upS[0], o.upS[1], o.upS[2]);
        gUniforms.uUp.value.copy(su.up.value);
        gUniforms.uNorth.value.set(o.northS[0], o.northS[1], o.northS[2]);
        gUniforms.uEast.value.set(o.eastS[0], o.eastS[1], o.eastS[2]);
        if (snap.sunDirS) {
            su.sunPosition.value.set(snap.sunDirS[0], snap.sunDirS[1], snap.sunDirS[2]);
            gUniforms.uSunDir.value.copy(su.sunPosition.value);
        }
        // The ground's Sun (warm haze, glitter) is the one the sky view draws: topocentric, refracted.
        const sb = snap.bodies && snap.bodies[0];
        if (sb && sb.dirS) {
            liftByRefraction(sb.dirS, o.upS, 1, lift);
            gUniforms.uSunDir.value.set(lift[0], lift[1], lift[2]);
        }
        refreshProfile(o.latDeg, o.lonDeg);
        syncScenery();
        gUniforms.uLandscape.value = horizon.enabled ? 1 : 0;
        sunAltDeg = Number.isFinite(o.sunAltDeg) ? o.sunAltDeg : -90;
        obscuration = snap.eclipse && Number.isFinite(snap.eclipse.obscurationAtObserver)
            ? clamp(snap.eclipse.obscurationAtObserver, 0, 1) : 0;
        su.uSunAltDeg.value = sunAltDeg;
        gUniforms.uSunAltDeg.value = sunAltDeg;
        applySkyglow(sg, snap);
        moonTerms(snap, o.upS);
        // The Sun's glitter: its extinction colour, strongest low over the sea, gone by ~25°.
        extinctionRGB(Math.sin(sunAltDeg * DEG), ext);
        const gs = SUN_GLINT * (1 - smooth(10, 25, sunAltDeg)) * smooth(-1.2, 0.3, sunAltDeg);
        gUniforms.uSunGlint.value.set(ext[0] * gs, ext[1] * gs, ext[2] * gs);
        // Preetham's grey floor only by day; by −3° our twilight model has taken over.
        su.uFloor.value = smooth(-3, 1, sunAltDeg);
        // Spec values (turbidity 2.5, Rayleigh 1.2) by day; a low Sun looks through more haze, which
        // is what turns Preetham's pale horizon into a coloured sunset.
        const low = 1 - smooth(0, 12, sunAltDeg);
        su.turbidity.value = 2.5 + LOW_SUN_TURBIDITY * low;
        su.rayleigh.value = 1.2 + LOW_SUN_RAYLEIGH * low;
        // The Sun's own extinction colour, normalised to its red channel, tints the Mie lobe; it
        // blends to white by 12° so the daytime haze keeps its colour.
        extinctionRGB(Math.sin(sunAltDeg * DEG), ext);
        // (Scattered light has crossed less air than the disc's: gold where that is red.)
        su.uSunTint.value.set(1, 1 + (Math.pow(ext[1] / ext[0], 0.6) - 1) * low, 1 + (Math.pow(ext[2] / ext[0], 0.6) - 1) * low);
        // Lower sky knee for a low Sun (skyKnee); it lets go again as Preetham's term fades out
        // below the horizon, so twilight keeps its look.
        su.uLowSun.value = low * smooth(-9, -4, sunAltDeg);
        const ex = gUniforms.uSunDir.value.dot(gUniforms.uEast.value);
        su.uDawn.value = smooth(-0.4, 0.4, ex / (Math.hypot(ex, gUniforms.uSunDir.value.dot(gUniforms.uNorth.value)) || 1));
        eclipseGains(lastBlend);
        // Totality's horizon ring: brightest toward the umbra's nearest edge.
        if (obscuration > 0.98 && snap.bodies) {
            const s = snap.bodies[0], mo = snap.bodies[1];
            const moonKm = mo.distAU * AU_KM, sunR = sunAngularRadius(s.distAU);
            // (Just outside the umbra as at its edge, or one side of the horizon would flare up at second contact.)
            const off = Math.hypot(s.dirS[0] - mo.dirS[0], s.dirS[1] - mo.dirS[1], s.dirS[2] - mo.dirS[2]) + sunR + 1e-7;
            umbraHorizonGlow(s.dirS, mo.dirS, sunR, Math.max(Math.asin(Math.min(1, BODIES[1].radiusKm / moonKm)), off),
                moonKm, o.northS, o.eastS, glow);
        } else {
            glow.inUmbra = false;
        }
        if (glow.inUmbra) {
            su.uEclH1.value.set(glow.h1[0], glow.h1[1], glow.h1[2], glow.level);
            su.uEclH2.value.set(glow.d2[0], glow.d2[1], glow.d2[2], glow.a2);
        } else {
            su.uEclH1.value.set(0, 0, 0, 1);
            su.uEclH2.value.w = 0;
        }
        light.sunAltDeg = sunAltDeg;
        extinctionRGB(Math.sin(sunAltDeg * DEG), light.sunExt);
        light.moonK = moonK;
        light.dayGain = gUniforms.uDayGain.value;
        light.eclFloor = gUniforms.uEclFloor.value;
        scenery?.setLight(light);
        probeDirty = true;
    }

    /**
     * uDayGain and uEclFloor for the current obscuration (photometry.js eclipseDayGain, totalityShare). Both are applied before
     * the shader's uDisplay exposure, which itself rises toward 1 near totality, so they are
     * divided by it: what reaches the screen is the adapted daylight at the uneclipsed exposure,
     * crossfading into the totality floor at full exposure.
     */
    function eclipseGains(blend) {
        if (!(obscuration > 0)) {
            su.uDayGain.value = gUniforms.uDayGain.value = 1;
            su.uEclFloor.value = gUniforms.uEclFloor.value = 0;
            return;
        }
        const e = skyViewExposure(sunAltDeg, blend, obscuration);
        const e0 = skyViewExposure(sunAltDeg, blend, 0);
        su.uDayGain.value = gUniforms.uDayGain.value = eclipseDayGain(obscuration) * (e0 / e);
        su.uEclFloor.value = gUniforms.uEclFloor.value = totalityShare(obscuration) / e;
    }

    function update(fi) {
        if (!fi) return;
        const blend = Number.isFinite(fi.skyBlend) ? clamp(fi.skyBlend, 0, 1) : 0;
        const cam = fi.camera || (rc && rc.camera);
        const on = blend > 0.0005;
        sky.visible = on && patched && !marsHost;
        ground.visible = on && !afloat;
        if (on && cam) sky.position.copy(cam.position);
        su.uFade.value = blend;
        gUniforms.uCover.value = groundCover(blend);
        const e = skyViewExposure(sunAltDeg, blend, obscuration);
        su.uDisplay.value = e;
        gUniforms.uDisplay.value = e;
        lastBlend = blend;
        eclipseGains(blend);
        // The ocean mask arrived since the profile was built (a paused clock applies no new
        // snapshot): rebuild it for the same place.
        if (on && maskReadyNow() !== maskWas) refreshProfile(lastLat, lastLon);
        // From the first moment of the way down, so that the place is there on landing.
        const down = blend > 0.3 || fi.viewMode === 'sky';
        if (down !== inSky) {
            inSky = down;
            syncScenery();
        }
        if (scenery && blend > 0.5) followClouds(fi.dtMs);
        const shine = aurora?.()?.light;
        if (shine && !shine.equals(light.aurora)) { light.aurora.copy(shine); scenery?.setLight(light); }
        if (blend > 0.5) stepper?.update(fi);                // (where the eye is, before anything is drawn from there)
        scenery?.update(fi, blend, light);
        gUniforms.uVeil.value = scenery ? scenery.veil : 0;
        su.uThin.value = scenery && !marsHost ? (1 - Math.exp(-Math.max(scenery.groundM ?? 0, 0) / 8000)) * scenery.veil : 0;
        // From a height the sky ends at the sea's edge, not at eye level (the land hides the rest).
        su.uDip.value = rc.dip = scenery?.veil > 0 && !marsHost ? Math.sin(dipDeg(scenery.groundM + gUniforms.uEyeM.value) * DEG) * scenery.veil : 0;
        const cubed = !!cube?.ready && !!cam && rc.covered && !marsHost && gUniforms.uVeil.value >= 0.999 && gUniforms.uFall.value <= 0;
        if (cubed) cube.updateSky(cam.position);
        sky.material = cubed ? cube.sky : m;
        if (scenery && scenery.veil > 0 && cam && cube?.ready !== false) updateProbe(cam, blend);
        if (cubed) cube.updateMist(cam.position, probed);
        ground.material = cubed ? cube.mist : groundMaterial;
        sky.material.depthTest = ground.material.depthTest = !!rc.covered;
        // Down through the cloud; and while the place is on its way (scenery.js), the land stays under it.
        const coming = !marsHost && scenery && (scenery.state === 'loading' || (scenery.state === 'ready' && scenery.veil < 0.999)) ? 1 : 0;
        if (waiting !== coming) {
            waiting = blend > 0.9 ? clamp(waiting + (coming ? 1 : -1) * Math.min(fi.dtMs || 16, 60) / 900, 0, 1) : coming;
            if (waiting !== coming) rc.invalidate?.();
        }
        gUniforms.uFall.value = marsHost ? 0 : Math.max(blend >= 1 ? 0 : 1 - smooth(0.62, 0.97, blend), smooth(0, 1, waiting) * (1 - gUniforms.uVeil.value));
    }

    function setViewMode(mode, blend) {
        if (Number.isFinite(blend)) {
            const b = clamp(blend, 0, 1);
            su.uFade.value = b;
            gUniforms.uCover.value = groundCover(b);
        }
    }

    function setLayers(l) {
        if (!l) return;
        layerOn = horizon.enabled = l.landscape !== false;
        gUniforms.uLandscape.value = horizon.enabled ? 1 : 0;
        syncScenery();
    }

    function setQuality(c) {
        if (!c) return;
        const was = cfg && cfg.name;
        cfg = c;
        if ((was === 'low') !== (c.name === 'low')) {
            groundMaterial.defines = landscapeDefines(c);
            groundMaterial.needsUpdate = true;
        }
        scenery?.setQuality(c);
    }

    /** Where the observer is (astro/bodies.js worldTraits): Mars colours and no Preetham dome, or no ground at all. */
    function setHost(id, at) {
        // (What lies under other feet render/world-place.js draws.)
        const w = worldTraits(id, at), mars = w.ground !== 'earth';
        afloat = w.ground !== 'earth';
        if (mars === marsHost) return;
        marsHost = mars;
        groundMaterial.defines = landscapeDefines(cfg);
        groundMaterial.needsUpdate = true;
        built.la = NaN;   // rebuild the profile (Mars: dry, with a ridge) at the next apply
        inSky = null;     // the next picture says whether one stands here at all: who comes home to the globe needs no street
    }

    function dispose() {
        stepper?.dispose();
        scenery?.dispose();
        offLost?.();
        offBack?.();
        probe?.renderTarget.dispose();
        cube?.dispose();
        sky.geometry.dispose();
        m.dispose();
        groundGeometry.dispose();
        groundMaterial.dispose();
        hTex.dispose();
    }

    const face = {
        object3d: group, apply, update, setViewMode, setLayers, setQuality, setHost, dispose, horizon, steps,
        /** The eye's height above the ground (m) in the real surroundings (app/lift.js). */
        setEye(m) { eyeM = m; scenery?.setEye(m); },
        /** The real weather of the place and moment (geo/weather.js sample), or null. */
        setWeather(w) {
            weather = w;
            probeDirty = true;
            // Damp or hazy air pales the blue (ground.glsl.js).
            su.uHumid.value = w ? clamp(0.6 * smooth(0.5, 0.95, w.humidity) + 0.8 * (1 - smooth(4000, 24000, w.visM ?? 24000)), 0, 1) : 0;
            su.uCold.value = w ? Math.max(smooth(0.01, 0.08, w.snowDepthM), smooth(0, 0.4, w.snowCmH)) * smooth(1, -6, w.tempC) : 0;
            rc.cold = su.uCold.value;
            scenery?.setWeather(w);
            scenery?.setLight(light);
        },
        /** True while something of the surroundings moves by itself (leaves, water): the loop then keeps drawing. */
        get alive() { return !!scenery && scenery.alive; },
        /**
         * Gets everything but the place itself ready while the globe is shown: the module, its shaders, the worker and
         * its code. Asks no map service for anything.
         */
        prepare() {
            if (!online || !layerOn || marsHost) return;
            loadScenery().then(() => scenery.rehearse()).catch(() => { sceneryP = null; });
        },
        /**
         * This visit opens here, on the ground: the place is asked for at once, long before the first picture is drawn (update then goes on from it).
         * @param {number} latDeg @param {number} lonDeg @param {Promise<object|null>} [weatherP] the weather there: what is linked first goes by it, so it is waited for
         */
        arrive(latDeg, lonDeg, weatherP = null) {
            foretold = weatherP;
            if (!Number.isFinite(lastLat)) { lastLat = latDeg; lastLon = lonDeg; }
            inSky = true;
            syncScenery();
        },
        /** Resolves once the code that draws the surroundings is here and their programs are on their way (or cannot be). */
        get begun() { return Promise.resolve(sceneryP).catch(() => {}); },
        /** What the surroundings are drawn with (their programs are linked apart), or null. */
        get surroundings() { return scenery?.object3d ?? null; },
        /** Asks again for surroundings that failed (the notice's Retry). */
        retryScenery() { scenery?.retry(); if (!scenery) syncScenery(); },
        /**
         * The real surroundings: {state: 'off'|'loading'|'ready'|'none', problem: null or what could not be had
         * ('offline', 'saver', 'none', 'map', 'terrain', 'colour'), maxEyeM, counts, look, shown, revealing, warming, lean, serial}.
         */
        get scenery() {
            status.counts = scenery?.counts ?? null;
            status.look = scenery?.look ?? null;
            status.shown = !!scenery && scenery.veil > 0;
            status.groundM = scenery ? scenery.groundM : null;
            status.revealing = !!scenery && scenery.revealing;
            status.warming = !!scenery && scenery.warming;
            status.step = scenery?.step ?? 0;
            status.linked = scenery?.linked ?? 0;
            status.nearly = !!scenery?.nearly;
            status.lean = scenery?.lean ?? null;
            status.serial = scenery ? scenery.serial : 0;
            return status;
        },
    };
    return face;
}
