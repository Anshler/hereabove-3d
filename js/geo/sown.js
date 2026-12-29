/**
 * The plants of tilled fields and of the water's edge, as cards (geo/flora.js Deck): in the very rows the ground shows (geo/land.js), every one drawn for its
 * place on the map. Far off fewer stand for all, then the ground alone; none ever goes as one comes nearer.
 *
 * Pure (worker, Node).
 * @module geo/sown
 */
import { hash } from './anchor.js';
import { CONTOUR, CROP, ROW, rowsOf } from './land.js';

const { min, max, floor, ceil, hypot, abs, sin, cos, sqrt, PI } = Math;
const clamp = (x, a, b) => min(b, max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** Per crop: picture, plant, height (m), from row to row, from plant to plant, how far off its line (m), how far it is seen (of the tier's), how high its middle is. */
const PLANT = {
    [CROP.rice]: ['cereal', 'rice', 0.92, 0.9, 0.5, 0.05, 1, 0], [CROP.rice2]: ['cereal', 'rice2', 0.92, 0.9, 0.5, 0.05, 1, 0], [CROP.wheat]: ['cereal', 'wheat', 0.88, 0.7, 0.55, 0.3, 1, 0],
    [CROP.maize]: ['maize', 'maize', 2.35, 0.8, 0.5, 0.05, 1.5, 0], [CROP.sunflower]: ['sunflower', 'sunflower', 1.75, 0.8, 0.6, 0.06, 1.5, 0], [CROP.beds]: ['weed', 'shrub', 0.42, 1.5, 0.3, 0.42, 1, 0],
    [CROP.vine]: ['clumpSmall', 'vine', 1.12, 2.2, 0.74, 0.05, 2.1, 0.98], [CROP.tea]: ['clump', 'shrub', 0.98, 1.8, 0.42, 0.24, 1.7, 0.42], [CROP.lavender]: ['flowers', 'flower', 0.66, 1.7, 0.3, 0.26, 1.2, 0], [CROP.rape]: ['flowers', 'rape', 1.2, 0.8, 0.5, 0.35, 1, 0],
};
/** Per tier: how far (m) every one stands, and how far any does. */
const FIELD = { medium: [9, 62], high: [20, 135], max: [27, 180] };
const FEW = 1.6;

/**
 * @param {{deck:object, land:object, tier:string, w:object, on:(x:number, y:number) => number, field:number, ground:(x:number, y:number) => number, C:Record<string, number>, ID:Record<string, number>}} o
 *   `on`: what lies at a spot, `field`: that number for a field; `C`, `ID`: the pictures' and plants' numbers
 * @returns {(x:number, y:number) => boolean} does something other than grass grow there?
 */
export function sowFields({ deck, land, tier, w, on, field, ground, C, ID }) {
    const reach = FIELD[tier];
    if (!land?.any || !reach) return () => false;
    const [full, far] = reach, most = 2 * far, at = land.near(2 * ceil(most * w.s + 2)), found = new Map();
    for (let x = -most; x <= most; x += 5) for (let y = -most; y <= most; y += 5) { const p = at(x, y); if (p && PLANT[p.crop] && on(x, y) === field) found.set(p.crop * 256 + p.way, p); }
    for (const { crop, way } of found.values()) {
        const [cell, id, high, gap, step, stray, reaches, mid] = PLANT[crop], R = far * reaches, n0 = full * max(1, reaches) * (reaches > 1.6 ? 1.6 : 1), wild = way === CONTOUR;
        const [kx, ky] = rowsOf(wild ? 0 : way, gap), k2 = kx * kx + ky * ky, k = sqrt(k2), ax = -ky / k, ay = kx / k, m0 = kx * w.x0 + ky * w.y0, t0 = ax * w.x0 + ay * w.y0, tram = ROW[crop] > 5 ? rowsOf(way, ROW[crop]) : null, clumps = cell.startsWith('clump');
        for (let m = ceil(m0 - R * k); m <= m0 + R * k; m++) {
            const off = (m - m0) / k, half = sqrt(max(R * R - off * off, 0));
            for (let n = ceil((t0 - half) / step), n1 = (t0 + half) / step; n <= n1; n++) {
                // (The cheap question first: is this one left at such a distance?)
                const dt = n * step - t0, d = hypot(off, dt), rnd = hash(m, n, 101 + crop);
                if (d > R || (d > n0 && rnd > (n0 / d) ** FEW)) continue;
                const h = (q) => hash(m, n, 110 + q), s = (h(1) - 0.5) * 2 * (wild ? gap / 2 : stray), t = n * step + (h(2) - 0.5) * step * 0.6, X = m * kx / k2 + kx / k * s + ax * t, Y = m * ky / k2 + ky / k * s + ay * t, x = w.x(X), y = w.y(Y), p = at(x, y);
                if (!p || p.foil || p.crop !== crop || p.way !== way || on(x, y) !== field || at(x + 0.8, y + 0.8) !== p || at(x - 0.8, y - 0.8) !== p || at(x + 0.8, y - 0.8) !== p || at(x - 0.8, y + 0.8) !== p || w.off(x, y) < 1.1) continue;
                if (tram) { const f = X * tram[0] + Y * tram[1] + 0.5, a = abs(f - floor(f) - 0.5) * ROW[crop]; if (abs(a - 0.9) < 0.34) continue; }
                const l = (crop === CROP.beds ? 84 : 112) + 24 * p.lot + 26 * (h(3) - 0.5), sweet = crop === CROP.lavender ? 0.72 + 0.14 * rnd : rnd;
                deck.hue[0] = l + 14 * (p.lot - 0.5) + (crop === CROP.beds ? 40 * (p.lot * 7 % 1 - 0.4) : 0); deck.hue[1] = l; deck.hue[2] = l * 0.95;
                if (clumps) deck.shade((h(4) - 0.5) * 0.9, (h(5) - 0.5) * 0.9, 0.35 + 0.35 * h(6)); else deck.shade(0, 0, 1);
                deck.add(x, y, ground(x, y) + mid - (mid ? 0 : 0.02), (h(7) - 0.5) * 0.24, (h(8) - 0.5) * 0.24, 1, (h(9) - 0.5) * 0.8, C[cell], ID[id], sweet, high * (0.86 + 0.28 * h(10)) * (1 + 0.25 * smooth(n0, R, d)) * (1 - 0.6 * smooth(0.8, 1, d / R)), clumps ? 0.02 : 0.4, 0.5);
            }
        }
    }
    deck.shade(0, 0, 1);
    return (x, y) => { const p = at(x, y); return !!p && p.crop !== CROP.hay; };
}

/** Where still water is, by the map's class. */
const STILL = new Set(['pond', 'lake', 'basin', 'reservoir', 'oxbow']);
/**
 * Reeds along natural banks, and on ponds water lilies, or lotus where summers are hot and damp.
 * @param {{deck:object, water:object[], tier:string, w:object, on:Function, ground:Function, zone:string, soft:(x:number, y:number) => boolean, still:(x:number, y:number) => boolean, C:object, ID:object}} o `soft`: is the bank there grown over; `still`: is this a pond
 */
export function growShore({ deck, tier, w, on, ground, zone, soft, still, C, ID }) {
    const R = { medium: 60, high: 110, max: 140 }[tier];
    if (!R || zone === 'arid') return;
    const I0 = floor(w.x0), J0 = floor(w.y0), r = ceil(R * w.s), lotus = /tropic|warm|east/.test(zone), wet = (x, y) => on(x, y) === 3, patch = (I, J, k) => { const i = floor(I / 9), j = floor(J / 9), u = smooth(0, 1, I / 9 - i), v = smooth(0, 1, J / 9 - j), q = (a, b) => hash(i + a, j + b, k); return (q(0, 0) * (1 - u) + q(1, 0) * u) * (1 - v) + (q(0, 1) * (1 - u) + q(1, 1) * u) * v; };
    for (let J = J0 - r; J <= J0 + r; J++) for (let I = I0 - r; I <= I0 + r; I++) {
        const x = w.x(I + 0.5), y = w.y(J + 0.5);
        if (!wet(x, y)) continue;
        const d = hypot(x, y), thick = min(1, (14 / d) ** 1.1) * (tier === 'medium' ? 0.5 : 1), h = (k) => hash(I, J, k);
        if (d > R) continue;
        // How far the bank is, up to five metres, and what it is like.
        let bank = 0;
        for (const q of [1.2, 2.6, 4.8]) { for (let a = 0; a < 8 && !bank; a++) { const X = x + q * cos(a * PI / 4), Y = y + q * sin(a * PI / 4); if (!wet(X, Y)) bank = soft(X, Y) ? q : -q; } if (bank) break; }
        if (!bank) continue;
        const reeds = patch(I, J, 131) > 0.44, z = ground(x, y), tint = (k) => { const l = 118 + 26 * h(k); deck.hue[0] = l + 6; deck.hue[1] = l; deck.hue[2] = l * 0.94; };
        if (bank > 0 && bank < 2 && reeds && w.off(x, y) > 4 + 4 * h(149)) {      // (not before the eyes of him who arrives)
            for (let q = 0, n = 6 * thick + h(140); q < n - 0.5; q++) { tint(141 + q); deck.add(x + h(150 + q) - 0.5, y + h(160 + q) - 0.5, z - 0.05, (h(170 + q) - 0.5) * 0.3, (h(180 + q) - 0.5) * 0.3, 1, h(190 + q) - 0.5, C.reed, ID.reed, h(200 + q), (1.25 + 0.75 * h(210 + q)) * (1 - 0.55 * smooth(0.8, 1, d / R)), 0.4, 0.5); }
        } else if (bank > 1.5 && patch(I + 400, J, 132) > 0.56 && still(x, y)) {      // (never at a quay: a canal between walls is kept clear)
            if (h(141) > 0.42 * thick + 0.08) continue;
            tint(142);
            if (lotus && patch(I, J + 900, 133) > 0.45) deck.add(x, y, z - 0.03, 0.1 * (h(143) - 0.5), 0.1 * (h(144) - 0.5), 1, h(145) - 0.5, C.lotus, ID.lily, h(146), 0.95 + 0.4 * h(147), 0.12, 0.5);
            else if (d < R * 0.7) deck.add(x, y, z + 0.02 + 0.01 * h(148), sin(h(143) * 6.28), cos(h(143) * 6.28), 0, 0, C.lily, ID.lily, h(146), 0.6 + 0.4 * h(147), 0, 0.5);
        }
    }
}
export { STILL };
