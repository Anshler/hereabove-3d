// Tests for js/ui/still.js — when the interface steps back — and for the painted skies of js/ui/sky-picture.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { stillWait, WAIT } from '../js/ui/still.js';
import { skyStops, skyCss } from '../js/ui/sky-picture.js';
import { createStore } from '../js/core/store.js';

const at = (patch = {}, o = {}) => stillWait(createStore({ status: { phase: 'ready', scenery: 'ready', ...patch.status }, view: { mode: 'sky', ...patch.view }, ui: patch.ui, display: patch.display }).get(),
    { panelOpen: false, layout: 'desktop', ...o });

test('about 5 s in the sky view, longer on touch, 12 s on the globe, longest beside an open panel', () => {
    assert.equal(at(), WAIT.sky);
    assert.equal(WAIT.sky, 5000);
    assert.equal(WAIT.globe, 12000);
    assert.ok(at({ status: { coarse: true } }, { layout: 'mobile' }) > WAIT.sky);
    assert.equal(at({ view: { mode: 'orbit' } }), WAIT.globe);
    assert.ok(at({}, { panelOpen: true }) > WAIT.globe);
    assert.ok(at({ ui: { trip: true } }) < 1000, 'a trip starts without it');
});

test('never while something is open or being done, before the app is ready, in text mode or with the switch off', () => {
    for (const ui of [{ help: true }, { palette: true }, { tour: { id: 'tonight' } }, { ruler: { ends: 0 } }, { aim: { source: 'x' } }, { expose: 'free' }, { cinema: true }]) assert.equal(at({ ui }), 0, JSON.stringify(ui));
    assert.equal(at({ ui: { sheet: 'half' } }, { layout: 'mobile' }), 0, 'a raised sheet is being read');
    assert.equal(at({ display: { fade: false } }), 0);
    assert.equal(at({ status: { introPlaying: true } }), 0);
    assert.equal(at({ status: { phase: 'loading' } }), 0);
    assert.equal(at({ status: { webgl: false } }), 0);
    assert.equal(at({}, { layout: 'text' }), 0);
});

test('painted skies: blue by day, warm at the horizon in the golden hour, dark at night', () => {
    const rgb = (s) => s.match(/\d+/g).map(Number);
    const lum = ([r, g, b]) => 0.3 * r + 0.6 * g + 0.1 * b;
    const noon = skyStops(55).map(rgb), gold = skyStops(5).map(rgb), night = skyStops(-20).map(rgb);
    assert.ok(noon[0][2] > noon[0][0] + 80, 'a blue zenith');
    assert.ok(gold[2][0] > gold[2][2] + 60, 'a golden horizon');
    assert.ok(Math.max(...night.map(lum)) < 60 && Math.min(...noon.map(lum)) > 80);
    for (let a = -90; a <= 90; a += 5) for (const c of skyStops(a)) assert.ok(rgb(c).every((v) => v >= 0 && v <= 255), `${a}: ${c}`);
    assert.match(skyCss(5), /^linear-gradient\(180deg, rgb/);
});
