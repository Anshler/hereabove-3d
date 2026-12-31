// A visit that opens on the ground (a shared link, or where the last one ended) says so in its address: the place is asked for as soon as that is
// read, before the 3D engine is there to show it. The map takes some seconds to come and to be built, so they pass behind the loader.
// render/scenery.js, which asks for places from then on, takes over the worker and what it has said so far.

/**
 * @param {{lat:number, lon:number, tier:string, exact:boolean, home:object|null}} ask as render/scenery.js want() would put it
 * @returns {{take:(want:object) => {worker:Worker, id:string, said:object[]}|null, drop:() => void}|null} `take`: once; null if it was another place or quality, or nothing came of it (the worker is let go of then)
 */
export function askEarly(ask) {
    let worker = null, failed = false, taken = false;
    const said = [], id = 'early';
    try {
        worker = new Worker(new URL('../geo/scenery-worker.js', import.meta.url), { type: 'module', name: 'scenery' });
    } catch { return null; }
    worker.onmessage = ({ data }) => said.push(data);
    worker.onerror = (e) => { e.preventDefault?.(); failed = true; };
    worker.postMessage({ op: 'site', id, ...ask, whole: false, offline: globalThis.navigator?.onLine === false });
    return {
        take(want) {
            if (taken) return null;
            taken = true;
            worker.onmessage = worker.onerror = null;
            const near = (a, b) => Math.abs(a - b) < 1e-7;
            if (!failed && near(want.lat, ask.lat) && near(want.lon, ask.lon) && want.tier === ask.tier && want.exact === ask.exact && JSON.stringify(want.home) === JSON.stringify(ask.home)) return { worker, id, said };
            worker.terminate();
            return null;
        },
        /** Nobody will ask for it. */
        drop() { if (!taken) { taken = true; worker.terminate(); } },
    };
}

/** A link that looks at the sky this closely (°) is about what it shows: nobody flies in to a telescope. */
const FLY_MIN_FOV = 25;
export const closeUp = (hash) => hash.cam?.fovDeg < FLY_MIN_FOV;
/**
 * Does whoever follows this address to a street come in from space? Only who has never been here, and a link only: it says what this is, and the last of the loading passes on the way down. Pure.
 * @param {any} hash the parsed address @param {{still:boolean, online:boolean, seen:boolean}} v still: reduced motion is asked for; seen: an opening has been watched before
 */
export const fliesIn = (hash, { still, online, seen }) => hash.view === 'sky' && hash.intro !== false && !hash.tour && !closeUp(hash) && !still && online && !seen;
