// What the first picture does not need (js/main.js: render modules that show nothing on a globe just opened) comes once the app
// stands: fetched, made, compiled and put in one after another, each in an idle moment of its own. Whatever is needed now comes
// first and waits for no idle moment: a job's `need` is asked again whenever something may have changed (`look`). A job that failed
// (its file did not arrive) rests until it is needed anew, or `again` is called (the network is back, a Retry).
//
// Only making and compiling go one at a time. The files come beside that: all that are needed at once, the others one by one, and
// one that stalls holds nobody up. Who waits for one hears of it after a moment (`onWait`), and after a while it counts as failed;
// should it come after all, it is put in.
//
//   const later = createLater({ idle, onFail, onWait });
//   later.add('orrery', put, () => rig.systemBlend > 0, () => import('./orrery.js'));
//   await later.needed();     // before the first picture: only what it shows
//   later.open();             // from now on the rest, in idle moments; resolves when nothing is left to try
//   await later.bring('orrery');     // needed now, whatever `need` says: true once it is in

/** A file nobody waits for yet and that takes longer than this (ms) has the next one fetched beside it. */
const SLOW_MS = 2000;
/** Who waits for a file hears of it after this long (ms), and after this long it counts as one that does not arrive. */
const SAY_MS = 1000, LATE_MS = 15000;

/**
 * @typedef {{name:string, run:(file:any)=>Promise<any>, need:()=>boolean, load:(()=>Promise<any>)|null, file:{it:any}|null, coming:boolean,
 *   timers:any[]|null, waits:boolean, brought:boolean, off:boolean, was:boolean}} Job  `off`: it failed and rests; `was`: it was needed then
 */

/**
 * @param {{idle?:(fn:()=>void)=>void, onFail?:(name:string, err:unknown, wanted:boolean)=>void, onWait?:(name:string)=>void,
 *   slowMs?:number, sayMs?:number, lateMs?:number}} [deps] `idle` runs a function in the next idle moment; `onFail` hears of a failed job,
 *   and whether something was waiting for it; `onWait` of one somebody waits for while its file is on its way
 */
export function createLater({ idle = (fn) => setTimeout(fn, 0), onFail = () => {}, onWait = () => {}, slowMs = SLOW_MS, sayMs = SAY_MS, lateMs = LATE_MS } = {}) {
    /** @type {Job[]} */
    const jobs = [];
    let opened = false, busy = null, bells = [];

    const wanted = (j) => { try { return j.brought || j.need() === true; } catch { return false; } };
    const here = (j) => !j.load || j.file !== null;
    /** Something has changed: whoever waits looks again. */
    const stir = () => { for (const ring of bells.splice(0)) ring(); };
    const stirred = () => new Promise((resolve) => { bells.push(resolve); });
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const failed = (j, err, w) => {
        j.off = j.was = true;
        onFail(j.name, err, w);
    };

    /** Counts how long its file takes: anew once somebody waits for it. */
    function time(j) {
        const w = wanted(j);
        if (j.timers && (j.waits || !w)) return;
        rest(j);
        j.waits = w;
        j.timers = [
            w && setTimeout(() => { if (wanted(j)) onWait(j.name); }, sayMs),
            setTimeout(() => { rest(j); failed(j, new Error('no answer'), wanted(j)); stir(); }, lateMs),
        ];
    }
    function rest(j) {
        for (const id of j.timers ?? []) clearTimeout(id);
        j.timers = null;
    }
    function fetch(j) {
        if (here(j) || j.off) return;
        time(j);
        if (j.coming) return;
        j.coming = true;
        Promise.resolve().then(j.load).then((it) => {
            j.file = { it };
            j.off = j.was = false;           // (late, but here)
        }, (err) => { if (!j.off) failed(j, err, wanted(j)); }).then(() => {
            j.coming = false;
            rest(j);
            stir();
            if (j.file && (opened || wanted(j))) go();
        });
    }

    /** What can be made now: first what is needed; of the rest, once opened, what is here or not on its way yet. */
    const next = () => jobs.find((j) => !j.off && here(j) && wanted(j)) ?? (opened ? jobs.find((j) => !j.off && (here(j) || !j.coming)) : undefined);

    async function work() {
        for (;;) {
            for (const j of jobs) if (wanted(j)) fetch(j);
            let j = next();
            if (!j) {
                if (!jobs.some((x) => x.coming && !x.off && (opened || wanted(x)))) break;
                await stirred();
                continue;
            }
            // Not needed yet: in an idle moment, unless something changes first.
            if (!wanted(j)) {
                const free = await Promise.race([new Promise((resolve) => idle(() => resolve(true))), stirred()]);
                j = next();
                if (!free || !j) continue;
            }
            if (!here(j)) {
                fetch(j);
                await Promise.race([stirred(), pause(slowMs)]);
                if (!here(j) || j !== next()) continue;
            }
            const now = wanted(j);
            try {
                await j.run(j.file?.it);
                jobs.splice(jobs.indexOf(j), 1);
            } catch (err) {
                failed(j, err, now || wanted(j));
            }
            stir();
        }
        busy = null;
    }
    const go = () => (busy ??= Promise.resolve().then(work));

    return {
        /**
         * @param {string} name
         * @param {(file:any) => Promise<any>} run makes it of what `load` brought and puts it in; may be called again after it rejected
         * @param {() => boolean} [need] is something waiting for it?
         * @param {(() => Promise<any>)|null} [load] fetches its file
         */
        add(name, run, need = () => false, load = null) {
            jobs.push({ name, run, need, load, file: null, coming: false, timers: null, waits: false, brought: false, off: false, was: false });
        },
        /** Brings what is needed now; resolves when it is in (or failed). */
        needed() { return jobs.some((j) => !j.off && wanted(j)) ? go() : busy ?? Promise.resolve(); },
        /** Lets the rest come too. */
        open() {
            opened = true;
            stir();
            return go();
        },
        /** Something may have changed: is a job needed now that was not? */
        look() {
            let any = false, ready = false;
            for (const j of jobs) {
                const w = wanted(j);
                if (w && j.off && !j.was) j.off = false;      // (needed anew: another try)
                if (j.off) j.was = w;
                if (!w || j.off) continue;
                any = true;
                ready ||= here(j);
                fetch(j);
            }
            if (!any) return;
            if (ready) stir();
            go();
        },
        /** These are needed now. @returns {Promise<boolean>} all of them are in; false: one could not be had */
        async bring(...names) {
            const left = () => jobs.filter((j) => names.includes(j.name));
            for (const j of left()) {
                j.brought = true;
                j.off = j.was = false;
            }
            this.look();
            while (left().length && !left().some((j) => j.off)) await stirred();
            for (const j of left()) j.brought = false;
            return !left().length;
        },
        /** Tries once more what failed. */
        again() {
            for (const j of jobs) j.off = j.was = false;
            stir();
            if (opened) go();
        },
        /** What has not come yet. */
        get left() { return jobs.map((j) => j.name); },
    };
}
