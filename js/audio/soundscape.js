/**
 * The sound of the place in the sky view: wind that grows as you rise, rain as hard as it really falls, the
 * city's far hum, birds at dawn, crickets on warm nights, and, if wanted, a few slow notes. Everything is
 * made in code with Web Audio, nothing is downloaded, and it follows the same real weather, hour and
 * season as the picture. Decoration, like the lit windows: no recording of the place.
 *
 * Browsers let a page make sound only after a click, so start() belongs in one. Off until asked for.
 *
 *   const s = createSoundscape();
 *   await s.start(); s.setScene(scene); s.setMusic(true); s.stop();
 *
 * scene (all optional): sunAltDeg, windMs, rainMmH, snow 0…1, tempC, eyeM, urban 0…1, green 0…1, water 0…1, surf 0…1, waveS (seconds from wave to wave),
 * month 0…11 (northern; the caller turns it round for the south), lat.
 *
 *   s.thunder({km, bolt, seed});      a flash of lightning (core/storm.js): its thunder comes when the sound has gone the way
 *   s.step(phase);                    somebody goes to another spot (app/step.js): 'charge', 'go', then 'there' or 'off'
 *
 * mixFor(), nextNote() and thunderOf() are pure and tested; the rest only turns their numbers into sound.
 * @module audio/soundscape
 */

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const num = (x, d) => (Number.isFinite(x) ? x : d);

/**
 * How loud each voice is (0…1) for a scene.
 * @returns {{wind:number, gust:number, rain:number, drops:number, city:number, cars:number, birds:number, crickets:number,
 *   cicadas:number, water:number, surf:number, chime:number, muffle:number}} muffle: 1 = as open as it gets, 0 = under snow
 */
export function mixFor(s = {}) {
    const alt = num(s.sunAltDeg, 30), wind = num(s.windMs, 2), rain = num(s.rainMmH, 0), t = num(s.tempC, 15), up = num(s.eyeM, 1.7);
    const urban = clamp(num(s.urban, 0.5)), green = clamp(num(s.green, 0.3)), water = clamp(num(s.water, 0)), snow = clamp(num(s.snow, 0));
    const month = num(s.month, 5), night = 1 - smooth(-9, -2, alt), day = smooth(-2, 8, alt), high = smooth(5, 110, up);
    const dry = 1 - smooth(0.1, 1.5, rain), warm = smooth(11, 20, t), still = 1 - 0.7 * smooth(4, 11, wind), low = 1 - 0.85 * high;
    const dawn = smooth(-7, -1, alt) * (1 - smooth(8, 26, alt)), summer = clamp(1 - Math.abs(month - 6.5) / 2.6);
    return {
        wind: clamp(0.10 + 0.055 * wind + 0.30 * high),
        gust: clamp(0.15 + 0.06 * wind),
        rain: rain > 0.02 ? clamp(0.16 + 0.34 * Math.sqrt(rain / 4)) : 0,
        drops: rain > 0.02 ? clamp(0.2 + 0.5 * Math.sqrt(rain / 4)) * low : 0,
        city: urban * (0.55 - 0.30 * night) * (1 - 0.35 * snow),
        cars: urban * (0.75 - 0.55 * night) * (1 - 0.5 * snow),
        birds: clamp(0.25 + green) * (0.35 * day + dawn) * dry * smooth(2, 9, t) * low * (1 - snow),
        crickets: clamp(0.3 + green) * night * warm * dry * still * low,
        cicadas: clamp(0.2 + green) * day * summer * smooth(23, 29, t) * dry * low,
        water: water * low * 0.7 * (1 - clamp(2 * num(s.surf, 0))),
        surf: clamp(num(s.surf, 0)) * (1 - 0.6 * high),
        chime: summer * smooth(18, 26, t) * smooth(1.5, 5, wind) * dry * low * 0.6,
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

/** Pentatonic steps (semitones) for the light: open by day, tender at dusk, hushed at night. */
const MODES = { day: [0, 2, 4, 7, 9], dusk: [0, 2, 4, 7, 11], night: [0, 3, 5, 7, 10] };
/** Roots (MIDI) a slow bass walks through. */
const ROOTS = { day: [53, 50, 57, 55], dusk: [53, 57, 50, 48], night: [50, 46, 53, 48] };

const modeAt = (altDeg) => (altDeg > 9 ? 'day' : altDeg > -8 ? 'dusk' : 'night');

/** A step, by phase: how loud the passing air gets, the middle of its band (Hz) and in what time (s). Under the wind of a fresh day one hardly hears it. */
export const STEP_AIR = Object.freeze({ charge: [0.12, 480, 0.8], go: [0.30, 780, 0.16], there: [0, 300, 0.45], off: [0, 300, 0.25] });
/** The notes of the scale on which one arrives, step after step. */
const STEP_NOTES = [2, 0, 3, 4];

/**
 * The next note of the sparse music. A phrase of a few notes drifts up or down the scale in small steps, then a
 * long breath; every phrase the bass moves on.
 * @param {{step:number, left:number, bar:number}} st the melody's state; changed in place
 * @param {number} altDeg the Sun's altitude @param {() => number} rnd 0…1
 * @returns {{midi:number, bass:number|null, wait:number, vel:number}} wait: seconds until the next
 */
export function nextNote(st, altDeg, rnd) {
    const mode = modeAt(altDeg), scale = MODES[mode];
    const fresh = st.left <= 0;
    if (fresh) { st.left = 3 + Math.floor(rnd() * 4); st.bar = (st.bar + 1) % 4; }
    st.left--;
    st.step = clamp(st.step + [-2, -1, -1, 1, 1, 2][Math.floor(rnd() * 6)], 0, 11);
    const root = ROOTS[mode][st.bar], oct = Math.floor(st.step / 5);
    // The melody stays in the first root's key, so the bass colours it instead of dragging it along.
    return {
        midi: ROOTS[mode][0] + 12 + 12 * oct + scale[st.step % 5], bass: fresh ? root - 12 : null,
        wait: st.left > 0 ? 0.9 + rnd() * 1.5 : 4.5 + rnd() * 5, vel: 0.35 + 0.4 * rnd(),
    };
}

/** @param {{Ctx?:any, random?:() => number}} [deps] for tests */
export function createSoundscape({ Ctx = globalThis.AudioContext ?? globalThis.webkitAudioContext, random = Math.random } = {}) {
    let ctx = null, out = null, wet = null, voices = null, scene = {}, mix = mixFor(), on = false, music = true, volume = 0.7, timer = 0, built = null, asked = 0;
    const melody = { step: 5, left: 0, bar: -1 };
    const due = { note: 0, drop: 0, bird: 0, car: 0, chime: 0, cricket: 0, wave: 0 };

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

    /** A quiet valley's echo: noise dying away, darker as it goes. */
    function room(seconds) {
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

    const gain = (v, to = out) => { const g = ctx.createGain(); g.gain.value = v; g.connect(to); return g; };
    const filter = (type, freq, q, to) => { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; f.connect(to); return f; };
    function loop(buf, to, rate = 1) { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.playbackRate.value = rate; s.connect(to); s.start(0, random() * buf.duration); return s; }
    /** A slow wander on a parameter, so nothing ever sounds like a loop. */
    function sway(param, hz, depth) { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = hz; g.gain.value = depth; o.connect(g); g.connect(param); o.start(); }

    /** In steps with the page breathing in between: making the noise takes a third of a second in all. */
    async function build() {
        const breathe = () => new Promise((r) => setTimeout(r, 0));
        const press = ctx.createDynamicsCompressor();
        press.threshold.value = -16; press.ratio.value = 3; press.attack.value = 0.02; press.release.value = 0.4;
        press.connect(ctx.destination);
        const master = ctx.createGain();
        master.gain.value = 0;
        master.connect(press);
        out = master;
        const conv = ctx.createConvolver();
        conv.buffer = room(3.6);
        await breathe();
        conv.connect(master);
        wet = ctx.createGain();
        wet.gain.value = 0.9;
        wet.connect(conv);
        const pink = noise('pink', 5);
        await breathe();
        const brown = noise('brown', 6);
        await breathe();
        const white = noise('white', 4);
        await breathe();
        const v = voices = {};
        // Wind: two bands of it, breathing out of step, one of them a whistle that comes and goes.
        v.wind = gain(0);
        const w1 = filter('bandpass', 340, 0.6, v.wind), w2g = gain(0.4, v.wind), w2 = filter('bandpass', 900, 2.2, w2g);
        sway(w1.frequency, 0.071, 140); sway(w1.frequency, 0.023, 90); sway(w2.frequency, 0.053, 330); sway(w2g.gain, 0.037, 0.3);
        loop(pink, w1); loop(pink, w2, 0.83);
        v.gust = gain(0);
        const g1 = filter('lowpass', 420, 0.4, v.gust);
        loop(brown, g1);
        // Rain: a soft body and a bright hiss.
        v.rain = gain(0);
        loop(pink, filter('lowpass', 1500, 0.3, gain(0.7, v.rain)), 1.1);
        loop(white, filter('highpass', 2600, 0.4, gain(0.16, v.rain)));
        // The city, far away: only its lowest breath gets here.
        v.city = gain(0);
        const c1 = filter('lowpass', 150, 0.5, v.city);
        sway(c1.frequency, 0.031, 40);
        loop(brown, c1, 0.7);
        v.water = gain(0);
        const l1 = filter('bandpass', 620, 0.9, v.water);
        sway(l1.frequency, 0.21, 210); sway(l1.frequency, 0.13, 140);
        loop(pink, l1, 0.9);
        // Surf: a far, even roar, and over it every wave by itself (tick).
        v.surf = gain(0);
        loop(brown, filter('lowpass', 380, 0.3, gain(0.2, v.surf)), 0.8);
        v.cicadas = gain(0);
        const saw = filter('bandpass', 5200, 5, gain(0.5, v.cicadas)), am = gain(0.5, saw);
        sway(am.gain, 13, 0.4); sway(v.cicadas.gain, 0.09, 0.0);
        loop(white, am, 1.0);
        v.crickets = gain(0);
        v.birds = gain(0); v.birds.connect(wet);
        v.cars = gain(0); v.cars.connect(wet);
        v.drops = gain(0); v.drops.connect(wet);
        v.chime = gain(0); v.chime.connect(wet);
        v.music = gain(0); v.music.connect(wet);
        v.thunder = storm();
        v.pink = pink; v.brown = brown;
    }

    const LEVEL = { wind: 0.95, gust: 0.24, rain: 1.0, city: 0.34, water: 0.42, surf: 0.62, cicadas: 0.055, crickets: 0.075, birds: 0.15, cars: 0.50, drops: 0.14, chime: 0.14 };
    function settle(seconds = 2.5) {
        if (!voices) return;
        mix = mixFor(scene);
        const t = ctx.currentTime;
        for (const k of Object.keys(LEVEL)) voices[k].gain.setTargetAtTime(mix[k] * LEVEL[k] * (0.35 + 0.65 * mix.muffle), t, seconds / 3);
        voices.music.gain.setTargetAtTime(music ? 0.62 : 0, t, 0.8);
    }

    const pan = (x, to) => { if (!ctx.createStereoPanner) return to; const p = ctx.createStereoPanner(); p.pan.value = x; p.connect(to); return p; };
    /** One tone with an envelope; it cleans up after itself. */
    function tone(to, t, freq, dur, vel, { type = 'sine', attack = 0.005, bend = null } = {}) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = type;
        o.frequency.setValueAtTime(freq, t);
        if (bend) for (const [dt, f] of bend) o.frequency.linearRampToValueAtTime(f, t + dt);
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(vel, t + attack);
        g.gain.exponentialRampToValueAtTime(0.0002, t + dur);
        o.connect(g); g.connect(to);
        o.start(t); o.stop(t + dur + 0.05);
        o.onended = () => g.disconnect();
    }
    const hz = (m) => 440 * 2 ** ((m - 69) / 12);
    /** A soft felt piano: a few partials, the high ones dying first, a hint of the hammer. */
    function piano(midi, vel, t, side) {
        const f = hz(midi), to = pan(side, voices.music), long = 5.5 - (midi - 40) * 0.045;
        [[1, 1], [2, 0.32], [3, 0.12], [4.01, 0.05], [5.02, 0.02]].forEach(([k, a]) => tone(to, t, f * k * (1 + (random() - 0.5) * 0.0008), Math.max(0.7, long / (0.7 + 0.45 * k)), vel * a * 0.5, { attack: 0.012 }));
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
    /** A step: the air leans in while the light runs, passes on the way and lets go; and where one arrives, if the music is wanted, one soft note of the hour's scale. */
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
        const mode = modeAt(num(scene.sunAltDeg, 20));
        piano(ROOTS[mode][0] + 24 + MODES[mode][STEP_NOTES[arrivals++ % 4]], 0.12, t + 0.05, 0);
        due.note = Math.max(due.note, t + 1.8);
    }

    /** Looks a little ahead and schedules what falls in it: notes, drops, birds, a car far off. */
    function tick() {
        if (!on || !ctx) return;
        const now = ctx.currentTime, until = now + 0.7;
        const each = (key, level, fire, gap) => {
            if (level <= 0.02) { due[key] = 0; return; }
            if (due[key] < now) due[key] = now + 0.05 + random() * gap(level);
            for (let n = 0; due[key] < until && n < 40; n++) { fire(due[key], level); due[key] += gap(level); }
        };
        each('drop', mix.drops, (t, k) => {
            const f = 900 + random() ** 2 * 3400;
            tone(pan(random() * 1.6 - 0.8, voices.drops), t, f, 0.05 + random() * 0.09, (0.2 + 0.8 * random()) * k, { bend: [[0.03, f * 1.5]], attack: 0.002 });
        }, (k) => 0.02 + random() * 0.24 / k);
        each('bird', mix.birds, (t, k) => {
            // A phrase of quick curved whistles from one place, one of a few characters.
            const to = pan(random() * 1.8 - 0.9, voices.birds), base = 2300 + random() * 2300, n = 2 + Math.floor(random() * 5), far = 0.25 + 0.75 * random();
            for (let i = 0; i < n; i++) {
                const s = t + i * (0.11 + random() * 0.08), f = base * (0.88 + 0.28 * random());
                tone(to, s, f, 0.07 + random() * 0.1, 0.55 * k * far, { attack: 0.012, bend: [[0.03, f * (1.05 + 0.25 * random())], [0.1, f * (0.8 + 0.2 * random())]] });
            }
        }, (k) => (1.1 + random() * 6) / (0.25 + k));
        each('cricket', mix.crickets, (t, k) => {
            const to = pan(random() * 1.8 - 0.9, voices.crickets), f = 4100 + random() * 900, n = 3 + Math.floor(random() * 3), far = 0.3 + 0.7 * random();
            for (let i = 0; i < n; i++) tone(to, t + i * 0.052, f, 0.045, k * far, { attack: 0.008 });
        }, (k) => 0.10 + random() * 0.30 / k);
        each('car', mix.cars, (t, k) => {
            const s = ctx.createBufferSource(), g = ctx.createGain(), f = ctx.createBiquadFilter(), d = 5 + random() * 6, p = pan(0, voices.cars);
            s.buffer = voices.pink; s.loop = true;
            f.type = 'bandpass'; f.Q.value = 0.7;
            f.frequency.setValueAtTime(190, t); f.frequency.linearRampToValueAtTime(420, t + d * 0.5); f.frequency.linearRampToValueAtTime(160, t + d);
            g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.30 * k * (0.4 + 0.6 * random()), t + d * 0.5); g.gain.linearRampToValueAtTime(0.0001, t + d);
            if (p.pan) { const side = random() < 0.5 ? -0.8 : 0.8; p.pan.setValueAtTime(side, t); p.pan.linearRampToValueAtTime(-side, t + d); }
            s.connect(f); f.connect(g); g.connect(p);
            s.start(t, random() * 4); s.stop(t + d);
            s.onended = () => p.disconnect?.();
        }, (k) => (5 + random() * 16) / (0.3 + k));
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
        each('chime', mix.chime, (t, k) => {
            const f = hz([84, 86, 89, 91, 93][Math.floor(random() * 5)]) * 1.003, to = pan(0.5, voices.chime);
            for (const [m, a] of [[1, 1], [2.76, 0.35], [5.4, 0.12]]) tone(to, t, f * m, 2.6 / m, 0.5 * a * k, { attack: 0.002 });
        }, () => 4 + random() * 20);
        if (music) {
            if (due.note < now) due.note = now + 1.2;
            while (due.note < until) {
                const n = nextNote(melody, num(scene.sunAltDeg, 20), random);
                piano(n.midi, 0.28 * n.vel, due.note, random() * 0.5 - 0.25);
                if (n.bass !== null) { piano(n.bass, 0.20, due.note, -0.1); piano(n.bass + 7, 0.10, due.note + 0.09, 0.1); }
                due.note += n.wait;
            }
        }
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
                if (!ctx) { ctx = new Ctx({ latencyHint: 'playback' }); built = build(); }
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
        setMusic(v) { music = !!v; if (on) settle(); },
        setVolume(v) { volume = clamp(num(v, 0.7)); level(); },
        /** The page went to the background, or came back. */
        hush(hidden) { if (!on || !ctx) return; if (hidden) ctx.suspend?.().catch(() => {}); else ctx.resume?.().catch(() => {}); },
        dispose() { asked++; on = false; clearInterval(timer); ctx?.close?.().catch(() => {}); ctx = null; },
    };
}
