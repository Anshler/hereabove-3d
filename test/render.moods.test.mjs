// The weather's own looks (js/render/moods.js) and the rain's shaders (js/render/shaders/rain.glsl.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LOOKS, weigh, lookAt, createLook, frostOf, goldAt, createGold } from '../js/render/moods.js';
import { RINGS_CHUNK, SHEETS_CHUNK, STREAK_VERT, STREAK_FRAG, HALO_CHUNK } from '../js/render/shaders/rain.glsl.js';
import { WINTER_CHUNK } from '../js/render/shaders/winter.glsl.js';
import { TERRAIN_FRAG, BUILDING_FRAG, SEA_CHUNK } from '../js/render/shaders/scenery.glsl.js';
import { TOWN_VERT, TOWN_FRAG } from '../js/render/shaders/town.glsl.js';

const W = { visM: 20000, humidity: 0.6, low: 0, mid: 0, high: 0, rainMmH: 0, snowCmH: 0, snowDepthM: 0, tempC: 15, wet: 0 };
const at = (o) => weigh({ ...W, ...o }, {});
const NAMES = Object.keys(LOOKS);

test('no weather, and a fine day, leave the hour as it is', () => {
    for (const k of [weigh(null, {}), at({}), at({ high: 1 })]) {
        for (const n of NAMES) assert.equal(k[n], 0, n);
        const l = lookAt(k, 40, createLook());
        assert.deepEqual(l, createLook());
    }
});

test('each weather is known by its own signs, and one hides the other', () => {
    const cases = { overcast: { low: 0.95, mid: 0.7 }, rain: { low: 1, rainMmH: 4, wet: 1, visM: 6000 }, winter: { snowDepthM: 0.3, tempC: -9 }, fog: { visM: 200, low: 1, humidity: 1 }, dust: { visM: 500, humidity: 0.12, tempC: 38 } };
    for (const [name, o] of Object.entries(cases)) {
        const k = at(o);
        assert.ok(k[name] > 0.85, `${name}: ${k[name]}`);
        for (const n of NAMES) if (n !== name) assert.ok(k[n] < 0.35, `${n} on a day of ${name}: ${k[n]}`);
    }
    assert.ok(at({ visM: 0, low: 1 }).fog === 1 && at({ visM: null, low: 1 }).fog === 0, 'a measured 0 m is the densest fog, no number is none');
    assert.ok(at({ visM: 500, humidity: 0.3 }).fog === 0 && at({ visM: 500, humidity: 0.7 }).dust === 0 && at({ visM: 9000, humidity: 0.1 }).dust === 0, 'dry air hides the distance with dust');
    assert.ok(at({ snowDepthM: 0.3, tempC: 9 }).winter === 0, 'snow that this air would melt is not lying here');
    assert.ok(at({ snowCmH: 2, tempC: -2, low: 1, visM: 700 }).winter > 0.7, 'a snowstorm is winter, not fog');
    for (const n of NAMES) for (const v of Object.values(at({ low: 1, rainMmH: 8, wet: 1, visM: 90, snowDepthM: 0.2, tempC: -3, snowCmH: 1 }))) assert.ok(v >= 0 && v <= 1, n);
});

test('a look is in range by day and by night, and comes on smoothly', () => {
    const l = createLook(), k = weigh(null, {});
    for (const name of NAMES) for (const alt of [-40, -3, 1, 30, 80]) {
        let last = 1;
        for (let w = 0; w <= 1.0001; w += 0.1) {
            for (const n of NAMES) k[n] = n === name ? w : 0;
            lookAt(k, alt, l);
            for (const c of [l.shade, l.light, l.sky]) for (const v of c) assert.ok(v > 0.4 && v < 1.6, `${name} at ${alt}°`);
            assert.ok(l.expo > 0.2 && l.expo <= 1.1 && l.bite >= 0.9 && l.bite < 1.5 && l.sat > 0.2 && l.sat < 1.4 && l.rim >= 0 && l.rim < 0.6 && l.mist >= 1 && l.sun <= 1);
            assert.ok(Math.abs(l.expo - last) < 0.12, 'no jump');
            last = l.expo;
        }
    }
    assert.ok(lookAt({ overcast: 0, rain: 0, winter: 0, fog: 1 }, 40, l).expo < 0.6, 'fog is dark');
    assert.ok(lookAt({ ...weigh(null, {}), dust: 1 }, 40, l).sky[0] > 1.5 * l.sky[2] && l.expo > 0.8, 'dust is warm, and no night');
    assert.ok(lookAt({ overcast: 0, rain: 0, winter: 1, fog: 0 }, 40, l).shade[2] > 1.15 && l.shade[0] < 0.85, 'winter is blue');
});

test('the low Sun: gone by day, by night and in heavy weather, no jump on the way, the morning cooler than the evening', () => {
    const fair = weigh(null, {}), g = createGold(), flat = (o) => [o.k, ...o.glow, ...o.sky, ...o.key, o.expo, o.bite, o.sat, o.beam, o.mist];
    for (const alt of [-40, -9, 16, 30, 80]) assert.deepEqual(flat(goldAt(fair, alt, 0.5, g)), flat(createGold()), `${alt}°`);
    for (const n of NAMES) {
        const w = { ...fair, [n]: 1 };
        for (const alt of [-3, 0, 5]) { goldAt(w, alt, 0, g); assert.ok(n === 'winter' ? g.k < 0.5 : g.k === 0 && g.glow[0] === 0, `${n} at ${alt}°`); }
    }
    for (const dawn of [0, 1]) {
        let last = flat(goldAt(fair, -10, dawn, g));
        for (let alt = -9.75; alt < 17; alt += 0.25) {
            const now = flat(goldAt(fair, alt, dawn, g));
            now.forEach((v, i) => assert.ok(Math.abs(v - last[i]) < 0.17, `value ${i} at ${alt}°: ${last[i]} → ${v}`));
            last = now;
        }
    }
    const eve = [...goldAt(fair, 2, 0, g).glow], morn = goldAt(fair, 2, 1, g).glow;
    assert.ok(morn[2] / morn[0] > eve[2] / eve[0] && eve[0] > 2 * eve[1]);
});

test('the rain bends the finished picture, and its rings are one function for the ground and its reflections', () => {
    assert.match(STREAK_FRAG, /textureLod\(tPic,/);
    assert.match(RINGS_CHUNK, /vec3 rings\(vec2 p, float k, float t\)/);
    for (const s of [SHEETS_CHUNK, RINGS_CHUNK, STREAK_VERT, STREAK_FRAG]) assert.equal((s.match(/\{/g) ?? []).length, (s.match(/\}/g) ?? []).length);
});

test('the sea: as steep as Cox and Munk measured, all of its ripples before the wind, as much of it white as Monahan counted; a lake is a mirror in light air', () => {
    const body = (name) => SEA_CHUNK.match(new RegExp(`float ${name}\\([^)]*\\) \\{ return ([^;]*);`))[1], mix = (a, b, t) => a + (b - a) * t;
    const slope = new Function('U', 'fetch', 'sea', 'mix', 'max', `return ${body('seaSlope')}`), at = (U, fetch, sea) => slope(U, fetch, sea, mix, Math.max);
    for (const U of [0.2, 5, 14]) assert.ok(Math.abs(at(U, 1, 1) - (0.003 + 0.00512 * U)) < 0.0004, `${U} m/s: ${at(U, 1, 1)}`);
    assert.ok(at(1.2, 1, 0) < 0.001 && at(5, 1, 0) > 0.003 && at(5, 1, 0) < 0.2 * at(5, 1, 1) && at(5, 0.1, 0) < 0.12 * at(5, 1, 0), 'lakes and ponds');
    // (render: clean = exp(-slope / 0.0064) of what is mirrored stays.)
    assert.ok(Math.exp(-at(2.5, 1, 0) / 0.0064) > 0.7 && Math.exp(-at(6, 1, 0) / 0.0064) > 0.4, 'a hill over a lake still stands in it in a breeze');
    // A pattern read at p/size + w runs against w, which is the way the wind comes from: every train must add it, whatever way its tile is turned.
    assert.equal([...SEA_CHUNK.matchAll(/[pq] \/ (13\.0|8\.3|47\.0|71\.0|2\.9) \+ (\d\.\d \* )?w\b/g)].length, 5, 'before the wind');
    // The tiles are turned against each other and bent, or one patch of waves stands in rows: only turned ones share a scale's weight.
    for (const m of SEA_CHUNK.matchAll(/mat2\(([-\d.]+), ([-\d.]+), ([-\d.]+), ([-\d.]+)\)/g)) { const [a, b, c, d] = m.slice(1).map(Number); assert.ok(Math.abs(a * d - b * c - 1) < 0.01 && Math.min(Math.abs(a), Math.abs(b)) > 0.3, 'a turn, and no quarter one'); }
    assert.match(SEA_CHUNK, /q = p \+ vec2\([\d.]+, [\d.]+\) \* \(g - 0\.48\)/);
    assert.match(SEA_CHUNK, /3\.84e-6 \* pow\(max\(U, 0\.0\), 3\.41\)/);
    for (const s of [SEA_CHUNK, HALO_CHUNK]) assert.equal((s.match(/\{/g) ?? []).length, (s.match(/\}/g) ?? []).length);
});

test('snow, frost and ice on the land: the snow line, white frost where no Sun was, puddles with a lid', () => {
    assert.match(TERRAIN_FRAG, /if \(uHoar\.y < 9e4 && up > -260\.0\) lies = max\(lies,/);
    assert.match(TERRAIN_FRAG, /uHoar\.x \* hoarLeft\(shadow\)/);
    assert.match(TERRAIN_FRAG, /if \(uHoar\.z > 0\.0\)[\s\S]*?stand \*= 1\.0 - uHoar\.z;/);
    assert.match(BUILDING_FRAG, /max\(uSnow, 0\.5 \* uHoar\.x \* hoarLeft\(key\)\)/);
    // The grain of the ground comes with the first site only, which the next may overtake before it is shown.
    const js = readFileSync(new URL('../js/render/scenery.js', import.meta.url), 'utf8');
    assert.ok(js.indexOf('tile = data.site?.detail ?? tile;') < js.indexOf('if (building || data.id !== id) return;') && /tile \? grainOf\(tile\) : null/.test(js));
    assert.match(js, /const dt = clamp\(\(fi\.timeS \|\| 0\) - lastS, 0, 0\.1\), wd =/, 'ripples by the clock, not by the screen');
});

test('deep winter: streets white and water ice only in a real frost, the sea last; snow streams in the wind, crystals hang in the calm', () => {
    const f = (o) => frostOf({ ...W, windMs: 3, ...o }, {}), all = (k) => Object.values(k);
    assert.ok(all(frostOf(null, {})).every((v) => v === 0) && all(f({})).every((v) => v === 0) && all(f({ tempC: 32, windMs: 20, low: 1 })).every((v) => v === 0), 'elsewhere nothing');
    assert.equal(f({ snowDepthM: 0.03, tempC: -9 }).deep, 0, 'a dusting stays patchy');
    assert.equal(f({ snowDepthM: 0.4, tempC: 0 }).deep, 0, 'and so does thawing snow');
    assert.equal(f({ snowDepthM: 0.4, tempC: -9 }).deep, 1);
    // Days of frost, where the hours have been counted, say more than the moment.
    assert.deepEqual([f({ tempC: 2, ice: 1, seaIce: 0.4 }).fresh, f({ tempC: 2, ice: 1, seaIce: 0.4 }).sea, f({ tempC: -9, ice: 0, seaIce: 0 }).fresh], [1, 0.4, 0]);
    assert.ok(f({ tempC: -5, humidity: 0.95, windMs: 0.5 }).hoar === 1 && f({ tempC: -5, humidity: 0.95, windMs: 6 }).hoar === 0 && f({ tempC: -5, humidity: 0.95, windMs: 0.5, rime: 0.2 }).hoar === 0.2);
    assert.deepEqual([-3, -9, -25].map((tempC) => [f({ tempC }).fresh, f({ tempC }).sea]), [[0, 0], [1, 0], [1, 1]]);
    const cold = { snowDepthM: 0.4, tempC: -20 };
    assert.ok(f(cold).blow === 0 && f({ ...cold, windMs: 7 }).blow > 0.2 && f({ ...cold, windMs: 13 }).blow === 1);
    assert.ok(f(cold).dust > 0.9 && f({ ...cold, windMs: 9 }).dust === 0 && f({ ...cold, low: 0.9 }).dust === 0, 'diamond dust: calm, clear and very cold');
    assert.ok(f(cold).ice > 0.9 && f({ ...cold, tempC: -8, high: 0.5 }).ice > 0.3 && f({ ...cold, low: 0.9 }).ice === 0, 'a halo needs ice and a Sun');
    for (let tempC = -30; tempC < 10; tempC++) for (const v of all(f({ tempC, snowDepthM: 0.1, windMs: 6, high: 0.3 }))) assert.ok(v >= 0 && v <= 1);
});

test('the side suns stand where Bravais puts them, and all of the winter is behind its own uniforms', () => {
    // (iceHalo's own formula: 21.8 degrees off a Sun at the horizon, farther out as it climbs.)
    const n2 = Number(HALO_CHUNK.match(/max\(([\d.]+) - sun\.z \* sun\.z/)[1]), side = (h) => { const a = h * Math.PI / 180; return 2 * Math.asin(Math.sqrt(n2 - Math.sin(a) ** 2) / Math.cos(a) / 2) * 180 / Math.PI - 60; };
    assert.ok(Math.abs(side(0) - 21.8) < 0.2 && Math.abs(side(30) - 28) < 1.5 && side(45) > side(30), `${side(0)} ${side(30)} ${side(45)}`);
    for (const s of [WINTER_CHUNK, HALO_CHUNK]) assert.equal((s.match(/\{/g) ?? []).length, (s.match(/\}/g) ?? []).length);
    for (const s of [TERRAIN_FRAG, BUILDING_FRAG, TOWN_FRAG]) assert.equal(s.split('uniform vec4 uFrost;').length, 2, 'declared once');
    assert.match(BUILDING_FRAG, /if \(uFrost\.x > 0\.0\) wall = rimed\(/);
    assert.match(TERRAIN_FRAG, /if \(uFrost\.x > 0\.0 && snow > 0\.0\)/);
    assert.match(TOWN_VERT, /\(vMat\.x == 16 \|\| vMat\.x == 17\) && uFrost\.x <= aN\.w \? vec4\(2\.0/, 'drifts and icicles are not there in summer');
});
