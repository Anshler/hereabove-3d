/**
 * Plants for the sky view's real surroundings. Where it is green is data (the map's woods, parks and lawns, the
 * satellite's colour between the houses); the single plant is decoration, drawn from the climate and the map
 * coordinates, so a place always looks the same.
 *
 * Everything leafy is a card: a quad with a picture (render/flora-atlas.js), turned about its own axis toward the
 * viewer. By distance: sprays of leaves on real branches, clumps, whole trees, rows of them. Nearer than all of these, on
 * High and Max, there are no pictures: trees, hedges, creepers and grass are grown leaf by leaf (geo/sprigs.js, growFine).
 * Frame as in geo/scenery.js. Pure (worker, Node).
 * @module geo/flora
 */
import { inBox, parched } from '../core/weather-taste.js';
import { cellKey, gridOf, hash } from './anchor.js';
import { KIND } from './kinds.js';
import { KINDS, KIND_ID, LODS, SORT, lodOf, sprigMesh } from './sprigs.js';
import { STILL, growShore, sowFields } from './sown.js';

export { KIND };

const TAU = 2 * Math.PI, GOLD = 2.39996, DROP = 1 / (2 * (7 / 6) * 6371008), { sin, cos, min, max, floor, ceil, round, hypot } = Math;
const clamp = (x, a, b) => min(b, max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

const SUB = Object.fromEntries(Object.entries({
    wood: 'wood forest', park: 'park village_green', lawn: 'grass recreation_ground golf_course', garden: 'garden', meadow: 'meadow grassland heath fell tundra wetland',
    scrub: 'scrub shrubbery', beds: 'flowerbed', graves: 'cemetery', orchard: 'allotments orchard plant_nursery', field: 'farmland vineyard',
}).flatMap(([kind, names]) => names.split(' ').map((n) => [n, KIND[kind]])));
/** The kind of a green map area from its tags (class, subclass); 0: not green. */
export const kindOf = (tags) => SUB[tags.subclass] ?? SUB[tags.class] ?? 0;
/** Per kind: trees to a cell at least, more where the satellite is dark, more in groves; their list and size; the grass, high (m) and thick. */
const GROUND = [
    [0.006, 0.85, 0, 'garden', 0.78, 0.2, 0.8], [0.004, 0, 0, 'wood', 1, 0.34, 0.8], [0.008, 0.2, 0, 'wood', 1, 0.42, 1], [0.07, 0.34, 0.5, 'park', 1, 0.18, 1],
    [0.18, 0.2, 0, 'park', 1, 0.26, 0.8], [0.03, 0.3, 0, 'park', 1, 0.15, 1], [0.16, 0.42, 0, 'garden', 0.8, 0.17, 0.9], [0.66, 0, 0, 'wood', 1, 0.24, 0.35],
    [0.62, 0, 0, 'low', 0.8, 0.36, 0.8], [0.5, 0, 0, 'fruit', 0.62, 0.3, 0.8], [0.4, 0, 0, 'low', 0.8, 0.2, 0.6],
];

/** … and per kind the trees to a cell more where it is dark, once one knows how dark a wood is here (woodsOf). Six Swiss square kilometres of laser scans say how much of the ground stands under trees there. */
const SURE = [0.72, 0, 0.58, 0.55, 0.30, 0.52, 0.52, 0.12, 0, 0, 0];

/**
 * The atlas's pictures: place and size in its 8 × 4 grid, the card's width by its height, `at` 0: stands on its
 * foot, 0.5: about its middle; `set`: in a plane of its own instead of facing the viewer; `casts` a shadow.
 */
export const CELLS = Object.freeze([
    ['leaves', 0, 0], ['glossy', 1, 0], ['lobed', 2, 0], ['small', 3, 0], ['fans', 4, 0], ['blossom', 5, 0], ['needles', 6, 0], ['bough', 7, 0], ['twigs', 1, 1],
    ['clump', 2, 1, 1, 1, 1, 0.5], ['clumpSmall', 3, 1, 1, 1, 1, 0.5], ['clumpTwigs', 4, 1, 1, 1, 1, 0.5], ['clumpNeedles', 5, 1, 1, 1, 1, 0.5],
    ['ivy', 6, 1, 1, 1, 1, 0.5, 1], ['weed', 7, 1, 1, 1, 1.3], ['tree', 0, 2], ['treeBare', 1, 2], ['treeCone', 2, 2], ['treePalm', 3, 2], ['treeTall', 6, 3],
    ['grass', 4, 2, 1, 1, 2.2], ['seeds', 5, 2, 1, 1, 1.3], ['flowers', 6, 2, 1, 1, 1.2], ['frond', 7, 2, 1, 2, 0.5, 0, 1], ['litter', 0, 3, 1, 1, 1, 0.5, 1],
    ['petals', 1, 3, 1, 1, 1, 0.5, 1], ['row', 2, 3, 2, 0.5, 4], ['rowCone', 2, 3.5, 2, 0.5, 4], ['rowBare', 4, 3, 2, 0.5, 4],
    ['maize', 0, 1, 0.5, 1], ['sunflower', 0.5, 1, 0.5, 1], ['cereal', 4, 3.5, 0.5, 0.5], ['reed', 4.5, 3.5, 0.5, 0.5], ['lily', 5, 3.5, 0.5, 0.5, 1, 0.5, 1], ['lotus', 5.5, 3.5, 0.5, 0.5],
].map(([name, x, y, w = 1, h = 1, aspect = w / h, at = 0, set = 0]) => Object.freeze({ name, x, y, w, h, aspect, at, set, casts: (y < 2 && !/^(ivy|weed|maize|sunflower)$/.test(name)) || /^(frond|tree)/.test(name) })));
const C = Object.fromEntries(CELLS.map((c, i) => [c.name, i]));

/**
 * The plants: height from and to (m), crown radius by height, clear stem, where the crown is widest, clumps, their
 * size by the crown's and height by width, trunk radius by height, how sprays droop; pictures of a spray, a clump,
 * the whole.
 */
const P = (h0, h1, r, stem, wide, n, c, flat, thick, hang, spray, clump, tree) => Object.freeze({ h0, h1, r, stem, wide, n, c, flat, thick, hang, spray: C[spray], clump: C[clump], tree: C[tree] });
export const PLANTS = Object.freeze({
    broad: P(9, 15, 0.42, 0.26, 0.48, 17, 0.40, 0.80, 0.021, 0.10, 'leaves', 'clump', 'tree'),
    zelkova: P(10, 16, 0.40, 0.28, 0.68, 18, 0.36, 0.70, 0.022, 0.05, 'small', 'clumpSmall', 'treeTall'),
    cherry: P(6, 9, 0.60, 0.25, 0.55, 15, 0.36, 0.60, 0.030, 0.22, 'leaves', 'clumpSmall', 'tree'),
    maple: P(5, 8, 0.52, 0.22, 0.55, 14, 0.38, 0.46, 0.022, 0.12, 'lobed', 'clumpSmall', 'tree'),
    ginkgo: P(10, 17, 0.25, 0.20, 0.40, 14, 0.50, 1.05, 0.020, 0, 'fans', 'clump', 'treeTall'),
    birch: P(8, 14, 0.24, 0.22, 0.45, 14, 0.46, 1.15, 0.014, 0.55, 'small', 'clumpSmall', 'treeTall'),
    evergreen: P(8, 13, 0.44, 0.24, 0.52, 18, 0.42, 0.80, 0.024, 0.05, 'glossy', 'clump', 'tree'),
    pine: P(8, 14, 0.38, 0.40, 0.66, 11, 0.40, 0.40, 0.019, -0.25, 'needles', 'clumpNeedles', 'tree'),
    spruce: P(12, 22, 0.21, 0.06, 0, 0, 0, 0, 0.014, 0.30, 'bough', 'clumpNeedles', 'treeCone'),
    cypress: P(8, 16, 0.14, 0.05, 0, 0, 0, 0, 0.016, -1.1, 'bough', 'clumpNeedles', 'treeCone'),
    palm: P(6, 11, 0.30, 0.8, 0, 0, 0, 0, 0.016, 0, 'frond', 'frond', 'treePalm'),
    shrub: P(0.8, 2.2, 0.62, 0, 0.35, 6, 0.55, 0.85, 0.012, 0, 'glossy', 'clump', 'clump'),
    // Of single countries: a parasol over dry grass, gums, silver olives, bamboo (a clump of canes).
    acacia: P(5.5, 10, 0.66, 0.52, 0.80, 13, 0.36, 0.26, 0.020, 0, 'small', 'clumpSmall', 'tree'), eucalypt: P(11, 21, 0.30, 0.42, 0.66, 15, 0.40, 0.62, 0.016, 0.45, 'glossy', 'clumpSmall', 'treeTall'),
    olive: P(4, 6.5, 0.52, 0.24, 0.55, 13, 0.42, 0.75, 0.045, 0.05, 'small', 'clumpSmall', 'tree'), bamboo: P(9, 14, 0.19, 0.02, 0, 0, 0, 0, 0.004, 0, 'glossy', 'clump', 'treeTall'),
    // The plane of the avenues of Paris, London and New York.
    plane: P(11, 18, 0.38, 0.30, 0.55, 17, 0.38, 0.85, 0.024, 0.08, 'lobed', 'clump', 'tree'),
    grass: null, flower: null, ivy: null,
    rice: null, rice2: null, wheat: null, maize: null, sunflower: null, rape: null, vine: null, reed: null, lily: null,
});
/** The names in the order of the cards' plant index. */
export const PLANT_IDS = Object.freeze(Object.keys(PLANTS));
const ID = Object.fromEntries(PLANT_IDS.map((n, i) => [n, i])), SPECIES = Object.values(PLANTS);
const STRAIGHT = new Set([ID.ginkgo, ID.birch, ID.pine]), SHEDS = new Set([ID.broad, ID.zelkova, ID.cherry, ID.maple, ID.ginkgo, ID.birch, ID.plane]);

/**
 * Per tier: `cards`, `grass` (cards), `wood` (triangles) at most; how far (m) single leaves, clumps, whole trees,
 * rows and grass are drawn; `k` card size, `step` between rows by distance, `full` layers of leaves, `lush` tufts.
 */
export const GROWTH = Object.freeze(Object.fromEntries([
    ['low', 5200, 500, 4500, 0, 42, 420, 2600, 13, 1.7, 0.05, 0.5, 0], ['medium', 27000, 6500, 26000, 17, 120, 800, 4500, 28, 1.35, 0.028, 0.58, 0.46],
    ['high', 100000, 32000, 100000, 46, 230, 1300, 7000, 46, 1, 0.015, 0.92, 1], ['max', 170000, 60000, 170000, 70, 330, 1700, 9000, 60, 0.88, 0.012, 0.96, 1.5],
].map(([tier, cards, grass, wood, spray, clump, tree, row, lawn, k, step, full, lush]) => [tier, Object.freeze({ cards, grass, wood, spray, clump, tree, row, lawn, k, step, full, lush })])));
/**
 * Leaf by leaf (geo/sprigs.js), on the tiers that have the triangles for it: how far off (m) trees and what is lower are grown so, how many `trees`, `sprigs`, `tris` and `wood` (triangles) at most, and
 * from where on (m) leaves are fewer and larger: as many to a square metre of the picture; `plain`: they have fewer corners so many times nearer.
 */
export const FINE = Object.freeze({
    high: Object.freeze({ m: 44, trees: 24, low: 9, sprigs: 60000, tris: 1.0e6, wood: 150000, from: 12, plain: 2.2 }), max: Object.freeze({ m: 96, trees: 64, low: 18, sprigs: 190000, tris: 2.9e6, wood: 420000, from: 30, plain: 1.35 }),
});
/**
 * What a plant's sprigs are: their kind and length (m), the leaves' area by that of the crown's clumps, branchlets to a clump, how far they roll out of the level (half turns), how they hang (its twigs' ends too, or they turn up to the light), and
 * how its limbs rise. True sizes: a leaf is KINDS' share of the sprig.
 */
const F = (kind, m, dense, arms, tilt, hang, rise, fallen) => Object.freeze({ kind: KIND_ID[kind], m, dense, arms, tilt, hang, rise, fallen: KIND_ID[fallen] ?? -1, lift: hang > 0.3 ? 0.10 : -0.10 });
export const SPRIGS = Object.freeze(Object.fromEntries(Object.entries({
    broad: F('ovate', 0.42, 0.62, 19, 0.36, 0.12, 0.14, 'fallenOvate'), zelkova: F('small', 0.33, 0.50, 22, 0.30, 0.06, 0.26, 'fallenOvate'), cherry: F('cherry', 0.37, 0.50, 18, 0.28, 0.20, 0.12, 'fallenOvate'),
    maple: F('maple', 0.30, 0.55, 20, 0.14, 0.10, 0.12, 'fallenMaple'), ginkgo: F('fan', 0.35, 0.60, 15, 0.5, 0, 0.18, 'fallenFan'), birch: F('small', 0.27, 0.42, 16, 0.4, 0.75, 0.10, 'fallenOvate'),
    evergreen: F('laurel', 0.35, 0.66, 20, 0.5, 0.02, 0.14, ''), pine: F('needle', 0.27, 0.50, 14, 0.3, -0.45, 0.02, ''), shrub: F('laurel', 0.21, 0.70, 12, 0.5, -0.1, 0.1, ''),
    acacia: F('small', 0.21, 0.45, 18, 0.14, 0, 0.12, ''), eucalypt: F('lance', 0.40, 0.42, 16, 0.4, 0.6, 0.2, ''), olive: F('lance', 0.21, 0.50, 16, 0.5, -0.1, 0.12, ''), plane: F('plane', 0.52, 0.62, 17, 0.32, 0.12, 0.2, 'fallenPlane'),
    bamboo: F('lance', 0.55, 0, 0, 0.3, 0.3, 0, ''), palm: F('frond', 1, 0, 0, 0, 0, 0, ''), spruce: F('bough', 0.44, 0, 0, 0.12, 0.12, 0, ''), cypress: F('bough', 0.34, 0, 0, 0.5, -0.8, 0, ''),
}).map(([n, f]) => [ID[n], f])));
/** View sectors the cards are drawn by, and how far off (m) their shadows are thrown. */
export const VIEWS = 6;
const CAST_M = 130;

/** A stream of numbers 0…1 from one. */
function dice(seed) {
    let s = 1 + floor(seed * 2147483645);
    return () => (s = (s * 48271) % 2147483647) / 2147483647;
}
/** … that can be told to leave out the next k of them at no cost. */
function lotsOf(seed) {
    let a = floor(seed * 4294967295) | 0;
    const next = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    next.skip = (k) => { a = (a + Math.imul(k, 0x6d2b79f5)) | 0; };
    return next;
}
/** Smooth noise 0…1 over whole-number cells. */
function noise(x, y, k) {
    const i = floor(x), j = floor(y), u = smooth(0, 1, x - i), v = smooth(0, 1, y - j);
    return mix(mix(hash(i, j, k), hash(i + 1, j, k), u), mix(hash(i, j + 1, k), hash(i + 1, j + 1, k), u), v);
}

const LISTS = {
    tropic: 'evergreen6 broad2 palm2,evergreen6 palm2 broad2 shrub2,evergreen8 broad2 palm1,evergreen3 palm3 shrub3',
    warm: 'evergreen6 palm3 broad2,evergreen6 broad3 palm2 pine1 shrub2,evergreen5 pine3 broad3 palm1,evergreen3 palm3 broad1 shrub4',
    east: 'cherry5 zelkova4 ginkgo3 evergreen2,cherry4 zelkova3 evergreen3 maple2 pine2 ginkgo1 shrub2,evergreen4 cypress3 zelkova3 maple1 pine1,maple3 evergreen3 pine2 cherry1 shrub4',
    mild: 'plane3 zelkova1 evergreen4 palm1 broad2,evergreen4 broad3 pine2 cypress1 palm1 shrub2,evergreen5 pine4 broad1,evergreen4 broad3 cypress1 palm1 cherry1 shrub4',
    temperate: 'plane4 zelkova1 broad3 maple1,broad5 zelkova2 birch1 maple1 pine1 cherry1 shrub2,broad7 birch1 pine1 spruce1,broad3 maple2 birch1 cherry2 spruce1 shrub4',
    north: 'birch5 broad2,birch5 spruce2 broad1 pine1 shrub2,spruce5 birch4 pine2,birch4 maple2 spruce2 shrub4',
    arid: 'palm6 evergreen1 cypress1,palm5 evergreen2 shrub4,palm6 evergreen2 shrub4,palm3 evergreen1 shrub5',
    savanna: 'evergreen3 acacia4 palm2,acacia5 evergreen3 shrub2,acacia7 shrub4 evergreen1,acacia4 evergreen2 shrub4', bush: 'eucalypt5 evergreen3 palm2,eucalypt6 evergreen3 shrub2,eucalypt9 shrub3 acacia1,eucalypt2 evergreen3 shrub4',
    mountain: 'broad3 birch2 maple2,spruce3 broad2 birch1 pine1 shrub1,spruce8 pine2 birch1,spruce2 birch2 maple2 shrub4',
};
/**
 * What the climate lets grow: the tree line (m); per use of land, plant indices as often as they are common.
 * @param {number} lat
 * @param {number} lon
 * @param {number} elevM
 * @param {boolean} [dry] a desert (barren)
 * @returns {{zone:string, lineM:number, street:number[], park:number[], wood:number[], garden:number[], low:number[], fruit:number[]}}
 */
export function climateOf(lat, lon, elevM, dry = false) {
    const a = Math.abs(lat), lineM = clamp(4000 - max(0, a - 25) * 86, 0, 3900), box = (...b) => inBox(lat, lon, ...b);
    // The coldest month's mean (°C; colder in China than anywhere so far south): from some 10 on the trees keep their leaves.
    const coldest = 19 - 1.1 * (a - 24) - 0.0065 * elevM - (box(100, 125, 20, 40) ? 5 : 0);
    const zone = dry && a > 12 && a < 42 ? 'arid' : a > 57 ? 'north' : elevM > lineM * 0.52 ? 'mountain' : a < 23.8 ? 'tropic' : coldest > 10.8 ? 'warm' : box(100, 150, 23, 46) ? 'east'
        : box(-10, 44, 30, 44.5) || box(-126, -114, 30, 42) || box(-114, -109, 30, 35) || (lat < 0 && a > 27 && a < 38) ? 'mild' : 'temperate';
    const list = (s) => s.split(' ').flatMap((w) => Array(Number(w.match(/\d+/)[0])).fill(ID[w.match(/[a-z]+/)[0]]));
    const [street, park, wood, garden] = LISTS[box(8, 43, -26, 15) && !box(8, 30, -6, 8) && zone !== 'arid' ? 'savanna' : box(112, 154, -44, -11) && zone !== 'arid' ? 'bush' : zone].split(',').map(list);
    return { zone, lineM, street, park, wood, garden, low: list('shrub9 maple1'), fruit: list(zone === 'mild' || zone === 'arid' ? 'olive3 evergreen1' : zone === 'tropic' ? 'evergreen2 palm1' : 'cherry3 shrub1'), canes: box(92, 142, -9, 39) && zone !== 'north' && zone !== 'mountain' && zone !== 'arid' };
}

/** Is the land for miles around (hx, hy) bare and sandy, as the satellite sees it? */
export function barren(colour, hx = 0, hy = 0) {
    const c = [0, 0, 0];
    let bare = 0;
    for (let i = 0; i < 90; i++) { const r = 300 + 65 * i; colour(hx + sin(i * GOLD) * r, hy + cos(i * GOLD) * r, c); if (c[0] > c[2] * 1.22 && c[0] >= c[1] && c[0] + c[1] + c[2] > 210) bare++; }
    return bare > 60;
}

/** How bright (0…255) green ground is where trees begin, and where there surely are some: for a place that does not say. */
const DARK = Object.freeze([112, 60, 0]);
/** So far round home (m) it is asked, and how much of it may be town: what the first glimpse of a place knows too. */
const ASK_M = 560, ASK_EVERY = 16;
/**
 * How dark a wood is here. Everywhere trees are darker than the grass beside them, but a mountain's pasture is as dark as a wood in the plain: so the green about home is
 * parted in two by its brightness (Otsu), and only where the two are well apart, and houses do not stand between, is that worth more than DARK.
 * @param {(x:number, y:number) => number} look the brightness of a green spot (0…255), or NaN: not green, or street, house, water
 * @param {(x:number, y:number) => boolean} wood has the map a wood there? @param {(x:number, y:number) => number} town how built up it is, 0…1
 * @returns {number[]} [none are brighter than, all are darker than, how sure (0…1)]
 */
export function woodsOf(look, wood, town, hx = 0, hy = 0) {
    const bins = new Uint32Array(256), known = new Uint32Array(256);
    let n = 0, sum = 0, all = 0, built = 0, woods = 0;
    for (let y = -ASK_M; y <= ASK_M; y += ASK_EVERY) for (let x = -ASK_M; x <= ASK_M; x += ASK_EVERY) {
        if (x * x + y * y > ASK_M ** 2) continue;
        const v = floor(look(hx + x, hy + y));
        all++; built += town(hx + x, hy + y);
        if (!(v >= 0 && v < 256)) continue;
        bins[v]++; n++; sum += v;
        if (wood(hx + x, hy + y)) { known[v]++; woods++; }
    }
    if (n < 0.08 * all || built > 0.6 * all) return DARK.slice();
    let best = 0, cut = 0, a = 0, b = 0;
    for (let v = 0, w = 0, u = 0; v < 256; v++) {
        w += bins[v]; u += bins[v] * v;
        if (!w || w === n) continue;
        const d = u / w - (sum - u) / (n - w), k = d * d * w * (n - w);
        if (k > best) { best = k; a = u / w; b = (sum - u) / (n - w); cut = (a + b) / 2; }
    }
    // (The map's own woods brighter than that: it is the wood itself that has been cut in two.)
    let half = 0, mid = 0;
    while (woods > 60 && half < woods / 2) half += known[mid++];
    const sure = best && mid <= cut ? smooth(0.20, 0.32, (b - a) / cut) * smooth(0.6, 0.45, built / all) : 0, soft = 0.3 * (b - a);
    return [round(mix(DARK[0], cut + soft, sure)), round(mix(DARK[1], cut - soft, sure)), round(sure * 100) / 100];
}

const put = (a, o, x, y, z, w) => { a[o] = x; a[o + 1] = y; a[o + 2] = z; if (w !== undefined) a[o + 3] = w; };

/** Growing arrays of cards; the attributes are explained in CARD_VERT. `q`, `hue`: the next cards' place in the crown and colour. */
class Deck {
    constructor(cap) {
        Object.assign(this, { cap, n: 0, pos: new Float32Array(cap * 3), axis: new Int8Array(cap * 4), crown: new Int8Array(cap * 4), look: new Uint8Array(cap * 4), tint: new Uint8Array(cap * 4), q: [0, 0, 1], hue: [128, 128, 128] });
    }

    add(x, y, z, ax, ay, az, roll, cell, plant, rnd, size, flex, fall) {
        if (this.n >= this.cap) return;
        const i = this.n++, o = 4 * i, l = 127 / (hypot(ax, ay, az) || 1), [qx, qy, qz] = this.q, [r, g, b] = this.hue, b255 = (v) => clamp(v, 0, 255);
        put(this.pos, 3 * i, x, y, z);
        put(this.axis, o, ax * l, ay * l, az * l, clamp(roll, -1, 1) * 127);
        put(this.crown, o, qx * 127, qy * 127, qz * 127, clamp(flex, 0, 1) * 127);
        put(this.look, o, cell, plant, rnd * 255, b255(round((Math.log2(size) + 3) * 20)));
        put(this.tint, o, b255(r), b255(g), b255(b), fall * 255);
    }

    shade(x, y, z) { put(this.q, 0, x, y, z); }

    /** The cards by view sector (the last group: too near for one), nearest first: they hide what is behind them. `cast`: those whose shadows show, again. */
    sorted() {
        const n = this.n, B = 1024, key = new Uint16Array(n), count = new Uint32Array(B * (VIEWS + 1) + 1), casts = [];
        for (let i = 0; i < n; i++) {
            const x = this.pos[3 * i], y = this.pos[3 * i + 1], r = hypot(x, y), d = hypot(r, this.pos[3 * i + 2] - 1.7);
            const g = r < 12 ? VIEWS : floor(((Math.atan2(x, y) / TAU + 1) % 1) * VIEWS) % VIEWS;
            count[(key[i] = g * B + (min(B - 1, Math.log2(1 + d) * 78) | 0)) + 1]++;
            if (r < CAST_M && CELLS[this.look[4 * i]].casts) casts.push(i);
        }
        for (let b = 0; b < count.length - 1; b++) count[b + 1] += count[b];
        const groups = Array.from({ length: VIEWS + 1 }, (_, g) => [count[g * B], count[(g + 1) * B] - count[g * B]]);
        const src = [this.axis, this.crown, this.look, this.tint].map((a) => new Uint32Array(a.buffer));
        const take = (m, each) => {
            const pos = new Float32Array(m * 3), out = src.map(() => new Uint32Array(m));
            each((i, t) => { put(pos, 3 * t, this.pos[3 * i], this.pos[3 * i + 1], this.pos[3 * i + 2]); for (let a = 0; a < 4; a++) out[a][t] = src[a][i]; });
            return { n: m, pos, axis: new Int8Array(out[0].buffer), crown: new Int8Array(out[1].buffer), look: new Uint8Array(out[2].buffer), tint: new Uint8Array(out[3].buffer) };
        };
        const cards = take(n, (to) => { for (let i = 0; i < n; i++) to(i, count[key[i]]++); });
        return { cards: { ...cards, groups }, cast: take(casts.length, (to) => casts.forEach(to)) };
    }
}

/** Of a real crown's light a sixth comes through. With as many leaves as one sees from the street none would: so many of the sprigs throw their leaves' shadow. */
const LACE = 0.45;
/** No leaf is drawn more than so many times its size, however far off. */
const LARGEST = 2.6;
/** Sprigs (geo/sprigs.js), each with its kind and fineness. Of `look` the first number is how much larger than life its leaves are (1 … 5). */
export class Sprigs extends Deck {
    constructor(cap, from, plain = 1) { super(cap); Object.assign(this, { from, plain, kind: new Uint8Array(cap), over: 0 }); }

    /** `m`: how long; `rank` 0…1: the first to go where fewer and larger ones will do; `lod`: no finer than that. */
    set(kind, x, y, z, ax, ay, az, roll, plant, m, flex, rnd, fall, rank, lod = 0, from = this.from) {
        const d = hypot(x, y, z - 1.7), larger = clamp(d / from, 1, LARGEST);
        if (rank * larger * larger > 1) return;
        if (this.n >= this.cap) { this.over++; return; }
        this.kind[this.n] = kind * LODS + max(lodOf(kind, m, d, this.plain), lod);
        this.add(x, y, z, ax, ay, az, roll, min(255, round((larger - 1) * 51)), plant, rnd, m, flex, fall);
    }

    /** All of them by kind, fineness and view sector (the last one: round the viewer), nearest first; `runs`: kind, fineness, sector, from which one, how many. */
    laid() {
        const { n } = this, B = 64, G = B * (VIEWS + 1), key = new Uint32Array(n), count = new Uint32Array(KINDS.length * LODS * G + 1), runs = [];
        for (let i = 0; i < n; i++) {
            const x = this.pos[3 * i], y = this.pos[3 * i + 1], r = hypot(x, y), g = r < 7 ? VIEWS : floor(((Math.atan2(x, y) / TAU + 1) % 1) * VIEWS) % VIEWS;
            count[(key[i] = this.kind[i] * G + g * B + min(B - 1, Math.log2(1 + hypot(r, this.pos[3 * i + 2] - 1.7)) * 10 | 0)) + 1]++;
        }
        for (let b = 0; b < count.length - 1; b++) count[b + 1] += count[b];
        for (let k = 0; k < KINDS.length * LODS; k++) for (let g = 0; g <= VIEWS; g++) { const a = count[k * G + g * B], e = count[k * G + (g + 1) * B]; if (e > a) runs.push([floor(k / LODS), k % LODS, g, a, e - a]); }
        const pos = new Float32Array(n * 3), src = [this.axis, this.crown, this.look, this.tint].map((a) => new Uint32Array(a.buffer)), out = src.map(() => new Uint32Array(n));
        for (let i = 0; i < n; i++) { const t = count[key[i]]++; for (let q = 0; q < 3; q++) pos[3 * t + q] = this.pos[3 * i + q]; for (let a = 0; a < 4; a++) out[a][t] = src[a][i]; }
        const laid = { n, runs, pos, axis: new Int8Array(out[0].buffer), crown: new Int8Array(out[1].buffer), look: new Uint8Array(out[2].buffer), tint: new Uint8Array(out[3].buffer) };
        return { ...laid, cast: this.throwing(laid) };
    }

    /**
     * Those that throw shadows, again: a run for each kind of leaf, near and far (as coarse as a shadow is, nearer than the last fineness). In each come first the ones whose leaves do
     * (LACE); of bare twigs and of blossom all. `runs`: kind, far or not, from which one, how many, of them with leaves. The card need not look at the others, twice a frame.
     */
    throwing({ runs, pos, axis, crown, look, tint }) {
        const order = [], out = [];
        for (let i = 0; i < runs.length;) {
            const kind = runs[i][0], far = runs[i][1] === LODS - 1, some = [], rest = [];
            for (; i < runs.length && runs[i][0] === kind && (runs[i][1] === LODS - 1) === far; i++) for (let s = runs[i][3], end = s + runs[i][4]; s < end; s++) ((tint[4 * s + 3] * 7.3 + look[4 * s + 2] * 3.1) / 255 % 1 > LACE ? rest : some).push(s);
            if (KINDS[kind].sort !== SORT.leaf) continue;
            out.push([kind, far, order.length, some.length + rest.length, some.length]);
            for (const s of some) order.push(s);
            for (const s of rest) order.push(s);
        }
        const n = order.length, pick = (from, size) => { const a = new from.constructor(n * size); for (let i = 0; i < n; i++) for (let q = 0; q < size; q++) a[size * i + q] = from[size * order[i] + q]; return a; };
        return { n, runs: out, pos: pick(pos, 3), axis: pick(axis, 4), crown: pick(crown, 4), look: pick(look, 4), tint: pick(tint, 4) };
    }
}

/** How freely a plant's part sways, from its place (m from the foot): wood and leaves alike, so they stay together. */
const flexOf = (dx, dy, z) => min(1, 0.018 * max(z, 0) ** 1.5 + 0.05 * hypot(dx, dy));

/** One indexed mesh of trunks and branches: `normal` (w: plant), `bark` (sway, seed, round the stem, girth). */
export class Wood {
    constructor(tris) {
        Object.assign(this, { v: 0, i: 0, pos: new Float32Array(tris * 3), normal: new Int8Array(tris * 4), bark: new Uint8Array(tris * 4), index: new Uint32Array(tris * 3) });
    }

    /** The square in the paving a street's tree stands in: a kerb round earth, or an iron grate (`bark`: where on it, 0…1). */
    pit(t, ground, grate, off) {
        const [dx, dy] = t.pit, rim = grate ? 0.05 : 0.09;
        // (As wide as there is room before the gutter; with none it stands in the paving as it is.)
        const half = [0.8, 0.68, 0.56, 0.46].find((h) => ![-1, 0, 1].some((a) => [-1, 0, 1].some((b) => { const e = h + rim + 0.06; return off(t.x + dx * a * e - dy * b * e, t.y + dy * a * e + dx * b * e); })));
        if (!half || half < SPECIES[t.id].thick * t.h * 1.25) return;
        if (this.i + 60 > this.index.length || (this.v + 40) * 3 > this.pos.length) return;
        const at = (a, b) => [t.x + dx * a - dy * b, t.y + dy * a + dx * b], quad = (id, p, z, n) => {
            const base = this.v;
            p.forEach(([a, b], i) => {
                const [x, y] = at(a, b), v = this.v++;
                put(this.pos, 3 * v, x, y, ground(x, y) + (Array.isArray(z) ? z[i] : z));
                put(this.normal, 4 * v, 127 * (dx * n[0] - dy * n[1]), 127 * (dy * n[0] + dx * n[1]), 127 * n[2], id);
                put(this.bark, 4 * v, 0, 255 * (0.5 + a / half / 2.5), 255 * (0.5 + b / half / 2.5), 0);
            });
            for (const i of [0, 1, 2, 0, 2, 3]) this.index[this.i++] = base + i;
        }, up = [0, 0, 1], h = half, o = half + rim;
        quad(grate ? PIT.iron : PIT.earth, [[-h, -h], [h, -h], [h, h], [-h, h]], grate ? 0.022 : 0.026, up);
        for (const [c, s] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
            const q = (a, b) => [c * a - s * b, s * a + c * b], z = grate ? 0.028 : 0.055;
            quad(grate ? PIT.iron : PIT.stone, [q(h, -o), q(o, -o), q(o, o), q(h, o)], z, up);
            quad(grate ? PIT.iron : PIT.stone, [q(o, -o), q(o, -o), q(o, o), q(o, o)], [z, -0.05, -0.05, z], [c, s, 0]);
            if (!grate) quad(PIT.stone, [q(h, o), q(h, o), q(h, -o), q(h, -o)], [z, 0, 0, z], [-c, -s, 0]);
        }
    }

    /** A tapering tube through points (x, y, z, radius)…, `sides` round, about the plant's foot. `swell` (row, angle): so many times as thick there. */
    tube(t, pts, sides, seed, swell = null) {
        const n = pts.length / 4, base = this.v;
        if (this.i + n * sides * 6 > this.index.length || (base + n * sides) * 3 > this.pos.length) return;
        const upright = Math.abs(pts[4 * n - 2] - pts[2]) > 0.9 * hypot(pts[4 * n - 4] - pts[0], pts[4 * n - 3] - pts[1], pts[4 * n - 2] - pts[2]);
        for (let k = 0; k < n; k++) {
            const a = 4 * max(0, k - 1), b = 4 * min(n - 1, k + 1), [x, y, z, r] = pts.slice(4 * k, 4 * k + 4);
            let tx = pts[b] - pts[a], ty = pts[b + 1] - pts[a + 1], tz = pts[b + 2] - pts[a + 2];
            const l = hypot(tx, ty, tz) || 1;
            tx /= l; ty /= l; tz /= l;
            // Two directions across the branch, from a fixed reference so that it does not twist.
            const m = (upright ? hypot(ty, tz) : hypot(tx, ty)) || 1, ux = upright ? 0 : ty / m, uy = (upright ? tz : -tx) / m, uz = upright ? -ty / m : 0;
            const wx = ty * uz - tz * uy, wy = tz * ux - tx * uz, wz = tx * uy - ty * ux;
            for (let s = 0; s < sides; s++) {
                const c = cos(TAU * s / sides), q = sin(TAU * s / sides), nx = ux * c + wx * q, ny = uy * c + wy * q, nz = uz * c + wz * q, v = this.v++, a = TAU * s / sides, R = swell ? r * swell(k, a) : r;
                put(this.pos, 3 * v, t.x + x + nx * R, t.y + y + ny * R, t.z + z + nz * R);
                if (swell) {                                 // (its normal leans with what it swells by, round it and up it)
                    const g = r * (swell(k, a + 0.1) - swell(k, a - 0.1)) / 0.2 / R, o = 4 * max(0, k - 1), e = 4 * min(n - 1, k + 1), h = pts[e + 2] - pts[o + 2], up = h > 0.01 ? (pts[o + 3] * swell(max(0, k - 1), a) - pts[e + 3] * swell(min(n - 1, k + 1), a)) / h : 0, mx = nx - g * (wx * c - ux * q), my = ny - g * (wy * c - uy * q), l = hypot(mx, my, nz + up) || 1;
                    put(this.normal, 4 * v, 127 * mx / l, 127 * my / l, 127 * (nz + up) / l, t.id);
                } else put(this.normal, 4 * v, nx * 127, ny * 127, nz * 127, t.id);
                put(this.bark, 4 * v, 255 * flexOf(x, y, z), seed * 255, 255 * s / sides, min(r * 500, 255));
                if (!k) continue;
                const e = base + k * sides + (s + 1) % sides;
                for (const i of [v - sides, e - sides, v, e - sides, e, v]) this.index[this.i++] = i;
            }
        }
    }
}

/** What a pit is made of, in the plants' stead (WOOD_VERT). */
export const PIT = Object.freeze({ earth: 120, stone: 121, iron: 122 });

/** Crown radius (share) at height share t of the crown, widest at w. */
const bulge = (t, w) => Math.sqrt(max(0, 1 - (t < w ? 0.86 * ((w - t) / w) ** 2 : ((t - w) / (1 - w)) ** 2)));

/** A curved branch from a to b (x, y, z), rising first; `r` thick at its start, `end` of that at its end. */
function branch(a, b, r, end, steps, lift, rnd) {
    const out = [], len = hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    for (let k = 0; k <= steps; k++) {
        const t = k / steps, s = 1 - t;
        for (let i = 0; i < 3; i++) out.push(s * s * a[i] + 2 * s * t * (mix(a[i], b[i], 0.42) + (i > 1 ? lift * len : 0)) + t * t * b[i] + (k && s ? (rnd() - 0.5) * 0.05 * len : 0));
        out.push(r * mix(1, end, t ** 0.8));
    }
    return out;
}
/**
 * Clump i of a tree's crown by dice of its own (`rnd`, thrown on by whoever draws it), so that how many leaves another one got moves it nowhere: how far up the crown, on
 * which side, how wide and high, how far from the trunk and above the foot its middle is. `turn`: the tree's own, 0…1; `fat`: fewer clumps are wider ones.
 */
function clumpOf({ id, h, r, seed }, i, turn, fat = 1) {
    const S = SPECIES[id], z0 = h * S.stem, rnd = dice(hash(seed * 1e6, i, 200)), s = clamp((i + 0.5 + (rnd() - 0.5) * 0.6) / S.n, 0.04, 0.94), az = i * GOLD + turn * 6 + 0.7 * rnd(), c = r * S.c * (0.74 + 0.5 * rnd()) * fat * (1 - 0.25 * s), cz = c * S.flat;
    const out = max(0, bulge(s, S.wide) * r - c * 0.72) * (i % 5 === 4 ? 0.35 : 0.82 + 0.3 * rnd()), bz = max(min(z0 + s * (h - z0), h - cz * 0.7), id === ID.shrub ? c * 0.35 : z0 + cz * 0.3);
    return { rnd, az, c, cz, out, bz };
}
/** Clump i of those between them. */
function inner(t, i, turn) { const S = SPECIES[t.id], q = clumpOf({ ...t, seed: t.seed + 1.7 }, (i * 1.618 + 0.22 * S.n) % (S.n * 0.96), turn + 0.31, 0.86); return { ...q, out: q.out * 0.74, bz: max(q.bz, t.h * S.stem + 0.4) }; }
/** How high its limbs leave the trunk. */
const forkOf = ({ id, h }) => h * (STRAIGHT.has(id) ? 0.88 : id === ID.shrub ? 0.2 : 0.42);

/**
 * What of a tree a person would have in the face (lower than HEAD over the ground): x, y, radius of each, his own width counted in. Its trunk; a spruce's boughs, which
 * reach the ground; and of the small ones of gardens and streets the clumps, limbs and fronds that hang low.
 */
function inTheWay(t, ground, out) {
    const { x, y, z: foot0, id, h, r } = t, S = SPECIES[id], BODY = 0.25, at = (az, d, m) => { out.push(x + sin(az) * d, y + cos(az) * d, m); };
    if (!S.stem) { out.push(x, y, r + 0.35); return; }
    out.push(x, y, (S.stem < 0.1 ? r * clamp(1.1 - 1.7 / h, 0.3, 1) : S.thick * h) + 0.55);
    if (id === ID.palm) { const top = h * 0.93, len = max(2.1, h * 0.3); if (top - 0.68 * len < HEAD) out.push(x, y, 0.75 * len + BODY); }
    // (On a slope the crown is nearer to the ground on one side.)
    const rise = Math.abs(ground(x + r, y) - ground(x - r, y)) / 2 + Math.abs(ground(x, y + r) - ground(x, y - r)) / 2;
    if (!S.n || h * S.stem - 0.4 * r > HEAD + rise) return;
    const rnd = dice(t.seed), fork = forkOf(t);
    rnd(); rnd();                                            // (its tone and warmth: grow)
    const turn = rnd();
    for (let i = 0; i < S.n; i++) {
        const { az, c, cz, out: far, bz } = clumpOf(t, i, turn), head = HEAD + (rise > 0.1 ? ground(x + sin(az) * far, y + cos(az) * far) - foot0 : 0), z = min(head, bz), q = (z - bz) / (cz + 0.1);
        if (q > -1) at(az, far, (c + 0.1) * Math.sqrt(1 - q * q) + BODY);
        const foot = clamp(min(bz - far * 0.55, fork * 0.72), h * S.stem * 0.8, fork), low = foot < head ? far * min(1, (head - foot) / max(bz - foot, 0.01)) : 0;
        if (far > 0.4 && low > 0.3) at(az, low / 2, low / 2 + BODY);
    }
}
const HEAD = 2.1;
/** A sprig of a hedge to so much of its skin (m²). */
const HEDGE_PER = 0.0030;
/** Card size (m) by distance, of sprays and of clumps. */
const sprayM = (d) => clamp(0.56 + d * 0.013, 0.56, 1.3), clumpM = (d) => clamp(1.15 + d * 0.0075, 1.2, 3.4);

/**
 * Grows a tree or shrub. t: {x, y, z (its foot), id, h, r, seed, d}; detail 3 single leaves · 2 clumps · 1 one card.
 */
function grow(t, detail, k, full, deck, wood) {
    const S = SPECIES[t.id], rnd = dice(t.seed), { h, r, id, d } = t, off = (v) => (rnd() - 0.5) * v, tone = 128 + off(40), warm = off(22), seed = rnd();
    let lump = 0;
    const tint = (v) => { const l = tone + lump + off(v); put(deck.hue, 0, l + warm + lump * 0.5, l, l - warm * 0.6 - lump * 0.4); };
    if (detail === 1) {
        tint(0);
        deck.shade(0, 0, 0.5);
        deck.add(t.x, t.y, t.z - 0.03 * h, off(0.1), off(0.1), 1, 0, S.tree, id, seed, h * 1.04, 0.3, rnd());
        return;
    }
    const near = detail === 3, fine = near ? (d < 26 ? 3 : 2) : d < 90 ? 1 : 0, girth = S.thick * h * (0.85 + 0.3 * rnd()), leanX = off(0.1) * h, leanY = off(0.1) * h;
    const trunkAt = (z) => { const s = z / h; return [leanX * s * s + sin(s * 5 + seed * 9) * 0.012 * h, leanY * s * s + cos(s * 4 + seed * 7) * 0.012 * h]; };
    const trunk = (top, end) => {
        const pts = [], n = [1, 3, 6, 10][fine];
        for (let q = 0; q <= n; q++) {
            const s = q / n, z = mix(-0.35, top * h, s ** 1.25);
            pts.push(...trunkAt(max(z, 0)), z, girth * mix(1, end, s ** 0.75) * (1 + 0.35 * Math.exp(-max(z, 0) / (girth * 1.3))));
        }
        wood.tube(t, pts, [3, 4, 6, 9][fine], seed);
    };
    const leaf = (x, y, z, ax, ay, az, roll, size, cell = near ? S.spray : S.clump) => { tint(16); deck.add(t.x + x, t.y + y, t.z + z, ax, ay, az, roll, cell, id, rnd(), size, flexOf(x, y, z), rnd()); };

    if (id === ID.spruce || id === ID.cypress) {
        const cone = id === ID.spruce, step = k * (near ? clamp(0.34 + d * 0.012, 0.34, 0.9) : clamp(1.1 + d * 0.006, 1.1, 2.6));
        trunk(0.97, 0.05);
        for (let z = h * S.stem, q = 0; z < h * 0.985; q++) {
            const s = (z / h - S.stem) / (1 - S.stem), R = cone ? r * (1 - s) ** 0.85 * (0.86 + 0.22 * sin(q * 2.3 + seed * 9)) + 0.18 : r * bulge(s, 0.22) + 0.1;
            const size = near ? (cone ? R * 1.12 : clamp(0.62 + d * 0.012, 0.62, 1.2) * k) : max(R, step) * 1.25, m = max(3, round(near ? (cone ? 6 : TAU * R / (size * 0.40)) : TAU * R / (size * 0.62))), [tx, ty] = trunkAt(z);
            const out = near && cone ? 0 : R * 0.5, side = near && cone ? 1 : 0.5;
            for (let a = 0; a < m; a++) {
                const az = TAU * (a + 0.7 * rnd()) / m + q * 2.4, ux = sin(az), uy = cos(az);
                deck.shade(ux * 0.85, uy * 0.85, 0.1 + 0.5 * s);
                leaf(tx + ux * out, ty + uy * out, z + off(step), ux * side, uy * side, near || !cone ? 0.45 * s - S.hang + 0.2 * rnd() : -0.7, off(near ? 0.8 : 0.2), size * (cone && near ? 0.62 + 0.56 * rnd() : 0.85 + 0.3 * rnd()));
            }
            z += step * (cone ? 1.15 - 0.45 * s : 1);
        }
        return;
    }
    if (id === ID.palm) {
        const [tx, ty] = trunkAt(h * 0.93), n = near ? 26 : 15;
        trunk(0.93, 0.62);
        for (let a = 0; a < n; a++) {
            const az = a * GOLD + rnd() * 0.4, rise = mix(1.25, -0.75, (a / n) ** 0.8), c = cos(rise), ux = sin(az) * c, uy = cos(az) * c, len = max(2.1, h * 0.3) * (0.85 + 0.3 * rnd());
            deck.shade(ux * 0.8, uy * 0.8, 0.3 + 0.4 * sin(rise));
            for (const roll of [0.5, near && a % 2 ? 0.27 : 0.73]) leaf(tx, ty, h * 0.93, ux, uy, sin(rise), roll, len);
        }
        return;
    }

    if (id === ID.bamboo) {
        const n = near ? 11 : 7, size = k * (near ? 1.1 * sprayM(d) : 0.95 * clumpM(d));
        for (let a = 0; a < n; a++) {
            const az = a * GOLD + seed * 6, out = r * (0.18 + 0.55 * ((a * 0.618) % 1)), ux = sin(az), uy = cos(az), H = h * (0.78 + 0.24 * rnd()), lean = 0.10 * H * (0.6 + rnd()), at = (s) => [ux * (out + lean * s ** 2.4), uy * (out + lean * s ** 2.4), H * s * (1 - 0.05 * s ** 3)];
            if (fine) wood.tube(t, [0, 0.35, 0.7, 1].flatMap((s) => [...at(s).map((v, i) => (i > 1 && !s ? -0.2 : v)), 0.045 * (1 - 0.75 * s)]), fine > 1 ? 5 : 3, 0.3 + 0.5 * rnd());
            for (let q = 0, m = near ? 15 : 6; q < m; q++) {
                const s = 0.30 + 0.70 * (q + rnd()) / m, [x, y, z] = at(s), b = TAU * rnd();
                deck.shade(ux * 0.45 + sin(b) * 0.35, uy * 0.45 + cos(b) * 0.35, -0.15 + 0.85 * s);
                leaf(x, y, z, sin(b), cos(b), 0.15 - 0.5 * rnd(), off(0.6), size * (0.8 + 0.4 * rnd()));
            }
        }
        return;
    }

    // Clumps of leaves on limbs, laid out round the crown's outline.
    const shrub = id === ID.shrub, z0 = h * S.stem, Rz = (h - z0) / 2, fork = forkOf(t), [fx, fy] = trunkAt(min(fork, h * 0.8)), n = S.n;
    if (!shrub) trunk(STRAIGHT.has(id) ? 0.92 : 0.8, 0.07);
    // The leaves keep their size: a larger spray is one of smaller leaves.
    const size0 = k * (near ? sprayM(d) : clumpM(d)) * (shrub ? 0.62 : 1), cell = near && size0 > 0.76 && (S.spray === C.leaves || S.spray === C.glossy) ? C.small : undefined;
    for (let i = 0; i < n; i++) {
        if (!near && i % 4 === 3) continue;                  // (three of four will do, and those are where they were)
        const { rnd, az, c, cz, out, bz } = clumpOf(t, i, seed, near ? 1 : 1.12), off = (v) => (rnd() - 0.5) * v, [ax, ay] = trunkAt(min(bz, h * 0.9)), bx = ax + sin(az) * out, by = ay + cos(az) * out;
        lump = (rnd() - 0.45) * 30;
        // Its limb leaves the trunk lower than the clump is, and forks inside it.
        if (fine && out > 0.4) {
            const za = clamp(min(bz - hypot(bx - fx, by - fy) * 0.55, fork * (0.72 + 0.28 * rnd())), z0 * 0.8, fork), r0 = max(0.02, min(girth * 0.62, 0.035 * c + girth * 0.28));
            const pts = branch([...trunkAt(za), za], [bx, by, bz - 0.1 * c], r0, 0.28, [0, 2, 3, 6][fine], id === ID.pine ? -0.02 : 0.1, rnd);
            wood.tube(t, pts, [0, 3, 4, 5][fine], seed);
            for (let q = 0; q < [0, 0, 2, 4][fine]; q++) {
                const o = 4 * (fine === 3 ? 2 + q : 1), a = TAU * rnd();
                wood.tube(t, branch(pts.slice(o, o + 3), [bx + sin(a) * c * 0.8, by + cos(a) * c * 0.8, bz + (0.2 + 0.7 * rnd()) * cz * 0.7], pts[o + 3] * 0.55, 0.2, fine, 0.08, rnd), 3, seed);
            }
        }
        const m = max(near ? 6 : 2, round(8 * Math.PI * c * c * (0.35 + 0.65 * S.flat) * full * (near ? 1 : 0.76) / (size0 * size0))), j = near ? 0.85 : 0.9, way = near && !shrub ? 0.42 : 0;
        for (let q = 0; q < m; q++) {
            const dz = 1 - 2 * (q + rnd()) / m, a = q * GOLD + 6 * rnd(), f = Math.sqrt(max(0, 1 - dz * dz)), dx = sin(a) * f, dy = cos(a) * f;
            // Few leaves underneath and toward the trunk, where no light comes.
            const ix = (bx + dx * c - fx) / r, iy = (by + dy * c - fy) / r, iz = (bz + dz * cz - z0 - Rz) / Rz, deep = hypot(ix, iy, iz);
            if ((dz < -0.45 && rnd() < 0.6) || (deep < 0.5 && rnd() < 0.55)) continue;
            const size = size0 * (0.8 + 0.45 * rnd()), at = near ? clamp(1 - size * 0.55 / c, 0.25, 0.8) * (0.8 + 0.3 * rnd()) : 0.5 + 0.28 * rnd();
            const qx = ix * 0.55 + dx * 0.6, qy = iy * 0.55 + dy * 0.6, qz = iz * 0.5 + dz * 0.6 + 0.12, ex = clamp(0.3 + 0.62 * deep, 0.3, 0.98) / (hypot(qx, qy, qz) || 1);
            deck.shade(qx * ex, qy * ex, qz * ex);
            // Twigs grow on the way their branch does, outward, more than round the clump.
            leaf(bx + dx * c * at, by + dy * c * at, bz + dz * cz * at, dx + way * (bx - fx) / r + off(j), dy + way * (by - fy) / r + off(j), dz * 0.8 + 0.3 * way + off(j) - S.hang * 1.6, off(near ? 0.75 : 0.35), size, cell);
        }
    }
}

/** A bent way from a to b (x, y, z), rising first: the point at t. */
function arc(a, b, lift) {
    const l = lift * hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), m = [mix(a[0], b[0], 0.42), mix(a[1], b[1], 0.42), mix(a[2], b[2], 0.42) + l];
    return (t) => { const s = 1 - t, p = s * s, q = 2 * s * t, u = t * t; return [p * a[0] + q * m[0] + u * b[0], p * a[1] + q * m[1] + u * b[1], p * a[2] + q * m[2] + u * b[2]]; };
}
/** … as a tube's points, `r` thick at its start and `end` of that at its end, a little crooked (`lot`: a number to deal that by, or how finely it is drawn would shift every lot after it). */
function along(at, from, to, steps, r, end, crook, lot) {
    const out = [], rnd = lotsOf(lot);
    for (let k = 0; k <= steps; k++) { const t = k / steps, p = at(mix(from, to, t)), c = k && k < steps ? crook : 0; out.push(p[0] + (rnd() - 0.5) * c, p[1] + (rnd() - 0.5) * c, p[2] + (rnd() - 0.5) * c, r * mix(1, end, t ** 0.85)); }
    return out;
}
/** Every second point of a tube's, for one far enough off. */
const halved = (pts) => pts.filter((_, i) => (i >> 2) % 2 === 0 || i >= pts.length - 4);
/** Roughly how many triangles of leaves a tree is grown with at the distance d. */
export function leafCost(t, from, plain = 1) {
    const S = SPECIES[t.id], f = SPRIGS[t.id], d = max(2, hypot(t.d, t.h * 0.5) - t.r * 0.5), mesh = sprigMesh(f.kind, lodOf(f.kind, f.m, d, plain)), tris = mesh.index.length / 3, less = clamp((from / d) ** 2, LARGEST ** -2, 1);
    const n = S.n ? S.n * 4 * Math.PI * (t.r * S.c * 0.95) ** 2 * (0.35 + 0.65 * S.flat) * f.dense / (mesh.area * f.m * f.m) : t.id === ID.palm ? 38 / less : t.id === ID.bamboo ? 11 * 180 : t.h * t.r * 60;
    return (S.n ? 1.08 : 0.8) * n * less * tris;
}
/**
 * Grows a tree or shrub leaf by leaf: the crown it has from afar (clumpOf), but on limbs that fork off a few main ones, with branchlets in every clump that carry sprigs in layers. All of it
 * is dealt the same way whatever the distance; that only says how much is drawn.
 */
export function growFine(t, sprigs, wood) {
    const S = SPECIES[t.id], f = SPRIGS[t.id], rnd = dice(t.seed), { h, r, id, d } = t, off = (v) => (rnd() - 0.5) * v, tone = 128 + off(34), warm = off(18), seed = rnd(), girth = S.thick * h * (0.85 + 0.3 * rnd()), leanX = off(0.1) * h, leanY = off(0.1) * h;
    const fine = d < 11 ? 3 : d < 24 ? 2 : 1, z0 = h * S.stem, Rz = (h - z0) / 2, fork = forkOf(t);
    const trunkAt = (z) => { const s = z / h; return [leanX * s * s + sin(s * 5 + seed * 9) * 0.012 * h, leanY * s * s + cos(s * 4 + seed * 7) * 0.012 * h]; };
    let lump = 0;
    const [fx, fy] = trunkAt(min(fork, h * 0.8)), least = clamp(hypot(max(0, d - r * 1.3), max(0, z0 - 2)) / sprigs.from, 1, LARGEST) ** 2;      // (of so many sprigs one is drawn at least)
    /** A sprig at (x, y, z) about the foot, growing along (ax, ay, az): how far out in the crown it is shades it. */
    const sprig = (kind, m, x, y, z, ax, ay, az, roll, lots, deep = 0, rank = lots()) => {
        const ix = (x - fx) / r, iy = (y - fy) / r, iz = (z - z0 - Rz) / Rz, o = hypot(ix, iy, iz), qx = ix * 0.75 + ax * 0.2, qy = iy * 0.75 + ay * 0.2, qz = iz * 0.62 + 0.18, ex = clamp(0.24 + 0.66 * o * (1 - deep), 0.2, 0.98) / (hypot(qx, qy, qz) || 1), v = lots(), l = tone + lump + (v - 0.5) * 22;
        sprigs.shade(qx * ex, qy * ex, qz * ex);
        put(sprigs.hue, 0, l + warm + lump * 0.4, l, l - warm * 0.6 - lump * 0.3);
        sprigs.set(kind, t.x + x, t.y + y, t.z + z, ax, ay, az, roll, id, m, flexOf(x, y, z), lots(), lots(), rank, 0, kind === KIND_ID.frond ? Infinity : sprigs.from);      // (a palm keeps all its fronds, as they are)
    };
    const trunk = (top, end, bend = 1) => {
        const pts = [], rows = fine > 2 ? 22 : fine > 1 ? 14 : 8, foot = 0.35;
        for (let q = 0; q <= rows; q++) {
            const s = q / rows, z = mix(-foot, top * h, s ** 1.5), up = max(z, 0) / (top * h);
            pts.push(...trunkAt(max(z, 0)), z, girth * mix(1, end, up ** bend));
        }
        // Its foot spreads into the roots; higher up it is not quite round.
        const zs = pts.filter((_, i) => i % 4 === 2), roots = 4 + floor(seed * 3);
        wood.tube(t, pts, fine > 2 ? 26 : fine > 1 ? 14 : 8, seed, (k, a) => { const z = zs[k], e = Math.exp(-max(z, 0) / (girth * 1.15)); return 1 + e * (0.34 + 0.34 * cos(a * roots + seed * 20) + 0.10 * cos(a * 2 + seed * 7)) + 0.045 * cos(a * 3 + seed * 11 + z * 0.8) + 0.03 * cos(a * 5 - z * 1.3); });
    };
    /** Leaves along a branchlet `at` of the length l, from the share `s0` of it on: sprigs to both sides by turns, nearly level, one at its end. */
    const leafy = (at, l, s0, lots, many, deep = 0) => {
        for (let q = 0; q < many; q++) {
            const rank = lots();
            if (rank * least > 1) { lots.skip(9); continue; }
            const o = lots(), s = q === many - 1 ? 1 : s0 + (1 - s0) * (q + 0.6 * o) / many, p = at(s), e = at(min(1, s + 0.06)), b = at(max(0, s - 0.06)), side = q === many - 1 ? 0 : q % 2 ? 1 : -1;
            let tx = e[0] - b[0], ty = e[1] - b[1], tz = e[2] - b[2];
            const m = hypot(tx, ty, tz) || 1, flat = hypot(tx, ty) || 1e-3, open = side * (1.05 - 0.45 * s) * (0.8 + 0.4 * lots()), lx = ty / flat, ly = -tx / flat;
            tx /= m; ty /= m; tz /= m;
            const c = cos(open), w = sin(open), ax = tx * c + lx * w, ay = ty * c + ly * w, az = tz * c - f.hang * (0.6 + 0.8 * lots()) + 0.12 * (lots() - 0.3), a = hypot(ax, ay, az) || 1;
            sprig(f.kind, f.m * (0.78 + 0.44 * lots()), p[0], p[1], p[2], ax / a, ay / a, az / a, (lots() - 0.5) * 2 * f.tilt, lots, deep * (1 - s), rank);
        }
    };

    if (id === ID.palm) {
        const [tx, ty] = trunkAt(h * 0.93), n = 30;
        trunk(0.93, 0.62);
        for (let a = 0; a < n; a++) {
            const lots = lotsOf(hash(t.seed * 1e6, a, 300)), az = a * GOLD + lots() * 0.4, rise = mix(1.35, -0.55, (a / n) ** 0.85), c = cos(rise), len = max(2.1, h * 0.3) * (0.85 + 0.3 * lots());
            sprig(f.kind, len, tx, ty, h * 0.93, sin(az) * c, cos(az) * c, sin(rise), (lots() - 0.5) * 0.2, lots, 0, 0);
        }
        return;
    }
    if (id === ID.bamboo) {
        for (let a = 0; a < 11; a++) {
            const lots = lotsOf(hash(t.seed * 1e6, a, 301)), az = a * GOLD + seed * 6, out = r * (0.18 + 0.55 * ((a * 0.618) % 1)), ux = sin(az), uy = cos(az), H = h * (0.78 + 0.24 * lots()), lean = 0.10 * H * (0.6 + lots()), at = (s) => [ux * (out + lean * s ** 2.4), uy * (out + lean * s ** 2.4), H * s * (1 - 0.05 * s ** 3)], thick = 0.3 + 0.5 * lots();
            wood.tube(t, [0, 0.35, 0.7, 1].flatMap((s) => [...at(s).map((v, i) => (i > 1 && !s ? -0.2 : v)), 0.045 * (1 - 0.75 * s)]), fine > 1 ? 7 : 4, thick);
            for (let q = 0; q < 30; q++) {
                const s = 0.28 + 0.72 * (q + lots()) / 30, [x, y, z] = at(s), b = TAU * lots(), e = 0.35 + 0.5 * lots();
                for (let i = 0; i < 6; i++) { const w = b + 1.1 * i + 0.5 * lots(), o = 0.12 + 0.35 * (i > 0) * lots(); sprig(f.kind, f.m * (0.8 + 0.5 * lots()), x + sin(b) * o, y + cos(b) * o, z + 0.06 * i, sin(w) * e, cos(w) * e, 0.35 - 0.7 * lots(), (lots() - 0.5) * 0.6, lots); }
            }
        }
        return;
    }
    if (id === ID.spruce || id === ID.cypress) {
        const cone = id === ID.spruce;
        trunk(0.97, 0.05);
        for (let z = h * S.stem, q = 0; z < h * 0.985; q++) {
            const lots = lotsOf(hash(t.seed * 1e6, q, 302)), s = (z / h - S.stem) / (1 - S.stem), R = cone ? r * (1 - s) ** 0.85 * (0.86 + 0.22 * sin(q * 2.3 + seed * 9)) + 0.18 : r * bulge(s, 0.22) + 0.1, [tx, ty] = trunkAt(z), m = cone ? 7 : max(5, round(R * 11));
            for (let a = 0; a < m; a++) {
                const az = TAU * (a + 0.7 * lots()) / m + q * 2.4, ux = sin(az), uy = cos(az), l = R * (0.8 + 0.35 * lots()), zz = z + (lots() - 0.5) * 0.4;
                if (!cone) { sprig(f.kind, f.m * (0.8 + 0.5 * lots()), tx + ux * l * 0.72, ty + uy * l * 0.72, zz, ux * 0.5, uy * 0.5, 0.85, (lots() - 0.5) * f.tilt * 2, lots); if (a % 2) sprig(f.kind, f.m, tx + ux * l * 0.4, ty + uy * l * 0.4, zz, ux * 0.6, uy * 0.6, 0.7, (lots() - 0.5), lots, 0.6); continue; }
                const at = arc([tx, ty, zz], [tx + ux * l, ty + uy * l, zz - l * (0.34 - 0.3 * s)], 0.10);
                if (fine > 1 && l > 0.5) wood.tube(t, along(at, 0, 0.92, 2, 0.012 + 0.010 * l, 0.3, 0, 0), 3, seed);
                leafy(at, l, 0.12, lots, max(2, round(l / 0.17)));
            }
            z += cone ? 0.46 * (1.15 - 0.45 * s) : 0.24;
        }
        return;
    }

    // (Between the clumps one sees from afar smaller ones, farther in: no crown is a handful of balls.)
    // Main limbs, by the side their clumps are on; the trunk itself goes on into the clumps at the top.
    const shrub = id === ID.shrub, straight = STRAIGHT.has(id), M = straight || shrub ? 0 : 4 + floor(seed * 7) % 3, clumps = Array.from({ length: S.n + round(S.n * (id === ID.pine ? 0 : 0.6)) }, (_, i) => { const more = i >= S.n, q = more ? inner(t, i - S.n, seed) : clumpOf(t, i, seed), [ax, ay] = trunkAt(min(q.bz, h * 0.9)); return { ...q, i, x: ax + sin(q.az) * q.out, y: ay + cos(q.az) * q.out }; });
    const [top, end1, bend] = straight ? [0.92, 0.08, 0.9] : [0.84, 0.10, 0.62], stemR = (z) => girth * mix(1, end1, clamp(z / (top * h), 0, 1) ** bend);      // (no limb is thicker than the trunk it grows from)
    if (!shrub) trunk(top, end1, bend);
    const limbs = Array.from({ length: M }, () => []);
    for (const c of clumps) if (M && c.out > 0.30 * r) limbs[floor((((c.az - seed * 6) / TAU) % 1 + 1) % 1 * M) % M].push(c);
    for (const [k, own] of limbs.entries()) {
        if (!own.length) continue;
        const lots = lotsOf(hash(t.seed * 1e6, k, 303)), end = own.reduce((a, b) => (b.bz + b.out * 0.3 > a.bz + a.out * 0.3 ? b : a)), za = clamp(min(fork * (0.70 + 0.36 * lots()), end.bz - 0.3 * end.out), z0 * 0.8, fork * 1.06), r0 = min(girth * (0.50 + 0.14 * lots()) * Math.sqrt(own.length / 3.4), 0.85 * stemR(za)), at = arc([...trunkAt(za), za], [end.x, end.y, end.bz - 0.1 * end.cz], f.rise), pts = along(at, 0, 1, 10, r0, 0.20, 0.035 * end.out, lots());
        wood.tube(t, fine > 2 ? pts : halved(pts), [0, 5, 7, 11][fine], seed);
        end.limb = { at: (s) => at(0.55 + 0.45 * s), r: r0 * 0.4 };
        for (const c of own) {
            if (c === end) continue;
            const u = clamp((c.bz - 0.45 * c.out - za) / max(end.bz - za, 0.5), 0.16, 0.80), a = at(u), to = arc(a, [c.x, c.y, c.bz - 0.1 * c.cz], f.rise * 0.7), rr = min(r0 * mix(1, 0.2, u ** 0.85) * 0.72, girth * 0.36), l = hypot(c.x - a[0], c.y - a[1], c.bz - a[2]);
            if (l > 0.4) wood.tube(t, along(to, 0, 1, fine > 1 ? 5 : 3, rr, 0.28, 0.05 * l, c.i / 97), [0, 4, 5, 7][fine], seed);
            c.limb = { at: (s) => to(0.35 + 0.65 * s), r: rr * 0.5 };
        }
    }
    for (const c of clumps) {
        const lots = lotsOf(hash(t.seed * 1e6, c.i, 304)), area = 4 * Math.PI * c.c * c.c * (0.35 + 0.65 * S.flat) * f.dense * (0.8 + 0.4 * lots());
        lump = (lots() - 0.45) * 26;
        if (!c.limb) {
            const za = shrub ? 0.05 : clamp(min(c.bz - c.out * (straight ? 0.45 : 0.55), fork * (0.72 + 0.28 * lots())), z0 * 0.8, straight ? h * 0.86 : fork * 1.2), a = shrub ? [0.12 * sin(c.az), 0.12 * cos(c.az), -0.05] : [...trunkAt(za), za], to = arc(a, [c.x, c.y, c.bz - 0.1 * c.cz], f.rise), rr = max(0.012, min(girth * 0.5, 0.022 * c.c + girth * 0.16, shrub ? 1 : 0.85 * stemR(za)));
            if (hypot(c.x - a[0], c.y - a[1], c.bz - a[2]) > 0.3) wood.tube(t, along(to, 0, 1, fine > 1 ? 6 : 3, rr, 0.26, 0.05 * c.c, c.i / 97), [0, 4, 5, 7][fine], seed);
            c.limb = { at: (s) => to(0.35 + 0.65 * s), r: rr * 0.5 };
        }
        // Branchlets from the limb out to the clump's skin, over which they are spread; few underneath. What lies in the crown's own dark is bare.
        const arms = f.arms, one = sprigMesh(f.kind, 0).area * f.m * f.m * 1.05, many = max(3, round(area / one / arms));
        for (let q = 0; q < arms; q++) {
            const dz = 0.98 - 1.5 * (q + 0.8 * lots()) / arms, a = q * GOLD + 6 * c.az + 0.8 * lots(), e = Math.sqrt(max(0, 1 - dz * dz)), out = 0.62 + 0.40 * lots(), dx = sin(a) * e, dy = cos(a) * e, start = c.limb.at(clamp(0.1 + 0.85 * lots(), 0, 0.96)), tip = [c.x + dx * c.c * out, c.y + dy * c.c * out, max(c.bz + dz * c.cz * out, shrub ? 0.06 : 0.9)], at = arc(start, tip, f.lift), l = hypot(tip[0] - start[0], tip[1] - start[1], tip[2] - start[2]);
            const o = hypot((tip[0] - fx) / r, (tip[1] - fy) / r, (tip[2] - z0 - Rz) / Rz), dim = o < 0.45;
            if (l > 0.15 && d < 50) wood.tube(t, along(at, 0, 0.96, fine > 2 ? 4 : 2, clamp(c.limb.r * 0.7, 0.007, 0.004 + 0.011 * l), 0.35, 0.035 * l, q / arms), fine > 2 ? 5 : 3, seed);
            leafy(at, l, 0.22, lots, dim ? ceil(many * 0.4) : many, 0.35);
        }
    }
}

/** Ways one walks on: a tree may stand in their paving. */
const WALK = new Set(['path', 'pedestrian']);
const STREET = { trunk: 0.5, primary: 0.85, secondary: 0.85, tertiary: 0.7, minor: 0.22, pedestrian: 0.4 };
/** At most one tree to a cell of this pitch (m); the plans near (1 m fine) and far. */
const PITCH = 6, NEAR_N = 768, FAR_N = 1024, FAR_CELL = 5;
/** How far off (m) a house may be for shrubs to stand along its walls, and for palms, four times as high. */
const SHRUBS_M = 90, PALMS_M = 330;

/**
 * Plants a site.
 * @param {{map:object, elev:(e:number, n:number) => number, z0:number, home:{lat:number, lon:number, z:number, dry:boolean}, tier:string, w:object,
 *   colour:(e:number, n:number, out:number[]) => void, fill:Function, rect:number[]}} o `map`: readMap's areas (green ones carry `kind`);
 *   `colour`: satellite colour; `fill`: geo/scenery.js fillRings; `rect`: the ground the map covers; `soil`: soilOf; `town`: buildTown's
 *   result: where things stand already, its hedges and pots; `w`: the frame's anchor (geo/anchor.js); `home`: where one arrived, how high that lies and whether in a desert:
 *   there the glade opens and a tree or two frame the view
 * @returns {{cards:object, cast:object, wood:object|null, feet:Float32Array, kinds:Uint8Array, stems:number[], life:object, counts:object}|null} `feet`: x, y, z, crown radius
 *   and height of the trees within 200 m, `kinds`: their plants; `stems`: x, y and how near (m) one can come to them; `life` (0…1): how green it is close by, whether there is water, a cherry, trees that shed
 */
export function buildFlora({ map, elev, z0, home, tier, w, colour, fill, rect, soil = null, town = null, land = null, within = Infinity, clear = () => true, az, side = 1, sunk = null, over = null }) {
    /** How high there is room for a crown r metres wide (town.js groundPlan `room`). */
    const headroom = over ? (x, y, r) => min(over(x, y), over(x + r, y), over(x - r, y), over(x, y + r), over(x, y - r)) : () => Infinity;
    const props = town?.props;
    // (`within`: only the neighbourhood is being built; the slopes far off come with the rest. As many trees stand in it as there will be then.)
    const full = GROWTH[tier] ?? GROWTH.medium, G = within < full.tree ? { ...full, tree: within, row: 0 } : full, climate = climateOf(home.lat, home.lon, home.z, home.dry), high = climate.zone === 'north' || climate.zone === 'mountain';
    // Whole-number cells fixed to the map, not to the viewer.
    const { hx, hy } = w, spot = (x, y, k, m = 2) => w.at(x, y, k, m), blot = (x, y, m, k) => noise(w.X(x) / m, w.Y(y) / m, k);
    const ground = (x, y) => elev(x, y) - z0 - (x * x + y * y) * DROP - (sunk ? sunk.street(x, y) : 0);      // (what grows in a gutter lies a kerb lower: geo/sunk.js)

    // What lies where: 0 open or unknown, 1 street, 2 building, 3 water, 4 footway or square, 5 sand, bare rock or a court, 6 a pitch or an airfield (mown, no tree on it), 10 + kind green.
    const plans = [[NEAR_N, 1], [FAR_N, FAR_CELL]].map(([n, c]) => ({ a: new Uint8Array(n * n), ...gridOf(w, n, c) })), greens = map.green.slice().sort((a, b) => a.kind - b.kind);
    for (const { a, n, cell, u, v: from } of plans) {
        const lay = (rings, v) => fill(rings, n, cell, (i) => { a[i] = v; }, u, from);
        for (const g of greens) lay(g, 10 + g.kind);
        // (An airfield: nothing may stand there.)
        for (const s of map.mown ?? []) fill(s, n, cell, (i) => { if (a[i] !== 10 + KIND.wood) a[i] = 6; }, u, from);
        // (Under a ropeway the wood is kept open.)
        for (const r of map.ropes ?? []) for (const { line: [ax, ay, bx, by, l] } of r.segs) { const e = -(by - ay) / l * 5.5, g = (bx - ax) / l * 5.5; fill([[ax + e, ay + g, bx + e, by + g, bx - e, by - g, ax - e, ay - g]], n, cell, (i) => { if (a[i] === 0 || a[i] > 9) a[i] = 6; }, u, from); }
        for (const s of [...map.sand ?? [], ...map.rock ?? []]) lay(s, 5);
        for (const g of map.pitches ?? []) if (g.sort === 'pitch') lay(g, 6); else fill(g, n, cell, (i) => { if (a[i] > 10) a[i] = 10 + KIND.lawn; }, u, from);
        for (const r of map.laid ?? []) lay([r], 5);          // (geo/grounds.js)
        for (const w of map.water) lay(w, 3);
        for (const v of [4, 1]) for (const q of map.roads) if (WALK.has(q.cls) === (v === 4) && q.half * 2 > cell * 0.7) lay(q.rings, v);
        for (const b of map.buildings) if (!(b.min > 3)) lay(b.rings, 2);
    }
    const N = NEAR_N, { a: near, cell: one, u: midX, v: midY } = plans[0], walls = new Uint8Array(N * N).map((_, i) => (near[i] === 2 ? 0 : 60));    // half metres to the next wall
    const spread = (i, s) => { if (walls[i]) walls[i] = min(walls[i], walls[i - s] + 2, walls[i - s * N] + 2, walls[i - s * (N + 1)] + 3, walls[i - s * (N - 1)] + 3); };
    for (let i = N + 1; i < N * N; i++) spread(i, 1);
    for (let i = N * N - N - 2; i >= 0; i--) spread(i, -1);
    const on = (x, y) => {
        const { a, n, cell, u, v } = plans[max(Math.abs(x), Math.abs(y)) < N / 2 - 12 ? 0 : 1], i = floor(x / cell + u), j = floor(y / cell + v);
        return i < 0 || j < 0 || i >= n || j >= n ? 0 : a[j * n + i];
    };
    const wallM = (x, y) => (max(Math.abs(x), Math.abs(y)) < N / 2 - 12 ? walls[floor(y / one + midY) * N + floor(x / one + midX)] / 2 : 8);

    // The satellite: how green a spot is, and how likely that green is trees (they are darker than lawns).
    const c = [0, 0, 0];
    let green = 0, dark = 0, [none, sure, known] = DARK;
    const seen = (x, y) => {
        colour(x, y, c);
        const s = c[0] + c[1] + c[2] + 1;
        green = c[1] - c[2] < -0.07 * s ? 0 : smooth(0.045, 0.13, (2 * c[1] - c[0] - c[2]) / s);
        dark = green * smooth(none, sure, s / 3);
    };
    // (Judged once for a whole walk: no tree comes or goes with a step.)
    const woods = home.woods ?? woodsOf((x, y) => { const k = on(x, y); seen(x, y); return green > 0.5 && !(k > 0 && k < 4) ? (c[0] + c[1] + c[2]) / 3 : NaN; }, (x, y) => on(x, y) === 10 + KIND.wood, soil?.town ?? (() => 0), hx, hy);
    [none, sure, known] = woods;

    // ---- where trees stand ---
    let framing = 0;
    const trees = [], taken = new Map(), key = cellKey(w, 4), lamps = new Set();
    for (let i = 0; i < map.lamps.length; i += 4) lamps.add(key(map.lamps[i], map.lamps[i + 1]));
    for (let i = 0; props && i < props.length; i += 3) {      // poles, signals, walls (geo/town.js); of what is wide all of it: a swing needs room
        lamps.add(key(props[i], props[i + 1]));
        for (let a = 0, r = props[i + 2] + 1; r > 1.55 && a < 8; a++) lamps.add(key(props[i] + r * cos(a * TAU / 8), props[i + 1] + r * sin(a * TAU / 8)));
    }
    const free = (x, y, gap) => {
        const c = key(x, y);
        for (let i = -65536; i <= 65536; i += 65536) for (let j = -1; j < 2; j++) { const t = taken.get(c + i + j); if (t && hypot(t.x - x, t.y - y) < gap) return false; }
        return !lamps.has(c);
    };
    const pick = (list, t) => list[min(list.length - 1, floor(t * list.length))], stunt = (e) => clamp((climate.lineM - e) / 700, 0.3, 1);
    const plant = (x, y, id, seed, scale, pit = null) => {
        // (Its square in the paving does not reach over a quay's edge.)
        if (pit && [[1.8, 0], [-1.8, 0], [0, 1.8], [0, -1.8]].some(([a, b]) => on(x + a, y + b) === 3)) return;
        const d = hypot(x, y), far = w.off(x, y), e = elev(x, y), s = seed * 1e6, room = wallM(x, y) + 0.7;
        if (e > climate.lineM && id !== ID.shrub) { if (hash(s, 3) > 0.25) return; id = ID.shrub; }
        const S = SPECIES[id];
        let h = mix(S.h0, S.h1, hash(s, 1)) * scale * stunt(e), r = h * S.r * (0.88 + 0.26 * hash(s, 2));
        if (r > room) { h *= mix(1, room / r, 0.65); r = room; }
        // (Under a viaduct and close beside it a tree is no higher than there is room.)
        const top = headroom(x, y, r) - 0.8;
        if (h > top) { if (top < 3.5) return; r *= top / h; h = top; }
        // (Three trees at most close by where one arrives: the sky stays in sight.)
        // Nobody arrives with his nose in a crown or a trunk before him: none stands nearer than seven metres, and those with low boughs keep their leaves off him.
        if (room < 1 || (id !== ID.shrub && !clear(x, y, r)) || far < (id === ID.shrub ? 4.5 : h * S.stem < 3 ? max(7, r + 2.6) : 7) || (far < 14 && id !== ID.shrub && framing++ > 2)) return;
        const t = { x, y, z: ground(x, y), id, h, r, seed, d, pit };
        trees.push(t);
        if (d < 520) taken.set(key(x, y), t);
    };

    // Along streets: a whole street has one kind, at an even pace; more streets have them where the satellite sees green.
    let leafy = false;
    for (const q of map.roads) {
        const p = q.line && STREET[q.cls];
        if (!p) continue;
        const [ax, ay, bx, by, l] = q.line, mx = (ax + bx) / 2, my = (ay + by) / 2, dx = (bx - ax) / l, dy = (by - ay) / l;
        if (hypot(mx, my) > G.tree + l) continue;
        seen(mx, my);
        // (6.02: a street at 45 degrees, as maps have many, must not lie on the line between two ways.)
        const u = round(w.X(mx) / 420) * 7 + round(Math.atan2(dy, dx) / Math.PI * 6 + 6.02) % 6, v = round(w.Y(my) / 420), pace = 8 + 3 * hash(u, v, 13);
        if (hash(u, v, 11) > p * ((high ? 0.35 : 0.72) + 0.7 * green)) continue;
        leafy ||= w.off(mx, my) < 90 + l / 2;
        for (let s = pace * (1 - spot(ax, ay, 14, 1)); s < l; s += pace) {
            for (const off of [-q.half - 1.3, q.half + 1.3]) {
                const x = ax + dx * s - dy * off, y = ay + dy * s + dx * off, at = on(x, y), seed = spot(x, y, 15);
                if (seed > 0.14 && (at < 1 || at === 4 || at > 9) && hypot(x, y) < G.tree && wallM(x, y) > 1.5 && free(x, y, 5)) plant(x, y, pick(climate.street, hash(u, v, 12)), seed, 0.78, at > 9 || (soil && soil.lawn(x, y)) ? null : [dx, dy, hash(u, v, 19)]);
            }
        }
    }

    const rows = greens.filter((g) => g.kind === KIND.orchard && g.way !== undefined && g[0]?.length);
    // In the green, on a jittered grid; from `thin` on ever fewer stand for the rest.
    const cells = Math.ceil(G.tree / PITCH) + 1, i0 = round(w.x0 / PITCH), j0 = round(w.y0 / PITCH), thin = (full.tree * 0.42) ** 2;
    for (let j = j0 - cells; j <= j0 + cells; j++) {
        for (let i = i0 - cells; i <= i0 + cells; i++) {
            const mx = w.x((i + 0.5) * PITCH), my = w.y((j + 0.5) * PITCH), d2 = mx * mx + my * my;
            if (d2 > G.tree ** 2 || (d2 > thin && hash(i, j, 10) > (thin / d2) ** 0.75)) continue;
            const x = mx + 4.5 * (hash(i, j, 1) - 0.5), y = my + 4.5 * (hash(i, j, 2) - 0.5), d = w.off(x, y), at = on(x, y);
            if ((at > 0 && at < 10) || (rows.length && at === 10 + KIND.orchard)) continue;      // (paving too: those trees stand in rows)
            seen(x, y);
            const inMap = x > rect[0] && x < rect[2] && y > rect[1] && y < rect[3], kind = at ? at - 10 : inMap || dark < 0.45 ? 0 : KIND.wood;
            if (!kind && !inMap) continue;
            const desert = !at && climate.zone === 'arid' && soil?.town(x, y) < 0.08, [least, some, groves, list, scale] = desert ? [0.06, 0.3, 0, 'low', 0.7] : GROUND[kind], more = desert ? some : mix(some, SURE[kind], known), p = green + dark + at > 0 || desert ? least + more * dark + groves * smooth(0.45, 0.8, noise(i / 7, j / 7, 5)) : 0;
            // Round where one arrives the wood opens into a glade: the sky stays in sight. Kinds stand in groups.
            if (hash(i, j, 3) > (d < 14 ? 0 : d < 30 ? p * 0.45 : p) || !free(x, y, 4)) continue;
            // (Bamboo keeps to groves of its own.)
            const grove = climate.canes && (kind === KIND.wood || kind === KIND.scrub) && noise(i / 8 + 90, j / 8, 12) > 0.68;
            plant(x, y, grove ? ID.bamboo : pick(climate[list], hash(i, j, 6) < 0.6 ? noise(i / 9 + 50, j / 9, 7) : hash(i, j, 8)), hash(i, j, 9), scale);
        }
    }

    // Orchards, olive groves: a tree to every knot of a grid that runs with their longest side.
    for (const g of rows) {
        const a = g.way / 100 * Math.PI, u = cos(a), v = sin(a), P = 6.2, Q = 5.4, T = min(G.tree, 620), s0 = u * w.x0 + v * w.y0, t0 = u * w.y0 - v * w.x0, sort = pick(climate.fruit, hash(g.way, round(w.X(g[0][0]) / 4), 14)), id = sort === ID.shrub ? ID.cherry : sort;
        const box = [Infinity, Infinity, -Infinity, -Infinity], r = g[0];
        for (let i = 0; i < r.length; i += 2) { box[0] = min(box[0], r[i]); box[1] = min(box[1], r[i + 1]); box[2] = max(box[2], r[i]); box[3] = max(box[3], r[i + 1]); }
        if (box[0] > T || box[1] > T || box[2] < -T || box[3] < -T) continue;
        const inside = (x, y) => { let c = false; for (const r of g) for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if (r[i + 1] > y !== r[j + 1] > y && x < (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; return c; };
        for (let j = Math.ceil((t0 - T) / P); j <= (t0 + T) / P; j++) for (let i = Math.ceil((s0 - T) / Q); i <= (s0 + T) / Q; i++) {
            const x = w.x(i * u * Q - j * v * P), y = w.y(i * v * Q + j * u * P), d2 = x * x + y * y;
            if (x < box[0] || y < box[1] || x > box[2] || y > box[3] || d2 > T * T || hash(i, j, 15) < 0.05 || (d2 > thin && hash(i, j, 16) > thin / d2) || on(x, y) !== 10 + KIND.orchard || !inside(x, y) || !free(x, y, 3) || w.off(x, y) < 4) continue;
            plant(x, y, id, hash(i, j, 17), id === ID.cherry ? 0.52 : id === ID.olive ? 0.85 : 0.5);
        }
    }

    // Along the walls that stand in a garden palms, where it is warm (they rise over the roofs and are seen from far), and shrubs near by.
    const palms = climate.garden.includes(ID.palm);
    for (const palm of soil ? [true, false] : []) for (const b of palm && !palms ? [] : map.buildings) {
        if (b.near > (palm ? PALMS_M : SHRUBS_M) || b.area > 700 || b.h > 14 || b.min > 0) continue;
        const r = b.rings[0];
        for (let i = 0; i < r.length; i += 2) {
            const j = (i + 2) % r.length, dx = r[j] - r[i], dy = r[j + 1] - r[i + 1], l = hypot(dx, dy);
            if (l < 3) continue;
            for (let s = 0.9; s < l - 0.6; s += 1.7) {
                const x = r[i] + dx * s / l + dy / l * 0.95, y = r[i + 1] + dy * s / l - dx / l * 0.95, k = spot(x, y, 18);
                if ((climate.garden[floor(hash(k * 1e6, 5) * climate.garden.length)] === ID.palm) !== palm) continue;
                if (k < 0.55 * smooth(0.35, 0.6, blot(x, y, 7, 19)) + 0.12 && !on(x, y) && soil.lawn(x + dy / l, y - dx / l) && free(x, y, 1)) plant(x, y, palm ? ID.palm : ID.shrub, k, 0.55 + 0.5 * hash(k * 1e6, 6));
            }
        }
    }

    // One or two trees close enough to where one arrives to frame the view, where one could really stand; on a street over one's own pavement.
    const aside = (x, y) => (az === undefined ? 0 : Math.abs(((Math.atan2(x, y) * 360 / TAU - az + side * 43 + 900) % 360) - 180) * 0.02), spots = [], tall = (t) => t.id !== ID.shrub, off = (t) => w.off(t.x, t.y), close = trees.filter((t) => off(t) < 14 && tall(t));
    const HX = round(w.X(hx)), HY = round(w.Y(hy)), DEAL = 14700;     // (of 190 deals the one that suits the app's own places best: core/places.js)
    leafy ||= trees.some((t) => off(t) < 60);
    for (let i = 0; i < 160 && w.off(0, 0) < G.tree - 60; i++) {
        const d = 7.2 + 6.4 * hash(i, HX, DEAL + 20), u = sin(i * GOLD) * d, v = cos(i * GOLD) * d, x = hx + u, y = hy + v, at = on(x, y);
        seen(x, y);
        leafy ||= dark > 0.15 || at > 10;
        if ((at < 1 || at === 4 || at > 9) && wallM(x, y) > 2 && free(x, y, 5)) spots.push([(at > 10 ? 0.5 : 0) + green + 0.12 * min(wallM(x, y), 5) - Math.abs(d - 8.5) * 0.12 - aside(u, v) + 0.3 * hash(i, HY, DEAL + 21), x, y, i]);
    }
    for (const [, x, y, i] of leafy ? spots.sort((a, b) => b[0] - a[0]) : []) {
        if (close.length > 1) break;
        // (Where nothing says which way one will look, by the water or in a park, the two stand well apart: one looks out between them.)
        if (close.some((t) => (x - hx) * (t.x - hx) + (y - hy) * (t.y - hy) > (az === undefined ? -0.17 : 0.35) * w.off(x, y) * off(t))) continue;
        const kin = trees.find((t) => off(t) < 40 && tall(t) && t.id !== ID.spruce && t.id !== ID.palm), n = trees.length;
        plant(x, y, climate.zone === 'east' && hash(i, HY, 25) < 0.75 ? ID.cherry : kin ? kin.id : pick(climate.street, hash(i, HX, DEAL + 22)), hash(i, HX, DEAL + 23), 0.72, on(x, y) < 10 && !(soil && soil.lawn(x, y)) ? [sin((az ?? 0) * TAU / 360), cos((az ?? 0) * TAU / 360), hash(i, HX, DEAL + 24)] : null);
        if (trees.length > n) close.push(trees[n]);
    }

    // ---- and what they are made of ---
    trees.sort((a, b) => a.d - b.d);
    // What a leafy suburb has too much of is taken off the clumps' reach and fineness; far off whole trees go, the farther the more.
    let { k, spray, clump } = G;
    const cost = () => trees.reduce((s, t) => {
        if (t.d > clump * 1.2) return s;
        const S = SPECIES[t.id], z = k * (t.d < spray ? sprayM(t.d) : clumpM(t.d));
        return s + (t.id === ID.palm ? 52 : 19 * t.r * t.r * (S.n ? S.n * S.c * S.c * 0.42 : 2.2) / (z * z * (tall(t) ? 1 : 0.4)));
    }, 0);
    for (let q = 0; q < 12 && cost() > G.cards * 0.62; q++) { clump *= 0.86; k *= 1.05; spray *= 0.95; }
    // Close by they are grown leaf by leaf: where many stand, the ones farther off with fewer and larger leaves, and no farther than there are triangles for.
    const leafed = FINE[tier] ?? null, fresh = leafed ? trees.filter((t) => t.d < leafed.m).slice(0, leafed.trees) : [];
    let from = leafed?.from ?? 0, upTo = fresh.length < (leafed?.trees ?? 1) ? leafed?.m ?? 0 : fresh.at(-1).d;
    for (let q = 0; q < (leafed ? 24 : 0) && fresh.reduce((s, t) => s + (t.d < upTo ? leafCost(t, from, leafed.plain) : 0), 0) > leafed.tris * 0.85; q++) if (from > leafed.from * 0.55) from *= 0.92; else upTo *= 0.92;
    const sprigs = leafed && new Sprigs(leafed.sprigs, from, leafed.plain);
    const deck = new Deck(G.cards + G.grass), wood = new Wood(G.wood + (leafed?.wood ?? 0)), keep = 1.6 * min(1, G.cards * 0.34 / max(1, trees.filter((t) => t.d > clump * 1.12).length));
    for (const t of trees) {
        if (t.d < upTo) { growFine(t, sprigs, wood); continue; }
        const d = t.d * (0.88 + 0.24 * hash(t.seed * 1e6, 4)), room = deck.n < G.cards * 0.7;
        if (t.d < clump * 1.12 || hash(t.seed * 1e6, 11) < keep * (1 - 0.6 * t.d / full.tree)) grow(t, room && d < spray ? 3 : room && d < clump ? 2 : 1, k, G.full, deck, wood);
    }

    for (const t of leafed ? trees : []) if (t.pit && t.d < 45 && tall(t) && t.id !== ID.bamboo) wood.pit(t, ground, t.pit[2] < 0.5, (x, y) => on(x, y) === 1 || on(x, y) === 2 || (sunk && sunk.street(x, y) > 0.01));

    // The town's hedges and what grows in its troughs and pots.
    const { hedges = [], pots = [] } = town ?? {};
    for (let i = 0; i < hedges.length && deck.n < G.cards * 0.9; i += 7) {
        const [ax, ay, bx, by, lo, hi, w] = hedges.slice(i, i + 7), l = hypot(bx - ax, by - ay), dx = (bx - ax) / l, dy = (by - ay) / l, cx = (ax + bx) / 2, cy = (ay + by) / 2, d = hypot(cx, cy), H = hi - lo;
        const fine = d < 32 && G.spray > 0, size = (fine ? 0.40 + d * 0.012 : 0.8 + d * 0.006) * (0.6 + 0.4 * k), rnd = dice(spot(ax, ay, 71)), per = size * size * (fine ? 0.13 + min(d, 32) * 0.004 : 0.34);
        // Where the viewer stands, along it and across it: they see the side and the end toward them, the top, and what shows over the far edges.
        const va = -(cx * dx + cy * dy), vc = cx * dy - cy * dx, sa = va < 0 ? -1 : 1, sc = vc < 0 ? -1 : 1, end = Math.abs(va) > l / 2, R = min(w, H / 2) * 0.62;
        // (The narrow ones the thicker: a gap in them is the first thing one sees.)
        const faces = [l * H, 1.5 * 2 * w * l, end ? 2.6 * 2 * w * H : 0, 0.5 * l * H, 0.6 * 2 * w * H], fit = min(1, 1000 * per / faces.reduce((a, f) => a + f, 0));
        // Close by it is a hedge of leaves as they are, a thumb's joint long: so many times more of them.
        const real = sprigs && d - l / 2 < leafed.low, dense = real ? HEDGE_PER * max(1, (max(d - l * 0.4, 0) / 7) ** 2) : 0;
        for (let face = 0; face < 5; face++) for (let q = 0, m = real ? min(4000, faces[face] / dense) : faces[face] / per * fit, from = rnd(); q < m; q++) {
            // A place on the box (spread evenly, not thrown), drawn in to its rounded shape: there the leaves grow, outward and up, some from deeper inside.
            const s = 2 * ((from + q * 0.7548777) % 1) - 1, t = (from + q * 0.5698403) % 1;
            let a = s * l / 2, c = s * w, u = H * t ** 1.3;
            if (face === 0) c = sc * w; else if (face === 1) { u = H; c = (2 * t - 1) * w; } else if (face === 2) a = sa * l / 2; else if (face === 3) { c = -sc * w; u = H * (0.45 + 0.55 * t); } else { a = -sa * l / 2; u = H * (0.5 + 0.5 * t); }
            const ia = clamp(a, R - l / 2, l / 2 - R), ic = clamp(c, R - w, w - R), iu = min(u, H - R), n = hypot(a - ia, c - ic, u - iu) || 1, na = (a - ia) / n, nc = (c - ic) / n, nu = (u - iu) / n;
            const deep = R * (0.62 + 0.38 * Math.sqrt(rnd())) + 0.05 * blot(cx + dx * a, cy + dy * a, 1.3, 72), pa = ia + na * deep, pc = ic + nc * deep, nx = dx * na - dy * nc, ny = dy * na + dx * nc, up = u / H;
            deck.shade(nx * 0.8, ny * 0.8, 0.1 + 0.45 * up + 0.4 * nu);
            deck.hue.fill(114 + 10 * deep / R + 26 * (rnd() - 0.5) + 10 * blot(cx + dx * a, cy + dy * a, 2.5, 72));
            const x = cx + dx * pa - dy * pc, y = cy + dy * pa + dx * pc, z = lo + max(iu + nu * deep, 0.02) - 0.3 * size * (1 - nu) * up, off = hypot(x, y, z - 1.7) || 1;
            // (A sprig that grows straight at the eye is a card seen on edge, and nothing: they lean across the look, and on top every way.)
            let ux = nx * 0.6 + (0.8 + 1.2 * nu) * (rnd() - 0.5), uy = ny * 0.6 + (0.8 + 1.2 * nu) * (rnd() - 0.5), uz = 0.35 + 0.45 * rnd();
            const at = 0.9 * (ux * x + uy * y + uz * (z - 1.7)) / (off * off);
            ux -= at * x; uy -= at * y; uz -= at * (z - 1.7);
            if (real) { sprigs.shade(nx * 0.8, ny * 0.8, 0.1 + 0.45 * up + 0.4 * nu); put(sprigs.hue, 0, ...deck.hue); sprigs.set(KIND_ID.laurel, x, y, z, ux + 0.5 * nx, uy + 0.5 * ny, uz, 2 * rnd() - 1, ID.shrub, 0.15 * (0.8 + 0.5 * rnd()), 0.02, rnd(), rnd(), 0, 0, 7); } else
            deck.add(x, y, z, ux, uy, uz, rnd() - 0.5, fine ? (size > 0.6 ? C.small : C.glossy) : C.clump, ID.shrub, rnd(), size * (0.75 + 0.5 * rnd()), 0.03, rnd());
        }
    }
    for (let i = 0; i < pots.length && deck.n < G.cards * 0.92; i += 5) {
        const [x, y, z, h, k2] = pots.slice(i, i + 5), rnd = dice(k2), kind = k2 < 0.34 ? C.leaves : k2 < 0.6 ? C.glossy : k2 < 0.8 ? C.small : C.weed;
        if (sprigs && hypot(x, y) < leafed.low * 1.3 && !(kind === C.weed && k2 > 0.9)) {
            // (A pot of leaves as they are, or of long blades.)
            const what = [KIND_ID.ovate, KIND_ID.laurel, KIND_ID.small, KIND_ID.blades][k2 < 0.34 ? 0 : k2 < 0.6 ? 1 : k2 < 0.8 ? 2 : 3], blades = what === KIND_ID.blades;
            for (let q = 0; q < (blades ? 4 : 22); q++) {
                const a = q * GOLD + rnd(), e = 0.25 + 0.75 * rnd(), ux = sin(a) * e, uy = cos(a) * e, up = h * 0.55 * rnd();
                sprigs.shade(ux * 0.7, uy * 0.7, 0.55);
                sprigs.hue.fill(122 + 30 * (rnd() - 0.5));
                sprigs.set(what, x + ux * 0.10, y + uy * 0.10, z + (blades ? 0 : up), ux * (blades ? 0.25 : 1), uy * (blades ? 0.25 : 1), 1, 2 * rnd() - 1, blades ? ID.grass : ID.shrub, max(0.13, h * (blades ? 1.1 : 0.62) * (0.75 + 0.4 * rnd())), 0.10, rnd(), rnd(), 0);
            }
            continue;
        }
        for (let q = 0, m = hypot(x, y) < 26 ? 11 : 6; q < m; q++) {
            const a = q * GOLD + rnd(), e = 0.35 + 0.6 * rnd(), ux = sin(a) * e, uy = cos(a) * e;
            deck.shade(ux * 0.7, uy * 0.7, 0.6);
            deck.hue.fill(122 + 22 * (rnd() - 0.5));
            deck.add(x + ux * 0.05, y + uy * 0.05, z, ux, uy, 1, rnd() - 0.5, kind === C.weed && k2 > 0.9 ? C.flowers : kind, k2 > 0.9 ? ID.flower : ID.shrub, rnd(), h * (0.75 + 0.4 * rnd()), 0.12, rnd());
        }
    }

    // Far woods: rows of trees, one behind the other, in the colour the satellite sees there.
    const firs = climate.wood.filter((id) => id >= ID.pine && id <= ID.cypress).length / climate.wood.length;
    deck.shade(0, 0, 0.55);
    for (let r = G.tree * 0.84, ring = 0; r < G.row && deck.n < G.cards; r += max(900, r) * G.step * (1 + r / 7000), ring++) {
        const size = clamp(14 + r * 0.0012, 14, 22), m = round(TAU * r / (size * 3.1));
        for (let a = 0; a < m; a++) {
            const az = TAU * (a + 0.8 * hash(a, ring, 31)) / m, d = r * (1 + 1.1 * G.step * (hash(a, ring, 32) - 0.5)), x = sin(az) * d, y = cos(az) * d, at = on(x, y), e = elev(x, y);
            if ((at > 0 && at < 10) || e > climate.lineM * 1.02) continue;
            seen(x, y);
            if (at !== 10 + KIND.wood && dark < 0.55) continue;
            const h = size * stunt(e) * (0.8 + 0.4 * hash(a, ring, 33)), cone = hash(round(az * 40), ring >> 2, 34) < firs, l = 384 / max(72, c[0] + c[1] + c[2]);
            put(deck.hue, 0, c[0] * l, c[1] * l, c[2] * l);
            // (A row is some fifty metres long: it lies along its slope, or its ends stand out of the hill like slabs. Its card runs to the left.)
            const w = h * 1.4, left = ground(x - cos(az) * w, y + sin(az) * w), right = ground(x + cos(az) * w, y - sin(az) * w);
            deck.add(x, y, min(ground(x, y), (left + right) / 2) - h * 0.12, 0, 0, 1, (left - right) / (2 * w), cone ? C.rowCone : C.row, cone ? ID.spruce : ID.broad, hash(a, ring, 35), h, 0.3, hash(a, ring, 36));
        }
    }

    // ---- on the ground ---
    deck.cap = min(deck.cap, deck.n + G.grass);
    deck.shade(0, 0, 1);
    const reach = min(G.lawn, 40), here = (t) => G.spray && t.d < reach && tall(t);
    // (None grows through what stands there: stones, benches, posts.)
    const spots1 = new Map(), spot1 = cellKey(w, 1);
    for (let i = 0; props && i < props.length; i += 3) if (props[i + 2] < 1.2 && hypot(props[i], props[i + 1]) < G.lawn + 2) for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) { const c = spot1(props[i] + a, props[i + 1] + b); spots1.get(c)?.push(i) ?? spots1.set(c, [i]); }
    const stood = (x, y) => spots1.get(spot1(x, y))?.some((i) => hypot(props[i] - x, props[i + 1] - y) < props[i + 2] + 0.12);
    // Grass in tufts, thinner and wider with distance, lower at the edge of its reach.
    const tuft = (x, y, h, cell, rnd, fall = 0.5) => {
        const d = hypot(x, y), s = rnd * 1e6, l = 115 + rnd * 44 + 26 * blot(x, y, 5, 41), off = (k) => (hash(s, k) - 0.5) * 0.7;
        put(deck.hue, 0, l + 20 * off(5), l, l * 0.96);
        if (sprigs && d < leafed.low) {
            // Blade by blade: each a tuft that covers as much ground as the picture of one did.
            const m = max(0.126, h * (1 - 0.3 * smooth(0.55, 1, d / G.lawn))), high = cell === C.weed ? KIND_ID.laurel : KIND_ID.blades;
            sprigs.shade(0, 0, 1);
            put(sprigs.hue, 0, ...deck.hue);
            sprigs.set(high, x, y, ground(x, y) - 0.01, off(6) * 0.5, off(7) * 0.5, 1, 2 * off(8), ID.grass, m * (0.95 + 0.3 * hash(s, 9)), high === KIND_ID.laurel ? 0.12 : 0.5, rnd, fall, 0);
            if (cell === C.flowers) sprigs.set(KIND_ID.wild, x, y, ground(x, y), off(6) * 0.3, off(7) * 0.3, 1, off(8), ID.flower, m * 1.1, 0.3, rnd, fall, 0);
            return;
        }
        deck.add(x, y, ground(x, y) - 0.015, off(6), off(7), 1, off(8), cell, cell === C.flowers ? ID.flower : ID.grass, rnd, max(0.126, h * (1 + d * 0.012) * (1 - 0.65 * smooth(0.55, 1, d / G.lawn))), 0.5, fall);
    };
    for (const t of trees.filter(here)) {
        const rnd = dice(t.seed * 0.7);
        // Something always grows at a tree's foot; round it lie petals or leaves (how many the season says).
        for (let i = 0; i < 8; i++) { const a = TAU * rnd(), d = 0.1 + t.h * 0.028 + 0.35 * rnd() ** 4; tuft(t.x + sin(a) * d, t.y + cos(a) * d, 0.13 + 0.16 * rnd(), i ? C.grass : C.weed, rnd()); }
        deck.hue.fill(128);
        for (let n = SHEDS.has(t.id) ? t.r * t.r * (t.d < 20 ? 3.4 : 1.6) : 0; n > 0; n--) {
            const a = TAU * rnd(), d = t.r * 1.35 * Math.sqrt(rnd()), x = t.x + sin(a) * d, y = t.y + cos(a) * d, at = on(x, y);
            const z = ground(x, y) + 0.025 + 0.01 * rnd(), lot = rnd(), m = 0.6 + 0.5 * rnd(), when = rnd(), lying = sprigs && hypot(x, y) < leafed.low * 1.5 ? SPRIGS[t.id].fallen : -1;
            if (at === 2 || at === 3) continue;
            if (lying < 0) { deck.add(x, y, z, sin(a * 9), cos(a * 9), 0, 0, t.id === ID.cherry ? C.petals : C.litter, t.id, lot, m, 0, when); continue; }
            // (As they are: a dozen to each picture of them, curled, each its own way round.)
            sprigs.shade(0, 0, 1);
            sprigs.hue.fill(128);
            sprigs.set(lying, x, y, z - 0.02, sin(a * 9), cos(a * 9), 0, 0, t.id, m * 1.2, 0, lot, when, 0);
            if (t.id === ID.cherry) sprigs.set(KIND_ID.fallenPetal, x, y, z - 0.02, cos(a * 9), sin(a * 9), 0, 0, t.id, m * 1.1, 0, lot, when, 0);
        }
    }
    // What the fields grow, and the water's edge.
    const tilled = sowFields({ deck, land, tier, w, on, field: 10 + KIND.field, ground, C, ID });
    if (G.lush) {
        const ponds = gridOf(w, 300, 1), pond = new Uint8Array(300 * 300);
        for (const q of map.water) if (STILL.has(q.cls)) fill(q, 300, ponds.cell, (i) => { pond[i] = 1; }, ponds.u, ponds.v);
        growShore({ deck, tier, w, on, ground: sunk ? (x, y) => ground(x, y) + sunk.street(x, y) - sunk.at(x, y) : ground, zone: climate.zone, C, ID, soft: (x, y) => { const a = on(x, y); return a > 9 || (a < 1 && (!soil || soil.lawn(x, y))); }, still: (x, y) => { const i = floor(x / ponds.cell + ponds.u), j = floor(y / ponds.cell + ponds.v); return i >= 0 && j >= 0 && i < 300 && j < 300 && pond[j * 300 + i] > 0; } });
    }
    deck.shade(0, 0, 1);
    const R = Math.ceil(G.lawn), W = 2 * R + 1, discs = Array.from({ length: W * W }, (_, q) => [q % W - R, floor(q / W) - R]).sort((a, b) => hypot(...a) - hypot(...b));
    let lawn = 0, wet = 0;
    for (const [i, j] of discs) {
        // (The middles of the plan's cells: on a line between two a rounding would say which.)
        const I = floor(w.x0) + i, J = floor(w.y0) + j, x = w.x(I + 0.5), y = w.y(J + 0.5), d = hypot(x, y), at = on(x, y), kind = max(0, at - 10);
        if (on(x * 120 / R, y * 120 / R) === 3) wet++;
        if (d > G.lawn || (at > 0 && at < 10 && at !== 6)) continue;
        seen(x, y);
        if (!kind && (soil ? !soil.lawn(x, y) : green < 0.5)) continue;
        lawn++;
        if (kind === KIND.field && tilled(x, y)) continue;
        const [, , , , , tallM, thick] = GROUND[kind], wild = (at === 6 ? 0.4 : 1) * (high ? 1.15 : 1) * (0.8 + 0.7 * noise(I / 11, J / 11, 43)), bloom = kind === KIND.beds ? 0.7 : (kind === KIND.wood ? 0.04 : 0.12) * smooth(0.58, 0.8, noise(I / 4, J / 4, 45));
        const count = G.lush ? 26 * G.lush * thick * (kind ? 1 : soil ? 0.35 + 0.65 * smooth(0.45, 0.8, soil.green(x, y)) : smooth(0.4, 0.75, green)) * min(1, (6 / max(d, 6)) ** 1.55) * (0.75 + 0.5 * noise(I / 6, J / 6, 42)) + hash(I, J, 44) : 0;
        for (let q = 1; q < count && deck.cap - deck.n > G.grass * 0.12; q++) {
            const h = (k) => hash(I, J, k + q), rnd = h(110), size = tallM * wild * (0.7 + 0.7 * rnd), ear = rnd > 0.93 && size > 0.2, cell = h(140) < bloom ? C.flowers : ear ? C.seeds : kind === KIND.wood && rnd < 0.35 ? C.weed : C.grass;
            if (!spots1.size || !stood(x + h(50) - 0.5, y + h(80) - 0.5)) tuft(x + h(50) - 0.5, y + h(80) - 0.5, cell === C.flowers ? max(0.2, size * 1.25) : ear ? size * 1.5 : size, cell, rnd, h(170));
        }
    }
    // (Creepers climb where it rains in summer: not in a desert, in the Sahel or a savanna, and hardly round the Mediterranean.)
    const climbs = climate.zone === 'arid' || inBox(home.lat, home.lon, -18, 60, 9, 36) || inBox(home.lat, home.lon, 8, 43, -26, 15) ? 0 : climate.zone === 'mild' ? (Math.abs(home.lat) < 38 ? 0 : 0.05) : climate.zone === 'north' || climate.zone === 'mountain' ? 0.05 : 0.11;
    // Weeds where the paving meets walls and kerbs, and here and there a wall grown over: along a line, `off` to its right.
    const edge = (ax, ay, bx, by, off, many, wall) => {
        const l = hypot(bx - ax, by - ay), dx = (bx - ax) / l, dy = (by - ay) / l, mid = -(ax * dx + ay * dy);
        if (Math.abs(ax * dy - ay * dx) > reach + 12) return;
        for (let s = 0.3 + 0.65 * max(0, Math.ceil((mid - reach) / 0.65)); s < min(l, mid + reach); s += 0.65) {
            const x = ax + dx * s + dy * off, y = ay + dy * s - dx * off, rnd = spot(x, y, 61), at = wall ? 0 : on(x + dy * Math.sign(off), y - dx * Math.sign(off)), d = hypot(x, y);
            if (d > reach || w.off(x, y) < 1.2 || (at > 0 && at < 10)) continue;
            if (rnd < many * smooth(0.45, 0.85, blot(x, y, 2.6, 62))) tuft(x, y, 0.1 + 0.24 * spot(x, y, 63), rnd < 0.18 ? C.weed : C.grass, rnd);
            for (let z = 0.2, q = 65, top = wall && l > 2.5 ? min(wall - 0.6, 6.5) * smooth(0.25, 0.7, blot(x, y, 3, 64)) : 0; z < top; z += 0.42, q++) {
                const w = spot(x, y, q), o = (w - 0.5) * 0.5;
                deck.shade(dy * 0.8, -dx * 0.8, 0.35);
                deck.hue.fill(118 + 30 * w);
                if (w > 0.25 && sprigs && d < leafed.low * 1.4) {
                    // Stems along the wall with their leaves turned off it, one over the other.
                    const s0 = Math.sign(off);
                    for (let e = 0; e < 8; e++) {
                        const lot = hash(w * 1e6, e, 73), g = hash(w * 1e6, e, 74), k = hash(w * 1e6, e, 75), to = lot < 0.5 ? 1 : -1, c = 0.25 + 0.75 * g, sx = (lot * 2 % 1 - 0.5) * 0.8, out = 0.02 + 0.09 * k;
                        sprigs.shade(dy * s0 * 0.8, -dx * s0 * 0.8, 0.35);
                        sprigs.hue.fill(116 + 26 * w + 14 * (g - 0.5));
                        sprigs.set(KIND_ID.ivy, x + dx * sx + dy * s0 * out, y + dy * sx - dx * s0 * out, ground(x, y) + z + 0.45 * k - 0.12, dx * to * c, dy * to * c, 0.35 + 0.5 * k, -0.5 * to * s0 + 0.12 * (g - 0.5), ID.ivy, 0.40 + 0.16 * k, 0.015, g, spot(x, y, q + 30), e / 8, 0, 9);
                    }
                } else if (w > 0.25) deck.add(x + dx * o - dy * 0.05, y + dy * o + dx * 0.05, ground(x, y) + z + 0.3 * w, dx, dy, o * 1.8, 0.43 + w * 0.12, C.ivy, ID.ivy, w, 0.9 + 0.5 * w, 0.02, spot(x, y, q + 30));
                deck.shade(0, 0, 1);
            }
        }
    };
    for (const { near: gap, min: low, h, seed, look, ghost, rings: [r] } of map.buildings) {
        if (gap > reach || low > 0 || ghost) continue;
        for (let i = 0; i < r.length; i += 2) edge(r[i], r[i + 1], r[(i + 2) % r.length], r[(i + 3) % r.length], 0.12, 0.75, G.spray && h < 14 && !look && hash(seed * 1e6, 60) < climbs ? h : 0.7);
    }
    for (const { line, half } of map.roads) if (line && half > 2) for (const s of [-1, 1]) edge(line[0], line[1], line[2], line[3], s * (half + 0.08), 0.5, 0);

    if (!deck.n && !sprigs?.n) return null;
    const { cards, cast } = deck.sorted(), by = trees.filter((t) => t.d < 60), about = trees.filter((t) => t.d < 200), stems = [], { pos, normal, bark, index, v, i } = wood;
    for (const t of about) if (t.d < 110 + t.r) inTheWay(t, ground, stems);
    return {
        cards, cast, sprigs: sprigs?.n ? sprigs.laid() : null, wood: i ? { pos: pos.slice(0, v * 3), normal: normal.slice(0, v * 4), bark: bark.slice(0, v * 4), index: index.slice(0, i) } : null,
        feet: Float32Array.from(about.flatMap((t) => [t.x, t.y, t.z, t.r, t.h])), kinds: Uint8Array.from(about, (t) => t.id),
        stems, woods,
        life: { green: min(1, 2 * lawn / (Math.PI * G.lawn ** 2) + by.length / 12), water: min(1, 40 * wet / discs.length), blossom: Number(by.some((t) => t.id === ID.cherry)), leaves: Number(by.some((t) => SHEDS.has(t.id))) },
        counts: { trees: trees.length, cards: cards.n, woodTris: i / 3, sprigs: sprigs?.n ?? 0 },
    };
}

/**
 * What time of the plants' year it is at a place. Spring comes later toward the poles and up the hills, autumn
 * earlier; where no month is cold there is neither, but a dry season.
 * @param {number} tMs
 * @param {number} lat
 * @param {number} lon
 * @param {number} elevM
 * @returns {{leaf:(late?:number) => number, turn:(late?:number) => number, fallen:number, fresh:number, bloom:number, bud:number, old:number, petals:number,
 *   flowers:number, straw:number, warm:number, dropping:number}} each 0…1: leaves still on the deciduous trees, how far they have
 *   turned (`late`: days this kind comes later), leaves on the ground, spring green, cherry blossom on the trees, buds
 *   swelling, last year's leaves gone brown, petals in the air, wild flowers, dry grass, the season of fireflies, leaves coming down now
 */
export function seasonOf(tMs, lat, lon, elevM) {
    const a = Math.abs(lat), year = 365.2425, d = ((tMs / 864e5 - 10957 + (lat < 0 ? year / 2 : 0)) % year + year) % year, { zone } = climateOf(lat, lon, elevM), east = zone === 'east', mild = lon > -12 && lon < 14 && lat > 44 ? 4 : 0, up = elevM * 0.022;
    const bloom = (east ? 93 + (a - 35.6) * 4.4 : 90 + (a - 41) * 1.25 - mild) + up, out = bloom + (east ? -5 : zone === 'north' ? 18 : 4), gold = (east ? 327 - (a - 35.6) * 4 : 324 - (a - 40) * 2.4 + mild) - up;
    const hump = (from, to, soft, x = d) => smooth(from - soft, from + soft, x) * (1 - smooth(to - soft, to + soft, x));
    if (zone === 'tropic' || zone === 'warm') {
        const dry = parched(lat, lon, d), cool = 0.35 * smooth(25, 30, a) * (1 - hump(60, 335, 25));
        return { leaf: () => 1, turn: () => 0, fallen: 0.04, fresh: 0.15 * (1 - dry), bloom: 0, bud: 0, old: 0, petals: 0, flowers: 0.7 * (1 - 0.8 * dry), straw: max(0.1, 0.9 * dry, cool), warm: 1, dropping: 0.05 };
    }
    // Green lawns all winter: western Europe, Oregon to Vancouver, New Zealand, southern Chile.
    const ocean = elevM < 700 && (mild || inBox(lat, lon, -126, -121.5, 44, 53) || inBox(lat, lon, 165, 180, -48, -35) || inBox(lat, lon, -76, -71, -50, -38));
    return {
        leaf: (late = 0) => smooth(out + late * 0.4, out + 18 + late * 0.4, d) * (1 - smooth(gold - 4 + late, gold + 20 + late, d)),
        turn: (late = 0) => smooth(gold - 26 + late, gold + 4 + late, d),
        fallen: max(smooth(gold - 8, gold + 14, d), 0.55 * (1 - smooth(20, 80, d))),
        fresh: 1 - smooth(out + 22, out + 60, d),
        // (In western Europe the plums flower three weeks before the cherries.)
        bloom: hump(bloom - (mild ? 22 : 4.5), bloom + 6.5, 2),
        bud: smooth(out - 40, out + 4, d) * (1 - smooth(200, 201, d)),
        old: 1 - smooth(10, 100, d) + smooth(gold + 20, gold + 45, d),
        petals: hump(bloom - 1, bloom + 10, 2.5),
        flowers: hump(105, 275, 14, d - (a - 40)),
        straw: zone === 'mild' ? hump(165, 310, 30) * 0.85 : (ocean ? 0.2 : 0.75) * (1 - hump(85 + (a - 36) * 1.5, 325 - (a - 36) * 1.5, 22)),
        warm: hump(158, 238, 8),
        dropping: hump(gold - 12, gold + 16, 6),
    };
}
