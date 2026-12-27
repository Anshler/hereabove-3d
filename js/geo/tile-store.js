/**
 * The decoded tiles of the last place (geo/scenery-worker.js): a place a few steps away shares nearly all of them. Only one plan's
 * worth is kept (what a new plan does not ask for goes as it is made), some 60 MB in the middle of Paris on high and 25 on low, and
 * only for a while (scenery-worker.js KEEP_MS).
 * A tile the service does not have is remembered too; one that failed is not, and is asked for again.
 * Pure.
 * @module geo/tile-store
 */

const KINDS = ['vec', 'dem', 'sat', 'feet'];
const nameOf = (kind, { z, x, y }) => `${kind}/${z}/${x}/${y}`;

export function createTileStore() {
    let kept = new Map();
    const filled = new WeakSet();
    return {
        /**
         * Gives a new plan's tiles (geo/scenery.js tilePlan) what is here of them, and lets go of the rest.
         * @returns {number} how many tiles are filled
         */
        fill(plan) {
            const next = new Map();
            for (const kind of KINDS) {
                for (const t of plan[kind] ?? []) {
                    const k = nameOf(kind, t), had = kept.get(k);
                    if (!had) continue;
                    Object.assign(t, had);
                    filled.add(t);
                    next.set(k, had);
                }
            }
            kept = next;
            return next.size;
        },
        /** Has fill() given this tile its data? */
        has: (tile) => filled.has(tile),
        /** A tile has come: `data` is what its reader made of it ({layers} | {size, data} | {features} | {none}). */
        put(kind, tile, data) {
            Object.assign(tile, data);
            kept.set(nameOf(kind, tile), data);
        },
        /** Lets go of all of them. A plan that has them already keeps its own. */
        clear() { kept.clear(); },
        get size() { return kept.size; },
    };
}
