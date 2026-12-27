// Snow and sea ice through the year (geo/seasons.js, data/seasons.png, scripts/build-seasons.mjs, earth.glsl.js SEASON_CHUNK).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { HALF_MIN, HALF_MAX, SHIFT_MAX, MIDDLE, yearDay, seasonNow } from '../js/geo/seasons.js';
import { decodePng } from '../scripts/lib/png.mjs';
import { seasonOf } from '../scripts/build-seasons.mjs';
import { ASSETS, LATE_KEYS, keysForTier } from '../js/core/texture-plan.js';

const BYTES = fs.readFileSync(new URL('../data/seasons.png', import.meta.url)), PNG = decodePng(BYTES);
const water = decodeWater();
/** The shader's rule without its noise and its heights: days to spare (above 0: white) on the land (0) or the sea (1). */
function spare(latDeg, lonDeg, iso, sea) {
    const x = Math.floor(lonDeg + 180) % 360, y = Math.min(179, Math.floor(90 - latDeg)), i = (y * 360 + x) * 3, now = seasonNow(Date.parse(iso), {});
    const half = HALF_MIN + (HALF_MAX - HALF_MIN) * PNG.data[i + sea] / 255, shift = (PNG.data[i + 2] / 127.5 - 1) * SHIFT_MAX;
    let far = Math.abs((latDeg > 0 ? (sea ? now.y : now.x) : sea ? now.w : now.z) - shift);
    far = Math.min(far, 365.25 - far);
    return half - far;
}
const land = (la, lo, day) => spare(la, lo, `2026-${day}T12:00:00Z`, 0) > 0, ice = (la, lo, day) => spare(la, lo, `2026-${day}T12:00:00Z`, 1) > 0;
/** Which degrees of the far north are sea: the map does not say, so a coarse coast by hand. */
function decodeWater() {
    return (la, lo) => la > 66 && !(lo > -60 && lo < -20 && la < 83) && !(la < 73 && ((lo > 20 && lo < 180) || lo < -110));
}

test('the map: 1 degree, three channels, small, fetched after everything else', () => {
    assert.deepEqual([PNG.width, PNG.height, PNG.channels], [360, 180, 3]);
    assert.ok(BYTES.length < 40e3, `${BYTES.length} bytes`);
    assert.equal(ASSETS.seasons.url, 'data/seasons.png');
    assert.deepEqual([...LATE_KEYS], ['seasons']);
    const k = keysForTier({ name: 'medium', dayTex: 'day4k', oceanMask: 'roughness2k', clouds: 'clouds2k' });
    assert.ok(![...k.critical, ...k.primary, ...k.deferred].includes('seasons'), 'no part of opening the page');
});

test('the year: day 0 on 1 January, the same every year, the middle of the season six weeks behind the shortest day', () => {
    assert.ok(Math.abs(yearDay(Date.UTC(2026, 0, 1)) - 0) < 1 || yearDay(Date.UTC(2026, 0, 1)) > 364);
    assert.ok(Math.abs(yearDay(Date.UTC(2026, 6, 2)) - 182) < 1.5);
    assert.ok(Math.abs(yearDay(Date.UTC(1500, 6, 2)) - yearDay(Date.UTC(2800, 6, 2))) < 12);
    assert.equal(yearDay(NaN), 0);
    const solstice = yearDay(Date.UTC(2026, 11, 21));
    const lag = (MIDDLE.landN - solstice + 365.25) % 365.25;
    assert.ok(lag > 33 && lag < 45, `lag ${lag.toFixed(0)} days`);
    const now = seasonNow(Date.UTC(2026, 0, 29, 12), {});
    assert.ok(Math.abs(now.x) < 1 && Math.abs(now.z) > 175);
    for (const v of [now.x, now.y, now.z, now.w]) assert.ok(v >= -182.7 && v <= 182.7);
});

test('a season out of twelve months: length, middle, none, always', () => {
    const f = [1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1], s = seasonOf(f);
    assert.ok(Math.abs(s.half * 2 - 121) < 4, `${s.half * 2} days`);
    assert.ok(Math.abs(s.mid - 30) < 3, `middle on day ${s.mid}`);      // December to March
    assert.ok(seasonOf(new Array(12).fill(0.2)).half < 0);
    assert.ok(seasonOf(new Array(12).fill(0.9)).half > 183);
});

test('February: snow over the northern lands, none where the Gulf Stream warms; the marginal seas frozen', () => {
    for (const [n, la, lo] of [['Winnipeg', 50, -97], ['Moscow', 55.7, 37.6], ['Yakutsk', 62, 130], ['Ulaanbaatar', 48, 107], ['Fairbanks', 65, -148], ['Umeå', 64, 19], ['Astana', 51, 71]]) assert.ok(land(la, lo, '02-15'), n);
    for (const [n, la, lo] of [['Paris', 48.8, 2.3], ['London', 51.5, -0.5], ['Dublin', 53, -7], ['Vancouver Island', 49, -125], ['Texas', 31, -98], ['Beijing', 39.5, 116.5], ['Delhi', 28, 77], ['Buenos Aires', -34, -60]]) assert.ok(!land(la, lo, '02-15'), n);
    for (const [n, la, lo] of [['Hudson Bay', 59, -86], ['Sea of Okhotsk', 58, 143], ['Gulf of Bothnia', 65, 23], ['Kara Sea', 75, 70], ['Bering Sea', 62, -172]]) assert.ok(ice(la, lo, '03-01'), n);
    for (const [n, la, lo] of [['Norwegian Sea', 68, 5], ['Barents Sea, south', 71, 35], ['North Atlantic', 55, -30], ['Baltic, south', 55.5, 18]]) assert.ok(!ice(la, lo, '03-01'), n);
});

test('September: the northern lands bare but Greenland, ice round the Pole; the south frozen to about 60 S', () => {
    for (const [n, la, lo] of [['Winnipeg', 50, -97], ['Yakutsk', 62, 130], ['Fairbanks', 65, -148], ['Norilsk', 69, 88]]) assert.ok(!land(la, lo, '09-10'), n);
    assert.ok(land(72, -40, '07-20') && land(-80, 60, '01-20'), 'ice sheets');
    assert.ok(ice(87, 0, '09-15') && ice(83, -50, '09-15'));
    for (const [n, la, lo] of [['Hudson Bay', 59, -86], ['Laptev Sea', 75, 130], ['Beaufort Sea', 71, -140]]) assert.ok(!ice(la, lo, '09-15'), n);
    assert.ok(ice(-62, 0, '09-20') && ice(-65, -170, '09-20') && !ice(-52, 0, '09-20'));
    assert.ok(!ice(-65, 0, '02-20') && ice(-74, -45, '02-20'), 'the Weddell Sea keeps its ice');
});

test('how much ice comes and goes: some 11 million square kilometres in the north, 15 in the south', () => {
    const area = (north, day) => {
        let km2 = 0;
        for (let la = north ? 45.5 : -89.5; la <= (north ? 89.5 : -50.5); la++) for (let lo = -179.5; lo < 180; lo++) {
            if (la < -78 || (la > 45 && la < 66 && !(lo > -95 && lo < -45) && !(lo > 135 || lo < -160))) continue;
            if (north && !water(la, lo) && la > 66) continue;
            if (ice(la, lo, day) && !(north && land(la, lo, '08-01') && la < 84)) km2 += Math.cos(la * Math.PI / 180) * 111.195 ** 2;
        }
        return km2 / 1e6;
    };
    const s = { nMar: area(true, '03-05'), nSep: area(true, '09-15'), sFeb: area(false, '02-20'), sSep: area(false, '09-20') };
    // (The south's sum holds the continent too: only the difference is sea.)
    assert.ok(s.nMar - s.nSep > 9 && s.nMar - s.nSep < 13 && s.nSep > 3 && s.nSep < 6, JSON.stringify(s));
    assert.ok(s.sSep - s.sFeb > 13 && s.sSep - s.sFeb < 18, JSON.stringify(s));
});
