/**
 * Trees, grass and what drifts in the air, over the sky view's real surroundings: a part of render/scenery.js.
 * The worker plants them (geo/flora.js); here they get their pictures (flora-atlas.js), the season's colours, the
 * wind, and at most seven draw calls (the view sectors in sight, wood, the air). Close by, on High and Max, what they plant are
 * sprigs whose leaves are real (geo/sprigs.js, shaders/leaf.glsl.js): a draw for each kind, fineness and sector in sight.
 *
 * The wind moves things only in frames that are drawn anyway: `animating` says that there is something to see
 * move, and whoever owns the frames decides. With reduced motion everything stands still.
 */
import * as THREE from 'three';
import { CELLS, FINE, GROWTH, PLANT_IDS, SPRIGS, VIEWS, climateOf, seasonOf } from '../geo/flora.js';
import { KINDS, KIND_ID, LODS, SORT, sprigMesh } from '../geo/sprigs.js';
import { atlasSteps } from './flora-atlas.js';
import { CROP, cropsOf } from '../geo/land.js';
import { seenFrom } from './town.js';
import { GUSTS, blown } from '../core/gusts.js';
import { CARD_VERT, CARD_FRAG, CARD_CAST_FRAG, WOOD_VERT, WOOD_FRAG, DRIFT_VERT, DRIFT_FRAG } from './shaders/flora.glsl.js';
import { LEAF_VERT, LEAF_FRAG } from './shaders/leaf.glsl.js';

/** Pixels per atlas unit (8 × 4 of them), and things in the air at most, per tier. */
const UNIT = { low: 128, medium: 128, high: 256, max: 256 }, DRIFT = { low: 160, medium: 420, high: 900, max: 1400 };
const DEG = 180 / Math.PI;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const num = (x, d = 0) => (Number.isFinite(x) ? x : d);
/** With less wind (m/s) nothing here is worth a frame of its own. (Low: what one hears one wants to see, and most days have but a metre or two.) */
const CALM_MS = 0.4;
/** How far a wind of `ms` moves the loosest twig (m), before gusts, which double it: more than nature's. Half of all hours have less than
 * 2.3 m/s, and one hears that wind as if one stood under the tree: it has to be seen from across the street. */
export const swayOf = (ms) => 2.2 * (1 - Math.exp(-(0.30 + 0.32 * ms + 0.01 * ms * ms) / 2.2)) * smooth(0, 1, ms);

/**
 * The plants' colours (sRGB): in the shade and in the light in summer, bark, gloss; for those that turn, the same
 * two in autumn and how many days later than others.
 */
const LOOK = {
    broad: ['2a4634', '8a9d50', '75665a', 0.35, '7a4a16', 'd79a2e', 0], zelkova: ['304b36', '93a559', '867a6e', 0.25, '7c3f1a', 'cf7f33', 0],
    cherry: ['2c4833', '8a9f52', '4b3c3a', 0.35, '7e2c17', 'd4622f', -12], maple: ['335036', '9bae5a', '746a60', 0.2, '86140f', 'e04a22', 6],
    ginkgo: ['385439', '9db05c', '7f7568', 0.15, 'a8760c', 'f2c62c', 2], birch: ['375639', '9cb060', 'b4b0a6', 0.25, '9c7412', 'ecc23a', -8],
    evergreen: ['1e362a', '6d8a48', '6e6153', 0.8], pine: ['20352c', '587247', '6b4a38', 0.25], spruce: ['1a2f26', '41643f', '4c3f36', 0.2],
    cypress: ['1d3325', '45663a', '5d4435', 0.2], palm: ['2c4632', '879c56', '776a5a', 0.8], shrub: ['223d2b', '76914c', '54483c', 0.6],
    grass: ['34482c', '5e7a46', '7a6a4a', 0.2, '665a3c', 'a1916a'], flower: ['33491f', '86a146', 'ffffff', 0.1], ivy: ['223f2c', '718f4c', '4c3f33', 0.6, '6a1c14', 'b5432a', -4],
    // Crops (their season and their colour then: geo/land.js cropsOf) and what grows at the water.
    rice: ['3c6a2c', '96b84c', '7a6a4a', 0.15], rice2: ['3c6a2c', '96b84c', '7a6a4a', 0.15], wheat: ['37602e', '86a650', '7a6a4a', 0.1], maize: ['2c5428', '7fa044', '9a8250', 0.3],
    sunflower: ['2f5229', '7c9a46', 'dd9a14', 0.15], rape: ['39602c', '8aa84e', 'd9b81a', 0.2], vine: ['2f5428', '88a548', '4f4033', 0.3, '8a4a16', 'd8942c'], acacia: ['3a5130', '92a055', '6a5a4a', 0.2], eucalypt: ['34493c', '8fa07a', 'b9ae9e', 0.55], olive: ['3b4c3c', '95a183', '6f665a', 0.45], plane: ['2d4a30', '92a552', '8f887a', 0.3, '7a5a1c', 'c9973a', 3], bamboo: ['2c5230', '8fae4e', '7f9152', 0.5],
    reed: ['3f5c34', '7f9450', '6e5a4e', 0.1, '8a744c', 'd2bb88'], lily: ['2b5236', '6f9a55', 'd9a9b8', 0.5, '6a5a34', 'a08a50'],
};
const FRESH = ['527a38', 'bcd46e'], PINK = ['ad7389', 'f0dbe0'];      // (nearly white; the pink is what the petals do to the light among them)
const cellOf = (name) => CELLS.findIndex((c) => c.name === name), id = (name) => PLANT_IDS.indexOf(name);
/** 0 leaves · 1 a clump · 2 a whole tree or row · 3 grass · 4 on the ground; and the same picture without its leaves. */
const kindOf = (n) => (/^clump/.test(n) ? 1 : /^(tree|row)/.test(n) ? 2 : /^(maize|sunflower|cereal|reed|lily|lotus)$/.test(n) ? 3.25 : /^(grass|seeds|flowers|weed)$/.test(n) ? 3 : /^(litter|petals)$/.test(n) ? 4 : 0);
const bareOf = (n) => cellOf(/^(leaves|small|lobed|fans|blossom|ivy)$/.test(n) ? 'twigs' : /^clump(Small)?$/.test(n) ? 'clumpTwigs' : /^tree(Tall)?$/.test(n) ? 'treeBare' : n === 'row' ? 'rowBare' : '');

/** A crop's plant: which of cropsOf's it is. */
const GROWN = { rice: CROP.rice, rice2: CROP.rice2, wheat: CROP.wheat, maize: CROP.maize, sunflower: CROP.sunflower, rape: CROP.rape };

/** Which plants have sprigs of a kind. */
const SPRIGS_OF = {};
for (const [i, f] of Object.entries(SPRIGS)) (SPRIGS_OF[f.kind] ??= []).push(Number(i));

/** @param {object} kit render/scenery.js's: rc, uniforms, material(), reducedMotion, tier() */
export function createFlora(kit) {
    const { rc, reducedMotion } = kit, V4 = (...v) => new THREE.Vector4(...v), colours = () => ({ value: PLANT_IDS.map(() => new THREE.Color()) }), seasoned = () => ({ value: PLANT_IDS.map(() => V4()) });
    const own = {
        uAtlas: { value: null }, uCut: { value: 0.5 }, uBloom: { value: 0 }, uShed: { value: new THREE.Vector2() }, uWind: { value: V4(1, 0, 0, 0) }, uGustAt: { value: new THREE.Vector3(-9, -9, -9) }, uGustV: { value: new THREE.Vector3() }, uLawnM: { value: 1 },
        uCell: { value: CELLS.map((c) => V4(c.x / 8, c.y / 4, c.w / 8, c.h / 4)) }, uCellB: { value: CELLS.map((c) => V4(c.aspect, c.at, c.set + 2 * (1 + bareOf(c.name)), kindOf(c.name))) },
        uSeason: seasoned(), uPlant: seasoned(), uDark: colours(), uLight: colours(), uTurnD: colours(), uTurnL: colours(), uBarkC: colours(),      // (uDark … uTurnL reach the shader in uPlant)
        uShare: { value: V4() }, uAir: { value: new THREE.Vector3() }, uDriftC: { value: [new THREE.Color('#e6bccb'), new THREE.Color('#c67f28')] },
    };
    kit.uniforms.uStraw ??= { value: 0 };                    // (the lawns read it too)
    kit.uniforms.uLeafy ??= { value: 1 };                    // (and the ground under the crowns, how dry they keep it)
    const U = { ...kit.uniforms, ...own }, defines = { PICTURES: CELLS.length, PLANTS: PLANT_IDS.length, CHERRY: id('cherry'), BIRCH: id('birch'), PINE: id('pine'), CYPRESS: id('cypress'), GRASS: id('grass'), PLANE: id('plane'), SPRUCE: id('spruce'), ZELKOVA: id('zelkova'), MAPLE: id('maple'), PALM: id('palm'), BAMBOO: id('bamboo'), BROAD: id('broad'), OLIVE: id('olive'), SHRUB: id('shrub'), FLOWER: id('flower'), LEAVES: cellOf('leaves'), BLOSSOM: cellOf('blossom') };
    const material = (name, vert, frag, more) => { const m = kit.material(name, vert, frag, { uniforms: U, ...more }); Object.assign(m.defines, defines); return m; };
    const cardMat = material('scenery.flora', CARD_VERT, CARD_FRAG, { side: THREE.DoubleSide }), woodMat = material('scenery.wood', WOOD_VERT, WOOD_FRAG);
    /** What grows close by, leaf by leaf (geo/sprigs.js). */
    const leafMat = material('scenery.leaves', LEAF_VERT, LEAF_FRAG, { side: THREE.DoubleSide });
    const driftMat = material('scenery.drift', DRIFT_VERT, DRIFT_FRAG, { side: THREE.DoubleSide, depthWrite: false });

    const group = new THREE.Group(), standIns = new THREE.Group(), empty = new THREE.BufferGeometry();
    group.name = 'scenery.flora';
    const mesh = (mat, order, parent) => {
        const m = new THREE.Mesh(empty, mat);
        if (parent === group) m.name = mat.name;
        m.renderOrder = order;
        m.frustumCulled = m.matrixAutoUpdate = false;
        parent?.add(m);
        return m;
    };
    // After the walls, which hide much of them, and before the ground they hide; the nearest group first.
    const wood = mesh(woodMat, -48.7, group), cards = Array.from({ length: VIEWS + 1 }, (_, i) => mesh(cardMat, i === VIEWS ? -48.65 : -48.6, group)), drift = mesh(driftMat, -46.5, group);
    // What throws shadows: meshes of their own, never drawn in the picture (which leaves out what is behind the viewer).
    const cast = [mesh(cardMat), mesh(woodMat)];
    for (const m of [cardMat, woodMat, driftMat]) mesh(m, 0, standIns);
    // (Only where there are such leaves: slow machines need not link their programs.)
    leafMat.userData.tiers = new Set(Object.keys(FINE));
    const leafIn = mesh(leafMat), throwing = mesh(leafMat);   // (so that their shadow's program is made in time)
    const fit = (name) => { if (leafMat.userData.tiers.has(name)) standIns.add(leafIn); else standIns.remove(leafIn); };
    fit(kit.tier());
    /** The leaves of the place shown: meshes, one a kind, fineness and view sector; and those that throw their shadows. */
    let sprigs = [], thrown = [];
    const quad = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), square = new THREE.PlaneGeometry(2, 2);
    const instanced = (from) => { const g = kit.geometry(new THREE.InstancedBufferGeometry()); g.setAttribute('position', from.getAttribute('position')); g.setIndex(from.getIndex()); return g; };
    const air = drift.geometry = instanced(square);
    let s = 7;
    air.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(DRIFT.max * 4).map(() => (s = (s * 48271) % 2147483647) / 2147483647), 4));

    let tier = kit.tier(), unit = 0, artist = null, gone = false;
    const wedge = [0, 0];
    /**
     * The leaves' edges: where there is time for it their coverage goes to the picture's samples; elsewhere they are cut
     * hard, which costs the integrated chips much less, and the averaging of still pictures smooths them.
     */
    function edges() {
        cardMat.alphaToCoverage = (tier === 'high' || tier === 'max') && !(rc.tier?.composer && !rc.tier.msaa);
        own.uCut.value = cardMat.alphaToCoverage ? 0.1 : 0.5;
    }
    edges();

    // ---- the atlas --------------------------------------------------------------------------------
    function setAtlas({ width, height, levels }) {
        if (gone) return;
        const t = new THREE.DataTexture(levels[0], width, height);
        t.mipmaps = levels.map((data, i) => ({ data, width: width >> i, height: height >> i }));
        t.magFilter = THREE.LinearFilter;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.anisotropy = tier === 'low' ? 1 : 4;
        t.needsUpdate = true;
        rc.renderer?.initTexture?.(t);
        own.uAtlas.value?.dispose();
        own.uAtlas.value = t;
        kit.recast?.();                                       // (without it the leaves threw no shadow)
        rc.invalidate?.();
    }
    function draw() {
        if (unit === UNIT[tier]) return;
        unit = UNIT[tier];
        artist?.terminate();
        const here = () => {                                 // no worker to be had: a picture at a time on this thread
            const steps = atlasSteps(unit), mine = unit, go = () => { const r = gone || mine !== unit ? {} : steps.next(); if (r.done) setAtlas(r.value); else if (r.done === false) setTimeout(go, 0); };
            go();
        };
        try {
            artist = new Worker(new URL('./flora-worker.js', import.meta.url), { type: 'module', name: 'flora' });
            artist.addEventListener('message', ({ data }) => setAtlas(data));
            artist.addEventListener('error', (e) => { e.preventDefault?.(); here(); });
            artist.postMessage({ unit });
        } catch { here(); }
    }

    // ---- a place ----------------------------------------------------------------------------------
    let site = null, day = NaN, weather = null, season = null, stirring = false, lastS = 0;
    /** @param {(() => void)[]} [later] what it held goes to this list, to be let go of there */
    function clear(later = null) {
        const old = [...cards, wood, ...cast, ...sprigs, ...thrown].map((m) => m.geometry).filter((g) => g !== empty), go = () => { for (const g of old) g.dispose(); };
        for (const m of [...cards, wood, ...cast]) { m.geometry = empty; m.visible = false; }
        for (const m of sprigs) group.remove(m);
        sprigs = [];
        thrown = [];
        drift.visible = false;
        site = null;
        if (later) later.push(go); else go();
    }
    function prepare({ flora: f, lat, lon, groundM, tier: built }) {
        if (!f) return null;
        draw();
        const card = quad.clone(), deck = (c, from, n) => {
            const g = instanced(card), part = (name, size, normalized) => g.setAttribute(name, new THREE.InstancedBufferAttribute(c[name.slice(1).toLowerCase()].subarray(from * size, (from + n) * size), size, normalized));
            part('aPos', 3, false); part('aAxis', 4, true); part('aCrown', 4, true); part('aLook', 4, true); part('aTint', 4, true);
            g.instanceCount = n;
            return g;
        };
        const leaves = f.cards.groups.map(([from, n]) => (n ? deck(f.cards, from, n) : empty)), shade = f.cast.n ? deck(f.cast, 0, f.cast.n) : empty, w = f.wood ? kit.geometry() : empty;
        if (f.wood) {
            w.setAttribute('position', new THREE.BufferAttribute(f.wood.pos, 3));
            w.setAttribute('aNormal', new THREE.BufferAttribute(f.wood.normal, 4, true));
            w.setAttribute('aBark', new THREE.BufferAttribute(f.wood.bark, 4, true));
            w.setIndex(new THREE.BufferAttribute(f.wood.index, 1));
        }
        const fine = f.sprigs ? leafed(f.sprigs) : { shown: [], casters: [] };
        const geometries = [...leaves, shade, w, ...fine.shown.map((m) => m.geometry), ...fine.casters.map((m) => m.geometry)].filter((g) => g !== empty), loosen = () => { for (const g of geometries) g.dispose(); };
        let taken = false;
        return {
            geometries, meshes: [...leaves.map((g) => [g, cardMat]), [w, woodMat]].filter(([g]) => g !== empty).map(([g, mat]) => new THREE.Mesh(g, mat)).concat(fine.shown.filter((m) => m.geometry.instanceCount > 4000)), loosen,      // (each has a frame of its own before a step; the small ones need none)
            casters: [[shade, cardMat, CARD_CAST_FRAG], [w, woodMat]].filter(([g]) => g !== empty).map(([g, mat, frag]) => ({ mesh: new THREE.Mesh(g, mat), frag })).concat(fine.casters.map((mesh) => ({ mesh }))),
            drop() { if (!taken) loosen(); taken = true; },
            take(step, later) {
                clear(later);
                taken = true;
                leaves.forEach((g, i) => { cards[i].geometry = g; });
                sprigs = fine.shown;
                for (const m of sprigs) group.add(m);
                thrown = fine.casters;
                turnLeaves();
                cast[0].geometry = shade;
                wood.geometry = cast[1].geometry = w;
                site = { lat, lon, groundM, life: f.life, counts: f.counts };
                own.uLawnM.value = (GROWTH[built] ?? GROWTH.medium).lawn;
                if (!step) day = NaN;                        // (a few steps on it is the same season)
            },
        };
    }
    /**
     * The meshes of a place's sprigs: what is drawn, a run each, and what throws shadows, a kind each (as coarse as a shadow is). In winter and in blossom others hang in the same places
     * (geo/sprigs.js KINDS): which are seen, turnLeaves says.
     */
    function leafed(f) {
        const parts = [['aPos', 'pos', 3, false], ['aAxis', 'axis', 4, true], ['aCrown', 'crown', 4, true], ['aLook', 'look', 4, true], ['aTint', 'tint', 4, true]], bases = new Map(), shown = [], casters = [];
        const base = (kind, lod) => {
            const key = kind * LODS + lod;
            if (!bases.has(key)) { const m = sprigMesh(kind, lod); bases.set(key, { aBase: new THREE.BufferAttribute(m.base, 4), aTurn: new THREE.BufferAttribute(m.turn, 4), position: new THREE.BufferAttribute(m.position, 3), index: new THREE.BufferAttribute(m.index, 1) }); }
            return bases.get(key);
        };
        const lay = (into, as, lod, from, n, own, kind, sector) => {
            const g = kit.geometry(new THREE.InstancedBufferGeometry()), { index, ...rest } = base(as, lod);
            for (const [k, a] of Object.entries(rest)) g.setAttribute(k, a);
            g.setIndex(index);
            for (const [k, a] of Object.entries(own)) g.setAttribute(k, a);
            g.instanceCount = n;
            const m = new THREE.Mesh(g, leafMat);
            m.name = `scenery.leaves.${KINDS[as].name}.${lod}`;
            m.renderOrder = -48.64 + 0.005 * lod;
            m.frustumCulled = m.matrixAutoUpdate = false;
            if (!own.aLook.plants) { const a = own.aLook.array, set = new Set(); for (let i = 1; i < a.length; i += 4) set.add(a[i]); own.aLook.plants = [...set]; }
            Object.assign(m.userData, { kind, as, sector, plants: own.aLook.plants });
            into.push(m);
        };
        const instances = (from, n, of = f) => Object.fromEntries(parts.map(([name, k, size, normalized]) => [name, new THREE.InstancedBufferAttribute(of[k].subarray(from * size, (from + n) * size), size, normalized)]));
        const as = (kind) => [kind, ...(KINDS[kind].blossom ? [KIND_ID[KINDS[kind].blossom]] : []), ...(SPRIGS_OF[kind]?.some((i) => LOOK[PLANT_IDS[i]][6] !== undefined) ? [KIND_ID.bare] : [])];
        for (const [kind, lod, sector, from, n] of f.runs) { const own = instances(from, n); for (const k of as(kind)) lay(shown, k, lod, from, n, own, kind, sector); }
        // (Nearer than the last fineness a leaf's shadow is that of its plainest outline.)
        for (const [kind, far, from, n, leafy] of f.cast.runs) { const own = instances(from, n, f.cast); for (const k of as(kind)) lay(casters, k, far ? LODS - 1 : LODS - 2, from, KINDS[k].sort === SORT.leaf ? leafy : n, own, kind, VIEWS); }
        return { shown, casters };
    }
    /** Which of the sprigs hang on the trees now: leaves, blossom, bare twigs. */
    function turnLeaves() {
        for (const m of [...sprigs, ...thrown]) {
            // (Leaves and bare twigs go by the plants that are in the run: one leaf serves many, and the shrub in a pot keeps its own. What lies on the ground goes by all that shed it.)
            const { kind, as } = m.userData, plants = as === KIND_ID.bare || KINDS[as].sort === SORT.leaf ? m.userData.plants : SPRIGS_OF[kind] ?? [], some = (f) => plants.some((i) => f(own.uSeason.value[i].x));
            m.userData.idle = as === KIND_ID.bare ? !some((leaf) => leaf < 0.6) : KINDS[as].sort === SORT.flower ? !(own.uBloom.value > 0) : plants.length > 0 && !some((leaf) => leaf > 0);
        }
    }
    function install(at) { const p = prepare(at); if (p) p.take(); else clear(); }

    const packed = ({ r, g, b }) => [r, g, b].reduce((s, v) => s * 256 + Math.round(255 * Math.sqrt(Math.min(1, Math.max(0, v)))), 0);
    const A = new THREE.Color(), look = new THREE.Vector3(), hex = (c, h) => c.set(`#${h}`);
    /** The season's colours; once a day of simulated time. */
    function dress(tMs) {
        const y = season = seasonOf(tMs, site.lat, site.lon, site.groundM), crops = cropsOf(tMs, site.lat, climateOf(site.lat, site.lon, site.groundM).zone, site.groundM), pink = own.uBloom.value = y.bloom;
        own.uShed.value.set(y.petals, y.fallen);
        crops.forEach((s, i) => kit.uniforms.uCrop?.value[i].set(...s.c, s.share + 2 * s.wet));
        PLANT_IDS.forEach((name, i) => {
            const [dark, light, bark, gloss, turnD = dark, turnL = light, late] = LOOK[name], sheds = late !== undefined, cherry = name === 'cherry', D = own.uDark.value[i], L = own.uLight.value[i], TD = own.uTurnD.value[i], TL = own.uTurnL.value[i], crop = crops[GROWN[name]];
            hex(D, dark); hex(L, light);
            const blend = (to, k) => { D.lerp(hex(A, to[0]), k); L.lerp(hex(A, to[1]), k); }, under = cherry && y.petals > 0 ? PINK : [turnD, turnL];
            if (sheds || name === 'grass') blend(FRESH, y.fresh * (sheds ? 0.85 : 0.14));
            if (cherry) blend(PINK, Math.min(1, 3 * pink));
            // (What lies under a cherry in spring are its petals.)
            hex(TD, under[0]); hex(TL, under[1]);
            if (sheds) { TD.lerp(hex(A, '4a3a2c'), 0.8 * y.old); TL.lerp(hex(A, '8a6f52'), 0.8 * y.old); }
            hex(own.uBarkC.value[i], bark);
            const leaf = name === 'flower' ? y.flowers : sheds ? Math.max(y.leaf(late), cherry ? pink : 0) : 1;
            const S = own.uSeason.value[i].set(leaf, gloss, cherry ? y.petals : y.fallen, name === 'grass' ? y.straw : turnD === dark ? 0 : pink > 0 || y.bud > 0 ? -y.bud : y.turn(late));
            if (crop) {
                S.set(crop.share > 0.05 ? 1 : 0, gloss, crop.high, crop.ripe);
                // (Close by they are the colour the ground has from afar: geo/land.js.)
                const [r, g, b] = crop.leaf ?? crop.c;
                D.setRGB(r * 0.50, g * 0.56, b * 0.70); L.setRGB(r * 1.38, g * 1.32, b * 1.20); TD.copy(D); TL.copy(L);
                if (name === 'sunflower' || name === 'rape') own.uBarkC.value[i].lerp(hex(A, crop.ripe > 0.3 ? '5a4630' : '7f9a46'), 1 - crop.bloom);
            } else if (name === 'vine') S.set(crops[CROP.vine].high, gloss, 1, crops[CROP.vine].ripe);
            else if (name === 'reed') S.set(1, gloss, 1, y.leaf() > 0.99 && y.straw < 0.5 ? 0.15 : 1 - 0.8 * y.leaf());
            else if (name === 'lily') S.set(1, gloss, y.warm > 0.99 ? 1 : y.leaf(), 1 - y.leaf());
            own.uPlant.value[i].set(packed(D), packed(L), packed(TD), packed(TL));
        });
        turnLeaves();
    }

    /** What is in the air now: each kind's share of the particles. */
    /** @param {number} beam how much the dust would shine: sunlight that gets through, and looking toward it */
    function stir(ms, sun, beam) {
        const { life } = site, w = weather, dry = 1 - smooth(0.05, 0.6, num(w?.rainMmH) + num(w?.snowCmH)), up = own.uShare.value;
        up.x = life.blossom * season.petals * (0.25 + 0.75 * smooth(0, 7, ms)) * (0.4 + 0.6 * dry);
        up.y = up.x + life.leaves * season.dropping * smooth(0.5, 9, ms) * 0.35;
        up.z = up.y + 0.55 * smooth(-1, 2, sun) * smooth(34, 16, sun) * dry * Math.min(1, 0.35 + life.green) * smooth(12, 6, ms) * beam;
        stirring = up.z > 0.01;
        air.instanceCount = stirring ? DRIFT[tier] : 0;
    }

    function update(fi) {
        const ready = !!site && !!own.uAtlas.value;
        for (const m of [...cards, wood]) m.visible = ready && m.geometry !== empty;
        drift.visible = false;
        if (!ready) { for (const m of sprigs) m.visible = false; return; }
        const d = Math.floor(num(fi.tMs) / 864e5), ms = num(weather?.windMs, 2), cam = fi.camera || rc.camera, wind = own.uWind.value, turn = (a) => Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
        if (d !== day) { dress(num(fi.tMs)); kit.uniforms.uStraw.value = season.straw; kit.uniforms.uLeafy.value = season.leaf(); kit.recast?.(); }
        day = d;
        for (const m of sprigs) m.visible = !m.userData.idle;
        // Only the sectors the camera looks into (a card leans out of its own by a few degrees at most).
        cam.getWorldDirection(look);
        const alt = Math.asin(Math.min(1, Math.max(-1, look.dot(U.uUp.value)))), wide = Math.atan(Math.tan(cam.fov * Math.PI / 360) * Math.hypot(1, cam.aspect)), az = Math.atan2(look.dot(U.uEast.value), look.dot(U.uNorth.value));
        if (Math.abs(alt) + wide < 1.45) {
            const [mid, half] = seenFrom(U.uEye.value, az * DEG, (Math.asin(Math.min(1, Math.sin(wide) / Math.cos(alt))) + 0.16) * DEG, wedge);
            const unseen = (i) => turn(mid / DEG - (2 * i + 1) * Math.PI / VIEWS) > half / DEG + Math.PI / VIEWS;
            for (let i = 0; i < VIEWS; i++) if (unseen(i)) cards[i].visible = false;
            for (const m of sprigs) if (m.userData.sector < VIEWS && unseen(m.userData.sector)) m.visible = false;
        }
        // Coverage goes to the samples; the picture's own alpha (how much a pixel mirrors) stays.
        const opaque = U.uOpaque.value > 0.5;
        for (const m of [cardMat, leafMat]) {
            m.blending = THREE.CustomBlending;
            m.blendDst = opaque ? THREE.ZeroFactor : THREE.OneMinusSrcAlphaFactor;
            m.blendDstAlpha = opaque ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor;
        }
        if (reducedMotion) return;
        // The wind's clock runs only while frames are drawn, so nothing jumps when they start again. (Not fi.dtMs: see drift() in scenery.js.)
        const now = num(fi.timeS), dt = Math.min(Math.max(now - lastS, 0), 0.1), a = num(weather?.windDeg, 240) * Math.PI / 180, p = own.uAir.value;
        lastS = now;
        wind.set(-Math.sin(a), -Math.cos(a), swayOf(ms) * GUSTS.breath(now), (wind.w + dt * (0.75 + 0.05 * ms)) % 7200);
        // (The gusts one hears. In a calm nothing is drawn for them, so none is shown: what stands still would jump.)
        GUSTS.plan(now + 6, ms);
        GUSTS.read(now, own.uGustAt.value, own.uGustV.value);
        if (ms <= CALM_MS) own.uGustV.value.set(0, 0, 0);
        const hard = ms * 0.35 * (1 + 0.8 * blown(own.uGustAt.value, own.uGustV.value)) * dt;
        p.set(p.x + wind.x * hard, p.y + wind.y * hard, (p.z + dt) % 7200);
        const key = U.uKeyCol.value;
        stir(ms, num(U.uSunAltDeg.value, 90), smooth(0.4, 1.4, Math.max(key.x, key.y)) * smooth(0.30, 0.70, look.dot(U.uSunDir.value)));
        drift.visible = stirring;
    }

    return {
        object3d: group, standIns, prepare, install, clear, update,
        /** Throw shadows: the leaves within 130 m (cut out by `frag`) and the wood. In no scene; their geometry changes with every place. */
        casters: [{ mesh: cast[0], frag: CARD_CAST_FRAG }, { mesh: cast[1] }, { mesh: throwing }],
        /** @param {object|null} sample geo/weather.js */
        setWeather(sample) { weather = sample; },
        setQuality(name) { tier = name; fit(name); edges(); if (site) draw(); },
        /** True while something here is worth a frame of its own: a wind one can see in plants close by, or things in the air. */
        get animating() { return !reducedMotion && !!site && !!own.uAtlas.value && ((num(weather?.windMs, 2) > CALM_MS && site.life.green > 0.02) || stirring); },
        get counts() { return site?.counts ?? null; },
        dispose() {
            gone = true;
            clear();
            artist?.terminate();
            for (const x of [own.uAtlas.value, quad, square, air, empty]) x?.dispose();
        },
    };
}
