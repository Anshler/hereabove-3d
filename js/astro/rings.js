/**
 * The rings of the four giants (pure): how dense they are at a radius, and how brightly their dust glows against the light.
 *
 * Two kinds of ring look quite different with the Sun behind them. Saturn's main rings are boulders and pebbles of ice: light comes
 * through where they are thin (the C ring, the Cassini Division), and the B ring is dark. The faint rings of Jupiter, Uranus and Neptune, and
 * Saturn's F, G and E rings, are largely dust of the size of the wavelength, which throws light forward: all but invisible from the sunny side, they
 * shine against the light. So a ring has a `depth` (normal optical depth) and a `glow` (the brightness of its dust seen against the Sun, on
 * the scale of the picture: the depths of dust are 1e-6 to 1e-3, and only their order is kept).
 *
 * Saturn's depths come from a map of the real rings (astro/saturn-rings.js). Radii and widths of the others: Jupiter, Ockert-Bell et al.
 * 1999 and Showalter et al. 2008; Uranus, French et al. 1991 (the nine main rings, λ and ε; the dust lanes between them as Voyager 2's one
 * picture against the light shows them, schematic); Neptune, Porco et al. 1995; Saturn's outer rings, Showalter et al. 1991 and Horányi et al. 2009.
 * Checked against NASA's ring fact sheets (nssdc.gsfc.nasa.gov): Jupiter's main ring, Uranus' rings 6, 5, λ and ε, all of Neptune's; not checked there: Uranus' α to δ.
 *
 * @module astro/rings
 */
import { SHAPES } from './disc.js';
import { DEPTHS, FROM_KM, TO_KM, SAMPLES } from './saturn-rings.js';

/** A ring: [inner, outer edge (km), normal optical depth, glow of its dust]. Narrow ones are drawn no narrower than a sample. */
const J = [[92000, 122500, 0, 0.05], [122500, 125000, 1e-5, 0.32], [125000, 127200, 1e-5, 0.55], [127200, 128700, 1e-5, 1.0], [128700, 129000, 1e-5, 0.5], [129000, 182000, 0, 0.03], [182000, 226000, 0, 0.01]];
const U = [[38000, 41400, 0, 0.03], [41400, 50000, 0, 0.11], [50000, 51300, 0, 0.16],
    [41835, 41839, 0.3, 0.5], [42232, 42236, 0.5, 0.5], [42569, 42573, 0.3, 0.45], [44713, 44723, 0.7, 0.7], [45656, 45666, 0.35, 0.7], [47174, 47178, 0.4, 0.5],
    [47625, 47629, 1.5, 0.6], [48297, 48303, 0.5, 0.6], [50021, 50025, 0.1, 1.6], [51110, 51188, 1.4, 1.1]];
const V = [[40900, 42900, 1e-4, 0.14], [53145, 53255, 0.003, 1.0], [53255, 57200, 1e-4, 0.09], [57150, 57250, 1e-4, 0.2], [62900, 62965, 0.005, 1.5]];
const SA = [[66900, 74490, 1e-5, 0.02], [140180, 140270, 0.1, 2.2], [139700, 140900, 0.01, 0.25], [166000, 168500, 1e-6, 0.07], [168500, 174000, 1e-6, 0.03]];

const system = (id, innerKm, outerKm, parts) => {
    const R = SHAPES[id].eqRadiusKm;
    return Object.freeze({ id, inner: innerKm / R, outer: outerKm / R, parts: Object.freeze(parts.map(([a, b, depth, glow]) => Object.freeze([a / R, b / R, depth, glow]))) });
};
/** Ring systems by planet, radii in equatorial radii. */
export const RING_SYSTEMS = Object.freeze({
    jupiter: system('jupiter', 90000, 228000, J),
    saturn: system('saturn', 65000, 176000, SA),
    uranus: system('uranus', 37500, 51500, U),
    neptune: system('neptune', 40500, 63200, V),
});

/** Saturn's depth by sample, unpacked once. */
let saturn = null;
function saturnDepths() {
    if (saturn) return saturn;
    const bin = atob(DEPTHS);
    saturn = new Float32Array(SAMPLES);
    for (let i = 0; i < SAMPLES; i++) saturn[i] = 6 * (bin.charCodeAt(i) / 255) ** 2;
    return saturn;
}

/** Saturn's main rings at a radius in km, between the samples. */
function mainRings(km) {
    const x = (km - FROM_KM) / (TO_KM - FROM_KM) * SAMPLES - 0.5, i = Math.floor(x), T = saturnDepths();
    if (i < 0 || i >= SAMPLES - 1) return 0;
    return T[i] + (T[i + 1] - T[i]) * (x - i);
}

/**
 * Normal optical depth of a planet's rings at a radius (equatorial radii); 0 outside them or without any.
 * @param {string} id
 * @param {number} r
 * @returns {number}
 */
export function ringDepth(id, r) {
    const s = RING_SYSTEMS[id];
    if (!s || !(r >= s.inner && r <= s.outer)) return 0;
    let d = id === 'saturn' ? mainRings(r * SHAPES.saturn.eqRadiusKm) : 0;
    for (const p of s.parts) if (r >= p[0] && r <= p[1]) d = Math.max(d, p[2]);
    return d;
}

/**
 * The profile for drawing: `n` samples evenly from `inner` to `outer`, two numbers each (depth, glow). A ring narrower than a sample
 * keeps its light: it fills one, thinned by its share of it.
 * @param {string} id
 * @param {number} n
 * @param {Float32Array} [out] 2·n
 * @returns {Float32Array}
 */
export function ringProfile(id, n, out = new Float32Array(2 * n)) {
    const s = RING_SYSTEMS[id];
    out.fill(0);
    if (!s) return out;
    const step = (s.outer - s.inner) / n;
    if (id === 'saturn') {
        const R = SHAPES.saturn.eqRadiusKm;
        for (let i = 0; i < n; i++) {
            let d = 0;
            for (let k = 0; k < 4; k++) d += mainRings((s.inner + (i + (k + 0.5) / 4) * step) * R) / 4;
            out[2 * i] = d;
        }
    }
    for (const [a, b, depth, glow] of s.parts) {
        const i0 = Math.max(0, Math.floor((a - s.inner) / step)), i1 = Math.min(n - 1, Math.floor((b - s.inner) / step - 1e-9));
        for (let i = i0; i <= i1; i++) {
            const x0 = s.inner + i * step, share = (Math.min(b, x0 + step) - Math.max(a, x0)) / step;
            out[2 * i] = Math.max(out[2 * i], depth * share);
            out[2 * i + 1] = Math.max(out[2 * i + 1], glow * share);
        }
    }
    return out;
}
