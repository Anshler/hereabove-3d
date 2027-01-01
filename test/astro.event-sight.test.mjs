// Tests for js/astro/event-sight.js and the events' own place-finding (js/astro/events.js eventAt, eventPlace).
import test from 'node:test';
import assert from 'node:assert/strict';
import { upcomingEvents, eventAt, eventPlace } from '../js/astro/events.js';
import { HIDDEN } from '../js/astro/event-sight.js';
import { createSnapshot, computeSnapshot } from '../js/astro/snapshot.js';
import { BODY_INDEX } from '../js/astro/bodies.js';

const HANOI = { latDeg: 21.0285, lonDeg: 105.8542, tz: 'Asia/Ho_Chi_Minh' };
const TROMSO = { latDeg: 69.65, lonDeg: 18.96, tz: 'Europe/Oslo' };
const FROM = Date.parse('2027-01-02T00:00:00Z');
const hanoi = upcomingEvents(HANOI, FROM, 365), tromso = upcomingEvents(TROMSO, FROM, 365);

test('every event says whether, when and where it is seen from here, or why not', () => {
    for (const e of [...hanoi, ...tromso]) {
        const id = `${e.kind} ${new Date(e.tMs).toISOString()}`;
        if (e.kind === 'equinox' || e.kind === 'solstice') { assert.equal(e.visibleHere, null, id); assert.equal(e.view, 'orbit', id); continue; }
        assert.equal(typeof e.visibleHere, 'boolean', id);
        if (e.visibleHere) assert.equal(e.hidden, null, id);
        else { assert.ok(HIDDEN.includes(e.hidden), `${id}: ${e.hidden}`); assert.equal(e.visibleMs, null, id); assert.notEqual(e.view, 'sky', id); }
    }
});

test('what is promised is there: up at that moment, where it is said to be, in a sky dark enough', () => {
    const snap = createSnapshot();
    let n = 0;
    for (const [list, site] of [[hanoi, HANOI], [tromso, TROMSO]]) {
        for (const e of list) {
            if (!e.visibleHere || !Number.isFinite(e.visibleMs) || !e.select || e.kind === 'solar-eclipse') continue;
            computeSnapshot(e.visibleMs, { elevM: 0, ...site }, snap, { detail: 'full' });
            const id = e.kind === 'conjunction' && e.bodyId === 'moon' ? 'moon' : e.kind === 'transit' ? 'sun' : e.select, b = snap.bodies[BODY_INDEX[id]];
            const say = `${e.title} ${new Date(e.visibleMs).toISOString()}`;
            assert.ok(Math.abs(b.altDeg - e.seeAltDeg) < 0.3, `${say}: ${b.altDeg.toFixed(1)}° against ${e.seeAltDeg.toFixed(1)}°`);
            assert.ok(b.altDeg > 0, say);
            if (!/eclipse|transit/.test(e.kind) && e.seeHow !== 'day') assert.ok(snap.observer.sunAltDeg < -2.5, `${say}: the Sun at ${snap.observer.sunAltDeg.toFixed(1)}°`);
            n++;
        }
    }
    assert.ok(n > 60, `${n} checked`);
});

test('the moment belongs to the event: the same night', () => {
    for (const e of hanoi) if (e.visibleHere && Number.isFinite(e.visibleMs)) assert.ok(Math.abs(e.visibleMs - e.tMs) < 15 * 3600e3, e.title);
});

test('a New Moon and a conjunction with the Sun are seen by nobody; the June full Moon does not rise in Tromsø', () => {
    assert.ok(hanoi.filter((e) => e.kind === 'moon-phase' && e.quarter === 0).every((e) => e.hidden === 'new'));
    assert.ok(hanoi.filter((e) => e.kind === 'conjunction' && e.conj).every((e) => e.hidden === 'sun'));
    const june = (list) => list.find((e) => e.kind === 'moon-phase' && e.quarter === 2 && new Date(e.tMs).getUTCMonth() === 5);
    assert.equal(june(tromso).hidden, 'down');
    assert.equal(june(hanoi).visibleHere, true);
    assert.match(june(hanoi).see, /^From here: /);
    assert.match(june(tromso).see, /^Not visible from here: /);
});

test('eventAt: the same event as seen from elsewhere, and null where a solar eclipse does not fall', () => {
    const total = hanoi.find((e) => e.kind === 'solar-eclipse' && e.eclipseKind === 'total');
    assert.equal(total.hidden, 'elsewhere');
    assert.equal(eventAt(total, HANOI), null);
    const luxor = eventAt(total, { latDeg: 25.69, lonDeg: 32.64, tz: 'Africa/Cairo' });
    assert.equal(luxor.kind, 'local-solar-eclipse');
    assert.deepEqual([luxor.eclipseKind, luxor.visibleHere, luxor.view], ['total', true, 'sky']);
    const moon = tromso.find((e) => e.hidden === 'down' && e.kind === 'moon-phase'), south = eventAt(moon, { latDeg: 41.9, lonDeg: 12.5, tz: 'Europe/Rome' });
    assert.deepEqual([south.id, south.visibleHere, south.view], [moon.id, true, 'sky']);
    assert.equal(moon.visibleHere, false, 'the event itself is not changed');
});

test('eventPlace: the nearest place that sees it well, else one that sees it at all, else null', () => {
    const eclipse = hanoi.find((e) => e.kind === 'lunar-eclipse' && !e.visibleHere);
    const places = [{ latDeg: 13.75, lonDeg: 100.5, tz: 'Asia/Bangkok' }, { latDeg: 21.3, lonDeg: -157.86, tz: 'Pacific/Honolulu' }, { latDeg: 34.05, lonDeg: -118.24, tz: 'America/Los_Angeles' }];
    const hit = eventPlace(eclipse, places);
    assert.ok(hit.index >= 1 && hit.event.visibleHere && hit.event.seeAltDeg > 20, JSON.stringify([hit.index, hit.event.seeAltDeg]));
    assert.equal(eventPlace(eclipse, [places[0]]), null);
    const t0 = performance.now();
    eventPlace(hanoi.find((e) => e.hidden === 'sun'), Array.from({ length: 100 }, () => places[2]));
    assert.ok(performance.now() - t0 < 400, 'a hundred places are asked in a moment');
});
