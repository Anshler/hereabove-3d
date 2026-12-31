/**
 * The map's points that show in the street: shops, cafés and banks, which light the ground floor of the house they are
 * in, and the things that stand on the pavement (bus stops, bins, bollards, bicycle racks, post boxes, statues …), which
 * geo/town.js puts where they are; and houses of worship, which geo/quarters.js keeps from becoming flats. They come with the tiles the buildings are in.
 *
 * Pure.
 * @module geo/poi
 */
import { NOWHERE, cellKey, gridOf } from './anchor.js';
import { VILLAGE } from './heights.js';

const words = (s, v) => s.split(' ').map((w) => [w, v]);
/** OpenMapTiles `subclass` (else `class`) → what it is here. */
const KIND = new Map([
    ...words('restaurant cafe fast_food bar pub biergarten ice_cream bakery food_court nightclub', 'food'),
    ...words('pharmacy chemist doctors dentist clinic veterinary', 'care'),
    ...words('bank bureau_de_change post_office', 'bank'),
    ...words('place_of_worship', 'holy'),
    ...words('bus_stop', 'bus'), ...words('waste_basket', 'bin'), ...words('bollard', 'post'), ...words('bicycle_parking', 'rack'), ...words('post_box', 'letters'),
    ...words('recycling', 'recycling'), ...words('telephone', 'phone'), ...words('shelter', 'shelter'), ...words('artwork', 'statue'), ...words('tram_stop', 'bus'),
    // (Shapes of geo/fixtures.js.)
    ...words('subway_entrance', 'metro'), ...words('guidepost', 'guide'), ...words('board map map_board board;map stele', 'board'), ...words('drinking_water water_point', 'water'), ...words('fountain', 'basin'), ...words('toilets', 'toilets'), ...words('bicycle_rental', 'hire'),
    ...words('charging_station', 'charge'), ...words('parcel_locker', 'locker'), ...words('lift_gate', 'barrier'), ...words('cycle_barrier', 'hoops'), ...words('picnic_site picnic_table', 'picnic'), ...words('viewpoint', 'view'), ...words('monument', 'memorial'), ...words('bench', 'bench'),
    ...words('wayside_cross', 'cross'), ...words('wayside_shrine', 'shrine'), ...words('peak volcano', 'peak'),
]);
/** A pitch the map has as a point: what is played there (OpenStreetMap's `sport`, the first of several). */
const TABLES = /^(table_tennis|table_soccer)/;
/** The points geo/town.js does not put in the street: what is in a house, what a pitch is for, what geo/things.js has shapes for. */
export const ELSEWHERE = /^(food|care|bank|shop|holy|court|cross|shrine|peak)$/;
/** Classes all of whose members are shops, whatever they sell. */
const SHOPS = new Set('shop grocery alcohol_shop clothing_store butcher hairdresser laundry music bicycle beauty jewelry'.split(' '));
/** Those that stand in a house. */
const WARES = new Set(['food', 'care', 'bank', 'shop']);

/** What a point of the map is here, or ''. @param {Record<string, any>} tags */
export const poiKind = (tags) => (tags.class === 'pitch' ? (TABLES.test(tags.subclass) ? 'pingpong' : 'court') : null) ?? KIND.get(tags.subclass) ?? KIND.get(tags.class) ?? (SHOPS.has(tags.class) ? 'shop' : '');

/** Cells (m) the shops are counted by; from this many in 3 × 3 of them on, a district's shops are on the map. */
const CELL = 100, KNOWN = 12;
/** How far round the viewer (m) shops are looked up, and how far a point may lie outside its house. */
const REACH = 520, STRAY = 4;

/**
 * Gives every house the shops the map has in it (`b.wares`: their kinds and places), and marks the houses of districts
 * whose shops are mapped but that have none (`b.quiet`). In a village one house in twenty has a shop, in a town one in twelve, in the tight streets of a city more than one in four (counted
 * where they are mapped): nobody makes any up in a village, and so many in the streets of a town (`b.trade`).
 * @param {{buildings:object[], pois:{x:number, y:number, kind:string}[]}} map
 * @param {Function} fill scenery.js fillRings
 * @param {object} [w] the frame's anchor: districts are cells of the map @param {string} [size] what the map calls the place (scenery.js placeAbout)
 */
export function giveShops({ buildings, pois }, fill, w = NOWHERE, size = '') {
    const small = VILLAGE.test(size);
    for (const b of buildings) { b.quiet = small; b.trade = size === 'town' ? 0.12 : 0; }
    const shops = pois.filter((p) => WARES.has(p.kind) && Math.abs(p.x) < REACH && Math.abs(p.y) < REACH), count = new Map(), key = cellKey(w, CELL);
    if (!shops.length) return;
    const n = 2 * REACH + 40, G = gridOf(w, n, 1), whose = new Int32Array(n * n);
    buildings.forEach((b, i) => { if (b.near < REACH * 1.45 && !(b.min > 0)) fill(b.rings, n, G.cell, (k) => { whose[k] = i + 1; }, G.u, G.v); });
    for (const p of shops) {
        const c = key(p.x, p.y), x = Math.floor(p.x / G.cell + G.u), y = Math.floor(p.y / G.cell + G.v);
        count.set(c, (count.get(c) ?? 0) + 1);
        let hit = 0;
        for (let r = 0; r <= STRAY && !hit; r++) for (let v = -r; v <= r && !hit; v++) for (let u = -r; u <= r && !hit; u++) if (Math.max(Math.abs(u), Math.abs(v)) === r) hit = whose[(y + v) * n + x + u] ?? 0;
        if (hit) (buildings[hit - 1].wares ??= []).push(p);
    }
    for (const b of buildings) {
        if (b.wares || b.near > REACH) continue;
        const c = key(b.cx, b.cy);
        let near = 0;
        for (let v = -1; v < 2; v++) for (let u = -65536; u <= 65536; u += 65536) near += count.get(c + u + v) ?? 0;
        b.quiet = small || near >= KNOWN;
    }
}
