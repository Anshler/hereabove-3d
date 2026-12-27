/**
 * The map's points that show in the street: shops, cafés and banks, which light the ground floor of the house they are
 * in, and the things that stand on the pavement (bus stops, bins, bollards, bicycle racks, post boxes, statues …), which
 * geo/town.js puts where they are. They come with the tiles the buildings are in.
 *
 * Pure.
 * @module geo/poi
 */

const words = (s, v) => s.split(' ').map((w) => [w, v]);
/** OpenMapTiles `subclass` (else `class`) → what it is here. */
const KIND = new Map([
    ...words('restaurant cafe fast_food bar pub biergarten ice_cream bakery food_court nightclub', 'food'),
    ...words('pharmacy chemist doctors dentist clinic veterinary', 'care'),
    ...words('bank bureau_de_change post_office', 'bank'),
    ...words('bus_stop', 'bus'), ...words('waste_basket', 'bin'), ...words('bollard', 'post'), ...words('bicycle_parking', 'rack'), ...words('post_box', 'letters'),
    ...words('recycling', 'recycling'), ...words('telephone', 'phone'), ...words('shelter', 'shelter'), ...words('artwork', 'statue'),
]);
/** Classes all of whose members are shops, whatever they sell. */
const SHOPS = new Set('shop grocery alcohol_shop clothing_store butcher hairdresser laundry music bicycle beauty jewelry'.split(' '));
/** Those that stand in a house. */
const WARES = new Set(['food', 'care', 'bank', 'shop']);

/** What a point of the map is here, or ''. @param {Record<string, any>} tags */
export const poiKind = (tags) => KIND.get(tags.subclass) ?? KIND.get(tags.class) ?? (SHOPS.has(tags.class) ? 'shop' : '');

/** Cells (m) the shops are counted by; from this many in 3 × 3 of them on, a district's shops are on the map. */
const CELL = 100, KNOWN = 12;
/** How far round the viewer (m) shops are looked up, and how far a point may lie outside its house. */
const REACH = 520, STRAY = 4;

/**
 * Gives every house the shops the map has in it (`b.wares`: their kinds and places), and marks the houses of districts
 * whose shops are mapped but that have none (`b.quiet`).
 * @param {{buildings:object[], pois:{x:number, y:number, kind:string}[]}} map
 * @param {(rings:number[][], n:number, cell:number, visit:(i:number) => void) => void} fill scenery.js fillRings
 */
export function giveShops({ buildings, pois }, fill) {
    const shops = pois.filter((p) => WARES.has(p.kind) && Math.abs(p.x) < REACH && Math.abs(p.y) < REACH), count = new Map(), key = (i, j) => i * 1009 + j;
    if (!shops.length) return;
    const n = 2 * REACH + 20, whose = new Int32Array(n * n);
    buildings.forEach((b, i) => { if (b.near < REACH * 1.45 && !(b.min > 0)) fill(b.rings, n, 1, (k) => { whose[k] = i + 1; }); });
    for (const p of shops) {
        const c = key(Math.floor(p.x / CELL), Math.floor(p.y / CELL)), x = Math.floor(p.x + n / 2), y = Math.floor(p.y + n / 2);
        count.set(c, (count.get(c) ?? 0) + 1);
        let hit = 0;
        for (let r = 0; r <= STRAY && !hit; r++) for (let v = -r; v <= r && !hit; v++) for (let u = -r; u <= r && !hit; u++) if (Math.max(Math.abs(u), Math.abs(v)) === r) hit = whose[(y + v) * n + x + u] ?? 0;
        if (hit) (buildings[hit - 1].wares ??= []).push(p);
    }
    for (const b of buildings) {
        if (b.wares || b.near > REACH) continue;
        const i = Math.floor(b.cx / CELL), j = Math.floor(b.cy / CELL);
        let near = 0;
        for (let v = -1; v < 2; v++) for (let u = -1; u < 2; u++) near += count.get(key(i + u, j + v)) ?? 0;
        b.quiet = near >= KNOWN;
    }
}
