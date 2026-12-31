/**
 * GLSL for the fine shape of the sky view's town (render/town.js, geo/town.js): one program for everything
 * solid (roofs, parapets, tanks, balconies, signs, posts) and one for what is finer than a pixel or lies on
 * the ground (wires, railings, road paint, small lights), blended over it. Light and air are the
 * surroundings' own (scenery.glsl.js). Fragments end with the tonemapping/colorspace includes.
 */
import { PROJECT_CHUNK, FRAG_HEAD, VIEW_CHUNK, SKIN_CHUNK, SCRIPT_CHUNK } from './scenery.glsl.js';
import { SHELL_CHUNK, SHELL_BASE, SHELL_COAT, PANE_FRAG } from './vehicle.glsl.js';

/** Is a signal's lamp lit? Sixteen steps: seven green, one amber, eight red; the other street half a round later. */
const SIGNAL_CHUNK = /* glsl */`
uniform float uSignal;
float signalOn(int code) {
    int c = code - 1;
    ivec2 p = (int(uSignal) + (c >> 3) + (c & 4) * 2 - ivec2(1, 0)) & 15;
    vec2 on = vec2(equal(ivec2(greaterThan(p, ivec2(6))) + ivec2(greaterThan(p, ivec2(7))), ivec2(c & 3)));
    return mix(on.x, on.y, smoothstep(0.0, 0.08, fract(uSignal)));
}
`;

export const TOWN_VERT = /* glsl */`
attribute vec4 aN;        // normal, parameter
attribute vec4 aTone;     // colour, material
attribute vec2 aUv;       // centimetres on the surface (of 32767)
varying vec3 vP;
varying vec3 vN;
varying vec3 vTone;
varying vec2 vUv;
flat varying ivec2 vMat;
uniform vec4 uFrost, uBlow;
${PROJECT_CHUNK}
void main() {
    vP = position;
    vN = aN.xyz;
    vTone = aTone.rgb;
    vUv = aUv * 327.67;
    vMat = ivec2(aTone.a * 255.0 + 0.5, aN.w * 127.0 + 0.5);
    if (vMat.x == 16) {                                // a drift against a wall (geo/town.js), highest in its lee
        float high = uFrost.x * vUv.y * (0.34 + 0.66 * smoothstep(-0.3, 0.8, dot(aN.xy, uBlow.xy)));
        vP.z += high * vUv.x * vUv.x;
        vN = normalize(vec3(aN.xy * high * vUv.x, 1.0));
    }
    gl_Position = (vMat.x == 16 || vMat.x == 17) && uFrost.x <= aN.w ? vec4(2.0, 2.0, 2.0, 1.0) : sceneryClip(vP);
}
`;

/** Materials by number: geo/town.js MAT. */
export const TOWN_FRAG = /* glsl */`
varying vec3 vN;
varying vec3 vTone;
varying vec2 vUv;
flat varying ivec2 vMat;
uniform vec3 uLit;
${FRAG_HEAD}
${SKIN_CHUNK}
${SCRIPT_CHUNK}
${SIGNAL_CHUNK}
${SHELL_CHUNK}
float line(float x, float period, float half_, float a) { float d = abs(fract(x / period + 0.5) - 0.5) * period; return 1.0 - smoothstep(half_, half_ + a, d); }
void main() {
${VIEW_CHUNK}
    vec3 n = normalize(vN);
    int mat = vMat.x;
#if SHADOW_STEPS > 0
    // The back of a quay's wall or of a bridge's underside: whoever stands on top has all of it before him, under the ground, and it is worth no look (geo/sunk.js LONE, ALONE). Farther off it lies behind ground that is drawn later.
    if (((mat == 4 && vMat.y > 63) || (mat == 0 && vMat.y == 6)) && dot(n, e) > 0.0) { gl_FragColor = vec4(plaster(vTone) * uAmbient * 0.2, uOpaque); return; }      // (nor is it there while the ground over it still comes out of the mist)
#endif
    // (Lacquer and glass are closed skins: a corner's normal may not look away, and their back is the inside of a car.)
#if SHADOW_STEPS > 0
    bool shell = mat > 17;
#else
    const bool shell = false;                          // (low has none)
#endif
    bool within = shell && !gl_FrontFacing;
    float shine = 0.0;
    if (shell && !within) n = normalize(n - e * max(dot(n, e) + 0.01, 0.0));
    if (n.z < 0.0 && mat < 4) n = -n;                  // (a slope's normal may point either way)
    if (dot(n, e) > 0.0) { n = -n; if (mat > 0 && mat < 4) mat = 15; }   // under the eaves: boards
    // (Light first, as on the ground: TERRAIN_FRAG.)
    float key = sunAt(vP, n);
    vec3 rim = rimOf(n, key), sky = indirect(vP, n);
#ifdef MATTER
    mDx = dFdx(vUv); mDy = dFdy(vUv);
#endif
    float par = float(mat == 4 ? vMat.y & 63 : vMat.y), px = max(max(length(dFdx(vUv)), length(dFdy(vUv))), 1e-4), ao = 1.0, mir = 0.0;
    vec3 base = tinge(plaster(vTone) * 0.62, 0.35), glowing = vec3(0.0), T = abs(n.z) > 0.995 ? vec3(1.0, 0.0, 0.0) : normalize(vec3(-n.y, n.x, 0.0)), B = cross(n, T);
    vec2 tilt = vec2(0.0);
    float patches = 0.88 + 0.24 * (0.6 * rough(vUv * 0.55 + par) + 0.4 * rough(vec2(vUv.x * 1.9, vUv.y * 0.25) + par));
    if (mat == 1) {                                    // clay tiles: a wave across, a lip at every course
        float k = 1.0 - smoothstep(0.05, 0.13, px), a = vUv.x / 0.27, f = fract(vUv.y / 0.25), id = hash1(vec3(floor(a), floor(vUv.y / 0.25), par));
        tilt = vec2(sin(a * 6.2832) * 0.62, -0.22) * k;
        base *= patches * (1.0 + (id - 0.5) * 0.24 * k) * (1.0 - 0.42 * k * (1.0 - smoothstep(0.03, 0.12 + px * 2.0, f))) * (1.0 + 0.12 * cos(a * 6.2832) * k);
        base *= 1.0 - 0.10 * line(vUv.y, 1.0, 0.10, 0.1 + px) * (1.0 - k) * (1.0 - smoothstep(0.15, 0.6, px));
        mir = 0.05;
        if (par > 63.5) {                              // old ones: moss on the shady courses, a few laid new
            float m = 0.5 * grain(vUv + par, px, 0.9) + 0.5 * grain(vUv, px, 7.0);
            base = mix(base * (1.0 + 0.35 * step(0.96, id) * k), vec3(0.085, 0.088, 0.052), 0.60 * smoothstep(0.46, 0.68, m));
        }
    } else if (mat == 2 && par > 63.5) {               // corrugated iron, rusting from its laps
        float k = 1.0 - smoothstep(0.025, 0.08, px), a = vUv.x * 78.5, lap = fract(vUv.y / 1.9), m = 0.4 * grain(vec2(vUv.x * 2.1, vUv.y * 0.8) + par, px, 1.0) + 0.6 * grain(vUv + par, px, 5.3) + 0.16 * lap;
        base *= patches * (1.0 + 0.10 * sin(a) * k) * (0.86 + 0.28 * hash1(vec3(floor(vUv.x / 0.8), floor(vUv.y / 1.9), par)));
        base = mix(base, mix(vec3(0.085, 0.036, 0.020), vec3(0.20, 0.088, 0.038), grain(vUv, px, 9.0)), 0.70 * smoothstep(0.46, 0.72, m));
        base *= 1.0 - 0.3 * smoothstep(0.02 + px, 0.0, lap) * (1.0 - smoothstep(0.05, 0.3, px));
        tilt.x = cos(a) * 0.45 * k;
    } else if (mat == 2) {                             // sheet with standing seams
        float k = 1.0 - smoothstep(0.04, 0.22, px), s = line(vUv.x, 0.45, 0.018, 0.012 + px);
        base *= patches * (1.0 + 0.16 * s * k);
        tilt.x = (fract(vUv.x / 0.45 + 0.5) - 0.5) * 0.9 * s * k;
        mir = 0.03;
    } else if (mat == 3 && par > 63.5) {               // thatch: combed down the slope, trimmed in steps
        float k = 1.0 - smoothstep(0.02, 0.12, px), f = fract(vUv.y / 1.1);
        base *= patches * (0.62 + 0.55 * grain(vec2(vUv.x * 34.0, vUv.y * 2.2) + par, px * 34.0, 1.0) * k + 0.27 * (1.0 - k)) * (1.0 - 0.30 * (1.0 - smoothstep(0.0, 0.10 + px, f)));
        tilt.x = (grain(vec2(vUv.x * 21.0, vUv.y * 1.3), px * 21.0, 1.0) - 0.5) * 0.8 * k;
    } else if (mat == 3) {                             // slates and shingles
        float k = 1.0 - smoothstep(0.045, 0.12, px), row = floor(vUv.y / 0.19), f = fract(vUv.y / 0.19), id = hash1(vec3(floor(vUv.x / 0.30 + 0.5 * mod(row, 2.0) + 0.2 * hash1(vec3(row, 1.0, 2.0))), row, par));
        base *= patches * (1.0 + (id - 0.5) * 0.40 * k) * (1.0 - 0.34 * k * (1.0 - smoothstep(0.02, 0.10 + px * 3.0, f)));
        tilt.y = -0.10 * k;
        mir = 0.04;
    } else if (mat == 4) base *= skinOf(vMat.y & 31, vUv, px, 3.0, tilt, base);
    else if (mat == 5) {                               // a sign: blocks of flat colour, no words; lit from within
        // (Cells of a few strokes: a script nobody can read; some signs carry only a disc and a band.)
        vec2 q = vec2(vUv.x - 0.42, vUv.y) / 0.62, id = vec2(0.0, floor(q.y)), f = vec2(q.x, fract(q.y) - 0.5);
        float k = 1.0 - smoothstep(0.03, 0.16, px), style = hash1(vec3(par, 7.0, 1.0)), h = hash1(vec3(id.y, par, 2.0)), a = px * 1.2 + 0.01, ink = 0.0;
        if (style < 0.72) ink = step(0.12, h) * (1.0 - smoothstep(0.055 - a, 0.055 + a, letter(vec2(f.x / 0.78, f.y / 0.78 + 0.5), vec3(id.y, par, 5.0))));
        else ink = max(1.0 - smoothstep(0.30 - a, 0.30 + a, length(f)) * 1.0, step(0.44, abs(f.y))) * step(mod(id.y, 3.0), 0.5);
        ink *= 1.0 - smoothstep(0.36 - a, 0.36 + a, abs(f.x));
        vec3 other = dot(base, vec3(0.33)) > 0.25 ? vec3(0.10, 0.09, 0.11) : vec3(0.62, 0.60, 0.54);
        base = mix(base, other, mix(0.16, ink, k));
        glowing = base * uNightK * step(hash1(vec3(par, 2.0, 9.0)), uLit.z + 0.25) * 1.6 / (0.7 + base.g);
    } else if (mat == 6) {                             // a vending machine's window of bottles
        vec2 q = vec2(vUv.x, vUv.y - 0.72);
        float win = step(0.05, vUv.x) * step(vUv.x, 0.87) * step(0.0, q.y) * step(q.y, 0.88);
        vec2 id = floor(vec2(q.x / 0.102, q.y / 0.293)), f = vec2(fract(q.x / 0.102), fract(q.y / 0.293));
        float can = step(abs(f.x - 0.5), 0.33) * step(0.10, f.y) * step(f.y, 0.80), h = hash1(vec3(id, par));
        vec3 hue = h < 0.25 ? vec3(0.65, 0.10, 0.07) : h < 0.45 ? vec3(0.06, 0.24, 0.52) : h < 0.65 ? vec3(0.16, 0.42, 0.16) : h < 0.85 ? vec3(0.72, 0.50, 0.12) : vec3(0.80);
        vec3 show = mix(vec3(0.82, 0.86, 0.88), hue, can * (1.0 - smoothstep(0.03, 0.08, px)) * 0.9);
        base = mix(base * (1.0 - 0.7 * within2(vec2(vUv.x - 0.46, vUv.y - 0.30), vec2(0.30, 0.10))), show, win);
        glowing = show * win * (0.42 + 1.2 * uNightK);     // (lit by day too, for nobody)
    } else if (mat == 7) {                             // the grille of an air conditioner's fan
        float d0 = length(vUv - vec2(0.47, 0.30)), k = 1.0 - smoothstep(0.01, 0.05, px);
        base *= mix(1.0 - 0.30 * (1.0 - smoothstep(0.24, 0.26 + px, d0)), 1.0 - 0.75 * (1.0 - smoothstep(0.24, 0.25 + px, d0)) * step(0.35, fract(d0 * 26.0)), k);
    } else if (mat == 8) {                             // lamp glass; or a clock's face, lit from behind
        // (par 2: glass of its own colour.)
        glowing = (par > 1.5 ? base * 1.5 : par > 0.5 ? vec3(0.62, 0.56, 0.42) : vec3(3.2, 2.5, 1.54)) * uNightK;
        if (par < 1.5) base = vec3(0.62, 0.60, 0.55) * (par > 0.5 ? 0.62 : 1.0);
    } else if (mat == 9) { mir = 0.62; base *= 0.35 + 0.2 * patches; }
    else if (mat == 10) { float on = signalOn(vMat.y); glowing = base * (1.6 + 0.8 * uNightK) * on; base *= 0.22 + 0.78 * on; }
    else if (mat == 11) {                              // solar cells
        float g = max(line(vUv.x, 1.0, 0.012, px), line(vUv.y, 0.55, 0.012, px)) * (1.0 - smoothstep(0.05, 0.3, px));
        base = mix(base, vec3(0.45), g * 0.7);
        mir = 0.22;
    } else if (mat == 12) base *= 1.0 - 0.45 * step(0.5, fract(vUv.y * 9.0)) * (1.0 - smoothstep(0.02, 0.06, px));
    else if (mat == 13) {                              // a dormer's window
        float bars = max(line(vUv.x - 0.47, 0.94, 0.03, px), line(vUv.y, 0.8, 0.025, px));
        float on = step(hash1(vec3(par, 4.0, 8.0)), uLit.x * 1.2) * uNightK;
        mir = 0.24;
        glowing = mix(vec3(1.0, 0.60, 0.28), vec3(1.0, 0.80, 0.54), hash1(vec3(par, 1.0, 5.0))) * on * 0.8 * (1.0 - bars);
        base = mix(vec3(0.03), vec3(0.55), bars);
        mir *= 1.0 - bars;
    } else if (mat == 14) {                            // an awning, lit through its cloth
        base = mix(base * 0.8, vec3(0.42, 0.40, 0.36), (par > 60.0 ? line(vUv.x, 0.5, 0.12, px) : 0.0));
        base *= patches;
        if (n.z < 0.0) glowing = base * uKeyCol * max(uKeyDir.z, 0.0) * 0.07 * sunAt(vP + vec3(0.0, 0.0, 0.4), vec3(0.0, 0.0, 1.0));
    } else if (mat == 16) {                            // the snow of a drift, as the ground's
        vec3 h = carved(vP.xy, px);
        n = normalize(n - vec3(h.xy, 0.0));
        base = mix(vec3(0.60, 0.64, 0.71), packed(h.z), uFrost.x);
    } else if (mat == 17) {                            // icicles: the light behind them
        base = vec3(0.20, 0.32, 0.38);
        glowing = skyAt(dW, 3.0) * vec3(0.20, 0.31, 0.35) + uKeyCol * vec3(0.10, 0.34, 0.40) * pow(max(dot(e, uKeyDir), 0.0), 3.0);
    } else if (shell) {${SHELL_BASE}
    } else if (mat == 15) base = vec3(0.20, 0.17, 0.14) * (0.8 + 0.2 * line(vUv.x, 0.16, 0.06, px));
    else {
        base *= patches;
        if (vMat.y == 1) base *= 1.0 - 0.28 * max(line(vUv.x, 0.6, 0.012, px), line(vUv.y, 0.6, 0.012, px)) * (1.0 - smoothstep(0.05, 0.2, px));
        if (vMat.y == 2) mir = 0.10;
        // A railway's ties, seen from farther off, dark between them (geo/works.js TIES).
        if (vMat.y == 7) { float t = abs(fract(vUv.x * 1.886667) - 0.5) * 0.53004; base = mix(vec3(0.030, 0.029, 0.027), base, mix(1.0 - smoothstep(0.115 - 0.5 * px, 0.115 + 0.5 * px, t), 0.45, smoothstep(0.25, 0.6, px))); }
        // Cut stones in a row, a metre each: a thin joint, specks, the dirt of feet (geo/sunk.js).
        if (vMat.y == 3) base *= (1.0 - 0.55 * line(vUv.x, 1.0, 0.004, px) * min(1.0, 0.014 / px)) * (0.80 + 0.26 * rough(vUv * vec2(3.1, 9.0)) + 0.14 * rough(vUv * 61.0));
        // A bank: tufts, clods and stones.
        if (vMat.y == 4) { float c = rough(vUv * 7.0), s = rough(vUv * 19.0 + 0.3); base *= 0.45 + 0.65 * c + 0.5 * s; base = mix(base, vec3(0.14, 0.13, 0.115) * (0.6 + 0.8 * s), 0.75 * smoothstep(0.62, 0.70, rough(vUv * 5.3 + 0.7)) * (1.0 - smoothstep(0.5, 1.1, vUv.y))); }
    }
#ifdef MATTER
    // (Photographed grain, stains and wear under all that is drawn above: render/matter.js.)
    float worn = uMatterK * (1.0 - smoothstep(0.08, 0.30, px)) * step(1e-9, dot(mDx, mDx) + dot(mDy, mDy));      // (what was given no measure along it has no grain)
    if (worn > 0.0 && (mat < 4 || mat == 12 || mat == 15)) {
        base *= mix(vec3(1.0), matter(mat == 15 ? M_boards : mat == 0 ? (vMat.y == 3 ? M_limestone : vMat.y == 4 ? M_soil : M_render) : mat == 3 && par > 63.5 ? M_boards : M_stains, vUv + par * 0.37, mDx, mDy), worn * (mat == 0 && vMat.y == 0 ? 0.6 : 0.9));
        tilt += mTilt * 0.6 * worn;
    } else { mRough = 0.9; worn = 0.0; }
#endif
    vec3 nb = normalize(n + T * tilt.x + B * tilt.y);
#if WALLS > 0
    nb = bumped(n, nb);
#endif
    if (uFrost.x > 0.0 && (mat < 16 || (shell && shine > 0.0)) && mat != 8 && mat != 10) base = rimed(base, n, 1.2, vUv + par);
    if (uWet > 0.0 && (mat < 5 || mat == 12 || mat == 14)) {
        // Rain: clay, slate, stone and cloth drink it, paint and sheet hardly; all of them shine. What faces the wind and the sky gets it.
        float hit = uWet * smoothstep(-0.05, 0.45, n.z + 0.45 * max(-dot(n.xy, uBlow.xy), 0.0));
        base = soaked(base, hit, mat == 2 ? 0.88 : mat == 0 ? (vMat.y == 3 ? 0.50 : 0.74) : mat > 11 ? 0.72 : 0.56);
        mir = max(mir, 0.02 + 0.05 * n.z) * hit + mir * (1.0 - hit);
    }
    base = mix(base, mix(vec3(0.56, 0.60, 0.66), vec3(0.66, 0.78, 0.86), uFrost.x), mat == 16 || mat == 17 || (shell && shine <= 0.0) ? 0.0 : max(uSnow, 0.5 * uHoar.x) * smoothstep(0.35, 0.75, n.z));
    vec3 sunny = base * uKeyCol * max(dot(nb, uKeyDir), 0.0) * key + glowing, c = sunny + base * (sky * ao * (1.0 + 0.5 * dot(nb - n, vec3(0.0, 0.0, 1.0))));
    c += base * rim;
#if SHADOW_STEPS <= 16
    if (mat < 5) mir = 0.0;                            // (a roof's dull sheen costs a look at the sky)
#endif
#ifdef MATTER
    if (worn > 0.0) c += sheen(vP, nb, e, clamp(mRough - 2.0 * mir, 0.25, 1.0), key, aroundAt(vP, reflect(e, nb), mRough, mRough, sky)) * worn * (1.0 - uSnow * smoothstep(0.35, 0.75, n.z));
#endif
    float mirrorK = 0.0;
    if (mat == 0 && vMat.y == 3) {
        // Kerbs and copings belong to the ground: deep snow lies over them as on it, rain leaves its film, and the air pass its mirror.
        if (uFrost.x > 0.0) { vec3 h = carved(vP.xy, px), m = normalize(vec3(-h.xy, 1.0)); c = mix(c, packed(h.z) * (uKeyCol * max(dot(m, uKeyDir), 0.0) * key + sky), uFrost.x * smoothstep(0.2, 0.7, uSnow)); }
        mirrorK = uWet * smoothstep(0.9, 1.0, n.z) * (1.0 - uSnow) * (0.05 + 0.60 * pow(max(1.0 + e.z, 0.0), 5.0));
    }
    if (shell && shine > 0.0) {${SHELL_COAT}
    } else if (mir > 0.0) {
        vec3 R = reflect(e, nb);
        float F = clamp(mir + (1.0 - mir) * (mat < 5 ? 0.22 : 0.6) * pow(max(1.0 - abs(dot(e, nb)), 0.0), 5.0), 0.0, 1.0) * (1.0 - uSnow * smoothstep(0.35, 0.75, n.z));
        c = mix(c, mix(sky * 0.35, skyToward(R), smoothstep(-0.12, 0.10, R.z)), F);
    }
    harden(sunny, c);
    gl_FragColor = finish(c, dW, e, r, mirrorK);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`.replace('void main()', 'float within2(vec2 p, vec2 h) { return step(abs(p.x), h.x) * step(abs(p.y), h.y); }\nvoid main()');

/**
 * Wires and rails are ribbons turned to the eye and never thinner than a pixel: what a pixel would hold of them
 * goes into the alpha. Paint and lids lie on the ground a hair nearer the eye than it is, so neither fights the
 * other for the depth. Small lights are quads facing the eye.
 */
export const FINE_VERT = /* glsl */`
attribute vec4 aN;
attribute vec4 aTone;
attribute vec2 aUv;
uniform float uPxPerRad;
uniform vec4 uFogL;
varying vec3 vP;
varying vec3 vTone;
varying vec3 vUv;
flat varying ivec2 vMat;
${PROJECT_CHUNK}
void main() {
    int kind = int(aTone.a * 255.0 + 0.5);
    vec3 p = position, eye = uEye.xyz, v = p - eye;
    float r = length(v), px = r / uPxPerRad;
    vTone = aTone.rgb;
    vMat = ivec2(kind, abs(aN.w) * 127.0 + 0.5);
    vUv = vec3(aUv * 327.67, 1.0);
#ifdef CAST
    // Rails, bars and balconies' railings throw a shadow; cables, thinner than it can show, lights and panes do not.
    if (kind == 0) {
        float w = aUv.x * 32.767;
        vec3 s = cross(aN.xyz, uCastS);
        p += s / max(length(s), 1e-5) * 0.5 * w * sign(aN.w);
        if (w < 0.04) kind = -1;
    }
    vP = p;
    gl_Position = kind == 0 || kind == 2 ? sceneryClip(p) : vec4(2.0, 2.0, 2.0, 1.0);
#else
    if (kind == 0) {
        float w = aUv.x * 32.767, W = max(w, px), h = 0.5 * W + 0.6 * px;
        vec3 s = cross(aN.xyz, v);
        p += s / max(length(s), 1e-5) * h * sign(aN.w);
        vUv = vec3(sign(aN.w) * h / px, 0.5 * W / px, w / W);
    } else if (kind == 4) {
        float s = max(aN.z * 12.7, 3.0 * px);
        vec3 a = normalize(vec3(-v.y, v.x, 0.0) + vec3(1e-6, 0.0, 0.0)), b = cross(v / max(r, 1e-3), a);
        float big = vMat.y > 0 ? 1.0 + 7.0 * uFogL.a : 1.0;        // (a signal colours the fog about it)
        p += (a * aN.x + b * aN.y) * s * big * 0.5 - v / max(r, 1e-3) * min(0.3, 0.2 * r) * (0.75 + 0.25 * big);
        vUv = vec3(aN.xy * big, aN.z * 12.7 / s);
    } else if (kind == 6) vUv = aN.xyz;                // (a car's window: its normal)
    else if (kind != 2) p = eye + v * 0.9935;
    vP = p;
    gl_Position = sceneryClip(p);
#endif
}
`;
/** The shadow of the same: between the bars the light comes through. Where they are finer than the atlas so many of its texels are dark as there is iron. */
export const FINE_CAST_FRAG = /* glsl */`
varying vec3 vUv;
flat varying ivec2 vMat;
varying float vCastH;
void main() {
    if (vMat.x == 2) {
        float s = vMat.y > 0 ? 0.13 : 0.115, w = vMat.y > 0 ? 0.013 : 0.011, px = max(max(abs(dFdx(vUv.x)), abs(dFdy(vUv.x))), 1e-4), d = abs(fract(vUv.x / s) - 0.5) * s;
        if (px < 0.3 * s ? d > max(w, px * 0.5) : fract(dot(floor(gl_FragCoord.xy), vec2(0.2, 0.6))) > 0.15) discard;
    }
    gl_FragColor = vec4(vCastH, 0.0, 0.0, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

/**
 * Two blends share this program (render/town.js): wires, bars and lights are laid over the picture; paint and lids
 * multiply the lit ground they lie on, so they need no light of their own and always match its shadows.
 */
export const FINE_FRAG = /* glsl */`
varying vec3 vTone;
varying vec3 vUv;
flat varying ivec2 vMat;
uniform vec3 uLit;
${FRAG_HEAD}
float rough(vec2 p) { return GRAIN(p * 0.0078125).r; }
${SIGNAL_CHUNK}
${SHELL_CHUNK}
// Paint, worn and cracked, or a cast-iron lid: how much brighter or darker than the asphalt under it.
vec3 onGround(float px) {
    vec3 k = plaster(vTone) * 2.8 - 1.0;
    vec2 at = vP.xy + uWalk;
    if (vMat.x == 1) k = (k + 1.0) * mix(vec3(1.0), vec3(1.16, 1.12, 1.08), uNoon * step(0.0, k.b)) - 1.0;       // (white paint keeps its white on the day's road)
    if (vMat.x == 1) k *= 0.35 + 0.65 * smoothstep(0.20, 0.44, rough(at * 2.3) * 0.35 + rough(at * 11.0) * 0.35 + rough(at * 41.0) * 0.30);
    else {
        float d = length(vUv.xy - 0.33), near = 1.0 - smoothstep(0.01, 0.05, px);
        k = vec3(-0.50 + 0.30 * near * step(0.5, fract(d * 14.0)) * step(0.4, fract(atan(vUv.y - 0.33, vUv.x - 0.32999) * 3.82)) - 0.25 * (1.0 - smoothstep(0.0, 0.02 + px, abs(d - 0.29))));
        k *= 1.0 - smoothstep(0.32 - px, 0.32 + px, d);
    }
    k = mix(k, vec3(dot(k, vec3(0.2126, 0.7152, 0.0722))), 0.6 * uFogL.a);
    return k * (1.0 - uSnow * mix(0.9, 1.0, uFrost.x)) * exp(-(uMist.x + uMist.z) * length(vec3(vP.xy - uEye.xy, uEyeM)));
}
void main() {
    int kind = vMat.x;
    float a = 1.0, px = max(max(length(dFdx(vUv.xy)), length(dFdy(vUv.xy))), 1e-4), shown = smoothstep(0.5, 1.0, uReveal) * uEnter;
    if (kind == 1 || kind == 3) { gl_FragColor = vec4(onGround(px) * shown, 0.0); return; }
    // Under a car: less and less of the sky's light, and nothing at all where it stands.
    if (kind == 7) { vec2 k = 1.0 - smoothstep(0.55, 1.0, abs(vUv.xy)); gl_FragColor = vec4(vec3(-0.01 * float(vMat.y) * k.x * k.y * shown), 0.0); return; }
${VIEW_CHUNK}
    if (kind == 6) {${PANE_FRAG}
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
        return;
    }
    vec3 base = plaster(vTone);
    if (kind < 3) base = mix(base, vec3(0.62, 0.74, 0.82), uFrost.x * (kind == 0 ? 0.62 : 0.45));     // (wires and rails carry a line of snow)
    if (kind > 3) {
        float d2 = dot(vUv.xy, vUv.xy), near = float(vMat.y) * 0.25;
        vec3 c = base * (exp(-d2 * 26.0) * 4.6 + exp(-d2 * 4.5) * 0.32) * (1.0 - smoothstep(0.6, 1.0, d2)) * vUv.z * vUv.z;
        if (kind == 5) c = base * exp(-max(vUv.y, 0.0) / 1.4) * (1.0 - smoothstep(3.0, 5.0, vUv.y)) * smoothstep(0.0, 1.8, min(vUv.x, near + 2.0 - vUv.x)) * 0.30 * uLit.z * (1.0 - 0.45 * uWet);   // a shop's light on the pavement (a sample at its edge, seen flat, asks far outside of it)
        if (kind == 4 && vMat.y > 0) {
            if (uFogL.a > 0.0) { float m = sqrt(max(d2, 0.0)); c += base * uFogL.a * (0.55 * exp(-m * 1.5) + 0.10 * exp(-m * m * 0.10)) * (1.0 - smoothstep(0.5, 1.0, m / (1.0 + 7.0 * uFogL.a))); }
            c *= signalOn(vMat.y);
        }
        gl_FragColor = vec4(c * uNightK * exp(-uMist.x * r * 0.7) * uCover * shown * uDisplay, 0.0);
    } else {
        vec3 n = normalize(vec3(-e.xy, 0.25));
        if (kind == 0) a = clamp(vUv.y + 0.5 - abs(vUv.x), 0.0, 1.0) * vUv.z;
        else {                                         // bars: upright, with an ornament in the iron ones
            float s = vMat.y > 0 ? 0.13 : 0.115, w = vMat.y > 0 ? 0.013 : 0.011, wide = max(w, px * 0.5), d = abs(fract(vUv.x / s) - 0.5) * s;
            a = (1.0 - smoothstep(wide - px * 0.5, wide + px * 0.5, d)) * w / wide;
            if (vMat.y > 0) {
                float q = abs(length(vec2(d - s * 0.5, vUv.y - 0.62)) - 0.075), q2 = abs(length(vec2(d - s * 0.5, vUv.y - 0.22)) - 0.075);
                a = max(a, (1.0 - smoothstep(0.012, 0.012 + px, min(q, q2))) * min(1.0, 0.02 / px));
            }
            a = mix(a, 2.0 * w / s * (vMat.y > 0 ? 1.7 : 1.0), smoothstep(0.35 * s, 0.7 * s, px));
        }
        if (a < 0.004) discard;
        // (A dark wire is not worth a look at the shadow map.)
        vec3 c = kind == 0 ? base * (uKeyCol * 0.08 + uAmbient * 0.60 + skyglowGround()) : shade(base * 0.7, vP, n);
        // (Before a low Sun wires and railings are drawn in light.)
        if (uGold.x > 0.0) c += (uGoldCol * 0.22 + uKeyCol * 0.10) * smoothstep(-0.02, 0.07, e.z) * pow(max(dot(e, normalize(vec3(uGlow.xy, 0.12))), 0.0), 7.0);
        vec4 o = finish(c, dW, e, r, 0.0);
        gl_FragColor = vec4(o.rgb * a, (uOpaque > 0.5 ? 1.0 : o.a) * a);
    }
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;
