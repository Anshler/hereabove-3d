/**
 * GLSL for the fog that hangs in the streets (render/moods.js says how much of the weather is fog).
 *  - FOG_LIGHT_CHUNK: the one light of deep fog, for everything that looks into it: the mist before a surface, the sky behind
 *    the houses, what a window mirrors (ground.glsl.js mistLight, skyAt). It comes from nowhere: slate at the end of the
 *    street, darker overhead, a low lid.
 *  - BANKS_CHUNK: its banks, a volume before the eye (air.js AIR_FRAG). They lie low, drift through the street with the wind and
 *    hide a doorway or give it back; a lamp lights the edge of the one that stands in its light.
 */
export const FOG_LIGHT_CHUNK = /* glsl */`
uniform vec4 uFogL;        // its light toward the horizon; a: how far it takes the place of the sky's
// h: the sine of the altitude looked to.
vec3 fogLight(float h) { return uFogL.rgb * mix(vec3(1.0), h > 0.0 ? vec3(0.34, 0.38, 0.42) : vec3(0.42, 0.45, 0.48), smoothstep(0.0, 0.9, abs(h))); }
`;

export const BANKS_CHUNK = /* glsl */`
${FOG_LIGHT_CHUNK}
uniform vec4 uFog;         // how thick the banks are (1/m), how strong the lamps; the ground map's width (m); the even fog between them (1/m)
uniform vec3 uFogGo;       // how far the wind has carried them (m)
uniform mediump sampler3D uFogMap;     // the clouds' billows (cloudscape.js)
uniform sampler2D uFogBare;            // the bare ground's height over the near map
uniform sampler2D uFogLamp;            // the ground map, whose fourth channel is lamplight
const float FOG_TOP = 9.0;
// The fog between the eye (local m, w: the ground under it) and a surface r metres off along d (local axes): its light, and what is left of the surface.
vec4 banks(vec3 d, vec4 eye, float r, float n0) {
    float z = eye.z - eye.w, t0 = z > FOG_TOP ? (d.z < 0.0 ? (z - FOG_TOP) / -d.z : 1e6) : 0.0, t1 = min(r, d.z > 1e-3 ? max(FOG_TOP - z, 0.0) / d.z : 1e6);
    t1 = min(t1, t0 + min(5.0 / uFog.x, 240.0));
    if (t1 <= t0) return vec4(0.0, 0.0, 0.0, 1.0);
    // (The land may rise or fall on the way: straight from here to there.)
    vec2 end = (eye.xy + d.xy * t1) / uFog.z;
    float g = (textureLod(uFogBare, end + 0.5, 0.0).r - eye.w) * step(max(abs(end.x), abs(end.y)), 0.49), T = 1.0, a = t0;
    vec3 L = fogLight(max(d.z, 0.35 * d.z)), sum = vec3(0.0);
    for (int i = 0; i < BEAM_STEPS; i++) {
        float k = (float(i) + n0) / float(BEAM_STEPS), e = (float(i) + 1.0) / float(BEAM_STEPS), t = t0 + (t1 - t0) * k * sqrt(max(k, 0.0)), b = t0 + (t1 - t0) * e * sqrt(max(e, 0.0));
        vec3 q = vec3(eye.xy + d.xy * t, z + d.z * t - g * t / t1), s = q - uFogGo;
        float lod = log2(max((b - a) * 0.5, 1.0)), wide = textureLod(uFogMap, s * vec3(0.0052, 0.0052, 0.011), 0.0).g, heap = textureLod(uFogMap, (s + 6.0 * wide) * vec3(0.019, 0.019, 0.034), lod).r;
        // Low heaps with a top of their own, some to the knee, some over the door.
        float top = mix(0.7, FOG_TOP, smoothstep(0.50, 0.92, wide) * smoothstep(0.40, 0.95, heap)), n = 0.5 * heap + 0.5 * wide;
        float m = 3.2 * smoothstep(0.64, 0.76, n) * (1.0 - smoothstep(0.55 * top, top, max(q.z, 0.0)));
        // (What stands behind the even fog is that much fainter.)
        float hide = (1.0 - exp(-uFog.x * m * (b - a))) * exp(-uFog.w * t);
        // Paler where the sky reaches in, darker in its folds and underneath.
        vec3 c = L * (0.70 + 0.75 * smoothstep(0.45, 0.85, heap) * (0.65 + 0.35 * smoothstep(0.0, 6.0, q.z)));
        if (uFog.y > 0.0) c += vec3(1.0, 0.62, 0.30) * uFog.y * textureLod(uFogLamp, q.xy / uFog.z + 0.5, 3.0).a * exp(-abs(q.z - 2.6) / 3.0);
        sum += T * hide * c;
        T *= 1.0 - hide;
        a = b;
    }
    return vec4(sum, T);
}
`;
