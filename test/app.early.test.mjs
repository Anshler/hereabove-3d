// A visit that opens on the ground (js/app/early.js): the place is asked for as soon as the address is read; who has never been here comes in from space.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { askEarly, fliesIn } from '../js/app/early.js';
import { wayWords } from '../js/ui/way.js';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
/** A worker that writes down what it hears. */
function stub(t, broken = false) {
    const made = [], was = globalThis.Worker;
    globalThis.Worker = class { constructor(url) { if (broken) throw new Error('no workers'); this.url = String(url); this.heard = []; this.over = false; made.push(this); } postMessage(d) { this.heard.push(d); } terminate() { this.over = true; } };
    t.after(() => { globalThis.Worker = was; });
    return made;
}
const ASK = { lat: 45.4, lon: 12.3, tier: 'high', exact: true, home: { lat: 45.4, lon: 12.3, az: 7 } };

test('the place of the address is asked for once, and whoever draws it takes over the worker with all it has said', (t) => {
    const [made, early] = [stub(t), askEarly(ASK)], w = made[0];
    assert.match(w.url, /geo\/scenery-worker\.js$/);
    assert.deepEqual({ ...w.heard[0], offline: null }, { op: 'site', id: 'early', ...ASK, whole: false, offline: null });
    w.onmessage({ data: { id: 'early', building: true } });
    w.onmessage({ data: { id: 'early', site: {} } });
    const got = early.take({ ...ASK, home: { ...ASK.home } });
    assert.ok(got.worker === w && got.id === 'early' && got.said.length === 2 && !w.over);
    assert.ok(!w.onmessage && !w.onerror, 'from now on somebody else listens');
    assert.equal(early.take(ASK), null, 'once');
});

test('another place, another quality, another spot in it, or a worker that failed: let go of, and asked for anew', (t) => {
    const made = stub(t);
    for (const other of [{ lat: 45.41 }, { lon: 12.31 }, { tier: 'max' }, { exact: false }, { home: null }]) assert.equal(askEarly(ASK).take({ ...ASK, ...other }), null, JSON.stringify(other));
    const early = askEarly(ASK);
    made.at(-1).onerror({ preventDefault() {} });
    assert.equal(early.take(ASK), null);
    assert.ok(made.length === 6 && made.every((w) => w.over));
});

test('dropped, the worker goes; taken, it stays with whoever has it', (t) => {
    const made = stub(t), a = askEarly(ASK), b = askEarly(ASK);
    a.drop();
    assert.ok(made[0].over && a.take(ASK) === null);
    b.take(ASK);
    b.drop();
    assert.equal(made[1].over, false);
});

test('a browser without such workers goes on as if nobody had asked', (t) => { stub(t, true); assert.equal(askEarly(ASK), null); });

test('only who follows a link to a street for the first time comes in from space', () => {
    const new_ = { still: false, online: true, seen: false }, link = { view: 'sky', cam: { mode: 'sky', fovDeg: 70 } };
    assert.equal(fliesIn(link, new_), true);
    assert.equal(fliesIn({ view: 'sky' }, new_), true, 'a link without a look of its own');
    for (const [h, v] of [[{}, {}], [{ view: 'orbit' }, {}], [{ ...link, intro: false }, {}], [{ ...link, tour: 'x' }, {}], [{ ...link, cam: { fovDeg: 3 } }, {}], [link, { still: true }], [link, { online: false }], [link, { seen: true }]]) assert.equal(fliesIn(h, { ...new_, ...v }), false, JSON.stringify([h, v]));
});

test('the start: the ground hears of the hour first, then where it is, before anything is linked; the loader stays for the street, the address stays the link\'s on the way down', () => {
    const js = read('js/main.js');
    assert.match(js, /loop\.callModule\(ground, 'apply', snap\);[^\n]*\n\s*ground\.arrive\?\.\(begins\.observer\.latDeg, begins\.observer\.lonDeg, R\.firstWeather\);\n\s*await withTimeout\(ground\.begun/);
    const at = (s, from = js) => { const i = from.indexOf(s); assert.ok(i >= 0, `${s} is gone`); return i; };
    assert.ok(at('R.early = askEarly(') < at('const store = createStore({'), 'before anything is made');
    // … and what was asked for reaches whoever draws it.
    at('online: !env.saveData, early: R.early,');
    at('reducedMotion, early: deps.early ?? null,', read('js/render/ground.js'));
    at('early?.take({ lat: to.lat, lon: to.lon, tier, exact, home })', read('js/render/scenery.js'));
    // Nobody left behind: no 3D view, no ground.
    assert.match(js, /R\.flyIn = headedFor = null;\s*R\.early\?\.drop\(\);/);
    assert.match(js, /\}\s*else R\.early\?\.drop\(\);\s*const trails/);
    assert.match(js, /const coming = \(\) => \{ const s = R\.mods\.ground\?\.scenery; return s\?\.state === 'loading' && !\(flyIn && s\.nearly\); \};/);
    assert.match(js, /suspended: \(\) => !!store\.get\(\)\.ui\.tour \|\| !!R\.flyIn,/);
    // The weather is asked as one stands there: over the globe a link's wx= does not count yet.
    assert.match(js, /view: \{ \.\.\.now\.view, mode: 'sky' \} \}, o = basePlace\(st\.observer\), taste = imaginedWeather\(st\);/);
    // Both know how much of the programs is nearly all.
    const share = (f) => read(f).match(/const NEARLY = ([\d.]+);/)[1];
    assert.equal(share('js/main.js'), share('js/render/scenery.js'));
});

test('the words on the way: where to, then what is being done there', () => {
    assert.deepEqual([wayWords(0, 'Venice'), wayWords(0, ''), wayWords(1, 'Venice'), wayWords(2, 'Venice')], ['On the way to Venice…', 'On the way there…', 'Laying out the streets…', 'Raising the houses…']);
});
