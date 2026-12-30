// What to do when the location is refused (js/ui/locate-help.js): the switches of the phone and the browser at hand, by their names there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locateSteps } from '../js/ui/locate-help.js';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ', PIXEL = 'Mozilla/5.0 (Linux; Android 15; Pixel 9';
const first = (userAgent, more) => { const s = locateSteps({ userAgent, ...more }); return [s[0].app ?? null, s.length]; };

test('an iPhone: each browser by the name it has in Settings, Safari with its own switch for the site', () => {
    assert.deepEqual(first(`${IPHONE}Version/18.5 Mobile/15E148 Safari/604.1`), ['Safari Websites', 3]);
    assert.deepEqual(first(`${IPHONE}CriOS/138.0.0.0 Mobile/15E148 Safari/604.1`), ['Chrome', 2]);
    assert.deepEqual(first(`${IPHONE}GSA/370.0.0 Mobile/15E148 Safari/604.1`), ['Google', 2]);
    assert.deepEqual(first(`${IPHONE}OPX/2.4 Mobile/15E148 Safari/604.1`), ['Opera GX', 2]);
    // An iPad says it is a Mac, with a touch screen.
    assert.deepEqual(first('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15', { platform: 'MacIntel', maxTouchPoints: 5 }), ['Safari Websites', 3]);
    assert.deepEqual(first(`${IPHONE}Mobile/15E148`, { standalone: true }), ['Safari Websites', 2], 'on the Home Screen there is no address to tap');
});

test('Android and computers; and inside another app the only way is out of it', () => {
    assert.deepEqual(first(`${PIXEL}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36`), ['Chrome', 3]);
    assert.deepEqual(first(`${PIXEL}) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36`), ['Samsung Internet', 3]);
    assert.deepEqual(first('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36', { platform: 'Win32' }), [null, 2]);
    for (const ua of [`${IPHONE}Mobile/15E148 [FBAN/FBIOS;FBAV/500.0]`, `${IPHONE}Mobile/15E148 Zalo iOS/600`, `${IPHONE}Mobile/15E148`, `${PIXEL}; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/138.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A]`]) assert.deepEqual(first(ua), [null, 1], ua);
    assert.ok(locateSteps().length > 0);
});
