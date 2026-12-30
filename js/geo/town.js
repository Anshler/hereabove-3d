/**
 * The fine shape of the sky view's town (geo/scenery.js, drawn by render/town.js): roofs and what stands on
 * them, balconies, signs, poles and wires, road paint, fences and street furniture.
 *
 * Outlines, heights and streets are the map's. This is decoration laid on them, chosen by region and seeded from map
 * coordinates (geo/anchor.js), so a place always looks the same, from every spot of it. A site has one viewer, who stays at its origin: faces
 * turned away from there are left out, a round post is one quad turned to it, and detail falls off with distance: things may
 * appear as one comes nearer, never go.
 *
 * Two meshes: `solid`, and `fine` (blended: wires, railings, lights; paint). Pure: worker and Node.
 * @module geo/town
 */
import { ringArea2 } from './mvt.js';
import { NOWHERE, cellKey, gridOf, hash as lots } from './anchor.js';
import { OLD, SKIN, alike } from './quarters.js';
import { hoistBeam, roofLife, wallLife } from './life.js';
import { furnish } from './things.js';
import { trimWall } from './trim.js';
import { park } from './parking.js';
import { footOf, kerbsideOf, thingOf } from './kerbside.js';
import { poseOn, setDown } from './solids.js';
import { STANDING, setFixture } from './fixtures.js';
import { ELSEWHERE } from './poi.js';
import { vehicle } from './vehicles.js';
import { buildWorks } from './works.js';
import { inside } from './lines.js';

const TAU = 2 * Math.PI, SECTORS = 8;
/** What hangs lower than this (m) nobody walks under. */
export const LOW = 2.1;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const hash = (x, y) => { const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return s - Math.floor(s); };
/** The façade shader's own draw for a building (hash1 of its seed byte): here only to match its colours. */
export const own = (b) => { const s = Math.floor(b.seed * 255), f = (v) => v - Math.floor(v), p = [f(s * 0.1031), f(3.1 * 0.1030), f(1.7 * 0.0973)], d = p[0] * (p[1] + 33.33) + p[1] * (p[0] + 33.33) + p[2] * (p[2] + 33.33); return f((p[0] + p[1] + 2 * d) * (p[2] + d)); };
/** An outline's area (m²). */
export const areaOf = (ring) => Math.abs(ringArea2(ring)) / 2;

/** Façades, wall skins and materials: numbers the shaders know (scenery.glsl.js, town.glsl.js). */
export const FACE = Object.freeze({ blank: 0, house: 1, flats: 2, office: 3, tower: 4, classic: 5, grid: 6, slab: 7 });
export { SKIN };
export const MAT = Object.freeze({ plain: 0, tiles: 1, seam: 2, slate: 3, skin: 4, sign: 5, vending: 6, fan: 7, lamp: 8, mirror: 9, signal: 10, solar: 11, ribs: 12, pane: 13, awning: 14, drift: 16, icicle: 17, coat: 18, rubber: 19, chrome: 20, glass: 21, lens: 22, cabin: 23 });
export const FINE = Object.freeze({ wire: 0, paint: 1, bars: 2, lid: 3, glow: 4, pool: 5, glass: 6, under: 7 });
/** A wall's flags beside its façade: tall ground floor, shopfront, balconies built, balconies painted (a house: its door), pitched roof above. */
export const BIT = Object.freeze({ tall: 8, shop: 16, balcony: 32, painted: 64, pitched: 128 });

/** How far each kind of detail reaches (m), per tier. `cars`: how far each of a vehicle's shapes, from the finest on (geo/vehicles.js); a tier with fewer of them begins further down. `foot`: the small things at the foot of a wall and at the kerb (geo/kerbside.js). */
export const REACH = Object.freeze({
    low: Object.freeze({ roofs: 420, parapet: 300, clutter: 0, relief: 0, street: 0, posts: 90, trim: 0 }),
    medium: Object.freeze({ roofs: 640, parapet: 420, clutter: 230, relief: 85, street: 110, posts: 160, trim: 0, cars: [9, 40, 110] }),
    high: Object.freeze({ roofs: 900, parapet: 640, clutter: 480, relief: 170, street: 175, posts: 220, trim: 24, cars: [9, 24, 75, 175], foot: 26 }),
    max: Object.freeze({ roofs: 1300, parapet: 900, clutter: 700, relief: 230, street: 230, posts: 260, trim: 85, cars: [15, 42, 105, 230], foot: 52 }),
});

// ---- what is usual where --------------------------------------------------------------------------

const rgb = (s) => s.split(' ').map((h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)));
const { tiles, seam, slate } = MAT;
/**
 * `pitched`: share of small houses with a pitched roof (kinds: gable, hip, shed; `deg`, `eave`: pitch, overhang; `cover`:
 * [material, colours]); `lane`: a side street's half width; `mansard`, `signs`, `blades`, … `balcony`: shares; `roofed`: of taller houses with a tiled
 * roof; `pave`: a paving stone's length and width (m), its spread of tones, the shift of every other row.
 */
const BASE = {
    pitched: 0, houseH: 9.5, houseA: 230, kinds: 'gh', deg: 28, eave: 0.45, cover: [[tiles, rgb('9a5a40 a8674a 8c4f3a')]], houses: rgb('d9d2c4 cbbfa9 e4ddcf b9b3a8 c9ae8e'), houseSkin: [0, 0, 0, 2],
    mids: rgb('cfc8ba d8d2c6 b9b2a6 c4ad92 a9a6a0'), midSkin: [0, 3, 1, 0], faces: [2, 3, 6, 2], mansard: 0, poles: '', lamp: 'arm', lane: 3.5, yellow: false, dash: [3, 6], signs: 0.15, blades: 0, fences: 0.25,
    tank: '', awnings: 0.2, chimneys: 0, balcony: 0.6, vending: false, left: false,
    roofed: 0, pave: [0.6, 0.6, 0.18, 0], hedges: 0.15, pots: 0.12, bikes: 0.1, bench: 'wood', tactile: false,
};
const REGIONS = {
    japan: { hedges: 0.3, pots: 0.4, bikes: 0.8, tactile: true, pave: [0.3, 0.3, 0.12, 0], pitched: 0.8, houseH: 10.5, houseA: 210, kinds: 'gghhs', deg: 25, eave: 0.55, lane: 2.6, left: true, poles: 'jp', signs: 0.8, blades: 0.55, fences: 0.8, tank: 'panel', awnings: 0.25, balcony: 0.85, vending: true, dash: [5, 5], faces: [2, 2, 3, 6, 2] },
    korea: { tactile: true, pots: 0.25, bikes: 0.25, pave: [0.4, 0.2, 0.26, 0.5], pitched: 0.35, houseH: 11, cover: [[tiles, rgb('4b5560 3f5f5a')], [seam, rgb('5b7280 7a4a40')]], poles: 'jp', signs: 0.8, blades: 0.5, fences: 0.6, tank: 'drum', lane: 3 },
    china: { tactile: true, bikes: 0.5, pitched: 0.4, cover: [[tiles, rgb('5a5f63 6e6a66')]], signs: 0.5, blades: 0.2, tank: 'steel' },
    seasia: { pots: 0.6, bikes: 0.35, pave: [0.3, 0.3, 0.24, 0], pitched: 0.45, houseH: 7, houseA: 160, kinds: 'gs', deg: 20, eave: 0.6, cover: [[tiles, rgb('a4553a 98503a b5674a')], [seam, rgb('5f7f93 8a4a40 7f8a8c 5a7a66')]], houses: rgb('ecd79a e6c772 d9dfc8 cfe0df f0ebdc e7b98f c9d6b4 f2ede0'), houseSkin: [0],
        mids: rgb('ecd9a4 e6cb84 d9dfc8 cfdedd f0ebdc e3bb96 c9d3b8 f2ede0'), midSkin: [0, 0, 0, 1], faces: [2, 2, 2, 3, 6], poles: 'jp', signs: 0.7, blades: 0.25, fences: 0.5, tank: 'steel', awnings: 0.7, balcony: 1, lane: 2.8 },
    southasia: { pots: 0.3, pave: [0.3, 0.3, 0.26, 0.5], poles: 'jp', tank: 'drum', awnings: 0.6, left: true, balcony: 0.8 },
    mediterranean: { roofed: 0.75, pots: 0.45, pave: [0.22, 0.15, 0.30, 0.5], pitched: 0.75, houseH: 11, houseA: 320, kinds: 'ghh', deg: 20, eave: 0.4, cover: [[tiles, rgb('b0714e a4623f bd8460 9c5c42')]], faces: [5, 5, 2, 5], lamp: 'lantern', awnings: 0.6, chimneys: 0.3, fences: 0.35 },
    france: { roofed: 0.6, hedges: 0.3, pots: 0.2, bikes: 0.2, pave: [0.26, 0.16, 0.22, 0.5], pitched: 0.85, deg: 38, cover: [[slate, rgb('5b6470 4f5863')], [tiles, rgb('8d5642 7f4c3b')]], houses: rgb('e6dcc6 d9cdb4 cbb795 efe8da'), houseSkin: [0, 6, 0], faces: [5, 5, 5, 5, 2], mansard: 0.85, lamp: 'lantern', awnings: 0.55, chimneys: 0.9, fences: 0.3 },
    britain: { roofed: 0.3, hedges: 0.6, pave: [0.9, 0.6, 0.20, 0.5], pitched: 0.95, houseH: 11, houseA: 260, kinds: 'ggh', deg: 38, eave: 0.3, cover: [[slate, rgb('5a5f69 6a6460')], [tiles, rgb('8a5240')]], faces: [5, 5, 3, 6], mansard: 0.25, lamp: 'lantern', chimneys: 0.95, left: true, fences: 0.5 },
    alps: { roofed: 1, pots: 0.35, pave: [0.24, 0.16, 0.24, 0.5], pitched: 1, houseH: 15, houseA: 480, kinds: 'g', deg: 22, eave: 1.15, cover: [[slate, rgb('6b6a68 77706a 5b5c5f')], [tiles, rgb('7c5344 6b4a3e')]], faces: [2, 5], chimneys: 0.8, balcony: 1, fences: 0.2 },
    iceland: { pitched: 0.95, pave: [0.4, 0.4, 0.14, 0.5], houseH: 11, houseA: 260, kinds: 'gggh', deg: 36, eave: 0.25, cover: [[seam, rgb('7e453e 4a5d6c 4a5058 55685a 6e7478 34383c')]], houses: rgb('e8e6e0 a35a4e 6d8797 d3bd86 7f9484 cfd6d8 e8e2d4 b98a70 b9c2c4'), houseSkin: [5, 5, 0], mids: rgb('e4e1d9 d6d3ca c3c6c6 d9c9a8'), midSkin: [0, 3, 5], faces: [5, 2, 3], chimneys: 0.4, fences: 0.45 },
    north: { roofed: 0.6, hedges: 0.5, bikes: 0.6, pave: [0.30, 0.30, 0.16, 0.5], pitched: 0.95, houseH: 11, houseA: 300, kinds: 'ggh', deg: 40, eave: 0.35, cover: [[tiles, rgb('8d4f3b 9b5a42 70463a')], [slate, rgb('4d535c 5c6068')], [seam, rgb('4c5259')]], houses: rgb('d9c9a8 b5654a e6dccb c9d0cc e4c98f'), houseSkin: [0, 2, 0, 4], mids: rgb('dcc8a4 c98f6a e0d6c2 c2c8bf d5b28a e4d3b4'), midSkin: [0, 0, 2], faces: [5, 5, 2, 3], mansard: 0.4, chimneys: 0.7, fences: 0.4 },
    america: { hedges: 0.4, pave: [1.5, 1.5, 0.09, 0], pitched: 0.97, houseH: 10, houseA: 520, kinds: 'gghh', deg: 27, eave: 0.5, lane: 4.6, yellow: true, dash: [3, 9], cover: [[slate, rgb('5a5550 6a625a 4d4e52 7a6a5c 58606a')]], faces: [6, 3, 5, 2], poles: 'na', lamp: 'cobra', chimneys: 0.45, fences: 0.35, balcony: 0.35 },
    latin: { pots: 0.35, pave: [0.4, 0.4, 0.20, 0], pitched: 0.35, houseH: 7.5, poles: 'na', tank: 'drum', yellow: true, fences: 0.6, awnings: 0.4 },
    oceania: { hedges: 0.4, pave: [0.4, 0.4, 0.12, 0.5], pitched: 0.95, houseA: 420, kinds: 'hhg', deg: 25, lane: 4.2, poles: 'na', left: true, fences: 0.5 },
    // White cubes under a blue sky; earthen walls and flat roofs.
    aegean: { pots: 0.7, pave: [0.55, 0.42, 0.22, 0.4], pitched: 0.08, houseH: 9, cover: [[tiles, rgb('b0714e a4623f')]], houses: rgb('f6f4ee f1efe8 f8f6f2 efe6d6'), mids: rgb('f3f1ea f6f4ee e9e2d4'), midSkin: [0], faces: [1, 2], lamp: 'lantern', awnings: 0.5, fences: 0.5 },
    maghreb: { pots: 0.15, pitched: 0.03, houseH: 9, faces: [2, 2, 3], tank: 'drum', awnings: 0.4, balcony: 0.4, fences: 0.7 },
    cape: { pitched: 0.7, hedges: 0.3, houseA: 420, kinds: 'hhg', deg: 27, lane: 4, cover: [[tiles, rgb('8a4c3c 6d625c')], [seam, rgb('5d666e 6e7478')]], houses: rgb('efeae0 e4dccb d9c4a4 c9d3d4'), houseSkin: [0, 0, 2], mids: rgb('e6dfd0 cfc4b2 b98d72'), midSkin: [0, 2, 3], poles: 'na', left: true, fences: 0.7, tank: 'drum' },
    world: { tank: 'drum' },
};
/** [region, south, north, west, east]: the first box that holds the place. */
const WHERE = [
    ['japan', 30, 46, 129.3, 146], ['japan', 24, 30, 123, 131.5], ['korea', 33, 43, 124, 129.3], ['korea', 21.8, 25.4, 119.9, 122.1],
    // India and its neighbours up to the Himalaya, step by step; the south coast of China and Hainan, down to where Vietnam begins.
    ['southasia', 5, 31.5, 61.5, 79], ['southasia', 31.5, 36.5, 70, 78.2], ['southasia', 5, 30.2, 79, 81.5], ['southasia', 5, 28.6, 81.5, 86], ['southasia', 5, 27.98, 86, 92], ['southasia', 23.9, 28, 92, 95],
    ['china', 18, 23.4, 108.5, 118.5], ['china', 22, 23.4, 106.9, 108.5], ['seasia', -11, 23.4, 92, 127], ['china', 18, 54, 73.5, 135],
    ['aegean', 35, 38.4, 23.6, 28.4], ['maghreb', 15, 35.9, -17.5, 11.5], ['maghreb', 12, 32.5, 11.5, 60], ['cape', -35.2, -21, 15, 33.5],
    ['iceland', 63, 67, -25, -13], ['britain', 49.8, 61, -11, 1.9], ['alps', 45.7, 47.8, 5.9, 14.5], ['mediterranean', 30, 45.7, -10, 36.5], ['france', 45.7, 51.3, -5, 5.9], ['north', 45.7, 71.5, 1.9, 60],
    ['america', 25, 72, -170, -52], ['latin', -56, 32, -118, -34], ['oceania', -48, -10, 112, 180],
];
/**
 * Where one drives on the left though the building does not say so, and on the right though it does: boxes of south, north, west, east. Thailand and its south; Malaysia, Singapore and Indonesia; Hong Kong and Macau;
 * Uganda, Kenya, Tanzania, Zambia, Malawi, Mozambique, Zimbabwe, Botswana, Namibia; islands: Mauritius, the Seychelles, Cyprus, Malta, the Channel, the Antilles that were British, Fiji; Guyana and Surinam.
 * The other way: Calais and Picardy, the Russian Far East, New Caledonia and Vanuatu.
 */
const boxes = (s) => s.trim().split(/\s*;\s*/).map((b) => b.split(/\s+/).map(Number));
const LEFT = boxes(`5.6 9.9 98.2 102.2; 9.9 18 98.54 101; 18 20.44 97.9 100.4; 14.35 17.9 101 104.73; 14.4 15.9 104.7 105.3; 11.6 14.35 101 102.53; 0.8 7.4 99.5 104.6; -11 0.8 95 105; 0.8 6 95 99.5; -11 -5.5 105 127;
    -4.5 7.4 108.5 119.5; -6 4.8 118.5 131; -11 0.5 127 156; 22.1 22.525 113.82 114.45; 22.1 22.215 113.525 113.6; -1.4 4.2 29.6 34; -4.7 4.6 34 41.9; -11.7 -1 30.9 40.5; -18 -12.35 22 33.7; -12.35 -8.2 28.9 33.7; -17.1 -9.3 32.7 35.9;
    -26.9 -10.4 32 40.9; -22.4 -15.6 25.2 33.1; -28.9 -17 11.7 25.3; -26.9 -17.8 20 29.4; -20.6 -19.9 57.2 57.9; -10.5 -3.5 46 56.5; 34.5 35.75 32.2 34.65; 35.75 36.1 14.1 14.65; 49.1 49.8 -2.75 -1.95; 17.6 18.6 -78.5 -76.1;
    19.2 19.8 -81.5 -79.6; 22.8 27.3 -79.4 -73.5; 21.2 22.1 -72.6 -71; 17.6 18.8 -65.1 -64.2; 18.14 18.65 -63.2 -62.9; 16.65 17.8 -62.9 -61.6; 15.2 15.65 -61.5 -61.2; 10 14.12 -61.93 -59.4; 1.2 8.6 -61 -54; 32.2 32.5 -65 -64.6;
    -52.5 -51 -61.5 -57.6; -22 -13 -180 -171`), RIGHT = boxes('49.8 51.02 1.4 1.9; 49.8 50.4 -2 1.9; 42 46 129.3 139; -23.5 -12.5 158 171.5');
const among = (list, lat, x) => list.some(([s, n, w, e]) => lat >= s && lat <= n && x >= w && x <= e);
/** What building and streets usually look like at a place. */
export function regionOf(lat, lon) {
    const x = ((lon + 180) % 360 + 360) % 360 - 180, name = WHERE.find(([, s, n, w, e]) => lat >= s && lat <= n && x >= w && x <= e)?.[0] ?? 'world';
    // Manhattan's wooden tanks are too well known to leave out.
    const york = name === 'america' && lat > 40.4 && lat < 41 && x > -74.3 && x < -73.6;
    const own = { ...BASE, ...REGIONS[name], ...(york && { tank: 'wood', poles: '' }), name, south: lat >= 0 ? -1 : 1 };
    own.left = own.left ? !among(RIGHT, lat, x) : among(LEFT, lat, x);
    return own;
}

// ---- the ground plan ------------------------------------------------------------------------------

const GN = 1536, GC = 1.5;
/** A hedge's leaves (geo/flora.js) stand out so far (m) over its top and its sides. */
const LEAVES = 0.3;
/** Beyond this (m) streets keep their usual width and walls do not look for neighbours and streets. */
const FAR = 750;
/** Within this (m) of where one arrived the first glimpse of the place (scenery.js FIRST) knows all there is: what is judged by this ground alone stays as it was first seen. */
const KNOWN = 400;
/** A street's rank on the plan: 1 on foot, 2 lane, 3 main. */
const RANK = { path: 1, pedestrian: 1, track: 1, service: 2, minor: 2, tertiary: 3, secondary: 3, primary: 3, trunk: 3 };
/**
 * The plan at 1.5 m: how high buildings stand (m), what street runs there and where there is water.
 * @param {Function} fill scenery.js fillRings
 * @param {object} [land] the frame's anchor: the plan's cells lie on the map
 */
export function groundPlan(map, fill, land = NOWHERE) {
    const { cell, u, v } = gridOf(land, GN, GC), tall = new Uint8Array(GN * GN), way = new Uint8Array(GN * GN), wet = new Uint8Array(GN * GN), track = map.rails?.some((r) => !r.up) ? new Uint8Array(GN * GN) : null;
    if (track) for (const r of map.rails) if (!r.up) for (const q of r.segs) if (Math.hypot(q.line[0], q.line[1]) < FAR + q.line[4]) fill(band(...q.line, 1.7), GN, cell, (i) => { track[i] = 1; }, u, v);
    for (const r of map.water ?? []) fill(r, GN, cell, (i) => { wet[i] = 1; }, u, v);
    for (const b of map.buildings) { const h = clamp(b.h, 1, 255); fill(b.rings, GN, cell, (i) => { if (h > tall[i]) tall[i] = h; }, u, v); }
    const at = (a, x, y) => { const i = Math.floor(x / cell + u), j = Math.floor(y / cell + v); return i < 0 || j < 0 || i >= GN || j >= GN ? 0 : a[j * GN + i]; };
    // Rails and roads that run up in the air: how much room is under them (in half metres). Poles, lamps and trees have to know.
    let hangs = null;
    const hang = ({ segs, half }, wide, room) => { for (const { from, line: [ax, ay, bx, by, l] } of segs) if (Math.hypot(ax, ay) < FAR + l) for (let t = 0, n = Math.max(1, Math.ceil(l / 12)); t < n; t++) { const p = t / n, q = (t + 1) / n, h = clamp(Math.ceil(2 * Math.min(room(from + l * p), room(from + l * q))), 1, 255); hangs ??= new Uint8Array(GN * GN); fill(band(ax + (bx - ax) * p, ay + (by - ay) * p, ax + (bx - ax) * q, ay + (by - ay) * q, l / n, half + wide), GN, cell, (i) => { if (!hangs[i] || h < hangs[i]) hangs[i] = h; }, u, v); } };
    for (const r of map.rails ?? []) if (r.up) hang(r, 1.2, (s) => r.up(s) - 2);
    for (const r of map.high ?? []) hang(r, 1, (s) => r.high.z(s) - r.high.under(s) - 1.9);
    return {
        /** How high (m) there is room over the ground there: Infinity under the sky. */
        room: (x, y) => { const h = hangs ? at(hangs, x, y) : 0; return h ? h / 2 : Infinity; },
        /** Outlines of what keeps the rain off the ground (geo/scenery.js soakMap). */
        dry: [],
        height: (x, y) => at(tall, x, y), way: (x, y) => at(way, x, y), wet: (x, y) => at(wet, x, y),
        /** Do rails lie there? Nothing may stand on them. */
        rail: (x, y) => track !== null && at(track, x, y) > 0,
        /** Draws the streets in, once their widths are known (fitStreets). */
        lay() { for (const q of map.roads) { const k = RANK[q.cls] ?? 0; if (k && !q.bridge && !(q.line && Math.hypot(q.line[0], q.line[1]) > FAR + q.line[4])) fill(q.rings, GN, cell, (i) => { if (k > way[i]) way[i] = k; }, u, v); } },
    };
}

/** A street segment's outline, reaching half its width past both ends so bends close. */
export function band(ax, ay, bx, by, l, half) {
    const ux = (bx - ax) / l * half, uy = (by - ay) / l * half, c = 0.5;
    return [[ax - ux * c - uy, ay - uy * c + ux, bx + ux * c - uy, by + uy * c + ux, bx + ux * c + uy, by + uy * c - ux, ax - ux * c + uy, ay - uy * c - ux]];
}

/** The map gives no widths: a street is as wide as usual for its class and region, or as the houses beside it leave room for. */
export function fitStreets(map, plan, st, land = NOWHERE) {
    for (const { cls, half, rank, segs: S } of map.ways) {
        const usual = cls === 'minor' ? st.lane : half, least = Math.min(usual, rank === 3 ? 3 : 1.4);
        const known = [], free = S.map(({ line: [ax, ay, bx, by, l] }, k) => {
            const nx = -(by - ay) / l, ny = (bx - ax) / l, n = Math.min(8, Math.ceil(l / 7)), near = [], far = [];
            if (Math.hypot(ax, ay) > FAR + l) return usual;
            for (let i = 0; i < n; i++) {
                const t = (i + 0.5) / n, x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
                let d = 0.6;
                while (d < usual + 1.2 && !plan.height(x + nx * d, y + ny * d) && !plan.height(x - nx * d, y - ny * d)) d += 0.6;
                (land.off(x, y) < KNOWN ? near : far).push(d - 0.9);
            }
            const got = near.length ? near : far;
            known[k] = near.length > 0;
            return clamp(got.sort((a, b) => a - b)[got.length >> 2], least, usual);
        });
        S.forEach((q, i) => {
            const beside = (j) => (free[j] === undefined || (known[i] && !known[j]) ? free[i] : free[j]);
            q.half = Math.min(free[i], 0.25 * (beside(i - 1) + 2 * free[i] + beside(i + 1)));
            q.rings = band(...q.line, q.half);
        });
    }
}

// ---- buildings ------------------------------------------------------------------------------------

/** The tightest rectangle round an outline: centre, long axis, half sizes, and how much of it is filled. */
export function boxOf(ring, area) {
    const m = ring.length / 2;
    let best = null, least = Infinity;
    for (let e = 0; e < m; e += Math.ceil(m / 48)) {
        const f = (e + 1) % m, l = Math.hypot(ring[2 * f] - ring[2 * e], ring[2 * f + 1] - ring[2 * e + 1]);
        if (l < 0.8) continue;
        const ux = (ring[2 * f] - ring[2 * e]) / l, uy = (ring[2 * f + 1] - ring[2 * e + 1]) / l;
        let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
        for (let j = 0; j < m; j++) {
            const x = ring[2 * j] * ux + ring[2 * j + 1] * uy, y = ring[2 * j + 1] * ux - ring[2 * j] * uy;
            if (x < a0) a0 = x;
            if (x > a1) a1 = x;
            if (y < b0) b0 = y;
            if (y > b1) b1 = y;
        }
        const s = (a1 - a0) * (b1 - b0);
        if (s < least - 0.01) { least = s; best = [ux, uy, (a0 + a1) / 2, (b0 + b1) / 2, (a1 - a0) / 2, (b1 - b0) / 2]; }
    }
    if (!best) return null;
    const [ux, uy, a, c, hx, hy] = best, box = { x: a * ux - c * uy, y: a * uy + c * ux, fill: area / Math.max(least, 1e-3) };
    return Object.assign(box, hx > hy - 1e-3 ? { ux, uy, hx, hy } : { ux: -uy, uy: ux, hx: hy, hy: hx });      // (a square's axis must not hang on a rounding)
}

/** An outline without its smallest jogs, which a roof's edge passes over; null when nothing is left. */
function tidy(ring) {
    let r = ring;
    for (let i = 0; i < r.length && r.length >= 8;) {
        const n = r.length, p = (i + n - 2) % n, q = (i + 2) % n, ax = r[i] - r[p], ay = r[i + 1] - r[p + 1], bx = r[q] - r[p], by = r[q + 1] - r[p + 1];
        if (Math.hypot(ax, ay) > 0.5 && Math.abs(ax * by - ay * bx) > 0.3 * Math.hypot(bx, by)) { i += 2; continue; }
        r = [...r.slice(0, i), ...r.slice(i + 2)];
        i = 0;
    }
    return r.length >= 6 ? r : null;
}

/**
 * An outline with each wall moved inward by `d` (one distance, or one per wall), corner for corner. Null where it
 * would fold over itself, unless `any`.
 */
export function inset(ring, d, any = false) {
    const m = ring.length / 2, out = new Array(2 * m), by = (i) => (typeof d === 'number' ? d : d[i]);
    for (let i = 0; i < m; i++) {
        const p = (i + m - 1) % m, q = (i + 1) % m, x = ring[2 * i], y = ring[2 * i + 1];
        let ax = x - ring[2 * p], ay = y - ring[2 * p + 1], bx = ring[2 * q] - x, by2 = ring[2 * q + 1] - y;
        const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by2);
        if (la < 0.05 || lb < 0.05) return null;
        ax /= la; ay /= la; bx /= lb; by2 /= lb;
        const c = ax * by2 - ay * bx, k = 1 + ax * bx + ay * by2, da = by(p), db = by(i);
        if (k < 0.25) return null;
        if (Math.abs(c) < 0.05) { out[2 * i] = x - (ay + by2) * da / k; out[2 * i + 1] = y + (ax + bx) * da / k; } else { out[2 * i] = x + (bx * da - ax * db) / c; out[2 * i + 1] = y + (by2 * da - ay * db) / c; }
    }
    for (let i = 0; i < m && !any; i++) {                              // every wall keeps its direction
        const j = (i + 1) % m;
        if ((out[2 * j] - out[2 * i]) * (ring[2 * j] - ring[2 * i]) + (out[2 * j + 1] - out[2 * i + 1]) * (ring[2 * j + 1] - ring[2 * i + 1]) <= 0) return null;
    }
    return out;
}

export const pick = (list, k) => list[Math.min(list.length - 1, Math.floor(k * list.length))];
const STOREY = [3, 2.85, 2.95, 3.7, 3.9, 3.35, 3.35, 2.8], BAY = [3, 3.4, 3.3, 3.6, 3.0, 2.7, 3.4, 3.2];
/** Colours people write by name on a map (building:colour), those that come up; the names are the web's. */
const NAMED = new Map('white fff,black 000,gray 808080,grey 808080,brown a52a2a,red f00,beige f5f5dc,yellow ff0,maroon 800000,tan d2b48c,silver c0c0c0,green 008000,blue 00f,orange ffa500,pink ffc0cb,olive 808000,lightgray d3d3d3,lightgrey d3d3d3,darkgray a9a9a9,darkgrey a9a9a9,dimgray 696969,dimgrey 696969,slategray 708090,slategrey 708090,lightslategray 789,gainsboro dcdcdc,whitesmoke f5f5f5,ivory fffff0,linen faf0e6,cream fffdd0,cornsilk fff8dc,wheat f5deb3,bisque ffe4c4,antiquewhite faebd7,navajowhite ffdead,moccasin ffe4b5,peachpuff ffdab9,khaki f0e68c,palegoldenrod eee8aa,lemonchiffon fffacd,lightyellow ffffe0,gold ffd700,goldenrod daa520,darkgoldenrod b8860b,sandybrown f4a460,burlywood deb887,peru cd853f,chocolate d2691e,sienna a0522d,saddlebrown 8b4513,rosybrown bc8f8f,firebrick b22222,indianred cd5c5c,darkred 8b0000,lightcoral f08080,salmon fa8072,darksalmon e9967a,lightsalmon ffa07a,coral ff7f50,tomato ff6347,darkgreen 006400,seagreen 2e8b57,lightblue add8e6,steelblue 4682b4,skyblue 87ceeb'
    .split(',').map((s) => s.split(' ')));
/** A mapped colour as bytes, or null. */
export function colourOf(v) {
    if (!v) return null;
    let c = NAMED.get(String(v).toLowerCase().replace(/[ _-]/g, '')) ?? (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v)?.[1]);
    if (c?.length === 3) c = [...c].map((x) => x + x).join('');
    return c ? rgb(c)[0] : null;
}
/** Skins of wood, earth and rubble. */
const WILD = [4, 8, 9, 10, 14, 15, 18].reduce((s, k) => s | (1 << k), 0);
const ZINC = rgb('666b72 73787e 5e646b 7d8186'), TOWERS = rgb('c9d2d8 b8c3cb d9dcdb 9fb0bd a8a49c e0ddd4 8794a0');
/** The windowless strip under a wall's top; the ground floor's height in storeys under shops. The façade shader has the same. */
const capOf = (H, pitched) => (pitched ? 0.25 : clamp(0.05 * H, 0.35, 0.9) + 0.25), GROUND = 1.3;

/**
 * Decides what a building is: façade, skin, colour, storeys, roof (`eaves`: top of the walls; `deck`: a flat roof behind
 * its parapet; `base`, `runs`: a pitched one's outline and how far in each side slopes, 0 for a gable). Heights stay
 * the mapped ones; an estimated house grows by its roof.
 */
export function dress(b, st, reach) {
    st = b.st ?? st;
    const H0 = b.h - b.min, r = (k) => hash(b.seed * 977 + 3, k), ring = b.rings[0], shed = H0 < 3.4 || b.area < 15,
        // (On an American main street the shops stand in brick, under flat roofs, however low they are.)
        main = st.name === 'america' && !!b.wares && /^(old|row|block)$/.test(st.quarter), house = !shed && !main && H0 <= st.houseH && b.area <= st.houseA, small = house || shed, key = b.key ?? r(17);
    /** Between the houses of a village a large low building is a barn. */
    const barn = !small && H0 < 11 && b.area < 1500 && (st.quarter === 'village' && b.sparse !== false && !b.wares || st.quarter === 'farm');
    // (In a village or a small town what is larger has walls and a roof of its own, but no storeys of flats or offices.)
    const homely = !!st.homely && !main && H0 <= 14.5 && b.area <= 900;
    b.face = shed || barn ? FACE.blank : (house || homely) && st.quarter !== 'works' ? FACE.house : main && H0 <= 14.5 ? FACE.classic : H0 > 48 ? (st.quarter === 'slab' ? pick(st.faces, r(1)) : pick([4, 4, 3, 6], r(1))) : H0 < 8 && b.area > 900 && st.quarter !== 'works' ? pick([3, 6], r(1)) : alike(st.faces, key, r(1));
    if (b.great) b.face = FACE.classic;
    else if (b.pylon) b.face = FACE.blank;
    else if (b.face === FACE.classic && H0 > 32) b.face = FACE.grid;
    // What it is built of, and in which of the colours that come in: the neighbours' choice, mostly.
    const walls = (small ? st.hw : barn ? st.barn : st.mw) ?? [[pick(small ? st.houseSkin : st.midSkin, r(2)), small ? st.houses : st.mids]], [skin, tones] = shed && r(2) < 0.5 ? st.barn?.at(-1) ?? walls[0] : pick(walls, r(16) > 0.93 ? r(2) : ((key * 1.7 + 0.35 * r(2)) % 1) ** 1.5);
    b.skin = b.face === FACE.tower ? SKIN.panel : skin;
    if ((b.great || b.pylon) && b.skin !== SKIN.brick) b.skin = SKIN.stone;
    if (b.skin === SKIN.peeled && (H0 > 17 || b.area > 1800)) b.skin = SKIN.stucco;      // (nobody lets so much of it go)
    if ((H0 > 15 || (b.area > Math.max(st.houseA, 600) && !barn)) && WILD & (1 << b.skin)) b.skin = pick([SKIN.stucco, SKIN.brick, SKIN.concrete], r(18));      // (of wood, earth and rubble nobody builds so high or so large)
    let c = b.face === FACE.tower ? pick(TOWERS, r(3)) : alike(tones, (key * 2.9) % 1, r(3));
    b.wear = clamp((st.wear ?? 1) + (r(13) < 0.2 ? -1 : r(13) > 0.82 ? 1 : 0), 0, 3);
    b.sale = !!st.life && !barn && !b.great && !b.pylon && b.min === 0 && r(15) < st.life.sale;
    // Leaning toward a mapped colour; what somebody has drawn in parts has very much his.
    const said = colourOf(b.colour);
    if (said) c = said.map((v, i) => c[i] + (v - c[i]) * (b.part ? 0.85 : 0.55));
    b.rgb = shade(c, 0.90 + 0.16 * r(4));
    // Shops where the map has them; made up only in districts whose shops nobody has mapped (geo/poi.js), and never in what somebody has drawn part by part: a palace has no shop windows.
    const trade = b.quiet || (b.trade && !/^(old|row|block)$/.test(st.quarter)) ? 0.03 : b.trade ? Math.min(b.trade * st.signs / 0.4, 0.3) : house ? st.signs * 0.15 : b.st ? st.signs * (b.row ? 1.2 : 0.9) : 0.35 + 0.6 * st.signs;
    b.shop = !shed && !b.great && !b.pylon && b.min === 0 && !(b.part && (!b.wares || H0 < 8)) && (b.wares ? H0 > 3.3 : H0 > 5.5 && r(5) < trade);
    b.roof = 'flat';
    b.eaves = b.deck = b.top;
    let q = b.box = b.dist < (b.area < 700 ? reach.roofs : reach.clutter) ? boxOf(ring, b.area) : null;
    // (In a row the ridge runs along the street, except where gables face it.)
    if (q && b.row && !(st.kinds === 'g' && st.deg > 42) && Math.abs(q.ux * b.row[0] + q.uy * b.row[1]) < 0.7) q = b.box = { ...q, ux: -q.uy, uy: q.ux, hx: q.hy, hy: q.hx };
    const simple = b.min === 0 && b.dist < reach.roofs && ring.length < 100;
    /** A roof of this kind over `base`, sloping at `pitch` for `run` metres. */
    const put = (roof, base, runs, run, pitch, cover) => {
        const rise = roof === 'm' ? 2.65 : Math.min(pitch * run, 0.42 * H0);
        if (b.storeys && roof !== 'm') { b.h = 0.35 + 2.85 * b.storeys + rise; b.top += b.h - H0; }
        Object.assign(b, { roof, base, runs, rise, pitch: roof === 'm' ? 0 : rise / run, eaves: b.top - rise - (roof === 'm' ? 0.35 : 0), cover: cover[0], tileRgb: alike(cover[1], (key * 3.7) % 1, r(10)), old: cover[2] ?? 0 });
        b.deck = b.eaves;
    };
    const cover = pick(st.cover, b.st ? (0.55 * key + 0.45 * r(9)) ** 1.6 : r(9) * r(9));
    // Taller houses under tiles: south of the Alps every old street has them.
    const tiled = !small && H0 < 27 && b.area < 2600 && b.face !== FACE.tower && r(12) < st.roofed && !(b.face === FACE.classic && r(6) < st.mansard);
    const tan = Math.min(Math.tan((st.deg + 8 * ((b.row ? 0.5 : r(8)) - 0.5)) * Math.PI / 180), tiled ? (st.deg > 42 ? 0.95 : 0.5) : 9);
    if (simple && q && b.rings.length === 1 && q.fill > 0.86 && q.hy > 1.7 && q.hy < 9 && (tiled ? q.fill > 0.93 : (house || (shed && b.area > 9) || barn) && (b.row ? alike([0, 0.25, 0.5, 0.75, 0.99], key, r(6)) : r(6)) < (barn ? 1 : st.pitched))) {
        const kind = shed ? 's' : b.row ? (st.kinds.includes('g') ? 'g' : 's') : q.fill < 0.965 ? 'h' : pick(st.kinds, r(7)), hx = q.hx, hy = q.hy, s = b.seed < 0.5 ? 1 : -1;
        const P = (a, c) => [q.x + s * (q.ux * a - q.uy * c), q.y + s * (q.uy * a + q.ux * c)];
        put(kind, [[...P(-hx, -hy), ...P(hx, -hy), ...P(hx, hy), ...P(-hx, hy)]], [{ g: [hy, 0, hy, 0], h: [hy, hy, hy, hy], s: [2 * hy, 0, 0, 0] }[kind]], kind === 's' ? 2 * hy : hy, kind === 's' ? 0.35 * tan : tan, cover);
    } else if (simple && (tiled || (b.face === FACE.classic && H0 > 11 ? r(6) < st.mansard : ((house && r(6) < st.pitched) || barn) && b.area > 30))) {
        // Any other outline: slopes that follow it up to a small flat top; steep and high on old town houses.
        const m = b.face === FACE.classic && !tiled, base = b.rings.map(tidy), run = base.every(Boolean) && (m ? [1.5, 1, 0.6] : [5, 3.6, 2.7, 2, 1.4, 1]).find((d) => base.every((o) => inset(o, d)));
        if (run) put(m ? 'm' : 't', base, base.map(() => run), run, tan, m ? [seam, ZINC] : cover);
    }
    if (b.roof === 'flat' && b.dist < reach.parapet && b.min < b.h - 3 && !shed) { b.par = clamp(0.05 * H0, 0.35, 0.9); b.deck = b.top - b.par; }
    const H = b.eaves - (b.top - b.h) - b.min;
    b.flat = b.st ? pick(st.decks, r(14)) : 0;
    b.floors = shed ? 1 : clamp(Math.round((H - capOf(H, b.roof !== 'flat')) / STOREY[b.face] + 1 - (b.shop ? GROUND : 1)), 1, 250);
}

/** How far a point is from a wall (m). */
function near(p, x, y, x2, y2, L) {
    const t = clamp(((p.x - x) * (x2 - x) + (p.y - y) * (y2 - y)) / (L * L), 0, 1);
    return Math.hypot(x + (x2 - x) * t - p.x, y + (y2 - y) * t - p.y);
}

/** What lies in front of a wall's middle, seen from (mx, my) along its normal: the highest rank of a street before the next house. */
function frontOf(plan, mx, my, nx, ny) {
    let front = 0;
    for (let d = 2.5; d < 16; d += 1.5) { if (plan.height(mx + nx * d, my + ny * d) > 3) break; front = Math.max(front, plan.way(mx + nx * d, my + ny * d)); }
    return front;
}
/**
 * On a slope a house has one ground floor, and it is where its way in is: level with the pavement before its street side (or, where it has none, with the middle of the ground round it). Below that its walls go on down
 * plain, `deepest`: to its lowest corner. Its eaves are not under the street either: what it was measured from may lie far down behind it. `foot`: the ground (x, y).
 */
export function setSills(buildings, plan, foot) {
    plan.foot = foot;
    for (const b of buildings) {
        if (b.look || b.foot || b.on || b.pier || b.pylon || b.min > 0 || b.ghost) continue;
        const r = b.rings[0], n = r.length, at = [];
        for (let i = 0; i < n; i += 2) at.push(foot(r[i], r[i + 1]));
        at.sort((p, q) => p - q);
        if (at[at.length - 1] - at[0] < 0.3) continue;
        let best = 0, sill = at[at.length >> 1];
        for (let i = 0; i < n && b.dist < FAR; i += 2) {
            const j = (i + 2) % n, x = r[i], y = r[i + 1], L = Math.hypot(r[j] - x, r[j + 1] - y);
            if (L < 3) continue;
            const nx = (r[j + 1] - y) / L, ny = (x - r[j]) / L, mx = (x + r[j]) / 2, my = (y + r[j + 1]) / 2, k = frontOf(plan, mx, my, nx, ny) * 100 + Math.min(L, 60);
            if (k > best && k >= 100) { best = k; sill = foot(mx + nx * 0.7, my + ny * 0.7); b.door = x; }
        }
        b.deepest = b.low;
        b.low = Math.max(b.low, sill);
        b.top = Math.max(b.top, b.low + 0.75 * b.h);
    }
}

/**
 * One wall's façade: [bays, floors, façade + BIT flags, skin]. Blank where a neighbour stands against it; a shop
 * where it faces a main street; balconies toward the Sun or the street; `front`: the rank of the street it faces.
 */
export function wallOf(b, x, y, x2, y2, L, plan, st, reach, out) {
    st = b.st ?? st;
    const life = b.great || b.pylon ? null : st.life;
    const nx = (y2 - y) / L, ny = (x - x2) / L, mx = (x + x2) / 2, my = (y + y2) / 2;
    let kind = b.face, bits = (b.shop ? BIT.tall : 0) | (b.roof === 'flat' ? 0 : BIT.pitched), front = 0, party = 0;
    if (b.dist < FAR && kind !== FACE.blank) {
        for (const t of [-0.3, 0, 0.3]) if (plan.height(mx + (x2 - x) * t + nx * 1.8, my + (y2 - y) * t + ny * 1.8) > (b.on ? 0.4 * b.on.h : 0) + 0.6 * b.h) party++;
        if (party < 2) front = frontOf(plan, mx, my, nx, ny);
    }
    // (Where one row ends its last house shows a bare side, and what was once painted on it.)
    const side = !front && !!b.row && Math.abs(nx * b.row[0] + ny * b.row[1]) > 0.8;
    if (party > 1 || L < 1.7 || side) kind = FACE.blank;
    if (kind === FACE.blank && b.face !== FACE.blank && L > 6 && b.eaves - b.low > 6.5 && life && hash(b.seed, 8.3) < life.ad * 1.6) bits |= BIT.painted;
    if (kind !== FACE.blank) {
        // (Where the street climbs over its floor a wall has no shop window.)
        if (b.shop && L > (b.wares ? 2.4 : 3.2) && !(b.deepest !== undefined && plan.foot && Math.max(plan.foot(x, y), plan.foot(x2, y2)) > b.low + 1.3) && (b.wares ? front > 0 || b.wares.some((p) => near(p, x, y, x2, y2, L) < 2.5) : front === 3 || (front && b.seed < 0.5))) bits |= BIT.shop;
        if (kind === FACE.flats && L > 4.5 && hash(b.seed, 6.6) < st.balcony && (ny * st.south > 0.3 || front > 1)) bits |= b.near < reach.relief && !b.on ? BIT.balcony : BIT.painted;
        // A house's way in: in the first of its walls that faces a street.
        if (kind === FACE.house && front && L > 3 && !(bits & BIT.shop) && (b.door ??= x) === x) bits |= BIT.painted;      // (a shop has a door of its own)
    }
    // (Seven bits of bays, and whether iron bars are before the windows; the same for floors, and whether the house is empty.)
    out[0] = kind === FACE.blank ? 0 : clamp(Math.round(L / BAY[kind]), 1, 127) + (life && (kind === FACE.house || kind === FACE.flats || kind === FACE.classic) && hash(b.seed, 9.1) < life.grille ? 128 : 0);
    out[1] = kind === FACE.tower ? b.floors : Math.min(b.floors, 127) + (b.sale ? 128 : 0);
    out[2] = kind | bits;
    // Three bits of skin, shutters (folded back, or rolled down some way), two more of skin, two of wear.
    const shut = kind === FACE.classic ? st.awnings > 0.5 && b.seed > 0.55 : (kind === FACE.house || kind === FACE.flats || kind === FACE.slab) && !!life && hash(b.seed, 9.7) < life.roll;
    out[3] = (b.skin & 7) | (shut ? 8 : 0) | ((b.skin & 24) << 1) | ((b.wear ?? 1) << 6);
    out.front = front;
    return out;
}

// ---- meshes ---------------------------------------------------------------------------------------

const grown = (a, n) => { const b = new a.constructor(n); b.set(a); return b; };
/** A growing indexed mesh in SECTORS + 1 groups. Normals may point either way: the shader turns them to the eye. */
export class Sheet {
    constructor() {
        this.n = 0;
        this.cap = 1 << 14;
        this.pos = new Float32Array(3 * this.cap);
        this.nor = new Int8Array(4 * this.cap);
        this.tone = new Uint8Array(4 * this.cap);
        this.uv = new Int16Array(2 * this.cap);
        this.runs = Array.from({ length: SECTORS + 1 }, () => ({ a: new Uint32Array(3072), n: 0 }));
        this.run = this.runs[0];
        this.as([200, 200, 200]);
    }

    /** What follows stands round (x, y) within r metres: its group, by azimuth, or the near one if it could span two. */
    at(x, y, r) {
        this.run = this.runs[r > 0.3 * Math.hypot(x, y) ? SECTORS : Math.floor((((Math.atan2(x, y) / TAU) % 1 + 1) % 1) * SECTORS) % SECTORS];
        return this;
    }

    /** Colour (sRGB), material and its parameter (0…127) of what follows. */
    as(c, mat = 0, par = 0) { this.c = c; this.mat = mat; this.par = par; return this; }

    vert(x, y, z, nx, ny, nz, u, v) {
        if (this.n === this.cap) {
            this.cap *= 2;
            for (const [k, w] of [['pos', 3], ['nor', 4], ['tone', 4], ['uv', 2]]) this[k] = grown(this[k], w * this.cap);
        }
        const i = this.n, p = 3 * i, q = 4 * i, c = this.c;
        this.pos[p] = x; this.pos[p + 1] = y; this.pos[p + 2] = z;
        this.nor[q] = nx * 127; this.nor[q + 1] = ny * 127; this.nor[q + 2] = nz * 127; this.nor[q + 3] = this.par;
        this.tone[q] = c[0]; this.tone[q + 1] = c[1]; this.tone[q + 2] = c[2]; this.tone[q + 3] = this.mat;
        this.uv[2 * i] = clamp(u * 100, -32767, 32767); this.uv[2 * i + 1] = clamp(v * 100, -32767, 32767);
        return this.n++;
    }

    tri(a, b, c) {
        const r = this.run;
        if (r.n + 3 > r.a.length) r.a = grown(r.a, 2 * r.a.length);
        r.a[r.n++] = a; r.a[r.n++] = b; r.a[r.n++] = c;
    }

    /** A flat face through three or four [x, y, z]; its texture runs along the first side from the first corner. */
    poly(A, B, C, D) {
        let tx = B[0] - A[0], ty = B[1] - A[1], tz = B[2] - A[2];
        const l = Math.hypot(tx, ty, tz) || 1, cx = C[0] - A[0], cy = C[1] - A[1], cz = C[2] - A[2];
        tx /= l; ty /= l; tz /= l;
        let nx = ty * cz - tz * cy, ny = tz * cx - tx * cz, nz = tx * cy - ty * cx;
        const k = Math.hypot(nx, ny, nz) || 1;
        nx /= k; ny /= k; nz /= k;
        const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx, i = this.n;
        for (const p of D ? [A, B, C, D] : [A, B, C]) {
            const x = p[0] - A[0], y = p[1] - A[1], z = p[2] - A[2];
            this.vert(p[0], p[1], p[2], nx, ny, nz, x * tx + y * ty + z * tz, x * bx + y * by + z * bz);
        }
        this.tri(i, i + 1, i + 2);
        if (D) this.tri(i, i + 2, i + 3);
        return this;
    }

    /** A face through four points that is one of many along a line, stone by stone: `u`, `v` its texture's from and to (m), `foot` the colour of its first two corners, `vb` where the second begins (its lower side may climb). */
    stone(A, B, C, D, u0, u1, v0, v1, foot = this.c, vb = v0) {
        const c = this.c, x = B[0] - A[0], y = B[1] - A[1], z = B[2] - A[2], p = D[0] - A[0], q = D[1] - A[1], r = D[2] - A[2], i = this.n;
        let nx = y * r - z * q, ny = z * p - x * r, nz = x * q - y * p;
        const l = Math.hypot(nx, ny, nz) || 1;
        nx /= l; ny /= l; nz /= l;
        this.c = foot;
        this.vert(...A, nx, ny, nz, u0, v0);
        this.vert(...B, nx, ny, nz, u1, vb);
        this.c = c;
        this.vert(...C, nx, ny, nz, u1, v1);
        this.vert(...D, nx, ny, nz, u0, v1);
        this.tri(i, i + 1, i + 2);
        this.tri(i, i + 2, i + 3);
        return this;
    }

    /** An upright face from (x, y) to (x2, y2), between two heights, if the origin sees it (its outside is on the right). */
    face(x, y, x2, y2, z0, z1, any = false) {
        return any || (y2 - y) * x < (x2 - x) * y ? this.poly([x, y, z0], [x2, y2, z0], [x2, y2, z1], [x, y, z1]) : this;
    }

    /** A level face over a turned rectangle. */
    lid(x, y, z, ux, uy, hx, hy) {
        const ax = ux * hx, ay = uy * hx, bx = -uy * hy, by = ux * hy;
        return this.poly([x - ax - bx, y - ay - by, z], [x + ax - bx, y + ay - by, z], [x + ax + bx, y + ay + by, z], [x - ax + bx, y - ay + by, z]);
    }

    /** A box turned to (ux, uy): the sides the origin sees and the top, with `under` the bottom too. */
    box(x, y, z0, z1, ux, uy, hx, hy, under = false) {
        const ax = ux * hx, ay = uy * hx, bx = -uy * hy, by = ux * hy;
        this.face(x - ax - bx, y - ay - by, x + ax - bx, y + ay - by, z0, z1).face(x + ax - bx, y + ay - by, x + ax + bx, y + ay + by, z0, z1);
        this.face(x + ax + bx, y + ay + by, x - ax + bx, y - ay + by, z0, z1).face(x - ax + bx, y - ay + by, x - ax - bx, y - ay - by, z0, z1);
        return (under ? this.lid(x, y, z0, ux, uy, hx, hy) : this).lid(x, y, z1, ux, uy, hx, hy);
    }

    /** A round upright post: one quad turned to the origin, shaded round by its normals. */
    rod(x, y, z0, z1, r0, r1 = r0) {
        const d = Math.hypot(x, y) || 1, fx = -x / d, fy = -y / d, i = this.n;
        for (const [s, z, r] of [[-1, z0, r0], [1, z0, r0], [1, z1, r1], [-1, z1, r1]]) this.vert(x - fy * s * r, y + fx * s * r, z, fx * 0.34 - fy * s * 0.94, fy * 0.34 + fx * s * 0.94, 0, s, z - z0);
        this.tri(i, i + 1, i + 2);
        this.tri(i, i + 2, i + 3);
        return this;
    }

    /** A round bar from A to B, open at its ends. */
    pipe(A, B, r) {
        const x = B[0] - A[0], y = B[1] - A[1], z = B[2] - A[2], l = Math.hypot(x, y, z) || 1, h = Math.hypot(x, y), up = h < 1e-3 * l, s = up ? [1, 0, 0] : [-y / h, x / h, 0], w = up ? [0, 1, 0] : [-x * z / (h * l), -y * z / (h * l), h / l], i = this.n, N = 7;
        for (let k = 0; k <= N; k++) {
            const a = k / N * TAU, c = Math.cos(a), t = Math.sin(a), n = s.map((v, q) => v * c + w[q] * t);
            for (const P of [A, B]) this.vert(P[0] + n[0] * r, P[1] + n[1] * r, P[2] + n[2] * r, ...n, 0, 0);
        }
        for (let k = 0; k < N; k++) { const o = i + 2 * k; this.tri(o, o + 2, o + 1); this.tri(o + 1, o + 2, o + 3); }
    }

    /** A drum: the half of its side the origin sees and its lid (`peak` m higher in the middle). */
    drum(x, y, z0, z1, r, peak = 0) {
        const a0 = Math.atan2(-y, -x), s = peak / Math.hypot(peak, r);
        for (let k = 0; k <= 6; k++) {
            const c = Math.cos(a0 + (k - 3) * Math.PI / 6), d = Math.sin(a0 + (k - 3) * Math.PI / 6), i = this.vert(x + c * r, y + d * r, z0, c, d, 0, k * r * 0.52, 0);
            this.vert(x + c * r, y + d * r, z1, c, d, 0, k * r * 0.52, z1 - z0);
            if (k) { this.tri(i - 2, i, i + 1); this.tri(i - 2, i + 1, i - 1); }
        }
        const mid = this.vert(x, y, z1 + peak, 0, 0, 1, 0, 0);
        for (let k = 0; k < 8; k++) {
            const c = Math.cos(k * TAU / 8), d = Math.sin(k * TAU / 8);
            this.tri(mid, this.vert(x + c * r, y + d * r, z1, c * s, d * s, 1 - s, c * r, d * r), mid + 1 + (k + 1) % 8);
        }
        return this;
    }

    /** A shape turned round (x, y): rows of [height, how far it reaches along (ux, uy), and across]. */
    turned(x, y, z, rows, ux, uy, sides = 10) {
        rows.forEach(([h, a, c], j) => {
            const [h0, a0] = rows[Math.max(j - 1, 0)], [h1, a1] = rows[Math.min(j + 1, rows.length - 1)], l = Math.hypot(h1 - h0, a1 - a0) || 1, up = (a0 - a1) / l, out = (h1 - h0) / l;
            for (let k = 0; k <= sides; k++) {
                const t = k * TAU / sides, p = Math.cos(t), q = Math.sin(t), n = Math.hypot(p * c, q * a) || 1, i = this.vert(x + ux * a * p - uy * c * q, y + uy * a * p + ux * c * q, z + h, (ux * p * c - uy * q * a) / n * out, (uy * p * c + ux * q * a) / n * out, up, k * a * 0.6, h);
                if (j && k) { const b = i - sides - 1; this.tri(b - 1, b, i); this.tri(b - 1, i, i - 1); }
            }
        });
        return this;
    }

    /** Sets down a shape that is made already (geo/solids.js setDown, geo/vehicles.js, geo/kerbside.js). */
    set(...how) { return setDown(this, ...how); }

    /** The finished arrays: one index with the groups' ranges, the near group last. */
    done() {
        const index = new Uint32Array(this.runs.reduce((s, r) => s + r.n, 0)), groups = [], n = this.n;
        let o = 0;
        for (const r of this.runs) { index.set(r.a.subarray(0, r.n), o); groups.push([o, r.n]); o += r.n; }
        return { pos: this.pos.subarray(0, 3 * n), nor: this.nor.subarray(0, 4 * n), tone: this.tone.subarray(0, 4 * n), uv: this.uv.subarray(0, 2 * n), index, groups };
    }
}

// ---- the fine mesh: group 0 is paint and lids, group 1 the rest ----

export const STEEL = [150, 154, 158], DARK = [58, 60, 64], PALE = [214, 212, 204], WHITE = [222, 222, 214], YELLOW = [214, 164, 52];
export const shade = (c, k) => c.map((v) => Math.min(255, v * k));

/** A wire, a mast or a rail from A to B as a ribbon the vertex shader turns to the eye. */
export function wire(f, c, A, B, width) {
    const x = B[0] - A[0], y = B[1] - A[1], z = B[2] - A[2], l = Math.hypot(x, y, z) || 1, i = f.n;
    for (const [p, s] of [[A, 127], [B, 127], [B, -127], [A, -127]]) f.as(c, FINE.wire, s).vert(...p, x / l, y / l, z / l, width * 10, 0);
    f.tri(i, i + 1, i + 2);
    f.tri(i, i + 2, i + 3);
}
/** A wire that hangs `drop` metres low in the middle. */
function hang(f, c, A, B, drop, width) {
    const d = Math.hypot((A[0] + B[0]) / 2, (A[1] + B[1]) / 2), n = d < 60 ? 9 : d < 130 ? 5 : 3;
    for (let i = 1, p = A; i <= n; i++) {
        const t = i / n, q = A.map((v, k) => v + (B[k] - v) * t - (k === 2 ? 4 * drop * t * (1 - t) : 0));
        wire(f, c, p, q, width);
        p = q;
    }
}
/** A small light by night, `size` m across; `code`: a traffic signal's (streets). */
export function glow(f, x, y, z, size, c, code = 0) {
    const i = f.as(c, FINE.glow, code).n;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) f.vert(x, y, z, a, b, size / 12.7, 0, 0);
    f.tri(i, i + 1, i + 2);
    f.tri(i, i + 2, i + 3);
}
/** An upright see-through panel of bars (kind 1: wrought iron) under its rail. */
export function bars(f, x, y, x2, y2, z, high, c, kind = 0, z2 = z) {
    f.as(c, FINE.bars, kind).poly([x, y, z], [x2, y2, z2], [x2, y2, z2 + high], [x, y, z + high]);
    wire(f, c, [x, y, z + high], [x2, y2, z2 + high], 0.05);
}

/** Is a square of half size r round (x, y) inside the outline and clear of its courtyards? */
export function fits(rings, x, y, r) {
    return [[0, 0], [-r, -r], [r, -r], [r, r], [-r, r]].every(([dx, dy]) => {
        const px = x + dx, py = y + dy;
        let inside = false;
        for (const q of rings) {
            for (let i = 0, m = q.length, j = m - 2; i < m; j = i, i += 2) if (q[i + 1] > py !== q[j + 1] > py && px < (q[j] - q[i]) * (py - q[i + 1]) / (q[j + 1] - q[i + 1]) + q[i]) inside = !inside;
        }
        return inside;
    });
}

/**
 * A pitched roof (dress): slopes from the eaves in to the ridge or a flat top, the walls that close its gables,
 * chimneys; on a mansard the cornice, dormers and stacks of pots on the party walls.
 */
function roofOf(m, f, b, st, plan, tri, aerials, land) {
    const mans = b.roof === 'm', near = b.near < 140, e = mans ? 0 : st.eave, z = b.eaves, top = z + b.rise, lift = near && !mans ? 0.13 : 0, low = z - b.pitch * e + lift;
    const trim = st.name === 'japan' || st.name === 'alps' ? shade(b.tileRgb, 0.8) : PALE, brick = st.name === 'britain' || st.name === 'america';
    const at = (r, i, h) => [r[2 * i], r[2 * i + 1], h], tops = [];
    b.base.forEach((r, h) => {
        const n = r.length / 2, run = Array.from({ length: n }, (_, i) => b.runs[h][i] ?? b.runs[h]), up = inset(r, run, true);
        const g = b.row ? 0 : -0.7 * e, o = e ? inset(r, run.map((d) => (d ? -e : g)), true) : r, over = e ? inset(r, run.map((d) => d || g), true) : up;
        tops.push(up);
        for (let i = 0; i < n; i++) {
            const j = (i + 1) % n, x = r[2 * i], y = r[2 * i + 1], x2 = r[2 * j], y2 = r[2 * j + 1], L = Math.hypot(x2 - x, y2 - y), nx = (y2 - y) / L, ny = (x - x2) / L, seen = nx * x + ny * y < 0;
            const party = mans && L > 3 && plan.height((x + x2) / 2 + nx * 2, (y + y2) / 2 + ny * 2) > 0.7 * b.h;
            if (run[i]) {
                if (party) m.as(b.rgb, MAT.skin, b.skin); else m.as(b.tileRgb, b.cover, 1 + Math.floor(b.seed * 60) + (b.old ? OLD : 0));
                m.poly(at(o, i, low), at(o, j, low), at(over, j, top + lift), at(over, i, top + lift));
                if (lift && seen) m.as(trim).face(o[2 * i], o[2 * i + 1], o[2 * j], o[2 * j + 1], low - 0.18, low + 0.01, true);
                if (lift && seen && b.near < 45) icicles(m, land, o[2 * i], o[2 * i + 1], o[2 * j], o[2 * j + 1], low - 0.17);
            } else {
                if (seen) m.as(b.rgb, MAT.skin, b.skin).poly(at(r, i, z), at(r, j, z), at(up, j, top), at(up, i, top));
                // (In a row the roof ends with the wall: its board is before the wall, not in it.)
                const out = b.row ? 0.025 : 0, on = (q, k, h) => [q[2 * k] + nx * out, q[2 * k + 1] + ny * out, h];
                if (lift) for (const k of [i, j]) m.as(trim).poly(on(o, k, low - 0.18), on(over, k, top - 0.05), on(over, k, top + lift + 0.01), on(o, k, low + 0.01));
            }
            if (!mans || L < 2 || !(party || seen)) continue;
            const ux = -ny, uy = nx, c = shade(b.rgb, 1.05), P = (a, d, w) => [x + ux * a + nx * d, y + uy * a + ny * d, w];
            if (party) {
                if (hash(b.seed, i + 40) > st.chimneys || L < 5) continue;
                const hx = Math.min(1.8, L * 0.16), [cx, cy] = P(L / 2, -0.9, 0);
                m.as(shade(b.rgb, 0.93), MAT.skin).box(cx, cy, top - 1.5, b.top + 1.1, ux, uy, hx, 0.32);
                if (b.near < 260) for (let a = -hx + 0.25; a <= hx - 0.2; a += 0.42) m.as([168, 96, 66]).rod(cx + ux * a, cy + uy * a, b.top + 1.1, b.top + 1.6, 0.12, 0.10);
                continue;
            }
            m.as(c).poly(P(0, 0.4, z - 0.28), P(L, 0.4, z - 0.28), P(L, 0.4, z + 0.05), P(0, 0.4, z + 0.05));      // the cornice
            m.poly(P(0, 0, z + 0.05), P(L, 0, z + 0.05), P(L, 0.4, z + 0.05), P(0, 0.4, z + 0.05)).poly(P(0, 0, z - 0.45), P(L, 0, z - 0.45), P(L, 0.4, z - 0.28), P(0, 0.4, z - 0.28));
            const bays = Math.max(1, Math.round(L / 2.7));
            for (let a = 0; a < bays && b.near < 420; a++) {
                const s = (a + 0.5) / bays * L, [X, Y] = P(s, -0.62, 0), [px, py] = P(s - 0.47, -0.15, 0);
                m.as(c).box(X, Y, z + 0.25, z + 2.25, ux, uy, 0.66, 0.46);
                m.as(DARK, MAT.pane, 1 + Math.floor(hash(a + 0.5, b.seed + i) * 126)).face(px, py, px + ux * 0.94, py + uy * 0.94, z + 0.45, z + 2.05);
                if (near) m.as(b.tileRgb).box(X, Y, z + 2.25, z + 2.36, ux, uy, 0.76, 0.56);
            }
        }
    });
    if (mans || b.roof === 't') {                                     // the flat top
        const t = tri(tops), v = [];
        m.as(b.tileRgb, b.cover, 20 + (b.old ? OLD : 0));
        for (const r of tops) for (let i = 0; i < r.length; i += 2) v.push(m.vert(r[i], r[i + 1], top + lift, 0, 0, 1, r[i] - b.cx, r[i + 1] - b.cy));
        for (let i = 0; i < t.length; i += 3) m.tri(v[t[i]], v[t[i + 1]], v[t[i + 2]]);
        return;
    }
    if (!near) return;
    const u = tops[0], ax = u[2] - u[0], ay = u[3] - u[1], l = Math.hypot(ax, ay), cx = (u[0] + u[2]) / 2, cy = (u[1] + u[3]) / 2, k = (i) => hash(b.seed, 20 + i);
    if (b.roof === 's') return;
    if (b.roof === 'g' && st.life?.hoist) hoistBeam(m, b, st, top);
    if (b.cover === tiles && l > 1) m.as(shade(b.tileRgb, 0.86)).box(cx, cy, top + 0.05, top + 0.30, ax / l, ay / l, l / 2 + (b.row ? -0.005 : 0.2), 0.13);      // (in a row up to the next house's, not into it)
    if (b.area > 45 && k(1) < st.chimneys) {
        const X = b.box.x + b.box.ux * (k(2) - 0.5) * b.box.hx * 1.3, Y = b.box.y + b.box.uy * (k(2) - 0.5) * b.box.hx * 1.3;
        m.as(brick ? [146, 92, 72] : shade(b.rgb, 0.92), MAT.skin, brick ? SKIN.brick : 0).box(X, Y, z, top + 0.75, b.box.ux, b.box.uy, 0.33, 0.45);
        m.as(shade(b.rgb, 0.7)).box(X, Y, top + 0.75, top + 0.85, b.box.ux, b.box.uy, 0.39, 0.51).as([150, 88, 62]).rod(X, Y, top + 0.85, top + 1.25, 0.12, 0.10);
    }
    if (!aerials) return;
    if (b.area > 50 && k(6) < 0.14) {                                 // solar panels on the sunnier long slope
        const r = b.base[0], i = (r[0] - r[2]) * st.south > 0 ? 0 : 2, P = (s, t) => [0, 1].map((c) => { const p = r[2 * i + c], q = r[2 * i + 2 + c]; const a = u[2 * i + c], b2 = u[2 * i + 2 + c]; return (p + (q - p) * s) * (1 - t) + (a + (b2 - a) * s) * t; }).concat(z + b.rise * t + lift + 0.08);
        m.as([34, 44, 66], MAT.solar).poly(P(0.3, 0.2), P(0.7, 0.2), P(0.7, 0.75), P(0.3, 0.75));
    }
    if (st.name === 'japan' && b.area > 40 && k(3) < 0.45) {          // the old television aerial
        const h = top + 1.8 + k(4), a = k(5) * TAU, c = Math.cos(a), s = Math.sin(a), P = (p, q) => [cx + c * p - s * q, cy + s * p + c * q, h - 0.1];
        wire(f, STEEL, [cx, cy, top], [cx, cy, h], 0.04);
        wire(f, STEEL, P(-0.8, 0), P(0.8, 0), 0.025);
        if (b.near < 80) for (let i = -3; i <= 3; i++) wire(f, STEEL, P(i * 0.24, -0.32), P(i * 0.24, 0.32), 0.012);
    }
}

/** The parapet round a flat roof: its coping, its inner side and, near by, the coping's lip. */
function parapet(m, b, lip, land) {
    for (const r of b.rings) {
        for (let i = 0, n = r.length; i < n; i += 2) {
            const j = (i + 2) % n, x = r[i], y = r[i + 1], x2 = r[j], y2 = r[j + 1], L = Math.hypot(x2 - x, y2 - y), nx = (y2 - y) / L, ny = (x - x2) / L, w = 0.24;
            if (L < 0.4) continue;
            m.as(shade(b.rgb, 1.04)).poly([x, y, b.top], [x2, y2, b.top], [x2 - nx * w, y2 - ny * w, b.top], [x - nx * w, y - ny * w, b.top]);
            m.as(b.rgb, MAT.skin).face(x2 - nx * w, y2 - ny * w, x - nx * w, y - ny * w, b.deck, b.top);
            if (lip) m.as(shade(b.rgb, 1.08)).face(x + nx * 0.06, y + ny * 0.06, x2 + nx * 0.06, y2 + ny * 0.06, b.top - 0.2, b.top + 0.02);
            if (lip && b.near < 45 && b.h < 16 && nx * x + ny * y < 0) icicles(m, land, x + nx * 0.07, y + ny * 0.07, x2 + nx * 0.07, y2 + ny * 0.07, b.top - 0.19);
        }
    }
}

/** Icicles under an edge from (x, y) to (x2, y2) at height z, some long. Only a hard frost shows them (town.glsl.js). */
function icicles(m, land, x, y, x2, y2, z) {
    const L = Math.hypot(x2 - x, y2 - y), I = Math.round(land.X(x) * 8), J = Math.round(land.Y(y) * 8), r = (k) => lots(I, J, k);
    m.as(PALE, MAT.icicle, 40);
    for (let a = 0.1, k = 0; a < L; a += 0.05 + 0.16 * r(k), k += 2) {
        const l = 0.04 + 0.5 * r(k + 1) ** 2 * Math.max(0, Math.sin(a * 1.9 + I / 8) + Math.sin(a * 0.7 + J / 8) + 0.6);
        if (l > 0.05) m.rod(x + (x2 - x) * a / L, y + (y2 - y) * a / L, z - l, z, 0.002, 0.007 + 0.016 * l);
    }
}

/** Snow drifted against the walls near by: a skirt that deep winter raises (town.glsl.js). Its uv: how near the wall (1 … 0), how high it may grow (m). */
function drifts(m, b, ground, land) {
    const r = b.rings[0], n = r.length;
    m.as(PALE, MAT.drift);
    for (let i = 0; i < n; i += 2) {
        const j = (i + 2) % n, x = r[i], y = r[i + 1], x2 = r[j], y2 = r[j + 1], L = Math.hypot(x2 - x, y2 - y), nx = (y2 - y) / L, ny = (x - x2) / L, k = Math.ceil(L / 1.8);
        if (L < 1.5 || nx * x + ny * y >= 0 || Math.hypot(x + x2, y + y2) - L > 120) continue;
        for (let a = 0; a <= k; a++) {
            // (It runs out into the ground at the wall's ends, and toward him who arrives, who has room.)
            const X = x + (x2 - x) * a / k, Y = y + (y2 - y) * a / k, E = land.X(X), N = land.Y(Y), near = clamp((land.off(X, Y) - 2.6) / 3.4, 0, 1), high = (0.62 + 0.24 * (Math.sin(E * 0.31 + N * 0.23 + b.seed * 40) + Math.sin(E * 0.83 - N * 0.71))) * (a % k ? near * near * (3 - 2 * near) : 0), wide = 2.1 * Math.max(high, 0.2);
            for (let s = 0; s < 5; s++) {
                const t = s * s / 16, u = X + nx * (t * wide - 0.03), v = Y + ny * (t * wide - 0.03);
                m.vert(u, v, ground(u, v) - 0.02 - 0.008 * s, nx, ny, 0, 1 - t, high);
                if (a && s) { m.tri(m.n - 7, m.n - 6, m.n - 2); m.tri(m.n - 6, m.n - 1, m.n - 2); }
            }
        }
    }
}

/** An air conditioner's outdoor unit at (x, y), its fan toward (nx, ny). */
function unit(m, x, y, z, high, nx, ny) {
    const X = x + nx * 0.17 + ny * 0.4, Y = y + ny * 0.17 - nx * 0.4;
    m.as(PALE).box(x, y, z, z + high, -ny, nx, 0.4, 0.16, true).as(PALE, MAT.fan).face(X - ny * 0.8, Y + nx * 0.8, X, Y, z, z + high, true);
}

/** What stands on a flat roof, by its size: stair heads, tanks, machines, ducts, masts, railings, red lights. */
function clutter(m, f, b, st, reach, land, pots) {
    const q = b.box, z = b.deck, H = b.h - b.min, big = b.area > 380;
    if (!q || b.area < 38 || H < 5) return;
    let k = 50;
    const r = () => hash(b.seed * 613 + 1, k++), { ux, uy } = q, skin = shade(b.rgb, 0.96), used = [];
    /** A place on it with nothing within rad metres; from then on it is taken. */
    const spot = (rad) => {
        for (let t = 0; t < 7 && rad < q.hy; t++) {
            const a = (r() * 2 - 1) * (q.hx - rad), c = (r() * 2 - 1) * (q.hy - rad), x = q.x + ux * a - uy * c, y = q.y + uy * a + ux * c;
            if (fits(b.rings, x, y, rad) && !used.some(([X, Y, R]) => Math.hypot(X - x, Y - y) < R + rad)) { used.push([x, y, rad]); return [x, y]; }
        }
        return null;
    };
    const legs = (x, y, hx, hy, h, w) => { m.as(DARK); for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) m.rod(x + ux * i * hx - uy * j * hy, y + uy * i * hx + ux * j * hy, z, z + h(j), w); };
    const s = big ? 2.6 : 1.5, head = (b.area > 55 || H > 14) && spot(s + 0.4);
    if (head) {
        const h = z + 2.3 + 0.7 * r() + (H > 25 ? 1.4 : 0);
        m.as(skin, MAT.skin, b.skin === SKIN.panel ? 0 : b.skin).box(...head, z, h, ux, uy, s * 1.25, s * 0.85).as(shade(b.rgb, 0.8)).box(...head, h, h + 0.13, ux, uy, s * 1.25 + 0.12, s * 0.85 + 0.12);
        if (H > 24 && r() < 0.8) wire(f, DARK, [...head, h], [...head, h + 3 + 5 * r()], 0.07);
    }
    const wood = st.tank === 'wood', w = wood ? 1.7 : 0.7 + 0.5 * r() + (big ? 0.5 : 0), tank = st.tank && H > 6.5 && r() < 0.65 && spot(w + 0.3);
    if (tank) {
        const [x, y] = tank, z0 = z + (wood ? 2.6 : 0.5), z1 = z0 + (wood ? 3.4 : 1.1 + w * 0.7);
        // It stands on a frame, and that on legs, all of them under it.
        const R = w * (wood ? 1 : 0.8), at = st.tank === 'panel' ? [w * 1.05, w * 0.75] : [R * 0.62, R * 0.62];
        legs(x, y, ...at, () => z0 - z - 0.05, 0.06);
        m.box(x, y, z0 - 0.08, z0, ux, uy, at[0] + 0.08, at[1] + 0.08, true);
        if (st.tank === 'panel') m.as([206, 204, 190], MAT.plain, 1).box(x, y, z0, z1, ux, uy, w * 1.15, w * 0.85, true);
        else m.as(...(wood ? [[112, 80, 58], MAT.skin, SKIN.boards] : st.tank === 'steel' ? [[196, 200, 204], MAT.mirror] : [[44, 48, 56]])).drum(x, y, z0, z1, w * (wood ? 1 : 0.8), wood ? 1.1 : 0.18);
    }
    if (st.name === 'seasia' && r() < 0.45) {                         // a tin roof over the washing
        let hx = q.hx * 0.55, hy = q.hy * 0.72;
        const x = q.x + ux * q.hx * 0.35, y = q.y + uy * q.hx * 0.35, P = (i, j, h) => [x + ux * hx * i - uy * hy * j, y + uy * hx * i + ux * hy * j, z + h], high = (j) => 2.65 + 0.25 * j / 1.1;
        // (All four posts stand on the roof: an L-shaped house has no floor under one corner of its box.)
        const stands = () => [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([i, j]) => fits(b.rings, ...P(i, j, 0).slice(0, 2), 0.15));
        for (let t = 0; t < 4 && !stands(); t++) { hx *= 0.8; hy *= 0.8; }
        const tin = pick((st.cover.find(([k]) => k === seam) ?? st.cover[0])[1], r());
        if (fits(b.rings, x, y, Math.min(hx, hy) * 0.6) && stands()) {
            legs(x, y, hx, hy, (j) => high(j) - 0.03, 0.04);
            for (const j of [-1, 1]) m.box(...P(0, j, 0).slice(0, 2), z + high(j) - 0.12, z + high(j) - 0.03, ux, uy, hx, 0.03);
            m.as(tin, MAT.seam, 30).poly(P(-1.1, -1.1, 2.4), P(1.1, -1.1, 2.4), P(1.1, 1.1, 2.9), P(-1.1, 1.1, 2.9));
        }
    }
    if (st.life && !b.great && !b.pylon) roofLife(m, f, b, st, spot, pots);
    if (H > 58 && b.min === 0) for (let i = 0, R = b.rings[0], n = R.length, step = Math.max(2, 2 * Math.floor(n / 8)); i < n; i += step) glow(f, R[i], R[i + 1], b.top + 0.8, 1.3, [255, 34, 20]);
    if (b.dist > reach.clutter * (big ? 1 : b.row ? 0.5 : 0.62)) return;
    for (let i = 0, n = Math.min(big ? 6 + b.area / 260 : 5, 30, Math.floor(b.area / 55 * (0.5 + r()))); i < n; i++) {
        const p = spot(0.8), kind = r();
        if (!p) continue;
        const [x, y] = p, side = -((x - land.hx) * -uy + (y - land.hy) * ux) > 0 ? 1 : -1;
        if (kind < 0.55) { m.as(DARK).box(x, y, z, z + 0.12, ux, uy, 0.36, 0.13); unit(m, x, y, z + 0.12, 0.65, -uy * side, ux * side); if (kind < 0.25) unit(m, x, y, z + 0.78, 0.65, -uy * side, ux * side); } else if (kind < 0.75) m.as(STEEL).drum(x, y, z, z + 0.5 + 0.5 * r(), 0.16 + 0.14 * r(), 0.1);
        else if (big && kind < 0.9) for (let a = 0; a < 3 && (!a || fits(b.rings, x + ux * a * 2.9, y + uy * a * 2.9, 1.4)); a++) {      // cooling towers in a row
            m.as([176, 180, 182], MAT.ribs).box(x + ux * a * 2.9, y + uy * a * 2.9, z + 0.2, z + 2.3, ux, uy, 1.3, 0.85).as(DARK).box(x + ux * a * 2.9, y + uy * a * 2.9, z, z + 0.2, ux, uy, 1.15, 0.7).drum(x + ux * a * 2.9, y + uy * a * 2.9, z + 2.3, z + 2.55, 0.7);
        } else {
            const h = Math.min(6, q.hx * 0.3);
            if (fits(b.rings, x + ux * h, y + uy * h, 0.3) && fits(b.rings, x - ux * h, y - uy * h, 0.3)) {
                m.as([166, 170, 172]).box(x, y, z + 0.25, z + 0.75, ux, uy, h, 0.3).as(DARK);
                for (const s of [-0.75, 0.75]) m.box(x + ux * h * s, y + uy * h * s, z, z + 0.25, ux, uy, 0.07, 0.26);
            }
        }
    }
    if (b.near < 210 && (b.face === FACE.flats || b.face === FACE.grid || st.name === 'seasia') && r() < 0.6 && b.rings[0].length < 24) {     // a railing on the parapet
        const R = b.rings[0], c = r() < 0.6 ? [206, 208, 206] : [92, 98, 104];
        for (let i = 0; i < R.length; i += 2) { const j = (i + 2) % R.length; bars(f, R[i], R[i + 1], R[j], R[j + 1], b.top, 0.75, c); }
    }
}

const POTS = rgb('a8623f 8d5238 b9b2a4 5c6468 c98a5e 3f4a52'), SIGNS = rgb('e8e4da c8433a 2f5f8f e0a93a 3f7a5c f0ece2 b85a7a 34455a d9693a 6fa3b8'), CLOTH = rgb('b3483c 3f6b52 34507a d9b06a e2ded2 8a3b46');
/** Signs by what is sold: warm for food, green for medicine, blue for banks. */
const SIGN_OF = { food: rgb('c8433a e0a93a d9693a b85a3a f0ece2'), care: rgb('3f8a5c 2f7a52 e8f0e4'), bank: rgb('2f5f8f 34455a b8332f') };
/** A house's storeys: how high its walls are, how much higher the ground floor is than the others (`fh`), and where floor i lies. */
function storeysOf(b) {
    const H = b.eaves - b.low, g = b.shop ? GROUND : 1, fh = (H - capOf(H, b.roof !== 'flat')) / (b.floors - 1 + g);
    return { H, g, fh, floor: (i) => b.low + (i ? (i - 1 + g) * fh : 0) };
}
/** How far (m) balconies and awnings stand out; over a shop's front, how high the awning begins. */
const BALCONY_M = 1.25, AWNING_M = 1.35, awningAt = (b, { g, fh }) => b.low + Math.min(fh * g - 0.55, 3.1);
/** Is there room to walk under an awning hung at z, hw to both sides of the wall's middle? (On a slope it would reach into the ground.) */
const hangs = (at, L, hw, z, ground) => [-hw, 0, hw].every((s) => ground(...at(L / 2 + s, AWNING_M)) < z - 0.85 - 1.7);
/** The tall sign that stands out from a shop's wall, if it has one: how far along, from where to where up. `r`: the wall's lots. */
const bladeOf = (b, { H, floor }, L, r, st) => { const a = r(7) < 0.5 ? 0.7 : L - 0.7, z0 = floor(1) + 0.5; return r(6) < st.blades && H > 8 && L > 3 && z0 - b.low > 4 ? { a, z0, z1: Math.min(b.eaves - 0.8, z0 + 2.5 + 7 * r(8)) } : null; };
/**
 * What hangs on the walls (relief) so low that one walks into it: on a slope a balcony is at chest height where the ground is higher than on the house's other side. On every
 * wall within `far` metres, whichever way it faces: he who steps there may see it from in front.
 * @returns {number[]} middle line x, y, x2, y2, half its depth, underside, top (m); seven to each
 */
function overhangs(map, plan, region, reach, ground, far) {
    const out = [], F = [0, 0, 0, 0];
    for (const b of reach.relief ? map.buildings : []) {
        const st = b.st ?? region;
        if (b.near > far || b.min !== 0 || b.on || b.ghost || b.area <= 14) continue;
        const ring = b.rings[0], n = ring.length, S = storeysOf(b);
        for (let i = 0; i < n; i += 2) {
            const j = (i + 2) % n, x = ring[i], y = ring[i + 1], x2 = ring[j], y2 = ring[j + 1], L = Math.hypot(x2 - x, y2 - y), ux = (x2 - x) / L, uy = (y2 - y) / L;
            if (L < 1.2) continue;
            const at = (a, o) => [x + ux * a + uy * o, y + uy * a - ux * o], head = LOW + Math.max(...[0, L / 2, L].flatMap((a) => [ground(...at(a, 0.2)), ground(...at(a, 1.6))]));
            const put = (a, a2, o, o2, under, top) => { if (under < head) out.push(...at(a, (o + o2) / 2), ...at(a2, (o + o2) / 2), (o2 - o) / 2, under, top); };
            if (head < b.low + 2) continue;
            wallOf(b, x, y, x2, y2, L, plan, st, reach, F);
            const kind = F[2] & 7;
            if (kind === FACE.flats && F[2] & (BIT.balcony | BIT.painted) && !b.rings[1]) for (let k = b.shop || F.front ? 1 : 0; k < Math.min(b.floors, 28) && S.floor(k) - 0.14 < head; k++) put(0.12, L - 0.12, 0, BALCONY_M, S.floor(k) - 0.14, S.floor(k) + S.fh - 0.2);
            if (kind === FACE.classic && L > 4 && st.name !== 'britain' && b.floors > 3 && !b.great) put(0.3, L - 0.3, 0, 0.66, S.floor(2) - 0.1, S.floor(2) + 1.05);
            if (F[2] & BIT.shop) {
                const z = awningAt(b, S), hw = Math.min(L / 2 - 0.25, 5), r = (k) => hash(b.seed * 311 + i, k), blade = bladeOf(b, S, L, r, st);
                if (r(3) < st.awnings && hangs(at, L, hw, z, ground)) put(L / 2 - hw, L / 2 + hw, 0, AWNING_M, z - 0.85, z);
                if (blade) put(blade.a - 0.12, blade.a + 0.12, 0.18, 1.02, blade.z0, blade.z1);
            }
            if (kind === FACE.house && F[2] & BIT.painted) { const n = F[0] & 127, a = L / n * (0.5 + Math.floor(n / 2)); put(a - 0.8, a + 0.8, 0, 0.9, b.low + 2.35, b.low + 2.45); }
        }
    }
    return out;
}
const postOf = (m, x, y, z, nx, ny, c) => m.set(thingOf('post'), [x, y, z], [ny, -nx, 0], [nx, ny, 0], [0, 0, 1], c, 3);
/** What hangs on the walls near by: balconies, machines, pipes, awnings and signs, and the light shops throw on the pavement. */
function relief(m, f, b, st, plan, reach, ground, pots, land, props, busy, taken) {
    const F = [0, 0, 0, 0], ring = b.rings[0], n = ring.length, S = storeysOf(b), { H, g, fh, floor } = S;
    for (let i = 0; i < n; i += 2) {
        const j = (i + 2) % n, x = ring[i], y = ring[i + 1], x2 = ring[j], y2 = ring[j + 1], L = Math.hypot(x2 - x, y2 - y), ux = (x2 - x) / L, uy = (y2 - y) / L, nx = uy, ny = -ux;
        if (L < 1.2 || nx * x + ny * y >= 0) continue;               // its back is to the viewer
        const at = (a, o) => [x + ux * a + nx * o, y + uy * a + ny * o], d = Math.hypot(...at(L / 2, 0)), r = (k) => hash(b.seed * 311 + i, k);
        if (d > reach.relief * 1.4) continue;
        wallOf(b, x, y, x2, y2, L, plan, st, reach, F);
        const kind = F[2] & 7, bays = F[0] & 127, bay = L / bays;
        if (st.life && !b.great && !b.pylon && d < reach.relief) wallLife(m, f, b, st, { at, L, d, i, kind, F, S, nx, ny, ux, uy, r, ground, plan, land, pots, props, fine: d < reach.foot ? postOf : null });
        if (d < reach.trim) trimWall(m, b, st, { at, L, d, kind, F, S, ux, uy, ground, plan });
        let shod = false;
        if (d < reach.foot + L / 2) { const run = m.run; shod = footOf(m, b, st, { at, L, d, i, kind, F, S, ux, uy, nx, ny, ground, plan, land, busy, pots, potted: L > 2.5 && !(F[2] & BIT.shop) && r(20) < st.pots, far: reach.foot, shut: (X, Y) => taken(b, X, Y) }); m.run = run; }      // (each of its things is in a group by itself)
        if (F[2] & BIT.balcony && !b.rings[1]) {
            const D = BALCONY_M, style = Math.floor(hash(b.seed, 30) * 3), hx = L / 2 - 0.12, c = style === 1 ? [186, 202, 208] : shade(b.rgb, 1.07), mid = at(L / 2, D / 2), iron = [96, 92, 90], mat = style ? MAT.plain : MAT.skin;
            for (let k = b.shop || F.front ? 1 : 0; k < Math.min(b.floors, 28); k++) {
                const z = floor(k), z1 = z + (style === 2 ? 0.06 : 1.08);
                if (k && k < 2 && z < b.low + 4.6) plan.dry.push([...at(0.1, 0), ...at(L - 0.1, 0), ...at(L - 0.1, D - 0.2), ...at(0.1, D - 0.2)]);
                m.as(shade(b.rgb, 0.96)).lid(...mid, z - 0.14, ux, uy, hx, D / 2).lid(...mid, z + 0.01, ux, uy, hx, D / 2);
                m.as(c, mat, style === 1 ? 2 : 0).box(...at(L / 2, D - 0.05), z - 0.14, z1, ux, uy, hx, 0.05);
                for (const a of [0.16, L - 0.16]) m.box(...at(a, D / 2), z - 0.14, z1, nx, ny, D / 2, 0.04);
                if (style === 2) bars(f, ...at(0.12, D - 0.04), ...at(L - 0.12, D - 0.04), z1, 1.04, iron);
                for (let a = 1; a <= bays && d < 110; a++) {
                    if (a % 2 === 0 && a < bays) m.as(PALE).box(...at(a * bay, D / 2 - 0.05), z, z + (k < b.floors - 1 ? fh - 0.14 : 1.7), nx, ny, D / 2 - 0.05, 0.025);
                    if (d < 80 && hash(a + k * 7.1, b.seed) < 0.3) unit(m, ...at((a - 0.18) * bay, 0.35), z + 0.02, 0.6, nx, ny);
                }
            }
        } else if (d < 80 && st.balcony > 0.7 && (kind === FACE.house || kind === FACE.flats) && !(F[2] & BIT.painted)) {
            for (let k = 0; k < Math.min(b.floors, 12); k++) for (let a = 1; a < bays; a++) if (hash(a * 3.3 + k, b.seed * 91 + i) < 0.22) {      // on a shelf
                const z = k ? floor(k) + 0.3 : b.low + 0.12;
                m.as(DARK).box(...at(a * bay - 0.2, 0.2), z - 0.05, z, ux, uy, 0.38, 0.2, true);
                unit(m, ...at(a * bay - 0.2, 0.24), z, 0.6, nx, ny);
            }
        }
        if (kind === FACE.classic && b.near < reach.relief && L > 4 && st.name !== 'britain' && b.floors > 3 && !b.great) for (const k of [2, b.floors - 1]) {      // iron balconies on the noble floor and under the roof
            const z = floor(k) + 0.1;
            m.as(shade(b.rgb, 1.02)).box(...at(L / 2, 0.32), z - 0.2, z, ux, uy, L / 2 - 0.3, 0.34, true);
            bars(f, ...at(0.3, 0.6), ...at(L - 0.3, 0.6), z, 0.95, [30, 31, 34], 1);
        }
        if (d < 75 && H > 3.5 && r(1) < 0.5) m.as(r(2) < 0.5 ? shade(b.rgb, 0.85) : [120, 122, 122]).rod(...at(0.22, 0.07), b.low + (shod ? 0.6 : 0), b.eaves - 0.1, 0.055);
        if (d < 60 && L > 2.5 && !(F[2] & BIT.shop) && kind !== FACE.office && kind !== FACE.tower && r(20) < st.pots) {
            // Plants in pots along the foot of the wall, a few together, never at the door.
            for (let k = 0, n = 2 + Math.floor(5 * r(21)), a = 0.4 + r(22) * Math.max(0, L - 0.5 * n - 0.6); k < n && a < L - 0.3; k++, a += 0.34 + 0.3 * r(23 + k)) {
                const [x1, y1] = at(a, 0.26 + 0.12 * r(40 + k)), w = 0.10 + 0.08 * r(50 + k), z = ground(x1, y1);
                if (land.off(x1, y1) < 2 || plan.way(x1, y1) > 1) continue;
                m.as(pick(POTS, r(60 + k))).drum(x1, y1, z, z + 1.7 * w, w);
                pots.push(x1, y1, z + 1.6 * w, 0.25 + 1.9 * w * (0.7 + r(70 + k)), r(80 + k));
            }
        }
        if (F[2] & BIT.shop) {
            const z = awningAt(b, S), hw = Math.min(L / 2 - 0.25, 5), P = (s, o, h) => [...at(L / 2 + s * hw, o), h], awning = r(3) < st.awnings && hangs(at, L, hw, z, ground);
            if (awning) plan.dry.push([-1, 1].flatMap((s) => [...at(L / 2 + s * hw, s < 0 ? 0 : 1.3), ...at(L / 2 + s * hw, s < 0 ? 1.3 : 0)]));
            if (awning) m.as(pick(CLOTH, r(4)), MAT.awning, Math.floor(r(5) * 127)).poly(P(-1, 0.05, z), P(1, 0.05, z), P(1, AWNING_M, z - 0.6), P(-1, AWNING_M, z - 0.6)).poly(P(-1, AWNING_M, z - 0.85), P(1, AWNING_M, z - 0.85), P(1, AWNING_M, z - 0.6), P(-1, AWNING_M, z - 0.6));
            const Q = (a, o) => { const p = at(a, o); return [...p, ground(...p) + 0.02]; };
            if (d < 130) f.as(kind !== FACE.house && kind !== FACE.flats && kind !== FACE.classic && own(b) > 0.55 ? [214, 226, 240] : [255, 200, 140], FINE.pool, Math.min(127, L * 4)).poly(Q(-1, 0.05), Q(L + 1, 0.05), Q(L + 1, 5), Q(-1, 5));
            const blade = bladeOf(b, S, L, r, st);
            if (blade) for (const z of [blade.z0 + 0.25, blade.z1 - 0.3]) m.as(DARK).box(...at(blade.a, 0.1), z, z + 0.05, nx, ny, 0.1, 0.025, true);      // held by two arms
            if (blade) m.as(b.wares ? pick(SIGN_OF[b.wares[0].kind] ?? SIGNS, r(9)) : pick(SIGNS, r(9)), MAT.sign, 1 + Math.floor(r(10) * 126)).box(...at(blade.a, 0.6), blade.z0, blade.z1, nx, ny, 0.42, 0.12, true);     // tall signs standing out from the wall
        }
        if (kind === FACE.house && F[2] & BIT.painted) {               // a little roof over the door, a step before it
            const a = bay * (0.5 + Math.floor(bays / 2));
            plan.dry.push([...at(a - 0.8, 0), ...at(a + 0.8, 0), ...at(a + 0.8, 0.85), ...at(a - 0.8, 0.85)]);
            m.as(shade(b.rgb, 0.72)).box(...at(a, 0.45), b.low + 2.35, b.low + 2.45, ux, uy, 0.8, 0.45, true).as([150, 148, 142]).box(...at(a, 0.4), b.low - 0.3, b.low + 0.16, ux, uy, 0.75, 0.42);
        }
    }
}

// ---- streets --------------------------------------------------------------------------------------

/** The height of the drawn terrain (scenery.js terrainMesh) at a point: props and paint must lie on that very mesh. */
export function surfaceOf({ pos, A, K }) {
    const ring = Float64Array.from({ length: K }, (_, k) => pos[3 * k * A + 1] * Math.cos(Math.PI / A));
    const plane = (i, j, k, x, y) => {
        const x1 = pos[j] - pos[i], y1 = pos[j + 1] - pos[i + 1], x2 = pos[k] - pos[i], y2 = pos[k + 1] - pos[i + 1], d = x1 * y2 - x2 * y1 || 1, X = x - pos[i], Y = y - pos[i + 1], v = (X * y2 - x2 * Y) / d, w = (x1 * Y - X * y1) / d;
        return [v >= -1e-6 && w >= -1e-6 && v + w <= 1.001, pos[i + 2] + (pos[j + 2] - pos[i + 2]) * v + (pos[k + 2] - pos[i + 2]) * w];
    };
    return (x, y) => {
        const r = Math.hypot(x, y), a = Math.floor((((Math.atan2(x, y) / TAU) % 1 + 1) % 1) * A) % A, b = (a + 1) % A;
        let lo = 0, hi = K - 1;
        while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (ring[mid] <= r) lo = mid; else hi = mid; }
        // A ring's cell is two flat triangles.
        const p = 3 * (lo * A + a), s = 3 * (hi * A + b), one = plane(p, 3 * (lo * A + b), s, x, y);
        return lo && one[0] ? one[1] : plane(p, s, 3 * (hi * A + a), x, y)[1];
    };
}

/** How far a lamp's light hangs out from its post (m); which side of a way its poles stand on; whether it has any. */
export const armOf = (st) => ({ lantern: 0, cobra: 1.9 }[st.lamp] ?? 0.95);
export const sideOf = (w) => w.side ?? (w.lot < 0.5 ? 1 : -1);
/** Is there another street right behind something at a street's edge, (u, v) pointing away from the street? Then it would stand between two carriageways. */
export const between = (plan, x, y, u, v) => [1.4, 2.6, 3.8].some((d) => plan.way(x + u * d, y + v * d) > 1);
/** The two carriageways of one road are two ways to the map: their poles go along the outer edges. After plan.lay(); judged by the ground within KNOWN. */
export function chooseSides(map, plan, land = NOWHERE) {
    for (const w of map.ways) {
        if (w.rank < 2 || w.bridge) continue;
        // (Down the far side of the street one arrives at: their wires run into the picture.)
        const [ax, ay, bx, by, l] = w.segs[0].line, off = ((ay - land.hy) * (bx - ax) - (ax - land.hx) * (by - ay)) / l, first = Math.abs(off) < 16 && land.off(ax, ay) < 260 ? Math.sign(off) || 1 : sideOf(w), bad = { 1: 0, '-1': 0 };
        for (const { line: [ax, ay, bx, by, l], half } of w.segs) for (const s of land.off((ax + bx) / 2, (ay + by) / 2) < KNOWN ? [1, -1] : []) {
            const u = -(by - ay) / l * s, v = (bx - ax) / l * s, o = half + 0.4;
            if (between(plan, (ax + bx) / 2 + u * o, (ay + by) / 2 + v * o, u, v)) bad[s] += l;
        }
        w.side = bad[first] > bad[-first] ? -first : first;
    }
}
export const isWired = (st, w) => !!st.poles && !w.bridge && !w.field && (RANK[w.cls] === 2 || (w.cls === 'tertiary' && st.poles === 'jp'));

/** Metres of street from lamp to lamp, whose poles carry the wires where there are any; and from pole to pole where there are no lamps. */
export const LAMP_M = 34;
const POLE_M = 29.5;
/**
 * So much farther (m) than anything is drawn, what stands in the streets is put in its place all the same: what is there first keeps the next away,
 * and whoever comes nearer must find it all where it will be. (And who takes a step may not land in a fence that is not drawn yet.)
 */
const BEYOND = 26;
/** Cells (m) the taken places are kept by, the widest thing's radius, the pitch of a square's troughs. */
const TAKE = 4, WIDEST = 1.7, SQUARE = 19;

/** Paint, poles and wires, signals, fences and the small things of the street, along the map's own streets. */
function streets(map, plan, st, reach, ground, fill, m, f, soil, green, clear, az, side0, land, used) {
    const R = reach.street, RP = R + BEYOND, n = 4 * RP, N = n * n, jp = st.name === 'japan', who = new Uint16Array(N), dir = new Uint8Array(N), cross = new Uint8Array(N), { hx, hy } = land, G = gridOf(land, n, 0.5);
    const near = map.ways.filter((w) => !w.bridge && w.segs.some(({ line: [ax, ay, bx, by, l] }) => Math.hypot(ax + bx, ay + by) / 2 - l / 2 < RP)), taken = [], zebras = [], poles = [], later = [];
    let all = null;                                      // the junctions (junctionOf), from the cells in `shared`
    const shared = [];
    /** Is it so near that things of this reach (a share of the tier's) are drawn there? */
    const seen = (x, y, k = 1) => x * x + y * y < (k * R) ** 2;
    // Where two streets of different direction share the ground (cells of half a metre), there is a junction.
    near.forEach((w, k) => {
        if (w.rank > 1 && w.cls !== 'service') for (const q of w.segs) {
            const a = Math.floor(((Math.atan2(q.line[3] - q.line[1], q.line[2] - q.line[0]) / Math.PI + 1) % 1) * 180);
            fill(q.rings, n, G.cell, (i) => { if (who[i] && who[i] !== k + 1) { const d = Math.abs(dir[i] - a); if (Math.min(d, 180 - d) > 28 && !cross[i]) { cross[i] = 1; shared.push(i); } } else { who[i] = k + 1; dir[i] = a; } }, G.u, G.v);
        }
    });
    const cell = (a, x, y) => { const i = Math.floor(x / G.cell + G.u), j = Math.floor(y / G.cell + G.v); return i < 0 || j < 0 || i >= n || j >= n ? 0 : a[j * n + i]; };
    // The places taken, by cells.
    const TN = 2 * Math.ceil(RP / TAKE) + 8, first = new Int32Array(TN * TN).fill(-1), next = [], slot = (v) => clamp(Math.floor(v / TAKE) + TN / 2, 0, TN - 1);
    const occupy = (x, y, r) => { const c = slot(y) * TN + slot(x); next.push(first[c]); first[c] = taken.push([x, y, r]) - 1; };
    /** Does something stand less than `gap` from (x, y)? */
    const crowded = (x, y, gap) => {
        for (let j = slot(y - gap - WIDEST), j1 = slot(y + gap + WIDEST), i0 = slot(x - gap - WIDEST), i1 = slot(x + gap + WIDEST); j <= j1; j++) for (let i = i0; i <= i1; i++) for (let k = first[j * TN + i]; k >= 0; k = next[k]) if (Math.hypot(taken[k][0] - x, taken[k][1] - y) <= taken[k][2] + gap) return true;
        return false;
    };
    /** Room for something r metres wide: off the walls and (unless `edge`: on a lane's very edge) the carriageway, away from other things and from him who arrives. */
    const free = (x, y, r, gap = 0.6, edge = 0) => {
        if (land.off(x, y) < 2.6 + r || cell(cross, x, y) || (cell(who, x, y) && cell(who, x, y) !== edge) || plan.height(x, y) || plan.wet(x, y) || plan.rail(x, y)) return false;
        for (let k = 0; k < 8 && !edge; k++) { const X = x + Math.cos(k * TAU / 8) * r, Y = y + Math.sin(k * TAU / 8) * r; if (cell(who, X, Y) || plan.height(X, Y) || plan.rail(X, Y)) return false; }
        return !crowded(x, y, r + gap);
    };
    const take = (x, y, r) => { occupy(x, y, r); m.at(x, y, r + 1); return ground(x, y); };
    /** A mark hl along (u, v) and hw across, each way; none over a crossing's stripes. */
    const paint = (c, x, y, u, v, hl, hw, kind = FINE.paint) => {
        const P = (i, j) => { const X = x + u * hl * i - v * hw * j, Y = y + v * hl * i + u * hw * j; return [X, Y, ground(X, Y) + 0.012]; };
        f.run = f.runs[0];
        f.as(c, kind).poly(P(-1, -1), P(1, -1), P(1, 1), P(-1, 1));
        f.run = f.runs[1];
    };
    const striped = (x, y, u, v, hl, hw) => zebras.some(([X, Y, a, b, wide]) => { const k = Math.abs(u * a + v * b), q = Math.sqrt(Math.max(1 - k * k, 0)); return Math.abs((x - X) * a + (y - Y) * b) < 1.9 + hl * k + hw * q && Math.abs((y - Y) * a - (x - X) * b) < wide + hl * q + hw * k; });

    /** How many of a kind the map has in the blocks about a spot. */
    const block = cellKey(land, 80), counts = new Map(), real = (kind, x, y) => { let s = 0; for (const i of [-65536, 0, 65536]) for (const j of [-1, 0, 1]) s += counts.get(kind)?.get(block(x, y) + i + j) ?? 0; return s; };
    for (const p of map.pois) if (/^(rack|bin|post)$/.test(p.kind)) { const c = counts.get(p.kind) ?? new Map(), b = block(p.x, p.y); counts.set(p.kind, c.set(b, (c.get(b) ?? 0) + 1)); }

    // The lamps' feet, under the other end of their arms: along wired streets they are the poles.
    const arm = armOf(st), hung = new Map();
    map.lamps.onPole = new Set();
    map.lampOf.forEach((on, i) => {
        const a = map.lamps[4 * i + 3] * TAU, x = map.lamps[4 * i] - Math.cos(a) * arm, y = map.lamps[4 * i + 1] - Math.sin(a) * arm;
        if (Math.hypot(x, y) > RP) return;
        occupy(x, y, 0.15);
        if (on) hung.set(on.way, (hung.get(on.way) ?? new Map()).set(on.k, { i, at: on.at, x, y }));
    });

    // What the map knows to stand here comes before anything made up. (Of hundreds the nearest are drawn.)
    const on = map.pois.filter((p) => !ELSEWHERE.test(p.kind) && Math.hypot(p.x, p.y) < RP), most = on.map((p) => Math.hypot(p.x, p.y)).sort((a, b) => a - b)[320] ?? R;
    for (const p of on) stand(p, Math.hypot(p.x, p.y) < Math.min(R, most));
    if (az !== undefined && land.off(0, 0) < RP - 24) left();

    near.forEach((w, k) => {
        // The way at every metre: place, direction, half width; as far as it is near.
        const P = [], lane = w.rank > 1 && w.cls !== 'service' && !w.raw, main = w.rank === 3 && !w.raw, h0 = w.lot, H = h0 * 2 ** 31 | 0, lot = (i, q = 0) => lots(i, H, q);
        let S = 0, i0 = Infinity, i1 = -1;
        for (const { line: [ax, ay, bx, by, l], half } of w.segs) {
            const close = Math.hypot(ax + bx, ay + by) / 2 - l / 2 < RP + 8;
            for (let i = Math.ceil(S), t = i - S; t < l; t++, i++) if (close) { P[i] = { x: ax + (bx - ax) * t / l, y: ay + (by - ay) * t / l, u: (bx - ax) / l, v: (by - ay) / l, w: half }; i0 = Math.min(i0, i); i1 = i; }
            S += l;
        }
        S = Math.ceil(S);
        const inside = (i) => P[i] !== undefined && Math.hypot(P[i].x, P[i].y) < RP, open = (i) => inside(i) && !cell(cross, P[i].x, P[i].y);
        const side = (i, off) => [P[i].x - P[i].v * off, P[i].y + P[i].u * off];
        /** A long line from metre i to j, dashed on [paint, gap], `at` (half the width there) metres to the left of the middle, NaN for none; once all the crossings are known. */
        const line = (c, i, j, at, half, dash) => later.push(() => {
            const step = dash ? dash[0] + dash[1] : 4, phase = dash ? Math.floor(h0 * 3) : 0;
            for (let q = Math.floor((i - phase) / step) * step + phase; q < j; q += step) {
                const a = Math.max(q, i), e = Math.min(j, q + (dash ? dash[0] : 4));
                if (e <= a) continue;
                const [x, y] = side(a, at(P[a].w)), [x2, y2] = side(e, at(P[e].w)), l = Math.hypot(x2 - x, y2 - y), X = (x + x2) / 2, Y = (y + y2) / 2, u = (x2 - x) / l, v = (y2 - y) / l;
                if (l > 0.3 && seen(X, Y, 0.9) && cell(who, X, Y) === k + 1 && !striped(X, Y, u, v, l / 2, half)) paint(c, X, Y, u, v, l / 2, half);
            }
        });
        for (let i = i0; i <= i1 && lane; i++) {
            if (!open(i)) continue;
            let j = i, from = i;
            while (open(j + 1)) j++;
            let to = j;
            if (j - i >= 16) for (const s of [1, -1]) {           // both ends: a crossing, its stop line, signals at its corners
                const end = s > 0 ? i : j;
                if (!inside(end - s) || open(end - s)) continue;
                const a = end + s * 3, q = P[a], p = P[a + s * 4], [sx, sy] = side(a + s * 4, w.one ? 0 : (st.left ? 1 : -1) * s * (p.w - 0.5) / 2);
                if (!(main || (jp && q.w > 2.4)) || zebras.some(([x, y]) => Math.hypot(x - q.x, y - q.y) < 13)) continue;
                // (Nobody puts signals up in a village, nor stripes on the road of a hamlet.)
                const tiny = /^(hamlet|isolated_dwelling|farm)$/.test(plan.size), small = tiny || plan.size === 'village';
                if (main && !tiny) {
                    zebras.push([q.x, q.y, q.u, q.v, q.w]);
                    if (seen(q.x, q.y)) for (let c = Math.floor((q.w - 0.5) / 0.45), b = -c; b <= c; b += 2) paint(WHITE, ...side(a, b * 0.45), q.u, q.v, 1.7, 0.225);
                    if (q.w > 4 && !small) for (const g of [-1, 1]) { const [x, y] = side(a + s * 2, g * (q.w + 0.7)); if (land.off(x, y) > 9 && clear(x, y) && free(x, y, 0.2, 1.2)) signal(x, y, q.v * g, -q.u * g, -q.u * s, -q.v * s, q.w); }
                }
                const wide = w.one ? p.w - 0.5 : (p.w - 0.5) / 2;
                later.push(() => { if (seen(sx, sy) && !striped(sx, sy, p.u, p.v, 0.2, wide)) paint(WHITE, sx, sy, p.u, p.v, 0.18, wide); });
                if (s > 0) from = a + 5; else to = a - 5;
            }
            if (j - i > 5 && (main || jp)) for (const o of [-1, 1]) line(WHITE, from, to, (h) => o * (h - 0.42), 0.07);
            if (j - i > 5 && main) {
                if (!w.one && st.yellow) for (const o of [-0.13, 0.13]) line(YELLOW, from, to, () => o, 0.055);
                else if (!w.one) { line(WHITE, from, to, (h) => (h > 6 ? 0 : NaN), 0.075); line(WHITE, from, to, (h) => (h > 6 ? NaN : 0), 0.075, st.dash); }
                for (const o of w.one ? [0] : [-0.5, 0.5]) line(WHITE, from, to, (h) => (h > 5.2 ? o * h : NaN), 0.07, st.dash);
            }
            i = j;
        }
        for (let a = 4 + Math.floor(h0 * 14); a <= i1 && lane; a += 19 + Math.floor(lot(a, 1) * 16)) {
            if (!open(a) || !open(a - 3) || !open(a + 3)) continue;
            const [x, y] = side(a, (lot(a, 2) - 0.5) * P[a].w);
            if (seen(x, y, 0.6)) later.push(() => { if (!striped(x, y, 1, 0, 0.4, 0.4)) paint(DARK, x, y, P[a].u, P[a].v, 0.33, 0.33, FINE.lid); });
        }

        // Poles down one side at an even pace, under a lamp wherever one hangs.
        if (isWired(st, w)) {
            let last = null;
            const lamps = hung.get(w), pace = w.cls === 'service' ? POLE_M : LAMP_M;
            const stand = (x, y, i) => {
                const p = { x, y, u: P[i].u, v: P[i].v, z: take(x, y, 0.2), h: (st.poles === 'na' ? 10.5 : 9.6) + 1.6 * land.at(x, y, 3), last: last && Math.hypot(last.x - x, last.y - y) < 52 ? last : null };
                // (No wire goes through a viaduct.)
                if (p.last && [0.2, 0.4, 0.5, 0.6, 0.8].some((t) => plan.room(p.last.x + (x - p.last.x) * t, p.last.y + (y - p.last.y) * t) < 14)) p.last = null;
                poles.push(p);
                last = p;
            };
            for (let q = 0; ; q++) {
                const i = Math.floor((q + h0) * pace + (pace === LAMP_M ? 0 : 7 * (lot(q, 3) - 0.5))), lamp = lamps?.get(q);
                if (i > i1) break;
                if (lamp && P[Math.round(lamp.at)] && plan.room(lamp.x, lamp.y) > 14) { stand(lamp.x, lamp.y, Math.round(lamp.at)); map.lamps.onPole.add(4 * lamp.i); continue; }
                const spot = inside(i) && [[0, 0.45], [2, 0.3], [-3, 0.3], [0, -0.2], [4, -0.2], [-4, 0.9]].filter(([d]) => P[i + d]).map(([d, o]) => [...side(i + d, sideOf(w) * (P[i + d].w + o)), i + d, o]).find(([x, y, a, o]) => land.off(x, y) > 9 && plan.room(x, y) > 14 && clear(x, y) && free(x, y, 0.2, 1, o < 0 ? k + 1 : 0) && !between(plan, x, y, -P[a].v * sideOf(w), P[a].u * sideOf(w)));
                if (spot) stand(spot[0], spot[1], spot[2]); else last = null;
            }
        }
        if (w.rank < 2) return;

        // Guard rails between the pavement and a main street; low walls and fences where a house stands back from its lane. In stretches that end at every eighth metre of the street.
        for (const s of [-1, 1]) for (let i = i0, run = null, rail = main && lot(s + 9, 4) < (st.poles === 'jp' ? 0.8 : 0.12); i <= i1 + 1; i++) {
            let kind = '';
            if (inside(i)) {
                const [x, y] = side(i, s * (P[i].w + 0.35));
                if (land.off(x, y) > 3 && !cell(who, x, y) && !cell(cross, x, y) && !plan.height(x, y) && !crowded(x, y, 0.3)) {
                    if (rail) { if (open(i - 5) && open(i + 5) && plan.way(...side(i, s * (P[i].w + 2))) !== 2) kind = 'rail'; } else if (!main && clear(x, y)) for (let d = 1; d < 9; d += 0.9) {
                        const [a, b] = side(i, s * (P[i].w + d)), h = plan.height(a, b);
                        if (h && h < 13 && d > 1.5) kind = `${Math.floor(land.X(a) / 14)},${Math.floor(land.Y(b) / 14)}`;
                        if (h || (d > 2 && plan.way(a, b) > 1)) break;
                    }
                }
            }
            if (run && (kind !== run.kind || (i % 8 === 0 && i - run.i > 2))) { if (i - run.i > 2) barrier(run.kind, side(run.i, s * (P[run.i].w + 0.35)), side(i - 1, s * (P[i - 1].w + 0.35))); run = null; }
            if (kind && !run) run = { kind, i: kind === 'rail' && P[i - 1] ? i - 1 : i };
        }

        // The small things of a pavement: benches, planters, bins, cabinets, bicycles, rows of posts; the ribbed yellow path for the blind.
        if (main || w.cls === 'pedestrian') for (const s of [1, -1]) {
            const off = main ? 1.05 : 0.7;
            for (let i = 4 + Math.floor(9 * lot(s, 5)); i < S - 3 && i <= i1; i += 6 + Math.floor(9 * lot(i, 7 + s))) {
                if (!inside(i) || soil.town(P[i].x, P[i].y) < 0.3) continue;
                const [x, y] = side(i, s * (P[i].w + off)), { u, v } = P[i];
                if (clear(x, y, 0.5) && free(x, y, 0.75, 0.9)) thing(land.at(x, y, 9), x, y, u, v, -v * s, u * s, seen(x, y, 0.7));
            }
            if (st.tactile && main) for (let i = i0 + 1; i <= i1; i++) {
                if (!P[i] || !P[i - 1] || !seen(P[i].x, P[i].y, 0.6)) continue;
                const a = side(i - 1, s * (P[i - 1].w + 1.7)), c = side(i, s * (P[i].w + 1.7)), x = (a[0] + c[0]) / 2, y = (a[1] + c[1]) / 2, l = Math.hypot(c[0] - a[0], c[1] - a[1]);
                if (l < 0.2 || !seen(x, y, 0.45) || cell(who, x, y) || cell(cross, x, y) || plan.height(...side(i, s * (P[i].w + 2.2))) || soil.lawn(x, y) || green.wells.some(([X, Y]) => Math.hypot(X - x, Y - y) < 2.6)) continue;
                paint([232, 184, 62], x, y, (c[0] - a[0]) / l, (c[1] - a[1]) / l, l / 2, 0.15);
            }
        }

        // Vending machines with their backs to a wall; a mirror at a blind corner.
        if (st.vending) for (let i = 3; i < S - 3 && i <= i1; i += 9) {
            if (!inside(i)) continue;
            const { x: px, y: py, u, v } = P[i], s = land.at(px, py, 10) < 0.5 ? 1 : -1;
            if (land.at(px, py, 11) > 0.16) continue;
            let o = P[i].w + 0.7;
            while (o < P[i].w + 5 && !plan.height(...side(i, s * (o + 0.75)))) o += 0.4;
            const [x, y] = side(i, s * o), nx = v * s, ny = -u * s;
            if (o > P[i].w + 5 || !free(x, y, 0.55)) continue;
            const z = take(x, y, 0.6);
            if (seen(x, y, 0.7)) vend(x, y, z, u, v, nx, ny, lot(i, 12) < 0.5 ? [-0.54, 0.54] : [0]);
            if (seen(x, y, 0.7)) glow(f, x + nx * 0.7, y + ny * 0.7, z + 1.1, 3.4, [150, 178, 200]);
        }
        for (const i of st.vending && !main ? [6, S - 7] : []) {
            if (!inside(i) || land.at(P[i].x, P[i].y, 13) > 0.4) continue;
            const s = lot(i, 14) < 0.5 ? 1 : -1, [x, y] = side(i, s * (P[i].w + 0.4)), { u, v } = P[i], e = i > 6 ? -1 : 1;
            if (!free(x, y, 0.15)) continue;
            // (It looks up the lane, at whoever comes to the corner.)
            const z = take(x, y, 0.3), l = Math.hypot(1, 0.55), fx = (u * e + v * s * 0.55) / l, fy = (v * e - u * s * 0.55) / l, orange = [217, 106, 44];
            if (!seen(x, y, 0.5)) continue;
            m.as(orange).rod(x, y, z, z + 2.9, 0.045);
            for (const [q, mat, c] of [[0.44, MAT.plain, orange], [0.37, MAT.mirror, STEEL]]) {
                const o = mat ? 0.12 : 0.08, mid = m.as(c, mat).vert(x + fx * o, y + fy * o, z + 2.55, fx, fy, -0.1, 0, 0);
                for (let t = 0; t < 14; t++) { const a = Math.cos(t * TAU / 14), b = Math.sin(t * TAU / 14); m.tri(mid, m.vert(x + fx * o - fy * a * q, y + fy * o + fx * a * q, z + 2.55 + b * q, fx * 0.86 - fy * a * 0.5, fy * 0.86 + fx * a * 0.5, b * 0.5 - 0.1, 0, 0), mid + 1 + (t + 1) % 14); }
            }
        }
    });

    for (const draw of later) draw();
    green.zebras = zebras;

    // (Where people play nothing stands but what belongs there: geo/grounds.js.)
    const played = (x, y) => (map.pitches ?? []).some((g) => [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]].some(([a, b]) => inside(g, x + a, y + b)));
    // A wide square is never quite empty: troughs of flowers with a bench beside them, well apart, at most one to a cell of the map.
    const far = RP - 12, [I0, I1, J0, J1] = [land.X(-far), land.X(far), land.Y(-far), land.Y(far)].map((v) => Math.floor(v / SQUARE));
    for (let J = J0; J <= J1; J++) for (let I = I0; I <= I1; I++) {
        const x = land.x((I + 0.5 + 0.3 * (lots(I, J, 21) - 0.5)) * SQUARE), y = land.y((J + 0.5 + 0.3 * (lots(I, J, 22) - 0.5)) * SQUARE);
        if (lots(I, J, 20) > 0.4 || Math.hypot(x, y) > far || played(x, y) || land.off(x, y) < 6.4 || soil.town(x, y) < 0.6 || soil.lawn(x, y) || plan.way(x, y) || [0, 1, 2, 3, 4, 5].some((k) => { const p = x + 6 * Math.cos(k * TAU / 6), q = y + 6 * Math.sin(k * TAU / 6); return plan.height(p, q) || plan.way(p, q) > 1 || plan.wet(p, q) || plan.rail(p, q); }) || !free(x, y, 1.6, 9)) continue;
        const by = beside(x, y, 24), turn = lots(I, J, 23) < 0.5, u = by ? (turn ? -by.v : by.u) : Number(turn), v = by ? (turn ? by.u : by.v) : Number(!turn), z = take(x, y, 1.6), show = seen(x, y, 0.6);
        if (show) planter(x, y, z, u, v, 1.1, 0.42);
        if (lots(I, J, 24) < 0.67) thing(0.99, x - v * 1.1, y + u * 1.1, u, v, v, -u, show);
    }

    /** The nearest street (`rank`: from that on; 1: a path too) to a point, less than `least` metres off: its direction, the side the point is on (away from the street), how far its edge is and how wide half of it. */
    function beside(x, y, least = 14, rank = 2) {
        let best = null;
        for (const w of near) if (w.rank >= rank) for (const { line: [ax, ay, bx, by, l], half } of w.segs) {
            const t = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / (l * l), 0, 1), dx = x - ax - (bx - ax) * t, dy = y - ay - (by - ay) * t, d = Math.hypot(dx, dy);
            if (d - half < least) { least = d - half; best = { u: (bx - ax) / l, v: (by - ay) / l, s: (bx - ax) * dy - (by - ay) * dx < 0 ? -1 : 1, off: d - half, half }; }
        }
        return best && { u: best.u, v: best.v, nx: -best.v * best.s, ny: best.u * best.s, off: best.off, half: best.half };
    }
    /** A thing the map has: where it is, or, if that is in the carriageway or a wall, just beside it on the pavement. `show`: near enough to be drawn; it takes its place all the same. */
    function stand({ x, y, kind }, show) {
        if (STANDING.has(kind)) {
            // (Out of town it is a path that things stand by.)
            const q = (/^(barrier|toilets|hire|charge|locker)$/.test(kind) ? null : beside(x, y, 5, 1)) ?? beside(x, y) ?? { u: 1, v: 0, nx: 0, ny: 1, off: 9, half: 1 }, { u, v, nx, ny } = q;
            const row = (as, r) => { for (const o of [Math.max(0, 0.35 + r - q.off), 0.9, 1.6, -0.8]) { const X = x + nx * o, Y = y + ny * o; if (as.every((a) => free(X + u * a, Y + v * a, r, 0.25))) { for (const a of as) take(X + u * a, Y + v * a, r); return [X, Y, ground(X, Y)]; } } return null; };
            setFixture(kind, { x, y }, { q, row, k: land.at(x, y, 1), show, foot: reach.foot, st, m, soil, plan, ground, walls: green.walls, wells: green.wells, free: (X, Y, r) => free(X, Y, r, 0.1), take, light: (X, Y, z, r, c) => glow(f, X, Y, z, r, c), bike, bench: (...a) => benchAt(m, reach, ...a) });
            return;
        }
        const q = beside(x, y) ?? { u: 1, v: 0, nx: 0, ny: 1, off: 9 }, { u, v, nx, ny } = q, k = land.at(x, y, 1);
        /** The side of a thing that is seen on arrival: what is on its front is put there. */
        const front = (X, Y) => ((X - hx) * nx + (Y - hy) * ny > 0 ? [-nx, -ny] : [nx, ny]);
        const place = (r, min = 0.35, any = show) => { for (const o of [Math.max(0, min + r - q.off), 0.9, 1.6, -0.8]) { const X = x + nx * o, Y = y + ny * o; if (free(X, Y, r, 0.25)) { const z = take(X, Y, r); return any ? [X, Y, z] : null; } } return null; };
        if (kind === 'bin') {
            const at = place(0.25);
            if (at && reach.foot && Math.hypot(x, y) < reach.foot) m.set(thingOf('bin'), at, [1, 0, 0], [0, 1, 0], [0, 0, 1], k < 0.5 ? [58, 78, 66] : [92, 96, 98]);
            else if (at) m.as(k < 0.5 ? [58, 78, 66] : [92, 96, 98]).drum(at[0], at[1], at[2], at[2] + 0.86, 0.23, 0.05).as(DARK).drum(at[0], at[1], at[2] + 0.68, at[2] + 0.76, 0.24);
        } else if (kind === 'post') {
            const at = land.off(x, y) > 1.6 && !plan.height(x, y) ? [x, y, take(x, y, 0.1)] : null;
            if (at && show) m.as(st.lamp === 'lantern' ? [44, 48, 50] : STEEL).rod(...at, at[2] + 0.88, 0.055).rod(at[0], at[1], at[2] + 0.88, at[2] + 0.94, 0.07, 0.02);
        } else if (kind === 'rack') {
            const at = place(1.1);
            for (let i = 0; at && i < 5; i++) {
                const a = (i - 2) * 0.72, X = at[0] + u * a, Y = at[1] + v * a;
                m.as(STEEL).rod(X - nx * 0.35, Y - ny * 0.35, at[2], at[2] + 0.78, 0.022).rod(X + nx * 0.35, Y + ny * 0.35, at[2], at[2] + 0.78, 0.022).box(X, Y, at[2] + 0.76, at[2] + 0.8, nx, ny, 0.36, 0.02);
                if (hash(k, i) < 0.7) bike(X + u * 0.16, Y + v * 0.16, nx + 0.1 * u, ny + 0.1 * v, hash(i, k));
            }
        } else if (kind === 'letters') {
            const at = place(0.35), c = { japan: [196, 44, 36], britain: [190, 34, 34], america: [38, 66, 122], china: [36, 104, 66], north: [232, 182, 36], france: [232, 182, 36], mediterranean: [190, 46, 40], alps: [232, 182, 36] }[st.name] ?? [196, 52, 40];
            if (!at) return;
            const [X, Y, z] = at, [fx, fy] = front(X, Y);
            if (st.name === 'britain') m.as(DARK).drum(X, Y, z, z + 0.12, 0.25).as(c).drum(X, Y, z + 0.12, z + 1.42, 0.23).drum(X, Y, z + 1.42, z + 1.5, 0.27, 0.09);      // the pillar box
            else if (st.name === 'america') {                         // round-headed, on four legs
                for (const [a, o] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) m.as(c).rod(X + u * a * 0.24 + nx * o * 0.2, Y + v * a * 0.24 + ny * o * 0.2, z, z + 0.3, 0.03);
                m.box(X, Y, z + 0.28, z + 0.95, u, v, 0.28, 0.25, true);
                const A = (k, e) => { const g = k * Math.PI / 6; return [X + u * e * 0.28 + nx * 0.25 * Math.cos(g), Y + v * e * 0.28 + ny * 0.25 * Math.cos(g), z + 0.95 + 0.25 * Math.sin(g)]; };
                for (let k = 0; k < 6; k++) { m.poly(A(k, -1), A(k, 1), A(k + 1, 1), A(k + 1, -1)); for (const e of [-1, 1]) m.poly(A(k, e), A(k + 1, e), A(0, e).map((q, w) => (q + A(6, e)[w]) / 2)); }
            } else m.as(c).box(X, Y, z + 0.42, z + 1.32, u, v, 0.25, 0.19, true).box(X, Y, z + 1.32, z + 1.37, u, v, 0.28, 0.22, true).as(DARK).box(X, Y, z, z + 0.42, u, v, 0.07, 0.07);
            const deep = st.name === 'britain' ? 0.232 : st.name === 'america' ? 0.255 : 0.195;
            m.as([26, 27, 30]).box(X + fx * deep, Y + fy * deep, z + 1.08, z + 1.13, u, v, 0.14, 0.006).as([232, 230, 220]).box(X + fx * deep, Y + fy * deep, z + 0.8, z + 0.96, u, v, 0.09, 0.006);
        } else if (kind === 'recycling') {
            const at = place(1.5);
            for (let i = 0; at && i < 3; i++) {                       // a sloping lid, a hole to throw things in, a label
                const c = [[58, 92, 68], [52, 78, 116], [190, 162, 62]][i], X = at[0] + u * (i - 1) * 1.12, Y = at[1] + v * (i - 1) * 1.12, z = at[2], [fx, fy] = front(X, Y), Q = (a, o, h) => [X + u * a * 0.5 + fx * o * 0.45, Y + v * a * 0.5 + fy * o * 0.45, z + h];
                m.as([44, 46, 50]).box(X, Y, z, z + 0.1, u, v, 0.44, 0.4).as(c).box(X, Y, z + 0.1, z + 1.08, u, v, 0.48, 0.43);
                m.as(shade(c, 0.78)).poly(Q(-1, 1, 1.06), Q(1, 1, 1.06), Q(1, -1, 1.38), Q(-1, -1, 1.38)).poly(Q(-1, -1, 1.06), Q(1, -1, 1.06), Q(1, -1, 1.38), Q(-1, -1, 1.38));
                for (const a of [-1, 1]) m.poly(Q(a, 1, 1.06), Q(a, -1, 1.06), Q(a, -1, 1.38));
                m.as([22, 23, 26]).box(X + fx * 0.434, Y + fy * 0.434, z + 0.84, z + 0.99, u, v, 0.16, 0.006).as([228, 228, 220]).box(X + fx * 0.434, Y + fy * 0.434, z + 0.5, z + 0.72, u, v, 0.15, 0.006);
            }
        } else if (kind === 'phone') {
            const at = place(0.55), c = st.name === 'britain' ? [176, 32, 32] : [84, 94, 102];
            if (!at) return;
            const [X, Y, z] = at;                                     // glazed on every side, its frame round it, a light in its roof
            m.as([150, 158, 162], MAT.pane, 9).box(X, Y, z + 0.16, z + 2.12, u, v, 0.42, 0.42).as(c).box(X, Y, z, z + 0.18, u, v, 0.46, 0.46).box(X, Y, z + 2.1, z + 2.34, u, v, 0.47, 0.47, true);
            if (st.name === 'britain') m.drum(X, Y, z + 2.34, z + 2.38, 0.42, 0.13);
            for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) m.box(X + (u * i + nx * j) * 0.43, Y + (v * i + ny * j) * 0.43, z, z + 2.12, u, v, 0.035, 0.035);
            const [fx, fy] = front(X, Y);
            m.as([40, 42, 46]).box(X + fx * 0.44, Y + fy * 0.44, z + 1.1, z + 1.5, u, v, 0.1, 0.012).as([236, 236, 230]).box(X + fx * 0.475, Y + fy * 0.475, z + 2.15, z + 2.29, u, v, 0.34, 0.006);
            glow(f, X, Y, z + 1.95, 1.7, [214, 224, 230]);
        } else if (kind === 'statue') {
            const at = k < 0.6 ? place(0.8) : null, c = k < 0.3 ? [86, 82, 68] : [150, 148, 142];
            if (!at) return;
            // On a stepped plinth somebody in a long coat, one arm at the side and one across the chest.
            const [X, Y, z] = at, F = z + 1.36, stone = [158, 154, 146], [fx, fy] = front(X, Y);
            m.as(stone, MAT.skin, SKIN.concrete).box(X, Y, z - 0.1, z + 0.14, u, v, 0.72, 0.72).box(X, Y, z + 0.14, z + 1.2, u, v, 0.5, 0.5).box(X, Y, z + 1.2, F, u, v, 0.58, 0.58, true);
            m.as(c).turned(X, Y, F, [[0, 0.27, 0.22], [0.08, 0.26, 0.21], [0.5, 0.22, 0.17], [0.92, 0.19, 0.14], [1.08, 0.2, 0.14], [1.32, 0.245, 0.15], [1.42, 0.235, 0.135], [1.49, 0.13, 0.1], [1.53, 0.062, 0.065], [1.58, 0.06, 0.066], [1.62, 0.082, 0.098], [1.71, 0.092, 0.112], [1.8, 0.08, 0.098], [1.86, 0.045, 0.055], [1.88, 0.004, 0.004]], u, v, 12);
            m.turned(X + u * 0.26, Y + v * 0.26, F, [[0.72, 0.02, 0.03], [0.76, 0.045, 0.05], [1.08, 0.055, 0.06], [1.36, 0.07, 0.075], [1.42, 0.03, 0.03]], u, v, 6).turned(X - u * 0.25, Y - v * 0.25, F, [[0.98, 0.03, 0.04], [1.04, 0.055, 0.07], [1.36, 0.07, 0.075], [1.42, 0.03, 0.03]], u, v, 6);
            m.box(X - u * 0.12 + fx * 0.15, Y - v * 0.12 + fy * 0.15, F + 1.03, F + 1.12, u, v, 0.16, 0.045, true);
        } else if (kind === 'shelter') roof(place(1.7), 1.6, 1.6);
        else if (kind === 'bus') {
            const at = place(0.2, 0.5, true);                         // (its shelter's place is taken too, however far it is)
            if (!at) return;
            const [X, Y, z] = at, sx = X + nx * 1.5 + u * 2.4, sy = Y + ny * 1.5 + v * 2.4, shelter = k < 0.75 && free(sx, sy, 1.5, 0.3) && [sx, sy, take(sx, sy, 1.5)], c = { japan: [226, 226, 220], britain: [190, 34, 34], america: [40, 70, 130], seasia: [44, 92, 150] }[st.name] ?? [48, 92, 156];
            if (!show) return;
            m.at(X, Y, 1.2).as(STEEL).rod(X, Y, z, z + 2.75, 0.035).as(c).box(X, Y, z + 2.1, z + 2.7, nx, ny, 0.24, 0.025, true).as([236, 234, 226]).box(X, Y, z + 1.25, z + 1.8, nx, ny, 0.17, 0.02, true);
            if (shelter) { m.at(sx, sy, 2.5); roof(shelter, 1.7, 0.75, true); }
        }
        /** A roof on posts, hx along the street and hy across; for a stop with a pane behind, a bench and a light. */
        function roof(at, hx, hy, stop = false) {
            if (!at) return;
            const [X, Y, z] = at, P = (i, j) => [X + u * i * hx + nx * j * hy, Y + v * i * hx + ny * j * hy];
            plan.dry.push([...P(-1, -1), ...P(1, -1), ...P(1, 1), ...P(-1, 1)]);
            m.as([92, 98, 104]);
            if (!stop) {                                              // a park's shelter: four posts, a hipped roof, a table and two benches
                const wood = [118, 88, 64], E = (i, j) => [...P(i * 1.16, j * 1.16), z + 2.3], top = [X, Y, z + 3.15];
                for (const [i, j] of [[-0.9, 0.9], [0.9, 0.9], [-0.9, -0.9], [0.9, -0.9]]) m.as(wood, MAT.skin, SKIN.boards).box(...P(i, j), z - 0.1, z + 2.34, u, v, 0.07, 0.07);
                for (const a of [-0.9, 0.9]) m.box(...P(0, a), z + 2.2, z + 2.34, u, v, hx * 0.96, 0.05, true).box(...P(a, 0), z + 2.2, z + 2.34, nx, ny, hy * 0.96, 0.05, true);
                m.as([104, 74, 58], MAT.slate, 21);
                for (const [a, b] of [[[-1, -1], [1, -1]], [[1, -1], [1, 1]], [[1, 1], [-1, 1]], [[-1, 1], [-1, -1]]]) m.poly(E(...a), E(...b), top);
                m.as(shade(wood, 1.1), MAT.ribs).box(X, Y, z + 0.68, z + 0.74, u, v, 0.85, 0.36, true).box(...P(0, 0.42), z + 0.4, z + 0.45, u, v, 0.85, 0.14, true).box(...P(0, -0.42), z + 0.4, z + 0.45, u, v, 0.85, 0.14, true);
                for (const a of [-0.4, 0.4]) m.as(wood).box(...P(a, 0), z, z + 0.68, nx, ny, 0.08, 0.05).box(...P(a, 0), z + 0.32, z + 0.4, nx, ny, 0.78, 0.04, true);
                return;
            }
            for (const i of [-0.94, 0.94]) m.rod(...P(i, 0.9), z, z + 2.4, 0.04);
            m.as([70, 78, 86]).box(X, Y, z + 2.4, z + 2.5, u, v, hx, hy, true);
            m.as([186, 202, 208], MAT.plain, 2).box(...P(0, 0.9), z + 0.3, z + 2.2, u, v, hx * 0.92, 0.02, true).as([150, 120, 88], MAT.ribs).box(...P(0, 0.45), z + 0.42, z + 0.48, u, v, hx * 0.7, 0.18, true);
            glow(f, ...P(0, 0), z + 2.3, 2.2, [236, 230, 210]);
        }
    }

    function vend(x, y, z, u, v, nx, ny, at) {
        for (const c of at) {
            const X = x + u * c, Y = y + v * c, tone = pick(SIGNS, land.at(X, Y, 15) * 0.3);
            // (Near by it has a door, a flap and buttons.)
            if (reach.foot && X * X + Y * Y < reach.foot ** 2) m.set(thingOf('vend'), [X, Y, z], [ny, -nx, 0], [nx, ny, 0], [0, 0, 1], tone); else m.as(tone).box(X, Y, z - 0.2, z + 1.85, u, v, 0.5, 0.36);
            m.as(tone, MAT.vending, 1 + Math.floor(land.at(X, Y, 16) * 126)).face(X + nx * 0.37 + ny * 0.46, Y + ny * 0.37 - nx * 0.46, X + nx * 0.37 - ny * 0.46, Y + ny * 0.37 + nx * 0.46, z + 0.12, z + 1.78, true);
        }
    }
    /** A few steps ahead of where one arrives: machines still lit where there are such; at some places an open umbrella or a bicycle, just left. */
    function left() {
        const a = az * TAU / 360, u = Math.sin(a), v = Math.cos(a), nx = v * side0, ny = -u * side0, k = hash(az, side0), P = (d, c) => [hx + u * d - nx * c, hy + v * d - ny * c];
        const find = (d, c0, back) => { for (; d < 19; d += 0.7) for (let c = c0; c < 6.5 && !plan.height(...P(d, c)); c += 0.3) if ((back ? plan.height(...P(d, c + 0.75)) && free(...P(d, c), 0.5, 0.6, cell(who, ...P(d, c))) : free(...P(d, c), 0.5))) return P(d, c); return null; };
        const wall = st.vending && find(6.5, 0.9, true), open = k < 0.75 && find(8, 0.7);
        if (wall) { const z = take(...wall, 0.9); if (seen(...wall, 0.7)) vend(...wall, z, u, v, nx, ny, [-0.54, 0.54]); }
        if (!open || !free(...open, 0.5) || (used?.any && used.near(R > 120 ? 560 : 410)(...open))) return;      // (nobody leaves one among the crops)
        const z = take(...open, 0.6);
        if (!seen(...open, 0.7)) return;
        if (k < 0.4) umbrella(...open, z, Math.atan2(open[1] - hy, open[0] - hx) + 1.75 * side0); else bike(...open, u + 0.5 * nx, v + 0.5 * ny, k * 5 % 0.4);
    }
    /** An open umbrella on its rim and the end of its handle, which points along angle `a`. */
    function umbrella(x, y, z, a) {
        const R = 0.54, D = 0.24, t = Math.atan2(R, 0.66), c = Math.cos(t), s = Math.sin(t), col = st.name === 'japan' ? [226, 232, 234] : pick([[184, 40, 34], [206, 150, 44], [40, 66, 112]], land.at(x, y, 17));
        if (reach.foot) { const u = Math.cos(a), v = Math.sin(a); m.set(thingOf('umbrella'), [x, y, z + D * s + R * c], [u * c, v * c, -s], [-v, u, 0], [u * s, v * s, c], col, 40); return; }
        const P = (d, r = 0, k = 0) => { const p = r * Math.cos(k * TAU / 8), q = r * Math.sin(k * TAU / 8), h = c * d + s * q; return [x + Math.cos(a) * h - Math.sin(a) * p, y + Math.sin(a) * h + Math.cos(a) * p, z + D * s + R * c - s * d + c * q]; };
        for (let k = 0; k < 8; k++) {
            m.as(col, MAT.awning).poly(P(0.09, 0.32, k), P(0.09, 0.32, k + 1), P(0)).poly(P(D, R, k), P(D, R, k + 1), P(0.09, 0.32, k + 1), P(0.09, 0.32, k));
            wire(f, STEEL, P(0.35), P(0.11, 0.32, k), 0.008);
        }
        wire(f, STEEL, P(-0.07), P(0.78), 0.016);
        wire(f, [66, 44, 32], P(0.76), P(0.9), 0.032);
    }
    /** One of the pavement's things at (x, y), along (u, v), its back to (nx, ny), the houses. `show`: near enough to be drawn; it takes its place all the same. */
    function thing(k, x, y, u, v, nx, ny, show) {
        const n = k * 97 % 1, bikes = k < st.bikes * 0.45;
        // (What the map knows here is not made up besides.)
        if ((bikes && real('rack', x, y) > 2) || (n >= 0.62 && n < 0.78 && real('bin', x, y) > 3) || (n >= 0.9 && real('post', x, y) > 5)) return;
        const z = take(x, y, 0.9), near = reach.foot && Math.hypot(x, y) < reach.foot, P = (a, o) => [x + u * a + nx * o, y + v * a + ny * o];
        if (!show || (bikes && Math.hypot(x, y) > 62)) return;
        if (bikes) { for (let i = 0; i < 2 + 4 * n; i++) bike(...P((i - 1.5 - n) * 0.62, 0), nx + 0.25 * u, ny + 0.25 * v, hash(k, i)); } else if (n < 0.34) {                                 // a bench facing the street
            const wood = n < 0.2 ? [132, 96, 66] : [150, 150, 146];
            if (near) m.set(thingOf('bench'), [x, y, z], [-ny, nx, 0], [-nx, -ny, 0], [0, 0, 1], wood);
            else m.as(wood, MAT.ribs).box(...P(0, 0), z + 0.40, z + 0.46, u, v, 0.85, 0.22, true).box(...P(0, 0.24), z + 0.56, z + 0.86, u, v, 0.85, 0.025, true).as(DARK);
            for (const a of near ? [] : [-0.66, 0.66]) m.box(...P(a, 0.05), z, z + 0.42, nx, ny, 0.2, 0.03).rod(...P(a, 0.24), z + 0.4, z + 0.84, 0.025);
        } else if (n < 0.62) planter(x, y, z, u, v, 0.7 + 0.5 * k, 0.32);
        else if (n < 0.78 && near) m.set(thingOf('bin'), [x, y, z], [1, 0, 0], [0, 1, 0], [0, 0, 1], n < 0.7 ? [58, 78, 66] : [92, 96, 98]);
        else if (n < 0.78) m.as(n < 0.7 ? [58, 78, 66] : [92, 96, 98]).drum(x, y, z, z + 0.82, 0.23, 0.05).as(DARK).drum(x, y, z + 0.66, z + 0.74, 0.24);
        else if (n < 0.9) {                                            // a street cabinet: a plinth, two doors, their lock and louvres
            const s = (x - hx) * nx + (y - hy) * ny > 0 ? -1 : 1, F = (a) => [x + u * a + nx * s * 0.194, y + v * a + ny * s * 0.194];
            m.as([96, 98, 100]).box(x, y, z - 0.05, z + 0.1, u, v, 0.5, 0.17).as([142, 150, 140]).box(x, y, z + 0.1, z + 1.22, u, v, 0.52, 0.19).as([120, 128, 120]).box(x, y, z + 1.22, z + 1.27, u, v, 0.55, 0.22, true);
            m.as([92, 100, 92]).box(...F(0), z + 0.14, z + 1.18, u, v, 0.006, 0.004).as([60, 62, 64]).box(...F(0.07), z + 0.66, z + 0.76, u, v, 0.018, 0.012).as([142, 150, 140], MAT.ribs);
            for (const a of [-0.27, 0.27]) m.box(...F(a), z + 0.96, z + 1.12, u, v, 0.16, 0.006);
        }
        else for (let i = -2; i < 3; i++) { const q = P(i * 1.4, -0.3); if (!cell(who, ...q)) m.as(st.lamp === 'lantern' ? [44, 48, 50] : STEEL).rod(...q, z, z + 0.86, 0.055).rod(...q, z + 0.86, z + 0.92, 0.07, 0.02); }
    }
    /** A trough of stone or a wooden tub, what grows in it goes by `green.pots`. */
    function planter(x, y, z, u, v, hx, hy) {
        const c = st.name === 'france' || st.name === 'mediterranean' ? [118, 112, 98] : [158, 154, 146], h = 0.44;
        m.as(c, MAT.skin, SKIN.concrete).box(x, y, z - 0.1, z + h, u, v, hx, hy).as(shade(c, 1.08)).box(x, y, z + h, z + h + 0.05, u, v, hx + 0.03, hy + 0.03).as([62, 50, 40]).lid(x, y, z + h + 0.055, u, v, hx - 0.07, hy - 0.07);
        for (let a = -hx + 0.25; a < hx; a += 0.42) green.pots.push(x + u * a, y + v * a, z + h + 0.03, 0.55 + 0.3 * land.at(x + u * a, y + v * a, 18), land.at(x + u * a, y + v * a, 19));
    }
    /** A parked bicycle, all of thin lines. */
    function bike(x, y, u, v, k, own = null) {
        const l0 = Math.hypot(u, v), z = ground(x, y), c = own ?? pick([[40, 42, 48], [120, 40, 38], [178, 182, 184], [46, 70, 98], [206, 200, 186]], k), far = Math.hypot(x, y);
        if (reach.foot && far < reach.foot * 0.8) { const [o, F, L, U] = poseOn(ground, x, y, u / l0, v / l0, 0.5, 0.1); m.at(x, y, 1).set(vehicle(k > 0.35 ? 'shopper' : 'bicycle', far < reach.foot * 0.22 ? 0 : far < reach.foot * 0.5 ? 1 : 2), o, F, L.map((q, i) => q + U[i] * 0.09), U.map((q, i) => q - L[i] * 0.09), c, Math.floor(k * 37) % 5); return; }
        const P = (a, h, o = 0) => [x + (u * a - v * o) / l0, y + (v * a + u * o) / l0, z + h];
        for (const a of [-0.52, 0.52]) for (let t = 0, W = Math.hypot(x, y) < 12 ? 22 : Math.hypot(x, y) < 24 ? 14 : 8; t < W; t++) wire(f, [34, 34, 38], P(a + 0.33 * Math.cos(t * TAU / W), 0.33 + 0.33 * Math.sin(t * TAU / W)), P(a + 0.33 * Math.cos((t + 1) * TAU / W), 0.33 + 0.33 * Math.sin((t + 1) * TAU / W)), 0.032);
        for (const [a, b, w] of [[P(-0.52, 0.33), P(-0.06, 0.29), 0.022], [P(-0.06, 0.29), P(-0.2, 0.84), 0.03], [P(-0.52, 0.33), P(-0.15, 0.66), 0.018], [P(-0.06, 0.29), P(0.37, 0.70), 0.034], [P(-0.14, 0.62), P(0.36, 0.76), 0.03], [P(0.52, 0.33), P(0.33, 0.98), 0.028], [P(0.31, 1, -0.27), P(0.31, 1, 0.27), 0.026],
            [P(-0.32, 0.86), P(-0.08, 0.87), 0.075], [P(-0.7, 0.70), P(-0.22, 0.70), 0.05], [P(-0.52, 0.33), P(-0.64, 0.7), 0.014]]) wire(f, c, a, b, w);
        // Its cranks and pedals, and the stand it leans on.
        for (const [a, b, w] of [[P(-0.15, 0.17, 0.07), P(0.03, 0.41, -0.07), 0.02], [P(-0.15, 0.17, 0.05), P(-0.15, 0.17, 0.15), 0.05], [P(0.03, 0.41, -0.05), P(0.03, 0.41, -0.15), 0.05], [P(-0.5, 0.3, 0.03), P(-0.62, 0.01, 0.13), 0.016]]) wire(f, [46, 48, 52], a, b, w);
        if (k > 0.35) for (const h of [0.76, 0.85, 0.94]) for (const [a, o, a2, o2] of [[0.42, -0.15, 0.7, -0.15], [0.7, -0.15, 0.7, 0.15], [0.7, 0.15, 0.42, 0.15], [0.42, 0.15, 0.42, -0.15]]) wire(f, STEEL, P(a, h, o), P(a2, h, o2), 0.012);
    }

    /** The junctions as cells of 16 m; of those side by side one, found by falling lots, speaks for all: its number says when the signals change, its first street which of them go together. */
    function junctionOf(x, y) {
        const C = 32, W = Math.floor(n / C) + 6, I0 = Math.floor(G.I / C) - 2, J0 = Math.floor(G.J / C) - 2;      // (cells of half a metre)
        if (!all) {
            all = new Uint8Array(W * W);
            // (Of each cell the southernmost, westernmost spot says which street is the first.)
            const from = new Int32Array(W * W).fill(N);
            for (const i of shared) { const x1 = i % n, c = (Math.floor((G.J + (i - x1) / n) / C) - J0) * W + Math.floor((G.I + x1) / C) - I0; if (i < from[c]) { from[c] = i; all[c] = 1 + dir[i]; } }
        }
        const lotOf = (c) => (all[c] ? lots(I0 + c % W, J0 + Math.floor(c / W), 25) : 2), round = (c, r) => { let best = c; for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (lotOf(c + j * W + i) < lotOf(best)) best = c + j * W + i; return best; };
        let c = round((Math.floor(land.Y(y) * 2 / C) - J0) * W + Math.floor(land.X(x) * 2 / C) - I0, 2);
        for (let to = round(c, 1); to !== c; to = round(c, 1)) c = to;
        const a = Math.max(all[c] - 1, 0) * Math.PI / 180;
        return { u: Math.cos(a), v: Math.sin(a), o: Math.floor(16 * lots(I0 + c % W, J0 + Math.floor(c / W), 26)) };
    }
    /** A signal on its arm (ax, ay) over the street, looking toward (fx, fy). It changes (render/town.js): a lamp's number says which it is, which street of its junction it serves, and when that began. */
    function signal(x, y, ax, ay, fx, fy, half) {
        const z = take(x, y, 0.2);
        if (!seen(x, y)) return;
        const J = junctionOf(x + ax * half, y + ay * half), cross = Math.abs(J.u * fx + J.v * fy) < 0.7 ? 1 : 0;
        for (const p of [0, 7, 8]) green.blink |= 1 << (p - J.o - 8 * cross & 15);
        const len = Math.min(3.4, half * 0.7), X = x + ax * len, Y = y + ay * len, h = z + 5.2, c = jp ? [188, 190, 188] : [70, 74, 78], lamps = [[38, 200, 150], [238, 176, 40], [238, 44, 30]];
        m.as(c).rod(x, y, z, z + 6, 0.10, 0.08).box(x + ax * len / 2, y + ay * len / 2, h + 0.3, h + 0.38, ax, ay, len / 2, 0.04, true);
        m.as(jp ? c : [40, 44, 44]).box(X, Y, h - (jp ? 0.21 : 0.55), h + (jp ? 0.21 : 0.55), ax, ay, jp ? 0.62 : 0.18, 0.1, true);
        lamps.forEach((light, i) => {
            const code = 1 + i + 4 * cross + 8 * J.o, o = jp ? (i - 1) * 0.38 : 0, px = X + ax * o + fx * 0.115, py = Y + ay * o + fy * 0.115, pz = h + (jp ? 0 : (i - 1) * 0.35);
            m.as(light, MAT.signal, code).face(px - fy * 0.14, py + fx * 0.14, px + fy * 0.14, py - fx * 0.14, pz - 0.14, pz + 0.14, true);
            glow(f, px + fx * 0.05, py + fy * 0.05, pz, 1.1, light, code);
        });
    }

    /** One stretch of guard rail, garden wall or fence between two points; what it is goes by the plot. */
    function barrier(kind, [x, y], [x2, y2]) {
        const l = Math.hypot(x2 - x, y2 - y), ux = (x2 - x) / l, uy = (y2 - y) / l, mx = (x + x2) / 2, my = (y + y2) / 2, za = ground(x, y), zb = ground(x2, y2), lo = Math.min(za, zb), hi = Math.max(za, zb), show = seen(mx, my, 0.75);
        const wall = (half, top, open) => green.walls.push(mx - ux * l / 2, my - uy * l / 2, mx + ux * l / 2, my + uy * l / 2, half, top, Number(open));
        m.at(mx, my, l / 2);
        if (kind === 'rail') {
            wall(0.05, hi + 0.84, true);
            if (!show) return;
            const c = jp ? WHITE : STEEL;
            // (A post every two metres from where it begins, and the rails end with the last. Farther off ribbons will do.)
            const near = Math.hypot(mx, my) - l / 2 < (reach.foot ?? 0), posts = Math.floor((l + 0.35) / 2), to = l - 2 * posts < 0.35 ? l : 2 * posts, ex = x + ux * to, ey = y + uy * to;
            for (let k = 0; k <= posts; k++) { const a = Math.min(2 * k, l), X = x + ux * a, Y = y + uy * a, z = ground(X, Y); m.as(c); if (near) m.pipe([X, Y, z], [X, Y, z + 0.81], 0.04); else m.rod(X, Y, z, z + 0.84, 0.045); }
            for (const h of [0.8, 0.5, 0.24]) { const A = [x, y, za + h], B = [ex, ey, za + (zb - za) * to / l + h]; if (near) m.as(c).pipe(A, B, h > 0.7 ? 0.034 : 0.022); else wire(f, c, A, B, h > 0.7 ? 0.075 : 0.045); }
            return;
        }
        const [px, py] = kind.split(',').map(Number), k = lots(px, py, 27) / st.fences, h = hi + 0.9 + 0.7 * lots(px, py, 28), e = l / 2 + 0.5, grey = [168, 166, 160];
        if (land.at(mx, my, 29) < 0.14) return;                        // a gate stands open
        if (lots(px, py, 30) < st.hedges) {
            const w = 0.34, H = h - hi + 0.15;
            wall(w + LEAVES, hi + H + LEAVES, false);
            if (!show) return;
            m.as([124, 150, 94]).box(mx, my, lo - 0.3, hi + H - 0.2, ux, uy, e - 0.18, w - 0.14);      // (its shady inside; the leaves: geo/flora.js)
            green.hedges.push(mx - ux * e, my - uy * e, mx + ux * e, my + uy * e, lo, hi + H, w);
            return;
        }
        if (k > 1) return;                                             // no fence here
        wall(0.07, h, k >= 0.5);
        if (!show) return;
        if (k < 0.5) {
            const c = k < 0.3 ? grey : pick(st.houses, k * 2);
            m.as(c, MAT.skin, k < 0.3 ? SKIN.concrete : 0).box(mx, my, lo - 0.4, h, ux, uy, e, 0.07).as(shade(c, 0.86)).box(mx, my, h, h + 0.06, ux, uy, e, 0.11);
        } else {
            m.as(grey, MAT.skin, SKIN.concrete).box(mx, my, lo - 0.4, hi + 0.42, ux, uy, e, 0.07);
            bars(f, mx - ux * e, my - uy * e, mx + ux * e, my + uy * e, hi + 0.42, h - hi - 0.42, k < 0.75 ? [92, 84, 76] : [196, 198, 196]);
        }
    }

    // The poles themselves, then every span: along the street, across to the next street, down to the houses.
    const BLACK = [38, 40, 46], big = st.poles === 'jp';
    const strand = (a, b) => {
        const l = Math.hypot(b.x - a.x, b.y - a.y), sag = l * l * 0.00055 + 0.1, turn = a.u * b.u + a.v * b.v < 0 ? -1 : 1;      // the arms' ends pair up so that no wires cross
        for (const [o, h, drop, w] of big ? [[-0.8, 0.1, 0.8, 0.012], [0, 0.1, 0.8, 0.012], [0.8, 0.1, 0.8, 0.012], [-0.8, 1.25, 1, 0.015], [0.2, 1.25, 1, 0.015], [0.8, 1.25, 1, 0.015], [0.12, 3.6, 1.2, 0.036], [0.12, 4, 1.5, 0.03], [-0.1, 4.25, 1.8, 0.024], [0.14, 4.7, 1.3, 0.04]]
            : [[-0.8, 0.1, 0.8, 0.012], [0, 0.1, 0.8, 0.012], [0.8, 0.1, 0.8, 0.012], [0.12, 3.6, 1.2, 0.036], [0.12, 4, 1.5, 0.03]]) hang(f, BLACK, [a.x - a.v * o, a.y + a.u * o, a.z + a.h - h], [b.x - b.v * o * turn, b.y + b.u * o * turn, b.z + b.h - h], sag * drop, w);
    };
    poles.forEach((p, i) => {
        const { x, y, z, h, u, v } = p, d = Math.hypot(x, y), show = d < R;
        /** (Of a wire that far off both ends count: the nearer pole is drawn, and one sees where it goes.) */
        const span = (q) => { if (show || seen(q.x, q.y)) strand(q, p); };
        if (p.last) span(p.last);
        // The nearest pole of another street, if nothing tall stands between.
        let best = null, least = 27;
        for (let j = 0; j < i; j++) {
            const q = poles[j], l = Math.hypot(q.x - x, q.y - y);
            if (q === p.last || q.last === p || l >= least || l < 6 || Math.abs(q.u * v - q.v * u) < 0.3 || [0.2, 0.35, 0.5, 0.65, 0.8].some((t) => plan.height(x + (q.x - x) * t, y + (q.y - y) * t) > 7)) continue;
            least = l;
            best = q;
        }
        if (best) span(best);
        if (!show) return;
        m.at(x, y, 1.2).as(big ? [160, 156, 148] : [112, 92, 74], MAT.skin, big ? 0 : SKIN.boards).rod(x, y, z - 0.3, z + h, 0.17, 0.10);
        if (big && d < 90 && land.at(x, y, 31) < 0.5) for (let k = 0, q = 1 - 0.012 / d; k < 5; k++) m.as(k % 2 ? DARK : YELLOW).rod(x * q, y * q, z + 0.5 + k * 0.28, z + 0.78 + k * 0.28, 0.178);      // (round it, so a finger nearer than its middle)
        for (const a of big ? [z + h - 0.35, z + h - 1.5] : [z + h - 0.6]) {
            m.as(DARK).box(x, y, a, a + 0.09, -v, u, 0.95, 0.045, true);
            if (d < 70) for (const o of [-0.8, 0.8]) m.rod(x - v * o, y + u * o, a + 0.09, a + 0.28, 0.05);      // (the third wire's is behind the pole)
        }
        for (const s of land.at(x, y, 32) < 0.4 ? (land.at(x, y, 33) < 0.3 ? [1, -1] : [1]) : []) m.as([136, 142, 146]).drum(x + u * 0.42 * s, y + v * 0.42 * s, z + h - 3.1, z + h - 2.15, 0.3, 0.05);
        if (d < 100) m.as([70, 72, 76]).box(x - v * 0.2, y + u * 0.2, z + 3.6, z + 4.3, -v, u, 0.09, 0.17);
        for (let a = 0, lines = 0; a < 16 && lines < 4 && d < 110; a++) {     // to the houses
            const g = a * TAU / 16 + land.at(x, y, 40 + a) * 0.3, cx = Math.cos(g), cy = Math.sin(g);
            let q = 3;
            while (q < 15 && plan.height(x + cx * q, y + cy * q) < 3) q++;
            if (q < 15 && land.at(x, y, 60 + a) < 0.6) { hang(f, BLACK, [x, y, z + h - 3.9], [x + cx * (q - 0.5), y + cy * (q - 0.5), z + clamp(plan.height(x + cx * q, y + cy * q) - 0.6, 3, 6.2)], 0.35, 0.02); lines++; }
        }
    });
    return taken;
}

/** A bench at (x, y, z) that looks toward (fx, fy). */
function benchAt(m, reach, x, y, z, fx, fy, d) {
    const c = [132, 96, 66], P = (a, o) => [x + fy * a + fx * o, y - fx * a + fy * o];
    m.at(x, y, 1.4);
    if (reach.foot && d < reach.foot) { m.set(thingOf('bench'), [x, y, z], [fy, -fx, 0], [fx, fy, 0], [0, 0, 1], c); return; }
    m.as(c, MAT.ribs).box(...P(0, 0), z + 0.40, z + 0.46, fy, -fx, 0.85, 0.22, true).box(...P(0, -0.24), z + 0.56, z + 0.86, fy, -fx, 0.85, 0.025, true).as(DARK);
    for (const a of [-0.66, 0.66]) m.box(...P(a, -0.05), z, z + 0.42, fx, fy, 0.2, 0.03);
}

/** The street lamps' posts, in the region's shape: the light itself hangs where scenery.js put it. */
function lampPosts(m, lamps, st, ground, reach) {
    for (let k = 0; k < lamps.length; k += 4) {
        const x = lamps[k], y = lamps[k + 1], z = lamps[k + 2], a = lamps[k + 3] * TAU, ux = Math.cos(a), uy = Math.sin(a), len = armOf(st), bx = x - ux * len, by = y - uy * len, foot = ground(bx, by);
        if (Math.hypot(x, y) > reach.posts) continue;
        m.at(x, y, 1.6);
        if (st.lamp === 'lantern') {
            m.as([40, 44, 46]).rod(x, y, foot, foot + 0.9, 0.11, 0.07).rod(x, y, foot + 0.9, z - 0.35, 0.05).box(x, y, z - 0.4, z - 0.34, ux, uy, 0.13, 0.13, true).box(x, y, z + 0.28, z + 0.36, ux, uy, 0.24, 0.24, true).rod(x, y, z + 0.36, z + 0.6, 0.14, 0.01);
            m.as([255, 214, 150], MAT.lamp).rod(x, y, z - 0.34, z + 0.28, 0.13, 0.2);
            continue;
        }
        m.as(st.lamp === 'cobra' ? STEEL : st.name === 'japan' ? [176, 176, 170] : [84, 88, 94]);
        if (!lamps.onPole?.has(k)) m.rod(bx, by, foot, z + 0.1, 0.08, 0.05);
        // The arm rises toward the light.
        const P = (o, h, s) => [bx + ux * o - uy * s * 0.03, by + uy * o + ux * s * 0.03, z + h];
        m.poly(P(0, 0.02, -1), P(len - 0.1, 0.16, -1), P(len - 0.1, 0.21, -1), P(0, 0.1, -1)).poly(P(0, 0.1, -1), P(len - 0.1, 0.21, -1), P(len - 0.1, 0.21, 1), P(0, 0.1, 1));
        m.box(x + ux * 0.05, y + uy * 0.05, z + 0.1, z + 0.2, ux, uy, 0.34, 0.13).as([255, 224, 176], MAT.lamp).lid(x + ux * 0.05, y + uy * 0.05, z + 0.095, ux, uy, 0.28, 0.1);
    }
}

/** Does something stand less than r from (x, y)? By what is there now, in cells of four metres. */
function takenBy(props, parked) {
    const cells = new Map(), key = (x, y) => Math.floor(x / 4) * 8192 + Math.floor(y / 4), note = (x, y, r) => { const k = key(x, y); cells.get(k)?.push([x, y, r]) ?? cells.set(k, [[x, y, r]]); };
    for (const [x, y, r] of props) note(x, y, r);
    for (let i = 0; i < parked.length; i += 3) note(parked[i], parked[i + 1], parked[i + 2]);
    return (x, y, r) => { for (let i = -4; i < 5; i += 4) for (let j = -4; j < 5; j += 4) for (const p of cells.get(key(x + i, y + j)) ?? []) if (Math.hypot(p[0] - x, p[1] - y) < p[2] + r) return true; return false; };
}

/** Ground nobody has looked at: paved, no grass (scenery.js soilOf says more). */
const BARE = { town: () => 1, lawn: () => false };
/**
 * Builds the town for a site: `map.buildings` dressed (dress), `terrain` the mesh the ground is drawn with, `fill` and
 * `tri` scenery.js's fillRings and triangulate, `w` the frame's anchor. `props`: the places taken on the ground, x, y, radius each (some farther off than anything is
 * drawn); `walls`: garden walls, hedges with their leaves, fences and rails, both ends, half width, top (as high as the ground's own heights count, level all along), whether one sees through; `hedges` (both ends, foot, top, half width) and `pots`
 * (x, y, z, height, a number 0…1): where geo/flora.js lets leaves grow; `wells`: stairs that go down from the pavement (x, y, and the way they open); `parked`: the places vehicles take, as `props` (trees do not mind them); `hung`: overhangs, as far as one can step.
 * @returns {{solid:object, fine:object, props:Float64Array, walls:number[], hedges:number[], pots:number[], hung:number[]}|null}
 */
export function buildTown({ map, plan, st, reach, size = '', terrain, fill, tri, soil = BARE, clear = () => true, az, side, w: land = NOWHERE, sunk = null, used = null, marks = null, who = '', works = null }) {
    const m = new Sheet(), f = new Sheet(), bare = surfaceOf(terrain), ground = sunk?.high ? (x, y) => bare(x, y) - sunk.street(x, y) : bare, green = { hedges: [], pots: [], walls: [], wells: [], blink: 0 };
    f.run = f.runs[1];
    plan.size = size;
    const props = reach.street ? streets(map, plan, st, reach, ground, fill, m, f, soil, green, clear, az, side, land, used) : [];
    // Rails, viaducts, piers, ropeways: where they stand nothing else does.
    const more = works ? buildWorks({ map, plan, st, reach, ground, m, f, props, clear, w: land, tri, works }) : null;
    if (more) { props.push(...more.props); green.walls.push(...more.walls); }
    // What is parked goes by the street's own things; those of the walls go by it.
    const parked = reach.cars ? park({ map, plan, st, reach, ground, m, f, props, zebras: green.zebras, walls: green.walls, soil, clear, w: land, who, most: reach.foot ? 1 : 0.35 }) : [];
    const busy = reach.foot ? takenBy(props, parked) : null;
    if (reach.foot) kerbsideOf({ map, plan, ground, m, soil, clear, busy, parked, w: land, far: reach.foot, kerbs: !!sunk?.high });
    sunk?.build(m, bare, { zebras: green.zebras, walls: green.walls, rail: (...a) => { f.quiet = true; bars(f, ...a); f.quiet = false; } });
    delete green.zebras;
    // (Boats, reeds and stones lie on the water, which is lower than its shore.)
    if (reach.street) furnish({ map, fill, plan, st, reach, ground: sunk ? (x, y) => sunk.low(x, y, bare(x, y)) : ground, m, bench: (...a) => benchAt(m, reach, ...a), props, parked, green, soil, clear, used, w: land });
    lampPosts(m, map.lamps, st, ground, reach);
    // Is a spot inside another house than b? (The plan's cells are too coarse for the gap between two.)
    const about = (reach.foot ? map.buildings : []).filter((o) => o.near < reach.foot + 30 && !(o.min >= 1) && o.h > 2.6 && !o.ghost).map((o) => { const r = o.rings[0], e = [Infinity, Infinity, -Infinity, -Infinity]; for (let i = 0; i < r.length; i += 2) { e[0] = Math.min(e[0], r[i]); e[1] = Math.min(e[1], r[i + 1]); e[2] = Math.max(e[2], r[i]); e[3] = Math.max(e[3], r[i + 1]); } return { o, r, e }; });
    const taken = (b, x, y) => about.some(({ o, r, e }) => {
        if (o === b || x < e[0] || y < e[1] || x > e[2] || y > e[3]) return false;
        let c = false;
        for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y) !== (r[j + 1] > y) && x < (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c;
        return c;
    });
    for (const b of map.buildings.slice().sort((p, q) => p.near - q.near)) {
        const own = b.st ?? st;
        if (b.ghost || b.dist > reach.roofs && b.near > reach.parapet && !b.look) continue;
        m.at(b.cx, b.cy, Math.sqrt(b.area) * 0.7);
        if (b.look) { if (b.base) marks.crownOf(m, b, tri); if (reach.relief) marks.hallOf(m, b); } else if (b.base) roofOf(m, f, b, own, plan, tri, reach.clutter > 0, land);
        if (b.par) parapet(m, b, b.near < reach.relief, land);
        if (b.roof === 'flat' && b.near < reach.clutter && !b.look) clutter(m, f, b, own, reach, land, green.pots);
        if (b.near < Math.min(reach.relief, 75) && b.min === 0 && !b.on) drifts(m, b, ground, land);
        if (b.near < reach.relief && b.min === 0 && !b.on && b.area > 14) relief(m, f, b, own, plan, reach, ground, green.pots, land, props, busy, taken);
    }
    for (const t of map.bodies ?? []) marks.bodyOf(m, t, bare);
    for (const t of map.masts ?? []) marks.mastOf(m, f, t, reach.street > 0);      // (low has no program for what is thin)
    // (Double numbers: a tree keeps off by the very cell they are in.)
    return m.n || f.n || props.length ? { solid: m.done(), fine: f.done(), props: new Float64Array(props.flat()), parked, over: more?.over ?? [], hung: overhangs(map, plan, st, reach, ground, 108), ...green } : null;
}

// ---- who is at home -------------------------------------------------------------------------------

/** Share of windows lit by local solar hour: [hour, homes, offices, shops open]. */
const EVENING = [[0, 0.13, 0.07, 0.22], [1.5, 0.06, 0.045, 0.14], [4, 0.035, 0.035, 0.10], [6, 0.12, 0.08, 0.16], [7.5, 0.20, 0.25, 0.4], [9.5, 0.12, 0.55, 1], [16, 0.16, 0.62, 1], [18, 0.36, 0.60, 1], [20, 0.46, 0.36, 0.9], [22, 0.36, 0.17, 0.5], [24, 0.13, 0.07, 0.22]];
/** Those shares at an hour (0…24): [homes, offices, shops], into out. */
export function litAt(hour, out) {
    let i = 0;
    while (i < EVENING.length - 2 && hour > EVENING[i + 1][0]) i++;
    const a = EVENING[i], b = EVENING[i + 1], t = clamp((hour - a[0]) / (b[0] - a[0]), 0, 1);
    for (let k = 1; k < 4; k++) out[k - 1] = a[k] + (b[k] - a[k]) * t;
    return out;
}
/** Local solar time (hours) from the Sun's direction in the place's axes. */
export function solarHour(east, north, up, latDeg) {
    const lat = latDeg * TAU / 360, h = Math.atan2(-east, up * Math.cos(lat) - north * Math.sin(lat));
    return ((12 + h * 24 / TAU) % 24 + 24) % 24;
}
