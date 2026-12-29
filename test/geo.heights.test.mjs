// Heights nobody has measured (js/geo/heights.js): what is usual for the place and the country, on the scale of the measured houses about; and what a village is spared (js/geo/quarters.js, poi.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { NO_HEIGHT, VILLAGE, guessHeights, usualStoreys } from '../js/geo/heights.js';
import { NOWHERE } from '../js/geo/anchor.js';
import { giveShops } from '../js/geo/poi.js';
import { quarterOf } from '../js/geo/quarters.js';

/** n × n houses of `size` m, `gap` m apart, about (0, 0); `h(i)`: their mapped height. */
const block = (n, size, gap, h = () => NO_HEIGHT) => Array.from({ length: n * n }, (_, i) => {
    const x = (i % n - n / 2) * (size + gap), y = (Math.floor(i / n) - n / 2) * (size + gap);
    return { rings: [[x, y, x + size, y, x + size, y + size, x, y + size]], h: h(i), min: 0, seed: (i * 0.618034) % 1 };
});
const middle = (list) => { const l = list.map((b) => b.storeys).filter(Boolean).sort((a, b) => a - b); return l[l.length >> 1]; }, mean = (list) => { const l = list.filter((b) => b.storeys); return l.reduce((s, b) => s + b.storeys, 0) / l.length; };

test('the usual house: two storeys in a village however tight, more in a city, and as each country builds', () => {
    for (const s of ['village', 'hamlet', 'town', '']) assert.ok(usualStoreys(s, 0.1) >= 1.9 && usualStoreys(s, 0.6) <= 3.1, s);
    assert.ok(usualStoreys('city', 0.6) > 3.4 && usualStoreys('city', 0.6) < 4 && usualStoreys('city', 0.6) > usualStoreys('city', 0.1));
    assert.ok(usualStoreys('city', 0.6, 'france') > 5, 'Paris'), assert.ok(usualStoreys('town', 0.6, 'sahel') < 2, 'the Sahel');
    assert.equal(usualStoreys('town', 0.3, 'nobody knows'), usualStoreys('town', 0.3));
});

test('a tight village stays one: nobody\'s five storeys; a shed stays a shed, a hall is no tower, no mapped height is touched', () => {
    const oia = block(16, 11, 2), city = block(16, 11, 2);
    assert.equal(guessHeights(oia, NOWHERE, { size: 'village' }), 1, 'nothing measured there');
    guessHeights(city, NOWHERE, { size: 'city', people: 'mediterranean' });
    assert.equal(middle(oia), 2 + (mean(oia) > 2.6));
    assert.ok(Math.max(...oia.map((b) => b.storeys)) <= 4 && mean(oia) < 3 && mean(city) > mean(oia) + 1, `${mean(oia)}, ${mean(city)}`);
    for (const b of oia) assert.ok(Math.abs(b.h - (0.9 + 3.2 * b.storeys)) < 1e-9 && b.area === 121);
    const sheds = block(10, 3.5, 1), halls = block(4, 70, 10), odd = [{ ...block(1, 10, 0)[0], h: 7 }, { ...block(1, 10, 0)[0], min: 3 }, { ...block(1, 10, 0)[0], seen: true }];
    guessHeights(sheds, NOWHERE, { size: 'city' }); guessHeights(halls, NOWHERE, { size: 'city' }); guessHeights(odd, NOWHERE, {});
    assert.ok(sheds.every((b) => b.storeys === 1) && mean(halls) < 3, `${mean(halls)}`);
    assert.deepEqual(odd.map((b) => [b.h, b.storeys]), [[7, undefined], [NO_HEIGHT, undefined], [NO_HEIGHT, undefined]]);
});

test('the measured houses of a place speak for the others: the more there are the more they say, a handful nothing, and once for a whole walk', () => {
    const of = (every, h, o = {}) => { const l = block(20, 11, 6, (i) => (i % every ? NO_HEIGHT : h)), scale = guessHeights(l, NOWHERE, { size: 'village', ...o }); return { scale, mean: mean(l) }; };
    const none = of(1e9, 0), some = of(20, 15), half = of(2, 15), low = of(2, 4);
    assert.ok(none.scale === 1 && some.scale > 1.1 && half.scale > some.scale + 0.15 && half.scale <= Math.exp(0.6) && low.scale < 0.8, JSON.stringify([none, some, half, low]));
    assert.ok(half.mean > none.mean + 0.8 && low.mean < none.mean - 0.4, 'Manarola stands high on its rock');
    assert.equal(of(150, 15).scale, 1, 'three houses are no witness');
    assert.equal(of(2, 100).scale, 1, 'nor are towers');
    assert.equal(of(2, 15, { x: 5000 }).scale, 1, 'nor those of the next place');
    const again = of(2, 15, { scale: 1.2 });
    assert.equal(again.scale, 1.2, 'judged already, where the walk began');
});

test('a village has neither blocks of flats nor offices by its looks, and shops only where the map has them; a town has few', () => {
    const q = (o) => quarterOf({ n: 60, share: 0.36, mean: 200, high: 12, slabs: 0, tall: 0, sheds: 0, use: 0, ...o });
    assert.equal(q({}), 'block');
    assert.equal(q({ town: true }), 'old');
    assert.equal(q({ small: true }), 'old');
    assert.equal(q({ small: true, share: 0.2, slabs: 0.6 }), 'village');
    assert.equal(q({ small: true, share: 0.3, use: 1 }), 'works', 'what the map says goes');
    assert.equal(q({ small: true, share: 0.05, n: 2 }), 'farm');
    assert.equal(q({ town: true, high: 20 }), 'block');
    const houses = () => block(6, 11, 6).map((b) => ({ ...b, near: 10, cx: b.rings[0][0], cy: b.rings[0][1] }));
    for (const [size, quiet, trade] of [['village', true, 1], ['town', false, 0.3], ['city', false, 1]]) {
        const buildings = houses();
        giveShops({ buildings, pois: [] }, () => {}, NOWHERE, size);
        assert.ok(buildings.every((b) => b.quiet === quiet && b.trade === trade), size);
    }
    assert.ok(VILLAGE.test('hamlet') && !VILLAGE.test('town') && !VILLAGE.test(''));
});
