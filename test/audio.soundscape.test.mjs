// The place's sound (js/audio/soundscape.js): which voices belong to which moment, and music that keeps still.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSoundscape, mixFor, nextNote, thunderOf, STEP_AIR } from '../js/audio/soundscape.js';

const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m}: ${a} against ${b}`);

test('the voices follow the real moment', () => {
    const noon = mixFor({ sunAltDeg: 50, tempC: 20, green: 0.6, month: 5 }), dawn = mixFor({ sunAltDeg: 2, tempC: 12, green: 0.6, month: 4 });
    const night = mixFor({ sunAltDeg: -30, tempC: 22, green: 0.6, month: 6 }), winter = mixFor({ sunAltDeg: -30, tempC: -4, snow: 1, green: 0.6, month: 0 });
    const storm = mixFor({ sunAltDeg: 20, tempC: 22, rainMmH: 8, windMs: 12, month: 6 });
    assert.equal(noon.rain, 0);
    assert.equal(noon.crickets, 0);
    assert.ok(dawn.birds > 1.5 * noon.birds, 'the dawn chorus');
    assert.ok(night.crickets > 0.5 && night.birds < 0.01 && night.cicadas === 0);
    assert.ok(winter.crickets === 0 && winter.birds === 0 && winter.muffle < 0.3 && winter.city < night.city, 'snow is quiet');
    assert.ok(storm.rain > 0.5 && storm.drops > 0.5 && storm.birds < 0.01 && storm.wind > noon.wind);
    for (const m of [noon, dawn, night, winter, storm, mixFor(), mixFor({ windMs: 60, rainMmH: 90, urban: 5, eyeM: 1e4, tempC: NaN })]) {
        for (const [k, v] of Object.entries(m)) assert.ok(v >= 0 && v <= 1.36, `${k} ${v}`);
    }
});

test('rising leaves the street behind and meets the wind', () => {
    const street = mixFor({ eyeM: 1.7, sunAltDeg: -20, tempC: 24, green: 1 }), roof = mixFor({ eyeM: 120, sunAltDeg: -20, tempC: 24, green: 1 });
    assert.ok(roof.wind > street.wind + 0.2);
    near(roof.crickets / street.crickets, 0.15, 0.02, 'crickets stay below');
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

test('the music is slow, stays in its key and leaves long silences', () => {
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (const [alt, scale, root] of [[30, [0, 2, 4, 7, 9], 53], [0, [0, 2, 4, 7, 11], 53], [-30, [0, 3, 5, 7, 10], 50]]) {
        const st = { step: 5, left: 0, bar: -1 };
        let time = 0, breaths = 0, last = null;
        const N = 400;
        for (let i = 0; i < N; i++) {
            const n = nextNote(st, alt, rnd);
            assert.ok(scale.includes(((n.midi - root) % 12 + 12) % 12), `${n.midi} is outside the key`);
            assert.ok(n.midi >= 60 && n.midi <= 92);
            if (last !== null) assert.ok(Math.abs(n.midi - last) <= 9, 'small steps');
            last = n.midi;
            time += n.wait;
            if (n.wait > 4) breaths++;
        }
        assert.ok(time / N > 2, 'fewer than one note in two seconds');
        assert.ok(breaths > N / 8, 'a breath after every phrase');
    }
});

/** An AudioContext that makes no sound: it knows what is connected to what. */
class Ctx {
    constructor() { this.sampleRate = 800; this.currentTime = 0; this.destination = node(); this.state = 'suspended'; }
    createBuffer(c, n) { const d = Array.from({ length: c }, () => new Float32Array(n)); return { duration: n / 800, getChannelData: (i) => d[i] }; }
    resume() { this.state = 'running'; return Promise.resolve(); }
    suspend() { this.state = 'suspended'; return Promise.resolve(); }
    close() { return Promise.resolve(); }
}
const param = () => ({ value: 0, setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
let sources = [];
const node = () => {
    const to = new Set(), n = { to, connect(t) { to.add(t); return t; }, disconnect() { to.clear(); }, start(t) { n.at = t; sources.push(n); }, stop() {} };
    for (const k of ['gain', 'frequency', 'Q', 'pan', 'playbackRate', 'threshold', 'ratio', 'attack', 'release']) n[k] = param();
    return n;
};
for (const k of ['Gain', 'BiquadFilter', 'BufferSource', 'Oscillator', 'DynamicsCompressor', 'Convolver', 'StereoPanner']) Ctx.prototype[`create${k}`] = node;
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
