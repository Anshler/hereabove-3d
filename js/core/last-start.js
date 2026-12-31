// What a start that did not end well says to the next one.
//
// A phone's browser gives a page only so much memory and closes it when it asks for more. It then loads the page again, by
// itself, and with a graphics level that is saved the same thing happens again: nobody gets as far as the setting that would
// help. So a mark is left while something heavy is under way (js/app/last-start.js) and taken away once it is over or the
// page is left. A mark still there at the next start means that the last one died, and at which level: this one runs a level
// lower. Nothing is forbidden: whoever chooses the level again gets it.

import { ALL_TIERS, isTier } from './quality.js';
import { tierBelow } from './context-loss.js';

/** A mark older than this says nothing about today (30 days). */
export const MARK_TTL_MS = 30 * 864e5;
/** The longest a mark stands without being renewed; a younger one from elsewhere may be a window that is still starting. */
export const MARK_MOST_MS = 180e3;

const rank = (t) => ALL_TIERS.indexOf(t);

/** @typedef {{tier:string, atMs:number, id:string, n:number}} StartMark `tier`: the level it ran at; `id`: the tab; `n`: how many starts in a row had died before it */

/**
 * What became of the last start, by the mark it left: null when it went well (or nobody can say).
 * @param {unknown} raw the mark found
 * @param {{nowMs:number, id?:string|null, again?:boolean, coarse?:boolean}} now `id`: this tab's own from before, `again`: the page was loaded again (not opened), `coarse`: a phone or tablet, which shows one page at a time
 * @returns {{tier:string, lower:string, n:number, text:boolean}|null} the level it died at, the one to run at now, the deaths in a row, and whether the 3D view should be left out (it died twice in a row, the last time at the lowest level)
 */
export function lastStart(raw, { nowMs, id = null, again = false, coarse = false }) {
    const m = raw && typeof raw === 'object' ? /** @type {any} */ (raw) : null;
    if (!m || !isTier(m.tier) || !Number.isFinite(m.atMs)) return null;
    const age = nowMs - m.atMs;
    if (!(age >= 0 && age < MARK_TTL_MS)) return null;
    // Another window beside this one, on a computer, may just be starting.
    if (!coarse && !again && !(id && m.id === id) && age < MARK_MOST_MS) return null;
    const n = (Number.isInteger(m.n) && m.n > 0 ? m.n : 0) + 1, below = tierBelow(m.tier);
    return { tier: m.tier, lower: below ?? 'low', n, text: !below && n >= 2 };
}

/**
 * A graphics setting after such a start: a level above `lower` becomes `lower`; 'auto', lower ones and none at all stay.
 * @template T
 * @param {T} setting
 * @param {string} lower
 * @returns {T|string}
 */
export function settingAfter(setting, lower) {
    return isTier(setting) && rank(setting) > rank(lower) ? lower : setting;
}
