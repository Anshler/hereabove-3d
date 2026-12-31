// The mark a start leaves while it is not yet known to end well (core/last-start.js says what for).
//
// It is in localStorage, so that a new tab finds it too, and written before anything heavy begins: the start itself, another
// graphics level, a place to be built, graphics that come back. It goes once all is loaded and QUIET_MS have passed, and
// while nobody looks: a page closed, left or put away in the background was not killed by what it drew. A page that dies
// says nothing, and so the mark stays.

import { lastStart, MARK_MOST_MS } from '../core/last-start.js';

/** All has to be loaded and stand for this long (ms). */
export const QUIET_MS = 30e3;
const LOOK_MS = 5e3, KEY = 'starting', TAB = 'tab';

/**
 * @param {{prefs:{load:Function, save:Function, remove:Function}, session:{load:Function, save:Function}, coarse?:boolean, again?:boolean, busy?:() => boolean,
 *          win?:any, doc?:any, now?:() => number, later?:(fn:() => void, ms:number) => any, never?:(h:any) => void}} deps `busy`: something is still being loaded or built
 */
export function createStartGuard({ prefs, session, coarse = false, again = false, busy = () => false, win = globalThis, doc = globalThis.document, now = Date.now, later = setTimeout, never = clearTimeout }) {
    let id = session.load(TAB);
    const died = lastStart(prefs.load(KEY, null), { nowMs: now(), id, again, coarse });
    if (typeof id !== 'string') session.save(TAB, id = Math.random().toString(36).slice(2, 10));
    let tier = null, since = 0, quiet = 0, timer = 0, ended = false, deaths = died?.n ?? 0;

    const mark = () => prefs.save(KEY, { tier, atMs: now(), id, n: deaths }), wipe = () => prefs.remove(KEY);
    const seen = () => !doc?.hidden;
    function look() {
        timer = later(() => {
            quiet = busy() ? 0 : quiet + LOOK_MS;
            if (quiet >= QUIET_MS || now() - since >= MARK_MOST_MS) calm(); else look();
        }, LOOK_MS);
    }
    function calm() {
        never(timer);
        timer = 0;
        if (tier !== null) wipe();
        tier = null;
        deaths = 0;
    }
    const away = () => { never(timer); timer = 0; if (tier !== null) wipe(); }, back = () => { if (tier !== null && !timer && seen()) { mark(); quiet = 0; look(); } };
    const turn = () => (seen() ? back() : away());
    doc?.addEventListener?.('visibilitychange', turn);
    win?.addEventListener?.('pagehide', away);
    win?.addEventListener?.('pageshow', back);

    return {
        /** What became of the last start (core/last-start.js), or null when it went well. */
        died,
        /** Something heavy begins at this level. @param {string} at */
        arm(at) {
            if (ended) return;
            const fresh = tier !== at || !timer;
            tier = at;
            since = now();
            quiet = 0;
            if (!seen()) return;
            if (fresh) mark();
            never(timer);
            look();
        },
        /** No 3D view (any more): nothing heavy to come. */
        end() {
            ended = true;
            calm();
            wipe();
            doc?.removeEventListener?.('visibilitychange', turn);
            win?.removeEventListener?.('pagehide', away);
            win?.removeEventListener?.('pageshow', back);
        },
    };
}
