// Tests for js/app/trips.js — the sweep to a light, trips to other places and back, weather to taste, the switches —
// and for js/core/places.js, js/core/weather-taste.js and js/app/sound.js, which they use.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTrips, LIGHT_SWEEP_MS } from '../js/app/trips.js';
import { soundScene, bindSound } from '../js/app/sound.js';
import { createStore } from '../js/core/store.js';
import { createClock } from '../js/core/clock.js';
import { createBus } from '../js/core/bus.js';
import { PLACES } from '../js/core/places.js';
import { TASTES, isTaste, isStorm, imagine, usualTemp } from '../js/core/weather-taste.js';
import { lightNow, nextLight, sunAlt } from '../js/astro/light.js';
import { weatherWords, weatherText } from '../js/ui/weather.js';
import { weigh, frostOf } from '../js/render/moods.js';

const HOME = { latDeg: 21.03, lonDeg: 105.85, elevM: 0, name: 'Hanoi', country: 'Vietnam', tz: 'Asia/Ho_Chi_Minh', tzApprox: false, source: 'saved', cc: 'VN' };
const NOON = Date.parse('2026-04-05T05:00:00Z');

function setup({ reduced = false, list = [], withRig = false } = {}) {
    let wall = 0, frame = null;
    const said = [], toasts = [], calls = [];
    const store = createStore({ observer: HOME, view: { mode: 'sky' } });
    const clock = createClock({ now: () => NOON + wall, tMs: NOON });
    const trips = createTrips({
        store, clock, cities: { list }, rig: () => (withRig ? { tweening: false } : null), reducedMotion: () => reduced,
        setObserver: (o, opts) => { calls.push(['observer', o.name, o.source, opts.fly, store.get().view.mode]); store.set({ observer: o }); return o; },
        say: (s) => said.push(s), toast: (s) => toasts.push(s), lookNext: (l) => calls.push(['look', l]), arriving: (v) => calls.push(['arriving', v]),
        descend: async (start) => { calls.push(['descend']); start(); }, sound: (v) => calls.push(['sound', v]),
        raf: (cb) => { frame = cb; }, now: () => wall,
    });
    /** Runs `ms` in 16-ms frames. */
    const run = (ms) => {
        for (let k = 0; k < ms / 16; k++) { wall += 16; clock.tick(NOON + wall); const f = frame; frame = null; f?.(); }
    };
    return { store, clock, trips, said, toasts, calls, run };
}

test('the next light, asked for without a name, is one that comes there: under the midnight sun gold turns to morning', () => {
    const { store, clock, trips, run } = setup();
    store.set({ observer: { ...HOME, latDeg: 69.65, lonDeg: 18.96, name: 'Tromsø' } });
    clock.setTime(Date.UTC(2026, 5, 21, 6));
    const went = [];
    for (let k = 0; k < 4; k++) { went.push(trips.goToLight()); run(LIGHT_SWEEP_MS + 100); }
    assert.ok(went.every((id) => ['morning', 'noon', 'golden'].includes(id)) && new Set(went).size === 3, went.join(' '));
    // Everywhere it goes on, by more than some minutes and less than two days: near the poles (noon to noon), in a white night, at a pole itself.
    for (const lat of [78.2, 82.5, 64.1, 90, -90, 21, -33.9]) for (const day of [Date.UTC(2026, 2, 15), Date.UTC(2026, 5, 21, 6), Date.UTC(2027, 1, 1), Date.UTC(2026, 11, 21)]) {
        store.set({ observer: { ...HOME, latDeg: lat, lonDeg: 15.6 } });
        clock.setTime(day);
        for (let k = 0; k < 7; k++) {
            const from = clock.tMs, id = trips.goToLight();
            run(LIGHT_SWEEP_MS + 100);
            const h = (clock.tMs - from) / 36e5;
            assert.ok(h > 0.16 && h < 48, `${lat} ${new Date(day).toISOString()} ${id}: ${h.toFixed(2)} h`);
        }
    }
});

test('goToLight sweeps evenly to the next golden hour here and goes on in real time', () => {
    const { clock, trips, run } = setup();
    const to = nextLight('golden', HOME, NOON);
    clock.setRate(3600);
    assert.equal(trips.goToLight('golden'), 'golden');
    assert.equal(clock.rate, 1);
    run(LIGHT_SWEEP_MS / 2);
    const half = (clock.tMs - NOON) / (to - NOON);
    assert.ok(half > 0.45 && half < 0.56, `half way at half time (${half.toFixed(2)})`);
    run(LIGHT_SWEEP_MS / 2 + 100);
    assert.ok(Math.abs(clock.tMs - to) < 1000, 'there');
    assert.equal(lightNow(clock.tMs, HOME), 'golden');
    assert.equal(clock.playing, true);
    run(2000);
    assert.ok(clock.tMs > to + 1500, 'time runs on');
});

test('without a name it is the light after this one, also while a sweep still runs', () => {
    const { clock, trips, run } = setup();
    assert.equal(lightNow(NOON, HOME), 'noon');
    assert.equal(trips.goToLight(), 'golden');
    run(400);
    assert.equal(trips.goToLight(), 'dusk', 'the next after the one it was on its way to');
    run(LIGHT_SWEEP_MS + 100);
    assert.equal(lightNow(clock.tMs, HOME), 'dusk');
    assert.equal(trips.goToLight('nonsense'), null);
});

test('a sweep gives way to somebody who sets the time; reduced motion jumps', () => {
    const { clock, trips, run } = setup();
    trips.goToLight('night');
    run(1000);
    clock.setTime(NOON - 864e5);
    run(1000);
    assert.ok(Math.abs(clock.tMs - (NOON - 864e5)) < 2000, 'theirs stays');
    const r = setup({ reduced: true });
    r.trips.goToLight('golden');
    assert.ok(Math.abs(r.clock.tMs - nextLight('golden', HOME, NOON)) < 1);
});

test('chaseLight stands in a city where the Sun is setting now, live, and endChase goes home', async () => {
    const now = Date.now();
    // A ring of cities: some of them have the Sun low in the west whatever the hour.
    const list = Array.from({ length: 72 }, (_, i) => ({ name: `C${i}`, lat: 10, lon: -180 + i * 5, pop: 1e6, cc: 'XX', country: 'X', tz: 'UTC' }));
    const { store, clock, trips, calls } = setup({ list, withRig: true });
    assert.equal(await trips.chaseLight({ rising: false }), true);
    const o = store.get().observer, alt = sunAlt(now, o.latDeg, o.lonDeg);
    assert.ok(alt > -6 && alt < 17 && sunAlt(now + 6e4, o.latDeg, o.lonDeg) < alt, `${o.name} ${alt.toFixed(1)}°, low and sinking`);
    assert.equal(o.source, 'visit', 'a visit is not their own place');
    assert.equal(clock.live, true);
    assert.equal(store.get().view.mode, 'sky');
    assert.equal(store.get().ui.trip, false);
    assert.equal(store.get().ui.chase.home.name, 'Hanoi');
    assert.deepEqual(calls.map((c) => c[0]), ['observer', 'arriving', 'look', 'descend', 'arriving']);
    assert.equal(calls[0][4], 'orbit', 'it flies over the globe');
    const first = o.name;
    await trips.chaseLight({ rising: false });
    assert.notEqual(store.get().observer.name, first, 'another one');
    assert.equal(store.get().ui.chase.home.name, 'Hanoi', 'home is still home');
    await trips.endChase();
    assert.equal(store.get().ui.chase, null);
    assert.equal(store.get().observer.name, 'Hanoi');
    assert.equal(store.get().observer.source, 'saved');
});

test('chaseLight without a city list says so and stays', async () => {
    const { store, trips, toasts } = setup();
    assert.equal(await trips.chaseLight(), false);
    assert.equal(toasts.length, 1);
    assert.equal(store.get().ui.chase, null);
});

test('openPlace goes to its place, hour, look and height, in its real weather', async () => {
    const { store, clock, trips, calls } = setup();
    store.set({ view: { wx: 'snow' } });
    assert.equal(await trips.openPlace('seine'), true);
    const p = PLACES.find((x) => x.id === 'seine'), s = store.get();
    assert.equal(s.observer.latDeg, p.lat);
    assert.ok(Math.abs(clock.tMs - Date.parse(p.t)) < 1000);
    assert.equal(s.view.eyeM, p.up);
    assert.equal(s.view.wx, 'real');
    assert.deepEqual(calls.find((c) => c[0] === 'look')[1], { azDeg: p.look[0], altDeg: p.look[1], fovDeg: p.look[2] });
    assert.equal(await trips.openPlace('nowhere'), false);
});

test('the places: real past or coming days the weather service reaches, complete and distinct', () => {
    assert.ok(PLACES.length >= 10 && PLACES.length <= 14);
    assert.equal(new Set(PLACES.map((p) => p.id)).size, PLACES.length);
    for (const p of PLACES) {
        assert.ok(Date.parse(p.t) > Date.parse('1940-01-02'), p.id);
        assert.ok(Math.abs(p.lat) < 66 && Math.abs(p.lon) <= 180 && p.look.length === 3 && p.up >= 1.7 && p.up <= 90, p.id);
        assert.match(p.cc, /^[A-Z]{2}$/);
        assert.doesNotThrow(() => new Intl.DateTimeFormat('en', { timeZone: p.tz }), p.tz);
        assert.ok(sunAlt(Date.parse(p.t), p.lat, p.lon) > -12, `${p.id} has light in the sky`);
    }
});

test('weather to taste: switched, announced, and it turns the layer on', () => {
    const { store, trips, said } = setup();
    store.set({ layers: { weather: false } });
    trips.setWeatherTaste('rain');
    assert.equal(store.get().view.wx, 'rain');
    assert.equal(store.get().layers.weather, true);
    trips.setWeatherTaste('hail');
    assert.equal(store.get().view.wx, 'rain', 'unknown: ignored');
    trips.setWeatherTaste('real');
    assert.deepEqual(said, ['Imagined weather: Rain', 'Real weather']);
});

test('imagine: complete samples that read as what they are, near the real temperature where that fits', () => {
    const real = { ok: true, kind: 'past', tempC: 18, windMs: 12, windDeg: 90, cloud: 0.2 };
    for (const [id] of TASTES.slice(1)) {
        assert.ok(isTaste(id));
        for (const r of [real, null]) {
            const w = imagine(id, r, { latDeg: 48 }, Date.parse('2026-07-01T12:00:00Z'), {});
            for (const k of ['tempC', 'humidity', 'cloud', 'low', 'mid', 'high', 'visM', 'rainMmH', 'snowCmH', 'snowDepthM', 'wet', 'pool', 'windMs', 'windDeg', 'code']) assert.ok(Number.isFinite(w[k]), `${id}.${k}`);
            assert.equal(w.kind, 'imagined');
            assert.match(weatherText(w), /imagined$/);
            assert.match(weatherText(w, true), /imagined$/, 'the short form says so too');
        }
    }
    const at = (id) => imagine(id, real, { latDeg: 48 }, 0, {});
    assert.equal(at('rain').tempC, 18);
    assert.equal(at('rain').windDeg, 90);
    assert.ok(isStorm(at('storm').code) && at('storm').rainMmH > 1 && at('storm').tempC >= 14 && weatherWords(at('storm')) === 'thunderstorm');
    assert.ok(at('snow').tempC <= -2, 'no snow at 18 °C');
    assert.ok(frostOf(at('snow'), {}).deep > 0.95 && weigh(at('snow'), {}).winter > 0.95, 'who asks for snow gets the deep blue winter');
    assert.deepEqual(['clear', 'broken', 'overcast', 'rain', 'snow', 'fog'].map((id) => weatherWords(at(id))), ['clear', 'partly cloudy', 'overcast', 'rain', 'snow', 'fog']);
    const frozen = { ...real, tempC: -3, ice: 1, seaIce: 0.2, rime: 0.5, snowLineM: 700 }, over = imagine('overcast', frozen, { latDeg: 48 }, 0, {}), wet = imagine('rain', frozen, { latDeg: 48 }, 0, {});
    assert.deepEqual([over.ice, over.snowLineM, wet.ice, wet.rime, wet.snowLineM], [1, 700, undefined, undefined, 700], 'the lake stays frozen, but not in a rain of 4 °C');
    // One scratch object, filled again and again: nothing of the last one is left.
    const out = imagine('snow', null, { latDeg: 60 }, 0, {});
    assert.equal(imagine('clear', null, { latDeg: 60 }, 0, out).snowDepthM, 0);
    const jan = Date.parse('2026-01-15T00:00:00Z'), jul = Date.parse('2026-07-15T00:00:00Z');
    assert.ok(usualTemp(50, jul) > usualTemp(50, jan) + 10 && usualTemp(-50, jan) > usualTemp(-50, jul) + 10, 'the seasons turn round in the south');
});

test('the switches: only known keys, the volume kept in range, sound told at once', () => {
    const { store, trips, calls } = setup();
    trips.prefer('fade', false);
    trips.prefer('volume', 140);
    trips.prefer('skyDark', '9');
    assert.equal(store.get().display.fade, false);
    assert.equal(store.get().display.volume, 100);
    assert.equal(store.get().display.skyDark, 'auto');
    assert.equal(trips.setSound(), false, 'it is on to begin with');
    assert.equal(trips.setSound(), true);
    assert.deepEqual(calls, [['sound', false], ['sound', true]]);
});

test('soundScene: the season turns round in the south, the tropics have none, rain and snow come from the weather', () => {
    const at = (latDeg, extra = {}) => soundScene({ snap: { observer: { latDeg, sunAltDeg: 5 } }, weather: null, eyeM: 1.7, counts: null, monthLocal: 1, ...extra });
    assert.equal(at(50).month, 1);
    assert.equal(at(-35).month, 7);
    assert.equal(at(5).month, 6.5);
    assert.equal(at(50).rainMmH, 0);
    const w = { windMs: 6, rainMmH: 2, tempC: 3, snowDepthM: 0, snowCmH: 0 };
    assert.equal(at(50, { weather: w }).rainMmH, 2);
    assert.ok(at(50, { counts: { buildings: 2000 } }).green < at(50, { counts: { buildings: 10 } }).green);
});

test('bindSound: nothing loads before it is wanted; only the sky view is heard; a remembered switch waits for a click', async () => {
    const bus = createBus(), handlers = {}, log = [];
    const win = { document: { hidden: false, addEventListener: (k, fn) => { handlers[k] = fn; } },
        addEventListener: (k, fn) => { handlers[k] = fn; }, removeEventListener: (k) => { delete handlers[k]; } };
    let loads = 0, on = false;
    const scape = { get on() { return on; }, start: async () => { on = true; log.push('start'); return true; }, stop: () => { on = false; log.push('stop'); },
        setScene: () => log.push('scene'), setMusic: (v) => log.push(`music ${v}`), setVolume: (v) => log.push(`volume ${v}`), hush: (v) => log.push(`hush ${v}`), thunder: (f) => log.push(`thunder ${f.km}`), hushThunder: () => log.push('no more thunder') };
    const store = createStore({ view: { mode: 'sky' }, display: { sound: true } });
    const s = bindSound({ store, bus, getSnap: () => ({ tMs: 0, observer: { latDeg: 50, sunAltDeg: 3 } }), getScenery: () => null, win, load: async () => { loads++; return { createSoundscape: () => scape }; } });
    bus.emit('flash', { km: 2 });
    assert.equal(loads, 0, 'a page load is no click, nor is lightning');
    await handlers.click();
    assert.equal(loads, 1);
    assert.deepEqual(log, ['music true', 'volume 0.7', 'start', 'scene']);
    assert.equal(handlers.click, undefined, 'and then it listens no more');
    bus.emit('flash', { km: 3 });
    assert.equal(log.at(-1), 'thunder 3');
    store.set({ observer: { latDeg: 10, lonDeg: 20 } });
    assert.equal(log.at(-1), 'no more thunder', 'what is still on its way stays with the storm one has left');
    store.set({ view: { mode: 'orbit' } });
    bus.emit('flash', { km: 4 });
    assert.ok(!log.includes('thunder 4'));
    assert.equal(s.on, false, 'silent over the globe');
    store.set({ view: { mode: 'sky' } });
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(s.on, true);
    win.document.hidden = true;
    handlers.visibilitychange();
    assert.equal(log.at(-1), 'hush true');
    store.set({ display: { volume: 20 } });
    assert.equal(log.at(-1), 'volume 0.2');
    store.set({ display: { sound: false } });
    assert.equal(s.on, false);
});

test('sound is on by default: it starts as one comes to the sky view by a click, and never for a key or a made-up click that a browser does not count', async () => {
    const bus = createBus(), handlers = {}, win = { navigator: { userActivation: { hasBeenActive: false } }, addEventListener: (k, fn) => { handlers[k] = fn; }, removeEventListener: (k) => { delete handlers[k]; } };
    let starts = 0, on = false;
    const scape = { get on() { return on; }, start: async () => { starts++; return (on = true); }, stop: () => { on = false; }, setScene() {}, setMusic() {}, setVolume() {} }, store = createStore({ view: { mode: 'orbit' } });
    const s = bindSound({ store, bus, getSnap: () => null, getScenery: () => null, win, load: async () => ({ createSoundscape: () => scape }) }), wait = () => new Promise((r) => setTimeout(r, 5));
    assert.equal(store.get().display.sound, true);
    assert.equal(handlers.click, undefined, 'nothing to listen for over the globe');
    store.set({ view: { mode: 'sky' } });
    await handlers.keydown(); await wait();
    assert.equal(starts, 0);
    store.set({ view: { mode: 'orbit' } });
    win.navigator.userActivation.hasBeenActive = true;
    store.set({ view: { mode: 'sky' } }); await wait();
    assert.ok(s.on && starts === 1 && handlers.click === undefined);
});
