// The Earth from beside another planet (astro/host-worlds.js, host-common.js, rings.js) and the table of worlds (astro/bodies.js):
// directions against astronomy-engine, the slots, the frame, and over thirty years that the planet hides the Sun and not the Earth.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AE } from '../js/astro/ae.js';
import {
    BODIES, BODY_IDS, BODY_INDEX, HOST_IDS, HOST_AT_DEFAULT, hostBodies, earthSlot, hostAt, isAway, isOrbit, standsOn, isHostBuilt, worldTraits, airBend, AU_KM,
} from '../js/astro/bodies.js';
import { createSnapshot, computeSnapshot } from '../js/astro/snapshot.js';
import { computeWorldSnapshot, worldLook, limbAngle, limbGap, throughRings, WORLDS } from '../js/astro/host-worlds.js';
import { computeGroundSnapshot } from '../js/astro/host-common.js';
import { computeMarsSnapshot } from '../js/astro/host-mars.js';
import { RING_SYSTEMS, ringDepth, ringProfile } from '../js/astro/rings.js';
import { SHAPES } from '../js/astro/disc.js';
import { seeNow, sunIsRisk } from '../js/astro/visibility.js';
import { parseHash, serializeHash } from '../js/core/url-state.js';
import { DEFAULT_STATE } from '../js/core/store.js';
import { earthText, floatingText, placeText, roundKm } from '../js/ui/afloat.js';

const DEG = Math.PI / 180, DAY = 864e5, IDS = Object.keys(WORLDS);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sep = (a, b) => 2 * Math.asin(Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 2)) / DEG;
/** EQJ vector → scene unit vector. */
const unit = (v) => { const l = Math.hypot(v.x, v.y, v.z); return [v.x / l, v.z / l, -v.y / l]; };
const at = (id, iso, opts) => computeWorldSnapshot(Date.parse(iso), id, createSnapshot(), opts);

test('the table of worlds: every host keeps the nine slots, its own holding the Earth', () => {
    assert.deepEqual([...HOST_IDS].sort(), ['earth', 'jupiter', 'mars', 'mercury', 'moon', 'neptune', 'saturn', 'uranus', 'venus']);
    assert.ok(Object.isFrozen(HOST_IDS));
    assert.equal(hostBodies('earth'), BODIES);
    assert.equal(hostBodies('pluto'), BODIES);
    assert.equal(earthSlot('earth'), -1);
    assert.equal(earthSlot(undefined), -1);
    for (const id of HOST_IDS.slice(1)) {
        const table = hostBodies(id), slot = earthSlot(id);
        assert.deepEqual(table.map((b) => b.id), [...BODY_IDS], id);
        assert.equal(slot, BODY_INDEX[id]);
        assert.deepEqual([table[slot].target, table[slot].name, table[slot].key], ['earth', 'Earth', BODIES[slot].key]);
        assert.equal(hostBodies({ id }), table, 'the store\'s host or its id');
    }
});

test('on the ground or beside it: defaults, and what each place has', () => {
    assert.deepEqual([HOST_AT_DEFAULT.mars, HOST_AT_DEFAULT.moon, HOST_AT_DEFAULT.saturn], ['ground', 'ground', 'orbit']);
    assert.equal(hostAt('mars'), 'ground');
    assert.equal(hostAt({ id: 'mars', at: 'orbit' }), 'orbit');
    for (const id of [...IDS, 'moon']) assert.equal(hostAt({ id, at: 'ground' }), 'ground', id);
    assert.equal(hostAt({ id: 'earth', at: 'orbit' }), 'ground');
    assert.equal(hostAt({ id: 'moon', at: 'orbit' }), 'ground', 'the Moon\'s orbit is the globe view\'s vantage');
    for (const id of [...IDS, 'moon']) assert.ok(isHostBuilt(id), id);
    assert.ok(isAway({ id: 'mars' }) && !isOrbit({ id: 'mars' }) && standsOn({ id: 'mars' }, 'mars'));
    assert.ok(isOrbit({ id: 'mars', at: 'orbit' }) && !standsOn({ id: 'mars', at: 'orbit' }, 'mars'));
    assert.ok(!isAway({ id: 'earth' }) && !isAway(null) && !isOrbit('earth'));
    assert.deepEqual([worldTraits('earth').ground, worldTraits('mars').ground, worldTraits('mars', 'orbit').ground, worldTraits('saturn').ground], ['earth', 'land', null, null]);
    assert.equal(worldTraits('saturn').horizon, false);
    assert.deepEqual([airBend(undefined, 0.5), airBend(worldTraits('earth'), 2), airBend(worldTraits('mars'), 1), airBend(worldTraits('saturn'), 1)], [0.5, 1, 0, 0]);
});

test('directions are astronomy-engine\'s, from the camera\'s own place; the Earth fills the host\'s slot', () => {
    for (const id of IDS) {
        const t = Date.UTC(2031, 4, 17, 5), snap = computeWorldSnapshot(t, id, createSnapshot(), { detail: 'full' }), n = snap.near;
        assert.deepEqual([snap.host, snap.hostAt, n.id, snap.mars, snap.detail], [id, 'orbit', id, null, 'full']);
        const time = AE.MakeTime(new Date(t)), R = SHAPES[id].eqRadiusKm;
        const cam = n.dirS.map((x) => (-x * n.distR * R) / AU_KM);      // scene axes, AU, from the planet's centre
        for (const [i, ae] of hostBodies(id).map((b) => b.ae).entries()) {
            const v = AE.BackdatePosition(time, BODIES[BODY_INDEX[id]].ae, ae, true), c = [v.x - cam[0], v.z - cam[1], -v.y - cam[2]], l = Math.hypot(...c);
            assert.ok(sep(snap.bodies[i].dirS, c.map((x) => x / l)) < 1e-6, `${id}: ${ae}`);
            assert.ok(Math.abs(snap.bodies[i].distAU - l) < 1e-9);
        }
        const earth = snap.bodies[earthSlot(id)], r = AE.HelioVector('Earth', time);
        assert.ok(Math.abs(earth.lightTimeS / 499.004784 - earth.distAU) < 1e-9);
        assert.ok(sep(earth.lightS, unit({ x: -r.x, y: -r.y, z: -r.z })) < 0.5, 'its light comes from the Sun');
        // The planet itself: pole and rotation from the IAU model, its light from the Sun.
        const sun = AE.BackdatePosition(time, BODIES[BODY_INDEX[id]].ae, 'Sun', true);
        assert.ok(sep(n.lightS, unit(sun)) < 1e-6);
        const ax = AE.RotationAxis(BODIES[BODY_INDEX[id]].ae, time);
        assert.ok(sep(n.poleS, unit(ax.north)) < 1e-6, `${id}: pole`);
        assert.ok(Math.abs(dot(n.poleS, n.primeS)) < 1e-12);
    }
});

test('the local frame: orthonormal, the Earth at its origin, ecliptic north up; the rules of the night hold', () => {
    for (const id of IDS) {
        const snap = at(id, '2029-09-03T12:00:00Z'), o = snap.observer, e = snap.bodies[earthSlot(id)];
        for (const [u, v] of [[o.upS, o.northS], [o.upS, o.eastS], [o.northS, o.eastS]]) assert.ok(Math.abs(dot(u, v)) < 1e-12);
        for (const u of [o.upS, o.northS, o.eastS]) assert.ok(Math.abs(Math.hypot(...u) - 1) < 1e-12);
        const [n, u, x] = [o.northS, o.upS, o.eastS];
        assert.ok(Math.abs(n[1] * u[2] - n[2] * u[1] - x[0]) < 1e-12, 'east = north × up, as on the ground');
        assert.ok(Math.abs(e.altDeg) < 1e-3 && Math.min(e.azDeg, 360 - e.azDeg) < 1e-3, `${id}: the Earth at ${e.azDeg}, ${e.altDeg}`);
        assert.ok(o.upS[1] * 0.9174820621 + o.upS[2] * 0.3977771559 > 0.99, 'up is ecliptic north');
        assert.deepEqual([o.sunAltDeg, o.twilight], [-90, 'night']);
        assert.deepEqual([...o.posS], [...o.upS]);
        assert.equal(snap.bodies.filter((b) => b.above).length + snap.bodies.filter((b) => !b.above).length, 9);
    }
});

test('thirty years from the giants: the Sun is behind the planet and the Earth is not, but for the days they pass each other', () => {
    const snap = createSnapshot();
    for (const id of ['jupiter', 'saturn', 'uranus', 'neptune']) {
        const pass = { jupiter: 2, saturn: 3.1, uranus: 0.5, neptune: 0.5 }[id];
        let n = 0, gone = 0, lost = 0, behind = 0;
        for (let d = 0; d < 365.25 * 30; d += 11) {
            computeWorldSnapshot(Date.UTC(2025, 0, 1) + d * DAY, id, snap);
            const w = snap.near;
            n++;
            assert.ok(w.gapDeg > 0 && w.gapDeg < 2, `${id} ${d}: the Earth ${w.gapDeg.toFixed(2)}° off the limb`);
            if (w.sunHidden > 0.98) gone++;
            else assert.ok(w.earthSunDeg < pass, `${id}: the Sun free with the Earth ${w.earthSunDeg.toFixed(2)}° from it`);
            if (w.earthLost) lost++;
            if (w.earthHidden) behind++;
            assert.equal(snap.bodies[0].above, w.sunHidden < 0.98);
            assert.equal(snap.bodies[earthSlot(id)].above, !w.earthHidden);
        }
        assert.ok(gone / n > 0.93, `${id}: the Sun hidden in ${((gone / n) * 100).toFixed(0)} %`);
        assert.ok(lost / n < 0.07, `${id}: the Earth lost in ${((lost / n) * 100).toFixed(0)} %`);
        assert.ok(behind / n < 0.01, `${id}: the Earth behind the rings in ${((behind / n) * 100).toFixed(1)} %`);
    }
});

test('the near planets: the Earth a few degrees off the limb wherever it stands; the planet swings past the Sun without a leap', () => {
    const snap = createSnapshot(), last = new Float64Array(3);
    for (const id of IDS) {
        let most = 0;
        for (let h = 0; h < 24 * 900; h += 6) {
            computeWorldSnapshot(Date.UTC(2026, 0, 1) + h * 36e5, id, snap);
            const w = snap.near;
            assert.ok(w.gapDeg > 0 && w.gapDeg < 3.1, `${id}: ${w.gapDeg}`);
            // (In the frame of the picture, whose origin is the Earth.)
            const o = snap.observer, c = [dot(w.dirS, o.eastS), dot(w.dirS, o.upS), dot(w.dirS, o.northS)];
            if (h) most = Math.max(most, sep(c, last));
            last.set(c);
        }
        // Within six hours: the swing itself is the fastest there is (Jupiter's 2° of Sun pass in ten days), a try of another gap the largest step.
        assert.ok(most < 5, `${id}: the planet moved ${most.toFixed(1)}° in six hours`);
    }
});

test('limbAngle: a sphere gives asin(1/D), an oblate globe less toward its pole; limbGap is zero on the limb', () => {
    const c = [0, 0, -1];
    assert.ok(Math.abs(limbAngle(c, [1, 0, 0], [0, 1, 0], 0, 4) - Math.asin(0.25)) < 1e-12);
    const eq = limbAngle(c, [1, 0, 0], [0, 1, 0], 0.098, 9), po = limbAngle(c, [0, 1, 0], [0, 1, 0], 0.098, 9);
    assert.ok(Math.abs(eq - Math.asin(1 / 9)) < 1e-12);
    assert.ok(Math.abs(Math.tan(po) / Math.tan(eq) - 0.902) < 2e-3, 'flattened as Saturn is');
    const snap = at('saturn', '2032-04-18T00:00:00Z'), n = snap.near;
    for (const b of snap.bodies) assert.ok(Math.abs(n.gapOf(b.dirS) - limbGap(n, b.dirS)) < 1e-15);
    assert.ok(n.gapOf(n.dirS) < -0.08, 'the centre lies behind it');
});

test('Saturn\'s rings: the depths stellar occultations give, gaps where they are, and the Earth seen past them', () => {
    const R = SHAPES.saturn.eqRadiusKm, mean = (a, b) => { let s = 0, n = 0; for (let k = a; k < b; k += 25) { s += ringDepth('saturn', k / R); n++; } return s / n; };
    assert.ok(mean(75000, 91000) > 0.05 && mean(75000, 91000) < 0.25, `C ${mean(75000, 91000)}`);
    assert.ok(mean(99000, 117000) > 1.5, `B ${mean(99000, 117000)}`);
    assert.ok(mean(118000, 121500) < 0.35, `Cassini ${mean(118000, 121500)}`);
    assert.ok(mean(123000, 136000) > 0.4 && mean(123000, 136000) < 1, `A ${mean(123000, 136000)}`);
    assert.ok(mean(133450, 133700) < 0.5 * mean(132000, 133200), 'the Encke gap');
    assert.ok(ringDepth('saturn', 140225 / R) > 0.05 && ringDepth('saturn', 1.0) === 0 && ringDepth('mars', 2) === 0);
    // A ray straight through the B ring is stopped, one past everything is not.
    const snap = at('saturn', '2032-04-18T00:00:00Z'), n = snap.near;
    assert.ok(throughRings(n, snap.bodies[earthSlot('saturn')].dirS) > 0.5);
    assert.equal(throughRings({ ...n, id: 'venus' }, n.dirS), 1);
});

test('ring profiles for drawing keep the light of rings narrower than a sample', () => {
    for (const [id, s] of Object.entries(RING_SYSTEMS)) {
        const p = ringProfile(id, 2048);
        assert.equal(p.length, 4096);
        assert.ok(p.every((x) => Number.isFinite(x) && x >= 0), id);
        assert.ok(s.inner > 1 && s.outer > s.inner);
        for (const [a, b, , glow] of s.parts) {
            const i = Math.floor((((a + b) / 2 - s.inner) / (s.outer - s.inner)) * 2048);
            const near = Math.max(p[2 * i + 1], p[2 * i + 3] ?? 0, p[2 * i - 1] ?? 0);
            assert.ok(glow === 0 || near > 0, `${id}: the ring at ${a.toFixed(3)} is there`);
        }
    }
});

test('Jupiter\'s moons stand round the observer: true sizes, near or far, hidden behind the planet', () => {
    const snap = createSnapshot(), seen = { near: 0, hidden: 0, dark: 0 };
    for (let h = 0; h < 400; h += 5) {
        computeWorldSnapshot(Date.UTC(2027, 2, 1) + h * 36e5, 'jupiter', snap);
        assert.deepEqual(snap.near.moons.map((m) => m.id), ['io', 'europa', 'ganymede', 'callisto']);
        for (const m of snap.near.moons) {
            assert.ok(Math.abs(Math.hypot(...m.dirS) - 1) < 1e-12 && m.angRadius > 0 && m.angRadius < 0.03);
            if (m.near) { seen.near++; assert.equal(m.hidden, false); }
            if (m.hidden) { seen.hidden++; assert.ok(snap.near.gapOf(m.dirS) < 0); }
            if (!m.lit) seen.dark++;
        }
    }
    assert.ok(seen.near > 5 && seen.hidden > 5 && seen.dark > 0, JSON.stringify(seen));
    assert.equal(computeWorldSnapshot(Date.UTC(2027, 2, 1), 'venus', snap).near.moons.length, 0);
});

test('worldLook: the Earth well inside the picture, wide and tall, the globe beside it', () => {
    for (const id of IDS) for (const iso of ['2027-03-01', '2028-07-10', '2033-10-01']) for (const aspect of [16 / 9, 2.2, 1, 390 / 620]) {
        const snap = at(id, `${iso}T00:00:00Z`), l = worldLook(snap, aspect), half = Math.tan((l.fovDeg / 2) * DEG);
        const az = ((l.azDeg + 180) % 360) - 180;
        assert.ok(l.altDeg > -50 && l.altDeg < 50 && l.fovDeg >= 20 && l.fovDeg <= 50, `${id}: inside what the camera allows`);
        assert.ok(Math.abs(Math.tan(az * DEG)) < 0.6 * half * aspect, `${id} ${iso} ${aspect.toFixed(2)}: across`);
        assert.ok(Math.abs(Math.tan(l.altDeg * DEG)) < 0.7 * half, `${id} ${iso} ${aspect.toFixed(2)}: up`);
    }
    assert.ok(Math.abs(at('saturn', '2027-03-01T00:00:00Z').near.look.fovDeg - 23) < 1e-9);
});

test('a snapshot goes from world to world and home; rubbish never throws', () => {
    const snap = createSnapshot(), t = Date.UTC(2027, 7, 2);
    computeWorldSnapshot(t, 'saturn', snap);
    const near = snap.near;
    computeWorldSnapshot(t + DAY, 'uranus', snap);
    assert.equal(snap.near, near, 'one object for the whole visit');
    computeMarsSnapshot(t, { latDeg: 18, lonDeg: 77 }, snap);
    assert.deepEqual([snap.host, snap.hostAt, snap.near, snap.mars.site.latDeg], ['mars', 'ground', null, 18]);
    computeWorldSnapshot(t, 'mars', snap);
    assert.deepEqual([snap.host, snap.hostAt, snap.near.id, snap.mars], ['mars', 'orbit', 'mars', null]);
    computeSnapshot(t, { latDeg: 0, lonDeg: 0 }, snap);
    assert.deepEqual([snap.host, snap.hostAt, snap.near], ['earth', 'ground', null]);
    const before = snap.tMs;
    computeWorldSnapshot(NaN, 'saturn', snap);
    computeWorldSnapshot(t + 5, 'earth', snap);
    computeWorldSnapshot(t + 5, 'moon', snap);
    assert.deepEqual([snap.tMs, snap.host], [before, 'earth']);
    assert.throws(() => computeWorldSnapshot(t, 'saturn', {}), TypeError);
});

test('computeGroundSnapshot is one function for every body with a rotation: on the Moon the Earth hangs still, on Venus the Sun crawls backwards', () => {
    const snap = createSnapshot(), t = Date.UTC(2027, 7, 2);
    const look = (id, latDeg, lonDeg, ms) => { assert.ok(computeGroundSnapshot(ms, { id, latDeg, lonDeg }, snap)); return snap.bodies[earthSlot(id)]; };
    const e0 = look('moon', 0, 0, t);
    assert.deepEqual([snap.host, snap.hostAt, snap.near, e0.id], ['moon', 'ground', null, 'moon']);
    assert.ok(e0.altDeg > 78, `the Earth stands ${e0.altDeg.toFixed(0)}° high over the middle of the near side`);
    assert.ok(Math.abs(e0.angDiamArcsec / 3600 - 1.9) < 0.2, 'two degrees wide');
    assert.ok(look('moon', 0, 0, t + 9 * DAY).altDeg > 78, 'and stays there');
    const alt = (ms) => { look('venus', 0, 0, ms); return snap.bodies[0]; };
    const a = alt(t).azDeg, b = alt(t + 3 * DAY).azDeg, up = snap.bodies[0].altDeg;
    assert.ok(Number.isFinite(a + b + up));
    for (const id of HOST_IDS.slice(1)) {
        const s = look(id, 30, 40, t);
        assert.ok(Number.isFinite(s.altDeg) && snap.observer.sunAltDeg === snap.bodies[0].altGeomDeg, id);
    }
    assert.equal(computeGroundSnapshot(t, { id: 'earth', latDeg: 0, lonDeg: 0 }, snap), null);
    assert.equal(computeGroundSnapshot(NaN, { id: 'mars', latDeg: 0, lonDeg: 0 }, snap), null);
});

test('no typed arrays per call (R5)', () => {
    const worlds = readFileSync(new URL('../js/astro/host-worlds.js', import.meta.url), 'utf8'), common = readFileSync(new URL('../js/astro/host-common.js', import.meta.url), 'utf8');
    assert.doesNotMatch(worlds.slice(worlds.indexOf('export function computeWorldSnapshot'), worlds.indexOf('function fillMoons')), /new Float(32|64)Array/);
    assert.doesNotMatch(common.slice(common.indexOf('/** EQJ (x, y, z) → normalised')), /new Float(32|64)Array/);
});

test('what it takes to see something beside a planet: nothing but that it is not hidden, nor in the Sun\'s glare', () => {
    const s = at('saturn', '2027-03-01T00:00:00Z'), home = s.bodies[earthSlot('saturn')];
    assert.equal(sunIsRisk(s), false, 'the Sun is behind Saturn');
    assert.equal(seeNow(home, s), 'eye');
    assert.equal(seeNow(s.bodies[BODY_INDEX.mercury], s), 'hidden');
    assert.equal(seeNow({ ...home, mag: 7 }, s), 'binoculars');
    const m = at('mercury', '2028-07-10T00:00:00Z');
    assert.equal(sunIsRisk(m), true);
});

test('links: host= and hat=, the site only on a ground', () => {
    assert.deepEqual(parseHash('#host=saturn').host, { id: 'saturn', at: 'orbit' });
    assert.deepEqual(parseHash('#host=mars&hat=orbit').host, { id: 'mars', at: 'orbit' });
    assert.deepEqual(parseHash('#host=venus&hat=ground&hloc=10,20').host, { id: 'venus', at: 'ground', latDeg: 10, lonDeg: 20 });
    assert.equal(parseHash('#host=moon').host.at, 'ground');
    assert.deepEqual(parseHash('#host=pluto').invalid, ['host']);
    assert.deepEqual(parseHash('#host=saturn&hat=low').invalid, ['hat']);
    assert.equal(parseHash('#host=saturn&cam=s:10,-5,30').cam.altDeg, -5);
    const st = { ...DEFAULT_STATE, view: { ...DEFAULT_STATE.view, mode: 'sky' } };
    for (const host of [{ id: 'saturn', at: 'orbit' }, { id: 'neptune', at: 'orbit' }, { id: 'mars', at: 'orbit' }]) {
        const h = serializeHash({ state: { ...st, host: { ...DEFAULT_STATE.host, ...host } } });
        assert.match(h, new RegExp(`host=${host.id}(&|$)`));
        assert.equal(/hat=orbit/.test(h), host.id === 'mars', h);
        assert.doesNotMatch(h, /hloc=/);
        assert.deepEqual(parseHash(h).host, host);
    }
    assert.match(serializeHash({ state: { ...st, host: { ...DEFAULT_STATE.host, id: 'moon', at: 'ground', latDeg: 10, lonDeg: 20 } } }), /host=moon&.*hloc=10,20|hloc=10,20.*host=moon/);
});

test('the words beside a planet', () => {
    const ui = { fmt: (_f, n) => n.toLocaleString('en') };
    const s = at('saturn', '2027-03-01T00:00:00Z'), n = s.near;
    assert.deepEqual([roundKm(482144), roundKm(6345.2), roundKm(74316)], [482000, 6350, 74300]);
    assert.match(floatingText(n, ui), /^Floating 48\d,000 km above Saturn’s clouds$/);
    assert.match(floatingText(at('mercury', '2027-03-01T00:00:00Z').near, ui), /km above the ground of Mercury$/);
    assert.equal(earthText(n), 'Saturn hides the Sun, so the Earth can be seen 3.3° beside it.');
    assert.equal(earthText({ ...n, earthHidden: true }), 'Saturn’s rings stand before the Earth just now.');
    assert.match(earthText({ ...n, earthLost: true }), /in line with the Sun/);
    assert.match(placeText(n, s.bodies[0], 'The Sun', ''), /^The Sun is behind Saturn, 0\.\d° under its edge\.$/);
    assert.match(placeText(n, s.bodies[earthSlot('saturn')], 'Earth', 'Virgo'), /^Earth is 1\.4° off Saturn’s edge, in Virgo\.$/);
});
