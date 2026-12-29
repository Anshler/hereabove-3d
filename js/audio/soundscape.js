/**
 * The sound of an empty world, in the sky view. Nothing in it lives: no bird, no insect, no car. There is wind that comes in gusts and grows as you
 * rise, leaves, a dry one scraping over the pavement, rain as hard as it really falls, water, the hollow air between the houses and the hum of a street
 * lamp. Every few minutes something far off (audio/afar.js), and just before it the wind holds its breath. If wanted, music in pieces with long
 * silences between them (audio/music.js). Everything is made in code with Web Audio, nothing is downloaded, and it follows the same real weather, hour
 * and season as the picture. Decoration, like the lit windows: no recording of the place.
 *
 * Browsers let a page make sound only after a click, so start() belongs in one.
 *
 *   const s = createSoundscape();
 *   await s.start(); s.setScene(scene); s.setMusic(true); s.stop();
 *
 * scene (all optional): sunAltDeg, windMs, rainMmH, snow 0…1, tempC, eyeM, urban 0…1, green 0…1, water 0…1, surf 0…1, waveS (seconds from wave to wave),
 * fog 0…1,
 * month 0…11 (northern; the caller turns it round for the south).
 *
 *   s.thunder({km, bolt, seed});      a flash of lightning (core/storm.js): its thunder comes when the sound has gone the way
 *   s.step(phase);                    somebody goes to another spot (app/step.js): 'charge', 'go', then 'there' or 'off'
 *
 * mixFor() and thunderOf() are pure and tested; the rest only turns their numbers into sound.
 * @module audio/soundscape
 */
import { MOODS, compose, moodFor } from './music.js';
import { nextAfar, play } from './afar.js';
import { createGusts, gustiness } from '../core/gusts.js';

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const num = (x, d) => (Number.isFinite(x) ? x : d);

/**
 * How loud each voice is (0…1) for a scene.
 * @returns {{wind:number, gust:number, leaves:number, scuttle:number, rain:number, drops:number, hollow:number, hum:number, water:number, surf:number,
 *   chime:number, muffle:number}} muffle: 1 = as open as it gets, 0 = under snow
 */
export function mixFor(s = {}) {
    const alt = num(s.sunAltDeg, 30), wind = num(s.windMs, 2), rain = num(s.rainMmH, 0), t = num(s.tempC, 15), up = num(s.eyeM, 1.7);
    const urban = clamp(num(s.urban, 0.5)), green = clamp(num(s.green, 0.3)), water = clamp(num(s.water, 0)), snow = clamp(num(s.snow, 0)), fog = clamp(num(s.fog, 0));
    const month = num(s.month, 5), night = 1 - smooth(-9, -2, alt), high = smooth(5, 110, up);
    const dry = 1 - smooth(0.1, 1.5, rain), low = 1 - 0.85 * high, summer = clamp(1 - Math.abs(month - 6.5) / 2.6);
    const lush = 0.3 + 0.7 * smooth(5.6, 2.6, Math.abs(month - 6.5)), fallen = clamp(1 - Math.abs(month - 10) / 3.2);
    return {
        // (A calm is nearly silent: only so can one hear how empty it is.)
        wind: clamp(0.035 + 0.030 * wind + 0.0034 * wind * wind + 0.22 * high),
        gust: gustiness(wind),
        leaves: clamp(0.15 + green) * lush * smooth(0.4, 6, wind) * low * (1 - 0.8 * snow),
        scuttle: clamp(0.35 + 0.65 * green) * (0.25 + 0.75 * fallen) * smooth(1.8, 7, wind) * dry * low * (1 - snow),
        rain: rain > 0.02 ? clamp(0.16 + 0.34 * Math.sqrt(rain / 4)) : 0,
        drops: rain > 0.02 ? clamp(0.2 + 0.5 * Math.sqrt(rain / 4)) * low : 0,
        hollow: (0.25 + 0.55 * urban + 0.35 * night * urban + 0.3 * fog) * (1 - 0.35 * snow) * (1 - 0.5 * high),
        hum: urban * night * (1 - high) * (1 - 0.6 * smooth(0.5, 3, rain)),
        water: water * low * 0.7 * (1 - clamp(2 * num(s.surf, 0))),
        surf: clamp(num(s.surf, 0)) * (1 - 0.6 * high),
        chime: summer * smooth(18, 26, t) * smooth(1.5, 5, wind) * dry * low * 0.45,
        muffle: 1 - 0.75 * snow,
    };
}

/**
 * The thunder of a flash: a long channel heard piece by piece, the near end first. Near by a crack and then a roll, far off nothing
 * but a long low murmur, for the air swallows the high tones on the way.
 * @param {{km:number, bolt:boolean, seed:number}} f
 * @returns {{after:number, length:number, level:number, cut:number, crack:number, rolls:{t:number, v:number}[]}} after: seconds until it is
 *   here; level: 0…1; cut: no tone above it (Hz); crack: how much of one, 0…1; rolls: when it swells and how much
 */
export function thunderOf({ km, bolt, seed }) {
    let s = seed % 2147483646 + 1;
    const r = () => { s = s * 16807 % 2147483647; return s / 2147483647; };
    r();
    const near = 1 - smooth(1, 4.5, km), length = 4 + 0.9 * km + 3 * r(), rolls = [];
    for (let t = 0, i = 0; t < length * 0.8; t += 0.28 + (0.5 + 0.13 * km) * r(), i++) rolls.push({ t, v: (i ? 0.30 + 0.70 * r() : 0.55 + 0.45 * near) * Math.exp(-1.3 * t / length) * (i || near > 0.3 ? 1 : 0.5) });
    return { after: km / 0.34, length, level: (bolt ? 0.56 : 0.50) / (1 + (km / 11) ** 1.6), cut: 170 + 2400 * Math.exp(-km / 1.35), crack: near * (bolt ? 1 : 0.35), rolls };
}

/** A step, by phase: how loud the passing air gets, the middle of its band (Hz) and in what time (s). Under the wind of a fresh day one hardly hears it. */
export const STEP_AIR = Object.freeze({ charge: [0.12, 480, 0.8], go: [0.30, 780, 0.16], there: [0, 300, 0.45], off: [0, 300, 0.25] });
/** The steps of the key on which one arrives, one after the other, and the key while no music plays. */
const STEP_NOTES = [2, 0, 3, 4], STEP_KEY = { key: 50, scale: [0, 2, 7, 9, 11] };

const hz = (m) => 440 * 2 ** ((m - 69) / 12);
/** Music and what is heard from afar are recorded before they are needed (print): so many seconds before, at this rate. */
const EARLY = 25, PRINT_HZ = 32000;
/** What the clockwork of the rest looks ahead (s): a page that is busy for a second is not heard. */
const AHEAD = 1.6;

/** A quiet valley's echo: noise dying away, darker as it goes. */
function hallOf(ctx, seconds, random) {
    const n = Math.floor(ctx.sampleRate * seconds), buf = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
        const d = buf.getChannelData(c);
        let y = 0;
        for (let i = 0; i < n; i++) {
            const t = i / n, k = 0.55 * (1 - t) + 0.04;
            y += k * ((random() * 2 - 1) - y);
            d[i] = y * (1 - t) ** 2.6 * Math.min(1, i / (0.012 * ctx.sampleRate));
        }
    }
    return buf;
}
/** The same place's echo for what nobody knows beforehand (drops, a leaf, thunder): four delays that feed themselves, darker each time round. It costs a twentieth of the other. */
function yardOf({ ctx, gain, filter, pan }, to) {
    const into = ctx.createGain();
    for (const [s, side] of [[0.067, -0.7], [0.089, 0.6], [0.113, -0.3], [0.139, 0.8]]) {
        const d = ctx.createDelay(0.2), low = filter('lowpass', 2400, 0.2, d);
        d.delayTime.value = s;
        d.connect(gain(0.74, low));
        d.connect(pan(side, gain(0.30, to)));
        into.connect(low);
    }
    return into;
}

/**
 * The instruments, for a context: the one that is heard, or one that only records (print). `desk`: where they play to (`music`, `out`), the
 * tape they are played from, if there is one, and the noises (`pink`, `brown`, `white`).
 */
function kitOf(ctx, desk, random) {
    const gain = (v, to = desk.out) => { const g = ctx.createGain(); g.gain.value = v; g.connect(to); return g; };
    const filter = (type, freq, q, to) => { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; f.connect(to); return f; };
    const pan = (x, to) => { if (!ctx.createStereoPanner) return to; const p = ctx.createStereoPanner(); p.pan.value = x; p.connect(to); return p; };
    /** One tone with an envelope; it cleans up after itself. */
    function tone(to, t, freq, dur, vel, { type = 'sine', attack = 0.005, bend = null, wow = false, back = 0 } = {}) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = type;
        o.frequency.setValueAtTime(freq, t);
        if (bend) for (const [dt, f] of bend) o.frequency.linearRampToValueAtTime(f, t + dt);
        if (wow && o.detune) desk.tape?.connect(o.detune);
        // (`back`: it runs toward its own beginning, so many seconds, and is cut off there.)
        if (back) { g.gain.setValueAtTime(0.0002, t); g.gain.exponentialRampToValueAtTime(vel, t + back); g.gain.linearRampToValueAtTime(0, t + back + 0.05); dur = back + 0.1; } else {
            g.gain.setValueAtTime(0, t);
            g.gain.linearRampToValueAtTime(vel, t + attack);
            g.gain.exponentialRampToValueAtTime(0.0002, t + dur);
        }
        o.connect(g); g.connect(to);
        o.start(t); o.stop(t + dur + 0.05);
        o.onended = () => g.disconnect();
    }
    /** A soft felt piano: a few partials, the high ones dying first, a hint of the hammer. `back`: see tone(). */
    function piano(midi, vel, t, side, { back = 0, to = desk.music, cents = 0 } = {}) {
        const f = hz(midi + cents / 100), p = pan(side, to), long = 5.5 - (midi - 40) * 0.045;
        [[1, 1], [2, 0.32], [3, 0.12], [4.01, 0.05], [5.02, 0.02]].forEach(([k, a]) => tone(p, t, f * k * (1 + (random() - 0.5) * 0.0008), Math.max(0.7, long / (0.7 + 0.45 * k)), vel * a * 0.5, { attack: 0.012, wow: true, back }));
    }
    /** One note of a piece. */
    function note({ midi, vel, voice, dur, side, cents }, t) {
        if (voice === 'piano') piano(midi, vel * 0.62, t, side, { cents });
        else if (voice === 'back') piano(midi, vel * 0.55, Math.max(ctx.currentTime, t - 1.6), side, { back: 1.6, cents });
        else if (voice === 'box') { const p = pan(side, desk.music), f = hz(midi + 12 + cents / 100); for (const [k, a, d] of [[1, 1, 2.6], [3.01, 0.22, 0.9], [5.43, 0.10, 0.4]]) tone(p, t, f * k, d, vel * 0.17 * a, { attack: 0.003, wow: true }); } else {
            // A held chord, breathed rather than struck.
            const g = gain(0, pan(side * 0.5, desk.music)), low = filter('lowpass', 520, 0.4, g), f = hz(midi + 12);
            g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vel * 0.16, t + dur * 0.45); g.gain.linearRampToValueAtTime(0, t + dur * 1.25);
            for (const d of [-4, 4]) { const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(f * 2 ** (d / 1200), t); if (o.detune) desk.tape?.connect(o.detune); o.connect(low); o.start(t); o.stop(t + dur * 1.3); o.onended = () => g.disconnect(); }
        }
    }

    /** Noise from one of the loops through a filter into `to`, from t on for `dur` seconds; returns the filter. */
    function burst(buf, type, freq, q, to, t, dur) {
        const n = ctx.createBufferSource(), f = filter(type, freq, q, to);
        n.buffer = buf; n.loop = true;
        n.connect(f);
        n.start(t, random() * 4); n.stop(t + dur);
        n.onended = () => { f.disconnect(); to.disconnect(); };
        return f;
    }
    return { ctx, desk, gain, filter, pan, tone, piano, note, burst };
}

/** @param {{Ctx?:any, Offline?:any, random?:() => number, gusts?:any, clock?:() => number}} [deps] gusts, clock: the wind the eye sees too (core/gusts.js), and the time it goes by (s); without them one of its own */
export function createSoundscape({ Ctx = globalThis.AudioContext ?? globalThis.webkitAudioContext, Offline = globalThis.OfflineAudioContext, random = Math.random, gusts = createGusts({ random }), clock: time = null } = {}) {
    const clock = time ?? (() => ctx?.currentTime ?? 0);
    /** The last gust that was heard. */
    let felt = 0;
    let ctx = null, desk = null, out = null, wet = null, voices = null, hall = null, scene = {}, mix = mixFor(), on = false, music = true, volume = 0.7, timer = 0, built = null, asked = 0;
    const due = { drop: 0, chime: 0, wave: 0, scuttle: 0 };
    /**
     * The piece that plays or played last, when it began, how many of its notes are out (where they are played one by one), its recording; the next one, and when it begins; what comes from afar, and when.
     * `soon` and `afar` have a `tape`: undefined until it is recorded, null where nothing can be.
     */
    let piece = null, began = 0, out1 = 0, reel = null, soon = null, nextPiece = 0, afar = null, afarAt = 0, afarFrom = 0, afarEnd = 0, wish = '';
    /** The instruments of the context that is heard. */
    let gain, filter, pan, tone, piano, note, burst;

    /** Two-channel noise, white, pink or brown, that loops without a click. */
    function noise(kind, seconds) {
        const n = Math.floor(ctx.sampleRate * seconds), buf = ctx.createBuffer(2, n, ctx.sampleRate), fade = Math.floor(ctx.sampleRate * 0.25);
        for (let c = 0; c < 2; c++) {
            const d = new Float32Array(n + fade), b = [0, 0, 0, 0, 0, 0, 0];
            let last = 0;
            for (let i = 0; i < n + fade; i++) {
                const w = random() * 2 - 1;
                if (kind === 'white') d[i] = w * 0.5;
                else if (kind === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.2; } else {
                    b[0] = 0.99886 * b[0] + w * 0.0555179; b[1] = 0.99332 * b[1] + w * 0.0750759; b[2] = 0.96900 * b[2] + w * 0.1538520;
                    b[3] = 0.86650 * b[3] + w * 0.3104856; b[4] = 0.55000 * b[4] + w * 0.5329522; b[5] = -0.7616 * b[5] - w * 0.0168980;
                    d[i] = (b[0] + b[1] + b[2] + b[3] + b[4] + b[5] + b[6] + w * 0.5362) * 0.11;
                    b[6] = w * 0.115926;
                }
            }
            const o = buf.getChannelData(c);
            for (let i = 0; i < n; i++) o[i] = d[i];
            for (let i = 0; i < fade; i++) { const k = i / fade; o[i] = d[i] * Math.sqrt(k) + d[n + i] * Math.sqrt(1 - k); }
        }
        return buf;
    }

    /**
     * Endless noise into `to`. A few seconds of it over and over are heard as a rhythm, something that is being shaken; so before long it glides over to another spot of the
     * buffer, chosen by chance, and never comes back in time (flow, from tick).
     */
    const streams = [], FADE = 1.6, IN = Float32Array.from({ length: 24 }, (_, i) => Math.sin(i / 23 * Math.PI / 2)), OUT = IN.slice().reverse();
    function stream(buf, to, rate = 1) { const s = { buf, to, rate, g: null, src: null, next: 0 }; streams.push(s); turn(s, ctx.currentTime, true); }
    function turn(s, t, first = false) {
        const src = ctx.createBufferSource(), g = ctx.createGain(), old = s.src, was = s.g;
        src.buffer = s.buf; src.loop = true; src.playbackRate.value = s.rate;
        if (first) g.gain.value = 1; else { g.gain.setValueAtTime(0, t); g.gain.setValueCurveAtTime(IN, t, FADE); }
        src.connect(g); g.connect(s.to);
        src.start(t, random() * s.buf.duration);
        if (old) { was.gain.setValueCurveAtTime(OUT, t, FADE); old.onended = () => was.disconnect(); old.stop(t + FADE + 0.05); }
        s.src = src; s.g = g; s.next = t + FADE + 1.2 + 3.6 * random();
    }
    const flow = (now, until) => { for (const s of streams) if (s.next < until) turn(s, Math.max(now + 0.02, s.next)); };
    /** A slow wander on a parameter, so nothing ever sounds like a loop. */
    function sway(param, hz, depth) { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = hz; g.gain.value = depth; o.connect(g); g.connect(param); o.start(); }

    /** In steps with the page breathing in between: making the noise takes a third of a second in all. */
    async function build() {
        const breathe = () => new Promise((r) => setTimeout(r, 0));
        const press = ctx.createDynamicsCompressor();
        press.threshold.value = -16; press.ratio.value = 3; press.attack.value = 0.02; press.release.value = 0.4;
        // (Nothing goes over the top, whatever comes together: a storm, a chord, a crack of thunder.)
        const roof = ctx.createDynamicsCompressor();
        roof.threshold.value = -5; roof.ratio.value = 20; roof.attack.value = 0.002; roof.release.value = 0.2;
        press.connect(roof); roof.connect(ctx.destination);
        const master = ctx.createGain();
        master.gain.value = 0;
        master.connect(press);
        out = master;
        desk = { out, music: null, tape: null, pink: null, brown: null, white: null };
        const kit = kitOf(ctx, desk, random);
        ({ gain, filter, pan, tone, piano, note, burst } = kit);
        wet = yardOf(kit, out);
        const pink = noise('pink', 5);
        await breathe();
        const brown = noise('brown', 6);
        await breathe();
        const white = noise('white', 4);
        await breathe();
        Object.assign(desk, { pink, brown, white });
        /** A voice of the mix; it can be taken off the desk (rest). */
        const voice = (...homes) => { const g = gain(0, homes[0]); homes.slice(1).forEach((h) => g.connect(h)); g.homes = homes; return g; };
        /** (Filters that wander do so in steps: worked out for every sample, they were half of what the sound cost.) */
        const slow = (f) => { try { f.frequency.automationRate = 'k-rate'; } catch { /* an old browser takes its time */ } return f; };
        const v = voices = {};
        // All that the air moves breathes with it: gusts swell it, and before a sound from afar it stands still (hold).
        v.air = gain(1);
        // Wind: two bands of it, breathing out of step, one of them a whistle that comes and goes; and now and then a thin tone, where it finds a gap.
        v.wind = voice(v.air);
        const w1 = slow(filter('bandpass', 340, 0.6, v.wind)), w2g = gain(0.4, v.wind), w2 = slow(filter('bandpass', 900, 2.2, w2g)), w3g = gain(0.10, v.wind), w3 = slow(filter('bandpass', 640, 16, w3g));
        sway(w1.frequency, 0.071, 140); sway(w1.frequency, 0.023, 90); sway(w2.frequency, 0.053, 330); sway(w2g.gain, 0.037, 0.3); sway(w3.frequency, 0.029, 170); sway(w3g.gain, 0.017, 0.10);
        stream(pink, w1); stream(pink, w2, 0.83); stream(pink, w3, 0.9);
        v.gust = voice(v.air);
        const g1 = filter('lowpass', 420, 0.4, v.gust);
        stream(brown, g1);
        // Leaves: silent, but for a gust now and then that goes through them (tick). (No flutter: whatever beats evenly sounds like a shaker, and wears one out.)
        v.leaves = voice(out);
        v.crowns = gain(0, v.leaves);
        stream(white, filter('bandpass', 2300, 0.5, gain(0.7, v.crowns))); stream(white, filter('bandpass', 4300, 0.6, gain(0.28, v.crowns)), 0.77);
        // Rain: a soft body and a bright hiss.
        v.rain = voice(out);
        stream(pink, filter('lowpass', 1500, 0.3, gain(0.7, v.rain)), 1.1);
        stream(white, filter('highpass', 2600, 0.4, gain(0.16, v.rain)));
        // The air between the houses: its lowest breath, and a tone in it that never quite settles.
        v.hollow = voice(out);
        const c1 = slow(filter('lowpass', 150, 0.5, v.hollow)), c2 = slow(filter('bandpass', 98, 14, gain(0.9, v.hollow)));
        sway(c1.frequency, 0.031, 40); sway(c2.frequency, 0.013, 9);
        stream(brown, c1, 0.7); stream(brown, c2, 0.6);
        // A street lamp.
        v.hum = voice(out);
        const flicker = gain(0.8, v.hum);
        sway(flicker.gain, 0.19, 0.15);
        for (const [f, a] of [[100, 1], [200, 0.45], [300, 0.22], [400, 0.10]]) { const o = ctx.createOscillator(); o.frequency.value = f; o.connect(gain(a, flicker)); o.start(); }
        v.water = voice(out);
        const l1 = slow(filter('bandpass', 620, 0.9, v.water));
        sway(l1.frequency, 0.21, 210); sway(l1.frequency, 0.13, 140);
        stream(pink, l1, 0.9);
        // Surf: a far, even roar, and over it every wave by itself (tick).
        v.surf = voice(out);
        stream(brown, filter('lowpass', 380, 0.3, gain(0.2, v.surf)), 0.8);
        v.drops = voice(out, wet);
        v.scuttle = voice(out, wet);
        v.chime = voice(out, wet);
        // Recordings have their echo in them; a note that is played here and now gets the small one.
        v.music = gain(0);
        desk.music = gain(1, v.music);
        desk.music.connect(gain(0.62, wet));
        // From afar: hardly itself, nearly all echo, and no high tone.
        v.afar = filter('lowpass', 2600, 0.3, gain(0.16)); v.afar.connect(gain(1.15, wet));
        v.thunder = storm();
        v.pink = pink; v.brown = brown; v.white = white;
    }

    const LEVEL = { wind: 0.95, gust: 0.24, leaves: 0.15, scuttle: 0.26, rain: 1.0, hollow: 0.085, hum: 0.007, water: 0.42, surf: 0.62, drops: 0.14, chime: 0.12 };
    function settle(seconds = 2.5) {
        if (!voices) return;
        mix = mixFor(scene);
        const t = ctx.currentTime;
        rest(t);
        for (const k of Object.keys(LEVEL)) voices[k].gain.setTargetAtTime(mix[k] * LEVEL[k] * (0.35 + 0.65 * mix.muffle), t, seconds / 3);
        voices.music.gain.setTargetAtTime(music ? 0.62 : 0, t, 0.8);
    }

    /** A voice that has been silent for some seconds is taken off the desk, and what does not reach the desk is not worked out: most of them, most of the time. */
    function rest(now) {
        for (const k of Object.keys(LEVEL)) {
            const v = voices[k];
            if (mix[k] > 0.002) { v.still = 0; if (v.off) { v.off = false; v.homes.forEach((h) => v.connect(h)); } } else if (!v.off) {
                v.still ||= now;
                if (now > v.still + 9) { v.off = true; v.disconnect(); }
            }
        }
    }

    /**
     * Records what `paint(kit, wet)` plays, with the echo of a whole valley, on a thread nobody waits for. What is heard then costs next to nothing, and no busy moment of the page or
     * the machine makes it stumble: played note by note while one looked about, the music took half a processor core, and stuttered.
     * @param {number} seconds @param {number} wow how unevenly the tape runs @param {(kit:any, wet:any) => void} paint @returns {Promise<AudioBuffer>}
     */
    function print(seconds, wow, paint) {
        const to = new Offline(2, Math.ceil(PRINT_HZ * seconds), PRINT_HZ), end = to.destination, plate = { ...desk, out: end, music: null, tape: null }, kit = kitOf(to, plate, random), echo = to.createConvolver(), into = kit.gain(0.9, echo);
        echo.buffer = hall ??= hallOf(to, 5.5, random);
        echo.connect(end);
        plate.music = kit.gain(1, end);
        plate.music.connect(into);
        // The tape the music seems to be played from: it does not run quite evenly.
        if (wow) { plate.tape = kit.gain(wow * 0.6, kit.gain(0, end)); for (const f of [0.37, 0.113]) { const o = to.createOscillator(); o.frequency.value = f; o.connect(plate.tape); o.start(); } }
        paint(kit, into);
        return to.startRendering();
    }
    /** Has `job` recorded: it gets its `tape`, and `done`, which resolves then. */
    function record(job, seconds, wow, paint) {
        job.tape = undefined;
        try {
            job.done = Offline ? print(seconds, wow, paint).then((t) => { job.tape = t ?? null; }, () => { job.tape = null; }) : null;
        } catch { job.done = null; }
        if (!job.done) { job.done = Promise.resolve(); job.tape = null; }
        return job;
    }
    /** Plays a recording from t on. */
    function roll(tape, to, t) { const s = ctx.createBufferSource(); s.buffer = tape; s.connect(to); s.start(t); s.onended = () => s.disconnect(); return s; }

    /** Where a storm's thunder goes. */
    function storm() { const v = gain(0.9), echo = gain(0.5, wet); v.connect(echo); v.off = () => { v.disconnect(); echo.disconnect(); }; return v; }
    /** What is still to come of the flashes seen so far, up to half a minute late, belongs to the storm one has left. */
    function hushThunder() {
        if (!voices?.thunder) return;
        const old = voices.thunder;
        old.gain.setTargetAtTime(0, ctx.currentTime, 0.3);
        setTimeout(old.off, 1400);
        voices.thunder = storm();
    }
    function thunder(flash) {
        if (!on || !voices) return;
        const T = thunderOf(flash), t0 = ctx.currentTime + T.after, k = T.level * (0.4 + 0.6 * mix.muffle), side = (random() - 0.5) * 0.9;
        // The roll: the lowest noise, swelling with every stretch of the channel that is heard, darker as it goes.
        const roll = gain(0, pan(side, voices.thunder)), g = roll.gain, low = burst(voices.brown, 'lowpass', T.cut, 0.4, roll, t0, T.length + 2.5);
        g.setValueAtTime(0, t0);
        for (const { t, v } of T.rolls) { g.setTargetAtTime(2.3 * k * v, t0 + t, T.crack > 0.3 ? 0.035 : 0.16); g.setTargetAtTime(1.0 * k * v, t0 + t + 0.14 + 0.2 * v, 0.55); }
        g.setTargetAtTime(0, t0 + T.length * 0.85, T.length * 0.12);
        low.frequency.setValueAtTime(T.cut, t0);
        low.frequency.setTargetAtTime(Math.min(T.cut, 150), t0 + 0.3, T.length * 0.16);
        // The crack: the nearest of it, torn into a handful of claps.
        if (T.crack < 0.05) return;
        for (let i = 0, t = t0; i < 5; i++, t += 0.02 + random() * 0.09) {
            const c = gain(0, pan(side, voices.thunder));
            c.gain.setValueAtTime(0, t);
            c.gain.linearRampToValueAtTime(0.62 * k * T.crack * (i ? 0.3 + 0.6 * random() : 1), t + 0.004);
            c.gain.exponentialRampToValueAtTime(0.0002, t + 0.12 + 0.25 * random());
            burst(voices.pink, 'highpass', 500 + 900 * random(), 0.3, c, t, 0.5);
        }
    }

    let air = null, arrivals = 0;
    /** A step: the air leans in while the light runs, passes on the way and lets go; and where one arrives, if the music is wanted, one soft note in the key of the last piece. */
    function step(phase) {
        const want = STEP_AIR[phase];
        if (!on || !voices || !want || (!air && phase !== 'charge')) return;
        const [v, f, s] = want, t = ctx.currentTime;
        if (!air) { const g = gain(0); air = { g: g.gain, f: burst(voices.pink, 'bandpass', 300, 0.7, g, t, 12).frequency }; }      // (it cleans up after itself)
        air.g.setTargetAtTime(v * (0.4 + 0.6 * mix.muffle), t, s);
        air.f.setTargetAtTime(f, t, s);
        if (phase === 'go') air.g.setTargetAtTime(0.04, t + 0.75, 0.3);
        if (v) return;
        air = null;
        if (phase !== 'there' || !music) return;
        const { key, scale } = piece ?? STEP_KEY;
        piano(key + 24 + scale[STEP_NOTES[arrivals++ % 4] % scale.length], 0.12, t + 0.05, 0);
    }

    /** The wind stands still for `s` seconds from t on, and comes back. */
    function hold(t, s) {
        const g = voices.air.gain;
        g.setTargetAtTime(0.22, t, 0.9);
        g.setTargetAtTime(1, t + s, 1.8);
        gusts.hold(t + clock() - ctx.currentTime, s);
    }
    /** Is there a tune in the air at t, or about to be: a piece, or something far off? (Nothing else that has a pitch sounds with it.) */
    const tuneAt = (t) => t < afarEnd || (!!afar && t > afarAt - 1) || (music && ((!!piece && t > began - 1 && t < began + piece.length) || (nextPiece > 0 && t > nextPiece - 3)));
    /** Pieces of music and sounds from afar, one after the other: what is far off is heard in the silence after the music. */
    function wander(now, until) {
        const night = num(scene.sunAltDeg, 20) < -4;
        if (!nextPiece) nextPiece = Math.max(now, afarEnd) + 7 + 9 * random();
        if (!afar) { afar = nextAfar(scene, random); afarAt = now + 40 + 0.5 * afar.wait; }
        if (music && !soon && now > nextPiece - EARLY) {
            const next = compose(wish || moodFor(scene, random, piece?.mood), random);
            wish = '';
            soon = record({ piece: next }, next.length + 2, next.wow, (kit) => { for (const n of next.notes) kit.note(n, 0.2 + n.t); });
        }
        if (!afar.done && now > afarAt - EARLY) record(afar, 18, 0, (kit, echo) => { const v = kit.filter('lowpass', 2600, 0.3, kit.gain(0.16)); v.connect(kit.gain(1.15, echo)); afar.long = distant(kit, v, 0.1); });
        if (music && soon?.tape !== undefined && now >= nextPiece && afarAt - now > 3) {
            piece = soon.piece;
            began = now + 0.3; out1 = 0;
            nextPiece = began + piece.length + piece.after * (night ? 1.25 : 1);
            afarAt = Math.max(afarAt, began + piece.length + 9 + 14 * random());
            if (soon.tape) { reel = roll(soon.tape, voices.music, began - 0.2); out1 = piece.notes.length; }
            soon = null;
        }
        // Without a recording it is played note by note. (A page that stood still for a moment has missed its notes: they are left out, not struck all at once.)
        if (piece && music) for (; out1 < piece.notes.length && began + piece.notes[out1].t < until; out1++) { const at = began + piece.notes[out1].t; if (at > now - 0.15) note(piece.notes[out1], Math.max(now, at)); }
        if (now < afarAt || afar.tape === undefined) return;
        hold(now, 4.2);
        if (afar.tape) roll(afar.tape, out, now + 2.5);
        const long = afar.tape ? afar.long : distant({ ctx, gain, filter, pan, tone, piano, burst }, voices.afar, now + 2.6);
        afarFrom = now + 2.6;
        afarEnd = afarFrom + long;
        nextPiece = Math.max(nextPiece, now + long + 20);
        afar = nextAfar(scene, random, afar.kind);
        afarAt = now + long + afar.wait;
    }
    /** The sound from afar that comes next, on `kit`, into v, from t on; returns how long it is (s). */
    function distant({ ctx: at, gain: g, filter: f, pan: p, tone: n, piano: k, burst: b }, v, t) {
        return play(afar.kind, {
            ctx: at, out: v, tone: n, burst: b, gain: g, pan: p, filter: f, buf: desk, rnd: random, sea: num(scene.water, 0) + num(scene.surf, 0) > 0.25,
            piano: (m, vel, when, side, o) => k(m, vel, when, side, { ...o, to: v }), theme: piece?.notes.filter((x) => x.voice !== 'pad' && x.midi > piece.key + 11).map((x) => x.midi).slice(0, 14),
        }, t);
    }

    /** Looks a little ahead and schedules what falls in it: gusts, drops, a leaf on the pavement, notes. */
    function tick() {
        if (!on || !ctx) return;
        const now = ctx.currentTime, until = now + AHEAD;
        rest(now);
        flow(now, until);
        const each = (key, level, fire, gap) => {
            if (level <= 0.02) { due[key] = 0; return; }
            if (due[key] < now) due[key] = now + 0.05 + random() * gap(level);
            for (let n = 0; due[key] < until && n < 40; n++) { fire(due[key], level); due[key] += gap(level); }
        };
        each('drop', mix.drops, (t, k) => {
            const f = 900 + random() ** 2 * 3400;
            tone(pan(random() * 1.6 - 0.8, voices.drops), t, f, 0.05 + random() * 0.09, (0.2 + 0.8 * random()) * k, { bend: [[0.03, f * 1.5]], attack: 0.002 });
        }, (k) => 0.02 + random() * 0.24 / k);
        // A gust: all that the air moves swells with it, and lets go more slowly than it came.
        // (The same that the trees feel: core/gusts.js.)
        const wall = clock(), ms = num(scene.windMs, 2);
        gusts.plan(wall + AHEAD, ms);
        for (const { id, at, up, v: hard } of gusts.after(felt, wall + AHEAD)) {
            felt = id;
            if (at < wall - 1) continue;
            const t = Math.max(now, now + at - wall), k = mix.gust, g = voices.air.gain, v = 1.25 + 1.5 * k * hard * (1 - 0.65 * mix.wind);      // (a gale has no room left above it)
            g.setTargetAtTime(v, t, up / 2); g.setTargetAtTime(0.75 + 0.35 * random(), t + up + 0.8, 1.6 + 1.6 * random());
            // One in three goes through the leaves, a breath after one has heard it come.
            if (random() < 0.35) { const c = voices.crowns.gain; c.setTargetAtTime(0.5 + 0.5 * random(), t + 0.7, up * 0.6); c.setTargetAtTime(0, t + 0.7 + 1.6 * up, 1.1 + random()); }
        }
        // Seldom, a dry leaf runs a little way over the stones, and lies still.
        each('scuttle', mix.scuttle, (t, k) => {
            const n = 5 + Math.floor(random() * 11), from = random() * 1.4 - 0.7, way = (random() - 0.5) * 0.9, far = 0.25 + 0.75 * random() ** 2;
            for (let i = 0, s = t; i < n; i++, s += 0.028 + random() ** 2 * 0.13) {
                const g = gain(0, pan(clamp(from + way * i / n, -1, 1), voices.scuttle)), v = 0.9 * k * far * (0.3 + 0.7 * random()) * Math.sin(Math.PI * (i + 0.7) / (n + 0.6));
                g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(v, s + 0.002); g.gain.exponentialRampToValueAtTime(0.0002, s + 0.014 + 0.02 * random());
                burst(voices.white, 'bandpass', 2300 + 3600 * random(), 2.2, g, s, 0.05);
            }
        }, (k) => (45 + random() * 110) / (0.4 + k));
        // A wave: it rises, falls with a crash, runs up hissing and draws back.
        each('wave', mix.surf, (t, k) => {
            const big = 0.45 + 0.55 * random(), s = ctx.createBufferSource(), low1 = ctx.createBiquadFilter(), g = ctx.createGain(), p = pan(random() * 1.2 - 0.6, voices.surf), d = 5.5 + 2.5 * big;
            s.buffer = voices.pink; s.loop = true;
            low1.type = 'lowpass'; low1.Q.value = 0.3;
            low1.frequency.setValueAtTime(260, t); low1.frequency.linearRampToValueAtTime(900 + 1900 * big * k, t + 1.7); low1.frequency.linearRampToValueAtTime(2600, t + 3.6); low1.frequency.linearRampToValueAtTime(700, t + d);
            g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.4 * big, t + 1.1); g.gain.linearRampToValueAtTime(2.4 * big, t + 1.8); g.gain.exponentialRampToValueAtTime(0.7 * big, t + 3.6); g.gain.linearRampToValueAtTime(0.0001, t + d);
            s.connect(low1); low1.connect(g); g.connect(p);
            s.start(t, random() * 4); s.stop(t + d);
            s.onended = () => p.disconnect?.();
        }, () => clamp(num(scene.waveS, 8), 2.5, 14) * (0.55 + 0.6 * random()));
        // (A wind chime has notes of its own: it hangs still while there is a tune.)
        each('chime', mix.chime, (t, k) => {
            if (tuneAt(t)) return;
            const f = hz([84, 86, 89, 91, 93][Math.floor(random() * 5)]) * 1.003, to = pan(0.5, voices.chime);
            for (const [m, a] of [[1, 1], [2.76, 0.35], [5.4, 0.12]]) tone(to, t, f * m, 2.6 / m, 0.5 * a * k, { attack: 0.002 });
        }, () => 4 + random() * 20);
        wander(now, until);
    }

    const level = () => { if (out) out.gain.setTargetAtTime(on ? 1.7 * volume : 0, ctx.currentTime, on ? 1.1 : 0.25); };

    return {
        /** False where the browser has no Web Audio. */
        get available() { return !!Ctx; },
        get on() { return on; },
        get music() { return music; },
        get mix() { return mix; },
        /** Call from a click. @returns {Promise<boolean>} whether sound is running */
        async start() {
            if (!Ctx) return false;
            const mine = ++asked;                            // stop() may come while the noise is still being made
            try {
                if (!ctx) { ctx = new Ctx({ latencyHint: 0.2 }); built = build(); }
                await Promise.all([built, ctx.resume()]);
            } catch { return false; }
            if (mine !== asked) return on;
            on = true;
            settle(3);
            level();
            clearInterval(timer);
            timer = setInterval(tick, 300);
            tick();
            return true;
        },
        stop() {
            asked++;
            on = false;
            level();
            hushThunder();
            clearInterval(timer);
            const c = ctx;
            setTimeout(() => { if (!on) c?.suspend?.().catch(() => {}); }, 1400);
        },
        /** The moment's scene; cheap, call it whenever something changed. */
        setScene(s) { scene = { ...scene, ...s }; if (on) settle(); },
        /** A flash of lightning (core/storm.js) has just struck. */
        thunder,
        hushThunder,
        step,
        /** What has a tune, from when to when (s, the context's clock): the piece last begun and the last sound from afar. */
        get tunes() { return { piece: piece ? [began, began + piece.length] : null, afar: [afarFrom, afarEnd] }; },
        /** (Switched on again, the next piece is not far.) */
        setMusic(v) {
            if (!!v && !music) { nextPiece = 0; piece = null; }
            music = !!v;
            if (!music) { soon = null; if (reel && ctx) { try { reel.stop(ctx.currentTime + 4); } catch { /* it has ended */ } reel = null; } }
            if (on) settle();
        },
        setVolume(v) { volume = clamp(num(v, 0.7)); level(); },
        /** The page went to the background, or came back. */
        hush(hidden) { if (!on || !ctx) return; if (hidden) ctx.suspend?.().catch(() => {}); else ctx.resume?.().catch(() => {}); },
        /** One look ahead, and one thing at once (a mood of audio/music.js, a sound of audio/afar.js): for whoever listens to them one by one. */
        tick,
        /** Resolves when nothing is being recorded. */
        ready: () => Promise.all([soon?.done, afar?.done]),
        cue(what) { const now = ctx?.currentTime ?? 0; if (what in MOODS) { wish = what; soon = null; nextPiece = now; afarAt = Math.max(afarAt, now + 60); } else { afar = { kind: what, wait: 0 }; afarAt = now; } },
        dispose() { asked++; on = false; clearInterval(timer); ctx?.close?.().catch(() => {}); ctx = null; },
    };
}
