/**
 * GLSL for the plants (render/flora.js): leafy cards, trunks and branches, and what drifts in the air. Metres about
 * the viewer; light, air and mist are the scenery's own (scenery.glsl.js).
 *
 * A leaf is lit twice: on its face, softly, by a normal bent out of the crown, and through it, yellow-green, when the
 * Sun stands behind. Its place in the crown says how much Sun and sky reach it. The colours are the season's.
 */
import { FRAG_HEAD, VIEW_CHUNK, PROJECT_CHUNK, litVert } from './scenery.glsl.js';

export const END = /* glsl */`
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;
export const SNOW = 'vec3(0.70, 0.74, 0.80)', GONE = 'vec4(2.0, 2.0, 2.0, 1.0)';
/** Thrown light without its looks round, and (up to the medium tier) no look over the roofs, and grass shaded tuft by tuft: leaves lie many deep. */
export const OPEN = `#if SHADOW_STEPS <= 16
#define OPEN_SKY 0.5
#define TUFT_SHADE
#endif
#define LEAFY`;
/** One wind for trunks, branches, leaves and grass: gusts travel over the land, and a strong one lays everything over and holds it there. */
export const WIND_CHUNK = /* glsl */`
uniform vec4 uWind;        // the way it blows (xy), how far it moves a loose tip (m), its clock (s)
uniform vec3 uGustAt, uGustV;      // the last gusts (core/gusts.js): how far each has come, in its own rise; how hard it is
#ifdef CAST
uniform vec2 uWalk;
#endif
// How hard it blows at p on top of the steady wind: a gust is where the wind comes from first, and runs over the land at some 9 m/s.
float blown(vec2 p) {
    vec3 a = uGustAt - dot(p, uWind.xy) * 0.048;
    return dot(smoothstep(0.0, 1.0, a) * exp(-0.75 * max(a - 1.0, 0.0)), uGustV);
}
vec3 gust(vec2 p) {
    float B = blown(p);
    p += uWalk;
    float t = uWind.w, g = 0.55 + 0.45 * sin(t * 0.9 - dot(p, uWind.xy) * 0.10 + 1.7 * sin(t * 0.23 + p.x * 0.021));
    vec2 v = uWind.xy * g * (0.75 + 0.42 * sin(t * 2.1 + p.x * 0.45 + p.y * 0.36)) * (0.7 + 0.6 * B) + vec2(-uWind.y, uWind.x) * 0.32 * sin(t * 3.3 + p.y * 0.8 - p.x * 0.5) * (0.7 + 0.9 * B);      // (branch against branch)
    v += uWind.xy * (min(uWind.z, 1.2) * 0.40 + 0.9 * B / (1.0 + 0.6 * uWind.z));
    return vec3(v, -0.12 * length(v)) * uWind.z;
}
`;

export const CARD_VERT = /* glsl */`
${OPEN}
${litVert('uniform vec3 uKeyDir; uniform float uSnow, uWet, uNoon; uniform vec4 uFrost, uHoar;')}
attribute vec3 aPos;
attribute vec4 aAxis;      // the way it grows, and its turn about that (half turns)
attribute vec4 aCrown;     // where in the crown (the length says how far out), how freely it sways
attribute vec4 aLook;      // picture, plant, a random number, size (of 255)
attribute vec4 aTint;      // colour (0.5 = as it is), and when its leaves fall
uniform vec4 uCell[PICTURES];     // in the atlas: corner, size
uniform vec4 uCellB[PICTURES];    // width by height, middle, 1 = lies in its own plane + 2 × (1 + the same without leaves), kind (0 leaves, 1 clump, 2 whole tree, 3 grass, 3.25 a crop, 4 on the ground)
uniform vec4 uSeason[PLANTS];     // leaves left, gloss, what lies on the ground (a crop: how high it has grown), how far it has turned (under 0: how far the buds have swollen)
uniform vec4 uPlant[PLANTS];      // its colours in the shade and in the light, and when turned: the roots of red, green, blue, a byte each (a phone has room for 256 vectors)
vec3 hueOf(float v) { vec3 c = floor(mod(v / vec3(65536.0, 256.0, 1.0), 256.0)) / 255.0; return c * c; }
uniform vec3 uBarkC[PLANTS];
uniform float uBloom, uLawnM, uStraw;
varying vec2 vUv;
varying vec3 vNrm, vDark, vLight, vBark;
varying vec4 vIn;          // Sun and sky that reach it inside the crown, gloss, snow
varying float vThin;       // how much light goes through it
varying float vLace;       // the share of its leaves not out yet, or gone; under 0: grass, whose shadows its corners have looked up
centroid varying vec4 vRound;     // the light from all sides; what of the Sun's comes over the hills and past the clouds
centroid varying float vOpen;     // how open the low sky is that gilds it
${WIND_CHUNK}
void main() {
    int cell = int(aLook.x * 255.0 + 0.5), who = int(aLook.y * 255.0 + 0.5);
    float rnd = aLook.z, size = exp2(aLook.w * 12.75 - 3.0), kind = uCellB[cell].w, bare = 0.0;
    vec4 S = uSeason[who];
    float leafless = floor(uCellB[cell].z * 0.5) - 1.0, lies = mod(uCellB[cell].z, 2.0);
    float young = S.w <= 0.0 && S.x < 1.0 ? 1.0 : 0.0;     // in spring the leaves come out all over the tree at once, small
    if (who == CHERRY && cell == LEAVES && uBloom > aTint.a) cell = BLOSSOM;
    float snow = max(uSnow, smoothstep(-150.0, 150.0, aPos.z - uHoar.y));
    if (kind > 2.5) size = size > 1.6 * uHoar.w + 0.05 ? size - uHoar.w : 0.0;       // (what stands out of the snow; a lawn does not)
    if (kind > 2.5) size *= uFrost.x <= 0.0 ? 1.0 : step(uFrost.x * (0.95 + 0.05 * min(length(aPos.xy) / 25.0, 1.0)), rnd) * 0.8;      // (deep snow leaves a few stalks)
    if (kind > 2.5) size *= step(aTint.a, (kind > 3.5 ? S.z * (1.0 - uSnow) : S.x) - 1e-3);
    else if (kind == 1.0 && S.x > 0.1) size *= mix(0.86, 1.0, S.x);       // (a clump buds and thins leaf by leaf: vLace)
    else if (aTint.a * (1.0 - 0.6 * young) >= S.x && leafless >= 0.0) {
        cell = int(leafless + 0.5);
        bare = kind == 2.0 ? 0.6 : 1.0;
        size *= kind < 0.5 ? mix(step(rnd, 0.34) * 1.9, 1.5, lies) : kind < 1.5 ? step(rnd, 0.6) * 1.15 : 1.0;      // (few and fine: the sky shows through)
    } else if (kind < 0.5) size *= 1.0 - 0.5 * young * (1.0 - S.x);
    if (kind > 3.1 && kind < 3.4) size *= S.z;
#ifdef CAST
    if (kind > 2.5) size = 0.0;
#endif
    vec4 B = uCellB[cell];
    B.z = mod(B.z, 2.0);
    if (bare * lies > 0.5) B.yz = vec2(0.5, 1.0);            // (a creeper's bare stems lie on the wall its leaves lay on, …
    vec3 to = normalize(uEye.xyz - aPos), Y = normalize(aAxis.xyz), X, Z;
    bool row = kind == 2.0 && B.x > 2.0;                     // a row of far trees: its fourth number is the slope it stands on
    float airy = blown(aPos.xy);
    float roll = (row ? 0.0 : aAxis.w * 3.14159265) + (kind < 0.5 ? (0.26 * min(uWind.z * 1.6, 1.0) + 0.16 * airy) * sin(uWind.w * 5.3 + rnd * 50.0) + 0.3 * sin(uWind.w * 13.0 + rnd * 90.0) * smoothstep(0.4, 1.3, uWind.z * (0.8 + 0.7 * airy)) : 0.0);
    if (kind < 1.5) Y = normalize(Y + vec3(uWind.xy, 0.0) * 0.45 * smoothstep(0.3, 1.5, uWind.z * (0.7 + 0.8 * airy)));     // (leaves stream out)
    // A whole tree seen from above leans back a little: its card has no other side to show.
    if (kind == 2.0) Y = normalize(Y - vec3(normalize(to.xy + 1e-4), 0.0) * max(to.z, 0.0) * 0.75);
    X = normalize((B.z > 0.5 ? cross(Y, vec3(0.0, 0.0, 1.0)) : cross(to, Y)) + vec3(1e-4, 1e-4, 0.0));
    Z = cross(X, Y);
    if (B.z < 0.5 && dot(Z, to) < 0.0) Z = -Z;
    X = X * cos(roll) + Z * sin(roll);
    if (bare * lies > 0.5) { Z = X; X = Y; Y = Z; }          // … and climb it)
    vec2 c = position.xy;                                    // across -0.5 to 0.5, up 0 to 1
    vec3 g = gust(aPos.xy) * (kind > 2.5 ? c.y * c.y * size * 2.0 * aCrown.w : kind > 1.5 ? c.y * c.y * 0.8 : aCrown.w);
    // Grass bends, it does not stretch.
    if (kind > 2.5 && size > 0.0) { vec2 h = g.xy / (size + length(g.xy)); g = vec3(h, sqrt(max(1.0 - dot(h, h), 0.0)) - 1.0) * c.y * size; }
    vP = aPos + X * (c.x * size * B.x) + Y * ((c.y - B.y - (kind < 0.5 ? 0.36 * bare * (1.0 - lies) : 0.0)) * size) + g;     // (bare twigs reach back to their branch)
    if (row) vP.z += c.x * size * B.x * aAxis.w;
    vUv = uCell[cell].xy + uCell[cell].zw * vec2(fract(rnd * 7.0) < 0.5 || B.z > 0.5 ? c.x + 0.5 : 0.5 - c.x, c.y);
    // Its place in the crown shades it: the way out bends the normal, the way to the Sun dims the light.
    vec3 q = aCrown.xyz;
    float deep = length(q);
    vNrm = q / max(deep, 1e-3) + (kind < 0.5 ? 0.35 : kind < 1.5 ? 0.75 : 0.0) * (X * c.x + Y * (c.y - B.y));
    if (kind == 2.0) {
        vNrm = q = X * c.x * 1.7 + vec3(0.0, 0.0, c.y * 1.5 - 0.75) + to * 0.35;
        deep = 0.85;
    }
    float b = dot(q, uKeyDir), way = -b + sqrt(max(b * b + 1.0 - min(dot(q, q), 1.0), 0.0));
    vIn = vec4(exp(-1.8 * way), mix(0.22, 1.0, smoothstep(0.25, 0.95, deep)), S.y + 0.8 * uWet, snow * (kind > 1.5 ? 0.5 : 0.9));
    vThin = (kind > 1.5 ? 0.5 : 1.0) * (0.7 + 0.6 * fract(rnd * 17.0)) * (who >= PINE && who <= CYPRESS ? 0.16 : 1.0);      // (no light comes through a needle)
    float k = kind > 3.5 ? 1.0 : smoothstep(0.0, 0.45, S.w * 1.45 - rnd * 0.9);
    vec3 tint = aTint.rgb * (1.99 - 0.44 * uWet);
    vDark = mix(hueOf(uPlant[who].x), hueOf(uPlant[who].z), k) * tint;
    vLight = mix(hueOf(uPlant[who].y), hueOf(uPlant[who].w), k) * tint;
    if (bare > 0.0) { float bud = clamp(-S.w, 0.0, 1.0) * 0.8; vDark = mix(uBarkC[who] * 0.8, vDark, bud); vLight = mix(uBarkC[who] * 1.3, vLight, bud); }
#if SHADOW_STEPS > 16
    if (kind > 2.5 && kind < 3.1) { vDark *= 0.86; vLight *= 0.74; }      // (as dark as the blades that stand before it: LEAF_VERT)
#endif
    if (kind > 2.5) {
        // The grass melts into the lawn it stands on (TERRAIN_FRAG's).
        k = kind > 3.1 ? 0.0 : smoothstep(0.25, 0.95, length(aPos.xy) / uLawnM);
        vDark = mix(vDark, mix(vec3(0.098, 0.136, 0.054), vec3(0.160, 0.130, 0.066), uStraw), k);
        vLight = mix(vLight, mix(vec3(0.140, 0.174, 0.070), vec3(0.235, 0.190, 0.092), uStraw), k);
        // (… and has the lawn's light, not the leaves': CARD_FRAG)
        vec3 undo = mix(vec3(1.0), vec3(0.88, 0.91, 1.20), uNoon);
        vDark *= undo; vLight *= undo;
        vThin *= (0.72 - 0.24 * uNoon) * (1.0 - k);
        vIn.xy = vec2(1.0);
    }
    vLace = kind == 1.0 && S.x > 0.1 ? 0.62 * (1.0 - S.x) : 0.0;
#ifdef TUFT_SHADE
    if (kind > 2.5) vLace = -1.0;
#endif
    // Under snow what is left of the green is dark and cold.
    if (kind < 2.5) { float cold = 0.55 * snow; vDark = mix(vDark, vec3(dot(vDark, vec3(0.4))) * vec3(0.80, 1.0, 1.02), cold); vLight = mix(vLight, vec3(dot(vLight, vec3(0.34))) * vec3(0.80, 1.0, 1.02), cold); }
    vBark = who == FLOWER ? rnd < 0.45 ? vec3(0.50, 0.50, 0.47) : rnd < 0.7 ? vec3(0.55, 0.37, 0.05) : rnd < 0.87 ? vec3(0.27, 0.16, 0.48) : vec3(0.50, 0.11, 0.18) : uBarkC[who];
#ifndef CAST
    vRound = vec4(0.0);
    vOpen = 0.0;
    if (size > 0.0) {
        vec3 n = normalize(vNrm);
        if (uGold.x > 0.0) vOpen = gildOpen(vP, n);
        // (A whole tree's four corners all look away from its middle. These, no unit vectors, make what lies between them come nearest to its own light.)
        if (kind == 2.0) n = X * c.x * 1.5 + vec3(to.xy * 0.55, min(c.y * 1.8 - 0.9 + to.z * 0.55, 1.0));
        vRound = vec4(indirect(vP, n) * vIn.y, vIn.x > 0.03 ? sunOver(vP) : 0.0);
        // (A tuft is smaller than most shadows, and many stand one behind the other: looked up by its four corners and not by every pixel, a meadow costs a slow chip a third less.)
#ifdef TUFT_SHADE
        if (kind > 2.5 && vRound.w > 0.0) vRound.w *= castShade(vP, n);
#endif
    }
#endif
    gl_Position = size > 0.0 ? sceneryClip(vP) : ${GONE};
}
`;

const COVER_CHUNK = /* glsl */`
uniform sampler2D uAtlas;
uniform float uCut;        // coverage kept: low when the samples of the picture take the rest, half without them
varying vec2 vUv;
`;
/** The leaves' shadows: only where there is leaf. */
export const CARD_CAST_FRAG = /* glsl */`
${COVER_CHUNK}
void main() {
    if (texture2D(uAtlas, vUv).a < 0.45) discard;
    gl_FragColor = vec4(1.0);
${END}`;

export const CARD_FRAG = /* glsl */`
varying vec3 vNrm, vDark, vLight, vBark;
varying vec4 vIn;
varying float vThin, vLace;
centroid varying vec4 vRound;
centroid varying float vOpen;
${COVER_CHUNK}
${OPEN}
${FRAG_HEAD}
void main() {
    vec4 t = texture2D(uAtlas, vUv);
    float cover = clamp((t.a - 0.5) / max(fwidth(t.a) * 1.1, 0.06) + 0.5, 0.0, 1.0);     // over about one pixel, whatever the distance
    if (vLace > 0.0) cover *= smoothstep(vLace - 0.12, vLace + 0.06, t.g);
    if (cover < uCut) discard;
${VIEW_CHUNK}
    vec3 bend = fract(t.g * vec3(7.13, 13.7, 29.1)) - 0.5, n0 = normalize(vNrm), n = normalize(n0 + bend * 0.75);
    float wood = smoothstep(0.35, 0.65, t.b), snow = vIn.w * smoothstep(0.02, 0.5, n0.z + 0.55 * (t.r - 0.45) + 0.25 * bend.x);
    vec3 albedo = mix(mix(vDark, vLight, clamp(t.r * 1.5 - 0.22, 0.0, 1.0)) * (0.86 + 0.28 * t.g), vBark * (0.45 + 1.1 * t.r), wood);
    if (uFrost.x > 0.0) { albedo = mix(albedo, dot(albedo, vec3(0.33)) * vec3(0.70, 0.96, 1.12), 0.85 * uFrost.x); snow = max(snow, uFrost.x * mix(0.30, 0.92, wood) * smoothstep(-0.9, 0.3, n0.z + bend.y)); }      // (hoarfrost: every twig a white bone)
    float sun = vRound.w > 0.0 && dot(n0, uKeyDir) > 0.0 ? vLace < 0.0 ? vRound.w : vRound.w * castShade(vP, n0) : 0.0;
    snow = max(snow, uHoar.x * hoarLeft(sun) * (vIn.y > 0.99 ? 0.62 : 0.30) * (0.5 + t.r));      // (white frost: most on the grass)
    albedo = mix(albedo, ${SNOW}, snow);
    if (uOver > 0.0) albedo = mix(albedo, vec3(dot(albedo, vec3(0.28, 0.64, 0.08))) * vec3(0.98, 1.0, 0.86), 0.34 * uOver);     // (greens go quiet under a deck)
    float nl = dot(n, uKeyDir), into = max(dot(e, uKeyDir), 0.0);
    vec3 key = uKeyCol * sun * vIn.x, round = vRound.rgb, lucid = vLight * (vLight.b > vLight.g ? vec3(0.98, 0.72, 0.82) : vec3(1.62, 1.86, 0.74)) * (1.0 - wood);     // (petals blush, leaves go yellow-green)
#if SHADOW_STEPS > 16
    lucid *= vec3(0.70, 0.82, 0.86);                         // (behind trees whose leaves are real: LEAF_FRAG)
#endif
    if (uGold.x > 0.0) round += gild(n0, vOpen) * vIn.y;
    // By day a crown is two colours: yellow where the Sun is in it, blue-green where only the sky is.
    float noon = uNoon * (1.0 - wood) * (1.0 - snow);
    key *= mix(vec3(1.0), vec3(1.14, 1.10, 0.80), noon);
    round *= mix(vec3(1.0), vec3(0.92, 1.30, 1.18), noon);
    if (vLight.b > vLight.g) key *= 0.62;                     // (white petals would burn out in the Sun, as white walls would)
    round *= mix(vec3(1.0), vec3(0.80, 0.70, 0.84), uGold.x * (1.0 - snow));     // (a low Sun's crowns: dark in their depth, gold at their rim)
    // On its face, wrapped round; and through it, most where one looks into the Sun.
    float through = (0.10 + 0.30 * max(-nl, 0.0) + 0.62 * pow(max(into, 0.0), 6.0)) * smoothstep(0.10, 0.95, t.r) * (0.55 + 0.9 * fract(t.g * 3.3)) * (1.0 - 0.8 * snow) * vThin * (1.0 + 0.55 * noon);
    vec3 c = key * (albedo * max(nl * 0.80 + 0.20, 0.0) + lucid * through) + round * (albedo * (0.62 + 0.76 * t.r) + lucid * 0.09);
    // Glossy leaves catch the Sun, one here and one there.
    c += key * pow(max(dot(normalize(uKeyDir - e), normalize(n0 + bend * 1.5)), 0.0), 42.0) * vIn.z * (0.10 + 0.25 * snow) * (1.0 - wood);
    // Before a burning sky every leaf has a rim of it, and lets it through.
    if (uGold.x > 0.0) {
        float back = pow(max(dot(e, normalize(vec3(uGlow.xy, 0.12))), 0.0), 5.0) * smoothstep(mix(-0.80, -0.22, smoothstep(10.0, 40.0, r)), 0.04, e.z);     // (grass at one's feet, crowns against the sky)
        if (back > 0.02) c += uGoldCol * back * overRoofs(vP, uGlow.xy) * (lucid * vThin * (0.06 + 0.26 * t.r) + 0.16 * (1.0 - smoothstep(0.55, 0.95, t.a)));
    }
    c = min(c, vec3(1.9));                                  // (no leaf is a lamp: past this the bloom would star it)
    // Close by, clear air changes nothing one could see: most of the leaves' pixels go without it.
    gl_FragColor = uReveal >= 1.0 && uNightK <= 0.0 && uOpaque > 0.5 && r * (uMist.x + uMist.z) < 0.022 ? vec4(c * uCover * uEnter * uDisplay, 1.0) : finish(c, dW, e, r, 0.0);
    if (uCut < 0.3) gl_FragColor.a *= cover;
${END}`;

/** What bark: 0 furrowed · 1 smooth with short lines across (cherry, birch) · 2 flaking off in plates (plane) · 3 thick plates (pine) · 4 grey, flaking here and there (zelkova) · 5 fine and shallow (camphor and most others) · 6 rings (palm, bamboo). */
const BARKS = 'who == BIRCH || who == CHERRY ? 1.0 : who == PLANE ? 2.0 : who == PINE || who == SPRUCE || who == CYPRESS ? 3.0 : who == ZELKOVA || who == MAPLE ? 4.0 : who == PALM || who == BAMBOO ? 6.0 : who == BROAD || who == OLIVE ? 0.0 : 5.0';
export const WOOD_VERT = /* glsl */`
attribute vec4 aNormal;
attribute vec4 aBark;      // how freely it sways, the plant's number, round the stem, how thick
uniform vec3 uBarkC[PLANTS];
#define LEAFY
${litVert('')}
varying vec3 vNrm, vBark, vStill;
varying float vThick;      // how thick (m)
varying vec4 vStem;        // the plant's number, how thick, height, what bark (BARKS)
centroid varying vec4 vRound;
centroid varying float vOpen;
${WIND_CHUNK}
void main() {
    int who = int(aNormal.w * 127.0 + 0.5);
    vStill = position;
    vP = position + gust(position.xy) * aBark.x;
    vNrm = aNormal.xyz;
    vStem = vec4(aBark.y, smoothstep(0.05, 0.5, aBark.w), position.z, ${BARKS});
    vThick = aBark.w * 0.51;
    vBark = uBarkC[who < PLANTS ? who : 0];
    // (Not of a tree: the earth, the kerb or the iron about its foot.)
    if (who >= PLANTS) { vStem = vec4(aBark.y, 1.0, aBark.z, float(who) - 110.0); vBark = who == 120 ? vec3(0.070, 0.050, 0.036) : who == 121 ? vec3(0.27, 0.26, 0.245) : vec3(0.105, 0.090, 0.082); vP = position; }
#ifndef CAST
    vRound = vec4(indirect(vP, normalize(vNrm)), sunOver(vP));
    vOpen = 0.0;
    if (uGold.x > 0.0) vOpen = gildOpen(vP, normalize(vNrm));
#endif
    gl_Position = sceneryClip(vP);
}
`;

export const WOOD_FRAG = /* glsl */`
varying vec3 vNrm, vBark, vStill;
varying float vThick;
varying vec4 vStem;
centroid varying vec4 vRound;
centroid varying float vOpen;
#define LEAFY
${FRAG_HEAD}
#if SHADOW_STEPS > 16
float lump(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash1(i), hash1(i + vec3(1.0, 0.0, 0.0)), f.x), mix(hash1(i + vec3(0.0, 1.0, 0.0)), hash1(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
        mix(mix(hash1(i + vec3(0.0, 0.0, 1.0)), hash1(i + vec3(1.0, 0.0, 1.0)), f.x), mix(hash1(i + vec3(0.0, 1.0, 1.0)), hash1(i + 1.0), f.x), f.y), f.z);
}
// The bark at q (metres: across the stem, up it): how far it stands out (m), and what it does to the colour.
float barkAt(vec3 q, float kind, float fine, inout vec3 c) {
    float a = lump(q * vec3(5.0, 5.0, 2.2)), h = 0.0;      // (one way out: Direct3D warns of others)
    if (kind < 0.5 || (kind > 4.5 && kind < 5.5)) {
        // Furrows that run up and into each other; ridges between them, cracked across.
        float s = kind < 0.5 ? 1.0 : 1.5, n = lump(vec3(q.xy * 34.0 * s, q.z * 4.2 * s) + a * 1.1), m = lump(vec3(q.xy * 29.0 * s + 9.0, q.z * 6.4 * s) - a), g = lump(vec3(q.xy * 95.0, q.z * 24.0)), x = lump(vec3(q.xy * 30.0, q.z * 52.0));
        h = max(1.0 - abs(2.0 * n - 1.0), 1.0 - abs(2.0 * m - 1.0));
        h = 1.0 - smoothstep(0.72, 1.0, h) * 0.85 - 0.30 * g * fine - 0.16 * smoothstep(0.70, 0.78, x) * fine;
        c *= mix(vec3(0.42, 0.39, 0.38), vec3(1.16, 1.14, 1.10), h) * (0.80 + 0.4 * a);
        h *= kind < 0.5 ? 0.016 : 0.007;
    } else if (kind < 1.5) {
        // Cherry: a skin like satin with rough lines across; and where it is old it splits.
        float l = lump(vec3(q.xy * 9.0, q.z * 66.0)), k = smoothstep(0.62, 0.74, l) * smoothstep(0.35, 0.6, lump(vec3(q.xy * 14.0, q.z * 5.0) + 3.0)), old = smoothstep(0.58, 0.75, a) * (1.0 - smoothstep(0.3, 2.2, q.z));
        c *= mix(vec3(1.15) + 0.45 * a, c.r > 0.35 ? vec3(0.16, 0.15, 0.16) : vec3(2.2, 1.8, 1.5), k * 0.8) * (1.0 - 0.45 * old);
        h = 0.004 * k + 0.008 * old * lump(q * vec3(26.0, 26.0, 12.0));
    } else if (kind < 2.5 || (kind > 3.5 && kind < 4.5)) {
        // Scales fall off and leave younger skin: cream, olive, grey, one over the other.
        float n = lump(q * vec3(8.0, 8.0, 5.5) + a * 1.2) * 0.62 + lump(q * vec3(19.0, 19.0, 13.0)) * 0.38, one = smoothstep(0.455, 0.475, n), two = smoothstep(0.585, 0.605, n), grit = lump(q * vec3(60.0, 60.0, 34.0));
        if (kind < 3.0) c *= mix(mix(vec3(1.62, 1.55, 1.12), vec3(1.05, 1.10, 0.76), one), vec3(0.62, 0.58, 0.55), two) * (0.90 + 0.2 * grit * fine);
        else c *= mix(vec3(1.0, 0.98, 0.95), mix(vec3(0.80, 0.80, 0.80), vec3(1.20, 0.86, 0.60), step(0.5, a)), one * (1.0 - two)) * (0.78 + 0.44 * grit * fine);
        float l = smoothstep(0.70, 0.80, lump(vec3(q.xy * 26.0, q.z * 90.0) + 5.0)) * fine;
        c *= 1.0 - 0.3 * l;
        h = 0.0035 * one + 0.0035 * two + 0.0012 * grit;
    } else if (kind < 3.5) {
        // Plates as thick as a thumb, dark between them, their faces red and scaly.
        float n = lump(vec3(q.xy * 13.0, q.z * 5.0) + a * 1.5), m = lump(vec3(q.xy * 13.0 + 11.0, q.z * 7.0)), k = min(abs(2.0 * n - 1.0), abs(2.0 * m - 1.0)), s = lump(q * vec3(34.0, 34.0, 50.0));
        h = smoothstep(0.03, 0.28, k);
        c *= mix(vec3(0.22, 0.20, 0.20), mix(vec3(1.05, 0.95, 0.90), vec3(1.55, 1.05, 0.80), a), h) * (0.78 + 0.44 * s * fine);
        h = h * 0.020 + 0.004 * s * fine;
    } else {
        float ring = fract(q.z * (c.g > c.r ? 2.9 : 11.0) + 0.25 * a), rim = smoothstep(0.80, 0.97, ring);
        c *= c.g > c.r ? mix(vec3(1.0), vec3(1.9, 1.8, 1.7), smoothstep(0.86, 0.94, ring) * (1.0 - smoothstep(0.95, 1.0, ring))) : vec3(0.72 + 0.5 * lump(vec3(q.xy * 50.0, q.z * 7.0))) * (1.0 - 0.5 * rim);
        h = 0.007 * rim;
    }
    return h;
}
#endif
void main() {
${VIEW_CHUNK}
    vec3 n = normalize(vNrm), flat0 = n;
    // Furrows run up the stem; birch and cherry are smooth, with short lines across.
    float a = atan(n.y, n.x), s = vStem.x * 40.0, z = vStem.z, px = max(length(dFdx(vStill)), length(dFdy(vStill)));
    float furrow = grain(vec2(a * 7.0 + s, z * 3.0)) * 0.6 + grain(vec2(a * 17.0, z * 9.0 + s)) * 0.4;
    float mark = mix(0.62 + 0.76 * furrow, 1.0 - 0.72 * smoothstep(0.66, 0.80, grain(vec2(a * 1.6 + s, z * 13.0))), vStem.w);
    bool smoothed = vStem.w > 0.5 && vStem.w < 1.5;
    if (vStem.w > 0.5 && !smoothed) mark = 0.62 + 0.76 * furrow;
    bool pit = vStem.w > 9.0;
    vec3 albedo = vBark * mix(1.0, mark, max(1.0 - smoothstep(0.004, 0.03, px), 0.35) * max(vStem.y, 0.25));
#if SHADOW_STEPS > 16
    if (pit) {
        // Trodden earth, moss creeping in from its rim · worn stone · cast iron with slots in rings.
        vec2 q = (vec2(vStem.x, vStem.z) - 0.5) * 2.5;
        float g = grain(vStill.xy * 38.0) * 0.6 + grain(vStill.xy * 11.0) * 0.4, m = max(abs(q.x), abs(q.y)), d = length(q);
        albedo = vBark * (0.62 + 0.76 * g);
        if (vStem.w < 10.5) albedo = mix(albedo, vec3(0.055, 0.085, 0.022), smoothstep(0.35, 0.75, grain(vStill.xy * 7.0) * 0.7 + 0.45 * m - 0.1) * 0.8);
        else if (vStem.w > 11.5 && m < 0.99) { float slot = smoothstep(0.30, 0.42, abs(fract(d * 7.0) - 0.5)) * smoothstep(0.10, 0.2, abs(fract(atan(q.y, q.x) * 1.9099 + 0.25 * floor(d * 7.0)) - 0.5)) * step(d, 1.05); albedo *= mix(1.0, 0.16, slot); if (d < 0.36) albedo = vec3(0.035, 0.027, 0.020) * (0.6 + 0.8 * g); }
    } else if (px < 0.022) {
        // Close by it has relief: from how it stands out over the pixels beside, light and shade. (Its place on the stem goes by which way it faces: no seam where the round closes.)
        float near = 1.0 - smoothstep(0.009, 0.022, px), h;
        vec3 q = vec3(n.xy * max(vThick, 0.03) + s * 3.7, z), c = vBark, X = dFdx(vStill), Y = dFdy(vStill), ex = dFdx(vP), ey = dFdy(vP);
        h = barkAt(q, floor(vStem.w + 0.5), 1.0 - smoothstep(0.002, 0.008, px), c) * smoothstep(0.012, 0.10, vThick) * near;
        float hx = clamp(dFdx(h), -0.02, 0.02), hy = clamp(dFdy(h), -0.02, 0.02);
        vec3 r1 = cross(ey, n), r2 = cross(n, ex);
        float det = dot(ex, r1);
        // (Not where the round turns away: beside its edge there is no telling how it stands out.)
        h = smoothstep(0.10, 0.34, -dot(n, e)) * (det == 0.0 ? 0.0 : 1.0);
        n = normalize(mix(n, normalize(abs(det) * n - sign(det) * (hx * r1 + hy * r2) + n * 1e-12), h));
        albedo = mix(albedo, c, near * smoothstep(0.006, 0.05, vThick));
        furrow = mix(furrow, 1.0 - clamp(dot(c, vec3(0.5)) / max(dot(vBark, vec3(1.0)), 1e-3), 0.0, 1.0), near);
    }
#endif
    float moss = (smoothed || vStem.w > 5.5 ? 0.35 : 1.0) * smoothstep(0.42, 0.75, 0.6 * furrow + 0.5 * grain(vec2(a * 2.6 + s, z * 2.2))) * (1.0 - smoothstep(0.2, 2.6, z)) * smoothstep(-0.3, 0.7, flat0.y) * (pit ? 0.0 : 0.62);
    if (uFrost.x > 0.0) { albedo = mix(albedo, dot(albedo, vec3(0.33)) * vec3(0.72, 0.96, 1.10), 0.85 * uFrost.x); moss *= 1.0 - uFrost.x; }
    float stuck = uFrost.x * smoothstep(0.25, 0.80, dot(n.xy, -uBlow.xy) * 0.55 + furrow * 0.8 + 0.25);
    albedo = mix(mix(albedo, vec3(0.075, 0.105, 0.035), moss), ${SNOW}, max(uSnow * smoothstep(0.35, 0.75, n.z), stuck * 0.9));
    float nl = dot(n, uKeyDir), sun = vRound.w > 0.0 && nl > 0.0 ? vRound.w * castShade(vP, n) : 0.0;
    vec3 round = vRound.rgb;
    if (uGold.x > 0.0) round += gild(n, vOpen);
    vec3 sunny = uKeyCol * max(nl, 0.0) * sun, c = albedo * (sunny + round);
    harden(albedo * sunny, c);
    gl_FragColor = finish(c, dW, e, r, 0.0);
${END}`;

/** What drifts: petals, leaves, dust in low sunbeams (kinds 0 to 2). Nothing in this world lives. */
export const DRIFT_VERT = /* glsl */`
attribute vec4 aSeed;
uniform vec4 uShare;       // up to which number they are petals, leaves, dust
uniform vec3 uAir;         // how far the wind has carried them (m), their clock (s)
uniform float uPxPerRad;
uniform vec2 uWalk;
varying vec3 vP, vNrm;
varying vec2 vQ;
varying vec3 vWhat;        // kind, seed, brightness
${PROJECT_CHUNK}
void main() {
    float s = aSeed.w, t = uAir.z, a = 6.2831853 * aSeed.x, y = aSeed.y;
    float kind = s < uShare.x ? 0.0 : s < uShare.y ? 1.0 : s < uShare.z ? 2.0 : 9.0, size = 0.0, light = 1.0;
    vec3 p, X, Y, box = kind < 1.5 ? vec3(26.0, 26.0, 8.0) : vec3(15.0, 15.0, 5.0);
    vec3 stir = vec3(sin(t * 0.31 + a) + 0.4 * sin(t * 0.9 + a * 2.0), cos(t * 0.27 + a * 2.0), 0.35 * sin(t * 0.8 + a));
    vec3 w = fract(aSeed.xyz + (kind < 1.5 ? vec3(uAir.xy, -t * (kind < 0.5 ? 0.55 + 0.4 * y : 0.95 + 0.6 * y)) + stir * 0.5 : vec3(uAir.xy * 0.4, -t * 0.03) + stir * 0.4) / box - vec3(uEye.xy + uWalk, 0.0) / box) - 0.5;
    p = vec3(uEye.xy, uEye.w) + vec3(w.xy * box.xy, (w.z + 0.5) * box.z + (kind < 1.5 ? -0.3 : 0.25));
    size = (1.0 - smoothstep(0.42, 0.5, max(abs(w.x), abs(w.y)))) * (1.0 - smoothstep(0.44, 0.5, abs(w.z)));
    vec3 to = uEye.xyz - p;
    float r = length(to);
    X = normalize(cross(vec3(0.0, 0.0, 1.0), to) + 1e-4);
    Y = cross(to / r, X);
    if (kind < 1.5) {
        float u = t * (1.6 + 2.0 * aSeed.z) + a, v = t * (0.7 + y) + a * 3.0;
        X = vec3(cos(u) * cos(v), sin(u) * cos(v), sin(v));
        Y = normalize(cross(X, vec3(sin(v), cos(u), 0.6)) + 1e-4);
        size *= (kind < 0.5 ? 0.013 : 0.036) * (0.8 + 0.5 * y) * smoothstep(0.8, 2.6, r);
    } else if (kind < 2.5) {
        float m = 0.0035 + 0.005 * y, least = 0.8 * r / uPxPerRad;
        size *= max(m, least);
        light = pow(clamp(m / least, 0.0, 1.0), 2.0) * smoothstep(0.7, 1.8, r);
    } else size = 0.0;
    vWhat = vec3(kind, y, light);
    vQ = position.xy;
    vP = p + (X * vQ.x + Y * vQ.y) * size;
    vNrm = cross(X, Y);
    gl_Position = size > 0.0 ? sceneryClip(vP) : ${GONE};
}
`;

export const DRIFT_FRAG = /* glsl */`
varying vec3 vNrm;
varying vec2 vQ;
varying vec3 vWhat;
uniform vec3 uDriftC[2];   // petals, leaves
#define LEAFY                                               // (thrown light without its looks round: leaves lie many deep)
${FRAG_HEAD}
void main() {
    float d = length(vQ), kind = vWhat.x;
    float a = kind < 0.5 ? 1.0 - smoothstep(0.75, 1.0, length(vQ * vec2(1.25, 1.0)) + 0.35 * (1.0 - smoothstep(0.0, 0.2, abs(vQ.x))) * step(0.0, vQ.y))
        : kind < 1.5 ? 1.0 - smoothstep(0.75, 1.0, length(vQ * vec2(1.9 - 0.7 * vQ.y, 1.0)))
        : exp(-d * d * 5.0) * (1.0 - smoothstep(0.8, 1.0, d));
    if (a < 0.02) discard;
${VIEW_CHUNK}
    vec3 n = normalize(vNrm) * sign(dot(vNrm, -e) + 1e-4), c = vec3(0.02, 0.022, 0.03) * dot(uAmbient, vec3(1.0));
    float into = max(dot(e, uKeyDir), 0.0), glow = 0.0;          // glow: light alone, hiding nothing
    if (kind < 1.5) {
        vec3 albedo = uDriftC[int(kind + 0.5)] * (0.8 + 0.4 * vWhat.y);
        c = shade(albedo, vP, n) + albedo * vec3(1.2, 1.0, 0.7) * uKeyCol * sunAt(vP, n) * (0.25 + 0.8 * pow(max(into, 0.0), 4.0));
    } else {
        glow = 1.0;
        c = uKeyCol * sunAt(vP, uKeyDir) * (0.010 + 0.55 * pow(max(into, 0.0), 14.0) + 0.09 * pow(max(into, 0.0), 3.0));
        a *= vWhat.z;
    }
    gl_FragColor = finish(c, dW, e, r, 0.0) * a * vec4(1.0, 1.0, 1.0, 1.0 - glow);
${END}`;
