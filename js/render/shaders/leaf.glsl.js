/**
 * GLSL for what grows close by, leaf by leaf (geo/sprigs.js, render/flora.js): real little surfaces, no pictures.
 *
 * A leaf is lit as a leaf is: the side the Sun strikes throws light back, and what goes through it glows on the other side, yellow-green. Which of the two one sees changes from leaf to
 * leaf, and that is what makes a crown sparkle; between them lies the shade that only the sky lights, blue-green. Leaves throw their shadows on each other through the Sun's atlas, as
 * everything does; how far in the crown one hangs only says how much of the sky it sees.
 */
import { FRAG_HEAD, VIEW_CHUNK, litVert } from './scenery.glsl.js';
import { END, GONE, OPEN, SNOW, WIND_CHUNK } from './flora.glsl.js';

/** The share of the sprigs that throw shadows. */
const LACE = '0.45';
export const LEAF_VERT = /* glsl */`
#define LACE ${LACE}
${OPEN}
${litVert('uniform vec3 uKeyDir; uniform float uSnow, uWet, uNoon; uniform vec4 uFrost, uHoar;')}
attribute vec4 aBase;      // where on its sprig a leaf sits, its number (geo/sprigs.js SORT; under 0: a twig from there …
attribute vec4 aTurn;      // which way it points, up, its roll, how long (… to there, how thick)
attribute vec3 aPos;
attribute vec4 aAxis;      // the way the sprig grows, and its roll about that (half turns)
attribute vec4 aCrown;     // where in the crown (the length says how far out), how freely it sways
attribute vec4 aLook;      // how much larger than life its leaves are, plant, a random number, size (of 255)
attribute vec4 aTint;      // colour (0.5 = as it is), and when its leaves fall
uniform vec4 uSeason[PLANTS], uPlant[PLANTS];      // (CARD_VERT's)
uniform vec3 uBarkC[PLANTS];
uniform float uBloom, uPxPerRad;
uniform vec2 uShed;        // petals and leaves that lie under a cherry
vec3 hueOf(float v) { vec3 c = floor(mod(v / vec3(65536.0, 256.0, 1.0), 256.0)) / 255.0; return c * c; }
varying vec3 vNrm, vFace, vLucid;  // its upper side; what that throws back, what comes through
varying vec4 vOn;          // along and across the leaf, how many pixels it is long, what it is (0 leaf, 1 twig, 2 blade, 3 flower)
varying vec4 vIn;          // gloss, snow, a number of its own, how much light goes through
centroid varying vec4 vRound;     // the light from all sides; what of the Sun's comes over the hills and past the clouds
centroid varying float vOpen;     // how open the low sky is that gilds it
${WIND_CHUNK}
void main() {
    int who = int(aLook.y * 255.0 + 0.5);
    float rnd = aLook.z, size = exp2(aLook.w * 12.75 - 3.0), sort = floor(aBase.w), snow = max(uSnow, smoothstep(-150.0, 150.0, aPos.z - uHoar.y));
    vec4 S = uSeason[who];
    vec3 Y = normalize(aAxis.xyz), X = normalize(cross(Y, vec3(0.0, 0.0, 1.0)) + vec3(1e-4, 1e-4, 0.0)), Z = cross(X, Y), h = fract(sin(fract(aBase.w) * vec3(91.7, 57.1, 23.9) + rnd * vec3(47.3, 113.9, 71.7)) * 4375.85);
    float roll = aAxis.w * 3.14159265, cr = cos(roll), sr = sin(roll);
    vec3 side = X * cr + Z * sr;
    Z = Z * cr - X * sr;
    X = side;
    float young = S.w <= 0.0 && S.x < 1.0 ? 1.0 : 0.0, L = aTurn.w * size, off = length(aPos - uEye.xyz);
    bool twig = aBase.w < 0.0, abloom = who == CHERRY && uBloom > aTint.a;
    vec3 g = gust(aPos.xy) * aCrown.w, N, u = normalize(aCrown.xyz + vec3(0.0, 0.0, 0.05));
    if (twig) {
        vec3 a = X * aBase.x + Y * aBase.y + Z * aBase.z, b = X * aTurn.x + Y * aTurn.y + Z * aTurn.z, way = b - a;
        vP = aPos + mix(a, b, position.x) * size + g;
#ifdef CAST
        vec3 to = uKeyDir;
#else
        vec3 to = normalize(uEye.xyz - vP);
        // No thinner than the picture can show: but then so many the fewer, or a crown in winter would be a brush.
        float least = 0.40 * off / uPxPerRad, one = fract(dot(aBase.xyz + aTurn.xyz, vec3(37.7, 91.3, 53.9)) + rnd * 17.0);
        L = L >= least ? L : one * least < L ? least : 0.0;
#endif
        if (aBase.w < -1.5) L *= S.x < 0.6 && !abloom && fract(rnd * 5.3 + aTint.a * 2.9) < 0.5 ? 1.0 : 0.0;      // (what leaves hid need not all be there)
        vec3 across = normalize(cross(to, way) + 1e-5);
        vP += across * position.y * L * (1.0 - 0.35 * position.x);
        N = across * position.y * 0.9 + to * 0.45;
        vOn = vec4(position.xy, 0.0, 1.0);
        vFace = who == FLOWER ? vec3(0.10, 0.16, 0.05) : uBarkC[who] * 0.8;
        if (who == FLOWER) L *= step(aTint.a, S.x - 1e-3) * (1.0 - uSnow);
        vLucid = vec3(0.0);
    } else {
        // When it falls: most of a sprig's leaves together, some before and some after. In spring they come out small, all over the tree.
        float fall = mix(aTint.a, h.x, 0.55) * (1.0 - 0.6 * young);
        L *= 1.0 + 4.0 * aLook.x;
        if (sort < 1.0) L *= (S.x < 1.0 && fall >= S.x) || abloom ? 0.0 : 1.0 - 0.5 * young * (1.0 - S.x);
        else if (sort < 3.0) { L = L > 1.6 * uHoar.w + 0.05 ? L - uHoar.w : 0.0; L *= uFrost.x <= 0.0 ? 1.0 : step(uFrost.x * 0.95, h.x) * 0.8; }
        else if (sort < 5.0) L *= step(h.x + 0.001, (who != CHERRY ? S.z : aTurn.w < 0.05 ? uShed.x : uShed.x > 0.01 ? 0.0 : uShed.y) * (1.0 - uSnow));
        else if (sort < 7.0) L *= abloom ? 1.0 : 0.0;
        else if (sort < 9.0) L *= S.x < 0.6 && !abloom ? 1.0 : 0.0;
        else L *= step(aTint.a, S.x - 1e-3) * (1.0 - uSnow);
#ifdef CAST
        if ((sort > 1.0 && sort < 5.0) || sort > 9.0) L = 0.0;
        // (Of a real crown's light a sixth comes through. With as many leaves as one sees from the street none would: a part of the sprigs casts nothing.)
        if (sort < 1.0 && fract(aTint.a * 7.3 + rnd * 3.1) > LACE) L = 0.0;
#endif
        bool lies = sort > 3.0 && sort < 5.0, blade = sort > 1.0 && sort < 3.0, petal = (sort > 5.0 && sort < 7.0) || sort > 9.0;
        float a = aTurn.x + (h.x - 0.5) * 0.5, up = aTurn.y + (h.y - 0.5) * (lies ? 0.1 : 0.5), t = uWind.w, blow = min(uWind.z * 1.6, 1.0);
        float ro = aTurn.z + (h.z - 0.5) * 0.6 + (lies || blade ? 0.0 : (0.24 * sin(t * (3.7 + 3.0 * h.x) + h.y * 50.0) + 0.10 * sin(t * 12.0 + h.z * 90.0)) * blow);
        vec3 D = (X * sin(a) + Y * cos(a)) * cos(up) + Z * sin(up);
        if (sort < 1.0) D = normalize(D - vec3(0.0, 0.0, 0.10 + 0.22 * h.z) + vec3(uWind.xy, 0.0) * 0.5 * smoothstep(0.3, 1.5, uWind.z));      // (they hang a little, and stream in a storm)
        vec3 A = normalize(cross(D, Z + Y * 0.3) + 1e-5);
        N = cross(A, D);
        float c = cos(ro), s = sin(ro);
        vec3 A1 = A * c + N * s;
        N = N * c - A * s;
        A = A1;
        vec3 q = position;
        vP = aPos + (X * aBase.x + Y * aBase.y + Z * aBase.z) * size;
        if (blade) {
            // It bends over from its foot, by itself and with the wind, and does not stretch.
            vec2 w = gust(aPos.xy).xy * 0.5;
            vec3 tip = normalize(D + vec3(w / (size + length(w)), 0.0) * q.x * 1.6 - vec3(0.0, 0.0, 0.75 * q.x * (1.0 - D.z)));
            vP += (tip * q.x + A * q.y) * L;
            N = normalize(cross(A, tip) * 0.45 + vec3(0.0, 0.0, 0.9));      // (lit as the lawn it is part of)
        } else {
            vP += (D * q.x + A * q.y + N * q.z) * L + g;
            N = normalize(N - A * clamp(q.y * 5.0, -1.0, 1.0) * 0.34 + D * (q.x - 0.4) * 0.3);
        }
        // Each its own green: some new and light, some old, one in forty yellow already.
        float k = lies ? 1.0 : smoothstep(0.0, 0.45, S.w * 1.45 - mix(rnd, h.y, 0.5) * 0.9), v = 0.18 + 0.62 * h.z;
        vec3 tint = aTint.rgb * (1.99 - 0.44 * uWet), dark = mix(hueOf(uPlant[who].x), hueOf(uPlant[who].z), k) * tint, light = mix(hueOf(uPlant[who].y), hueOf(uPlant[who].w), k) * tint;
        vFace = mix(dark, light, v) * mix(vec3(0.74, 0.96, 1.12), vec3(1.10, 1.04, 0.80), h.x);
        if (sort < 1.0 && S.w <= 0.0 && h.y > 0.975) vFace = mix(vFace, light * vec3(1.9, 1.25, 0.5), 0.8);
        if (lies) vFace *= 0.45 + 0.85 * h.z;
        vLucid = light * (petal || light.b > light.g ? vec3(0.98, 0.72, 0.82) : mix(vec3(0.80, 1.50, 0.42), vec3(1.38, 1.70, 0.38), h.x));
        if (petal) vFace = light * mix(0.80, 1.0, h.z);
        if (sort > 9.0) { vFace = rnd < 0.45 ? vec3(0.60, 0.60, 0.56) : rnd < 0.7 ? vec3(0.62, 0.42, 0.05) : rnd < 0.87 ? vec3(0.30, 0.18, 0.52) : vec3(0.55, 0.13, 0.20); vLucid = vFace * 0.5; }
        // (Snow and frost: what is left of the green is dark and cold.)
        float cold = 0.55 * snow;
        vFace = mix(vFace, vec3(dot(vFace, vec3(0.36))) * vec3(0.80, 1.0, 1.02), cold);
        vOn = vec4(q.x, clamp(q.y * 4.0, -1.0, 1.0), L * uPxPerRad / max(off, 0.3), blade ? 2.0 : petal ? 3.0 : 0.0);
    }
    // (Weeds and grass go under in deep snow, but for a stalk here and there.)
    if (who == GRASS && (twig || sort < 1.0)) L *= step(1.6 * uHoar.w, size) * (uFrost.x <= 0.0 ? 1.0 : step(uFrost.x * 0.95, rnd)) * step(uSnow, 0.5 + 0.5 * rnd);
    vNrm = N;
    float deep = length(aCrown.xyz);
    vIn = vec4(S.y + 0.8 * uWet, snow, h.y, who >= PINE && who <= CYPRESS ? 0.12 : who == GRASS ? 0.5 : 1.0);
#ifndef CAST
    vRound = vec4(0.0);
    vOpen = 0.0;
    if (L > 0.0) {
        vec3 n = normalize(u + N * sign(dot(N, u) + 1e-4) * 0.45);
        if (uGold.x > 0.0) vOpen = gildOpen(vP, n);
        vRound = vec4(indirect(vP, n) * mix(0.16, 1.05, smoothstep(0.24, 0.98, deep)), sunOver(vP));
    }
#endif
    gl_Position = L > 0.0 ? sceneryClip(vP) : ${GONE};
}
`;

export const LEAF_FRAG = /* glsl */`
varying vec3 vNrm, vFace, vLucid;
varying vec4 vOn, vIn;
centroid varying vec4 vRound;
centroid varying float vOpen;
${OPEN}
${FRAG_HEAD}
void main() {
${VIEW_CHUNK}
    vec3 n = normalize(vNrm), albedo = vFace, lucid = vLucid;
    bool twig = vOn.w > 0.5 && vOn.w < 1.5, blade = vOn.w > 1.5 && vOn.w < 2.5, petal = vOn.w > 2.5;
    float seen = dot(n, -e) < 0.0 ? -1.0 : 1.0, nl = dot(n, uKeyDir), struck = nl < 0.0 ? -1.0 : 1.0, through = twig ? 0.0 : vIn.w, u = clamp(vOn.x, 0.0, 1.0), w = abs(vOn.y);
    if (!twig) {
        // Close enough its ribs show: light on the leaf, dark against the Sun.
        float near = smoothstep(14.0, 46.0, vOn.z);
        if (near > 0.0 && !blade && !petal) {
            float rib = 1.0 - smoothstep(0.0, 0.10 + 3.0 / max(vOn.z, 1.0), w), ribs = smoothstep(0.62, 0.95, sin((u * 7.0 - w * 1.1) * 6.2831853)) * smoothstep(40.0, 110.0, vOn.z) * (1.0 - 0.6 * w);
            // (And between them it is never one even colour.)
            float mottle = grain(vec2(u * 9.0, vOn.y * 4.0) + vIn.z * 60.0) - 0.5;
            albedo *= 1.0 + near * (0.40 * rib + 0.24 * ribs - 0.12 * w + 0.36 * mottle);
            lucid *= 1.0 - near * (0.45 * rib + 0.26 * ribs) + near * (0.12 * w + 0.22 * mottle);
        }
        if (blade) { albedo *= 0.55 + 0.85 * u; lucid *= 0.35 + 0.80 * u; }
        if (petal) albedo *= mix(vec3(0.92, 0.62, 0.70), vec3(1.0), smoothstep(0.0, 0.55, length(vec2(u, w))));
        // (Its lower side is paler and dull.)
        if (seen < 0.0 && !petal) albedo = mix(albedo, vec3(dot(albedo, vec3(0.3, 0.6, 0.1))) * vec3(0.98, 1.08, 0.86), 0.35) * 1.12;
    }
    n *= seen;
    float snow = vIn.y * smoothstep(0.02, 0.5, vNrm.z * 0.8 + 0.25 * (vIn.z - 0.5));
    if (uFrost.x > 0.0) { albedo = mix(albedo, dot(albedo, vec3(0.33)) * vec3(0.70, 0.96, 1.12), 0.85 * uFrost.x); snow = max(snow, uFrost.x * (twig ? 0.92 : 0.4)); }
    float sun = vRound.w > 0.0 ? vRound.w * castShade(vP, vNrm * struck) : 0.0;
    snow = max(snow, uHoar.x * hoarLeft(sun) * (blade ? 0.6 : 0.3));
    albedo = mix(albedo, ${SNOW}, snow);
    if (uOver > 0.0) albedo = mix(albedo, vec3(dot(albedo, vec3(0.28, 0.64, 0.08))) * vec3(0.98, 1.0, 0.86), 0.34 * uOver);     // (greens go quiet under a deck)
    vec3 key = uKeyCol * sun, round = vRound.rgb;
    if (uGold.x > 0.0) round += gild(n, vOpen);
    // By day a crown is two colours: yellow where the Sun is in it, blue-green where only the sky is.
    float noon = uNoon * (1.0 - snow) * (twig ? 0.0 : 1.0);
    key *= mix(vec3(1.0), vec3(1.10, 1.06, 0.84), noon);
    round *= mix(vec3(1.0), petal ? vec3(0.98, 0.96, 1.08) : blade ? vec3(0.94, 1.12, 1.02) : vec3(0.80, 1.16, 1.22), noon);
    if (petal) key *= 0.62;                                  // (white petals would burn out in the Sun, as white walls would)
    round *= mix(vec3(1.0), vec3(0.80, 0.70, 0.84), uGold.x * (1.0 - snow));     // (a low Sun's crowns: dark in their depth, gold at their rim)
    float back = seen * struck > 0.0 ? 1.0 : 0.0, into = max(dot(e, uKeyDir), 0.0), lit = twig ? max(dot(n, uKeyDir), 0.0) : abs(nl);
    vec3 c = key * (albedo * (twig ? lit : lit * back) + lucid * through * (1.0 - 0.8 * snow) * (lit * (1.0 - back) * (0.62 + 0.5 * into * into) + 0.05))
        + round * (albedo * (0.82 + 0.22 * n.z) + lucid * through * (petal ? 0.34 : 0.10));      // (petals light each other)
    // Its skin mirrors: the Sun here and there, and at a flat look the sky.
    if (!twig) {
        float edge = 1.0 - abs(dot(n, e)), shine = vIn.x * (1.0 - 0.6 * snow);
        c += key * back * pow(max(dot(normalize(uKeyDir - e), n), 0.0), 38.0) * shine * 0.38;
        c += round * vec3(0.80, 0.98, 1.16) * edge * edge * edge * (0.03 + 0.20 * shine) * (0.5 + 0.5 * n.z);
    }
    if (uGold.x > 0.0) {
        float low = pow(max(dot(e, normalize(vec3(uGlow.xy, 0.12))), 0.0), 5.0) * smoothstep(mix(-0.80, -0.22, smoothstep(10.0, 40.0, r)), 0.04, e.z);
        if (low > 0.02) c += uGoldCol * low * overRoofs(vP, uGlow.xy) * lucid * through * 0.22;
    }
    c = min(c, vec3(1.9));                                   // (no leaf is a lamp: past this the bloom would star it)
    gl_FragColor = uReveal >= 1.0 && uNightK <= 0.0 && uOpaque > 0.5 && r * (uMist.x + uMist.z) < 0.022 ? vec4(c * uCover * uEnter * uDisplay, 1.0) : finish(c, dW, e, r, 0.0);
${END}`;
