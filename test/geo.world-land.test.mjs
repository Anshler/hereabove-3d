// The ground of the other worlds (js/geo/world-land.js): the map's own way of counting, the size laws of craters and stones, the stones' shapes, and what
// stands round the landing sites of Mars.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ball, CRATER_N, cratersOf, EYE_M, farHeight, LANDS, LAY, landAt, layR, layV, REACH_M, skylineOf, STONE_N, stoneMesh, stonesPerM2, stoneSteps, FAR_MOST } from '../js/geo/world-land.js';
import { MARS_SITES } from '../js/astro/mars-clock.js';
import { LAND_FRAG } from '../js/render/shaders/world-ground.glsl.js';

const stones = (L, most) => { const g = stoneSteps(L, most); let s; do s = g.next(); while (!s.done); return s.value; };
const off = (s) => Math.hypot(s[0], s[1]);

test('the map counts from the feet to the hills, and back', () => {
    assert.equal(layV(0), 0);
    assert.ok(Math.abs(layV(REACH_M) - 1) < 1e-4);
    for (let r = 0.3, last = 0; r < REACH_M; r *= 1.3) { assert.ok(layV(r) > last); last = layV(r); assert.ok(Math.abs(layR(last) / r - 1) < 1e-6, `${r}`); }
    assert.ok(LAND_FRAG.includes(String(LAY.near)) && LAND_FRAG.includes(String(LAY.far)), 'the shader counts alike');
});

test('a place is always the same place, and another one another', () => {
    const a = landAt('moon', 12.34, 56.7), b = landAt('moon', 12.34, 56.7), c = landAt('moon', -40, 3);
    assert.deepEqual(a, b);
    assert.notDeepEqual(a.far, c.far);
    assert.deepEqual(cratersOf(a), cratersOf(b));
    assert.deepEqual(stones(a, 2000), stones(b, 2000));
});

test('craters: every doubling of size takes a like share of the ground, and one never stands in one', () => {
    for (const id of ['moon', 'mercury']) {
        const c = cratersOf(landAt(id, 3, 4)), shares = [];
        for (let i = 0; i < c.length; i += CRATER_N) assert.ok(Math.hypot(c[i], c[i + 1]) > 1.9 * c[i + 2] && c[i + 3] > 0 && c[i + 3] <= 1, 'not about the eye');
        for (const D of [3.28, 13.1, 52.5]) {
            // (Within a fifth of how far they are followed, where none is left out yet.)
            const R = 22 * D;
            let area = 0;
            for (let i = 0; i < c.length; i += CRATER_N) if (Math.hypot(c[i], c[i + 1]) < R && c[i + 2] * 2 <= D && c[i + 2] * 2 > D / 2) area += Math.PI * c[i + 2] ** 2;
            shares.push(area / (Math.PI * R * R));
        }
        for (const s of shares) assert.ok(s > 0.35 * LANDS[id].craters.share && s < 2.2 * LANDS[id].craters.share, `${id} ${shares}`);
    }
    assert.equal(cratersOf(landAt('venus', 0, 0)).length, 0);
});

test('stones: as many as there is room for, nearest first, by their law, none in one’s face', () => {
    for (const id of ['moon', 'mercury', 'mars', 'venus']) for (const most of [900, 9000]) {
        const L = landAt(id, 20, 30), s = stones(L, most);
        assert.ok(s.length > 0.3 * most && s.length < 1.35 * most, `${id} ${s.length}`);
        for (let i = 0; i < s.length; i++) {
            if (i) assert.ok(off(s[i]) >= off(s[i - 1]) - 1e-9);
            assert.ok(off(s[i]) > 1 && s[i][2] <= L.stones.max && s[i][2] >= 0.0069 && Math.abs(s[i][STONE_N] - off(s[i])) < 1e-9);
            if (s[i][2] > 0.5) assert.ok(off(s[i]) > 6 * s[i][2] - 1e-9);
        }
    }
    // The Surveyors' power law; Golombek & Rapp's share of ground under rock.
    assert.ok(Math.abs(stonesPerM2(LANDS.moon.stones, 0.1) / stonesPerM2(LANDS.moon.stones, 1) / 10 ** 2.1 - 1) < 0.03);
    const law = { law: 'rock', k: 0.07 };
    let share = 0;
    for (let a = 0.02; a < 4; a *= 1.02) share += (stonesPerM2(law, a) - stonesPerM2(law, a * 1.02)) * Math.PI / 4 * (a * 1.01) ** 2;
    assert.ok(Math.abs(share / (0.07 * Math.exp(-(1.79 + 0.152 / 0.07) * 0.02)) - 1) < 0.05, `${share}`);
});

test('a stone is a whole body: closed, its faces outward, about as wide as it says and lower than wide', () => {
    for (const id of ['moon', 'mercury', 'mars', 'venus']) for (let seed = 1; seed < 6; seed++) {
        const m = stoneMesh(LANDS[id].shape, seed, 2), P = m.position, edges = new Map();
        let volume = 0, wide = 0, high = 0;
        for (let t = 0; t < m.index.length; t += 3) {
            const [a, b, c] = [m.index[t], m.index[t + 1], m.index[t + 2]], A = P.subarray(3 * a), B = P.subarray(3 * b), C = P.subarray(3 * c);
            volume += (A[0] * (B[1] * C[2] - B[2] * C[1]) + A[1] * (B[2] * C[0] - B[0] * C[2]) + A[2] * (B[0] * C[1] - B[1] * C[0])) / 6;
            for (const [u, v] of [[a, b], [b, c], [c, a]]) { const k = u < v ? `${u}:${v}` : `${v}:${u}`; edges.set(k, (edges.get(k) ?? 0) + (u < v ? 1 : -1)); }
        }
        for (let i = 0; i < P.length; i += 3) { wide = Math.max(wide, Math.hypot(P[i], P[i + 1])); high = Math.max(high, Math.abs(P[i + 2])); assert.ok(Math.abs(Math.hypot(m.normal[i], m.normal[i + 1], m.normal[i + 2]) - 1) < 1e-5); }
        assert.ok([...edges.values()].every((n) => n === 0), 'closed');
        assert.ok(volume > 0.02, 'outward');
        assert.ok(wide > 0.3 && wide < 0.72 && high < wide, `${id} ${wide} ${high}`);
    }
    assert.equal(ball(3).index.length / 3, 1280);
});

test('round the landing sites stands what stands there: Mount Sharp south-east of Curiosity, the Twin Peaks west-south-west of Pathfinder, nothing about Opportunity', () => {
    const line = (site) => { const s = MARS_SITES.find((m) => m.id === site); return skylineOf(landAt('mars', s.latDeg, s.lonDeg, site), new Float32Array(720)); };
    const peak = (l) => { let k = 0; l.forEach((v, i) => { if (v > l[k]) k = i; }); return { az: k / 2, alt: l[k] }; };
    const gale = peak(line('gale')), ares = peak(line('ares'));
    assert.ok(Math.abs(gale.az - 142) < 14 && gale.alt > 5 && gale.alt < 10, JSON.stringify(gale));
    assert.ok(Math.abs(ares.az - 245) < 12 && ares.alt > 1 && ares.alt < 3, JSON.stringify(ares));
    assert.ok(peak(line('meridiani')).alt < 0.8);
    for (const s of MARS_SITES) assert.ok(landAt('mars', s.latDeg, s.lonDeg, s.id).far.length <= FAR_MOST);
});

test('open ground between the hills: nowhere are they a wall, nor do they hide what stands twelve degrees up', () => {
    for (const id of ['moon', 'mercury', 'venus', 'mars']) for (let i = 0; i < 12; i++) {
        const l = skylineOf(landAt(id, -55 + 10 * i, 29 * i), new Float32Array(360));
        assert.ok(Math.max(...l) < 12, `${id} ${Math.max(...l)}`);
        assert.ok(l.filter((v) => v < 1).length > 60, `${id}: ${l.filter((v) => v < 1).length}° open`);
    }
    const f = { x: 0, y: 5000, a: 800, b: 800, turn: 0, h: 300, layered: 0, ring: 0 };
    assert.equal(farHeight(f, 0, 5000), 300);
    assert.equal(farHeight(f, 0, 0), 0);
    assert.ok(EYE_M > 1.5 && EYE_M < 1.9);
});
