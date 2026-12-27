/**
 * The surroundings' own film: the tone curve the sky view's real places are shown with. Tiers with a post
 * chain put it on in the final pass (postfx.js). The low tier draws straight to the canvas, so there it sits
 * in three's place for a custom curve, which every material's `tonemapping_fragment` calls: a material that shares
 * FILM's uniforms (the land, the sky, the clouds) is graded by the hour, all others get ACES as ever.
 * @module render/film
 */
import * as THREE from 'three';

/**
 * ACES bleaches bright colour (a blue sky goes white, a red sun cream) and shuts the darks; this one keeps half
 * the hue of the lights by scaling all three channels alike, and opens the toe.
 */
export const FILM_CHUNK = /* glsl */`
vec3 filmOf(vec3 c) {
    // Contrast about middle grey, half on the light alone and half on each channel (which deepens colour too).
    c = max(c, vec3(1e-6));
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = 0.18 * pow(max(c / 0.18, vec3(1e-6)), vec3(1.12)) * pow(max(l / 0.18, 1e-6), 0.14);
    vec3 each = (1.0 - exp(-1.45 * c)) * c / (c + 0.010);
    // (The brightest channel's own answer, over its light: what all three are scaled by for the other half. Light far
    // past white gives its hue up: else the Sun, warmer than its glare, came out darker than it, a spot in its middle.)
    float top = max(max(c.r, c.g), c.b);
    return min(mix(each, c * (max(max(each.r, each.g), each.b) / top), 0.50 / (1.0 + top * top / 144.0)), vec3(0.992));
}
`;

/** Two colours of light: by day the lights' cream goes to what the Sun lights; what is blue (the sky, the shade) keeps its blue. */
export const CREAM_CHUNK = /* glsl */`
float creamOf(vec3 c, float noon) { return 1.0 - 0.80 * noon * smoothstep(0.10, 0.55, (c.b - c.r) / max(c.b, 1e-4)); }
`;

/** Shared by the graded materials: the shadows' tint and how much of the grade there is; the lights' tint and the saturation; the blacks' lift and how far the day's colours are in. */
export const FILM = { uFilmA: { value: new THREE.Vector4(1, 1, 1, 0) }, uFilmB: { value: new THREE.Vector4(1, 1, 1, 1) }, uFilmC: { value: new THREE.Vector4() } };

const NAME = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
/** Puts the film where three keeps the place for it. @returns {number} the renderer's toneMapping from now on */
export function installFilm() {
    const C = THREE.ShaderChunk;
    if (C.tonemapping_pars_fragment.includes(NAME)) C.tonemapping_pars_fragment = C.tonemapping_pars_fragment.replace(NAME, `
uniform vec4 uFilmA, uFilmB, uFilmC;
${CREAM_CHUNK}vec3 CustomToneMapping( vec3 color ) {
    if (uFilmA.w <= 0.0) return ACESFilmicToneMapping(color);
    float l = dot(color, vec3(0.2126, 0.7152, 0.0722));
    vec3 g = max(mix(vec3(l), color, uFilmB.w), max(color * 0.6 * smoothstep(0.6, 1.0, l), vec3(1e-6))) * mix(uFilmA.rgb, uFilmB.rgb, smoothstep(0.015, 0.55, l) * creamOf(color, uFilmC.w)) * toneMappingExposure + uFilmC.rgb * uFilmC.w * max(1.0 - 4.0 * l, 0.0);
    // (filmOf with all of its contrast on the light: one power instead of four, and no exponential, on the weakest chips.)
    g *= pow(max(l * toneMappingExposure / 0.18, 1e-6), 0.26);
    vec3 y = 1.45 * g, each = (1.0 - 1.0 / (1.0 + y * (1.0 + y * (0.48 + 0.235 * y)))) * g / (g + 0.010);      // (1 - exp(-y), without the exp)
    float top = max(max(g.r, g.g), g.b);
    g = min(mix(each, g * (max(max(each.r, each.g), each.b) / top), 0.35 / (1.0 + top * top / 144.0)), vec3(0.992));
    if (uFilmA.w >= 1.0) return g;
    return mix(ACESFilmicToneMapping(color), g, uFilmA.w);
}`);
    return C.tonemapping_pars_fragment.includes('uFilmA') ? THREE.CustomToneMapping : THREE.ACESFilmicToneMapping;
}

/** The hour's grade for materials that draw straight to the canvas; null where the final pass does it. */
export function setFilm(mood) {
    const a = FILM.uFilmA.value, b = FILM.uFilmB.value;
    a.w = mood ? mood.k : 0;
    if (!a.w) return;
    const e = mood.expo ?? 1;                                // (the weather's light; its contrast is left out here)
    a.set(mood.shadow.x * e, mood.shadow.y * e, mood.shadow.z * e, a.w);
    b.set(mood.light.x * e, mood.light.y * e, mood.light.z * e, mood.sat);
    FILM.uFilmC.value.set(mood.lift.x, mood.lift.y, mood.lift.z, mood.noon);
}
