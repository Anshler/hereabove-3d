// Tests for js/ui/sky-tools.js: when the sky view offers a dark sky, or the way back from one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { skyDarkState, isDarkSite, toggleDarkSky } from '../js/ui/sky-tools.js';

const st = (skyDark, host = 'earth') => ({ host: { id: host }, display: { skyDark } });
const snap = (bortle, sunAltDeg = -40) => ({ observer: { sunAltDeg }, skyglow: { bortle } });

test('skyDarkState: a town at night offers a dark sky; a chosen dark sky offers the way back', () => {
    assert.equal(skyDarkState(st('auto'), snap(9)), 'city');
    assert.equal(skyDarkState(st('auto'), snap(7)), 'city');
    assert.equal(skyDarkState(st('auto'), snap(6)), '', 'a suburb still shows a fair sky');
    for (const v of ['pristine', '1', '2', '3']) assert.equal(skyDarkState(st(v), snap(2)), 'dark');
    assert.equal(skyDarkState(st('9'), snap(9)), '', 'chosen in Display on purpose');
    assert.equal(skyDarkState(st('auto'), snap(9, 20)), '', 'by day');
    assert.equal(skyDarkState(st('2'), snap(2, -5)), '', 'in twilight');
    assert.equal(skyDarkState(st('auto', 'mars'), snap(9)), '');
    assert.equal(skyDarkState(st('auto'), null), '');
});

test('toggleDarkSky: Bortle 2, and back to the estimate', () => {
    const calls = [];
    const ctx = (v) => ({ store: { get: () => st(v) }, ui: { act: (...a) => calls.push(a) } });
    toggleDarkSky(ctx('auto'));
    toggleDarkSky(ctx('2'));
    toggleDarkSky(ctx('9'));
    assert.deepEqual(calls, [['setSkyDark', '2'], ['setSkyDark', 'auto'], ['setSkyDark', '2']]);
    assert.equal(isDarkSite(st('pristine')), true);
    assert.equal(isDarkSite(st('4')), false);
});
