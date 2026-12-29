// Tests for js/ui/film-caption.js — the words over the opening and an arrival.
import test from 'node:test';
import assert from 'node:assert/strict';
import { worldsAbove, easyAbove, introCaption, arrivalLine } from '../js/ui/film-caption.js';
import { LIGHTS } from '../js/astro/light.js';

const altAz = (b) => ({ alt: b.alt, az: 0 });

test('worldsAbove counts bodies above the horizon (refracted altitude > 0)', () => {
    assert.equal(worldsAbove([{ alt: 12 }, { alt: -3 }, { alt: 0 }, { alt: 0.2 }, { alt: NaN }], altAz), 2);
    assert.equal(worldsAbove([], altAz), 0);
    assert.equal(worldsAbove(null, altAz), 0);
});

test('easyAbove counts the ones the eye finds easily, never the Sun', () => {
    const snap = (sunAltDeg) => ({ observer: { sunAltDeg }, bodies: [
        { id: 'sun', alt: sunAltDeg }, { id: 'moon', alt: 30, altDeg: 30, elongDeg: 90, mag: -10 }, { id: 'jupiter', alt: 40, altDeg: 40, elongDeg: 120, mag: -2.4 },
        { id: 'uranus', alt: 60, altDeg: 60, elongDeg: 140, mag: 5.6 }, { id: 'saturn', alt: -5, altDeg: -5, elongDeg: 90, mag: 0.8 }] });
    assert.equal(easyAbove(snap(-30), altAz), 2, 'the Moon and Jupiter; Uranus needs binoculars, Saturn is down');
    assert.equal(easyAbove(snap(40), altAz), 1, 'by day the half Moon alone');
    assert.equal(easyAbove(null, altAz), 0);
});

test('introCaption: the count alone on screen, with place and time when spoken', () => {
    assert.deepEqual(introCaption('Ho Chi Minh City', '21:00', 5, 3), {
        line: '5 worlds above you, 3 easy to see', spoken: 'Ho Chi Minh City, 21:00. 5 worlds above you, 3 easy to see.',
    });
    assert.equal(introCaption('Hanoi', '11:30', 5, 0).line, '5 worlds above you, none easy to see now');
    assert.equal(introCaption('Hanoi', '21:00', 1, 1).line, '1 world above you, easy to see');
    assert.equal(introCaption('Hanoi', '04:00', 0).spoken, 'Hanoi, 04:00. Every world below your horizon.');
});

test('arrivalLine: what falls, else the light, with the worlds one can see now', () => {
    const wx = (o = {}) => ({ rainMmH: 0, snowCmH: 0, visM: 20000, low: 0.1, mid: 0, ...o });
    const line = (light, o = {}) => arrivalLine({ light, sunAltDeg: 50, weather: wx(), worlds: [], ...o });
    for (const { id } of LIGHTS) assert.ok(line(id).length > 5, id);
    assert.equal(line('night', { worlds: ['the Moon', 'Jupiter', 'Mars'] }), 'Deep night, with the Moon and Jupiter in the sky', 'two at most');
    assert.equal(line('night', { worlds: ['Jupiter'], weather: null }), 'Deep night, with Jupiter in the sky');
    assert.equal(line('night', { worlds: ['Jupiter'], weather: wx({ low: 0.95 }) }), 'A clouded night', 'nothing one could not see');
    assert.equal(line('golden', { weather: wx({ low: 0.8 }) }), 'The last gold of the day', 'it comes under the clouds');
    assert.equal(line('golden', { weather: wx({ low: 0.95 }) }), 'Soft light under the clouds', 'but not through a closed sky');
    assert.equal(line('golden', { weather: wx({ low: 0.85, mid: 0.7 }) }), 'Soft light under the clouds', 'nor one that two layers close together');
    assert.equal(line('noon', { sunAltDeg: 12 }), 'Soft daylight', 'no high Sun in a northern winter');
    assert.equal(line('night', { weather: wx({ rainMmH: 0.4 }) }), 'Rain is falling');
    assert.equal(line('night', { weather: wx({ rainMmH: 4, code: 95 }) }), 'A thunderstorm is passing');
    assert.equal(line('noon', { weather: wx({ snowCmH: 0.5, rainMmH: 0.4 }) }), 'Snow is falling');
    assert.equal(line('dawn', { weather: wx({ visM: 300 }) }), 'Fog has taken the distance');
});
