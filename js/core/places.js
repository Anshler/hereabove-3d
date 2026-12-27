/**
 * Beautiful places: real spots at a real day and hour, so the weather over them is the one there was. Each names a
 * place, an instant, where to look (azimuth, altitude, field in degrees) and how high to stand; ui/explore.js shows
 * them as cards with a painted sky, and app/trips.js openPlace goes there.
 *
 * Pure.
 * @module core/places
 */
import { N_ } from './i18n.js';

/**
 * @typedef {{id:string, place:string, title:string, when:string, cc:string, lat:number, lon:number, tz:string, t:string,
 *   look:[number, number, number], up:number, shape:string}} BeautifulPlace
 *   up: the eye's height (m); shape: the outline on its card (ui/sky-picture.js)
 */

/** @type {ReadonlyArray<Readonly<BeautifulPlace>>} */
export const PLACES = Object.freeze([
    { id: 'chidori', place: N_('Chidorigafuchi, Tokyo'), title: N_('Blossom by the moat'), when: N_('April, late afternoon'), cc: 'JP', lat: 35.6893, lon: 139.7470, tz: 'Asia/Tokyo', t: '2026-04-03T08:05:00Z', look: [340, 6, 70], up: 3, shape: 'trees' },
    { id: 'seine', place: N_('Pont des Arts, Paris'), title: N_('The Seine at sunset'), when: N_('June, a warm evening'), cc: 'FR', lat: 48.8583, lon: 2.3375, tz: 'Europe/Paris', t: '2026-06-29T19:25:00Z', look: [305, 6, 70], up: 4, shape: 'water' },
    { id: 'zermatt', place: N_('Zermatt'), title: N_('First light on the Matterhorn'), when: N_('January, before the village wakes'), cc: 'CH', lat: 46.0207, lon: 7.7491, tz: 'Europe/Zurich', t: '2026-01-31T06:55:00Z', look: [225, 14, 62], up: 15, shape: 'peak' },
    { id: 'brooklyn', place: N_('Brooklyn Bridge Park, New York'), title: N_('Manhattan at the blue hour'), when: N_('September, the lights coming on'), cc: 'US', lat: 40.7003, lon: -73.9967, tz: 'America/New_York', t: '2026-09-18T23:20:00Z', look: [280, 8, 62], up: 10, shape: 'city' },
    { id: 'hoankiem', place: N_('Hoan Kiem Lake, Hanoi'), title: N_('Dawn over the lake'), when: N_('November, the first walkers'), cc: 'VN', lat: 21.0287, lon: 105.8524, tz: 'Asia/Ho_Chi_Minh', t: '2026-11-14T23:25:00Z', look: [135, 7, 72], up: 3, shape: 'trees' },
    { id: 'kawaguchi', place: N_('Lake Kawaguchi'), title: N_('Mount Fuji over the water'), when: N_('November, sunset'), cc: 'JP', lat: 35.5230, lon: 138.7510, tz: 'Asia/Tokyo', t: '2026-11-20T07:15:00Z', look: [192, 9, 52], up: 8, shape: 'fuji' },
    { id: 'venice', place: N_('Riva degli Schiavoni, Venice'), title: N_('The lagoon as the lamps come on'), when: N_('September, just after sunset'), cc: 'IT', lat: 45.4336, lon: 12.3440, tz: 'Europe/Rome', t: '2026-09-16T17:08:00Z', look: [225, 6, 70], up: 6, shape: 'domes' },
    { id: 'reykjavik', place: N_('Reykjavik'), title: N_('A night that never gets dark'), when: N_('June, near midnight'), cc: 'IS', lat: 64.1486, lon: -21.9320, tz: 'Atlantic/Reykjavik', t: '2026-06-29T23:40:00Z', look: [200, 5, 72], up: 20, shape: 'roofs' },
    { id: 'kamo', place: N_('Kamo River, Kyoto'), title: N_('Along the river'), when: N_('May, golden hour'), cc: 'JP', lat: 35.0095, lon: 135.7711, tz: 'Asia/Tokyo', t: '2026-05-16T09:15:00Z', look: [10, 5, 70], up: 8, shape: 'hills' },
    { id: 'yoyogi', place: N_('Yoyogi Park, Tokyo'), title: N_('Petals on the wind'), when: N_('April, noon'), cc: 'JP', lat: 35.6712, lon: 139.6949, tz: 'Asia/Tokyo', t: '2026-04-03T03:00:00Z', look: [200, 12, 72], up: 1.7, shape: 'trees' },
    { id: 'amsterdam', place: N_('Westermarkt, Amsterdam'), title: N_('Low sun through the leaves'), when: N_('October, late afternoon'), cc: 'NL', lat: 52.3743, lon: 4.8838, tz: 'Europe/Amsterdam', t: '2026-10-17T15:48:00Z', look: [230, 8, 70], up: 3, shape: 'roofs' },
    { id: 'suwa', place: N_('Lake Suwa'), title: N_('The lake takes the last light'), when: N_('October, sunset'), cc: 'JP', lat: 36.0545, lon: 138.0935, tz: 'Asia/Tokyo', t: '2026-10-31T07:50:00Z', look: [250, 5, 70], up: 4, shape: 'hills' },
].map((p) => Object.freeze({ ...p, look: Object.freeze([...p.look]) })));
