/**
 * The ground one stands on on the Moon, Mercury, Venus and Mars (render/world-place.js; its laws: geo/world-land.js, the shaders: shaders/world-ground.glsl.js).
 *
 * One never leaves the spot, so nearly all of it is made once: the land as a map that goes round the eye (heights and slopes, as fine as the picture is there),
 * drawn by the card a strip a frame; how open each spot is to the sky; then, whenever the Sun has moved, where its light falls. A frame draws one mesh
 * that is the same for every sector of the round and takes its heights from the map, and the stones, each a few shapes in several finenesses, and looks everything up.
 * The stones throw their shadows into four nested squares about the eye, drawn only when the Sun has moved, too.
 *
 * While time runs fast the light is worked out coarsely in one go every frame; it grows fine again when the Sun rests.
 *
 * @module render/world-ground
 */
import * as THREE from 'three';
import { LAY_VERT, LAND_FRAG, LAND_PARTS, CRATER_VERT, CRATER_FRAG, MARCH_FRAG, GROUND_VERT, GROUND_FRAG, STONE_VERT, STONE_FRAG, CAST_FRAG, FOOT_VERT, FOOT_FRAG } from './shaders/world-ground.glsl.js';
import { REACH_M, EYE_M, FAR_MOST, CRATER_N, STONE_N, layR, ball, craterSteps, stoneSteps, stoneMesh } from '../geo/world-land.js';
import { floatTargets } from './sunshadow.js';

const WORLD = { moon: 0, mercury: 0, mars: 1, venus: 2 };
/** `map`: its texels; `strips` it is made in; `mesh`: columns a sector, rings; `march`: steps toward the Sun, how much longer each is; `cast`: texels a square; `bits`: how finely the nearest stones are cut. */
const TIERS = {
    low: { map: [1024, 512], strips: 4, mesh: [16, 176], march: [32, 1.40], stones: 900, cast: 512, taps: 1, grains: 1, aniso: 1, bits: 3, feet: 200 },
    medium: { map: [2048, 768], strips: 8, mesh: [28, 300], march: [44, 1.28], stones: 3200, cast: 1024, taps: 5, grains: 3, aniso: 2, bits: 4, feet: 600 },
    high: { map: [4096, 1024], strips: 16, mesh: [48, 460], march: [56, 1.21], stones: 9000, cast: 1536, taps: 9, grains: 4, aniso: 4, bits: 4, feet: 1500 },
    max: { map: [6144, 1536], strips: 24, mesh: [64, 640], march: [76, 1.155], stones: 22000, cast: 2048, taps: 14, grains: 5, aniso: 8, bits: 4, feet: 3000 },
};
const SECTORS = 24, SECTOR = 360 / SECTORS;
/** Half widths of the shadows' squares (m). */
const SQUARES = [5.5, 24, 105, 460];
/** From how wide (rad) a stone is cut how finely: 20·4^n triangles. */
const CUTS = [[0.085, 4], [0.028, 3], [0.0095, 2], [0.004, 1], [0, 0]];
const SHAPES = 4;
/** The Sun may go so far (degrees) before its light is worked out again; the map then comes strip by strip. */
const MOVED = 0.035, REST_MS = 140;
const SHOW_S = 0.9;
const DEG = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/** What each is made of (linear): dust or soil, bare rock, sand; on the stones: how much dust lies on top, how pitted, how layered, how much the tones differ. */
const STUFF = {
    moon: { tone: [0.128, 0.124, 0.117], rock: [0.165, 0.160, 0.152], sand: [0, 0, 0], skin: [0.55, 1, 0, 0.25], foot: 0.35 },
    mercury: { tone: [0.104, 0.096, 0.087], rock: [0.150, 0.138, 0.125], sand: [0, 0, 0], skin: [0.25, 1, 0, 0.38], foot: 0.35 },
    mars: { tone: [0.290, 0.163, 0.094], rock: [0.142, 0.101, 0.077], sand: [0.095, 0.073, 0.060], skin: [0.50, 0.6, 0.5, 0.30], foot: 0.50 },
    venus: { tone: [0.040, 0.036, 0.033], rock: [0.118, 0.110, 0.102], sand: [0, 0, 0], skin: [0.25, 0.5, 1, 0.20], foot: 0.60 },
};

/**
 * @param {object} rc RenderContext
 * @param {ReturnType<typeof import('../geo/world-land.js').landAt>} land
 * @param {{axes:object, film:object, light:object, air?:object, pass:Function}} deps `light`: the uniforms of LIGHT_CHUNK, kept by the caller; `air`: those of the world's own sky
 */
export function createWorldGround(rc, land, { axes, film, light, air = {}, pass }) {
    const world = WORLD[land.id], stuff = STUFF[land.id], v3 = (a) => new THREE.Vector3().fromArray(a);
    const group = new THREE.Group();
    group.name = `place.${land.id}.ground`;
    let tier = 'medium', T = TIERS.medium, awake = false, ready = false, top = 100;
    /** What is still to be done, one thing a frame: [what, (() => void)]. */
    let jobs = [], relight = [], stones = null, feet = null, litFor = null, castFor = null, movedAt = -1e9, made = '';
    const sunNow = light.uKey.value, asked = new THREE.Vector3(0, 0, -2), was = new THREE.Vector3(0, 0, -2);

    const own = {
        uMap: { value: null }, uLit: { value: null }, uOpen: { value: null }, uCell: { value: new THREE.Vector2() }, uSeed: { value: land.seed % 65521 }, uSectors: { value: SECTORS },
        uTone: { value: v3(stuff.tone) }, uRock: { value: v3(stuff.rock) }, uSand: { value: v3(stuff.sand) }, uSkin: { value: new THREE.Vector4().fromArray(stuff.skin) }, uShow: { value: 0 }, uFoot: { value: stuff.foot },
        uCastMap: { value: null }, uCastH: { value: null }, uCastX: { value: new THREE.Vector3(1, 0, 0) }, uCastY: { value: new THREE.Vector3(0, 1, 0) }, uCastS: { value: new THREE.Vector3(0, 0, 1) },
        uCastE: { value: new THREE.Vector4(...SQUARES) }, uCastPx: { value: 1024 }, uCast: { value: new THREE.Matrix4() },
    };
    if (land.id === 'mars') own.uSand.value.lerp(own.uTone.value, 0.75 * (1 - land.dark));
    const uniforms = { ...film, ...axes, ...light, ...air, ...own };
    const far = (i) => land.far[i];
    const make_ = {
        uStrip: { value: new THREE.Vector2(0, 1) }, uCell: own.uCell, uSeed: own.uSeed, uThree: { value: 3 }, uRound: { value: land.radiusKm * 1000 }, uRough: { value: land.rough }, uFars: { value: land.far.length },
        uFar: { value: Array.from({ length: FAR_MOST }, (_, i) => (far(i) ? new THREE.Vector4(far(i).x, far(i).y, far(i).a, far(i).b) : new THREE.Vector4(0, 0, 1, 1))) },
        uFarB: { value: Array.from({ length: FAR_MOST }, (_, i) => (far(i) ? new THREE.Vector4(far(i).turn, far(i).h, far(i).layered, far(i).ring) : new THREE.Vector4())) },
        uMix: { value: new THREE.Vector4(land.slabs ?? 0, land.ripples ?? 0, land.dark ?? 0, land.wind) }, uBright: { value: land.id === 'mars' ? 0 : 0.30 },
        uMap: own.uMap, uSun: { value: new THREE.Vector3() }, uSunR: light.uSunR, uTop: { value: 100 },
    };
    const mats = [];
    const mat = (name, vertexShader, fragmentShader, more = {}) => { const m = new THREE.ShaderMaterial({ name: `place.${name}`, vertexShader, fragmentShader, ...more, defines: { WORLD: world, ...more.defines } }); mats.push(m); return m; };
    const off = (name, vert, frag, more = {}) => { const m = mat(name, vert, frag, { uniforms: make_, depthTest: false, depthWrite: false, toneMapped: false, ...more }); m.userData.offscreen = true; return m; };
    const added = { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor };
    const landMats = Array.from({ length: LAND_PARTS[world] }, (_, i) => off(`land.${i}`, LAY_VERT, LAND_FRAG, { ...(i ? added : {}), defines: { PART: i } }));
    const craterMat = off('craters', CRATER_VERT, CRATER_FRAG, { ...added, side: THREE.DoubleSide });
    const openMat = off('open', LAY_VERT, MARCH_FRAG, { defines: { OPEN: '', STEPS: 1, GROW: '1.2' } }), marchMat = off('march', LAY_VERT, MARCH_FRAG, { defines: { STEPS: 44, GROW: '1.28' } }), quickMat = off('march.quick', LAY_VERT, MARCH_FRAG, { defines: { STEPS: 20, GROW: '1.62' } });
    const lit = { SUN_TAPS: 5, GRAINS: 3, SHADOWS: '' };
    const groundMat = mat('ground', GROUND_VERT, GROUND_FRAG, { uniforms, defines: lit });
    const stoneMat = mat('stones', STONE_VERT, STONE_FRAG, { uniforms, defines: { ...lit, FLAT: land.shape.flat.toFixed(3) } });
    const castMat = off('stones.cast', STONE_VERT, CAST_FRAG, { uniforms, depthTest: true, depthWrite: true, side: THREE.DoubleSide, defines: { CAST: '', FLAT: land.shape.flat.toFixed(3) } });
    const footMat = mat('feet', FOOT_VERT, FOOT_FRAG, { uniforms, transparent: true, depthWrite: false, toneMapped: false, blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor });
    const makeScene = new THREE.Scene(), eye = new THREE.Camera(), castScene = new THREE.Scene();
    for (const s of [makeScene, castScene]) s.matrixWorldAutoUpdate = false;
    let map = null, lights = null, open = null, atlas = null, craters = null, sectorGeo = null, ground = null, nCraters = 0;

    // (Linked with the rest before anything is shown, never drawn: render/context.js compile.)
    const standIn = new THREE.Group(), one = new THREE.InstancedBufferGeometry();
    one.instanceCount = 1;
    one.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    for (const n of ['normal', 'uv', 'aAt', 'aHow', 'aSector']) one.setAttribute(n, new THREE.InstancedBufferAttribute(new Float32Array(4), n === 'aSector' ? 1 : n === 'uv' ? 2 : n === 'aAt' ? 4 : 3));
    for (const m of mats) standIn.add(new THREE.Mesh(one, m));
    standIn.visible = false;
    group.add(standIn);

    // ------------------------------------------------------------------ the map
    const target = (w, h, format, type, mips) => {
        const t = new THREE.WebGLRenderTarget(w, h, { format, type, depthBuffer: false, generateMipmaps: mips, minFilter: mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping, anisotropy: mips ? Math.min(T.aniso, rc.renderer.capabilities.getMaxAnisotropy()) : 1 });
        return t;
    };
    /** Draws a strip of `to` (0…1 from `u`, `wide`); the levels below are made with the last one. */
    function strip(material, to, u, wide, last, scene = null) {
        make_.uStrip.value.set(u, wide);
        to.viewport.set(Math.round(u * to.width), 0, Math.round(wide * to.width), to.height);
        to.scissor.copy(to.viewport);
        to.scissorTest = true;
        const mips = to.texture.minFilter === THREE.LinearMipmapLinearFilter;
        to.texture.generateMipmaps = mips && last;
        if (scene) { const r = rc.renderer, prev = r.getRenderTarget(), auto = r.autoClear; r.autoClear = false; r.setRenderTarget(to); r.render(scene, eye); r.setRenderTarget(prev); r.autoClear = auto; } else pass(material, to);
    }
    function wake() {
        awake = true;
        ready = false;
        litFor = castFor = null;
        own.uShow.value = 0;
        const [W, H] = T.map, n = T.strips;
        map = target(W, H, THREE.RGBAFormat, THREE.HalfFloatType, true);
        lights = [0, 1].map(() => target(W, H, THREE.RedFormat, THREE.UnsignedByteType, true));
        lights.push(target(W >> 2, H >> 1, THREE.RedFormat, THREE.UnsignedByteType, false));
        open = target(W >> 1, H >> 1, THREE.RedFormat, THREE.UnsignedByteType, true);
        own.uCell.value.set(1 / W, 1 / H);
        own.uMap.value = map.texture;
        own.uLit.value = lights[2].texture;
        own.uOpen.value = open.texture;
        top = 20 + land.far.reduce((a, f) => Math.max(a, f.h), 30) * 1.15;
        make_.uTop.value = top;
        makeMesh();
        castStones();                                        // (none yet: a program that reads no shadows at all would draw an error)
        const steps = stoneSteps(land, T.stones), pits = craterSteps(land);
        /** As many steps of a list in the making as fit into a frame, then what becomes of it. */
        const grow = (it, then) => { const job = () => { const t0 = performance.now(); let s; do s = it.next(); while (!s.done && performance.now() - t0 < 3); if (s.done) then(s.value); else jobs.unshift(job); }; return job; };
        jobs = [grow(pits, craterMesh)];
        for (let i = 0; i < n; i++) jobs.push(() => { landMats.forEach((m, k) => strip(m, map, i / n, 1 / n, !nCraters && i === n - 1 && k === landMats.length - 1)); if (nCraters) strip(null, map, i / n, 1 / n, i === n - 1, makeScene); });
        for (let i = 0; i < n / 2; i++) jobs.push(() => strip(openMat, open, 2 * i / n, 2 / n, i === n / 2 - 1));
        jobs.push(grow(steps, (list) => jobs.push(...stoneJobs(list))));
    }
    function craterMesh(list) {
        const n = nCraters = list.length / CRATER_N;
        if (!n) return;
        const g = craters = new THREE.InstancedBufferGeometry(), b = new THREE.InstancedInterleavedBuffer(list, CRATER_N);
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
        g.setIndex([0, 1, 2, 0, 2, 3]);
        g.setAttribute('aAt', new THREE.InterleavedBufferAttribute(b, 3, 0));
        g.setAttribute('aHow', new THREE.InterleavedBufferAttribute(b, 2, 3));
        g.instanceCount = n;
        const m = new THREE.Mesh(g, craterMat);
        m.frustumCulled = false;
        makeScene.clear();
        makeScene.add(m);
    }
    /** One sector of the round, drawn as often as one sees sectors. */
    function makeMesh() {
        const [C, M] = T.mesh, pos = new Float32Array((C + 1) * (M + 1) * 3), index = new Uint16Array(C * M * 6);
        for (let j = 0, k = 0; j <= M; j++) { const r = Math.min(layR(j / M), REACH_M); for (let i = 0; i <= C; i++) { pos[k++] = i / C; pos[k++] = r; pos[k++] = j / M; } }
        for (let j = 0, k = 0; j < M; j++) for (let i = 0; i < C; i++) { const a = j * (C + 1) + i, b = a + C + 1; index[k++] = a; index[k++] = b; index[k++] = a + 1; index[k++] = a + 1; index[k++] = b; index[k++] = b + 1; }
        const g = sectorGeo = new THREE.InstancedBufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setIndex(new THREE.BufferAttribute(index, 1));
        const s = new THREE.InstancedBufferAttribute(Float32Array.from({ length: SECTORS }, (_, i) => i), 1);
        s.setUsage(THREE.DynamicDrawUsage);
        g.setAttribute('aSector', s);
        g.instanceCount = SECTORS;
        ground = new THREE.Mesh(g, groundMat);
        ground.name = 'place.ground';
        ground.frustumCulled = false;
        ground.matrixAutoUpdate = false;
        ground.renderOrder = -200;                           // (first of all: the sky behind it is then never drawn)
        group.add(ground);
    }

    // ------------------------------------------------------------------ the stones
    function stoneJobs(list) {
        const out = [], bins = new Map();
        for (const s of list) {
            const wide = s[2] / Math.hypot(s[STONE_N], EYE_M), cut = Math.min(CUTS.find((c) => wide >= c[0])[1], T.bits), v = Math.floor(s[4] * (cut > 1 ? SHAPES : 2)), key = cut * 10 + v;
            if (!bins.has(key)) bins.set(key, []);
            bins.get(key).push(s);
        }
        stones = [];
        // (The finest balls take a few milliseconds each: a frame of their own.)
        for (const cut of new Set([...bins.keys()].map((k) => Math.floor(k / 10)))) if (cut > 2) out.push(() => ball(cut));
        for (const [key, all] of [...bins].sort((a, b) => b[0] - a[0])) {
            out.push(() => {
                const cut = Math.floor(key / 10), m = stoneMesh(land.shape, land.seed + 101 * (key % 10), cut), g = new THREE.InstancedBufferGeometry(), at = new Float32Array(4 * all.length), how = new Float32Array(3 * all.length);
                for (let i = 0; i < all.length; i++) { const s = all[i]; for (let c = 0; c < 4; c++) at[4 * i + c] = s[c]; for (let c = 0; c < 3; c++) how[3 * i + c] = s[5 + c]; }
                g.setAttribute('position', new THREE.BufferAttribute(m.position, 3));
                g.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3));
                g.setIndex(new THREE.BufferAttribute(m.index, 1));
                g.setAttribute('aAt', new THREE.InstancedBufferAttribute(at, 4));
                g.setAttribute('aHow', new THREE.InstancedBufferAttribute(how, 3));
                g.instanceCount = all.length;
                const mesh = new THREE.Mesh(g, stoneMat), cast = new THREE.Mesh(g, castMat);
                mesh.name = 'place.stones';
                mesh.renderOrder = -201 - cut;
                for (const o of [mesh, cast]) { o.frustumCulled = false; o.matrixAutoUpdate = false; }
                // (Nearest first: how many of them each square of the shadows has to do with.)
                const reach = SQUARES.map((e) => { let n = 0; while (n < all.length && all[n][STONE_N] < e * 1.9 + 4) n++; return n; });
                stones.push({ mesh, cast, reach, n: all.length });
                group.add(mesh);
                castScene.add(cast);
                castFor = null;
            });
        }
        const dark = list.filter((s) => s[2] > 0.012 && s[2] * 130 > s[STONE_N]).slice(0, T.feet);
        if (dark.length) out.push(() => {
            const g = new THREE.InstancedBufferGeometry();
            g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
            g.setIndex([0, 1, 2, 0, 2, 3]);
            g.setAttribute('aAt', new THREE.InstancedBufferAttribute(Float32Array.from(dark.flatMap((s) => s.slice(0, 4))), 4));
            g.instanceCount = dark.length;
            feet = new THREE.Mesh(g, footMat);
            feet.frustumCulled = false;
            feet.matrixAutoUpdate = false;
            feet.renderOrder = -199;
            group.add(feet);
        });
        return out;
    }
    /** The stones' shadows: four squares about the eye, each twice as fine as the last is wide. */
    function castStones(squares = 4) {
        const S = own.uCastS.value.copy(sunNow).normalize(), X = own.uCastX.value.set(-S.y, S.x, 0), Y = own.uCastY.value;
        if (X.lengthSq() < 1e-8) X.set(1, 0, 0);
        X.normalize();
        Y.crossVectors(S, X);
        const n = T.cast, r = rc.renderer;
        if (!atlas) {
            atlas = new THREE.WebGLRenderTarget(2 * n, 2 * n, { format: THREE.RedFormat, type: floatTargets(rc) ? THREE.HalfFloatType : THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthTexture: new THREE.DepthTexture(2 * n, 2 * n, THREE.UnsignedIntType) });
            atlas.depthTexture.compareFunction = THREE.LessEqualCompare;
            atlas.depthTexture.minFilter = atlas.depthTexture.magFilter = THREE.LinearFilter;
            atlas.scissorTest = true;
            own.uCastMap.value = atlas.depthTexture;
            own.uCastH.value = atlas.texture;
            own.uCastPx.value = n;
        }
        const prev = r.getRenderTarget(), auto = r.autoClear, alpha = r.getClearAlpha();
        r.getClearColor(colour);
        r.setClearColor(0x000000, 0);
        r.autoClear = true;
        for (let i = 0; i < squares; i++) {
            const e = SQUARES[i], x = (i & 1) * n, y = (i >> 1) * n;
            own.uCast.value.set(X.x / e, X.y / e, X.z / e, 0, Y.x / e, Y.y / e, Y.z / e, 0, -S.x / 400, -S.y / 400, -S.z / 400, 0, 0, 0, 0, 1);
            for (const s of stones ?? []) { s.cast.visible = s.reach[i] > 0; s.cast.geometry.instanceCount = s.reach[i]; }
            atlas.viewport.set(x, y, n, n);
            atlas.scissor.set(x, y, n, n);
            r.setRenderTarget(atlas);
            r.render(castScene, eye);
        }
        for (const s of stones ?? []) s.cast.geometry.instanceCount = s.n;
        r.setRenderTarget(prev);
        r.setClearColor(colour, alpha);
        r.autoClear = auto;
    }
    const colour = new THREE.Color();

    /** Where the Sun falls: coarse and at once, or fine and a strip a frame. */
    function follow(now) {
        const off_ = litFor ? Math.acos(clamp(litFor.dot(sunNow), -1, 1)) / DEG : 180;
        const moving = was.distanceToSquared(sunNow) > 1e-12;
        if (moving) movedAt = now;
        was.copy(sunNow);
        if (off_ < MOVED && fine && !relight.length) return false;
        if (relight.length && asked.angleTo(sunNow) / DEG < 0.3) { relight.shift()(); return true; }
        // (The coarse one only where the fine one is far off: a Sun that goes its own slow way is followed from fine map to fine map, and nothing shimmers.)
        if (off_ > 0.5 || !litFor) {
            make_.uSun.value.copy(sunNow);
            strip(quickMat, lights[2], 0, 1, false);
            own.uLit.value = lights[2].texture;
            litFor = sunNow.clone();
            fine = false;
            coarseAt = now;
        }
        relight = [];
        if (!fine && now - coarseAt < REST_MS) return true;
        startFine();
        return true;
    }
    let fine = false, coarseAt = -1e9;
    function startFine() {
        asked.copy(sunNow);
        const at = asked.clone(), to = own.uLit.value === lights[0].texture ? lights[1] : lights[0], n = T.strips;
        relight = Array.from({ length: n }, (_, i) => () => {
            make_.uSun.value.copy(at);
            strip(marchMat, to, i / n, 1 / n, i === n - 1);
            if (i === n - 1) { own.uLit.value = to.texture; litFor = at; fine = true; }
        });
    }

    const fwd = new THREE.Vector3();
    let firstWas = -1, countWas = -1;
    /** Only the sectors one looks toward. */
    function cull(cam) {
        cam.getWorldDirection(fwd);
        const up = axes.uUp.value, alt = Math.asin(clamp(fwd.dot(up), -1, 1)) / DEG, look = Math.atan2(fwd.dot(axes.uNorth.value), fwd.dot(axes.uEast.value)) / DEG;
        const t = Math.tan(cam.fov * DEG / 2), diag = Math.atan(t * Math.hypot(1, cam.aspect)) / DEG;
        let first = 0, count = SECTORS;
        if (Math.abs(alt) + diag < 84) {
            const half = Math.asin(Math.min(1, Math.sin(diag * DEG) / Math.cos(alt * DEG))) / DEG + 1.5;
            first = Math.floor((look - half) / SECTOR);
            count = Math.min(SECTORS, Math.floor((look + half) / SECTOR) - first + 1);
        }
        if (first === firstWas && count === countWas) return;
        firstWas = first;
        countWas = count;
        const a = sectorGeo.getAttribute('aSector');
        for (let i = 0; i < count; i++) a.array[i] = first + i;
        a.needsUpdate = true;
        sectorGeo.instanceCount = count;
    }

    return {
        object3d: group,
        /** @returns {boolean} true while there is more to do */
        /**
         * Made before anybody comes, for the Sun as it stands there: some pieces at a time, for so many ms. Who then arrives finds it finished.
         * @returns {boolean} true while there is more to do
         */
        ahead(ms) {
            if (!awake) wake();
            for (const t0 = performance.now(); performance.now() - t0 < ms;) {
                if (jobs.length) { jobs.shift()(); continue; }
                coarseAt = -1e9;
                if (follow(performance.now()) || !fine) continue;
                castStones();
                castFor = (castFor ?? new THREE.Vector3()).copy(sunNow);
                ready = true;
                own.uShow.value = 1;
                return false;
            }
            return true;
        },
        update(cam, blend, dtMs, now) {
            if (!awake) wake();
            light.uPx.value = 2 * Math.tan(cam.fov * DEG / 2) / Math.max(rc.renderer.domElement.height, 1);
            cull(cam);
            if (jobs.length) { jobs.shift()(); return true; }
            let more = follow(now);
            if (!castFor || castFor.angleTo(sunNow) / DEG > (now - movedAt < REST_MS ? 0.25 : MOVED)) {
                if (sunNow.z > -0.02 || !atlas) castStones();
                castFor = (castFor ?? new THREE.Vector3()).copy(sunNow);
                more = true;
            }
            if (!fine && !relight.length) more = true;
            ready = true;
            if (own.uShow.value < 1) { own.uShow.value = Math.min(1, own.uShow.value + Math.min(dtMs || 16, 50) / 1000 / SHOW_S); more = true; }
            return more;
        },
        get ready() { return ready && own.uShow.value >= 1 && fine; },
        setQuality(name) {
            const next = TIERS[name] ? name : 'medium';
            if (next === made) return;
            made = tier = next;
            T = TIERS[tier];
            for (const m of [groundMat, stoneMat]) { m.defines.SUN_TAPS = T.taps; m.defines.GRAINS = T.grains; m.needsUpdate = true; }
            marchMat.defines.STEPS = T.march[0];
            marchMat.defines.GROW = T.march[1].toFixed(3);
            marchMat.needsUpdate = true;
            this.rest();
        },
        /** Gives the card its memory back; the next update makes all anew. */
        rest() {
            if (!awake) return;
            awake = ready = fine = false;
            jobs = [];
            relight = [];
            firstWas = countWas = -1;
            for (const t of [map, open, ...(lights ?? [])]) t?.dispose();
            atlas?.depthTexture.dispose();
            atlas?.dispose();
            map = open = lights = atlas = null;
            for (const k of ['uMap', 'uLit', 'uOpen', 'uCastMap', 'uCastH']) own[k].value = null;
            group.remove(ground);
            sectorGeo?.dispose();
            craters?.dispose();
            makeScene.clear();
            castScene.clear();
            for (const s of stones ?? []) { group.remove(s.mesh); s.mesh.geometry.dispose(); }
            if (feet) { group.remove(feet); feet.geometry.dispose(); }
            stones = feet = ground = null;
        },
        dispose() { this.rest(); one.dispose(); for (const m of mats) m.dispose(); },
    };
}
