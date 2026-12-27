/**
 * The rainbow: what sunlit rain toward e sends back. A drop throws light back at up to 42° from the point opposite the Sun, most of it at
 * that edge, red outermost; after one more turn inside it at 50° and more, the other way round and fainter. Between the two there is none.
 * The Sun is half a degree wide, so the colours run into each other. Used by render/air.js, and by weather.glsl.js where that pass is not.
 */
export const BOW_CHUNK = /* glsl */`
uniform vec4 uBow;         // toward the point opposite the Sun, or the Moon; how strong
uniform vec4 uBowC;        // the light that makes it; how little of its colour the eye sees
uniform float uBowGo;      // how far the showers have drifted
vec3 lobes(vec3 x, vec3 inward, vec3 outward) { vec3 s = x / mix(outward, inward, step(x, vec3(0.0))); return exp(-s * s); }
vec3 bow(vec3 e, vec3 up, float dist) {
    float c = dot(e, uBow.xyz);
    if (c < 0.545) return vec3(0.0);                         // (57 degrees)
    float a = degrees(acos(min(c, 1.0)));
    vec3 one = lobes(a - vec3(42.10, 41.60, 41.00), vec3(0.62, 0.58, 0.55), vec3(0.38)), two = lobes(a - vec3(50.90, 51.75, 52.80), vec3(0.60), vec3(0.95, 1.0, 1.1));
    one.r += 0.22 * one.b * (1.0 - smoothstep(40.6, 41.1, a));       // (violet)
    vec3 b = one + 0.40 * two + (0.10 + 0.07 * a / 42.0) * (1.0 - smoothstep(41.4, 42.2, a)) + 0.045 * smoothstep(51.5, 53.0, a) * (1.0 - smoothstep(53.5, 57.0, a));
    b = mix(b, vec3(dot(b, vec3(0.30, 0.46, 0.24))), uBowC.a);
    // Never one even hoop: the rain hangs in curtains that wander through it. There is more of it toward the ground than high up, and none
    // to speak of before what stands close by.
    float side = dot(e, cross(up, uBow.xyz)), curtain = 0.66 + 0.24 * sin(side * 6.1 + uBowGo) + 0.18 * sin(side * 14.7 - 1.7 * uBowGo + 2.0);
    return b * uBowC.rgb * (uBow.w * curtain * (1.0 - exp(-0.8 / max(dot(e, up), 0.04))) * (1.0 - exp(-dist / 350.0)));
}
`;
