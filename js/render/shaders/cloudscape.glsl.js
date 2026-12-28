/**
 * GLSL for the heaped clouds (render/cloudscape.js): their shape, the march that lights them into a map
 * of the sky, the shadow they throw on the land and the rays between them.
 *
 * The map is an octahedral picture of the upper half of the sky. It holds light, not colour: the hour
 * can change over a finished map, and eight bits a channel do on every tier. Weighted by the cover (a):
 * r the Sun's or the Moon's light as s / (1 + s), g how open to the sky overhead, b log2(1 + km) / 7.
 *
 * Under it in the same target lies a band: the lowest 27 degrees all round, unrolled into three rows, for the clouds
 * that stand far off (weather.js turretsOf). They need the finer grain, and go with the wind at a pace of their own.
 */

/** Sky direction (x east, y north, z up) → place in a map's slot, and back. */
export const OCT_CHUNK = /* glsl */`
vec2 octOf(vec3 d) {
    vec2 q = d.xy / max(abs(d.x) + abs(d.y) + max(d.z, 0.0), 1e-5);
    return vec2(q.x + q.y, q.x - q.y) * 0.5 + 0.5;
}
vec3 octDir(vec2 u) {
    vec2 e = u * 2.0 - 1.0, q = vec2(e.x + e.y, e.x - e.y) * 0.5;
    return normalize(vec3(q, max(1.0 - abs(q.x) - abs(q.y), 0.0)));
}
// Distance (km) along sine-of-altitude s to a shell h km up, over the curved Earth.
float shell(float s, float h) {
    float b = 6371.0 * s, c = h * (12742.0 + h);
    return c / (sqrt(max(b * b + c, 0.0)) + b);
}
`;

/** The map's share of its target's height. */
export const MAP_Y = 32 / 47;
/** Sky direction → place in a slot's band; and back (px from its corner, n wide). */
export const BAND_CHUNK = /* glsl */`
vec2 bandOf(vec3 d, vec4 slot) {
    float a = atan(d.x, d.y) * 0.4774648 + 1.5, r = clamp(floor(a), 0.0, 2.0), e = 6.4 * slot.w;
    vec2 u = vec2(mix(slot.w, 1.0 - slot.w, a - r), (r + clamp(d.z / 0.46 + 0.02, e, 1.0 - e)) * 0.15625);
    return vec2(slot.x + slot.z * u.x, (1.0 + slot.y * 0.46875 + slot.z * u.y) * ${MAP_Y});
}
vec3 bandDir(vec2 p, float n) {
    float h = n * 0.15625, r = floor(p.y / h), a = ((r + (p.x - 0.5) / (n - 1.0)) - 1.5) / 0.4774648, s = (p.y / h - r - 0.02) * 0.46;
    return vec3(vec2(sin(a), cos(a)) * sqrt(max(1.0 - s * s, 0.0)), s);
}
`;

/** The shape of the heaped clouds. cloudscape.js bodyAt() is the same function on the CPU. */
export const BODY_CHUNK = /* glsl */`
uniform sampler2D uNoise;
uniform mediump sampler3D uBillow;
uniform mat2 uTapM[6];     // km → tiles of the noise, two taps per layer (low, mid, high)
uniform vec2 uTapO[6];
uniform vec4 uTapW[6];
uniform vec4 uHeap;        // base (km), depth (km), threshold of the field, km of cloud per unit of it
uniform vec4 uLump;        // field that gives the full height; the billows' depth (km) at the base, above it; edge (km)
uniform vec4 uTower;       // how far short of the threshold the coarse field may fall under an anvil (0: none), extinction (1/km), top of it all (km), roughness of the base (km)
uniform vec4 uForm;        // 0 heaps apart … 1 one deck; how wide they spread (1/x); how they lean with the wind (km/km)
uniform float uDeck;       // how closed they are, a thunderstorm's too (whose uForm.x is 0)
uniform vec4 uBillO;       // where the billows are cut from; w: how much finer than usual
// How deep inside a cloud the point q lies (km, z its height above the ground): about a signed
// distance. lod: detail as log2(footprint / 45 m); near: with the smallest billows.
float body(vec3 q, float lod, bool near) {
    float up = q.z - uHeap.x;
    // (Not its finest grain: drawn up through the whole cloud it would stand as threads.)
    vec2 p = (q.xy - uForm.zw * up) * uForm.y;
    vec4 a = textureLod(uNoise, uTapM[0] * p + uTapO[0], max(lod - 0.6, 1.2));
    float k = dot(a, uTapW[0]) + dot(textureLod(uNoise, uTapM[1] * p + uTapO[1], max(lod + 0.8, 2.4)), uTapW[1]) - uHeap.z, D = uHeap.y * mix(0.45 + 1.1 * a.a, 0.8 + 0.5 * a.a, uForm.x);
    // The nearest of the flank, the domed top (its height over its steepness: a distance, or the billows would be
    // drawn out into drapery) and the flat base.
    float side = k * uHeap.w, c = max(k, 0.003) / uLump.x, g = D / (uHeap.w * uLump.x);
    float f = min(min(side, (D * min(sqrt(max(c, 0.0)), 1.2) - up) * inversesqrt(max(1.3 + 0.25 * g * g / c, 1.0))), up + 0.02), lid = uHeap.y * 0.97, slab = -9.0;
    if (uTower.x > 0.0 && up > lid - 1.3) {
        // Under the lid of the weather a thundercloud spreads into an anvil: one broad slab about every strong heart,
        // which the field, read coarsely, finds; drawn out downwind, thin at its rim, hanging lower toward the heart.
        vec2 o = uForm.zw * 16.0;
        float r = -1.0;
        for (int i = 0; i < 2; i++) {
            vec2 h = p - o * float(i) * uForm.y;
            r = max(r, dot(textureLod(uNoise, uTapM[0] * h + uTapO[0], 4.6), uTapW[0]) + dot(textureLod(uNoise, uTapM[1] * h + uTapO[1], 4.6), uTapW[1]) - uHeap.z + uTower.x * (1.0 - 0.45 * float(i)));
        }
        r *= uHeap.w * 1.5;
        float in01 = clamp(r / 2.4, 0.0, 1.0);
        f = min(f, lid + 0.55 - up);
        slab = min(min(r, lid + 0.42 - up), up - lid + 0.05 + 0.95 * in01 * in01);
    }
    if (max(f, slab) < -0.1) return max(f, slab);
    float lump = mix(uLump.y, uLump.z, smoothstep(0.02, 0.42, up));
    // The billows repeat every three kilometres. Under a closed deck one looks along their rows for fifty: far off, where they
    // would run together in rays on the horizon, the rows are bent.
    if (uDeck > 0.0) q.xy += 1.2 * uDeck * smoothstep(5.0, 13.0, length(q.xy)) * sin(q.yx * vec2(0.47, 0.41) + vec2(0.7, 2.9));
    vec4 b = textureLod(uBillow, q * vec3(0.36, 0.36, 0.42) * uBillO.w + uBillO.xyz, lod);
    f -= lump * (1.0 - b.r) + uTower.w * b.g * (1.0 - smoothstep(0.0, 0.25, up));
    slab -= 0.26 * (1.0 - b.r);
    if (slab > f) { f = slab; lump = 0.12; }                 // (ice: no small billows)
    if (near) f -= min(max(0.45 * lump, 0.10), min(0.23, lump)) * (1.0 - textureLod(uBillow, (q + 0.10 * b.g) * vec3(1.9, 1.9, 2.1) + uBillO.xyz * 3.0, lod + 2.4).r);
    if (near && abs(f) < 0.10 && lod < -1.0) f -= min(0.16 * lump, 0.066) * (1.0 - textureLod(uBillow, (q + 0.03 * b.g) * 7.3 + uBillO.xyz * 7.0, max(lod + 4.4, 1.5)).r);
    return f;
}
`;

export const PASS_VERT = /* glsl */`
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/** The clouds far off: rounded turrets run together, cut into cauliflower by the billows at three sizes. body() as above. */
const TURRET_CHUNK = /* glsl */`
uniform mediump sampler3D uBillow;
uniform vec4 uTurA[TURRETS];   // foot (km), radius there and at the head
uniform vec4 uTurB[TURRETS];   // lean (km/km), height of the head's middle
uniform int uTurN;
uniform vec3 uTurO;            // how far the billows have gone with them, and risen (km)
float body(vec3 q, float lod, bool near) {
    float f = -50.0, r = 1.0;
    for (int i = 0; i < uTurN; i++) {
        vec4 a = uTurA[i], b = uTurB[i];
        float z = clamp(q.z, 0.0, b.z), w = mix(a.z, a.w, z / b.z), g = w - length(q - vec3(a.xy + b.xy * z, z)), k = max(0.7 - abs(f - g), 0.0);
        if (g > f) r = w;
        f = max(f, g) + k * k * 0.36;
    }
    f = min(f, q.z - 0.5);
    if (f < -0.25) return f;
    q -= uTurO;
    vec4 b = textureLod(uBillow, q * 0.115, lod - 1.5);
    f -= 0.62 * r * (1.0 - b.r);
    f -= 0.20 * r * (1.0 - textureLod(uBillow, (q + 0.35 * b.g) * 0.37, max(lod, 0.0)).r);
    if (near && abs(f) < 0.5) f -= 0.17 * (1.0 - textureLod(uBillow, (q + 0.12 * b.g) * 1.15, lod + 1.6).r);
    return f;
}
`;

/** One tile of the map; with TURRETS defined, of the band. */
export const MARCH_FRAG = /* glsl */`
uniform vec3 uSlot;        // the slot's corner and size (px)
uniform vec3 uKeyL;        // the Sun or the Moon
uniform ivec2 uSteps;      // through the clouds, and from there to the light
#ifdef TURRETS
${BAND_CHUNK}
${TURRET_CHUNK}
const float K = 4.0, SIGMA = 11.0, EDGE = 0.07;      // (all lengths four times the heaps')
#else
${OCT_CHUNK}
${BODY_CHUNK}
const float K = 1.0;
#define SIGMA uTower.y
#define EDGE uLump.w
#endif
float lobe(float c, float g) { return (1.0 - g * g) / pow(max(1.0 + g * g - 2.0 * g * c, 1e-3), 1.5); }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float rho(float f, float w) { return clamp(f / w, 0.0, 1.0); }
void main() {
    gl_FragColor = vec4(0.0);
#ifdef TURRETS
    vec3 d = bandDir(gl_FragCoord.xy - uSlot.xy, uSlot.z);
    // From the first turret's flank to the last one's.
    float s = d.z, c = sqrt(max(1.0 - s * s, 0.0)), t = 999.0, t1 = 0.0, px = 2.1 / uSlot.z;
    for (int i = 0; i < uTurN; i++) {
        vec2 m = uTurA[i].xy + uTurB[i].xy * uTurB[i].z * 0.5;
        float w = max(uTurA[i].z, uTurA[i].w) + 0.3 + length(uTurB[i].xy) * uTurB[i].z * 0.5, b = dot(m, d.xy) / c, e = w * w + b * b - dot(m, m);
        if (e <= 0.0) continue;
        e = sqrt(e);
        if (s * (b - e) > uTurB[i].z + uTurA[i].w + 0.3) continue;
        t = min(t, (b - e) / c);
        t1 = max(t1, (b + e) / c);
    }
    if (t1 <= 0.0) return;
#else
    vec3 d = octDir((gl_FragCoord.xy - uSlot.xy) / uSlot.z);
    float s = d.z, t = shell(s, uHeap.x), t1 = min(shell(s, uTower.z), t + 60.0), px = 2.6 / uSlot.z;
    if (t > 95.0) return;
#endif
    float cs = dot(d, uKeyL), n = ign(gl_FragCoord.xy);
    // Light forward through thin edges, and the light that has gone from drop to drop.
    float fwd = min(0.28 * lobe(cs, 0.74), 3.2), T = 1.0, light = 0.0, open = 0.0, dist = 0.0, was = 0.0, careful = 0.0, out1 = 0.0;
    for (int i = 0; i < uSteps.x; i++) {
        if (t > t1 || T < 0.012) break;
        float foot = t * px, lod = log2(max(foot / 0.045, 1e-3)), least = max(0.020 * K, foot * 0.9), w = max(EDGE, foot);
        vec3 q = vec3(d.xy * t, s * t + t * t / 12742.0);
        float f = body(q, lod, true);
        if (f <= 0.0) {
            was = careful > 0.0 ? max(-f * 0.9, least * 0.7) : max(-f * 0.75, 0.015 + t * 0.007);
            careful -= 1.0;
            out1 = f;
            t += was;
            continue;
        }
        // Came in with a stride: go back and feel for the skin.
        if (was > least && careful <= 0.0) { t -= was; was = 0.0; careful = 14.0; continue; }
        // Onto the skin itself, where the depth goes through nothing: left where the stride ended, slopes show terraces.
        if (was > 0.0) {
            t -= was * 0.9 * f / max(f - out1, 1e-4);
            q = vec3(d.xy * t, s * t + t * t / 12742.0);
            f = max(body(q, lod, true), 0.002);
        }
        float dt = least * (0.95 + 0.1 * n) * (1.0 + 2.0 * (1.0 - T)), a = 1.0 - exp(-SIGMA * rho(f, w) * dt);
        // Toward the light, in growing strides. Each counts as the share of it that lies in cloud, which the
        // distance to the skin tells; whole or nothing would draw contour lines.
        float tau = 0.0, g = 0.020 * K, from = 0.0;
        for (int j = 0; j < uSteps.y; j++) {
            float m = from + 0.5 * g;
            tau += clamp(body(q + uKeyL * m, max(lod, -1.0) + float(j) * 0.4, j < 3) / (w + 0.7 * g) + 0.10, 0.0, 1.0) * g;
            from += g;
            g *= 2.4;
        }
        tau *= SIGMA;
        float over = SIGMA * K * (0.12 * clamp(body(q + vec3(0.0, 0.0, 0.06 * K), lod, false) / (0.14 * K) + 0.2, 0.0, 1.0)
            + 0.45 * clamp(body(q + vec3(0.0, 0.0, 0.32 * K), lod + 1.0, false) / (0.45 * K) + 0.25, 0.0, 1.0));
        float T0 = T;
#ifdef TURRETS
        // (Far off no light finds its way into the folds between two heads: that is what gives them their round form.)
        float up01 = smoothstep(0.42, 0.80, textureLod(uBillow, (q - uTurO) * 0.115, 0.0).r);
        T0 = T * mix(0.60, 1.0, up01);
        up01 = 0.4 + 0.6 * up01;
#else
        float up01 = mix(1.0, 0.34 + 1.25 * smoothstep(0.0, 0.42, q.z - uHeap.x), uForm.x);
#endif
        light += T0 * a * (fwd * exp(-0.8 * tau) + 0.62 * exp(-0.30 * tau) + 0.40 / (1.0 + 0.16 * tau));
        open += T * a / (1.0 + 0.16 * over) * up01;
        dist += T * a * t;
        T *= 1.0 - a;
        t += dt;
        was = 0.0;
    }
    float A = 1.0 - T;
    if (A < 0.004) return;
    light /= A; open /= A; dist /= A;
    vec3 v = vec3(light / (1.0 + light), open, log2(max(1.0 + dist, 1.0)) / 7.0) * A;
    gl_FragColor = clamp(vec4(v, A) + (n - 0.5) / 255.0, 0.0, 1.0);
}
`;

/** How much of the light comes through to the land, seen along it: uWindow km about the viewer. */
export const SHADE_FRAG = /* glsl */`
uniform vec3 uSlot;
uniform vec3 uKeyL;
uniform float uWindow;
${OCT_CHUNK}
${BODY_CHUNK}
void main() {
    vec2 p = ((gl_FragCoord.xy - uSlot.xy) / uSlot.z - 0.5) * uWindow;
    vec3 l = normalize(vec3(uKeyL.xy, max(uKeyL.z, 0.07)));
    float t = uHeap.x / l.z, dt = min(uTower.z - uHeap.x, 2.6) / l.z / 40.0, tau = 0.0;
    float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    for (int i = 0; i < 40; i++) tau += clamp(body(vec3(p, 0.0) + l * (t + (float(i) + n) * dt), 0.5, false) / (0.22 + dt) + 0.30, 0.0, 1.0);
    // (Soft-edged: the Sun is no point, and light scatters on into the shade.)
    gl_FragColor = vec4(exp(-min(tau * dt * 3.2, 20.0)), 0.0, 0.0, 1.0);
}
`;

/** The light that streams through the gaps: how open the sky is between a direction and the light. */
export const RAYS_FRAG = /* glsl */`
uniform sampler2D tMap;
uniform vec4 uFrom;        // the map's slot (uv corner, size, half a texel)
uniform vec3 uSlot;
uniform vec3 uKeyL;
${OCT_CHUNK}
void main() {
    vec3 d = octDir((gl_FragCoord.xy - uSlot.xy) / uSlot.z);
    float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), sum = 0.0, all = 0.0;
    for (int i = 0; i < 40; i++) {
        float k = (float(i) + n) / 40.0, w = 0.35 + k;
        vec3 e = normalize(mix(d, uKeyL, k));
        sum += w * (1.0 - texture(tMap, (clamp(octOf(e), uFrom.w, 1.0 - uFrom.w) * uFrom.z + uFrom.xy) * vec2(1.0, ${MAP_Y})).a);
        all += w;
    }
    gl_FragColor = vec4(sum / all, 0.0, 0.0, 1.0);
}
`;

/**
 * For the land's own shaders: how much of the Sun's (or the Moon's) light the heaped clouds let
 * through to p (local metres). Uniforms: `shade.uniforms` of the weather module.
 */
export const CLOUD_SHADE_CHUNK = /* glsl */`
uniform sampler2D uShadeMap;
uniform vec4 uShadeA;      // for each of the two maps shown: how far it has drifted (km), its column, its weight
uniform vec4 uShadeB;
uniform vec2 uShadeK;      // 1 / window (km), strength
float cloudShadeOf(vec2 km, vec4 m) {
    if (m.w <= 0.0) return 0.0;
    vec2 u = (km - m.xy) * uShadeK.x, e = smoothstep(vec2(0.5), vec2(0.36), abs(u));
    float v = texture(uShadeMap, vec2((clamp(u.x + 0.5, 0.004, 0.996) + m.z) / 3.0, clamp(u.y + 0.5, 0.004, 0.996))).r;
    return m.w * mix(1.0, v, e.x * e.y);
}
float cloudShade(vec2 p) {
    if (uShadeK.y <= 0.0) return 1.0;
    vec2 km = p * 0.001;
    return mix(1.0, cloudShadeOf(km, uShadeA) + cloudShadeOf(km, uShadeB), uShadeK.y);
}
`;
