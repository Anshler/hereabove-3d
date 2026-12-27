/**
 * GLSL for deep winter over the real surroundings (render/moods.js frostOf): carved snow, rime, ice, snow streaming along the
 * ground (WINTER_CHUNK, for every surface: scenery.glsl.js FRAG_HEAD). (Ice in the air: rain.glsl.js.)
 * All of it is behind uFrost, uHoar and uBlow, 0 in any other weather.
 */
export const WINTER_CHUNK = /* glsl */`
uniform vec4 uFrost;       // how deep the winter is, 0…1; the ice on fresh water and on the sea, 0…1; the sea's level (local m)
uniform vec4 uHoar;       // white frost, 0…1; how far up snow lies (local m); how far the water on the streets is ice, 0…1; how deep the snow is (m)
uniform vec4 uBlow;        // downwind (xy); how far the wind has run (m); how much snow it drives along the ground
uniform sampler2D uDetail; // geo/detail.js; g: soft noise, 8 to 64 cells a tile
uniform sampler2D uGrain;  // smooth noise, 128 cells a tile (render/town.js); its mips fade it to the mean
// One steps from place to place, and each has metres of its own: what is only drawn lies on the map, or it would leap with every step.
uniform vec3 uMapO;        // p.xy * uMapO.z + uMapO.xy: metres on the map, which begin again every 500 m; what lies there repeats a whole number of times in them
uniform vec2 uWalk;        // p.xy + uWalk: metres from where the walk began, for what does not repeat
uniform vec2 uLay;         // the same along and across the wind
vec2 turned(vec2 p) { return vec2(dot(p, uBlow.xy), dot(p, vec2(-uBlow.y, uBlow.x))); }
vec2 downwind(vec2 p) { return turned(p) + uLay; }
// Snow as the wind leaves it (m): broad drifts, sharp-lipped ridges along the wind (sastrugi), fine ripples across it.
float drifted(vec2 w) {
    float a = texture(uDetail, w / vec2(31.0, 17.0)).g, b = texture(uDetail, w / vec2(13.0, 5.7) + a * 0.12, 0.3).g, c = texture(uDetail, w / vec2(1.9, 3.7) + 0.71).g;
    float lip = max(1.0 - abs(b - 0.5) * 5.0, 0.0);
    return 0.42 * a + 0.055 * lip * lip * (3.0 - 2.0 * lip) * smoothstep(0.42, 0.60, a) + 0.017 * c;
}
// Its slope (xy) and how high on a drift p lies, 0…1.
vec3 carved(vec2 p, float px) {
    vec2 w = downwind(p), e = vec2(max(0.025, px), 0.0);
    float h = drifted(w);
    vec2 g = (vec2(drifted(w + e), drifted(w + e.yx)) - h) / e.x;
    return vec3(uBlow.xy * g.x + vec2(-uBlow.y, uBlow.x) * g.y, smoothstep(0.13, 0.33, h));
}
// Packed snow is pale on its crests; in the hollows it shows the blue it has inside.
vec3 packed(float h) { return mix(vec3(0.47, 0.67, 0.82), vec3(0.86, 0.93, 0.97), h); }
// Ice at p, seen along e: black where one looks down into it, turquoise where it is thick, white where it cracked and healed;
// deeper down more cracks, and strings of bubbles.
float cracks(vec2 p, float wide, float px, float soft) { return 1.0 - textureLod(uDetail, p / wide, max(log2(max(px * 512.0 / wide, 1e-3)), soft)).b; }
vec3 iceBody(vec2 p, vec3 e, float px) {
    p += uWalk;
    vec2 deep = p + e.xy / max(-e.z, 0.12) * 0.16, g = deep / 0.23, id = floor(g);
    float thick = texture(uDetail, p / 71.0).g, k = fract(sin(dot(id, vec2(12.99, 78.23))) * 437.5), q = length(fract(g) - 0.5 - 0.3 * sin(id.yx * 7.1 + id * 3.7)) / (0.05 + 0.17 * k * k);
    vec3 c = mix(mix(vec3(0.012, 0.040, 0.060), vec3(0.045, 0.205, 0.250), smoothstep(0.42, 0.62, thick)), vec3(0.16, 0.38, 0.44), 0.6 * cracks(deep, 21.0, px, 1.8));
    c += vec3(0.20, 0.30, 0.33) * step(0.6, k) * smoothstep(0.50, 0.62, thick + 0.1 * k) * (1.0 - smoothstep(0.55, 1.3, q)) * (1.0 - smoothstep(0.008, 0.02, px));
    return mix(c, vec3(0.62, 0.78, 0.84), 0.85 * max(min(2.2 * cracks(p + thick * 2.0, 34.0, px, 2.0), 1.0), 0.55 * cracks(p + 2.7, 9.1, px, 0.9) * (1.0 - smoothstep(0.1, 0.6, px))));
}
// Rime: a wall gives up its colour, and what the wind threw at it sticks, most at its foot and on the side it blows from. (at: metres on it)
float crumb(vec2 p) { return texture(uGrain, p * 0.0133).r * 0.42 + texture(uGrain, p * 0.039).r * 0.30 + texture(uGrain, p * 0.18).r * 0.28; }
vec3 rimed(vec3 c, vec3 n, float up, vec2 at) {
    c = mix(c, dot(c, vec3(0.30, 0.50, 0.20)) * vec3(0.50, 0.73, 0.90), 0.86 * uFrost.x);
    float k = crumb(at), to = max(dot(n.xy, -uBlow.xy), 0.0), foot = exp(-max(up, 0.0) / (0.30 + 0.45 * to));
    return mix(c, packed(0.5), uFrost.x * (0.88 * smoothstep(0.62, 0.90, foot + 0.55 * k) + (0.14 + 0.16 * to) * smoothstep(0.15, 0.95, k)) * (1.0 - 0.2 * foot));
}
// Knee-deep snow streaming over the ground in long tongues: how much of it lies before a surface r metres away along e,
// h above the ground there.
float driven(vec2 p, float h, float down, float r) {
    vec2 w = downwind(p);
    float a = texture(uDetail, vec2(w.x - uBlow.z, w.y) / vec2(55.0, 8.0)).g, b = texture(uDetail, vec2(w.x - uBlow.z * 1.375, w.y) / vec2(13.75, 2.9) + a * 0.3).g;
    return uBlow.w * exp(-max(h, 0.0) / 0.28) * min(0.055 / (max(down, 0.0) + 0.012), 0.10 * r) * smoothstep(0.42, 0.66, a * 0.55 + b * 0.45) * 2.6;
}
`;
