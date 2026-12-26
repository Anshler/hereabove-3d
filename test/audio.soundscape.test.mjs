// The place's sound (js/audio/soundscape.js): which voices belong to which moment, and music that keeps still.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSoundscape, mixFor, nextNote } from '../js/audio/soundscape.js';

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

test('switched off while it was still starting, it stays silent', async () => {
    const param = () => ({ value: 0, setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
    const node = () => ({ connect(t) { return t; }, disconnect() {}, start() {}, stop() {}, gain: param(), frequency: param(), Q: param(), pan: param(), playbackRate: param(), threshold: param(), ratio: param(), attack: param(), release: param() });
    class Ctx {
        constructor() { this.sampleRate = 800; this.currentTime = 0; this.destination = node(); this.state = 'suspended'; }
        createBuffer(c, n) { const d = Array.from({ length: c }, () => new Float32Array(n)); return { duration: n / 800, getChannelData: (i) => d[i] }; }
        resume() { this.state = 'running'; return Promise.resolve(); }
        suspend() { this.state = 'suspended'; return Promise.resolve(); }
        close() { return Promise.resolve(); }
    }
    for (const k of ['Gain', 'BiquadFilter', 'BufferSource', 'Oscillator', 'DynamicsCompressor', 'Convolver', 'StereoPanner']) Ctx.prototype[`create${k}`] = node;
    const s = createSoundscape({ Ctx }), starting = s.start();
    s.stop();
    assert.equal(await starting, false);
    assert.equal(s.on, false);
    assert.equal(await s.start(), true);
    assert.equal(s.on, true);
    s.dispose();
});
