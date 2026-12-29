/**
 * Something far off, every few minutes: a hollow tone, iron that gives, a door streets away, a horn, a station's chime running too slowly, a radio behind a wall that stops
 * in the middle of a phrase. Never near, never loud, never explained; the wind holds its breath a moment before (audio/soundscape.js). Things only: nobody is there.
 *
 * nextAfar() is pure and tested; play() makes the sounds from the soundscape's tools.
 * @module audio/afar
 */
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const num = (x, d) => (Number.isFinite(x) ? x : d);

/** All there is. */
export const AFAR = Object.freeze(['hollow', 'iron', 'knock', 'door', 'horn', 'station', 'radio', 'swing', 'glass', 'rope', 'back']);

/**
 * What comes next, and when.
 * @param {any} s the soundscape's scene @param {() => number} rnd 0…1 @param {string} [last] never the same twice
 * @returns {{kind:string, wait:number}} wait: seconds of nothing before it
 */
export function nextAfar(s, rnd, last = '') {
    const alt = num(s?.sunAltDeg, 20), night = 1 - smooth(-9, -1, alt), day = smooth(4, 20, alt), fog = clamp(num(s?.fog, 0)), snow = clamp(num(s?.snow, 0)), wind = num(s?.windMs, 2);
    const urban = clamp(num(s?.urban, 0.4)), green = clamp(num(s?.green, 0.4)), sea = clamp(num(s?.water, 0) + num(s?.surf, 0)), high = smooth(25, 90, num(s?.eyeM, 1.7)), low = 1 - high;
    const w = {
        hollow: 1 + 1.6 * night + 1.4 * fog + 0.8 * snow, iron: 0.2 + 1.4 * night * (0.3 + urban) + 1.8 * fog, knock: low * urban * (0.3 + 1.0 * night + 0.8 * fog),
        door: low * urban * 1.1, horn: 0.6 + 0.9 * night + 1.6 * fog + 1.2 * sea, station: urban * (0.7 + 0.8 * day), radio: low * urban * (0.7 + 0.6 * night), swing: low * green * (0.9 + 0.3 * day) * (1 - snow),
        glass: 0.25 + 1.2 * night + 1.8 * snow, rope: smooth(3, 7, wind) * (0.8 + sea), back: 0.3 + 0.9 * night + 0.6 * fog,
    };
    delete w[last];
    let r = rnd() * Object.values(w).reduce((a, b) => a + b, 0), kind = 'hollow';
    for (const [k, v] of Object.entries(w)) if ((r -= v) <= 0) { kind = k; break; }
    const least = 170 - 80 * night - 30 * fog;
    return { kind, wait: least + rnd() ** 1.4 * (260 - 80 * night) };
}

/**
 * Makes one of them.
 * @param {string} kind
 * @param {{ctx:any, out:any, tone:Function, burst:Function, gain:Function, pan:Function, filter:Function, piano:Function, buf:{pink:any, brown:any, white:any}, rnd:() => number, sea?:boolean, theme?:number[]}} k `out`: hardly itself, nearly all echo
 * @param {number} t when (the context's seconds)
 * @returns {number} how long it lasts (s)
 */
export function play(kind, k, t) {
    const { ctx, tone, burst, rnd } = k, side = (rnd() < 0.5 ? -1 : 1) * (0.35 + 0.5 * rnd()), at = () => k.pan(side, k.out);
    /** A gain that swells to v in `up` seconds, stays, and dies away in `down`. */
    const swell = (v, up, hold, down, from = t, to = at()) => { const g = k.gain(0, to); g.gain.setValueAtTime(0.0001, from); g.gain.linearRampToValueAtTime(v, from + up); g.gain.setValueAtTime(v, from + up + hold); g.gain.exponentialRampToValueAtTime(0.0001, from + up + hold + down); return g; };
    /** A tone through a filter, as long as its gain lasts. */
    const drone = (to, type, f, from, dur, bend = []) => { const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, from); for (const [d, x] of bend) o.frequency.linearRampToValueAtTime(x, from + d); o.connect(to); o.start(from); o.stop(from + dur); o.onended = () => to.disconnect?.(); return o; };
    if (kind === 'hollow') {                                 // wind over the mouth of a pipe
        const f = 128 + 95 * rnd(), g = swell(1.7, 2.6, 0.8, 4.6);
        const a = burst(k.buf.pink, 'bandpass', f, 34, g, t, 9);
        a.frequency.setValueAtTime(f, t); a.frequency.linearRampToValueAtTime(f * 1.03, t + 3); a.frequency.linearRampToValueAtTime(f * 0.94, t + 8);
        burst(k.buf.pink, 'bandpass', f * 2.02, 40, swell(0.5, 3.4, 0.2, 3.6), t, 8.5);
        return 9;
    }
    if (kind === 'iron') {                                   // a great weight of iron gives a little
        const f = 47 + 22 * rnd(), g = swell(0.17, 3.2, 0.6, 5), low = k.filter('lowpass', 170, 7, g);
        low.frequency.setValueAtTime(150, t); low.frequency.linearRampToValueAtTime(440, t + 3.4); low.frequency.linearRampToValueAtTime(130, t + 8);
        drone(low, 'sawtooth', f, t, 9.2, [[3, f * 1.05], [8.5, f * 0.9]]);
        drone(swell(0.10, 3.6, 0.2, 5), 'sine', f * 2.015, t, 9.2, [[8.5, f * 1.83]]);
        tone(at(), t + 3.4, f * 7.1, 3.4, 0.012, { attack: 0.6, bend: [[3, f * 6.6]] });
        return 9.5;
    }
    if (kind === 'knock') {                                  // on wood, somewhere; it waits; once more
        let s = t;
        for (let i = 0, n = 2 + Math.floor(rnd() * 2); i <= n; i++) {
            const v = (i === n ? 0.6 : 1) * (0.8 + 0.3 * rnd()), to = at();
            tone(to, s, 176, 0.22, 0.20 * v, { attack: 0.008, bend: [[0.08, 118]] });
            tone(to, s, 402, 0.10, 0.05 * v, { attack: 0.006 });
            s += i === n - 1 ? 2.4 + 1.6 * rnd() : 0.46 + 0.12 * rnd();
        }
        return s - t + 1;
    }
    if (kind === 'door') {
        const to = at();
        tone(to, t, 74, 0.7, 0.34, { attack: 0.014, bend: [[0.2, 46]] });
        const g = k.gain(0, to); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.5, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0002, t + 0.4);
        burst(k.buf.brown, 'lowpass', 300, 0.6, g, t, 0.5);
        tone(at(), t + 0.16, 1240, 0.05, 0.012, { attack: 0.002 });
        return 3;
    }
    if (kind === 'horn') {                                   // a ship, or a train at the edge of the plain
        const f = k.sea ? 82 + 14 * rnd() : 233 + 30 * rnd(), hold = 1.8 + 2.2 * rnd(), chord = k.sea ? [1, 1.498] : [1, 1.19, 1.5], g = swell(k.sea ? 0.13 : 0.06, 0.7, hold, 1.6), low = k.filter('lowpass', k.sea ? 260 : 640, 0.7, g);
        for (const c of chord) drone(low, 'sawtooth', f * c * (1 + 0.003 * (rnd() - 0.5)), t, hold + 2.6, [[hold + 0.4, f * c], [hold + 2.4, f * c * 0.965]]);
        return hold + 4;
    }
    if (kind === 'station') {                                // four notes of a loudspeaker, too slow, to an empty platform
        const f = 523 * 2 ** (-(2 + 4 * rnd()) / 12), slow = 0.62 + 0.4 * rnd(), g = k.filter('bandpass', 900, 0.8, k.gain(0.9, at())), row = [[7, 4, 2, 0], [4, 7, 2, 0], [0, 4, 7, 5]][Math.floor(rnd() * 3)];
        row.forEach((n, i) => { const x = f * 2 ** (n / 12), s = t + i * slow, tired = 1 - 0.012 * i; for (const [m, a] of [[1, 1], [2.01, 0.35], [2.76, 0.16]]) tone(g, s, x * m, 2.8 / m, 0.075 * a, { attack: 0.01, bend: [[2.4 / m, x * m * tired]] }); });
        return 4 * slow + 4;
    }
    if (kind === 'radio') {                                  // behind a wall; it stops in the middle
        const g = k.filter('bandpass', 950, 1.1, swell(0.8, 1.4, 5.2, 0.5)), n = 9 + Math.floor(rnd() * 4), theme = k.theme ?? [60, 64, 67, 71, 69, 67, 64, 62], hiss = swell(0.022, 1, 6, 0.4);
        burst(k.buf.white, 'bandpass', 2400, 0.8, hiss, t, 8);
        for (let i = 0, s = t + 0.8; i < n && s < t + 6.6; i++, s += [0.36, 0.36, 0.72][Math.floor(rnd() * 3)]) { const f = 440 * 2 ** ((theme[i % theme.length] - 69) / 12) * 2; tone(g, s, f, 0.62, 0.10, { type: 'triangle', attack: 0.02, bend: [[0.3, f * 1.006], [0.55, f * 0.994]] }); }
        return 8;
    }
    if (kind === 'swing') {                                  // one that somebody has just left; slower and slower
        let s = t;
        for (let i = 0, n = 6 + Math.floor(rnd() * 3), gap = 0.95; i < n; i++, gap *= 1.09) {
            const v = 0.030 * (1 - i / (n + 1)), f = i % 2 ? 610 : 760, g = k.filter('bandpass', 1300, 3, k.gain(1, at()));
            tone(g, s, f, 0.34, v, { type: 'sawtooth', attack: 0.09, bend: [[0.14, f * 1.16], [0.32, f * 0.97]] });
            s += gap;
        }
        return s - t + 1;
    }
    if (kind === 'glass') {
        const f = 980 + 620 * rnd();
        for (const [m, a] of [[1, 1], [1.0014, 0.9], [1.5, 0.35]]) drone(swell(0.013 * a, 3.6, 0.4, 5.4), 'sine', f * m, t, 9.6);
        return 10;
    }
    if (kind === 'rope') {                                   // against a mast, as the wind has it
        for (let i = 0, s = t, n = 5 + Math.floor(rnd() * 6); i < n; i++, s += 0.22 + rnd() ** 2 * 1.1) { const v = 0.026 * (0.4 + 0.6 * rnd()), to = at(); for (const [f, a, d] of [[1870, 1, 0.9], [2950, 0.5, 0.5], [4420, 0.25, 0.25]]) tone(to, s, f, d, v * a, { attack: 0.002 }); }
        return 7;
    }
    // A chord that comes toward one from its own end, and is not there.
    const root = 45 + Math.floor(rnd() * 8);
    for (const n of [0, 7, 14, 15 + Math.floor(rnd() * 2)]) k.piano(root + n, 0.13, t, side * 0.4, { back: 4.2 });
    return 7;
}
