// Places made up for tests: a map in metres about a spot on Earth, cut into the tiles js/geo/scenery.js reads. It lies where it lies, whoever looks from where.
import { tilePlan } from '../../js/geo/scenery.js';

const K = 2 ** 14, DEG = Math.PI / 180;
const mercator = (lat, lon) => { const s = Math.sin(lat * DEG); return [(lon + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)]; };
export const slab = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];
/** A turned rectangle about (x, y). */
export const turned = (x, y, hx, hy, a) => { const c = Math.cos(a), s = Math.sin(a); return [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]].flatMap(([u, v]) => [x + u * c - v * s, y + u * s + v * c]); };

/**
 * @param {number} lat @param {number} lon the middle of the map
 * @param {{houses?:{h:number, ring:number[], holes?:number[][], min?:number}[], streets?:{cls:string, pts:number[], bridge?:boolean, sub?:string, tags?:object}[], air?:{cls:string, pts?:number[], ring?:number[], tags?:object}[], squares?:{cls:string, ring:number[], bridge?:boolean}[],
 *   water?:number[][], sea?:number[][], green?:{cls:string, ring:number[]}[], sand?:number[][], points?:{kind:string, x:number, y:number}[], names?:{cls:string, x:number, y:number}[], up?:(x:number, y:number) => number, seen?:(x:number, y:number) => number[]}} map
 *   metres east and north of it; `up`: the land's height, `seen`: its colour from above
 * @returns {(tier:string, at?:{lat:number, lon:number}) => object} the tiles (as buildSite wants them) for whoever stands there
 */
export function madePlace(lat, lon, { houses = [], streets = [], squares = [], water = [], sea = [], green = [], sand = [], points = [], names = [], air = [], up = () => 40, seen = () => [118, 116, 110] }) {
    const mpp = Math.cos(lat * DEG) * 2 * Math.PI * 6378137, [cx, cy] = mercator(lat, lon), made = new Map();
    const X = (t) => t.x + Math.round(cx - t.x / 2 ** t.z) * 2 ** t.z;      // (the same tile, from whichever side of the date line it is counted)
    const once = (t, k, make) => { const id = `${k}/${t.z}/${t.x}/${t.y}`; if (!made.has(id)) made.set(id, make()); return Object.assign(t, made.get(id)); };
    // (To the 4096th of a tile, as real ones.)
    const cut = (t, r) => { const out = r.map((v, i) => Math.round((i % 2 ? (cy - v / mpp) * K - t.y : (cx + v / mpp) * K - X(t)) * 4096) / 4096); return out; };
    const touches = (t, r) => { const c = cut(t, r); let a = Infinity, b = -Infinity, d = Infinity, e = -Infinity; for (let i = 0; i < c.length; i += 2) { a = Math.min(a, c[i]); b = Math.max(b, c[i]); d = Math.min(d, c[i + 1]); e = Math.max(e, c[i + 1]); } return b > -0.02 && a < 1.02 && e > -0.02 && d < 1.02; };
    const area = (t, list, tags) => list.filter((q) => touches(t, q.ring ?? q)).map((q) => ({ type: 3, tags: tags(q), rings: [cut(t, q.ring ?? q), ...(q.holes ?? []).map((h) => cut(t, h))] }));
    const grid = (t, n, of) => { const k = 2 ** t.z; return Array.from({ length: n * n }, (_, i) => of(((X(t) + (i % n + 0.5) / n) / k - cx) * mpp, (cy - (t.y + (Math.floor(i / n) + 0.5) / n) / k) * mpp)); };
    return (tier, at = { lat, lon }) => {
        const plan = tilePlan(at.lat, at.lon, tier);
        for (const t of plan.vec) once(t, 'vec', () => ({ layers: {
            building: area(t, houses, (q) => ({ render_height: q.h, ...(q.min && { render_min_height: q.min }) })),
            water: [...area(t, water, () => ({ class: 'river' })), ...area(t, sea, () => ({ class: 'ocean' }))],
            landcover: [...area(t, green, (q) => ({ class: q.cls, subclass: q.cls })), ...area(t, sand, () => ({ class: 'sand', subclass: 'beach' }))],
            transportation: [...streets.filter((w) => touches(t, w.pts)).map((w) => ({ type: 2, tags: { class: w.cls, ...(w.bridge && { brunnel: 'bridge' }), ...(w.sub && { subclass: w.sub }), ...w.tags }, rings: [cut(t, w.pts)] })), ...area(t, squares, (q) => ({ class: q.cls, ...(q.bridge && { brunnel: 'bridge' }) }))],
            aeroway: air.filter((q) => touches(t, q.pts ?? q.ring)).map((q) => ({ type: q.pts ? 2 : 3, tags: { class: q.cls, ...q.tags }, rings: [cut(t, q.pts ?? q.ring)] })),
            // (A tile has the names of its neighbours too.)
            place: names.map((p) => ({ type: 1, tags: { class: p.cls }, rings: [cut(t, [p.x, p.y])] })).filter((f) => f.rings[0].every((v) => v > -1 && v < 2)),
            poi: points.map((p) => ({ type: 1, tags: { class: p.kind, subclass: p.kind }, rings: [cut(t, [p.x, p.y])] })),
        } }));
        for (const t of plan.dem) once(t, 'dem', () => ({ size: 64, data: Float32Array.from(grid(t, 64, up)) }));
        for (const t of plan.sat) once(t, 'sat', () => ({ size: 32, data: Uint8ClampedArray.from(grid(t, 32, seen).flatMap((c) => [...c, 255])) }));
        return plan;
    };
}

/** A quarter of crooked streets between houses, with a square, a pond, a park, lawns, a wood, and shops and small things on the map: 300 m each way. */
export function quarter() {
    let s = 11;
    const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647, houses = [], streets = [], points = [], green = [];
    const row = (i) => -300 + i * 57 + 9 * Math.sin(i * 2.1), lanes = Array.from({ length: 11 }, (_, i) => row(i));
    lanes.forEach((y, i) => {
        const main = i % 4 === 2, pts = [];
        for (let x = -330; x <= 330; x += 66) pts.push(x, y + 5 * Math.sin(x / 47 + i));
        streets.push({ cls: main ? 'secondary' : i % 5 === 3 ? 'service' : 'minor', pts });
        for (let x = -322; x < 310;) {
            const w = 8 + 9 * rnd(), d = 7 + 5 * rnd(), gap = 1.2 + 5 * rnd() ** 3, off = (main ? 11 : 5) + 3 * rnd(), square = x > -60 && x < 10 && i === 5;
            if (!square) for (const side of [-1, 1]) if (rnd() < 0.86) houses.push({ h: rnd() < 0.7 ? 6 + 4 * rnd() : 14 + 22 * rnd(), ring: turned(x + w / 2, y + 5 * Math.sin((x + w / 2) / 47 + i) + side * (off + d / 2), w / 2, d / 2, 0.05 * Math.sin(i + x)) });
            if (rnd() < 0.25) points.push({ kind: ['cafe', 'shop', 'waste_basket', 'bollard', 'bicycle_parking', 'post_box', 'bus_stop', 'pharmacy'][Math.floor(8 * rnd())], x: x + w * rnd(), y: y + (main ? 9.6 : 5) * (rnd() < 0.5 ? 1 : -1) });
            x += w + gap;
        }
    });
    for (const x of [-210, -96, 38, 171, 260]) streets.push({ cls: x === 38 ? 'primary' : 'minor', pts: [x, -330, x + 6, -120, x - 4, 90, x + 9, 330] });
    green.push({ cls: 'wood', ring: slab(190, -40, 330, 90) }, { cls: 'park', ring: slab(-190, 120, -110, 180) }, { cls: 'grass', ring: slab(60, 60, 150, 100) });
    return { houses, streets, points, green, water: [slab(70, -100, 110, -70)], up: (x, y) => 60 + x / 40 + 6 * Math.sin(x / 210) * Math.cos(y / 170), seen: (x, y) => { const v = 0.5 + 0.5 * Math.sin(x / 31) * Math.sin(y / 43); return [110 - 60 * v, 106 - 14 * v, 100 - 58 * v]; } };
}
