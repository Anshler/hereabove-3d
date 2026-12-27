/**
 * Parts of the interface that hardly anybody opens at once: their code comes with the first use, or ahead of it in an idle
 * moment once the app stands (`warm`; ui/index.js), so that it opens at once and works offline. A first use that has to wait
 * says 'Loading…' after a moment; one whose file does not arrive says that, with a Retry (js/main.js loadWeather does the same).
 * Somebody waits for one thing at a time: only what was asked for last opens when it comes, and not over another dialog opened
 * meanwhile, nor after Esc (`forget`).
 *
 * @module ui/lazy
 */
import { t } from '../core/i18n.js';
import { dialogsOpened } from './dom.js';

/** A wait shorter than this (ms) is not worth a word. */
export const SAY_AFTER_MS = 250;
/** After this long (ms) a file that stalls counts as one that does not arrive: what it was for does not open out of the blue any more. */
const LATE_MS = 15000;

/** What somebody waits for now, of all parts. @type {{dialogs:number}|null} */
let asked = null;
const waits = (a) => a !== null && a === asked && a.dialogs === dialogsOpened();

/** Nobody waits any more. @returns {boolean} somebody did */
export function forget() {
    const was = waits(asked);
    asked = null;
    return was;
}

/**
 * How long something that nobody pressed for is left alone after it failed: 5 s, then twice as long each time, 5 minutes at most.
 * @returns {{readonly resting:boolean, failed():void, over():void}} `over`: there is reason to try at once
 */
export function restAfter(firstMs = 5000, mostMs = 300e3) {
    let ms = 0, until = 0;
    return {
        get resting() { return performance.now() < until; },
        failed() { until = performance.now() + (ms = Math.min(mostMs, ms * 2 || firstMs)); },
        over() { ms = until = 0; },
    };
}

/**
 * @template T
 * @param {() => Promise<T>} load fetches the code and mounts the part; asked again after it rejected
 * @param {{bus?:any, name?:string, lateMs?:number}} [opts] `name`: what the console calls it
 * @returns {{readonly now:T|null, warm():Promise<void>, get():Promise<T>, use(fn:(part:T)=>any):Promise<any>, destroy():void}}
 *   `now`: the part, once it is here; `use` runs `fn` on it, at once when it is
 */
export function lazyPart(load, { bus = null, name = 'a part of the interface', lateMs = LATE_MS } = {}) {
    let part = null, coming = null, gone = false;
    const get = () => (coming ??= Promise.resolve().then(load).then((p) => {
        part = p;
        if (gone) /** @type {any} */ (p)?.destroy?.();
        return p;
    }, (err) => { coming = null; throw err; }));
    const self = {
        get now() { return part; },
        get,
        warm: () => get().then(() => {}, () => {}),       // (the first use will say so, should it fail again)
        async use(fn) {
            if (part) {
                asked = null;
                return fn(part);
            }
            const my = asked = { dialogs: dialogsOpened() }, mine = () => waits(my) && !gone;
            const say = setTimeout(() => { if (mine()) bus?.emit?.('toast', { message: t('Loading…'), kind: 'info', timeoutMs: 1500 }); }, SAY_AFTER_MS);
            let late;
            try {
                await Promise.race([get(), new Promise((_, no) => { late = setTimeout(() => no(new Error('no answer')), lateMs); })]);
            } catch (err) {
                console.error(`[ui] ${name} could not be loaded`, err);
                if (mine()) bus?.emit?.('toast', { message: t("This part of the app couldn't load."), kind: 'warn', actionLabel: t('Retry'), onAction: () => self.use(fn) });
                if (my === asked) asked = null;
                return undefined;
            } finally {
                clearTimeout(say);
                clearTimeout(late);
            }
            if (!mine()) return undefined;
            asked = null;
            return fn(part);
        },
        destroy() {
            gone = true;
            /** @type {any} */ (part)?.destroy?.();
        },
    };
    return self;
}
