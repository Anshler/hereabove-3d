// Tests for js/ui/coach.js — which tip comes when, its words, and which world it points at.
import test from 'node:test';
import assert from 'node:assert/strict';
import { featuredWorld, nextTip, TIPS } from '../js/ui/coach.js';
import { createStore } from '../js/core/store.js';

const altAz = (b) => ({ alt: b.alt, az: 0 });
const at = (mode, source = 'saved', scenery = 'ready') => createStore({ view: { mode }, observer: { source }, status: { scenery, phase: 'ready' } }).get();

test('every tip has a title and a mouse and a touch sentence; touch copy names no keys or clicks', () => {
    for (const [id, when, title, fine, touch] of TIPS) {
        assert.ok(id && title && fine && touch && typeof when === 'function', id);
        assert.doesNotMatch(touch, /\b(press|click|key|mouse|scroll)/i, id);
    }
    assert.equal(new Set(TIPS.map((x) => x[0])).size, TIPS.length);
});

test('one at a time, in order, each only where it helps and gone once done', () => {
    const id = (state, done = [], seen = {}) => nextTip(state, done, seen)?.[0] ?? null;
    assert.equal(id(at('sky', 'tzguess')), 'place', 'a guessed place first');
    assert.equal(id(at('sky')), 'look', 'a chosen one is not asked about');
    assert.equal(id(at('sky'), ['look']), 'walk', 'as soon as there is ground to click');
    assert.equal(id(at('sky'), ['look', 'walk']), 'rise');
    assert.equal(id(at('sky', 'saved', 'loading'), ['look']), null, 'neither ground to go to nor rooftops yet: the next tip waits for them');
    assert.equal(id(at('sky', 'saved', 'none'), ['look']), 'light', 'no street here');
    // (Without Web Audio, as in Node, there is no word about sound.)
    assert.equal(id(at('sky'), ['look', 'walk', 'rise', 'light']), null);
    assert.equal(id(at('sky'), ['look', 'walk', 'rise', 'light'], { woke: true }), 'still', 'once it has stepped back and returned');
    assert.equal(id(at('orbit')), 'world');
    assert.equal(id(at('orbit'), ['world']), 'street');
    assert.equal(id(at('orbit'), ['world', 'street']), null);
    assert.equal(id(at('map', 'tzguess')), null);
    assert.equal(id(at('sky', 'tzguess'), TIPS.map((x) => x[0])), null);
});

test('featuredWorld: the highest that is easy to see, then Venus by day, the Sun, the rest; the Moon as a last resort', () => {
    const snapOf = (sunAltDeg, list) => ({ observer: { sunAltDeg }, bodies: list.map((b) => ({ ...b, altDeg: b.alt })) });
    // A dark evening: by altitude, but Neptune (too faint) after what the eye can find.
    const night = snapOf(-30, [{ id: 'sun', alt: -30 }, { id: 'moon', alt: -10 }, { id: 'mars', alt: 20, elongDeg: 90, mag: 0.5 },
        { id: 'jupiter', alt: 45, elongDeg: 120, mag: -2.3 }, { id: 'neptune', alt: 60, elongDeg: 120, mag: 7.8 }]);
    assert.deepEqual(featuredWorld(night, altAz), ['jupiter', 'mars', 'neptune', 'moon']);
    assert.deepEqual(featuredWorld(snapOf(-30, [{ id: 'moon', alt: 3, elongDeg: 80 }, { id: 'saturn', alt: 10, elongDeg: 90, mag: 0.8 }]), altAz), ['saturn', 'moon']);
    assert.deepEqual(featuredWorld(null, altAz), ['moon']);
    // By day a half Moon, then Venus, then the Sun; what daylight or the Sun's glare hides comes last.
    const day = snapOf(48, [{ id: 'sun', alt: 48 }, { id: 'mercury', alt: 50, elongDeg: 4, mag: -1 }, { id: 'venus', alt: 45, elongDeg: 46, mag: -4.5 },
        { id: 'jupiter', alt: 60, elongDeg: 120, mag: -2.3 }, { id: 'moon', alt: 30, elongDeg: 90, mag: -10 }]);
    assert.deepEqual(featuredWorld(day, altAz), ['moon', 'venus', 'sun', 'jupiter', 'mercury']);
    const onlyMercury = snapOf(48, [{ id: 'mercury', alt: 50, elongDeg: 4, mag: 0 }, { id: 'sun', alt: 48 }]);
    assert.deepEqual(featuredWorld(onlyMercury, altAz), ['sun', 'mercury', 'moon']);
});
