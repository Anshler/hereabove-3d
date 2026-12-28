/**
 * The music of an empty world: short slow pieces, and between them long silences in which one hears the wind again. A piece has a mood (mellow, nostalgic,
 * yearning, weird, or hardly there at all) chosen by the hour and the weather. One small theme comes back and back, a little changed; the last time its last note is missing.
 * Only the mellow one, an easy afternoon with nothing wrong in it, comes home.
 *
 * Pure: a list of notes; audio/soundscape.js plays them.
 * @module audio/music
 */
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const num = (x, d) => (Number.isFinite(x) ? x : d);

/** Chords by semitones from the key's own note, the bass first. */
const I = [0, 7, 11, 16], II = [-10, 0, 5, 9], III = [-8, -1, 2, 7], IV = [-7, 0, 4, 9], IVM = [-7, 0, 2, 8], V = [-5, 2, 5, 11], VSUS = [-5, 0, 2, 7], VI = [-3, 4, 7, 12],
    BVI = [-4, 0, 3, 7], BV = [-6, 1, 5, 10], BVII = [-2, 2, 5, 9], FIFTH = [-12, -5, 0, 7], LOW = [-14, -7, 0, 5];
/**
 * Per mood: the ways its chords go, the steps of its tune, its themes ([beats from the chord, steps of the scale]…), how the theme moves from chord to chord (`drift`, steps: it sinks, it climbs), how long a beat is (s), how much the tape it seems to be
 * played from runs unevenly (cents), how loud the held chord under it, who has the tune, and the silence after it (s). `flows`: its chords run in even eighths, and it ends on its own chord.
 */
export const MOODS = Object.freeze({
    // An afternoon.
    mellow: { flows: true, ways: [[I, VI, IV, VSUS], [IV, I, II, VSUS], [I, III, IV, I]], scale: [0, 2, 4, 7, 9], themes: [[[0, 4], [1.5, 3], [2, 2]], [[0, 2], [1, 3], [2, 4], [3, 3]], [[1, 3], [2, 2], [3, 0]]], drift: [[0, 0, 1, 0], [0, -1, 0, 1]], beat: [0.74, 0.86], wow: 5, pad: 0.4, tune: ['piano'], after: [60, 140] },
    // Major, and the fourth chord turns minor: what was good, and is over.
    nostalgic: { ways: [[I, III, IV, IVM], [IV, IVM, I, VI], [I, BVII, IV, IVM]], scale: [0, 2, 4, 7, 9, 11], themes: [[[0, 3], [1, 2], [2, 1], [3.5, 2]], [[0.5, 1], [1, 2], [1.5, 3], [3, 1]], [[0, 4], [1.5, 3], [2, 1], [3, 0]]], drift: [[0, -1, -2, -1], [0, 0, -1, -2], [1, 0, -1, 0]], beat: [0.92, 1.12], wow: 7, pad: 0.35, tune: ['piano', 'piano', 'box'], after: [60, 150] },
    // The tune leaps up and sinks back; the chords go on and never come home.
    yearning: { ways: [[IV, V, III, VI], [VI, IV, I, VSUS], [II, V, III, VI], [IV, III, II, VSUS]], scale: [0, 2, 4, 5, 7, 9, 11], themes: [[[0, 0], [1, 5], [2.5, 4], [3.25, 3]], [[0, 1], [1.5, 6], [3, 5]], [[0.5, 2], [1, 3], [2, 7], [3.5, 4]]], drift: [[0, 1, 2, 1], [0, -1, 1, 2], [0, 1, 0, 2]], beat: [1.0, 1.25], wow: 5, pad: 0.6, tune: ['piano'], after: [70, 170] },
    // The same tenderness with something wrong in it: keys that do not belong together, a turn that goes round, a note a shade too high.
    weird: { ways: [[I, BVI, BV, I], [BV, I, BVI, BV], [I, BV, IVM, BVI]], scale: [0, 2, 4, 6, 7, 11], themes: [[[0, 0], [0.75, 1], [1.5, 0], [2.25, 3]], [[0, 3], [1, 2], [2, 3], [3, 5]], [[0, 5], [2, 4]]], drift: [[0, 0, 3, -1], [0, 2, 0, -2]], beat: [1.1, 1.45], wow: 24, pad: 0.7, tune: ['box', 'piano', 'back'], after: [80, 200] },
    // Two notes, a room.
    empty: { ways: [[FIFTH, FIFTH, LOW, FIFTH], [FIFTH, LOW, FIFTH, LOW]], scale: [0, 2, 7, 9], themes: [[[1, 2]], [[0, 3], [3, 2]], [[2, 1]]], drift: [[0, 0, -1, 0], [0, 1, 0, -1]], beat: [1.5, 1.9], wow: 9, pad: 1, tune: ['piano', 'back'], after: [90, 220] },
});

/**
 * What the moment feels like. @param {{sunAltDeg?:number, rainMmH?:number, snow?:number, fog?:number}} scene @param {() => number} rnd 0…1 @param {string} [last] the last piece's mood: seldom the same twice
 * @returns {keyof typeof MOODS}
 */
export function moodFor(scene, rnd, last = '') {
    const alt = num(scene?.sunAltDeg, 20), night = 1 - smooth(-10, -3, alt), low = smooth(-10, -2, alt) * (1 - smooth(8, 20, alt)), fog = clamp(num(scene?.fog, 0)), snow = clamp(num(scene?.snow, 0)), rain = smooth(0.1, 1.5, num(scene?.rainMmH, 0));
    const w = {
        mellow: 1.05 - 0.25 * low - 0.7 * night - 0.85 * fog, nostalgic: 1 + 0.6 * low - 0.65 * night - 0.6 * fog + 0.3 * snow, yearning: 0.55 + 1.1 * low + 0.7 * rain + 0.1 * night - 0.2 * fog,
        weird: 0.22 + 0.75 * night + 1.3 * fog, empty: 0.35 + 0.65 * night + 0.7 * snow + 0.5 * fog,
    };
    if (last in w) w[last] *= 0.25;
    const all = Object.entries(w).map(([k, v]) => [k, Math.max(v, 0.05)]);
    let r = rnd() * all.reduce((s, [, v]) => s + v, 0);
    return /** @type {any} */ ((all.find(([, v]) => (r -= v) <= 0) ?? all[0])[0]);
}

/**
 * One piece.
 * @param {keyof typeof MOODS} mood @param {() => number} rnd 0…1
 * @returns {{mood:string, key:number, scale:number[], wow:number, length:number, after:number, notes:{t:number, midi:number, vel:number, voice:'piano'|'box'|'back'|'pad', dur:number, side:number, cents:number}[]}}
 *   in seconds from its beginning, in order; key: MIDI; after: the silence that follows
 */
export function compose(mood, rnd) {
    const M = MOODS[mood], pick = (a) => a[Math.min(a.length - 1, Math.floor(rnd() * a.length))], span = ([a, b]) => a + (b - a) * rnd();
    const key = 48 + Math.floor(rnd() * 7), way = pick(M.ways), theme = pick(M.themes), drift = pick(M.drift), tune = pick(M.tune), beat = span(M.beat), notes = [], rounds = mood === 'empty' ? 2 : (M.flows ? 3 : 2) + Math.floor(rnd() * 2), bars = rounds * way.length;
    const step = (n0) => { const n = Math.max(0, n0), L = M.scale.length, o = Math.floor(n / L); return key + 12 + 12 * o + M.scale[n - o * L]; };
    const add = (t, midi, vel, voice, dur = 0, cents = 0) => notes.push({ t: Math.max(0, t + (voice === 'pad' ? 0 : (rnd() - 0.5) * 0.05)), midi, vel, voice, dur, side: clamp((midi - 62) / 40 + (rnd() - 0.5) * 0.2, -0.6, 0.6), cents });
    let t = 0.2;
    for (let b = 0; b < bars; b++) {
        const chord = way[b % way.length], last = b === bars - 1, round = Math.floor(b / way.length), long = beat * (4 + (b % way.length === way.length - 1 ? (M.flows ? 0.4 : 1.2) : 0));      // (a breath at the end of a line)
        if (M.pad) for (const n of chord.slice(0, 3)) add(t, key + n, 0.16 * M.pad, 'pad', long * 1.15);
        // The chord, broken, the bass first; the second round a little fuller.
        const [bass, ...rest] = chord;
        add(t, key + bass, 0.34, 'piano');
        // (Up the chord and down again, soft and even, a hand that thinks of something else.)
        if (M.flows) [0, 1, 2, 1, 2, 1, 0].forEach((q, i) => add(t + beat * 0.5 * (i + 1), key + rest[q], 0.15 + 0.03 * (i % 2 === 1) + 0.03 * rnd(), 'piano'));
        else if (mood !== 'empty') rest.forEach((n, i) => { if (i < 2 || round) add(t + beat * (0.5 + 0.5 * i), key + n, 0.15 + 0.05 * rnd(), 'piano'); });
        // The theme: not over every chord (one listens to what it leaves), each time from another step, its last note where the chord wants it; the last time without it.
        const rests = !last && (M.flows ? b % 2 === 1 || b === 0 : b % 4 === 2 && rnd() < 0.55), up = drift[b % drift.length] + (round === rounds - 1 ? 0 : round);
        if (rests) { t += long; continue; }
        const line = last && theme.length > 1 && !M.flows ? theme.slice(0, -1) : theme;
        line.forEach(([at, n], i) => {
            // (The nearest step that sounds with the chord, for the note that is held longest.)
            let midi = step(n + up);
            const held = i === line.length - 1 && (!last || M.flows), tones = chord.map((c) => ((c % 12) + 12) % 12);
            if (held && mood !== 'weird') for (const d of [0, -1, 1, -2, 2]) { const m = step(n + up + d); if (tones.includes((((m - key) % 12) + 12) % 12)) { midi = m; break; } }
            const off = mood === 'weird' && rnd() < 0.22;
            add(t + at * beat, midi, (0.42 + 0.16 * rnd()) * (last ? 0.8 : 1), tune, 0, off ? 38 + 20 * rnd() : 0);
        });
        t += long;
    }
    // (Home.)
    if (M.flows) { [0, 7, 11, 14, 16].forEach((n, i) => add(t + 0.09 * i, key + n, i ? 0.17 : 0.32, 'piano')); add(t, key, 0.16 * M.pad, 'pad', 5); t += 3; }
    notes.sort((a, b) => a.t - b.t);
    return { mood, key, scale: M.scale, wow: M.wow, length: t + 5, after: span(M.after), notes };
}
