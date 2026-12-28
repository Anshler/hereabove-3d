// The sound of an empty world (js/audio): which voices belong to which moment, music in pieces with long silences, and what is heard from afar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createSoundscape, mixFor, thunderOf, STEP_AIR } from '../js/audio/soundscape.js';
import { MOODS, compose, moodFor } from '../js/audio/music.js';
import { AFAR, nextAfar } from '../js/audio/afar.js';

const dice = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m}: ${a} against ${b}`);

test('the voices follow the real moment, and none of them lives', () => {
    const noon = mixFor({ sunAltDeg: 50, tempC: 20, green: 0.6, month: 5, windMs: 5 }), night = mixFor({ sunAltDeg: -30, tempC: 12, urban: 0.8, month: 9, windMs: 1 });
    const winter = mixFor({ sunAltDeg: -30, tempC: -4, snow: 1, green: 0.6, urban: 0.8, month: 0, windMs: 1 }), autumn = mixFor({ green: 0.6, month: 10, windMs: 6 }), storm = mixFor({ sunAltDeg: 20, tempC: 22, rainMmH: 8, windMs: 12, month: 6 });
    assert.ok(noon.rain === 0 && noon.hum === 0 && night.hum > 0.5, 'the lamps hum at night');
    assert.ok(noon.leaves > 0.2 && winter.leaves < 0.05 && winter.muffle < 0.3 && winter.hollow < night.hollow, 'snow is quiet');
    assert.ok(autumn.scuttle > 2 * noon.scuttle && mixFor({ green: 0.6, month: 10, windMs: 6, rainMmH: 3 }).scuttle === 0, 'dry leaves run in autumn, wet ones do not');
    assert.ok(storm.rain > 0.5 && storm.drops > 0.5 && storm.wind > 3 * noon.wind);
    assert.ok(night.wind < 0.08 && night.gust < 0.1, 'a calm is nearly silent');
    for (const m of [noon, night, winter, autumn, storm, mixFor(), mixFor({ windMs: 60, rainMmH: 90, urban: 5, eyeM: 1e4, tempC: NaN, fog: 9 })]) for (const [k, v] of Object.entries(m)) assert.ok(v >= 0 && v <= 1.5, `${k} ${v}`);
    assert.ok(!Object.keys(noon).some((k) => /bird|cricket|cicada|car|dog|voice/.test(k)));
    const drift = fs.readFileSync(new URL('../js/render/shaders/flora.glsl.js', import.meta.url), 'utf8');
    assert.ok(!/uBirds|firefl/i.test(drift), 'nor is there anything in the air');
});

test('rising leaves the street behind and meets the wind', () => {
    const street = mixFor({ eyeM: 1.7, sunAltDeg: -20, green: 1, urban: 1, windMs: 4 }), roof = mixFor({ eyeM: 120, sunAltDeg: -20, green: 1, urban: 1, windMs: 4 });
    assert.ok(roof.wind > street.wind + 0.15 && roof.hum === 0);
    near(roof.leaves / street.leaves, 0.15, 0.02, 'the leaves stay below');
});

test('thunder comes three seconds a kilometre later: a crack and a roll near by, a long low murmur from far', () => {
    const near1 = thunderOf({ km: 1, bolt: true, seed: 5 }), far = thunderOf({ km: 9, bolt: false, seed: 5 });
    near(near1.after, 2.94, 0.01, 'a kilometre');
    near(far.after, 26.5, 0.1, 'nine');
    assert.ok(near1.crack > 0.9 && far.crack === 0 && near1.cut > 1000 && far.cut < 200, 'the air swallows the high tones');
    assert.ok(far.length > near1.length + 4 && near1.level > 1.5 * far.level && far.level > 0.1);
    for (const T of [near1, far]) {
        assert.ok(T.rolls.length > 4 && T.rolls.every((r) => r.v > 0 && r.v <= 1 && r.t < T.length) && T.rolls.at(-1).v < T.rolls[1].v + 0.3);
        assert.deepEqual(thunderOf({ km: T === far ? 9 : 1, bolt: T !== far, seed: 5 }), T, 'the same flash, the same thunder');
    }
});

test('a piece: slow, its bass low, its tune in its key; the theme comes back, and at the end its last note is missing', () => {
    for (const mood of Object.keys(MOODS)) for (let seed = 1; seed < 60; seed++) {
        const p = compose(mood, dice(seed * 977)), tune = p.notes.filter((n) => n.voice === MOODS[mood].tune.find((v) => v === n.voice) && n.midi >= p.key + 12 && n.vel > 0.3), M = MOODS[mood];
        assert.ok(p.length > 25 && p.length < 150, `${mood}: ${p.length} s`);
        const flows = !!M.flows;
        assert.ok(p.after >= 60 && p.after > 0.6 * Math.min(p.length, 150), 'then silence');
        assert.ok(p.notes.every((n, i) => n.t >= 0 && n.t < p.length && n.midi >= 32 && n.midi <= 88 && n.vel > 0 && n.vel < 0.7 && Math.abs(n.side) <= 0.6 && (!i || n.t >= p.notes[i - 1].t)), mood);
        assert.ok(p.notes.filter((n) => n.voice !== 'pad').length / p.length < (flows ? 2.9 : 1.7), 'never busy');
        assert.ok(tune.length && tune.every((n) => mood !== 'yearning' || M.scale.includes(((n.midi - p.key) % 12 + 12) % 12)), 'in its key');
        assert.ok(mood === 'weird' || p.notes.every((n) => n.cents === 0), 'only the weird is out of tune');
        assert.deepEqual(compose(mood, dice(seed * 977)), p, 'the same dice, the same piece');
    }
    // (The chords' beginnings are the lines': every line that has the theme at all has as many notes, the last one fewer. And it moves.)
    for (const mood of ['nostalgic', 'yearning']) for (let seed = 3; seed < 30; seed++) {
        const p = compose(mood, dice(seed * 977)), bars = [...new Set(p.notes.filter((n) => n.voice === 'pad').map((n) => n.t))], tune = p.notes.filter((n) => n.midi >= p.key + 12 && n.vel > 0.3 && n.voice !== 'pad');
        const lines = bars.map((t, i) => tune.filter((n) => n.t >= t - 0.03 && n.t < (bars[i + 1] ?? 1e9) - 0.03)), full = Math.max(...lines.map((l) => l.length));
        assert.ok(lines.at(-1).length === full - 1, `${mood} ${seed}: ${lines.map((l) => l.length)}`);
        assert.ok(new Set(lines.filter((l) => l.length === full).map((l) => l[0].midi)).size > 1, 'the same theme from another step');
    }
});

test('the mellow piece runs evenly, is in tune, and ends at home', () => {
    for (let seed = 1; seed < 40; seed++) {
        const p = compose('mellow', dice(seed * 977)), last = p.notes.filter((n) => n.voice === 'piano').slice(-5).map((n) => (n.midi - p.key) % 12).sort((a, b) => a - b);
        assert.deepEqual(last, [0, 2, 4, 7, 11], 'its own chord');
        const run = p.notes.filter((n) => n.voice === 'piano').map((n) => n.t), gaps = run.slice(1).map((t, i) => t - run[i]);
        assert.ok(Math.max(...gaps) < 1.4 && p.notes.every((n) => n.cents === 0), 'no hole in it');
    }
});

test('the wind never repeats itself: every layer of noise soon goes on from another spot, at no even time', async () => {
    let ctx;
    const at = [];
    class C extends Ctx { constructor() { super(); ctx = this; } createBufferSource() { const n = node(), go = n.start; n.start = (t, o) => { if (o !== undefined) at.push([t, o]); go(t); }; return n; } }
    const s = createSoundscape({ Ctx: C, random: dice(4) });
    s.setMusic(false);
    s.setScene({ windMs: 0.2, green: 0, urban: 0.5 });
    await s.start();
    const layers = at.length;
    at.length = 0;
    for (let t = 0.3; t < 60; t += 0.3) { ctx.currentTime = t; s.tick(); }
    assert.ok(layers >= 8 && at.length > 8 * layers && at.length < 25 * layers, `${layers} layers, ${at.length} turns`);
    assert.ok(new Set(at.map(([, o]) => o.toFixed(3))).size > 0.95 * at.length);
    s.dispose();
});

test('no leaf beats time: what the leaves and the lamp do has no even flutter', () => {
    const src = fs.readFileSync(new URL('../js/audio/soundscape.js', import.meta.url), 'utf8');
    for (const [, hz] of src.matchAll(/sway\([^,]+, ([\d.]+),/g)) assert.ok(Number(hz) < 0.5, `${hz} Hz`);
});

test('the mood is the moment: dusk yearns, fog is weird, a clear noon remembers; seldom the same twice', () => {
    const share = (scene, mood, last) => { const rnd = dice(3); let n = 0; for (let i = 0; i < 4000; i++) if (moodFor(scene, rnd, last) === mood) n++; return n / 4000; };
    const noon = { sunAltDeg: 50 }, dusk = { sunAltDeg: 1 }, fog = { sunAltDeg: -20, fog: 1 }, night = { sunAltDeg: -30 };
    assert.ok(share(noon, 'mellow') > 0.28 && share(noon, 'nostalgic') > 0.25 && share(noon, 'weird') < 0.12);
    assert.ok(share(fog, 'mellow') < 0.04 && share(night, 'mellow') < 0.5 * share(noon, 'mellow'), 'nothing is mellow in the fog');
    assert.ok(share(dusk, 'yearning') > share(noon, 'yearning') + 0.08);
    assert.ok(share(fog, 'weird') > 0.4 && share(night, 'empty') > share(noon, 'empty'));
    for (const m of Object.keys(MOODS)) assert.ok(share(night, m, m) < 0.6 * share(night, m) + 0.02, m);
    assert.ok(Object.keys(MOODS).includes(moodFor({}, dice(1))) && Object.keys(MOODS).includes(moodFor({ sunAltDeg: NaN, fog: 9 }, dice(2))));
});

test('from afar: minutes apart, never the same twice running, each where it can be', () => {
    const run = (scene, n = 3000) => { const rnd = dice(11), out = {}; let last = '', wait = 0, least = Infinity; for (let i = 0; i < n; i++) { const a = nextAfar(scene, rnd, last); assert.ok(AFAR.includes(a.kind) && a.kind !== last); out[a.kind] = (out[a.kind] ?? 0) + 1 / n; wait += a.wait / n; least = Math.min(least, a.wait); last = a.kind; } return { out, wait, least }; };
    const day = run({ sunAltDeg: 40, urban: 0.6, green: 0.5, windMs: 3 }), night = run({ sunAltDeg: -30, urban: 0.6, green: 0.5, windMs: 1, fog: 0.6 }), roof = run({ sunAltDeg: -30, urban: 1, eyeM: 200 }), wild = run({ sunAltDeg: 40, urban: 0, green: 1, windMs: 1 });
    assert.ok(day.wait > 200 && night.wait < day.wait && night.least > 55, `${day.wait} ${night.wait} ${night.least}`);
    assert.ok(night.out.iron > 2 * (day.out.iron ?? 0) && !night.out.rope && day.out.station > night.out.station);
    assert.ok(!roof.out.door && !roof.out.knock && !roof.out.swing && !wild.out.radio && !wild.out.station && !wild.out.door, 'no door on a mountain, no swing over the roofs');
});

/** An AudioContext that makes no sound: it knows what is connected to what. */
class Ctx {
    constructor() { this.sampleRate = 800; this.currentTime = 0; this.destination = node(); this.state = 'suspended'; }
    createBuffer(c, n) { const d = Array.from({ length: c }, () => new Float32Array(n)); return { duration: n / 800, getChannelData: (i) => d[i] }; }
    resume() { this.state = 'running'; return Promise.resolve(); }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
    close() { return Promise.resolve(); }
}
const param = () => ({ value: 0, setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setValueCurveAtTime() {} });
let sources = [];
const node = () => {
    const to = new Set(), n = { to, connect(t) { to.add(t); return t; }, disconnect() { to.clear(); }, start(t) { n.at = t; sources.push(n); }, stop() {} };
    for (const k of ['gain', 'frequency', 'Q', 'pan', 'playbackRate', 'threshold', 'ratio', 'attack', 'release', 'delayTime']) n[k] = param();
    return n;
};
for (const k of ['Gain', 'BiquadFilter', 'BufferSource', 'Oscillator', 'DynamicsCompressor', 'Convolver', 'StereoPanner', 'Delay']) Ctx.prototype[`create${k}`] = node;
const heard = (n, end, seen = new Set()) => n === end || (!seen.has(n) && !!seen.add(n) && [...n.to].some((m) => m && heard(m, end, seen)));

test('thunder on its way stays with the storm one has left: silent at the next place, where the next storm is heard', async () => {
    let ctx;
    const s = createSoundscape({ Ctx: class extends Ctx { constructor() { super(); ctx = this; } } }), wait = () => new Promise((r) => setTimeout(r, 1500));
    await s.start();
    const strike = () => { sources = []; s.thunder({ km: 6, bolt: true, seed: 3 }); return sources.filter((n) => n.at > 15); };
    const old = strike();
    assert.ok(old.length && old.every((n) => heard(n, ctx.destination)));
    s.stop();
    await wait();
    await s.start();
    assert.ok(old.every((n) => !heard(n, ctx.destination)), 'not at the next place');
    const next = strike();
    assert.ok(next.length && next.every((n) => heard(n, ctx.destination)), 'a new storm is');
    s.hushThunder();                                         // (another place, without leaving the sky view)
    await wait();
    assert.ok(next.every((n) => !heard(n, ctx.destination)) && strike().every((n) => heard(n, ctx.destination)));
    s.dispose();
});

test('switched off while it was still starting, it stays silent', async () => {
    const s = createSoundscape({ Ctx }), starting = s.start();
    s.stop();
    assert.equal(await starting, false);
    assert.equal(s.on, false);
    assert.equal(await s.start(), true);
    assert.equal(s.on, true);
    s.dispose();
});

test('a step: the air leans in, passes and lets go, a single note where one arrives, and nothing at all when the sound is off', async () => {
    let ctx;
    const s = createSoundscape({ Ctx: class extends Ctx { constructor() { super(); ctx = this; } } });
    sources = [];
    s.step('charge');
    assert.equal(sources.length, 0, 'not asked for');
    s.setMusic(false);
    await s.start();
    const of = (...phases) => { sources = []; for (const p of phases) s.step(p); return sources.length; };
    assert.equal(of('go', 'there'), 0, 'only what has begun');
    assert.equal(of('charge', 'go', 'there'), 1, 'one breath of air');
    assert.ok(sources.every((n) => heard(n, ctx.destination)));
    assert.equal(of('charge', 'off'), 1);
    s.setMusic(true);
    assert.equal(of('charge', 'off'), 1, 'called off: no note');
    assert.equal(of('charge', 'go', 'there'), 1 + 5, 'the five partials of one note');
    assert.ok(STEP_AIR.go[0] <= 0.3 && STEP_AIR.charge[0] < STEP_AIR.go[0] && !STEP_AIR.there[0] && !STEP_AIR.off[0]);
    s.dispose();
});

test('nothing with a tune sounds together: pieces, sounds from afar and the wind chime take turns for hours, whatever is switched and however the page stumbles', async (t) => {
    const CHIMES = [84, 86, 89, 91, 93].map((m) => 440 * 2 ** ((m - 69) / 12) * 1.003);
    let ctx, open = null, crowd = 0, rung = 0, pieces = 0, afars = 0;
    t.after(() => open?.dispose());
    for (const [seed, scene] of [[3, { sunAltDeg: 40, tempC: 29, windMs: 5, month: 6, green: 0.6, urban: 0.7 }], [4, { sunAltDeg: -30, tempC: 12, windMs: 2, fog: 1, urban: 1 }], [5, { sunAltDeg: 2, tempC: 27, windMs: 4, month: 6, green: 0.9, urban: 0.3 }]]) {
        const born = [], rnd = dice(seed), turns = dice(seed + 50);
        class C extends Ctx {
            constructor() { super(); ctx = this; }
            createOscillator() { const n = node(); let f = 0; n.frequency = { ...param(), setValueAtTime(v) { f ||= v; } }; n.start = (t) => born.push([t, f]); return n; }
        }
        const s = open = createSoundscape({ Ctx: C, random: rnd }), tunes = [], keep = (kind, [from, to]) => { const l = tunes.at(-1); if (to > 0 && !tunes.some((x) => x.kind === kind && x.from === from)) tunes.push({ kind, from, to }); return l; };
        s.setScene(scene);
        await s.start();
        for (let t = 0.3, on = true; t < 3 * 3600; t += turns() < 0.002 ? 1 + 3 * turns() : 0.3) {
            ctx.currentTime = t;
            const had = born.length;
            s.tick();
            crowd = Math.max(crowd, born.slice(had).filter(([at, f]) => at === t && !CHIMES.includes(f)).length);
            // (Off in the middle of a piece: it ends there.)
            if (turns() < 0.0015) { on = !on; const p = tunes.findLast((x) => x.kind === 'piece'); if (!on && p && p.to > t) p.to = t; s.setMusic(on); }
            // (Off and on again while something far off is heard.)
            if (on && s.tunes.afar[1] > t && turns() < 0.03) { s.setMusic(false); s.setMusic(true); }
            const now = s.tunes;
            if (now.piece && on) keep('piece', now.piece);
            keep('afar', now.afar);
        }
        tunes.sort((a, b) => a.from - b.from);
        for (let i = 1; i < tunes.length; i++) assert.ok(tunes[i].from >= tunes[i - 1].to + 2, `${tunes[i].kind} at ${tunes[i].from.toFixed(1)} over ${tunes[i - 1].kind} until ${tunes[i - 1].to.toFixed(1)}`);
        const chimes = born.filter(([, f]) => CHIMES.includes(f)).map(([t]) => t);
        for (const t of chimes) assert.ok(!tunes.some((x) => t > x.from && t < x.to), `a chime at ${t}`);
        rung += chimes.length; pieces += tunes.filter((x) => x.kind === 'piece').length; afars += tunes.filter((x) => x.kind === 'afar').length;
        s.dispose();
    }
    assert.ok(crowd <= 25, `notes missed in a stumble are left out, not struck together: ${crowd} strings at once`);
    assert.ok(rung > 100 && pieces > 60 && afars > 60, `${rung} chimes, ${pieces} pieces, ${afars} from afar`);
});

test('five minutes: a piece, silence, something far off while no music plays and the wind holds its breath, and nothing left over when the music is off', async () => {
    let ctx;
    const born = [];
    class C extends Ctx { constructor() { super(); ctx = this; } createOscillator() { const n = node(); n.start = (t) => born.push(t); return n; } }
    for (const music of [true, false]) {
        born.length = 0;
        const s = createSoundscape({ Ctx: C, random: dice(23) });
        s.setMusic(music);
        s.setScene({ sunAltDeg: -20, windMs: 0.2, green: 0, urban: 0, fog: 0.5 });
        await s.start();
        const fixed = born.length;
        for (let t = 0.3; t < 900; t += 0.3) { ctx.currentTime = t; s.tick(); }
        const at = born.slice(fixed).filter((t) => t !== undefined).sort((a, b) => a - b), busy = new Set(at.map((t) => Math.floor(t / 10)));
        assert.ok(at.length > (music ? 300 : 3), `${at.length} tones`);
        assert.ok(busy.size < (music ? 62 : 25), `silent most of the time: ${busy.size} of 90`);
        s.dispose();
    }
});

test('music and what comes from afar are recorded before they are needed, and then played from the recording: nothing is struck while one listens', async () => {
    const live = [], made = [];
    let ctx, now = 0;
    class C extends Ctx { constructor() { super(); ctx = this; } createOscillator() { const n = node(); n.start = (t) => live.push(t); return n; } }
    class Tape extends Ctx {
        constructor(channels, length, rate) { super(); Object.assign(this, { length, sampleRate: rate, tones: 0, at: now }); made.push(this); }
        createOscillator() { const n = node(); n.start = () => { this.tones++; }; return n; }
        startRendering() { return Promise.resolve({ duration: this.length / this.sampleRate, from: this }); }
    }
    const s = createSoundscape({ Ctx: C, Offline: Tape, random: dice(23) });
    s.setScene({ sunAltDeg: 20, windMs: 1, green: 0.3, urban: 0.5, tempC: 5 });
    await s.start();
    const fixed = live.length, rolls = [];
    sources = [];
    for (let t = 0.3; t < 1500; t += 0.3) {
        ctx.currentTime = now = t;
        s.tick();
        await s.ready();
        for (const n of sources) if (n.buffer?.from) rolls.push([t, n.at, n.buffer.from]);
        sources = [];
    }
    assert.equal(live.length, fixed, 'not one tone in the context that is heard');
    assert.ok(rolls.length >= 6 && made.length - rolls.length <= 2, `${rolls.length} played of ${made.length} recorded`);
    assert.ok(rolls.every(([t, at, tape]) => tape.tones > 0 && at >= t - 0.01 && t - tape.at < 200), 'each begins on time');
    assert.ok(rolls.filter(([t, , tape]) => t - tape.at > 5).length > rolls.length / 2, 'mostly well before');
    assert.ok(made.every((m) => m.length / m.sampleRate < 110), 'no recording is longer than a piece and its echo');
    s.dispose();
    // Where nothing can be recorded it is played as it comes.
    const plain = createSoundscape({ Ctx: C, Offline: class { constructor() { throw new Error('no'); } }, random: dice(23) });
    live.length = 0;
    await plain.start();
    for (let t = 0.3; t < 120; t += 0.3) { ctx.currentTime = t; plain.tick(); await null; }
    assert.ok(live.length > 60, `${live.length} tones`);
    plain.dispose();
});

test('a voice nobody hears is taken off the desk, and is back when it is wanted', async () => {
    let ctx;
    const s = createSoundscape({ Ctx: class extends Ctx { constructor() { super(); ctx = this; } }, random: dice(4) });
    sources = [];
    s.setScene({ sunAltDeg: 40, windMs: 3, green: 0.4, urban: 0.5, rainMmH: 0, water: 0, surf: 0 });
    await s.start();
    // (The endless noises: started once, and going on.)
    const heardNow = () => sources.filter((n) => n.buffer && heard(n, ctx.destination)).length, run = (from, to) => { for (let t = from; t < to; t += 0.3) { ctx.currentTime = t; s.tick(); } };
    const all = heardNow();
    run(0.3, 12);
    sources = [];
    run(12, 30);
    const dry = heardNow();
    s.setScene({ rainMmH: 6, water: 1, surf: 0.8 });
    sources = [];
    run(30, 48);
    const wet = heardNow();
    assert.ok(all >= 12, `${all} at first`);
    assert.ok(wet > 1.3 * dry, `${dry} noises of a dry day, ${wet} when it rains by the sea`);
    s.dispose();
});
