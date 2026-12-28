/**
 * Buildings the map draws in parts: a tower as a podium, a shaft and a hat, each with the height it begins at, and beside them the
 * outline of the whole, marked not to be drawn (`hide_3d`). In many places only some of the parts have ever been drawn. Taken at
 * their word, those hang in the sky: a hat without its tower, a tower without its ground floors. So what is up in the air is asked
 * what holds it, and gets what the map knows of the rest: the outline, or its own walls down to what lies below.
 *
 * What does hang stays where it is: a bridge between two houses, a passage over a street, a canopy on a wall.
 *
 * Pure.
 * @module geo/parts
 */

/** Begins at the ground (m); as good as resting on it (m): storeys and metres seldom agree. */
const LOW = 0.6, REST = 1.6;
const CELL = 48;

/** @typedef {{rings:number[][], whole?:number[], h:number, min:number, ax:number, ay:number, why?:string, under?:boolean}} Part metres about the viewer */

const boxOf = (r) => {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < r.length; i += 2) { b[0] = Math.min(b[0], r[i]); b[1] = Math.min(b[1], r[i + 1]); b[2] = Math.max(b[2], r[i]); b[3] = Math.max(b[3], r[i + 1]); }
    return b;
};
const inRing = (r, x, y) => {
    let c = false;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > y) !== (r[j + 1] > y) && x < (r[j] - r[i]) * (y - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c;
    return c;
};
/** Is (x, y) in the plan of p (its yards are not)? */
const within = (p, x, y) => {
    const b = p.bounds;
    return x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] && inRing(p.rings[0], x, y) && !p.rings.some((r, i) => i && inRing(r, x, y));
};
/** Squared distance of (x, y) from a ring. */
function gap2(r, x, y) {
    let d = Infinity;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const dx = r[i] - r[j], dy = r[i + 1] - r[j + 1], l = dx * dx + dy * dy, t = l ? Math.min(1, Math.max(0, ((x - r[j]) * dx + (y - r[j + 1]) * dy) / l)) : 0;
        d = Math.min(d, (x - r[j] - dx * t) ** 2 + (y - r[j + 1] - dy * t) ** 2);
    }
    return d;
}
/** Points spread over a plan, n each way over its box; at least one. */
function spots(p, n) {
    const kept = p.spots?.[n];
    if (kept) return kept;
    const [x0, y0, x1, y1] = p.bounds, out = [];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const x = x0 + (i + 0.5) / n * (x1 - x0), y = y0 + (j + 0.5) / n * (y1 - y0); if (within(p, x, y)) out.push([x, y]); }
    if (!out.length) { const r = p.rings[0]; out.push([(r[0] + r[2] + r[4]) / 3, (r[1] + r[3] + r[5]) / 3]); }
    (p.spots ??= {})[n] = out;
    return out;
}
/** Does most of c stand within the plan of p? */
const mostly = (c, p) => { const a = c.bounds, b = p.bounds; if (a[0] > b[2] || a[2] < b[0] || a[1] > b[3] || a[3] < b[1]) return false; const s = spots(c, 3); return s.filter(([x, y]) => within(p, x, y)).length > s.length / 2; };
const areaOf = (r) => { let a = 0; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1]; return Math.abs(a / 2); };

/**
 * Lets the buildings stand. Changes `min`, `h` and the anchor (`ax`, `ay`: all of a building stands on one height of ground) of
 * parts, says of those that hang with reason what holds them (`why`), and marks what can be seen from below (`under`).
 * @param {Part[]} buildings what is drawn @param {Part[]} outlines what the map would hide
 * @param {{line:number[]|null, foot:boolean, half:number}[]} roads @param {number} unknown the height that means nobody has measured it
 * @returns {Part[]} what to draw
 */
export function standParts(buildings, outlines, roads, unknown) {
    const raised = buildings.filter((b) => b.min > LOW).sort((a, b) => a.min - b.min || a.h - b.h);
    if (!raised.length && !outlines.length) return buildings;
    // Only what lies about them is looked at.
    const bins = new Map(), each = (b, visit) => { for (let i = Math.floor((b[0] - 1) / CELL); i <= Math.floor((b[2] + 1) / CELL); i++) for (let j = Math.floor((b[1] - 1) / CELL); j <= Math.floor((b[3] + 1) / CELL); j++) visit(i * 65536 + j); };
    for (const p of [...raised, ...outlines]) each(p.bounds = boxOf(p.rings[0]), (k) => { if (!bins.has(k)) bins.set(k, { houses: [], ways: [] }); });
    const add = (b) => { b.bounds ??= boxOf(b.rings[0]); each(b.bounds, (k) => bins.get(k)?.houses.push(b)); };
    buildings.forEach(add);
    for (const q of roads) if (q.line && !q.foot) { const [ax, ay, bx, by] = q.line; each([Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)], (k) => bins.get(k)?.ways.push(q)); }
    const about = (p, kind) => { const out = new Set(); each(p.bounds, (k) => { for (const q of bins.get(k)?.[kind] ?? []) out.add(q); }); return out; };
    const gone = new Set(), back = [];

    for (const u of outlines) {
        const at = spots(u, 7), own = [...about(u, 'houses')].filter((c) => mostly(c, u));
        const share = (list) => at.filter(([x, y]) => list.some((c) => within(c, x, y))).length / at.length;
        if (!own.length) {
            // Nothing of it is drawn anywhere: then it is drawn itself. (Half a house at a tile's border may have its parts on the other side.)
            if (!u.whole && share([...about(u, 'houses')]) < 0.1) { back.push(u); add(u); }
            continue;
        }
        // Parts begin where it ends, and none of the others carries them: then it is the house they stand on. (A television tower's outline is as high
        // as its mast, and its shaft is drawn.)
        const above = own.filter((c) => c.h > u.h + 2), on = above.filter((c) => c.min > LOW && c.min > u.h - 4);
        if (!on.length || on.length < above.length || share(own.filter((c) => c.min <= LOW)) >= 0.5) continue;
        if (!on.some((c) => { const s = spots(c, 5); return s.filter(([x, y]) => own.some((d) => d !== c && d.min < c.min - 0.01 && d.h >= c.min - REST && within(d, x, y))).length < 0.3 * s.length; })) continue;
        for (const c of on) u.h = Math.min(u.h, c.min);
        for (const c of own) if (c.h <= u.h + 2) gone.add(c);
        back.push(u);
        add(u);
    }

    const settled = new Set();
    for (const b of raised) {
        // (A platform may begin where what stands on it does.)
        const from = b.min, at = spots(b, 5), near = [...about(b, 'houses')].filter((c) => c !== b && !gone.has(c)), below = near.filter((c) => c.min < from - 0.01 || (settled.has(c) && c.min <= from));
        settled.add(b);
        /** What each spot rests on: the highest thing there that begins lower. */
        const under = at.map(([x, y]) => below.reduce((best, c) => ((!best || c.h > best.h) && within(c, x, y) ? c : best), null));
        const main = under.map((c) => [c, under.filter((d) => d === c).length]).filter(([c]) => c).sort((p, q) => q[1] - p[1])[0];
        // (A house of unknown height that carries most of it is as high as where it begins.)
        if (main && main[0].h === unknown && b.min > unknown && main[1] > 0.6 * at.length) main[0].h = b.min;
        const rests = under.filter((c) => c && c.h >= from - REST), area = areaOf(b.rings[0]);
        // A head on its stem, a house on its columns: what carries it stands within its plan, however slim.
        const stems = rests.length >= 0.3 * at.length ? 0 : below.reduce((a, c) => (c.h >= from - REST && c.h <= b.h && mostly(c, b) ? a + areaOf(c.rings[0]) : a), 0);
        const rested = rests.length >= 0.3 * at.length || stems > (from > 40 ? 0.015 : 0.08) * area, r = b.rings[0], edge = [], tall = b.h - from;
        for (let i = 0, j = r.length - 2; !rested && i < r.length; j = i, i += 2) { const l = Math.hypot(r[i] - r[j], r[i + 1] - r[j + 1]), n = Math.min(12, Math.ceil(l / 4)); for (let k = 0; k < n; k++) edge.push([r[j] + (r[i] - r[j]) * k / n, r[j + 1] + (r[i + 1] - r[j + 1]) * k / n]); }
        const wider = [b.bounds[0] - 1, b.bounds[1] - 1, b.bounds[2] + 1, b.bounds[3] + 1], beside = rested ? [] : near.filter(({ min, h, bounds: o }) => min < from + 1 && h > from - REST && o[0] < wider[2] && o[2] > wider[0] && o[1] < wider[3] && o[3] > wider[1]), touch = (c, [x, y]) => within(c, x, y) || gap2(c.rings[0], x, y) < 0.8, held = edge.filter((p) => beside.some((c) => touch(c, p)));
        if (rested || held.length > (rests.length ? 0.5 : 0.75) * edge.length) {
            b.min = rests.reduce((h, c) => Math.min(h, c.h), from);
            if (main) { b.ax = main[0].ax; b.ay = main[0].ay; }
            b.under = rests.length < at.length;
            continue;
        }
        let span = 0;
        for (const p of held) for (const q of held) span = Math.max(span, Math.hypot(p[0] - q[0], p[1] - q[1]));
        const long = Math.hypot(b.bounds[2] - b.bounds[0], b.bounds[3] - b.bounds[1]), wide = area / long, both = span > 0.55 * long;
        // Two towers of its own height, one at each end: what lies between them is as thick as it likes.
        const towers = both && beside.filter((c) => c.min <= LOW && c.h > b.h - 6 && edge.some((p) => touch(c, p))).length > 1;
        const crossed = [...about(b, 'ways')].some(({ line: [ax, ay, bx, by, l] }) => { for (let s = 0, n = Math.ceil(l / 3); s <= n; s++) if (within(b, ax + (bx - ax) * s / n, ay + (by - ay) * s / n)) return true; return false; });
        // (A bridge is a few storeys, slim or high up, or at least far thinner than the air below it. A shaft of a hundred metres that touches a podium is a tower whose foot nobody has drawn.)
        b.why = both && (tall < (towers ? 0.6 : 0.3) * from || (tall <= 12.5 && (wide < 0.22 * long || wide < 10))) && (area < 1500 || from > 30) ? 'held at both ends'
            : crossed && (held.length ? tall < 25 : tall < 12) ? 'over a street' : held.length && (tall < 3.5 || (!both && (tall < 5 || area < 40 || (from > 40 && tall < 0.15 * from)))) ? 'canopy' : '';
        const on = main?.[0] ?? beside[0];
        if (on) { b.ax = on.ax; b.ay = on.ay; }
        if (b.why) { b.under = true; continue; }
        // Nothing holds it: its walls go down to what lies below, or to the ground.
        const floor = under.reduce((h, c) => Math.min(h, c ? c.h : 0), from);
        b.min = floor > LOW ? floor : 0;
    }
    for (const p of [...raised, ...outlines]) each(p.bounds, (k) => { for (const c of bins.get(k).houses) c.spots = undefined; });
    return gone.size || back.length ? [...buildings.filter((b) => !gone.has(b)), ...back] : buildings;
}
