/**
 * GLSL for the photographed surfaces (render/matter.js): `matter(l, p, dx, dy)` gives the factor on a surface's own colour at p (metres), and leaves its relief in
 * `mTilt` (the slope along p's axes) and how rough it is in `mRough`. `sheen` is what such a surface mirrors of the Sun and of all that lies round it.
 */
/** name, how wide a tile is (m; as in data/matter/index.json), how rough it is on the whole. */
export const LAYERS = Object.freeze([
    ['asphalt', 1.6, 0.86], ['asphaltOld', 3.2, 0.84], ['concrete', 2.2, 0.80], ['concreteOld', 2.6, 0.84], ['plaster', 2.0, 0.88], ['plasterOld', 3.0, 0.88], ['peeled', 2.6, 0.88], ['brick', 2.4, 0.86],
    ['rubble', 2.6, 0.88], ['limestone', 2.4, 0.84], ['setts', 1.15, 0.72], ['boards', 1.9, 0.74], ['boardsDark', 1.9, 0.62], ['rust', 1.8, 0.80], ['kawara', 2.9, 0.42], ['clay', 2.9, 0.78],
    ['barkRidged', 1.0, 0.92], ['barkPlates', 1.0, 0.86], ['gravel', 1.5, 0.90], ['soil', 2.2, 0.94], ['grass', 1.4, 0.90], ['render', 2.4, 0.84], ['stains', 3.4, 0.80], ['tiles', 2.0, 0.40],
].map((r) => Object.freeze(r)));
/** Photographed rooms (scripts/build-matter.py ROOMS): how many shops, homes and offices, in this order, after the surfaces. */
export const ROOMS = Object.freeze([12, 8, 4]);
const N = LAYERS.length, of = (i) => LAYERS.map((r) => r[i].toFixed(2)).join(', ');
/** Its number in the shaders: M_plaster and so on. */
const NAMES = LAYERS.map(([name], i) => `#define M_${name} ${i}`).join('\n');

/** The town's noise, from its own texture or from the stack's first layer (before anything that reads it). */
export const GRAIN_CHUNK = /* glsl */`
#ifdef MATTER
uniform mediump sampler2DArray uMatter;
#define GRAIN(q) texture(uMatter, vec3(q, 0.0))
#define GRAIN_AT(q, l) textureLod(uMatter, vec3(q, 0.0), (l) + float(MATTER))
#else
uniform sampler2D uGrain;  // smooth noise, 128 cells a tile (render/town.js); its mips fade it to the mean
#define GRAIN(q) texture(uGrain, q)
#define GRAIN_AT(q, l) textureLod(uGrain, q, l)
#endif
`;

/** After FRAG_HEAD. */
export const MATTER_CHUNK = /* glsl */`
#ifdef MATTER
uniform float uMatterK;
${NAMES}
const float M_WIDE[${N}] = float[${N}](${of(1)}), M_ROUGH[${N}] = float[${N}](${of(2)});
vec2 mTilt = vec2(0.0);
float mRough = 0.9;
vec3 matter(int l, vec2 p, vec2 dx, vec2 dy) {
    float w = M_WIDE[l], z = float(2 * l);
    vec3 c = textureGrad(uMatter, vec3(p / w, z + 1.0), dx / w, dy / w).rgb, s = textureGrad(uMatter, vec3(p / w, z + 2.0), dx / w, dy / w).rgb;
    mTilt = (s.xy * 255.0 - 127.5) / 127.5;
    mRough = clamp(M_ROUGH[l] + (s.z - 0.5) * 0.8, 0.12, 1.0);
    return min(4.0 * c * c, vec3(2.4));
}
// What one sees of a photographed room toward v from its middle (along the front, up, into it); lod: how coarse.
vec3 roomSeen(int i, vec3 v, float lod) {
    v /= abs(v.x) + abs(v.y) + abs(v.z);
    vec2 o = v.y >= 0.0 ? v.xz : (1.0 - abs(v.zx)) * vec2(v.x >= 0.0 ? 1.0 : -1.0, v.z >= 0.0 ? 1.0 : -1.0);
    float h = 0.5 * exp2(lod) / (128.0 * exp2(float(MATTER)));
    vec3 c = textureLod(uMatter, vec3(clamp(o * 0.5 + 0.5, h, 1.0 - h), float(2 * ${N} + 1 + i)), lod).rgb;
    return 4.0 * c * c;
}
// Which room of its kind (0 shop, 1 home, 2 office) a lot (0…1) has.
int roomOf(int kind, float lot) { return kind == 0 ? int(lot * ${ROOMS[0]}.0) : kind == 1 ? ${ROOMS[0]} + int(lot * ${ROOMS[1]}.0) : ${ROOMS[0] + ROOMS[1]} + int(lot * ${ROOMS[2]}.0); }
// The same without a tile one could find: each patch of ground takes it from somewhere else, turned another way, and they run into one another.
vec3 matterWild(int l, vec2 p, vec2 dx, vec2 dy) {
    float k = GRAIN_AT(p * 0.002, 0.0).r * 8.0, i = floor(k), f = smoothstep(0.40, 0.60, k - i);      // (twice only where two run together)
    vec2 a = sin(vec2(3.0, 7.0) * (i + 1.0)) * 7.3, b = sin(vec2(3.0, 7.0) * (i + 2.0)) * 7.3;
    vec3 c = matter(l, p + a, dx, dy);
    if (f > 0.0) { vec2 t = mTilt; float r = mRough; c = mix(c, matter(l, p.yx + b, dx.yx, dy.yx), f); mTilt = mix(t, mTilt.yx, f); mRough = mix(r, mRough, f); }
    return c;
}
// What stands and shines round about, seen from p toward R: walls and sky as the probes know them, and the sky itself in what is smooth. What is rough (gleam: how rough, with the wet on
// it) shows next to nothing of it, and the light from all sides, soft, will do: asking the probes again for every plastered wall cost Max two milliseconds.
vec3 aroundAt(vec3 p, vec3 R, float rough_, float gleam, vec3 soft) {
    float own = 1.0 - smoothstep(0.60, 0.74, gleam);
    if (own <= 0.0) return soft;
#ifdef GI
    vec2 far = abs(p.xy) / GI_BOX;
    vec3 c = uGiOn > 0.0 && max(far.x, far.y) < 0.95 ? probesAt(p, R) : uAmbient * (0.62 + 0.38 * R.z);
#else
    vec3 c = uAmbient * (0.62 + 0.38 * R.z);
#endif
    float s = (1.0 - smoothstep(0.25, 0.62, rough_)) * smoothstep(0.0, 0.35, R.z);
    return mix(soft, s > 0.0 ? mix(c, skyToward(R), s) : c, own);
}
// GGX with Smith's shadowing, for what is no metal; and round about it the light from where it mirrors, as blurred as it is rough.
vec3 sheen(vec3 p, vec3 n, vec3 e, float rough_, float sun, vec3 around) {
    vec3 h = normalize(uKeyDir - e);
    float a = max(rough_ * rough_, 0.02), nv = max(-dot(n, e), 1e-3), nl = max(dot(n, uKeyDir), 0.0), nh = max(dot(n, h), 0.0), vh = max(-dot(e, h), 0.0);
    float d = nh * nh * (a * a - 1.0) + 1.0, D = a * a / (d * d), k = a * 0.5, V = 0.25 / ((nv * (1.0 - k) + k) * (nl * (1.0 - k) + k)), F = 0.04 + 0.96 * pow(max(1.0 - vh, 0.0), 5.0);
    vec3 c = uKeyCol * (sun * nl * min(D * V * F, 6.0));
    float f = 0.04 + (max(1.0 - rough_, 0.04) - 0.04) * pow(max(1.0 - nv, 0.0), 5.0);
    return c + around * f * (1.0 - 0.35 * rough_);
}
#endif
`;
