/**
 * GLSL for a step from place to place (render/steps.js): the rings of light on the ground, the streaks of a fast way, the last place's picture going out of the new one's.
 * With a post chain rings and streaks are a part of the final pass (postfx.js, `STEP`), worked out from the depth of the picture: a ring lies on the ground as it is
 * drawn, behind whatever stands before it, and is graded with everything else. Without one (the low tier) a ring is a quad on the ground, blended into the picture.
 * @module render/shaders/step
 */

/** At most so many rings at once: at one's feet, under the mouse or where one goes, and a tap's. */
export const RINGS = 3;

/**
 * How much light of a ring lies somewhere: a fine thread (x), and the glow that falls inwards from it and is gone just outside, with a breath of light in the middle (y). It is a
 * lantern's light, not a sign. While somebody waits to go it runs round the ring from the far side on, brightest at its head and going out slowly behind; before it the
 * ring only waits. When it closes, the ring breathes out once.
 */
export const RING_CHUNK = /* glsl */`
// r: from the middle; R: the ring's radius; g: a pixel's breadth there (all m); turn: 0…1 round it from the far side; k: how far the light has run round (below 0: a ring at rest), the
// breath as it closes (0…1), how dull (1: "not there").
vec2 ringLight(float r, float R, float g, float turn, vec3 k) {
    float in1 = (R - r) / R, t = g / R, wide = 0.20 + 1.2 * t, thin = 0.020 + 0.7 * t, a = 1.0, b = 1.0;
    // (Never finer than a pixel and a half: then it is fainter instead.)
    float thread = exp(-in1 * in1 / (thin * thin)) * min(1.0, 0.45 + 0.02 / (0.7 * t + 1e-4)), pool = in1 > 0.0 ? 0.10 : 0.0;
    float glow = in1 > 0.0 ? exp(-in1 / wide) * (1.0 - 0.35 * exp(-in1 / (0.35 * wide))) : 0.65 * exp(-pow(max(-in1, 0.0) / (0.055 + 1.3 * t), 1.3));
    if (k.x >= 0.0) {
        float to = k.x - turn, s = 0.014 + 0.4 * t, all = smoothstep(0.90, 1.0, k.x), on = smoothstep(-s, s, to) * max(smoothstep(0.0, 0.07, turn), all);
        float head = exp(-max(to, 0.0) * 6.5) * on * (1.0 - all), ahead = exp(-max(-to, 0.0) * 26.0) * smoothstep(s, -s, to);
        a = 0.30 + 0.75 * on + 1.3 * head;
        b = 0.38 + 0.72 * on + 1.5 * head + 0.35 * ahead;
        pool *= 0.6 + 1.6 * k.x;
    }
    if (k.y > 0.0) {
        float o = (-in1 - 0.60 * k.y) / (0.07 + 0.22 * k.y), left = (1.0 - k.y) * (1.0 - k.y);
        glow += 0.55 * left * exp(-o * o);
        b += 0.9 * left;
        pool += 0.35 * left * step(0.0, in1);
    }
    return vec2(thread * a, glow * b + pool) * (1.0 - 0.35 * k.z);
}
const vec3 LANTERN = vec3(1.0, 0.70, 0.36), DULL = vec3(0.62, 0.60, 0.62);
// Light on what lies there (c: as the picture has it): a lamp's, some of what is there already and a little of its own, warm also where the day is blue; the brighter the ground, the paler it is, or
// sand would swallow it. Snow in the Sun cannot be any brighter, and shows only how warm it is.
vec3 ringOn(vec3 c, vec2 l, float dull) {
    float L = dot(c, vec3(0.2126, 0.7152, 0.0722)), much = 0.62 * l.x + 0.55 * l.y, day = smoothstep(0.22, 0.60, L);
    vec3 up = c + mix(mix(LANTERN, vec3(1.0, 0.94, 0.86), day), DULL, dull) * much * ((1.25 + 1.1 * day) * L + 0.044) + 0.35 * much * c;
    float white = smoothstep(0.55, 0.95, L) * smoothstep(0.55, 0.72, min(c.r, c.b) / max(max(c.r, c.g), max(c.b, 1e-3)));
    return mix(up, c * mix(vec3(1.0), mix(vec3(0.99, 0.70, 0.38), vec3(0.78), dull), min(1.5 * much, 1.0)), white);
}
`;

/** For the final pass: what is where in the picture, and what of it a ring lights. */
export const STEP_CHUNK = /* glsl */`
#ifdef STEP
#ifndef PC_FXAA
uniform highp sampler2D tDepth;
#endif
uniform vec4 uStepP;               // the projection: P00, P11, P20, P21
uniform vec4 uStreak;              // how far the eye went while the picture was open (m, view space); how much of it shows
uniform vec4 uRingC[${RINGS}];     // a ring's middle (m, view space), how much light it has
uniform vec4 uRingN[${RINGS}];     // the ground's normal there, the ring's radius (m)
uniform vec4 uRingY[${RINGS}];     // away from the viewer along the ground; how far off it is (m)
uniform vec4 uRingK[${RINGS}];     // ringLight's k; 1: it leans toward the eye (render/steps.js tilted)
const float S_A = (160000.0 + 0.25) / (160000.0 - 0.25), S_B = 2.0 * 160000.0 * 0.25 / (160000.0 - 0.25);
float metresAt(vec2 uv) {
    float d = textureLod(tDepth, uv, 0.0).x;
    return d > 0.4501 ? 1e5 : S_B / max(S_A - ((d * 2.0 - 1.0) + 0.55) / 0.45, 1e-6);
}
vec3 rayAt(vec2 uv) { return vec3((uv * 2.0 - 1.0 + uStepP.zw) / uStepP.xy, -1.0); }
${RING_CHUNK}
// What is near streams past, what is far stands: each spot is drawn out along the way it has gone over the picture.
vec3 streaked(vec3 c, vec2 uv) {
    if (uStreak.w <= 0.0) return c;
    vec3 P = rayAt(uv) * metresAt(uv) + uStreak.xyz;
    vec2 way = P.z > -0.2 ? vec2(0.0) : ((P.xy * uStepP.xy) / -P.z - uStepP.zw) * 0.5 + 0.5 - uv;
    way *= min(1.0, 0.060 / max(length(way), 1e-5)) * uStreak.w;
    if (dot(way, way) * uResolution.x * uResolution.x < 1.0) return c;
    float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
    for (int i = 1; i < 8; i++) c += pcFinite(textureLod(tDiffuse, clamp(uv + way * ((float(i) + j) / 7.0 - 0.5), 0.001, 0.999), 0.0).rgb);
    return c / 8.0;
}
float ringTo(vec3 ray, vec3 C, vec3 N, out vec3 q) {
    float down = dot(ray, N);
    q = ray * (dot(C, N) / (abs(down) < 1e-5 ? -1e-5 : down)) - C;
    return down;
}
vec3 ringed(vec3 c, vec2 uv) {
    vec3 ray = rayAt(uv), here = ray * metresAt(uv), dx = vec3(2.0 / (uResolution.x * uStepP.x), 0.0, 0.0), dy = vec3(0.0, 2.0 / (uResolution.y * uStepP.y), 0.0);
    for (int i = 0; i < ${RINGS}; i++) {
        if (uRingC[i].w <= 0.0) continue;
        vec3 C = uRingC[i].xyz, N = uRingN[i].xyz, Y = uRingY[i].xyz, q, q1;
        float R = uRingN[i].w, far = uRingY[i].w;
        if (ringTo(ray, C, N, q) >= 0.0 || dot(ray, q + C) <= 0.0) continue;      // (over the horizon of that ground)
        float r = length(q);
        // (A pixel's breadth on the ground, by the two beside it.)
        ringTo(ray + dx, C, N, q1);
        float gx = length(q1) - r;
        ringTo(ray + dy, C, N, q1);
        float g = clamp(length(vec2(gx, length(q1) - r)), 1e-4, 0.5 * R);
        if (r > R * (uRingK[i].y > 0.0 ? 2.1 : 1.3) + 3.0 * g) continue;
        // What is drawn here stands on that ground, or far over or under it: then it hides the ring, or none can lie there.
        float over = dot(here - C, N), least = 0.10 + 0.004 * far + 0.4 * g;
        // (Behind one that leans there may be nothing for a long way: a beach's edge, a hill's crest.)
        float lies = (1.0 - smoothstep(least, 2.2 * least + 0.06, over)) * (1.0 - (1.0 - uRingK[i].w) * smoothstep(2.0 * least + 0.2, 4.0 * least + 0.6, -over));
        if (lies <= 0.0) continue;
        float turn = atan(dot(q, cross(Y, N)), dot(q, Y)) / 6.2831853;
        vec2 l = ringLight(r, R, g, turn < 0.0 ? turn + 1.0 : turn, uRingK[i].xyz) * (uRingC[i].w * lies);
        c = ringOn(c, l, uRingK[i].z);
    }
    return c;
}
#endif
`;

/** Without a post chain: a quad on the ground, as wide as the ring's light goes. PROJECT stands for scenery.glsl.js PROJECT_CHUNK. */
export const ringVert = (project) => /* glsl */`
uniform vec4 uRingC, uRingN, uRingY;       // as in STEP_CHUNK, in local axes
varying vec2 vQ;
${project}
void main() {
    vec3 N = uRingN.xyz, Y = uRingY.xyz;
    vQ = position.xy * (2.0 * uRingN.w + 0.3);
    vec3 p = uRingC.xyz + cross(Y, N) * vQ.x + Y * vQ.y, v = p - uEye.xyz;
    // (A hair nearer to the eye than the ground.)
    gl_Position = sceneryClip(uEye.xyz + v * (1.0 - min(0.06 / max(length(v), 0.1), 0.03)));
}
`;
export const RING_FRAG = /* glsl */`
uniform vec4 uRingC, uRingN, uRingK;
uniform float uRingE;                      // how light it is here, 0 night … 1 a bright day on snow
varying vec2 vQ;
${RING_CHUNK}
void main() {
    float r = length(vQ), g = max(length(vec2(dFdx(r), dFdy(r))), 1e-4), turn = atan(vQ.x, vQ.y) / 6.2831853;
    vec2 l = ringLight(r, uRingN.w, g, turn < 0.0 ? turn + 1.0 : turn, uRingK.xyz) * (uRingC.w * (1.0 - smoothstep(1.7, 2.0, r / uRingN.w)));
    // (The picture is not there to be read: what lies under it is taken to be a street in the light of the hour.)
    gl_FragColor = vec4(mix(LANTERN, DULL, uRingK.z) * ((0.055 + 0.42 * uRingE) * l.x + (0.008 + 0.05 * uRingE) * l.y), 1.0 - uRingE * min(0.45 * l.x + 0.10 * l.y, 1.0));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

/** The last place's picture over the new one's (render/steps.js): turned as the look has been since, so that a hill far off stays where it is. */
export const FADE_VERT = /* glsl */`
varying vec2 vAt;
void main() {
    vAt = position.xy;
    gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;
export const FADE_FRAG = /* glsl */`
uniform sampler2D tLast;
uniform mat3 uTurn;        // from a ray of this picture to one of that
uniform vec4 uNowP;        // the projections: P00, P11, P20, P21
uniform vec4 uThenP;
uniform float uLeft;       // how much of it is left
varying vec2 vAt;
void main() {
    vec3 d = uTurn * vec3((vAt + uNowP.zw) / uNowP.xy, -1.0);
    vec2 at = (d.xy * uThenP.xy) / max(-d.z, 1e-3) - uThenP.zw, in1 = smoothstep(vec2(1.0), vec2(0.94), abs(at));
    // (The screen's own colours, as they were: they are put back in the shape three will turn into them again.)
    vec3 c = texture2D(tLast, at * 0.5 + 0.5).rgb;
    c = mix(c / 12.92, pow(max((c + 0.055) / 1.055, vec3(0.0)), vec3(2.4)), step(0.04045, c));
    float turned = 1.0 - smoothstep(0.9995, 1.0, uTurn[2][2] / max(length(uTurn[2]), 1e-6));
    gl_FragColor = vec4(c, uLeft * mix(1.0, d.z < 0.0 ? in1.x * in1.y : 0.0, turned));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;

/** Buffers are sent ahead with a draw of nothing. */
export const SEND_VERT = /* glsl */`
void main() { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }
`;
export const SEND_FRAG = /* glsl */`
void main() {
    gl_FragColor = vec4(0.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
}
`;
