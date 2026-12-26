/**
 * GLSL for the fine shape of the sky view's town (render/town.js, geo/town.js): one program for everything
 * solid (roofs, parapets, tanks, balconies, signs, posts) and one for what is finer than a pixel or lies on
 * the ground (wires, railings, road paint, small lights), blended over it. Light and air are the
 * surroundings' own (scenery.glsl.js). Fragments end with the tonemapping/colorspace includes.
 */
import { PROJECT_CHUNK, FRAG_HEAD, VIEW_CHUNK, SKIN_CHUNK } from './scenery.glsl.js';

export const TOWN_VERT = /* glsl */`
attribute vec4 aN;        // normal, parameter
attribute vec4 aTone;     // colour, material
attribute vec2 aUv;       // centimetres on the surface
varying vec3 vP;
varying vec3 vN;
varying vec3 vTone;
varying vec2 vUv;
flat varying ivec2 vMat;
${PROJECT_CHUNK}
void main() {
    vP = position;
    vN = aN.xyz;
    vTone = aTone.rgb;
    vUv = aUv * 0.01;
    vMat = ivec2(aTone.a * 255.0 + 0.5, aN.w * 127.0 + 0.5);
    gl_Position = sceneryClip(position);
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
float line(float x, float period, float half_, float a) { float d = abs(fract(x / period + 0.5) - 0.5) * period; return 1.0 - smoothstep(half_, half_ + a, d); }
void main() {
${VIEW_CHUNK}
    vec3 n = normalize(vN);
    int mat = vMat.x;
    if (n.z < 0.0 && mat < 4) n = -n;                  // (a slope's normal may point either way)
    if (dot(n, e) > 0.0) { n = -n; if (mat > 0 && mat < 4) mat = 15; }   // under the eaves: boards
    float par = float(vMat.y), px = max(max(length(dFdx(vUv)), length(dFdy(vUv))), 1e-4), ao = 1.0, mir = 0.0;
    vec3 base = plaster(vTone) * 0.62, glowing = vec3(0.0), T = abs(n.z) > 0.995 ? vec3(1.0, 0.0, 0.0) : normalize(vec3(-n.y, n.x, 0.0)), B = cross(n, T);
    vec2 tilt = vec2(0.0);
    float patches = 0.88 + 0.24 * (0.6 * rough(vUv * 0.55 + par) + 0.4 * rough(vec2(vUv.x * 1.9, vUv.y * 0.25) + par));
    if (mat == 1) {                                    // clay tiles: a wave across, a lip at every course
        float k = 1.0 - smoothstep(0.05, 0.13, px), a = vUv.x / 0.27, f = fract(vUv.y / 0.25), id = hash1(vec3(floor(a), floor(vUv.y / 0.25), par));
        tilt = vec2(sin(a * 6.2832) * 0.62, -0.22) * k;
        base *= patches * (1.0 + (id - 0.5) * 0.24 * k) * (1.0 - 0.42 * k * (1.0 - smoothstep(0.03, 0.12 + px * 2.0, f))) * (1.0 + 0.12 * cos(a * 6.2832) * k);
        base *= 1.0 - 0.10 * line(vUv.y, 1.0, 0.10, 0.1 + px) * (1.0 - k) * (1.0 - smoothstep(0.15, 0.6, px));
        mir = 0.05;
    } else if (mat == 2) {                             // sheet with standing seams
        float k = 1.0 - smoothstep(0.04, 0.22, px), s = line(vUv.x, 0.45, 0.018, 0.012 + px);
        base *= patches * (1.0 + 0.16 * s * k);
        tilt.x = (fract(vUv.x / 0.45 + 0.5) - 0.5) * 0.9 * s * k;
        mir = 0.03;
    } else if (mat == 3) {                             // slates and shingles
        float k = 1.0 - smoothstep(0.045, 0.12, px), row = floor(vUv.y / 0.19), f = fract(vUv.y / 0.19), id = hash1(vec3(floor(vUv.x / 0.30 + 0.5 * mod(row, 2.0) + 0.2 * hash1(vec3(row, 1.0, 2.0))), row, par));
        base *= patches * (1.0 + (id - 0.5) * 0.40 * k) * (1.0 - 0.34 * k * (1.0 - smoothstep(0.02, 0.10 + px * 3.0, f)));
        tilt.y = -0.10 * k;
        mir = 0.04;
    } else if (mat == 4) base *= skinOf(vMat.y & 7, vUv, px, 3.0, tilt);
    else if (mat == 5) {                               // a sign: blocks of flat colour, no words; lit from within
        // (Cells of a few strokes: a script nobody can read; some signs carry only a disc and a band.)
        vec2 q = vec2(vUv.x - 0.42, vUv.y) / 0.62, id = vec2(0.0, floor(q.y)), f = vec2(q.x, fract(q.y) - 0.5);
        float k = 1.0 - smoothstep(0.03, 0.16, px), style = hash1(vec3(par, 7.0, 1.0)), h = hash1(vec3(id.y, par, 2.0)), a = px * 1.2 + 0.01, ink = 0.0;
        if (style < 0.72) for (int i = 0; i < 4; i++) {
            float u = hash1(vec3(id.y, par, float(i) + 5.0)), v = hash1(vec3(par, id.y, float(i) + 9.0));
            vec2 at = f - vec2((u - 0.5) * 0.4, (v - 0.5) * 0.56), s = i < 2 ? vec2(0.12 + 0.22 * v, 0.035) : vec2(0.035, 0.10 + 0.20 * u);
            vec2 g = 1.0 - smoothstep(s - a, s + a, abs(at));
            ink = max(ink, g.x * g.y * step(0.12, h));
        } else ink = max(1.0 - smoothstep(0.30 - a, 0.30 + a, length(f)) * 1.0, step(0.44, abs(f.y))) * step(mod(id.y, 3.0), 0.5);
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
        glowing = show * win * (0.10 + 1.5 * uNightK);
    } else if (mat == 7) {                             // the grille of an air conditioner's fan
        float d0 = length(vUv - vec2(0.47, 0.30)), k = 1.0 - smoothstep(0.01, 0.05, px);
        base *= mix(1.0 - 0.30 * (1.0 - smoothstep(0.24, 0.26 + px, d0)), 1.0 - 0.75 * (1.0 - smoothstep(0.24, 0.25 + px, d0)) * step(0.35, fract(d0 * 26.0)), k);
    } else if (mat == 8) {                             // lamp glass
        glowing = vec3(1.0, 0.78, 0.48) * uNightK * 3.2;
        base = vec3(0.62, 0.60, 0.55);
    } else if (mat == 9) { mir = 0.62; base *= 0.35 + 0.2 * patches; }
    else if (mat == 10) glowing = base * (1.6 + 0.8 * uNightK);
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
    } else if (mat == 15) base = vec3(0.20, 0.17, 0.14) * (0.8 + 0.2 * line(vUv.x, 0.16, 0.06, px));
    else {
        base *= patches;
        if (vMat.y == 1) base *= 1.0 - 0.28 * max(line(vUv.x, 0.6, 0.012, px), line(vUv.y, 0.6, 0.012, px)) * (1.0 - smoothstep(0.05, 0.2, px));
        if (vMat.y == 2) mir = 0.10;
    }
    vec3 nb = normalize(n + T * tilt.x + B * tilt.y);
    base = mix(base * (1.0 - 0.25 * uWet * step(0.3, n.z)), vec3(0.56, 0.60, 0.66), uSnow * smoothstep(0.35, 0.75, n.z));
    vec3 sky = indirect(vP, n), c = base * (uKeyCol * max(dot(nb, uKeyDir), 0.0) * sunAt(vP, n) + sky * ao * (1.0 + 0.5 * dot(nb - n, vec3(0.0, 0.0, 1.0)))) + glowing;
#if SHADOW_STEPS <= 16
    if (mat < 5) mir = 0.0;                            // (a roof's dull sheen costs a look at the sky)
#endif
    if (mir > 0.0) {
        vec3 R = reflect(e, nb);
        float F = clamp(mir + (1.0 - mir) * (mat < 5 ? 0.22 : 0.6) * pow(max(1.0 - abs(dot(e, nb)), 0.0), 5.0), 0.0, 1.0) * (1.0 - uSnow * smoothstep(0.35, 0.75, n.z));
        c = mix(c, mix(sky * 0.35, skyToward(R), smoothstep(-0.12, 0.10, R.z)), F);
    }
    gl_FragColor = finish(c, dW, e, r, 0.0);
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
varying vec3 vP;
varying vec3 vTone;
varying vec3 vUv;
flat varying ivec2 vMat;
${PROJECT_CHUNK}
void main() {
    int kind = int(aTone.a * 255.0 + 0.5);
    vec3 p = position, eye = vec3(0.0, 0.0, uEyeM), v = p - eye;
    float r = length(v), px = r / uPxPerRad;
    vTone = aTone.rgb;
    vMat = ivec2(kind, abs(aN.w) * 127.0 + 0.5);
    vUv = vec3(aUv * 0.01, 1.0);
    if (kind == 0) {
        float w = aUv.x * 0.001, W = max(w, px), h = 0.5 * W + 0.6 * px;
        vec3 s = cross(aN.xyz, v);
        p += s / max(length(s), 1e-5) * h * sign(aN.w);
        vUv = vec3(sign(aN.w) * h / px, 0.5 * W / px, w / W);
    } else if (kind == 4) {
        float s = max(aN.z * 12.7, 3.0 * px);
        vec3 a = normalize(vec3(-v.y, v.x, 0.0) + vec3(1e-6, 0.0, 0.0)), b = cross(v / max(r, 1e-3), a);
        p += (a * aN.x + b * aN.y) * s * 0.5 - v / max(r, 1e-3) * min(0.3, 0.2 * r);
        vUv = vec3(aN.xy, aN.z * 12.7 / s);
    } else if (kind != 2) p = eye + v * 0.9935;
    vP = p;
    gl_Position = sceneryClip(p);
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
uniform sampler2D uGrain;
uniform vec3 uLit;
${FRAG_HEAD}
float rough(vec2 p) { return texture(uGrain, p * 0.0078125).r; }
// Paint, worn and cracked, or a cast-iron lid: how much brighter or darker than the asphalt under it.
vec3 onGround(float px) {
    vec3 k = plaster(vTone) * 2.8 - 1.0;
    if (vMat.x == 1) k *= 0.35 + 0.65 * smoothstep(0.20, 0.44, rough(vP.xy * 2.3) * 0.35 + rough(vP.xy * 11.0) * 0.35 + rough(vP.xy * 41.0) * 0.30);
    else {
        float d = length(vUv.xy - 0.33), near = 1.0 - smoothstep(0.01, 0.05, px);
        k = vec3(-0.50 + 0.30 * near * step(0.5, fract(d * 14.0)) * step(0.4, fract(atan(vUv.y - 0.33, vUv.x - 0.32999) * 3.82)) - 0.25 * (1.0 - smoothstep(0.0, 0.02 + px, abs(d - 0.29))));
        k *= 1.0 - smoothstep(0.32 - px, 0.32 + px, d);
    }
    return k * (1.0 - 0.9 * uSnow) * exp(-(uMist.x + uMist.z) * length(vec3(vP.xy, uEyeM)));
}
void main() {
    int kind = vMat.x;
    float a = 1.0, px = max(max(length(dFdx(vUv.xy)), length(dFdy(vUv.xy))), 1e-4), shown = smoothstep(0.5, 1.0, uReveal) * uEnter;
    if (kind == 1 || kind == 3) { gl_FragColor = vec4(onGround(px) * shown, 0.0); return; }
${VIEW_CHUNK}
    vec3 base = plaster(vTone);
    if (kind > 3) {
        float d2 = dot(vUv.xy, vUv.xy), near = float(vMat.y) * 0.25;
        vec3 c = base * (exp(-d2 * 26.0) * 4.6 + exp(-d2 * 4.5) * 0.32) * (1.0 - smoothstep(0.6, 1.0, d2)) * vUv.z * vUv.z;
        if (kind == 5) c = base * exp(-vUv.y / 1.4) * (1.0 - smoothstep(3.0, 5.0, vUv.y)) * smoothstep(0.0, 1.8, min(vUv.x, near + 2.0 - vUv.x)) * 0.30 * uLit.z;   // a shop's light on the pavement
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
        vec4 o = finish(kind == 0 ? base * (uKeyCol * 0.08 + uAmbient * 0.60 + skyglowGround()) : shade(base * 0.7, vP, n), dW, e, r, 0.0);
        gl_FragColor = vec4(o.rgb * a, (uOpaque > 0.5 ? 1.0 : o.a) * a);
    }
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;
