/**
 * Small skies painted from the time bar's colours (ui/sky-palette.js) for a Sun altitude: the swatches of the day's moments
 * and the picture on a place's card, with a dark outline of roofs, hills, trees or water in front. No image files.
 *
 * @module ui/sky-picture
 */
import { s } from './dom.js';
import { SKY_LUT, skyLutIndex, smooth } from './sky-palette.js';

const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
const css = (c) => `rgb(${c.map((v) => Math.round(Math.min(255, Math.max(0, v)))).join(',')})`;
/** The bar's colour for an altitude, as bright as paint may be (the bar's own keeps white text readable). */
function paint(alt, gain) {
    const i = skyLutIndex(alt);
    return [SKY_LUT[i] * gain, SKY_LUT[i + 1] * gain, SKY_LUT[i + 2] * gain];
}

/**
 * The sky's three colours, zenith to horizon, for a Sun altitude. Pure.
 * @param {number} alt degrees @returns {[string, string, string]}
 */
export function skyStops(alt) {
    const day = smooth(4, 26, alt), glow = smooth(-11, -1, alt) * (1 - smooth(5, 24, alt));
    const top = mix(paint(alt - 5, 1.75), [52, 112, 188], day), mid = mix(paint(alt + 1, 2.1), [104, 164, 222], day);
    return [css(top), css(mix(mid, [214, 128, 128], glow * 0.45)), css(mix(mix(mid, [206, 228, 244], day), [255, 184, 112], glow))];
}

/** CSS background of that sky. */
export function skyCss(alt) {
    const [a, b, c] = skyStops(alt);
    return `linear-gradient(180deg, ${a}, ${b} 58%, ${c} 92%)`;
}

/** Outlines, 120 × 40, drawn from the bottom edge. */
const SHAPES = {
    roofs: 'M0 40V26h9v-5h4v5h10v-9l7-5 7 5v9h8V15h13v11h6v-7h3v-6h1v6h9v9h8v-6l6-4 6 4v6h9v-9h14v21z',
    city: 'M0 40V24h8V13h9v11h5V8h8v16h4V16h10v9h5V4h2V1h1v3h6v21h6V12h9v13h5V9l5-4v20h7V17h9v8h7V11h8v13h6v16z',
    hills: 'M0 40V30l14-9 10 5 16-17 12 10 9-7 15 15 13-8 12 9 9-4 10 6v10z',
    fuji: 'M0 40v-8l18-3 22-10L55 5l4 1 4-1 15 14 22 10 20 3v8z',
    peak: 'M0 40V24l16 5 14-9 12 8 18-22 5 9 9 14 12-6 18 11 16-9v15z',
    domes: 'M0 40V32h12v-5h6v5h14v-6c0-6 4-9 8-9l1-5 1 5c4 0 8 3 8 9v6h16v-4h5V10l3-6 3 6v18h7v4h18v-4h8v4h10v8z',
    water: 'M0 40V31h10v-4h6v4h9v-7h5v7h12v-3h9v3h21v-5h7v5h12v-3h8v3h21v9z',
    trees: 'M0 40V28c2-7 9-9 12-4 1-9 12-10 14-1 3-5 9-4 10 1 4-10 17-9 18 1 4-4 9-3 10 2 2-11 16-12 19-2 3-5 10-5 11 1 4-7 13-6 14 1 4-4 10-3 12 2v11z',
};

/** The outline of a place as an SVG. @param {keyof typeof SHAPES} shape @param {number} alt the Sun's altitude */
export function outline(shape, alt) {
    const i = skyLutIndex(alt - 8), k = 0.42 + 0.35 * smooth(0, 30, alt);
    return s('svg', { viewBox: '0 0 120 40', preserveAspectRatio: 'none', 'aria-hidden': 'true', class: 'pic__line' },
        s('path', { d: SHAPES[shape] ?? SHAPES.roofs, fill: css([SKY_LUT[i] * k, SKY_LUT[i + 1] * k, SKY_LUT[i + 2] * k]) }));
}
