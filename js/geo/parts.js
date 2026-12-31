/**
 * Buildings the map draws in parts: a tower as a podium, a shaft and a hat, each with the height it begins at, and beside them the
 * outline of the whole, marked not to be drawn (`hide_3d`). In many places only some of the parts have ever been drawn. Taken at
 * their word, those hang in the sky: a hat without its tower, a tower without its ground floors. So what is up in the air is asked
 * what holds it, and gets what the map knows of the rest: the outline, or its own walls down to what lies below.
 *
 * What does hang stays where it is: a bridge between two houses, a passage over a street, the head of a tower on its stem, the
 * capsules of a big wheel, a canopy on a wall.
 *
 * Pure.
 * @module geo/parts
 */

/** Begins at the ground (m); as good as resting on it (m): storeys and metres seldom agree. */
const LOW = 0.6, REST = 1.6;
const CELL = 48;

/** @typedef {{rings:number[][], whole?:number[], h:number, min:number, ax:number, ay:number, seed?:number, why?:string, under?:boolean, known?:boolean, part?:boolean, on?:object, bears?:boolean}} Part metres about the viewer;
 * `known`: its height is meant, though it be the one of those nobody has measured; `part`: of a building drawn in parts */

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
const areaOf = (r) => { let a = 0; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1]; return Math.abs(a / 2); };
const apart = (a, b, m) => a[0] > b[2] + m || a[2] < b[0] - m || a[1] > b[3] + m || a[3] < b[1] - m;
/** How much of c stands within the outline of p, 0…1 (`yards`: those count as outside). */
const inside = (c, p, yards) => { if (apart(c.bounds, p.bounds, 0)) return 0; const s = spots(c, 3); return s.filter(([x, y]) => (yards ? within(p, x, y) : inRing(p.rings[0], x, y))).length / s.length; };
/** Do the outlines of the two touch? */
const touching = (c, b) => {
    if (apart(c.bounds, b.bounds, 1)) return false;
    const to = (r, o) => { for (let i = 0; i < r.length; i += 2) if (gap2(o, r[i], r[i + 1]) < 0.64) return true; return false; };
    return to(c.rings[0], b.rings[0]) || to(b.rings[0], c.rings[0]);
};
/** So much of a plan is enough of a stem to stand on; less high up, where towers are slim. */
const enough = (from) => (from > 40 ? 0.015 : 0.08);

/** What b, which begins at `from`, stands on though it covers little of it: the shaft of a tower's head, columns, the core in the middle of a ring. */
function stemsOf(b, list, from) {
    const area = areaOf(b.rings[0]), out = [];
    let sum = 0;
    for (const c of list) {
        if (c.h < from - REST) continue;
        const share = inside(c, b, false), a = areaOf(c.rings[0]);
        // (A slim one on the very edge counts for what of it is under.)
        if (share > 0.5 || (share > 0 && a < 0.1 * area)) { out.push(c); sum += share > 0.5 ? a : a * share; }
    }
    return sum > enough(from) * area ? out : [];
}
/** Slim pillars from the ground that touch b at both ends: an arch, a house on masts. */
function pillarsOf(b, list, from) {
    const area = areaOf(b.rings[0]), out = list.filter((c) => c.min <= LOW && c.h >= from - REST && !apart(c.bounds, b.bounds, 1) && areaOf(c.rings[0]) < 0.6 * area && touching(c, b));
    if (out.length < 2) return [];
    const mid = out.map(({ bounds: o }) => [(o[0] + o[2]) / 2, (o[1] + o[3]) / 2]);
    let span = 0;
    for (const p of mid) for (const q of mid) span = Math.max(span, Math.hypot(p[0] - q[0], p[1] - q[1]));
    return span > 0.55 * lengthOf(b) && out.reduce((a, c) => a + areaOf(c.rings[0]), 0) > enough(from) * area ? out : [];
}
const lengthOf = ({ bounds: b }) => Math.hypot(b[2] - b[0], b[3] - b[1]);
/** Points along the outline of b, some 4 m apart. */
function edgeOf(b) {
    const r = b.rings[0], out = [];
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const dx = r[i] - r[j], dy = r[i + 1] - r[j + 1], n = Math.min(12, Math.ceil(Math.hypot(dx, dy) / 4 - 1e-3));
        for (let k = 0; k < n; k++) out.push([r[j] + dx * k / n, r[j + 1] + dy * k / n]);
    }
    return out;
}

/**
 * Lets the buildings stand. Changes `min`, `h` and the anchor (`ax`, `ay`: all of a building stands on one height of ground) of
 * parts, says of what carries them how high it is (`known`), of those that hang with reason what holds them (`why`), and marks what can be seen from below (`under`).
 * The same wherever the viewer stands: what could go either way is settled by `seed`, never by the order things are found in.
 * @param {Part[]} buildings what is drawn @param {Part[]} outlines what the map would hide
 * @param {{line:number[]|null, foot:boolean, half:number}[]} roads @param {number} unknown the height that means nobody has measured it
 * @returns {Part[]} what to draw
 */
export function standParts(buildings, outlines, roads, unknown) {
    const up = buildings.filter((b) => b.min > LOW), order = (a, b) => (a.seed ?? 0) - (b.seed ?? 0) || a.h - b.h;
    if (!up.length && !outlines.length) return buildings;
    // Only what lies about them is looked at.
    const bins = new Map(), each = (b, visit) => { for (let i = Math.floor((b[0] - 1) / CELL); i <= Math.floor((b[2] + 1) / CELL); i++) for (let j = Math.floor((b[1] - 1) / CELL); j <= Math.floor((b[3] + 1) / CELL); j++) visit(i * 65536 + j); };
    for (const p of [...up, ...outlines]) each(p.bounds = boxOf(p.rings[0]), (k) => { if (!bins.has(k)) bins.set(k, { houses: [], ways: [] }); });
    const add = (b) => { b.bounds ??= boxOf(b.rings[0]); each(b.bounds, (k) => bins.get(k)?.houses.push(b)); };
    buildings.forEach(add);
    for (const q of roads) if (q.line && !q.foot) { const [ax, ay, bx, by] = q.line; each([Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)], (k) => bins.get(k)?.ways.push(q)); }
    const gone = new Set(), back = [], found = (p, kind) => { const out = new Set(); each(p.bounds, (k) => { for (const q of bins.get(k)?.[kind] ?? []) out.add(q); }); return [...out]; };
    const about = (p) => found(p, 'houses').filter((c) => c !== p && !gone.has(c) && !apart(c.bounds, p.bounds, 1)).sort(order);
    /** The highest thing of `list` at (x, y). */
    const highest = (list, x, y) => list.reduce((best, c) => ((!best || c.h > best.h) && within(c, x, y) ? c : best), null);

    for (const u of outlines) {
        const at = spots(u, 7), near = about(u), own = near.filter((c) => inside(c, u, true) > 0.5);
        // Who draws a house in parts has said how high they are. But some say it of the whole alone, a tower of 186 m in Saigon and as many as one city in two has: then it is the whole that stands,
        // or, where its other parts are known and all far lower, the part that is most of it.
        const dumb = u.h > unknown ? own.filter((c) => c.h === unknown && !c.known) : [];
        if (dumb.length && dumb.length === own.length) { for (const c of own) gone.add(c); u.known = true; back.push(u); add(u); continue; }
        if (dumb.length && own.every((c) => c.h < 0.7 * u.h)) { const most = dumb.reduce((a, c) => (areaOf(c.rings[0]) > areaOf(a.rings[0]) ? c : a)); if (areaOf(most.rings[0]) > 0.5 * areaOf(u.rings[0])) { most.h = u.h; most.known = true; } }
        for (const c of own) { c.part = true; if (c.h === unknown) c.known = true; }
        const share = (list) => at.filter(([x, y]) => list.some((c) => within(c, x, y))).length / at.length;
        if (!own.length) {
            // Nothing of it is drawn anywhere: then it is drawn itself. (Half a house at a tile's border may have its parts on the other side.)
            if (!u.whole && share(near) < 0.1) { back.push(u); add(u); }
            continue;
        }
        // Parts begin where it ends, and none of the others carries them: then it is the house they stand on. (A television tower's outline is as high
        // as its mast, and its shaft is drawn.)
        const above = own.filter((c) => c.h > u.h + 2), on = above.filter((c) => c.min > LOW && c.min > u.h - 4), feet = own.filter((c) => c.min <= LOW);
        if (!on.length || on.length < above.length || share(feet) >= 0.5) continue;
        const carried = (c) => { const s = spots(c, 5), low = own.filter((d) => d !== c && d.min < c.min - 0.01 && d.h >= c.min - REST); return s.filter(([x, y]) => low.some((d) => within(d, x, y))).length >= 0.3 * s.length || stemsOf(c, feet, c.min).length > 0 || pillarsOf(c, feet, c.min).length > 0; };
        if (on.every(carried)) continue;
        for (const c of on) u.h = Math.min(u.h, c.min);
        u.known = true;
        // (What it swallows goes. An outline that begins in the air itself has its legs drawn below it.)
        for (const c of own) if (c.h <= u.h + 2 && !(u.min > LOW && c.h <= u.min + REST)) gone.add(c);
        back.push(u);
        add(u);
    }

    /** What stays up, and what it leans on. */
    const leans = new Map(), settled = new Set();
    for (const b of [...up.filter((c) => !gone.has(c)), ...back.filter((c) => c.min > LOW)].sort((p, q) => p.min - q.min || p.h - q.h || order(p, q))) {
        // (A platform may begin where what stands on it does.)
        const from = b.min, tall = b.h - from, area = areaOf(b.rings[0]), at = spots(b, 5), near = about(b), below = near.filter((c) => c.min < from - 0.01 || (settled.has(c) && c.min <= from));
        settled.add(b);
        const under = at.map(([x, y]) => highest(below, x, y)), counts = new Map();
        for (const c of under) if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
        const [main, much] = [...counts].sort((p, q) => q[1] - p[1] || order(p[0], q[0]))[0] ?? [null, 0], stand = (c) => { if (c) { b.ax = c.ax; b.ay = c.ay; } };
        // (A house of unknown height that carries most of it, or lies for the most part under it, is as high as where it begins: 5 m may be what the tiles say of what nobody has measured,
        // but with a roof that begins at 5 m on it, it has been. Guessed higher, its walls would swallow the roof, and stand in one plane with it.)
        for (const c of counts.keys()) if (c.h === unknown && !c.known && c.min <= LOW && from > 2.4 && ((c === main && much > 0.6 * at.length) || inside(c, b, false) > 0.6)) { c.h = from; c.known = true; }
        const rests = under.filter((c) => c && c.h >= from - REST);
        let holds = rests.length >= 0.3 * at.length ? rests : stemsOf(b, below, from), edge = [], beside = [], held = [];
        if (!holds.length) holds = pillarsOf(b, below, from);
        const touch = (c, [x, y]) => within(c, x, y) || gap2(c.rings[0], x, y) < 0.8;
        if (!holds.length) {
            // (The capsule of a wheel hangs on a rim that begins above its foot.)
            const least = area < 40 && tall < 8 ? b.h : from + 1;
            edge = edgeOf(b);
            beside = near.filter((c) => c.min < least && c.h > from - REST);
            held = edge.filter((p) => beside.some((c) => touch(c, p)));
            if (held.length > (rests.length ? 0.5 : 0.75) * edge.length) holds = [...rests, ...beside.filter((c) => held.some((p) => touch(c, p)))];
        }
        if (holds.length) {
            b.min = rests.reduce((h, c) => Math.min(h, c.h), from);
            stand(main);
            b.under = rests.length < at.length;
            leans.set(b, holds);
            continue;
        }
        let span = 0;
        for (const p of held) for (const q of held) span = Math.max(span, Math.hypot(p[0] - q[0], p[1] - q[1]));
        const long = lengthOf(b), wide = area / long, both = span > 0.55 * long;
        // Two towers of its own height, one at each end: what lies between them is as thick as it likes.
        const towers = both && beside.filter((c) => c.min <= LOW && c.h > b.h - 6 && edge.some((p) => touch(c, p))).length > 1;
        const crossed = found(b, 'ways').some(({ line: [ax, ay, bx, by, l] }) => { for (let s = 0, n = Math.ceil(l / 3); s <= n; s++) if (within(b, ax + (bx - ax) * s / n, ay + (by - ay) * s / n)) return true; return false; });
        // (A bridge is a few storeys, slim or high up, or at least far thinner than the air below it. A shaft of a hundred metres that touches a podium is a tower whose foot nobody has drawn.)
        b.why = both && (tall < (towers ? 0.6 : 0.3) * from || (tall <= 12.5 && (wide < 0.22 * long || wide < 10))) && (area < 1500 || from > 30) ? 'held at both ends'
            : crossed && (held.length ? tall < 25 : tall < 12 && from < 20) ? 'over a street'
                : held.length && (tall < 3.5 || (!both && (tall < 5 || area < 40 || (from > 40 && tall < 0.15 * from)))) ? 'canopy'
                    : area < 100 && beside.some((c) => c.min > LOW && c.min < from && c.h > b.h && areaOf(c.rings[0]) < 2 * area && touching(c, b)) ? 'a step of a round outline' : '';
        stand(main ?? beside[0]);
        if (b.why) {
            b.under = true;
            if (held.length) leans.set(b, beside.filter((c) => held.some((p) => touch(c, p))));
            continue;
        }
        // Nothing holds it: its walls go down to what lies below, or to the ground.
        down(b, under);
    }
    // Parts that only hold each other (a hat in two pieces, one cut by a tile's border) hang all the same: down with them.
    for (let some = true; some;) { some = false; for (const [b, on] of leans) if (on.some((c) => !leans.has(c))) { leans.delete(b); some = true; } }
    for (const b of leans.keys()) {
        const low = about(b).filter((c) => !leans.has(c) && c.min < b.min - 0.01);
        down(b, spots(b, 5).map(([x, y]) => highest(low, x, y)));
        b.why = ''; b.under = false;
    }
    for (const p of [...up, ...outlines]) each(p.bounds, (k) => { for (const c of bins.get(k).houses) c.spots = undefined; });
    return gone.size || back.length ? [...buildings.filter((b) => !gone.has(b)), ...back] : buildings;
}

/** Lets the walls of b down to the lowest of what lies under it (`under`: the highest thing at each of its spots), or to the ground. */
function down(b, under) {
    const floor = under.reduce((h, c) => Math.min(h, c ? c.h : 0), b.min);
    b.min = floor > LOW ? floor : 0;
}

/**
 * Which buildings stand within the plan of another: [the inner, the outer], …. The map draws a house twice, the whole and what it is made of, a tower and the hall it rises from.
 * @param {Part[]} buildings @returns {[Part, Part][]}
 */
export function nestsOf(buildings) {
    const bins = new Map(), out = [];
    const span = (b, visit) => { for (let i = Math.floor(b[0] / CELL); i <= Math.floor(b[2] / CELL); i++) for (let j = Math.floor(b[1] / CELL); j <= Math.floor(b[3] / CELL); j++) visit(i * 65536 + j); };
    for (const b of buildings) { b.bounds = boxOf(b.rings[0]); b.plan = areaOf(b.rings[0]); span(b.bounds, (k) => { const l = bins.get(k); if (l) l.push(b); else bins.set(k, [b]); }); }
    for (const c of buildings) {
        const o = c.bounds;
        // (The outer one is in every cell the inner one is in.)
        for (const d of bins.get(Math.floor(o[0] / CELL) * 65536 + Math.floor(o[1] / CELL)) ?? []) {
            const q = d.bounds;
            if (c === d || o[0] < q[0] - 0.4 || o[1] < q[1] - 0.4 || o[2] > q[2] + 0.4 || o[3] > q[3] + 0.4 || c.plan > 1.02 * d.plan) continue;
            const at = spots(c, 5);
            if (at.filter(([x, y]) => within(d, x, y)).length >= 0.92 * at.length) out.push([c, d]);
        }
    }
    return out;
}

/** Houses of unknown height that have measured ones within them, enough to tell, are as high as those. @param {[Part, Part][]} nests nestsOf @param {number} unknown the height that means nobody has measured it */
export function tellHeights(nests, unknown) {
    const told = new Map();
    for (const [c, d] of nests) if (d.h === unknown && !d.known && !d.seen && d.min <= LOW && c.min <= LOW && (c.h !== unknown || c.known)) { const t = told.get(d) ?? [0, 0]; t[0] += c.plan; t[1] += c.plan * c.h; told.set(d, t); }
    for (const [d, [a, ah]] of told) if (a > 0.25 * d.plan) { d.h = ah / a; d.known = true; }
}

/**
 * Two walls in one plane flicker, or cut through each other in bands. So what stands within another and is no higher goes; what rises out of it is drawn from its roof on (`on`: the other
 * one; geo/scenery.js buildingMesh); a house under one that hangs over all of it ends where that begins. And of two that only share a part of their plans, with walls in one plane, the
 * smaller draws back by a hand's breadth.
 * @param {Part[]} buildings with their heights, `nests`: nestsOf them @param {(ring:number[], d:number) => number[]|null} inset geo/town.js
 * @returns {Part[]} what is left
 */
export function untangle(buildings, nests, inset) {
    const gone = new Set(), more = (a, b) => (a.storeys ? 0 : 1) - (b.storeys ? 0 : 1) || a.h - a.min - b.h + b.min || a.plan - b.plan || (a.seed ?? 0) - (b.seed ?? 0), both = new Set(nests.map(([c, d]) => d));
    for (const [c, d] of nests) {
        if (gone.has(c) || gone.has(d)) continue;
        const guessed = !!c.storeys && c.min <= LOW && d.min <= LOW;                 // (no two guesses stand in one another)
        // The same house twice: the one that says more stays.
        if (both.has(c) && Math.abs(c.plan - d.plan) < 0.04 * d.plan && c.min >= d.min - 0.1 && c.h <= d.h + 0.3 && more(c, d) > 0 && d.min >= c.min - 0.1 && d.h <= c.h + 0.3) continue;
        if (guessed || (c.min >= d.min - 0.1 && c.h <= d.h + 0.3)) {
            if (c.plan > 0.7 * d.plan) d.colour ??= c.colour;
            gone.add(c);
        } else if (c.min < d.min && c.h > d.min + 0.05 && c.h <= d.h + 0.3 && d.min > LOW) { c.h = Math.max(d.min, c.min + 0.3); c.known = true; c.storeys = undefined; }
    }
    // (Of several it rises out of, the highest.)
    for (const [c, d] of nests) if (!gone.has(c) && !gone.has(d) && c.h > d.h && c.min < d.h && d.min <= Math.max(c.min, LOW) && !(c.on?.h >= d.h)) { c.on = d; d.bears = true; }
    const left = gone.size ? buildings.filter((b) => !gone.has(b)) : buildings;
    // Walls in one plane that look the same way, over the same height.
    const bins = new Map();
    for (const b of left) for (let i = Math.floor(b.bounds[0] / CELL); i <= Math.floor(b.bounds[2] / CELL); i++) for (let j = Math.floor(b.bounds[1] / CELL); j <= Math.floor(b.bounds[3] / CELL); j++) { const k = i * 65536 + j, l = bins.get(k); if (l) l.push(b); else bins.set(k, [b]); }
    const back = new Set();
    for (const l of bins.values()) for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
        const p = l[i], q = l[j], o = p.bounds, u = q.bounds;
        if (o[0] > u[2] - 0.5 || u[0] > o[2] - 0.5 || o[1] > u[3] - 0.5 || u[1] > o[3] - 0.5 || Math.min(p.h, q.h) - Math.max(p.on ? p.on.h : p.min, q.on ? q.on.h : q.min) < 0.3 || back.has(p) || back.has(q)) continue;
        const least = p.plan < q.plan || (p.plan === q.plan && (p.seed ?? 0) < (q.seed ?? 0)) ? p : q;
        if (flush(p.rings[0], q.rings[0])) back.add(least);
    }
    for (const b of back) {
        const o = b.bounds, mid = [(o[0] + o[2]) / 2, (o[1] + o[3]) / 2];
        b.rings = b.rings.map((ring) => inset(ring, 0.06) ?? ring.map((v, i) => v + Math.sign(mid[i % 2] - v) * 0.06));
    }
    for (const b of left) b.spots = b.plan = undefined;
    return left;
}
/** Do two outlines have walls in one plane, side over side (0.8 m or more), that look the same way? */
function flush(r, o) {
    for (let i = 0, n = r.length; i < n; i += 2) {
        const x = r[i], y = r[i + 1], dx = r[(i + 2) % n] - x, dy = r[(i + 3) % n] - y, L = Math.hypot(dx, dy);
        if (L < 0.8) continue;
        for (let j = 0, m = o.length; j < m; j += 2) {
            const u = o[j] - x, v = o[j + 1] - y, a = (u * dy - v * dx) / L;
            if (a > 0.05 || a < -0.05) continue;
            const ex = o[(j + 2) % m] - o[j], ey = o[(j + 3) % m] - o[j + 1], l = Math.hypot(ex, ey), s = (u * dx + v * dy) / L;
            if (dx * ex + dy * ey > 0.9995 * L * l && Math.min(L, s + l) - Math.max(0, s) > 0.8) return true;
        }
    }
    return false;
}
